import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Search, X, RefreshCw, Folder, Layers, BookOpen,
  Filter, Calendar, Users, TrendingUp, CheckCircle, AlertTriangle,
  Clock, FileText, ArrowLeft
} from 'lucide-react';
import AdminModalCloseBtn from './AdminModalCloseBtn';

/**
 * Clean Subject Title helper (removes codes like (101), [102], etc.)
 */
const cleanSubjectTitle = (sub) => {
  if (!sub) return 'Subject';
  let s = String(sub).trim();
  s = s.replace(/\s*[\(\[][^()\[\]]*[\)\]]/g, '').trim();
  s = s.replace(/\s*[\(\[][^()\[\]]*[\)\]]/g, '').trim();
  s = s.replace(/\s*\(\s*\)/g, '').replace(/\s*\[\s*\]/g, '').trim();
  return s || String(sub).trim() || 'Subject';
};

const getLocalDateStr = (dInput) => {
  if (!dInput) return '';
  if (typeof dInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dInput.trim())) {
    return dInput.trim();
  }
  const d = new Date(dInput);
  if (isNaN(d.getTime())) return '';
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

/**
 * SemesterAttendanceMatrix
 * Renders the Master Student Absent & Present Grid Table for a given semester.
 * Matches Photo 2 layout and Admin Attendance Logs Matrix Table.
 */
