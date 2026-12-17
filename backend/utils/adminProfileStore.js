const fs = require('fs');
const path = require('path');
const { supabase } = require('../db');

const overrideFile = path.join(__dirname, '../admin_profile_override.json');
const SETTINGS_KEY = 'admin_profile_override';

let cachedOverride = null;
let cachedOverrideFetchedAt = 0;
const OVERRIDE_CACHE_TTL_MS = 30000;

function readLocalAdminOverride() {
  try {
    if (fs.existsSync(overrideFile)) {
      const parsed = JSON.parse(fs.readFileSync(overrideFile, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch (e) {}
  return null;
}

function writeLocalAdminOverride(data) {
  try {
    fs.writeFileSync(overrideFile, JSON.stringify(data || {}, null, 2), 'utf8');
  } catch (e) {}
}

function getAdminOverrideSync() {
  return cachedOverride || readLocalAdminOverride();
}

async function fetchAdminOverride(forceRefresh = false) {
  if (!forceRefresh && cachedOverride && Date.now() - cachedOverrideFetchedAt < OVERRIDE_CACHE_TTL_MS) {
    return cachedOverride;
  }
  const local = cachedOverride || readLocalAdminOverride() || {};
  try {
    const { data, error } = await supabase
      .from('settings')
      .select('value')
      .eq('key', SETTINGS_KEY)
      .maybeSingle();

    if (!error && data && data.value) {
      const remote = JSON.parse(data.value);
      if (remote && typeof remote === 'object' && !Array.isArray(remote)) {
        const merged = { ...local, ...remote };
        cachedOverride = merged;
        cachedOverrideFetchedAt = Date.now();
        writeLocalAdminOverride(merged);
        return merged;
      }
    }
  } catch (e) {}
  cachedOverride = Object.keys(local).length > 0 ? local : null;
  cachedOverrideFetchedAt = Date.now();
  return cachedOverride;
}

async function saveAdminOverride(patch) {
  const current = (await fetchAdminOverride(true)) || {};
  const next = {
    ...current,
    ...(patch || {}),
    updated_at: new Date().toISOString()
  };
  cachedOverride = next;
  cachedOverrideFetchedAt = Date.now();
  writeLocalAdminOverride(next);
  try {
    await supabase
      .from('settings')
      .upsert({ key: SETTINGS_KEY, value: JSON.stringify(next) }, { onConflict: 'key' });
  } catch (e) {}
  return next;
}

function isPrimaryAdminFacultyRow(row, override = null) {
  if (!row) return false;
  const email = String(row.email || '').trim().toLowerCase();
  const username = String(row.username || '').trim().toLowerCase();
  const overrideEmail = String(override?.email || '').trim().toLowerCase();
  const prevEmail = String(override?.previousEmail || '').trim().toLowerCase();
  const plainPass = String(row.plain_password || '').trim();
  const idStr = String(row.id || '');

  if (idStr === '78' || idStr === '86') return true;
  if (plainPass === 'Uses Admin Account (No separate password needed)') return true;
  if (email === 'admin@ljcca.edu' || username === 'admin@ljcca.edu') return true;
  if (overrideEmail && (email === overrideEmail || username === overrideEmail)) return true;
  if (prevEmail && (email === prevEmail || username === prevEmail)) return true;
  return false;
}

/**
 * Ensures there is exactly ONE primary admin row in the `faculty` table.
 * Updates the primary row in place when admin email/name/mobile/password changes and removes duplicate admin rows.
 */
async function findAndSyncSingleAdminFacultyRow({
  adminEmail,
  name,
  mobile,
  passwordHash = null,
  preferredId = null,
  override = null
}) {
  const cleanEmail = String(adminEmail || 'admin@ljcca.edu').trim().toLowerCase();
  const cleanName = String(name || 'Administrator').trim();
  const cleanMobile = mobile !== undefined && mobile !== null ? String(mobile).trim() : '9510479002';
  const effectiveOverride = override || (await fetchAdminOverride()) || {};

  try {
    const { data: allFaculties, error: listErr } = await supabase.from('faculty').select('*');
    if (listErr) throw listErr;

    const adminMatches = (allFaculties || []).filter(f =>
      isPrimaryAdminFacultyRow(f, { ...effectiveOverride, email: cleanEmail }) ||
      (preferredId && String(f.id) === String(preferredId))
    );

    if (adminMatches.length === 0) {
      let finalPassHash = passwordHash;
      if (!finalPassHash) {
        finalPassHash = effectiveOverride.passwordHash || '$2a$10$0pxQ8vu0Bi/hnUQ7hW/HhOxCR.pFyVpaogs8rgL9S2W8EFITQTqTW';
      }
      const insertObj = {
        name: cleanName,
        department: 'BCA',
        mobile: cleanMobile,
        username: cleanEmail,
        email: cleanEmail,
        password: finalPassHash,
        plain_password: 'Uses Admin Account (No separate password needed)'
      };
      const { data: inserted } = await supabase.from('faculty').insert([insertObj]).select().single();
      return inserted || null;
    }

    // Prefer row matching preferredId, then legacy IDs ('78', '86'), then oldest (lowest numeric id) primary row with existing links, else current email match
    const sortedByAge = [...adminMatches].sort((a, b) => (Number(a.id) || Number.MAX_SAFE_INTEGER) - (Number(b.id) || Number.MAX_SAFE_INTEGER));
    const primaryRow =
      (preferredId && adminMatches.find(f => String(f.id) === String(preferredId))) ||
      adminMatches.find(f => String(f.id) === '78') ||
      adminMatches.find(f => String(f.id) === '86') ||
      sortedByAge[0] ||
      adminMatches.find(f => String(f.email || '').trim().toLowerCase() === cleanEmail);

    const updatePayload = {
      name: cleanName,
      email: cleanEmail,
      username: cleanEmail,
      mobile: cleanMobile,
      plain_password: 'Uses Admin Account (No separate password needed)'
    };
    if (passwordHash) {
      updatePayload.password = passwordHash;
    }

    const { data: updatedPrimary } = await supabase
      .from('faculty')
      .update(updatePayload)
      .eq('id', primaryRow.id)
      .select()
      .maybeSingle();

    const duplicates = adminMatches.filter(f => String(f.id) !== String(primaryRow.id));
    if (duplicates.length > 0) {
      const dupIds = duplicates.map(d => d.id);
      for (const dupId of dupIds) {
        // Relink child references so deleting duplicate admin row never violates FKs or loses sessions
        try { await supabase.from('qr_sessions').update({ created_by_faculty_id: primaryRow.id }).eq('created_by_faculty_id', dupId); } catch (e) {}
        try { await supabase.from('otp').update({ generated_by: primaryRow.id }).eq('generated_by', dupId); } catch (e) {}
        try { await supabase.from('subjects').update({ faculty_id_1: primaryRow.id }).eq('faculty_id_1', dupId); } catch (e) {}
        try { await supabase.from('subjects').update({ faculty_id_2: primaryRow.id }).eq('faculty_id_2', dupId); } catch (e) {}
        try { await supabase.from('subjects').update({ faculty_id_3: primaryRow.id }).eq('faculty_id_3', dupId); } catch (e) {}
      }
      try {
        await supabase.from('faculty').delete().in('id', dupIds);
      } catch (e) {}
    }

    return updatedPrimary || { ...primaryRow, ...updatePayload };
  } catch (err) {
    console.warn('Error syncing single admin faculty row:', err.message);
    return null;
  }
}

module.exports = {
  getAdminOverrideSync,
  fetchAdminOverride,
  saveAdminOverride,
  isPrimaryAdminFacultyRow,
  findAndSyncSingleAdminFacultyRow
};
