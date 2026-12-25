const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { supabase } = require('../db');
const { authenticateJWT } = require('./auth');
const { notifyChange } = require('../syncEmitter');

const sessionMetaPath = path.join(__dirname, '../data/session_meta.json');
function saveLocalSessionMeta(type, id, subject, division, qrTime = null, semester = null) {
  try {
    let meta = {};
    if (fs.existsSync(sessionMetaPath)) {
      try { meta = JSON.parse(fs.readFileSync(sessionMetaPath, 'utf8')); } catch(e) {}
    }
    meta[`${type}_${id}`] = {
      subject: subject || null,
      division: division || null,
      semester: semester || null,
      qr_time: qrTime || null,
      updated_at: new Date().toISOString()
    };
    if (!fs.existsSync(path.dirname(sessionMetaPath))) fs.mkdirSync(path.dirname(sessionMetaPath), { recursive: true });
    fs.writeFileSync(sessionMetaPath, JSON.stringify(meta, null, 2), 'utf8');
  } catch (e) {
    console.error('Error saving local session meta:', e);
  }
}

// Middleware to restrict to admins or faculty
const requireAdminOrFaculty = (req, res, next) => {
  if (req.user && (req.user.role === 'admin' || req.user.role === 'faculty' || req.user.isFacultyUser || req.user.hasAdminAccess || req.user.hasFacultyAccess)) {
    next();
  } else {
    res.status(403).json({ error: 'Access denied. Admins or Faculty only' });
  }
};

// Middleware to restrict strictly to faculty (or admin acting as faculty)
const requireFacultyOnly = (req, res, next) => {
  if (req.user && (req.user.role === 'faculty' || req.user.role === 'admin' || req.user.isFacultyUser || req.user.hasFacultyAccess || req.user.hasAdminAccess)) {
    next();
  } else {
    res.status(403).json({ error: 'Access denied. Faculty only can generate QR codes.' });
  }
};

// Get today's local date string (YYYY-MM-DD)
function getLocalDateString() {
  const d = new Date();
  const offset = d.getTimezoneOffset();
  const localD = new Date(d.getTime() - (offset * 60 * 1000));
  return localD.toISOString().split('T')[0];
}

// GET the global QR generation settings
router.get('/settings', authenticateJWT, async (req, res) => {
  try {
    const { data: qrSetting } = await supabase.from('settings').select('value').eq('key', 'qr_generation_enabled').maybeSingle();
    res.json({ enabled: qrSetting ? qrSetting.value === 'true' : true });
  } catch (err) {
    console.error('Error fetching settings:', err);
    res.status(500).json({ error: 'Failed to fetch settings' });
  }
});

// GET QR daily session limit (Admin only)
router.get('/limit', authenticateJWT, async (req, res) => {
  try {
    const { data: limitSetting } = await supabase.from('settings').select('value').eq('key', 'qr_daily_limit').maybeSingle();
    const limit = limitSetting ? parseInt(limitSetting.value) || 5 : 5;
    res.json({ limit });
  } catch (err) {
    console.error('Error fetching QR limit:', err);
    res.status(500).json({ error: 'Failed to fetch QR limit' });
  }
});

// POST set QR daily session limit (Admin only)
router.post('/limit', authenticateJWT, async (req, res) => {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Access denied. Admins only.' });
  }
  const { limit } = req.body;
  const limitVal = parseInt(limit);
  if (isNaN(limitVal) || limitVal < 1 || limitVal > 100) {
    return res.status(400).json({ error: 'Limit must be a number between 1 and 100.' });
  }
  try {
    await supabase.from('settings').upsert({ key: 'qr_daily_limit', value: String(limitVal) });
    res.json({ success: true, limit: limitVal });
  } catch (err) {
    console.error('Error setting QR limit:', err);
    res.status(500).json({ error: 'Failed to set QR limit' });
  }
});

