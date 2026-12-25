const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const { supabase } = require('../db');
const { authenticateJWT } = require('./auth');
const { notifyChange } = require('../syncEmitter');

const sessionMetaPath = path.join(__dirname, '../data/session_meta.json');
function getLocalSessionMetaMap() {
  try {
    if (fs.existsSync(sessionMetaPath)) {
      return JSON.parse(fs.readFileSync(sessionMetaPath, 'utf8')) || {};
    }
  } catch (e) {}
  return {};
}

function saveLocalSessionMeta(type, id, subject, division, semester = null, facultyId = null, facultyName = null, extra = {}) {
  try {
    let meta = {};
    if (fs.existsSync(sessionMetaPath)) {
      try { meta = JSON.parse(fs.readFileSync(sessionMetaPath, 'utf8')); } catch(e) {}
    }
    meta[`${type}_${id}`] = {
      subject: subject || null,
      division: division || null,
      semester: semester || null,
      facultyId: facultyId !== null && facultyId !== undefined ? String(facultyId) : null,
      facultyName: facultyName || null,
      ...(extra && typeof extra === 'object' ? extra : {}),
      updated_at: new Date().toISOString()
    };
    if (!fs.existsSync(path.dirname(sessionMetaPath))) fs.mkdirSync(path.dirname(sessionMetaPath), { recursive: true });
    fs.writeFileSync(sessionMetaPath, JSON.stringify(meta, null, 2), 'utf8');
  } catch (e) {
    console.error('Error saving local session meta:', e);
  }
}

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

async function getConfiguredOtpIntervalSeconds() {
  const [{ data: secSetting }, { data: minSetting }] = await Promise.all([
    supabase.from('settings').select('value').eq('key', 'otp_regen_seconds').maybeSingle(),
    supabase.from('settings').select('value').eq('key', 'otp_regen_time').maybeSingle()
  ]);
  const secVal = secSetting ? parseInt(secSetting.value, 10) : NaN;
  if (!isNaN(secVal) && secVal >= 3) return secVal;
  const minVal = minSetting ? (parseInt(minSetting.value, 10) || 1) : 1;
  return Math.max(3, minVal * 60);
}

// GET OTP regeneration time in seconds & minutes (Admin or Faculty)
router.get('/time', authenticateJWT, async (req, res) => {
  try {
    const seconds = await getConfiguredOtpIntervalSeconds();
    res.json({ seconds, minutes: seconds / 60 });
  } catch (err) {
    console.error('Error fetching OTP time:', err);
    res.status(500).json({ error: 'Failed to fetch OTP time' });
  }
});

// POST set OTP regeneration time in seconds or minutes (Admin only)
router.post('/time', authenticateJWT, async (req, res) => {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Access denied. Admins only.' });
  }
  const { seconds, minutes, time, unit } = req.body;
  let totalSeconds;
  if (unit === 'minutes') {
    const rawMin = parseInt(minutes ?? time, 10);
    totalSeconds = rawMin * 60;
  } else if (unit === 'seconds' || seconds !== undefined) {
    totalSeconds = parseInt(seconds ?? time, 10);
  } else {
    totalSeconds = parseInt(minutes, 10) * 60;
  }
  if (isNaN(totalSeconds) || totalSeconds < 3 || totalSeconds > 3600) {
    return res.status(400).json({ error: 'OTP time must be between 3 seconds and 60 minutes (3600 seconds).' });
  }
  try {
    const approxMinutes = Math.max(1, Math.round(totalSeconds / 60));
    await Promise.all([
      supabase.from('settings').upsert({ key: 'otp_regen_seconds', value: String(totalSeconds) }),
      supabase.from('settings').upsert({ key: 'otp_regen_time', value: String(approxMinutes) })
    ]);
    notifyChange('DATA_CHANGED', { entity: 'settings', key: 'otp_regen_seconds', seconds: totalSeconds, minutes: totalSeconds / 60 });
    res.json({ success: true, seconds: totalSeconds, minutes: totalSeconds / 60 });
  } catch (err) {
    console.error('Error setting OTP time:', err);
    res.status(500).json({ error: 'Failed to set OTP time' });
  }
});

function doesOtpBelongToFaculty(otpRow, metaMap, facIdSet) {
  const meta = metaMap[`otp_${otpRow.id}`];
  if (meta && meta.facultyId) {
    return facIdSet.has(String(meta.facultyId));
  }
  return facIdSet.has(String(otpRow.generated_by));
}

