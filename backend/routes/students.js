const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');
const { supabase } = require('../db');
const { authenticateJWT } = require('./auth');
const { notifyChange } = require('../syncEmitter');
const { revokeTokensForSubject } = require('../utils/tokenRevocation');
const attendanceRouter = require('./attendance');
const {
  getPendingDeletedIdSet,
  removePendingDeletedIds,
  clearAllPendingDeletedStudents
} = require('../utils/pendingDeletedStudents');

const dataDir = path.join(__dirname, '../data');

function cleanEnrollmentString(val) {
  if (val === undefined || val === null) return '';
  let str = String(val).trim();
  if (!str) return '';

  // Convert strict Excel numeric scientific notation without corrupting alphanumeric IDs like "24E101"
  if (/^[-+]?\d+\.\d+[eE][+-]?\d+$|^[-+]?\d+[eE][+-]\d+$/.test(str)) {
    const num = Number(str);
    if (!isNaN(num) && isFinite(num)) {
      str = Math.round(num).toString();
    }
  }

  // Strip trailing .0 from purely numeric float strings from Excel
  if (/^\d+\.0+$/.test(str)) {
    str = str.replace(/\.0+$/, '');
  }

  return str.replace(/[^A-Za-z0-9]/g, '');
}
const studentExtraFieldsFilePath = path.join(dataDir, 'student_extra_fields.json');
const sessionMetaFilePath = path.join(dataDir, 'session_meta.json');

if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

function normalizeStudentGender(val) {
  const clean = String(val || '').trim();
  if (!clean) return '';
  const lower = clean.toLowerCase();
  if (lower === 'm' || lower === 'male' || lower === 'boy') return 'Male';
  if (lower === 'f' || lower === 'female' || lower === 'girl') return 'Female';
  if (lower === 'o' || lower === 'other' || lower === 'others' || lower === 'non-binary' || lower === 'transgender') return 'Other';
  return clean;
}