// GET QR rotation/refresh time in seconds (Admin or Faculty)
router.get('/time', authenticateJWT, async (req, res) => {
  try {
    const { data: timeSetting } = await supabase.from('settings').select('value').eq('key', 'qr_code_time').maybeSingle();
    const time = timeSetting ? parseInt(timeSetting.value) || 10 : 10;
    res.json({ time });
  } catch (err) {
    console.error('Error fetching QR time:', err);
    res.status(500).json({ error: 'Failed to fetch QR time' });
  }
});

// POST set QR rotation/refresh time in seconds or minutes (Admin only)
router.post('/time', authenticateJWT, async (req, res) => {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Access denied. Admins only.' });
  }
  const { time, unit } = req.body;
  const rawVal = parseInt(time, 10);
  const timeVal = unit === 'minutes' ? rawVal * 60 : rawVal;
  if (isNaN(timeVal) || timeVal < 3 || timeVal > 3600) {
    return res.status(400).json({ error: 'Time must be between 3 seconds and 60 minutes (3600 seconds).' });
  }
  try {
    await supabase.from('settings').upsert({ key: 'qr_code_time', value: String(timeVal) });
    notifyChange('settings', 'QR_TIME_CHANGED', { time: timeVal });
    res.json({ success: true, time: timeVal });
  } catch (err) {
    console.error('Error setting QR time:', err);
    res.status(500).json({ error: 'Failed to set QR time' });
  }
});

async function getConfiguredSessionSeconds() {
  const [{ data: secSetting }, { data: minSetting }] = await Promise.all([
    supabase.from('settings').select('value').eq('key', 'session_time_seconds').maybeSingle(),
    supabase.from('settings').select('value').eq('key', 'session_time_limit').maybeSingle()
  ]);
  const secVal = secSetting ? parseInt(secSetting.value, 10) : NaN;
  if (!isNaN(secVal) && secVal >= 3) return secVal;
  const minVal = minSetting ? (parseInt(minSetting.value, 10) || 2) : 2;
  return Math.max(3, minVal * 60);
}

// GET session time limit in seconds & minutes (Admin or Faculty)
router.get('/session-time', authenticateJWT, async (req, res) => {
  try {
    const seconds = await getConfiguredSessionSeconds();
    res.json({ seconds, minutes: seconds / 60 });
  } catch (err) {
    console.error('Error fetching session time limit:', err);
    res.status(500).json({ error: 'Failed to fetch session time limit' });
  }
});

// POST set session time limit in seconds or minutes (Admin only, applies to both QR & OTP)
router.post('/session-time', authenticateJWT, async (req, res) => {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Access denied. Admins only.' });
  }
  const { seconds, minutes, time, unit } = req.body;
  let totalSeconds;
  if (unit === 'minutes') {
    totalSeconds = parseInt(minutes ?? time, 10) * 60;
  } else if (unit === 'seconds' || seconds !== undefined) {
    totalSeconds = parseInt(seconds ?? time, 10);
  } else {
    totalSeconds = parseInt(minutes, 10) * 60;
  }
  if (isNaN(totalSeconds) || totalSeconds < 3 || totalSeconds > 3600) {
    return res.status(400).json({ error: 'Session time limit must be between 3 seconds and 60 minutes (3600 seconds).' });
  }
  try {
    const approxMinutes = Math.max(1, Math.round(totalSeconds / 60));
    await Promise.all([
      supabase.from('settings').upsert({ key: 'session_time_seconds', value: String(totalSeconds) }),
      supabase.from('settings').upsert({ key: 'session_time_limit', value: String(approxMinutes) })
    ]);
    notifyChange('DATA_CHANGED', { entity: 'settings', key: 'session_time_seconds', seconds: totalSeconds, minutes: totalSeconds / 60 });
    res.json({ success: true, seconds: totalSeconds, minutes: totalSeconds / 60 });
  } catch (err) {
    console.error('Error setting session time limit:', err);
    res.status(500).json({ error: 'Failed to set session time limit' });
  }
});

