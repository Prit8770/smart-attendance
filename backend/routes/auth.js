const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { supabase } = require('../db');
const fs = require('fs');
const path = require('path');
const { notifyChange } = require('../syncEmitter');
const { getPendingDeletedIdSet } = require('../utils/pendingDeletedStudents');
const {
  getAdminOverrideSync,
  fetchAdminOverride,
  saveAdminOverride,
  isPrimaryAdminFacultyRow,
  findAndSyncSingleAdminFacultyRow
} = require('../utils/adminProfileStore');
const { createRateLimitMiddleware } = require('../utils/rateLimiter');
const {
  revokeTokensForSubject,
  isTokenRevoked
} = require('../utils/tokenRevocation');
const {
  issueSettingsOtp,
  verifyAndConsumeSettingsOtp
} = require('../utils/emailOtpStore');

const settingsOtpRateLimiter = createRateLimitMiddleware({
  windowMs: 10 * 60 * 1000,
  maxRequests: 15,
  keyPrefix: 'settings_otp_ip',
  message: 'Too many OTP requests. Please wait a few minutes before requesting another code.'
});

const loginIpRateLimiter = createRateLimitMiddleware({
  windowMs: 5 * 60 * 1000,
  maxRequests: 40,
  keyPrefix: 'auth_login_ip',
  message: 'Too many login attempts from your network. Please wait a few minutes and try again.'
});

