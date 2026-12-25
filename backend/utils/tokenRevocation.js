const fs = require('fs');
const path = require('path');
const { supabase } = require('../db');

const REVOKED_MAP_SETTINGS_KEY = 'jwt_revoked_before_map';
const revokedMapFilePath = path.join(__dirname, '../data/jwt_revoked_before.json');
const DB_SYNC_RETRY_MS = 30 * 1000;

const loadLocalRevokedMap = () => {
  try {
    if (fs.existsSync(revokedMapFilePath)) {
      const parsed = JSON.parse(fs.readFileSync(revokedMapFilePath, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch (e) {}
  return {};
};

let revokedBeforeCache = loadLocalRevokedMap();
let dbLoaded = false;
let lastDbLoadAttemptAt = 0;
let inFlightDbLoad = null;

const saveLocalRevokedMap = () => {
  try {
    const dir = path.dirname(revokedMapFilePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(revokedMapFilePath, JSON.stringify(revokedBeforeCache, null, 2), 'utf8');
  } catch (e) {}
};

const mergeRevokedMaps = (incoming) => {
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) return;
  let changed = false;
  for (const [key, rawTs] of Object.entries(incoming)) {
    const ts = Number(rawTs);
    if (!Number.isFinite(ts) || ts <= 0) continue;
    if (!revokedBeforeCache[key] || ts > Number(revokedBeforeCache[key])) {
      revokedBeforeCache[key] = ts;
      changed = true;
    }
  }
  if (changed) saveLocalRevokedMap();
};

/** Loads persisted token revocation timestamps from Supabase settings once per process. */
const ensureRevocationLoaded = async () => {
  if (dbLoaded) return;
  const now = Date.now();
  if (inFlightDbLoad) return inFlightDbLoad;
  if (lastDbLoadAttemptAt && (now - lastDbLoadAttemptAt) < DB_SYNC_RETRY_MS) return;

  lastDbLoadAttemptAt = now;
  inFlightDbLoad = (async () => {
    try {
      const { data, error } = await supabase
        .from('settings')
        .select('value')
        .eq('key', REVOKED_MAP_SETTINGS_KEY)
        .maybeSingle();

      if (!error && data && data.value) {
        const parsed = typeof data.value === 'string' ? JSON.parse(data.value) : data.value;
        mergeRevokedMaps(parsed);
        dbLoaded = true;
      } else if (!error) {
        dbLoaded = true;
      }
    } catch (e) {
      // Fall back to local cache and retry later on transient errors
    } finally {
      inFlightDbLoad = null;
    }
  })();

  return inFlightDbLoad;
};

const persistRevokedMapToDb = async () => {
  try {
    await supabase.from('settings').upsert(
      { key: REVOKED_MAP_SETTINGS_KEY, value: JSON.stringify(revokedBeforeCache) },
      { onConflict: 'key' }
    );
  } catch (e) {
    // Local file still preserves revocation on same disk
  }
};

/** Maps a decoded JWT user payload to its canonical revocation key(s). */
const getTokenSubjectKeys = (user) => {
  if (!user || typeof user !== 'object') return [];
  const role = String(user.role || '').trim().toLowerCase();
  const keys = [];

  if (user.isPrimaryAdmin) {
    keys.push('admin:primary');
    if (user.faculty_id !== undefined && user.faculty_id !== null) {
      keys.push(`faculty:${String(user.faculty_id).trim()}`);
    }
    return keys;
  }

  if ((user.isFacultyUser || role === 'faculty') && user.id !== undefined && user.id !== null) {
    keys.push(`faculty:${String(user.id).trim()}`);
    return keys;
  }

  if (role === 'admin') {
    keys.push('admin:primary');
    if (user.faculty_id !== undefined && user.faculty_id !== null) {
      keys.push(`faculty:${String(user.faculty_id).trim()}`);
    } else if (user.id !== undefined && user.id !== null) {
      keys.push(`faculty:${String(user.id).trim()}`);
    }
    return keys;
  }

  if (role === 'student' && user.id !== undefined && user.id !== null) {
    keys.push(`student:${String(user.id).trim()}`);
  }
  return keys;
};

const getTokenSubjectKey = (user) => getTokenSubjectKeys(user)[0] || null;

/** Revokes all tokens issued at or before the current millisecond for the given subject key(s). */
const revokeTokensForSubject = async (subjectKeys) => {
  const keys = (Array.isArray(subjectKeys) ? subjectKeys : [subjectKeys])
    .filter((k) => typeof k === 'string' && k.trim().length > 0);
  if (keys.length === 0) return;

  await ensureRevocationLoaded();
  const revokedAtMs = Date.now();
  for (const key of keys) {
    const prev = Number(revokedBeforeCache[key] || 0);
    revokedBeforeCache[key] = Math.max(prev, revokedAtMs);
  }
  saveLocalRevokedMap();
  await persistRevokedMapToDb();
};

/** Returns true when a verified JWT was issued prior to the account's latest password change/reset. */
const isTokenRevoked = async (user) => {
  const subjectKeys = getTokenSubjectKeys(user);
  if (subjectKeys.length === 0) return false;

  await ensureRevocationLoaded();
  let revokedBeforeMs = 0;
  for (const key of subjectKeys) {
    const ts = Number(revokedBeforeCache[key] || 0);
    if (Number.isFinite(ts) && ts > revokedBeforeMs) {
      revokedBeforeMs = ts;
    }
  }
  if (!Number.isFinite(revokedBeforeMs) || revokedBeforeMs <= 0) return false;

  const issuedAtMs = Number.isFinite(Number(user.tokenIssuedAtMs))
    ? Number(user.tokenIssuedAtMs)
    : (Number.isFinite(Number(user.iat)) ? Number(user.iat) * 1000 : 0);

  return issuedAtMs <= revokedBeforeMs;
};

module.exports = {
  ensureRevocationLoaded,
  getTokenSubjectKey,
  getTokenSubjectKeys,
  revokeTokensForSubject,
  isTokenRevoked
};
