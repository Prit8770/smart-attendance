/**
 * Shared helpers for mapping approved student leave ranges (single-date or multi-date)
 * into attendance summaries, defaulter calculations, and report exports.
 */

export function normalizeLeaveDate(val) {
  if (!val) return '';
  const raw = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
    return raw.slice(0, 10);
  }
  const ddMmYyyy = raw.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (ddMmYyyy) {
    return `${ddMmYyyy[3]}-${ddMmYyyy[2]}-${ddMmYyyy[1]}`;
  }
  const parsed = new Date(raw);
  if (isNaN(parsed.getTime())) return '';
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, '0');
  const d = String(parsed.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Indexes approved leave ranges by student ID and normalized enrollment/email/username.
 * Pending and rejected leaves are intentionally excluded.
 */
export function buildApprovedLeaveLookup(leavesList) {
  const byId = new Map();
  const byEnroll = new Map();

  (Array.isArray(leavesList) ? leavesList : []).forEach((lv) => {
    if (!lv || String(lv.status || '').trim().toLowerCase() !== 'approved') return;
    const rawFrom = normalizeLeaveDate(lv.from_date || lv.from || lv.date_submitted);
    const rawTo = normalizeLeaveDate(lv.to_date || lv.to) || rawFrom;
    if (!rawFrom) return;

    const range = {
      from: rawFrom <= rawTo ? rawFrom : rawTo,
      to: rawFrom <= rawTo ? rawTo : rawFrom
    };

    if (lv.student_id !== undefined && lv.student_id !== null && String(lv.student_id).trim() !== '') {
      const idKey = String(lv.student_id).trim();
      if (!byId.has(idKey)) byId.set(idKey, []);
      byId.get(idKey).push(range);
    }

    const enrollCandidates = [
      lv.enrollment_no,
      lv.student_enrollment,
      lv.email,
      lv.username
    ];
    enrollCandidates.forEach((cand) => {
      const key = String(cand || '').trim().toLowerCase();
      if (!key) return;
      if (!byEnroll.has(key)) byEnroll.set(key, []);
      byEnroll.get(key).push(range);
    });
  });

  return { byId, byEnroll };
}

/**
 * Returns true if the given student has an Approved leave covering `rawDate`.
 */
export function hasApprovedLeaveOnDate(leaveLookup, student, rawDate) {
  if (!leaveLookup || !student || !rawDate) return false;
  const targetDate = normalizeLeaveDate(rawDate);
  if (!targetDate) return false;

  const ranges = [];
  const idCandidates = [student.id, student.student_id];
  idCandidates.forEach((idVal) => {
    if (idVal !== undefined && idVal !== null && String(idVal).trim() !== '') {
      const list = leaveLookup.byId?.get(String(idVal).trim());
      if (list) ranges.push(...list);
    }
  });

  const enrollCandidates = [
    student.enrollment_no,
    student.student_enrollment,
    student.username,
    student.email
  ];
  enrollCandidates.forEach((val) => {
    const key = String(val || '').trim().toLowerCase();
    if (!key) return;
    const list = leaveLookup.byEnroll?.get(key);
    if (list) ranges.push(...list);
  });

  return ranges.some((r) => targetDate >= r.from && targetDate <= r.to);
}

/**
 * Computes attendance totals across conducted sessions, crediting approved-leave
 * missed sessions as `leave` rather than `absent`.
 */
export function computeSessionsLeaveSummary({
  conductedSessions = [],
  attendedSessionKeys = new Set(),
  attendedDateCounts = new Map(),
  leaveLookup,
  student
}) {
  const sessions = Array.isArray(conductedSessions) ? conductedSessions : [];
  const totalLectures = sessions.length;
  const attendedSet = attendedSessionKeys instanceof Set ? attendedSessionKeys : new Set();

  const directMatchedByDate = new Map();
  const isDirectlyAttended = sessions.map((sess) => {
    const d = normalizeLeaveDate(sess?.date);
    const matched = Boolean(sess?.key && attendedSet.has(sess.key));
    if (matched && d) {
      directMatchedByDate.set(d, (directMatchedByDate.get(d) || 0) + 1);
    }
    return matched;
  });

  const extraCreditByDate = new Map();
  if (attendedDateCounts instanceof Map) {
    attendedDateCounts.forEach((count, rawD) => {
      const d = normalizeLeaveDate(rawD);
      if (!d) return;
      const remaining = (Number(count) || 0) - (directMatchedByDate.get(d) || 0);
      if (remaining > 0) extraCreditByDate.set(d, remaining);
    });
  }

  let attended = 0;
  let absent = 0;
  let leave = 0;

  sessions.forEach((sess, idx) => {
    const d = normalizeLeaveDate(sess?.date);
    if (isDirectlyAttended[idx]) {
      attended++;
      return;
    }

    const credit = d ? (extraCreditByDate.get(d) || 0) : 0;
    if (credit > 0) {
      extraCreditByDate.set(d, credit - 1);
      attended++;
      return;
    }

    if (d && hasApprovedLeaveOnDate(leaveLookup, student, d)) {
      leave++;
    } else {
      absent++;
    }
  });

  const applicable = attended + absent;
  const pct = applicable > 0
    ? Math.round((attended / applicable) * 100)
    : (totalLectures > 0 ? 100 : 0);

  return {
    totalLectures,
    attended,
    absent,
    leave,
    pct
  };
}

/**
 * Shared row comparator for attendance reports: sorts by Semester ascending,
 * then Subject ascending, Division ascending, and Roll No numerically.
 */
export function compareSubjectSemRows(a, b) {
  const semA = parseInt(String(a?.['Sem'] ?? a?.semester ?? a?.sem ?? '').replace(/\D/g, ''), 10) || 0;
  const semB = parseInt(String(b?.['Sem'] ?? b?.semester ?? b?.sem ?? '').replace(/\D/g, ''), 10) || 0;
  if (semA !== semB) return semA - semB;

  const subA = String(a?.['Subject'] ?? a?.subject ?? '').trim().toLowerCase();
  const subB = String(b?.['Subject'] ?? b?.subject ?? '').trim().toLowerCase();
  const subCmp = subA.localeCompare(subB);
  if (subCmp !== 0) return subCmp;

  const divA = String(a?.['Division'] ?? a?.division ?? '').trim().toUpperCase();
  const divB = String(b?.['Division'] ?? b?.division ?? '').trim().toUpperCase();
  if (divA !== divB) return divA.localeCompare(divB);

  const rawRollA = String(a?.['Roll No'] ?? a?.roll_no ?? '');
  const rawRollB = String(b?.['Roll No'] ?? b?.roll_no ?? '');
  const rollA = parseInt(rawRollA.replace(/\D/g, ''), 10);
  const rollB = parseInt(rawRollB.replace(/\D/g, ''), 10);
  if (!isNaN(rollA) && !isNaN(rollB) && rollA !== rollB) return rollA - rollB;
  return rawRollA.localeCompare(rawRollB, undefined, { numeric: true });
}

/**
 * Strips trailing/bracketed course code annotations (e.g. "ECT ([MDC-BCA-114T])" -> "ECT").
 */
export function cleanSubjectTitle(sub) {
  if (!sub) return 'Subject';
  let s = String(sub).trim();
  s = s.replace(/\s*[([][^()[\]]*[)\]]/g, '').trim();
  s = s.replace(/\s*[([][^()[\]]*[)\]]/g, '').trim();
  s = s.replace(/\s*\(\s*\)/g, '').replace(/\s*\[\s*\]/g, '').trim();
  return s || String(sub).trim() || 'Subject';
}

/**
 * Groups unlinked manual attendance logs from the same session (same date, subject,
 * semester, division, and 45-minute time window) into a single session entry so
 * individual student manual rows are never counted as separate conducted lectures.
 */
export function mergeManualLogsIntoSessionMap(sessionMap, manualLogs, cleanSubTitle = cleanSubjectTitle, normDateStr = normalizeLeaveDate) {
  if (!Array.isArray(manualLogs) || manualLogs.length === 0) return;

  const seenLogIds = new Set();
  const dedupedManualLogs = manualLogs.filter(l => {
    if (!l) return false;
    if (l.id !== undefined && l.id !== null && String(l.id).trim() !== '') {
      const k = String(l.id).trim();
      if (seenLogIds.has(k)) return false;
      seenLogIds.add(k);
    }
    return true;
  });

  const parseTimeSec = (timeVal, fallbackIso) => {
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

  const sorted = dedupedManualLogs
    .map(l => {
      const sDate = normDateStr(l.date || l.created_at);
      const subClean = cleanSubTitle(l.subject || 'class');
      return {
        l,
        sDate,
        subClean,
        cleanSubLower: subClean.toLowerCase(),
        timeSeconds: parseTimeSec(l.time, l.created_at)
      };
    })
    .sort((a, b) => {
      const dCmp = String(a.sDate).localeCompare(String(b.sDate));
      if (dCmp !== 0) return dCmp;
      const tA = a.timeSeconds !== null ? a.timeSeconds : Number.MAX_SAFE_INTEGER;
      const tB = b.timeSeconds !== null ? b.timeSeconds : Number.MAX_SAFE_INTEGER;
      if (tA !== tB) return tA - tB;
      return (Number(a.l.id) || 0) - (Number(b.l.id) || 0);
    });

  const WINDOW_SEC = 45 * 60;
  const manualGroups = [];
  let groupCounter = 1;

  sorted.forEach(({ l, sDate, subClean, cleanSubLower, timeSeconds }) => {
    const stKey = String(l.student_id || l.enrollment_no || l.id);
    const stSem = String(l.session_semester || l.semester || '').replace(/\D/g, '').trim();
    const stDivRaw = String(l.session_division || l.division || 'ALL').replace(/Div(?:ision)?\s*/i, '').trim().toUpperCase();
    const stDiv = stDivRaw || 'ALL';

    // 1. Attach to existing QR/OTP session on same date/semester/subject/division within session window
    let attachedSess = null;
    for (const sess of sessionMap.values()) {
      if (!sess.qr_session_id && !sess.otp_id) continue;
      if (sess.date !== sDate) continue;
      if (cleanSubTitle(sess.subject).toLowerCase() !== cleanSubLower) continue;
      const sessSem = String(sess.semester || '').replace(/\D/g, '').trim();
      if (sessSem && stSem && sessSem !== stSem) continue;
      const sDiv = String(sess.division || 'ALL').replace(/Div(?:ision)?\s*/i, '').trim().toUpperCase() || 'ALL';
      if (sDiv !== 'ALL' && stDiv !== 'ALL' && sDiv !== stDiv) continue;
      const sessTimeSec = parseTimeSec(sess.time, sess.created_at);
      if (sessTimeSec !== null && timeSeconds !== null && Math.abs(timeSeconds - sessTimeSec) > WINDOW_SEC) continue;
      attachedSess = sess;
      break;
    }

    if (attachedSess) {
      if (!attachedSess.logIds) attachedSess.logIds = new Set();
      if (l.id) attachedSess.logIds.add(String(l.id));
      return;
    }

    // 2. Otherwise merge into active manual session for same date, semester, division, & subject within window
    let grp = manualGroups.find(g => {
      if (g.date !== sDate || g.cleanSubLower !== cleanSubLower) return false;
      if (g.sem && stSem && g.sem !== stSem) return false;
      if (g.div !== 'ALL' && stDiv !== 'ALL' && g.div !== stDiv) return false;
      if (g.studentKeys.has(stKey)) return false;
      if (g.lastTimeSeconds !== null && timeSeconds !== null && Math.abs(timeSeconds - g.lastTimeSeconds) > WINDOW_SEC) return false;
      return true;
    });

    if (!grp) {
      const manKey = `manual_${sDate}_${subClean.replace(/\s+/g, '_')}_g${groupCounter++}`;
      const sessObj = {
        id: manKey,
        qr_session_id: null,
        otp_id: null,
        date: sDate,
        created_at: l.created_at || (l.date && l.time ? `${l.date}T${l.time}` : null) || sDate,
        semester: stSem || l.semester || '',
        division: stDiv,
        subject: l.subject,
        faculty_name: l.faculty_name,
        time: l.time,
        logIds: new Set()
      };
      sessionMap.set(manKey, sessObj);
      grp = {
        date: sDate,
        sem: stSem,
        div: stDiv,
        cleanSubLower,
        lastTimeSeconds: timeSeconds,
        studentKeys: new Set(),
        sessObj
      };
      manualGroups.push(grp);
    }

    if (!grp.sem && stSem) {
      grp.sem = stSem;
      grp.sessObj.semester = stSem;
    }
    if (grp.div === 'ALL' && stDiv !== 'ALL') {
      grp.div = stDiv;
      grp.sessObj.division = stDiv;
    }
    if (l.id) grp.sessObj.logIds.add(String(l.id));
    grp.studentKeys.add(stKey);
    if (timeSeconds !== null) {
      grp.lastTimeSeconds = grp.lastTimeSeconds !== null ? Math.max(grp.lastTimeSeconds, timeSeconds) : timeSeconds;
    }
  });
}

/**
 * Computes accurate Subject Wise attendance rows across QR, OTP, and grouped Manual sessions,
 * matching students by all identifiers and crediting approved leaves consistently with date-wise matrices.
 */
export function buildSubjectWiseReportRows({
  students = [],
  subjects = [],
  sessionHistory = [],
  logs = [],
  selectedSubject = 'ALL',
  approvedLeaves = []
}) {
  const getSemNum = (val) => (val ? String(val).replace(/\D/g, '').trim() : '');
  const getDivCode = (val, fallback = 'ALL') => {
    if (!val) return fallback;
    const clean = String(val).replace(/Div(?:ision)?\s*/i, '').trim().toUpperCase();
    return clean || fallback;
  };
  const getStudentKeys = (obj) => {
    if (!obj) return [];
    const rawKeys = [
      obj.enrollment_no,
      obj.student_id,
      obj.roll_no,
      obj.roll,
      obj.id,
      obj.user_id,
      obj.student?.enrollment_no,
      obj.student?.student_id,
      obj.student?.roll_no,
      obj.student?.id
    ];
    return Array.from(new Set(
      rawKeys
        .filter(k => k !== undefined && k !== null && String(k).trim() !== '')
        .map(k => String(k).trim().toLowerCase())
    ));
  };

  // Index students so unlinked logs missing semester/division can inherit student metadata
  const studentKeyIndex = new Map();
  (students || []).forEach(std => {
    const keys = getStudentKeys(std);
    keys.forEach(k => {
      if (!studentKeyIndex.has(k)) studentKeyIndex.set(k, std);
    });
  });

  // Deduplicate logs by ID while preserving non-null subject/semester/division metadata
  const dedupedLogs = [];
  const logsById = new Map();
  (logs || []).forEach(rawLog => {
    if (!rawLog) return;
    const hasId = rawLog.id !== undefined && rawLog.id !== null && String(rawLog.id).trim() !== '';
    if (hasId) {
      const idKey = String(rawLog.id).trim();
      const existing = logsById.get(idKey);
      if (existing) {
        if (!existing.subject && rawLog.subject) existing.subject = rawLog.subject;
        if (!existing.session_semester && rawLog.session_semester) existing.session_semester = rawLog.session_semester;
        if (!existing.semester && rawLog.semester) existing.semester = rawLog.semester;
        if (!existing.session_division && rawLog.session_division) existing.session_division = rawLog.session_division;
        if (!existing.division && rawLog.division) existing.division = rawLog.division;
        if (!existing.qr_session_id && rawLog.qr_session_id) existing.qr_session_id = rawLog.qr_session_id;
        if (!existing.otp_id && rawLog.otp_id) existing.otp_id = rawLog.otp_id;
        if (!existing.created_at && rawLog.created_at) existing.created_at = rawLog.created_at;
        return;
      }
      const copy = { ...rawLog };
      logsById.set(idKey, copy);
      dedupedLogs.push(copy);
    } else {
      dedupedLogs.push({ ...rawLog });
    }
  });

  // Build unified conducted sessions map (QR + OTP + grouped Manual) & present attendance lookup
  const sessionMap = new Map();
  const presentMap = new Set();

  (sessionHistory || []).forEach(sess => {
    if (!sess) return;
    const sDate = normalizeLeaveDate(sess.date || sess.created_at);
    const rawId = sess.id !== undefined && sess.id !== null ? String(sess.id) : '';
    const isExplicitOtp = String(sess.type || sess.session_type || '').toLowerCase() === 'otp' || rawId.startsWith('otp_');
    const qId = sess.qr_session_id || (rawId.startsWith('qr_') ? rawId.replace('qr_', '') : (!isExplicitOtp && rawId && !sess.otp_id ? rawId : null));
    const oId = sess.otp_id || (rawId.startsWith('otp_') ? rawId.replace('otp_', '') : (isExplicitOtp && rawId && !qId ? rawId : null));
    const sId = qId ? `qr_${qId}` : (oId ? `otp_${oId}` : (rawId ? `sess_${rawId}` : `sess_${sDate}_${sessionMap.size}`));

    const sessSubject = sess.subject || sess.subject_name || '';
    if (!sessionMap.has(sId)) {
      sessionMap.set(sId, {
        id: sId,
        qr_session_id: qId ? String(qId) : null,
        otp_id: oId ? String(oId) : null,
        date: sDate,
        created_at: sess.created_at || (sDate ? `${sDate}T${sess.time || '00:00:00'}` : null),
        semester: sess.semester || '',
        division: getDivCode(sess.division, 'ALL'),
        subject: sessSubject,
        time: sess.time,
        logIds: new Set()
      });
    } else {
      const existing = sessionMap.get(sId);
      if ((!existing.subject || existing.subject === 'Subject') && sessSubject) existing.subject = sessSubject;
      if (!existing.semester && sess.semester) existing.semester = sess.semester;
      if ((!existing.division || existing.division === 'ALL') && sess.division) existing.division = getDivCode(sess.division, 'ALL');
    }
  });

  const manualLogs = [];
  dedupedLogs.forEach(l => {
    const lKeys = getStudentKeys(l);
    let matchedStd = null;
    for (const k of lKeys) {
      if (studentKeyIndex.has(k)) {
        matchedStd = studentKeyIndex.get(k);
        break;
      }
    }

    const status = String(l.status || '').toLowerCase();
    if (status === 'success' || status === 'present') {
      const allKeys = matchedStd ? Array.from(new Set([...lKeys, ...getStudentKeys(matchedStd)])) : lKeys;
      allKeys.forEach(k => {
        if (l.qr_session_id) {
          presentMap.add(`${k}_qr_${l.qr_session_id}`);
          presentMap.add(`${k}_${l.qr_session_id}`);
        }
        if (l.otp_id) {
          presentMap.add(`${k}_otp_${l.otp_id}`);
          presentMap.add(`${k}_${l.otp_id}`);
        }
        if (l.session_id) {
          presentMap.add(`${k}_sess_${l.session_id}`);
          presentMap.add(`${k}_${l.session_id}`);
        }
        if (l.id) {
          presentMap.add(`${k}_${l.id}`);
        }
      });
    }

    const sDate = normalizeLeaveDate(l.date || l.created_at);
    const resolvedSem = l.session_semester || l.semester || matchedStd?.semester || matchedStd?.sem || '';
    const resolvedDiv = getDivCode(l.session_division || l.division || matchedStd?.division || matchedStd?.div, 'ALL');
    const qId = l.qr_session_id ? String(l.qr_session_id) : null;
    const oId = l.otp_id ? String(l.otp_id) : null;
    const sId = qId ? `qr_${qId}` : (oId ? `otp_${oId}` : (l.session_id ? `sess_${l.session_id}` : null));

    if (sId) {
      if (!sessionMap.has(sId)) {
        sessionMap.set(sId, {
          id: sId,
          qr_session_id: qId,
          otp_id: oId,
          date: sDate,
          created_at: l.created_at || (sDate && l.time ? `${sDate}T${l.time}` : null) || sDate,
          semester: resolvedSem,
          division: resolvedDiv,
          subject: l.subject || l.subject_name || '',
          time: l.time,
          logIds: new Set(l.id ? [String(l.id)] : [])
        });
      } else {
        const existing = sessionMap.get(sId);
        if ((!existing.subject || existing.subject === 'Subject') && (l.subject || l.subject_name)) {
          existing.subject = l.subject || l.subject_name;
        }
        if ((!existing.division || existing.division === 'ALL') && resolvedDiv !== 'ALL') {
          existing.division = resolvedDiv;
        }
        if (!existing.semester && resolvedSem) {
          existing.semester = resolvedSem;
        }
        if (!existing.created_at && (l.created_at || l.time)) {
          existing.created_at = l.created_at || (sDate ? `${sDate}T${l.time}` : null);
        }
        if (l.id) {
          if (!existing.logIds) existing.logIds = new Set();
          existing.logIds.add(String(l.id));
        }
      }
    } else if (l.device_id === 'Manual' || (!qId && !oId && !l.session_id)) {
      manualLogs.push({
        ...l,
        semester: resolvedSem,
        division: resolvedDiv
      });
    }
  });

  mergeManualLogsIntoSessionMap(sessionMap, manualLogs, cleanSubjectTitle, normalizeLeaveDate);

  const allSessions = Array.from(sessionMap.values());
  const leaveLookup = buildApprovedLeaveLookup(approvedLeaves);

  const hasSubjectFilter = Boolean(selectedSubject && selectedSubject !== 'ALL');
  const filterSubName = hasSubjectFilter ? String(selectedSubject).trim() : null;
  const filterSubClean = filterSubName ? cleanSubjectTitle(filterSubName).toLowerCase() : null;

  const formatSubCode = (rawCode) => {
    const c = rawCode ? String(rawCode).trim() : '';
    return (c && c !== 'SUB101') ? c : '-';
  };

  const findCodeForSubject = (cleanLower, semNum) => {
    const match = (subjects || []).find(s => {
      const sTitle = cleanSubjectTitle(s.subjectName || s.name || '').toLowerCase();
      const sSem = getSemNum(s.semester);
      return sTitle === cleanLower && (!semNum || !sSem || sSem === semNum);
    }) || (subjects || []).find(s => cleanSubjectTitle(s.subjectName || s.name || '').toLowerCase() === cleanLower);
    return match ? (match.code || match.subjectCode || match.shortName || '') : '';
  };

  const rows = [];

  (students || []).forEach((std, sIdx) => {
    const stdSem = getSemNum(std.semester || std.sem || '1');
    const stdDiv = getDivCode(std.division || std.div, 'A');
    const studentKeys = getStudentKeys(std);

    let studentSubjects = [];
    if (hasSubjectFilter) {
      const matchingSubs = (subjects || []).filter(s => {
        const raw = (s.subjectName || s.name || '').trim();
        return cleanSubjectTitle(raw).toLowerCase() === filterSubClean || raw.toLowerCase() === filterSubName.toLowerCase();
      });

      if (matchingSubs.length > 0 && stdSem && !matchingSubs.some(s => getSemNum(s.semester) === stdSem)) {
        return;
      }

      const semMatch = matchingSubs.find(s => getSemNum(s.semester) === stdSem) || matchingSubs[0];
      studentSubjects = [{
        name: filterSubName,
        cleanLower: filterSubClean,
        code: semMatch ? (semMatch.code || semMatch.subjectCode || semMatch.shortName || '') : ''
      }];
    } else {
      const seenClean = new Set();
      (subjects || [])
        .filter(s => getSemNum(s.semester) === stdSem)
        .forEach(s => {
          const rawName = (s.subjectName || s.name || '').trim();
          const cleanLower = cleanSubjectTitle(rawName).toLowerCase();
          if (rawName && cleanLower !== 'subject' && !seenClean.has(cleanLower)) {
            seenClean.add(cleanLower);
            studentSubjects.push({
              name: rawName,
              cleanLower,
              code: s.code || s.subjectCode || s.shortName || ''
            });
          }
        });

      // Include conducted sessions' subjects for this semester & division even if missing from subjects config
      allSessions.forEach(sess => {
        if (!sess || !sess.subject) return;
        const sSem = getSemNum(sess.semester);
        if (sSem && stdSem && sSem !== stdSem) return;
        const sDiv = getDivCode(sess.division, 'ALL');
        if (sDiv !== 'ALL' && sDiv !== stdDiv) return;
        const cleanTitle = cleanSubjectTitle(sess.subject);
        const cleanLower = cleanTitle.toLowerCase();
        if (cleanTitle && cleanLower !== 'subject' && !seenClean.has(cleanLower)) {
          seenClean.add(cleanLower);
          studentSubjects.push({
            name: cleanTitle,
            cleanLower,
            code: findCodeForSubject(cleanLower, stdSem)
          });
        }
      });
    }

    studentSubjects.forEach(subObj => {
      const targetSubName = (subObj.name || '').trim();
      const targetCleanLower = subObj.cleanLower;
      if (!targetSubName || targetSubName === '-' || !targetCleanLower || targetCleanLower === 'subject') return;

      const matchedSessions = allSessions.filter(sess => {
        if (!sess || !sess.subject) return false;
        const sSem = getSemNum(sess.semester);
        if (sSem && stdSem && sSem !== stdSem) return false;
        const sDiv = getDivCode(sess.division, 'ALL');
        if (sDiv !== 'ALL' && sDiv !== stdDiv) return false;
        const sClean = cleanSubjectTitle(sess.subject).toLowerCase();
        return Boolean(sClean && sClean !== 'subject' && sClean === targetCleanLower);
      });

      const conductedSessions = matchedSessions.map(sess => ({ key: sess.id, date: sess.date }));
      const uniqueAttendedKeys = new Set();
      const attendedDateKeys = new Map();

      matchedSessions.forEach(sess => {
        const isPresent = studentKeys.some(en => {
          if (sess.qr_session_id && (presentMap.has(`${en}_qr_${sess.qr_session_id}`) || presentMap.has(`${en}_${sess.qr_session_id}`))) {
            return true;
          }
          if (sess.otp_id && (presentMap.has(`${en}_otp_${sess.otp_id}`) || presentMap.has(`${en}_${sess.otp_id}`))) {
            return true;
          }
          if (sess.id && presentMap.has(`${en}_${sess.id}`)) {
            return true;
          }
          if (sess.logIds) {
            for (const lid of sess.logIds) {
              if (presentMap.has(`${en}_${lid}`)) return true;
            }
          }
          return false;
        });

        if (isPresent) {
          uniqueAttendedKeys.add(sess.id);
          if (sess.date) {
            if (!attendedDateKeys.has(sess.date)) attendedDateKeys.set(sess.date, new Set());
            attendedDateKeys.get(sess.date).add(sess.id);
          }
        }
      });

      const attendedDateCounts = new Map(
        Array.from(attendedDateKeys.entries(), ([d, s]) => [d, s.size])
      );

      const { totalLectures, attended, absent, leave, pct } = computeSessionsLeaveSummary({
        conductedSessions,
        attendedSessionKeys: uniqueAttendedKeys,
        attendedDateCounts,
        leaveLookup,
        student: std
      });

      const subjCode = formatSubCode(subObj.code || findCodeForSubject(targetCleanLower, stdSem));

      rows.push({
        id: `${std.id || sIdx}_${targetSubName}`,
        roll_no: std.roll_no || std.roll || std.enrollment_no || '-',
        name: std.name || 'Student',
        semester: `Sem ${stdSem || '1'}`,
        division: `Div ${stdDiv || 'A'}`,
        subject: targetSubName,
        subject_code: subjCode,
        total_attendance: totalLectures,
        present: attended,
        absent: absent,
        leave: leave,
        attendance_percentage: `${pct}%`,
        raw_percentage: pct
      });
    });
  });

  rows.sort(compareSubjectSemRows);
  return rows;
}