/** Prevents PostgREST .or() filter injection by stripping filter delimiter characters and quoting safely. */
const toSafeFilterValue = (val) => {
  const cleaned = String(val || '').trim().replace(/[,()"'\\]/g, '');
  return `"${cleaned}"`;
};

/** Verifies student password using bcrypt hash when set; falls back to legacy unhashed fields only if password hash is missing. */
async function verifyStudentPassword(inputPassword, student) {
  const rawPass = String(inputPassword || '');
  const cleanInput = rawPass.trim();
  if (!cleanInput || !student) return false;

  const storedHash = String(student.password || '').trim();
  if (/^\$2[aby]\$\d{2}\$/.test(storedHash)) {
    try {
      if (await bcrypt.compare(rawPass, storedHash)) return true;
      if (cleanInput !== rawPass && await bcrypt.compare(cleanInput, storedHash)) return true;
      return false;
    } catch (e) {
      return false;
    }
  }

  const cleanMobile = student.mobile ? String(student.mobile).trim() : '';
  const cleanPlain = student.plain_password ? String(student.plain_password).trim() : '';
  const cleanEnroll = student.enrollment_no ? String(student.enrollment_no).trim() : '';
  return Boolean(
    (cleanMobile && cleanInput === cleanMobile) ||
    (cleanPlain && cleanInput === cleanPlain) ||
    (cleanEnroll && cleanInput === cleanEnroll)
  );
}

const getAdminOverride = () => getAdminOverrideSync();

/** Fetches subjects assigned to any of the given faculty IDs across faculty_id_1..5 (with 1..3 fallback). */
const fetchSubjectsByFacultyIds = async (facultyIdsList) => {
  const ids = Array.from(new Set((facultyIdsList || []).filter(Boolean)));
  if (ids.length === 0) return [];

  const buildOrClause = (maxSlot) =>
    ids.flatMap(id =>
      Array.from({ length: maxSlot }, (_, idx) => `faculty_id_${idx + 1}.eq.${id}`)
    ).join(',');

  try {
    const { data, error } = await supabase
      .from('subjects')
      .select('*')
      .or(buildOrClause(5));
    if (!error && Array.isArray(data)) {
      return data;
    }

    const { data: fallbackData } = await supabase
      .from('subjects')
      .select('*')
      .or(buildOrClause(3));
    return Array.isArray(fallbackData) ? fallbackData : [];
  } catch (e) {
    return [];
  }
};

const JWT_SECRET = process.env.JWT_SECRET || (() => {
  console.warn('[SECURITY WARNING] JWT_SECRET environment variable is not set; using an ephemeral runtime secret.');
  return crypto.randomBytes(32).toString('hex');
})();

/** Resolves full student display name from available profile name columns. */
const resolveStudentFullName = (student) => {
  if (!student) return '';
  const combined = [
    student.first_name,
    student.middle_name,
    student.father_name,
    student.last_name,
    student.surname
  ]
    .filter(Boolean)
    .join(' ')
    .trim();
  return String(student.full_name || combined || student.name || '').trim();
};

/** Maps a student's course/department value to its configured short_name when available. */
const resolveStudentDepartmentShortName = (courseVal) => {
  const cleanCourse = String(courseVal || '').trim();
  if (!cleanCourse) return '';
  try {
    const deptsPath = path.join(__dirname, '../data/departments.json');
    const shortMapPath = path.join(__dirname, '../data/department_short_names.json');
    const shortMap = fs.existsSync(shortMapPath) ? JSON.parse(fs.readFileSync(shortMapPath, 'utf8')) : {};
    if (fs.existsSync(deptsPath)) {
      const list = JSON.parse(fs.readFileSync(deptsPath, 'utf8'));
      if (Array.isArray(list)) {
        const match = list.find(d =>
          String(d.name || '').trim().toLowerCase() === cleanCourse.toLowerCase() ||
          String(d.code || '').trim().toLowerCase() === cleanCourse.toLowerCase()
        );
        if (match) {
          const sn = String(
            match.short_name ||
            match.shortName ||
            shortMap[`id:${String(match.id)}`] ||
            (match.code ? shortMap[`code:${String(match.code).trim().toUpperCase()}`] : '') ||
            ''
          ).trim();
          if (sn) return sn;
        }
      }
    }
  } catch (e) {}
  return cleanCourse;
};

const facultyRolesFilePath = path.join(__dirname, '../data/faculty_roles.json');
const facultySubjectsFilePath = path.join(__dirname, '../data/faculty_subjects.json');
const staffAttemptsFilePath = path.join(__dirname, '../data/staff_login_attempts.json');

const STAFF_MAX_FAILED_ATTEMPTS = 5;
const STAFF_LOCKOUT_DURATION_MS = 3 * 60 * 1000;
const STAFF_ATTEMPTS_SETTINGS_KEY = 'staff_login_attempts_map';
const STAFF_SYNC_RETRY_MS = 30 * 1000;

const loadStaffAttemptsMap = () => {
  try {
    if (fs.existsSync(staffAttemptsFilePath)) {
      const parsed = JSON.parse(fs.readFileSync(staffAttemptsFilePath, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    }
  } catch (e) {}
  return {};
};

let staffAttemptsCache = loadStaffAttemptsMap();
let staffAttemptsDbLoaded = false;
let staffAttemptsLastSyncAt = 0;
let staffAttemptsSyncPromise = null;

const pruneExpiredStaffAttempts = () => {
  const now = Date.now();
  for (const [key, entry] of Object.entries(staffAttemptsCache)) {
    if (!entry || typeof entry !== 'object') {
      delete staffAttemptsCache[key];
      continue;
    }
    if (entry.lockedUntil && entry.lockedUntil <= now) {
      delete staffAttemptsCache[key];
    } else if (!entry.lockedUntil && entry.updatedAt && (now - Number(entry.updatedAt)) > STAFF_LOCKOUT_DURATION_MS) {
      delete staffAttemptsCache[key];
    }
  }
};

const syncStaffAttemptsFromDb = async () => {
  if (staffAttemptsDbLoaded) return;
  const now = Date.now();
  if (staffAttemptsSyncPromise) return staffAttemptsSyncPromise;
  if (staffAttemptsLastSyncAt && (now - staffAttemptsLastSyncAt) < STAFF_SYNC_RETRY_MS) return;

  staffAttemptsLastSyncAt = now;
  staffAttemptsSyncPromise = (async () => {
    try {
      const { data, error } = await supabase
        .from('settings')
        .select('value')
        .eq('key', STAFF_ATTEMPTS_SETTINGS_KEY)
        .maybeSingle();
      if (!error && data && data.value) {
        const parsed = typeof data.value === 'string' ? JSON.parse(data.value) : data.value;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          for (const [key, entry] of Object.entries(parsed)) {
            if (!entry || typeof entry !== 'object') continue;
            const localEntry = staffAttemptsCache[key];
            if (!localEntry || Number(entry.updatedAt || 0) > Number(localEntry.updatedAt || 0)) {
              staffAttemptsCache[key] = entry;
            }
          }
        }
        pruneExpiredStaffAttempts();
        staffAttemptsDbLoaded = true;
      } else if (!error) {
        staffAttemptsDbLoaded = true;
      }
    } catch (e) {
      // Keep local cache and retry later on transient errors
    } finally {
      staffAttemptsSyncPromise = null;
    }
  })();

  return staffAttemptsSyncPromise;
};

const saveStaffAttemptsMap = async (awaitPersist = false) => {
  pruneExpiredStaffAttempts();
  try {
    const dir = path.dirname(staffAttemptsFilePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(staffAttemptsFilePath, JSON.stringify(staffAttemptsCache, null, 2), 'utf8');
  } catch (e) {}

  const dbWrite = supabase
    .from('settings')
    .upsert(
      { key: STAFF_ATTEMPTS_SETTINGS_KEY, value: JSON.stringify(staffAttemptsCache) },
      { onConflict: 'key' }
    )
    .then(() => {})
    .catch(() => {});

  if (awaitPersist) {
    await dbWrite;
  }
};

const formatLockDurationText = (remainingSec) => {
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
};

/** Checks whether an Admin/Faculty account is currently locked after failed attempts. */
const getStaffLockStatus = async (lockKey) => {
  if (!lockKey) return null;
  await syncStaffAttemptsFromDb();
  const entry = staffAttemptsCache[lockKey];
  if (!entry) return null;
  const now = Date.now();
  if (entry.lockedUntil && entry.lockedUntil > now) {
    const remainingSeconds = Math.ceil((entry.lockedUntil - now) / 1000);
    return {
      locked: true,
      lockedUntil: entry.lockedUntil,
      remainingSeconds,
      attempts: STAFF_MAX_FAILED_ATTEMPTS
    };
  }
  if (entry.lockedUntil && entry.lockedUntil <= now) {
    delete staffAttemptsCache[lockKey];
    await saveStaffAttemptsMap(true);
  }
  return null;
};

/** Records a failed Admin/Faculty password attempt and applies a 3-minute lock on the 5th failure. */
const recordStaffFailedAttempt = async (lockKey, accountLabel = 'Admin / Faculty') => {
  if (!lockKey) return null;
  await syncStaffAttemptsFromDb();
  const now = Date.now();
  const prev = staffAttemptsCache[lockKey] || { attempts: 0, lockedUntil: 0 };
  const baseAttempts = (prev.lockedUntil && prev.lockedUntil <= now) ? 0 : (Number(prev.attempts) || 0);
  const nextAttempts = baseAttempts + 1;

  if (nextAttempts >= STAFF_MAX_FAILED_ATTEMPTS) {
    const lockedUntil = now + STAFF_LOCKOUT_DURATION_MS;
    staffAttemptsCache[lockKey] = {
      attempts: STAFF_MAX_FAILED_ATTEMPTS,
      lockedUntil,
      updatedAt: now
    };
    await saveStaffAttemptsMap(true);
    const remainingSeconds = Math.ceil(STAFF_LOCKOUT_DURATION_MS / 1000);
    return {
      locked: true,
      lockedUntil,
      remainingSeconds,
      attempts: STAFF_MAX_FAILED_ATTEMPTS,
      remainingAttempts: 0,
      message: `Too many wrong password attempts (${STAFF_MAX_FAILED_ATTEMPTS}/${STAFF_MAX_FAILED_ATTEMPTS}) for ${accountLabel} account. Login is locked for ${formatLockDurationText(remainingSeconds)}.`
    };
  }

  staffAttemptsCache[lockKey] = {
    attempts: nextAttempts,
    lockedUntil: 0,
    updatedAt: now
  };
  await saveStaffAttemptsMap(true);
  const remainingAttempts = STAFF_MAX_FAILED_ATTEMPTS - nextAttempts;
  return {
    locked: false,
    attempts: nextAttempts,
    remainingAttempts,
    message: `Invalid password for ${accountLabel} account. ${remainingAttempts} attempt${remainingAttempts === 1 ? '' : 's'} remaining before 3-minute security lockout.`
  };
};

/** Clears failed login attempt counter and lockout after a successful Admin/Faculty sign-in. */
const clearStaffFailedAttempts = async (lockKey) => {
  if (!lockKey) return;
  await syncStaffAttemptsFromDb();
  if (!staffAttemptsCache[lockKey]) return;
  delete staffAttemptsCache[lockKey];
  await saveStaffAttemptsMap(true);
};

const loadFacultyRolesMap = () => {
  try {
    if (fs.existsSync(facultyRolesFilePath)) {
      return JSON.parse(fs.readFileSync(facultyRolesFilePath, 'utf8'));
    }
  } catch (e) {}
  return {};
};

const saveFacultyRolesMap = (map) => {
  try {
    const dir = path.dirname(facultyRolesFilePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(facultyRolesFilePath, JSON.stringify(map, null, 2), 'utf8');
  } catch (e) {}
};

const loadFacultySubjectsMap = () => {
  try {
    if (fs.existsSync(facultySubjectsFilePath)) {
      return JSON.parse(fs.readFileSync(facultySubjectsFilePath, 'utf8'));
    }
  } catch (e) {}
  return {};
};

const saveFacultySubjectsMap = (map) => {
  try {
    const dir = path.dirname(facultySubjectsFilePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(facultySubjectsFilePath, JSON.stringify(map, null, 2), 'utf8');
  } catch (e) {}
};

function getFacultyRoles(facultyId, facultyEmail, facultyUsername, employeeNo) {
  try {
    const map = loadFacultyRolesMap();
    if (map) {
      if (facultyId && map[facultyId]) return map[facultyId];
      if (facultyId && map[String(facultyId)]) return map[String(facultyId)];
      if (facultyEmail && map[facultyEmail.toLowerCase()]) return map[facultyEmail.toLowerCase()];
      if (facultyUsername && map[facultyUsername.toLowerCase()]) return map[facultyUsername.toLowerCase()];
      if (employeeNo && map[employeeNo]) return map[employeeNo];
    }
  } catch (e) {
    console.error('Error reading faculty roles:', e);
  }
  return ['faculty'];
}

// Build compact JWT payloads so base64 photos or large arrays are never sent in every Authorization header
function buildAdminJwtPayload(adminUser) {
  const { subjects, ...compact } = adminUser || {};
  return compact;
}

function buildStudentJwtPayload(studentUser) {
  const { profile_photo, photo, avatar, ...compact } = studentUser || {};
  return compact;
}

/** Signs a JWT stamped with millisecond issuance precision for immediate password-change revocation. */
function signJwtToken(payload, expiresIn = '24h', minIssuedAtMs = 0) {
  return jwt.sign(
    {
      ...payload,
      tokenIssuedAtMs: Math.max(Date.now(), Number(minIssuedAtMs) || 0)
    },
    JWT_SECRET,
    { expiresIn }
  );
}

// Universal Unified Login Route (Auto-detect Admin, Faculty, or Student)
router.post('/login', loginIpRateLimiter, async (req, res) => {
  const { identifier, email, username, password } = req.body;
  const rawId = (identifier || email || username || '').trim();

  if (!rawId || !password) {
    return res.status(400).json({ error: 'Email Address (Gmail) and Password are required.' });
  }

  try {
    const cleanId = rawId.toLowerCase();
    const safeCleanId = toSafeFilterValue(cleanId);
    const safeRawId = toSafeFilterValue(rawId);

    // Helper with single quick auto-retry for Supabase cold start / network blips
    const queryWithRetry = async (queryFn) => {
      try {
        const res = await queryFn();
        if (res && res.error && (res.error.message?.includes('fetch') || res.error.message?.includes('timeout') || res.error.code === '57014')) {
          await new Promise(r => setTimeout(r, 100));
          return await queryFn();
        }
        return res;
      } catch (err) {
        await new Promise(r => setTimeout(r, 100));
        return await queryFn();
      }
    };

    // Query admin, faculty, student tables, admin override, and pending-deleted set concurrently for maximum speed
    const [adminRes, facultyRes, studentRes, override, pendingDeletedIds] = await Promise.all([
      queryWithRetry(() => supabase.from('admin').select('*').eq('email', cleanId).maybeSingle()),
      queryWithRetry(() => supabase.from('faculty').select('*').or(`email.eq.${safeCleanId},username.eq.${safeRawId}`).maybeSingle()),
      queryWithRetry(() => supabase.from('students').select('*').or(`email.eq.${safeCleanId},username.eq.${safeRawId},enrollment_no.eq.${safeRawId}`).maybeSingle()),
      fetchAdminOverride(),
      getPendingDeletedIdSet()
    ]);

    let admin = adminRes?.data;
    const overrideEmail = override?.email ? String(override.email).trim().toLowerCase() : '';
    const overridePrevEmail = override?.previousEmail ? String(override.previousEmail).trim().toLowerCase() : '';

    // If admin email was changed in override (e.g. RLS prevented updating admin table directly), resolve primary admin row
    if (!admin && overrideEmail && cleanId === overrideEmail) {
      const { data: primaryAdminRow } = await supabase.from('admin').select('*').limit(1).maybeSingle();
      if (primaryAdminRow) admin = primaryAdminRow;
    }

    // If admin table still holds the old pre-override email (RLS prevented DB update), block login with the old email
    if (admin && overrideEmail && cleanId !== overrideEmail && overridePrevEmail && String(admin.email || '').trim().toLowerCase() === overridePrevEmail) {
      admin = null;
    }

    // If admin table was updated directly in Supabase to a new email, prefer the DB email and sync override
    const adminDbEmail = admin?.email ? String(admin.email).trim().toLowerCase() : '';
    const useDbDirectAdmin = Boolean(admin && adminDbEmail === cleanId && overrideEmail && cleanId !== overrideEmail);

    const faculty = facultyRes?.data;
    const student = studentRes?.data;

    const isPrimaryFacultyAccount = Boolean(faculty && isPrimaryAdminFacultyRow(faculty, override));
    const isStalePrimaryFacultyEmail = Boolean(
      isPrimaryFacultyAccount &&
      (() => {
        const activePrimaryEmail = (overrideEmail || admin?.email || faculty?.email || '').trim().toLowerCase();
        return activePrimaryEmail && cleanId !== activePrimaryEmail;
      })()
    );
    const isAdminTarget = Boolean(admin || (isPrimaryFacultyAccount && !isStalePrimaryFacultyEmail));
    const isFacultyTarget = Boolean(faculty && !isPrimaryFacultyAccount);
    const staffLockKey = isAdminTarget
      ? 'staff:admin_primary'
      : (isFacultyTarget ? `staff:faculty:${String(faculty.id)}` : '');
    const staffAccountLabel = isAdminTarget ? 'Admin' : 'Faculty';

    if (staffLockKey) {
      const activeLock = await getStaffLockStatus(staffLockKey);
      if (activeLock && activeLock.locked) {
        return res.status(429).json({
          error: `${staffAccountLabel} login is locked due to 5 wrong password attempts. Please wait ${formatLockDurationText(activeLock.remainingSeconds)} before trying again.`,
          lockedUntil: activeLock.lockedUntil,
          remainingSeconds: activeLock.remainingSeconds,
          lockType: 'staff',
          accountType: staffAccountLabel.toLowerCase(),
          identifier: cleanId,
          failedAttempts: STAFF_MAX_FAILED_ATTEMPTS,
          maxAttempts: STAFF_MAX_FAILED_ATTEMPTS
        });
      }
    }

    // 1. Check Admin Table (or Overridden Primary Admin Email)
    if (admin) {
      const storedAdminHash = (useDbDirectAdmin ? admin.password : (override?.passwordHash || admin.password));
      const isMatch = storedAdminHash ? await bcrypt.compare(password, storedAdminHash) : false;
      if (isMatch) {
        await clearStaffFailedAttempts(staffLockKey);
        const adminEmail = (useDbDirectAdmin ? adminDbEmail : (overrideEmail || admin.email || 'admin@ljcca.edu')).toLowerCase();
        if (useDbDirectAdmin) {
          saveAdminOverride({ email: adminEmail, previousEmail: overrideEmail, passwordHash: admin.password }).catch(() => {});
        }
        let fileSubjects = [];
        try {
          const p = path.join(__dirname, '../data/faculty_subjects.json');
          if (fs.existsSync(p)) {
            const map = JSON.parse(fs.readFileSync(p, 'utf8'));
            fileSubjects = map['admin_primary'] || map[adminEmail] || map[admin.id] || [];
          }
        } catch(e) {}

        let facultyId = (faculty && (String(faculty.email || '').toLowerCase() === adminEmail || String(faculty.username || '').toLowerCase() === adminEmail))
          ? faculty.id
          : null;
        if (!facultyId) {
          const { data: facMatch } = await supabase.from('faculty')
            .select('id')
            .or(`email.eq.${adminEmail},username.eq.${adminEmail}`)
            .maybeSingle();
          facultyId = facMatch ? facMatch.id : admin.id;
        }

        const assignedAdminRoles = getFacultyRoles(facultyId || 'admin_primary', adminEmail, adminEmail, 'ADMIN-01');
        const cleanAdminRoles = Array.from(new Set([...(assignedAdminRoles || ['admin', 'faculty']), 'admin']));
        const hasFacultyAccess = cleanAdminRoles.includes('faculty');

        const finalAdmin = {
          id: admin.id,
          faculty_id: facultyId,
          name: override && override.name ? override.name : admin.name,
          email: adminEmail,
          mobile: override && override.mobile !== undefined ? override.mobile : (admin.mobile || ''),
          department: 'BCA',
          subjects: fileSubjects,
          role: 'admin',
          roles: cleanAdminRoles,
          hasAdminAccess: true,
          hasFacultyAccess: hasFacultyAccess,
          isPrimaryAdmin: true,
          originalRole: 'admin'
        };
        const token = signJwtToken(buildAdminJwtPayload(finalAdmin));
        return res.json({ token, user: finalAdmin });
      }
    }

    // 2. Check Faculty Table
    if (faculty) {
      const isPrimaryFac = isPrimaryAdminFacultyRow(faculty, override);
      if (isPrimaryFac) {
        const primaryAdminRow = admin || (await supabase.from('admin').select('id, name, email, password').limit(1).maybeSingle()).data;
        const activePrimaryEmail = (overrideEmail || primaryAdminRow?.email || faculty.email || '').trim().toLowerCase();
        if (activePrimaryEmail && cleanId !== activePrimaryEmail) {
          // Reject login with stale/old primary admin email
        } else {
          const effectiveHash = override?.passwordHash || primaryAdminRow?.password || faculty.password;
          const isMatch = effectiveHash ? await bcrypt.compare(password, effectiveHash) : false;
          if (isMatch) {
            await clearStaffFailedAttempts(staffLockKey);
            const adminEmail = activePrimaryEmail || 'admin@ljcca.edu';
            const assignedAdminRoles = getFacultyRoles(faculty.id || 'admin_primary', adminEmail, adminEmail, 'ADMIN-01');
            const cleanAdminRoles = Array.from(new Set([...(assignedAdminRoles || ['admin', 'faculty']), 'admin']));
            const finalAdmin = {
              id: primaryAdminRow ? primaryAdminRow.id : faculty.id,
              faculty_id: faculty.id,
              name: override?.name || primaryAdminRow?.name || faculty.name,
              email: adminEmail,
              mobile: override?.mobile !== undefined ? override.mobile : (faculty.mobile || ''),
              department: 'BCA',
              role: 'admin',
              roles: cleanAdminRoles,
              hasAdminAccess: true,
              hasFacultyAccess: cleanAdminRoles.includes('faculty'),
              isPrimaryAdmin: true,
              originalRole: 'admin'
            };
            const token = signJwtToken(buildAdminJwtPayload(finalAdmin));
            return res.json({ token, user: finalAdmin });
          }
        }
      } else {
        const isMatch = faculty.password ? await bcrypt.compare(password, faculty.password) : false;
        if (isMatch) {
          await clearStaffFailedAttempts(staffLockKey);
          const assignedRoles = getFacultyRoles(faculty.id, faculty.email, faculty.username, faculty.employee_no);
          const hasAdminAccess = assignedRoles.includes('admin');
          const hasFacultyAccess = assignedRoles.includes('faculty') || !hasAdminAccess;
          const effectiveRole = hasAdminAccess ? 'admin' : 'faculty';

          const facUser = {
            id: faculty.id,
            name: faculty.name,
            username: faculty.username,
            employee_no: faculty.employee_no,
            department: faculty.department,
            mobile: faculty.mobile,
            email: faculty.email,
            role: effectiveRole,
            roles: assignedRoles,
            hasAdminAccess,
            hasFacultyAccess,
            isFacultyUser: true,
            originalRole: hasAdminAccess ? 'admin' : 'faculty'
          };
          const token = signJwtToken({ ...facUser });
          return res.json({ token, user: facUser });
        }
      }
    }

    if (student) {
      if (pendingDeletedIds.has(String(student.id))) {
        return res.status(403).json({ error: 'Your student account has been deactivated by Admin.' });
      }
      const cleanStudentMobile = student.mobile ? String(student.mobile).trim() : '';
      const isMatch = await verifyStudentPassword(password, student);

      if (isMatch) {
        if (cleanStudentMobile && !String(student.password || '').trim()) {
          bcrypt.hash(cleanStudentMobile, 10)
            .then(newHash => supabase.from('students').update({
              password: newHash,
              plain_password: cleanStudentMobile
            }).eq('id', student.id))
            .catch(() => {});
        }
        const deviceId = (req.body?.deviceId || req.body?.device_id || '').trim();
        
        if (!deviceId) {
          return res.status(400).json({ error: 'Device ID is required for student authentication.' });
        }

        // 3a. Check direct student lock
        let maxLockTime = 0;
        if (student.locked_until) {
          const sLock = parseInt(student.locked_until, 10);
          if (!isNaN(sLock) && Date.now() < sLock) {
            maxLockTime = Math.max(maxLockTime, sLock);
          }
        }

        if (maxLockTime > Date.now()) {
          const remainingSec = Math.ceil((maxLockTime - Date.now()) / 1000);
          const mins = Math.floor(remainingSec / 60);
          const secs = remainingSec % 60;
          const timeStr = `${mins}:${secs < 10 ? '0' : ''}${secs}`;
          return res.status(403).json({
            error: `Device / Account is locked due to security policy. Please wait ${timeStr} before signing in with any student account on this device.`,
            lockedUntil: maxLockTime,
            remainingSeconds: remainingSec
          });
        }

        // 1. Fail fast in memory if student account is already bound to a different device
        if (student.device_id && student.device_id !== deviceId) {
          return res.status(403).json({
            error: `This student account is bound to another registered device. You can only log in from your registered device. Please contact Admin to reset device binding.`
          });
        }

        // 2. Exclusive Device Registration Check:
        // If this physical device (deviceId) is already registered to ANOTHER student in DB -> BLOCK LOGIN!
        try {
          const { data: existingDeviceOwner } = await supabase
            .from('students')
            .select('id, name, enrollment_no')
            .eq('device_id', deviceId)
            .neq('id', student.id)
            .maybeSingle();

          if (existingDeviceOwner && !pendingDeletedIds.has(String(existingDeviceOwner.id))) {
            return res.status(403).json({
              error: `This device is already locked to another student account (${existingDeviceOwner.name} - ${existingDeviceOwner.enrollment_no}). Only 1 student account per device is allowed. Please contact Admin to reset device binding.`
            });
          }
        } catch (dCheckErr) {
          console.warn('Device owner check warning:', dCheckErr.message);
        }

        // 3. Bind Device ID on Student Login (First-time or after Admin reset)
        if (!student.device_id) {
          try {
            const { error: updateErr } = await supabase
              .from('students')
              .update({ device_id: deviceId })
              .eq('id', student.id);

            if (updateErr) {
              console.error('Error binding student device_id:', updateErr.message);
            } else {
              student.device_id = deviceId;
            }
          } catch (dErr) {
            console.error('Error updating student device binding:', dErr.message);
          }
        }

        const resolvedStudentName = resolveStudentFullName(student);
        const stuUser = {
          id: student.id,
          name: resolvedStudentName || student.name,
          full_name: resolvedStudentName || student.name,
          username: student.username,
          email: student.email,
          enrollment_no: student.enrollment_no,
          roll_no: student.roll_no,
          division: student.division,
          course: student.course,
          department_short_name: resolveStudentDepartmentShortName(student.course),
          semester: student.semester,
          mobile: student.mobile,
          dob: student.dob || student.date_of_birth || null,
          gender: student.gender || null,
          address: student.address || student.permanent_address || student.residence_address || null,
          profile_photo: student.profile_photo || student.photo || student.avatar || null,
          device_id: deviceId || student.device_id,
          role: 'student'
        };
        const token = signJwtToken(buildStudentJwtPayload(stuUser));
        return res.json({ token, user: stuUser });
      }
    }

    // 4. Track failed attempt for Admin / Faculty account (5 wrong passwords -> 3-minute lock)
    if (staffLockKey) {
      const attemptOutcome = await recordStaffFailedAttempt(staffLockKey, staffAccountLabel);
      if (attemptOutcome && attemptOutcome.locked) {
        return res.status(429).json({
          error: attemptOutcome.message,
          lockedUntil: attemptOutcome.lockedUntil,
          remainingSeconds: attemptOutcome.remainingSeconds,
          lockType: 'staff',
          accountType: staffAccountLabel.toLowerCase(),
          identifier: cleanId,
          failedAttempts: attemptOutcome.attempts,
          maxAttempts: STAFF_MAX_FAILED_ATTEMPTS
        });
      }
      if (attemptOutcome) {
        return res.status(401).json({
          error: attemptOutcome.message,
          lockType: 'staff',
          accountType: staffAccountLabel.toLowerCase(),
          failedAttempts: attemptOutcome.attempts,
          remainingAttempts: attemptOutcome.remainingAttempts,
          maxAttempts: STAFF_MAX_FAILED_ATTEMPTS
        });
      }
    }

    // 5. No matching account or wrong password
    return res.status(401).json({ error: 'Invalid Email or Password.' });
  } catch (err) {
    console.error('Universal login error:', err);
    res.status(500).json({ error: 'Internal server error during login.' });
  }
});

// Admin Login
router.post('/admin/login', loginIpRateLimiter, async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }

  try {
    const cleanEmailInput = String(email).trim().toLowerCase();
    const override = await fetchAdminOverride();
    const overrideEmail = override?.email ? String(override.email).trim().toLowerCase() : '';

    const overridePrevEmail = override?.previousEmail ? String(override.previousEmail).trim().toLowerCase() : '';

    let { data: admin, error } = await supabase.from('admin').select('*').eq('email', cleanEmailInput).maybeSingle();
    if (!admin && overrideEmail && cleanEmailInput === overrideEmail) {
      const fallbackRes = await supabase.from('admin').select('*').limit(1).maybeSingle();
      admin = fallbackRes.data;
      error = fallbackRes.error;
    }
    if (admin && overrideEmail && cleanEmailInput !== overrideEmail && overridePrevEmail && String(admin.email || '').trim().toLowerCase() === overridePrevEmail) {
      admin = null;
    }
    if (error || !admin) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const adminLockKey = 'staff:admin_primary';
    const activeAdminLock = await getStaffLockStatus(adminLockKey);
    if (activeAdminLock && activeAdminLock.locked) {
      return res.status(429).json({
        error: `Admin login is locked due to 5 wrong password attempts. Please wait ${formatLockDurationText(activeAdminLock.remainingSeconds)} before trying again.`,
        lockedUntil: activeAdminLock.lockedUntil,
        remainingSeconds: activeAdminLock.remainingSeconds,
        lockType: 'staff',
        accountType: 'admin',
        identifier: cleanEmailInput,
        failedAttempts: STAFF_MAX_FAILED_ATTEMPTS,
        maxAttempts: STAFF_MAX_FAILED_ATTEMPTS
      });
    }

    const useDbDirectAdmin = Boolean(admin.email && String(admin.email).trim().toLowerCase() === cleanEmailInput && overrideEmail && cleanEmailInput !== overrideEmail);
    const effectiveHash = useDbDirectAdmin ? admin.password : (override?.passwordHash || admin.password);
    const isMatch = effectiveHash ? await bcrypt.compare(password, effectiveHash) : false;
    if (!isMatch) {
      const attemptOutcome = await recordStaffFailedAttempt(adminLockKey, 'Admin');
      if (attemptOutcome && attemptOutcome.locked) {
        return res.status(429).json({
          error: attemptOutcome.message,
          lockedUntil: attemptOutcome.lockedUntil,
          remainingSeconds: attemptOutcome.remainingSeconds,
          lockType: 'staff',
          accountType: 'admin',
          identifier: cleanEmailInput,
          failedAttempts: attemptOutcome.attempts,
          maxAttempts: STAFF_MAX_FAILED_ATTEMPTS
        });
      }
      return res.status(401).json({
        error: attemptOutcome ? attemptOutcome.message : 'Invalid email or password',
        lockType: 'staff',
        accountType: 'admin',
        failedAttempts: attemptOutcome?.attempts,
        remainingAttempts: attemptOutcome?.remainingAttempts,
        maxAttempts: STAFF_MAX_FAILED_ATTEMPTS
      });
    }

    await clearStaffFailedAttempts(adminLockKey);

    const adminEmail = (overrideEmail || admin.email || 'admin@ljcca.edu').toLowerCase();
    let fileSubjects = [];
    try {
      const p = path.join(__dirname, '../data/faculty_subjects.json');
      if (fs.existsSync(p)) {
        const map = JSON.parse(fs.readFileSync(p, 'utf8'));
        fileSubjects = map['admin_primary'] || map[adminEmail.toLowerCase()] || map[admin.id] || [];
      }
    } catch(e) {}

    const safeAdminEmail = toSafeFilterValue(adminEmail.toLowerCase());
    const { data: facMatch } = await supabase.from('faculty')
      .select('id')
      .or(`email.eq.${safeAdminEmail},username.eq.${safeAdminEmail}`)
      .maybeSingle();
    const facultyId = facMatch ? facMatch.id : admin.id;

    const assignedAdminRoles = getFacultyRoles(facultyId || 'admin_primary', adminEmail, adminEmail, 'ADMIN-01');
    const cleanAdminRoles = Array.from(new Set([...(assignedAdminRoles || ['admin', 'faculty']), 'admin']));
    const hasFacultyAccess = cleanAdminRoles.includes('faculty');

    const finalAdmin = {
      id: admin.id,
      faculty_id: facultyId,
      name: override && override.name ? override.name : admin.name,
      email: adminEmail,
      mobile: override && override.mobile !== undefined ? override.mobile : (admin.mobile || ''),
      department: 'BCA',
      subjects: fileSubjects,
      role: 'admin',
      roles: cleanAdminRoles,
      hasAdminAccess: true,
      hasFacultyAccess: hasFacultyAccess,
      isPrimaryAdmin: true,
      originalRole: 'admin'
    };

    const token = signJwtToken(buildAdminJwtPayload(finalAdmin));

    res.json({
      token,
      user: finalAdmin
    });
  } catch (err) {
    console.error('Admin login error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Student Login
router.post('/student/login', loginIpRateLimiter, async (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required' });
  }

  try {
    const cleanUsername = String(username).trim();
    const { data: student, error } = await supabase.from('students').select('*').eq('username', cleanUsername).maybeSingle();
    if (error || !student) {
      return res.status(401).json({ error: 'Invalid username or password' });
    }
    const pendingDeletedIds = await getPendingDeletedIdSet();
    if (pendingDeletedIds.has(String(student.id))) {
      return res.status(403).json({ error: 'Your student account has been deactivated by Admin.' });
    }

    const isStudentPasswordMatch = await verifyStudentPassword(password, student);

    if (!isStudentPasswordMatch) {
      return res.status(401).json({ error: 'Invalid username or password' });
    }



    const deviceId = String(req.body?.deviceId || req.body?.device_id || '').trim();
    if (!deviceId) {
      return res.status(400).json({ error: 'Device ID is required for student authentication.' });
    }
    let maxLockTime = 0;
    if (student.locked_until) {
      const sLock = parseInt(student.locked_until, 10);
      if (!isNaN(sLock) && Date.now() < sLock) {
        maxLockTime = Math.max(maxLockTime, sLock);
      }
    }

    // NOTE: Device-level lock removed intentionally.
    // Only the specific student's own lock is checked (above).

    if (maxLockTime > Date.now()) {
      const remainingSec = Math.ceil((maxLockTime - Date.now()) / 1000);
      const mins = Math.floor(remainingSec / 60);
      const secs = remainingSec % 60;
      const timeStr = `${mins}:${secs < 10 ? '0' : ''}${secs}`;
      return res.status(403).json({
        error: `Device / Account is locked due to security policy. Please wait ${timeStr} before signing in with any student account on this device.`,
        lockedUntil: maxLockTime,
        remainingSeconds: remainingSec
      });
    }

    // Single-Device Lock Enforcement:
    // 1. If student account is already bound to a specific device_id and request comes from a DIFFERENT device -> BLOCK LOGIN!
    if (student.device_id && deviceId && student.device_id !== deviceId) {
      return res.status(403).json({
        error: `This student account is bound to another registered device. You can only log in from your registered device. Please contact Admin to reset your Device ID.`
      });
    }

    // 2. Exclusive Device Registration Check:
    // If this physical device (deviceId) is already registered to ANOTHER student in DB -> BLOCK LOGIN!
    if (deviceId) {
      try {
        const { data: existingDeviceOwner } = await supabase
          .from('students')
          .select('id, name, enrollment_no')
          .eq('device_id', deviceId)
          .neq('id', student.id)
          .maybeSingle();

        if (existingDeviceOwner) {
          return res.status(403).json({
            error: `This device is already registered to another student account (${existingDeviceOwner.name} - ${existingDeviceOwner.enrollment_no}). Only 1 student account per device is allowed. Please contact Admin to reset device binding.`
          });
        }
      } catch (dCheckErr) {
        console.warn('Device owner check warning:', dCheckErr.message);
      }
    }

    // First-Time Login (or after Admin reset): Bind device_id to logged in student
    if (deviceId && !student.device_id) {
      try {
        await supabase.from('students').update({ device_id: deviceId }).eq('id', student.id);
      } catch (dErr) {
        console.warn('Supabase students table missing device_id column:', dErr.message);
      }
    }

    const resolvedStudentName = resolveStudentFullName(student) || student.name;
    const token = signJwtToken({
      id: student.id,
      username: student.username,
      email: student.email,
      name: resolvedStudentName,
      full_name: resolvedStudentName,
      enrollment_no: student.enrollment_no,
      course: student.course,
      department_short_name: resolveStudentDepartmentShortName(student.course),
      semester: student.semester,
      division: student.division,
      roll_no: student.roll_no,
      role: 'student'
    });

    res.json({
      token,
      user: {
        id: student.id,
        name: resolvedStudentName,
        full_name: resolvedStudentName,
        username: student.username,
        email: student.email,
        enrollment_no: student.enrollment_no,
        roll_no: student.roll_no,
        division: student.division,
        course: student.course,
        department_short_name: resolveStudentDepartmentShortName(student.course),
        semester: student.semester,
        mobile: student.mobile,
        dob: student.dob || student.date_of_birth || null,
        gender: student.gender || null,
        address: student.address || student.permanent_address || student.residence_address || null,
        profile_photo: student.profile_photo || student.photo || student.avatar || null,
        device_id: deviceId || student.device_id,
        role: 'student'
      }
    });
  } catch (err) {
    console.error('Student login error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Faculty Login
router.post('/faculty/login', loginIpRateLimiter, async (req, res) => {
  const { email, username, password } = req.body;
  const loginId = (email || username || '').trim();

  if (!loginId || !password) {
    return res.status(400).json({ error: 'Faculty email address and password are required' });
  }

  try {
    const safeLoginId = toSafeFilterValue(loginId);
    let { data: faculty, error } = await supabase
      .from('faculty')
      .select('*')
      .or(`email.eq.${safeLoginId},username.eq.${safeLoginId},employee_no.eq.${safeLoginId}`)
      .maybeSingle();

    if (error && (error.code === '42703' || error.message?.includes('employee_no'))) {
      const retry = await supabase
        .from('faculty')
        .select('*')
        .or(`email.eq.${safeLoginId},username.eq.${safeLoginId}`)
        .maybeSingle();
      faculty = retry.data;
      error = retry.error;
    }

    if (error || !faculty) {
      return res.status(401).json({ error: 'Invalid email address or password' });
    }

    const override = await fetchAdminOverride();
    const isPrimaryFac = isPrimaryAdminFacultyRow(faculty, override);
    const facLockKey = isPrimaryFac ? 'staff:admin_primary' : `staff:faculty:${String(faculty.id)}`;
    const facLabel = isPrimaryFac ? 'Admin' : 'Faculty';
    const activeFacLock = await getStaffLockStatus(facLockKey);
    if (activeFacLock && activeFacLock.locked) {
      return res.status(429).json({
        error: `${facLabel} login is locked due to 5 wrong password attempts. Please wait ${formatLockDurationText(activeFacLock.remainingSeconds)} before trying again.`,
        lockedUntil: activeFacLock.lockedUntil,
        remainingSeconds: activeFacLock.remainingSeconds,
        lockType: 'staff',
        accountType: facLabel.toLowerCase(),
        identifier: loginId.toLowerCase(),
        failedAttempts: STAFF_MAX_FAILED_ATTEMPTS,
        maxAttempts: STAFF_MAX_FAILED_ATTEMPTS
      });
    }

    const isMatch = bcrypt.compareSync(password, faculty.password);
    if (!isMatch) {
      const attemptOutcome = await recordStaffFailedAttempt(facLockKey, facLabel);
      if (attemptOutcome && attemptOutcome.locked) {
        return res.status(429).json({
          error: attemptOutcome.message,
          lockedUntil: attemptOutcome.lockedUntil,
          remainingSeconds: attemptOutcome.remainingSeconds,
          lockType: 'staff',
          accountType: facLabel.toLowerCase(),
          identifier: loginId.toLowerCase(),
          failedAttempts: attemptOutcome.attempts,
          maxAttempts: STAFF_MAX_FAILED_ATTEMPTS
        });
      }
      return res.status(401).json({
        error: attemptOutcome ? attemptOutcome.message : 'Invalid email address or password',
        lockType: 'staff',
        accountType: facLabel.toLowerCase(),
        failedAttempts: attemptOutcome?.attempts,
        remainingAttempts: attemptOutcome?.remainingAttempts,
        maxAttempts: STAFF_MAX_FAILED_ATTEMPTS
      });
    }

    await clearStaffFailedAttempts(facLockKey);

    const token = signJwtToken({
      id: faculty.id,
      username: faculty.username,
      name: faculty.name,
      employee_no: faculty.employee_no,
      role: 'faculty'
    });

    res.json({
      token,
      user: {
        id: faculty.id,
        name: faculty.name,
        username: faculty.username,
        employee_no: faculty.employee_no,
        department: faculty.department,
        mobile: faculty.mobile,
        role: 'faculty'
      }
    });
  } catch (err) {
    console.error('Faculty login error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Authentication Middleware
const authenticateJWT = (req, res, next) => {
  const authHeader = req.headers.authorization;

  if (authHeader) {
    const token = authHeader.split(' ')[1];

    if (!token || token.startsWith('fallback_admin_token')) {
      return res.status(401).json({ error: 'Invalid or legacy session. Please sign in with your updated Admin credentials.' });
    }

    jwt.verify(token, JWT_SECRET, async (err, user) => {
      if (err) {
        return res.status(403).json({ error: 'Forbidden. Invalid or expired token' });
      }
      try {
        if (await isTokenRevoked(user)) {
          return res.status(401).json({ error: 'Session expired due to a password change or reset. Please sign in again.' });
        }
      } catch (revErr) {
        console.error('Token revocation check error:', revErr);
      }
      req.user = user;
      next();
    });
  } else {
    res.status(401).json({ error: 'Unauthorized. Token required' });
  }
};

const isValidEmailAddress = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());

const resolvePrimaryAdminForSettings = async (reqUser, override) => {
  let { data: admin } = await supabase.from('admin').select('*').eq('id', reqUser.id).maybeSingle();
  if (!admin && reqUser.email) {
    const byEmail = await supabase.from('admin').select('*').eq('email', String(reqUser.email).trim().toLowerCase()).maybeSingle();
    admin = byEmail.data;
  }
  if (!admin && override?.email) {
    const byOverride = await supabase.from('admin').select('*').eq('email', String(override.email).trim().toLowerCase()).maybeSingle();
    admin = byOverride.data;
  }
  if (!admin) {
    const firstAdmin = await supabase.from('admin').select('*').limit(1).maybeSingle();
    admin = firstAdmin.data;
  }
  return admin;
};

const resolveFacultyForSettings = async (reqUser) => {
  let { data: faculty } = await supabase.from('faculty').select('*').eq('id', reqUser.id).maybeSingle();
  if (!faculty && reqUser.faculty_id) {
    const byFacId = await supabase.from('faculty').select('*').eq('id', reqUser.faculty_id).maybeSingle();
    faculty = byFacId.data;
  }
  if (!faculty && reqUser.email) {
    const safeEmail = toSafeFilterValue(String(reqUser.email).trim().toLowerCase());
    const byEmail = await supabase.from('faculty').select('*').or(`email.eq.${safeEmail},username.eq.${safeEmail}`).maybeSingle();
    faculty = byEmail.data;
  }
  return faculty;
};

const checkAdminEmailConflict = async (cleanAdminEmail, adminRow, override) => {
  const { data: existingAdmin } = await supabase
    .from('admin')
    .select('id')
    .eq('email', cleanAdminEmail)
    .maybeSingle();

  if (existingAdmin && (!adminRow || String(existingAdmin.id) !== String(adminRow.id))) {
    return 'Email address is already in use by another admin account';
  }

  const safeCleanAdminEmail = toSafeFilterValue(cleanAdminEmail);
  const { data: matchingFacs } = await supabase
    .from('faculty')
    .select('*')
    .or(`email.eq.${safeCleanAdminEmail},username.eq.${safeCleanAdminEmail}`);
  const conflictingFac = (matchingFacs || []).find(f => !isPrimaryAdminFacultyRow(f, override));
  if (conflictingFac) {
    return 'Email address is already in use by another faculty account';
  }
  return null;
};

const checkFacultyEmailConflict = async (cleanEmail, currentFac, override) => {
  if (!isPrimaryAdminFacultyRow(currentFac, override)) {
    const overrideEmail = override?.email ? String(override.email).trim().toLowerCase() : '';
    if (overrideEmail && cleanEmail === overrideEmail) {
      return 'Email address is already in use by admin account';
    }
    const { data: adminConflict } = await supabase
      .from('admin')
      .select('id')
      .eq('email', cleanEmail)
      .maybeSingle();
    if (adminConflict) {
      return 'Email address is already in use by admin account';
    }
  }

  const safeNewEmail = toSafeFilterValue(cleanEmail);
  const { data: existingFac } = await supabase
    .from('faculty')
    .select('id')
    .or(`email.eq.${safeNewEmail},username.eq.${safeNewEmail}`)
    .maybeSingle();

  if (existingFac && String(existingFac.id) !== String(currentFac.id)) {
    return 'Email address is already in use by another faculty account';
  }
  return null;
};

// Send 4-digit Gmail OTP for Admin / Faculty Settings actions (Email Change, Phone Change, Password Change, or Password Reset)
router.post('/send-settings-otp', authenticateJWT, settingsOtpRateLimiter, async (req, res) => {
  const { purpose, newEmail, newPhone, currentPassword, newPassword } = req.body || {};

  if (purpose !== 'email_change' && purpose !== 'phone_change' && purpose !== 'password_change' && purpose !== 'password_reset') {
    return res.status(400).json({ error: 'Invalid OTP purpose.' });
  }

  try {
    const override = await fetchAdminOverride();
    const isPrimaryAdmin = Boolean(req.user.role === 'admin' && (!req.user.isFacultyUser || req.user.isPrimaryAdmin));
    const isFacultyActor = Boolean(!isPrimaryAdmin && (req.user.role === 'faculty' || req.user.isFacultyUser || req.user.hasFacultyAccess));

    if (!isPrimaryAdmin && !isFacultyActor) {
      return res.status(403).json({ error: 'Gmail OTP verification via Settings is only available for Admin and Faculty accounts.' });
    }

    let subjectKey = '';
    let currentEmail = '';
    let currentPhone = '';
    let recipientName = req.user.name || 'User';
    let storedHash = '';
    let adminRow = null;
    let facultyRow = null;

    if (isPrimaryAdmin) {
      adminRow = await resolvePrimaryAdminForSettings(req.user, override);
      storedHash = override?.passwordHash || adminRow?.password || '';
      currentEmail = String(override?.email || adminRow?.email || req.user.email || '').trim().toLowerCase();
      currentPhone = String(override?.mobile !== undefined ? override.mobile : (adminRow?.mobile || req.user.mobile || '')).trim();
      recipientName = override?.name || adminRow?.name || req.user.name || 'Administrator';
      subjectKey = 'admin:primary';
    } else {
      facultyRow = await resolveFacultyForSettings(req.user);
      if (!facultyRow) {
        return res.status(404).json({ error: 'Faculty account not found' });
      }
      storedHash = facultyRow.password || '';
      currentEmail = String(facultyRow.email || facultyRow.username || req.user.email || '').trim().toLowerCase();
      currentPhone = String(facultyRow.mobile || req.user.mobile || '').trim();
      recipientName = facultyRow.name || req.user.name || 'Faculty';
      subjectKey = `faculty:${String(facultyRow.id)}`;
    }

    if (!isValidEmailAddress(currentEmail)) {
      return res.status(400).json({ error: 'A valid current Gmail address is not configured on this account.' });
    }

    if (purpose === 'email_change') {
      const cleanNewEmail = String(newEmail || '').trim().toLowerCase();
      if (!isValidEmailAddress(cleanNewEmail)) {
        return res.status(400).json({ error: 'Please enter a valid new Gmail address first.' });
      }
      if (cleanNewEmail === currentEmail) {
        return res.status(400).json({ error: 'New email matches your current email. No OTP required.' });
      }

      const conflictError = isPrimaryAdmin
        ? await checkAdminEmailConflict(cleanNewEmail, adminRow, override)
        : await checkFacultyEmailConflict(cleanNewEmail, facultyRow, override);

      if (conflictError) {
        return res.status(400).json({ error: conflictError });
      }

      const result = await issueSettingsOtp({
        subjectKey,
        purpose: 'email_change',
        targetEmail: currentEmail,
        recipientName,
        pendingEmail: cleanNewEmail
      });

      return res.json({
        success: true,
        ...result,
        message: `4-digit verification OTP sent to your current Gmail (${result.sentTo}).`
      });
    }

    if (purpose === 'phone_change') {
      const cleanNewPhone = String(newPhone || '').trim();
      const digitsOnly = cleanNewPhone.replace(/\D/g, '');
      if (!cleanNewPhone || digitsOnly.length < 7) {
        return res.status(400).json({ error: 'Please enter a valid new mobile number.' });
      }
      if (cleanNewPhone === currentPhone) {
        return res.status(400).json({ error: 'New phone number matches your current phone number.' });
      }

      const result = await issueSettingsOtp({
        subjectKey,
        purpose: 'phone_change',
        targetEmail: currentEmail,
        recipientName,
        pendingPhone: cleanNewPhone
      });

      return res.json({
        success: true,
        ...result,
        message: `4-digit phone verification OTP sent to your registered Gmail (${result.sentTo}).`
      });
    }

    // purpose === 'password_reset' (Forget Password inside authenticated Settings)
    if (purpose === 'password_reset') {
      const result = await issueSettingsOtp({
        subjectKey,
        purpose: 'password_reset',
        targetEmail: currentEmail,
        recipientName
      });

      return res.json({
        success: true,
        ...result,
        message: `4-digit password reset OTP sent to your registered Gmail (${result.sentTo}).`
      });
    }

    // purpose === 'password_change'
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Current password and new password are required before requesting OTP.' });
    }
    if (!storedHash || !bcrypt.compareSync(currentPassword, storedHash)) {
      return res.status(400).json({ error: 'Incorrect current password' });
    }

    const result = await issueSettingsOtp({
      subjectKey,
      purpose: 'password_change',
      targetEmail: currentEmail,
      recipientName
    });

    return res.json({
      success: true,
      ...result,
      message: `4-digit verification OTP sent to your registered Gmail (${result.sentTo}).`
    });
  } catch (err) {
    console.error('Send settings OTP error:', err);
    return res.status(err.statusCode || 500).json({
      error: err.message || 'Failed to send verification OTP.',
      ...(err.retryAfterSeconds ? { retryAfterSeconds: err.retryAfterSeconds } : {})
    });
  }
});

// Change / Reset password (Admin, Faculty & Student support)
router.post('/change-password', authenticateJWT, async (req, res) => {
  const { currentPassword, newPassword, otp, resetWithOtp } = req.body;
  const isStaffOtpReset = Boolean(resetWithOtp);

  if (!newPassword || (!isStaffOtpReset && !currentPassword)) {
    return res.status(400).json({
      error: isStaffOtpReset
        ? 'New password and verification OTP are required'
        : 'Current password and new password are required'
    });
  }

  try {
    const override = await fetchAdminOverride();

    if (req.user.role === 'admin' && (!req.user.isFacultyUser || req.user.isPrimaryAdmin)) {
      const admin = await resolvePrimaryAdminForSettings(req.user, override);

      const storedHash = override?.passwordHash || admin?.password;
      if (!storedHash) {
        return res.status(404).json({ error: 'Admin account not found' });
      }

      if (!isStaffOtpReset) {
        const isMatch = bcrypt.compareSync(currentPassword, storedHash);
        if (!isMatch) {
          return res.status(400).json({ error: 'Incorrect current password' });
        }
      }

      if (!otp || !String(otp).trim()) {
        return res.status(400).json({
          error: 'Please enter the 4-digit OTP sent to your registered Gmail to update your password.',
          otpRequired: true
        });
      }

      const otpCheck = await verifyAndConsumeSettingsOtp({
        subjectKey: 'admin:primary',
        purpose: isStaffOtpReset ? 'password_reset' : 'password_change',
        otp
      });
      if (!otpCheck.ok) {
        return res.status(400).json({ error: otpCheck.error, otpRequired: true });
      }

      const hashedNewPassword = bcrypt.hashSync(newPassword, 10);
      if (admin && admin.id) {
        await supabase.from('admin').update({ password: hashedNewPassword }).eq('id', admin.id);
      }
      await saveAdminOverride({ passwordHash: hashedNewPassword });
      const syncedAdminFac = await findAndSyncSingleAdminFacultyRow({
        adminEmail: override?.email || admin?.email || req.user.email || 'admin@ljcca.edu',
        name: override?.name || admin?.name || req.user.name,
        mobile: override?.mobile !== undefined ? override.mobile : (admin?.mobile || req.user.mobile || ''),
        passwordHash: hashedNewPassword,
        preferredId: req.user.faculty_id,
        override
      });

      const adminRevokeKeys = ['admin:primary'];
      if (req.user.faculty_id !== undefined && req.user.faculty_id !== null) {
        adminRevokeKeys.push(`faculty:${String(req.user.faculty_id)}`);
      }
      if (syncedAdminFac && syncedAdminFac.id !== undefined && syncedAdminFac.id !== null) {
        adminRevokeKeys.push(`faculty:${String(syncedAdminFac.id)}`);
      }
      await revokeTokensForSubject(Array.from(new Set(adminRevokeKeys)));

      const freshTokenPayload = { ...req.user };
      delete freshTokenPayload.iat;
      delete freshTokenPayload.exp;
      delete freshTokenPayload.tokenIssuedAtMs;
      const freshToken = signJwtToken(freshTokenPayload, '24h', Date.now() + 2);

      res.json({ message: 'Password updated successfully', token: freshToken });

    } else if (req.user.role === 'faculty' || (req.user.role === 'admin' && req.user.isFacultyUser)) {
      const faculty = await resolveFacultyForSettings(req.user);
      if (!faculty) {
        return res.status(404).json({ error: 'Faculty account not found' });
      }

      if (!isStaffOtpReset) {
        const isMatch = bcrypt.compareSync(currentPassword, faculty.password);
        if (!isMatch) {
          return res.status(400).json({ error: 'Incorrect current password' });
        }
      }

      if (!otp || !String(otp).trim()) {
        return res.status(400).json({
          error: 'Please enter the 4-digit OTP sent to your registered Gmail to update your password.',
          otpRequired: true
        });
      }

      const otpCheck = await verifyAndConsumeSettingsOtp({
        subjectKey: `faculty:${String(faculty.id)}`,
        purpose: isStaffOtpReset ? 'password_reset' : 'password_change',
        otp
      });
      if (!otpCheck.ok) {
        return res.status(400).json({ error: otpCheck.error, otpRequired: true });
      }

      const hashedNewPassword = bcrypt.hashSync(newPassword, 10);
      await supabase.from('faculty').update({
        password: hashedNewPassword,
        plain_password: newPassword
      }).eq('id', faculty.id);

      await revokeTokensForSubject(`faculty:${String(faculty.id)}`);

      const freshTokenPayload = { ...req.user };
      delete freshTokenPayload.iat;
      delete freshTokenPayload.exp;
      delete freshTokenPayload.tokenIssuedAtMs;
      const freshToken = signJwtToken(freshTokenPayload, '24h', Date.now() + 2);

      res.json({ message: 'Password updated successfully', token: freshToken });

    } else if (req.user.role === 'student') {
      const { data: student } = await supabase.from('students').select('*').eq('id', req.user.id).maybeSingle();
      const pendingDeletedIds = await getPendingDeletedIdSet();
      if (!student || pendingDeletedIds.has(String(student.id))) {
        return res.status(403).json({ error: 'Student account is no longer active' });
      }

      const isMatch = bcrypt.compareSync(currentPassword, student.password);
      if (!isMatch) {
        return res.status(400).json({ error: 'Incorrect current password' });
      }

      const hashedNewPassword = bcrypt.hashSync(newPassword, 10);
      await supabase.from('students').update({ 
        password: hashedNewPassword, 
        plain_password: newPassword 
      }).eq('id', req.user.id);
      
      await revokeTokensForSubject(`student:${String(req.user.id)}`);
      res.json({ message: 'Password updated successfully' });
    } else {
      return res.status(403).json({ error: 'Unauthorized role' });
    }

  } catch (err) {
    console.error('Change password error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Update profile details (Admin & Faculty support)
router.post('/update-profile', authenticateJWT, async (req, res) => {
  const { name, email, mobile, otp } = req.body;

  if (!name || !name.trim()) {
    return res.status(400).json({ error: 'Name is required' });
  }

  try {
    const override = await fetchAdminOverride();

    if (req.user.role === 'admin' && (!req.user.isFacultyUser || req.user.isPrimaryAdmin)) {
      if (!email || !email.trim()) {
        return res.status(400).json({ error: 'Email is required' });
      }

      const cleanAdminEmail = email.trim().toLowerCase();
      if (!isValidEmailAddress(cleanAdminEmail)) {
        return res.status(400).json({ error: 'Please enter a valid email address.' });
      }

      const adminRow = await resolvePrimaryAdminForSettings(req.user, override);
      const previousEmail = String(override?.email || adminRow?.email || req.user.email || 'admin@ljcca.edu').trim().toLowerCase();
      const previousMobile = String(override?.mobile !== undefined ? override.mobile : (adminRow?.mobile || req.user.mobile || '')).trim();
      const cleanAdminMobile = mobile !== undefined && mobile !== null ? String(mobile).trim() : '';
      const isEmailChanged = cleanAdminEmail !== previousEmail;
      const isMobileChanged = cleanAdminMobile !== previousMobile;

      if (isEmailChanged && isMobileChanged) {
        return res.status(400).json({ error: 'Please update email and phone number separately so each change can be OTP verified.' });
      }

      if (isEmailChanged) {
        const conflictError = await checkAdminEmailConflict(cleanAdminEmail, adminRow, override);
        if (conflictError) {
          return res.status(400).json({ error: conflictError });
        }

        if (!otp || !String(otp).trim()) {
          return res.status(400).json({
            error: 'Please enter the 4-digit OTP sent to your current Gmail to change your email address.',
            otpRequired: true
          });
        }

        const otpCheck = await verifyAndConsumeSettingsOtp({
          subjectKey: 'admin:primary',
          purpose: 'email_change',
          otp,
          expectedPendingEmail: cleanAdminEmail
        });
        if (!otpCheck.ok) {
          return res.status(400).json({ error: otpCheck.error, otpRequired: true });
        }
      } else if (isMobileChanged) {
        if (!otp || !String(otp).trim()) {
          return res.status(400).json({
            error: 'Please enter the 4-digit OTP sent to your registered Gmail to change your phone number.',
            otpRequired: true
          });
        }

        const otpCheck = await verifyAndConsumeSettingsOtp({
          subjectKey: 'admin:primary',
          purpose: 'phone_change',
          otp,
          expectedPendingPhone: cleanAdminMobile
        });
        if (!otpCheck.ok) {
          return res.status(400).json({ error: otpCheck.error, otpRequired: true });
        }
      }

      const updatedData = {
        name: name.trim(),
        email: cleanAdminEmail,
        mobile: cleanAdminMobile
      };

      if (adminRow && adminRow.id) {
        const adminDbUpdate = {
          name: updatedData.name,
          email: updatedData.email
        };
        if (Object.prototype.hasOwnProperty.call(adminRow, 'mobile')) {
          adminDbUpdate.mobile = updatedData.mobile;
        }
        const { error } = await supabase
          .from('admin')
          .update(adminDbUpdate)
          .eq('id', adminRow.id);

        if (error) {
          console.warn('Notice: Supabase admin update warning:', error.message);
        }
      }

      // Persist to both Supabase settings and local JSON override so email survives restarts and RLS
      const savedOverride = await saveAdminOverride({
        ...updatedData,
        previousEmail
      });

      // Update the SINGLE linked primary admin row in faculty & clean up any duplicate primary admin rows
      const syncedFac = await findAndSyncSingleAdminFacultyRow({
        adminEmail: cleanAdminEmail,
        name: updatedData.name,
        mobile: updatedData.mobile,
        passwordHash: savedOverride?.passwordHash || adminRow?.password || null,
        preferredId: req.user.faculty_id,
        override: savedOverride
      });

      // Migrate subject & role map email keys if email changed
      if (cleanAdminEmail !== previousEmail) {
        try {
          const subPath = path.join(__dirname, '../data/faculty_subjects.json');
          if (fs.existsSync(subPath)) {
            const subMap = JSON.parse(fs.readFileSync(subPath, 'utf8')) || {};
            if (subMap[previousEmail] && !subMap[cleanAdminEmail]) {
              subMap[cleanAdminEmail] = subMap[previousEmail];
              delete subMap[previousEmail];
              fs.writeFileSync(subPath, JSON.stringify(subMap, null, 2), 'utf8');
            }
          }
        } catch (e) {}
        try {
          const rolePath = path.join(__dirname, '../data/faculty_roles.json');
          if (fs.existsSync(rolePath)) {
            const roleMap = JSON.parse(fs.readFileSync(rolePath, 'utf8')) || {};
            if (roleMap[previousEmail] && !roleMap[cleanAdminEmail]) {
              roleMap[cleanAdminEmail] = roleMap[previousEmail];
              delete roleMap[previousEmail];
              fs.writeFileSync(rolePath, JSON.stringify(roleMap, null, 2), 'utf8');
            }
          }
        } catch (e) {}
      }

      const resolvedFacultyId = (syncedFac && syncedFac.id) ? syncedFac.id : (req.user.faculty_id || (adminRow ? adminRow.id : req.user.id));
      const assignedAdminRoles = getFacultyRoles(resolvedFacultyId || 'admin_primary', cleanAdminEmail, cleanAdminEmail, 'ADMIN-01');
      const cleanAdminRoles = Array.from(new Set([...(assignedAdminRoles || ['admin', 'faculty']), 'admin']));

      const newAdminUser = {
        id: adminRow ? adminRow.id : req.user.id,
        faculty_id: resolvedFacultyId,
        name: updatedData.name,
        email: updatedData.email,
        mobile: updatedData.mobile,
        department: 'BCA',
        role: 'admin',
        roles: cleanAdminRoles,
        hasAdminAccess: true,
        hasFacultyAccess: cleanAdminRoles.includes('faculty'),
        isPrimaryAdmin: true,
        originalRole: 'admin'
      };

      const token = signJwtToken(buildAdminJwtPayload(newAdminUser));

      notifyChange('FACULTY_CHANGED', { action: 'admin_profile_update' });
      notifyChange('DATA_CHANGED', { entity: 'faculty', action: 'admin_profile_update' });

      return res.json({
        message: 'Profile updated successfully',
        user: newAdminUser,
        token
      });

    } else if (req.user.role === 'faculty' || req.user.isFacultyUser || req.user.hasFacultyAccess) {
      if (!email || !email.trim()) {
        return res.status(400).json({ error: 'Email is required' });
      }

      const cleanEmail = email.trim().toLowerCase();
      if (!isValidEmailAddress(cleanEmail)) {
        return res.status(400).json({ error: 'Please enter a valid email address.' });
      }
      const cleanName = name.trim();
      const cleanMobile = mobile ? String(mobile).trim() : '';

      // Find faculty record in Supabase
      const currentFac = await resolveFacultyForSettings(req.user);

      if (!currentFac) {
        return res.status(404).json({ error: 'Faculty account not found' });
      }

      const oldEmail = (currentFac.email || '').toLowerCase();
      const oldUsername = (currentFac.username || '').toLowerCase();
      const currentAccountEmail = oldEmail || oldUsername || String(req.user.email || '').trim().toLowerCase();
      const previousFacMobile = String(currentFac.mobile || req.user.mobile || '').trim();
      const isFacultyEmailChanged = cleanEmail !== currentAccountEmail;
      const isFacultyMobileChanged = cleanMobile !== previousFacMobile;

      if (isFacultyEmailChanged && isFacultyMobileChanged) {
        return res.status(400).json({ error: 'Please update email and phone number separately so each change can be OTP verified.' });
      }

      // Check email uniqueness & verify OTP on registered Gmail if email or phone is changing
      if (isFacultyEmailChanged) {
        const conflictError = await checkFacultyEmailConflict(cleanEmail, currentFac, override);
        if (conflictError) {
          return res.status(400).json({ error: conflictError });
        }

        if (!otp || !String(otp).trim()) {
          return res.status(400).json({
            error: 'Please enter the 4-digit OTP sent to your current Gmail to change your email address.',
            otpRequired: true
          });
        }

        const otpCheck = await verifyAndConsumeSettingsOtp({
          subjectKey: `faculty:${String(currentFac.id)}`,
          purpose: 'email_change',
          otp,
          expectedPendingEmail: cleanEmail
        });
        if (!otpCheck.ok) {
          return res.status(400).json({ error: otpCheck.error, otpRequired: true });
        }
      } else if (isFacultyMobileChanged) {
        if (!otp || !String(otp).trim()) {
          return res.status(400).json({
            error: 'Please enter the 4-digit OTP sent to your registered Gmail to change your phone number.',
            otpRequired: true
          });
        }

        const otpCheck = await verifyAndConsumeSettingsOtp({
          subjectKey: `faculty:${String(currentFac.id)}`,
          purpose: 'phone_change',
          otp,
          expectedPendingPhone: cleanMobile
        });
        if (!otpCheck.ok) {
          return res.status(400).json({ error: otpCheck.error, otpRequired: true });
        }
      }

      // Update Supabase faculty record
      let updateObj = {
        name: cleanName,
        email: cleanEmail,
        username: cleanEmail,
        mobile: cleanMobile
      };

      let { error: updateErr } = await supabase
        .from('faculty')
        .update(updateObj)
        .eq('id', currentFac.id);

      if (updateErr && (updateErr.message?.includes('email') || updateErr.code === '42703' || updateErr.message?.includes('column'))) {
        console.warn('Supabase faculty table missing email column on update, retrying without email:', updateErr.message);
        delete updateObj.email;
        const retry = await supabase.from('faculty').update(updateObj).eq('id', currentFac.id);
        updateErr = retry.error;
      }

      if (updateErr) {
        console.error('Supabase update faculty error:', updateErr);
        return res.status(400).json({ error: updateErr.message || 'Failed to update faculty profile' });
      }

      // Preserve/sync roles and subjects maps for persistent configuration
      const rolesMap = loadFacultyRolesMap();
      const currentRoles = rolesMap[currentFac.id] || rolesMap[String(currentFac.id)] || (oldEmail ? rolesMap[oldEmail] : null) || (oldUsername ? rolesMap[oldUsername] : null) || ['faculty'];
      rolesMap[currentFac.id] = currentRoles;
      rolesMap[String(currentFac.id)] = currentRoles;
      rolesMap[cleanEmail] = currentRoles;
      if (currentFac.employee_no) rolesMap[currentFac.employee_no] = currentRoles;
      saveFacultyRolesMap(rolesMap);

      const subjectsMap = loadFacultySubjectsMap();
      const currentSubjects = subjectsMap[currentFac.id] || subjectsMap[String(currentFac.id)] || (oldEmail ? subjectsMap[oldEmail] : null) || (oldUsername ? subjectsMap[oldUsername] : null) || (currentFac.employee_no ? subjectsMap[currentFac.employee_no] : null) || [];
      if (Array.isArray(currentSubjects) && currentSubjects.length > 0) {
        subjectsMap[currentFac.id] = currentSubjects;
        subjectsMap[String(currentFac.id)] = currentSubjects;
        subjectsMap[cleanEmail] = currentSubjects;
        if (currentFac.employee_no) subjectsMap[currentFac.employee_no] = currentSubjects;
        saveFacultySubjectsMap(subjectsMap);
      }

      const assignedRoles = getFacultyRoles(currentFac.id, cleanEmail, cleanEmail, currentFac.employee_no);
      const hasAdminAccess = assignedRoles.includes('admin');
      const hasFacultyAccess = assignedRoles.includes('faculty') || !hasAdminAccess;

      const updatedFacUser = {
        id: currentFac.id,
        name: cleanName,
        username: cleanEmail,
        employee_no: currentFac.employee_no,
        department: currentFac.department ? String(currentFac.department).split('||SUB:')[0].trim() : 'BCA',
        mobile: cleanMobile,
        email: cleanEmail,
        subjects: currentSubjects,
        role: hasAdminAccess ? 'admin' : 'faculty',
        roles: assignedRoles,
        hasAdminAccess,
        hasFacultyAccess,
        isFacultyUser: true,
        originalRole: hasAdminAccess ? 'admin' : 'faculty'
      };

      const token = signJwtToken(updatedFacUser);

      notifyChange('FACULTY_CHANGED', { action: 'faculty_profile_update', facultyId: currentFac.id });

      return res.json({
        message: 'Profile updated successfully',
        user: updatedFacUser,
        token
      });

    } else {
      return res.status(403).json({ error: 'Profile update via this endpoint is not available for this role' });
    }
  } catch (err) {
    console.error('Update profile error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Check current user details with full profile details
router.get('/me', authenticateJWT, async (req, res) => {
  try {
    const isPrimaryAdminUser = req.user.isPrimaryAdmin === true || (req.user.role === 'admin' && !req.user.isFacultyUser) || req.user.email === 'admin@ljcca.edu' || String(req.user.id) === '78' || req.user.id === 'admin_primary';
    if (!isPrimaryAdminUser && req.user.role !== 'student' && (req.user.role === 'faculty' || req.user.isFacultyUser || req.user.faculty_id)) {
      const { data: faculty } = await supabase.from('faculty').select('*').eq('id', req.user.id).maybeSingle();
      if (faculty) {
        let deptName = faculty.department || '';
        let embeddedSubjects = [];
        if (deptName.includes('||SUB:')) {
          const parts = deptName.split('||SUB:');
          deptName = parts[0].trim();
          try {
            embeddedSubjects = JSON.parse(parts[1].split('||')[0]);
          } catch(e) {}
        }
        
        let fileSubjects = [];
        try {
          const fs = require('fs');
          const path = require('path');
          const p = path.join(__dirname, '../data/faculty_subjects.json');
          if (fs.existsSync(p)) {
            const map = JSON.parse(fs.readFileSync(p, 'utf8'));
            fileSubjects = map[faculty.id] ||
              map[String(faculty.id)] ||
              (faculty.employee_no && map[faculty.employee_no]) ||
              (faculty.employee_no && map[String(faculty.employee_no)]) ||
              (faculty.email && map[faculty.email.toLowerCase()]) ||
              (faculty.username && map[faculty.username.toLowerCase()]) ||
              [];
          }
        } catch(e) {}

        let dbColSubjects = [];
        if (faculty.subjects) {
          if (typeof faculty.subjects === 'string') {
            try { dbColSubjects = JSON.parse(faculty.subjects); } catch(e) {}
          } else if (Array.isArray(faculty.subjects)) {
            dbColSubjects = faculty.subjects;
          }
        }

        let assignedTableSubjects = await fetchSubjectsByFacultyIds([faculty.id]);

        const subMap = new Map();
        const mergeSub = (s) => {
          if (!s) return;
          const name = String(s.subjectName || s.name || s.subject_name || '').trim();
          if (!name) return;
          const shortName = String(s.shortName || s.short_name || s.shortCode || s.short_code || s.short || '').trim();
          const sem = String(s.semester || '1').replace(/\D/g, '') || '1';
          const code = (s.code || s.subjectCode || s.subject_code || s.subCode || '').toString().trim();
          const type = (s.type || s.subjectType || s.subject_type || 'Theory').toString().trim();
          const key = code ? `code_${code.toLowerCase()}_sem_${sem}_type_${type.toLowerCase()}` : `name_${name.toLowerCase()}_sem_${sem}_type_${type.toLowerCase()}`;
          const existing = subMap.get(key) || {};
          subMap.set(key, {
            ...existing,
            ...s,
            subjectName: name,
            shortName: shortName || existing.shortName || '',
            code: code || existing.code || '',
            subjectCode: code || existing.subjectCode || '',
            semester: sem,
            type: type || existing.type || 'Theory'
          });
        };

        if (Array.isArray(assignedTableSubjects) && assignedTableSubjects.length > 0) {
          assignedTableSubjects.forEach(mergeSub);
        }
        if (Array.isArray(dbColSubjects) && dbColSubjects.length > 0) {
          dbColSubjects.forEach(mergeSub);
        }
        if (Array.isArray(fileSubjects) && fileSubjects.length > 0) {
          fileSubjects.forEach(mergeSub);
        }
        if (Array.isArray(embeddedSubjects) && embeddedSubjects.length > 0) {
          embeddedSubjects.forEach(mergeSub);
        }
        const finalSubjects = Array.from(subMap.values());
        const assignedRoles = getFacultyRoles(faculty.id, faculty.email, faculty.username, faculty.employee_no);
        const hasAdminAccess = assignedRoles.includes('admin');
        const hasFacultyAccess = assignedRoles.includes('faculty') || !hasAdminAccess;

        return res.json({
          user: {
            id: faculty.id,
            name: faculty.name,
            username: faculty.username,
            employee_no: faculty.employee_no,
            department: deptName || 'BCA',
            mobile: faculty.mobile,
            email: faculty.email,
            subjects: finalSubjects,
            role: hasAdminAccess ? 'admin' : 'faculty',
            roles: assignedRoles,
            hasAdminAccess,
            hasFacultyAccess,
            isFacultyUser: true,
            originalRole: hasAdminAccess ? 'admin' : 'faculty'
          }
        });
      }
    } else if (req.user.role === 'student') {
      const { data: student } = await supabase.from('students').select('*').eq('id', req.user.id).maybeSingle();
      const pendingDeletedIds = await getPendingDeletedIdSet();
      if (student && !pendingDeletedIds.has(String(student.id))) {
        const resolvedStudentName = resolveStudentFullName(student);
        return res.json({
          user: {
            id: student.id,
            name: resolvedStudentName || student.name,
            full_name: resolvedStudentName || student.name,
            username: student.username,
            email: student.email,
            enrollment_no: student.enrollment_no,
            roll_no: student.roll_no,
            course: student.course,
            department_short_name: resolveStudentDepartmentShortName(student.course),
            semester: student.semester,
            division: student.division,
            mobile: student.mobile,
            dob: student.dob || student.date_of_birth || null,
            gender: student.gender || null,
            address: student.address || student.permanent_address || student.residence_address || null,
            profile_photo: student.profile_photo || student.photo || student.avatar || null,
            device_id: student.device_id,
            role: 'student'
          }
        });
      }
    } else if (req.user.role === 'admin') {
      const override = await fetchAdminOverride();
      const { data: dbAdminRow } = await supabase.from('admin').select('id, email').limit(1).maybeSingle();
      const activeAdminEmail = String((override && override.email) || dbAdminRow?.email || req.user.email || 'admin@ljcca.edu').trim().toLowerCase();
      const tokenEmail = String(req.user.email || '').trim().toLowerCase();
      if ((!req.user.isFacultyUser || req.user.isPrimaryAdmin) && activeAdminEmail && tokenEmail && tokenEmail !== activeAdminEmail) {
        return res.status(401).json({ error: 'Admin email was updated. Please sign in with your updated email.' });
      }
      const adminEmail = activeAdminEmail;
      const adminId = req.user.id;

      const { data: facMatch } = await supabase.from('faculty')
        .select('*')
        .or(`email.eq.${adminEmail.toLowerCase()},username.eq.${adminEmail.toLowerCase()}`)
        .maybeSingle();
      const facultyId = facMatch ? facMatch.id : req.user.id;

      let dbColSubjects = [];
      if (facMatch && facMatch.subjects) {
        if (typeof facMatch.subjects === 'string') {
          try { dbColSubjects = JSON.parse(facMatch.subjects); } catch(e) {}
        } else if (Array.isArray(facMatch.subjects)) {
          dbColSubjects = facMatch.subjects;
        }
      }

      const idsToCheck = Array.from(new Set([facultyId, adminId, '78', 78].filter(Boolean)));
      let assignedTableSubjects = await fetchSubjectsByFacultyIds(idsToCheck);

      let fileSubjects = [];
      try {
        const p = path.join(__dirname, '../data/faculty_subjects.json');
        if (fs.existsSync(p)) {
          const map = JSON.parse(fs.readFileSync(p, 'utf8'));
          fileSubjects = map['admin_primary'] || map[adminEmail.toLowerCase()] || map[adminId] || map[facultyId] || [];
        }
      } catch(e) {}

      const subMap = new Map();
      const mergeSub = (s) => {
        if (!s) return;
        const name = String(s.subjectName || s.name || s.subject_name || '').trim();
        if (!name) return;
        const shortName = String(s.shortName || s.short_name || s.shortCode || s.short_code || s.short || '').trim();
        const sem = String(s.semester || '1').replace(/\D/g, '') || '1';
        const code = (s.code || s.subjectCode || s.subject_code || s.subCode || '').toString().trim();
        const type = (s.type || s.subjectType || s.subject_type || 'Theory').toString().trim();
        const key = code ? `code_${code.toLowerCase()}_sem_${sem}_type_${type.toLowerCase()}` : `name_${name.toLowerCase()}_sem_${sem}_type_${type.toLowerCase()}`;
        const existing = subMap.get(key) || {};
        subMap.set(key, {
          ...existing,
          ...s,
          subjectName: name,
          shortName: shortName || existing.shortName || '',
          code: code || existing.code || '',
          subjectCode: code || existing.subjectCode || '',
          semester: sem,
          type: type || existing.type || 'Theory'
        });
      };

      if (Array.isArray(assignedTableSubjects) && assignedTableSubjects.length > 0) {
        assignedTableSubjects.forEach(mergeSub);
      }
      if (Array.isArray(dbColSubjects) && dbColSubjects.length > 0) {
        dbColSubjects.forEach(mergeSub);
      }
      if (Array.isArray(fileSubjects) && fileSubjects.length > 0) {
        fileSubjects.forEach(mergeSub);
      }

      const finalAdminSubjects = Array.from(subMap.values());

      const assignedAdminRoles = getFacultyRoles(facultyId || 'admin_primary', adminEmail, adminEmail, 'ADMIN-01');
      const cleanAdminRoles = Array.from(new Set([...(assignedAdminRoles || ['admin', 'faculty']), 'admin']));
      const hasFacultyAccess = cleanAdminRoles.includes('faculty');

      return res.json({
        user: {
          id: req.user.id,
          faculty_id: facultyId,
          name: override && override.name ? override.name : req.user.name,
          email: adminEmail,
          mobile: override && override.mobile !== undefined ? override.mobile : (req.user.mobile || ''),
          department: 'BCA',
          subjects: finalAdminSubjects,
          role: 'admin',
          roles: cleanAdminRoles,
          hasAdminAccess: true,
          hasFacultyAccess: hasFacultyAccess,
          isPrimaryAdmin: true,
          originalRole: 'admin'
        }
      });
    }

    res.json({ user: req.user });
  } catch (err) {
    console.error('Error fetching /me profile:', err);
    res.json({ user: req.user });
  }
});

router.post('/student/lock', authenticateJWT, async (req, res) => {
  if (req.user.role !== 'student') return res.status(403).json({ error: 'Students only' });
  try {
    await supabase.from('students').update({ locked_until: null }).eq('id', req.user.id);
    res.json({ success: true });
  } catch (err) {
    res.json({ success: true });
  }
});

router.post('/student/lockout', async (req, res) => {
  const { token: bodyToken } = req.body || {};
  const authHeader = req.headers.authorization;
  const headerToken = authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : null;
  const tokenStr = headerToken || bodyToken;

  if (!tokenStr) {
    return res.status(401).json({ error: 'Authentication required to lock student session' });
  }

  let decoded = null;
  try {
    decoded = jwt.verify(String(tokenStr), JWT_SECRET);
  } catch (e) {
    return res.status(403).json({ error: 'Invalid or expired session token' });
  }

  if (!decoded || decoded.role !== 'student' || !decoded.id) {
    return res.status(403).json({ error: 'Student session required' });
  }

  // Enforce fixed server-side lockout duration and target only the authenticated student
  const lockUntil = Date.now() + (3 * 60 * 1000);

  try {
    await supabase.from('students').update({ locked_until: lockUntil.toString() }).eq('id', decoded.id);

    // NOTE: Device-wide lock intentionally removed.
    // Locking by device_id was causing ALL students on that device to get locked,
    // which broke the 1-device-1-student policy. Only the specific student is locked now.

    return res.json({ success: true, lockedUntil: lockUntil });
  } catch (err) {
    console.error('Lockout update error:', err);
    return res.status(500).json({ error: 'Failed to apply lockout' });
  }
});

module.exports = {
  router,
  authenticateJWT
};