// TOGGLE global QR generation (Admin only)
router.post('/toggle-settings', authenticateJWT, async (req, res) => {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Access denied. Admins only.' });
  }
  const { enabled } = req.body;
  try {
    await supabase.from('settings').upsert({ key: 'qr_generation_enabled', value: enabled ? 'true' : 'false' });
    res.json({ success: true, enabled });
  } catch (err) {
    console.error('Error toggling settings:', err);
    res.status(500).json({ error: 'Failed to toggle settings' });
  }
});

// Helper to resolve valid faculty table ID to satisfy foreign key constraint: qr_sessions_created_by_faculty_id_fkey
async function resolveValidFacultyId(user) {
  if (!user) return null;
  // 1. Check if user.faculty_id exists in faculty table
  if (user.faculty_id) {
    const { data: byFacId } = await supabase.from('faculty').select('id').eq('id', user.faculty_id).maybeSingle();
    if (byFacId && byFacId.id) return byFacId.id;
  }
  // 2. Check if user.id exists in faculty table
  if (user.id) {
    const { data: byId } = await supabase.from('faculty').select('id').eq('id', user.id).maybeSingle();
    if (byId && byId.id) return byId.id;
  }
  // 3. Look up by email or username
  const email = (user.email || '').toLowerCase().trim();
  const username = (user.username || '').toLowerCase().trim();
  if (email) {
    const { data: byEmail } = await supabase.from('faculty').select('id').eq('email', email).maybeSingle();
    if (byEmail && byEmail.id) return byEmail.id;
  }
  if (username) {
    const { data: byUser } = await supabase.from('faculty').select('id').eq('username', username).maybeSingle();
    if (byUser && byUser.id) return byUser.id;
  }

  // 4. Return per-user ID to ensure each faculty has an isolated session count
  return user.faculty_id || user.id || null;
}