async function resolveFallbackAdminId() {
  try {
    const { data: adminRow } = await supabase.from('admin').select('id').order('id', { ascending: true }).limit(1).maybeSingle();
    return adminRow && adminRow.id !== undefined ? adminRow.id : null;
  } catch (e) {
    return null;
  }
}

// Middleware to restrict to admins or faculty
const requireAdmin = (req, res, next) => {
  if (req.user && (req.user.role === 'admin' || req.user.role === 'faculty' || req.user.isFacultyUser || req.user.hasAdminAccess || req.user.hasFacultyAccess)) {
    next();
  } else {
    res.status(403).json({ error: 'Access denied. Admins or Faculty only' });
  }
};

// Get today's local date string (YYYY-MM-DD)
function getLocalDateString() {
  const d = new Date();
  // Adjust for local timezone offset
  const offset = d.getTimezoneOffset();
  const localD = new Date(d.getTime() - (offset * 60 * 1000));
  return localD.toISOString().split('T')[0];
}

// Helper to resolve valid faculty table ID to satisfy foreign key constraint
async function resolveValidFacultyId(user) {
  if (!user) return null;
  if (user.faculty_id) {
    const { data: byFacId } = await supabase.from('faculty').select('id').eq('id', user.faculty_id).maybeSingle();
    if (byFacId && byFacId.id) return byFacId.id;
  }
  if (user.id) {
    const { data: byId } = await supabase.from('faculty').select('id').eq('id', user.id).maybeSingle();
    if (byId && byId.id) return byId.id;
  }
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
  const { data: adminFac } = await supabase.from('faculty').select('id').eq('email', 'admin@ljcca.edu').maybeSingle();
  if (adminFac && adminFac.id) return adminFac.id;

  const { data: firstFac } = await supabase.from('faculty').select('id').limit(1).maybeSingle();
  return firstFac ? firstFac.id : null;
}

// GET today's OTP history and current remaining counts
router.get('/today', authenticateJWT, requireAdmin, async (req, res) => {
  try {
    const today = req.query.date || getLocalDateString();
    const isAllDates = req.query.allDates === 'true';
    const facultyId = await resolveValidFacultyId(req.user);
    const activeFacId = req.user.faculty_id || req.user.id;

    const facIdSet = new Set([String(req.user.id), String(activeFacId), String(facultyId)].filter(Boolean));

    // Select all OTPs for the target date (or date range / all dates when allDates=true)
    let otpQuery = supabase.from('otp').select('*').order('id', { ascending: false });
    if (!isAllDates) {
      otpQuery = otpQuery.eq('date', today);
    } else if (req.query.startDate && req.query.endDate) {
      otpQuery = otpQuery.gte('date', req.query.startDate).lte('date', req.query.endDate);
    } else if (req.query.startDate) {
      otpQuery = otpQuery.gte('date', req.query.startDate);
    }
    const { data: otps, error } = await otpQuery;
    if (error) throw error;

    const localMeta = getLocalSessionMetaMap();
    const isFacultyRestricted = (req.user.role === 'faculty' && req.query.view !== 'admin') || req.query.view === 'faculty';
    const scopedOtps = (isFacultyRestricted && req.query.all !== 'true')
      ? (otps || []).filter(o => doesOtpBelongToFaculty(o, localMeta, facIdSet))
      : (otps || []);

    const rawOtps = scopedOtps.map(o => {
      const meta = localMeta[`otp_${o.id}`] || {};
      return {
        ...o,
        generated_by: meta.facultyId || o.generated_by,
        subject: o.subject || meta.subject || null,
        division: o.division || meta.division || null,
        semester: o.semester || meta.semester || null
      };
    });

    let activeSemNums = new Set();
    if (rawOtps.length > 0) {
      try {
        const { data: stuSems } = await supabase.from('students').select('semester');
        (stuSems || []).forEach(st => {
          const num = String(st.semester || '').replace(/\D/g, '').trim();
          if (num) activeSemNums.add(num);
        });
      } catch (e) {}
    }

    const orphanOtpIds = rawOtps
      .filter(o => {
        const semNum = String(o.semester || '').replace(/\D/g, '').trim();
        return activeSemNums.size > 0 && semNum && !activeSemNums.has(semNum);
      })
      .map(o => o.id)
      .filter(Boolean);

    const orphanAttCountMap = new Map();
    if (orphanOtpIds.length > 0) {
      const { data: orphanAtt } = await supabase.from('attendance')
        .select('otp_id')
        .in('otp_id', orphanOtpIds)
        .eq('status', 'Success');
      (orphanAtt || []).forEach(r => {
        const k = String(r.otp_id);
        orphanAttCountMap.set(k, (orphanAttCountMap.get(k) || 0) + 1);
      });
    }

    const formattedOtps = rawOtps.filter(o => {
      const semNum = String(o.semester || '').replace(/\D/g, '').trim();
      if (activeSemNums.size > 0 && semNum && !activeSemNums.has(semNum)) {
        return (orphanAttCountMap.get(String(o.id)) || 0) > 0;
      }
      return true;
    });

    const { data: limitSetting } = await supabase.from('settings').select('value').eq('key', 'qr_daily_limit').maybeSingle();
    const dailyLimit = limitSetting ? (parseInt(limitSetting.value, 10) || 5) : 5;
    const count = formattedOtps.length;
    const remaining = Math.max(0, dailyLimit - count);

    res.json({
      todayCount: count,
      dailyLimit,
      remaining,
      otps: formattedOtps
    });
  } catch (err) {
    console.error('Error fetching today OTPs:', err);
    res.status(500).json({ error: 'Failed to fetch OTP status' });
  }
});

