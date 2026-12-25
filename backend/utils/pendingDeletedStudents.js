const fs = require('fs');
const path = require('path');
const { supabase } = require('../db');

const dataDir = path.join(__dirname, '../data');
const pendingDeletedFilePath = path.join(dataDir, 'pending_deleted_students.json');
const SETTINGS_KEY = 'pending_deleted_students';

if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

let memoryCache = null;
let memoryCacheFetchedAt = 0;
const PENDING_DELETED_CACHE_TTL_MS = 30000;

function readLocalMap() {
  try {
    if (fs.existsSync(pendingDeletedFilePath)) {
      const parsed = JSON.parse(fs.readFileSync(pendingDeletedFilePath, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch (e) {}
  return {};
}

function writeLocalMap(map) {
  try {
    fs.writeFileSync(pendingDeletedFilePath, JSON.stringify(map || {}, null, 2), 'utf8');
  } catch (e) {}
}

/**
 * Load pending-deleted students map ({ [studentId]: { id, enrollment_no, semester, deleted_at } }).
 * Students deleted mid-semester stay soft-deleted until semester promotion permanently purges them.
 */
async function getPendingDeletedStudentsMap(forceRefresh = false) {
  if (!forceRefresh && memoryCache && Date.now() - memoryCacheFetchedAt < PENDING_DELETED_CACHE_TTL_MS) {
    return memoryCache;
  }
  const localMap = memoryCache || readLocalMap();
  try {
    const { data, error } = await supabase
      .from('settings')
      .select('value')
      .eq('key', SETTINGS_KEY)
      .maybeSingle();

    if (!error && data && data.value) {
      const remoteMap = JSON.parse(data.value);
      if (remoteMap && typeof remoteMap === 'object' && !Array.isArray(remoteMap)) {
        memoryCache = remoteMap;
        memoryCacheFetchedAt = Date.now();
        writeLocalMap(remoteMap);
        return remoteMap;
      }
    }
  } catch (e) {}
  memoryCache = localMap;
  memoryCacheFetchedAt = Date.now();
  return localMap;
}

async function savePendingDeletedStudentsMap(map) {
  const cleanMap = map && typeof map === 'object' && !Array.isArray(map) ? map : {};
  memoryCache = cleanMap;
  memoryCacheFetchedAt = Date.now();
  writeLocalMap(cleanMap);
  try {
    await supabase
      .from('settings')
      .upsert({ key: SETTINGS_KEY, value: JSON.stringify(cleanMap) }, { onConflict: 'key' });
  } catch (e) {}
  return cleanMap;
}

async function getPendingDeletedIdSet() {
  const map = await getPendingDeletedStudentsMap();
  return new Set(Object.keys(map).map(k => String(k)));
}

async function markStudentsPendingDelete(studentsList) {
  const map = { ...(await getPendingDeletedStudentsMap(true)) };
  const nowIso = new Date().toISOString();
  (studentsList || []).forEach(stu => {
    if (!stu || stu.id === undefined || stu.id === null) return;
    const key = String(stu.id);
    map[key] = {
      id: stu.id,
      enrollment_no: stu.enrollment_no || null,
      semester: stu.semester || null,
      deleted_at: nowIso
    };
  });
  await savePendingDeletedStudentsMap(map);
  return map;
}

async function removePendingDeletedIds(studentIdList) {
  if (!Array.isArray(studentIdList) || studentIdList.length === 0) return;
  const removeSet = new Set(studentIdList.map(id => String(id).trim()).filter(Boolean));
  if (removeSet.size === 0) return;
  const map = { ...(await getPendingDeletedStudentsMap(true)) };
  let changed = false;
  removeSet.forEach(k => {
    if (Object.prototype.hasOwnProperty.call(map, k)) {
      delete map[k];
      changed = true;
    }
  });
  if (changed) {
    await savePendingDeletedStudentsMap(map);
  }
}

async function clearAllPendingDeletedStudents() {
  await savePendingDeletedStudentsMap({});
}

module.exports = {
  getPendingDeletedStudentsMap,
  getPendingDeletedIdSet,
  markStudentsPendingDelete,
  removePendingDeletedIds,
  clearAllPendingDeletedStudents
};