// POST start new QR session (Faculty only)
router.post('/start-session', authenticateJWT, requireFacultyOnly, async (req, res) => {
  const { semester, division, subject } = req.body;
  const today = getLocalDateString();
  try {
    // 1. Check if global QR/OTP generation is enabled by Admin
    const { data: qrSetting } = await supabase.from('settings').select('value').eq('key', 'qr_generation_enabled').maybeSingle();
    if (qrSetting && qrSetting.value !== 'true') {
      return res.status(403).json({ error: 'QR / OTP Attendance session generation is currently disabled by Admin.' });
    }

    // Resolve valid ID in faculty table to satisfy foreign key constraint: qr_sessions_created_by_faculty_id_fkey
    const facultyId = await resolveValidFacultyId(req.user);
    if (!facultyId) {
      return res.status(400).json({ error: 'No valid faculty account found to associate with this QR session.' });
    }

    // 2. Get daily limit from settings, then check if THIS SPECIFIC faculty has reached it today
    const { data: limitSetting } = await supabase.from('settings').select('value').eq('key', 'qr_daily_limit').maybeSingle();
    const dailyLimit = limitSetting ? (parseInt(limitSetting.value) || 5) : 5;

    const facIdsToMatch = Array.from(new Set([facultyId, req.user.faculty_id, req.user.id].filter(Boolean)));

    const { count } = await supabase.from('qr_sessions').select('*', { count: 'exact', head: true })
      .in('created_by_faculty_id', facIdsToMatch)
      .eq('date', today);

    if (count !== null && count >= dailyLimit) {
      return res.status(403).json({ error: `Daily limit reached. You can generate a maximum of ${dailyLimit} QR session${dailyLimit === 1 ? '' : 's'} per day.` });
    }

    // Fetch configured rotation time (default 10s) and session time limit (default 2 minutes = 120s)
    const [{ data: timeSetting }, totalSessionSeconds] = await Promise.all([
      supabase.from('settings').select('value').eq('key', 'qr_code_time').maybeSingle(),
      getConfiguredSessionSeconds()
    ]);
    const qrTime = timeSetting ? (parseInt(timeSetting.value, 10) || 10) : 10;
    const sessionMinutes = totalSessionSeconds / 60;
    const tokenCount = Math.max(1, Math.ceil(totalSessionSeconds / qrTime));

    // Generate random 16-character hex tokens
    const tokens = [];
    for (let i = 0; i < tokenCount; i++) {
      tokens.push(crypto.randomBytes(8).toString('hex'));
    }

    const now = new Date();
    const createdAt = now.toISOString();
    const expiresAt = new Date(now.getTime() + totalSessionSeconds * 1000).toISOString();

    // Expire any previous active QR or OTP session of this faculty so only the newly generated session is active
    try {
      await supabase.from('qr_sessions')
        .update({ expires_at: createdAt })
        .in('created_by_faculty_id', facIdsToMatch)
        .gt('expires_at', createdAt);
    } catch(e) {}
    try {
      await supabase.from('otp')
        .update({ expire_time: createdAt })
        .in('generated_by', facIdsToMatch)
        .gt('expire_time', createdAt);
    } catch(e) {}

    let insertPayload = {
      created_at: createdAt,
      expires_at: expiresAt,
      created_by_faculty_id: facultyId,
      date: today,
      tokens: JSON.stringify(tokens),
      semester: semester ? parseInt(semester, 10) : null,
      division: (division && String(division).trim() !== '') ? String(division).trim().toUpperCase() : null,
      subject: (subject && String(subject).trim() !== '') ? String(subject).trim() : null
    };

    let insertRes = await supabase.from('qr_sessions').insert([insertPayload]).select().single();
    let result = insertRes.data;
    let error = insertRes.error;

    // Fallback: If DB table lacks 'subject' or 'division' columns, retry without missing column and save local meta
    if (error && error.message && (error.message.includes('subject') || error.message.includes('division') || error.message.includes('schema cache'))) {
      if (error.message.includes('subject')) delete insertPayload.subject;
      if (error.message.includes('division')) delete insertPayload.division;

      const retry = await supabase.from('qr_sessions').insert([insertPayload]).select().single();
      result = retry.data;
      error = retry.error;
    }

    if (error) {
      console.error('QR Session Start Error:', error);
      return res.status(500).json({ error: 'Failed to start QR session: ' + error.message });
    }

    if (result && result.id) {
      saveLocalSessionMeta('qr', result.id, subject, division, qrTime, semester);
    }

    try {
      const attendanceRouter = require('./attendance');
      if (attendanceRouter && typeof attendanceRouter.invalidateMatrixCache === 'function') {
        attendanceRouter.invalidateMatrixCache();
      }
    } catch (e) {}

    notifyChange('DATA_CHANGED', { entity: 'qr_session', action: 'start', sessionId: result?.id });

    res.status(201).json({
      message: 'QR session started successfully',
      session: {
        id: result.id,
        createdAt,
        expiresAt,
        serverNow: Date.now(),
        tokens,
        qr_time: qrTime,
        session_seconds: totalSessionSeconds,
        session_minutes: sessionMinutes,
        secondsLeft: totalSessionSeconds,
        semester: result.semester || null,
        division: result.division || null,
        subject: result.subject || subject || null
      }
    });
  } catch (err) {
    console.error('Error starting QR session:', err);
    res.status(500).json({ error: 'Failed to start QR session' });
  }
});