// GET currently active OTP session (if valid and not expired)
router.get('/active', authenticateJWT, requireAdmin, async (req, res) => {
  try {
    const resolvedFacId = await resolveValidFacultyId(req.user);
    const activeFacId = req.user.faculty_id || req.user.id;
    const facIdSet = new Set([req.user.id, activeFacId, resolvedFacId].filter(Boolean).map(String));

    const { data: activeOtps, error } = await supabase.from('otp')
      .select('*')
      .order('id', { ascending: false })
      .limit(20);

    if (error) throw error;

    const nowMs = Date.now();
    const localMeta = getLocalSessionMetaMap();
    const hasAdminPriv = Boolean(req.user.role === 'admin' || req.user.hasAdminAccess);
    const isFacultyRestricted = !hasAdminPriv || req.query.view === 'faculty' || (req.user.originalRole === 'admin' && req.query.view !== 'admin');
    let activeSession = null;
    let secondsLeft = 0;

    if (activeOtps && activeOtps.length > 0) {
      for (const sess of activeOtps) {
        if (isFacultyRestricted && !doesOtpBelongToFaculty(sess, localMeta, facIdSet)) {
          continue;
        }
        const expireTime = new Date(sess.expire_time).getTime();
        if (!isNaN(expireTime) && nowMs < expireTime) {
          activeSession = sess;
          secondsLeft = Math.max(0, Math.floor((expireTime - nowMs) / 1000));
          break;
        }
      }
    }

    if (activeSession) {
      const meta = localMeta[`otp_${activeSession.id}`] || {};
      let otpTimeSec = meta.otpTime ? parseInt(meta.otpTime, 10) : 0;
      if (!otpTimeSec) {
        otpTimeSec = await getConfiguredOtpIntervalSeconds();
      }
      const otpTokens = (Array.isArray(meta.otpTokens) && meta.otpTokens.length > 0)
        ? meta.otpTokens
        : [activeSession.otp];
      res.json({
        active: true,
        id: activeSession.id,
        otp: activeSession.otp,
        otpTokens,
        otp_time: otpTimeSec,
        otp_minutes: meta.otpMinutes || (otpTimeSec / 60),
        session_seconds: meta.sessionSeconds || ((meta.sessionMinutes || 2) * 60),
        session_minutes: meta.sessionMinutes || 2,
        generatedTime: activeSession.generated_time || activeSession.created_at || null,
        expireTime: activeSession.expire_time,
        serverNow: nowMs,
        secondsLeft,
        semester: activeSession.semester || meta.semester || null,
        division: activeSession.division || meta.division || null,
        subject: activeSession.subject || meta.subject || null
      });
    } else {
      res.json({ active: false });
    }
  } catch (err) {
    console.error('Error checking active OTP:', err);
    res.status(500).json({ error: 'Failed to check active OTP' });
  }
});

