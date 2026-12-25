const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const { supabase } = require('../db');
const { authenticateJWT } = require('./auth');
const { notifyChange } = require('../syncEmitter');
const { getPendingDeletedIdSet } = require('../utils/pendingDeletedStudents');
const { consumeRateWindow, checkRateWindowBlocked, clearRateWindow } = require('../utils/rateLimiter');

// Middleware to restrict to admins or faculty
const requireAdmin = (req, res, next) => {
  if (req.user && (req.user.role === 'admin' || req.user.role === 'faculty' || req.user.isFacultyUser || req.user.hasAdminAccess || req.user.hasFacultyAccess)) {
    next();
  } else {
    res.status(403).json({ error: 'Access denied. Admins or Faculty only' });
  }
};

const sessionMetaPath = path.join(__dirname, '../data/session_meta.json');
function getLocalSessionMetaMap() {
  try {
    if (fs.existsSync(sessionMetaPath)) {
      return JSON.parse(fs.readFileSync(sessionMetaPath, 'utf8')) || {};
    }
  } catch (e) {}
  return {};
}

const leavesFallbackPath = path.join(__dirname, '../data/leaves.json');
function normalizeLeaveDateStr(val) {
  if (!val) return '';
  const raw = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
    return raw.slice(0, 10);
  }
  const ddmmyyyy = raw.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (ddmmyyyy) {
    return `${ddmmyyyy[3]}-${ddmmyyyy[2]}-${ddmmyyyy[1]}`;
  }
  const parsed = new Date(raw);
  if (!isNaN(parsed.getTime())) {
    return getLocalDateString(parsed);
  }
  return '';
}

async function getApprovedLeavesList() {
  try {
    const { data, error } = await supabase
      .from('leaves')
      .select('id, student_id, enrollment_no, student_enrollment, from_date, to_date, status, type, reason, reviewed_by')
      .ilike('status', 'Approved');
    if (!error && Array.isArray(data)) {
      return data;
    }
  } catch (e) {}
  try {
    if (fs.existsSync(leavesFallbackPath)) {
      const localList = JSON.parse(fs.readFileSync(leavesFallbackPath, 'utf8')) || [];
      return localList.filter(l => String(l?.status || '').trim().toLowerCase() === 'approved');
    }
  } catch (e) {}
  return [];
}

// Helper to resolve all valid faculty table IDs for a user to prevent session/log mismatch
async function getAllFacultyIdsForUser(user) {
  if (!user) return new Set();
  const ids = new Set();
  if (user.id) ids.add(String(user.id));
  if (user.faculty_id) ids.add(String(user.faculty_id));

  try {
    const email = (user.email || '').toLowerCase().trim();
    const username = (user.username || '').toLowerCase().trim();
    if (email) {
      const { data: byEmail } = await supabase.from('faculty').select('id').eq('email', email);
      (byEmail || []).forEach(f => ids.add(String(f.id)));
    }
    if (username) {
      const { data: byUser } = await supabase.from('faculty').select('id').eq('username', username);
      (byUser || []).forEach(f => ids.add(String(f.id)));
    }
  } catch (e) {
    console.error('Error resolving all faculty ids for user:', e);
  }
  return ids;
}