// GET the active QR session (Admin or Faculty dashboard polling/reload synchronization)
router.get('/active', authenticateJWT, requireAdminOrFaculty, async (req, res) => {
  try {
    const { data: faculties } = await supabase.from('faculty').select('id, name');
    const facMap = new Map((faculties || []).map(f => [String(f.id), f.name]));

    // Find the latest generated session
    let sessionQuery = supabase.from('qr_sessions')
      .select('*')
      .order('id', { ascending: false })
      .limit(1);
    if (req.user && (req.user.role === 'faculty' || req.user.originalRole === 'admin')) {
      const activeFacId = req.user.faculty_id || req.user.id;
      const resolvedFacId = await resolveValidFacultyId(req.user);
      const facIdSet = new Set([req.user.id, activeFacId, resolvedFacId].filter(Boolean).map(String));
      const orClause = Array.from(facIdSet).map(id => `created_by_faculty_id.eq.${id}`).join(',');
      if (orClause) {
        sessionQuery = sessionQuery.or(orClause);
      }
    }
    const { data: latestSession } = await sessionQuery.maybeSingle();

    if (!latestSession) {
      return res.json({ active: false });
    }

    const now = new Date().getTime();
    const expireTime = new Date(latestSession.expires_at).getTime();

    if (now < expireTime) {
      const facultyName = facMap.get(String(latestSession.created_by_faculty_id)) || 'Faculty';
      let localMeta = {};
      if (fs.existsSync(sessionMetaPath)) {
        try { localMeta = JSON.parse(fs.readFileSync(sessionMetaPath, 'utf8')) || {}; } catch(e) {}
      }
      const meta = localMeta[`qr_${latestSession.id}`] || {};
      let qrTime = meta.qr_time ? parseInt(meta.qr_time, 10) : 0;
      if (!qrTime) {
        const { data: timeSetting } = await supabase.from('settings').select('value').eq('key', 'qr_code_time').maybeSingle();
        qrTime = timeSetting ? (parseInt(timeSetting.value, 10) || 10) : 10;
      }

      res.json({
        active: true,
        session: {
          id: latestSession.id,
          createdAt: latestSession.created_at,
          expiresAt: latestSession.expires_at,
          serverNow: now,
          qr_time: qrTime,
          tokens: JSON.parse(latestSession.tokens),
          facultyName: facultyName,
          semester: latestSession.semester || meta.semester || null,
          division: latestSession.division || meta.division || null,
          subject: latestSession.subject || meta.subject || null
        },
        secondsLeft: Math.max(0, Math.floor((expireTime - now) / 1000))
      });
    } else {
      res.json({ active: false });
    }
  } catch (err) {
    console.error('Error checking active QR session:', err);
    res.status(500).json({ error: 'Failed to check active QR session' });
  }
});

// GET today's QR sessions list (or all dates for a faculty when allDates=true)
router.get('/today', authenticateJWT, requireAdminOrFaculty, async (req, res) => {
  const today = req.query.date || getLocalDateString();
  const isAllDates = req.query.allDates === 'true';
  try {
    const { data: faculties } = await supabase.from('faculty').select('id, name');
    const facMap = new Map((faculties || []).map(f => [String(f.id), f.name]));

    let sessionsQuery = supabase.from('qr_sessions')
      .select('*')
      .order('id', { ascending: false });
    if (!isAllDates) {
      sessionsQuery = sessionsQuery.eq('date', today);
    } else if (req.query.startDate && req.query.endDate) {
      sessionsQuery = sessionsQuery.gte('date', req.query.startDate).lte('date', req.query.endDate);
    } else if (req.query.startDate) {
      sessionsQuery = sessionsQuery.gte('date', req.query.startDate);
    }
    const isFacultyRestricted = (req.user.role === 'faculty' && req.query.view !== 'admin') || req.query.view === 'faculty';
    if (isFacultyRestricted && req.query.all !== 'true') {
      const activeFacId = req.user.faculty_id || req.user.id;
      const resolvedFacId = await resolveValidFacultyId(req.user);
      const facIdSet = new Set([String(req.user.id), String(activeFacId), String(resolvedFacId)].filter(Boolean));
      const orClause = Array.from(facIdSet).map(id => `created_by_faculty_id.eq.${id}`).join(',');
      if (orClause) {
        sessionsQuery = sessionsQuery.or(orClause);
      }
    }
    const { data: sessions, error } = await sessionsQuery;

    if (error) throw error;

    const safeSessions = sessions || [];

    let localMeta = {};
    if (fs.existsSync(sessionMetaPath)) {
      try { localMeta = JSON.parse(fs.readFileSync(sessionMetaPath, 'utf8')) || {}; } catch(e) {}
    }

    let activeSemNums = new Set();
    if (safeSessions.length > 0) {
      try {
        const { data: stuSems } = await supabase.from('students').select('semester');
        (stuSems || []).forEach(st => {
          const num = String(st.semester || '').replace(/\D/g, '').trim();
          if (num) activeSemNums.add(num);
        });
      } catch (e) {}
    }

    // Batch fetch check-in counts for all returned QR sessions in a single query
    const sessIds = safeSessions.map(s => s.id).filter(Boolean);
    const presentCountMap = new Map();
    if (sessIds.length > 0) {
      const { data: attRows } = await supabase.from('attendance')
        .select('qr_session_id')
        .in('qr_session_id', sessIds)
        .eq('status', 'Success');
      (attRows || []).forEach(r => {
        const key = String(r.qr_session_id);
        presentCountMap.set(key, (presentCountMap.get(key) || 0) + 1);
      });
    }

    const sessionsWithCountRaw = safeSessions.map((sess) => {
      const facultyName = facMap.get(String(sess.created_by_faculty_id)) || 'Faculty';
      const meta = localMeta[`qr_${sess.id}`] || {};
      const resolvedSem = sess.semester || meta.semester || null;

      return {
        id: sess.id,
        created_at: sess.created_at,
        expires_at: sess.expires_at,
        date: sess.date,
        semester: resolvedSem,
        division: sess.division || meta.division || null,
        subject: sess.subject || meta.subject || null,
        created_by_faculty_id: sess.created_by_faculty_id,
        faculty_name: facultyName,
        presentCount: presentCountMap.get(String(sess.id)) || 0
      };
    });

    // Filter out orphaned 0-attendance sessions whose semester has 0 students left (e.g. old deleted semester)
    const sessionsWithCount = sessionsWithCountRaw.filter(sess => {
      const semNum = String(sess.semester || '').replace(/\D/g, '').trim();
      if (activeSemNums.size > 0 && semNum && !activeSemNums.has(semNum) && (sess.presentCount || 0) === 0) {
        return false;
      }
      return true;
    });

    res.json(sessionsWithCount);
  } catch (err) {
    console.error('Error fetching today\'s QR sessions:', err);
    res.status(500).json({ error: 'Failed to retrieve today\'s QR sessions' });
  }
});