// POST generate a new OTP (Faculty only, respects global permission & Set Session Limit)
router.post('/generate', authenticateJWT, requireAdmin, async (req, res) => {
  try {
    const today = getLocalDateString();
    const { semester, division, subject } = req.body;

    // 1. Check global Faculty QR / OTP permission
    const { data: qrSetting } = await supabase.from('settings').select('value').eq('key', 'qr_generation_enabled').maybeSingle();
    if (qrSetting && qrSetting.value !== 'true') {
      return res.status(403).json({ error: 'QR / OTP Attendance session generation is currently disabled by Admin.' });
    }

    const facultyId = await resolveValidFacultyId(req.user);
    if (!facultyId) {
      return res.status(400).json({ error: 'No valid faculty account found to associate with this OTP session.' });
    }

    const facIdSet = new Set([facultyId, req.user.faculty_id, req.user.id].filter(Boolean).map(String));
    const facIdsToMatch = Array.from(facIdSet);
    const localMeta = getLocalSessionMetaMap();

    // 2. Fetch daily limit, session time limit (minutes), and OTP regen time (minutes)
    const [{ data: limitSetting }, { data: sessTimeSetting }, { data: otpTimeSetting }, { data: todayAllOtps, error: countErr }] = await Promise.all([
      supabase.from('settings').select('value').eq('key', 'qr_daily_limit').maybeSingle(),
      supabase.from('settings').select('value').eq('key', 'session_time_limit').maybeSingle(),
      supabase.from('settings').select('value').eq('key', 'otp_regen_time').maybeSingle(),
      supabase.from('otp').select('id, generated_by, expire_time').eq('date', today)
    ]);

    if (countErr) throw countErr;

    const dailyLimit = limitSetting ? (parseInt(limitSetting.value, 10) || 5) : 5;
    const totalSessionSeconds = await getConfiguredSessionSeconds();
    const sessionMinutes = totalSessionSeconds / 60;
    const otpIntervalSeconds = await getConfiguredOtpIntervalSeconds();
    const otpRegenMinutes = otpIntervalSeconds / 60;
    const otpCount = Math.max(1, Math.ceil(totalSessionSeconds / otpIntervalSeconds));

    const todayFacultyOtps = (todayAllOtps || []).filter(o => doesOtpBelongToFaculty(o, localMeta, facIdSet));

    if (todayFacultyOtps.length >= dailyLimit) {
      return res.status(403).json({ error: `Daily limit reached. You can generate a maximum of ${dailyLimit} OTP session${dailyLimit === 1 ? '' : 's'} per day.` });
    }

    // Generate rotating sequence of 6-digit OTP codes across session duration
    const otpTokens = [];
    for (let i = 0; i < otpCount; i++) {
      otpTokens.push(Math.floor(100000 + Math.random() * 900000).toString());
    }
    const otpCode = otpTokens[0];
    const now = new Date();
    const generatedTime = now.toISOString();
    const expireTime = new Date(now.getTime() + totalSessionSeconds * 1000).toISOString();

    // Expire any previous active OTP or QR sessions created by this faculty so only the new OTP session is active
    try {
      const activeOwnOtpIds = todayFacultyOtps
        .filter(o => !o.expire_time || new Date(o.expire_time).getTime() > now.getTime())
        .map(o => o.id);
      if (activeOwnOtpIds.length > 0) {
        await supabase.from('otp')
          .update({ expire_time: generatedTime })
          .in('id', activeOwnOtpIds);
      }
    } catch (e) {}
    try {
      await supabase.from('qr_sessions')
        .update({ expires_at: generatedTime })
        .in('created_by_faculty_id', facIdsToMatch)
        .gt('expires_at', generatedTime);
    } catch (e) {}

    let insertPayload = {
      otp: otpCode,
      generated_time: generatedTime,
      expire_time: expireTime,
      generated_by: facultyId,
      date: today,
      semester: semester ? parseInt(semester, 10) : null,
      division: (division && String(division).trim() !== '') ? String(division).trim().toUpperCase() : null,
      subject: (subject && String(subject).trim() !== '') ? String(subject).trim() : null
    };

    const runInsertWithSchemaFallback = async (payload) => {
      let attemptPayload = { ...payload };
      let resInsert = await supabase.from('otp').insert([attemptPayload]).select().single();
      if (resInsert.error && resInsert.error.message && (resInsert.error.message.includes('subject') || resInsert.error.message.includes('division') || resInsert.error.message.includes('schema cache'))) {
        if (resInsert.error.message.includes('subject')) delete attemptPayload.subject;
        if (resInsert.error.message.includes('division')) delete attemptPayload.division;
        resInsert = await supabase.from('otp').insert([attemptPayload]).select().single();
      }
      return resInsert;
    };

    let { data: result, error } = await runInsertWithSchemaFallback(insertPayload);

    // If Supabase otp_generated_by_fkey references admin(id) instead of faculty(id), retry using valid admin.id while tracking true facultyId in session_meta
    if (error && (error.code === '23503' || /otp_generated_by_fkey|foreign key constraint/i.test(String(error.message || '')))) {
      const adminRowId = await resolveFallbackAdminId();
      if (adminRowId !== null) {
        ({ data: result, error } = await runInsertWithSchemaFallback({
          ...insertPayload,
          generated_by: adminRowId
        }));
      }
    }

    if (error) {
      console.error('OTP Insert Error:', error);
      return res.status(500).json({ error: 'Failed to generate OTP: ' + error.message });
    }

    if (result && result.id) {
      let facDisplayName = req.user.name || null;
      if (!facDisplayName) {
        try {
          const { data: facRow } = await supabase.from('faculty').select('name').eq('id', facultyId).maybeSingle();
          if (facRow && facRow.name) facDisplayName = facRow.name;
        } catch (e) {}
      }
      saveLocalSessionMeta('otp', result.id, subject, division, semester, facultyId, facDisplayName, {
        otpTokens,
        otpTime: otpIntervalSeconds,
        otpMinutes: otpRegenMinutes,
        sessionSeconds: totalSessionSeconds,
        sessionMinutes
      });
    }

    try {
      const attendanceRouter = require('./attendance');
      if (attendanceRouter && typeof attendanceRouter.invalidateMatrixCache === 'function') {
        attendanceRouter.invalidateMatrixCache();
      }
    } catch (e) {}

    notifyChange('DATA_CHANGED', { entity: 'otp_session', action: 'start', otpId: result?.id });

    res.status(201).json({
      message: 'OTP generated successfully',
      otp: {
        id: result.id,
        otp: otpCode,
        otpTokens,
        otp_time: otpIntervalSeconds,
        otp_minutes: otpRegenMinutes,
        session_seconds: totalSessionSeconds,
        session_minutes: sessionMinutes,
        generatedTime,
        expireTime,
        serverNow: now.getTime(),
        secondsLeft: totalSessionSeconds,
        semester: result.semester || semester || null,
        division: result.division || division || null,
        subject: result.subject || subject || null
      }
    });
  } catch (err) {
    console.error('Error generating OTP:', err);
    res.status(500).json({ error: 'Failed to generate OTP' });
  }
});