// Haversine formula to calculate distance in meters
function calculateDistance(lat1, lon1, lat2, lon2) {
  const R = 6371e3; // Earth radius in meters
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const deltaPhi = ((lat2 - lat1) * Math.PI) / 180;
  const deltaLambda = ((lon2 - lon1) * Math.PI) / 180;

  const a =
    Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
    Math.cos(phi1) *
    Math.cos(phi2) *
    Math.sin(deltaLambda / 2) *
    Math.sin(deltaLambda / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return R * c; // Distance in meters
}

// Get local date string (YYYY-MM-DD)
function getLocalDateString(dateObj = new Date()) {
  const offset = dateObj.getTimezoneOffset();
  const localD = new Date(dateObj.getTime() - (offset * 60 * 1000));
  return localD.toISOString().split('T')[0];
}

// GET check if there is an active QR or OTP session for the logged-in student (Semester & Division match)
router.get('/check-session', authenticateJWT, async (req, res) => {
  if (req.user.role !== 'student') {
    return res.json({ unlocked: true });
  }

  const nowMs = Date.now();

  try {
    const pendingDeletedIds = await getPendingDeletedIdSet();
    if (pendingDeletedIds.has(String(req.user.id))) {
      return res.status(403).json({ error: 'Student account is no longer active.' });
    }

    // Fetch exact student details directly from DB to avoid missing JWT claims
    let studentSem = req.user.semester ? parseInt(req.user.semester, 10) : null;
    let studentDiv = req.user.division ? String(req.user.division).trim().toUpperCase() : '';

    const { data: dbStudent } = await supabase.from('students')
      .select('semester, division')
      .eq('id', req.user.id)
      .maybeSingle();

    if (dbStudent) {
      if (dbStudent.semester) studentSem = parseInt(dbStudent.semester, 10);
      if (dbStudent.division) studentDiv = String(dbStudent.division).trim().toUpperCase();
    }

    const normalizeDiv = (str) => {
      if (!str) return '';
      return String(str).replace(/DIV(ISION)?/gi, '').replace(/[^A-Z0-9]/gi, '').trim().toUpperCase();
    };

    const normStudentDiv = normalizeDiv(studentDiv);
    const metaMap = getLocalSessionMetaMap();

    // 1 & 2. Check active QR and OTP sessions matching student's Semester & Division in parallel
    const [{ data: activeQrSessions }, { data: activeOtpSessions }] = await Promise.all([
      supabase.from('qr_sessions')
        .select('*, faculty:created_by_faculty_id(name)')
        .order('id', { ascending: false })
        .limit(25),
      supabase.from('otp')
        .select('*, faculty:generated_by(name)')
        .order('id', { ascending: false })
        .limit(25)
    ]);

    let matchingQrSession = null;
    let matchingQrMeta = null;
    let qrSecondsLeft = 0;

    if (activeQrSessions && activeQrSessions.length > 0) {
      for (const sess of activeQrSessions) {
        const expireTime = new Date(sess.expires_at).getTime();
        if (nowMs < expireTime) {
          const qrMeta = metaMap[`qr_${sess.id}`] || {};
          const resolvedSem = sess.semester || qrMeta.semester || null;
          const resolvedDiv = (sess.division !== undefined && sess.division !== null && String(sess.division).trim() !== '')
            ? sess.division
            : qrMeta.division;

          const sessSem = resolvedSem ? parseInt(String(resolvedSem).replace(/\D/g, ''), 10) : null;
          const sessDiv = resolvedDiv ? String(resolvedDiv).trim().toUpperCase() : null;
          const normSessDiv = normalizeDiv(sessDiv);

          const semMatches = (!sessSem || (studentSem && sessSem === studentSem));
          const divMatches = (!sessDiv || sessDiv === 'ALL' || !normSessDiv || (normStudentDiv && normSessDiv === normStudentDiv));

          if (semMatches && divMatches) {
            matchingQrSession = sess;
            matchingQrMeta = qrMeta;
            qrSecondsLeft = Math.max(0, Math.floor((expireTime - nowMs) / 1000));
            break;
          }
        }
      }
    }

    let matchingOtpSession = null;
    let matchingOtpMeta = null;
    let otpSecondsLeft = 0;

    if (activeOtpSessions && activeOtpSessions.length > 0) {
      for (const sess of activeOtpSessions) {
        const expireTime = new Date(sess.expire_time).getTime();
        if (nowMs < expireTime) {
          const otpMeta = metaMap[`otp_${sess.id}`] || {};
          const resolvedSem = sess.semester || otpMeta.semester || null;
          const resolvedDiv = (sess.division !== undefined && sess.division !== null && String(sess.division).trim() !== '')
            ? sess.division
            : otpMeta.division;

          const sessSem = resolvedSem ? parseInt(String(resolvedSem).replace(/\D/g, ''), 10) : null;
          const sessDiv = resolvedDiv ? String(resolvedDiv).trim().toUpperCase() : null;
          const normSessDiv = normalizeDiv(sessDiv);

          const semMatches = (!sessSem || (studentSem && sessSem === studentSem));
          const divMatches = (!sessDiv || sessDiv === 'ALL' || !normSessDiv || (normStudentDiv && normSessDiv === normStudentDiv));

          if (semMatches && divMatches) {
            matchingOtpSession = sess;
            matchingOtpMeta = otpMeta;
            otpSecondsLeft = Math.max(0, Math.floor((expireTime - nowMs) / 1000));
            break;
          }
        }
      }
    }

    // If both QR and OTP are somehow active for the same student, prefer whichever started more recently
    const qrStartMs = matchingQrSession ? new Date(matchingQrSession.created_at || 0).getTime() : 0;
    const otpStartMs = matchingOtpSession ? new Date(matchingOtpSession.generated_time || matchingOtpSession.created_at || 0).getTime() : 0;
    const preferOtp = Boolean(matchingOtpSession && (!matchingQrSession || otpStartMs >= qrStartMs));

    if (preferOtp && matchingOtpSession) {
      let alreadySubmitted = false;
      const { data: existingAtt } = await supabase.from('attendance')
        .select('id, status')
        .eq('student_id', req.user.id)
        .eq('otp_id', matchingOtpSession.id)
        .eq('status', 'Success')
        .limit(1)
        .maybeSingle();

      if (existingAtt) {
        alreadySubmitted = true;
      }

      const resolvedSem = matchingOtpSession.semester || matchingOtpMeta?.semester || studentSem;
      const resolvedDiv = (matchingOtpSession.division !== undefined && matchingOtpSession.division !== null && String(matchingOtpSession.division).trim() !== '')
        ? matchingOtpSession.division
        : (matchingOtpMeta?.division || 'ALL');

      return res.json({
        unlocked: true,
        qrUnlocked: false,
        otpUnlocked: true,
        alreadySubmitted,
        type: 'OTP',
        otpId: matchingOtpSession.id,
        semester: resolvedSem,
        division: resolvedDiv || 'ALL',
        subject: matchingOtpSession.subject || matchingOtpMeta?.subject || null,
        facultyName: matchingOtpMeta?.facultyName || matchingOtpSession.faculty?.name || 'Faculty',
        secondsLeft: otpSecondsLeft
      });
    }

    if (matchingQrSession) {
      // Check if student has ALREADY submitted attendance for this active QR session
      let alreadySubmitted = false;
      const { data: existingAtt } = await supabase.from('attendance')
        .select('id, status')
        .eq('student_id', req.user.id)
        .eq('qr_session_id', matchingQrSession.id)
        .eq('status', 'Success')
        .limit(1)
        .maybeSingle();

      if (existingAtt) {
        alreadySubmitted = true;
      }

      const resolvedSem = matchingQrSession.semester || matchingQrMeta?.semester || studentSem;
      const resolvedDiv = (matchingQrSession.division !== undefined && matchingQrSession.division !== null && String(matchingQrSession.division).trim() !== '')
        ? matchingQrSession.division
        : (matchingQrMeta?.division || 'ALL');

      return res.json({
        unlocked: true,
        qrUnlocked: true,
        otpUnlocked: false,
        alreadySubmitted,
        type: 'QR',
        semester: resolvedSem,
        division: resolvedDiv || 'ALL',
        subject: matchingQrSession.subject || matchingQrMeta?.subject || null,
        facultyName: matchingQrSession.faculty?.name || 'Faculty',
        secondsLeft: qrSecondsLeft
      });
    }

    return res.json({
      unlocked: false,
      qrUnlocked: false,
      otpUnlocked: false,
      type: null,
      message: `No active attendance session for Semester ${studentSem || ''}${studentDiv ? ' - Div ' + studentDiv : ''}. Attendance is locked until faculty starts a QR or OTP session for your semester & division.`
    });
  } catch (err) {
    console.error('Error checking active session for student:', err);
    res.status(500).json({ error: 'Failed to check session status' });
  }
});

// POST submit attendance (Student only)
router.post('/submit', authenticateJWT, async (req, res) => {
  if (req.user.role !== 'student') {
    return res.status(403).json({ error: 'Only students can submit attendance.' });
  }

  const { otp, sessionId, tokenIndex, tokenValue, latitude, longitude, accuracy, deviceId } = req.body;

  if ((!otp && (sessionId === undefined || tokenIndex === undefined || tokenValue === undefined)) || latitude === undefined || longitude === undefined) {
    return res.status(400).json({ error: 'OTP/QR data and location (lat/lon) are required.' });
  }

  const parsedLat = Number(latitude);
  const parsedLon = Number(longitude);
  if (!Number.isFinite(parsedLat) || !Number.isFinite(parsedLon) || parsedLat < -90 || parsedLat > 90 || parsedLon < -180 || parsedLon > 180) {
    return res.status(400).json({ error: 'Valid GPS coordinates (latitude/longitude) are required.' });
  }

  const hasAccuracy = accuracy !== undefined && accuracy !== null && accuracy !== '';
  const parsedAccuracy = hasAccuracy ? Number(accuracy) : null;
  if (parsedAccuracy !== null && (!Number.isFinite(parsedAccuracy) || parsedAccuracy < 0 || parsedAccuracy > 1500)) {
    return res.status(400).json({ error: 'GPS location accuracy is invalid or too coarse (must be within 1500m). Please enable High Accuracy GPS and try again.' });
  }

  try {
    const pendingDeletedIds = await getPendingDeletedIdSet();
    if (pendingDeletedIds.has(String(req.user.id))) {
      return res.status(403).json({ error: 'Your student account has been deactivated by Admin.' });
    }

    const now = new Date();
    const nowMs = now.getTime();

    // Verify student is not locked out and respects device binding
    const { data: stuSecurityRow } = await supabase.from('students')
      .select('id, locked_until, device_id')
      .eq('id', req.user.id)
      .maybeSingle();

    if (stuSecurityRow?.locked_until) {
      const lockMs = parseInt(stuSecurityRow.locked_until, 10);
      if (!isNaN(lockMs) && nowMs < lockMs) {
        const remSec = Math.ceil((lockMs - nowMs) / 1000);
        return res.status(403).json({ error: `Student account is currently locked. Wait ${remSec}s before submitting attendance.` });
      }
    }

    if (stuSecurityRow?.device_id && deviceId && deviceId !== 'Manual' && String(stuSecurityRow.device_id) !== String(deviceId)) {
      return res.status(403).json({ error: 'Attendance rejected. Device mismatch with your registered device.' });
    }

    // Daily Device Attendance Limit Check (Maximum 5 attendance submissions per device per day)
    if (deviceId && deviceId !== 'Manual') {
      const todayStr = getLocalDateString(now);
      const { count: deviceCountToday } = await supabase.from('attendance')
        .select('*', { count: 'exact', head: true })
        .eq('device_id', deviceId)
        .eq('date', todayStr)
        .eq('status', 'Success');

      if (deviceCountToday !== null && deviceCountToday >= 5) {
        return res.status(400).json({ error: 'Daily device limit reached. A single device can mark attendance a maximum of 5 times per day.' });
      }
    }

    let qrSessionRecord = null;
    let otpRecord = null;
    let attendanceLinkCol = 'otp_id';
    let attendanceLinkId = null;
    let existingFailedId = null;

    if (sessionId !== undefined && tokenIndex !== undefined && tokenValue !== undefined) {
      // 1. QR Code Submission
      const { data: qrSession } = await supabase.from('qr_sessions').select('*').eq('id', sessionId).maybeSingle();
      qrSessionRecord = qrSession;
      if (!qrSessionRecord) {
        return res.status(400).json({ error: 'Invalid QR session. Please scan a valid faculty attendance QR code.' });
      }

      // Fetch fresh student profile from DB to prevent stale JWT claims
      let studentSem = req.user.semester ? parseInt(req.user.semester, 10) : null;
      let studentDiv = req.user.division ? String(req.user.division).trim().toUpperCase() : '';

      try {
        const { data: dbStudent } = await supabase.from('students')
          .select('id, name, semester, division, course')
          .eq('id', req.user.id)
          .maybeSingle();
        if (dbStudent) {
          if (dbStudent.semester) studentSem = parseInt(dbStudent.semester, 10);
          if (dbStudent.division) studentDiv = String(dbStudent.division).trim().toUpperCase();
        }
      } catch (e) {}

      const submitMetaMap = getLocalSessionMetaMap();
      const qrMeta = submitMetaMap[`qr_${sessionId}`] || {};
      const resolvedSessSem = qrSessionRecord.semester || qrMeta.semester || null;
      const resolvedSessDiv = (qrSessionRecord.division !== undefined && qrSessionRecord.division !== null && String(qrSessionRecord.division).trim() !== '')
        ? qrSessionRecord.division
        : qrMeta.division;

      const normalizeDiv = (str) => {
        if (!str) return '';
        return String(str).replace(/DIV(ISION)?/gi, '').replace(/[^A-Z0-9]/gi, '').trim().toUpperCase();
      };

      // Check semester match for QR
      const sessSemInt = resolvedSessSem ? parseInt(String(resolvedSessSem).replace(/\D/g, ''), 10) : null;
      if (sessSemInt && studentSem) {
        if (sessSemInt !== studentSem) {
          return res.status(400).json({ error: `Attendance Rejected. This QR session is for Semester ${sessSemInt}, but your profile is Semester ${studentSem}.` });
        }
      }

      // Check division match for QR
      if (resolvedSessDiv && String(resolvedSessDiv).trim().toUpperCase() !== 'ALL') {
        const sessDiv = String(resolvedSessDiv).trim().toUpperCase();
        const normSessDiv = normalizeDiv(sessDiv);
        const normStuDiv = normalizeDiv(studentDiv);
        if (normSessDiv && normSessDiv !== normStuDiv) {
          return res.status(400).json({ error: `Attendance Rejected. This QR session is for Division ${sessDiv}, but your profile is Division ${studentDiv || 'None'}.` });
        }
      }

      // Check if session has expired or was ended by faculty
      const expiresTime = new Date(qrSessionRecord.expires_at).getTime();
      if (nowMs > expiresTime) {
        return res.status(400).json({ error: 'This QR attendance session has expired. Please ask faculty to start a new session.' });
      }

      // Parse tokens
      let tokens = [];
      try {
        tokens = JSON.parse(qrSessionRecord.tokens);
      } catch (e) {
        return res.status(500).json({ error: 'Failed to parse QR session tokens.' });
      }

      const cleanToken = String(tokenValue || '').trim().toLowerCase();
      const cleanTokens = Array.isArray(tokens) ? tokens.map(t => String(t || '').trim().toLowerCase()) : [];

      const scannedTokenIndex = cleanTokens.indexOf(cleanToken);
      if (scannedTokenIndex === -1) {
        return res.status(400).json({ error: 'Invalid QR code. Scanned QR code does not match this attendance session.' });
      }

      // Verify strict dynamic rotation: use exact session qr_time (or configured qr_code_time, default 10s)
      let qrTime = qrMeta.qr_time ? parseInt(qrMeta.qr_time, 10) : 0;
      if (!qrTime) {
        try {
          const { data: timeSetting } = await supabase.from('settings').select('value').eq('key', 'qr_code_time').maybeSingle();
          if (timeSetting && timeSetting.value) qrTime = parseInt(timeSetting.value, 10) || 10;
        } catch (e) {}
      }
      if (!qrTime || qrTime < 1) qrTime = 10;

      const sessionStartMs = new Date(qrSessionRecord.created_at).getTime();
      const elapsedMs = Math.max(0, nowMs - sessionStartMs);
      const currentExpectedIndex = Math.min(cleanTokens.length - 1, Math.floor(elapsedMs / (qrTime * 1000)));
      const parsedPayloadIdx = Number(tokenIndex);

      // Strict check: ONLY the current active QR token is accepted; any previous/old QR is rejected as invalid
      if (scannedTokenIndex < currentExpectedIndex) {
        return res.status(400).json({ error: 'Invalid QR code! This QR code is old and has expired. Please scan the current live QR code on screen.' });
      }

      if (scannedTokenIndex !== currentExpectedIndex || (!isNaN(parsedPayloadIdx) && parsedPayloadIdx !== currentExpectedIndex)) {
        return res.status(400).json({ error: 'Invalid QR code! Please scan the current live QR code on screen.' });
      }

      // Check duplicate submission for student in this QR session
      const { data: duplicate } = await supabase.from('attendance')
        .select('id, status')
        .eq('student_id', req.user.id)
        .eq('qr_session_id', sessionId)
        .limit(1)
        .maybeSingle();

      if (duplicate) {
        if (duplicate.status === 'Success') {
          return res.json({
            success: true,
            alreadyMarked: true,
            message: 'You have already marked attendance successfully for this session.'
          });
        } else {
          // If previously failed, do NOT block: allow retry and update this record!
          existingFailedId = duplicate.id;
        }
      }

      // Check duplicate device submission for THIS QR session
      if (deviceId && deviceId !== 'Manual') {
        const { data: deviceDup } = await supabase.from('attendance')
          .select('id, student_id')
          .eq('device_id', deviceId)
          .eq('qr_session_id', sessionId)
          .eq('status', 'Success')
          .limit(1)
          .maybeSingle();

        if (deviceDup) {
          if (String(deviceDup.student_id) === String(req.user.id)) {
            return res.json({
              success: true,
              alreadyMarked: true,
              message: 'Attendance already recorded successfully from this device.'
            });
          } else {
            return res.status(400).json({ error: 'This device has already been used by another student for this QR session.' });
          }
        }
      }

      attendanceLinkCol = 'qr_session_id';
      attendanceLinkId = sessionId;
    } else {
      // 2. OTP Submission & Verification
      const cleanOtpInput = String(otp || '').trim();
      if (!cleanOtpInput) {
        return res.status(400).json({ error: 'Please enter the 6-digit OTP code.' });
      }

      const otpAttemptKey = `otp_fail:${req.user.id}`;
      const otpLockStatus = checkRateWindowBlocked(otpAttemptKey, 8);
      if (otpLockStatus.blocked) {
        return res.status(429).json({
          error: `Too many wrong OTP attempts. Please wait ${otpLockStatus.retryAfterSeconds} second(s) before trying again.`,
          retryAfterSeconds: otpLockStatus.retryAfterSeconds
        });
      }

      // Fetch fresh student profile from DB to prevent stale JWT claims
      let studentSem = req.user.semester ? parseInt(req.user.semester, 10) : null;
      let studentDiv = req.user.division ? String(req.user.division).trim().toUpperCase() : '';

      try {
        const { data: dbStudent } = await supabase.from('students')
          .select('id, name, semester, division, course')
          .eq('id', req.user.id)
          .maybeSingle();
        if (dbStudent) {
          if (dbStudent.semester) studentSem = parseInt(dbStudent.semester, 10);
          if (dbStudent.division) studentDiv = String(dbStudent.division).trim().toUpperCase();
        }
      } catch (e) {}

      const normalizeDiv = (str) => {
        if (!str) return '';
        return String(str).replace(/DIV(ISION)?/gi, '').replace(/[^A-Z0-9]/gi, '').trim().toUpperCase();
      };

      const submitMetaMap = getLocalSessionMetaMap();
      let defaultOtpIntervalSec = 60;
      try {
        const [{ data: secSetting }, { data: otpTimeSetting }] = await Promise.all([
          supabase.from('settings').select('value').eq('key', 'otp_regen_seconds').maybeSingle(),
          supabase.from('settings').select('value').eq('key', 'otp_regen_time').maybeSingle()
        ]);
        const secVal = secSetting ? parseInt(secSetting.value, 10) : NaN;
        if (!isNaN(secVal) && secVal >= 3) {
          defaultOtpIntervalSec = secVal;
        } else if (otpTimeSetting && otpTimeSetting.value) {
          defaultOtpIntervalSec = (parseInt(otpTimeSetting.value, 10) || 1) * 60;
        }
      } catch (e) {}

      const { data: recentOtpSessions } = await supabase
        .from('otp')
        .select('*')
        .order('id', { ascending: false })
        .limit(20);

      const allOtps = Array.isArray(recentOtpSessions) ? recentOtpSessions : [];
      const activeOtps = allOtps.filter(sess => {
        const expMs = new Date(sess.expire_time).getTime();
        return !isNaN(expMs) && nowMs <= expMs;
      });

      const getOtpWindowInfo = (sess) => {
        const meta = submitMetaMap[`otp_${sess.id}`] || {};
        const tokens = (Array.isArray(meta.otpTokens) && meta.otpTokens.length > 0)
          ? meta.otpTokens.map(t => String(t || '').trim())
          : [String(sess.otp || '').trim()];
        const intervalSec = meta.otpTime ? (parseInt(meta.otpTime, 10) || defaultOtpIntervalSec) : defaultOtpIntervalSec;
        const startMs = new Date(sess.generated_time || sess.created_at || 0).getTime();
        const elapsedMs = !isNaN(startMs) ? Math.max(0, nowMs - startMs) : 0;
        const expectedIdx = Math.min(tokens.length - 1, Math.floor(elapsedMs / (intervalSec * 1000)));
        return { tokens, expectedIdx, currentOtp: tokens[expectedIdx] || String(sess.otp || '').trim() };
      };

      // 1. Check active live OTP sessions where the CURRENT active OTP matches user's input
      const semDivMatch = (sess) => {
        const meta = submitMetaMap[`otp_${sess.id}`] || {};
        const sSem = sess.semester || meta.semester || null;
        const sDiv = (sess.division !== undefined && sess.division !== null && String(sess.division).trim() !== '') ? sess.division : meta.division;
        const semInt = sSem ? parseInt(String(sSem).replace(/\D/g, ''), 10) : null;
        const semOk = !semInt || !studentSem || semInt === studentSem;
        const divStr = sDiv ? String(sDiv).trim().toUpperCase() : '';
        const divOk = !divStr || divStr === 'ALL' || !normalizeDiv(divStr) || normalizeDiv(divStr) === normalizeDiv(studentDiv);
        return semOk && divOk;
      };

      otpRecord = activeOtps.find(sess => semDivMatch(sess) && getOtpWindowInfo(sess).currentOtp === cleanOtpInput)
        || activeOtps.find(sess => getOtpWindowInfo(sess).currentOtp === cleanOtpInput)
        || null;

      if (!otpRecord) {
        consumeRateWindow(otpAttemptKey, 3 * 60 * 1000, 8);

        // Check if student entered an old/rotated OTP from an active session
        const rotatedOldMatch = activeOtps.find(sess => {
          const info = getOtpWindowInfo(sess);
          const idx = info.tokens.indexOf(cleanOtpInput);
          return idx !== -1 && idx < info.expectedIdx;
        });
        if (rotatedOldMatch) {
          return res.status(400).json({ error: 'Invalid OTP! This OTP has regenerated/expired. Please enter the current live OTP shown on the faculty screen.' });
        }

        // Check if student entered an OTP from an already ended/expired session
        const expiredMatch = allOtps.find(sess => {
          const meta = submitMetaMap[`otp_${sess.id}`] || {};
          const tokens = (Array.isArray(meta.otpTokens) && meta.otpTokens.length > 0)
            ? meta.otpTokens.map(t => String(t || '').trim())
            : [String(sess.otp || '').trim()];
          return tokens.includes(cleanOtpInput);
        });
        if (expiredMatch) {
          return res.status(400).json({ error: 'This OTP has expired or the session has ended. Please request a new OTP.' });
        }

        return res.status(400).json({ error: 'Invalid OTP. Please enter the correct 6-digit OTP shown by your faculty.' });
      }

      clearRateWindow(otpAttemptKey);

      const otpMeta = submitMetaMap[`otp_${otpRecord.id}`] || {};
      const resolvedOtpSem = otpRecord.semester || otpMeta.semester || null;
      const resolvedOtpDiv = (otpRecord.division !== undefined && otpRecord.division !== null && String(otpRecord.division).trim() !== '')
        ? otpRecord.division
        : otpMeta.division;
      const resolvedOtpSub = otpRecord.subject || otpMeta.subject || null;
      if (!otpRecord.subject && resolvedOtpSub) otpRecord.subject = resolvedOtpSub;

      // Check semester & division match for OTP
      const otpSemInt = resolvedOtpSem ? parseInt(String(resolvedOtpSem).replace(/\D/g, ''), 10) : null;
      if (otpSemInt && studentSem && otpSemInt !== studentSem) {
        return res.status(400).json({ error: `Attendance Rejected. This OTP session is for Semester ${otpSemInt}, but your profile is Semester ${studentSem}.` });
      }
      if (resolvedOtpDiv && String(resolvedOtpDiv).trim().toUpperCase() !== 'ALL') {
        const sessDiv = String(resolvedOtpDiv).trim().toUpperCase();
        const normSessDiv = normalizeDiv(sessDiv);
        const normStuDiv = normalizeDiv(studentDiv);
        if (normSessDiv && normSessDiv !== normStuDiv) {
          return res.status(400).json({ error: `Attendance Rejected. This OTP session is for Division ${sessDiv}, but your profile is Division ${studentDiv || 'None'}.` });
        }
      }

      // Check duplicate submission for student in this OTP session
      const { data: duplicate } = await supabase.from('attendance')
        .select('id, status')
        .eq('student_id', req.user.id)
        .eq('otp_id', otpRecord.id)
        .limit(1)
        .maybeSingle();

      if (duplicate) {
        if (duplicate.status === 'Success') {
          return res.json({
            success: true,
            alreadyMarked: true,
            message: 'You have already marked attendance successfully for this OTP.'
          });
        } else {
          existingFailedId = duplicate.id;
        }
      }

      // Check duplicate device submission for THIS OTP session
      if (deviceId && deviceId !== 'Manual') {
        const { data: deviceDup } = await supabase.from('attendance')
          .select('id, student_id')
          .eq('device_id', deviceId)
          .eq('otp_id', otpRecord.id)
          .eq('status', 'Success')
          .limit(1)
          .maybeSingle();

        if (deviceDup) {
          if (String(deviceDup.student_id) === String(req.user.id)) {
            return res.json({
              success: true,
              alreadyMarked: true,
              message: 'Attendance already recorded successfully from this device.'
            });
          } else {
            return res.status(400).json({ error: 'This device has already been used by another student for this OTP session.' });
          }
        }
      }

      attendanceLinkCol = 'otp_id';
      attendanceLinkId = otpRecord.id;
    }

    // Retrieve College Location
    const { data: collegeLoc } = await supabase.from('college_location').select('*').limit(1).maybeSingle();
    if (!collegeLoc) {
      return res.status(500).json({ error: 'College location is not configured by Admin.' });
    }

    const submitTime = new Date();
    const localTimeStr = submitTime.toLocaleTimeString('en-US', { hour12: false });
    const localDateStr = getLocalDateString();

    // Impossible-travel defense: reject physically impossible location jumps (>2km at >42 m/s within 15 minutes)
    try {
      const { data: recentRows } = await supabase
        .from('attendance')
        .select('id, date, time, latitude, longitude')
        .eq('student_id', req.user.id)
        .eq('date', localDateStr)
        .eq('status', 'Success')
        .order('id', { ascending: false })
        .limit(3);

      const prevSuccess = Array.isArray(recentRows)
        ? recentRows.find((r) => {
            const latNum = Number(r.latitude);
            const lonNum = Number(r.longitude);
            return Number.isFinite(latNum) && Number.isFinite(lonNum) && (latNum !== 0 || lonNum !== 0) && r.time;
          })
        : null;

      if (prevSuccess) {
        const timeMatch = String(prevSuccess.time).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
        if (timeMatch) {
          const prevDate = new Date(submitTime);
          const hh = parseInt(timeMatch[1], 10) % 24;
          const mm = parseInt(timeMatch[2], 10);
          const ss = parseInt(timeMatch[3] || '0', 10);
          prevDate.setHours(hh, mm, ss, 0);
          const elapsedSec = (submitTime.getTime() - prevDate.getTime()) / 1000;
          if (elapsedSec > 0 && elapsedSec <= 15 * 60) {
            const jumpMeters = calculateDistance(parsedLat, parsedLon, Number(prevSuccess.latitude), Number(prevSuccess.longitude));
            const speedMps = jumpMeters / Math.max(elapsedSec, 1);
            if (jumpMeters > 2000 && speedMps > 42) {
              return res.status(403).json({
                error: 'Suspicious GPS location jump detected compared to your previous attendance today. Attendance blocked.'
              });
            }
          }
        }
      }
    } catch (velocityErr) {
      // Do not fail legitimate attendance if velocity lookback query has a transient error
    }

    // Calculate distance
    const dist = calculateDistance(parsedLat, parsedLon, collegeLoc.latitude, collegeLoc.longitude);
    const radius = collegeLoc.radius || 200.0;

    const status = dist <= radius ? 'Success' : 'Failed';

    const localMetaSubmit = getLocalSessionMetaMap();
    let activeSub = (qrSessionRecord && qrSessionRecord.subject) ? qrSessionRecord.subject : (otpRecord && otpRecord.subject) ? otpRecord.subject : null;
    if (!activeSub && attendanceLinkCol && attendanceLinkId) {
      const typeKey = attendanceLinkCol === 'qr_session_id' ? 'qr' : 'otp';
      activeSub = localMetaSubmit[`${typeKey}_${attendanceLinkId}`]?.subject || null;
    }

    const insertPayload = {
      student_id: req.user.id,
      date: localDateStr,
      time: localTimeStr,
      latitude: parsedLat,
      longitude: parsedLon,
      distance: parseFloat(dist.toFixed(2)),
      status,
      device_id: deviceId || null,
      subject: activeSub
    };
    insertPayload[attendanceLinkCol] = attendanceLinkId;

    if (existingFailedId) {
      const { error: updateErr } = await supabase.from('attendance').update(insertPayload).eq('id', existingFailedId);
      if (updateErr) {
        console.error('Attendance update error:', updateErr);
        throw updateErr;
      }
    } else {
      const { error: insertErr } = await supabase.from('attendance').insert([insertPayload]);
      if (insertErr) {
        console.error('Attendance insert error:', insertErr);
        throw insertErr;
      }
    }
    invalidateMatrixCache();
    notifyChange('DATA_CHANGED', { entity: 'attendance', action: 'submit', studentId: req.user.id });

    if (status === 'Success') {
      res.json({
        success: true,
        message: `Attendance marked successfully! Present for ${activeSub || 'Class'}.`,
        details: { distance: parseFloat(dist.toFixed(2)), status, subject: activeSub }
      });
    } else {
      res.status(400).json({
        success: false,
        error: `Attendance Rejected. You are outside the allowed campus location. Distance: ${Math.round(dist)}m (Allowed radius: ${Math.round(radius)}m).`,
        details: { distance: parseFloat(dist.toFixed(2)), status }
      });
    }
  } catch (err) {
    console.error('Error submitting attendance:', err);
    res.status(500).json({ error: 'Internal server error during attendance submission.' });
  }
});

// POST manual attendance by Faculty/Admin
router.post('/manual', authenticateJWT, requireAdmin, async (req, res) => {
  const { student_id, qr_session_id, otp_id, date } = req.body;

  if (!student_id) {
    return res.status(400).json({ error: 'Student ID is required.' });
  }

  try {
    const today = getLocalDateString();
    let sessionDate = null;
    let linkCol = null;
    let linkId = null;
    let activeManualSubject = null;

    if (qr_session_id) {
      linkCol = 'qr_session_id';
      linkId = qr_session_id;
      const { data: sessRow } = await supabase.from('qr_sessions').select('date, subject').eq('id', qr_session_id).maybeSingle();
      if (sessRow) {
        if (sessRow.date) sessionDate = sessRow.date;
        if (sessRow.subject) activeManualSubject = sessRow.subject;
      }
    } else if (otp_id) {
      linkCol = 'otp_id';
      linkId = otp_id;
      const { data: sessRow } = await supabase.from('otp').select('date, subject').eq('id', otp_id).maybeSingle();
      if (sessRow) {
        if (sessRow.date) sessionDate = sessRow.date;
        if (sessRow.subject) activeManualSubject = sessRow.subject;
      }
    } else {
      // Find latest QR session by this faculty today
      const { data: recentQr } = await supabase.from('qr_sessions')
        .select('id, subject, date')
        .eq('created_by_faculty_id', req.user.id)
        .gte('created_at', today + 'T00:00:00.000Z')
        .order('id', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (recentQr) {
        linkCol = 'qr_session_id';
        linkId = recentQr.id;
        if (recentQr.date) sessionDate = recentQr.date;
        if (recentQr.subject) activeManualSubject = recentQr.subject;
      } else {
        const { data: recentOtp } = await supabase.from('otp')
          .select('id, subject, date')
          .eq('generated_by', req.user.id)
          .order('id', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (recentOtp) {
          linkCol = 'otp_id';
          linkId = recentOtp.id;
          if (recentOtp.date) sessionDate = recentOtp.date;
          if (recentOtp.subject) activeManualSubject = recentOtp.subject;
        }
      }
    }

    const targetDate = date || sessionDate || today;

    // Prevent manual present marking if student has an Approved leave covering targetDate
    const [{ data: targetStu }, approvedLeaves] = await Promise.all([
      supabase.from('students').select('id, enrollment_no').eq('id', student_id).maybeSingle(),
      getApprovedLeavesList()
    ]);
    const stuEnroll = String(targetStu?.enrollment_no || '').trim().toLowerCase();
    const stuIdStr = String(student_id).trim();
    const normDateOnly = String(targetDate).slice(0, 10);
    const hasApprovedLeave = (approvedLeaves || []).some(lv => {
      if (!lv || String(lv.status || '').trim().toLowerCase() !== 'approved') return false;
      const matchId = lv.student_id !== undefined && lv.student_id !== null && String(lv.student_id).trim() === stuIdStr;
      const matchEnroll = stuEnroll && [lv.enrollment_no, lv.student_enrollment].some(e => e && String(e).trim().toLowerCase() === stuEnroll);
      if (!matchId && !matchEnroll) return false;
      const rawFrom = String(lv.from_date || lv.from || lv.date_submitted || '').trim().slice(0, 10);
      const rawTo = String(lv.to_date || lv.to || '').trim().slice(0, 10) || rawFrom;
      if (!rawFrom) return false;
      const fromD = rawFrom <= rawTo ? rawFrom : rawTo;
      const toD = rawFrom <= rawTo ? rawTo : rawFrom;
      return normDateOnly >= fromD && normDateOnly <= toD;
    });
    if (hasApprovedLeave) {
      return res.status(400).json({ error: 'Student is on approved leave for this date and cannot be marked present manually.' });
    }

    let dupQuery = supabase.from('attendance')
      .select('id, device_id, status')
      .eq('student_id', student_id)
      .eq('status', 'Success');

    if (qr_session_id) {
      dupQuery = dupQuery.eq('qr_session_id', qr_session_id);
    } else if (otp_id) {
      dupQuery = dupQuery.eq('otp_id', otp_id);
    } else {
      dupQuery = dupQuery.eq('date', targetDate);
    }

    const { data: existing } = await dupQuery.limit(1).maybeSingle();

    if (existing) {
      if (existing.device_id && existing.device_id !== 'Manual') {
        return res.status(400).json({ error: 'This student marked attendance online via QR/OTP and cannot be modified manually.' });
      }
      const { error: updateErr } = await supabase.from('attendance')
        .update({ status: 'Success', device_id: 'Manual', subject: activeManualSubject || req.body.subject || null })
        .eq('id', existing.id);
      if (updateErr) throw updateErr;
      invalidateMatrixCache();
      notifyChange('DATA_CHANGED', { entity: 'attendance', action: 'manual', studentId: student_id });
      return res.json({ success: true, message: 'Student attendance marked present.' });
    }

    if (!activeManualSubject && linkCol && linkId) {
      const localMeta = getLocalSessionMetaMap();
      const typeKey = linkCol === 'qr_session_id' ? 'qr' : 'otp';
      activeManualSubject = localMeta[`${typeKey}_${linkId}`]?.subject || null;
    }

    const submitTime = new Date();
    const localTimeStr = submitTime.toLocaleTimeString('en-US', { hour12: false });
    const insertPayload = {
      student_id,
      date: targetDate,
      time: localTimeStr,
      latitude: 0,
      longitude: 0,
      distance: 0,
      status: 'Success',
      device_id: 'Manual',
      subject: activeManualSubject || req.body.subject || null
    };
    if (linkCol && linkId) {
      insertPayload[linkCol] = linkId;
    }

    const { error } = await supabase.from('attendance').insert([insertPayload]);
    if (error) throw error;
    invalidateMatrixCache();
    notifyChange('DATA_CHANGED', { entity: 'attendance', action: 'manual', studentId: student_id });

    res.json({ success: true, message: 'Manual attendance recorded successfully.' });
  } catch (err) {
    console.error('Error in manual attendance:', err);
    res.status(500).json({ error: 'Failed to record manual attendance.' });
  }
});

// POST undo manual attendance (Mark Absent)
router.post('/manual/undo', authenticateJWT, requireAdmin, async (req, res) => {
  const { student_id, qr_session_id, otp_id, date } = req.body;
  if (!student_id) {
    return res.status(400).json({ error: 'Student ID is required.' });
  }
  try {
    const targetDate = date || getLocalDateString();
    let query = supabase.from('attendance')
      .select('id, device_id')
      .eq('student_id', student_id);

    if (qr_session_id) {
      query = query.eq('qr_session_id', qr_session_id);
    } else if (otp_id) {
      query = query.eq('otp_id', otp_id);
    } else {
      query = query.eq('date', targetDate);
    }

    const { data: toDelete } = await query.limit(1).maybeSingle();

    if (toDelete) {
      if (toDelete.device_id && toDelete.device_id !== 'Manual') {
        return res.status(400).json({ error: 'Online verified attendance cannot be modified or deleted manually.' });
      }
      const { error } = await supabase.from('attendance').delete().eq('id', toDelete.id);
      if (error) throw error;
    }

    invalidateMatrixCache();
    notifyChange('DATA_CHANGED', { entity: 'attendance', action: 'manual_undo', studentId: student_id });

    res.json({ success: true, message: 'Student attendance set to Absent.' });
  } catch (err) {
    console.error('Error undoing manual attendance:', err);
    res.status(500).json({ error: 'Failed to set attendance to absent.' });
  }
});

// GET attendance history for logged-in student
router.get('/history/student', authenticateJWT, async (req, res) => {
  if (req.user.role !== 'student') {
    return res.status(403).json({ error: 'Student access only.' });
  }

  try {
    // 1. Get logged in student info from DB
    let studentSem = req.user.semester ? parseInt(req.user.semester, 10) : 1;
    let studentDiv = req.user.division ? String(req.user.division).trim().toUpperCase() : null;

    const { data: dbStudent } = await supabase.from('students')
      .select('id, semester, division, enrollment_no, username')
      .eq('id', req.user.id)
      .maybeSingle();

    if (dbStudent) {
      if (dbStudent.semester) studentSem = parseInt(dbStudent.semester, 10);
      if (dbStudent.division) studentDiv = String(dbStudent.division).trim().toUpperCase();
    }

    const normalizeDiv = (str) => {
      if (!str) return '';
      return String(str).replace(/DIV(ISION)?/gi, '').replace(/[^A-Z0-9]/gi, '').trim().toUpperCase();
    };
    const normStudentDiv = normalizeDiv(studentDiv);

    function parseSemNum(val) {
      if (val === null || val === undefined) return null;
      if (typeof val === 'number') return val;
      const str = String(val);
      const match = str.match(/\d+/);
      return match ? parseInt(match[0], 10) : null;
    }

    // 2. Fetch created QR sessions, OTP sessions, attendance records, and faculty list
    const [
      { data: qrSessions },
      { data: otps },
      { data: rawStudentAtt },
      { data: facultyList }
    ] = await Promise.all([
      supabase.from('qr_sessions').select('id, created_at, created_by_faculty_id, semester, division, subject, date'),
      supabase.from('otp').select('id, created_at, generated_by, semester, division, subject, date'),
      supabase.from('attendance')
        .select('id, date, time, latitude, longitude, distance, status, subject, qr_session_id, otp_id, student_id')
        .eq('student_id', req.user.id),
      supabase.from('faculty').select('id, name')
    ]);

    const facMap = new Map((facultyList || []).map(f => [String(f.id), f.name]));
    const localMeta = getLocalSessionMetaMap();

    // Set of session IDs where student has a PRESENT attendance record
    const attendedQrIds = new Set();
    const attendedOtpIds = new Set();
    const studentAttMapByQr = new Map();
    const studentAttMapByOtp = new Map();

    (rawStudentAtt || []).forEach(a => {
      const st = String(a.status || '').toLowerCase();
      const isPresent = st === 'success' || st === 'present';
      if (a.qr_session_id) {
        if (isPresent) attendedQrIds.add(String(a.qr_session_id));
        studentAttMapByQr.set(String(a.qr_session_id), a);
      }
      if (a.otp_id) {
        if (isPresent) attendedOtpIds.add(String(a.otp_id));
        studentAttMapByOtp.set(String(a.otp_id), a);
      }
    });

    // Filter sessions matching student's semester & division
    const semQrSessions = (qrSessions || []).filter(q => {
      const qSem = parseSemNum(q.semester);
      if (qSem !== null && qSem !== studentSem) return false;

      const normSessDiv = normalizeDiv(q.division);
      if (normSessDiv && normSessDiv !== 'ALL' && normStudentDiv) {
        if (normSessDiv !== normStudentDiv) return false;
      }
      return true;
    });

    const semOtps = (otps || []).filter(o => {
      const oSem = parseSemNum(o.semester);
      if (oSem !== null && oSem !== studentSem) return false;

      const normSessDiv = normalizeDiv(o.division);
      if (normSessDiv && normSessDiv !== 'ALL' && normStudentDiv) {
        if (normSessDiv !== normStudentDiv) return false;
      }
      return true;
    });

    const list = [];
    const processedAttIds = new Set();

    // Process QR Sessions
    semQrSessions.forEach(q => {
      const isAttended = attendedQrIds.has(String(q.id));
      const attRecord = studentAttMapByQr.get(String(q.id));
      if (attRecord) processedAttIds.add(String(attRecord.id));

      let subName = q.subject;
      if (!subName && localMeta[`qr_${q.id}`]) subName = localMeta[`qr_${q.id}`].subject;
      if (!subName && attRecord && attRecord.subject) subName = attRecord.subject;

      let facName = q.created_by_faculty_id ? facMap.get(String(q.created_by_faculty_id)) : null;
      if (!facName && facultyList && facultyList.length > 0) facName = facultyList[0].name;

      const sessDate = q.date || (q.created_at ? q.created_at.split('T')[0] : (attRecord ? attRecord.date : ''));
      const sessTime = q.created_at ? q.created_at.split('T')[1].substring(0, 8) : (attRecord ? attRecord.time : '00:00:00');

      list.push({
        id: `qr_${q.id}`,
        qr_session_id: q.id,
        date: sessDate || new Date().toISOString().split('T')[0],
        time: sessTime,
        subject: subName || 'Class Lecture',
        faculty_name: facName || 'Faculty',
        status: isAttended ? 'Present' : 'Absent',
        semester: studentSem
      });
    });

    // Process OTP Sessions
    semOtps.forEach(o => {
      const isAttended = attendedOtpIds.has(String(o.id));
      const attRecord = studentAttMapByOtp.get(String(o.id));
      if (attRecord) processedAttIds.add(String(attRecord.id));

      let subName = o.subject;
      if (!subName && localMeta[`otp_${o.id}`]) subName = localMeta[`otp_${o.id}`].subject;
      if (!subName && attRecord && attRecord.subject) subName = attRecord.subject;

      let facName = o.generated_by ? facMap.get(String(o.generated_by)) : null;
      if (!facName && facultyList && facultyList.length > 0) facName = facultyList[0].name;

      const sessDate = o.date || (o.created_at ? o.created_at.split('T')[0] : (attRecord ? attRecord.date : ''));
      const sessTime = o.created_at ? o.created_at.split('T')[1].substring(0, 8) : (attRecord ? attRecord.time : '00:00:00');

      list.push({
        id: `otp_${o.id}`,
        otp_id: o.id,
        date: sessDate || new Date().toISOString().split('T')[0],
        time: sessTime,
        subject: subName || 'Class Lecture',
        faculty_name: facName || 'Faculty',
        status: isAttended ? 'Present' : 'Absent',
        semester: studentSem
      });
    });

    // Include any standalone attendance records for this student
    (rawStudentAtt || []).forEach(a => {
      if (!processedAttIds.has(String(a.id))) {
        const st = String(a.status || '').toLowerCase();
        const isPresent = st === 'success' || st === 'present';
        list.push({
          id: a.id,
          date: a.date,
          time: a.time,
          subject: a.subject || 'Class Lecture',
          faculty_name: (facultyList && facultyList.length > 0) ? facultyList[0].name : 'Faculty',
          status: isPresent ? 'Present' : 'Absent',
          semester: studentSem
        });
      }
    });

    // Sort list by Date DESC, Time DESC
    list.sort((a, b) => {
      const dComp = String(b.date || '').localeCompare(String(a.date || ''));
      if (dComp !== 0) return dComp;
      return String(b.time || '').localeCompare(String(a.time || ''));
    });

    res.json(list);
  } catch (err) {
    console.error('Error fetching student attendance history:', err);
    res.status(500).json({ error: 'Failed to retrieve attendance history.' });
  }
});

// GET live monitor data for Admin (today's logs)
router.get('/monitor', authenticateJWT, requireAdmin, async (req, res) => {
  const today = getLocalDateString();
  try {
    const [
      { data: faculties },
      { data: qrSessions },
      { data: otps },
      { data: logs }
    ] = await Promise.all([
      supabase.from('faculty').select('id, name'),
      supabase.from('qr_sessions').select('id, created_by_faculty_id, semester, division'),
      supabase.from('otp').select('id, generated_by, otp, semester, division'),
      supabase.from('attendance')
        .select(`
          id, student_id, time, distance, status, date, qr_session_id, otp_id, device_id,
          student:student_id (*)
        `)
        .eq('date', today)
        .order('time', { ascending: false })
    ]);

    const facMap = new Map((faculties || []).map(f => [String(f.id), f.name]));
    const qrMap = new Map((qrSessions || []).map(q => [String(q.id), q]));
    const otpMap = new Map((otps || []).map(o => [String(o.id), o]));

    let filteredLogs = logs || [];
    const hasAdminPrivMonitor = Boolean(req.user && (req.user.role === 'admin' || req.user.hasAdminAccess));
    const isFacultyUser = req.query.view === 'faculty' || !hasAdminPrivMonitor;
    if (isFacultyUser) {
      const allowedFacIds = await getAllFacultyIdsForUser(req.user);
      const localMetaMonitor = getLocalSessionMetaMap();

      filteredLogs = filteredLogs.filter(log => {
        const qrSess = log.qr_session_id ? qrMap.get(String(log.qr_session_id)) : null;
        const otpSess = log.otp_id ? otpMap.get(String(log.otp_id)) : null;
        const otpMeta = log.otp_id ? (localMetaMonitor[`otp_${log.otp_id}`] || {}) : {};
        const effectiveOtpFacId = otpMeta.facultyId || (otpSess ? otpSess.generated_by : null);
        const isQrMatch = qrSess && allowedFacIds.has(String(qrSess.created_by_faculty_id));
        const isOtpMatch = effectiveOtpFacId && allowedFacIds.has(String(effectiveOtpFacId));
        if (!qrSess && !otpSess && log.device_id === 'Manual') return true;
        return isQrMatch || isOtpMatch;
      });
    }

    const localMetaMonitor = getLocalSessionMetaMap();
    const flatLogs = filteredLogs.map(log => {
      const qrSess = log.qr_session_id ? qrMap.get(String(log.qr_session_id)) : null;
      const otpSess = log.otp_id ? otpMap.get(String(log.otp_id)) : null;
      const otpMeta = log.otp_id ? (localMetaMonitor[`otp_${log.otp_id}`] || {}) : {};

      let facName = 'Faculty';
      if (qrSess) {
        facName = facMap.get(String(qrSess.created_by_faculty_id)) || facName;
      } else if (otpSess) {
        facName = otpMeta.facultyName || facMap.get(String(otpMeta.facultyId || otpSess.generated_by)) || facName;
      } else if (log.device_id === 'Manual') {
        facName = 'Faculty (Manual)';
      }

      const todayStr = new Date().toISOString().split('T')[0];

      return {
        id: log.id,
        student_id: log.student_id || log.student?.id,
        enrollment_no: log.student?.enrollment_no,
        roll_no: log.student?.roll_no,
        division: log.student?.division,
        name: log.student?.name,
        course: log.student?.course,
        semester: log.student?.semester,
        mobile: log.student?.mobile,
        date: log.date || todayStr,
        created_at: log.date || todayStr,
        time: log.time,
        distance: log.distance,
        status: log.status,
        device_id: log.device_id,
        otp_id: log.otp_id,
        otp: otpSess?.otp || null,
        qr_session_id: log.qr_session_id,
        subject: qrSess?.subject || otpSess?.subject || null,
        faculty_name: facName
      };
    });

    res.json(flatLogs);
  } catch (err) {
    console.error('Error fetching live monitor logs:', err);
    res.status(500).json({ error: 'Failed to retrieve live monitor logs.' });
  }
});

// GET report list with filters (Admin & Faculty only)
const getReportsHandler = async (req, res) => {
  const hasStaffRole = Boolean(
    req.user &&
    (req.user.role === 'admin' || req.user.role === 'faculty' || req.user.isFacultyUser || req.user.hasAdminAccess || req.user.hasFacultyAccess)
  );
  if (!hasStaffRole) {
    return res.status(403).json({ error: 'Access denied. Admins or Faculty only.' });
  }

  const { date, startDate, endDate, studentId, range } = req.query;

  try {
    let reqQuery = supabase.from('attendance').select(`
      id, student_id, time, distance, status, date, qr_session_id, otp_id, device_id, subject,
      student:student_id (id, name, enrollment_no, roll_no, division, semester, course, mobile),
      otp:otp_id (otp, generated_by, faculty:generated_by(name), subject, semester, division, generated_time),
      qr_session:qr_session_id (created_by_faculty_id, faculty:created_by_faculty_id(name), subject, semester, division, created_at)
    `);

    const todayStr = getLocalDateString();
    if (range === 'today') {
      reqQuery = reqQuery.eq('date', todayStr);
    } else if (range === 'yesterday') {
      const y = new Date();
      y.setDate(y.getDate() - 1);
      reqQuery = reqQuery.eq('date', getLocalDateString(y));
    } else if (range === 'last_week') {
      const w = new Date();
      w.setDate(w.getDate() - 7);
      reqQuery = reqQuery.gte('date', getLocalDateString(w)).lte('date', todayStr);
    } else if (range === 'last_month') {
      const m = new Date();
      m.setDate(m.getDate() - 30);
      reqQuery = reqQuery.gte('date', getLocalDateString(m)).lte('date', todayStr);
    } else if (date) {
      reqQuery = reqQuery.eq('date', date);
    } else if (startDate && endDate) {
      reqQuery = reqQuery.gte('date', startDate).lte('date', endDate);
    }

    if (studentId) {
      reqQuery = reqQuery.eq('student_id', studentId);
    }

    reqQuery = reqQuery.order('date', { ascending: false }).order('time', { ascending: false });

    const { data: reports, error } = await reqQuery;
    if (error) throw error;

    let filteredReports = reports || [];
    const hasAdminPriv = Boolean(req.user.role === 'admin' || req.user.hasAdminAccess);
    const isFacultyView = req.query.view === 'faculty' || !hasAdminPriv;
    if (isFacultyView) {
      const allowedFacIds = await getAllFacultyIdsForUser(req.user);

      filteredReports = filteredReports.filter(log => {
        const qrFacId = log.qr_session ? String(log.qr_session.created_by_faculty_id) : '';
        const otpFacId = log.otp ? String(log.otp.generated_by) : '';
        const isQrMatch = qrFacId && allowedFacIds.has(qrFacId);
        const isOtpMatch = otpFacId && allowedFacIds.has(otpFacId);
        if (!qrFacId && !otpFacId && log.device_id === 'Manual') return true;
        return isQrMatch || isOtpMatch;
      });
    }

    const localMeta = getLocalSessionMetaMap();

    const flatReports = filteredReports.map(log => {
      const qrMeta = localMeta[`qr_${log.qr_session_id}`] || {};
      const otpMeta = localMeta[`otp_${log.otp_id}`] || {};
      const resolvedSub = log.subject || log.qr_session?.subject || log.otp?.subject || qrMeta.subject || otpMeta.subject || null;
      const resolvedCreatedAt = log.qr_session?.created_at || log.otp?.generated_time || (log.date && log.time ? `${log.date}T${log.time}` : null) || (log.date ? `${log.date}T00:00:00` : null);
      const resolvedDiv = log.qr_session?.division || log.otp?.division || qrMeta.division || otpMeta.division || log.student?.division || null;
      const resolvedSem = log.qr_session?.semester || log.otp?.semester || qrMeta.semester || otpMeta.semester || log.student?.semester || null;

      return {
        id: log.id,
        student_id: log.student_id || log.student?.id,
        enrollment_no: log.student?.enrollment_no,
        roll_no: log.student?.roll_no,
        division: log.student?.division,
        name: log.student?.name,
        course: log.student?.course,
        semester: log.student?.semester,
        mobile: log.student?.mobile,
        date: log.date,
        time: log.time,
        created_at: resolvedCreatedAt,
        distance: log.distance,
        status: log.status,
        device_id: log.device_id,
        otp_id: log.otp_id,
        otp: log.otp?.otp,
        qr_session_id: log.qr_session_id,
        subject: resolvedSub,
        session_division: resolvedDiv,
        session_semester: resolvedSem,
        faculty_name: log.qr_session?.faculty?.name || log.otp?.faculty?.name || (log.device_id === 'Manual' ? 'Faculty (Manual)' : 'Admin')
      };
    });

    res.json(flatReports);
  } catch (err) {
    console.error('Error fetching report data:', err);
    res.status(500).json({ error: 'Failed to fetch report data.' });
  }
};

router.get('/reports', authenticateJWT, getReportsHandler);
router.get('/report', authenticateJWT, getReportsHandler);

// GET Dashboard Stats for Admin
router.get('/stats', authenticateJWT, requireAdmin, async (req, res) => {
  const today = getLocalDateString();
  try {
    const isFacultyUser = req.query.view === 'faculty' || (req.user.role === 'faculty' && !req.user.hasAdminAccess);
    
    // Resolve all possible faculty IDs for this user (user.id, user.faculty_id, or DB lookup by email/username)
    let facIds = [];
    if (req.user.faculty_id) facIds.push(req.user.faculty_id);
    if (req.user.id) facIds.push(req.user.id);

    if (isFacultyUser) {
      try {
        const email = (req.user.email || '').toLowerCase().trim();
        const username = (req.user.username || '').toLowerCase().trim();
        if (email) {
          const { data: byEmail } = await supabase.from('faculty').select('id').eq('email', email);
          (byEmail || []).forEach(f => facIds.push(f.id));
        }
        if (username) {
          const { data: byUser } = await supabase.from('faculty').select('id').eq('username', username);
          (byUser || []).forEach(f => facIds.push(f.id));
        }
      } catch(e) {
        console.error('Error resolving faculty IDs in stats:', e);
      }
    }
    const facIdSet = new Set(facIds.map(id => String(id).trim()).filter(Boolean));
    const normalizedFacIds = Array.from(facIdSet).map(id => isNaN(parseInt(id, 10)) ? id : parseInt(id, 10));

    let otpsQuery = supabase.from('otp').select('*', { count: 'exact', head: true }).eq('date', today);
    if (isFacultyUser && normalizedFacIds.length > 0) otpsQuery = otpsQuery.in('generated_by', normalizedFacIds);

    let latestOtpQuery = supabase.from('otp').select('*').order('id', { ascending: false }).limit(1);
    if (isFacultyUser && normalizedFacIds.length > 0) latestOtpQuery = latestOtpQuery.in('generated_by', normalizedFacIds);

    let qrCountQuery = supabase.from('qr_sessions').select('*', { count: 'exact', head: true }).eq('date', today);
    if (isFacultyUser && normalizedFacIds.length > 0) qrCountQuery = qrCountQuery.in('created_by_faculty_id', normalizedFacIds);

    let latestQrQuery = supabase.from('qr_sessions').select('*').order('id', { ascending: false }).limit(1);
    if (isFacultyUser && normalizedFacIds.length > 0) latestQrQuery = latestQrQuery.in('created_by_faculty_id', normalizedFacIds);

    const [
      resStudents,
      resFaculty,
      resPresent,
      resOtpsGenerated,
      resLatestOtp,
      resQrCount,
      resLatestQr,
      resDailyLimit,
      pendingDeletedIds
    ] = await Promise.all([
      supabase.from('students').select('id'),
      supabase.from('faculty').select('*', { count: 'exact', head: true }),
      supabase.from('attendance').select('student_id, qr_session:qr_session_id(created_by_faculty_id), otp:otp_id(generated_by)').eq('date', today).eq('status', 'Success'),
      otpsQuery,
      latestOtpQuery.maybeSingle(),
      qrCountQuery,
      latestQrQuery.maybeSingle(),
      supabase.from('settings').select('value').eq('key', 'qr_daily_limit').maybeSingle(),
      getPendingDeletedIdSet()
    ]);

    const totalStudents = (resStudents.data || []).filter(s => !pendingDeletedIds.has(String(s.id))).length;
    const totalFaculty = resFaculty.count || 0;
    const presentRows = resPresent.data || [];
    const otpsGenerated = resOtpsGenerated.count || 0;
    const latestOtp = resLatestOtp.data || null;
    const qrSessionsGenerated = resQrCount.count || 0;
    const latestQr = resLatestQr.data || null;
    const qrDailyLimit = resDailyLimit.data?.value ? (parseInt(resDailyLimit.data.value) || 5) : 5;

    let filteredPresent = presentRows;
    if (isFacultyUser && normalizedFacIds.length > 0) {
      const matchSet = new Set(normalizedFacIds.map(String));
      filteredPresent = filteredPresent.filter(r =>
        (r.qr_session && matchSet.has(String(r.qr_session.created_by_faculty_id))) ||
        (r.otp && matchSet.has(String(r.otp.generated_by)))
      );
    }
    const presentToday = new Set(filteredPresent.map(r => r.student_id)).size;
    const totalSessionsToday = (otpsGenerated || 0) + (qrSessionsGenerated || 0) + (presentToday > 0 ? 1 : 0);
    const absentToday = totalSessionsToday > 0 ? Math.max(0, (totalStudents || 0) - presentToday) : 0;
    const otpsRemaining = Math.max(0, qrDailyLimit - (otpsGenerated || 0));

    let activeOtp = null;
    if (latestOtp) {
      const now = new Date().getTime();
      const expireTime = new Date(latestOtp.expire_time).getTime();
      if (now < expireTime) {
        activeOtp = latestOtp.otp;
      }
    }

    let activeQrSession = null;
    if (latestQr) {
      const now = new Date().getTime();
      const expireTime = new Date(latestQr.expires_at).getTime();
      if (now < expireTime) {
        activeQrSession = {
          id: latestQr.id,
          createdAt: latestQr.created_at,
          expiresAt: latestQr.expires_at,
          tokens: JSON.parse(latestQr.tokens)
        };
      }
    }

    // 8. Last 7 Days Attendance Trend (for graph)
    const trend = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const dateStr = getLocalDateString(d);

      const { data: att } = await supabase.from('attendance')
        .select('student_id, qr_session:qr_session_id(created_by_faculty_id), otp:otp_id(generated_by)')
        .eq('date', dateStr)
        .eq('status', 'Success');
      let filteredAtt = att || [];
      if (isFacultyUser && normalizedFacIds.length > 0) {
        const matchSet = new Set(normalizedFacIds.map(String));
        filteredAtt = filteredAtt.filter(r =>
          (r.qr_session && matchSet.has(String(r.qr_session.created_by_faculty_id))) ||
          (r.otp && matchSet.has(String(r.otp.generated_by)))
        );
      }

      const pCount = new Set(filteredAtt.map(r => r.student_id)).size;
      trend.push({ date: dateStr, present_count: pCount });
    }

    res.json({
      totalStudents: totalStudents || 0,
      totalFaculty: totalFaculty || 0,
      presentToday,
      absentToday,
      otpsGenerated: otpsGenerated || 0,
      otpsRemaining,
      activeOtp,
      qrSessionsGenerated,
      qrDailyLimit,
      activeQrSession,
      trend
    });
  } catch (err) {
    console.error('Error fetching dashboard stats:', err);
    res.status(500).json({ error: 'Failed to fetch dashboard statistics.' });
  }
});

// GET attendance trend for logged-in student
router.get('/student-trend', authenticateJWT, async (req, res) => {
  if (req.user.role !== 'student') {
    return res.status(403).json({ error: 'Student access only.' });
  }

  try {
    // 1. Get all lectures (OTPs and QR Sessions)
    const { data: otps } = await supabase.from('otp').select('id, date, generated_time');
    const mappedOtps = (otps || []).map(o => ({ id: o.id, date: o.date, time: o.generated_time, type: 'otp' }));

    const { data: qrs } = await supabase.from('qr_sessions').select('id, date, created_at');
    const mappedQrs = (qrs || []).map(q => ({ id: q.id, date: q.date, time: q.created_at, type: 'qr' }));

    // Merge and sort by time
    const lectures = [...mappedOtps, ...mappedQrs].sort((a, b) => new Date(a.time) - new Date(b.time));

    // 2. Get successful attendances
    const { data: successOtpAtt } = await supabase.from('attendance')
      .select('otp_id')
      .eq('student_id', req.user.id)
      .eq('status', 'Success')
      .not('otp_id', 'is', null);

    const { data: successQrAtt } = await supabase.from('attendance')
      .select('qr_session_id')
      .eq('student_id', req.user.id)
      .eq('status', 'Success')
      .not('qr_session_id', 'is', null);

    const successOtpIds = new Set((successOtpAtt || []).map(a => a.otp_id));
    const successQrIds = new Set((successQrAtt || []).map(a => a.qr_session_id));

    let currentAttendance = 100.0;
    const trend = [];

    // Base point at the start
    trend.push({
      label: 'Initial',
      percentage: parseFloat(currentAttendance.toFixed(2))
    });

    // Calculate progression
    for (let i = 0; i < lectures.length; i++) {
      const lec = lectures[i];
      let present = false;
      if (lec.type === 'otp' && successOtpIds.has(lec.id)) {
        present = true;
      } else if (lec.type === 'qr' && successQrIds.has(lec.id)) {
        present = true;
      }

      if (present) {
        currentAttendance += 0.25;
      } else {
        currentAttendance -= 0.50;
      }
      currentAttendance = Math.max(0.0, Math.min(100.0, currentAttendance));

      trend.push({
        label: `${lec.date}`,
        percentage: parseFloat(currentAttendance.toFixed(2))
      });
    }

    res.json({
      currentAttendance: parseFloat(currentAttendance.toFixed(2)),
      trend
    });
  } catch (err) {
    console.error('Error calculating student trend:', err);
    res.status(500).json({ error: 'Failed to fetch student attendance trend' });
  }
});

// GET Weekly Analysis for logged-in student (Total Sessions started vs Attended in current week)
router.get('/weekly-analysis', authenticateJWT, async (req, res) => {
  if (req.user.role !== 'student') {
    return res.status(403).json({ error: 'Student access only.' });
  }

  try {
    // 1. Fetch exact student details from DB
    let studentSem = req.user.semester ? parseInt(req.user.semester, 10) : null;
    let studentDiv = req.user.division ? String(req.user.division).trim().toUpperCase() : '';

    const { data: dbStudent } = await supabase.from('students')
      .select('id, enrollment_no, username, semester, division')
      .eq('id', req.user.id)
      .maybeSingle();

    if (dbStudent) {
      if (dbStudent.semester) studentSem = parseInt(dbStudent.semester, 10);
      if (dbStudent.division) studentDiv = String(dbStudent.division).trim().toUpperCase();
    }

    const normalizeDiv = (str) => {
      if (!str) return '';
      return String(str).replace(/DIV(ISION)?/gi, '').replace(/[^A-Z0-9]/gi, '').trim().toUpperCase();
    };

    const normStudentDiv = normalizeDiv(studentDiv);

    // 2. Calculate current week range (Monday to Sunday)
    const now = new Date();
    const currentDay = now.getDay(); // 0 is Sun, 1 is Mon, ...
    const distToMon = (currentDay + 6) % 7;

    const startOfWeek = new Date(now);
    startOfWeek.setDate(now.getDate() - distToMon);
    startOfWeek.setHours(0, 0, 0, 0);

    const endOfWeek = new Date(startOfWeek);
    endOfWeek.setDate(startOfWeek.getDate() + 6);
    endOfWeek.setHours(23, 59, 59, 999);

    const formatISOStr = (d) => {
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    };

    // Build day list for Mon - Sun
    const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const weekDaysMap = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(startOfWeek);
      d.setDate(startOfWeek.getDate() + i);
      const dateStr = formatISOStr(d);
      weekDaysMap.push({
        dayName: dayNames[i],
        date: dateStr,
        total: 0,
        attended: 0,
        leave: 0
      });
    }

    const startOfWeekStr = formatISOStr(startOfWeek);
    const endOfWeekStr = formatISOStr(endOfWeek);

    // 3. Fetch QR sessions, OTP sessions, student attendance, and approved leaves for current week
    const [{ data: qrSessions }, { data: otps }, { data: studentAtt }, approvedLeavesList] = await Promise.all([
      supabase.from('qr_sessions')
        .select('id, created_at, date, semester, division')
        .gte('date', startOfWeekStr),
      supabase.from('otp')
        .select('id, generated_time, date, semester, division')
        .gte('date', startOfWeekStr),
      supabase.from('attendance')
        .select('id, status, date, time, qr_session_id, otp_id, device_id')
        .eq('student_id', req.user.id)
        .eq('status', 'Success')
        .gte('date', startOfWeekStr),
      getApprovedLeavesList()
    ]);

    // Match approved leave date ranges belonging to this student
    const stuIdKeys = new Set();
    const stuEnrollKeys = new Set();
    [req.user.id, dbStudent?.id].forEach(v => {
      if (v !== undefined && v !== null && String(v).trim() !== '') stuIdKeys.add(String(v).trim());
    });
    [req.user.enrollment_no, req.user.username, dbStudent?.enrollment_no, dbStudent?.username].forEach(v => {
      if (v !== undefined && v !== null && String(v).trim() !== '') stuEnrollKeys.add(String(v).trim().toLowerCase());
    });

    const normalizeLeaveIso = (raw) => {
      if (!raw) return '';
      const s = String(raw).trim();
      if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
      const parsed = new Date(s);
      return isNaN(parsed.getTime()) ? '' : formatISOStr(parsed);
    };

    const studentLeaveRanges = [];
    (approvedLeavesList || []).forEach(lv => {
      if (!lv || String(lv.status || '').trim().toLowerCase() !== 'approved') return;
      const matchId = lv.student_id !== undefined && lv.student_id !== null && stuIdKeys.has(String(lv.student_id).trim());
      const matchEnroll = [lv.enrollment_no, lv.student_enrollment].some(e => e && stuEnrollKeys.has(String(e).trim().toLowerCase()));
      if (!matchId && !matchEnroll) return;
      const fDate = normalizeLeaveIso(lv.from_date || lv.from || lv.date_submitted);
      const tDate = normalizeLeaveIso(lv.to_date || lv.to) || fDate;
      if (fDate) {
        studentLeaveRanges.push({
          from: fDate <= tDate ? fDate : tDate,
          to: fDate <= tDate ? tDate : fDate
        });
      }
    });

    const isDateOnApprovedLeave = (dStr) => Boolean(dStr && studentLeaveRanges.some(r => dStr >= r.from && dStr <= r.to));
    const leaveDaysInWeek = weekDaysMap.filter(d => isDateOnApprovedLeave(d.date)).length;

    const parseSemNum = (val) => {
      if (val === null || val === undefined) return null;
      if (typeof val === 'number') return val;
      const match = String(val).match(/\d+/);
      return match ? parseInt(match[0], 10) : null;
    };

    // Filter sessions belonging to current week and student's semester/division
    const isSessInWeekAndMatch = (sessDateStr, sessTimeStr, sessSemVal, sessDivVal) => {
      let dStr = sessDateStr;
      if (!dStr && sessTimeStr) {
        try {
          dStr = new Date(sessTimeStr).toISOString().split('T')[0];
        } catch(e) {}
      }
      if (!dStr) return { matches: false, dateStr: null };

      const inWeek = dStr >= startOfWeekStr && dStr <= endOfWeekStr;
      if (!inWeek) return { matches: false, dateStr: dStr };

      const sSem = parseSemNum(sessSemVal);
      const sDiv = sessDivVal ? String(sessDivVal).trim().toUpperCase() : null;
      const normSessDiv = normalizeDiv(sDiv);

      const semMatches = (!sSem || (studentSem && sSem === studentSem));
      const divMatches = (!sDiv || sDiv === 'ALL' || !normSessDiv || !normStudentDiv || normSessDiv === normStudentDiv);

      return { matches: semMatches && divMatches, dateStr: dStr };
    };

    const studentPresentQrIds = new Set((studentAtt || []).filter(a => a.qr_session_id).map(a => String(a.qr_session_id)));
    const studentPresentOtpIds = new Set((studentAtt || []).filter(a => a.otp_id).map(a => String(a.otp_id)));

    let totalSessions = 0;
    let attendedSessions = 0;
    let leaveSessions = 0;

    // Process QR sessions
    (qrSessions || []).forEach(q => {
      const { matches, dateStr } = isSessInWeekAndMatch(q.date, q.created_at, q.semester, q.division);
      if (matches) {
        totalSessions++;
        const dayItem = weekDaysMap.find(d => d.date === dateStr);
        if (dayItem) dayItem.total++;

        if (studentPresentQrIds.has(String(q.id))) {
          attendedSessions++;
          if (dayItem) dayItem.attended++;
        } else if (isDateOnApprovedLeave(dateStr)) {
          leaveSessions++;
          if (dayItem) dayItem.leave++;
        }
      }
    });

    // Process OTP sessions
    (otps || []).forEach(o => {
      const { matches, dateStr } = isSessInWeekAndMatch(o.date, o.generated_time, o.semester, o.division);
      if (matches) {
        totalSessions++;
        const dayItem = weekDaysMap.find(d => d.date === dateStr);
        if (dayItem) dayItem.total++;

        if (studentPresentOtpIds.has(String(o.id))) {
          attendedSessions++;
          if (dayItem) dayItem.attended++;
        } else if (isDateOnApprovedLeave(dateStr)) {
          leaveSessions++;
          if (dayItem) dayItem.leave++;
        }
      }
    });

    // Also account for any Manual attendance recorded this week
    (studentAtt || []).forEach(a => {
      if (a.device_id === 'Manual' && !a.qr_session_id && !a.otp_id) {
        let aDateStr = a.date;
        if (aDateStr && aDateStr >= startOfWeekStr && aDateStr <= endOfWeekStr) {
          totalSessions++;
          attendedSessions++;
          const dayItem = weekDaysMap.find(d => d.date === aDateStr);
          if (dayItem) {
            dayItem.total++;
            dayItem.attended++;
          }
        }
      }
    });

    const absentSessions = Math.max(0, totalSessions - attendedSessions - leaveSessions);
    const applicableSessions = attendedSessions + absentSessions;
    const percentage = applicableSessions > 0 ? Math.round((attendedSessions / applicableSessions) * 100) : 100;

    const options = { day: 'numeric', month: 'short' };
    const weekRangeStr = `${startOfWeek.toLocaleDateString('en-US', options)} - ${endOfWeek.toLocaleDateString('en-US', options)}`;

    res.json({
      semester: studentSem,
      division: studentDiv || 'All',
      weekRange: weekRangeStr,
      startOfWeek: startOfWeekStr,
      endOfWeek: endOfWeekStr,
      totalSessions,
      attendedSessions,
      absentSessions,
      leaveSessions,
      leaveDaysInWeek,
      percentage,
      days: weekDaysMap.map(d => ({
        dayName: d.dayName,
        date: d.date,
        total: d.total,
        attended: d.attended,
        leave: d.leave,
        onLeave: isDateOnApprovedLeave(d.date),
        absent: Math.max(0, d.total - d.attended - d.leave)
      }))
    });
  } catch (err) {
    console.error('Error calculating weekly analysis:', err);
    res.status(500).json({ error: 'Failed to fetch weekly analysis' });
  }
});

// GET Subject-Wise Attendance Breakdown for logged-in student (Dynamic by Semester & Real DB Sessions)
router.get('/subject-breakdown', authenticateJWT, async (req, res) => {
  if (req.user.role !== 'student') {
    return res.status(403).json({ error: 'Student access only.' });
  }

  try {
    // 1. Get logged in student's semester from DB
    let studentSem = req.user.semester ? parseInt(req.user.semester, 10) : 1;
    const { data: dbStudent } = await supabase.from('students')
      .select('semester')
      .eq('id', req.user.id)
      .maybeSingle();

    if (dbStudent && dbStudent.semester) {
      studentSem = parseInt(dbStudent.semester, 10);
    }

    // 2. Load all faculty members and assigned subjects
    const { data: facultyList } = await supabase.from('faculty').select('*');

    let subjectsMap = {};
    const subjectsFilePath = path.join(__dirname, '../data/faculty_subjects.json');
    if (fs.existsSync(subjectsFilePath)) {
      try {
        subjectsMap = JSON.parse(fs.readFileSync(subjectsFilePath, 'utf8'));
      } catch (e) { }
    }

    // Collect all subjects for studentSem from Faculty assignments
    const matchingSubjects = [];
    const seenNames = new Set();
    const facultySubjectListMap = new Map(); // facId -> [subjectNames]

    (facultyList || []).forEach(f => {
      let fSubjects = [];
      if (f.department && f.department.includes('||SUB:')) {
        try {
          const jsonStr = f.department.split('||SUB:')[1].split('||')[0];
          fSubjects = JSON.parse(jsonStr);
        } catch (e) { }
      }
      const fileSubs = subjectsMap[f.id] ||
        subjectsMap[String(f.id)] ||
        (f.employee_no && subjectsMap[f.employee_no]) ||
        (f.employee_no && subjectsMap[String(f.employee_no)]) ||
        (f.email && subjectsMap[f.email.toLowerCase()]) ||
        (f.username && subjectsMap[f.username.toLowerCase()]) ||
        [];
      if (Array.isArray(fileSubs) && fileSubs.length > 0) {
        fSubjects = fileSubs;
      }

      if (Array.isArray(fSubjects)) {
        const facSemSubs = [];
        fSubjects.forEach(sub => {
          const subSem = parseInt(sub.semester || '1', 10);
          if (subSem === studentSem) {
            const name = sub.subjectName ? String(sub.subjectName).trim() : (sub.name ? String(sub.name).trim() : '');
            if (name) {
              facSemSubs.push(name);
              const subCode = (sub.subjectCode && sub.subjectCode !== '-') ? sub.subjectCode : (sub.code && sub.code !== name ? sub.code : '');
              const subShort = sub.shortName || sub.shortCode || sub.short || getShortName(name);
              const subKey = subCode ? `${name.toLowerCase()}_${subCode.toLowerCase()}` : `${name.toLowerCase()}_${subShort.toLowerCase()}`;

              if (!seenNames.has(subKey)) {
                seenNames.add(subKey);
                matchingSubjects.push({
                  name,
                  code: subCode || '',
                  shortName: subShort
                });
              }
            }
          }
        });
        if (f.id) facultySubjectListMap.set(String(f.id), facSemSubs);
        if (f.employee_no) facultySubjectListMap.set(String(f.employee_no), facSemSubs);
        if (f.username) facultySubjectListMap.set(String(f.username), facSemSubs);
        if (f.email) facultySubjectListMap.set(String(f.email), facSemSubs);
      }
    });

    // 3. Query created QR sessions, OTP sessions and student attendance records
    const [{ data: qrSessions }, { data: otps }, { data: rawStudentAtt }] = await Promise.all([
      supabase.from('qr_sessions').select('id, created_by_faculty_id, semester, division, subject'),
      supabase.from('otp').select('id, generated_by, semester, division, subject'),
      supabase.from('attendance').select('id, status, qr_session_id, otp_id, device_id, subject, student_id')
    ]);

    // Build comprehensive set of student identifiers (IDs and enrollment numbers)
    const stuKeys = new Set();
    const addKey = (val) => {
      if (val === null || val === undefined) return;
      const s = String(val).trim();
      if (!s) return;
      stuKeys.add(s);
      stuKeys.add(s.toLowerCase());
      const clean = s.replace(/[^a-z0-9]/gi, '').toLowerCase();
      if (clean) stuKeys.add(clean);
    };

    addKey(req.user.id);
    addKey(req.user.enrollment_no);
    addKey(req.user.username);
    if (dbStudent) {
      addKey(dbStudent.id);
      addKey(dbStudent.enrollment_no);
      addKey(dbStudent.username);
      addKey(dbStudent.roll_no);
    }

    const studentAtt = (rawStudentAtt || []).filter(a => {
      const sId = a.student_id;
      const eNo = a.enrollment_no;

      const matchId = (sId !== null && sId !== undefined) && (stuKeys.has(String(sId).trim()) || stuKeys.has(String(sId).trim().toLowerCase()) || stuKeys.has(String(sId).replace(/[^a-z0-9]/gi, '').toLowerCase()));
      const matchEno = (eNo !== null && eNo !== undefined) && (stuKeys.has(String(eNo).trim()) || stuKeys.has(String(eNo).trim().toLowerCase()) || stuKeys.has(String(eNo).replace(/[^a-z0-9]/gi, '').toLowerCase()));

      const isStuMatch = matchId || matchEno;
      const st = String(a.status || '').toLowerCase();
      const isPresent = st === 'success' || st === 'present';
      return isStuMatch && isPresent;
    });

    const localMeta = getLocalSessionMetaMap();
    (qrSessions || []).forEach(q => {
      const meta = localMeta[`qr_${q.id}`];
      if (meta) {
        if (!q.subject && meta.subject) q.subject = meta.subject;
        if (!q.division && meta.division) q.division = meta.division;
      }
    });

    (otps || []).forEach(o => {
      const meta = localMeta[`otp_${o.id}`];
      if (meta) {
        if (!o.subject && meta.subject) o.subject = meta.subject;
        if (!o.division && meta.division) o.division = meta.division;
      }
    });

    const normalizeDiv = (str) => {
      if (!str) return '';
      return String(str).replace(/DIV(ISION)?/gi, '').replace(/[^A-Z0-9]/gi, '').trim().toUpperCase();
    };

    const studentDiv = (dbStudent && dbStudent.division) ? String(dbStudent.division).trim().toUpperCase() : (req.user.division ? String(req.user.division).trim().toUpperCase() : null);
    const normStudentDiv = normalizeDiv(studentDiv);

    function getShortName(fullName, shortInput) {
      if (shortInput && String(shortInput).trim() !== '' && !String(shortInput).trim().startsWith('BCA-')) {
        return String(shortInput).trim();
      }
      const str = String(fullName || '').trim();
      const parenMatch = str.match(/\(([^)]+)\)/);
      if (parenMatch && parenMatch[1] && parenMatch[1].trim().length <= 10) {
        return parenMatch[1].trim();
      }
      return str;
    }

    function parseSemNum(val) {
      if (val === null || val === undefined) return null;
      if (typeof val === 'number') return val;
      const str = String(val);
      const match = str.match(/\d+/);
      return match ? parseInt(match[0], 10) : null;
    }

    // Filter created sessions specifically for studentSem and studentDiv
    const semQrSessions = (qrSessions || []).filter(q => {
      const qSem = parseSemNum(q.semester);
      if (qSem !== null && qSem !== studentSem) return false;
      
      const normSessDiv = normalizeDiv(q.division);
      if (normSessDiv && normSessDiv !== 'ALL' && normStudentDiv) {
        if (normSessDiv !== normStudentDiv) return false;
      }
      return true;
    });

    const semOtps = (otps || []).filter(o => {
      const oSem = parseSemNum(o.semester);
      if (oSem !== null && oSem !== studentSem) return false;
      
      const normSessDiv = normalizeDiv(o.division);
      if (normSessDiv && normSessDiv !== 'ALL' && normStudentDiv) {
        if (normSessDiv !== normStudentDiv) return false;
      }
      return true;
    });

    // Dynamically add any unique subject names present in created sessions to matchingSubjects
    const allCreatedSessions = [...semQrSessions, ...semOtps];
    allCreatedSessions.forEach(sess => {
      if (sess.subject && String(sess.subject).trim() !== '') {
        const subName = String(sess.subject).trim();
        const key = subName.toLowerCase().replace(/lang(uage)?/gi, '').replace(/[^a-z0-9]/g, '');
        const alreadyExists = matchingSubjects.some(m => {
          const mKey = (m.name || '').toLowerCase().replace(/lang(uage)?/gi, '').replace(/[^a-z0-9]/g, '');
          const mShortKey = (m.shortName || '').toLowerCase().replace(/lang(uage)?/gi, '').replace(/[^a-z0-9]/g, '');
          const mCodeKey = (m.code || '').toLowerCase().replace(/[^a-z0-9]/g, '');
          return mKey === key || mShortKey === key || (mKey && key && (mKey.includes(key) || key.includes(mKey))) || (mCodeKey && key.includes(mCodeKey));
        });
        if (!alreadyExists) {
          matchingSubjects.push({
            name: subName,
            code: `SUB-${matchingSubjects.length + 1}`,
            shortName: getShortName(subName, '')
          });
        }
      }
    });

    const breakdown = matchingSubjects.map((sub, idx) => {
      const isSubMatch = (subjectStr) => {
        if (!subjectStr) return false;
        const sRaw = String(subjectStr).toLowerCase().trim();
        const sFullClean = sRaw.replace(/[^a-z0-9]/g, '');
        if (!sFullClean) return false;

        const codeRaw = (sub.code || '').toLowerCase().trim();
        const codeClean = codeRaw.replace(/[^a-z0-9]/g, '');

        const nameRaw = (sub.name || '').toLowerCase().trim();
        const nameFullClean = nameRaw.replace(/[^a-z0-9]/g, '');

        const shortRaw = (sub.shortName || '').toLowerCase().trim();
        const shortFullClean = shortRaw.replace(/[^a-z0-9]/g, '');

        // 1. If subject code is present in subjectStr (e.g. DSC-C-BCA-111T or DSC-C-BCA-112P)
        if (codeClean && codeClean.length >= 3) {
          if (sFullClean.includes(codeClean)) return true;
          // If session subject string contains a code pattern (dsc... or bca...) and it does NOT match this card's code, reject it
          const hasCodePattern = /(dsc|bca|sub)[a-z0-9]+/i.test(sRaw);
          if (hasCodePattern) return false;
        }

        // 2. Discriminate Practical vs Theory if specified
        const isSessPractical = /practical|lab|\bpr\b/i.test(sRaw) || (sRaw.endsWith('p') && sRaw.includes('bca'));
        const isCardPractical = /practical|lab|\bpr\b/i.test(nameRaw) || /practical|lab|\bpr\b/i.test(shortRaw) || (codeClean && codeClean.endsWith('p'));

        if (isSessPractical !== isCardPractical) {
          return false;
        }

        // 3. Exact full clean match
        if (sFullClean === nameFullClean || (shortFullClean && sFullClean === shortFullClean)) return true;

        // 4. Clean string match
        const sClean = sRaw.replace(/lang(uage)?|prog(ramming)?|lab|tech(nology)?|dev(elopment)?/gi, '').replace(/[^a-z0-9]/g, '');
        const nameClean = nameRaw.replace(/lang(uage)?|prog(ramming)?|lab|tech(nology)?|dev(elopment)?/gi, '').replace(/[^a-z0-9]/g, '');
        const shortClean = shortRaw.replace(/lang(uage)?|prog(ramming)?|lab|tech(nology)?|dev(elopment)?/gi, '').replace(/[^a-z0-9]/g, '');
        if (sClean && (sClean === nameClean || (shortClean && sClean === shortClean))) return true;

        // 5. Raw string match
        if (sRaw === nameRaw || (shortRaw && sRaw === shortRaw)) return true;

        return false;
      };

      // Match created QR sessions for this specific subject
      const matchingQrSessions = semQrSessions.filter(q => {
        if (q.subject && String(q.subject).trim() !== '') {
          return isSubMatch(q.subject);
        }
        // Fallback: check if any student attendance record for this session has a matching subject
        const linkedAtt = (studentAtt || []).find(a => String(a.qr_session_id) === String(q.id));
        if (linkedAtt && linkedAtt.subject && isSubMatch(linkedAtt.subject)) {
          return true;
        }
        return false;
      });

      // Match created OTP sessions for this specific subject
      const matchingOtps = semOtps.filter(o => {
        if (o.subject && String(o.subject).trim() !== '') {
          return isSubMatch(o.subject);
        }
        // Fallback: check if any student attendance record for this session has a matching subject
        const linkedAtt = (studentAtt || []).find(a => String(a.otp_id) === String(o.id));
        if (linkedAtt && linkedAtt.subject && isSubMatch(linkedAtt.subject)) {
          return true;
        }
        return false;
      });

      let totalCreated = matchingQrSessions.length + matchingOtps.length;
      let attendedCount = 0;
      const countedAttIds = new Set();

      matchingQrSessions.forEach(q => {
        const linkedAtt = (studentAtt || []).find(a => String(a.qr_session_id) === String(q.id));
        if (linkedAtt) {
          attendedCount++;
          countedAttIds.add(String(linkedAtt.id));
        }
      });

      matchingOtps.forEach(o => {
        const linkedAtt = (studentAtt || []).find(a => String(a.otp_id) === String(o.id));
        if (linkedAtt) {
          attendedCount++;
          countedAttIds.add(String(linkedAtt.id));
        }
      });

      // Account for any remaining attendance records for this student tagged with this subject
      (studentAtt || []).forEach(a => {
        if (!countedAttIds.has(String(a.id)) && a.subject && isSubMatch(a.subject)) {
          attendedCount++;
          countedAttIds.add(String(a.id));
        }
      });

      if (attendedCount > totalCreated) {
        totalCreated = attendedCount;
      }

      const pct = totalCreated > 0 ? Math.round((attendedCount / totalCreated) * 100) : 100;
      const shortName = sub.shortName || getShortName(sub.name, sub.code);
      const subjectCode = (sub.code && sub.code !== sub.name) ? sub.code : `BCA-${studentSem}0${idx + 1}`;

      return {
        name: sub.name,
        shortName: shortName,
        code: subjectCode,
        attended: attendedCount,
        total: totalCreated,
        pct: pct
      };
    });

    res.json({
      semester: studentSem,
      breakdown
    });
  } catch (err) {
    console.error('Error fetching subject breakdown:', err);
    res.status(500).json({ error: 'Failed to fetch subject breakdown' });
  }
});

