const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const { supabase } = require('../db');
const { authenticateJWT } = require('./auth');
const { notifyChange } = require('../syncEmitter');

const sessionMetaPath = path.join(__dirname, '../data/session_meta.json');
function saveLocalSessionMeta(type, id, subject, division) {
  try {
    let meta = {};
    if (fs.existsSync(sessionMetaPath)) {
      try { meta = JSON.parse(fs.readFileSync(sessionMetaPath, 'utf8')); } catch(e) {}
    }
    meta[`${type}_${id}`] = {
      subject: subject || null,
      division: division || null,
      updated_at: new Date().toISOString()
    };
    if (!fs.existsSync(path.dirname(sessionMetaPath))) fs.mkdirSync(path.dirname(sessionMetaPath), { recursive: true });
    fs.writeFileSync(sessionMetaPath, JSON.stringify(meta, null, 2), 'utf8');
  } catch (e) {
    console.error('Error saving local session meta:', e);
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
    const facultyId = await resolveValidFacultyId(req.user);
    const activeFacId = req.user.faculty_id || req.user.id;

    const facIdSet = new Set([String(req.user.id), String(activeFacId), String(facultyId)].filter(Boolean));
    const orClause = Array.from(facIdSet).map(id => `generated_by.eq.${id}`).join(',');

    // Select OTPs for the target date
    let otpQuery = supabase.from('otp').select('*').eq('date', today);
    const isFacultyRestricted = (req.user.role === 'faculty' && req.query.view !== 'admin') || req.query.view === 'faculty';
    if (isFacultyRestricted && req.query.all !== 'true') {
      if (orClause) {
        otpQuery = otpQuery.or(orClause);
      }
    }
    const { data: otps, error } = await otpQuery;

    if (error) throw error;

    let localMeta = {};
    if (fs.existsSync(sessionMetaPath)) {
      try { localMeta = JSON.parse(fs.readFileSync(sessionMetaPath, 'utf8')) || {}; } catch(e) {}
    }

    const rawOtps = (otps || []).map(o => {
      const meta = localMeta[`otp_${o.id}`] || {};
      return {
        ...o,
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

    const formattedOtps = [];
    for (const o of rawOtps) {
      const semNum = String(o.semester || '').replace(/\D/g, '').trim();
      if (activeSemNums.size > 0 && semNum && !activeSemNums.has(semNum)) {
        const { count: attCnt } = await supabase.from('attendance')
          .select('*', { count: 'exact', head: true })
          .eq('otp_id', o.id)
          .eq('status', 'Success');
        if (!attCnt || attCnt === 0) continue;
      }
      formattedOtps.push(o);
    }

    const count = formattedOtps.length;
    const remaining = Math.max(0, 5 - count);

    res.json({
      todayCount: count,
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
    let facultyId = req.user.faculty_id || req.user.id;
    const { data: facRow } = await supabase.from('faculty')
      .select('id')
      .or(`id.eq.${facultyId},email.eq.${req.user.email || ''},username.eq.${req.user.email || ''}`)
      .maybeSingle();
    if (facRow && facRow.id) facultyId = facRow.id;

    const { data: activeOtps, error } = await supabase.from('otp')
      .select('*')
      .or(`generated_by.eq.${req.user.id},generated_by.eq.${facultyId}`)
      .order('id', { ascending: false })
      .limit(5);

    if (error) throw error;

    let activeSession = null;
    let secondsLeft = 0;

    if (activeOtps && activeOtps.length > 0) {
      for (const sess of activeOtps) {
        const expireTime = new Date(sess.expire_time).getTime();
        if (nowMs < expireTime) {
          activeSession = sess;
          secondsLeft = Math.max(0, Math.floor((expireTime - nowMs) / 1000));
          break;
        }
      }
    }

    if (activeSession) {
      res.json({
        active: true,
        otp: activeSession.otp,
        expireTime: activeSession.expire_time,
        secondsLeft,
        semester: activeSession.semester || null,
        division: activeSession.division || null
      });
    } else {
      res.json({ active: false });
    }
  } catch (err) {
    console.error('Error checking active OTP:', err);
    res.status(500).json({ error: 'Failed to check active OTP' });
  }
});

// POST generate a new OTP (Faculty only, max 5 per day)
router.post('/generate', authenticateJWT, requireAdmin, async (req, res) => {
  try {
    const today = getLocalDateString();
    const { semester, division, subject } = req.body;

    const facultyId = await resolveValidFacultyId(req.user);
    if (!facultyId) {
      return res.status(400).json({ error: 'No valid faculty account found to associate with this OTP session.' });
    }

    // Check 5 daily limit per faculty
    const { data: todayOtps, error: countErr } = await supabase.from('otp')
      .select('id')
      .or(`generated_by.eq.${req.user.id},generated_by.eq.${facultyId}`)
      .eq('date', today);

    if (countErr) throw countErr;

    if (todayOtps && todayOtps.length >= 5) {
      return res.status(403).json({ error: 'Daily limit reached. You can generate a maximum of 5 OTPs per day.' });
    }

    // Generate random 6-digit OTP code
    const otpCode = Math.floor(100000 + Math.random() * 900000).toString();
    const now = new Date();
    const generatedTime = now.toISOString();
    const expireTime = new Date(now.getTime() + 2 * 60 * 1000).toISOString();

    let insertPayload = {
      otp: otpCode,
      generated_time: generatedTime,
      expire_time: expireTime,
      generated_by: facultyId,
      date: today,
      semester: semester ? parseInt(semester) : null,
      division: (division && String(division).trim() !== '') ? String(division).trim().toUpperCase() : null,
      subject: (subject && String(subject).trim() !== '') ? String(subject).trim() : null
    };

    let { data: result, error } = await supabase.from('otp').insert([insertPayload]).select().single();
    
    // Fallback: If DB table lacks 'subject' or 'division' columns, retry without missing column and save local meta
    if (error && error.message && (error.message.includes('subject') || error.message.includes('division') || error.message.includes('schema cache'))) {
      if (error.message.includes('subject')) delete insertPayload.subject;
      if (error.message.includes('division')) delete insertPayload.division;

      const retry = await supabase.from('otp').insert([insertPayload]).select().single();
      result = retry.data;
      error = retry.error;
    }
    
    if (error) {
      console.error('OTP Insert Error:', error);
      return res.status(500).json({ error: 'Failed to generate OTP: ' + error.message });
    }

    if (result && result.id) {
      saveLocalSessionMeta('otp', result.id, subject, division);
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
        generatedTime,
        expireTime,
        secondsLeft: 120,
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

module.exports = router;
