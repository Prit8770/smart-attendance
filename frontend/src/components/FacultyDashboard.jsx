import React, { useState, useEffect, useRef } from 'react';
import {
  Users, KeyRound, QrCode, BarChart3, Download, Search, CheckCircle,
  XCircle, Clock, ShieldAlert, LogOut, RefreshCw, Sun, Moon, Menu, X, Folder, Calendar,
  ClipboardList, UserCheck, UserX, Smartphone, HandIcon, GraduationCap, User, Settings, MapPin, Plus, Trash2, Edit,
  LayoutGrid, ChevronDown, FileText, Check, TrendingUp, RotateCcw, ArrowLeft, Paperclip,
  Building2, BookOpen, Layers
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import QRCode from 'qrcode';
import Swal from 'sweetalert2';
import ToastContainer from './ToastContainer';
import SearchableSemesterSelect from './SearchableSemesterSelect';
import SemesterAttendanceMatrix from './SemesterAttendanceMatrix';
import { compareSubjectSemRows, buildSubjectWiseReportRows, buildApprovedLeaveLookup, hasApprovedLeaveOnDate, mergeManualLogsIntoSessionMap, computeSessionsLeaveSummary, normalizeLeaveDate } from '../utils/leaveReportHelper';
import DeleteConfirmModal from './DeleteConfirmModal';
import SidebarCollapseButton from './SidebarCollapseButton';
import SidebarNavSearch from './SidebarNavSearch';

// Global Division Normalizer and Matcher Helpers
const normalizeDiv = (d) => String(d || '').replace(/div/gi, '').trim().toUpperCase();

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

const isDivMatch = (studentDiv, sessionDiv) => {

  const normTarget = normalizeDiv(sessionDiv);
  if (!normTarget || normTarget === 'ALL' || normTarget.includes('ALL')) return true;
  const normStudent = normalizeDiv(studentDiv);
  if (!normStudent) return false;
  return normStudent === normTarget;
};

export default function FacultyDashboard({
  user,
  token,
  onLogout,
  theme,
  toggleTheme,
  onSwitchRole,
  activeRole = 'faculty',
  canSwitchRole = false,
  onUpdateUser
}) {


  const [activeTab, setActiveTab] = useState('dashboard'); // 'dashboard', 'otp', 'reports', 'settings', 'manual'
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(() => window.innerWidth <= 900);
  const [roleMenuOpen, setRoleMenuOpen] = useState(false);
  const roleMenuRef = useRef(null);
  const profileCardRef = useRef(null);

  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (
        roleMenuRef.current &&
        !roleMenuRef.current.contains(e.target) &&
        profileCardRef.current &&
        !profileCardRef.current.contains(e.target)
      ) {
        setRoleMenuOpen(false);
      }
    };
    if (roleMenuOpen) {
      document.addEventListener('mousedown', handleOutsideClick);
    }
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
    };
  }, [roleMenuOpen]);

  useEffect(() => {
    if (!canSwitchRole) {
      setRoleMenuOpen(false);
    }
  }, [canSwitchRole]);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 900);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Stats with Instant Local Hydration on Refresh
  const [stats, setStats] = useState(() => {
    try {
      const cached = sessionStorage.getItem('cached_faculty_stats') || localStorage.getItem('cached_faculty_stats');
      if (cached) return JSON.parse(cached);
    } catch (e) { }
    return {
      totalStudents: 0,
      presentToday: 0,
      absentToday: 0,
      qrSessionsGenerated: 0,
      activeQrSession: null,
      trend: []
    };
  });
  const [statsLoading, setStatsLoading] = useState(() => {
    try {
      const cached = sessionStorage.getItem('cached_faculty_stats') || localStorage.getItem('cached_faculty_stats');
      return !cached;
    } catch (e) {
      return true;
    }
  });

  // QR & OTP State
  const [activeQrSessionDetails, setActiveQrSessionDetails] = useState(null);
  const [qrSessionTimer, setQrSessionTimer] = useState(0);
  const [tokenIndex, setTokenIndex] = useState(0);
  const [qrCodeTimer, setQrCodeTimer] = useState(15);
  const qrCanvasRef = useRef(null);
  const qrDashboardCanvasRef = useRef(null);
  const [otpRemaining, setOtpRemaining] = useState(5);
  const [activeOtpDetails, setActiveOtpDetails] = useState(null);
  const [otpCountdown, setOtpCountdown] = useState(0);
  const [otpTokenIndex, setOtpTokenIndex] = useState(0);
  const [otpRotateTimer, setOtpRotateTimer] = useState(60);
  const [qrGenerationEnabled, setQrGenerationEnabled] = useState(true);
  const [qrDailyLimit, setQrDailyLimit] = useState(5);
  const [qrCodeTime, setQrCodeTime] = useState(10);
  const [otpTimeMinutes, setOtpTimeMinutes] = useState(1);
  const [sessionTimeMinutes, setSessionTimeMinutes] = useState(2);
  const [dashModalSem, setDashModalSem] = useState('');
  const [liveFeedSemFilter, setLiveFeedSemFilter] = useState('');
  const [selectedSemFolder, setSelectedSemFolder] = useState(null);
  const [folderDivFilter, setFolderDivFilter] = useState('ALL');
  const [folderSearchName, setFolderSearchName] = useState('');
  const [folderSearchEnroll, setFolderSearchEnroll] = useState('');
  const [folderSearchDate, setFolderSearchDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [selectedSessionFolder, setSelectedSessionFolder] = useState(null);
  const [showEndSessionConfirmModal, setShowEndSessionConfirmModal] = useState(false);
  const [leaveDeleteConfirm, setLeaveDeleteConfirm] = useState({ isOpen: false, leaveId: null, studentName: '' });
  const [leaveStatusConfirm, setLeaveStatusConfirm] = useState({ isOpen: false, leaveId: null, newStatus: '', studentName: '' });

  // Floating Mobile Hamburger Toggle Setting (ON/OFF)
  const [showFloatingMobileMenu, setShowFloatingMobileMenu] = useState(() => {
    try {
      const saved = localStorage.getItem('faculty_show_floating_mobile_menu');
      if (saved !== null && saved !== 'undefined' && saved !== '') {
        return JSON.parse(saved);
      }
    } catch (e) { }
    return true;
  });

  const handleToggleFloatingMobileMenu = () => {
    setShowFloatingMobileMenu(prev => {
      const nextVal = !prev;
      try {
        localStorage.setItem('faculty_show_floating_mobile_menu', JSON.stringify(nextVal));
      } catch (e) { }
      return nextVal;
    });
  };

  // Manual Attendance state
  const [manualSessionFolder, setManualSessionFolder] = useState(null); // null | 1 | 2 | 3 | 4 | 5
  const [manualDate, setManualDate] = useState(getLocalDateStr(new Date()));
  const manualDateRef = useRef(manualDate);
  const pendingUnmarksRef = useRef([]);
  const lastSelectedSessionRef = useRef(null);
  useEffect(() => {
    manualDateRef.current = manualDate;
  }, [manualDate]);
  const [manualFolderSem, setManualFolderSem] = useState('');
  const [manualFolderDiv, setManualFolderDiv] = useState('ALL');
  const [manualDivFilter, setManualDivFilter] = useState('ALL');
  const [manualSearchName, setManualSearchName] = useState('');
  const [manualTodayLogs, setManualTodayLogs] = useState([]); // today's attendance (all)
  const [manualActionMsg, setManualActionMsg] = useState({ id: null, text: '', type: '' });
  const [manualLoading, setManualLoading] = useState(false);

  // Toastr Notification System
  const [toasts, setToasts] = useState([]);

  const showToast = (message, type = 'info', duration = 3000) => {
    const id = Date.now() + Math.random();
    setToasts(prev => [...prev, { id, message, type }]);
    setTimeout(() => {
      removeToast(id);
    }, duration);
  };

  const removeToast = (id) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  };

  // Leave Applications Management State
  const [allLeaves, setAllLeaves] = useState([]);
  const [approvedLeaves, setApprovedLeaves] = useState([]);
  const [leavesLoading, setLeavesLoading] = useState(false);

  const fetchApprovedLeaves = async () => {
    try {
      const res = await fetch('/api/leaves/approved', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setApprovedLeaves(Array.isArray(data) ? data : []);
      }
    } catch (err) {
      console.error('Error fetching approved leaves:', err);
    }
  };

  const fetchAllLeaves = async () => {
    setLeavesLoading(true);
    try {
      const res = await fetch('/api/leaves/all', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setAllLeaves(data);
      }
    } catch (err) {
      console.error('Error fetching all leaves:', err);
    } finally {
      setLeavesLoading(false);
    }
  };

  const handleUpdateLeaveStatus = (id, newStatus, studentName = 'this student') => {
    setLeaveStatusConfirm({
      isOpen: true,
      leaveId: id,
      newStatus,
      studentName: studentName || 'this student'
    });
  };

  const executeConfirmedLeaveStatus = async () => {
    const { leaveId, newStatus } = leaveStatusConfirm;
    setLeaveStatusConfirm({ isOpen: false, leaveId: null, newStatus: '', studentName: '' });
    if (!leaveId || !newStatus) return;

    try {
      const res = await fetch(`/api/leaves/${leaveId}/status`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ status: newStatus })
      });
      if (res.ok) {
        showToast(`Leave request updated to ${newStatus}`, 'success');
        fetchAllLeaves();
        fetchApprovedLeaves();
        try { window.dispatchEvent(new CustomEvent('matrix_sync_reset', { detail: { action: 'leave_status_updated', status: newStatus } })); } catch (e) { }
      } else {
        const data = await res.json();
        showToast(data.error || 'Failed to update leave status', 'error');
      }
    } catch (err) {
      console.error('Error updating leave status:', err);
      showToast('Network error while updating leave status', 'error');
    }
  };

  const formatDateDDMMYYYY = (dateStr) => {
    if (!dateStr) return '-';
    const str = String(dateStr).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
      const [yyyy, mm, dd] = str.split('-');
      return `${dd}-${mm}-${yyyy}`;
    }
    return str;
  };

  const handleDeleteLeave = (id, studentName = 'this leave application') => {
    setLeaveDeleteConfirm({
      isOpen: true,
      leaveId: id,
      studentName: studentName || 'this leave application'
    });
  };

  const executeConfirmedDeleteLeave = async () => {
    const { leaveId } = leaveDeleteConfirm;
    setLeaveDeleteConfirm({ isOpen: false, leaveId: null, studentName: '' });
    if (!leaveId) return;

    try {
      const res = await fetch(`/api/leaves/${leaveId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        showToast('Leave application record deleted successfully.', 'success');
        fetchAllLeaves();
        fetchApprovedLeaves();
        try { window.dispatchEvent(new CustomEvent('matrix_sync_reset', { detail: { action: 'leave_deleted' } })); } catch (e) { }
      } else {
        const data = await res.json();
        showToast(data.error || 'Failed to delete leave application', 'error');
      }
    } catch (err) {
      console.error('Error deleting leave:', err);
      showToast('Network error while deleting leave application', 'error');
    }
  };

  const fetchQrSettings = async () => {
    try {
      const [resSettings, resLimit, resTime, resSessTime, resOtpTime] = await Promise.all([
        fetch('/api/qr/settings', { headers: { Authorization: `Bearer ${token}` } }),
        fetch('/api/qr/limit', { headers: { Authorization: `Bearer ${token}` } }),
        fetch('/api/qr/time', { headers: { Authorization: `Bearer ${token}` } }),
        fetch('/api/qr/session-time', { headers: { Authorization: `Bearer ${token}` } }),
        fetch('/api/otp/time', { headers: { Authorization: `Bearer ${token}` } })
      ]);
      if (resSettings.ok) {
        const data = await resSettings.json();
        setQrGenerationEnabled(data.enabled);
      }
      if (resLimit.ok) {
        const data = await resLimit.json();
        setQrDailyLimit(data.limit || 5);
      }
      if (resTime && resTime.ok) {
        const data = await resTime.json();
        setQrCodeTime(data.time || 10);
      }
      if (resSessTime && resSessTime.ok) {
        const data = await resSessTime.json();
        const sessSec = data.seconds || ((data.minutes || 2) * 60);
        setSessionTimeMinutes(sessSec / 60);
      }
      if (resOtpTime && resOtpTime.ok) {
        const data = await resOtpTime.json();
        const sec = data.seconds || ((data.minutes || 1) * 60);
        setOtpTimeMinutes(sec / 60);
      }
    } catch (err) {
      console.error('Error fetching QR/OTP settings:', err);
    }
  };

  // Change Password
  const [changePasswordForm, setChangePasswordForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: ''
  });
  const [settingsMessage, setSettingsMessage] = useState({ text: '', type: '' });
  const [settingsLoading, setSettingsLoading] = useState(false);

  // Faculty Profile Update State
  const [profileForm, setProfileForm] = useState({
    name: '',
    email: '',
    mobile: ''
  });
  const [profileMessage, setProfileMessage] = useState({ text: '', type: '' });
  const [profileLoading, setProfileLoading] = useState(false);

  // Attendance live monitor & reports with instant hydration
  const [liveLogs, setLiveLogs] = useState(() => {
    try {
      const cached = sessionStorage.getItem('cached_faculty_livelogs');
      if (cached) return JSON.parse(cached);
    } catch (e) { }
    return [];
  });
  const [reportType, setReportType] = useState('subject_wise'); // 'subject_wise' | 'subject_date_wise' | 'semester_date_wise'
  const [reportSubjectFilter, setReportSubjectFilter] = useState('ALL');
  const [reportSemFilter, setReportSemFilter] = useState('1');
  const [reportDivFilter, setReportDivFilter] = useState('ALL');
  const [reportStartDate, setReportStartDate] = useState(new Date().toISOString().split('T')[0]);
  const [reportEndDate, setReportEndDate] = useState(new Date().toISOString().split('T')[0]);
  const [reportDate, setReportDate] = useState(new Date().toISOString().split('T')[0]);
  const [reportStudentId, setReportStudentId] = useState('');
  const [reportData, setReportData] = useState([]);
  const [studentsList, setStudentsList] = useState(() => {
    try {
      const cached = sessionStorage.getItem('cached_faculty_students');
      if (cached) return JSON.parse(cached);
    } catch (e) { }
    return [];
  });

  // Client-side search filters for report table
  const [filterEnrollment, setFilterEnrollment] = useState('');
  const [filterName, setFilterName] = useState('');
  const [filterSem, setFilterSem] = useState('');

  // Dashboard modal state: null | 'present' | 'absent' | 'session'
  const [dashModal, setDashModal] = useState(null);
  const [facultySessionsToday, setFacultySessionsToday] = useState(() => {
    try {
      const cached = sessionStorage.getItem('cached_faculty_sessions');
      if (cached) return JSON.parse(cached);
    } catch (e) { }
    return [];
  });
  const [facultyReportSessions, setFacultyReportSessions] = useState([]);
  const [dashModalSession, setDashModalSession] = useState('ALL');

  // Semester & Division selection before generating QR/OTP
  const [semesterModal, setSemesterModal] = useState(null); // null | 'qr' | 'otp'
  const [selectedSemester, setSelectedSemester] = useState('');
  const [selectedDivision, setSelectedDivision] = useState('');
  const [availableDivisions, setAvailableDivisions] = useState([]);

  // Date logs and Session directory tab
  const [dateLogs, setDateLogs] = useState([]);
  const [sessionFolderTab, setSessionFolderTab] = useState('present'); // 'present' | 'absent'
  const [fetchedFacultyUser, setFetchedFacultyUser] = useState(null);

  const fetchMyProfile = async () => {
    if (!token) return;
    try {
      const res = await fetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        if (data && data.user) {
          setFetchedFacultyUser(data.user);
          if (onUpdateUser) {
            onUpdateUser(data.user);
          }
          try {
            localStorage.setItem('attendance_user', JSON.stringify(data.user));
            if (data.user.id || data.user.username) {
              localStorage.setItem(`cached_faculty_${data.user.id || data.user.username}`, JSON.stringify(data.user));
            }
          } catch (e) { }
        }
      } else if (res.status === 401 || res.status === 404) {
        if (onLogout) onLogout();
      }
    } catch (err) {
      console.error('Error fetching faculty profile:', err);
    }
  };

  useEffect(() => {
    if (token) {
      fetchMyProfile();
      fetchAllLeaves();
      fetchApprovedLeaves();
      fetchQrSettings();
    }
  }, [token]);

  // Compute active user with multi-layer fallback to ensure subjects NEVER vanish on refresh
  const activeUser = (() => {
    if (fetchedFacultyUser && (fetchedFacultyUser.department || (Array.isArray(fetchedFacultyUser.subjects) && fetchedFacultyUser.subjects.length > 0))) {
      return fetchedFacultyUser;
    }

    const rawDept = user?.department || '';
    let userSubs = Array.isArray(user?.subjects) ? user.subjects : [];
    if (userSubs.length === 0 && rawDept.includes('||SUB:')) {
      try {
        const jsonStr = rawDept.split('||SUB:')[1].split('||')[0];
        const parsed = JSON.parse(jsonStr);
        if (Array.isArray(parsed)) userSubs = parsed;
      } catch (e) { }
    }
    if (userSubs.length > 0) {
      if (user?.id || user?.username) {
        try {
          localStorage.setItem(`cached_faculty_${user.id || user.username}`, JSON.stringify(user));
        } catch (e) { }
      }
      return user;
    }

    if (user?.id || user?.username) {
      try {
        const cachedStr = localStorage.getItem(`cached_faculty_${user.id || user.username}`);
        if (cachedStr) {
          const cached = JSON.parse(cachedStr);
          if (cached && (cached.department || (Array.isArray(cached.subjects) && cached.subjects.length > 0))) {
            return { ...user, ...cached };
          }
        }
      } catch (e) { }
    }

    try {
      const globalStr = localStorage.getItem('attendance_user');
      if (globalStr) {
        const gUser = JSON.parse(globalStr);
        if (gUser && (gUser.department || (Array.isArray(gUser.subjects) && gUser.subjects.length > 0))) {
          return { ...user, ...gUser };
        }
      }
    } catch (e) { }

    return user;
  })();

  // Derived QR sessions count for logged-in faculty today (accurate & cross-referenced)
  const qrSessionsRunCount = Math.max(
    typeof stats?.qrSessionsGenerated === 'number' ? stats.qrSessionsGenerated : 0,
    (facultySessionsToday || []).filter(s => s && (s.type === 'QR' || !s.type)).length
  );
  const remainingQrSessions = Math.max(0, (qrDailyLimit || 5) - qrSessionsRunCount);

  // Synchronize profile form state with active faculty user
  useEffect(() => {
    const targetUser = activeUser || user;
    if (targetUser) {
      setProfileForm({
        name: targetUser.name || '',
        email: targetUser.email || '',
        mobile: targetUser.mobile || ''
      });
    }
  }, [activeUser?.name, activeUser?.email, activeUser?.mobile, user?.name, user?.email, user?.mobile]);

  const [folderDateLoading, setFolderDateLoading] = useState(false);

  useEffect(() => {
    if (folderSearchDate && token) {
      setFolderDateLoading(true);
      fetch(`/api/attendance/reports?date=${folderSearchDate}&view=faculty`, {
        headers: { Authorization: `Bearer ${token}` }
      })
        .then(res => res.json())
        .then(data => {
          if (Array.isArray(data)) setDateLogs(data);
          else if (data.success && Array.isArray(data.report)) setDateLogs(data.report);
        })
        .catch(err => console.error(err))
        .finally(() => setFolderDateLoading(false));
    }
  }, [folderSearchDate, token]);

  // Fetch Dashboard Statistics
  const fetchStats = async () => {
    try {
      const res = await fetch('/api/attendance/stats?view=faculty', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setStats(data);
        if (data && data.qrDailyLimit) {
          setQrDailyLimit(data.qrDailyLimit);
        }
        try {
          sessionStorage.setItem('cached_faculty_stats', JSON.stringify(data));
          localStorage.setItem('cached_faculty_stats', JSON.stringify(data));
        } catch (e) { }
      }
    } catch (err) {
      console.error('Error fetching stats:', err);
    } finally {
      setStatsLoading(false);
    }
  };

  // Re-fetch dashboard stats and today's sessions whenever switching to the dashboard tab
  useEffect(() => {
    if (activeTab === 'dashboard' && token) {
      fetchStats();
      fetchTodaySessions();
      fetchActiveSessions();
    }
  }, [activeTab]);

  // Fetch active QR session & OTP
  const fetchActiveSessions = async () => {
    try {
      // 1. Fetch active QR session
      const resActiveQr = await fetch('/api/qr/active?view=faculty', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (resActiveQr.ok) {
        const activeData = await resActiveQr.json();
        if (activeData.active && activeData.session) {
          const sess = activeData.session;
          const clockOffsetMs = sess.serverNow ? (sess.serverNow - Date.now()) : 0;
          const rotInt = sess.qr_time || qrCodeTime || 10;
          const nowApprox = Date.now() + clockOffsetMs;
          const createdMs = new Date(sess.createdAt).getTime();
          const expiresMs = new Date(sess.expiresAt).getTime();
          const elapsedMs = !isNaN(createdMs) ? Math.max(0, nowApprox - createdMs) : 0;
          const totalTokens = sess.tokens?.length || 12;
          const syncIdx = Math.min(totalTokens - 1, Math.floor(elapsedMs / (rotInt * 1000)));
          const syncRotateSec = rotInt - (Math.floor(elapsedMs / 1000) % rotInt);
          const syncRemSec = !isNaN(expiresMs) ? Math.max(0, Math.ceil((expiresMs - nowApprox) / 1000)) : (activeData.secondsLeft || 0);

          setActiveQrSessionDetails(prev => {
            if (prev && prev.id === sess.id) return prev;
            return { ...sess, clockOffsetMs };
          });
          setTokenIndex(syncIdx);
          setQrCodeTimer(syncRotateSec);
          setQrSessionTimer(syncRemSec);
        } else {
          setActiveQrSessionDetails(null);
          setQrSessionTimer(0);
        }
      }

      // 2. Fetch active OTP session
      const resActiveOtp = await fetch('/api/otp/active?view=faculty', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (resActiveOtp.ok) {
        const otpData = await resActiveOtp.json();
        if (otpData.active) {
          const clockOffsetMs = otpData.serverNow ? (otpData.serverNow - Date.now()) : 0;
          const rotIntSec = otpData.otp_time || ((otpTimeMinutes || 1) * 60);
          const nowApprox = Date.now() + clockOffsetMs;
          const startMs = new Date(otpData.generatedTime || 0).getTime();
          const expiresMs = new Date(otpData.expireTime).getTime();
          const elapsedMs = !isNaN(startMs) && startMs > 0 ? Math.max(0, nowApprox - startMs) : 0;
          const tokensArr = (Array.isArray(otpData.otpTokens) && otpData.otpTokens.length > 0) ? otpData.otpTokens : [otpData.otp];
          const syncIdx = Math.min(tokensArr.length - 1, Math.floor(elapsedMs / (rotIntSec * 1000)));
          const syncRotateSec = rotIntSec - (Math.floor(elapsedMs / 1000) % rotIntSec);
          const syncRemSec = !isNaN(expiresMs) ? Math.max(0, Math.ceil((expiresMs - nowApprox) / 1000)) : (otpData.secondsLeft || 0);
          setActiveOtpDetails({
            id: otpData.id || null,
            otp: otpData.otp,
            otpTokens: tokensArr,
            otp_time: rotIntSec,
            otp_minutes: otpData.otp_minutes || Math.max(1, Math.round(rotIntSec / 60)),
            session_seconds: otpData.session_seconds || Math.round((otpData.session_minutes || sessionTimeMinutes || 2) * 60),
            session_minutes: otpData.session_minutes || sessionTimeMinutes || 2,
            generatedTime: otpData.generatedTime || null,
            expireTime: otpData.expireTime,
            clockOffsetMs,
            semester: otpData.semester || null,
            division: otpData.division || null,
            subject: otpData.subject || null
          });
          setOtpTokenIndex(syncIdx);
          setOtpRotateTimer(syncRotateSec);
          setOtpCountdown(syncRemSec);
        } else {
          setActiveOtpDetails(null);
          setOtpCountdown(0);
          setOtpTokenIndex(0);
          setOtpRotateTimer(0);
        }
      }

      // 3. Fetch OTP history/counts for limit check
      const resOtpToday = await fetch('/api/otp/today?view=faculty', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (resOtpToday.ok) {
        const todayOtpData = await resOtpToday.json();
        setOtpRemaining(todayOtpData.remaining);
      }
    } catch (err) {
      console.error('Error fetching active sessions:', err);
    }
  };

  // Fetch Live Logs (Monitor)
  const fetchLiveLogs = async () => {
    try {
      const res = await fetch('/api/attendance/monitor?view=faculty', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setLiveLogs(data);
        try { sessionStorage.setItem('cached_faculty_livelogs', JSON.stringify(data)); } catch (e) { }
      }
    } catch (err) {
      console.error('Error fetching live logs:', err);
    }
  };

  // Fetch students for report filtering
  const fetchStudents = async () => {
    try {
      const res = await fetch('/api/students', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setStudentsList(data);
        try { sessionStorage.setItem('cached_faculty_students', JSON.stringify(data)); } catch (e) { }
      }
    } catch (err) {
      console.error('Error fetching students:', err);
    }
  };

  // Fetch Report Data & Faculty-Conducted Historical Sessions
  const fetchReportData = async () => {
    let query = '';
    let sessionRangeQuery = '';
    if (reportType === 'today') {
      query = '?range=today';
    } else if (reportType === 'yesterday') {
      query = '?range=yesterday';
    } else if (reportType === 'last_week') {
      query = '?range=last_week';
    } else if (reportType === 'last_month') {
      query = '?range=last_month';
    } else if (reportType === 'monthly') {
      const d = new Date();
      const startOfMonth = getLocalDateStr(new Date(d.getFullYear(), d.getMonth(), 1));
      const todayStr = getLocalDateStr(d);
      query = `?startDate=${startOfMonth}&endDate=${todayStr}`;
      sessionRangeQuery = `startDate=${startOfMonth}&endDate=${todayStr}&`;
    } else if (reportType === 'student_wise') {
      query = `?studentId=${reportStudentId}`;
    } else if (reportType === 'subject_date_wise' || reportType === 'semester_date_wise') {
      if (reportStartDate && reportEndDate) {
        query = `?startDate=${reportStartDate}&endDate=${reportEndDate}`;
        sessionRangeQuery = `startDate=${reportStartDate}&endDate=${reportEndDate}&`;
      } else if (reportStartDate) {
        query = `?date=${reportStartDate}`;
        sessionRangeQuery = `startDate=${reportStartDate}&endDate=${reportStartDate}&`;
      }
    }

    try {
      const fullQuery = `${query}${query ? '&' : '?'}view=faculty`;
      const [repRes, qrSessRes, otpSessRes] = await Promise.all([
        fetch(`/api/attendance/reports${fullQuery}`, {
          headers: { Authorization: `Bearer ${token}` }
        }),
        fetch(`/api/qr/today?${sessionRangeQuery}allDates=true&view=faculty`, {
          headers: { Authorization: `Bearer ${token}` }
        }),
        fetch(`/api/otp/today?${sessionRangeQuery}allDates=true&view=faculty`, {
          headers: { Authorization: `Bearer ${token}` }
        })
      ]);
      if (repRes.ok) {
        const data = await repRes.json();
        setReportData(data);
      }

      let histQr = [];
      let histOtp = [];
      if (qrSessRes.ok) {
        const qData = await qrSessRes.json();
        histQr = Array.isArray(qData) ? qData : [];
      }
      if (otpSessRes.ok) {
        const oData = await otpSessRes.json();
        histOtp = Array.isArray(oData?.otps) ? oData.otps : (Array.isArray(oData) ? oData : []);
      }

      const normalizeSessionMeta = (idKey, raw) => {
        let sem = raw.semester;
        let div = raw.division;
        let subj = raw.subject;
        try {
          const cached = localStorage.getItem(idKey);
          if (cached) {
            const parsed = JSON.parse(cached);
            if (!sem) sem = parsed.semester;
            if (!div) div = parsed.division;
            if (!subj) subj = parsed.subject;
          }
        } catch (e) { }
        return { sem: sem || null, div: div || null, subj: subj || null };
      };

      const mappedQr = histQr.map(s => {
        const meta = normalizeSessionMeta(`qr_target_${s.id}`, s);
        return {
          id: `qr_${s.id}`,
          qr_session_id: s.id,
          otp_id: null,
          type: 'QR',
          date: s.date || getLocalDateStr(s.created_at),
          created_at: s.created_at,
          semester: meta.sem,
          division: meta.div,
          subject: meta.subj
        };
      });

      const mappedOtp = histOtp.map(s => {
        const meta = normalizeSessionMeta(`otp_target_${s.id}`, s);
        return {
          id: `otp_${s.id}`,
          qr_session_id: null,
          otp_id: s.id,
          type: 'OTP',
          date: s.date || getLocalDateStr(s.generated_time),
          created_at: s.generated_time || s.date,
          semester: meta.sem,
          division: meta.div,
          subject: meta.subj
        };
      });

      setFacultyReportSessions([...mappedQr, ...mappedOtp]);
    } catch (err) {
      console.error('Error fetching report data:', err);
    }
  };

  // Fetch sessions started by this faculty on target date
  // Fetch attendance for ALL students (for manual attendance tab)
  const fetchTodayAllAttendance = async (targetDate) => {
    try {
      const qDate = targetDate || manualDateRef.current || getLocalDateStr(new Date());
      const res = await fetch(`/api/attendance/reports?date=${qDate}&view=faculty`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        const incomingLogs = Array.isArray(data) ? data : (data.logs || data.reports || []);

        // Filter out server logs that match pending unmarks (optimistically set to absent)
        const now = Date.now();
        pendingUnmarksRef.current = (pendingUnmarksRef.current || []).filter(u => now - u.timestamp < 10000);

        const safeIncoming = incomingLogs.filter(sl => {
          const isPendingUnmark = (pendingUnmarksRef.current || []).some(pu => {
            const matchStudent = (sl.student_id && String(sl.student_id) === String(pu.student_id)) ||
              (sl.enrollment_no && pu.enrollment_no && String(sl.enrollment_no).trim().toLowerCase() === String(pu.enrollment_no).trim().toLowerCase());
            if (!matchStudent) return false;
            if (pu.qr_session_id && String(sl.qr_session_id) === String(pu.qr_session_id)) return true;
            if (pu.otp_id && String(sl.otp_id) === String(pu.otp_id)) return true;
            if (!pu.qr_session_id && !pu.otp_id && sl.device_id === 'Manual') return true;
            return false;
          });
          return !isPendingUnmark;
        });

        setManualTodayLogs(prev => {
          const safePrev = Array.isArray(prev) ? prev : [];

          const getLogKey = (l) => {
            const sId = String(l.student_id || l.enrollment_no || '').trim().toLowerCase();
            const qId = l.qr_session_id ? `qr_${l.qr_session_id}` : '';
            const oId = l.otp_id ? `otp_${l.otp_id}` : '';
            const dev = l.device_id || '';
            return `${sId}_${qId}_${oId}_${dev}`;
          };

          const incomingKeys = new Set(safeIncoming.map(getLogKey));

          const retainedPrev = safePrev.filter(pl => {
            if (!String(pl.id || '').startsWith('temp_')) return false;
            if (pl.date && qDate && pl.date !== qDate) return false;
            const isPendingUnmark = (pendingUnmarksRef.current || []).some(pu => {
              const matchStudent = (pl.student_id && String(pl.student_id) === String(pu.student_id)) ||
                (pl.enrollment_no && pu.enrollment_no && String(pl.enrollment_no).trim().toLowerCase() === String(pu.enrollment_no).trim().toLowerCase());
              if (!matchStudent) return false;
              if (pu.qr_session_id && String(pl.qr_session_id) === String(pu.qr_session_id)) return true;
              if (pu.otp_id && String(pl.otp_id) === String(pu.otp_id)) return true;
              if (!pu.qr_session_id && !pu.otp_id && pl.device_id === 'Manual') return true;
              return false;
            });
            if (isPendingUnmark) return false;

            const key = getLogKey(pl);
            if (incomingKeys.has(key)) return false;

            return true;
          });

          return [...safeIncoming, ...retainedPrev];
        });
      }
    } catch (err) {
      console.error('Error fetching attendance for manual tab:', err);
    }
  };

  const fetchTodaySessions = async (targetDate) => {
    try {
      const qDate = targetDate || manualDateRef.current || getLocalDateStr(new Date());
      const [qrRes, otpRes] = await Promise.all([
        fetch(`/api/qr/today?date=${qDate}&view=faculty`, { headers: { Authorization: `Bearer ${token}` } }),
        fetch(`/api/otp/today?date=${qDate}&view=faculty`, { headers: { Authorization: `Bearer ${token}` } })
      ]);

      let qrSessions = [];
      let otpSessions = [];

      if (qrRes.ok) {
        qrSessions = await qrRes.json();
      }
      if (otpRes.ok) {
        const otpData = await otpRes.json();
        otpSessions = otpData.otps || [];
      }

      const myFacIds = new Set([
        activeUser?.id,
        activeUser?.faculty_id,
        user?.id,
        user?.faculty_id,
        fetchedFacultyUser?.id,
        fetchedFacultyUser?.faculty_id
      ].map(id => String(id || '').trim()).filter(Boolean));

      const isAdmin = activeUser?.role === 'admin' || activeUser?.hasAdminAccess || user?.role === 'admin' || user?.hasAdminAccess;

      const filteredQr = (qrSessions || []).filter(s => {
        if (!s) return false;
        if (isAdmin) return true;
        const creatorId = String(s.created_by_faculty_id || s.faculty_id || '').trim();
        if (!creatorId) return false;
        if (myFacIds.size === 0) return true;
        return myFacIds.has(creatorId);
      });

      const filteredOtp = (otpSessions || []).filter(s => {
        if (!s) return false;
        if (isAdmin) return true;
        const creatorId = String(s.generated_by || s.created_by_faculty_id || s.faculty_id || '').trim();
        if (!creatorId) return false;
        if (myFacIds.size === 0) return true;
        return myFacIds.has(creatorId);
      });

      const formattedQr = filteredQr.map((s) => {
        let sem = s.semester;
        let div = s.division;
        let subj = s.subject;
        try {
          const cached = localStorage.getItem(`qr_target_${s.id}`);
          if (cached) {
            const parsed = JSON.parse(cached);
            if (!sem) sem = parsed.semester;
            if (!div) div = parsed.division;
            if (!subj) subj = parsed.subject;
          }
        } catch (e) { }
        return {
          id: `qr_${s.id}`,
          qr_session_id: s.id,
          otp_id: null,
          type: 'QR',
          created_at: s.created_at,
          semester: sem || null,
          division: div || null,
          subject: subj || null
        };
      });

      const formattedOtp = filteredOtp.map((s) => {
        let sem = s.semester;
        let div = s.division;
        let subj = s.subject;
        try {
          const cached = localStorage.getItem(`otp_target_${s.id}`);
          if (cached) {
            const parsed = JSON.parse(cached);
            if (!sem) sem = parsed.semester;
            if (!div) div = parsed.division;
            if (!subj) subj = parsed.subject;
          }
        } catch (e) { }
        return {
          id: `otp_${s.id}`,
          qr_session_id: null,
          otp_id: s.id,
          type: 'OTP',
          created_at: s.generated_time || s.date,
          semester: sem || null,
          division: div || null,
          subject: subj || null
        };
      });

      const combined = [...formattedQr, ...formattedOtp].sort((a, b) =>
        new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
      );

      const finalSessions = combined.map((sess, idx) => {
        const divText = sess.division && String(sess.division).trim().toUpperCase() !== 'ALL'
          ? `Div ${sess.division}`
          : 'All Div';
        const semText = sess.semester ? `Sem ${sess.semester} ${divText}` : 'Sem ?';
        return {
          ...sess,
          sessionNumber: idx + 1,
          displayText: `Session ${idx + 1}`
        };
      });

      setFacultySessionsToday(finalSessions);
      try { sessionStorage.setItem('cached_faculty_sessions', JSON.stringify(finalSessions)); } catch (e) { }
    } catch (err) {
      console.error('Error fetching sessions:', err);
    }
  };

  const [directoryReloading, setDirectoryReloading] = useState(false);

  const handleReloadDirectory = async () => {
    setDirectoryReloading(true);
    try {
      await Promise.all([
        fetchLiveLogs(),
        fetchTodaySessions(manualDate),
        fetchTodayAllAttendance(manualDate),
        fetchApprovedLeaves()
      ]);
    } catch (err) {
      console.error('Error reloading directory:', err);
    } finally {
      setDirectoryReloading(false);
    }
  };

  // Trigger data refetch when manualDate changes
  useEffect(() => {
    if (manualDate) {
      setManualSessionFolder(null);
      fetchTodaySessions(manualDate);
      fetchTodayAllAttendance(manualDate);
      fetchApprovedLeaves();
    }
  }, [manualDate]);

  // Run on mount
  useEffect(() => {
    fetchStats();
    fetchActiveSessions();
    fetchLiveLogs();
    fetchStudents();
    fetchQrSettings();
    fetchTodayAllAttendance();
    fetchTodaySessions();
  }, []);

  useEffect(() => {
    if (dashModal) {
      fetchStudents();
      fetchTodaySessions();
      fetchLiveLogs();
    }
  }, [dashModal]);


  // Mark student Present manually for a specific session (Instant 0ms Optimistic Update)
  const handleManualMark = async (student, session) => {
    setManualActionMsg({ id: null, text: '', type: '' });

    // Clear any pending unmarks for this student
    pendingUnmarksRef.current = (pendingUnmarksRef.current || []).filter(u => {
      const matchStudent = (u.student_id && String(u.student_id) === String(student.id)) ||
        (u.enrollment_no && student.enrollment_no && String(u.enrollment_no).trim().toLowerCase() === String(student.enrollment_no).trim().toLowerCase());
      return !matchStudent;
    });

    const tempId = `temp_${Date.now()}_${student.id}`;
    const optimisticRecord = {
      id: tempId,
      student_id: student.id,
      enrollment_no: student.enrollment_no,
      roll_no: student.roll_no,
      name: student.name,
      status: 'Success',
      device_id: 'Manual',
      qr_session_id: session?.qr_session_id || null,
      otp_id: session?.otp_id || null,
      date: manualDate || getLocalDateStr(new Date()),
      time: new Date().toLocaleTimeString('en-US', { hour12: false })
    };

    // Instant local state update (0ms UI latency)
    setManualTodayLogs(prev => {
      const safePrev = Array.isArray(prev) ? prev : [];
      return [...safePrev, optimisticRecord];
    });

    try {
      const payload = {
        student_id: student.id,
        date: manualDate || getLocalDateStr(new Date())
      };
      if (session?.qr_session_id) payload.qr_session_id = session.qr_session_id;
      if (session?.otp_id) payload.otp_id = session.otp_id;

      const res = await fetch('/api/attendance/manual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (res.ok) {
        fetchTodayAllAttendance(manualDateRef.current);
        fetchStats();
      } else {
        setManualTodayLogs(prev => (Array.isArray(prev) ? prev : []).filter(l => l.id !== tempId));
        setManualActionMsg({ id: student.id, text: data.error || 'Failed', type: 'error' });
      }
    } catch (err) {
      setManualTodayLogs(prev => (Array.isArray(prev) ? prev : []).filter(l => l.id !== tempId));
      setManualActionMsg({ id: student.id, text: 'Network error', type: 'error' });
    }
  };

  // Undo manual attendance (Mark Absent) for a specific session (Instant 0ms Optimistic Update)
  const handleManualUnmark = async (student, session) => {
    setManualActionMsg({ id: null, text: '', type: '' });

    const pendingUnmarkObj = {
      student_id: student.id,
      enrollment_no: student.enrollment_no,
      qr_session_id: session?.qr_session_id || null,
      otp_id: session?.otp_id || null,
      timestamp: Date.now()
    };
    pendingUnmarksRef.current.push(pendingUnmarkObj);

    let removedLogs = [];
    setManualTodayLogs(prev => {
      const safePrev = Array.isArray(prev) ? prev : [];
      removedLogs = safePrev.filter(l => {
        const matchStudent = (l.student_id && String(l.student_id) === String(student.id)) ||
          (l.enrollment_no && String(l.enrollment_no).trim().toLowerCase() === String(student.enrollment_no || '').trim().toLowerCase());
        if (!matchStudent) return false;
        if (session?.qr_session_id && String(l.qr_session_id) === String(session?.qr_session_id)) return true;
        if (session?.otp_id && String(l.otp_id) === String(session?.otp_id)) return true;
        if (!session?.qr_session_id && !session?.otp_id && l.device_id === 'Manual') return true;
        return false;
      });

      return safePrev.filter(l => !removedLogs.includes(l));
    });

    try {
      const payload = {
        student_id: student.id,
        date: manualDate || getLocalDateStr(new Date())
      };
      if (session?.qr_session_id) payload.qr_session_id = session.qr_session_id;
      if (session?.otp_id) payload.otp_id = session.otp_id;

      const res = await fetch('/api/attendance/manual/undo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (res.ok) {
        fetchTodayAllAttendance(manualDateRef.current);
        fetchStats();
      } else {
        pendingUnmarksRef.current = pendingUnmarksRef.current.filter(u => u !== pendingUnmarkObj);
        setManualTodayLogs(prev => [...(Array.isArray(prev) ? prev : []), ...removedLogs]);
        setManualActionMsg({ id: student.id, text: data.error || 'Failed to undo', type: 'error' });
      }
    } catch (err) {
      pendingUnmarksRef.current = pendingUnmarksRef.current.filter(u => u !== pendingUnmarkObj);
      setManualTodayLogs(prev => [...(Array.isArray(prev) ? prev : []), ...removedLogs]);
      setManualActionMsg({ id: student.id, text: 'Network error', type: 'error' });
    }
  };

  // Smart Auto-Polling for Live Sessions, Profile & Stats (Fallback sync)
  useEffect(() => {
    const isSessionActive = activeQrSessionDetails !== null || activeOtpDetails !== null;
    if (!isSessionActive && activeTab === 'attendance_logs') {
      return;
    }
    const intervalTime = (isSessionActive || activeTab === 'manual') ? 2500 : 30000;

    const interval = setInterval(() => {
      fetchMyProfile();
      fetchTodaySessions(manualDateRef.current);
      fetchStats();
      fetchQrSettings();
      if (isSessionActive || activeTab === 'manual') {
        fetchLiveLogs();
        fetchTodayAllAttendance(manualDateRef.current);
      }
    }, intervalTime);

    return () => clearInterval(interval);
  }, [activeQrSessionDetails, activeOtpDetails, activeTab]);

  // Reset folder navigation when switching active tab so returning to Manual tab shows main root directory
  useEffect(() => {
    setManualSessionFolder(null);
    setManualDivFilter('ALL');
    setManualSearchName('');
    if (activeTab === 'manual' && token) {
      fetchApprovedLeaves();
    }
  }, [activeTab]);

  // Instant Cross-Panel BroadcastChannel, Server-Sent Events (SSE) & Custom Event Sync
  useEffect(() => {
    let refreshTimer = null;
    const clearPromoteLocalCaches = () => {
      setManualSessionFolder(null);
      setManualTodayLogs([]);
      setFacultySessionsToday([]);
      setLiveLogs([]);
      setDateLogs([]);
      setReportData([]);
      try {
        sessionStorage.removeItem('cached_faculty_livelogs');
        sessionStorage.removeItem('cached_faculty_sessions');
        sessionStorage.removeItem('cached_faculty_students');
        sessionStorage.removeItem('cached_faculty_stats');
        localStorage.removeItem('cached_faculty_stats');
        Object.keys(localStorage).forEach(k => {
          if (k.startsWith('qr_target_') || k.startsWith('otp_target_')) {
            localStorage.removeItem(k);
          }
        });
      } catch (e) { }
    };

    const debouncedRefreshAll = (eventOrPayload) => {
      const payload = eventOrPayload?.detail || eventOrPayload;
      if (payload?.action === 'promote') {
        clearPromoteLocalCaches();
      }
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        fetchStudents();
        fetchStats();
        fetchLiveLogs();
        fetchTodaySessions(manualDateRef.current);
        fetchTodayAllAttendance(manualDateRef.current);
        fetchApprovedLeaves();
        fetchAllLeaves();
      }, 400);
    };

    window.addEventListener('app_data_changed', debouncedRefreshAll);

    const onWindowFocus = () => {
      debouncedRefreshAll();
    };
    window.addEventListener('focus', onWindowFocus);

    // 1. Same-Browser 0ms Instant BroadcastChannel Sync
    let bc = null;
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      try {
        bc = new BroadcastChannel('attendance_system_sync');
        bc.onmessage = (msg) => {
          if (msg && msg.data && (msg.data.type === 'DATA_CHANGED' || msg.data.type === 'FACULTY_CHANGED')) {
            debouncedRefreshAll(msg.data);
          }
        };
      } catch (e) { }
    }

    // 2. Cross-Device / Cross-Browser Real-Time Server-Sent Events (SSE)
    let eventSource = null;
    if (typeof window !== 'undefined' && 'EventSource' in window) {
      try {
        eventSource = new EventSource('/api/sync/events');
        eventSource.onmessage = (e) => {
          try {
            const data = JSON.parse(e.data);
            if (data && (data.type === 'DATA_CHANGED' || data.type === 'FACULTY_CHANGED')) {
              try { window.dispatchEvent(new CustomEvent('matrix_sync_reset', { detail: data })); } catch (err2) { }
              debouncedRefreshAll(data);
            }
          } catch (err) { }
        };
      } catch (e) { }
    }

    return () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      window.removeEventListener('app_data_changed', debouncedRefreshAll);
      window.removeEventListener('focus', onWindowFocus);
      if (bc) try { bc.close(); } catch (e) { }
      if (eventSource) try { eventSource.close(); } catch (e) { }
    };
  }, []);

  const handleEndCurrentQrSession = () => {
    setShowEndSessionConfirmModal(true);
  };

  const executeEndCurrentQrSession = async () => {
    setShowEndSessionConfirmModal(false);
    try {
      await Promise.all([
        fetch('/api/qr/end', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` }
        }),
        fetch('/api/otp/end', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` }
        })
      ]);
    } catch (e) { }
    setActiveQrSessionDetails(null);
    setActiveOtpDetails(null);
    setQrSessionTimer(0);
    setOtpCountdown(0);
    showToast('The live attendance session has been ended successfully.', 'success');
    fetchStats();
    fetchTodaySessions();
  };

  // Timers for QR and OTP (wall-clock synced with server createdAt so rotating QR matches backend strictly)
  useEffect(() => {
    if (!activeQrSessionDetails) return;

    const syncQrTimers = () => {
      const ROTATE_INTERVAL = activeQrSessionDetails?.qr_time || qrCodeTime || 10;
      const totalTokens = activeQrSessionDetails?.tokens?.length || 12;
      const clockOffsetMs = activeQrSessionDetails?.clockOffsetMs || 0;
      const approxNow = Date.now() + clockOffsetMs;
      const createdMs = new Date(activeQrSessionDetails.createdAt).getTime();
      const expiresMs = new Date(activeQrSessionDetails.expiresAt).getTime();

      if (isNaN(createdMs) || isNaN(expiresMs)) return;

      if (approxNow >= expiresMs) {
        setActiveQrSessionDetails(null);
        setQrSessionTimer(0);
        setQrCodeTimer(0);
        fetchStats();
        return;
      }

      const elapsedMs = Math.max(0, approxNow - createdMs);
      const idx = Math.min(totalTokens - 1, Math.floor(elapsedMs / (ROTATE_INTERVAL * 1000)));
      const nextRotateSec = ROTATE_INTERVAL - (Math.floor(elapsedMs / 1000) % ROTATE_INTERVAL);
      const nextSessionSec = Math.max(0, Math.ceil((expiresMs - approxNow) / 1000));

      setTokenIndex(prev => (prev === idx ? prev : idx));
      setQrCodeTimer(prev => (prev === nextRotateSec ? prev : nextRotateSec));
      setQrSessionTimer(prev => (prev === nextSessionSec ? prev : nextSessionSec));
    };

    syncQrTimers();
    const qrTimerInterval = setInterval(syncQrTimers, 250);
    return () => clearInterval(qrTimerInterval);
  }, [activeQrSessionDetails, qrCodeTime]);

  useEffect(() => {
    if (!activeOtpDetails) return;

    const syncOtpTimer = () => {
      const ROTATE_INTERVAL = activeOtpDetails?.otp_time || ((otpTimeMinutes || 1) * 60);
      const tokensArr = (Array.isArray(activeOtpDetails?.otpTokens) && activeOtpDetails.otpTokens.length > 0)
        ? activeOtpDetails.otpTokens
        : [activeOtpDetails?.otp];
      const totalTokens = tokensArr.length || 1;
      const clockOffsetMs = activeOtpDetails?.clockOffsetMs || 0;
      const approxNow = Date.now() + clockOffsetMs;
      const startMs = new Date(activeOtpDetails.generatedTime || 0).getTime();
      const expiresMs = new Date(activeOtpDetails.expireTime).getTime();

      if (isNaN(expiresMs)) return;

      if (approxNow >= expiresMs) {
        setActiveOtpDetails(null);
        setOtpCountdown(0);
        setOtpRotateTimer(0);
        setOtpTokenIndex(0);
        fetchStats();
        return;
      }

      const elapsedMs = !isNaN(startMs) && startMs > 0 ? Math.max(0, approxNow - startMs) : 0;
      const nextIdx = Math.min(totalTokens - 1, Math.floor(elapsedMs / (ROTATE_INTERVAL * 1000)));
      const nextRotateSec = ROTATE_INTERVAL - (Math.floor(elapsedMs / 1000) % ROTATE_INTERVAL);
      const nextRemSec = Math.max(0, Math.ceil((expiresMs - approxNow) / 1000));

      setOtpTokenIndex(prev => (prev === nextIdx ? prev : nextIdx));
      setOtpRotateTimer(prev => (prev === nextRotateSec ? prev : nextRotateSec));
      setOtpCountdown(prev => (prev === nextRemSec ? prev : nextRemSec));
    };

    syncOtpTimer();
    const otpTimerInterval = setInterval(syncOtpTimer, 250);
    return () => clearInterval(otpTimerInterval);
  }, [activeOtpDetails, otpTimeMinutes]);

  // QR Code Rendering Effect - activeTab aur dashModal bhi dependency mein hain
  // Taaki jab user tab switch karke wapas aaye, QR turant render ho
  const renderQrToCanvas = (canvasEl) => {
    if (!canvasEl || !activeQrSessionDetails) return;
    const currentToken = activeQrSessionDetails.tokens[tokenIndex];
    if (!currentToken) return;
    const qrData = `${activeQrSessionDetails.id},${tokenIndex},${currentToken}`;
    QRCode.toCanvas(canvasEl, qrData, {
      width: 300,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' }
    }, (err) => {
      if (err) console.error('Error generating QR on canvas:', err);
    });
  };

  useEffect(() => {
    if (!activeQrSessionDetails) return;
    const renderAll = () => {
      const canvases = document.querySelectorAll('canvas.faculty-qr-canvas');
      canvases.forEach(c => renderQrToCanvas(c));
      if (qrCanvasRef.current) renderQrToCanvas(qrCanvasRef.current);
      if (qrDashboardCanvasRef.current) renderQrToCanvas(qrDashboardCanvasRef.current);
    };

    renderAll();
    const frame = requestAnimationFrame(renderAll);
    const timer = setTimeout(renderAll, 120);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [activeQrSessionDetails, tokenIndex, activeTab, dashModal]);

  const [selectedSubject, setSelectedSubject] = useState('');
  const [selectedSubjectKey, setSelectedSubjectKey] = useState('');

  // All teaching subjects assigned to this faculty
  const allFacultySubjects = (() => {
    const subMap = new Map();
    const addSubs = (arr) => {
      if (!Array.isArray(arr)) return;
      arr.forEach(s => {
        if (!s) return;
        const name = String(s.subjectName || s.name || s.subject_name || s.subject || '').trim();
        const short = String(s.shortName || s.short_name || s.shortCode || s.short_code || s.short || '').trim();
        const code = String(s.code || s.subjectCode || s.subject_code || '').trim();
        const sem = String(s.semester || '1').replace(/\D/g, '') || '1';
        const type = String(s.type || s.subjectType || s.subject_type || 'Theory').trim();

        if (!name && !short && !code) return;
        const key = code ? `code_${code.toLowerCase()}_sem_${sem}_type_${type.toLowerCase()}` : `name_${name.toLowerCase()}_sem_${sem}_type_${type.toLowerCase()}`;

        const existing = subMap.get(key) || {};
        subMap.set(key, {
          ...existing,
          ...s,
          subjectName: name || existing.subjectName || '',
          shortName: short || existing.shortName || '',
          code: code || existing.code || '',
          subjectCode: code || existing.subjectCode || '',
          semester: sem,
          type: type || existing.type || 'Theory'
        });
      });
    };

    addSubs(fetchedFacultyUser?.subjects);
    addSubs(activeUser?.subjects);
    addSubs(user?.subjects);

    const rawDept = activeUser?.department || user?.department || fetchedFacultyUser?.department || '';
    if (rawDept.includes('||SUB:')) {
      try {
        const jsonStr = rawDept.split('||SUB:')[1].split('||')[0];
        const parsed = JSON.parse(jsonStr);
        if (Array.isArray(parsed)) addSubs(parsed);
      } catch (e) { }
    }

    return Array.from(subMap.values());
  })();

  // Extract unique semester numbers assigned to this faculty member directly from assigned subjects
  const assignedSemestersKey = (() => {
    const semSet = new Set();
    (allFacultySubjects || []).forEach(s => {
      if (s) {
        const semNum = String(s.semester || '1').replace(/\D/g, '').trim();
        if (semNum) semSet.add(semNum);
      }
    });

    [fetchedFacultyUser?.subjects, activeUser?.subjects, user?.subjects].forEach(arr => {
      if (Array.isArray(arr)) {
        arr.forEach(s => {
          if (s) {
            const semNum = String(s.semester || '1').replace(/\D/g, '').trim();
            if (semNum) semSet.add(semNum);
          }
        });
      }
    });

    // Fallback: extract semesters from today's/past sessions or logs conducted by this faculty
    if (semSet.size === 0) {
      (facultySessionsToday || []).forEach(sess => {
        if (sess && sess.semester) {
          const num = String(sess.semester).replace(/\D/g, '').trim();
          if (num) semSet.add(num);
        }
      });
      (liveLogs || []).forEach(log => {
        if (log && log.semester) {
          const num = String(log.semester).replace(/\D/g, '').trim();
          if (num) semSet.add(num);
        }
      });
    }

    // Ultimate fallback if faculty has subjects but none had a semester
    if (semSet.size === 0 && allFacultySubjects.length > 0) {
      semSet.add('1');
    }

    return Array.from(semSet).sort((a, b) => Number(a) - Number(b)).join(',');
  })();

  const assignedSemesters = React.useMemo(() => {
    return assignedSemestersKey ? assignedSemestersKey.split(',') : [];
  }, [assignedSemestersKey]);

  // Synchronized faculty assigned semesters
  const facultyAssignedSemesters = assignedSemesters;

  // Keep report semester dropdown synced to this faculty's assigned semesters
  useEffect(() => {
    if (facultyAssignedSemesters.length > 0) {
      const curSem = String(reportSemFilter || '').replace(/\D/g, '').trim();
      if (!facultyAssignedSemesters.includes(curSem)) {
        setReportSemFilter(facultyAssignedSemesters[0]);
      }
    }
  }, [assignedSemestersKey]);

  // Merge today's sessions and all-date report sessions started by this faculty
  const combinedFacultySessions = React.useMemo(() => {
    const sessById = new Map();
    [...(facultyReportSessions || []), ...(facultySessionsToday || [])].forEach(sess => {
      if (!sess) return;
      const key = sess.qr_session_id
        ? `qr_${sess.qr_session_id}`
        : (sess.otp_id ? `otp_${sess.otp_id}` : String(sess.id || ''));
      if (!key) return;
      const prev = sessById.get(key) || {};
      sessById.set(key, {
        ...prev,
        ...sess,
        semester: sess.semester || prev.semester || null,
        division: sess.division || prev.division || null,
        subject: sess.subject || prev.subject || null,
        date: sess.date || prev.date || getLocalDateStr(sess.created_at || prev.created_at)
      });
    });
    return Array.from(sessById.values());
  }, [facultyReportSessions, facultySessionsToday]);

  // Semesters shown in Start QR/OTP Session modal: must BOTH have enrolled students AND at least one subject assigned to this faculty
  const sessionEligibleSemesters = React.useMemo(() => {
    const studentSemSet = new Set(
      (studentsList || [])
        .map(st => String(st?.semester || st?.sem || '').replace(/\D/g, '').trim())
        .filter(Boolean)
    );
    const subjectSemSet = new Set(
      (allFacultySubjects || [])
        .filter(s => {
          if (!s) return false;
          const sName = String(s.subjectName || s.name || s.subject_name || s.subject || '').trim();
          const sShort = String(s.shortName || s.short_name || s.shortCode || s.short || '').trim();
          const sCode = String(s.code || s.subjectCode || s.subject_code || '').trim();
          return Boolean(
            (sName && sName !== '-' && sName !== '--') ||
            (sShort && sShort !== '-' && sShort !== '--') ||
            (sCode && sCode !== '-' && sCode !== '--')
          );
        })
        .map(s => String(s.semester || '1').replace(/\D/g, '').trim())
        .filter(Boolean)
    );
    return Array.from(subjectSemSet)
      .filter(sem => studentSemSet.has(sem))
      .sort((a, b) => Number(a) - Number(b));
  }, [studentsList, allFacultySubjects]);

  // Filter teaching subjects for the currently selected semester
  const availableSubjectsForSem = (() => {
    if (!selectedSemester) return [];
    return (allFacultySubjects || []).filter(s => {
      if (!s) return false;
      const sName = String(s.subjectName || s.name || s.subject_name || s.subject || '').trim();
      const sShort = String(s.shortName || s.short_name || s.shortCode || s.short || '').trim();
      const sCode = String(s.code || s.subjectCode || s.subject_code || '').trim();
      const hasAnyValidName = Boolean(
        (sName && sName !== '-' && sName !== '--') ||
        (sShort && sShort !== '-' && sShort !== '--') ||
        (sCode && sCode !== '-' && sCode !== '--')
      );
      const semNum = String(s.semester || '').replace(/\D/g, '');
      const targetSem = String(selectedSemester).replace(/\D/g, '');
      return hasAnyValidName && semNum === targetSem;
    });
  })();

  const uniqueSubjectList = (() => {
    const list = [];
    const seen = new Set();
    (allFacultySubjects || []).forEach(s => {
      const name = (s.subjectName || s.name || '').trim();
      if (name && !seen.has(name.toLowerCase())) {
        seen.add(name.toLowerCase());
        list.push({
          name,
          code: s.code || s.subjectCode || s.shortName || '',
          semester: s.semester || '1',
          facultyName: s.facultyName || activeUser?.name || ''
        });
      }
    });
    return list;
  })();

  const combinedApprovedLeaves = [
    ...(approvedLeaves || []),
    ...((allLeaves || []).filter(l => String(l?.status || '').trim().toLowerCase() === 'approved'))
  ];
  const approvedLeaveLookup = buildApprovedLeaveLookup(combinedApprovedLeaves);

  const subjectReportData = buildSubjectWiseReportRows({
    students: studentsList,
    subjects: allFacultySubjects,
    sessionHistory: facultySessionsToday,
    logs: [...(reportData || []), ...(dateLogs || []), ...(manualTodayLogs || []), ...(liveLogs || [])],
    selectedSubject: reportSubjectFilter,
    approvedLeaves: combinedApprovedLeaves
  });

  const subjectDateWiseMatrixData = (() => {
    const targetSubName = (reportSubjectFilter && reportSubjectFilter !== 'ALL') ? reportSubjectFilter.trim().toLowerCase() : null;
    const targetSem = null; // Include all semesters' subjects in Subject Attendance with Dates
    const targetDiv = reportDivFilter && reportDivFilter !== 'ALL' ? String(reportDivFilter).trim().toUpperCase() : null;

    const filteredStudents = (studentsList || []).filter(std => {
      if (targetSem) {
        const stdSem = String(std.semester || std.sem || '1').replace(/\D/g, '').trim();
        if (stdSem !== targetSem) return false;
      }
      if (targetDiv) {
        const stdDiv = String(std.division || std.div || '').trim().toUpperCase();
        if (stdDiv !== targetDiv) return false;
      }
      return true;
    });

    let dates = [];
    const start = reportStartDate ? new Date(reportStartDate) : new Date();
    const end = reportEndDate ? new Date(reportEndDate) : new Date();

    if (!isNaN(start.getTime()) && !isNaN(end.getTime()) && start <= end) {
      const cur = new Date(start);
      while (cur <= end) {
        dates.push(cur.toISOString().split('T')[0]);
        cur.setDate(cur.getDate() + 1);
        if (dates.length >= 60) break;
      }
    } else {
      dates.push(new Date().toISOString().split('T')[0]);
    }

    const normDateStr = (raw) => {
      if (!raw) return '';
      let s = String(raw);
      if (s.includes('T')) s = s.split('T')[0];
      return s.trim();
    };

    const cleanSubTitle = (sub) => {
      if (!sub) return 'Subject';
      let s = String(sub).trim();
      s = s.replace(/\s*[\(\[][^()\[\]]*[\)\]]/g, '').trim();
      s = s.replace(/\s*[\(\[][^()\[\]]*[\)\]]/g, '').trim();
      s = s.replace(/\s*\(\s*\)/g, '').replace(/\s*\[\s*\]/g, '').trim();
      return s || String(sub).trim() || 'Subject';
    };

    const allSystemLogs = [...(dateLogs || []), ...(reportData || []), ...(liveLogs || []), ...(manualTodayLogs || [])];

    // Build unique sessions list from conducted sessions + reports logs
    const sessionMap = new Map();

    (facultySessionsToday || []).forEach(sess => {
      if (!sess) return;
      const sDate = normDateStr(sess.date || sess.created_at);
      const qId = sess.qr_session_id || (String(sess.id).startsWith('qr_') ? String(sess.id).replace('qr_', '') : null);
      const oId = sess.otp_id || (String(sess.id).startsWith('otp_') ? String(sess.id).replace('otp_', '') : null);
      const sId = qId ? `qr_${qId}` : (oId ? `otp_${oId}` : (sess.id || `sess_${sDate}_${sessionMap.size}`));

      if (!sessionMap.has(sId)) {
        sessionMap.set(sId, {
          id: sId,
          qr_session_id: qId ? String(qId) : null,
          otp_id: oId ? String(oId) : null,
          date: sDate,
          created_at: sess.created_at || (sess.date ? `${sess.date}T${sess.time || '00:00:00'}` : null),
          semester: sess.semester,
          division: sess.division || 'ALL',
          subject: sess.subject,
          time: sess.time
        });
      }
    });

    const subjectManualLogs = [];
    allSystemLogs.forEach(l => {
      if (!l) return;
      const sDate = normDateStr(l.date || l.created_at);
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
            created_at: l.created_at || (l.date && l.time ? `${l.date}T${l.time}` : null) || sDate,
            semester: l.semester || l.session_semester,
            division: l.division || l.session_division || 'ALL',
            subject: l.subject,
            time: l.time,
            logIds: new Set(l.id ? [String(l.id)] : [])
          });
        } else {
          const existing = sessionMap.get(sId);
          if ((!existing.subject || existing.subject === 'Subject') && l.subject) {
            existing.subject = l.subject;
          }
          if ((!existing.division || existing.division === 'ALL') && (l.division || l.session_division)) {
            existing.division = l.division || l.session_division;
          }
          if (!existing.semester && (l.semester || l.session_semester)) {
            existing.semester = l.semester || l.session_semester;
          }
          if (!existing.created_at && (l.created_at || l.time)) {
            existing.created_at = l.created_at || `${sDate}T${l.time}`;
          }
          if (l.id) {
            if (!existing.logIds) existing.logIds = new Set();
            existing.logIds.add(String(l.id));
          }
        }
      } else if (l.device_id === 'Manual') {
        subjectManualLogs.push(l);
      }
    });
    mergeManualLogsIntoSessionMap(sessionMap, subjectManualLogs, cleanSubTitle, normDateStr);

    const activeSessions = Array.from(sessionMap.values()).filter(sess => {
      if (!sess) return false;
      if (!dates.includes(sess.date)) return false;
      if (targetSem) {
        const sSem = String(sess.semester || '').replace(/\D/g, '').trim();
        if (sSem && sSem !== targetSem) return false;
      }
      if (targetDiv) {
        const sDiv = String(sess.division || 'ALL').trim().toUpperCase();
        if (sDiv !== 'ALL' && sDiv !== targetDiv) return false;
      }
      if (targetSubName) {
        const sClean = cleanSubTitle(sess.subject).toLowerCase();
        if (sClean !== targetSubName && !sClean.includes(targetSubName) && !targetSubName.includes(sClean)) return false;
      }
      return true;
    });

    activeSessions.sort((a, b) => {
      const tA = new Date(a.created_at || `${a.date}T${a.time || '00:00:00'}`).getTime() || 0;
      const tB = new Date(b.created_at || `${b.date}T${b.time || '00:00:00'}`).getTime() || 0;
      if (tA !== tB) return tA - tB;
      const idA = parseInt(String(a.qr_session_id || a.otp_id || a.id || 0).replace(/\D/g, ''), 10) || 0;
      const idB = parseInt(String(b.qr_session_id || b.otp_id || b.id || 0).replace(/\D/g, ''), 10) || 0;
      return idA - idB;
    });

    const formatDDMMYYYY = (isoDate) => {
      const dParts = String(isoDate || '').split('-');
      return dParts.length === 3 ? `${dParts[2]}-${dParts[1]}-${dParts[0]}` : String(isoDate || '');
    };

    const dateSubCounts = new Map();
    const activeDatesSet = new Set();
    activeSessions.forEach(sess => {
      if (!sess.date) return;
      activeDatesSet.add(sess.date);
      const subCleanLower = cleanSubTitle(sess.subject).toLowerCase();
      const k = `${sess.date}||${subCleanLower}`;
      dateSubCounts.set(k, (dateSubCounts.get(k) || 0) + 1);
    });

    const sortedActiveDates = Array.from(activeDatesSet).sort();
    const dateSlotCols = [];
    sortedActiveDates.forEach(rawDate => {
      let maxLecturesOnDate = 1;
      dateSubCounts.forEach((cnt, key) => {
        if (key.startsWith(`${rawDate}||`) && cnt > maxLecturesOnDate) {
          maxLecturesOnDate = cnt;
        }
      });
      const formattedDate = formatDDMMYYYY(rawDate);
      for (let slotIdx = 0; slotIdx < maxLecturesOnDate; slotIdx++) {
        const colKey = maxLecturesOnDate > 1 ? `${formattedDate} (L${slotIdx + 1})` : formattedDate;
        dateSlotCols.push({ colKey, rawDate, slotIdx });
      }
    });

    const columns = [
      'Roll No', 'Student Name', 'Sem', 'Division', 'Subject', 'Subject Code',
      ...dateSlotCols.map(c => c.colKey),
      'Total Attendance', 'Present', 'Absent', 'Leave', 'Attendance %'
    ];

    const presentMap = new Set();
    allSystemLogs.forEach(log => {
      if (!log) return;
      const status = String(log.status || '').toLowerCase();
      if (status === 'success' || status === 'present') {
        const enrolls = [log.enrollment_no, log.student_id, log.roll_no, log.id].filter(Boolean).map(x => String(x).trim().toLowerCase());
        enrolls.forEach(enroll => {
          if (log.qr_session_id) {
            presentMap.add(`${enroll}_qr_${log.qr_session_id}`);
            presentMap.add(`${enroll}_${log.qr_session_id}`);
          }
          if (log.otp_id) {
            presentMap.add(`${enroll}_otp_${log.otp_id}`);
            presentMap.add(`${enroll}_${log.otp_id}`);
          }
          if (log.session_id) {
            presentMap.add(`${enroll}_sess_${log.session_id}`);
            presentMap.add(`${enroll}_${log.session_id}`);
          }
          if (log.id) {
            presentMap.add(`${enroll}_log_${log.id}`);
            presentMap.add(`${enroll}_${log.id}`);
          }
        });
      }
    });

    const targetSubClean = targetSubName ? cleanSubTitle(reportSubjectFilter).toLowerCase() : null;
    const rows = [];
    filteredStudents.forEach((std, sIdx) => {
      const semNum = String(std.semester || std.sem || targetSem || '1').replace(/\D/g, '').trim() || '1';
      const semStr = std.semester ? `${std.semester}` : semNum;
      const divCode = String(std.division || std.div || 'A').trim().toUpperCase();
      const studentKeys = [std.enrollment_no, std.student_id, std.roll_no, std.id].filter(Boolean).map(x => String(x).trim().toLowerCase());

      let studentSubjects = [];
      if (targetSubName) {
        const matchingSubs = (allFacultySubjects || []).filter(s => {
          const sTitle = cleanSubTitle(s.subjectName || s.name || '').toLowerCase();
          return sTitle === targetSubClean || (s.subjectName || s.name || '').trim().toLowerCase() === targetSubName;
        });
        if (matchingSubs.length > 0 && semNum && !matchingSubs.some(s => String(s.semester || '').replace(/\D/g, '').trim() === semNum)) {
          return;
        }
        const matchInAll = matchingSubs.find(s => String(s.semester || '').replace(/\D/g, '').trim() === semNum) || matchingSubs[0];
        const rawCode = matchInAll ? (matchInAll.code || matchInAll.subjectCode || matchInAll.shortName) : null;
        studentSubjects = [{
          name: reportSubjectFilter,
          cleanLower: targetSubClean,
          code: (rawCode && String(rawCode).trim() !== '' && String(rawCode).trim() !== 'SUB101') ? String(rawCode).trim() : '-'
        }];
      } else {
        const seenSubKeys = new Set();
        (allFacultySubjects || [])
          .filter(s => String(s.semester || '').replace(/\D/g, '').trim() === semNum)
          .forEach(s => {
            const rawName = (s.subjectName || s.name || '').trim();
            const cleanLower = cleanSubTitle(rawName).toLowerCase();
            if (rawName && !seenSubKeys.has(cleanLower)) {
              seenSubKeys.add(cleanLower);
              const rawCode = s.code || s.subjectCode || s.shortName;
              studentSubjects.push({
                name: rawName,
                cleanLower,
                code: (rawCode && String(rawCode).trim() !== '' && String(rawCode).trim() !== 'SUB101') ? String(rawCode).trim() : '-'
              });
            }
          });

        activeSessions.forEach(sess => {
          const sSem = String(sess.semester || '').replace(/\D/g, '').trim();
          const sDiv = String(sess.division || 'ALL').trim().toUpperCase();
          if (sSem && sSem !== semNum) return;
          if (sDiv !== 'ALL' && sDiv !== divCode) return;
          const rawName = cleanSubTitle(sess.subject);
          const cleanLower = rawName.toLowerCase();
          if (rawName && cleanLower !== 'subject' && !seenSubKeys.has(cleanLower)) {
            seenSubKeys.add(cleanLower);
            studentSubjects.push({ name: rawName, cleanLower, code: '-' });
          }
        });
      }

      studentSubjects.forEach(subObj => {
        const subCleanLower = subObj.cleanLower;
        const sessionsByDateForSub = new Map();
        activeSessions.forEach(sess => {
          const sessSem = String(sess.semester || '').replace(/\D/g, '').trim();
          if (sessSem && sessSem !== semNum) return;
          const sessDiv = String(sess.division || 'ALL').trim().toUpperCase();
          if (sessDiv !== 'ALL' && sessDiv !== divCode) return;
          const sClean = cleanSubTitle(sess.subject).toLowerCase();
          if (sClean !== subCleanLower) return;
          if (!sessionsByDateForSub.has(sess.date)) sessionsByDateForSub.set(sess.date, []);
          sessionsByDateForSub.get(sess.date).push(sess);
        });

        let totalPresent = 0;
        let totalAbsent = 0;
        let totalLeave = 0;
        let conductedForStudentCount = 0;

        const rowObj = {
          'Roll No': std.roll_no || std.roll || std.enrollment_no || (sIdx + 1),
          'Student Name': std.name || 'Student',
          'Sem': semStr,
          'Division': divCode,
          'Subject': subObj.name,
          'Subject Code': subObj.code || '-'
        };

        dateSlotCols.forEach(colObj => {
          const daySessions = sessionsByDateForSub.get(colObj.rawDate) || [];
          const matchedSess = daySessions[colObj.slotIdx];
          if (!matchedSess) {
            rowObj[colObj.colKey] = '-';
            return;
          }

          conductedForStudentCount++;
          const qId = matchedSess.qr_session_id;
          const oId = matchedSess.otp_id;
          const sId = matchedSess.id;

          const isPresent = studentKeys.some(enroll => {
            if (qId && (presentMap.has(`${enroll}_qr_${qId}`) || presentMap.has(`${enroll}_${qId}`))) return true;
            if (oId && (presentMap.has(`${enroll}_otp_${oId}`) || presentMap.has(`${enroll}_${oId}`))) return true;
            if (sId && presentMap.has(`${enroll}_${sId}`)) return true;
            if (matchedSess.logIds) {
              for (const lid of matchedSess.logIds) {
                if (presentMap.has(`${enroll}_${lid}`)) return true;
              }
            }
            return false;
          });

          if (isPresent) {
            rowObj[colObj.colKey] = 'P';
            totalPresent++;
          } else if (hasApprovedLeaveOnDate(approvedLeaveLookup, std, colObj.rawDate)) {
            rowObj[colObj.colKey] = 'L';
            totalLeave++;
          } else {
            rowObj[colObj.colKey] = 'A';
            totalAbsent++;
          }
        });

        const totalAttendance = conductedForStudentCount;
        const applicableForPct = totalPresent + totalAbsent;
        const attPct = applicableForPct > 0
          ? `${Math.round((totalPresent / applicableForPct) * 100)}%`
          : (totalAttendance > 0 ? '100%' : '0%');

        rowObj['Total Attendance'] = totalAttendance;
        rowObj['Present'] = totalPresent;
        rowObj['Absent'] = totalAbsent;
        rowObj['Leave'] = totalLeave;
        rowObj['Attendance %'] = attPct;

        rows.push(rowObj);
      });
    });

    rows.sort(compareSubjectSemRows);

    return { columns, dates, rows };
  })();

  const semesterDateWiseMatrixData = (() => {
    const targetSem = reportSemFilter && reportSemFilter !== 'ALL' ? String(reportSemFilter).replace(/\D/g, '').trim() : null;
    const targetDiv = reportDivFilter && reportDivFilter !== 'ALL' ? String(reportDivFilter).trim().toUpperCase() : null;

    const filteredStudents = (studentsList || []).filter(std => {
      if (targetSem) {
        const stdSem = String(std.semester || std.sem || '1').replace(/\D/g, '').trim();
        if (stdSem !== targetSem) return false;
      }
      if (targetDiv) {
        const stdDiv = String(std.division || std.div || '').trim().toUpperCase();
        if (stdDiv !== targetDiv) return false;
      }
      return true;
    });

    let dates = [];
    const start = reportStartDate ? new Date(reportStartDate) : new Date();
    const end = reportEndDate ? new Date(reportEndDate) : new Date();

    if (!isNaN(start.getTime()) && !isNaN(end.getTime()) && start <= end) {
      const cur = new Date(start);
      while (cur <= end) {
        dates.push(cur.toISOString().split('T')[0]);
        cur.setDate(cur.getDate() + 1);
        if (dates.length >= 60) break;
      }
    } else {
      dates.push(new Date().toISOString().split('T')[0]);
    }

    const normDateStr = (raw) => {
      if (!raw) return '';
      let s = String(raw);
      if (s.includes('T')) s = s.split('T')[0];
      return s.trim();
    };

    const cleanSubTitle = (sub) => {
      if (!sub) return 'Subject';
      let s = String(sub).trim();
      s = s.replace(/\s*[\(\[][^()\[\]]*[\)\]]/g, '').trim();
      s = s.replace(/\s*[\(\[][^()\[\]]*[\)\]]/g, '').trim();
      s = s.replace(/\s*\(\s*\)/g, '').replace(/\s*\[\s*\]/g, '').trim();
      return s || String(sub).trim() || 'Subject';
    };

    const allSystemLogs = [...(dateLogs || []), ...(reportData || []), ...(liveLogs || []), ...(manualTodayLogs || [])];

    // Build unique sessions list from conducted sessions + reports logs
    const sessionMap = new Map();

    // 1. From facultySessionsToday (contains live/today's sessions for this faculty)
    (facultySessionsToday || []).forEach(sess => {
      if (!sess) return;
      const sDate = normDateStr(sess.date || sess.created_at);
      const qId = sess.qr_session_id || (String(sess.id).startsWith('qr_') ? String(sess.id).replace('qr_', '') : null);
      const oId = sess.otp_id || (String(sess.id).startsWith('otp_') ? String(sess.id).replace('otp_', '') : null);
      const sId = qId ? `qr_${qId}` : (oId ? `otp_${oId}` : (sess.id || `sess_${sDate}_${sessionMap.size}`));

      if (!sessionMap.has(sId)) {
        sessionMap.set(sId, {
          id: sId,
          qr_session_id: qId ? String(qId) : null,
          otp_id: oId ? String(oId) : null,
          date: sDate,
          created_at: sess.created_at || (sess.date ? `${sess.date}T${sess.time || '00:00:00'}` : null),
          semester: sess.semester,
          division: sess.division || 'ALL',
          subject: sess.subject,
          time: sess.time
        });
      }
    });

    // 2. Discover distinct sessions from all logs (has past dates too)
    const semManualLogs = [];
    allSystemLogs.forEach(l => {
      if (!l) return;
      const sDate = normDateStr(l.date || l.created_at);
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
            created_at: l.created_at || (l.date && l.time ? `${l.date}T${l.time}` : null) || sDate,
            semester: l.semester || l.session_semester,
            division: l.division || l.session_division || 'ALL',
            subject: l.subject,
            time: l.time,
            logIds: new Set(l.id ? [String(l.id)] : [])
          });
        } else {
          const existing = sessionMap.get(sId);
          if ((!existing.subject || existing.subject === 'Subject') && l.subject) {
            existing.subject = l.subject;
          }
          if ((!existing.division || existing.division === 'ALL') && (l.division || l.session_division)) {
            existing.division = l.division || l.session_division;
          }
          if (!existing.semester && (l.semester || l.session_semester)) {
            existing.semester = l.semester || l.session_semester;
          }
          if (!existing.created_at && (l.created_at || l.time)) {
            existing.created_at = l.created_at || `${sDate}T${l.time}`;
          }
          if (l.id) {
            if (!existing.logIds) existing.logIds = new Set();
            existing.logIds.add(String(l.id));
          }
        }
      } else if (l.device_id === 'Manual') {
        semManualLogs.push(l);
      }
    });
    mergeManualLogsIntoSessionMap(sessionMap, semManualLogs, cleanSubTitle, normDateStr);

    // Filter active sessions by date range and semester/division
    const activeSessions = Array.from(sessionMap.values()).filter(sess => {
      if (!sess) return false;
      if (!dates.includes(sess.date)) return false;
      if (targetSem) {
        const sSem = String(sess.semester || '').replace(/\D/g, '').trim();
        if (sSem && sSem !== targetSem) return false;
      }
      if (targetDiv) {
        const sDiv = String(sess.division || 'ALL').trim().toUpperCase();
        if (sDiv !== 'ALL' && sDiv !== targetDiv) return false;
      }
      return true;
    });

    // Sort strictly chronologically: earliest session first, subsequent sessions after it
    activeSessions.sort((a, b) => {
      const tA = new Date(a.created_at || `${a.date}T${a.time || '00:00:00'}`).getTime() || 0;
      const tB = new Date(b.created_at || `${b.date}T${b.time || '00:00:00'}`).getTime() || 0;
      if (tA !== tB) return tA - tB;
      const idA = parseInt(String(a.qr_session_id || a.otp_id || a.id || 0).replace(/\D/g, ''), 10) || 0;
      const idB = parseInt(String(b.qr_session_id || b.otp_id || b.id || 0).replace(/\D/g, ''), 10) || 0;
      return idA - idB;
    });

    // Count sessions per date + subject to distinguish multiple sessions as (Session 1), (Session 2)...
    const subDateCounts = {};
    activeSessions.forEach(s => {
      const subClean = cleanSubTitle(s.subject);
      const k = `${s.date}_${subClean}`;
      subDateCounts[k] = (subDateCounts[k] || 0) + 1;
    });

    const subDateCurrentIdx = {};
    const sessionCols = activeSessions.map((sess, idx) => {
      const subClean = cleanSubTitle(sess.subject);
      const k = `${sess.date}_${subClean}`;
      const totalCountForSubDate = subDateCounts[k] || 1;
      const currentSubIdx = (subDateCurrentIdx[k] || 0) + 1;
      subDateCurrentIdx[k] = currentSubIdx;

      let sessionLabel = subClean;
      if (totalCountForSubDate > 1) {
        sessionLabel = `${subClean} (Session ${currentSubIdx})`;
      }

      const dParts = sess.date.split('-');
      const formattedDate = dParts.length === 3 ? `${dParts[2]}-${dParts[1]}-${dParts[0]}` : sess.date;

      return {
        key: `col_${idx}_${sess.id}`,
        dateStr: formattedDate,
        rawDate: sess.date,
        sessionLabel,
        sessId: sess.id,
        qr_session_id: sess.qr_session_id,
        otp_id: sess.otp_id,
        logIds: sess.logIds || null,
        sessDiv: sess.division || 'ALL',
        subject: subClean,
        semester: String(sess.semester || targetSem || '1'),
        created_at: sess.created_at,
        time: sess.time
      };
    });

    // Build presentMap strictly keyed by enrollment + session ID
    const presentMap = new Set();
    allSystemLogs.forEach(log => {
      if (!log) return;
      const status = String(log.status || '').toLowerCase();
      if (status === 'success' || status === 'present') {
        const enrolls = [log.enrollment_no, log.student_id, log.roll_no].filter(Boolean).map(x => String(x).trim().toLowerCase());
        enrolls.forEach(enroll => {
          if (log.qr_session_id) {
            presentMap.add(`${enroll}_qr_${log.qr_session_id}`);
            presentMap.add(`${enroll}_${log.qr_session_id}`);
          }
          if (log.otp_id) {
            presentMap.add(`${enroll}_otp_${log.otp_id}`);
            presentMap.add(`${enroll}_${log.otp_id}`);
          }
          if (log.session_id) {
            presentMap.add(`${enroll}_sess_${log.session_id}`);
            presentMap.add(`${enroll}_${log.session_id}`);
          }
          if (log.id) {
            presentMap.add(`${enroll}_log_${log.id}`);
            presentMap.add(`${enroll}_${log.id}`);
          }
        });
      }
    });

    const rows = filteredStudents.map((std, sIdx) => {
      const semStr = std.semester ? `${std.semester}` : (targetSem || '1');
      const divCode = String(std.division || std.div || 'A').trim().toUpperCase();
      const studentKeys = [std.enrollment_no, std.student_id, std.roll_no, std.id].filter(Boolean).map(x => String(x).trim().toLowerCase());

      let totalPresent = 0;
      let totalAbsent = 0;
      let totalLeave = 0;
      let conductedForStudentCount = 0;
      const sessionAttendance = {};

      sessionCols.forEach((col) => {
        const colDiv = String(col.sessDiv || 'ALL').trim().toUpperCase();
        const isApplicableForStudentDiv = (colDiv === 'ALL' || colDiv === divCode);

        if (!isApplicableForStudentDiv) {
          sessionAttendance[col.key] = '-';
        } else {
          conductedForStudentCount++;
          const qId = col.qr_session_id;
          const oId = col.otp_id;
          const sId = col.sessId;

          const isPresent = studentKeys.some(enroll => {
            if (qId && (presentMap.has(`${enroll}_qr_${qId}`) || presentMap.has(`${enroll}_${qId}`))) return true;
            if (oId && (presentMap.has(`${enroll}_otp_${oId}`) || presentMap.has(`${enroll}_${oId}`))) return true;
            if (sId && presentMap.has(`${enroll}_${sId}`)) return true;
            if (col.logIds) {
              for (const lid of col.logIds) {
                if (presentMap.has(`${enroll}_${lid}`)) return true;
              }
            }
            return false;
          });

          if (isPresent) {
            sessionAttendance[col.key] = 'P';
            totalPresent++;
          } else if (hasApprovedLeaveOnDate(approvedLeaveLookup, std, col.rawDate)) {
            sessionAttendance[col.key] = 'L';
            totalLeave++;
          } else {
            sessionAttendance[col.key] = 'A';
            totalAbsent++;
          }
        }
      });

      const totalLectures = conductedForStudentCount;
      const applicableForPct = totalPresent + totalAbsent;
      const attPct = applicableForPct > 0
        ? ((totalPresent / applicableForPct) * 100).toFixed(1) + '%'
        : (totalLectures > 0 ? '100.0%' : '0.0%');

      return {
        roll_no: std.roll_no || std.roll || std.enrollment_no || (sIdx + 1),
        name: std.name || 'Student',
        sem: semStr,
        division: divCode,
        sessionAttendance,
        totalLectures,
        totalPresent,
        totalAbsent,
        totalLeave,
        attPct
      };
    });

    // Sort rows by Semester, Division, then numerically by Roll No
    rows.sort((a, b) => {
      const semA = parseInt(String(a.sem || a.semester || '').replace(/\D/g, '')) || 0;
      const semB = parseInt(String(b.sem || b.semester || '').replace(/\D/g, '')) || 0;
      if (semA !== semB) return semA - semB;

      const divA = String(a.division || '').toUpperCase();
      const divB = String(b.division || '').toUpperCase();
      if (divA !== divB) return divA.localeCompare(divB);

      const rollA = parseInt(String(a.roll_no || '').replace(/\D/g, '')) || 0;
      const rollB = parseInt(String(b.roll_no || '').replace(/\D/g, '')) || 0;
      return rollA - rollB;
    });

    return { sessionCols, rows };
  })();



  // Actions
  const handleStartQrSession = async (sem, div = null, subj = null) => {
    try {
      const res = await fetch('/api/qr/start-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ semester: sem, division: div, subject: subj })
      });
      const data = await res.json();
      if (res.ok) {
        try { localStorage.setItem(`qr_target_${data.session.id}`, JSON.stringify({ semester: sem, division: div, subject: subj })); } catch (e) { }
        const clockOffsetMs = data.session.serverNow ? (data.session.serverNow - Date.now()) : 0;
        const rotTime = data.session.qr_time || qrCodeTime || 10;
        setActiveOtpDetails(null);
        setOtpCountdown(0);
        setActiveQrSessionDetails({ ...data.session, clockOffsetMs, semester: sem, division: div, subject: subj });
        setQrSessionTimer(data.session.secondsLeft || 120);
        setTokenIndex(0);
        setQrCodeTimer(rotTime);
        setStats(prev => ({
          ...prev,
          qrSessionsGenerated: Math.max((prev?.qrSessionsGenerated || 0) + 1, qrSessionsRunCount + 1)
        }));
        fetchStats();
        fetchTodaySessions();
        setActiveTab('otp'); // Switch to view code
      } else {
        alert(data.error || 'Failed to start QR session');
      }
    } catch (err) {
      console.error('Error starting QR session:', err);
    }
  };

  const handleGenerateOtp = async (sem, div = null, subj = null) => {
    try {
      const res = await fetch('/api/otp/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ semester: sem, division: div, subject: subj })
      });
      const data = await res.json();
      if (res.ok) {
        try { localStorage.setItem(`otp_target_${data.otp.id}`, JSON.stringify({ semester: sem, division: div, subject: subj })); } catch (e) { }
        const clockOffsetMs = data.otp.serverNow ? (data.otp.serverNow - Date.now()) : 0;
        const rotIntSec = data.otp.otp_time || ((otpTimeMinutes || 1) * 60);
        setActiveQrSessionDetails(null);
        setQrSessionTimer(0);
        setActiveOtpDetails({ ...data.otp, clockOffsetMs, semester: sem, division: div, subject: subj });
        setOtpTokenIndex(0);
        setOtpRotateTimer(rotIntSec);
        setOtpCountdown(data.otp.secondsLeft || ((sessionTimeMinutes || 2) * 60));
        setOtpRemaining(prev => Math.max(0, prev - 1));
        fetchStats();
        fetchTodaySessions();
        setActiveTab('otp'); // Switch to view code
      } else {
        showToast(data.error || 'Failed to generate OTP', 'error');
      }
    } catch (err) {
      console.error('Error generating OTP:', err);
      showToast('Network error generating OTP', 'error');
    }
  };

  const getDivisionsForSemester = (semStr) => {
    const cleanSem = String(semStr || '').replace(/\D/g, '').trim();
    const semDivs = new Set();

    if (studentsList && Array.isArray(studentsList) && cleanSem) {
      studentsList.forEach(st => {
        if (!st) return;
        const sSem = String(st.semester || st.sem || '').replace(/\D/g, '').trim();
        if (sSem !== cleanSem) return;
        const rawDiv = String(st.division || st.div || '')
          .replace(/Div(ision)?\s*/i, '')
          .trim()
          .toUpperCase();
        if (rawDiv && rawDiv !== 'ALL') {
          semDivs.add(rawDiv);
        }
      });
    }

    return Array.from(semDivs).sort();
  };

  const handleSelectSemesterForModal = (semStr) => {
    const sortedDivs = getDivisionsForSemester(semStr);

    setSelectedSemester(String(semStr));
    setAvailableDivisions(sortedDivs);
    setSelectedDivision('');
    setSelectedSubject('');
    setSelectedSubjectKey('');
  };

  const handleSelectDivisionForModal = (divStr) => {
    setSelectedDivision(divStr);

    const cleanSem = String(selectedSemester).replace(/\D/g, '');
    const subsForSem = (allFacultySubjects || []).filter(s => {
      if (!s) return false;
      const semNum = String(s.semester || '1').replace(/\D/g, '');
      return semNum === cleanSem || (!semNum && cleanSem === '1');
    });

    if (subsForSem.length === 1) {
      const subObj = subsForSem[0];
      const subLabel = subObj.shortName || subObj.subjectName || subObj.name || subObj.code || 'Subject';
      const subType = subObj.type || subObj.subjectType || 'Theory';
      const subCode = subObj.code || subObj.subjectCode || '';
      const subUniqueKey = subObj.id ? String(subObj.id) : `${subLabel}_${subType}_${subCode}_0`;
      const fullSubValue = subCode ? `${subLabel} (${subCode})` : `${subLabel} (${subType})`;
      setSelectedSubjectKey(subUniqueKey);
      setSelectedSubject(fullSubValue);
    } else {
      setSelectedSubject('');
      setSelectedSubjectKey('');
    }
  };

  // Opens semester modal then calls handler
  const openSemesterModal = (type) => {
    fetchStudents();
    setSemesterModal(type);
    setSelectedSemester('');
    setSelectedDivision('');
    setSelectedSubject('');
    setSelectedSubjectKey('');
    setAvailableDivisions([]);
  };

  const confirmSemesterAndGenerate = () => {
    if (!selectedSemester) { alert('Please select a semester first!'); return; }
    if (!selectedDivision) {
      alert('Please select a division (or All Divisions) for this semester!');
      return;
    }
    const availSubjs = availableSubjectsForSem;
    if (availSubjs.length === 0) {
      alert(`No subject mapped for Sem ${selectedSemester}. Please ask Admin to assign a teaching subject first!`);
      return;
    }
    if (!selectedSubject) {
      alert('Please select a teaching subject for this semester!');
      return;
    }
    const sem = selectedSemester;
    const div = (selectedDivision && selectedDivision !== 'ALL') ? selectedDivision : null;
    const subj = selectedSubject;

    setSemesterModal(null);
    setSelectedSemester('');
    setSelectedDivision('');
    setSelectedSubject('');
    setSelectedSubjectKey('');
    setAvailableDivisions([]);

    if (sem) {
      if (semesterModal === 'qr') handleStartQrSession(sem, div, subj);
      else if (semesterModal === 'otp') handleGenerateOtp(sem, div, subj);
    }
  };

  // Handle Faculty Profile Update Submission
  const handleUpdateProfile = async (e) => {
    e.preventDefault();
    setProfileMessage({ text: '', type: '' });
    setProfileLoading(true);
    try {
      const res = await fetch('/api/auth/update-profile', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          name: profileForm.name,
          email: profileForm.email,
          mobile: profileForm.mobile
        })
      });
      const data = await res.json();
      if (res.ok) {
        setProfileMessage({ text: 'Profile updated successfully! All details synchronized.', type: 'success' });
        if (onUpdateUser) {
          onUpdateUser(data.user, data.token);
        } else {
          localStorage.setItem('attendance_user', JSON.stringify(data.user));
          if (data.token) localStorage.setItem('attendance_token', data.token);
        }
        if (data.user) {
          setFetchedFacultyUser(data.user);
        }
        fetchMyProfile();
      } else {
        setProfileMessage({ text: data.error || 'Failed to update profile.', type: 'danger' });
      }
    } catch (err) {
      console.error('Profile update error:', err);
      setProfileMessage({ text: 'Network error. Failed to connect to server.', type: 'danger' });
    } finally {
      setProfileLoading(false);
    }
  };

  const handlePasswordChangeSubmit = async (e) => {
    e.preventDefault();
    setSettingsLoading(true);
    setSettingsMessage({ text: '', type: '' });

    if (changePasswordForm.newPassword !== changePasswordForm.confirmPassword) {
      setSettingsMessage({ text: 'New passwords do not match.', type: 'danger' });
      setSettingsLoading(false);
      return;
    }

    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          currentPassword: changePasswordForm.currentPassword,
          newPassword: changePasswordForm.newPassword
        })
      });

      const data = await res.json();

      if (res.ok) {
        setSettingsMessage({ text: 'Password changed successfully!', type: 'success' });
        setChangePasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      } else {
        setSettingsMessage({ text: data.error || 'Failed to change password.', type: 'danger' });
      }
    } catch (err) {
      console.error('Password change error:', err);
      setSettingsMessage({ text: 'Network error. Failed to connect to server.', type: 'danger' });
    } finally {
      setSettingsLoading(false);
    }
  };

  // Export Reports
  const handleExportPDF = () => {
    if (reportType === 'subject_date_wise') {
      const { columns, rows } = subjectDateWiseMatrixData;
      const doc = new jsPDF({ orientation: 'landscape' });
      doc.setFont('Helvetica', 'bold');
      doc.setFontSize(16);
      doc.setTextColor(0, 45, 98);
      const subjTitle = reportSubjectFilter && reportSubjectFilter !== 'ALL'
        ? `SUBJECT ATTENDANCE WITH DATES (${reportSubjectFilter.toUpperCase()})`
        : 'SUBJECT ATTENDANCE WITH DATES REPORT';
      doc.text(subjTitle, 14, 15);

      doc.setFontSize(9);
      doc.setFont('Helvetica', 'normal');
      doc.setTextColor(100);
      const dateRangeStr = reportStartDate === reportEndDate ? reportStartDate : `${reportStartDate} to ${reportEndDate}`;
      doc.text(`Generated On: ${new Date().toLocaleString()} | Date: ${dateRangeStr} | Division: ${reportDivFilter} | Total Records: ${rows.length}`, 14, 21);

      const tableRows = rows.map(r => columns.map(col => r[col]));

      autoTable(doc, {
        head: [columns],
        body: tableRows,
        startY: 26,
        theme: 'grid',
        headStyles: { fillColor: [0, 45, 98] },
        styles: { fontSize: 7, cellPadding: 1.5 }
      });

      doc.save(`Subject_Attendance_With_Dates_${new Date().toISOString().split('T')[0]}.pdf`);
      return;
    }

    if (reportType === 'semester_date_wise') {
      const { sessionCols, rows } = semesterDateWiseMatrixData;
      const doc = new jsPDF({ orientation: 'landscape' });
      doc.setFont('Helvetica', 'bold');
      doc.setFontSize(16);
      doc.setTextColor(0, 45, 98);
      doc.text('SEMESTER ATTENDANCE WITH DATES REPORT', 14, 15);

      doc.setFontSize(9);
      doc.setFont('Helvetica', 'normal');
      doc.setTextColor(100);
      const dateRangeStr = reportStartDate === reportEndDate ? reportStartDate : `${reportStartDate} to ${reportEndDate}`;
      doc.text(`Generated On: ${new Date().toLocaleString()} | Date: ${dateRangeStr} | Semester: ${reportSemFilter} | Division: ${reportDivFilter} | Records: ${rows.length}`, 14, 21);

      const headerRow1 = [
        'Roll No', 'Student Name', 'Sem', 'Division',
        ...sessionCols.map(col => col.dateStr),
        'Total Lectures', 'Total Present', 'Total Absent', 'Total Leave', 'Att %'
      ];
      const headerRow2 = [
        '', '', '', '',
        ...sessionCols.map(col => col.sessionLabel),
        '', '', '', '', ''
      ];
      const tableRows = rows.map(r => [
        r.roll_no,
        r.name,
        r.sem,
        r.division,
        ...sessionCols.map(col => r.sessionAttendance[col.key] || '-'),
        r.totalLectures,
        r.totalPresent,
        r.totalAbsent,
        r.totalLeave || 0,
        r.attPct
      ]);

      autoTable(doc, {
        head: [headerRow1, headerRow2],
        body: tableRows,
        startY: 26,
        theme: 'grid',
        headStyles: { fillColor: [0, 45, 98] },
        styles: { fontSize: 6, cellPadding: 1 }
      });

      doc.save(`Semester_Attendance_With_Dates_${new Date().toISOString().split('T')[0]}.pdf`);
      return;
    }

    // Default: subject_wise
    const targetData = subjectReportData;
    const doc = new jsPDF({ orientation: 'landscape' });
    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(16);
    doc.setTextColor(0, 45, 98);
    const subjTitle = reportSubjectFilter && reportSubjectFilter !== 'ALL' ? `SUBJECT WISE REPORT (${reportSubjectFilter.toUpperCase()})` : 'ALL SUBJECTS ATTENDANCE REPORT';
    doc.text(subjTitle, 14, 15);

    doc.setFontSize(9);
    doc.setFont('Helvetica', 'normal');
    doc.setTextColor(100);
    doc.text(`Generated On: ${new Date().toLocaleString()} | Total Records: ${targetData.length}`, 14, 21);

    const tableColumn = [
      'Roll No', 'Name', 'Division', 'Subject', 'Subject Code',
      'Total Attendance', 'Present', 'Absent', 'Leave', 'Attendance %'
    ];
    const tableRows = targetData.map(row => [
      row.roll_no,
      row.name,
      row.division,
      row.subject,
      row.subject_code,
      row.total_attendance,
      row.present,
      row.absent,
      row.leave || 0,
      row.attendance_percentage
    ]);

    autoTable(doc, {
      head: [tableColumn],
      body: tableRows,
      startY: 26,
      theme: 'grid',
      headStyles: { fillColor: [0, 45, 98] },
      styles: { fontSize: 8, cellPadding: 2 },
      columnStyles: {
        8: { fontStyle: 'bold' },
        9: { fontStyle: 'bold' }
      }
    });

    doc.save(`Subject_Wise_Report_${new Date().toISOString().split('T')[0]}.pdf`);
  };

  const handleExportExcel = () => {
    if (reportType === 'subject_date_wise') {
      const { rows } = subjectDateWiseMatrixData;
      const worksheet = XLSX.utils.json_to_sheet(rows);

      worksheet['!autofilter'] = { ref: 'C1:E1' };

      if (rows && rows.length > 0) {
        const colKeys = Object.keys(rows[0]);
        worksheet['!cols'] = colKeys.map(k => {
          if (k === 'Student Name') return { wch: 22 };
          if (k === 'Subject') return { wch: 24 };
          if (k === 'Subject Code') return { wch: 14 };
          if (k === 'Roll No' || k === 'Sem' || k === 'Division') return { wch: 10 };
          return { wch: 14 };
        });
      }

      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Subject Attendance with Dates');
      XLSX.writeFile(workbook, `Subject_Attendance_With_Dates_${new Date().toISOString().split('T')[0]}.xlsx`);
      return;
    }

    if (reportType === 'semester_date_wise') {
      const { sessionCols, rows } = semesterDateWiseMatrixData;

      const headerRow1 = [
        'Roll No', 'Student Name', 'Sem', 'Division',
        ...sessionCols.map(col => col.dateStr),
        'Total Lectures', 'Total Present', 'Total Absent', 'Total Leave', 'Attendance %'
      ];
      const headerRow2 = [
        '', '', '', '',
        ...sessionCols.map(col => col.sessionLabel),
        '', '', '', '', ''
      ];
      const dataRows = rows.map(r => [
        r.roll_no,
        r.name,
        r.sem,
        r.division,
        ...sessionCols.map(col => r.sessionAttendance[col.key] || '-'),
        r.totalLectures,
        r.totalPresent,
        r.totalAbsent,
        r.totalLeave || 0,
        r.attPct
      ]);

      const aoa = [headerRow1, headerRow2, ...dataRows];
      const worksheet = XLSX.utils.aoa_to_sheet(aoa);

      worksheet['!cols'] = [
        { wch: 10 }, { wch: 22 }, { wch: 8 }, { wch: 10 },
        ...sessionCols.map(() => ({ wch: 12 })),
        { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 12 }, { wch: 14 }
      ];

      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Semester Attendance');
      XLSX.writeFile(workbook, `Semester_Attendance_With_Dates_${new Date().toISOString().split('T')[0]}.xlsx`);
      return;
    }

    // Default: subject_wise
    const cleanSubjectData = subjectReportData.map(row => ({
      'Roll No': row.roll_no,
      'Name': row.name,
      'Semester': row.semester,
      'Division': row.division,
      'Subject': row.subject,
      'Subject Code': row.subject_code,
      'Total Attendance': row.total_attendance,
      'Present': row.present,
      'Absent': row.absent,
      'Leave': row.leave || 0,
      'Attendance %': row.attendance_percentage
    }));

    const worksheet = XLSX.utils.json_to_sheet(cleanSubjectData);
    worksheet['!cols'] = [
      { wch: 12 }, { wch: 22 }, { wch: 12 }, { wch: 12 }, { wch: 28 }, { wch: 16 },
      { wch: 16 }, { wch: 12 }, { wch: 12 }, { wch: 10 }, { wch: 16 }
    ];

    if (worksheet['!ref']) worksheet['!autofilter'] = { ref: 'C1:E1' };

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Subject Wise Report');
    XLSX.writeFile(workbook, `Subject_Wise_Report_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const handleExportCSV = () => {
    if (reportType === 'subject_date_wise') {
      const { rows } = subjectDateWiseMatrixData;
      const worksheet = XLSX.utils.json_to_sheet(rows);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Subject Attendance with Dates');
      XLSX.writeFile(workbook, `Subject_Attendance_With_Dates_${new Date().toISOString().split('T')[0]}.csv`);
      return;
    }

    if (reportType === 'semester_date_wise') {
      const { sessionCols, rows } = semesterDateWiseMatrixData;
      const headerRow1 = [
        'Roll No', 'Student Name', 'Sem', 'Division',
        ...sessionCols.map(col => col.dateStr),
        'Total Lectures', 'Total Present', 'Total Absent', 'Total Leave', 'Attendance %'
      ];
      const headerRow2 = [
        '', '', '', '',
        ...sessionCols.map(col => col.sessionLabel),
        '', '', '', '', ''
      ];
      const dataRows = rows.map(r => [
        r.roll_no,
        r.name,
        r.sem,
        r.division,
        ...sessionCols.map(col => r.sessionAttendance[col.key] || '-'),
        r.totalLectures,
        r.totalPresent,
        r.totalAbsent,
        r.totalLeave || 0,
        r.attPct
      ]);
      const aoa = [headerRow1, headerRow2, ...dataRows];
      const worksheet = XLSX.utils.aoa_to_sheet(aoa);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Semester Attendance');
      XLSX.writeFile(workbook, `Semester_Attendance_With_Dates_${new Date().toISOString().split('T')[0]}.csv`);
      return;
    }

    // Default: subject_wise
    const cleanSubjectData = subjectReportData.map(row => ({
      'Roll No': row.roll_no,
      'Name': row.name,
      'Semester': row.semester,
      'Division': row.division,
      'Subject': row.subject,
      'Subject Code': row.subject_code,
      'Total Attendance': row.total_attendance,
      'Present': row.present,
      'Absent': row.absent,
      'Leave': row.leave || 0,
      'Attendance %': row.attendance_percentage
    }));

    const worksheet = XLSX.utils.json_to_sheet(cleanSubjectData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Subject Wise Report');
    XLSX.writeFile(workbook, `Subject_Wise_Report_${new Date().toISOString().split('T')[0]}.csv`);
  };

  useEffect(() => {
    if (activeTab === 'reports') {
      fetchReportData();
      fetchApprovedLeaves();
    }
  }, [reportType, reportStudentId, reportStartDate, reportEndDate, activeTab]);

  return (
    <div className={`admin-dashboard-root ${theme === 'light' ? 'admin-theme-light' : ''}`}>
      {/* Floating Return to Dashboard Arrow Button (Rendered on mobile for any tab other than dashboard) */}
      {activeTab !== 'dashboard' && (
        <button
          type="button"
          className="admin-floating-return-dashboard"
          style={{
            bottom: showFloatingMobileMenu ? '90px' : '24px'
          }}
          onClick={() => {
            setActiveTab('dashboard');
            setMobileMenuOpen(false);
          }}
          title="Return to Dashboard"
        >
          <ArrowLeft size={26} strokeWidth={2.5} />
        </button>
      )}

      {/* Mobile Floating Bottom-Right Hamburger Menu Toggle Button */}
      {showFloatingMobileMenu && (
        <button
          type="button"
          className="admin-floating-mobile-toggle"
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          title={mobileMenuOpen ? "Close Menu" : "Open Menu"}
        >
          {mobileMenuOpen ? <X size={26} strokeWidth={2.5} /> : <Menu size={26} strokeWidth={2.5} />}
        </button>
      )}

      {/* Mobile Backdrop Overlay when sidebar is open */}
      {mobileMenuOpen && (
        <div
          className="admin-mobile-backdrop"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      <div className="admin-layout">

        {/* ===== MODAL OVERLAY ===== */}
        {dashModal && (
          <div
            style={{
              position: 'fixed', top: 0, left: 0,
              width: '100dvw', height: '100dvh', minHeight: '100%',
              zIndex: 999999,
              background: 'rgba(15, 23, 42, 0.75)',
              backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              padding: '16px', boxSizing: 'border-box'
            }}
            onClick={() => setDashModal(null)}
          >
            <div
              style={{
                width: '100%', maxWidth: '520px',
                borderRadius: '24px',
                background: '#ffffff',
                border: '1px solid #e2e8f0',
                padding: isMobile ? '20px 16px' : '28px',
                maxHeight: '90dvh',
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden', position: 'relative',
                boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
                color: '#0f172a'
              }}
              onClick={e => e.stopPropagation()}
            >
              {/* Close Button */}
              <button
                onClick={() => setDashModal(null)}
                style={{
                  position: 'absolute', top: '16px', right: '16px', background: '#f1f5f9',
                  border: 'none', color: '#64748b', cursor: 'pointer', fontSize: '1.1rem',
                  width: '34px', height: '34px', borderRadius: '50%', display: 'flex',
                  alignItems: 'center', justifyContent: 'center', transition: 'all 0.2s ease'
                }}
              >✕</button>

              {/* Present Today Modal */}
              {dashModal === 'present' && (() => {
                const hasStartedSessions = facultySessionsToday.length > 0;
                const activeSessionId = (dashModalSession && dashModalSession !== 'ALL' && facultySessionsToday.some(s => s.id === dashModalSession))
                  ? dashModalSession
                  : (facultySessionsToday[facultySessionsToday.length - 1]?.id || facultySessionsToday[0]?.id || null);

                const selectedSess = facultySessionsToday.find(s => s.id === activeSessionId);
                const displaySem = selectedSess?.semester;

                let filteredPresent = [];
                if (hasStartedSessions && selectedSess) {
                  if (selectedSess.qr_session_id) {
                    filteredPresent = liveLogs.filter(l => l.status === 'Success' && String(l.qr_session_id) === String(selectedSess.qr_session_id));
                  } else if (selectedSess.otp_id) {
                    filteredPresent = liveLogs.filter(l => l.status === 'Success' && String(l.otp_id) === String(selectedSess.otp_id));
                  }

                  if (selectedSess.semester) {
                    filteredPresent = filteredPresent.filter(l => String(l.semester) === String(selectedSess.semester));
                  }
                  if (selectedSess.division && String(selectedSess.division).trim().toUpperCase() !== 'ALL') {
                    filteredPresent = filteredPresent.filter(l => String(l.division || '').trim().toUpperCase() === String(selectedSess.division).trim().toUpperCase());
                  }
                }

                return (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '16px' }}>
                      <CheckCircle size={24} color="#2563eb" />
                      <h2 style={{ fontSize: '1.35rem', fontWeight: '800', color: '#0f172a', margin: 0 }}>Present Today</h2>
                      <span style={{ marginLeft: 'auto', marginRight: '36px', fontSize: '0.82rem', fontWeight: '700', color: '#2563eb', background: '#eff6ff', border: '1px solid #bfdbfe', padding: '4px 10px', borderRadius: '12px' }}>
                        {hasStartedSessions ? `${filteredPresent.length} students` : '0 students'}
                      </span>
                    </div>

                    {/* Session-wise Filter Buttons */}
                    {hasStartedSessions ? (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '14px' }}>
                        {facultySessionsToday.map(sess => (
                          <button
                            key={sess.id}
                            onClick={() => setDashModalSession(sess.id)}
                            style={{
                              padding: '6px 14px', fontSize: '0.8rem', borderRadius: '8px',
                              border: activeSessionId === sess.id ? '1px solid #09355c' : '1px solid #cbd5e1',
                              background: activeSessionId === sess.id ? 'linear-gradient(135deg, #09355c, #0f4c81)' : '#f8fafc',
                              color: activeSessionId === sess.id ? '#ffffff' : '#334155', fontWeight: '700', cursor: 'pointer',
                              display: 'flex', alignItems: 'center', gap: '6px',
                              boxShadow: activeSessionId === sess.id ? '0 2px 6px rgba(9,53,92,0.2)' : 'none'
                            }}
                          >
                            <Folder size={14} /> {sess.displayText}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div style={{ fontSize: '0.85rem', color: '#64748b', marginBottom: '16px', fontStyle: 'italic', textAlign: 'center', background: '#f8fafc', padding: '10px 14px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                        ℹ️ No sessions started today yet.
                      </div>
                    )}

                    {/* Target Session Banner Info */}
                    {selectedSess && (
                      <div style={{
                        background: '#eff6ff',
                        border: '1px solid #bfdbfe',
                        borderRadius: '10px',
                        padding: '10px 14px',
                        marginBottom: '16px',
                        fontSize: '0.85rem',
                        color: '#1e3a8a',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '10px'
                      }}>
                        <div>
                          <strong style={{ color: '#1e3a8a' }}>Targeted Class:</strong> Sem {displaySem || 'N/A'}{' '}
                          {selectedSess.division && String(selectedSess.division).trim().toUpperCase() !== 'ALL'
                            ? `(Division ${selectedSess.division})`
                            : '(All Divisions)'}
                        </div>
                        {selectedSess.subject && (
                          <div style={{ fontWeight: '800', color: '#2563eb', display: 'inline-flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap', marginLeft: 'auto' }}>
                            📚 {selectedSess.subject}
                          </div>
                        )}
                      </div>
                    )}

                    {!hasStartedSessions ? (
                      <div style={{ color: '#64748b', textAlign: 'center', padding: '40px 0' }}>
                        <p style={{ fontSize: '1rem', fontWeight: '700', marginBottom: '6px', color: '#0f172a' }}>No session started today yet.</p>
                        <p style={{ fontSize: '0.85rem', color: '#64748b' }}>Start a QR Code or OTP session from the dashboard to view present students.</p>
                      </div>
                    ) : filteredPresent.length === 0 ? (
                      <p style={{ color: '#2563eb', textAlign: 'center', padding: '30px 0', fontWeight: '600', fontSize: '0.95rem' }}>
                        No present students found for this session.
                      </p>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', maxHeight: '55vh', overflowY: 'auto', paddingRight: '4px' }}>
                        {filteredPresent.map((l, i) => (
                          <div key={l.id} style={{
                            display: 'flex', alignItems: 'center', gap: '12px',
                            padding: '12px 14px', borderRadius: '12px',
                            background: '#f0f9ff', border: '1px solid #bae6fd'
                          }}>
                            <div style={{
                              width: '32px', height: '32px', borderRadius: '50%',
                              background: '#0284c7', display: 'flex',
                              alignItems: 'center', justifyContent: 'center',
                              fontSize: '0.8rem', fontWeight: '800', color: '#ffffff', flexShrink: 0
                            }}>{i + 1}</div>
                            <div style={{ flex: 1 }}>
                              <div style={{ fontWeight: '700', color: '#0f172a', fontSize: '0.9rem' }}>{l.name}</div>
                              <div style={{ fontSize: '0.78rem', color: '#475569' }}>
                                {l.roll_no ? `Roll: ${l.roll_no} • ` : ''}{l.course} Sem {l.semester}{l.division ? ` (Div ${l.division})` : ''}
                              </div>
                            </div>
                            <div style={{ textAlign: 'right' }}>
                              <div style={{ fontSize: '0.78rem', color: '#16a34a', fontWeight: '700' }}>✓ Present</div>
                              <div style={{ fontSize: '0.72rem', color: '#64748b' }}>{l.time}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                );
              })()}

              {/* Absent Today Modal */}
              {dashModal === 'absent' && (() => {
                const hasStartedSessions = facultySessionsToday.length > 0;
                const activeSessionId = (dashModalSession && dashModalSession !== 'ALL' && facultySessionsToday.some(s => s.id === dashModalSession))
                  ? dashModalSession
                  : (facultySessionsToday[facultySessionsToday.length - 1]?.id || facultySessionsToday[0]?.id || null);

                const selectedSess = facultySessionsToday.find(s => s.id === activeSessionId);

                let absentList = [];
                let targetSem = null;
                let targetDiv = null;
                let displaySem = 'N/A';
                const rejectedLogsMap = new Map();

                if (hasStartedSessions && selectedSess) {
                  targetSem = selectedSess?.semester;
                  targetDiv = selectedSess?.division;

                  if (!targetSem && activeQrSessionDetails && String(activeQrSessionDetails.id) === String(selectedSess.qr_session_id)) {
                    targetSem = activeQrSessionDetails.semester;
                    targetDiv = activeQrSessionDetails.division;
                  } else if (!targetSem && activeOtpDetails && String(activeOtpDetails.id) === String(selectedSess.otp_id)) {
                    targetSem = activeOtpDetails.semester;
                    targetDiv = activeOtpDetails.division;
                  }

                  if (!targetSem) {
                    const sampleLog = (liveLogs || []).find(l =>
                      (selectedSess.qr_session_id && String(l.qr_session_id) === String(selectedSess.qr_session_id)) ||
                      (selectedSess.otp_id && String(l.otp_id) === String(selectedSess.otp_id))
                    );
                    if (sampleLog?.semester) {
                      targetSem = sampleLog.semester;
                      if (!targetDiv) targetDiv = sampleLog.division;
                    }
                  }

                  let targetStudents = [];
                  if (targetSem) {
                    const targetSemNum = String(targetSem).replace(/\D/g, '');
                    targetStudents = (studentsList || []).filter(s => {
                      const sSemNum = String(s.semester || '').replace(/\D/g, '');
                      if (sSemNum !== targetSemNum) return false;
                      return isDivMatch(s.division, targetDiv);
                    });
                  } else {
                    targetStudents = (studentsList || []).filter(s => isDivMatch(s.division, targetDiv));
                  }

                  displaySem = targetSem || (targetStudents.length > 0 ? targetStudents[0].semester : 'N/A');

                  const presentEnrollments = new Set();

                  (liveLogs || []).forEach(l => {
                    if (
                      (selectedSess.qr_session_id && String(l.qr_session_id) === String(selectedSess.qr_session_id)) ||
                      (selectedSess.otp_id && String(l.otp_id) === String(selectedSess.otp_id))
                    ) {
                      const key = String(l.enrollment_no || '').trim().toLowerCase();
                      if (l.status === 'Success') {
                        presentEnrollments.add(key);
                      } else if (l.status === 'Rejected' || l.status === 'Location Mismatch') {
                        if (!rejectedLogsMap.has(key)) rejectedLogsMap.set(key, l);
                      }
                    }
                  });

                  const absentMap = new Map();
                  targetStudents.forEach(st => {
                    const enrollKey = String(st.enrollment_no || '').trim().toLowerCase();
                    if (!presentEnrollments.has(enrollKey)) {
                      absentMap.set(enrollKey, st);
                    }
                  });

                  rejectedLogsMap.forEach((rejLog, enrollKey) => {
                    if (!presentEnrollments.has(enrollKey) && !absentMap.has(enrollKey)) {
                      const rejSem = String(rejLog.semester || '').replace(/\D/g, '');
                      const targetSemNum = String(displaySem || '').replace(/\D/g, '');
                      const semMatches = !targetSemNum || !rejSem || rejSem === targetSemNum;
                      const divMatches = isDivMatch(rejLog.division, targetDiv);
                      if (semMatches && divMatches) {
                        absentMap.set(enrollKey, {
                          id: rejLog.id || enrollKey,
                          name: rejLog.name || 'Student',
                          enrollment_no: rejLog.enrollment_no || enrollKey,
                          roll_no: rejLog.roll_no || '',
                          course: rejLog.course || '',
                          semester: rejLog.semester || displaySem || '',
                          division: rejLog.division || targetDiv || '',
                          mobile: '',
                          rejLog: rejLog
                        });
                      }
                    }
                  });

                  absentList = Array.from(absentMap.values());
                }

                return (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '16px' }}>
                      <XCircle size={24} color="#dc2626" />
                      <h2 style={{ fontSize: '1.35rem', fontWeight: '800', color: '#0f172a', margin: 0 }}>Absent Students Today</h2>
                      <span style={{ marginLeft: 'auto', marginRight: '36px', fontSize: '0.82rem', fontWeight: '700', color: '#dc2626', background: '#fef2f2', border: '1px solid #fecaca', padding: '4px 10px', borderRadius: '12px' }}>
                        {hasStartedSessions ? `${absentList.length} students` : '0 students'}
                      </span>
                    </div>

                    {/* Session-wise Filter Buttons */}
                    {hasStartedSessions ? (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '14px' }}>
                        {facultySessionsToday.map(sess => (
                          <button
                            key={sess.id}
                            onClick={() => setDashModalSession(sess.id)}
                            style={{
                              padding: '6px 14px', fontSize: '0.8rem', borderRadius: '8px',
                              border: activeSessionId === sess.id ? '1px solid #991b1b' : '1px solid #cbd5e1',
                              background: activeSessionId === sess.id ? 'linear-gradient(135deg, #991b1b, #dc2626)' : '#f8fafc',
                              color: activeSessionId === sess.id ? '#ffffff' : '#334155', fontWeight: '700', cursor: 'pointer',
                              display: 'flex', alignItems: 'center', gap: '6px',
                              boxShadow: activeSessionId === sess.id ? '0 2px 6px rgba(153,27,27,0.2)' : 'none'
                            }}
                          >
                            <Folder size={14} /> {sess.displayText}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div style={{ fontSize: '0.85rem', color: '#64748b', marginBottom: '16px', fontStyle: 'italic', textAlign: 'center', background: '#f8fafc', padding: '10px 14px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                        ℹ️ No sessions started today yet.
                      </div>
                    )}

                    {/* Target Session Banner Info */}
                    {selectedSess && (
                      <div style={{
                        background: '#fef2f2',
                        border: '1px solid #fecaca',
                        borderRadius: '10px',
                        padding: '10px 14px',
                        marginBottom: '16px',
                        fontSize: '0.85rem',
                        color: '#991b1b',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '10px'
                      }}>
                        <div>
                          <strong style={{ color: '#991b1b' }}>Targeted Class:</strong> Sem {displaySem || 'N/A'}{' '}
                          {selectedSess.division && String(selectedSess.division).trim().toUpperCase() !== 'ALL'
                            ? `(Division ${selectedSess.division})`
                            : '(All Divisions)'}
                        </div>
                        {selectedSess.subject && (
                          <div style={{ fontWeight: '800', color: '#dc2626', display: 'inline-flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap' }}>
                            📚 {selectedSess.subject}
                          </div>
                        )}
                      </div>
                    )}

                    {!hasStartedSessions ? (
                      <div style={{ color: '#64748b', textAlign: 'center', padding: '40px 0' }}>
                        <p style={{ fontSize: '1rem', fontWeight: '700', marginBottom: '6px', color: '#0f172a' }}>No session started today yet.</p>
                        <p style={{ fontSize: '0.85rem', color: '#64748b' }}>Start a QR Code or OTP session from the dashboard to view absent students.</p>
                      </div>
                    ) : absentList.length === 0 ? (
                      <p style={{ color: '#16a34a', textAlign: 'center', padding: '30px 0', fontWeight: '600', fontSize: '0.95rem' }}>
                        {studentsList.length === 0 ? 'Loading students list...' : 'All students in targeted class are present for this session!'}
                      </p>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', maxHeight: '55vh', overflowY: 'auto', paddingRight: '4px' }}>
                        {absentList.map((s, i) => {
                          const enrollKey = String(s.enrollment_no || '').trim().toLowerCase();
                          const rejLog = rejectedLogsMap.get(enrollKey);
                          return (
                            <div key={s.id || enrollKey || i} style={{
                              display: 'flex', alignItems: 'center', gap: '12px',
                              padding: '12px 14px', borderRadius: '12px',
                              background: '#fef2f2', border: '1px solid #fecaca'
                            }}>
                              <div style={{
                                width: '32px', height: '32px', borderRadius: '50%',
                                background: '#dc2626', display: 'flex',
                                alignItems: 'center', justifyContent: 'center',
                                fontSize: '0.8rem', fontWeight: '800', color: '#ffffff', flexShrink: 0
                              }}>{i + 1}</div>
                              <div style={{ flex: 1 }}>
                                <div style={{ fontWeight: '700', color: '#0f172a', fontSize: '0.9rem' }}>{s.name}</div>
                                <div style={{ fontSize: '0.78rem', color: '#475569' }}>
                                  {s.roll_no ? `Roll: ${s.roll_no} • ` : ''}{s.course} Sem {s.semester}{s.division ? ` (Div ${s.division})` : ''}
                                  {s.mobile ? ` • Ph: ${s.mobile}` : ''}
                                </div>
                              </div>
                              <div style={{ textAlign: 'right' }}>
                                <div style={{ fontSize: '0.78rem', color: '#dc2626', fontWeight: '700' }}>
                                  {rejLog ? `✗ Rejected (${rejLog.status || 'Failed'})` : '✗ Absent'}
                                </div>
                                {rejLog?.time && (
                                  <div style={{ fontSize: '0.72rem', color: '#64748b' }}>Attempt: {rejLog.time}</div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </>
                );
              })()}

              {/* Active Session Modal */}
              {dashModal === 'session' && (
                <>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '20px' }}>
                    <Clock size={24} color={activeQrSessionDetails || activeOtpDetails ? '#16a34a' : '#94a3b8'} />
                    <h2 style={{ fontSize: '1.4rem', fontWeight: '800', color: '#0f172a', margin: 0 }}>Active Session</h2>
                    {(activeQrSessionDetails || activeOtpDetails) && (
                      <span style={{
                        marginLeft: 'auto', fontSize: '0.75rem', fontWeight: '700',
                        padding: '3px 10px', borderRadius: '20px',
                        background: '#dcfce7', border: '1px solid #86efac', color: '#15803d'
                      }}>● LIVE</span>
                    )}
                  </div>

                  {!activeQrSessionDetails && !activeOtpDetails && (
                    <div style={{ textAlign: 'center', padding: '40px 0', color: '#64748b' }}>
                      <Clock size={40} style={{ opacity: 0.3, margin: '0 auto 16px' }} />
                      <p style={{ fontWeight: '600', color: '#334155' }}>No active session running.</p>
                      <p style={{ fontSize: '0.85rem', marginTop: '8px', color: '#64748b' }}>Generate a QR or OTP from Dashboard to start a session.</p>
                    </div>
                  )}

                  {activeQrSessionDetails && (
                    <div style={{ textAlign: 'center' }}>
                      <div style={{
                        display: 'inline-block', padding: '5px 16px', borderRadius: '20px',
                        background: '#f3e8ff', border: '1px solid #d8b4fe',
                        color: '#7e22ce', fontSize: '0.8rem', fontWeight: '800', marginBottom: '12px'
                      }}>ROTATING QR SESSION</div>
                      {activeQrSessionDetails.semester && (
                        <div style={{ fontSize: '0.9rem', fontWeight: '700', color: '#334155', marginBottom: '16px' }}>
                          Target: Sem {activeQrSessionDetails.semester} {(activeQrSessionDetails.division && activeQrSessionDetails.division !== 'ALL') ? `• Div ${activeQrSessionDetails.division}` : '• All Divisions'}
                        </div>
                      )}
                      <div style={{
                        background: '#ffffff', borderRadius: '20px', padding: '18px',
                        display: 'inline-block', boxShadow: '0 8px 30px rgba(0,0,0,0.08)', border: '1px solid #e2e8f0', margin: '0 auto 20px'
                      }}>
                        <canvas ref={qrCanvasRef} className="faculty-qr-canvas" />
                      </div>
                      <div style={{ fontSize: '0.92rem', color: '#475569', marginBottom: '8px' }}>
                        Token <strong style={{ color: '#0f172a' }}>{tokenIndex + 1}</strong> of {activeQrSessionDetails?.tokens?.length || 8} • Rotates every {activeQrSessionDetails?.qr_time || qrCodeTime || 10}s
                      </div>
                      <div style={{
                        fontSize: '2.5rem', fontWeight: '800', color: '#9333ea',
                        fontFamily: 'monospace', letterSpacing: '2px', marginBottom: '4px'
                      }}>{qrSessionTimer}s</div>
                      <div style={{ fontSize: '0.85rem', color: '#64748b', fontWeight: '500' }}>Session time remaining</div>
                    </div>
                  )}

                  {activeOtpDetails && (() => {
                    const modalOtpTokens = (Array.isArray(activeOtpDetails.otpTokens) && activeOtpDetails.otpTokens.length > 0)
                      ? activeOtpDetails.otpTokens
                      : [activeOtpDetails.otp];
                    const modalCurrentOtp = modalOtpTokens[Math.min(otpTokenIndex, modalOtpTokens.length - 1)] || activeOtpDetails.otp;
                    const modalTotalSecs = activeOtpDetails.session_seconds || Math.round((activeOtpDetails.session_minutes || sessionTimeMinutes || 2) * 60);
                    return (
                      <div style={{ textAlign: 'center' }}>
                        <div style={{
                          display: 'inline-block', padding: '5px 16px', borderRadius: '20px',
                          background: '#dbeafe', border: '1px solid #93c5fd',
                          color: '#1d4ed8', fontSize: '0.8rem', fontWeight: '800', marginBottom: '12px'
                        }}>{modalOtpTokens.length > 1 ? 'ROTATING OTP SESSION' : 'LIVE OTP SESSION'}</div>
                        {activeOtpDetails.semester && (
                          <div style={{ fontSize: '0.9rem', fontWeight: '700', color: '#334155', marginBottom: '16px' }}>
                            Target: Sem {activeOtpDetails.semester} {(activeOtpDetails.division && activeOtpDetails.division !== 'ALL') ? `• Div ${activeOtpDetails.division}` : '• All Divisions'} {activeOtpDetails.subject ? `• 📚 ${activeOtpDetails.subject}` : ''}
                          </div>
                        )}
                        <div style={{
                          fontSize: '3.2rem', fontWeight: '800', letterSpacing: '10px',
                          color: '#2563eb', fontFamily: 'monospace', margin: '20px 0'
                        }}>{modalCurrentOtp}</div>
                        {modalOtpTokens.length > 1 && (
                          <div style={{ fontSize: '0.88rem', color: '#475569', marginBottom: '8px' }}>
                            Code <strong style={{ color: '#0f172a' }}>{otpTokenIndex + 1}</strong> of {modalOtpTokens.length} • Regenerates in <strong>{Math.floor(otpRotateTimer / 60)}:{String(otpRotateTimer % 60).padStart(2, '0')}</strong>
                          </div>
                        )}
                        <div style={{ fontSize: '0.9rem', color: '#475569', marginBottom: '6px' }}>
                          Expires in
                        </div>
                        <div style={{ fontSize: '2.2rem', fontWeight: '800', color: '#d97706' }}>
                          {Math.floor(otpCountdown / 60)}:{String(otpCountdown % 60).padStart(2, '0')}
                        </div>
                        <div style={{
                          marginTop: '16px', height: '6px', borderRadius: '10px',
                          background: '#e2e8f0', overflow: 'hidden'
                        }}>
                          <div style={{
                            height: '100%', borderRadius: '10px',
                            background: 'linear-gradient(90deg, #2563eb, #9333ea)',
                            width: `${Math.min(100, (otpCountdown / modalTotalSecs) * 100)}%`,
                            transition: 'width 1s linear'
                          }} />
                        </div>
                      </div>
                    );
                  })()}
                </>
              )}
            </div>
          </div>
        )}
        {/* Left Sidebar (Photo 2 EduMark Style) */}
        <aside className={`admin-sidebar ${mobileMenuOpen ? 'open' : ''}`}>
          <SidebarCollapseButton />
          {/* Top Left Logo Box (Photo 2 Logo) */}
          <div className="admin-sidebar-brand">
            <div className="admin-logo-box">
              <GraduationCap size={24} color="#0f172a" strokeWidth={2.5} />
            </div>
            <div className="admin-brand-text">
              <span className="admin-brand-title">Edu<span className="brand-mark-accent">Mark</span></span>
              <span className="admin-brand-subtitle">Faculty Hub</span>
            </div>
          </div>

          {/* Navigation Items (Photo 2 Style) */}
          <nav className="admin-sidebar-nav">
            <SidebarNavSearch placeholder="Search..." />
            <button
              className={`admin-nav-item ${activeTab === 'dashboard' ? 'active' : ''}`}
              onClick={() => { setActiveTab('dashboard'); setMobileMenuOpen(false); }}
            >
              <LayoutGrid size={19} />
              <span>Dashboard</span>
            </button>

            <button
              className={`admin-nav-item ${activeTab === 'otp' ? 'active' : ''}`}
              onClick={() => { setActiveTab('otp'); setMobileMenuOpen(false); }}
            >
              <QrCode size={19} />
              <span>OTP/QR</span>
            </button>

            <button
              className={`admin-nav-item ${activeTab === 'manual' ? 'active' : ''}`}
              onClick={() => {
                setActiveTab('manual');
                setMobileMenuOpen(false);
                fetchTodaySessions();
                fetchLiveLogs();
                fetchTodayAllAttendance();
              }}
            >
              <ClipboardList size={19} />
              <span>Manual</span>
            </button>

            <button
              className={`admin-nav-item ${activeTab === 'leaves' ? 'active' : ''}`}
              onClick={() => { setActiveTab('leaves'); setMobileMenuOpen(false); fetchAllLeaves(); }}
            >
              <FileText size={19} />
              <span>Leave Request</span>
            </button>

            <button
              className={`admin-nav-item ${activeTab === 'attendance_logs' ? 'active' : ''}`}
              onClick={() => {
                setActiveTab('attendance_logs');
                setMobileMenuOpen(false);
                fetchTodaySessions();
                fetchLiveLogs();
              }}
            >
              <Folder size={19} />
              <span>Attendance Logs</span>
            </button>

            <button
              className={`admin-nav-item ${activeTab === 'reports' ? 'active' : ''}`}
              onClick={() => { setActiveTab('reports'); setMobileMenuOpen(false); }}
            >
              <BarChart3 size={19} />
              <span>Reports</span>
            </button>

            <button
              className={`admin-nav-item ${activeTab === 'settings' ? 'active' : ''}`}
              onClick={() => { setActiveTab('settings'); setMobileMenuOpen(false); }}
            >
              <KeyRound size={19} />
              <span>Settings</span>
            </button>
          </nav>

          {/* Sidebar Footer */}
          <div className="admin-sidebar-footer" style={{ position: 'relative' }}>
            {/* Role Switcher Dropdown (Photo 2) */}
            {canSwitchRole && roleMenuOpen && (
              <div
                ref={roleMenuRef}
                className="admin-role-menu-popup"
                style={{
                  position: 'absolute',
                  bottom: 'calc(100% + 8px)',
                  left: '12px',
                  right: '12px',
                  backgroundColor: '#002244',
                  border: '1.5px solid rgba(255, 255, 255, 0.15)',
                  borderRadius: '12px',
                  overflow: 'hidden',
                  boxShadow: '0 12px 32px rgba(0, 0, 0, 0.55)',
                  zIndex: 9999,
                  display: 'flex',
                  flexDirection: 'column'
                }}
              >
                {/* Option 1: ORG ADMIN */}
                <button
                  type="button"
                  onClick={() => {
                    setRoleMenuOpen(false);
                    if (onSwitchRole) onSwitchRole('admin');
                  }}
                  style={{
                    width: '100%',
                    padding: '12px 18px',
                    textAlign: 'left',
                    background: activeRole === 'admin' ? '#fbbf24' : 'transparent',
                    color: activeRole === 'admin' ? '#002d62' : '#ffffff',
                    fontWeight: '800',
                    fontSize: '0.85rem',
                    letterSpacing: '0.04em',
                    border: 'none',
                    borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    transition: 'all 0.15s ease',
                    textTransform: 'uppercase',
                    fontFamily: 'inherit'
                  }}
                  onMouseEnter={(e) => {
                    if (activeRole !== 'admin') e.currentTarget.style.background = 'rgba(255, 255, 255, 0.08)';
                  }}
                  onMouseLeave={(e) => {
                    if (activeRole !== 'admin') e.currentTarget.style.background = 'transparent';
                  }}
                >
                  <span>ORG ADMIN</span>
                </button>

                {/* Option 2: FACULTY */}
                <button
                  type="button"
                  onClick={() => {
                    setRoleMenuOpen(false);
                    if (onSwitchRole) onSwitchRole('faculty');
                  }}
                  style={{
                    width: '100%',
                    padding: '12px 18px',
                    textAlign: 'left',
                    background: (activeRole || 'faculty') === 'faculty' ? '#fbbf24' : 'transparent',
                    color: (activeRole || 'faculty') === 'faculty' ? '#002d62' : '#ffffff',
                    fontWeight: '800',
                    fontSize: '0.85rem',
                    letterSpacing: '0.04em',
                    border: 'none',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    transition: 'all 0.15s ease',
                    textTransform: 'uppercase',
                    fontFamily: 'inherit'
                  }}
                  onMouseEnter={(e) => {
                    if ((activeRole || 'faculty') !== 'faculty') e.currentTarget.style.background = 'rgba(255, 255, 255, 0.08)';
                  }}
                  onMouseLeave={(e) => {
                    if ((activeRole || 'faculty') !== 'faculty') e.currentTarget.style.background = 'transparent';
                  }}
                >
                  <span>FACULTY</span>
                </button>
              </div>
            )}

            {/* User Profile Card */}
            <div
              ref={profileCardRef}
              className="admin-user-profile-card"
              onClick={() => {
                if (canSwitchRole) setRoleMenuOpen(prev => !prev);
              }}
              style={{
                cursor: canSwitchRole ? 'pointer' : 'default',
                userSelect: 'none',
                position: 'relative'
              }}
              title={canSwitchRole ? "Click to switch role (Admin / Faculty)" : undefined}
            >
              <div className="admin-user-avatar">
                <GraduationCap size={20} color="#0f172a" />
              </div>
              <div className="admin-user-details" style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                  <span className="admin-user-profile-name" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {activeUser?.name || user?.name || 'Administrative'}
                  </span>
                  {canSwitchRole && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        marginLeft: '6px',
                        color: '#ffffff',
                        transform: roleMenuOpen ? 'rotate(90deg)' : 'rotate(-90deg)',
                        transition: 'transform 0.2s ease',
                        flexShrink: 0
                      }}
                    >
                      <ChevronDown size={16} strokeWidth={2.5} color={theme === 'light' ? '#0f172a' : '#ffffff'} />
                    </div>
                  )}
                </div>
                <span className="admin-user-profile-email">{activeUser?.email || user?.email || 'admin@ljcca.edu'}</span>
              </div>
            </div>

            {/* Logout Button */}
            <button className="admin-logout-btn" onClick={onLogout}>
              <LogOut size={16} />
              <span>Sign Out</span>
            </button>
          </div>
        </aside>

        {/* Main Content Workspace */}
        <div className="admin-main-wrapper content-light">
          <header
            className={`admin-top-header-banner ${activeTab === 'dashboard' ? 'dashboard-header-tall' : ''}`}
            style={{ background: 'linear-gradient(90deg, #003366 0%, #004080 50%, #003366 100%)' }}
          >
            <div className="admin-banner-content">
              <div className="admin-header-title-row" style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                {!showFloatingMobileMenu && (
                  <button
                    type="button"
                    className="admin-side-menu-top-btn"
                    onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                    title={mobileMenuOpen ? "Close Side Menu" : "Open Side Menu"}
                  >
                    {mobileMenuOpen ? (
                      <X size={22} color={theme === 'light' ? '#0f172a' : '#ffffff'} strokeWidth={2.5} />
                    ) : (
                      <Menu size={22} color={theme === 'light' ? '#0f172a' : '#ffffff'} strokeWidth={2.5} />
                    )}
                  </button>
                )}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <h1 className="admin-banner-title">
                    {activeTab === 'dashboard' ? 'Faculty Dashboard' :
                      activeTab === 'otp' ? 'OTP & QR Session' :
                        activeTab === 'manual' ? 'Manual Attendance' :
                          activeTab === 'attendance_logs' ? 'Attendance Logs' :
                            activeTab === 'reports' ? 'Attendance Reports' :
                              activeTab === 'leaves' ? 'Leave Request' :
                                activeTab === 'settings' ? 'Profile & Settings' : 'Faculty Dashboard'}
                  </h1>
                  <p className="admin-banner-subtitle" style={{ margin: 0 }}>
                    Welcome back, <strong className="admin-banner-username">{activeUser?.name || 'Faculty Member'}</strong> 👋
                  </p>
                </div>
              </div>
            </div>

            {(activeQrSessionDetails || activeOtpDetails) && (
              <span style={{
                fontSize: '0.75rem',
                fontWeight: '700',
                padding: '4px 12px',
                borderRadius: '20px',
                background: 'rgba(34,197,94,0.15)',
                border: '1px solid rgba(34,197,94,0.4)',
                color: '#4ade80',
                display: 'flex',
                alignItems: 'center',
                gap: '6px'
              }}>
                <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#4ade80', animation: 'pulse 1.5s infinite' }} />
                LIVE
              </span>
            )}
          </header>

          {/* Main Scrollable Content Workspace */}
          <main className="admin-main-content">
            {activeTab === 'dashboard' && (
              <div style={{ ...styles.tabContent, gap: isMobile ? '16px' : '24px' }}>
                {/* Statistics Grid */}
                <div className="grid-4-cols" style={{ marginBottom: isMobile ? '10px' : '20px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: isMobile ? '12px' : '16px' }}>

                  {/* Present Today - Clickable (Styled like Photo 2) */}
                  <div
                    className="stat-card-hover"
                    style={{
                      background: '#ffffff',
                      border: '1px solid #e2e8f0',
                      borderRadius: '20px',
                      padding: '24px 22px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '16px',
                      boxShadow: '0 4px 20px rgba(0, 0, 0, 0.03)',
                      cursor: 'pointer',
                      transition: 'all 0.2s ease-in-out',
                      minHeight: '135px'
                    }}
                    onClick={() => setDashModal('present')}
                  >
                    <div style={{
                      background: 'linear-gradient(135deg, #09355c, #0f4c81)',
                      color: '#ffffff',
                      width: '58px',
                      height: '58px',
                      borderRadius: '18px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      boxShadow: '0 6px 14px rgba(9, 53, 92, 0.3)',
                      flexShrink: 0
                    }}>
                      <Users size={28} color="#ffffff" />
                    </div>
                    <div>
                      <span style={{
                        fontSize: '1.2rem',
                        color: '#0f172a',
                        fontWeight: '800',
                        display: 'block',
                        lineHeight: 1.2,
                        letterSpacing: '-0.01em',
                        fontFamily: "'Inter', system-ui, -apple-system, sans-serif"
                      }}>
                        Present Today
                      </span>
                      <div style={{
                        fontSize: '0.82rem',
                        color: '#2563eb',
                        fontWeight: '600',
                        marginTop: '6px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px'
                      }}>
                        Click to view session <span>→</span>
                      </div>
                    </div>
                  </div>

                  {/* Absent Today - Clickable (Styled like Photo 2) */}
                  <div
                    className="stat-card-hover"
                    style={{
                      background: '#ffffff',
                      border: '1px solid #e2e8f0',
                      borderRadius: '20px',
                      padding: '24px 22px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '16px',
                      boxShadow: '0 4px 20px rgba(0, 0, 0, 0.03)',
                      cursor: 'pointer',
                      transition: 'all 0.2s ease-in-out',
                      minHeight: '135px'
                    }}
                    onClick={() => setDashModal('absent')}
                  >
                    <div style={{
                      background: 'linear-gradient(135deg, #991b1b, #dc2626)',
                      color: '#ffffff',
                      width: '58px',
                      height: '58px',
                      borderRadius: '18px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      boxShadow: '0 6px 14px rgba(153, 27, 27, 0.3)',
                      flexShrink: 0
                    }}>
                      <UserX size={28} color="#ffffff" />
                    </div>
                    <div>
                      <span style={{
                        fontSize: '1.2rem',
                        color: '#0f172a',
                        fontWeight: '800',
                        display: 'block',
                        lineHeight: 1.2,
                        letterSpacing: '-0.01em',
                        fontFamily: "'Inter', system-ui, -apple-system, sans-serif"
                      }}>
                        Absent Today
                      </span>
                      <div style={{
                        fontSize: '0.82rem',
                        color: '#dc2626',
                        fontWeight: '600',
                        marginTop: '6px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px'
                      }}>
                        Click to view session <span>→</span>
                      </div>
                    </div>
                  </div>

                  {/* Leave Request - Clickable (3rd Card) */}
                  <div
                    className="stat-card-hover"
                    style={{
                      background: '#ffffff',
                      border: '1px solid #e2e8f0',
                      borderRadius: '20px',
                      padding: '24px 22px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '16px',
                      boxShadow: '0 4px 20px rgba(0, 0, 0, 0.03)',
                      cursor: 'pointer',
                      transition: 'all 0.2s ease-in-out',
                      minHeight: '135px'
                    }}
                    onClick={() => { setActiveTab('leaves'); fetchAllLeaves(); }}
                  >
                    <div style={{
                      background: 'linear-gradient(135deg, #e69500, #f59e0b)',
                      color: '#ffffff',
                      width: '58px',
                      height: '58px',
                      borderRadius: '18px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      boxShadow: '0 6px 14px rgba(230, 149, 0, 0.3)',
                      flexShrink: 0
                    }}>
                      <FileText size={28} color="#ffffff" />
                    </div>
                    <div>
                      <span style={{
                        fontSize: '1.2rem',
                        color: '#0f172a',
                        fontWeight: '800',
                        display: 'block',
                        lineHeight: 1.2,
                        letterSpacing: '-0.01em',
                        fontFamily: "'Inter', system-ui, -apple-system, sans-serif"
                      }}>
                        Leave Request
                      </span>
                      <div style={{
                        fontSize: '0.82rem',
                        color: '#d97706',
                        fontWeight: '600',
                        marginTop: '6px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px'
                      }}>
                        Click to view leave request <span>→</span>
                      </div>
                    </div>
                  </div>

                  {/* Analytics - Clickable (4th Card) */}
                  <div
                    className="stat-card-hover"
                    style={{
                      background: '#ffffff',
                      border: '1px solid #e2e8f0',
                      borderRadius: '20px',
                      padding: '24px 22px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '16px',
                      boxShadow: '0 4px 20px rgba(0, 0, 0, 0.03)',
                      cursor: 'pointer',
                      transition: 'all 0.2s ease-in-out',
                      minHeight: '135px'
                    }}
                    onClick={() => setActiveTab('reports')}
                  >
                    <div style={{
                      background: 'linear-gradient(135deg, #00a86b, #059669)',
                      color: '#ffffff',
                      width: '58px',
                      height: '58px',
                      borderRadius: '18px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      boxShadow: '0 6px 14px rgba(0, 168, 107, 0.3)',
                      flexShrink: 0
                    }}>
                      <TrendingUp size={28} color="#ffffff" strokeWidth={2.5} />
                    </div>
                    <div>
                      <span style={{
                        fontSize: '1.2rem',
                        color: '#0f172a',
                        fontWeight: '800',
                        display: 'block',
                        lineHeight: 1.2,
                        letterSpacing: '-0.01em',
                        fontFamily: "'Inter', system-ui, -apple-system, sans-serif"
                      }}>
                        Analytics
                      </span>
                      <div style={{
                        fontSize: '0.82rem',
                        color: '#00a86b',
                        fontWeight: '600',
                        marginTop: '6px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px'
                      }}>
                        View insights and analytics <span>→</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Middle Row: QR Sessions Run, Active Session & Session Controllers */}
                <div style={{ marginBottom: '20px', display: 'grid', gridTemplateColumns: isMobile ? '100%' : 'repeat(3, 1fr)', gap: isMobile ? '12px' : '16px' }}>

                  {/* Column 1: QR Sessions Run */}
                  <div className="glass-panel" style={styles.statCard}>
                    <div style={styles.statHeader}>
                      <span style={styles.statLabel}>QR Sessions Run</span>
                      <QrCode size={20} color="#a855f7" />
                    </div>
                    <div style={styles.statVal}>{qrSessionsRunCount} / {qrDailyLimit}</div>
                    <div style={{
                      ...styles.statSubText,
                      color: remainingQrSessions === 0 ? '#ef4444' : 'var(--text-secondary)',
                      fontWeight: remainingQrSessions === 0 ? '600' : '500'
                    }}>
                      {remainingQrSessions > 0
                        ? `${remainingQrSessions} session${remainingQrSessions === 1 ? '' : 's'} remaining today`
                        : `Daily limit reached (${qrDailyLimit} / ${qrDailyLimit})`}
                    </div>
                  </div>

                  {/* Column 2: Active Session (Moved between QR Sessions & Session Controllers) */}
                  <div
                    className="glass-panel stat-card-hover"
                    style={{
                      ...styles.statCard,
                      cursor: 'pointer',
                      transition: 'all 0.2s ease-in-out',
                      border: (activeQrSessionDetails || activeOtpDetails) ? '1px solid rgba(34, 197, 94, 0.3)' : '1px solid rgba(255, 255, 255, 0.1)',
                      background: (activeQrSessionDetails || activeOtpDetails) ? 'linear-gradient(135deg, rgba(3, 25, 54, 0.85), rgba(34, 197, 94, 0.08))' : 'rgba(3, 25, 54, 0.85)',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      minHeight: '150px'
                    }}
                    onClick={() => setDashModal('session')}
                  >
                    <div style={{ ...styles.statHeader, marginBottom: '14px' }}>
                      <span style={{ ...styles.statLabel, textTransform: 'uppercase', letterSpacing: '0.5px', fontSize: '0.78rem', color: (activeQrSessionDetails || activeOtpDetails) ? '#4ade80' : 'var(--text-secondary)', fontWeight: '700' }}>Active Session</span>
                      <div style={{ width: '38px', height: '38px', borderRadius: '10px', background: (activeQrSessionDetails || activeOtpDetails) ? 'rgba(34, 197, 94, 0.15)' : 'rgba(255, 255, 255, 0.05)', border: (activeQrSessionDetails || activeOtpDetails) ? '1px solid rgba(34, 197, 94, 0.3)' : '1px solid rgba(255, 255, 255, 0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <Clock size={20} color={activeQrSessionDetails || activeOtpDetails ? '#4ade80' : 'var(--text-muted)'} />
                      </div>
                    </div>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <div style={{ ...styles.statVal, fontSize: '2.2rem', fontWeight: '800', color: 'var(--text-primary)' }}>
                          {activeQrSessionDetails ? 'QR' : activeOtpDetails ? 'OTP' : 'None'}
                        </div>
                        {(activeQrSessionDetails || activeOtpDetails) && (
                          <span style={{
                            fontSize: '0.72rem', fontWeight: '700', padding: '3px 10px',
                            borderRadius: '20px', background: 'rgba(34,197,94,0.2)',
                            border: '1px solid rgba(34,197,94,0.4)', color: '#4ade80',
                            letterSpacing: '0.5px'
                          }}>
                            ● LIVE
                          </span>
                        )}
                      </div>
                      <div style={{ ...styles.statSubText, fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                        {activeQrSessionDetails
                          ? `QR active • ${qrSessionTimer}s remaining`
                          : activeOtpDetails
                            ? `OTP active • ${otpCountdown}s remaining`
                            : 'No session running'}
                      </div>
                    </div>
                    <div style={{ marginTop: '14px', paddingTop: '10px', borderTop: '1px solid rgba(255, 255, 255, 0.06)', fontSize: '0.78rem', color: '#4ade80', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      Click to view session <span>→</span>
                    </div>
                  </div>

                  {/* Column 3: Session Controllers */}
                  <div className="glass-panel" style={styles.cardPadding}>
                    <h3 style={styles.cardTitle}>Session Controllers</h3>
                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', marginBottom: '20px' }}>
                      Generate dynamic, high-security codes to mark class attendance.
                    </p>

                    <div className="button-stack-row" style={styles.buttonStackRow}>
                      <button
                        onClick={() => openSemesterModal('qr')}
                        className="btn btn-primary"
                        disabled={!!activeQrSessionDetails || !!activeOtpDetails || !qrGenerationEnabled || qrSessionsRunCount >= qrDailyLimit}
                        style={{ flex: 1, gap: '8px' }}
                      >
                        <QrCode size={18} />
                        Generate Live QR Code
                      </button>
                      <button
                        onClick={() => openSemesterModal('otp')}
                        className="btn btn-secondary"
                        disabled={!!activeQrSessionDetails || !!activeOtpDetails || !qrGenerationEnabled || otpRemaining === 0}
                        style={{ flex: 1, gap: '8px' }}
                      >
                        <KeyRound size={18} />
                        Generate OTP
                      </button>
                    </div>
                    {otpRemaining === 0 && (
                      <p style={{ color: '#ef4444', fontSize: '0.8rem', marginTop: '10px', textAlign: 'center' }}>
                        Daily maximum limit of {qrDailyLimit} OTP session{qrDailyLimit === 1 ? '' : 's'} reached.
                      </p>
                    )}
                    {qrSessionsRunCount >= qrDailyLimit && (
                      <p style={{ color: '#ef4444', fontSize: '0.8rem', marginTop: '10px', textAlign: 'center', fontWeight: '500' }}>
                        Daily maximum limit of {qrDailyLimit} QR session{qrDailyLimit === 1 ? '' : 's'} reached.
                      </p>
                    )}
                    {!qrGenerationEnabled && (
                      <p style={{ color: '#ef4444', fontSize: '0.82rem', marginTop: '10px', textAlign: 'center', fontWeight: '500' }}>
                        ⚠️ QR &amp; OTP attendance session generation is currently disabled by Admin.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* ===== OTP & QR SESSION TAB ===== */}
            {activeTab === 'otp' && (
              <div style={styles.tabContent}>
                {/* Generator Controls at top */}
                <div className="glass-panel" style={{ ...styles.cardPadding, padding: isMobile ? '16px 14px' : '28px', marginBottom: '20px' }}>
                  <div className="mobile-stack-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px' }}>
                    <div>
                      <h3 style={styles.cardTitle}>Session Controllers</h3>
                      <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginTop: '4px' }}>
                        Generate dynamic, high-security QR or OTP codes for class attendance.
                      </p>
                    </div>
                    <div className="button-stack-row" style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                      <button
                        onClick={() => openSemesterModal('qr')}
                        className="btn btn-primary"
                        disabled={!!activeQrSessionDetails || !!activeOtpDetails || !qrGenerationEnabled || qrSessionsRunCount >= qrDailyLimit}
                        style={{ gap: '8px', padding: '10px 20px' }}
                      >
                        <QrCode size={18} />
                        Generate Live QR Code
                      </button>
                      <button
                        onClick={() => openSemesterModal('otp')}
                        className="btn btn-secondary"
                        disabled={!!activeQrSessionDetails || !!activeOtpDetails || !qrGenerationEnabled || otpRemaining === 0}
                        style={{ gap: '8px', padding: '10px 20px' }}
                      >
                        <KeyRound size={18} />
                        Generate OTP
                      </button>
                    </div>
                  </div>

                  {/* Limit Warnings */}
                  <div style={{ display: 'flex', gap: '20px', marginTop: '16px', flexWrap: 'wrap', borderTop: '1px solid rgba(255,255,255,0.06)', paddingTop: '12px' }}>
                    <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                      QR Sessions Today: <strong style={{ color: qrSessionsRunCount >= qrDailyLimit ? '#ef4444' : '#4ade80' }}>{qrSessionsRunCount} / {qrDailyLimit}</strong> ({remainingQrSessions > 0 ? `${remainingQrSessions} remaining` : 'Limit reached'})
                    </span>
                    <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                      OTP Remaining Today: <strong style={{ color: otpRemaining === 0 ? '#ef4444' : '#60a5fa' }}>{otpRemaining} / {qrDailyLimit}</strong>
                    </span>
                    {!qrGenerationEnabled && (
                      <span style={{ fontSize: '0.82rem', color: '#ef4444', fontWeight: '600' }}>
                        ⚠️ QR &amp; OTP session generation disabled by Admin
                      </span>
                    )}
                  </div>
                </div>

                {/* Main Content Area: Centered Live Session Screen */}
                <div style={{ display: 'flex', justifyContent: 'center', width: '100%' }}>
                  <div className="glass-panel" style={{
                    ...styles.cardPadding,
                    padding: isMobile ? '20px 16px' : '36px 32px',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: '100%',
                    maxWidth: '720px',
                    borderRadius: '20px'
                  }}>
                    <h3 style={{ ...styles.cardTitle, width: '100%', textAlign: 'center', marginBottom: '20px', fontSize: '1.25rem' }}>
                      Live Session Screen
                    </h3>

                    {activeQrSessionDetails ? (
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '14px', width: '100%' }}>
                        <div style={{
                          display: 'inline-block',
                          padding: '6px 22px',
                          borderRadius: '30px',
                          background: 'rgba(168, 85, 247, 0.12)',
                          border: '1px solid rgba(168, 85, 247, 0.35)',
                          color: '#c084fc',
                          fontSize: '0.82rem',
                          fontWeight: '700',
                          letterSpacing: '0.06em',
                          textTransform: 'uppercase'
                        }}>
                          ROTATING QR SESSION
                        </div>

                        <div style={{ fontSize: '0.98rem', fontWeight: '600', color: 'var(--text-primary)', textAlign: 'center', marginBottom: '4px' }}>
                          Target: Sem {activeQrSessionDetails.semester || '1'} • {(activeQrSessionDetails.division && activeQrSessionDetails.division !== 'ALL') ? `Div ${activeQrSessionDetails.division}` : 'All Divisions'} {activeQrSessionDetails.subject ? `• 📚 ${activeQrSessionDetails.subject}` : ''}
                        </div>

                        {/* White Rounded Box for QR Code */}
                        <div style={{
                          padding: '24px',
                          background: '#ffffff',
                          borderRadius: '24px',
                          display: 'flex',
                          justifyContent: 'center',
                          alignItems: 'center',
                          boxShadow: '0 12px 36px rgba(168, 85, 247, 0.25)',
                          marginBottom: '8px'
                        }}>
                          <canvas ref={qrDashboardCanvasRef} className="faculty-qr-canvas" />
                        </div>

                        {/* Stats Row: Session Expires & Token Rotates */}
                        <div style={{ display: 'flex', justifyContent: 'center', gap: '48px', width: '100%', marginBottom: '4px' }}>
                          <div style={{ textAlign: 'center' }}>
                            <span style={{ fontSize: '0.82rem', color: '#94a3b8', fontWeight: '600', display: 'block', marginBottom: '4px' }}>
                              Session Expires
                            </span>
                            <div style={{ fontSize: '1.8rem', fontWeight: '800', color: 'var(--text-primary)', fontFamily: "'Inter', sans-serif" }}>
                              {Math.floor(qrSessionTimer / 60)}:{String(qrSessionTimer % 60).padStart(2, '0')}
                            </div>
                          </div>

                          <div style={{ textAlign: 'center' }}>
                            <span style={{ fontSize: '0.82rem', color: '#94a3b8', fontWeight: '600', display: 'block', marginBottom: '4px' }}>
                              Token Rotates
                            </span>
                            <div style={{ fontSize: '1.8rem', fontWeight: '800', color: 'var(--text-primary)', fontFamily: "'Inter', sans-serif" }}>
                              {qrCodeTimer}s
                            </div>
                          </div>
                        </div>

                        {/* Subtitle note */}
                        <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', textAlign: 'center', margin: '0 0 12px 0' }}>
                          Token index {(tokenIndex || 0) + 1} of {activeQrSessionDetails?.tokens?.length || 20} is active. Keep this screen visible to the class.
                        </p>

                        {/* End Current Session Button (Red Glass Style) */}
                        <button
                          type="button"
                          onClick={handleEndCurrentQrSession}
                          style={{
                            width: '100%',
                            maxWidth: '440px',
                            padding: '13px 24px',
                            borderRadius: '14px',
                            border: '1.5px solid rgba(239, 68, 68, 0.45)',
                            background: 'linear-gradient(135deg, rgba(239, 68, 68, 0.14) 0%, rgba(220, 38, 38, 0.26) 100%)',
                            backdropFilter: 'blur(16px)',
                            WebkitBackdropFilter: 'blur(16px)',
                            color: '#ef4444',
                            fontSize: '0.94rem',
                            fontWeight: '700',
                            letterSpacing: '0.02em',
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '8px',
                            transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
                            boxShadow: '0 4px 20px -2px rgba(239, 68, 68, 0.22), inset 0 1px 1px 0 rgba(255, 255, 255, 0.35)'
                          }}
                          onMouseEnter={(e) => {
                            e.currentTarget.style.background = 'linear-gradient(135deg, rgba(239, 68, 68, 0.26) 0%, rgba(220, 38, 38, 0.42) 100%)';
                            e.currentTarget.style.borderColor = 'rgba(239, 68, 68, 0.75)';
                            e.currentTarget.style.boxShadow = '0 6px 24px -2px rgba(239, 68, 68, 0.42), inset 0 1px 1px 0 rgba(255, 255, 255, 0.5)';
                            e.currentTarget.style.transform = 'translateY(-1px)';
                            e.currentTarget.style.color = '#ef4444';
                          }}
                          onMouseLeave={(e) => {
                            e.currentTarget.style.background = 'linear-gradient(135deg, rgba(239, 68, 68, 0.14) 0%, rgba(220, 38, 38, 0.26) 100%)';
                            e.currentTarget.style.borderColor = 'rgba(239, 68, 68, 0.45)';
                            e.currentTarget.style.boxShadow = '0 4px 20px -2px rgba(239, 68, 68, 0.22), inset 0 1px 1px 0 rgba(255, 255, 255, 0.35)';
                            e.currentTarget.style.transform = 'translateY(0)';
                            e.currentTarget.style.color = '#ef4444';
                          }}
                          onMouseDown={(e) => {
                            e.currentTarget.style.transform = 'translateY(1px) scale(0.99)';
                            e.currentTarget.style.color = '#ef4444';
                          }}
                          onFocus={(e) => {
                            e.currentTarget.style.color = '#ef4444';
                          }}
                        >
                          <XCircle size={17} style={{ strokeWidth: 2.3 }} />
                          End Current Session
                        </button>
                      </div>
                    ) : activeOtpDetails ? (() => {
                      const otpTokensArr = (Array.isArray(activeOtpDetails.otpTokens) && activeOtpDetails.otpTokens.length > 0)
                        ? activeOtpDetails.otpTokens
                        : [activeOtpDetails.otp];
                      const currentLiveOtp = otpTokensArr[Math.min(otpTokenIndex, otpTokensArr.length - 1)] || activeOtpDetails.otp;
                      const isRotatingOtp = otpTokensArr.length > 1;
                      const otpIntervalSec = activeOtpDetails.otp_time || Math.round((otpTimeMinutes || 1) * 60);
                      const otpMinsPart = Math.floor(otpIntervalSec / 60);
                      const otpSecsPart = otpIntervalSec % 60;
                      const otpIntervalLabel = (otpMinsPart > 0 && otpSecsPart > 0)
                        ? `${otpMinsPart} min ${otpSecsPart} sec`
                        : (otpMinsPart > 0 ? `${otpMinsPart} min` : `${otpSecsPart} sec`);
                      return (
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '14px', width: '100%' }}>
                          <div style={{
                            display: 'inline-block',
                            padding: '6px 22px',
                            borderRadius: '30px',
                            background: 'rgba(37, 99, 235, 0.14)',
                            border: '1px solid rgba(59, 130, 246, 0.4)',
                            color: '#3b82f6',
                            fontSize: '0.82rem',
                            fontWeight: '700',
                            letterSpacing: '0.06em',
                            textTransform: 'uppercase'
                          }}>
                            {isRotatingOtp ? 'ROTATING OTP SESSION' : 'LIVE OTP SESSION'}
                          </div>

                          <div style={{ fontSize: '0.98rem', fontWeight: '600', color: 'var(--text-primary)', textAlign: 'center', marginBottom: '4px' }}>
                            Target: Sem {activeOtpDetails.semester || '1'} • {(activeOtpDetails.division && activeOtpDetails.division !== 'ALL') ? `Div ${activeOtpDetails.division}` : 'All Divisions'} {activeOtpDetails.subject ? `• 📚 ${activeOtpDetails.subject}` : ''}
                          </div>

                          {/* White Rounded Box for 6-Digit OTP */}
                          <div style={{
                            padding: isMobile ? '22px 20px' : '28px 44px',
                            background: '#ffffff',
                            borderRadius: '24px',
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'center',
                            alignItems: 'center',
                            boxShadow: '0 12px 36px rgba(37, 99, 235, 0.22)',
                            border: '1px solid rgba(59, 130, 246, 0.2)',
                            marginBottom: '8px',
                            minWidth: isMobile ? '240px' : '300px'
                          }}>
                            <span style={{ fontSize: '0.74rem', fontWeight: '700', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.12em', marginBottom: '8px' }}>
                              6-Digit Attendance OTP
                            </span>
                            <div style={{
                              fontSize: isMobile ? '2.4rem' : '3.3rem',
                              fontWeight: '800',
                              letterSpacing: isMobile ? '8px' : '12px',
                              paddingLeft: isMobile ? '8px' : '12px',
                              color: '#0f172a',
                              fontFamily: 'monospace'
                            }}>
                              {currentLiveOtp}
                            </div>
                          </div>

                          {/* Stats Row: Session Expires & OTP Regenerates */}
                          <div style={{ display: 'flex', justifyContent: 'center', gap: isRotatingOtp ? '48px' : '0px', width: '100%', marginBottom: '4px' }}>
                            <div style={{ textAlign: 'center' }}>
                              <span style={{ fontSize: '0.82rem', color: '#94a3b8', fontWeight: '600', display: 'block', marginBottom: '4px' }}>
                                Session Expires
                              </span>
                              <div style={{ fontSize: '1.8rem', fontWeight: '800', color: 'var(--text-primary)', fontFamily: "'Inter', sans-serif" }}>
                                {Math.floor(otpCountdown / 60)}:{String(otpCountdown % 60).padStart(2, '0')}
                              </div>
                            </div>

                            {isRotatingOtp && (
                              <div style={{ textAlign: 'center' }}>
                                <span style={{ fontSize: '0.82rem', color: '#94a3b8', fontWeight: '600', display: 'block', marginBottom: '4px' }}>
                                  OTP Regenerates
                                </span>
                                <div style={{ fontSize: '1.8rem', fontWeight: '800', color: 'var(--text-primary)', fontFamily: "'Inter', sans-serif" }}>
                                  {Math.floor(otpRotateTimer / 60)}:{String(otpRotateTimer % 60).padStart(2, '0')}
                                </div>
                              </div>
                            )}
                          </div>

                          <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', textAlign: 'center', margin: '0 0 12px 0' }}>
                            {isRotatingOtp
                              ? `OTP code ${otpTokenIndex + 1} of ${otpTokensArr.length} is active (regenerates every ${otpIntervalLabel}). Keep this screen visible to the class.`
                              : `Students in Sem ${activeOtpDetails.semester || '1'}${(activeOtpDetails.division && activeOtpDetails.division !== 'ALL') ? ` (Div ${activeOtpDetails.division})` : ''} can enter this OTP in their Student Portal.`}
                          </p>

                          {/* End Current Session Button (Red Glass Style) */}
                          <button
                            type="button"
                            onClick={handleEndCurrentQrSession}
                            style={{
                              width: '100%',
                              maxWidth: '440px',
                              padding: '13px 24px',
                              borderRadius: '14px',
                              border: '1.5px solid rgba(239, 68, 68, 0.45)',
                              background: 'linear-gradient(135deg, rgba(239, 68, 68, 0.14) 0%, rgba(220, 38, 38, 0.26) 100%)',
                              backdropFilter: 'blur(16px)',
                              WebkitBackdropFilter: 'blur(16px)',
                              color: '#ef4444',
                              fontSize: '0.94rem',
                              fontWeight: '700',
                              letterSpacing: '0.02em',
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: '8px',
                              transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
                              boxShadow: '0 4px 20px -2px rgba(239, 68, 68, 0.22), inset 0 1px 1px 0 rgba(255, 255, 255, 0.35)'
                            }}
                            onMouseEnter={(e) => {
                              e.currentTarget.style.background = 'linear-gradient(135deg, rgba(239, 68, 68, 0.26) 0%, rgba(220, 38, 38, 0.42) 100%)';
                              e.currentTarget.style.borderColor = 'rgba(239, 68, 68, 0.75)';
                              e.currentTarget.style.boxShadow = '0 6px 24px -2px rgba(239, 68, 68, 0.42), inset 0 1px 1px 0 rgba(255, 255, 255, 0.5)';
                              e.currentTarget.style.transform = 'translateY(-1px)';
                              e.currentTarget.style.color = '#ef4444';
                            }}
                            onMouseLeave={(e) => {
                              e.currentTarget.style.background = 'linear-gradient(135deg, rgba(239, 68, 68, 0.14) 0%, rgba(220, 38, 38, 0.26) 100%)';
                              e.currentTarget.style.borderColor = 'rgba(239, 68, 68, 0.45)';
                              e.currentTarget.style.boxShadow = '0 4px 20px -2px rgba(239, 68, 68, 0.22), inset 0 1px 1px 0 rgba(255, 255, 255, 0.35)';
                              e.currentTarget.style.transform = 'translateY(0)';
                              e.currentTarget.style.color = '#ef4444';
                            }}
                            onMouseDown={(e) => {
                              e.currentTarget.style.transform = 'translateY(1px) scale(0.99)';
                              e.currentTarget.style.color = '#ef4444';
                            }}
                          >
                            <XCircle size={17} style={{ strokeWidth: 2.3 }} />
                            End Current Session
                          </button>
                        </div>
                      );
                    })() : (
                      <div style={{ textAlign: 'center', padding: '40px 10px', width: '100%' }}>
                        <div style={{ width: '84px', height: '84px', borderRadius: '50%', background: 'rgba(251, 191, 36, 0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 20px', border: '1px solid rgba(251, 191, 36, 0.2)' }}>
                          <QrCode size={42} color="#a855f7" />
                        </div>
                        <h4 style={{ color: 'var(--text-primary)', marginBottom: '8px', fontWeight: 700, fontSize: '1.15rem' }}>No Active Session</h4>
                        <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', marginBottom: '0', lineHeight: 1.5, maxWidth: '360px', margin: '0 auto' }}>
                          Click "Generate Live QR Code" or "Generate OTP" above to start a live attendance session for your class.
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'attendance_logs' && (
              <div style={styles.tabContent}>
                <SemesterAttendanceMatrix
                  semNumber={facultyAssignedSemesters.length > 0 ? facultyAssignedSemesters[0] : "1"}
                  token={token}
                  isMobile={isMobile}
                  availableSemesters={facultyAssignedSemesters}
                  assignedSubjects={allFacultySubjects}
                  studentsList={studentsList}
                  liveLogs={liveLogs}
                  dateLogs={dateLogs}
                  qrSessionHistory={facultySessionsToday}
                />
              </div>
            )}

            {activeTab === 'reports' && (
              <div className="glass-panel" style={{ ...styles.cardPadding, padding: isMobile ? '12px 8px' : '28px' }}>
                <div className="mobile-stack-header" style={styles.flexSpaceBetween}>
                  <h2 style={styles.cardTitle}>Attendance Database Reports</h2>
                  <div style={styles.buttonStackRow}>
                    <button onClick={handleExportPDF} className="btn btn-success" style={{ gap: '8px' }}>
                      <Download size={14} />
                      PDF
                    </button>
                    <button onClick={handleExportExcel} className="btn btn-success" style={{ gap: '8px' }}>
                      <Download size={14} />
                      Excel
                    </button>
                    <button onClick={handleExportCSV} className="btn btn-success" style={{ gap: '8px' }}>
                      <Download size={14} />
                      CSV
                    </button>
                  </div>
                </div>

                {/* Filters */}
                <div style={styles.filterBar}>
                  <div style={styles.filterGroup}>
                    <label style={styles.filterLabel}>Report Type</label>
                    <select
                      value={reportType}
                      onChange={(e) => setReportType(e.target.value)}
                      style={styles.selectInput}
                    >
                      <option value="subject_wise" style={{ color: '#000' }}>Subject Wise Report</option>
                      <option value="subject_date_wise" style={{ color: '#000' }}>Subject Attendance with Dates</option>
                      <option value="semester_date_wise" style={{ color: '#000' }}>Semester Attendance with Dates</option>
                    </select>
                  </div>

                  {reportType === 'semester_date_wise' && (
                    <div style={styles.filterGroup}>
                      <label style={styles.filterLabel}>Select Semester</label>
                      <select
                        value={reportSemFilter}
                        onChange={(e) => setReportSemFilter(e.target.value)}
                        style={styles.selectInput}
                      >
                        {facultyAssignedSemesters.length > 0 ? (
                          facultyAssignedSemesters.map(sem => (
                            <option key={sem} value={sem} style={{ color: '#000' }}>Semester {sem}</option>
                          ))
                        ) : (
                          <option value="" style={{ color: '#000' }}>No Assigned Semester</option>
                        )}
                      </select>
                    </div>
                  )}

                  {(reportType === 'subject_wise' || reportType === 'subject_date_wise') && (
                    <div style={styles.filterGroup}>
                      <label style={styles.filterLabel}>Select Subject</label>
                      <select
                        value={reportSubjectFilter}
                        onChange={(e) => setReportSubjectFilter(e.target.value)}
                        style={styles.selectInput}
                      >
                        <option value="ALL" style={{ color: '#000' }}>All Subjects</option>
                        {uniqueSubjectList.map(sub => (
                          <option key={sub.name} value={sub.name} style={{ color: '#000' }}>{sub.name} (Sem {sub.semester})</option>
                        ))}
                      </select>
                    </div>
                  )}

                  {(reportType === 'subject_date_wise' || reportType === 'semester_date_wise') && (
                    <>
                      <div style={styles.filterGroup}>
                        <label style={styles.filterLabel}>Start Date</label>
                        <input
                          type="date"
                          value={reportStartDate}
                          onChange={(e) => setReportStartDate(e.target.value)}
                          style={styles.selectInput}
                        />
                      </div>
                      <div style={styles.filterGroup}>
                        <label style={styles.filterLabel}>End Date</label>
                        <input
                          type="date"
                          value={reportEndDate}
                          onChange={(e) => setReportEndDate(e.target.value)}
                          style={styles.selectInput}
                        />
                      </div>
                      <div style={styles.filterGroup}>
                        <label style={styles.filterLabel}>Division (Optional)</label>
                        <select
                          value={reportDivFilter}
                          onChange={(e) => setReportDivFilter(e.target.value)}
                          style={styles.selectInput}
                        >
                          <option value="ALL" style={{ color: '#000' }}>All Divisions</option>
                          <option value="A" style={{ color: '#000' }}>Div A</option>
                          <option value="B" style={{ color: '#000' }}>Div B</option>
                          <option value="C" style={{ color: '#000' }}>Div C</option>
                        </select>
                      </div>
                    </>
                  )}
                </div>

                {/* Faculty Assigned Summary Cards (Total Assign Department, Subject, Semester) */}
                {(() => {
                  const deptSet = new Set();
                  const addDeptTokens = (rawVal) => {
                    if (!rawVal) return;
                    const cleanStr = String(rawVal).split('||SUB:')[0].trim();
                    if (!cleanStr) return;
                    cleanStr.split(/[,/&]+/).forEach(part => {
                      const trimmed = part.trim().toUpperCase();
                      if (trimmed && trimmed !== '-' && trimmed !== 'ALL') {
                        deptSet.add(trimmed);
                      }
                    });
                  };

                  addDeptTokens(activeUser?.department || user?.department || fetchedFacultyUser?.department);
                  (allFacultySubjects || []).forEach(sub => {
                    if (!sub) return;
                    addDeptTokens(sub.department || sub.departmentName || sub.dept || sub.course);
                  });

                  const assignedDepartmentsCount = deptSet.size;
                  const assignedSubjectsCount = (uniqueSubjectList && uniqueSubjectList.length > 0)
                    ? uniqueSubjectList.length
                    : (allFacultySubjects?.length || 0);
                  const assignedSemestersCount = (facultyAssignedSemesters && facultyAssignedSemesters.length) || 0;

                  return (
                    <div className="admin-reports-stat-grid" style={{ marginTop: '20px' }}>
                      {/* 1. Total Assign Department */}
                      <div
                        className="glass-panel stat-card-v2"
                        style={{
                          background: '#ffffff',
                          border: '1.5px solid #e2e8f0',
                          boxShadow: '0 4px 16px rgba(15, 23, 42, 0.04)',
                          justifyContent: 'center'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                          <div
                            className="stat-card-badge"
                            style={{
                              background: 'linear-gradient(135deg, #e69500, #f59e0b)',
                              color: '#ffffff',
                              width: '48px',
                              height: '48px',
                              borderRadius: '14px',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              boxShadow: '0 6px 14px rgba(230, 149, 0, 0.25)',
                              flexShrink: 0
                            }}
                          >
                            <Building2 size={24} color="#ffffff" />
                          </div>
                          <div>
                            <span
                              className="stat-card-title"
                              style={{
                                fontSize: '0.82rem',
                                color: '#475569',
                                fontWeight: '600',
                                display: 'block',
                                marginBottom: '2px',
                                lineHeight: 1.2
                              }}
                            >
                              Total Assign<br />Department
                            </span>
                            <div
                              className="stat-card-value"
                              style={{
                                fontSize: '1.8rem',
                                fontWeight: '800',
                                color: '#d97706',
                                margin: 0,
                                lineHeight: 1,
                                letterSpacing: '-0.02em',
                                fontFamily: "'Inter', system-ui, -apple-system, sans-serif"
                              }}
                            >
                              {assignedDepartmentsCount}
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* 2. Total Assign Subject */}
                      <div
                        className="glass-panel stat-card-v2"
                        style={{
                          background: '#ffffff',
                          border: '1.5px solid #e2e8f0',
                          boxShadow: '0 4px 16px rgba(15, 23, 42, 0.04)',
                          justifyContent: 'center'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                          <div
                            className="stat-card-badge"
                            style={{
                              background: 'linear-gradient(135deg, #a855f7, #ec4899)',
                              color: '#ffffff',
                              width: '48px',
                              height: '48px',
                              borderRadius: '14px',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              boxShadow: '0 6px 14px rgba(168, 85, 247, 0.25)',
                              flexShrink: 0
                            }}
                          >
                            <BookOpen size={24} color="#ffffff" />
                          </div>
                          <div>
                            <span
                              className="stat-card-title"
                              style={{
                                fontSize: '0.82rem',
                                color: '#475569',
                                fontWeight: '600',
                                display: 'block',
                                marginBottom: '2px',
                                lineHeight: 1.2
                              }}
                            >
                              Total Assign<br />Subject
                            </span>
                            <div
                              className="stat-card-value"
                              style={{
                                fontSize: '1.8rem',
                                fontWeight: '800',
                                color: '#9333ea',
                                margin: 0,
                                lineHeight: 1,
                                letterSpacing: '-0.02em',
                                fontFamily: "'Inter', system-ui, -apple-system, sans-serif"
                              }}
                            >
                              {assignedSubjectsCount}
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* 3. Total Assign Semester */}
                      <div
                        className="glass-panel stat-card-v2"
                        style={{
                          background: '#ffffff',
                          border: '1.5px solid #e2e8f0',
                          boxShadow: '0 4px 16px rgba(15, 23, 42, 0.04)',
                          justifyContent: 'center'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                          <div
                            className="stat-card-badge"
                            style={{
                              background: 'linear-gradient(135deg, #2563eb, #3b82f6)',
                              color: '#ffffff',
                              width: '48px',
                              height: '48px',
                              borderRadius: '14px',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              boxShadow: '0 6px 14px rgba(37, 99, 235, 0.25)',
                              flexShrink: 0
                            }}
                          >
                            <Layers size={24} color="#ffffff" />
                          </div>
                          <div>
                            <span
                              className="stat-card-title"
                              style={{
                                fontSize: '0.82rem',
                                color: '#475569',
                                fontWeight: '600',
                                display: 'block',
                                marginBottom: '2px',
                                lineHeight: 1.2
                              }}
                            >
                              Total Assign<br />Semester
                            </span>
                            <div
                              className="stat-card-value"
                              style={{
                                fontSize: '1.8rem',
                                fontWeight: '800',
                                color: '#2563eb',
                                margin: 0,
                                lineHeight: 1,
                                letterSpacing: '-0.02em',
                                fontFamily: "'Inter', system-ui, -apple-system, sans-serif"
                              }}
                            >
                              {assignedSemestersCount}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* Percentage Attendance Donut Chart (strictly scoped to faculty's assigned semesters/subjects & own conducted sessions) */}
                {(() => {
                  const getSemNum = (val) => String(val || '').replace(/\D/g, '').trim() || '';
                  const getDivCode = (val, fallback = '') => {
                    if (!val) return fallback;
                    const clean = String(val).replace(/Div(?:ision)?\s*/i, '').trim().toUpperCase();
                    return clean || fallback;
                  };
                  const cleanSubTitle = (sub) => {
                    if (!sub) return '';
                    let s = String(sub).trim();
                    s = s.replace(/\s*[\(\[][^()\[\]]*[\)\]]/g, '').trim();
                    s = s.replace(/\s*[\(\[][^()\[\]]*[\)\]]/g, '').trim();
                    s = s.replace(/\s*\(\s*\)/g, '').replace(/\s*\[\s*\]/g, '').trim();
                    return s || String(sub).trim();
                  };

                  // 1. Strictly assigned semesters & subjects for this faculty member
                  const assignedSemSet = new Set(
                    (facultyAssignedSemesters || []).map(s => getSemNum(s)).filter(Boolean)
                  );

                  const isAssignedSubjectForSem = (rawSubj, rawSem) => {
                    if (!allFacultySubjects || allFacultySubjects.length === 0) return false;
                    const targetSem = getSemNum(rawSem);
                    if (targetSem && !assignedSemSet.has(targetSem)) return false;

                    const rawLower = String(rawSubj || '').trim().toLowerCase();
                    const cleanLower = cleanSubTitle(rawSubj).toLowerCase();
                    if (!rawLower || cleanLower === 'subject') return false;

                    return allFacultySubjects.some(s => {
                      const sSem = getSemNum(s.semester);
                      if (targetSem && sSem && sSem !== targetSem) return false;
                      const candidates = [
                        s.subjectName,
                        s.name,
                        s.subject_name,
                        s.shortName,
                        s.short_name,
                        s.code,
                        s.subjectCode,
                        s.subject_code,
                        cleanSubTitle(s.subjectName || s.name || '')
                      ]
                        .filter(Boolean)
                        .map(x => String(x).trim().toLowerCase());
                      return candidates.includes(rawLower) || candidates.includes(cleanLower);
                    });
                  };

                  const hasSubjectFilter = (reportType === 'subject_wise' || reportType === 'subject_date_wise')
                    && Boolean(reportSubjectFilter && reportSubjectFilter !== 'ALL');
                  const filterSubRaw = hasSubjectFilter ? String(reportSubjectFilter).trim().toLowerCase() : '';
                  const filterSubClean = hasSubjectFilter ? cleanSubTitle(reportSubjectFilter).toLowerCase() : '';
                  const activeSemFilter = reportType === 'semester_date_wise' ? getSemNum(reportSemFilter) : '';
                  const activeDivFilter = (reportType === 'subject_date_wise' || reportType === 'semester_date_wise')
                    && reportDivFilter && reportDivFilter !== 'ALL'
                    ? getDivCode(reportDivFilter)
                    : '';

                  const matchesSelectedSubject = (rawSubj) => {
                    if (!hasSubjectFilter) return true;
                    const rLow = String(rawSubj || '').trim().toLowerCase();
                    const cLow = cleanSubTitle(rawSubj).toLowerCase();
                    return rLow === filterSubRaw || cLow === filterSubClean;
                  };

                  // Allowed semesters for current report filter
                  const subjectAllowedSemSet = hasSubjectFilter
                    ? new Set(
                        (allFacultySubjects || [])
                          .filter(s => matchesSelectedSubject(s.subjectName || s.name || s.subject_name || s.shortName || s.code))
                          .map(s => getSemNum(s.semester))
                          .filter(Boolean)
                      )
                    : null;

                  // 2. Filter students strictly to faculty's assigned semesters & active report filters
                  const scopedStudents = (studentsList || []).filter(std => {
                    if (!std) return false;
                    const stSem = getSemNum(std.semester || std.sem);
                    if (!stSem || !assignedSemSet.has(stSem)) return false;
                    if (activeSemFilter && stSem !== activeSemFilter) return false;
                    if (subjectAllowedSemSet && subjectAllowedSemSet.size > 0 && !subjectAllowedSemSet.has(stSem)) return false;
                    if (activeDivFilter) {
                      const stDiv = getDivCode(std.division || std.div);
                      if (stDiv !== activeDivFilter) return false;
                    }
                    return true;
                  });

                  const getStudentKeys = (obj) => {
                    if (!obj) return [];
                    return Array.from(new Set(
                      [obj.id, obj.student_id, obj.enrollment_no, obj.roll_no, obj.roll, obj.email]
                        .filter(k => k !== undefined && k !== null && String(k).trim() !== '')
                        .map(k => String(k).trim().toLowerCase())
                    ));
                  };

                  const studentCanonMap = new Map();
                  scopedStudents.forEach(std => {
                    const canon = String(std.id || std.enrollment_no || std.roll_no || '').trim().toLowerCase();
                    getStudentKeys(std).forEach(k => {
                      if (canon && !studentCanonMap.has(k)) studentCanonMap.set(k, { canon, std });
                    });
                  });

                  // 3. Deduplicate faculty logs & scope to faculty's own sessions / assigned subjects
                  const dedupLogs = [];
                  const logById = new Map();
                  [...(reportData || []), ...(dateLogs || []), ...(manualTodayLogs || []), ...(liveLogs || [])].forEach((rawLog, idx) => {
                    if (!rawLog) return;
                    const hasId = rawLog.id !== undefined && rawLog.id !== null && String(rawLog.id).trim() !== '';
                    if (hasId) {
                      const idKey = String(rawLog.id).trim();
                      const existing = logById.get(idKey);
                      if (existing) {
                        if (!existing.subject && rawLog.subject) existing.subject = rawLog.subject;
                        if (!existing.session_semester && rawLog.session_semester) existing.session_semester = rawLog.session_semester;
                        if (!existing.semester && rawLog.semester) existing.semester = rawLog.semester;
                        if (!existing.session_division && rawLog.session_division) existing.session_division = rawLog.session_division;
                        if (!existing.division && rawLog.division) existing.division = rawLog.division;
                        if (!existing.qr_session_id && rawLog.qr_session_id) existing.qr_session_id = rawLog.qr_session_id;
                        if (!existing.otp_id && rawLog.otp_id) existing.otp_id = rawLog.otp_id;
                        return;
                      }
                      const copy = { ...rawLog, _effId: idKey };
                      logById.set(idKey, copy);
                      dedupLogs.push(copy);
                    } else {
                      dedupLogs.push({ ...rawLog, _effId: `anon_${idx}` });
                    }
                  });

                  // 4. Build unified session map ONLY from this faculty's own QR/OTP sessions & assigned-subject sessions
                  const sessionMap = new Map();
                  const presentLogIds = new Set();
                  const presentSessKeys = new Set();

                  (combinedFacultySessions || []).forEach(sess => {
                    if (!sess) return;
                    const sSem = getSemNum(sess.semester);
                    if (sSem && !assignedSemSet.has(sSem)) return;
                    if (sess.subject && !isAssignedSubjectForSem(sess.subject, sSem)) return;
                    if (!sess.subject && (!sSem || !assignedSemSet.has(sSem))) return;

                    const sId = sess.qr_session_id
                      ? `qr_${sess.qr_session_id}`
                      : (sess.otp_id ? `otp_${sess.otp_id}` : String(sess.id || ''));
                    if (!sId) return;

                    const sDate = normalizeLeaveDate(sess.date || sess.created_at);
                    sessionMap.set(sId, {
                      id: sId,
                      qr_session_id: sess.qr_session_id ? String(sess.qr_session_id) : null,
                      otp_id: sess.otp_id ? String(sess.otp_id) : null,
                      date: sDate,
                      created_at: sess.created_at || (sDate ? `${sDate}T${sess.time || '00:00:00'}` : null),
                      semester: sSem,
                      division: getDivCode(sess.division, 'ALL'),
                      subject: sess.subject || '',
                      time: sess.time,
                      logIds: new Set()
                    });
                  });

                  const manualLogsToMerge = [];
                  dedupLogs.forEach(l => {
                    const lKeys = getStudentKeys(l);
                    const matched = lKeys.map(k => studentCanonMap.get(k)).find(Boolean);
                    const resolvedSem = getSemNum(l.session_semester || l.semester || matched?.std?.semester || matched?.std?.sem);
                    const resolvedDiv = getDivCode(l.session_division || l.division || matched?.std?.division || matched?.std?.div, 'ALL');
                    const resolvedSub = l.subject || l.subject_name || '';

                    // Enforce assigned semester & assigned subject strictly
                    if (!resolvedSem || !assignedSemSet.has(resolvedSem)) return;
                    const qId = l.qr_session_id ? String(l.qr_session_id) : null;
                    const oId = l.otp_id ? String(l.otp_id) : null;
                    const sId = qId ? `qr_${qId}` : (oId ? `otp_${oId}` : (l.session_id ? `sess_${l.session_id}` : null));

                    if (resolvedSub && !isAssignedSubjectForSem(resolvedSub, resolvedSem)) return;
                    if (!resolvedSub && !qId && !oId) return;

                    const st = String(l.status || '').toLowerCase();
                    const isPresent = st === 'success' || st === 'present';
                    if (isPresent) presentLogIds.add(String(l._effId));

                    const sDate = normalizeLeaveDate(l.date || l.created_at);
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
                          subject: resolvedSub,
                          time: l.time,
                          logIds: new Set()
                        });
                      }
                      const sObj = sessionMap.get(sId);
                      if ((!sObj.subject || sObj.subject === 'Subject') && resolvedSub) sObj.subject = resolvedSub;
                      if (!sObj.semester && resolvedSem) sObj.semester = resolvedSem;
                      if ((!sObj.division || sObj.division === 'ALL') && resolvedDiv !== 'ALL') sObj.division = resolvedDiv;
                      sObj.logIds.add(String(l._effId));
                      if (isPresent && matched?.canon) {
                        presentSessKeys.add(`${matched.canon}_${sId}`);
                      }
                    } else if (l.device_id === 'Manual' && resolvedSub && isAssignedSubjectForSem(resolvedSub, resolvedSem)) {
                      manualLogsToMerge.push({
                        ...l,
                        id: l._effId,
                        date: sDate,
                        semester: resolvedSem,
                        division: resolvedDiv,
                        subject: resolvedSub
                      });
                    }
                  });

                  mergeManualLogsIntoSessionMap(sessionMap, manualLogsToMerge, cleanSubTitle, normalizeLeaveDate);

                  const logIdToCanon = new Map();
                  dedupLogs.forEach(l => {
                    const matched = getStudentKeys(l).map(k => studentCanonMap.get(k)).find(Boolean);
                    if (matched?.canon) logIdToCanon.set(String(l._effId), matched.canon);
                  });

                  sessionMap.forEach((sess, sKey) => {
                    if (!sess.logIds) return;
                    sess.logIds.forEach(lid => {
                      if (presentLogIds.has(String(lid))) {
                        const canon = logIdToCanon.get(String(lid));
                        if (canon) presentSessKeys.add(`${canon}_${sKey}`);
                      }
                    });
                  });

                  // 5. Filter sessions to match active Report Type, Date Range, Subject, Semester & Division
                  const normRangeStart = (reportType === 'subject_date_wise' || reportType === 'semester_date_wise')
                    ? normalizeLeaveDate(reportStartDate)
                    : '';
                  const normRangeEnd = (reportType === 'subject_date_wise' || reportType === 'semester_date_wise')
                    ? normalizeLeaveDate(reportEndDate || reportStartDate)
                    : '';

                  const scopedBaseSessions = Array.from(sessionMap.values()).filter(sess => {
                    if (!sess) return false;
                    const sSem = getSemNum(sess.semester);
                    if (sSem && !assignedSemSet.has(sSem)) return false;
                    if (activeSemFilter && sSem !== activeSemFilter) return false;

                    if (sess.subject && !isAssignedSubjectForSem(sess.subject, sSem)) return false;
                    if (hasSubjectFilter && (!sess.subject || !matchesSelectedSubject(sess.subject))) return false;

                    if (activeDivFilter) {
                      const sDiv = getDivCode(sess.division, 'ALL');
                      if (sDiv !== 'ALL' && sDiv !== activeDivFilter) return false;
                    }

                    return true;
                  });

                  const scopedSessions = (normRangeStart && normRangeEnd)
                    ? scopedBaseSessions.filter(sess => {
                        const sDate = normalizeLeaveDate(sess.date);
                        return Boolean(sDate && sDate >= normRangeStart && sDate <= normRangeEnd);
                      })
                    : scopedBaseSessions;

                  // 6. Bucket every scoped student with >= 1 conducted session & accumulate Present/Absent totals
                  let b90to100 = 0;
                  let b70to90 = 0;
                  let b50to70 = 0;
                  let bBelow50 = 0;
                  let presentTotal = 0;
                  let absentTotal = 0;

                  scopedStudents.forEach(std => {
                    const stSem = getSemNum(std.semester || std.sem);
                    const stDiv = getDivCode(std.division || std.div, 'A');
                    const canon = String(std.id || std.enrollment_no || std.roll_no || '').trim().toLowerCase();

                    const applicableSessions = scopedSessions.filter(sess => {
                      if (sess.semester && stSem && sess.semester !== stSem) return false;
                      const sDiv = getDivCode(sess.division, 'ALL');
                      if (sDiv !== 'ALL' && sDiv !== stDiv) return false;
                      return true;
                    });

                    if (applicableSessions.length === 0) return;

                    const attendedSessionKeys = new Set();
                    const attendedDateKeys = new Map();
                    const conductedSessions = applicableSessions.map(sess => {
                      if (canon && presentSessKeys.has(`${canon}_${sess.id}`)) {
                        attendedSessionKeys.add(sess.id);
                        if (sess.date) {
                          if (!attendedDateKeys.has(sess.date)) attendedDateKeys.set(sess.date, new Set());
                          attendedDateKeys.get(sess.date).add(sess.id);
                        }
                      }
                      return { key: sess.id, date: sess.date };
                    });

                    const attendedDateCounts = new Map(
                      Array.from(attendedDateKeys.entries(), ([d, set]) => [d, set.size])
                    );

                    const { attended, absent, pct } = computeSessionsLeaveSummary({
                      conductedSessions,
                      attendedSessionKeys,
                      attendedDateCounts,
                      leaveLookup: approvedLeaveLookup,
                      student: std
                    });

                    presentTotal += attended;
                    absentTotal += absent;

                    if (pct >= 90) b90to100++;
                    else if (pct >= 70) b70to90++;
                    else if (pct >= 50) b50to70++;
                    else bBelow50++;
                  });

                  const bracketTotal = b90to100 + b70to90 + b50to70 + bBelow50;
                  const totalOverviewCount = presentTotal + absentTotal;
                  const presentPct = totalOverviewCount > 0 ? ((presentTotal / totalOverviewCount) * 100).toFixed(2) : '0.00';
                  const absentPct = totalOverviewCount > 0 ? ((absentTotal / totalOverviewCount) * 100).toFixed(2) : '0.00';

                  const radius = 52;
                  const circumference = 2 * Math.PI * radius;
                  const buildDonutSegments = (items, total) => {
                    let dashOffsetAcc = 0;
                    return items.map(item => {
                      const frac = total > 0 ? (item.value / total) : 0;
                      const segLen = frac * circumference;
                      const seg = {
                        ...item,
                        strokeDasharray: `${segLen} ${circumference}`,
                        strokeDashoffset: -dashOffsetAcc
                      };
                      dashOffsetAcc += segLen;
                      return seg;
                    });
                  };

                  const bracketItems = [
                    { label: '90% - 100% Attendance', value: b90to100, color: '#2563eb', text: `${b90to100} ${b90to100 === 1 ? 'Student' : 'Students'}` },
                    { label: '70% - 90% Attendance', value: b70to90, color: '#22c55e', text: `${b70to90} ${b70to90 === 1 ? 'Student' : 'Students'}` },
                    { label: '50% - 70% Attendance', value: b50to70, color: '#f59e0b', text: `${b50to70} ${b50to70 === 1 ? 'Student' : 'Students'}` },
                    { label: 'Below 50% Attendance', value: bBelow50, color: '#ef4444', text: `${bBelow50} ${bBelow50 === 1 ? 'Student' : 'Students'}` }
                  ];

                  const overviewItems = [
                    { label: 'Present', value: presentTotal, color: '#2563eb', text: `${presentTotal.toLocaleString()} (${presentPct}%)` },
                    { label: 'Absent', value: absentTotal, color: '#ef4444', text: `${absentTotal.toLocaleString()} (${absentPct}%)` }
                  ];

                  const donutCards = [
                    {
                      key: 'brackets',
                      title: 'Percentage Attendance',
                      totalLabel: bracketTotal.toLocaleString(),
                      subLabel: 'Total students',
                      dotRadius: '3px',
                      items: bracketItems,
                      segments: buildDonutSegments(bracketItems, bracketTotal)
                    },
                    {
                      key: 'overview',
                      title: 'Attendance Overview',
                      totalLabel: totalOverviewCount.toLocaleString(),
                      subLabel: 'Students',
                      dotRadius: '50%',
                      items: overviewItems,
                      segments: buildDonutSegments(overviewItems, totalOverviewCount)
                    }
                  ];

                  // Shared helper to count present/absent across a set of scoped sessions & students (excluding approved leaves)
                  const computeFacultySessionAttendance = (sessionsSlice, studentsSlice) => {
                    let presentCount = 0;
                    let absentCount = 0;
                    sessionsSlice.forEach((sess) => {
                      const sDiv = getDivCode(sess.division, 'ALL');
                      studentsSlice.forEach((std) => {
                        const stSem = getSemNum(std.semester || std.sem);
                        const stDiv = getDivCode(std.division || std.div, 'A');
                        if (sess.semester && stSem && sess.semester !== stSem) return;
                        if (sDiv !== 'ALL' && stDiv !== sDiv) return;
                        const canon = String(std.id || std.enrollment_no || std.roll_no || '').trim().toLowerCase();
                        if (canon && presentSessKeys.has(`${canon}_${sess.id}`)) {
                          presentCount++;
                        } else if (!hasApprovedLeaveOnDate(approvedLeaveLookup, std, sess.date)) {
                          absentCount++;
                        }
                      });
                    });
                    const applicable = presentCount + absentCount;
                    return {
                      present: presentCount,
                      absent: absentCount,
                      applicable,
                      hasSessions: applicable > 0,
                      pct: applicable > 0 ? Math.min(100, Math.round((presentCount / applicable) * 100)) : 0,
                      rate: applicable > 0 ? Math.min(100, (presentCount / applicable) * 100) : 0,
                      formattedRate: applicable > 0 ? Math.min(100, (presentCount / applicable) * 100).toFixed(2) : '0.00'
                    };
                  };

                  // 7. Weekly Attendance Trend (Mon - Sat, strictly across faculty-scoped sessions)
                  const daysArr = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
                  const getWeekdayShort = (rawDate) => {
                    const ymd = normalizeLeaveDate(rawDate);
                    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
                    const [yy, mm, dd] = ymd.split('-').map(Number);
                    const d = new Date(yy, mm - 1, dd);
                    if (isNaN(d.getTime())) return null;
                    const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
                    return names[d.getDay()];
                  };

                  const weeklyData = daysArr.map((day) => {
                    const daySessions = scopedSessions.filter((sess) => sess.date && getWeekdayShort(sess.date) === day);
                    const res = computeFacultySessionAttendance(daySessions, scopedStudents);
                    return { day, pct: res.pct, hasSessions: res.hasSessions };
                  });

                  // 8. Class-wise Attendance (strictly assigned semesters matching active report filters)
                  const targetClassSemesters = (facultyAssignedSemesters || [])
                    .map(s => getSemNum(s))
                    .filter(Boolean)
                    .filter((semNum) => {
                      if (activeSemFilter && semNum !== activeSemFilter) return false;
                      if (subjectAllowedSemSet && subjectAllowedSemSet.size > 0 && !subjectAllowedSemSet.has(semNum)) return false;
                      return true;
                    })
                    .sort((a, b) => Number(a) - Number(b));

                  const classData = targetClassSemesters.map((semNum) => {
                    const semStudents = scopedStudents.filter(std => getSemNum(std.semester || std.sem) === semNum);
                    const semSessions = scopedSessions.filter(sess => !sess.semester || sess.semester === semNum);
                    const res = computeFacultySessionAttendance(semSessions, semStudents);
                    return {
                      name: `Semester ${semNum}`,
                      count: semStudents.length,
                      rate: res.rate
                    };
                  });

                  // 9. Daily Summary (Today), Monthly Report & Attendance Analytics (strictly faculty-scoped)
                  const todayYmd = getLocalDateStr(new Date());
                  const todaySummary = computeFacultySessionAttendance(
                    scopedBaseSessions.filter((sess) => normalizeLeaveDate(sess.date) === todayYmd),
                    scopedStudents
                  );

                  let targetMonthStr = todayYmd.slice(0, 7);
                  if ((reportType === 'subject_date_wise' || reportType === 'semester_date_wise') && reportStartDate) {
                    const startYmd = normalizeLeaveDate(reportStartDate);
                    if (startYmd) targetMonthStr = startYmd.slice(0, 7);
                  }
                  if (!targetMonthStr || !/^\d{4}-\d{2}$/.test(targetMonthStr)) {
                    targetMonthStr = todayYmd.slice(0, 7);
                  }
                  const [targetYr, targetMo] = targetMonthStr.split('-').map(Number);
                  const monthDateObj = new Date(targetYr, targetMo - 1, 1);
                  const nowMonthName = isNaN(monthDateObj.getTime())
                    ? new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
                    : monthDateObj.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
                  const monthlySummary = computeFacultySessionAttendance(
                    scopedBaseSessions.filter((sess) => normalizeLeaveDate(sess.date).startsWith(targetMonthStr)),
                    scopedStudents
                  );

                  const fullDayNames = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday' };
                  const activeWeekDays = weeklyData.filter(d => d.hasSessions);
                  let bestDay = 'N/A';
                  let lowestDay = 'N/A';
                  if (activeWeekDays.length > 0) {
                    const sortedBest = [...activeWeekDays].sort((a, b) => b.pct - a.pct);
                    bestDay = fullDayNames[sortedBest[0].day] || sortedBest[0].day;
                    const sortedLowest = [...activeWeekDays].sort((a, b) => a.pct - b.pct);
                    lowestDay = fullDayNames[sortedLowest[0].day] || sortedLowest[0].day;
                  }

                  const periodCards = [
                    {
                      key: 'daily',
                      title: 'Daily Summary (Today)',
                      icon: 'calendar',
                      metrics: [
                        { label: 'Present', value: todaySummary.present.toLocaleString(), color: '#16a34a' },
                        { label: 'Absent', value: todaySummary.absent.toLocaleString(), color: '#dc2626' },
                        { label: 'Attendance Rate', value: `${todaySummary.formattedRate}%`, color: '#2563eb' }
                      ]
                    },
                    {
                      key: 'monthly',
                      title: `Monthly Report (${nowMonthName})`,
                      icon: 'calendar',
                      metrics: [
                        { label: 'Avg. Attendance', value: `${monthlySummary.formattedRate}%`, color: '#2563eb' },
                        { label: 'Total Present', value: monthlySummary.present.toLocaleString(), color: '#16a34a' },
                        { label: 'Total Absent', value: monthlySummary.absent.toLocaleString(), color: '#dc2626' }
                      ]
                    },
                    {
                      key: 'analytics',
                      title: 'Attendance Analytics',
                      icon: 'trending',
                      metrics: [
                        { label: 'Best Attendance Day', value: bestDay, color: '#16a34a' },
                        { label: 'Lowest Attendance Day', value: lowestDay, color: '#dc2626' }
                      ]
                    }
                  ];

                  return (
                    <>
                    <div className="admin-reports-charts-container" style={{ marginTop: '20px', width: '100%' }}>
                      {donutCards.map((card) => (
                        <div
                          key={card.key}
                          className="glass-panel"
                          style={{
                            background: '#ffffff',
                            border: '1.5px solid #e2e8f0',
                            borderRadius: '16px',
                            padding: '24px 28px',
                            boxShadow: '0 4px 16px rgba(15, 23, 42, 0.04)',
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'flex-start',
                            boxSizing: 'border-box'
                          }}
                        >
                          <h4 style={{ fontSize: '1.05rem', fontWeight: '700', color: '#0f172a', margin: '0 0 18px 0' }}>
                            {card.title}
                          </h4>

                          <div style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '24px',
                            flexWrap: 'wrap',
                            width: '100%',
                            flex: 1
                          }}>
                            <div style={{ position: 'relative', width: '160px', height: '160px', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto', flexShrink: 0 }}>
                              <svg viewBox="0 0 140 140" style={{ width: '156px', height: '156px', transform: 'rotate(-90deg)' }}>
                                <circle cx="70" cy="70" r={radius} fill="none" stroke="#f1f5f9" strokeWidth="18" />
                                {card.segments.map((seg) => (
                                  seg.value > 0 ? (
                                    <circle
                                      key={seg.label}
                                      cx="70"
                                      cy="70"
                                      r={radius}
                                      fill="none"
                                      stroke={seg.color}
                                      strokeWidth="18"
                                      strokeDasharray={seg.strokeDasharray}
                                      strokeDashoffset={seg.strokeDashoffset}
                                      style={{ transition: 'stroke-dasharray 0.5s ease' }}
                                    />
                                  ) : null
                                ))}
                              </svg>
                              <div style={{ position: 'absolute', textAlign: 'center', pointerEvents: 'none' }}>
                                <div style={{ fontSize: '1.75rem', fontWeight: '800', color: '#0f172a', lineHeight: 1 }}>
                                  {card.totalLabel}
                                </div>
                                <div style={{ fontSize: '0.74rem', fontWeight: '600', color: '#64748b', marginTop: '4px' }}>
                                  {card.subLabel}
                                </div>
                              </div>
                            </div>

                            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', flex: 1, minWidth: '185px' }}>
                              {card.items.map((item) => (
                                <div key={item.label} style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
                                  <span style={{ width: '10px', height: '10px', borderRadius: card.dotRadius, background: item.color, marginTop: '5px', flexShrink: 0 }} />
                                  <div>
                                    <div style={{ fontSize: '0.78rem', color: '#64748b', fontWeight: '500' }}>{item.label}</div>
                                    <div style={{ fontSize: '0.98rem', fontWeight: '700', color: '#0f172a' }}>
                                      {item.text}
                                    </div>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      ))}

                      {/* Weekly Attendance Trend Bar Chart Card */}
                      <div
                        className="glass-panel"
                        style={{
                          background: '#ffffff',
                          border: '1.5px solid #e2e8f0',
                          borderRadius: '16px',
                          padding: '24px 28px',
                          boxShadow: '0 4px 16px rgba(15, 23, 42, 0.04)',
                          display: 'flex',
                          flexDirection: 'column',
                          justifyContent: 'space-between',
                          boxSizing: 'border-box'
                        }}
                      >
                        <h4 style={{ fontSize: '1.05rem', fontWeight: '700', color: '#0f172a', margin: '0 0 22px 0' }}>
                          Weekly Attendance Trend
                        </h4>

                        <div style={{ display: 'flex', flexDirection: 'column', width: '100%' }}>
                          <div style={{ position: 'relative', height: '150px', display: 'flex', alignItems: 'flex-end', justifyContent: 'space-around', paddingLeft: '44px' }}>
                            {['100%', '75%', '50%', '25%', '0%'].map((lvl, idx) => (
                              <div
                                key={lvl}
                                style={{
                                  position: 'absolute',
                                  left: 0,
                                  right: 0,
                                  top: `${idx * 25}%`,
                                  transform: 'translateY(-50%)',
                                  display: 'flex',
                                  alignItems: 'center',
                                  pointerEvents: 'none'
                                }}
                              >
                                <span style={{ fontSize: '0.73rem', fontWeight: '500', color: '#94a3b8', width: '36px', textAlign: 'right', paddingRight: '8px' }}>
                                  {lvl}
                                </span>
                                <div style={{ flex: 1, borderTop: idx === 4 ? '1px solid #e2e8f0' : '1px dashed #e2e8f0' }} />
                              </div>
                            ))}

                            {weeklyData.map((d) => (
                              <div
                                key={d.day}
                                style={{
                                  position: 'relative',
                                  height: '100%',
                                  width: '44px',
                                  display: 'flex',
                                  flexDirection: 'column',
                                  alignItems: 'center',
                                  justifyContent: 'flex-end',
                                  zIndex: 1
                                }}
                              >
                                <span
                                  style={{
                                    position: 'absolute',
                                    bottom: `calc(${d.pct}% + 5px)`,
                                    fontSize: '0.74rem',
                                    fontWeight: '700',
                                    color: '#0f172a',
                                    whiteSpace: 'nowrap'
                                  }}
                                >
                                  {d.pct}%
                                </span>
                                <div
                                  style={{
                                    width: '26px',
                                    height: `${d.pct}%`,
                                    background: 'linear-gradient(180deg, #2563eb 0%, #1d4ed8 100%)',
                                    borderRadius: '5px 5px 0 0',
                                    transition: 'height 0.4s ease'
                                  }}
                                />
                              </div>
                            ))}
                          </div>

                          <div style={{ display: 'flex', justifyContent: 'space-around', paddingLeft: '44px', marginTop: '8px' }}>
                            {weeklyData.map((d) => (
                              <span
                                key={d.day}
                                style={{
                                  width: '44px',
                                  textAlign: 'center',
                                  fontSize: '0.78rem',
                                  fontWeight: '600',
                                  color: '#64748b'
                                }}
                              >
                                {d.day}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', marginTop: '14px' }}>
                          <span style={{ width: '10px', height: '10px', background: '#2563eb', borderRadius: '2px' }} />
                          <span style={{ fontSize: '0.8rem', fontWeight: '600', color: '#475569' }}>Attendance %</span>
                        </div>
                      </div>

                      {/* Class-wise Attendance Table Card */}
                      <div
                        className="glass-panel"
                        style={{
                          background: '#ffffff',
                          border: '1.5px solid #e2e8f0',
                          borderRadius: '16px',
                          padding: '24px 28px',
                          boxShadow: '0 4px 16px rgba(15, 23, 42, 0.04)',
                          display: 'flex',
                          flexDirection: 'column',
                          boxSizing: 'border-box'
                        }}
                      >
                        <h4 style={{ fontSize: '1.05rem', fontWeight: '700', color: '#0f172a', margin: '0 0 18px 0' }}>
                          Class-wise Attendance
                        </h4>

                        <div style={{ borderRadius: '10px', overflowX: 'auto' }}>
                          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.86rem' }}>
                            <thead>
                              <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                                <th style={{ textAlign: 'left', padding: '11px 14px', fontWeight: '600', color: '#475569' }}>Class</th>
                                <th style={{ textAlign: 'center', padding: '11px 14px', fontWeight: '600', color: '#475569' }}>Total Students</th>
                                <th style={{ textAlign: 'right', padding: '11px 14px', fontWeight: '600', color: '#475569' }}>Attendance Rate</th>
                              </tr>
                            </thead>
                            <tbody>
                              {classData.length > 0 ? (
                                classData.map((cls, idx) => (
                                  <tr key={cls.name} style={{ borderBottom: idx < classData.length - 1 ? '1px solid #f1f5f9' : 'none' }}>
                                    <td style={{ padding: '12px 14px', fontWeight: '600', color: '#0f172a', whiteSpace: 'nowrap' }}>{cls.name}</td>
                                    <td style={{ padding: '12px 14px', textAlign: 'center', fontWeight: '600', color: '#334155' }}>{cls.count}</td>
                                    <td style={{ padding: '12px 14px', textAlign: 'right' }}>
                                      <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: '10px' }}>
                                        <span style={{ fontWeight: '700', color: '#0f172a', minWidth: '52px', textAlign: 'right' }}>
                                          {cls.rate.toFixed(2)}%
                                        </span>
                                        <div style={{ width: '68px', height: '7px', background: '#e2e8f0', borderRadius: '999px', overflow: 'hidden', flexShrink: 0 }}>
                                          <div
                                            style={{
                                              width: `${Math.max(0, Math.min(100, cls.rate))}%`,
                                              height: '100%',
                                              background: '#2563eb',
                                              borderRadius: '999px',
                                              transition: 'width 0.4s ease'
                                            }}
                                          />
                                        </div>
                                      </div>
                                    </td>
                                  </tr>
                                ))
                              ) : (
                                <tr>
                                  <td colSpan={3} style={{ padding: '20px 14px', textAlign: 'center', color: '#64748b', fontWeight: '500' }}>
                                    No assigned semester attendance records found
                                  </td>
                                </tr>
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </div>

                    {/* Daily Summary (Today), Monthly Report & Attendance Analytics Cards */}
                    <div className="admin-reports-summary-cards-container" style={{ marginTop: '20px', width: '100%' }}>
                      {periodCards.map((pCard) => (
                        <div
                          key={pCard.key}
                          className="glass-panel"
                          style={{
                            background: '#ffffff',
                            border: '1.5px solid #e2e8f0',
                            borderRadius: '16px',
                            padding: '22px 24px',
                            boxShadow: '0 4px 16px rgba(15, 23, 42, 0.04)',
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'space-between',
                            boxSizing: 'border-box'
                          }}
                        >
                          <h4 style={{ fontSize: '1.02rem', fontWeight: '700', color: '#0f172a', margin: '0 0 18px 0' }}>
                            {pCard.title}
                          </h4>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
                            <div style={{
                              background: '#eff6ff',
                              padding: '13px',
                              borderRadius: '14px',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              flexShrink: 0
                            }}>
                              {pCard.icon === 'trending'
                                ? <TrendingUp size={30} color="#2563eb" strokeWidth={2.2} />
                                : <Calendar size={30} color="#2563eb" strokeWidth={2.2} />}
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flex: 1, gap: '6px' }}>
                              {pCard.metrics.map((m, mIdx) => (
                                <React.Fragment key={m.label}>
                                  {mIdx > 0 && <div style={{ width: '1px', height: '38px', background: '#e2e8f0' }} />}
                                  <div style={{ textAlign: 'center', flex: 1 }}>
                                    <div style={{ fontSize: '0.75rem', fontWeight: '600', color: '#64748b', marginBottom: '4px', whiteSpace: 'nowrap' }}>{m.label}</div>
                                    <div style={{ fontSize: '1.25rem', fontWeight: '800', color: m.color }}>{m.value}</div>
                                  </div>
                                </React.Fragment>
                              ))}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                  );
                })()}

                {/* Legacy reports charts and analytics cards removed */}
                {false && (() => {
                  // Helpers for division, semester, and normalization
                  const getSemNum = (val) => String(val || '').replace(/\D/g, '') || null;
                  const getDivCode = (val) => {
                    if (!val || String(val).trim() === '' || String(val).toUpperCase() === 'ALL') return null;
                    return String(val).replace(/Div(?:ision)?\s*/i, '').trim().toUpperCase();
                  };
                  const normStr = (val) => String(val || '').trim().toLowerCase();

                  // 0. Scope to Faculty's Assigned Semesters & Subjects
                  const targetFacultySemesters = (facultyAssignedSemesters && facultyAssignedSemesters.length > 0)
                    ? facultyAssignedSemesters
                    : (assignedSemesters && assignedSemesters.length > 0)
                      ? assignedSemesters
                      : ['1', '2', '3', '4', '5', '6', '7', '8'];

                  const targetSemSet = new Set(targetFacultySemesters.map(s => String(s).replace(/\D/g, '')));

                  // Filter active students strictly for faculty's assigned semesters and dropdown filters
                  const facultyStudents = (studentsList || []).filter(st => {
                    if (!st) return false;
                    const stdSem = getSemNum(st.semester || st.sem);
                    if (stdSem && !targetSemSet.has(stdSem)) return false;

                    if (reportSemFilter && reportSemFilter !== 'ALL') {
                      if (stdSem !== getSemNum(reportSemFilter)) return false;
                    }
                    if (reportDivFilter && reportDivFilter !== 'ALL') {
                      const stdDiv = getDivCode(st.division || st.div);
                      if (stdDiv !== getDivCode(reportDivFilter)) return false;
                    }
                    return true;
                  });

                  const totalFacultyStudents = facultyStudents.length;

                  // Filter sessions conducted for faculty's assigned semesters and dropdown filters
                  const allSessions = (facultySessionsToday || []).filter(sess => {
                    if (!sess) return false;
                    const sessSem = getSemNum(sess.semester);
                    if (sessSem && !targetSemSet.has(sessSem)) return false;

                    if (reportSemFilter && reportSemFilter !== 'ALL') {
                      if (sessSem !== getSemNum(reportSemFilter)) return false;
                    }
                    if (reportDivFilter && reportDivFilter !== 'ALL') {
                      const sessDiv = getDivCode(sess.division);
                      if (sessDiv && sessDiv !== getDivCode(reportDivFilter)) return false;
                    }
                    if (reportSubjectFilter && reportSubjectFilter !== 'ALL') {
                      const sessSub = normStr(sess.subject || sess.subject_name);
                      if (sessSub && sessSub !== normStr(reportSubjectFilter)) return false;
                    }
                    return true;
                  });

                  // Filter logs for faculty's assigned semesters & dropdown filters
                  const allLogs = [...(liveLogs || []), ...(dateLogs || []), ...(reportData || []), ...(manualTodayLogs || [])].filter(l => {
                    if (!l) return false;
                    if (l.semester) {
                      const logSem = getSemNum(l.semester);
                      if (logSem && !targetSemSet.has(logSem)) return false;
                      if (reportSemFilter && reportSemFilter !== 'ALL' && logSem !== getSemNum(reportSemFilter)) return false;
                    }
                    if (reportDivFilter && reportDivFilter !== 'ALL' && l.division) {
                      const logDiv = getDivCode(l.division);
                      if (logDiv && logDiv !== getDivCode(reportDivFilter)) return false;
                    }
                    if (reportSubjectFilter && reportSubjectFilter !== 'ALL' && l.subject) {
                      const logSub = normStr(l.subject);
                      if (logSub && logSub !== normStr(reportSubjectFilter)) return false;
                    }
                    return true;
                  });

                  // Build session map per (Sem + Div)
                  const semDivSessionKeysMap = {};
                  const getSessKey = (item) => {
                    if (!item) return null;
                    if (item.qr_session_id) return `qr_${item.qr_session_id}`;
                    if (item.otp_id) return `otp_${item.otp_id}`;
                    if (item.session_id) return `sess_${item.session_id}`;
                    const d = item.date || item.created_at || '';
                    const sub = normStr(item.subject || item.subject_name);
                    const t = item.time || item.id || '';
                    return `${d}_${sub}_${t}`;
                  };

                  allSessions.forEach(sess => {
                    const sSem = getSemNum(sess.semester) || '1';
                    const sDiv = getDivCode(sess.division) || 'ALL';
                    const sKey = getSessKey(sess);
                    const comboKey = `${sSem}_${sDiv}`;
                    if (!semDivSessionKeysMap[comboKey]) semDivSessionKeysMap[comboKey] = new Set();
                    semDivSessionKeysMap[comboKey].add(sKey);
                  });

                  // Map student attendance
                  const studentAttendedMap = {};
                  allLogs.forEach(l => {
                    const status = String(l.status || '').toLowerCase();
                    if (status === 'success' || status === 'present') {
                      const sId = normStr(l.student_id || l.enrollment_no || l.id);
                      if (sId) {
                        if (!studentAttendedMap[sId]) studentAttendedMap[sId] = new Set();
                        studentAttendedMap[sId].add(getSessKey(l));
                      }
                    }
                  });

                  // 1. Percentage Attendance Brackets (Chart 1 - Donut)
                  let b90to100 = 0;
                  let b70to90 = 0;
                  let b50to70 = 0;
                  let bBelow50 = 0;
                  let presentLogs = 0;
                  let totalExpectedAttendance = 0;

                  facultyStudents.forEach(st => {
                    const stSem = getSemNum(st.semester || st.sem || '1');
                    const stDiv = getDivCode(st.division || st.div || 'A');

                    const divSpecificKeys = semDivSessionKeysMap[`${stSem}_${stDiv}`];
                    const semAllKeys = semDivSessionKeysMap[`${stSem}_ALL`];

                    const combinedKeys = new Set();
                    if (divSpecificKeys) divSpecificKeys.forEach(k => combinedKeys.add(k));
                    if (semAllKeys) semAllKeys.forEach(k => combinedKeys.add(k));

                    const totalConducted = combinedKeys.size;
                    const stId = normStr(st.id || st.enrollment_no || st._id);
                    const attendedSet = studentAttendedMap[stId];
                    const attendedCount = attendedSet ? attendedSet.size : 0;

                    if (totalConducted > 0) {
                      totalExpectedAttendance += totalConducted;
                      presentLogs += Math.min(totalConducted, attendedCount);
                      const pct = Math.min(100, Math.round((attendedCount / totalConducted) * 100));
                      if (pct >= 90) b90to100++;
                      else if (pct >= 70) b70to90++;
                      else if (pct >= 50) b50to70++;
                      else bBelow50++;
                    } else if (attendedCount > 0) {
                      totalExpectedAttendance += attendedCount;
                      presentLogs += attendedCount;
                      b90to100++;
                    }
                  });

                  const bracketTotal = b90to100 + b70to90 + b50to70 + bBelow50;

                  // 2. Weekly Attendance Trend (Chart 2 - Dynamic Bar Chart)
                  const daysArr = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
                  const dayPresentLogsMap = { Mon: new Set(), Tue: new Set(), Wed: new Set(), Thu: new Set(), Fri: new Set(), Sat: new Set() };

                  allLogs.forEach(l => {
                    if (!l) return;
                    const st = String(l.status || '').toLowerCase();
                    if (st !== 'success' && st !== 'present') return;
                    const dVal = l.date || l.created_at;
                    if (!dVal) return;
                    const dObj = new Date(dVal);
                    if (isNaN(dObj.getTime())) return;
                    const dayStr = dObj.toLocaleDateString('en-US', { weekday: 'short' });
                    if (dayPresentLogsMap[dayStr]) {
                      const stdId = String(l.student_id || l.enrollment_no || l.id || '').toLowerCase();
                      if (stdId) dayPresentLogsMap[dayStr].add(stdId);
                    }
                  });

                  const weeklyData = daysArr.map(day => {
                    const uniquePresentOnDay = dayPresentLogsMap[day].size;
                    const pct = totalFacultyStudents > 0
                      ? Math.min(100, Math.round((uniquePresentOnDay / totalFacultyStudents) * 100))
                      : 0;
                    return { day, pct };
                  });

                  // 3. Attendance Overview (Chart 3 - Donut)
                  const absentLogs = Math.max(0, totalExpectedAttendance - presentLogs);
                  const totalOverviewLogs = presentLogs + absentLogs;
                  const presentPct = totalOverviewLogs > 0 ? ((presentLogs / totalOverviewLogs) * 100).toFixed(2) : '0.00';
                  const absentPct = totalOverviewLogs > 0 ? ((absentLogs / totalOverviewLogs) * 100).toFixed(2) : '0.00';

                  // 4. Class-wise Attendance (Chart 4 - Dynamic Table for Assigned Semesters)
                  const classData = targetFacultySemesters.map(semNum => {
                    const semStr = String(semNum).replace(/\D/g, '');
                    const semStudents = (studentsList || []).filter(s => String(s.semester || '').replace(/\D/g, '') === semStr);
                    const count = semStudents.length;

                    const semSessions = allSessions.filter(sess => String(sess.semester || '').replace(/\D/g, '') === semStr);
                    const semLogs = allLogs.filter(l => String(l.semester || '').replace(/\D/g, '') === semStr);
                    let semPresent = 0;
                    semLogs.forEach(l => {
                      const status = String(l.status || '').toLowerCase();
                      if (status === 'success' || status === 'present') semPresent++;
                    });

                    const semExpected = semSessions.length * count;
                    let semRate = '0.00';
                    if (semExpected > 0) {
                      semRate = Math.min(100, (semPresent / semExpected) * 100).toFixed(2);
                    } else if (semLogs.length > 0) {
                      semRate = Math.min(100, (semPresent / semLogs.length) * 100).toFixed(2);
                    }

                    return { name: `Semester ${semStr}`, count, rate: parseFloat(semRate) };
                  });

                  if (classData.length === 0) {
                    classData.push({ name: 'Semester 1', count: 0, rate: 0 });
                  }

                  // Donut SVG helper
                  const C = 2 * Math.PI * 52;
                  const createSegments = (items, total) => {
                    let offset = 0;
                    return items.map(item => {
                      const frac = total > 0 ? (item.value / total) : 0;
                      const strokeDasharray = `${frac * C} ${C}`;
                      const strokeDashoffset = -offset;
                      offset += frac * C;
                      return { ...item, strokeDasharray, strokeDashoffset };
                    });
                  };

                  const donut1Segments = createSegments([
                    { value: b90to100, color: '#3b82f6' },
                    { value: b70to90, color: '#22c55e' },
                    { value: b50to70, color: '#f59e0b' },
                    { value: bBelow50, color: '#ef4444' }
                  ], bracketTotal);

                  const donut3Segments = createSegments([
                    { value: presentLogs, color: '#2563eb' },
                    { value: absentLogs, color: '#ef4444' }
                  ], totalOverviewLogs);

                  // 5. Dynamic Summary Cards Metrics (Daily Summary, Monthly Report, Attendance Analytics)
                  const todayStr = new Date().toISOString().split('T')[0];

                  // A. Daily Summary (Today)
                  const todaySessions = allSessions.filter(sess => {
                    if (!sess) return false;
                    const dVal = sess.date || sess.created_at;
                    if (!dVal) return false;
                    return dVal.split('T')[0] === todayStr;
                  });

                  const todayPresentSet = new Set();
                  allLogs.forEach(l => {
                    if (!l) return;
                    const st = String(l.status || '').toLowerCase();
                    if (st !== 'success' && st !== 'present') return;
                    const dVal = l.date || l.created_at;
                    if (!dVal) return;
                    if (dVal.split('T')[0] === todayStr) {
                      const stdId = String(l.student_id || l.enrollment_no || l.id || '').toLowerCase();
                      const sId = l.qr_session_id || l.otp_id || l.session_id || l.time || 'gen';
                      todayPresentSet.add(`${stdId}_${sId}`);
                    }
                  });
                  const todayPresentCount = todayPresentSet.size;

                  let todayExpectedCount = 0;
                  if (todaySessions.length > 0) {
                    todaySessions.forEach(sess => {
                      const sSem = getSemNum(sess.semester);
                      const sDiv = getDivCode(sess.division);

                      const matchingStudents = facultyStudents.filter(std => {
                        const stdSem = getSemNum(std.semester || std.sem);
                        const stdDiv = getDivCode(std.division || std.div);

                        if (sSem && stdSem && stdSem !== sSem) return false;
                        if (sDiv && stdDiv && stdDiv !== sDiv) return false;
                        return true;
                      });

                      todayExpectedCount += matchingStudents.length > 0 ? matchingStudents.length : totalFacultyStudents;
                    });
                  } else {
                    if (todayPresentCount > 0) {
                      todayExpectedCount = Math.max(todayPresentCount, totalFacultyStudents);
                    }
                  }
                  const todayAbsentCount = Math.max(0, todayExpectedCount - todayPresentCount);
                  const todayRate = todayExpectedCount > 0 ? ((todayPresentCount / todayExpectedCount) * 100).toFixed(2) : '0.00';

                  // B. Monthly Summary
                  let targetMonthStr = '';
                  if ((reportType === 'subject_date_wise' || reportType === 'semester_date_wise') && reportStartDate) {
                    targetMonthStr = reportStartDate.substring(0, 7);
                  }
                  if (!targetMonthStr || !targetMonthStr.includes('-')) {
                    const d = new Date();
                    targetMonthStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
                  }

                  const [targetYr, targetMo] = targetMonthStr.split('-').map(Number);
                  const targetMonthDateObj = new Date(targetYr, targetMo - 1, 1);
                  const nowMonthName = isNaN(targetMonthDateObj.getTime())
                    ? new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
                    : targetMonthDateObj.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

                  const monthlySessions = allSessions.filter(sess => {
                    if (!sess) return false;
                    const dVal = sess.date || sess.created_at;
                    if (!dVal) return false;
                    return dVal.startsWith(targetMonthStr);
                  });

                  const monthlyPresentSet = new Set();
                  allLogs.forEach(l => {
                    if (!l) return;
                    const st = String(l.status || '').toLowerCase();
                    if (st !== 'success' && st !== 'present') return;
                    const dVal = l.date || l.created_at;
                    if (!dVal) return;
                    if (dVal.startsWith(targetMonthStr)) {
                      const stdId = String(l.student_id || l.enrollment_no || l.id || '').toLowerCase();
                      const sId = l.qr_session_id || l.otp_id || l.session_id || l.time || 'gen';
                      monthlyPresentSet.add(`${stdId}_${sId}`);
                    }
                  });
                  const monthlyPresentCount = monthlyPresentSet.size;

                  let monthlyExpectedCount = 0;
                  if (monthlySessions.length > 0) {
                    monthlySessions.forEach(sess => {
                      const sSem = getSemNum(sess.semester);
                      const sDiv = getDivCode(sess.division);

                      const matchingStudents = facultyStudents.filter(std => {
                        const stdSem = getSemNum(std.semester || std.sem);
                        const stdDiv = getDivCode(std.division || std.div);

                        if (sSem && stdSem && stdSem !== sSem) return false;
                        if (sDiv && stdDiv && stdDiv !== sDiv) return false;
                        return true;
                      });

                      monthlyExpectedCount += matchingStudents.length > 0 ? matchingStudents.length : totalFacultyStudents;
                    });
                  } else {
                    if (monthlyPresentCount > 0) {
                      monthlyExpectedCount = Math.max(monthlyPresentCount, totalFacultyStudents);
                    }
                  }
                  const monthlyAbsentCount = Math.max(0, monthlyExpectedCount - monthlyPresentCount);
                  const monthlyAvgRate = monthlyExpectedCount > 0 ? ((monthlyPresentCount / monthlyExpectedCount) * 100).toFixed(2) : '0.00';

                  // C. Attendance Analytics (Best & Lowest Day)
                  const fullDayNames = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday' };
                  let bestDay = 'N/A';
                  let lowestDay = 'N/A';

                  if (weeklyData && weeklyData.length > 0) {
                    const activeDays = weeklyData.filter(d => d.pct > 0);
                    if (activeDays.length > 0) {
                      const sortedBest = [...activeDays].sort((a, b) => b.pct - a.pct);
                      bestDay = `${fullDayNames[sortedBest[0].day] || sortedBest[0].day} (${sortedBest[0].pct}%)`;

                      const sortedLowest = [...activeDays].sort((a, b) => a.pct - b.pct);
                      lowestDay = `${fullDayNames[sortedLowest[0].day] || sortedLowest[0].day} (${sortedLowest[0].pct}%)`;
                    }
                  }

                  return (
                    <>
                      <div className="admin-reports-charts-container" style={{
                        marginBottom: '24px',
                        width: '100%'
                      }}>
                        {/* ROW 1 - CHART 1: Attendance Brackets Donut */}
                        <div style={{
                          background: '#ffffff',
                          border: '1.5px solid #e2e8f0',
                          borderRadius: '16px',
                          padding: '24px',
                          boxShadow: '0 2px 10px rgba(0,0,0,0.03)',
                          display: 'flex',
                          flexDirection: 'column',
                          justify: 'space-between'
                        }}>
                          <h4 style={{ fontSize: '1.05rem', fontWeight: '700', color: '#1e293b', margin: '0 0 16px 0' }}>
                            Percentage Attendance
                          </h4>
                          <div style={{
                            display: 'flex',
                            alignItems: 'center',
                            justify: 'space-between',
                            gap: '20px',
                            flexWrap: 'wrap',
                            width: '100%'
                          }}>
                            <div style={{ position: 'relative', width: '150px', height: '150px', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto' }}>
                              <svg viewBox="0 0 140 140" style={{ width: '140px', height: '140px', transform: 'rotate(-90deg)' }}>
                                <circle cx="70" cy="70" r="52" fill="none" stroke="#e2e8f0" strokeWidth="18" />
                                {donut1Segments.map((seg, i) => (
                                  <circle
                                    key={i}
                                    cx="70"
                                    cy="70"
                                    r="52"
                                    fill="none"
                                    stroke={seg.color}
                                    strokeWidth="18"
                                    strokeDasharray={seg.strokeDasharray}
                                    strokeDashoffset={seg.strokeDashoffset}
                                    style={{ transition: 'stroke-dasharray 0.5s ease' }}
                                  />
                                ))}
                              </svg>
                              <div style={{ position: 'absolute', textAlign: 'center', pointerEvents: 'none' }}>
                                <div style={{ fontSize: '1.6rem', fontWeight: '800', color: '#0f172a', lineHeight: 1 }}>
                                  {bracketTotal}
                                </div>
                                <div style={{ fontSize: '0.72rem', fontWeight: '600', color: '#64748b', marginTop: '2px' }}>
                                  Total students
                                </div>
                              </div>
                            </div>

                            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', flex: 1, minWidth: '170px' }}>
                              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
                                <span style={{ width: '10px', height: '10px', borderRadius: '3px', background: '#3b82f6', marginTop: '5px', flexShrink: 0 }} />
                                <div>
                                  <div style={{ fontSize: '0.78rem', color: '#64748b', fontWeight: '500' }}>90% - 100% Attendance</div>
                                  <div style={{ fontSize: '0.98rem', fontWeight: '700', color: '#0f172a' }}>{b90to100} Students</div>
                                </div>
                              </div>

                              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
                                <span style={{ width: '10px', height: '10px', borderRadius: '3px', background: '#22c55e', marginTop: '5px', flexShrink: 0 }} />
                                <div>
                                  <div style={{ fontSize: '0.78rem', color: '#64748b', fontWeight: '500' }}>70% - 90% Attendance</div>
                                  <div style={{ fontSize: '0.98rem', fontWeight: '700', color: '#0f172a' }}>{b70to90} Students</div>
                                </div>
                              </div>

                              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
                                <span style={{ width: '10px', height: '10px', borderRadius: '3px', background: '#f59e0b', marginTop: '5px', flexShrink: 0 }} />
                                <div>
                                  <div style={{ fontSize: '0.78rem', color: '#64748b', fontWeight: '500' }}>50% - 70% Attendance</div>
                                  <div style={{ fontSize: '0.98rem', fontWeight: '700', color: '#0f172a' }}>{b50to70} Students</div>
                                </div>
                              </div>

                              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
                                <span style={{ width: '10px', height: '10px', borderRadius: '3px', background: '#ef4444', marginTop: '5px', flexShrink: 0 }} />
                                <div>
                                  <div style={{ fontSize: '0.78rem', color: '#64748b', fontWeight: '500' }}>Below 50% Attendance</div>
                                  <div style={{ fontSize: '0.98rem', fontWeight: '700', color: '#0f172a' }}>{bBelow50} Students</div>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* ROW 1 - CHART 2: Weekly Attendance Trend Bar Chart */}
                        <div style={{
                          background: '#ffffff',
                          border: '1.5px solid #e2e8f0',
                          borderRadius: '16px',
                          padding: '24px',
                          boxShadow: '0 2px 10px rgba(0,0,0,0.03)',
                          display: 'flex',
                          flexDirection: 'column',
                          justify: 'space-between'
                        }}>
                          <h4 style={{ fontSize: '1.05rem', fontWeight: '700', color: '#1e293b', margin: '0 0 16px 0' }}>
                            Weekly Attendance Trend
                          </h4>

                          <div style={{ position: 'relative', height: '170px', display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', paddingLeft: '35px', paddingBottom: '24px' }}>
                            {['100%', '75%', '50%', '25%', '0%'].map((lvl, idx) => (
                              <div key={lvl} style={{ position: 'absolute', left: '0', right: '0', top: `${idx * 25}%`, display: 'flex', alignItems: 'center' }}>
                                <span style={{ fontSize: '0.7rem', color: '#94a3b8', width: '30px', textAlign: 'right', paddingRight: '8px' }}>{lvl}</span>
                                <div style={{ flex: 1, borderTop: '1px dashed #e2e8f0' }} />
                              </div>
                            ))}

                            {weeklyData.map((d) => (
                              <div key={d.day} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', zIndex: 1, width: '32px' }}>
                                <span style={{ fontSize: '0.72rem', fontWeight: '700', color: '#1e293b', marginBottom: '4px' }}>
                                  {d.pct}%
                                </span>
                                <div style={{
                                  width: '24px',
                                  height: `${(d.pct / 100) * 115}px`,
                                  background: '#2563eb',
                                  borderRadius: '4px 4px 0 0',
                                  transition: 'height 0.4s ease'
                                }} />
                                <span style={{ fontSize: '0.75rem', fontWeight: '600', color: '#64748b', marginTop: '6px', position: 'absolute', bottom: '0' }}>
                                  {d.day}
                                </span>
                              </div>
                            ))}
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', marginTop: '10px' }}>
                            <span style={{ width: '10px', height: '10px', background: '#2563eb', borderRadius: '2px' }} />
                            <span style={{ fontSize: '0.78rem', fontWeight: '600', color: '#475569' }}>Attendance %</span>
                          </div>
                        </div>

                        {/* ROW 2 - CHART 3: Attendance Overview Donut */}
                        <div style={{
                          background: '#ffffff',
                          border: '1.5px solid #e2e8f0',
                          borderRadius: '16px',
                          padding: '24px',
                          boxShadow: '0 2px 10px rgba(0,0,0,0.03)',
                          display: 'flex',
                          flexDirection: 'column',
                          justify: 'space-between'
                        }}>
                          <h4 style={{ fontSize: '1.05rem', fontWeight: '700', color: '#1e293b', margin: '0 0 16px 0' }}>
                            Attendance Overview
                          </h4>

                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '20px', flexWrap: 'wrap' }}>
                            <div style={{ position: 'relative', width: '150px', height: '150px', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto' }}>
                              <svg viewBox="0 0 140 140" style={{ width: '140px', height: '140px', transform: 'rotate(-90deg)' }}>
                                {donut3Segments.map((seg, i) => (
                                  <circle
                                    key={i}
                                    cx="70"
                                    cy="70"
                                    r="52"
                                    fill="none"
                                    stroke={seg.color}
                                    strokeWidth="18"
                                    strokeDasharray={seg.strokeDasharray}
                                    strokeDashoffset={seg.strokeDashoffset}
                                    style={{ transition: 'stroke-dasharray 0.5s ease' }}
                                  />
                                ))}
                              </svg>
                              <div style={{ position: 'absolute', textAlign: 'center', pointerEvents: 'none' }}>
                                <div style={{ fontSize: '1.3rem', fontWeight: '800', color: '#0f172a', lineHeight: 1 }}>
                                  {totalOverviewLogs.toLocaleString()}
                                </div>
                                <div style={{ fontSize: '0.72rem', fontWeight: '600', color: '#64748b', marginTop: '2px' }}>
                                  Students
                                </div>
                              </div>
                            </div>

                            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', flex: 1, minWidth: '160px' }}>
                              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
                                <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: '#2563eb', marginTop: '5px', flexShrink: 0 }} />
                                <div>
                                  <div style={{ fontSize: '0.8rem', color: '#64748b', fontWeight: '500' }}>Present</div>
                                  <div style={{ fontSize: '0.95rem', fontWeight: '700', color: '#0f172a' }}>
                                    {presentLogs.toLocaleString()} ({presentPct}%)
                                  </div>
                                </div>
                              </div>

                              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
                                <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: '#ef4444', marginTop: '5px', flexShrink: 0 }} />
                                <div>
                                  <div style={{ fontSize: '0.8rem', color: '#64748b', fontWeight: '500' }}>Absent</div>
                                  <div style={{ fontSize: '0.95rem', fontWeight: '700', color: '#0f172a' }}>
                                    {absentLogs.toLocaleString()} ({absentPct}%)
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* ROW 2 - CHART 4: Class-wise Attendance Table */}
                        <div style={{
                          background: '#ffffff',
                          border: '1.5px solid #e2e8f0',
                          borderRadius: '16px',
                          padding: '24px',
                          boxShadow: '0 2px 10px rgba(0,0,0,0.03)',
                          display: 'flex',
                          flexDirection: 'column'
                        }}>
                          <h4 style={{ fontSize: '1.05rem', fontWeight: '700', color: '#1e293b', margin: '0 0 16px 0' }}>
                            Class-wise Attendance
                          </h4>

                          <div style={{ border: '1px solid #edf2f7', borderRadius: '10px', overflow: 'hidden' }}>
                            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
                              <thead>
                                <tr style={{ background: '#f8fafc', borderBottom: '1.5px solid #e2e8f0' }}>
                                  <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: '700', color: '#475569' }}>Class</th>
                                  <th style={{ textAlign: 'center', padding: '10px 14px', fontWeight: '700', color: '#475569' }}>Total Students</th>
                                  <th style={{ textAlign: 'right', padding: '10px 14px', fontWeight: '700', color: '#475569' }}>Attendance Rate</th>
                                </tr>
                              </thead>
                              <tbody>
                                {classData.map((cls, idx) => (
                                  <tr key={cls.name} style={{ borderBottom: idx < classData.length - 1 ? '1px solid #f1f5f9' : 'none' }}>
                                    <td style={{ padding: '10px 14px', fontWeight: '600', color: '#1e293b' }}>{cls.name}</td>
                                    <td style={{ padding: '10px 14px', textAlign: 'center', fontWeight: '600', color: '#475569' }}>{cls.count}</td>
                                    <td style={{ padding: '10px 14px', textAlign: 'right' }}>
                                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '8px' }}>
                                        <span style={{ fontWeight: '700', color: '#0f172a' }}>{cls.rate.toFixed(2)}%</span>
                                        <div style={{ width: '60px', height: '6px', background: '#e2e8f0', borderRadius: '999px', overflow: 'hidden' }}>
                                          <div style={{ width: `${cls.rate}%`, height: '100%', background: '#2563eb', borderRadius: '999px' }} />
                                        </div>
                                      </div>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      </div>

                      {/* SUMMARY REPORT CARDS (BELOW CHARTS) */}
                      <div className="admin-reports-summary-cards-container" style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
                        gap: '20px',
                        marginTop: '24px',
                        width: '100%'
                      }}>
                        {/* CARD 1: Daily Summary (Today) */}
                        <div style={{
                          background: '#ffffff',
                          border: '1.5px solid #e2e8f0',
                          borderRadius: '16px',
                          padding: '20px 22px',
                          boxShadow: '0 2px 10px rgba(0,0,0,0.03)',
                          display: 'flex',
                          flexDirection: 'column',
                          justifyContent: 'space-between'
                        }}>
                          <h4 style={{ fontSize: '0.98rem', fontWeight: '700', color: '#1e293b', margin: '0 0 16px 0' }}>
                            Daily Summary (Today)
                          </h4>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                            <div style={{
                              background: '#eff6ff',
                              padding: '12px',
                              borderRadius: '14px',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              flexShrink: 0
                            }}>
                              <Calendar size={32} color="#2563eb" strokeWidth={2.2} />
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flex: 1, gap: '4px' }}>
                              <div style={{ textAlign: 'center', flex: 1 }}>
                                <div style={{ fontSize: '0.73rem', fontWeight: '600', color: '#64748b', marginBottom: '4px' }}>Present</div>
                                <div style={{ fontSize: '1.2rem', fontWeight: '800', color: '#16a34a' }}>{todayPresentCount.toLocaleString()}</div>
                              </div>
                              <div style={{ width: '1px', height: '36px', background: '#e2e8f0' }} />
                              <div style={{ textAlign: 'center', flex: 1 }}>
                                <div style={{ fontSize: '0.73rem', fontWeight: '600', color: '#64748b', marginBottom: '4px' }}>Absent</div>
                                <div style={{ fontSize: '1.2rem', fontWeight: '800', color: '#dc2626' }}>{todayAbsentCount.toLocaleString()}</div>
                              </div>
                              <div style={{ width: '1px', height: '36px', background: '#e2e8f0' }} />
                              <div style={{ textAlign: 'center', flex: 1 }}>
                                <div style={{ fontSize: '0.73rem', fontWeight: '600', color: '#64748b', marginBottom: '4px', whiteSpace: 'nowrap' }}>Attendance Rate</div>
                                <div style={{ fontSize: '1.2rem', fontWeight: '800', color: '#2563eb' }}>{todayRate}%</div>
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* CARD 2: Monthly Report (May 2026) */}
                        <div style={{
                          background: '#ffffff',
                          border: '1.5px solid #e2e8f0',
                          borderRadius: '16px',
                          padding: '20px 22px',
                          boxShadow: '0 2px 10px rgba(0,0,0,0.03)',
                          display: 'flex',
                          flexDirection: 'column',
                          justifyContent: 'space-between'
                        }}>
                          <h4 style={{ fontSize: '0.98rem', fontWeight: '700', color: '#1e293b', margin: '0 0 16px 0' }}>
                            Monthly Report ({nowMonthName})
                          </h4>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                            <div style={{
                              background: '#eff6ff',
                              padding: '12px',
                              borderRadius: '14px',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              flexShrink: 0
                            }}>
                              <Calendar size={32} color="#2563eb" strokeWidth={2.2} />
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flex: 1, gap: '4px' }}>
                              <div style={{ textAlign: 'center', flex: 1 }}>
                                <div style={{ fontSize: '0.73rem', fontWeight: '600', color: '#64748b', marginBottom: '4px', whiteSpace: 'nowrap' }}>Avg. Attendance</div>
                                <div style={{ fontSize: '1.2rem', fontWeight: '800', color: '#2563eb' }}>{monthlyAvgRate}%</div>
                              </div>
                              <div style={{ width: '1px', height: '36px', background: '#e2e8f0' }} />
                              <div style={{ textAlign: 'center', flex: 1 }}>
                                <div style={{ fontSize: '0.73rem', fontWeight: '600', color: '#64748b', marginBottom: '4px', whiteSpace: 'nowrap' }}>Total Present</div>
                                <div style={{ fontSize: '1.2rem', fontWeight: '800', color: '#16a34a' }}>{monthlyPresentCount.toLocaleString()}</div>
                              </div>
                              <div style={{ width: '1px', height: '36px', background: '#e2e8f0' }} />
                              <div style={{ textAlign: 'center', flex: 1 }}>
                                <div style={{ fontSize: '0.73rem', fontWeight: '600', color: '#64748b', marginBottom: '4px', whiteSpace: 'nowrap' }}>Total Absent</div>
                                <div style={{ fontSize: '1.2rem', fontWeight: '800', color: '#dc2626' }}>{monthlyAbsentCount.toLocaleString()}</div>
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* CARD 3: Attendance Analytics */}
                        <div style={{
                          background: '#ffffff',
                          border: '1.5px solid #e2e8f0',
                          borderRadius: '16px',
                          padding: '20px 22px',
                          boxShadow: '0 2px 10px rgba(0,0,0,0.03)',
                          display: 'flex',
                          flexDirection: 'column',
                          justifyContent: 'space-between'
                        }}>
                          <h4 style={{ fontSize: '0.98rem', fontWeight: '700', color: '#1e293b', margin: '0 0 16px 0' }}>
                            Attendance Analytics
                          </h4>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                            <div style={{
                              background: '#eff6ff',
                              padding: '12px',
                              borderRadius: '14px',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              flexShrink: 0
                            }}>
                              <TrendingUp size={32} color="#2563eb" strokeWidth={2.2} />
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-around', flex: 1, gap: '8px' }}>
                              <div style={{ textAlign: 'center', flex: 1 }}>
                                <div style={{ fontSize: '0.73rem', fontWeight: '600', color: '#64748b', marginBottom: '4px', whiteSpace: 'nowrap' }}>Best Attendance Day</div>
                                <div style={{ fontSize: '1.2rem', fontWeight: '800', color: '#16a34a' }}>{bestDay}</div>
                              </div>
                              <div style={{ width: '1px', height: '36px', background: '#e2e8f0' }} />
                              <div style={{ textAlign: 'center', flex: 1 }}>
                                <div style={{ fontSize: '0.73rem', fontWeight: '600', color: '#64748b', marginBottom: '4px', whiteSpace: 'nowrap' }}>Lowest Attendance Day</div>
                                <div style={{ fontSize: '1.2rem', fontWeight: '800', color: '#dc2626' }}>{lowestDay}</div>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    </>
                  );
                })()}


              </div>
            )}

            {activeTab === 'settings' && (
              <div style={styles.tabPanel}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: '24px', maxWidth: '1000px', margin: '0 auto', width: '100%' }}>

                  {/* CARD 1: UPDATE PROFILE DETAILS */}
                  <div className="glass-panel" style={{ padding: isMobile ? '20px 16px' : '30px', display: 'flex', flexDirection: 'column', gap: '18px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', borderBottom: '1px solid rgba(255,255,255,0.08)', paddingBottom: '14px' }}>
                      <div style={{ background: 'rgba(59, 130, 246, 0.15)', padding: '10px', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <User size={24} color="#3b82f6" />
                      </div>
                      <div>
                        <h3 style={{ ...styles.cardTitle, margin: 0 }}>Faculty Profile</h3>
                        <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: 0, marginTop: '4px' }}>Update account identity and details</p>
                      </div>
                    </div>

                    {profileMessage.text && (
                      <div style={{
                        ...styles.statusAlert,
                        ...(profileMessage.type === 'success' ? styles.statusSuccess : styles.statusDanger),
                        marginBottom: '5px'
                      }}>
                        {profileMessage.text}
                      </div>
                    )}

                    <form onSubmit={handleUpdateProfile} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                      <div style={styles.formGroup}>
                        <label style={styles.formLabel}>Role & Status</label>
                        <div>
                          <span className="status-badge success" style={{ fontSize: '0.85rem', padding: '6px 12px', display: 'inline-block', fontWeight: 'bold' }}>
                            {activeUser?.hasAdminAccess || user?.hasAdminAccess ? 'Administrator (Active)' : 'Faculty (Active)'}
                          </span>
                        </div>
                      </div>

                      <div style={styles.formGroup}>
                        <label style={styles.formLabel}>Full Name</label>
                        <input
                          type="text"
                          className="glass-input"
                          placeholder="Enter Faculty Name"
                          value={profileForm.name}
                          onChange={(e) => setProfileForm({ ...profileForm, name: e.target.value })}
                          required
                        />
                      </div>

                      <div style={styles.formGroup}>
                        <label style={styles.formLabel}>Email Address</label>
                        <input
                          type="email"
                          className="glass-input"
                          placeholder="Enter Faculty Email Address"
                          value={profileForm.email}
                          onChange={(e) => setProfileForm({ ...profileForm, email: e.target.value.toLowerCase() })}
                          required
                        />
                      </div>

                      <div style={styles.formGroup}>
                        <label style={styles.formLabel}>Mobile Number</label>
                        <input
                          type="tel"
                          className="glass-input"
                          placeholder="Enter Faculty Mobile Number"
                          value={profileForm.mobile}
                          onChange={(e) => setProfileForm({ ...profileForm, mobile: e.target.value })}
                        />
                      </div>

                      <button type="submit" className="btn btn-primary" style={{ width: '100%', marginTop: '10px' }} disabled={profileLoading}>
                        {profileLoading ? 'Saving Changes...' : 'Save Profile Details'}
                      </button>
                    </form>
                  </div>

                  {/* CARD 2: CHANGE PASSWORD */}
                  <div className="glass-panel" style={{ padding: isMobile ? '20px 16px' : '30px', display: 'flex', flexDirection: 'column', gap: '18px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', borderBottom: '1px solid rgba(255,255,255,0.08)', paddingBottom: '14px' }}>
                      <div style={{ background: 'rgba(147, 51, 234, 0.15)', padding: '10px', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <KeyRound size={24} color="#9333ea" />
                      </div>
                      <div>
                        <h3 style={{ ...styles.cardTitle, margin: 0 }}>Change Password</h3>
                        <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: 0, marginTop: '4px' }}>Manage security and credentials</p>
                      </div>
                    </div>

                    {settingsMessage.text && (
                      <div style={{
                        ...styles.statusAlert,
                        ...(settingsMessage.type === 'success' ? styles.statusSuccess : styles.statusDanger),
                        marginBottom: '5px'
                      }}>
                        {settingsMessage.text}
                      </div>
                    )}

                    <form onSubmit={handlePasswordChangeSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                      <div style={styles.formGroup}>
                        <label style={styles.formLabel}>Current Password</label>
                        <input
                          type="password"
                          className="glass-input"
                          placeholder="Enter current password"
                          value={changePasswordForm.currentPassword}
                          onChange={(e) => setChangePasswordForm({ ...changePasswordForm, currentPassword: e.target.value })}
                          required
                        />
                      </div>

                      <div style={styles.formGroup}>
                        <label style={styles.formLabel}>New Password</label>
                        <input
                          type="password"
                          className="glass-input"
                          placeholder="Enter new password"
                          value={changePasswordForm.newPassword}
                          onChange={(e) => setChangePasswordForm({ ...changePasswordForm, newPassword: e.target.value })}
                          required
                        />
                      </div>

                      <div style={styles.formGroup}>
                        <label style={styles.formLabel}>Confirm New Password</label>
                        <input
                          type="password"
                          className="glass-input"
                          placeholder="Confirm new password"
                          value={changePasswordForm.confirmPassword}
                          onChange={(e) => setChangePasswordForm({ ...changePasswordForm, confirmPassword: e.target.value })}
                          required
                        />
                      </div>

                      <button type="submit" className="btn btn-primary" style={{ width: '100%', marginTop: '10px' }} disabled={settingsLoading}>
                        {settingsLoading ? 'Updating...' : 'Update Password'}
                      </button>
                    </form>
                  </div>

                  {/* CARD 3: THEME SETTINGS (DARK / LIGHT MODE) */}
                  <div className="glass-panel" style={{ padding: isMobile ? '20px 16px' : '30px', display: 'flex', flexDirection: 'column', gap: '18px', gridColumn: '1 / -1' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', borderBottom: '1px solid rgba(255,255,255,0.08)', paddingBottom: '14px' }}>
                      <div style={{
                        background: theme === 'dark' ? 'rgba(99, 102, 241, 0.15)' : 'rgba(245, 158, 11, 0.15)',
                        padding: '10px',
                        borderRadius: '12px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}>
                        {theme === 'dark' ? <Moon size={24} color="#818cf8" /> : <Sun size={24} color="#f59e0b" />}
                      </div>
                      <div>
                        <h3 style={{ ...styles.cardTitle, margin: 0 }}>Theme & Appearance Settings</h3>
                        <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: 0, marginTop: '4px' }}>
                          Toggle between Dark Mode and Light Mode interface
                        </p>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 20px', borderRadius: '12px', background: 'rgba(255, 255, 255, 0.04)', border: '1px solid var(--border-light)', flexWrap: 'wrap', gap: '12px' }}>
                      <div>
                        <div style={{ fontWeight: '700', fontSize: '0.95rem', color: 'var(--text-primary)' }}>
                          Dark Mode Theme
                        </div>
                        <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
                          ON: Deep royal navy dark theme | OFF: Crisp bright light theme
                        </div>
                      </div>

                      {/* Toggle Switch matching user photo */}
                      <div
                        onClick={toggleTheme}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '12px',
                          cursor: 'pointer',
                          userSelect: 'none'
                        }}
                      >
                        <span style={{
                          fontSize: '0.95rem',
                          fontWeight: '800',
                          color: theme === 'dark' ? '#38bdf8' : '#8898aa',
                          minWidth: '32px',
                          textAlign: 'right'
                        }}>
                          {theme === 'dark' ? 'ON' : 'OFF'}
                        </span>

                        <div
                          style={{
                            width: '58px',
                            height: '30px',
                            borderRadius: '9999px',
                            backgroundColor: theme === 'dark' ? '#1e293b' : '#334155',
                            border: theme === 'dark' ? '1.5px solid #38bdf8' : '1.5px solid rgba(255, 255, 255, 0.15)',
                            padding: '3px',
                            display: 'flex',
                            alignItems: 'center',
                            transition: 'all 0.25s ease',
                            boxShadow: theme === 'dark' ? '0 0 12px rgba(56, 189, 248, 0.35)' : 'inset 0 1px 3px rgba(0,0,0,0.3)',
                            position: 'relative'
                          }}
                        >
                          <div
                            style={{
                              width: '22px',
                              height: '22px',
                              borderRadius: '50%',
                              backgroundColor: '#ffffff',
                              transform: theme === 'dark' ? 'translateX(28px)' : 'translateX(0px)',
                              transition: 'transform 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              boxShadow: '0 2px 5px rgba(0, 0, 0, 0.35)'
                            }}
                          >
                            <Moon size={13} color="#0f172a" strokeWidth={2.5} />
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                </div>

                {/* CARD 2: MOBILE NAVIGATION SETTINGS */}
                <div className="glass-panel" style={{ ...styles.cardPadding, padding: isMobile ? '12px 8px' : '28px', marginTop: '24px', maxWidth: '1000px', margin: '24px auto 0 auto', width: '100%', boxSizing: 'border-box' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', borderBottom: '1px solid rgba(255,255,255,0.08)', paddingBottom: '14px', marginBottom: '16px' }}>
                    <div style={{ background: 'rgba(245, 158, 11, 0.15)', padding: '10px', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <Menu size={24} color="#f59e0b" />
                    </div>
                    <div>
                      <h3 style={{ ...styles.cardTitle, margin: 0 }}>Mobile Navigation Settings</h3>
                      <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: 0, marginTop: '5px' }}>Configure floating mobile menu button display</p>
                    </div>
                  </div>

                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '16px 20px',
                    borderRadius: '14px',
                    background: showFloatingMobileMenu ? '#fffbeb' : '#f8fafc',
                    border: showFloatingMobileMenu ? '1.5px solid #fcd34d' : '1.5px solid #e2e8f0',
                    boxShadow: showFloatingMobileMenu ? '0 4px 14px rgba(245, 158, 11, 0.12)' : 'none',
                    flexWrap: 'wrap',
                    gap: '14px',
                    transition: 'all 0.25s ease'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                      {showFloatingMobileMenu && (
                        <div style={{
                          width: '42px',
                          height: '42px',
                          borderRadius: '12px',
                          background: 'linear-gradient(135deg, #fef3c7, #fde68a)',
                          border: '1px solid #fcd34d',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          boxShadow: '0 4px 10px rgba(245, 158, 11, 0.2)',
                          flexShrink: 0
                        }}>
                          <Menu size={20} color="#d97706" />
                        </div>
                      )}

                      <div>
                        <div style={{ fontWeight: '700', fontSize: '0.96rem', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          <span>Bottom Floating Hamburger Button</span>
                          {showFloatingMobileMenu && (
                            <span style={{
                              fontSize: '0.68rem',
                              padding: '2px 8px',
                              borderRadius: '6px',
                              fontWeight: '800',
                              background: '#fef3c7',
                              color: '#d97706',
                              border: '1px solid #fde68a',
                              letterSpacing: '0.5px'
                            }}>
                              ENABLED
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '0.82rem', color: '#64748b', marginTop: '4px' }}>
                          {showFloatingMobileMenu
                            ? 'ON: Bottom floating menu button enabled'
                            : 'ON: Bottom floating menu button | OFF: Top header banner menu button'}
                        </div>
                      </div>
                    </div>

                    {/* Single Interactive ON/OFF Pill Toggle Switch */}
                    <div
                      onClick={handleToggleFloatingMobileMenu}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '10px',
                        cursor: 'pointer',
                        userSelect: 'none'
                      }}
                    >
                      <span style={{
                        fontSize: '0.9rem',
                        fontWeight: '800',
                        color: showFloatingMobileMenu ? '#d97706' : '#64748b',
                        minWidth: '30px',
                        textAlign: 'right'
                      }}>
                        {showFloatingMobileMenu ? 'ON' : 'OFF'}
                      </span>

                      <div
                        style={{
                          width: '58px',
                          height: '30px',
                          borderRadius: '9999px',
                          background: showFloatingMobileMenu ? 'linear-gradient(135deg, #f59e0b, #d97706)' : '#334155',
                          border: showFloatingMobileMenu ? '1.5px solid #d97706' : '1.5px solid #475569',
                          padding: '3px',
                          display: 'flex',
                          alignItems: 'center',
                          transition: 'all 0.25s ease',
                          boxShadow: showFloatingMobileMenu ? '0 3px 10px rgba(245, 158, 11, 0.4)' : 'inset 0 1px 3px rgba(0,0,0,0.3)',
                          position: 'relative'
                        }}
                      >
                        <div
                          style={{
                            width: '22px',
                            height: '22px',
                            borderRadius: '50%',
                            backgroundColor: '#ffffff',
                            transform: showFloatingMobileMenu ? 'translateX(28px)' : 'translateX(0px)',
                            transition: 'transform 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            boxShadow: '0 2px 5px rgba(0, 0, 0, 0.3)'
                          }}
                        >
                          <Menu size={13} color={showFloatingMobileMenu ? '#d97706' : '#475569'} strokeWidth={2.5} />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* CARD 3: ACCOUNT ACTIONS / SIGN OUT (MOBILE ONLY) */}
                <div className="glass-panel mobile-only-signout-card" style={{ ...styles.cardPadding, padding: isMobile ? '12px 16px' : '24px 30px', marginTop: '24px', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '16px', background: 'rgba(239, 68, 68, 0.05)', border: '1px solid rgba(239, 68, 68, 0.2)', borderRadius: '16px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                    <div style={{ background: 'rgba(239, 68, 68, 0.15)', padding: '12px', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <LogOut size={24} color="#ef4444" />
                    </div>
                    <div>
                      <h3 style={{ ...styles.cardTitle, margin: 0, color: 'var(--text-primary)' }}>Sign Out of Account</h3>
                      <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', margin: 0, marginTop: '4px' }}>Safely end your faculty session</p>
                    </div>
                  </div>

                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={onLogout}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '8px',
                      background: 'linear-gradient(135deg, #ef4444, #b91c1c)',
                      color: '#ffffff',
                      border: 'none',
                      padding: '10px 22px',
                      borderRadius: '10px',
                      fontWeight: '700',
                      boxShadow: '0 4px 14px rgba(239, 68, 68, 0.35)',
                      cursor: 'pointer'
                    }}
                  >
                    <LogOut size={18} color="#ffffff" />
                    <span style={{ color: '#ffffff' }}>Sign Out</span>
                  </button>
                </div>
              </div>
            )}


            {/* ===== MANUAL ATTENDANCE TAB ===== */}
            {activeTab === 'manual' && (
              <div style={styles.tabContent}>
                {/* Header */}
                <div className="glass-panel" style={{ ...styles.cardPadding, marginBottom: '20px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                    <div style={{
                      width: '48px', height: '48px', borderRadius: '14px',
                      background: 'linear-gradient(135deg, #f59e0b, #d97706)',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      boxShadow: '0 6px 20px rgba(245,158,11,0.35)', flexShrink: 0
                    }}>
                      <ClipboardList size={24} color="#fff" />
                    </div>
                    <div style={{ flex: 1 }}>
                      <h2 style={{ ...styles.cardTitle, margin: 0 }}>Manual Attendance</h2>
                      <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginTop: '4px', margin: 0 }}>
                        Mark attendance manually per session for students without a smartphone.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Legend */}
                <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', marginBottom: '20px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                    <span style={{ width: '12px', height: '12px', borderRadius: '50%', background: '#22c55e', flexShrink: 0 }} />
                    Present (via Smartphone)
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                    <span style={{ width: '12px', height: '12px', borderRadius: '50%', background: '#f59e0b', flexShrink: 0 }} />
                    Present (Manually by Faculty)
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                    <span style={{ width: '12px', height: '12px', borderRadius: '50%', background: '#ef4444', flexShrink: 0 }} />
                    Absent / Not Yet Marked
                  </div>
                </div>

                {/* Session Folder View or Student List */}
                {!manualSessionFolder ? (
                  /* Dynamic Generated Session Folders Grid */
                  <div className="glass-panel" style={{ ...styles.cardPadding, padding: isMobile ? '12px 8px' : '28px' }}>
                    <div style={{
                      display: 'flex',
                      alignItems: isMobile ? 'flex-start' : 'center',
                      justifyContent: 'space-between',
                      flexDirection: isMobile ? 'column' : 'row',
                      gap: '16px',
                      marginBottom: '20px'
                    }}>
                      <div>
                        <h3 style={{ ...styles.cardTitle, margin: 0 }}>
                          Select Session Folder {manualDate === getLocalDateStr(new Date()) ? "(Today)" : `(${manualDate})`}
                        </h3>
                        <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', margin: '4px 0 0 0' }}>
                          Choose a date to view past sessions and mark missing student attendance
                        </p>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'nowrap', flexShrink: 0 }}>
                        <input
                          type="date"
                          value={manualDate}
                          max={getLocalDateStr(new Date())}
                          onChange={(e) => {
                            if (e.target.value) {
                              setManualDate(e.target.value);
                            }
                          }}
                          style={{
                            width: '155px',
                            height: '38px',
                            boxSizing: 'border-box',
                            background: '#ffffff',
                            border: '1.5px solid #cbd5e1',
                            borderRadius: '12px',
                            padding: '6px 12px',
                            color: '#0f172a',
                            fontSize: '0.88rem',
                            fontWeight: '600',
                            fontFamily: 'inherit',
                            outline: 'none',
                            cursor: 'pointer',
                            boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
                            flexShrink: 0
                          }}
                        />
                        {manualDate !== getLocalDateStr(new Date()) && (
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() => setManualDate(getLocalDateStr(new Date()))}
                            style={{
                              fontSize: '0.82rem',
                              padding: '0 14px',
                              height: '38px',
                              borderRadius: '12px',
                              fontWeight: '600',
                              whiteSpace: 'nowrap',
                              flexShrink: 0
                            }}
                          >
                            Today
                          </button>
                        )}
                      </div>
                    </div>

                    {(() => {
                      const combinedLogsForGrid = [...(Array.isArray(liveLogs) ? liveLogs : []), ...(Array.isArray(manualTodayLogs) ? manualTodayLogs : [])];
                      const safeSessions = (Array.isArray(facultySessionsToday) ? facultySessionsToday : []).filter(sess => {
                        const targetSemNum = String(sess.semester || '').replace(/\D/g, '');
                        if (targetSemNum && (studentsList || []).length > 0) {
                          const semHasAnyStudents = (studentsList || []).some(s => String(s.semester || '').replace(/\D/g, '') === targetSemNum);
                          if (!semHasAnyStudents) {
                            const hasAnyPresent = combinedLogsForGrid.some(l =>
                              l.status === 'Success' &&
                              ((sess.qr_session_id && String(l.qr_session_id) === String(sess.qr_session_id)) ||
                                (sess.otp_id && String(l.otp_id) === String(sess.otp_id)))
                            );
                            if (!hasAnyPresent) return false;
                          }
                        }
                        return true;
                      });
                      if (safeSessions.length === 0) {
                        return (
                          <div style={{ textAlign: 'center', padding: '40px 20px', color: 'var(--text-muted)' }}>
                            <Folder size={48} color="var(--text-muted)" style={{ marginBottom: '12px' }} />
                            <p style={{ fontSize: '0.95rem', fontWeight: '600', color: 'var(--text-secondary)' }}>
                              {manualDate === getLocalDateStr(new Date()) ? "No sessions started today yet." : `No sessions found for ${manualDate}.`}
                            </p>
                            <p style={{ fontSize: '0.82rem', marginTop: '6px' }}>
                              {manualDate === getLocalDateStr(new Date())
                                ? "Please generate a Live QR or OTP session from the OTP/QR tab first to create a session folder."
                                : "No QR or OTP sessions were conducted on this date."}
                            </p>
                          </div>
                        );
                      }

                      return (
                        <div style={{
                          display: 'grid',
                          gridTemplateColumns: isMobile ? '1fr' : 'repeat(auto-fill, minmax(220px, 1fr))',
                          gap: '16px'
                        }}>
                          {safeSessions.map(sess => {
                            const targetSemNum = String(sess.semester || '').replace(/\D/g, '');
                            let targetStudents = (studentsList || []).filter(s => {
                              const sSemNum = String(s.semester || '').replace(/\D/g, '');
                              if (targetSemNum && sSemNum !== targetSemNum) return false;
                              return isDivMatch(s.division, sess.division);
                            });
                            if (targetStudents.length === 0 && !targetSemNum && (studentsList || []).length > 0) {
                              targetStudents = (studentsList || []).filter(s => isDivMatch(s.division, sess.division));
                              if (targetStudents.length === 0) {
                                targetStudents = (studentsList || []);
                              }
                            }

                            const combinedLogs = combinedLogsForGrid;
                            const matchingPresentStudentIds = new Set();
                            combinedLogs.forEach(l => {
                              if (l.status !== 'Success') return;
                              if ((sess.qr_session_id && String(l.qr_session_id) === String(sess.qr_session_id)) ||
                                (sess.otp_id && String(l.otp_id) === String(sess.otp_id))) {
                                const sId = l.student_id || l.student?.id || (l.enrollment_no ? String(l.enrollment_no).trim().toLowerCase() : null);
                                if (sId) matchingPresentStudentIds.add(String(sId));
                              }
                            });
                            const sessionPresentCount = matchingPresentStudentIds.size;

                            return (
                              <div
                                key={sess.id}
                                onClick={() => {
                                  setManualSessionFolder(sess.id);
                                  setManualSearchName('');
                                }}
                                style={{
                                  background: 'rgba(245,158,11,0.07)',
                                  border: '1.5px solid rgba(245,158,11,0.25)',
                                  borderRadius: '16px',
                                  padding: '20px 16px',
                                  cursor: 'pointer',
                                  textAlign: 'center',
                                  transition: 'all 0.2s ease'
                                }}
                                onMouseEnter={e => { e.currentTarget.style.transform = 'translateY(-4px)'; e.currentTarget.style.boxShadow = '0 10px 30px rgba(245,158,11,0.2)'; }}
                                onMouseLeave={e => { e.currentTarget.style.transform = 'none'; e.currentTarget.style.boxShadow = 'none'; }}
                              >
                                <Folder size={36} color="#f59e0b" style={{ marginBottom: '8px' }} />
                                <div style={{ fontWeight: '700', fontSize: '1rem', color: 'var(--text-primary)' }}>
                                  Session {sess.sessionNumber} ({sess.type})
                                </div>
                                <div style={{ fontSize: '0.82rem', fontWeight: '600', color: '#f59e0b', marginTop: '4px' }}>
                                  Sem {sess.semester || '?'} {sess.division && String(sess.division).trim().toUpperCase() !== 'ALL' ? `(Div ${sess.division})` : '(All Div)'}
                                </div>
                                {sess.subject && (
                                  <div style={{ fontSize: '0.82rem', fontWeight: '700', color: 'var(--text-primary)', marginTop: '4px' }}>
                                    📚 {sess.subject}
                                  </div>
                                )}
                                <div style={{
                                  marginTop: '10px',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '6px',
                                  padding: '4px 10px',
                                  borderRadius: '12px',
                                  background: 'rgba(34, 197, 94, 0.12)',
                                  color: '#16a34a',
                                  fontSize: '0.78rem',
                                  fontWeight: '700'
                                }}>
                                  ✓ {sessionPresentCount} / {targetStudents.length} Present
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })()}
                  </div>
                ) : (() => {
                  /* Inside a Session Folder */
                  const safeSessions = Array.isArray(facultySessionsToday) ? facultySessionsToday : [];
                  let selectedSess = safeSessions.find(s => String(s.id) === String(manualSessionFolder));
                  if (selectedSess) {
                    lastSelectedSessionRef.current = selectedSess;
                  } else if (lastSelectedSessionRef.current && String(lastSelectedSessionRef.current.id) === String(manualSessionFolder)) {
                    selectedSess = lastSelectedSessionRef.current;
                  }

                  if (!selectedSess) {
                    if (safeSessions.length === 0) {
                      return (
                        <div className="glass-panel" style={{ ...styles.cardPadding, textAlign: 'center', padding: '40px 20px' }}>
                          <div style={{ color: 'var(--text-muted)', fontSize: '0.9rem', fontWeight: '600' }}>
                            Loading session folder details...
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div className="glass-panel" style={{ ...styles.cardPadding, textAlign: 'center', padding: '40px 20px' }}>
                        <Folder size={48} color="var(--text-muted)" style={{ marginBottom: '12px' }} />
                        <p style={{ fontSize: '0.95rem', fontWeight: '600', color: 'var(--text-secondary)' }}>
                          Session folder details not found for this date.
                        </p>
                        <button
                          onClick={() => { setManualSessionFolder(null); setManualDivFilter('ALL'); setManualSearchName(''); }}
                          className="btn btn-secondary"
                          style={{ marginTop: '14px', gap: '8px', fontSize: '0.82rem', padding: '8px 16px', display: 'inline-flex', alignItems: 'center' }}
                        >
                          ← Back to All Session Folders
                        </button>
                      </div>
                    );
                  }

                  const targetSemNum = String(selectedSess.semester || '').replace(/\D/g, '');
                  let targetStudents = (studentsList || []).filter(s => {
                    const sSemNum = String(s.semester || '').replace(/\D/g, '');
                    if (targetSemNum && sSemNum !== targetSemNum) return false;
                    return isDivMatch(s.division, selectedSess.division);
                  });
                  if (targetStudents.length === 0 && !targetSemNum && (studentsList || []).length > 0) {
                    targetStudents = (studentsList || []).filter(s => isDivMatch(s.division, selectedSess.division));
                    if (targetStudents.length === 0) {
                      targetStudents = (studentsList || []);
                    }
                  }

                  const availableDivisions = (() => {
                    const divSet = new Set();
                    targetStudents.forEach(st => {
                      if (st && st.division) divSet.add(String(st.division).trim().toUpperCase());
                    });
                    return Array.from(divSet).sort();
                  })();

                  const filteredStudents = targetStudents.filter(s => {
                    if (manualDivFilter !== 'ALL' && !isDivMatch(s.division, manualDivFilter)) return false;
                    if (manualSearchName) {
                      const q = manualSearchName.toLowerCase().trim();
                      const nameMatch = s.name && s.name.toLowerCase().includes(q);
                      const rollMatch = s.roll_no && String(s.roll_no).includes(q);
                      const enrollMatch = s.enrollment_no && String(s.enrollment_no).toLowerCase().includes(q);
                      if (!nameMatch && !rollMatch && !enrollMatch) return false;
                    }
                    return true;
                  });

                  return (
                    <div className="glass-panel" style={styles.cardPadding}>
                      {/* Breadcrumb + Back */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '20px', flexWrap: 'wrap' }}>
                        <button
                          onClick={() => { setManualSessionFolder(null); setManualDivFilter('ALL'); setManualSearchName(''); }}
                          className="btn btn-secondary"
                          style={{ gap: '8px', fontSize: '0.82rem', padding: '8px 14px' }}
                        >
                          ← All Session Folders
                        </button>
                        <h3 style={{ ...styles.cardTitle, margin: 0 }}>
                          Session {selectedSess.sessionNumber} Folder Directory
                        </h3>
                        <span style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          fontSize: '0.82rem',
                          fontWeight: '600',
                          color: 'var(--text-secondary)',
                          background: 'rgba(255,255,255,0.05)',
                          padding: '4px 10px',
                          borderRadius: '8px',
                          border: '1px solid rgba(255,255,255,0.1)'
                        }}>
                          <Calendar size={14} color="#f59e0b" />
                          Date: {manualDate}
                        </span>
                        <span style={{ fontSize: '0.85rem', color: '#f59e0b', fontWeight: '600', marginLeft: 'auto' }}>
                          Target: Sem {selectedSess.semester || '?'} {selectedSess.division && String(selectedSess.division).trim().toUpperCase() !== 'ALL' ? `(Division ${selectedSess.division})` : '(All Divisions)'} {selectedSess.subject ? `• 📚 ${selectedSess.subject}` : ''}
                        </span>
                      </div>

                      {/* Search & Filters */}
                      <div style={{ display: 'flex', gap: '12px', marginBottom: '20px', flexWrap: 'wrap', alignItems: 'center' }}>
                        {/* Search Input */}
                        <div style={{ position: 'relative', flex: 1, minWidth: '220px' }}>
                          <Search size={14} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                          <input
                            className="glass-input"
                            style={{ paddingLeft: '36px', width: '100%', boxSizing: 'border-box' }}
                            placeholder="Search student by name, roll no..."
                            value={manualSearchName}
                            onChange={e => setManualSearchName(e.target.value)}
                          />
                        </div>

                        {/* Division Filter Dropdown */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <span style={{ fontSize: '0.82rem', fontWeight: '600', color: 'var(--text-secondary)' }}>Division:</span>
                          <select
                            className="glass-input"
                            value={manualDivFilter}
                            onChange={e => setManualDivFilter(e.target.value)}
                            style={{ padding: '8px 12px', fontSize: '0.85rem', borderRadius: '8px' }}
                          >
                            <option value="ALL">All Divisions</option>
                            {availableDivisions.map(div => (
                              <option key={div} value={div}>Division {div}</option>
                            ))}
                          </select>
                        </div>

                        {(manualSearchName || manualDivFilter !== 'ALL') && (
                          <button
                            onClick={() => { setManualSearchName(''); setManualDivFilter('ALL'); }}
                            className="btn btn-secondary"
                            style={{ padding: '6px 12px', fontSize: '0.8rem' }}
                          >
                            Clear Filters
                          </button>
                        )}
                      </div>

                      {/* Students Table */}
                      <div style={{ overflowX: 'auto' }}>
                        <table style={{ ...styles.table, minWidth: '600px' }}>
                          <thead>
                            <tr style={{ background: 'rgba(255,255,255,0.03)' }}>
                              <th style={styles.tableTh}>Roll No</th>
                              <th style={styles.tableTh}>Name</th>
                              <th style={styles.tableTh}>Division</th>
                              <th style={styles.tableTh}>Action</th>
                              <th style={styles.tableTh}>Status</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredStudents.length === 0 ? (
                              <tr>
                                <td colSpan={5} style={{ ...styles.noDataRow, textAlign: 'center' }}>No students found for this session class filter.</td>
                              </tr>
                            ) : filteredStudents.map(student => {
                              const safeLogs = [...(Array.isArray(liveLogs) ? liveLogs : []), ...(Array.isArray(manualTodayLogs) ? manualTodayLogs : [])];
                              const sessionRecord = safeLogs.find(l => {
                                const matchStudent = (l.student_id && String(l.student_id) === String(student.id)) ||
                                  (l.enrollment_no && String(l.enrollment_no).trim().toLowerCase() === String(student.enrollment_no || '').trim().toLowerCase());
                                if (!matchStudent) return false;
                                if (selectedSess.qr_session_id && String(l.qr_session_id) === String(selectedSess.qr_session_id)) return true;
                                if (selectedSess.otp_id && String(l.otp_id) === String(selectedSess.otp_id)) return true;
                                if (!selectedSess.qr_session_id && !selectedSess.otp_id && l.device_id === 'Manual') return true;
                                return false;
                              });

                              const isPresent = sessionRecord && sessionRecord.status === 'Success';
                              const isManual = sessionRecord && sessionRecord.device_id === 'Manual';
                              const isPhone = isPresent && !isManual;
                              const sessionMethod = (selectedSess?.type === 'OTP' || selectedSess?.otp_id || sessionRecord?.otp_id) ? 'OTP' : 'QR';
                              const isActionPending = manualActionMsg.id === student.id;
                              const sessionDateStr = selectedSess.date || (selectedSess.created_at ? getLocalDateStr(selectedSess.created_at) : '') || manualDate || getLocalDateStr(new Date());
                              const isOnApprovedLeave = !isPresent && hasApprovedLeaveOnDate(approvedLeaveLookup, student, sessionDateStr);

                              return (
                                <tr key={student.id} style={{ transition: 'background 0.15s' }}>
                                  <td style={{ ...styles.tableTd, fontWeight: '700', color: 'var(--primary)' }}>{student.roll_no || '-'}</td>
                                  <td style={{ ...styles.tableTd, fontWeight: '600' }}>{student.name}</td>
                                  <td style={styles.tableTd}>
                                    {student.division ? (
                                      <span style={{ padding: '2px 8px', background: 'rgba(245,158,11,0.15)', borderRadius: '6px', color: '#fbbf24', fontSize: '0.78rem', fontWeight: '700' }}>
                                        {student.division}
                                      </span>
                                    ) : '-'}
                                  </td>
                                  <td style={styles.tableTd}>
                                    {isActionPending && manualActionMsg.type === 'error' && manualActionMsg.text ? (
                                      <span style={{ fontSize: '0.8rem', color: '#f87171', fontWeight: '600' }}>
                                        {manualActionMsg.text}
                                      </span>
                                    ) : isPhone ? (
                                      <button
                                        disabled
                                        style={{
                                          padding: '6px 14px', borderRadius: '10px', fontSize: '0.8rem', fontWeight: '700',
                                          border: '1.5px solid rgba(16,185,129,0.4)', background: 'rgba(16,185,129,0.12)',
                                          color: '#34d399', cursor: 'not-allowed', display: 'inline-flex', alignItems: 'center', gap: '6px',
                                          opacity: 0.95
                                        }}
                                        title={`Attendance marked online via ${sessionMethod}. Cannot be modified manually.`}
                                      >
                                        🔒 Marked via {sessionMethod}
                                      </button>
                                    ) : isPresent ? (
                                      <button
                                        onClick={() => handleManualUnmark(student, selectedSess)}
                                        style={{
                                          padding: '6px 14px', borderRadius: '10px', fontSize: '0.8rem', fontWeight: '600',
                                          border: '1.5px solid rgba(239,68,68,0.5)', background: 'rgba(239,68,68,0.1)',
                                          color: '#ef4444', cursor: 'pointer', transition: 'all 0.15s ease'
                                        }}
                                        title="Mark Absent for this Session"
                                      >
                                        Mark Absent
                                      </button>
                                    ) : isOnApprovedLeave ? (
                                      <button
                                        type="button"
                                        disabled
                                        style={{
                                          padding: '6px 16px', borderRadius: '10px', fontSize: '0.8rem', fontWeight: '700',
                                          border: '1.5px solid rgba(59,130,246,0.4)', background: 'rgba(59,130,246,0.12)',
                                          color: '#3b82f6', cursor: 'not-allowed', display: 'inline-flex', alignItems: 'center', gap: '6px',
                                          opacity: 0.9
                                        }}
                                        title="Student has an approved leave for this date."
                                      >
                                        Leave
                                      </button>
                                    ) : (
                                      <button
                                        onClick={() => handleManualMark(student, selectedSess)}
                                        style={{
                                          padding: '6px 14px', borderRadius: '10px', fontSize: '0.8rem', fontWeight: '700',
                                          border: 'none', background: 'linear-gradient(135deg, #f59e0b, #d97706)',
                                          color: '#fff', cursor: 'pointer', boxShadow: '0 4px 12px rgba(245,158,11,0.3)',
                                          transition: 'all 0.15s ease'
                                        }}
                                        title="Mark Present for this Session"
                                      >
                                        Mark Present
                                      </button>
                                    )}
                                  </td>
                                  <td style={styles.tableTd}>
                                    {isPhone ? (
                                      <span style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '6px',
                                        padding: '5px 14px',
                                        borderRadius: '20px',
                                        background: 'rgba(34,197,94,0.15)',
                                        color: '#4ade80',
                                        fontSize: '0.78rem',
                                        fontWeight: '700',
                                        border: '1.5px solid rgba(34,197,94,0.35)',
                                        boxShadow: '0 2px 8px rgba(34,197,94,0.15)'
                                      }}>
                                        <Smartphone size={13} /> Present
                                      </span>
                                    ) : isManual ? (
                                      <span style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '6px',
                                        padding: '5px 14px',
                                        borderRadius: '20px',
                                        background: 'rgba(245,158,11,0.15)',
                                        color: '#fbbf24',
                                        fontSize: '0.78rem',
                                        fontWeight: '700',
                                        border: '1.5px solid rgba(245,158,11,0.35)'
                                      }}>
                                        <ClipboardList size={13} /> Manual Present
                                      </span>
                                    ) : isOnApprovedLeave ? (
                                      <span style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        padding: '5px 14px',
                                        borderRadius: '20px',
                                        background: 'rgba(59,130,246,0.15)',
                                        color: '#3b82f6',
                                        fontSize: '0.78rem',
                                        fontWeight: '700',
                                        border: '1.5px solid rgba(59,130,246,0.35)'
                                      }}>
                                        Leave
                                      </span>
                                    ) : (
                                      <span style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        padding: '5px 14px',
                                        borderRadius: '20px',
                                        background: 'rgba(239,68,68,0.1)',
                                        color: '#f87171',
                                        fontSize: '0.78rem',
                                        fontWeight: '600',
                                        border: '1.5px solid rgba(239,68,68,0.2)'
                                      }}>
                                        Absent
                                      </span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            {/* TAB: LEAVE APPLICATIONS DIRECTORY */}
            {activeTab === 'leaves' && (
              <div style={styles.tabContent}>
                <div className="glass-panel" style={{ padding: '24px', borderRadius: '16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px' }}>
                  <div>
                    <h2 style={{ fontSize: '1.3rem', fontWeight: '700', color: 'var(--text-primary)', margin: 0, display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <FileText size={24} color="#f59e0b" />
                      Student Leave Applications Directory
                    </h2>
                    <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', margin: '4px 0 0 0' }}>
                      Review and approve or reject absence & leave requests submitted by students.
                    </p>
                  </div>
                  <button className="btn btn-secondary" onClick={fetchAllLeaves} style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '10px 16px' }}>
                    <RefreshCw size={16} className={leavesLoading ? 'spin' : ''} />
                    Refresh Requests
                  </button>
                </div>

                <div className="glass-panel" style={{ padding: '24px', borderRadius: '16px' }}>
                  <div className="custom-table-container">
                    <table className="custom-table">
                      <thead>
                        <tr>
                          <th>Student Details</th>
                          <th>Leave Type</th>
                          <th>Dates</th>
                          <th>Request Date</th>
                          <th>Status</th>
                          <th style={{ textAlign: 'center' }}>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {allLeaves.length === 0 ? (
                          <tr>
                            <td colSpan="6" style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '30px' }}>
                              No student leave applications found.
                            </td>
                          </tr>
                        ) : (
                          allLeaves.map((l) => {
                            const matchedStu = (studentsList || []).find(s => String(s.id) === String(l.student_id) || s.enrollment_no === l.enrollment_no);
                            const rollNum = l.roll_no || l.roll || (matchedStu ? (matchedStu.roll_no || matchedStu.roll) : '') || 'N/A';

                            return (
                              <React.Fragment key={l.id}>
                                <tr>
                                  <td>
                                    <div style={{ fontWeight: '700', color: 'var(--text-primary)' }}>{l.student_name || 'Student'}</div>
                                    <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                                      Roll: {rollNum} • Sem {l.semester} (Div {l.division || 'A'})
                                    </div>
                                    <div style={{ fontSize: '0.76rem', color: '#60a5fa', fontWeight: '600', marginTop: '2px' }}>
                                      To: {l.recipient_name || 'All Admin & Faculty'}
                                    </div>
                                  </td>
                                  <td>
                                    <span style={{ fontWeight: '600', color: '#d97706', background: 'rgba(245, 158, 11, 0.12)', border: '1px solid rgba(245, 158, 11, 0.25)', padding: '6px 12px', borderRadius: '8px', fontSize: '0.82rem', whiteSpace: 'nowrap', display: 'inline-block' }}>
                                      {l.type}
                                    </span>
                                  </td>
                                  <td>
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', fontSize: '0.84rem' }}>
                                      <div style={{ fontWeight: '600', color: 'var(--text-primary)', whiteSpace: 'nowrap' }}>
                                        From: {formatDateDDMMYYYY(l.from_date || l.from)}
                                      </div>
                                      <div style={{ fontWeight: '600', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                                        To: {formatDateDDMMYYYY(l.to_date || l.to)}
                                      </div>
                                    </div>
                                  </td>
                                  <td style={{ fontSize: '0.84rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                                    {formatDateDDMMYYYY(l.date_submitted || l.dateSubmitted)}
                                  </td>
                                  <td>
                                    <span className={`status-badge ${l.status === 'Approved' ? 'success' : l.status === 'Pending' ? 'warning' : 'failed'}`} style={{ whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '6px 12px' }}>
                                      {l.status === 'Approved' ? '🟢 Approved' : l.status === 'Pending' ? '🟡 Pending Review' : '🔴 Rejected'}
                                    </span>
                                  </td>
                                  <td style={{ textAlign: 'center' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                                      <button
                                        type="button"
                                        className="admin-action-btn approve"
                                        disabled={l.status === 'Approved'}
                                        onClick={() => handleUpdateLeaveStatus(l.id, 'Approved', l.student_name)}
                                        title="Approve Leave Application"
                                      >
                                        <Check size={15} />
                                      </button>
                                      <button
                                        type="button"
                                        className="admin-action-btn reject"
                                        disabled={l.status === 'Rejected'}
                                        onClick={() => handleUpdateLeaveStatus(l.id, 'Rejected', l.student_name)}
                                        title="Reject Leave Application"
                                      >
                                        <X size={15} />
                                      </button>
                                      <button
                                        type="button"
                                        className="admin-action-btn delete"
                                        onClick={() => handleDeleteLeave(l.id, l.student_name || 'this leave application')}
                                        title="Delete Leave Application Record"
                                      >
                                        <Trash2 size={15} />
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                                <tr key={`reason-${l.id}`} style={{ background: 'rgba(255, 255, 255, 0.02)', borderBottom: '1.5px solid var(--border-light)' }}>
                                  <td colSpan="6" style={{ padding: '8px 16px 12px 16px', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
                                      <div>
                                        📝 <strong style={{ color: 'var(--text-primary)' }}>Reason / Remarks:</strong> {l.reason || 'No detailed reason provided.'}
                                      </div>
                                      {l.attachment && (
                                        <div>
                                          <a
                                            href={l.attachment}
                                            download={l.file_name || `Leave_Attachment_${l.id}`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="btn btn-sm btn-primary"
                                            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '6px 12px', fontSize: '0.8rem', borderRadius: '8px', textDecoration: 'none', background: '#2563eb', color: '#fff', fontWeight: '600' }}
                                          >
                                            <Paperclip size={14} /> Download File ({l.file_name || 'Attachment'})
                                          </a>
                                        </div>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              </React.Fragment>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </main>
        </div>

        {/* ===== SEMESTER, DIVISION & SUBJECT SELECT MODAL FOR GENERATION ===== */}
        {semesterModal && (
          <div
            style={{
              position: 'fixed', top: 0, left: 0,
              width: '100dvw', height: '100dvh', minHeight: '100%',
              zIndex: 999999,
              background: 'rgba(15, 23, 42, 0.75)',
              backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              padding: '16px', boxSizing: 'border-box'
            }}
            onClick={() => setSemesterModal(null)}
          >
            <div
              style={{
                width: '100%', maxWidth: '440px', borderRadius: '20px',
                padding: isMobile ? '20px 16px' : '28px',
                maxHeight: '90dvh', overflowY: 'auto',
                position: 'relative', textAlign: 'center',
                boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.5)',
                background: '#ffffff',
                color: '#000000',
                border: '1px solid #e2e8f0'
              }}
              onClick={e => e.stopPropagation()}
            >
              <button
                onClick={() => setSemesterModal(null)}
                style={{
                  position: 'absolute', top: '16px', right: '16px', background: 'none',
                  border: 'none', color: '#000000', cursor: 'pointer', fontSize: '1.4rem', fontWeight: 'bold'
                }}
              >✕</button>

              <h3 style={{ fontSize: '1.25rem', fontWeight: '800', color: '#000000', marginBottom: '6px' }}>
                Start {semesterModal === 'qr' ? 'QR Code' : 'OTP'} Session
              </h3>
              <p style={{ color: '#000000', fontSize: '0.88rem', fontWeight: '600', marginBottom: '20px' }}>
                Select assigned semester, division & teaching subject:
              </p>

              {allFacultySubjects.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '12px 0' }}>
                  <div style={{ fontSize: '2.2rem', marginBottom: '10px' }}>⚠️</div>
                  <h4 style={{ color: '#d97706', fontSize: '1.08rem', fontWeight: '800', margin: '0 0 8px 0' }}>
                    No Subjects Mapped!
                  </h4>
                  <p style={{ color: '#000000', fontSize: '0.88rem', fontWeight: '600', margin: '0 0 20px 0', lineHeight: '1.5' }}>
                    Aapke account me koi teaching subject mapped nahi hai. Admin panel se is Faculty ko subject assign karayein tabhi session start kar payenge.
                  </p>
                  <button
                    type="button"
                    onClick={() => setSemesterModal(null)}
                    className="btn btn-secondary"
                    style={{ width: '100%', padding: '10px 16px', fontWeight: '700', borderRadius: '10px', background: '#e2e8f0', color: '#000000', border: 'none', cursor: 'pointer' }}
                  >
                    Close
                  </button>
                </div>
              ) : (
                <>
                  {/* Step 1: Eligible Semesters Only (Has Enrolled Students + Faculty Subject Assigned) */}
                  <div style={{ textAlign: 'left', marginBottom: '16px' }}>
                    <label style={{ fontSize: '0.88rem', fontWeight: '800', color: '#000000', display: 'block', marginBottom: '8px' }}>
                      1️⃣ Select Semester:
                    </label>
                    {sessionEligibleSemesters.length === 0 ? (
                      <div style={{ padding: '12px', borderRadius: '10px', background: '#fff7ed', border: '1px solid #fed7aa', color: '#9a3412', fontSize: '0.84rem', fontWeight: '600', textAlign: 'center' }}>
                        Aapke assigned subjects wale kisi semester me abhi students ka data available nahi hai.
                      </div>
                    ) : (
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px' }}>
                        {sessionEligibleSemesters.map(s => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => handleSelectSemesterForModal(String(s))}
                            style={{
                              padding: '10px 6px', borderRadius: '10px', fontWeight: '700',
                              fontSize: '0.85rem', cursor: 'pointer', transition: 'all 0.15s ease',
                              border: selectedSemester === String(s) ? '2px solid #f59e0b' : '1px solid #cbd5e1',
                              background: selectedSemester === String(s) ? 'rgba(124, 58, 237, 0.12)' : '#f8fafc',
                              color: selectedSemester === String(s) ? '#f59e0b' : '#000000'
                            }}
                          >
                            Sem {s}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Step 2: Division Selection (Conditional on Selected Semester) */}
                  {selectedSemester && (
                    <div style={{ textAlign: 'left', marginBottom: '16px', paddingTop: '14px', borderTop: '1px solid #e2e8f0' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <label style={{ fontSize: '0.88rem', fontWeight: '800', color: '#000000', margin: 0 }}>
                          2️⃣ Select Division (Sem {selectedSemester}):
                        </label>
                        {selectedDivision && (
                          <span style={{ fontSize: '0.78rem', fontWeight: '700', color: '#d97706', background: '#fffbeb', padding: '2px 8px', borderRadius: '6px', border: '1px solid #fde68a' }}>
                            Selected: {selectedDivision === 'ALL' ? 'All Divisions' : `Div ${selectedDivision}`}
                          </span>
                        )}
                      </div>
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          onClick={() => handleSelectDivisionForModal('ALL')}
                          style={{
                            padding: '7px 14px', borderRadius: '8px', fontWeight: '700',
                            fontSize: '0.82rem', cursor: 'pointer', transition: 'all 0.15s ease',
                            border: selectedDivision === 'ALL' ? '2px solid #f59e0b' : '1px solid #cbd5e1',
                            background: selectedDivision === 'ALL' ? '#fffbeb' : '#f8fafc',
                            color: selectedDivision === 'ALL' ? '#f59e0b' : '#000000',
                            boxShadow: selectedDivision === 'ALL' ? '0 2px 8px rgba(245, 158, 11, 0.2)' : 'none'
                          }}
                        >
                          All Divisions
                        </button>
                        {(selectedSemester ? getDivisionsForSemester(selectedSemester) : availableDivisions).map(d => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => handleSelectDivisionForModal(d)}
                            style={{
                              padding: '7px 16px', borderRadius: '8px', fontWeight: '700',
                              fontSize: '0.82rem', cursor: 'pointer', transition: 'all 0.15s ease',
                              border: selectedDivision === d ? '2px solid #f59e0b' : '1px solid #cbd5e1',
                              background: selectedDivision === d ? '#fffbeb' : '#f8fafc',
                              color: selectedDivision === d ? '#f59e0b' : '#000000',
                              boxShadow: selectedDivision === d ? '0 2px 8px rgba(245, 158, 11, 0.2)' : 'none'
                            }}
                          >
                            Div {d}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Step 3: Subject Selection (Filtered for Selected Semester, shown only after Division is selected) */}
                  {selectedSemester && selectedDivision && (
                    <div style={{ textAlign: 'left', marginBottom: '20px', paddingTop: '14px', borderTop: '1px solid #e2e8f0' }}>
                      <label style={{ fontSize: '0.88rem', fontWeight: '800', color: '#000000', display: 'block', marginBottom: '8px' }}>
                        3️⃣ Select Subject (Sem {selectedSemester}{selectedDivision !== 'ALL' ? `, Div ${selectedDivision}` : ''}):
                      </label>
                      {availableSubjectsForSem.length > 0 ? (
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                          {availableSubjectsForSem.map((subObj, subIdx) => {
                            const subName = String(subObj.subjectName || subObj.name || subObj.subject_name || subObj.subject || subObj.title || '').trim();
                            const shortName = String(subObj.shortName || subObj.short_name || subObj.shortCode || subObj.short_code || subObj.short || subObj.alias || '').trim();
                            const subCode = String(subObj.code || subObj.subjectCode || subObj.subject_code || '').trim();
                            const subType = subObj.type || subObj.subjectType || subObj.subject_type || subObj.category || 'Theory';

                            const isValidText = (str) => Boolean(str && str !== '-' && str !== '--' && str !== 'null' && str !== 'undefined');

                            let subLabel = '';
                            if (isValidText(shortName)) {
                              subLabel = shortName;
                            } else if (isValidText(subName)) {
                              subLabel = subName;
                            } else if (isValidText(subCode)) {
                              subLabel = subCode;
                            } else {
                              subLabel = 'Subject';
                            }

                            const displayName = isValidText(subName) ? subName : subLabel;

                            const subUniqueKey = subObj.id ? String(subObj.id) : `${subLabel}_${subType}_${subCode}_${subIdx}`;
                            const fullSubValue = subCode ? `${subLabel} (${subCode})` : `${subLabel} (${subType})`;
                            const isSelected = selectedSubjectKey === subUniqueKey || selectedSubject === fullSubValue || selectedSubject === subLabel;

                            return (
                              <button
                                key={subIdx}
                                type="button"
                                title={`${displayName} (${subType})`}
                                onClick={() => {
                                  setSelectedSubjectKey(subUniqueKey);
                                  setSelectedSubject(fullSubValue);
                                }}
                                style={{
                                  padding: '8px 14px', borderRadius: '12px', fontWeight: '700',
                                  fontSize: '0.84rem', cursor: 'pointer', transition: 'all 0.15s ease',
                                  border: isSelected ? '2px solid #f59e0b' : '1px solid #cbd5e1',
                                  background: isSelected ? 'rgba(124, 58, 237, 0.12)' : '#f8fafc',
                                  color: isSelected ? '#f59e0b' : '#000000',
                                  display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-start',
                                  gap: '4px', textAlign: 'left'
                                }}
                              >
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: '800', color: isSelected ? '#f59e0b' : '#000000' }}>
                                  📚 {subLabel}
                                </div>
                                <div style={{
                                  fontSize: '0.72rem',
                                  fontWeight: '700',
                                  padding: '2px 8px',
                                  borderRadius: '6px',
                                  background: isSelected ? '#f59e0b' : '#e2e8f0',
                                  color: isSelected ? '#ffffff' : '#334155',
                                  letterSpacing: '0.02em'
                                }}>
                                  {subType} {subCode ? `(${subCode})` : ''}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div style={{
                          background: '#fffbeb',
                          border: '1px solid #fde68a',
                          borderRadius: '12px',
                          padding: '12px 14px',
                          color: '#92400e',
                          fontSize: '0.84rem',
                          lineHeight: '1.4'
                        }}>
                          ⚠️ <strong>No Subject Mapped for Sem {selectedSemester}</strong><br />
                          Admin panel se is semester ke liye subject assign hone ke baad hi attendance session generate ho sakega.
                        </div>
                      )}
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: '12px', marginTop: '10px' }}>
                    <button
                      type="button"
                      onClick={() => setSemesterModal(null)}
                      className="btn btn-secondary"
                      style={{ flex: 1, padding: '10px 16px', fontWeight: '700', borderRadius: '10px', background: '#e2e8f0', color: '#000000', border: 'none', cursor: 'pointer' }}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={confirmSemesterAndGenerate}
                      className="btn btn-primary"
                      style={{
                        flex: 1,
                        padding: '10px 16px',
                        fontWeight: '800',
                        borderRadius: '10px',
                        background: (!selectedSemester || !selectedDivision || availableSubjectsForSem.length === 0 || !selectedSubject) ? '#cbd5e1' : 'linear-gradient(135deg, #f59e0b, #d97706)',
                        color: (!selectedSemester || !selectedDivision || availableSubjectsForSem.length === 0 || !selectedSubject) ? '#64748b' : '#ffffff',
                        border: 'none',
                        cursor: (!selectedSemester || !selectedDivision || availableSubjectsForSem.length === 0 || !selectedSubject) ? 'not-allowed' : 'pointer',
                        boxShadow: (!selectedSemester || !selectedDivision || availableSubjectsForSem.length === 0 || !selectedSubject) ? 'none' : '0 4px 14px rgba(245, 158, 11, 0.35)'
                      }}
                      disabled={!selectedSemester || !selectedDivision || availableSubjectsForSem.length === 0 || !selectedSubject}
                    >
                      Start Session →
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
        <DeleteConfirmModal
          isOpen={leaveDeleteConfirm.isOpen}
          entityType="leave"
          itemName={leaveDeleteConfirm.studentName}
          onCancel={() => setLeaveDeleteConfirm({ isOpen: false, leaveId: null, studentName: '' })}
          onConfirm={executeConfirmedDeleteLeave}
        />
        <DeleteConfirmModal
          isOpen={leaveStatusConfirm.isOpen}
          entityType={leaveStatusConfirm.newStatus === 'Approved' ? 'leave_approve' : 'leave_reject'}
          itemName={leaveStatusConfirm.studentName}
          onCancel={() => setLeaveStatusConfirm({ isOpen: false, leaveId: null, newStatus: '', studentName: '' })}
          onConfirm={executeConfirmedLeaveStatus}
        />
        {showEndSessionConfirmModal && (
          <div
            onClick={() => setShowEndSessionConfirmModal(false)}
            style={{
              position: 'fixed',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              width: '100vw',
              height: '100vh',
              zIndex: 999999,
              background: 'transparent',
              backdropFilter: 'blur(5px)',
              WebkitBackdropFilter: 'blur(5px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px',
              boxSizing: 'border-box'
            }}
          >
            <div
              className="custom-confirm-modal"
              onClick={(e) => e.stopPropagation()}
              style={{
                width: '440px',
                maxWidth: '100%',
                padding: '28px',
                borderRadius: '20px',
                border: '1.5px solid #fca5a5',
                background: '#ffffff',
                boxShadow: '0 25px 60px rgba(0, 0, 0, 0.25)',
                display: 'flex',
                flexDirection: 'column',
                gap: '18px'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
                <div style={{
                  width: '48px',
                  height: '48px',
                  borderRadius: '14px',
                  background: '#fee2e2',
                  border: '1px solid #fca5a5',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}>
                  <XCircle size={26} color="#ef4444" />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: '1.2rem', color: '#0f172a', fontWeight: '800' }}>
                    End Current Session?
                  </h3>
                  <span style={{ fontSize: '0.78rem', color: '#dc2626', fontWeight: '700' }}>
                    ⚠️ Active Live Session Action
                  </span>
                </div>
              </div>

              <p style={{ fontSize: '0.94rem', color: '#334155', margin: 0, lineHeight: 1.55 }}>
                Are you sure you want to end this live attendance session? Students will no longer be able to mark attendance for this session.
              </p>

              <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end', marginTop: '6px' }}>
                <button
                  type="button"
                  className="btn-cancel-modal"
                  onClick={() => setShowEndSessionConfirmModal(false)}
                  style={{
                    padding: '9px 20px',
                    fontSize: '0.88rem',
                    fontWeight: '600',
                    borderRadius: '10px',
                    border: '1.5px solid #cbd5e1',
                    background: '#f1f5f9',
                    color: '#334155',
                    cursor: 'pointer',
                    transition: 'all 0.15s ease'
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={executeEndCurrentQrSession}
                  style={{
                    padding: '9px 22px',
                    fontSize: '0.88rem',
                    fontWeight: '700',
                    background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                    color: '#ffffff',
                    border: 'none',
                    borderRadius: '10px',
                    boxShadow: '0 4px 16px rgba(239, 68, 68, 0.35)',
                    cursor: 'pointer'
                  }}
                >
                  Yes, End Session
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
      <ToastContainer toasts={toasts} removeToast={removeToast} />
    </div>
  );
}

const styles = {
  dashboardContainer: {
    padding: 0,
    maxWidth: '100%',
    margin: 0,
    display: 'flex',
    flexDirection: 'column',
    height: '100vh',
    maxHeight: '100vh',
    width: '100%',
    boxSizing: 'border-box',
    overflow: 'hidden',
    background: 'var(--bg-primary)'
  },
  navBar: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '12px 24px',
    borderRadius: '0',
    borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
    position: 'sticky',
    top: 0,
    zIndex: 100,
    width: '100%',
    boxSizing: 'border-box',
    flexShrink: 0,
    backdropFilter: 'blur(12px)',
    background: 'rgba(3, 25, 54, 0.85)'
  },
  navLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: '16px'
  },
  logoBadge: {
    width: '42px',
    height: '42px',
    borderRadius: '12px',
    background: 'linear-gradient(135deg, var(--primary) 0%, var(--primary-hover) 100%)',
    color: 'var(--text-primary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontWeight: '700',
    fontSize: '1.2rem',
    boxShadow: 'var(--logo-glow)'
  },
  navTitle: {
    fontSize: '1.2rem',
    fontWeight: '700',
    color: 'var(--text-primary)',
    margin: 0
  },
  navSubTitle: {
    fontSize: '0.8rem',
    color: 'var(--text-secondary)',
    margin: 0
  },
  navRight: {
    display: 'flex',
    alignItems: 'center',
    gap: '14px'
  },
  iconButton: {
    background: 'rgba(255,255,255,0.05)',
    border: '1px solid rgba(255,255,255,0.1)',
    borderRadius: '10px',
    width: '40px',
    height: '40px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: 'var(--text-secondary)',
    cursor: 'pointer',
    transition: 'all 0.2s ease'
  },
  logoutBtn: {
    background: 'rgba(239, 68, 68, 0.12)',
    border: '1px solid rgba(239, 68, 68, 0.3)',
    color: '#ef4444',
    padding: '8px 16px',
    borderRadius: '10px',
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    fontSize: '0.88rem',
    fontWeight: '500'
  },
  mainGrid: {
    display: 'grid',
    gridTemplateColumns: '260px 1fr',
    gap: '0',
    flex: 1,
    minHeight: 0,
    width: '100%',
    overflow: 'hidden'
  },
  sidebar: {
    padding: '20px 16px',
    borderRadius: '0',
    borderRight: '1px solid rgba(255, 255, 255, 0.08)',
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'space-between',
    boxSizing: 'border-box',
    flexShrink: 0,
    background: 'rgba(3, 25, 54, 0.65)'
  },
  sideMenuList: {
    listStyle: 'none',
    padding: 0,
    margin: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: '8px'
  },
  menuItemBtn: {
    width: '100%',
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    padding: '12px 16px',
    background: 'none',
    border: 'none',
    borderRadius: '10px',
    color: 'var(--text-secondary)',
    fontSize: '0.92rem',
    fontWeight: '500',
    cursor: 'pointer',
    textAlign: 'left',
    transition: 'all 0.2s ease'
  },
  menuItemBtnActive: {
    background: 'linear-gradient(135deg, #f59e0b, #d97706)',
    color: '#001b3d',
    fontWeight: '700',
    boxShadow: '0 4px 14px rgba(245, 158, 11, 0.35)'
  },
  contentPane: {
    minWidth: 0,
    height: '100%',
    maxHeight: '100%',
    overflowY: 'auto',
    padding: '24px 28px',
    boxSizing: 'border-box'
  },
  tabContent: {
    display: 'flex',
    flexDirection: 'column',
    gap: '30px'
  },
  statsGrid: {
  },
  statCard: {
    padding: '24px',
    borderRadius: '16px'
  },
  statHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: '12px'
  },
  statLabel: {
    fontSize: '0.85rem',
    color: 'var(--text-secondary)',
    fontWeight: '500'
  },
  statVal: {
    fontSize: '2rem',
    fontWeight: '700',
    color: 'var(--text-primary)',
    lineHeight: '1.2'
  },
  statSubText: {
    fontSize: '0.78rem',
    color: 'var(--text-muted)',
    marginTop: '6px'
  },
  sessionControlGrid: {
  },
  cardPadding: {
    padding: '28px',
    borderRadius: '16px',
    boxSizing: 'border-box',
    width: '100%'
  },
  cardTitle: {
    fontSize: '1.15rem',
    fontWeight: '600',
    color: 'var(--text-primary)',
    margin: '0 0 8px 0'
  },
  buttonStack: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    marginTop: '10px'
  },
  buttonStackRow: {
    display: 'flex',
    gap: '12px'
  },
  flexSpaceBetween: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center'
  },
  badgeSuccess: {
    fontSize: '0.75rem',
    fontWeight: '600',
    color: '#22c55e',
    background: 'rgba(34,197,94,0.1)',
    border: '1px solid rgba(34,197,94,0.3)',
    padding: '4px 10px',
    borderRadius: '20px'
  },
  tableScrollable: {
    width: '100%',
    overflowX: 'auto',
    borderRadius: '8px',
    border: '1px solid rgba(255,255,255,0.06)'
  },
  table: {
    width: '100%',
    minWidth: '680px',
    borderCollapse: 'collapse',
    fontSize: '0.9rem',
    color: 'var(--text-secondary)'
  },
  tableTh: {
    textAlign: 'center',
    padding: '12px 16px',
    borderBottom: '2px solid var(--border-light)',
    fontSize: '0.82rem',
    fontWeight: '700',
    color: 'var(--text-secondary)',
    lineHeight: '1.4',
    whiteSpace: 'nowrap'
  },
  tableTd: {
    textAlign: 'center',
    padding: '10px 16px',
    borderBottom: '1px solid var(--border-extra-light)',
    fontSize: '0.88rem',
    color: 'var(--text-primary)',
    lineHeight: '1.4',
    whiteSpace: 'nowrap'
  },
  noDataRow: {
    textAlign: 'center',
    padding: '40px 0',
    color: 'var(--text-muted)',
    fontStyle: 'italic'
  },
  statusTag: {
    display: 'inline-block',
    padding: '6px 14px',
    borderRadius: '20px',
    fontSize: '0.8rem',
    fontWeight: '600',
    lineHeight: '1.4',
    whiteSpace: 'nowrap'
  },
  statusSuccess: {
    background: 'rgba(34, 197, 94, 0.15)',
    border: 'none',
    color: '#4ade80'
  },
  statusFail: {
    background: 'rgba(239, 68, 68, 0.15)',
    border: 'none',
    color: '#f87171'
  },
  codeGeneratorCard: {
    padding: '40px 30px',
    borderRadius: '16px',
    textAlign: 'center',
    maxWidth: '540px',
    margin: '0 auto'
  },
  qrDisplayBox: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    padding: '30px',
    background: 'rgba(255,255,255,0.02)',
    border: '1px solid rgba(255,255,255,0.04)',
    borderRadius: '16px',
    marginTop: '10px'
  },
  qrBadge: {
    fontSize: '0.8rem',
    fontWeight: '700',
    letterSpacing: '1px',
    padding: '6px 14px',
    borderRadius: '20px',
    background: 'rgba(251, 191, 36, 0.2)',
    border: '1px solid rgba(251, 191, 36, 0.4)',
    color: '#c084fc',
    marginBottom: '24px'
  },
  otpNumBox: {
    fontSize: '3.6rem',
    fontWeight: '800',
    letterSpacing: '8px',
    color: 'var(--text-primary)',
    textShadow: '0 0 30px rgba(251, 191, 36, 0.6)',
    fontFamily: 'monospace',
    marginBottom: '24px'
  },
  timerDisplay: {
    display: 'flex',
    gap: '30px',
    justifyContent: 'center',
    width: '100%',
    marginTop: '10px'
  },
  timerSegment: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px'
  },
  timerLabel: {
    fontSize: '0.78rem',
    color: 'var(--text-muted)',
    fontWeight: '500'
  },
  timerVal: {
    fontSize: '1.2rem',
    fontWeight: '700',
    color: 'var(--text-primary)'
  },
  noActiveSessionBox: {
    padding: '60px 0',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center'
  },
  filterBar: {
    display: 'flex',
    gap: '16px',
    marginTop: '16px',
    flexWrap: 'wrap'
  },
  filterGroup: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    minWidth: '200px'
  },
  filterLabel: {
    fontSize: '0.8rem',
    color: 'var(--text-muted)',
    fontWeight: '500',
    paddingLeft: '4px'
  },
  selectInput: {
    background: 'rgba(255, 255, 255, 0.05)',
    border: '1px solid var(--border-light)',
    borderRadius: '10px',
    padding: '10px 14px',
    color: 'var(--text-primary)',
    fontSize: '0.88rem',
    cursor: 'pointer',
    outline: 'none',
    transition: 'all 0.2s ease'
  },
  settingsForm: {
    display: 'flex',
    flexDirection: 'column',
    gap: '20px',
    maxWidth: '480px'
  },
  alertBox: {
    padding: '12px 16px',
    borderRadius: '8px',
    fontSize: '0.88rem',
    fontWeight: '500'
  },
  inputStack: {
    display: 'flex',
    flexDirection: 'column',
    gap: '16px'
  },
  formInputGroup: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px'
  },
  formLabel: {
    fontSize: '0.85rem',
    color: 'var(--text-secondary)',
    fontWeight: '500',
    paddingLeft: '4px'
  },
  tabPanel: {
    display: 'flex',
    flexDirection: 'column',
    gap: '14px',
    width: '100%'
  },
  formGroup: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px'
  },
  statusAlert: {
    background: 'rgba(16, 185, 129, 0.15)',
    border: '1px solid rgba(16, 185, 129, 0.3)',
    color: '#34d399',
    padding: '10px 14px',
    borderRadius: '8px',
    fontSize: '0.85rem',
    textAlign: 'center'
  },
  statusSuccess: {
    background: 'rgba(16, 185, 129, 0.15)',
    border: '1px solid rgba(16, 185, 129, 0.3)',
    color: '#34d399'
  },
  statusDanger: {
    background: 'rgba(239, 68, 68, 0.15)',
    border: '1px solid rgba(239, 68, 68, 0.3)',
    color: '#f87171'
  }
};