// In-Memory Cache for Semester Attendance Matrix to eliminate DB aggregation delays
const semesterMatrixCache = new Map();
const SEMESTER_MATRIX_CACHE_TTL = 45000; // 45 seconds cache

function getMatrixCache(key) {
  const cached = semesterMatrixCache.get(key);
  if (cached && (Date.now() - cached.timestamp < SEMESTER_MATRIX_CACHE_TTL)) {
    return cached.data;
  }
  semesterMatrixCache.delete(key);
  return null;
}

function setMatrixCache(key, data) {
  semesterMatrixCache.set(key, {
    timestamp: Date.now(),
    data
  });
  if (semesterMatrixCache.size > 50) {
    const oldestKey = semesterMatrixCache.keys().next().value;
    semesterMatrixCache.delete(oldestKey);
  }
}

function invalidateMatrixCache() {
  semesterMatrixCache.clear();
}

// GET Semester Master Attendance Matrix (Date-Wise Subject Grid)
router.get('/semester-matrix', authenticateJWT, requireAdmin, async (req, res) => {
  const { semester, division, startDate, endDate, date, subject, mode, all } = req.query;

  const semParam = semester ? String(semester).trim() : 'ALL';
  const isAllSem = semParam === 'ALL' || semParam === '' || semParam.toLowerCase() === 'all';
  const semNum = isAllSem ? 'ALL' : semParam.replace(/\D/g, '').trim();

  // Return cached result if available to make sidebar switching instantaneous (< 5ms)
  const cacheKey = `${req.user ? (req.user.faculty_id || req.user.id) : 'anon'}_${req.originalUrl || req.url}`;
  const cachedData = getMatrixCache(cacheKey);
  if (cachedData) {
    return res.json(cachedData);
  }

  try {
    const localMeta = getLocalSessionMetaMap();

    // 1. Efficient targeted fetch for registered students
    let studentQuery = supabase
      .from('students')
      .select('id, enrollment_no, roll_no, division, name, email, semester, mobile');

    if (!isAllSem) {
      studentQuery = studentQuery.or(`semester.eq.${semNum},semester.eq.Sem ${semNum},semester.eq.Semester ${semNum},semester.eq.sem_${semNum}`);
    }
    if (division && division !== 'ALL') {
      studentQuery = studentQuery.eq('division', division);
    }

    const { data: fetchedStudents, error: studentErr } = await studentQuery.limit(2500);
    if (studentErr) throw studentErr;

    let targetStudents = (fetchedStudents || []).filter(s => {
      if (!isAllSem) {
        const sSem = String(s.semester || '').replace(/\D/g, '').trim();
        if (sSem !== semNum) return false;
      }
      if (division && division !== 'ALL') {
        const sDiv = String(s.division || '').trim().toUpperCase();
        if (sDiv !== String(division).trim().toUpperCase()) return false;
      }
      return true;
    });

    const allStudents = fetchedStudents || [];

    // Sort students by Semester first (if ALL), then Division (A, B, C...), then numerically by roll_no
    targetStudents.sort((a, b) => {
      if (isAllSem) {
        const semA = parseInt(String(a.semester || '').replace(/\D/g, ''), 10) || 0;
        const semB = parseInt(String(b.semester || '').replace(/\D/g, ''), 10) || 0;
        if (semA !== semB) return semA - semB;
      }
      const divA = String(a.division || 'A').trim().toUpperCase();
      const divB = String(b.division || 'A').trim().toUpperCase();
      if (divA !== divB) {
        return divA.localeCompare(divB);
      }
      const rA = parseInt(String(a.roll_no || '').replace(/\D/g, ''), 10);
      const rB = parseInt(String(b.roll_no || '').replace(/\D/g, ''), 10);
      if (!isNaN(rA) && !isNaN(rB)) return rA - rB;
      if (!isNaN(rA)) return -1;
      if (!isNaN(rB)) return 1;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });

    // 2. Fetch faculties, qr_sessions, otp sessions, and targeted attendance records
    let qrQuery = supabase.from('qr_sessions').select('id, created_at, created_by_faculty_id, semester, division, subject, date');
    let otpQuery = supabase.from('otp').select('id, generated_time, generated_by, semester, division, subject, date');

    // Note: Filter semester flexibly in JS (using session row or localMeta) instead of strict SQL .eq('semester', semInt)
    // so text formats like 'Sem 2' / 'Semester 2' or null values resolved via localMeta are never dropped.

    const isFacultyMode = mode === 'faculty' || req.query.view === 'faculty' || ((req.user.role === 'faculty' || req.user.isFacultyUser || req.user.hasFacultyAccess) && mode !== 'admin' && all !== 'true');
    const isAdminView = (mode === 'admin' || all === 'true') && mode !== 'faculty' && req.query.view !== 'faculty';

    if (isFacultyMode && !isAdminView) {
      const allUserFacIds = await getAllFacultyIdsForUser(req.user);
      const facIdNumbers = Array.from(allUserFacIds).map(n => parseInt(n, 10)).filter(n => !isNaN(n));
      if (facIdNumbers.length > 0) {
        qrQuery = qrQuery.in('created_by_faculty_id', facIdNumbers);
        otpQuery = otpQuery.in('generated_by', facIdNumbers);
      }
    }

    if (date) {
      qrQuery = qrQuery.eq('date', date);
      otpQuery = otpQuery.eq('date', date);
    } else if (startDate && endDate) {
      qrQuery = qrQuery.gte('date', startDate).lte('date', endDate);
      otpQuery = otpQuery.gte('date', startDate).lte('date', endDate);
    }

    const [
      facultiesRes,
      qrSessionsRes,
      otpSessionsRes,
      approvedLeavesList
    ] = await Promise.all([
      supabase.from('faculty').select('id, name'),
      qrQuery,
      otpQuery,
      getApprovedLeavesList()
    ]);

    if (qrSessionsRes?.error) {
      console.error('[semester-matrix] qrSessions query error:', qrSessionsRes.error);
    }
    if (otpSessionsRes?.error) {
      console.error('[semester-matrix] otpSessions query error:', otpSessionsRes.error);
    }

    const faculties = facultiesRes?.data || [];
    const qrSessions = qrSessionsRes?.data || [];
    const otpSessions = otpSessionsRes?.data || [];

    // Targeted attendance fetch only for the target students in this semester (sub-20ms execution)
    let allAttendance = [];
    const targetStudentIds = targetStudents.map(s => s.id).filter(Boolean);

    if (targetStudentIds.length > 0) {
      if (targetStudentIds.length <= 100) {
        let attQuery = supabase.from('attendance')
          .select('id, student_id, qr_session_id, otp_id, date, time, status, subject, device_id, distance')
          .in('status', ['Success', 'Present'])
          .in('student_id', targetStudentIds);

        if (date) {
          attQuery = attQuery.eq('date', date);
        } else if (startDate && endDate) {
          attQuery = attQuery.gte('date', startDate).lte('date', endDate);
        }

        const { data: attData } = await attQuery;
        allAttendance = attData || [];
      } else {
        const chunks = [];
        for (let i = 0; i < targetStudentIds.length; i += 100) {
          chunks.push(targetStudentIds.slice(i, i + 100));
        }
        const attResults = await Promise.all(
          chunks.map(chunkIds => {
            let q = supabase.from('attendance')
              .select('id, student_id, qr_session_id, otp_id, date, time, status, subject, device_id, distance')
              .in('status', ['Success', 'Present'])
              .in('student_id', chunkIds);
            if (date) q = q.eq('date', date);
            else if (startDate && endDate) q = q.gte('date', startDate).lte('date', endDate);
            return q;
          })
        );
        attResults.forEach(r => {
          if (r.data) allAttendance.push(...r.data);
        });
      }
    }

    const facMap = new Map((faculties || []).map(f => [String(f.id), f.name]));
    const studentIdSet = new Set(targetStudents.map(s => String(s.id)));

    const cleanSubjectName = (sub) => {
      if (!sub) return 'Lecture';
      let s = String(sub).trim();
      s = s.replace(/\s*[\(\[][^()\[\]]*[\)\]]/g, '').trim();
      s = s.replace(/\s*[\(\[][^()\[\]]*[\)\]]/g, '').trim();
      s = s.replace(/\s*\(\s*\)/g, '').replace(/\s*\[\s*\]/g, '').trim();
      return s || String(sub).trim() || 'Lecture';
    };

    const parseTimeSeconds = (timeVal, fallbackIso) => {
      if (timeVal) {
        const m = String(timeVal).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?$/i);
        if (m) {
          let h = parseInt(m[1], 10);
          const min = parseInt(m[2], 10);
          const sec = m[3] ? parseInt(m[3], 10) : 0;
          const meridiem = m[4] ? m[4].toUpperCase() : '';
          if (meridiem === 'PM' && h < 12) h += 12;
          if (meridiem === 'AM' && h === 12) h = 0;
          if (h >= 0 && h <= 23 && min >= 0 && min <= 59 && sec >= 0 && sec <= 59) {
            return h * 3600 + min * 60 + sec;
          }
        }
      }
      if (fallbackIso) {
        const d = new Date(fallbackIso);
        if (!isNaN(d.getTime())) {
          return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
        }
      }
      return null;
    };

    const formatManualDisplayTime = (dateStr, timeVal) => {
      if (timeVal) {
        try {
          if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(String(timeVal).trim()) && dateStr) {
            const parts = String(timeVal).trim().split(':');
            const hh = parts[0].padStart(2, '0');
            const mm = parts[1].padStart(2, '0');
            const ss = (parts[2] || '00').padStart(2, '0');
            const d = new Date(`${dateStr}T${hh}:${mm}:${ss}`);
            if (!isNaN(d.getTime())) {
              return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            }
          }
        } catch(e) {}
        return String(timeVal).trim();
      }
      return 'Class';
    };

    // 3. Identify and collect all sessions conducted for this semester (grouped by Date, Subject, Division & TimeSlot)
    const sessionMap = new Map();

    // Collect matching QR sessions
    (qrSessions || []).forEach(q => {
      const qMeta = localMeta[`qr_${q.id}`] || {};
      const rawQSem = q.semester ?? qMeta.semester ?? '';
      const qSem = rawQSem ? String(rawQSem).replace(/\D/g, '').trim() : '';
      const qDiv = q.division || qMeta.division || 'ALL';
      if (isAllSem || !qSem || qSem === semNum) {
        if (division && division !== 'ALL' && qDiv && String(qDiv).toUpperCase() !== 'ALL') {
          if (String(qDiv).toUpperCase() !== String(division).toUpperCase()) return;
        }

        const sessDate = q.date || (q.created_at ? getLocalDateString(new Date(q.created_at)) : getLocalDateString());
        if (date && sessDate !== date) return;
        if (startDate && endDate && (sessDate < startDate || sessDate > endDate)) return;

        let rawSub = q.subject || (localMeta[`qr_${q.id}`] ? localMeta[`qr_${q.id}`].subject : null) || 'General';
        let sub = cleanSubjectName(rawSub);
        if (subject && subject !== 'ALL' && String(sub).toLowerCase() !== String(subject).toLowerCase() && String(rawSub).toLowerCase() !== String(subject).toLowerCase()) return;

        const facName = facMap.get(String(q.created_by_faculty_id)) || 'Faculty';
        let formattedTime = 'Session';
        if (q.created_at) {
          try {
            formattedTime = new Date(q.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          } catch(e) {}
        }

        const slotKey = `qr_${q.id}`;

        if (!sessionMap.has(slotKey)) {
          sessionMap.set(slotKey, {
            key: slotKey,
            sessionIds: new Set([String(q.id)]),
            qrSessionIds: new Set([String(q.id)]),
            otpSessionIds: new Set(),
            id: q.id,
            type: 'QR',
            date: sessDate,
            time: formattedTime,
            timeSeconds: parseTimeSeconds(formattedTime, q.created_at),
            created_at: q.created_at || sessDate,
            subject: sub,
            faculty_name: facName,
            semester: qSem || null,
            division: qDiv,
            logs: []
          });
        } else {
          const sObj = sessionMap.get(slotKey);
          sObj.sessionIds.add(String(q.id));
          sObj.qrSessionIds.add(String(q.id));
        }
      }
    });

    // Collect matching OTP sessions
    (otpSessions || []).forEach(o => {
      const oMeta = localMeta[`otp_${o.id}`] || {};
      const rawOSem = o.semester ?? oMeta.semester ?? '';
      const oSem = rawOSem ? String(rawOSem).replace(/\D/g, '').trim() : '';
      const oDiv = o.division || oMeta.division || 'ALL';
      if (isAllSem || !oSem || oSem === semNum) {
        if (division && division !== 'ALL' && oDiv && String(oDiv).toUpperCase() !== 'ALL') {
          if (String(oDiv).toUpperCase() !== String(division).toUpperCase()) return;
        }

        const otpDateVal = o.date || (o.generated_time ? getLocalDateString(new Date(o.generated_time)) : (o.created_at ? getLocalDateString(new Date(o.created_at)) : getLocalDateString()));
        const sessDate = otpDateVal;
        if (date && sessDate !== date) return;
        if (startDate && endDate && (sessDate < startDate || sessDate > endDate)) return;

        let rawSub = o.subject || (localMeta[`otp_${o.id}`] ? localMeta[`otp_${o.id}`].subject : null) || 'General';
        let sub = cleanSubjectName(rawSub);
        if (subject && subject !== 'ALL' && String(sub).toLowerCase() !== String(subject).toLowerCase() && String(rawSub).toLowerCase() !== String(subject).toLowerCase()) return;

        const facName = facMap.get(String(o.generated_by)) || 'Faculty';
        let formattedTime = 'Session';
        const rawTime = o.generated_time || o.created_at;
        if (rawTime) {
          try {
            formattedTime = new Date(rawTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          } catch(e) {}
        }

        const slotKey = `otp_${o.id}`;

        if (!sessionMap.has(slotKey)) {
          sessionMap.set(slotKey, {
            key: slotKey,
            sessionIds: new Set([String(o.id)]),
            qrSessionIds: new Set(),
            otpSessionIds: new Set([String(o.id)]),
            id: o.id,
            type: 'OTP',
            date: sessDate,
            time: formattedTime,
            timeSeconds: parseTimeSeconds(formattedTime, rawTime),
            created_at: rawTime || sessDate,
            subject: sub,
            faculty_name: facName,
            semester: oSem || null,
            division: oDiv,
            logs: []
          });
        } else {
          const sObj = sessionMap.get(slotKey);
          sObj.sessionIds.add(String(o.id));
          sObj.otpSessionIds.add(String(o.id));
        }
      }
    });

    const studentDivMap = new Map(
      (targetStudents || []).map(s => [String(s.id), String(s.division || 'A').trim().toUpperCase()])
    );
    const unlinkedManualLogs = [];

    // Also link any manual or direct attendance records
    (allAttendance || []).forEach(att => {
      if (!studentIdSet.has(String(att.student_id))) return;
      if (att.status !== 'Success' && att.status !== 'Present') return;

      const attDate = att.date || getLocalDateString();
      if (date && attDate !== date) return;
      if (startDate && endDate && (attDate < startDate || attDate > endDate)) return;

      if (att.qr_session_id) {
        let matched = false;
        for (const sessObj of sessionMap.values()) {
          if (sessObj.qrSessionIds && sessObj.qrSessionIds.has(String(att.qr_session_id))) {
            sessObj.logs.push(att);
            matched = true;
            return;
          }
        }
        if (!matched && isFacultyMode && !isAdminView) return;
        const rawSub = att.subject || 'Class Lecture';
        const manSub = cleanSubjectName(rawSub);
        if (subject && subject !== 'ALL' && String(manSub).toLowerCase() !== String(subject).toLowerCase() && String(rawSub).toLowerCase() !== String(subject).toLowerCase()) return;
        const qrFallbackKey = `qr_${att.qr_session_id}`;
        if (!sessionMap.has(qrFallbackKey)) {
          sessionMap.set(qrFallbackKey, {
            key: qrFallbackKey,
            sessionIds: new Set([String(att.qr_session_id)]),
            qrSessionIds: new Set([String(att.qr_session_id)]),
            otpSessionIds: new Set(),
            id: att.qr_session_id,
            type: att.device_id === 'Manual' ? 'Manual' : 'QR',
            date: attDate,
            time: formatManualDisplayTime(attDate, att.time),
            timeSeconds: parseTimeSeconds(att.time, att.created_at),
            created_at: att.date ? `${att.date}T${att.time || '00:00:00'}` : attDate,
            subject: manSub,
            faculty_name: att.device_id === 'Manual' ? 'Faculty (Manual)' : 'Faculty',
            division: 'ALL',
            logs: []
          });
        }
        sessionMap.get(qrFallbackKey).logs.push(att);
        return;
      }

      if (att.otp_id) {
        let matched = false;
        for (const sessObj of sessionMap.values()) {
          if (sessObj.otpSessionIds && sessObj.otpSessionIds.has(String(att.otp_id))) {
            sessObj.logs.push(att);
            matched = true;
            return;
          }
        }
        if (!matched && isFacultyMode && !isAdminView) return;
        const rawSub = att.subject || 'Class Lecture';
        const manSub = cleanSubjectName(rawSub);
        if (subject && subject !== 'ALL' && String(manSub).toLowerCase() !== String(subject).toLowerCase() && String(rawSub).toLowerCase() !== String(subject).toLowerCase()) return;
        const otpFallbackKey = `otp_${att.otp_id}`;
        if (!sessionMap.has(otpFallbackKey)) {
          sessionMap.set(otpFallbackKey, {
            key: otpFallbackKey,
            sessionIds: new Set([String(att.otp_id)]),
            qrSessionIds: new Set(),
            otpSessionIds: new Set([String(att.otp_id)]),
            id: att.otp_id,
            type: att.device_id === 'Manual' ? 'Manual' : 'OTP',
            date: attDate,
            time: formatManualDisplayTime(attDate, att.time),
            timeSeconds: parseTimeSeconds(att.time, att.created_at),
            created_at: att.date ? `${att.date}T${att.time || '00:00:00'}` : attDate,
            subject: manSub,
            faculty_name: att.device_id === 'Manual' ? 'Faculty (Manual)' : 'Faculty',
            division: 'ALL',
            logs: []
          });
        }
        sessionMap.get(otpFallbackKey).logs.push(att);
        return;
      }

      const rawSub = att.subject || 'Class Lecture';
      const manSub = cleanSubjectName(rawSub);
      if (subject && subject !== 'ALL' && String(manSub).toLowerCase() !== String(subject).toLowerCase() && String(rawSub).toLowerCase() !== String(subject).toLowerCase()) return;

      unlinkedManualLogs.push({
        att,
        attDate,
        manSub,
        cleanSubLower: manSub.toLowerCase(),
        timeSeconds: parseTimeSeconds(att.time, att.created_at),
        studentDiv: studentDivMap.get(String(att.student_id)) || 'A'
      });
    });

    // Group unlinked manual attendance records belonging to the same session into a single session column
    unlinkedManualLogs.sort((a, b) => {
      const dCmp = String(a.attDate).localeCompare(String(b.attDate));
      if (dCmp !== 0) return dCmp;
      const tA = a.timeSeconds !== null ? a.timeSeconds : Number.MAX_SAFE_INTEGER;
      const tB = b.timeSeconds !== null ? b.timeSeconds : Number.MAX_SAFE_INTEGER;
      if (tA !== tB) return tA - tB;
      return (Number(a.att.id) || 0) - (Number(b.att.id) || 0);
    });

    const SESSION_MERGE_WINDOW_SEC = 45 * 60;
    const manualGroups = [];
    let manualGroupCounter = 1;

    unlinkedManualLogs.forEach(item => {
      const { att, attDate, manSub, cleanSubLower, timeSeconds, studentDiv } = item;
      const stId = String(att.student_id);

      // 1. Attach to an existing QR/OTP session on the same date/subject/division within the session window if student isn't already marked
      let attachedSess = null;
      for (const sessObj of sessionMap.values()) {
        if (sessObj.type === 'Manual') continue;
        if (sessObj.date !== attDate) continue;
        if (cleanSubjectName(sessObj.subject).toLowerCase() !== cleanSubLower) continue;
        const sessDiv = String(sessObj.division || 'ALL').trim().toUpperCase();
        if (sessDiv !== 'ALL' && sessDiv !== '' && sessDiv !== studentDiv) continue;
        if (sessObj.logs.some(l => String(l.student_id) === stId)) continue;
        if (sessObj.timeSeconds !== null && timeSeconds !== null && Math.abs(timeSeconds - sessObj.timeSeconds) > SESSION_MERGE_WINDOW_SEC) continue;
        attachedSess = sessObj;
        break;
      }

      if (attachedSess) {
        attachedSess.logs.push(att);
        return;
      }

      // 2. Otherwise merge into the active manual session group for the same date & subject within the session window
      let targetGroup = null;
      for (const grp of manualGroups) {
        if (grp.date !== attDate || grp.cleanSubLower !== cleanSubLower) continue;
        if (grp.studentIds.has(stId)) continue;
        if (grp.lastTimeSeconds !== null && timeSeconds !== null && Math.abs(timeSeconds - grp.lastTimeSeconds) > SESSION_MERGE_WINDOW_SEC) continue;
        targetGroup = grp;
        break;
      }

      if (!targetGroup) {
        const manKey = `manual_${attDate}_${manSub.replace(/\s+/g, '_')}_g${manualGroupCounter++}`;
        const sessObj = {
          key: manKey,
          id: att.id,
          type: 'Manual',
          date: attDate,
          time: formatManualDisplayTime(attDate, att.time),
          created_at: att.date ? `${att.date}T${att.time || '00:00:00'}` : attDate,
          subject: manSub,
          faculty_name: 'Faculty (Manual)',
          division: 'ALL',
          logs: []
        };
        sessionMap.set(manKey, sessObj);
        targetGroup = {
          date: attDate,
          cleanSubLower,
          lastTimeSeconds: timeSeconds,
          studentIds: new Set(),
          sessObj
        };
        manualGroups.push(targetGroup);
      }

      targetGroup.sessObj.logs.push(att);
      targetGroup.studentIds.add(stId);
      if (timeSeconds !== null) {
        targetGroup.lastTimeSeconds = targetGroup.lastTimeSeconds !== null ? Math.max(targetGroup.lastTimeSeconds, timeSeconds) : timeSeconds;
      }
    });

    // Exclude orphaned 0-attendance sessions belonging to an emptied/deleted semester when students exist
    const existingSemSet = new Set(
      (allStudents || []).map(s => String(s.semester || '').replace(/\D/g, '').trim()).filter(Boolean)
    );

    // 4. Sort sessions strictly chronologically (Date Ascending -> Created_at Ascending)
    const sessionsList = Array.from(sessionMap.values())
      .filter(sess => {
        if (existingSemSet.size > 0 && sess.semester && !existingSemSet.has(String(sess.semester))) {
          if (!sess.logs || sess.logs.length === 0) return false;
        }
        return true;
      })
      .sort((a, b) => {
      const tA = new Date(a.created_at || (a.date + 'T' + (a.rawTime || '00:00:00'))).getTime() || 0;
      const tB = new Date(b.created_at || (b.date + 'T' + (b.rawTime || '00:00:00'))).getTime() || 0;
      if (tA !== tB) return tA - tB;
      const idA = parseInt(String(a.id || 0).replace(/\D/g, ''), 10) || 0;
      const idB = parseInt(String(b.id || 0).replace(/\D/g, ''), 10) || 0;
      return idA - idB;
    });

    // Detect multiple sessions on same date for same subject to distinguish display labels
    const subDateCounts = {};
    sessionsList.forEach(s => {
      const k = `${s.date}_${cleanSubjectName(s.subject)}`;
      subDateCounts[k] = (subDateCounts[k] || 0) + 1;
    });

    const subDateCurrentIdx = {};
    sessionsList.forEach(sess => {
      const k = `${sess.date}_${cleanSubjectName(sess.subject)}`;
      const totalCount = subDateCounts[k] || 1;
      const currentIdx = (subDateCurrentIdx[k] || 0) + 1;
      subDateCurrentIdx[k] = currentIdx;

      if (totalCount > 1) {
        sess.displayTime = `${sess.time} (S${currentIdx})`;
        sess.sessionLabel = `${sess.subject} (Session ${currentIdx})`;
      } else {
        sess.displayTime = sess.time;
        sess.sessionLabel = sess.subject;
      }
    });

    // 5. Build Grouped Date structure (Date -> [Subjects/Sessions])
    const dateGroupsMap = new Map();
    sessionsList.forEach(sess => {
      if (!dateGroupsMap.has(sess.date)) {
        let fDate = sess.date;
        try {
          fDate = new Date(sess.date + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
        } catch(e) {}
        dateGroupsMap.set(sess.date, {
          date: sess.date,
          formattedDate: fDate,
          sessions: []
        });
      }
      dateGroupsMap.get(sess.date).sessions.push({
        columnKey: sess.key,
        subject: sess.subject,
        time: sess.displayTime || sess.time,
        sessionLabel: sess.sessionLabel,
        type: sess.type,
        faculty_name: sess.faculty_name,
        division: sess.division
      });
    });

    const dateGroups = Array.from(dateGroupsMap.values());

    // 6. Build Columns list & Matrix lookup
    const columns = sessionsList.map(s => {
      let fDate = s.date;
      try {
        fDate = new Date(s.date + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
      } catch(e) {}
      return {
        columnKey: s.key,
        date: s.date,
        formattedDate: fDate,
        subject: s.subject,
        time: s.displayTime || s.time,
        sessionLabel: s.sessionLabel,
        type: s.type,
        faculty_name: s.faculty_name,
        division: s.division
      };
    });

    const totalLectures = columns.length;
    let totalPresentOverall = 0;
    let totalPossibleOverall = 0;
    const attendanceMatrix = {};

    const leavesByStudentId = new Map();
    const leavesByEnrollment = new Map();
    (approvedLeavesList || []).forEach(lv => {
      if (!lv || String(lv.status || '').trim().toLowerCase() !== 'approved') return;
      const fromD = normalizeLeaveDateStr(lv.from_date || lv.from || lv.date_submitted);
      const toD = normalizeLeaveDateStr(lv.to_date || lv.to) || fromD;
      if (!fromD) return;
      const range = {
        fromDate: fromD <= toD ? fromD : toD,
        toDate: fromD <= toD ? toD : fromD,
        type: lv.type || 'Approved Leave',
        reason: lv.reason || '',
        approvedBy: lv.reviewed_by || ''
      };
      if (lv.student_id !== undefined && lv.student_id !== null && String(lv.student_id).trim() !== '') {
        const k = String(lv.student_id).trim();
        if (!leavesByStudentId.has(k)) leavesByStudentId.set(k, []);
        leavesByStudentId.get(k).push(range);
      }
      const enrollKey = String(lv.enrollment_no || lv.student_enrollment || '').trim().toLowerCase();
      if (enrollKey) {
        if (!leavesByEnrollment.has(enrollKey)) leavesByEnrollment.set(enrollKey, []);
        leavesByEnrollment.get(enrollKey).push(range);
      }
    });

    const studentMatrixRows = targetStudents.map(student => {
      const stId = String(student.id);
      const stEnroll = String(student.enrollment_no || '').trim().toLowerCase();
      const studentLeaves = [
        ...(leavesByStudentId.get(stId) || []),
        ...(stEnroll ? (leavesByEnrollment.get(stEnroll) || []) : [])
      ];
      attendanceMatrix[stId] = {};

      let presentCount = 0;
      let absentCount = 0;
      let leaveCount = 0;
      let applicableCount = 0;

      const studentDiv = String(student.division || 'A').trim().toUpperCase();

      columns.forEach(col => {
        const sess = sessionMap.get(col.columnKey);
        const matchLog = sess ? sess.logs.find(l => String(l.student_id) === stId && (l.status === 'Success' || l.status === 'Present')) : null;

        const sessDiv = String(col.division || 'ALL').trim().toUpperCase();
        const isApplicable = sessDiv === 'ALL' || sessDiv === '' || studentDiv === sessDiv;

        if (matchLog) {
          attendanceMatrix[stId][col.columnKey] = {
            status: 'P',
            time: matchLog.time || null,
            method: col.type,
            distance: matchLog.distance || null
          };
          presentCount++;
          applicableCount++;
        } else if (isApplicable) {
          const matchedLeave = studentLeaves.find(lv => col.date >= lv.fromDate && col.date <= lv.toDate);
          if (matchedLeave) {
            attendanceMatrix[stId][col.columnKey] = {
              status: 'L',
              time: null,
              method: null,
              distance: null,
              leaveType: matchedLeave.type,
              leaveReason: matchedLeave.reason,
              leaveFrom: matchedLeave.fromDate,
              leaveTo: matchedLeave.toDate,
              approvedBy: matchedLeave.approvedBy
            };
            leaveCount++;
          } else {
            attendanceMatrix[stId][col.columnKey] = {
              status: 'A',
              time: null,
              method: null,
              distance: null
            };
            absentCount++;
            applicableCount++;
          }
        } else {
          attendanceMatrix[stId][col.columnKey] = {
            status: 'NA',
            time: null,
            method: null,
            distance: null,
            targetDivision: col.division
          };
        }
      });

      const pct = applicableCount > 0 ? Math.round((presentCount / applicableCount) * 100) : (totalLectures === 0 ? 0 : 100);
      totalPresentOverall += presentCount;
      totalPossibleOverall += applicableCount;

      return {
        ...student,
        presentCount,
        absentCount,
        leaveCount,
        applicableCount,
        pct
      };
    });

    const overallAttendancePct = totalPossibleOverall > 0 ? Math.round((totalPresentOverall / totalPossibleOverall) * 100) : 0;
    const uniqueSubjects = Array.from(new Set(sessionsList.map(s => s.subject).filter(Boolean)));

    // Available divisions in this semester
    const semStudentsAllDivs = (allStudents || []).filter(s => {
      if (isAllSem) return true;
      const sSem = String(s.semester || '').replace(/\D/g, '').trim();
      return sSem === semNum;
    });
    const availableDivsSet = new Set();
    semStudentsAllDivs.forEach(s => {
      if (s.division && String(s.division).trim()) {
        availableDivsSet.add(String(s.division).trim().toUpperCase());
      }
    });
    (sessionsList || []).forEach(sess => {
      if (sess.division && sess.division !== 'ALL' && String(sess.division).trim()) {
        availableDivsSet.add(String(sess.division).trim().toUpperCase());
      }
    });
    const availableDivisions = Array.from(availableDivsSet).sort();

    const responsePayload = {
      success: true,
      semester: semNum,
      students: studentMatrixRows,
      columns,
      dateGroups,
      attendanceMatrix,
      uniqueSubjects,
      availableDivisions,
      summary: {
        totalStudents: targetStudents.length,
        totalLectures,
        overallAttendancePct,
        highAttendanceCount: studentMatrixRows.filter(s => s.pct >= 75).length,
        lowAttendanceCount: studentMatrixRows.filter(s => s.pct < 75).length
      }
    };

    setMatrixCache(cacheKey, responsePayload);
    res.json(responsePayload);
  } catch (err) {
    console.error('Error fetching semester attendance matrix:', err);
    res.status(500).json({ error: 'Failed to generate semester attendance matrix.' });
  }
});

router.invalidateMatrixCache = invalidateMatrixCache;
module.exports = router;