export default function SemesterAttendanceMatrix({
  semNumber,
  token,
  onBack,
  isMobile = false,
  availableSemesters = [],
  assignedSubjects = [],
  studentsList = [],
  liveLogs = [],
  dateLogs = [],
  qrSessionHistory = []
}) {
  const isFacultyContext = Boolean(availableSemesters && Array.isArray(availableSemesters) && availableSemesters.length > 0);

  // Available semesters for filter dropdown (Strictly assigned semesters that have registered students)
  const allSemestersList = useMemo(() => {
    const studentSemSet = new Set(
      (studentsList || []).map(s => String(s.semester || '').replace(/\D/g, '').trim()).filter(Boolean)
    );

    if (availableSemesters && Array.isArray(availableSemesters) && availableSemesters.length > 0) {
      const semSet = new Set();
      availableSemesters.forEach(s => {
        const num = String(s).replace(/\D/g, '').trim();
        if (num && (studentSemSet.size === 0 || studentSemSet.has(num))) {
          semSet.add(num);
        }
      });
      if (semSet.size > 0) {
        return Array.from(semSet).sort((a, b) => Number(a) - Number(b));
      }
    }

    // Fallback (Admin mode: include all semesters present in students cohort)
    const semSet = new Set();
    (studentsList || []).forEach(s => {
      const num = String(s.semester || '').replace(/\D/g, '').trim();
      if (num) semSet.add(num);
    });
    if (semSet.size === 0) {
      ['1', '2', '3', '4', '5', '6', '7', '8'].forEach(n => semSet.add(n));
    }
    return Array.from(semSet).sort((a, b) => Number(a) - Number(b));
  }, [availableSemesters, studentsList]);

  const allSemestersKey = allSemestersList.join(',');

  // Semester State
  const [selectedSem, setSelectedSem] = useState(() => {
    if (semNumber && semNumber !== 'ALL') {
      const s = String(semNumber);
      if (!isFacultyContext || allSemestersList.length === 0 || allSemestersList.includes(s)) {
        return s;
      }
    }
    if (isFacultyContext && allSemestersList && allSemestersList.length > 0) {
      return allSemestersList[0];
    }
    if (isFacultyContext && availableSemesters.length > 0) {
      return String(availableSemesters[0]).replace(/\D/g, '') || '1';
    }
    return semNumber ? String(semNumber) : 'ALL';
  });

  const prevSemPropRef = useRef(semNumber);

  // Sync selectedSem only when semNumber prop genuinely changes or current selectedSem is invalid for available semesters
  useEffect(() => {
    const semPropChanged = prevSemPropRef.current !== semNumber;
    if (semPropChanged) {
      prevSemPropRef.current = semNumber;
      if (semNumber && semNumber !== 'ALL') {
        const nextSem = String(semNumber);
        if (!isFacultyContext || allSemestersList.length === 0 || allSemestersList.includes(nextSem)) {
          setSelectedSem(nextSem);
          return;
        }
      }
    }

    if (allSemestersList.length === 1 && selectedSem !== allSemestersList[0]) {
      setSelectedSem(allSemestersList[0]);
      return;
    }

    if (isFacultyContext && allSemestersList.length > 0) {
      if (!selectedSem || selectedSem === 'ALL' || !allSemestersList.includes(String(selectedSem))) {
        setSelectedSem(allSemestersList[0]);
      }
    } else if (allSemestersList.length > 0 && selectedSem !== 'ALL' && !allSemestersList.includes(String(selectedSem))) {
      setSelectedSem('ALL');
    }
  }, [semNumber, isFacultyContext, allSemestersKey, selectedSem]);

  // Matrix Data & Loading State
  const [matrixData, setMatrixData] = useState(null);
  const [matrixLoading, setMatrixLoading] = useState(false);

  // Filters State
  const [matrixDateMode, setMatrixDateMode] = useState('all');
  const [matrixMonth, setMatrixMonth] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  const [matrixStartDate, setMatrixStartDate] = useState('');
  const [matrixEndDate, setMatrixEndDate] = useState('');
  const [matrixSingleDate, setMatrixSingleDate] = useState('');
  const [matrixDivFilter, setMatrixDivFilter] = useState('ALL');
  const [matrixSubjectFilter, setMatrixSubjectFilter] = useState('ALL');
  const [matrixStatusFilter, setMatrixStatusFilter] = useState('ALL');
  const [matrixSearch, setMatrixSearch] = useState('');
  const [matrixSortBy, setMatrixSortBy] = useState('roll_asc');
  const [matrixSemPageIndex, setMatrixSemPageIndex] = useState(0);
  const [selectedCellInfo, setSelectedCellInfo] = useState(null);

  // In-memory cache & request cancellation refs for stable semester switching
  const matrixCacheRef = useRef({});
  const fetchSeqRef = useRef(0);
  const abortControllerRef = useRef(null);

  // Client-side instant compiler
  const compileLocalMatrix = (sem) => {
    const isAll = !sem || sem === 'ALL';
    const targetSemClean = isAll ? 'ALL' : String(sem).replace(/\D/g, '');

    const semStudents = (studentsList || []).filter(s => {
      if (isAll) return true;
      return String(s.semester || '').replace(/\D/g, '') === targetSemClean;
    });

    semStudents.sort((a, b) => {
      const divA = String(a.division || 'A').trim().toUpperCase();
      const divB = String(b.division || 'A').trim().toUpperCase();
      if (divA !== divB) return divA.localeCompare(divB);

      const rA = parseInt(String(a.roll_no || '').replace(/\D/g, ''), 10);
      const rB = parseInt(String(b.roll_no || '').replace(/\D/g, ''), 10);
      if (!isNaN(rA) && !isNaN(rB)) return rA - rB;
      return String(a.roll_no || '').localeCompare(String(b.roll_no || ''), undefined, { numeric: true });
    });

    const semLogs = [...(liveLogs || []), ...(dateLogs || [])].filter(l => {
      if (!l) return false;
      const st = String(l.status || '').toLowerCase();
      if (st !== 'success' && st !== 'present') return false;
      if (isAll) return true;
      const lSem = String(l.semester || l.students?.semester || '').replace(/\D/g, '');
      return lSem === targetSemClean;
    });

    const sessionMap = new Map();
    (qrSessionHistory || []).forEach(sess => {
      const sSem = String(sess.semester || '').replace(/\D/g, '');
      if (isAll || sSem === targetSemClean) {
        const dateStr = getLocalDateStr(sess.date || sess.created_at);
        const sub = cleanSubjectTitle(sess.subject || 'Subject');
        const formattedTime = sess.created_at ? new Date(sess.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : (sess.time || 'Session');
        const sessDiv = (sess.division && String(sess.division).toUpperCase() !== 'ALL') ? String(sess.division).toUpperCase() : 'ALL';
        const colKey = sess.qr_session_id ? `qr_${sess.qr_session_id}` : (sess.otp_id ? `otp_${sess.otp_id}` : (sess.id || `sess_${dateStr}_${sessionMap.size}`));

        if (!sessionMap.has(colKey)) {
          const sIds = new Set([sess.id, sess.qr_session_id, sess.otp_id].filter(Boolean));
          if (sess.qr_session_id) sIds.add(Number(sess.qr_session_id));
          if (sess.otp_id) sIds.add(Number(sess.otp_id));
          sessionMap.set(colKey, {
            columnKey: colKey,
            sessionIds: sIds,
            date: dateStr,
            created_at: sess.created_at || (sess.date ? `${sess.date}T${sess.time || '00:00:00'}` : null),
            subject: sub,
            faculty_name: sess.faculty_name || 'Faculty',
            time: formattedTime,
            type: sess.type || (sess.qr_session_id || sess.tokens ? 'QR' : (sess.otp_id || sess.otp ? 'OTP' : 'Manual')),
            division: sess.division || 'ALL'
          });
        } else {
          const sId = sess.id || sess.qr_session_id || sess.otp_id;
          if (sId) {
            sessionMap.get(colKey).sessionIds.add(sId);
            if (!isNaN(Number(sId))) sessionMap.get(colKey).sessionIds.add(Number(sId));
          }
        }
      }
    });

    const parseLogTimeSeconds = (timeVal, fallbackIso) => {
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

    const formatManualTimeLabel = (dateStr, timeVal, createdIso) => {
      if (timeVal) {
        try {
          if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(String(timeVal).trim()) && dateStr) {
            const parts = String(timeVal).trim().split(':');
            const d = new Date(`${dateStr}T${parts[0].padStart(2, '0')}:${parts[1].padStart(2, '0')}:${(parts[2] || '00').padStart(2, '0')}`);
            if (!isNaN(d.getTime())) {
              return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            }
          }
        } catch {}
        return String(timeVal).trim();
      }
      if (createdIso) {
        try {
          return new Date(createdIso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        } catch {}
      }
      return 'Session';
    };

    const unlinkedManualEntries = [];

    semLogs.forEach(l => {
      const lDate = getLocalDateStr(l.date || l.timestamp || l.created_at);
      const lSem = String(l.semester || '').replace(/\D/g, '');
      if (isAll || lSem === targetSemClean) {
        const sub = cleanSubjectTitle(l.subject || 'Subject');
        const isQrOrOtp = Boolean(l.qr_session_id || l.otp_id);

        if (!isQrOrOtp) {
          unlinkedManualEntries.push({
            l,
            lDate,
            sub,
            cleanSubLower: sub.toLowerCase(),
            timeSeconds: parseLogTimeSeconds(l.time, l.created_at)
          });
          return;
        }

        const formattedTime = formatManualTimeLabel(lDate, l.time, l.created_at);
        const colKey = l.qr_session_id ? `qr_${l.qr_session_id}` : `otp_${l.otp_id}`;

        if (!sessionMap.has(colKey)) {
          // If this log belongs to a QR or OTP session created by another faculty, do NOT create a new column
          let matchesKnownSession = false;
          for (const sess of sessionMap.values()) {
            if (sess.sessionIds && (
              (l.qr_session_id && (sess.sessionIds.has(l.qr_session_id) || sess.sessionIds.has(Number(l.qr_session_id)))) ||
              (l.otp_id && (sess.sessionIds.has(l.otp_id) || sess.sessionIds.has(Number(l.otp_id))))
            )) {
              matchesKnownSession = true;
              break;
            }
          }
          if (!matchesKnownSession && qrSessionHistory && qrSessionHistory.length > 0) return;

          const sIds = new Set([l.qr_session_id, l.otp_id, l.id].filter(Boolean));
          if (l.qr_session_id) sIds.add(Number(l.qr_session_id));
          if (l.otp_id) sIds.add(Number(l.otp_id));
          sessionMap.set(colKey, {
            columnKey: colKey,
            sessionIds: sIds,
            date: lDate,
            created_at: l.created_at || (l.date && l.time ? `${l.date}T${l.time}` : null),
            subject: sub,
            faculty_name: l.faculty_name || 'Faculty',
            time: formattedTime,
            type: l.qr_session_id ? 'QR' : 'OTP',
            division: l.division || 'ALL'
          });
        } else {
          const sId = l.qr_session_id || l.otp_id || l.id;
          if (sId) {
            sessionMap.get(colKey).sessionIds.add(sId);
            if (!isNaN(Number(sId))) sessionMap.get(colKey).sessionIds.add(Number(sId));
          }
        }
      }
    });

    // Group unlinked manual logs belonging to the same session into ONE column
    unlinkedManualEntries.sort((a, b) => {
      const dCmp = String(a.lDate).localeCompare(String(b.lDate));
      if (dCmp !== 0) return dCmp;
      const tA = a.timeSeconds !== null ? a.timeSeconds : Number.MAX_SAFE_INTEGER;
      const tB = b.timeSeconds !== null ? b.timeSeconds : Number.MAX_SAFE_INTEGER;
      if (tA !== tB) return tA - tB;
      return (Number(a.l.id) || 0) - (Number(b.l.id) || 0);
    });

    const SESSION_MERGE_WINDOW_SEC = 45 * 60;
    const manualGroups = [];
    let manualGroupCounter = 1;

    unlinkedManualEntries.forEach(({ l, lDate, sub, cleanSubLower, timeSeconds }) => {
      const stKey = String(l.student_id || l.enrollment_no || l.id);
      const stDiv = String(l.division || 'A').trim().toUpperCase();

      // 1. Attach to existing QR/OTP session on same date/subject/division within session window if possible
      let attached = null;
      for (const sess of sessionMap.values()) {
        if (sess.type === 'Manual') continue;
        if (sess.date !== lDate) continue;
        if (cleanSubjectTitle(sess.subject).toLowerCase() !== cleanSubLower) continue;
        const sDiv = String(sess.division || 'ALL').trim().toUpperCase();
        if (sDiv !== 'ALL' && sDiv !== '' && sDiv !== stDiv) continue;
        const sessTimeSec = parseLogTimeSeconds(sess.time, sess.created_at);
        if (sessTimeSec !== null && timeSeconds !== null && Math.abs(timeSeconds - sessTimeSec) > SESSION_MERGE_WINDOW_SEC) continue;
        attached = sess;
        break;
      }

      if (attached && l.id) {
        attached.sessionIds.add(l.id);
        if (!isNaN(Number(l.id))) attached.sessionIds.add(Number(l.id));
        attached.sessionIds.add(`log_${l.id}`);
        return;
      }

      // 2. Otherwise merge into active manual session column for same date & subject within session window
      let grp = manualGroups.find(g => {
        if (g.date !== lDate || g.cleanSubLower !== cleanSubLower) return false;
        if (g.studentKeys.has(stKey)) return false;
        if (g.lastTimeSeconds !== null && timeSeconds !== null && Math.abs(timeSeconds - g.lastTimeSeconds) > SESSION_MERGE_WINDOW_SEC) return false;
        return true;
      });

      if (!grp) {
        const colKey = `manual_${lDate}_${sub.toLowerCase().replace(/\s+/g, '_')}_g${manualGroupCounter++}`;
        const sessObj = {
          columnKey: colKey,
          sessionIds: new Set(),
          date: lDate,
          created_at: l.created_at || (l.date && l.time ? `${l.date}T${l.time}` : null),
          subject: sub,
          faculty_name: l.faculty_name || 'Faculty',
          time: formatManualTimeLabel(lDate, l.time, l.created_at),
          type: 'Manual',
          division: l.division || 'ALL'
        };
        sessionMap.set(colKey, sessObj);
        grp = {
          date: lDate,
          cleanSubLower,
          lastTimeSeconds: timeSeconds,
          studentKeys: new Set(),
          sessObj
        };
        manualGroups.push(grp);
      }

      if (l.id) {
        grp.sessObj.sessionIds.add(l.id);
        if (!isNaN(Number(l.id))) grp.sessObj.sessionIds.add(Number(l.id));
        grp.sessObj.sessionIds.add(`log_${l.id}`);
      }
      grp.studentKeys.add(stKey);
      if (timeSeconds !== null) {
        grp.lastTimeSeconds = grp.lastTimeSeconds !== null ? Math.max(grp.lastTimeSeconds, timeSeconds) : timeSeconds;
      }
    });

    // Sort strictly chronologically: earliest session first, later sessions after it
    const columns = Array.from(sessionMap.values()).sort((a, b) => {
      const tA = new Date(a.created_at || (a.date + 'T' + (a.time || '00:00:00'))).getTime() || 0;
      const tB = new Date(b.created_at || (b.date + 'T' + (b.time || '00:00:00'))).getTime() || 0;
      if (tA !== tB) return tA - tB;
      return String(a.columnKey).localeCompare(String(b.columnKey));
    });

    const subDateCounts = {};
    columns.forEach(s => {
      const k = `${s.date}_${cleanSubjectTitle(s.subject)}`;
      subDateCounts[k] = (subDateCounts[k] || 0) + 1;
    });

    const subDateCurrentIdx = {};
    columns.forEach(sess => {
      const k = `${sess.date}_${cleanSubjectTitle(sess.subject)}`;
      const totalCount = subDateCounts[k] || 1;
      const currentIdx = (subDateCurrentIdx[k] || 0) + 1;
      subDateCurrentIdx[k] = currentIdx;

      if (totalCount > 1) {
        sess.displayTime = `${sess.time} (S${currentIdx})`;
        sess.sessionLabel = `${cleanSubjectTitle(sess.subject)} (Session ${currentIdx})`;
      } else {
        sess.displayTime = sess.time;
        sess.sessionLabel = cleanSubjectTitle(sess.subject);
      }
    });

    const attendanceMatrix = {};

    semStudents.forEach(st => {
      attendanceMatrix[String(st.id)] = {};
      const studentDiv = String(st.division || 'A').trim().toUpperCase();

      columns.forEach(col => {
        const sessDiv = String(col.division || 'ALL').trim().toUpperCase();
        const isApplicable = sessDiv === 'ALL' || sessDiv === '' || studentDiv === sessDiv;

        const hasLog = semLogs.some(l => {
          const matchStudent = String(l.student_id) === String(st.id) ||
            String(l.enrollment_no || '').toLowerCase() === String(st.enrollment_no || '').toLowerCase();
          if (!matchStudent) return false;
          const lDate = getLocalDateStr(l.date || l.timestamp || l.created_at);
          if (lDate !== col.date) return false;

          if (col.sessionIds && col.sessionIds.size > 0) {
            return (
              (l.qr_session_id && (col.sessionIds.has(l.qr_session_id) || col.sessionIds.has(Number(l.qr_session_id)) || col.sessionIds.has(`qr_${l.qr_session_id}`))) ||
              (l.otp_id && (col.sessionIds.has(l.otp_id) || col.sessionIds.has(Number(l.otp_id)) || col.sessionIds.has(`otp_${l.otp_id}`))) ||
              (l.id && (col.sessionIds.has(l.id) || col.sessionIds.has(Number(l.id)) || col.sessionIds.has(`log_${l.id}`)))
            );
          }

          const lSub = cleanSubjectTitle(l.subject || '');
          const matchSub = !lSub || !col.subject || lSub.toLowerCase() === col.subject.toLowerCase();
          return matchSub;
        });

        if (hasLog) {
          attendanceMatrix[String(st.id)][col.columnKey] = { status: 'P', time: col.displayTime || col.time, method: col.type };
        } else if (isApplicable) {
          attendanceMatrix[String(st.id)][col.columnKey] = { status: 'A', time: col.displayTime || col.time, method: col.type };
        } else {
          attendanceMatrix[String(st.id)][col.columnKey] = { status: 'NA', time: col.displayTime || col.time, method: col.type, targetDivision: col.division };
        }
      });
    });

    const dateGroupsMap = new Map();
    columns.forEach(col => {
      if (!dateGroupsMap.has(col.date)) {
        dateGroupsMap.set(col.date, {
          date: col.date,
          formattedDate: col.date,
          sessions: []
        });
      }
      dateGroupsMap.get(col.date).sessions.push(col);
    });

    return {
      semester: sem,
      totalStudents: semStudents.length,
      columns,
      dateGroups: Array.from(dateGroupsMap.values()),
      uniqueSubjects: Array.from(new Set(columns.map(c => c.subject))),
      students: semStudents,
      attendanceMatrix,
      summary: {
        totalStudents: semStudents.length,
        totalLectures: columns.length,
        overallAttendancePct: 0,
        highAttendanceCount: 0,
        lowAttendanceCount: semStudents.length
      }
    };
  };

  // Fetch Semester Matrix Data with sequence guard & request cancellation
  const fetchSemesterMatrix = async (targetSemNumber) => {
    const sem = (!targetSemNumber || targetSemNumber === 'ALL') ? 'ALL' : targetSemNumber;
    const cacheKey = `${sem}_${matrixDateMode}_${matrixMonth}_${matrixStartDate}_${matrixEndDate}_${matrixSingleDate}_${matrixDivFilter}_${matrixSubjectFilter}`;

    // 1. Instant render if cached in ref
    if (matrixCacheRef.current[cacheKey]) {
      setMatrixData(matrixCacheRef.current[cacheKey]);
      setMatrixLoading(false);
    } else {
      // 2. Instant optimistic render via local compilation (0.1s time to interactive!)
      const instantCompiled = compileLocalMatrix(sem);
      if (instantCompiled) {
        setMatrixData(prev => {
          // Preserve already-populated matrix columns rather than flashing an empty local snapshot while loading
          if (
            prev &&
            String(prev.semester) === String(sem) &&
            (prev.columns?.length || 0) > 0 &&
            (instantCompiled.columns?.length || 0) === 0
          ) {
            return prev;
          }
          return instantCompiled;
        });
        setMatrixLoading(false);
      } else {
        setMatrixLoading(prevLoading => (matrixData ? prevLoading : true));
      }
    }

    if (!token) {
      setMatrixLoading(false);
      return;
    }

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const reqSeq = ++fetchSeqRef.current;

    try {
      let query = `?semester=${sem}&mode=faculty`;
      if (matrixDateMode === 'month' && matrixMonth) {
        query += `&month=${matrixMonth}`;
      } else if (matrixDateMode === 'custom') {
        if (matrixStartDate) query += `&startDate=${matrixStartDate}`;
        if (matrixEndDate) query += `&endDate=${matrixEndDate}`;
      } else if (matrixDateMode === 'single' && matrixSingleDate) {
        query += `&date=${matrixSingleDate}`;
      }
      if (matrixDivFilter && matrixDivFilter !== 'ALL') {
        query += `&division=${matrixDivFilter}`;
      }
      if (matrixSubjectFilter && matrixSubjectFilter !== 'ALL') {
        query += `&subject=${encodeURIComponent(matrixSubjectFilter)}`;
      }

      const res = await fetch(`/api/attendance/semester-matrix${query}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal
      });

      if (reqSeq !== fetchSeqRef.current) return;

      if (res.ok) {
        const data = await res.json();
        if (reqSeq !== fetchSeqRef.current) return;
        matrixCacheRef.current[cacheKey] = data;
        setMatrixData(data);
      } else if (!matrixCacheRef.current[cacheKey]) {
        fallbackCompileMatrix(sem);
      }
    } catch (err) {
      if (err?.name === 'AbortError') return;
      console.error('Error fetching semester matrix:', err);
      if (reqSeq === fetchSeqRef.current && !matrixCacheRef.current[cacheKey]) {
        fallbackCompileMatrix(sem);
      }
    } finally {
      if (reqSeq === fetchSeqRef.current) {
        setMatrixLoading(false);
      }
    }
  };

  // Client-side fallback if backend route fails
  const fallbackCompileMatrix = (sem) => {
    const data = compileLocalMatrix(sem);
    if (data) setMatrixData(data);
  };

  const [matrixRefreshTick, setMatrixRefreshTick] = useState(0);

  // Re-fetch when semester, filter selections, auth token, or external data change trigger
  useEffect(() => {
    fetchSemesterMatrix(selectedSem);
  }, [selectedSem, matrixDateMode, matrixMonth, matrixStartDate, matrixEndDate, matrixSingleDate, matrixDivFilter, matrixSubjectFilter, token, matrixRefreshTick]);

  // Invalidate local matrix cache on student deletion, semester promotion, or attendance sync events
  useEffect(() => {
    const handleSyncReset = (evt) => {
      const payload = evt?.detail || evt?.data || evt;
      matrixCacheRef.current = {};
      if (payload?.action === 'promote') {
        setMatrixData(null);
      }
      setMatrixRefreshTick(t => t + 1);
    };

    window.addEventListener('app_data_changed', handleSyncReset);
    window.addEventListener('matrix_sync_reset', handleSyncReset);
    let bc = null;
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      try {
        bc = new BroadcastChannel('attendance_system_sync');
        bc.onmessage = (msg) => {
          if (msg?.data?.type === 'DATA_CHANGED') {
            handleSyncReset(msg.data);
          }
        };
      } catch (e) {}
    }

    return () => {
      window.removeEventListener('app_data_changed', handleSyncReset);
      window.removeEventListener('matrix_sync_reset', handleSyncReset);
      if (bc) try { bc.close(); } catch (e) {}
    };
  }, []);

  useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, []);

  // Dynamic list of available subjects for subject filter dropdown
  const availableFilterSubjects = useMemo(() => {
    const subSet = new Set();
    const targetSem = (selectedSem && selectedSem !== 'ALL') ? String(selectedSem).replace(/\D/g, '').trim() : null;

    if (assignedSubjects && Array.isArray(assignedSubjects) && assignedSubjects.length > 0) {
      // Filter assigned subjects by selected semester if a specific semester is picked
      const matchingAssigned = assignedSubjects.filter(sub => {
        if (!sub) return false;
        if (!targetSem) return true; // All assigned semesters
        const subSem = String(sub.semester || '').replace(/\D/g, '').trim();
        return !subSem || subSem === targetSem;
      });

      matchingAssigned.forEach(sub => {
        const rawName = sub.subjectName || sub.name || (typeof sub === 'string' ? sub : '');
        const clean = cleanSubjectTitle(rawName);
        if (clean && clean !== 'Subject') {
          subSet.add(clean);
        }
      });
    }

    // Always include subjects from conducted sessions so faculty can filter by any session they took
    (matrixData?.columns || []).forEach(col => {
      const clean = cleanSubjectTitle(col.subject);
      if (clean && clean !== 'Subject') subSet.add(clean);
    });
    (matrixData?.uniqueSubjects || []).forEach(s => {
      const clean = cleanSubjectTitle(s);
      if (clean && clean !== 'Subject') subSet.add(clean);
    });

    return Array.from(subSet).sort();
  }, [assignedSubjects, selectedSem, matrixData?.columns, matrixData?.uniqueSubjects]);

  // Reset subject filter if current value is invalid once matrix data has finished loading
  useEffect(() => {
    if (matrixLoading || !matrixData) return;
    if (matrixSubjectFilter !== 'ALL' && !availableFilterSubjects.includes(matrixSubjectFilter)) {
      setMatrixSubjectFilter('ALL');
    }
  }, [availableFilterSubjects, matrixSubjectFilter, matrixLoading, matrixData]);

  // Filtered Matrix Data based on selected subject filter
  const displayMatrixData = useMemo(() => {
    if (!matrixData) return null;

    let filteredColumns = matrixData.columns || [];

    // If user selected a specific subject filter from dropdown
    if (matrixSubjectFilter && matrixSubjectFilter !== 'ALL') {
      const targetClean = cleanSubjectTitle(matrixSubjectFilter).toLowerCase();
      filteredColumns = filteredColumns.filter(col => {
        const colSub = cleanSubjectTitle(col.subject).toLowerCase();
        return colSub === targetClean || colSub.includes(targetClean) || targetClean.includes(colSub);
      });
    }

    // Rebuild dateGroups with clean date formatting (e.g. 02 Oct 2026)
    const dateGroupsMap = new Map();
    filteredColumns.forEach(col => {
      if (!dateGroupsMap.has(col.date)) {
        let fDate = col.date;
        try {
          fDate = new Date(col.date + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
        } catch(e) {}
        dateGroupsMap.set(col.date, {
          date: col.date,
          formattedDate: fDate,
          sessions: []
        });
      }
      dateGroupsMap.get(col.date).sessions.push(col);
    });

    return {
      ...matrixData,
      columns: filteredColumns,
      dateGroups: Array.from(dateGroupsMap.values())
    };
  }, [matrixData, matrixSubjectFilter]);

  // Process and sort students for the matrix table
  const processedMatrixStudents = useMemo(() => {
    if (!matrixData || !matrixData.students) return [];

    const activeCols = displayMatrixData?.columns || [];

    let list = matrixData.students.map(st => {
      const rowAttendance = matrixData.attendanceMatrix?.[String(st.id)] || {};
      let presentCount = 0;
      let absentCount = 0;
      let applicableCount = 0;

      activeCols.forEach(col => {
        const cell = rowAttendance[col.columnKey];
        if (cell?.status === 'P') {
          presentCount++;
          applicableCount++;
        } else if (cell?.status === 'A') {
          absentCount++;
          applicableCount++;
        }
      });

      const finalPresent = applicableCount > 0 ? presentCount : (st.presentCount !== undefined ? st.presentCount : presentCount);
      const finalAbsent = applicableCount > 0 ? absentCount : (st.absentCount !== undefined ? st.absentCount : absentCount);
      const finalApplicable = applicableCount > 0 ? applicableCount : ((finalPresent + finalAbsent) || 0);
      const pct = finalApplicable > 0 ? Math.round((finalPresent / finalApplicable) * 100) : null;

      return {
        ...st,
        presentCount: finalPresent,
        absentCount: finalAbsent,
        applicableCount: finalApplicable,
        totalConducted: finalApplicable,
        pct
      };
    });

    // If availableSemesters is passed (Faculty mode), restrict students to assigned semesters when selectedSem is ALL
    if (availableSemesters && Array.isArray(availableSemesters) && availableSemesters.length > 0) {
      const allowedSemSet = new Set(availableSemesters.map(s => String(s).replace(/\D/g, '').trim()));
      list = list.filter(st => {
        const sSem = String(st.semester || '').replace(/\D/g, '').trim();
        return allowedSemSet.has(sSem);
      });
    }

    // 1. Search Query
    if (matrixSearch) {
      const q = matrixSearch.trim().toLowerCase();
      list = list.filter(st =>
        (st.name && st.name.toLowerCase().includes(q)) ||
        (st.roll_no && String(st.roll_no).toLowerCase().includes(q)) ||
        (st.enrollment_no && st.enrollment_no.toLowerCase().includes(q))
      );
    }

    // 2. Division Filter
    if (matrixDivFilter && matrixDivFilter !== 'ALL') {
      list = list.filter(st => String(st.division || 'A').toUpperCase() === String(matrixDivFilter).toUpperCase());
    }

    // 3. Status Filter (Safe vs Defaulters)
    if (matrixStatusFilter === 'regular') {
      list = list.filter(st => st.pct >= 75);
    } else if (matrixStatusFilter === 'defaulter') {
      list = list.filter(st => st.pct < 75);
    }

    // 4. Sorting (Semester, Division, then user sort choice)
    list.sort((a, b) => {
      const semA = parseInt(String(a.semester || '').replace(/\D/g, ''), 10) || 0;
      const semB = parseInt(String(b.semester || '').replace(/\D/g, ''), 10) || 0;
      if (semA !== semB) return semA - semB;

      const divA = String(a.division || 'A').trim().toUpperCase();
      const divB = String(b.division || 'A').trim().toUpperCase();
      if (divA !== divB) return divA.localeCompare(divB);

      if (matrixSortBy === 'roll_asc' || matrixSortBy === 'roll_desc') {
        const rA = parseInt(String(a.roll_no || '').replace(/\D/g, ''), 10);
        const rB = parseInt(String(b.roll_no || '').replace(/\D/g, ''), 10);
        const diff = (!isNaN(rA) && !isNaN(rB))
          ? rA - rB
          : String(a.roll_no || '').localeCompare(String(b.roll_no || ''), undefined, { numeric: true });
        return matrixSortBy === 'roll_asc' ? diff : -diff;
      }
      if (matrixSortBy === 'name_asc' || matrixSortBy === 'name_desc') {
        const diff = String(a.name || '').localeCompare(String(b.name || ''));
        return matrixSortBy === 'name_asc' ? diff : -diff;
      }
      if (matrixSortBy === 'pct_desc') {
        return b.pct - a.pct;
      }
      if (matrixSortBy === 'pct_asc') {
        return a.pct - b.pct;
      }
      return 0;
    });

    return list;
  }, [matrixData, displayMatrixData, availableSemesters, matrixSearch, matrixDivFilter, matrixStatusFilter, matrixSortBy]);

  const safeSemPageIndex = useMemo(() => {
    if (!allSemestersList || allSemestersList.length === 0) return 0;
    return Math.min(Math.max(0, matrixSemPageIndex), allSemestersList.length - 1);
  }, [matrixSemPageIndex, allSemestersList]);

  const currentActiveSemester = useMemo(() => {
    if (!allSemestersList || allSemestersList.length === 0) return '1';
    return allSemestersList[safeSemPageIndex] || allSemestersList[0];
  }, [allSemestersList, safeSemPageIndex]);

  // When All Semesters is chosen, filter students down to the active semester page
  const displayedMatrixStudents = useMemo(() => {
    const isAll = !selectedSem || selectedSem === 'ALL';
    if (!isAll || allSemestersList.length <= 1) {
      return processedMatrixStudents;
    }
    return processedMatrixStudents.filter(st =>
      String(st.semester || '').replace(/\D/g, '').trim() === String(currentActiveSemester)
    );
  }, [processedMatrixStudents, selectedSem, allSemestersList, currentActiveSemester]);

  // Keys representing the last session of each date group (to draw the yellow boundary line)
  const dateBoundaryKeys = useMemo(() => {
    const keys = new Set();
    const dateGroups = displayMatrixData?.dateGroups || [];
    dateGroups.forEach((grp) => {
      if (grp.sessions?.length > 0) {
        const lastSession = grp.sessions[grp.sessions.length - 1];
        if (lastSession?.columnKey) keys.add(lastSession.columnKey);
      }
    });
    return keys;
  }, [displayMatrixData?.dateGroups]);

  // Dynamic divisions list for this semester
  const availableSemesterDivisions = useMemo(() => {
    if (matrixData?.availableDivisions && Array.isArray(matrixData.availableDivisions) && matrixData.availableDivisions.length > 0) {
      return matrixData.availableDivisions;
    }
    const divs = new Set();
    const targetSemClean = selectedSem === 'ALL' ? String(currentActiveSemester) : String(selectedSem || '').replace(/\D/g, '');

    (studentsList || []).forEach(s => {
      const sSem = String(s.semester || '').replace(/\D/g, '');
      if (sSem === targetSemClean && s.division && String(s.division).trim()) {
        divs.add(String(s.division).trim().toUpperCase());
      }
    });

    (matrixData?.students || []).forEach(s => {
      if (s.division && String(s.division).trim()) divs.add(String(s.division).trim().toUpperCase());
    });

    (displayMatrixData?.columns || []).forEach(c => {
      if (c.division && c.division !== 'ALL' && String(c.division).trim()) divs.add(String(c.division).trim().toUpperCase());
    });

    const sorted = Array.from(divs).sort();
    return sorted.length > 0 ? sorted : ['A', 'B'];
  }, [matrixData, displayMatrixData, selectedSem, studentsList, currentActiveSemester]);

  useEffect(() => {
    setMatrixSemPageIndex(0);
  }, [selectedSem]);

  // Auto-jump to matching semester on search in ALL mode
  useEffect(() => {
    if (matrixSearch && selectedSem === 'ALL' && allSemestersList.length > 1) {
      const firstSemWithMatch = allSemestersList.findIndex(sem =>
        processedMatrixStudents.some(st => String(st.semester || '').replace(/\D/g, '').trim() === String(sem))
      );
      if (firstSemWithMatch !== -1 && firstSemWithMatch !== matrixSemPageIndex) {
        setMatrixSemPageIndex(firstSemWithMatch);
      }
    }
  }, [matrixSearch]);

  // Reset all filters
  const handleResetFilters = () => {
    setMatrixSearch('');
    setMatrixDateMode('all');
    setMatrixMonth('');
    setMatrixStartDate('');
    setMatrixEndDate('');
    setMatrixSingleDate('');
    setSelectedSem(allSemestersList.length === 1 ? allSemestersList[0] : 'ALL');
    setMatrixDivFilter('ALL');
    setMatrixSubjectFilter('ALL');
    setMatrixStatusFilter('ALL');
    setMatrixSortBy('roll_asc');
  };

  // Determine sticky column positions (Sem column hidden as semester is selected via top filter)
  const showSemCol = false;
  const showDivCol = true;

  return (
    <div className="matrix-container" style={{ display: 'flex', flexDirection: 'column', gap: '16px', width: '100%' }}>

      {/* Card 1: Interactive Filter & Search Toolbar */}
      <div
        className="glass-panel"
        style={{
          background: '#ffffff',
          border: '1.5px solid #cbd5e1',
          borderRadius: '16px',
          boxShadow: '0 2px 8px rgba(0, 0, 0, 0.04)',
          width: '100%',
          padding: isMobile ? '12px' : '16px 20px',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px',
          boxSizing: 'border-box'
        }}
      >
        {/* Row 1: Search Input (Full Width) */}
        <div style={{ position: 'relative', width: '100%' }}>
          <Search size={16} style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', color: '#64748b' }} />
          <input
            className="glass-input"
            placeholder="Search student by name, roll no, enrollment no..."
            value={matrixSearch}
            onChange={e => setMatrixSearch(e.target.value)}
            style={{
              width: '100%',
              paddingLeft: '40px',
              paddingRight: matrixSearch ? '36px' : '14px',
              height: '42px',
              fontSize: '0.88rem',
              borderRadius: '10px',
              border: '1.5px solid #cbd5e1',
              background: '#f8fafc',
              color: '#0f172a',
              outline: 'none',
              boxSizing: 'border-box'
            }}
          />
          {matrixSearch && (
            <button
              type="button"
              onClick={() => setMatrixSearch('')}
              style={{ position: 'absolute', right: '12px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#64748b', display: 'flex', alignItems: 'center' }}
            >
              <X size={16} />
            </button>
          )}
        </div>

        {/* Row 2: Filter Controls + Reset Button */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', width: '100%' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', flex: '1 1 auto' }}>
            {/* Date Range Selector */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'nowrap' }}>
              <Calendar size={14} color="#f59e0b" />
              <select
                value={matrixDateMode}
                onChange={e => setMatrixDateMode(e.target.value)}
                style={{ height: '36px', padding: '6px 12px', borderRadius: '8px', border: '1.5px solid #cbd5e1', fontSize: '0.82rem', fontWeight: '600', background: '#ffffff', color: '#1e293b', cursor: 'pointer', boxSizing: 'border-box', outline: 'none' }}
              >
                <option value="all">All Recorded Dates</option>
                <option value="month">By Month</option>
                <option value="custom">Custom Date Range</option>
                <option value="single">Single Date</option>
              </select>

              {matrixDateMode === 'month' && (
                <input
                  type="month"
                  value={matrixMonth}
                  onChange={e => setMatrixMonth(e.target.value)}
                  style={{ height: '36px', padding: '6px 12px', borderRadius: '8px', border: '1.5px solid #cbd5e1', fontSize: '0.82rem', fontWeight: '600', background: '#ffffff', color: '#1e293b', boxSizing: 'border-box', outline: 'none' }}
                />
              )}

              {matrixDateMode === 'custom' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'nowrap' }}>
                  <input
                    type="date"
                    value={matrixStartDate}
                    onChange={e => setMatrixStartDate(e.target.value)}
                    style={{ height: '36px', padding: '6px 10px', borderRadius: '8px', border: '1.5px solid #cbd5e1', fontSize: '0.82rem', fontWeight: '600', background: '#ffffff', color: '#1e293b', boxSizing: 'border-box', outline: 'none' }}
                  />
                  <span style={{ fontSize: '0.8rem', color: '#64748b' }}>to</span>
                  <input
                    type="date"
                    value={matrixEndDate}
                    onChange={e => setMatrixEndDate(e.target.value)}
                    style={{ height: '36px', padding: '6px 10px', borderRadius: '8px', border: '1.5px solid #cbd5e1', fontSize: '0.82rem', fontWeight: '600', background: '#ffffff', color: '#1e293b', boxSizing: 'border-box', outline: 'none' }}
                  />
                </div>
              )}

              {matrixDateMode === 'single' && (
                <input
                  type="date"
                  value={matrixSingleDate}
                  onChange={e => setMatrixSingleDate(e.target.value)}
                  style={{ height: '36px', padding: '6px 12px', borderRadius: '8px', border: '1.5px solid #cbd5e1', fontSize: '0.82rem', fontWeight: '600', background: '#ffffff', color: '#1e293b', boxSizing: 'border-box', outline: 'none' }}
                />
              )}
            </div>

            {/* Semester Filter */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Folder size={14} color="#f59e0b" />
              <select
                value={selectedSem || (allSemestersList[0] || '1')}
                onChange={e => {
                  setSelectedSem(e.target.value);
                  setMatrixSearch('');
                  setMatrixDivFilter('ALL');
                  setMatrixSubjectFilter('ALL');
                  setMatrixStatusFilter('ALL');
                }}
                style={{ height: '36px', padding: '6px 12px', borderRadius: '8px', border: '1.5px solid #cbd5e1', fontSize: '0.82rem', fontWeight: '700', background: '#ffffff', color: '#1e293b', cursor: 'pointer', boxSizing: 'border-box', outline: 'none' }}
              >
                {!isFacultyContext && allSemestersList.length > 1 && (
                  <option value="ALL">All Semesters</option>
                )}
                {allSemestersList.map(sem => (
                  <option key={sem} value={sem}>Semester {sem}</option>
                ))}
              </select>
            </div>

            {/* Division Filter */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Layers size={14} color="#64748b" />
              <select
                value={matrixDivFilter}
                onChange={e => setMatrixDivFilter(e.target.value)}
                style={{ height: '36px', padding: '6px 12px', borderRadius: '8px', border: '1.5px solid #cbd5e1', fontSize: '0.82rem', fontWeight: '600', background: '#ffffff', color: '#1e293b', cursor: 'pointer', boxSizing: 'border-box', outline: 'none' }}
              >
                <option value="ALL">All Divisions</option>
                {availableSemesterDivisions.map(div => (
                  <option key={div} value={div}>Division {div}</option>
                ))}
              </select>
            </div>

            {/* Subject Filter (Strictly Assigned Subjects if in Faculty Mode) */}
            {availableFilterSubjects.length > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <BookOpen size={14} color="#64748b" />
                <select
                  value={matrixSubjectFilter}
                  onChange={e => setMatrixSubjectFilter(e.target.value)}
                  style={{ height: '36px', padding: '6px 12px', borderRadius: '8px', border: '1.5px solid #cbd5e1', fontSize: '0.82rem', fontWeight: '600', background: '#ffffff', color: '#1e293b', maxWidth: '200px', cursor: 'pointer', boxSizing: 'border-box', outline: 'none' }}
                >
                  <option value="ALL">All Subjects</option>
                  {availableFilterSubjects.map(sub => (
                    <option key={sub} value={sub}>{cleanSubjectTitle(sub)}</option>
                  ))}
                </select>
              </div>
            )}

            {/* Status Filter */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Filter size={14} color="#64748b" />
              <select
                value={matrixStatusFilter}
                onChange={e => setMatrixStatusFilter(e.target.value)}
                style={{ height: '36px', padding: '6px 12px', borderRadius: '8px', border: '1.5px solid #cbd5e1', fontSize: '0.82rem', fontWeight: '600', background: '#ffffff', color: '#1e293b', cursor: 'pointer', boxSizing: 'border-box', outline: 'none' }}
              >
                <option value="ALL">All Statuses</option>
                <option value="regular">Safe (≥ 75%)</option>
                <option value="defaulter">Defaulters (&lt; 75%)</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* Card 2: KPI Metrics Summary Statistics */}
      <div
        className="glass-panel"
        style={{
          background: '#ffffff',
          border: '1.5px solid #cbd5e1',
          borderRadius: '16px',
          boxShadow: '0 2px 8px rgba(0, 0, 0, 0.04)',
          width: '100%',
          padding: isMobile ? '14px 12px' : '18px 22px',
          boxSizing: 'border-box'
        }}
      >
        <div className="matrix-kpi-grid" style={{ margin: 0 }}>
          <div className="matrix-kpi-card" style={{ background: '#ffffff', border: '1.5px solid #e2e8f0' }}>
            <div className="matrix-kpi-icon-badge blue">
              <Users size={22} color="#0284c7" />
            </div>
            <div>
              <div style={{ fontSize: '0.72rem', fontWeight: '700', color: '#64748b', textTransform: 'uppercase' }}>
                Total Students
              </div>
              <div style={{ fontSize: '1.25rem', fontWeight: '800', color: '#0f172a' }}>
                {processedMatrixStudents.length}
              </div>
            </div>
          </div>

          <div className="matrix-kpi-card" style={{ background: '#ffffff', border: '1.5px solid #e2e8f0' }}>
            <div className="matrix-kpi-icon-badge amber">
              <BookOpen size={22} color="#f59e0b" />
            </div>
            <div>
              <div style={{ fontSize: '0.72rem', fontWeight: '700', color: '#64748b', textTransform: 'uppercase' }}>
                Lectures Conducted
              </div>
              <div style={{ fontSize: '1.25rem', fontWeight: '800', color: '#0f172a' }}>
                {displayMatrixData?.columns?.length || 0}
              </div>
            </div>
          </div>

          <div className="matrix-kpi-card" style={{ background: '#ffffff', border: '1.5px solid #e2e8f0' }}>
            <div className="matrix-kpi-icon-badge emerald">
              <TrendingUp size={22} color="#10b981" />
            </div>
            <div>
              <div style={{ fontSize: '0.72rem', fontWeight: '700', color: '#64748b', textTransform: 'uppercase' }}>
                Avg Class Attendance
              </div>
              <div style={{ fontSize: '1.25rem', fontWeight: '800', color: (processedMatrixStudents.length > 0 ? Math.round(processedMatrixStudents.reduce((a, b) => a + (b.pct || 0), 0) / processedMatrixStudents.length) : 0) >= 75 ? '#10b981' : (processedMatrixStudents.length > 0 ? Math.round(processedMatrixStudents.reduce((a, b) => a + (b.pct || 0), 0) / processedMatrixStudents.length) : 0) >= 60 ? '#f59e0b' : '#ef4444' }}>
                {processedMatrixStudents.length > 0 ? Math.round(processedMatrixStudents.reduce((a, b) => a + (b.pct || 0), 0) / processedMatrixStudents.length) : 0}%
              </div>
            </div>
          </div>

          <div className="matrix-kpi-card" style={{ background: '#ffffff', border: '1.5px solid #e2e8f0' }}>
            <div className="matrix-kpi-icon-badge green">
              <CheckCircle size={22} color="#16a34a" />
            </div>
            <div>
              <div style={{ fontSize: '0.72rem', fontWeight: '700', color: '#64748b', textTransform: 'uppercase' }}>
                Safe (≥ 75%)
              </div>
              <div style={{ fontSize: '1.25rem', fontWeight: '800', color: '#16a34a' }}>
                {processedMatrixStudents.filter(s => (s.pct || 0) >= 75).length}
              </div>
            </div>
          </div>

          <div className="matrix-kpi-card" style={{ background: '#ffffff', border: '1.5px solid #e2e8f0' }}>
            <div className="matrix-kpi-icon-badge red">
              <AlertTriangle size={22} color="#ef4444" />
            </div>
            <div>
              <div style={{ fontSize: '0.72rem', fontWeight: '700', color: '#64748b', textTransform: 'uppercase' }}>
                Short Attendance (&lt; 75%)
              </div>
              <div style={{ fontSize: '1.25rem', fontWeight: '800', color: '#ef4444' }}>
                {processedMatrixStudents.filter(s => (s.pct || 0) < 75).length}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Card 3: Master Attendance Log Table */}
      <div
        className="glass-panel"
        style={{
          background: '#ffffff',
          border: '1.5px solid #cbd5e1',
          borderRadius: '16px',
          boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.05)',
          width: '100%',
          padding: isMobile ? '8px 6px' : '14px',
          boxSizing: 'border-box'
        }}
      >
        {matrixLoading ? (
          <div style={{ textAlign: 'center', padding: '60px 20px', background: '#f8fafc', borderRadius: '14px', border: '1px solid #e2e8f0' }}>
            <RefreshCw size={36} color="#f59e0b" className="spin-icon" style={{ marginBottom: '14px' }} />
            <div style={{ fontSize: '1rem', fontWeight: '700', color: '#0f172a', marginBottom: '4px' }}>
              Loading Semester {selectedSem} Attendance Sheet...
            </div>
            <div style={{ fontSize: '0.82rem', color: '#64748b' }}>
              Compiling all student records, conducted lectures, and punch-in timestamps.
            </div>
          </div>
        ) : displayedMatrixStudents.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '50px 20px', background: '#f8fafc', borderRadius: '14px', border: '1px solid #e2e8f0' }}>
            <Users size={38} color="#64748b" style={{ marginBottom: '10px', opacity: 0.5 }} />
            <div style={{ fontSize: '0.98rem', fontWeight: '700', color: '#0f172a', marginBottom: '4px' }}>
              No matching student records found
            </div>
            <div style={{ fontSize: '0.82rem', color: '#64748b', marginBottom: '12px' }}>
              Try clearing your search query or adjusting your status and division filters.
            </div>
            {matrixSearch && (
              <button
                onClick={() => setMatrixSearch('')}
                className="btn btn-secondary"
                style={{ padding: '5px 14px', fontSize: '0.8rem', background: '#f1f5f9', color: '#1e293b', border: '1px solid #cbd5e1' }}
              >
                Clear Search
              </button>
            )}
          </div>
        ) : (
          <div>
            {/* Informational Banner if no lectures conducted yet */}
            {(!matrixData?.columns || matrixData.columns.length === 0) && (
              <div style={{
                padding: '12px 16px',
                borderRadius: '10px',
                background: '#fef3c7',
                border: '1px solid #fde68a',
                color: '#92400e',
                fontSize: '0.84rem',
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                marginBottom: '12px'
              }}>
                <Clock size={18} color="#d97706" style={{ flexShrink: 0 }} />
                <div style={{ fontWeight: '500' }}>
                  No attendance sessions have been conducted yet for Semester {selectedSem}. Showing all enrolled students below. Date & Subject columns will automatically appear once lectures are conducted.
                </div>
              </div>
            )}

            {/* The Matrix Table Container (Matches Photo 2 Exactly) */}
            <div className="matrix-table-wrapper">
              <table className="matrix-table">
                <thead>
                  {/* Row 1: Roll No, Name, Sem, Div, Date Columns (spanning subjects), Summary Headers */}
                  <tr>
                    <th rowSpan={2} className="matrix-sticky-col-1" style={{ textAlign: 'center' }}>
                      Roll No
                    </th>
                    <th
                      rowSpan={2}
                      className="matrix-sticky-col-2"
                      style={{ borderRight: '1px solid #cbd5e1', boxShadow: 'none' }}
                    >
                      Student Name
                    </th>
                    {showSemCol && (
                      <th
                        rowSpan={2}
                        className="matrix-sticky-col-3"
                        style={{
                          left: '240px',
                          minWidth: '55px',
                          maxWidth: '55px',
                          width: '55px',
                          textAlign: 'center',
                          borderRight: '1px solid #cbd5e1',
                          boxShadow: 'none'
                        }}
                      >
                        Sem
                      </th>
                    )}
                    {showDivCol && (
                      <th
                        rowSpan={2}
                        className="matrix-sticky-col-3"
                        style={{
                          left: showSemCol ? '295px' : '240px',
                          minWidth: '55px',
                          maxWidth: '55px',
                          width: '55px',
                          textAlign: 'center',
                          borderRight: '2px solid #cbd5e1',
                          boxShadow: '4px 0 8px -2px rgba(0, 0, 0, 0.08)'
                        }}
                      >
                        Div
                      </th>
                    )}

                    {(displayMatrixData?.dateGroups || []).map((grp, gIdx) => (
                      <th
                        key={grp.date || gIdx}
                        colSpan={grp.sessions.length}
                        className="matrix-date-header matrix-date-boundary"
                      >
                        📅 {grp.formattedDate || grp.date}
                      </th>
                    ))}

                    <th rowSpan={2} className="matrix-summary-header-p" style={{ width: '65px', textAlign: 'center', color: '#16a34a', background: '#f1f5f9', fontWeight: '800' }}>
                      Total P
                    </th>
                    <th rowSpan={2} className="matrix-summary-header-a" style={{ width: '65px', textAlign: 'center', color: '#dc2626', background: '#f1f5f9', fontWeight: '800' }}>
                      Total A
                    </th>
                    <th rowSpan={2} className="matrix-summary-header-pct" style={{ width: '75px', textAlign: 'center', color: '#d97706', background: '#f1f5f9', fontWeight: '800' }}>
                      % Attend
                    </th>
                  </tr>

                  {/* Row 2: Subject sub-headers under each Date */}
                  <tr>
                    {(displayMatrixData?.dateGroups || []).map((grp) =>
                      grp.sessions.map((sess, sIdx) => {
                        const isDateBoundary = sIdx === grp.sessions.length - 1;
                        return (
                          <th
                            key={sess.columnKey || sIdx}
                            className={isDateBoundary ? 'matrix-date-boundary' : ''}
                            style={{
                              textAlign: 'center',
                              minWidth: '95px',
                              padding: '6px 8px'
                            }}
                            title={`${cleanSubjectTitle(sess.subject)}\nFaculty: ${sess.faculty_name}\nTime: ${sess.time}\nType: ${sess.type}`}
                          >
                            <div style={{ fontWeight: '700', fontSize: '0.78rem', color: '#1e293b', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '110px', margin: '0 auto' }}>
                              {cleanSubjectTitle(sess.subject)}
                            </div>
                            <div style={{ fontSize: '0.68rem', color: '#64748b', marginTop: '2px', fontWeight: '500' }}>
                              {sess.time || sess.type}
                            </div>
                          </th>
                        );
                      })
                    )}
                  </tr>
                </thead>

                <tbody>
                  {displayedMatrixStudents.map((st) => (
                    <tr key={st.id}>
                      {/* Col 1: Roll No (Bold Amber text, centered) */}
                      <td className="matrix-sticky-col-1" style={{ fontWeight: '800', color: '#d97706', textAlign: 'center', fontSize: '0.86rem' }}>
                        {st.roll_no || '-'}
                      </td>

                      {/* Col 2: Student Name (+ Enrollment underneath) */}
                      <td
                        className="matrix-sticky-col-2"
                        style={{ borderRight: '1px solid #cbd5e1', boxShadow: 'none' }}
                      >
                        <div style={{ fontWeight: '700', fontSize: '0.84rem', color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '200px' }}>
                          {st.name}
                        </div>
                        <div style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: '500' }}>
                          {st.enrollment_no}
                        </div>
                      </td>

                      {/* Col 3: Semester Badge (Amber pill) */}
                      {showSemCol && (
                        <td
                          className="matrix-sticky-col-3"
                          style={{
                            left: '240px',
                            minWidth: '55px',
                            maxWidth: '55px',
                            width: '55px',
                            textAlign: 'center',
                            borderRight: '1px solid #cbd5e1',
                            boxShadow: 'none'
                          }}
                        >
                          <span style={{ fontSize: '0.75rem', padding: '2px 6px', borderRadius: '6px', background: '#fef3c7', color: '#92400e', border: '1px solid #fde68a', fontWeight: '700' }}>
                            {String(st.semester || selectedSem || '1').replace(/sem(ester)?\s*/i, '')}
                          </span>
                        </td>
                      )}

                      {/* Col 4: Division Badge (Slate pill) */}
                      {showDivCol && (
                        <td
                          className="matrix-sticky-col-3"
                          style={{
                            left: showSemCol ? '295px' : '240px',
                            minWidth: '55px',
                            maxWidth: '55px',
                            width: '55px',
                            textAlign: 'center',
                            borderRight: '2px solid #cbd5e1',
                            boxShadow: '4px 0 8px -2px rgba(0, 0, 0, 0.08)'
                          }}
                        >
                          <span style={{ fontSize: '0.75rem', padding: '2px 8px', borderRadius: '6px', background: '#f1f5f9', color: '#334155', border: '1px solid #cbd5e1', fontWeight: '700' }}>
                            {st.division || 'A'}
                          </span>
                        </td>
                      )}

                      {/* Date + Subject Attendance Cells */}
                      {(displayMatrixData?.columns || []).map((col) => {
                        const cell = matrixData.attendanceMatrix?.[String(st.id)]?.[col.columnKey];
                        const status = cell?.status;
                        const isBoundary = dateBoundaryKeys.has(col.columnKey);

                        return (
                          <td
                            key={col.columnKey}
                            className={isBoundary ? 'matrix-date-boundary' : ''}
                            style={{ textAlign: 'center', padding: '6px' }}
                          >
                            {status === 'P' ? (
                              <span
                                className="matrix-badge-p"
                                onClick={() => setSelectedCellInfo({ student: st, column: col, status: 'Present', cell })}
                                title={`Present: ${st.name}\nSubject: ${col.subject}\nDate: ${col.date}\nTime: ${cell?.time || col.time}\nMethod: ${cell?.method || col.type}`}
                              >
                                P
                              </span>
                            ) : status === 'L' ? (
                              <span
                                className="matrix-badge-l"
                                onClick={() => setSelectedCellInfo({ student: st, column: col, status: 'On Leave', cell })}
                                title={`On Leave (Approved): ${st.name}\nSubject: ${col.subject}\nDate: ${col.date}${cell?.leaveType ? `\nLeave Type: ${cell.leaveType}` : ''}${cell?.leaveReason ? `\nReason: ${cell.leaveReason}` : ''}`}
                              >
                                L
                              </span>
                            ) : status === 'NA' ? (
                              <span
                                className="matrix-badge-na"
                                onClick={() => setSelectedCellInfo({ student: st, column: col, status: 'Not Applicable', cell })}
                                title={`Not Applicable: ${st.name} (Div ${st.division || 'A'})\nSession conducted for Division ${col.division || 'Other'}\nSubject: ${col.subject}\nDate: ${col.date}`}
                              >
                                NA
                              </span>
                            ) : (
                              <span
                                className="matrix-badge-a"
                                onClick={() => setSelectedCellInfo({ student: st, column: col, status: 'Absent', cell })}
                                title={`Absent: ${st.name}\nSubject: ${col.subject}\nDate: ${col.date}`}
                              >
                                A
                              </span>
                            )}
                          </td>
                        );
                      })}

                      {/* Summary Col: Present */}
                      <td className="matrix-summary-cell-p" style={{ textAlign: 'center', fontWeight: '800', color: '#16a34a' }}>
                        {st.presentCount || 0}
                      </td>

                      {/* Summary Col: Absent */}
                      <td className="matrix-summary-cell-a" style={{ textAlign: 'center', fontWeight: '800', color: '#dc2626' }}>
                        {st.absentCount || 0}
                      </td>

                      {/* Summary Col: Percentage */}
                      <td className="matrix-summary-cell-pct" style={{ textAlign: 'center' }}>
                        {st.pct !== null && st.pct !== undefined ? (
                          <span
                            style={{
                              padding: '3px 8px',
                              borderRadius: '8px',
                              fontSize: '0.78rem',
                              fontWeight: '800',
                              background: st.pct >= 75 ? '#dcfce7' : st.pct >= 60 ? '#fef3c7' : '#fee2e2',
                              color: st.pct >= 75 ? '#15803d' : st.pct >= 60 ? '#b45309' : '#dc2626',
                              border: st.pct >= 75 ? '1px solid #86efac' : st.pct >= 60 ? '1px solid #fde68a' : '1px solid #fca5a5'
                            }}
                          >
                            {st.pct}%
                          </span>
                        ) : (
                          <span
                            style={{
                              padding: '3px 8px',
                              borderRadius: '8px',
                              fontSize: '0.78rem',
                              fontWeight: '800',
                              background: '#f1f5f9',
                              color: '#64748b',
                              border: '1px solid #cbd5e1'
                            }}
                          >
                            NA
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>

                {/* Table Footer: Total Present per Subject Lecture */}
                {(displayMatrixData?.columns?.length > 0 || processedMatrixStudents.length > 0) && (
                  <tfoot>
                    <tr>
                      <td className="matrix-sticky-col-1" style={{ textAlign: 'center', fontWeight: '800', color: '#0f172a' }}>
                        Total
                      </td>
                      <td
                        className="matrix-sticky-col-2"
                        style={{
                          textAlign: 'left',
                          fontWeight: '800',
                          color: '#0f172a',
                          borderRight: '1px solid #cbd5e1',
                          boxShadow: 'none'
                        }}
                      >
                        Present per Lecture
                      </td>
                      {showSemCol && (
                        <td
                          className="matrix-sticky-col-3"
                          style={{
                            left: '240px',
                            minWidth: '55px',
                            maxWidth: '55px',
                            width: '55px',
                            textAlign: 'center',
                            fontWeight: '800',
                            color: '#64748b',
                            borderRight: '1px solid #cbd5e1',
                            boxShadow: 'none'
                          }}
                        >
                          -
                        </td>
                      )}
                      {showDivCol && (
                        <td
                          className="matrix-sticky-col-3"
                          style={{
                            left: showSemCol ? '295px' : '240px',
                            minWidth: '55px',
                            maxWidth: '55px',
                            width: '55px',
                            textAlign: 'center',
                            fontWeight: '800',
                            color: '#64748b',
                            borderRight: '2px solid #cbd5e1',
                            boxShadow: '4px 0 8px -2px rgba(0, 0, 0, 0.08)'
                          }}
                        >
                          -
                        </td>
                      )}
                      {(displayMatrixData?.columns || []).map((col) => {
                        const isBoundary = dateBoundaryKeys.has(col.columnKey);
                        let colPresentCount = 0;
                        displayedMatrixStudents.forEach(st => {
                          if (matrixData.attendanceMatrix?.[String(st.id)]?.[col.columnKey]?.status === 'P') colPresentCount++;
                        });
                        return (
                          <td
                            key={col.columnKey}
                            className={isBoundary ? 'matrix-date-boundary' : ''}
                            style={{ textAlign: 'center', fontWeight: '800', color: '#16a34a' }}
                          >
                            {colPresentCount}
                          </td>
                        );
                      })}
                      <td className="matrix-summary-cell-p" style={{ textAlign: 'center', fontWeight: '800', color: '#16a34a' }}>
                        {displayedMatrixStudents.reduce((a, b) => a + (b.presentCount || 0), 0)}
                      </td>
                      <td className="matrix-summary-cell-a" style={{ textAlign: 'center', fontWeight: '800', color: '#dc2626' }}>
                        {displayedMatrixStudents.reduce((a, b) => a + (b.absentCount || 0), 0)}
                      </td>
                      <td className="matrix-summary-cell-pct" style={{ textAlign: 'center', fontWeight: '800', color: '#d97706' }}>
                        {(() => {
                          const totalP = displayedMatrixStudents.reduce((a, b) => a + (b.presentCount || 0), 0);
                          const totalA = displayedMatrixStudents.reduce((a, b) => a + (b.absentCount || 0), 0);
                          const totalCond = totalP + totalA;
                          return totalCond > 0 ? `${Math.round((totalP / totalCond) * 100)}%` : 'NA';
                        })()}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>

            {/* Semester Pagination Bar for All Semesters Mode (matching Photo 2) */}
            {(!selectedSem || selectedSem === 'ALL') && allSemestersList.length > 1 && (
              <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginTop: '16px',
                padding: '12px 16px',
                gap: '12px'
              }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setMatrixSemPageIndex(prev => Math.max(0, prev - 1))}
                  disabled={safeSemPageIndex <= 0}
                  style={{
                    padding: '7px 16px',
                    fontSize: '0.85rem',
                    fontWeight: '700',
                    borderRadius: '10px',
                    border: '1.5px solid #cbd5e1',
                    background: safeSemPageIndex <= 0 ? '#f1f5f9' : '#ffffff',
                    color: safeSemPageIndex <= 0 ? '#94a3b8' : '#0f172a',
                    cursor: safeSemPageIndex <= 0 ? 'not-allowed' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    boxShadow: safeSemPageIndex <= 0 ? 'none' : '0 2px 4px rgba(0,0,0,0.04)'
                  }}
                >
                  ← Previous
                </button>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontSize: '0.95rem', color: '#0f172a', fontWeight: '800', padding: '0 4px' }}>
                    Page {safeSemPageIndex + 1} of {allSemestersList.length}
                  </span>
                  <span style={{
                    fontSize: '0.78rem',
                    padding: '2px 8px',
                    borderRadius: '6px',
                    background: '#fef3c7',
                    color: '#92400e',
                    border: '1px solid #fde68a',
                    fontWeight: '800'
                  }}>
                    Semester {currentActiveSemester}
                  </span>
                </div>

                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setMatrixSemPageIndex(prev => Math.min(allSemestersList.length - 1, prev + 1))}
                  disabled={safeSemPageIndex >= allSemestersList.length - 1}
                  style={{
                    padding: '7px 16px',
                    fontSize: '0.85rem',
                    fontWeight: '700',
                    borderRadius: '10px',
                    border: '1.5px solid #cbd5e1',
                    background: safeSemPageIndex >= allSemestersList.length - 1 ? '#f1f5f9' : '#ffffff',
                    color: safeSemPageIndex >= allSemestersList.length - 1 ? '#94a3b8' : '#0f172a',
                    cursor: safeSemPageIndex >= allSemestersList.length - 1 ? 'not-allowed' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    boxShadow: safeSemPageIndex >= allSemestersList.length - 1 ? 'none' : '0 2px 4px rgba(0,0,0,0.04)'
                  }}
                >
                  Next →
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Cell Details Modal Popup */}
      {selectedCellInfo && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.65)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 999999,
            padding: '16px'
          }}
          onClick={() => setSelectedCellInfo(null)}
        >
          <div
            className="glass-panel"
            style={{
              background: '#ffffff',
              color: '#1e293b',
              borderRadius: '16px',
              padding: '24px',
              maxWidth: '440px',
              width: '100%',
              boxShadow: '0 20px 40px rgba(0,0,0,0.3)',
              border: '1.5px solid #cbd5e1'
            }}
            onClick={e => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', borderBottom: '1px solid #e2e8f0', paddingBottom: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <FileText size={20} color="#f59e0b" />
                <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: '700', color: '#0f172a' }}>
                  Lecture Attendance Details
                </h3>
              </div>
              <AdminModalCloseBtn
                onClick={() => setSelectedCellInfo(null)}
                title="Close Details"
              />
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '0.88rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid #f1f5f9' }}>
                <span style={{ color: '#64748b', fontWeight: '600' }}>Student Name:</span>
                <span style={{ fontWeight: '700', color: '#0f172a' }}>{selectedCellInfo.student.name}</span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid #f1f5f9' }}>
                <span style={{ color: '#64748b', fontWeight: '600' }}>Roll No / Enrollment:</span>
                <span style={{ fontWeight: '700', color: '#0284c7' }}>
                  Roll {selectedCellInfo.student.roll_no || '-'} ({selectedCellInfo.student.enrollment_no})
                </span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid #f1f5f9' }}>
                <span style={{ color: '#64748b', fontWeight: '600' }}>Subject:</span>
                <span style={{ fontWeight: '700', color: '#0f172a' }}>{cleanSubjectTitle(selectedCellInfo.column.subject)}</span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid #f1f5f9' }}>
                <span style={{ color: '#64748b', fontWeight: '600' }}>Date & Time:</span>
                <span style={{ fontWeight: '600' }}>
                  {selectedCellInfo.column.date} ({selectedCellInfo.cell?.time || selectedCellInfo.column.time})
                </span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid #f1f5f9' }}>
                <span style={{ color: '#64748b', fontWeight: '600' }}>Faculty:</span>
                <span style={{ fontWeight: '600' }}>{selectedCellInfo.column.faculty_name}</span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid #f1f5f9' }}>
                <span style={{ color: '#64748b', fontWeight: '600' }}>Lecture Type / Mode:</span>
                <span style={{ fontWeight: '600' }}>{selectedCellInfo.column.type}</span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', alignItems: 'center', marginTop: '6px' }}>
                <span style={{ color: '#64748b', fontWeight: '600' }}>Attendance Status:</span>
                {selectedCellInfo.status === 'Present' ? (
                  <span style={{ padding: '4px 12px', borderRadius: '12px', background: '#dcfce7', color: '#15803d', fontWeight: '800', fontSize: '0.85rem' }}>
                    ✓ PRESENT
                  </span>
                ) : selectedCellInfo.status === 'On Leave' ? (
                  <span style={{ padding: '4px 12px', borderRadius: '12px', background: '#fef3c7', color: '#b45309', fontWeight: '800', fontSize: '0.85rem', border: '1px solid #fcd34d' }}>
                    ON LEAVE (Approved)
                  </span>
                ) : selectedCellInfo.status === 'Not Applicable' ? (
                  <span style={{ padding: '4px 12px', borderRadius: '12px', background: '#f1f5f9', color: '#64748b', fontWeight: '800', fontSize: '0.82rem', border: '1px solid #cbd5e1' }}>
                    — NOT APPLICABLE (Div {selectedCellInfo.column.division || 'Other'} Session)
                  </span>
                ) : (
                  <span style={{ padding: '4px 12px', borderRadius: '12px', background: '#fee2e2', color: '#b91c1c', fontWeight: '800', fontSize: '0.85rem' }}>
                    ✕ ABSENT
                  </span>
                )}
              </div>
            </div>

            <div style={{ marginTop: '18px', textAlign: 'right' }}>
              <button
                onClick={() => setSelectedCellInfo(null)}
                className="btn btn-secondary"
                style={{ padding: '6px 18px', fontSize: '0.85rem', fontWeight: '600', cursor: 'pointer' }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