function normalizeStudentDob(val) {
  const clean = String(val || '').trim();
  if (!clean) return '';

  // Already YYYY-MM-DD (or ISO timestamp starting with YYYY-MM-DD)
  const isoMatch = clean.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  // DD-MM-YYYY / DD/MM/YYYY / DD.MM.YYYY / M/D/YY
  const dmyMatch = clean.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (dmyMatch) {
    let [, p1, p2, y] = dmyMatch;
    if (y.length === 2) {
      const yy = Number(y);
      y = String(yy > 30 ? 1900 + yy : 2000 + yy);
    }
    const n1 = Number(p1);
    const n2 = Number(p2);
    let day = n1;
    let month = n2;
    if (n2 > 12 && n1 <= 12) {
      month = n1;
      day = n2;
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  return clean;
}

function isMissingStudentExtraColumnError(error) {
  if (!error) return false;
  const msg = String(error.message || '');
  return (
    (error.code === 'PGRST204' || error.code === '42703') &&
    (/\bgender\b/i.test(msg) || /\bdob\b/i.test(msg) || /\bemail\b/i.test(msg))
  );
}

function getLocalStudentExtraMap() {
  try {
    if (fs.existsSync(studentExtraFieldsFilePath)) {
      const parsed = JSON.parse(fs.readFileSync(studentExtraFieldsFilePath, 'utf8'));
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch (e) {}
  return {};
}

function saveLocalStudentExtraMap(map) {
  try {
    fs.writeFileSync(studentExtraFieldsFilePath, JSON.stringify(map || {}, null, 2), 'utf8');
  } catch (e) {}
}

async function fetchStudentExtraMap() {
  const localMap = getLocalStudentExtraMap();
  try {
    const { data, error } = await supabase
      .from('settings')
      .select('value')
      .eq('key', 'student_extra_profile_fields')
      .maybeSingle();

    if (!error && data && data.value) {
      const remoteMap = JSON.parse(data.value);
      if (remoteMap && typeof remoteMap === 'object') {
        const merged = { ...localMap, ...remoteMap };
        saveLocalStudentExtraMap(merged);
        return merged;
      }
    }
  } catch (e) {}
  return localMap;
}

async function persistStudentExtraMap(map) {
  saveLocalStudentExtraMap(map);
  try {
    await supabase
      .from('settings')
      .upsert({ key: 'student_extra_profile_fields', value: JSON.stringify(map || {}) }, { onConflict: 'key' });
  } catch (e) {}
}

function attachExtraFieldsToStudent(student, extraMap = {}) {
  if (!student) return student;
  const enrollKey = student.enrollment_no ? String(student.enrollment_no).trim() : '';
  const idKey = student.id !== undefined && student.id !== null ? `id:${String(student.id)}` : '';
  const extra = (enrollKey && extraMap[enrollKey]) || (idKey && extraMap[idKey]) || {};
  return {
    ...student,
    gender: normalizeStudentGender(student.gender || extra.gender || ''),
    dob: normalizeStudentDob(student.dob || extra.dob || '')
  };
}

/**
 * Permanently purge all traces of student(s) from database and local storage:
 * - attendance table (by student_id and enrollment_no)
 * - leaves table & local leaves.json (by student_id, enrollment_no, student_enrollment, email)
 * - notices table & local notices.json (by studentId, studentEnrollment, student_id, enrollment_no & readBy arrays)
 * - otp table (by email, mobile, enrollment_no)
 * - students table (parent record)
 */
async function purgeStudentRecordsBatch(targetIds) {
  if (!targetIds || targetIds.length === 0) return { dbStudentIds: [], enrollments: [] };

  // 1. Fetch target student metadata before deleting
  let targetStudents = [];
  try {
    const { data } = await supabase.from('students').select('id, enrollment_no, email, mobile').in('id', targetIds);
    if (data && data.length > 0) targetStudents = data;
  } catch (err) {
    console.warn('Error fetching student details for purge:', err.message);
  }

  const dbStudentIds = targetStudents.length > 0
    ? Array.from(new Set([...targetStudents.map(s => s.id), ...targetIds]))
    : targetIds;

  const enrollments = Array.from(new Set(
    targetStudents
      .map(s => s.enrollment_no)
      .filter(Boolean)
      .flatMap(e => [String(e).trim(), String(e).trim().toLowerCase(), String(e).trim().toUpperCase()])
  ));

  const emails = Array.from(new Set(
    targetStudents
      .map(s => s.email)
      .filter(Boolean)
      .flatMap(e => [String(e).trim(), String(e).trim().toLowerCase()])
  ));

  const mobiles = Array.from(new Set(
    targetStudents
      .map(s => s.mobile)
      .filter(Boolean)
      .map(m => String(m).trim())
  ));

  // 2. Parallel Child Table Deletions (ensures FK constraints never block hard delete)
  try {
    const childDeletions = [
      supabase.from('attendance').delete().in('student_id', dbStudentIds),
      supabase.from('leaves').delete().in('student_id', dbStudentIds),
      supabase.from('notices').delete().in('student_id', dbStudentIds),
      supabase.from('notices').delete().in('studentId', dbStudentIds),
      supabase.from('otp').delete().in('student_id', dbStudentIds)
    ];

    if (enrollments.length > 0) {
      childDeletions.push(supabase.from('attendance').delete().in('enrollment_no', enrollments));
      childDeletions.push(supabase.from('leaves').delete().in('enrollment_no', enrollments));
      childDeletions.push(supabase.from('leaves').delete().in('student_enrollment', enrollments));
      childDeletions.push(supabase.from('notices').delete().in('student_enrollment', enrollments));
      childDeletions.push(supabase.from('notices').delete().in('studentEnrollment', enrollments));
      childDeletions.push(supabase.from('notices').delete().in('enrollment_no', enrollments));
      childDeletions.push(supabase.from('otp').delete().in('enrollment_no', enrollments));
    }
    if (emails.length > 0) {
      childDeletions.push(supabase.from('leaves').delete().in('email', emails));
      childDeletions.push(supabase.from('otp').delete().in('email', emails));
    }
    if (mobiles.length > 0) {
      childDeletions.push(supabase.from('otp').delete().in('mobile', mobiles));
    }

    await Promise.allSettled(childDeletions);
  } catch (attErr) {
    console.warn('Child table deletion cleanup warning:', attErr.message);
  }

  // 3. Hard-delete parent row(s) from students table (checking returned Supabase error)
  const { error: delByIdErr } = await supabase.from('students').delete().in('id', dbStudentIds);
  if (delByIdErr) {
    console.error('Students hard deletion error by id:', delByIdErr);
    throw delByIdErr;
  }
  if (enrollments.length > 0) {
    const { error: delByEnrollErr } = await supabase.from('students').delete().in('enrollment_no', enrollments);
    if (delByEnrollErr) {
      console.error('Students hard deletion error by enrollment_no:', delByEnrollErr);
      throw delByEnrollErr;
    }
  }

  return { dbStudentIds, enrollments, emails };
}

async function purgeStudentRecords(studentIdList) {
  if (!studentIdList || !Array.isArray(studentIdList) || studentIdList.length === 0) return;

  const targetIds = Array.from(new Set(
    studentIdList
      .filter(id => id !== null && id !== undefined && String(id).trim() !== '')
      .map(id => (!isNaN(Number(id)) && String(id).trim() !== '' ? Number(id) : String(id).trim()))
  ));
  if (targetIds.length === 0) return;

  const allDeletedIds = [];
  const allEnrollments = [];
  const allEmails = [];

  // Process in small batches (80) so PostgREST .in() query URLs stay well below URI length limits
  const batchSize = 80;
  for (let i = 0; i < targetIds.length; i += batchSize) {
    const batch = targetIds.slice(i, i + batchSize);
    const { dbStudentIds, enrollments, emails } = await purgeStudentRecordsBatch(batch);
    allDeletedIds.push(...dbStudentIds);
    allEnrollments.push(...enrollments);
    allEmails.push(...emails);
  }

  const deletedIdSet = new Set(allDeletedIds.map(id => String(id)));
  const enrollmentSet = new Set(allEnrollments.map(e => String(e).toLowerCase()));
  const emailSet = new Set(allEmails.map(e => String(e).toLowerCase()));

  // Local file cleanups (leaves.json & notices.json)
  try {
    const leavesFilePath = path.join(__dirname, '../data/leaves.json');
    if (fs.existsSync(leavesFilePath)) {
      const content = fs.readFileSync(leavesFilePath, 'utf8');
      const leavesList = JSON.parse(content) || [];
      const filteredLeaves = leavesList.filter(l => {
        const sId = l.student_id;
        const eNo = l.enrollment_no || l.student_enrollment;
        const em = l.email;
        if (sId && deletedIdSet.has(String(sId))) return false;
        if (eNo && enrollmentSet.has(String(eNo).toLowerCase())) return false;
        if (em && emailSet.has(String(em).toLowerCase())) return false;
        return true;
      });
      fs.writeFileSync(leavesFilePath, JSON.stringify(filteredLeaves, null, 2), 'utf8');
    }
  } catch (localLeafErr) {
    console.warn('Local leaves.json purge warning:', localLeafErr.message);
  }

  try {
    const noticesFilePath = path.join(__dirname, '../data/notices.json');
    if (fs.existsSync(noticesFilePath)) {
      const content = fs.readFileSync(noticesFilePath, 'utf8');
      const noticesList = JSON.parse(content) || [];
      const updatedNotices = noticesList.filter(n => {
        const sId = n.studentId || n.student_id;
        const eNo = n.studentEnrollment || n.student_enrollment || n.enrollment_no;
        if (sId && deletedIdSet.has(String(sId))) return false;
        if (eNo && enrollmentSet.has(String(eNo).toLowerCase())) return false;
        return true;
      }).map(n => {
        if (Array.isArray(n.readBy)) {
          n.readBy = n.readBy.filter(rb => {
            const key = String(rb).toLowerCase();
            return !deletedIdSet.has(String(rb)) && !deletedIdSet.has(key) && !enrollmentSet.has(key) && !emailSet.has(key);
          });
        }
        return n;
      });
      fs.writeFileSync(noticesFilePath, JSON.stringify(updatedNotices, null, 2), 'utf8');
    }
  } catch (localNotErr) {
    console.warn('Local notices.json purge warning:', localNotErr.message);
  }

  await removePendingDeletedIds(allDeletedIds);

  if (allEnrollments.length > 0 || allDeletedIds.length > 0) {
    try {
      const extraMap = await fetchStudentExtraMap();
      let mapChanged = false;
      allEnrollments.forEach(enr => {
        if (extraMap[enr]) {
          delete extraMap[enr];
          mapChanged = true;
        }
      });
      allDeletedIds.forEach(id => {
        const key = `id:${String(id)}`;
        if (extraMap[key]) {
          delete extraMap[key];
          mapChanged = true;
        }
      });
      if (mapChanged) await persistStudentExtraMap(extraMap);
    } catch (e) {}
  }

  // Invalidate matrix cache & realtime broadcast sync
  try {
    if (typeof attendanceRouter.invalidateMatrixCache === 'function') {
      attendanceRouter.invalidateMatrixCache();
    }
    notifyChange('DATA_CHANGED', { entity: 'students', action: 'delete' });
    notifyChange('DATA_CHANGED', { entity: 'attendance', action: 'delete' });
    notifyChange('DATA_CHANGED', { entity: 'leaves', action: 'delete' });
  } catch (e) {}
}

/**
 * Reliably clear all rows from a Supabase table (checks errors and falls back to chunked ID deletion).
 */
async function clearAllRowsFromTable(tableName) {
  const { error: bulkErr } = await supabase.from(tableName).delete().not('id', 'is', null);
  if (bulkErr) {
    console.warn(`Bulk delete warning on ${tableName}:`, bulkErr.message);
  }
  for (let pass = 0; pass < 50; pass++) {
    const { data: remaining, error: checkErr } = await supabase.from(tableName).select('id').limit(500);
    if (checkErr || !remaining || remaining.length === 0) break;
    const remIds = remaining.map(r => r.id).filter(id => id !== null && id !== undefined);
    if (remIds.length === 0) break;
    const { error: delErr } = await supabase.from(tableName).delete().in('id', remIds);
    if (delErr) {
      console.warn(`Chunk delete warning on ${tableName}:`, delErr.message);
      break;
    }
  }
}

// Helper to generate a strong password meeting policy (min 8 chars, 1 uppercase, 1 digit, 1 special character)
function generatePassword() {
  const uppers = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const lowers = 'abcdefghijklmnopqrstuvwxyz';
  const digits = '0123456789';
  const specials = '@#$%&*!';

  let password = '';
  password += uppers.charAt(Math.floor(Math.random() * uppers.length));
  password += lowers.charAt(Math.floor(Math.random() * lowers.length));
  password += digits.charAt(Math.floor(Math.random() * digits.length));
  password += specials.charAt(Math.floor(Math.random() * specials.length));

  const all = uppers + lowers + digits + specials;
  for (let i = 4; i < 9; i++) {
    password += all.charAt(Math.floor(Math.random() * all.length));
  }
  return password.split('').sort(() => 0.5 - Math.random()).join('');
}

// Strong Password Validation Helper
function validateStrongPassword(pass) {
  if (!pass || String(pass).trim() === '') return { isValid: true };
  const trimmed = String(pass).trim();
  if (trimmed.length < 8) return { isValid: false, error: 'Password must be at least 8 characters long.' };
  if (!/[A-Z]/.test(trimmed)) return { isValid: false, error: 'Password must contain at least 1 uppercase letter (A-Z).' };
  if (!/[0-9]/.test(trimmed)) return { isValid: false, error: 'Password must contain at least 1 numeric digit (0-9).' };
  if (!/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(trimmed)) return { isValid: false, error: 'Password must contain at least 1 special character (e.g. @, #, $, !).' };
  return { isValid: true };
}

// Admin only middleware check
const requireAdmin = (req, res, next) => {
  if (req.user && req.user.role === 'admin') {
    next();
  } else {
    res.status(403).json({ error: 'Access denied. Admins only' });
  }
};

// GET all students (Paginated loop to fetch ALL students without 1000-row limit restriction)
router.get('/', authenticateJWT, async (req, res) => {
  if (req.user.role !== 'admin' && req.user.role !== 'faculty') {
    return res.status(403).json({ error: 'Access denied' });
  }
  try {
    let allStudents = [];
    let from = 0;
    const step = 1000;
    let hasMore = true;
    let hasNativeExtraCols = true;

    while (hasMore) {
      let { data: chunk, error } = await supabase.from('students')
        .select('id, enrollment_no, roll_no, division, gender, dob, name, email, course, semester, mobile, username, plain_password, device_id, locked_until')
        .range(from, from + step - 1);

      if (error && isMissingStudentExtraColumnError(error)) {
        hasNativeExtraCols = false;
        const retry = await supabase.from('students')
          .select('id, enrollment_no, roll_no, division, name, email, course, semester, mobile, username, plain_password, device_id, locked_until')
          .range(from, from + step - 1);
        chunk = retry.data;
        error = retry.error;
      }

      if (error) throw error;

      if (chunk && chunk.length > 0) {
        allStudents = allStudents.concat(chunk);
        from += step;
        if (chunk.length < step) hasMore = false;
      } else {
        hasMore = false;
      }
    }

    let pendingDeletedIds = await getPendingDeletedIdSet();
    if (pendingDeletedIds.size > 0 && req.query.includeDeleted !== 'true') {
      try {
        await purgeStudentRecords(Array.from(pendingDeletedIds));
        await clearAllPendingDeletedStudents();
        const purgedSet = new Set(Array.from(pendingDeletedIds));
        allStudents = (allStudents || []).filter(s => !purgedSet.has(String(s.id)));
        pendingDeletedIds = new Set();
      } catch (purgeErr) {
        console.warn('Auto-purge pending deleted students warning:', purgeErr.message);
      }
    }
    const visibleStudents = req.query.includeDeleted === 'true'
      ? (allStudents || [])
      : (allStudents || []).filter(s => !pendingDeletedIds.has(String(s.id)));

    const extraMap = await fetchStudentExtraMap();
    if (hasNativeExtraCols && visibleStudents.length > 0) {
      const rowsToBackfill = [];
      for (const row of visibleStudents) {
        const enrollKey = row.enrollment_no ? String(row.enrollment_no).trim() : '';
        const idKey = row.id !== undefined && row.id !== null ? `id:${String(row.id)}` : '';
        const mapped = (enrollKey && extraMap[enrollKey]) || (idKey && extraMap[idKey]) || null;
        if (!mapped) continue;

        const patch = {};
        if (
          Object.prototype.hasOwnProperty.call(row, 'gender') &&
          !String(row.gender || '').trim() &&
          String(mapped.gender || '').trim()
        ) {
          patch.gender = normalizeStudentGender(mapped.gender);
        }
        if (
          Object.prototype.hasOwnProperty.call(row, 'dob') &&
          !String(row.dob || '').trim() &&
          String(mapped.dob || '').trim()
        ) {
          patch.dob = normalizeStudentDob(mapped.dob);
        }
        if (Object.keys(patch).length > 0) {
          rowsToBackfill.push({ id: row.id, patch });
        }
      }
      if (rowsToBackfill.length > 0) {
        Promise.all(
          rowsToBackfill.map(({ id, patch }) => supabase.from('students').update(patch).eq('id', id))
        ).catch(() => {});
      }
    }

    const isAdminCaller = Boolean(req.user && (req.user.role === 'admin' || req.user.hasAdminAccess));
    const safeStudents = visibleStudents.map(({ password, plain_password, ...rest }) => {
      const enriched = attachExtraFieldsToStudent(rest, extraMap);
      return isAdminCaller ? { ...enriched, plain_password } : enriched;
    });
    safeStudents.sort((a, b) => {
      const semA = parseInt(a.semester, 10) || 0;
      const semB = parseInt(b.semester, 10) || 0;
      if (semA !== semB) return semA - semB;

      const divA = (a.division || '').trim().toUpperCase();
      const divB = (b.division || '').trim().toUpperCase();
      if (divA !== divB) return divA.localeCompare(divB);

      const rollA = String(a.roll_no || '').trim();
      const rollB = String(b.roll_no || '').trim();
      if (!rollA && !rollB) return String(a.name || '').localeCompare(String(b.name || ''));
      if (!rollA) return 1;
      if (!rollB) return -1;
      return rollA.localeCompare(rollB, undefined, { numeric: true, sensitivity: 'base' });
    });
    res.json(safeStudents);
  } catch (err) {
    console.error('Error fetching students:', err);
    res.status(500).json({ error: 'Failed to fetch students' });
  }
});

// POST add new student
router.post('/', authenticateJWT, requireAdmin, async (req, res) => {
  const { enrollment_no, roll_no, division, gender, dob, name, email, course, semester, mobile, password: customPassword } = req.body;

  if (!enrollment_no || !name || !email || !course || !semester || !mobile) {
    return res.status(400).json({ error: 'Enrollment Number, Student Name, Email ID, Course, Semester, and Mobile are required' });
  }

  const cleanEmail = email ? String(email).trim().toLowerCase() : '';
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return res.status(400).json({ error: 'Please enter a valid Email ID format (e.g. student@college.edu)' });
  }

  const cleanEnroll = String(enrollment_no).trim();
  if (!/^[A-Za-z0-9]+$/.test(cleanEnroll)) {
    return res.status(400).json({ error: 'Please enter a valid enrollment number (letters and digits only)' });
  }

  const cleanMobile = String(mobile).trim();
  if (!/^\d{10}$/.test(cleanMobile)) {
    return res.status(400).json({ error: 'Please enter valid 10-digit mobile number' });
  }

  const cleanSem = String(semester).trim();
  const cleanDiv = division ? String(division).trim().toUpperCase() : '';
  const cleanRoll = roll_no ? String(roll_no).trim() : '';
  const cleanGender = normalizeStudentGender(gender);
  const cleanDob = normalizeStudentDob(dob);

  if (customPassword && customPassword.trim() !== '') {
    const passCheck = validateStrongPassword(customPassword);
    if (!passCheck.isValid) return res.status(400).json({ error: passCheck.error });
  }

  const username = cleanEnroll.toLowerCase();
  const rawPassword = (customPassword && customPassword.trim() !== '') ? customPassword.trim() : cleanMobile;
  const hashedPassword = await bcrypt.hash(rawPassword, 10);

  try {
    const pendingDeletedIds = await getPendingDeletedIdSet();

    // 1. Check if enrollment number (or case-insensitive username) already exists
    const { data: existingEnroll } = await supabase.from('students')
      .select('id, name, enrollment_no')
      .or(`enrollment_no.eq.${cleanEnroll},username.eq.${username}`)
      .limit(1)
      .maybeSingle();

    if (existingEnroll) {
      if (pendingDeletedIds.has(String(existingEnroll.id))) {
        return res.status(400).json({ error: `Enrollment Number '${cleanEnroll}' belongs to a deleted student whose current-semester attendance record is preserved until next semester promotion.` });
      }
      return res.status(400).json({ error: `Student with Enrollment Number '${cleanEnroll}' already exists (${existingEnroll.name}).` });
    }

    // 2. Check if mobile number already exists for another student
    const { data: existingMobile } = await supabase.from('students')
      .select('id, name, enrollment_no, mobile')
      .eq('mobile', cleanMobile)
      .maybeSingle();

    if (existingMobile) {
      return res.status(400).json({ error: `Mobile number '${cleanMobile}' is already registered for student ${existingMobile.name} (Enrollment: ${existingMobile.enrollment_no}).` });
    }

    // 3. Check if email already exists for another student
    if (cleanEmail) {
      const { data: existingEmail } = await supabase.from('students')
        .select('id, name, enrollment_no, email')
        .ilike('email', cleanEmail)
        .maybeSingle();

      if (existingEmail) {
        return res.status(400).json({ error: `Email ID '${cleanEmail}' is already registered for student ${existingEmail.name} (Enrollment: ${existingEmail.enrollment_no}).` });
      }
    }

    // 4. Check if Roll Number already exists in the SAME semester and SAME division
    if (cleanRoll && cleanSem) {
      let rollQuery = supabase.from('students')
        .select('id, name, enrollment_no, roll_no, semester, division')
        .eq('semester', cleanSem)
        .eq('roll_no', cleanRoll);

      if (cleanDiv) {
        rollQuery = rollQuery.ilike('division', cleanDiv);
      }

      const { data: existingRolls } = await rollQuery;
      const activeExistingRolls = (existingRolls || []).filter(s => !pendingDeletedIds.has(String(s.id)));
      if (activeExistingRolls.length > 0) {
        const match = cleanDiv 
          ? activeExistingRolls.find(s => (s.division || '').trim().toUpperCase() === cleanDiv)
          : activeExistingRolls.find(s => !(s.division || '').trim());

        if (match) {
          const divLabel = cleanDiv ? `Division ${cleanDiv}` : 'General Division';
          return res.status(400).json({
            error: `Roll Number '${cleanRoll}' already exists in Semester ${cleanSem}, ${divLabel} (Assigned to: ${match.name} - ${match.enrollment_no}).`
          });
        }
      }
    }

    const newStudentObj = {
      enrollment_no: cleanEnroll,
      name: String(name).trim(),
      email: cleanEmail,
      course: String(course).trim(),
      semester: cleanSem,
      mobile: cleanMobile,
      username,
      password: hashedPassword,
      plain_password: rawPassword
    };
    if (cleanRoll) newStudentObj.roll_no = cleanRoll;
    if (cleanDiv) newStudentObj.division = cleanDiv;
    if (cleanGender) newStudentObj.gender = cleanGender;
    if (cleanDob) newStudentObj.dob = cleanDob;

    // Pre-insert cleanup for cleanEnroll to guarantee fresh zero-data student start
    if (cleanEnroll) {
      try {
        await supabase.from('attendance').delete().eq('enrollment_no', cleanEnroll);
        await supabase.from('leaves').delete().or(`enrollment_no.eq.${cleanEnroll},student_enrollment.eq.${cleanEnroll}`);
      } catch (e) {}
    }

    let { data: result, error } = await supabase.from('students').insert([newStudentObj]).select().single();

    if (error && isMissingStudentExtraColumnError(error)) {
      console.warn('Supabase students table missing optional column, retrying insert:', error.message);
      const retryObj = { ...newStudentObj };
      if (/email/i.test(String(error.message || ''))) delete retryObj.email;
      delete retryObj.gender;
      delete retryObj.dob;
      const retry = await supabase.from('students').insert([retryObj]).select().single();
      if (retry.error && (retry.error.message?.includes('email') || retry.error.code === '42703')) {
        delete retryObj.email;
        const retry2 = await supabase.from('students').insert([retryObj]).select().single();
        result = retry2.data;
        error = retry2.error;
      } else {
        result = retry.data;
        error = retry.error;
      }
    }

    if (error) throw error;

    if (cleanGender || cleanDob) {
      const extraMap = await fetchStudentExtraMap();
      const extraEntry = { gender: cleanGender, dob: cleanDob };
      extraMap[cleanEnroll] = extraEntry;
      if (result?.id !== undefined && result?.id !== null) {
        extraMap[`id:${String(result.id)}`] = extraEntry;
      }
      await persistStudentExtraMap(extraMap);
    }

    const returnedStudent = {
      id: result.id,
      enrollment_no: cleanEnroll,
      roll_no: result.roll_no || (cleanRoll || null),
      division: result.division || (cleanDiv || null),
      gender: result.gender || cleanGender || '',
      dob: result.dob || cleanDob || '',
      name: String(name).trim(),
      email: cleanEmail,
      course: String(course).trim(),
      semester: cleanSem,
      mobile: cleanMobile,
      username,
      plain_password: rawPassword,
      generatedPassword: rawPassword // Backward compatibility
    };

    res.status(201).json({
      message: 'Student added successfully',
      student: returnedStudent
    });
  } catch (err) {
    console.error('Error adding student:', err);
    if (err.code === 'PGRST204' || (err.message && err.message.includes('schema cache'))) {
      return res.status(400).json({
        error: "Supabase DB Error: 'division' (ya 'roll_no') column database table me nahi hai.\n\nKripya Supabase Dashboard -> SQL Editor me ye command run karein:\n\nALTER TABLE students ADD COLUMN IF NOT EXISTS roll_no TEXT;\nALTER TABLE students ADD COLUMN IF NOT EXISTS division TEXT;"
      });
    }
    res.status(500).json({ error: err.message || 'Failed to add student' });
  }
});

// PUT edit student
router.put('/:id', authenticateJWT, requireAdmin, async (req, res) => {
  const { id } = req.params;
  const { roll_no, division, gender, dob, name, email, course, semester, mobile, resetPassword, password } = req.body;

  if (!name || !course || !semester || !mobile) {
    return res.status(400).json({ error: 'Name, Course, Semester, and Mobile are required' });
  }

  const cleanEmail = email ? String(email).trim().toLowerCase() : '';
  if (cleanEmail !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return res.status(400).json({ error: 'Please enter a valid Email ID format (e.g. student@college.edu)' });
  }

  const cleanMobile = String(mobile).trim();
  if (!/^\d{10}$/.test(cleanMobile)) {
    return res.status(400).json({ error: 'Please enter valid 10-digit mobile number' });
  }

  const cleanSem = String(semester).trim();
  const cleanDiv = division ? String(division).trim().toUpperCase() : '';
  const cleanRoll = roll_no ? String(roll_no).trim() : '';
  const cleanGender = gender !== undefined ? normalizeStudentGender(gender) : undefined;
  const cleanDob = dob !== undefined ? normalizeStudentDob(dob) : undefined;

  try {
    const { data: student } = await supabase.from('students').select('*').eq('id', id).maybeSingle();
    if (!student) {
      return res.status(404).json({ error: 'Student not found' });
    }

    // 1. Check if mobile number already belongs to another student
    const { data: existingMobile } = await supabase.from('students')
      .select('id, name, enrollment_no, mobile')
      .eq('mobile', cleanMobile)
      .neq('id', id)
      .maybeSingle();

    if (existingMobile) {
      return res.status(400).json({ error: `Mobile number '${cleanMobile}' is already registered for student ${existingMobile.name} (Enrollment: ${existingMobile.enrollment_no}).` });
    }

    // 2. Check if email already belongs to another student
    if (cleanEmail) {
      const { data: existingEmail } = await supabase.from('students')
        .select('id, name, enrollment_no, email')
        .ilike('email', cleanEmail)
        .neq('id', id)
        .maybeSingle();

      if (existingEmail) {
        return res.status(400).json({ error: `Email ID '${cleanEmail}' is already registered for student ${existingEmail.name} (Enrollment: ${existingEmail.enrollment_no}).` });
      }
    }

    // 3. Check if Roll Number already exists in the SAME semester and SAME division for another student
    if (cleanRoll && cleanSem) {
      const pendingDeletedIds = await getPendingDeletedIdSet();
      let rollQuery = supabase.from('students')
        .select('id, name, enrollment_no, roll_no, semester, division')
        .eq('semester', cleanSem)
        .eq('roll_no', cleanRoll)
        .neq('id', id);

      if (cleanDiv) {
        rollQuery = rollQuery.ilike('division', cleanDiv);
      }

      const { data: existingRolls } = await rollQuery;
      const activeExistingRolls = (existingRolls || []).filter(s => !pendingDeletedIds.has(String(s.id)));
      if (activeExistingRolls.length > 0) {
        const match = cleanDiv 
          ? activeExistingRolls.find(s => (s.division || '').trim().toUpperCase() === cleanDiv)
          : activeExistingRolls.find(s => !(s.division || '').trim());

        if (match) {
          const divLabel = cleanDiv ? `Division ${cleanDiv}` : 'General Division';
          return res.status(400).json({
            error: `Roll Number '${cleanRoll}' already exists in Semester ${cleanSem}, ${divLabel} (Assigned to: ${match.name} - ${match.enrollment_no}).`
          });
        }
      }
    }

    let updateObj = {
      name: String(name).trim(),
      email: cleanEmail,
      course: String(course).trim(),
      semester: cleanSem,
      mobile: cleanMobile
    };
    if (student.hasOwnProperty('roll_no') || cleanRoll !== '') {
      updateObj.roll_no = cleanRoll !== '' ? cleanRoll : null;
    }
    if (student.hasOwnProperty('division') || cleanDiv !== '') {
      updateObj.division = cleanDiv !== '' ? cleanDiv : null;
    }
    if (cleanGender !== undefined && (student.hasOwnProperty('gender') || cleanGender !== '')) {
      updateObj.gender = cleanGender !== '' ? cleanGender : null;
    }
    if (cleanDob !== undefined && (student.hasOwnProperty('dob') || cleanDob !== '')) {
      updateObj.dob = cleanDob !== '' ? cleanDob : null;
    }
    let newPassword = null;

    if (password && password.trim() !== '') {
      newPassword = password.trim();
      const passCheck = validateStrongPassword(newPassword);
      if (!passCheck.isValid) return res.status(400).json({ error: passCheck.error });
      const hashedPassword = await bcrypt.hash(newPassword, 10);
      updateObj.password = hashedPassword;
      updateObj.plain_password = newPassword;
    } else if (resetPassword) {
      newPassword = generatePassword();
      const hashedPassword = await bcrypt.hash(newPassword, 10);
      updateObj.password = hashedPassword;
      updateObj.plain_password = newPassword;
    }

    let { error } = await supabase.from('students').update(updateObj).eq('id', id);

    if (error && isMissingStudentExtraColumnError(error)) {
      console.warn('Supabase students table missing optional column, retrying update:', error.message);
      const retryObj = { ...updateObj };
      if (/email/i.test(String(error.message || ''))) delete retryObj.email;
      delete retryObj.gender;
      delete retryObj.dob;
      const retry = await supabase.from('students').update(retryObj).eq('id', id);
      if (retry.error && (retry.error.message?.includes('email') || retry.error.code === '42703')) {
        delete retryObj.email;
        const retry2 = await supabase.from('students').update(retryObj).eq('id', id);
        error = retry2.error;
      } else {
        error = retry.error;
      }
    }

    if (error) throw error;

    if (newPassword) {
      await revokeTokensForSubject(`student:${String(student.id)}`);
    }

    const extraMap = await fetchStudentExtraMap();
    const existingExtra = extraMap[student.enrollment_no] || extraMap[`id:${String(student.id)}`] || {};
    const finalGender = cleanGender !== undefined ? cleanGender : normalizeStudentGender(student.gender || existingExtra.gender || '');
    const finalDob = cleanDob !== undefined ? cleanDob : normalizeStudentDob(student.dob || existingExtra.dob || '');
    if (cleanGender !== undefined || cleanDob !== undefined) {
      if (finalGender || finalDob) {
        const entry = { gender: finalGender, dob: finalDob };
        if (student.enrollment_no) extraMap[student.enrollment_no] = entry;
        extraMap[`id:${String(student.id)}`] = entry;
      } else {
        if (student.enrollment_no) delete extraMap[student.enrollment_no];
        delete extraMap[`id:${String(student.id)}`];
      }
      await persistStudentExtraMap(extraMap);
    }

    res.json({
      message: 'Student updated successfully',
      student: {
        id: student.id,
        enrollment_no: student.enrollment_no,
        roll_no: updateObj.roll_no !== undefined ? updateObj.roll_no : student.roll_no,
        division: updateObj.division !== undefined ? updateObj.division : student.division,
        gender: finalGender,
        dob: finalDob,
        name: updateObj.name,
        email: updateObj.email !== undefined ? updateObj.email : student.email,
        course: updateObj.course,
        semester: updateObj.semester,
        mobile: updateObj.mobile,
        username: student.username,
        device_id: updateObj.device_id !== undefined ? updateObj.device_id : student.device_id,
        plain_password: newPassword || student.plain_password,
        generatedPassword: newPassword // Will be null if not reset/modified
      }
    });
  } catch (err) {
    console.error('Error updating student:', err);
    if (err.code === 'PGRST204' || (err.message && err.message.includes('schema cache'))) {
      return res.status(400).json({
        error: "Supabase DB Error: 'division' (ya 'roll_no') column database table me nahi hai.\n\nKripya Supabase Dashboard -> SQL Editor me ye command run karein:\n\nALTER TABLE students ADD COLUMN IF NOT EXISTS roll_no TEXT;\nALTER TABLE students ADD COLUMN IF NOT EXISTS division TEXT;"
      });
    }
    res.status(500).json({ error: err.message || 'Failed to update student' });
  }
});

// POST bulk reset student device IDs (Must be defined BEFORE /:id/reset-device)
router.post('/bulk-reset-device', authenticateJWT, requireAdmin, async (req, res) => {
  const { studentIds, resetAll } = req.body;
  
  try {
    if (resetAll || !studentIds || !Array.isArray(studentIds) || studentIds.length === 0) {
      const { error } = await supabase
        .from('students')
        .update({ device_id: null, locked_until: null })
        .not('id', 'is', null);

      if (error) throw error;
      return res.json({ success: true, message: 'All student device bindings & lockouts reset successfully!' });
    }

    const chunkSize = 500;
    for (let i = 0; i < studentIds.length; i += chunkSize) {
      const chunk = studentIds.slice(i, i + chunkSize);
      const { error } = await supabase
        .from('students')
        .update({ device_id: null, locked_until: null })
        .in('id', chunk);

      if (error) throw error;
    }

    res.json({ success: true, message: `Device binding & lockout reset successfully for ${studentIds.length} student(s)!` });
  } catch (err) {
    console.error('Bulk reset device binding error:', err);
    res.status(500).json({ error: err.message || 'Failed to reset student device bindings.' });
  }
});

// POST reset single student device ID
router.post('/:id/reset-device', authenticateJWT, requireAdmin, async (req, res) => {
  const { id } = req.params;
  try {
    const { data: student } = await supabase.from('students').select('id, name, enrollment_no').eq('id', id).maybeSingle();
    if (!student) {
      return res.status(404).json({ error: 'Student not found' });
    }
    const { error } = await supabase.from('students').update({ device_id: null, locked_until: null }).eq('id', id);
    if (error) throw error;
    res.json({
      success: true,
      message: `Device ID for ${student.name} (${student.enrollment_no}) reset successfully. Student can now log in from a new device.`
    });
  } catch (err) {
    console.error('Error resetting device ID:', err);
    res.status(500).json({ error: err.message || 'Failed to reset device ID' });
  }
});
router.put('/:id/reset-device', authenticateJWT, requireAdmin, async (req, res) => {
  const { id } = req.params;
  try {
    const { error } = await supabase.from('students').update({ device_id: null, locked_until: null }).eq('id', id);
    if (error) throw error;
    res.json({ success: true, message: 'Device binding & lockout reset successfully!' });
  } catch (err) {
    console.error('Reset device binding error:', err);
    res.status(500).json({ error: err.message || 'Failed to reset student device binding.' });
  }
});

// POST import batch of students (High Performance Batch Validation & Insert)
router.post('/import', authenticateJWT, requireAdmin, async (req, res) => {
  const { students: importedList, allowedSemesters } = req.body;
  const passwordHashCache = new Map();

  if (!importedList || !Array.isArray(importedList) || importedList.length === 0) {
    return res.status(400).json({ error: 'Invalid data format. Non-empty array of students expected.' });
  }

  // Build a lookup set for allowed semesters if provided
  let allowedSemSet = null;
  if (Array.isArray(allowedSemesters) && allowedSemesters.length > 0) {
    allowedSemSet = new Set();
    allowedSemesters.forEach(s => {
      const str = String(s || '').trim();
      if (str) {
        allowedSemSet.add(str.toLowerCase());
        const digits = str.replace(/\D/g, '');
        if (digits) allowedSemSet.add(digits);
      }
    });
  }

  try {
    // 0. Permanently purge any legacy soft-deleted student records so their IDs/enrollments can be reused cleanly
    let pendingDeletedIds = await getPendingDeletedIdSet();
    if (pendingDeletedIds.size > 0) {
      await purgeStudentRecords(Array.from(pendingDeletedIds));
      await clearAllPendingDeletedStudents();
      pendingDeletedIds = new Set();
    }

    // 1. Fetch all existing students from DB for duplicate checking
    let allDbStudents = [];
    let from = 0;
    const step = 1000;
    let hasMore = true;
    while (hasMore) {
      const { data: chunk, error: fetchErr } = await supabase.from('students')
        .select('id, enrollment_no, roll_no, division, semester, mobile, email, name')
        .range(from, from + step - 1);
      if (fetchErr) throw fetchErr;
      if (chunk && chunk.length > 0) {
        allDbStudents = allDbStudents.concat(chunk);
        from += step;
        if (chunk.length < step) hasMore = false;
      } else {
        hasMore = false;
      }
    }

    const dbEnrollMap = new Map();
    const dbMobileMap = new Map();
    const dbEmailMap = new Map();
    const dbRollMap = new Map();

    for (const s of allDbStudents) {
      if (s.enrollment_no) dbEnrollMap.set(String(s.enrollment_no).trim().toLowerCase(), s);
      if (s.mobile) dbMobileMap.set(String(s.mobile).trim(), s);
      if (s.email && String(s.email).trim()) dbEmailMap.set(String(s.email).trim().toLowerCase(), s);
      if (s.roll_no && s.semester && !pendingDeletedIds.has(String(s.id))) {
        const key = `${String(s.semester).trim()}__${String(s.division || '').trim().toUpperCase()}__${String(s.roll_no).trim()}`;
        dbRollMap.set(key, s);
      }
    }

    const fileEnrollMap = new Map();
    const fileMobileMap = new Map();
    const fileEmailMap = new Map();
    const fileRollMap = new Map();

    const validRows = [];
    const errors = [];
    const sharedSalt = bcrypt.genSaltSync(4);

    for (let i = 0; i < importedList.length; i++) {
      const student = importedList[i];
      const rowNum = i + 1;
      const name = String(student.name || '').trim();
      const rawEnroll = student.enrollment_no;
      const rawMobile = student.mobile;
      const rawEmail = student.email;
      const rawSem = student.semester;
      const rawDiv = student.division;
      const rawRoll = student.roll_no;
      const rawCourse = student.course;

      if (!rawEnroll || !name || !rawCourse || !rawSem || !rawMobile) {
        errors.push(`Row ${rowNum} (${name || 'Unnamed'}): Missing required fields (Enrollment No, Name, Course, Semester, or Mobile).`);
        continue;
      }

      const cleanEnroll = cleanEnrollmentString(rawEnroll);

      if (!cleanEnroll || !/^[A-Za-z0-9]+$/.test(cleanEnroll)) {
        errors.push(`Row ${rowNum} (${name}): Invalid Enrollment Number "${rawEnroll}". Enrollment number can contain letters and digits only.`);
        continue;
      }

      let cleanMobile = String(rawMobile).trim().replace(/\D/g, '');
      if (!cleanMobile || !/^\d{10}$/.test(cleanMobile)) {
        errors.push(`Row ${rowNum} (${name}): Invalid Mobile Number "${rawMobile}". Mobile number must be exactly 10 digits.`);
        continue;
      }

      const cleanEmail = rawEmail ? String(rawEmail).trim().toLowerCase() : '';
      if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        errors.push(`Row ${rowNum} (${name}): Invalid Email ID format "${rawEmail}".`);
        continue;
      }

      const cleanSem = String(rawSem).trim();
      const cleanSemLower = cleanSem.toLowerCase();
      const cleanSemDigits = cleanSem.replace(/\D/g, '');

      if (allowedSemSet && allowedSemSet.size > 0) {
        const isSemAllowed = allowedSemSet.has(cleanSemLower) || (cleanSemDigits && allowedSemSet.has(cleanSemDigits));
        if (!isSemAllowed) {
          errors.push(`Row ${rowNum} (${name}): Semester '${rawSem}' is not available in configured semester options. Bulk upload only allows adding students for active semester options.`);
          continue;
        }
      }

      const cleanDiv = rawDiv ? String(rawDiv).trim().toUpperCase() : '';
      const cleanRoll = rawRoll ? String(rawRoll).trim() : '';
      const cleanGender = normalizeStudentGender(student.gender);
      const cleanDob = normalizeStudentDob(student.dob);

      const enrollKey = cleanEnroll.toLowerCase();

      // Check 1: In-file duplicate Enrollment No
      if (fileEnrollMap.has(enrollKey)) {
        const prev = fileEnrollMap.get(enrollKey);
        errors.push(`Row ${rowNum} (${name}): Duplicate Enrollment Number '${cleanEnroll}' in file (Same as Row ${prev.rowNum} - ${prev.name}).`);
        continue;
      }

      // Check 2: In-file duplicate Mobile No
      if (fileMobileMap.has(cleanMobile)) {
        const prev = fileMobileMap.get(cleanMobile);
        errors.push(`Row ${rowNum} (${name}): Duplicate Mobile Number '${cleanMobile}' in file (Same as Row ${prev.rowNum} - ${prev.name}).`);
        continue;
      }

      // Check 3: In-file duplicate Email ID
      if (cleanEmail && fileEmailMap.has(cleanEmail)) {
        const prev = fileEmailMap.get(cleanEmail);
        errors.push(`Row ${rowNum} (${name}): Duplicate Email ID '${cleanEmail}' in file (Same as Row ${prev.rowNum} - ${prev.name}).`);
        continue;
      }

      // Check 4: In-file duplicate Roll No in same Semester & Division
      if (cleanRoll && cleanSem) {
        const rollKey = `${cleanSem}__${cleanDiv}__${cleanRoll}`;
        if (fileRollMap.has(rollKey)) {
          const prev = fileRollMap.get(rollKey);
          const divLabel = cleanDiv ? `Division ${cleanDiv}` : 'General Division';
          errors.push(`Row ${rowNum} (${name}): Duplicate Roll Number '${cleanRoll}' in Semester ${cleanSem}, ${divLabel} in file (Same as Row ${prev.rowNum} - ${prev.name}).`);
          continue;
        }
        fileRollMap.set(rollKey, { rowNum, name });
      }

      fileEnrollMap.set(enrollKey, { rowNum, name });
      fileMobileMap.set(cleanMobile, { rowNum, name });
      if (cleanEmail) fileEmailMap.set(cleanEmail, { rowNum, name });

      // Check 5: Database duplicate Enrollment No
      if (dbEnrollMap.has(enrollKey)) {
        const existing = dbEnrollMap.get(enrollKey);
        errors.push(`Row ${rowNum} (${name}): Enrollment Number '${cleanEnroll}' already exists in database for student '${existing.name}'.`);
        continue;
      }

      // Check 6: Database duplicate Mobile No
      if (dbMobileMap.has(cleanMobile)) {
        const existing = dbMobileMap.get(cleanMobile);
        errors.push(`Row ${rowNum} (${name}): Mobile Number '${cleanMobile}' is already registered in database for student '${existing.name}' (Enrollment: ${existing.enrollment_no}).`);
        continue;
      }

      // Check 7: Database duplicate Email ID
      if (cleanEmail && dbEmailMap.has(cleanEmail)) {
        const existing = dbEmailMap.get(cleanEmail);
        errors.push(`Row ${rowNum} (${name}): Email ID '${cleanEmail}' is already registered in database for student '${existing.name}' (Enrollment: ${existing.enrollment_no}).`);
        continue;
      }

      // Check 8: Database duplicate Roll No in same Semester & Division
      if (cleanRoll && cleanSem) {
        const rollKey = `${cleanSem}__${cleanDiv}__${cleanRoll}`;
        if (dbRollMap.has(rollKey)) {
          const existing = dbRollMap.get(rollKey);
          const divLabel = cleanDiv ? `Division ${cleanDiv}` : 'General Division';
          errors.push(`Row ${rowNum} (${name}): Roll Number '${cleanRoll}' already exists in Semester ${cleanSem}, ${divLabel} in database for student '${existing.name}' (Enrollment: ${existing.enrollment_no}).`);
          continue;
        }
      }

      const username = cleanEnroll.toLowerCase();
      const rawPassword = cleanMobile;
      if (!passwordHashCache.has(rawPassword)) {
        passwordHashCache.set(rawPassword, bcrypt.hashSync(rawPassword, sharedSalt));
      }
      const hashedPassword = passwordHashCache.get(rawPassword);

      const importObj = {
        enrollment_no: cleanEnroll,
        name,
        course: String(rawCourse).trim(),
        semester: cleanSem,
        mobile: cleanMobile,
        username,
        password: hashedPassword,
        plain_password: rawPassword
      };
      if (cleanEmail) importObj.email = cleanEmail;
      if (cleanRoll) importObj.roll_no = cleanRoll;
      if (cleanDiv) importObj.division = cleanDiv;
      if (cleanGender) importObj.gender = cleanGender;
      if (cleanDob) importObj.dob = cleanDob;

      validRows.push(importObj);
    }

    // If there are ANY errors or duplicate conflicts, reject the entire import and return descriptive errors
    if (errors.length > 0) {
      return res.status(400).json({
        error: `Bulk Upload failed: ${errors.length} duplicate/validation issue(s) detected. No records were saved.`,
        errors,
        totalErrors: errors.length
      });
    }

    // High performance chunked insertion (ensure uniform keys per chunk if optional columns differ)
    const chunkSize = 500;
    let successCount = 0;
    for (let c = 0; c < validRows.length; c += chunkSize) {
      const chunk = validRows.slice(c, c + chunkSize);
      const allKeys = Array.from(new Set(chunk.flatMap(r => Object.keys(r))));
      const normalizedChunk = chunk.map(row => {
        const uniform = {};
        allKeys.forEach(k => {
          uniform[k] = row[k] !== undefined ? row[k] : null;
        });
        return uniform;
      });

      let { error: insertErr } = await supabase.from('students').insert(normalizedChunk);

      if (insertErr && isMissingStudentExtraColumnError(insertErr)) {
        const sanitizedChunk = normalizedChunk.map(({ gender, dob, ...rest }) => rest);
        const retry = await supabase.from('students').insert(sanitizedChunk);
        if (retry.error && (retry.error.message?.includes('email') || retry.error.code === '42703')) {
          const sanitizedChunk2 = sanitizedChunk.map(({ email, ...rest }) => rest);
          const retry2 = await supabase.from('students').insert(sanitizedChunk2);
          insertErr = retry2.error;
        } else {
          insertErr = retry.error;
        }
      }

      if (insertErr) {
        console.error('Batch insert chunk error:', insertErr);
        throw insertErr;
      }
      successCount += chunk.length;
    }

    // Persist any gender / dob values to fallback store after DB insert succeeds
    const rowsWithExtra = validRows.filter(r => r.gender || r.dob);
    if (rowsWithExtra.length > 0) {
      const extraMap = await fetchStudentExtraMap();
      rowsWithExtra.forEach(r => {
        extraMap[r.enrollment_no] = {
          gender: r.gender || '',
          dob: r.dob || ''
        };
      });
      await persistStudentExtraMap(extraMap);
    }

    res.json({
      message: `Successfully imported ${successCount} student records!`,
      successCount
    });
  } catch (err) {
    console.error('Import process error:', err);
    res.status(500).json({ error: err.message || 'Failed to process student import batch.' });
  }
});

// POST bulk delete students (Hard-delete students and all associated records immediately)
router.post('/bulk-delete', authenticateJWT, requireAdmin, async (req, res) => {
  const { studentIds } = req.body;

  if (!studentIds || !Array.isArray(studentIds) || studentIds.length === 0) {
    return res.status(400).json({ error: 'No student IDs provided for deletion.' });
  }

  try {
    const cleanIds = Array.from(new Set(
      studentIds
        .filter(id => id !== null && id !== undefined && String(id).trim() !== '')
        .map(id => (!isNaN(Number(id)) ? Number(id) : String(id).trim()))
    ));

    await purgeStudentRecords(cleanIds);

    res.json({
      success: true,
      message: `Successfully permanently deleted ${studentIds.length} student(s).`
    });
  } catch (err) {
    console.error('Bulk delete error:', err);
    res.status(500).json({ error: err.message || 'Failed to delete selected students.' });
  }
});

// DELETE single student (Hard-delete student and all associated records immediately)
router.delete('/:id', authenticateJWT, requireAdmin, async (req, res) => {
  const { id } = req.params;

  try {
    await purgeStudentRecords([id]);
    res.json({
      success: true,
      message: 'Student permanently deleted from database.'
    });
  } catch (err) {
    console.error('Error deleting student:', err);
    res.status(500).json({ error: err.message || 'Failed to delete student' });
  }
});

// POST promote all students to next semester (Sem 1..7 -> +1, Sem 8 -> Delete, Purge pending deleted students & clear old semester logs/sessions)
router.post('/promote', authenticateJWT, requireAdmin, async (req, res) => {
  try {
    const pendingDeletedIds = await getPendingDeletedIdSet();

    let allStudents = [];
    let from = 0;
    const step = 1000;
    let hasMore = true;

    while (hasMore) {
      const { data: chunk, error } = await supabase.from('students')
        .select('id, enrollment_no, semester')
        .range(from, from + step - 1);

      if (error) throw error;
      if (chunk && chunk.length > 0) {
        allStudents = allStudents.concat(chunk);
        from += step;
        if (chunk.length < step) hasMore = false;
      } else {
        hasMore = false;
      }
    }

    const activeStudents = (allStudents || []).filter(s => !pendingDeletedIds.has(String(s.id)));
    const pendingDeleteList = Array.from(new Set([
      ...Array.from(pendingDeletedIds),
      ...(allStudents || []).filter(s => pendingDeletedIds.has(String(s.id))).map(s => s.id)
    ]));

    if (activeStudents.length === 0 && pendingDeleteList.length === 0) {
      return res.status(400).json({ error: 'No student accounts found to promote.' });
    }

    const sem8StudentIds = [];
    const promoMap = {};

    activeStudents.forEach(s => {
      const semNum = parseInt(String(s.semester || '').replace(/\D/g, ''), 10);
      if (semNum >= 8) {
        sem8StudentIds.push(s.id);
      } else if (!isNaN(semNum) && semNum >= 1 && semNum < 8) {
        if (!promoMap[semNum]) promoMap[semNum] = [];
        promoMap[semNum].push(s.id);
      }
    });

    let deletedMidSemCount = 0;
    let graduatedCount = 0;
    let promotedCount = 0;

    // 1. Permanently purge all students deleted during the previous semester
    if (pendingDeleteList.length > 0) {
      const chunkSize = 500;
      for (let i = 0; i < pendingDeleteList.length; i += chunkSize) {
        const chunkIds = pendingDeleteList.slice(i, i + chunkSize);
        await purgeStudentRecords(chunkIds);
      }
      deletedMidSemCount = pendingDeleteList.length;
    }
    await clearAllPendingDeletedStudents();

    // 2. Delete Sem 8 students and all associated records permanently
    if (sem8StudentIds.length > 0) {
      const chunkSize = 500;
      for (let i = 0; i < sem8StudentIds.length; i += chunkSize) {
        const chunkIds = sem8StudentIds.slice(i, i + chunkSize);
        await purgeStudentRecords(chunkIds);
      }
      graduatedCount = sem8StudentIds.length;
    }

    // 3. Promote active Sem 7 to 8, 6 to 7, ... 1 to 2 (descending order to avoid overlap)
    for (let sem = 7; sem >= 1; sem--) {
      const idsToPromote = promoMap[sem];
      if (idsToPromote && idsToPromote.length > 0) {
        const nextSemStr = String(sem + 1);
        const chunkSize = 500;
        for (let i = 0; i < idsToPromote.length; i += chunkSize) {
          const chunkIds = idsToPromote.slice(i, i + chunkSize);
          await supabase.from('students').update({ semester: nextSemStr }).in('id', chunkIds);
        }
        promotedCount += idsToPromote.length;
      }
    }

    // 4. Completely clear all old attendance logs, QR sessions, OTP codes, session metadata, and matrix cache
    try {
      try {
        await supabase.from('attendance').update({ qr_session_id: null, otp_id: null }).not('id', 'is', null);
      } catch (e) {}
      await clearAllRowsFromTable('attendance');
      await clearAllRowsFromTable('qr_sessions');
      await clearAllRowsFromTable('otp');
    } catch (cleanErr) {
      console.warn('Warning clearing old sessions on promotion:', cleanErr.message);
    }

    try {
      fs.writeFileSync(sessionMetaFilePath, JSON.stringify({}, null, 2), 'utf8');
    } catch (e) {}

    try {
      if (typeof attendanceRouter.invalidateMatrixCache === 'function') {
        attendanceRouter.invalidateMatrixCache();
      }
      notifyChange('DATA_CHANGED', { entity: 'all', action: 'promote' });
    } catch (e) {}

    const parts = [`Successfully promoted ${promotedCount} student(s) to the next semester.`];
    if (graduatedCount > 0) parts.push(`${graduatedCount} Semester 8 student(s) graduated & removed.`);
    if (deletedMidSemCount > 0) parts.push(`${deletedMidSemCount} archived deleted student record(s) permanently cleared.`);
    parts.push('All old semester attendance logs and session folders cleared.');

    res.json({
      success: true,
      promotedCount,
      graduatedCount,
      deletedMidSemCount,
      message: parts.join(' ')
    });
  } catch (err) {
    console.error('Promotion error:', err);
    res.status(500).json({ error: err.message || 'Failed to promote students.' });
  }
});

module.exports = router;