// POST end active QR session
router.post('/end', authenticateJWT, requireAdminOrFaculty, async (req, res) => {
  try {
    const nowIso = new Date().toISOString();
    let endQuery = supabase.from('qr_sessions').update({ expires_at: nowIso }).gt('expires_at', nowIso);
    if (req.user.role === 'faculty') {
      endQuery = endQuery.eq('created_by_faculty_id', req.user.id);
    }
    await endQuery;
    notifyChange('DATA_CHANGED', { entity: 'qr_session', action: 'end' });
    res.json({ success: true, message: 'QR session ended successfully' });
  } catch (err) {
    console.error('Error ending QR session:', err);
    res.status(500).json({ error: 'Failed to end QR session' });
  }
});

// DELETE clear old QR sessions history (Admin only)
router.delete('/clear-history', authenticateJWT, async (req, res) => {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Access denied. Admins only.' });
  }
  try {
    // 1. Unlink attendance records referencing qr_sessions or otp if foreign keys exist
    try {
      await supabase.from('attendance').update({ qr_session_id: null, otp_id: null }).not('id', 'is', null);
    } catch (e) {
      console.warn('Warning unlinking attendance records before clearing sessions:', e?.message);
    }

    // 2. Delete all records from qr_sessions
    const { error: qrErr } = await supabase.from('qr_sessions').delete().not('id', 'is', null);
    if (qrErr) {
      console.error('Error deleting from qr_sessions:', qrErr);
    }

    // 3. Delete all records from otp
    const { error: otpErr } = await supabase.from('otp').delete().not('id', 'is', null);
    if (otpErr) {
      console.error('Error deleting from otp:', otpErr);
    }

    try {
      fs.writeFileSync(sessionMetaPath, JSON.stringify({}, null, 2), 'utf8');
    } catch (e) {}

    notifyChange('DATA_CHANGED', { entity: 'qr_session', action: 'clear' });
    res.json({ success: true, message: 'QR and OTP session history cleared successfully' });
  } catch (err) {
    console.error('Error clearing QR session history:', err);
    res.status(500).json({ error: 'Failed to clear session history' });
  }
});

module.exports = router;