// POST end active OTP session
router.post('/end', authenticateJWT, requireAdmin, async (req, res) => {
  try {
    const nowIso = new Date().toISOString();
    const resolvedFacId = await resolveValidFacultyId(req.user);
    const activeFacId = req.user.faculty_id || req.user.id;
    const facIdSet = new Set([req.user.id, activeFacId, resolvedFacId].filter(Boolean).map(String));

    if (req.user.role === 'faculty') {
      const localMeta = getLocalSessionMetaMap();
      const { data: activeRows } = await supabase
        .from('otp')
        .select('id, generated_by')
        .gt('expire_time', nowIso);
      const idsToEnd = (activeRows || [])
        .filter(o => doesOtpBelongToFaculty(o, localMeta, facIdSet))
        .map(o => o.id);
      if (idsToEnd.length > 0) {
        await supabase.from('otp').update({ expire_time: nowIso }).in('id', idsToEnd);
      }
    } else {
      await supabase.from('otp').update({ expire_time: nowIso }).gt('expire_time', nowIso);
    }

    notifyChange('DATA_CHANGED', { entity: 'otp_session', action: 'end' });
    res.json({ success: true, message: 'OTP session ended successfully' });
  } catch (err) {
    console.error('Error ending OTP session:', err);
    res.status(500).json({ error: 'Failed to end OTP session' });
  }
});

module.exports = router;
