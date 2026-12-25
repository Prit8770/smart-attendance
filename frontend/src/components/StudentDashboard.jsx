import React, { useState, useEffect, useRef } from 'react';
import {
  LogOut, User, MapPin, Navigation, History, CheckCircle2, XCircle, RefreshCw,
  Smartphone, Sun, Moon, QrCode, ScanQrCode, Home, Camera, ShieldAlert, ZoomIn, ZoomOut, GraduationCap,
  LayoutGrid, BarChart3, Calendar, FileText, Bell, Settings, ShieldCheck, Clock,
  BookOpen, Menu, X, ChevronLeft, ChevronRight, Send, Check, AlertCircle, Award, Info, Search, Building2,
  KeyRound, ClipboardList, Download, Paperclip, Lock, Unlock, Eye, EyeOff, Share2, Fingerprint
} from 'lucide-react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import html2canvas from 'html2canvas';
import * as XLSX from 'xlsx';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import AttendanceNotification from './AttendanceNotification';
import ToastContainer from './ToastContainer';
import SidebarCollapseButton from './SidebarCollapseButton';
import Swal from 'sweetalert2';
import { getApiUrl } from '../apiConfig';

export default function StudentDashboard({ user, token, onLogout, theme, toggleTheme }) {
  const [departmentsCatalog, setDepartmentsCatalog] = useState([]);

  // Automatically enforce Dark Theme for Student Panel
  useEffect(() => {
    document.body.classList.remove('light-theme');
  }, []);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetch('/api/departments', {
      headers: { Authorization: `Bearer ${token}` }
    })
      .then(res => (res.ok ? res.json() : []))
      .then(data => {
        if (!cancelled && Array.isArray(data)) {
          setDepartmentsCatalog(data);
        }
      })
      .catch(() => { });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const latestAuthRef = useRef({ user, token, onLogout });
  latestAuthRef.current = { user, token, onLogout };
  const lockoutTriggeredRef = useRef(false);
  const isUnloadingRef = useRef(false);
  const reloadIntentUntilRef = useRef(0);
  const pendingBlurTimeoutRef = useRef(null);
  const pendingBlurAtRef = useRef(0);
  const suppressBlurUntilRef = useRef(0);
  const isFilePickerOpenRef = useRef(false);

  const triggerStudentLockout = (reason = 'tab_switch') => {
    if (lockoutTriggeredRef.current) return;
    lockoutTriggeredRef.current = true;

    if (pendingBlurTimeoutRef.current) {
      clearTimeout(pendingBlurTimeoutRef.current);
      pendingBlurTimeoutRef.current = null;
    }
    pendingBlurAtRef.current = 0;

    const { user: activeUser, token: activeToken, onLogout: logoutFn } = latestAuthRef.current;
    const lockUntil = Date.now() + 3 * 60 * 1000;
    try {
      localStorage.setItem('student_lockout_until', lockUntil.toString());
      let devId = localStorage.getItem('attendance_device_id');
      if (!devId) {
        devId = 'dev_' + Math.random().toString(36).substring(2, 11) + '_' + Date.now();
        localStorage.setItem('attendance_device_id', devId);
      }
      if (activeUser) {
        const idVal = activeUser.email || activeUser.username || activeUser.enrollment_no || activeUser.id || '';
        if (idVal) localStorage.setItem('student_lockout_user_id', String(idVal));
      }
      // Wipe session keys synchronously so even if Chrome throttles/freezes the hidden tab, session is terminated
      localStorage.removeItem('attendance_token');
      localStorage.removeItem('attendance_user');
      localStorage.removeItem('attendance_active_role');
      sessionStorage.removeItem('student_tab_session');
      sessionStorage.removeItem('student_unload_marker');
    } catch (e) {}

    try {
      if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
        const bc = new BroadcastChannel('attendance_system_sync');
        bc.postMessage({ type: 'STUDENT_FORCE_LOGOUT', reason });
        bc.close();
      }
    } catch (e) {}

    try {
      const payload = JSON.stringify({
        token: activeToken || '',
        studentId: activeUser?.id,
        identifier: activeUser?.email || activeUser?.username || activeUser?.enrollment_no,
        deviceId: localStorage.getItem('attendance_device_id') || '',
        durationMs: 3 * 60 * 1000
      });
      const lockoutUrl = getApiUrl('/api/auth/student/lockout');
      fetch(lockoutUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {})
        },
        body: payload,
        keepalive: true
      }).catch(() => {
        try {
          if (navigator.sendBeacon) {
            const blob = new Blob([payload], { type: 'application/json' });
            navigator.sendBeacon(lockoutUrl, blob);
          }
        } catch (err) {}
      });
    } catch (e) {}

    if (logoutFn) logoutFn({ showLoginView: true });
  };

  useEffect(() => {
    try {
      sessionStorage.setItem('student_tab_session', '1');
      sessionStorage.removeItem('student_unload_marker');
    } catch (e) {}

    const handleKeyDown = (e) => {
      const keyStr = String(e.key || '').toLowerCase();
      if (e.key === 'F5' || e.keyCode === 116 || ((e.ctrlKey || e.metaKey) && keyStr === 'r')) {
        reloadIntentUntilRef.current = Date.now() + 1500;
      }
    };

    const markUnloading = (e) => {
      isUnloadingRef.current = true;
      if (pendingBlurTimeoutRef.current) {
        clearTimeout(pendingBlurTimeoutRef.current);
        pendingBlurTimeoutRef.current = null;
      }
      pendingBlurAtRef.current = 0;
      try {
        sessionStorage.setItem('student_unload_marker', JSON.stringify({
          ts: Date.now(),
          persisted: Boolean(e && e.persisted),
          userId: latestAuthRef.current.user?.id || ''
        }));
      } catch (err) {}
    };

    const handlePageShow = (e) => {
      if ((e && e.persisted) || isUnloadingRef.current) {
        isUnloadingRef.current = false;
        try {
          sessionStorage.removeItem('student_unload_marker');
        } catch (err) {}
        triggerStudentLockout('tab_switch');
      }
    };

    const isSuppressedForRefreshOrPicker = () =>
      isUnloadingRef.current ||
      Date.now() < reloadIntentUntilRef.current ||
      isFilePickerOpenRef.current ||
      Date.now() < suppressBlurUntilRef.current;

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        if (isSuppressedForRefreshOrPicker()) return;
        triggerStudentLockout('tab_switch');
      } else if (document.visibilityState === 'visible') {
        if (pendingBlurAtRef.current && !isSuppressedForRefreshOrPicker() && !lockoutTriggeredRef.current) {
          if (Date.now() - pendingBlurAtRef.current >= 80) {
            triggerStudentLockout('tab_switch');
          }
        }
      }
    };

    const handleWindowBlur = () => {
      if (lockoutTriggeredRef.current || isSuppressedForRefreshOrPicker()) return;
      pendingBlurAtRef.current = Date.now();
      if (pendingBlurTimeoutRef.current) {
        clearTimeout(pendingBlurTimeoutRef.current);
      }
      // 80ms check catches Alt+Tab, switching Chrome windows/apps, split screen, or omnibox navigation,
      // while avoiding false logouts on sub-frame focus flickers or immediate browser unload.
      pendingBlurTimeoutRef.current = setTimeout(() => {
        pendingBlurTimeoutRef.current = null;
        if (lockoutTriggeredRef.current || isSuppressedForRefreshOrPicker()) return;
        if (!document.hasFocus() || document.visibilityState === 'hidden') {
          triggerStudentLockout('tab_switch');
        }
      }, 80);
    };

    const handleWindowFocus = () => {
      if (isFilePickerOpenRef.current) {
        setTimeout(() => {
          isFilePickerOpenRef.current = false;
        }, 250);
        pendingBlurAtRef.current = 0;
        if (pendingBlurTimeoutRef.current) {
          clearTimeout(pendingBlurTimeoutRef.current);
          pendingBlurTimeoutRef.current = null;
        }
        return;
      }

      if (Date.now() < suppressBlurUntilRef.current) {
        pendingBlurAtRef.current = 0;
        if (pendingBlurTimeoutRef.current) {
          clearTimeout(pendingBlurTimeoutRef.current);
          pendingBlurTimeoutRef.current = null;
        }
        return;
      }

      if (pendingBlurAtRef.current && !isUnloadingRef.current && Date.now() >= reloadIntentUntilRef.current && !lockoutTriggeredRef.current) {
        const elapsed = Date.now() - pendingBlurAtRef.current;
        pendingBlurAtRef.current = 0;
        if (pendingBlurTimeoutRef.current) {
          clearTimeout(pendingBlurTimeoutRef.current);
          pendingBlurTimeoutRef.current = null;
        }
        if (elapsed >= 80) {
          triggerStudentLockout('tab_switch');
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('beforeunload', markUnloading);
    window.addEventListener('pagehide', markUnloading);
    window.addEventListener('pageshow', handlePageShow);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', handleWindowFocus);

    return () => {
      if (pendingBlurTimeoutRef.current) {
        clearTimeout(pendingBlurTimeoutRef.current);
        pendingBlurTimeoutRef.current = null;
      }
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('beforeunload', markUnloading);
      window.removeEventListener('pagehide', markUnloading);
      window.removeEventListener('pageshow', handlePageShow);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
    };
  }, []);

  const handleLogoutConfirm = () => {
    Swal.fire({
      title: 'Sign Out?',
      text: 'Signing out will lock your student account for 3 minutes before you can sign in again.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#ef4444',
      cancelButtonColor: '#64748b',
      confirmButtonText: 'Yes, Sign Out',
      cancelButtonText: 'Cancel',
      background: '#ffffff',
      color: '#0f172a'
    }).then((result) => {
      if (result.isConfirmed) {
        triggerStudentLockout('logout');
      }
    });
  };

  const [activeTab, setActiveTab] = useState('home');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(() => window.innerWidth <= 900);
  const [hideEnrollment, setHideEnrollment] = useState(true);
  const [idPhotoError, setIdPhotoError] = useState(false);
  const [isCardRevealed, setIsCardRevealed] = useState(false);
  const [cardFlipStep, setCardFlipStep] = useState(0);
  const [idActionLoading, setIdActionLoading] = useState(null);
  const frontCardExportRef = useRef(null);
  const backCardExportRef = useRef(null);
  const cardSide = Math.abs(cardFlipStep % 2) === 1 ? 'back' : 'front';

  // Always reset enrollment masking & cover state when student account loads/opens
  useEffect(() => {
    setHideEnrollment(true);
    setIsCardRevealed(false);
    setCardFlipStep(0);
  }, [user?.id, user?.enrollment_no]);

  const studentPhotoUrl = user?.profile_photo || user?.photo || user?.avatar || user?.image || '';
  useEffect(() => {
    setIdPhotoError(false);
  }, [studentPhotoUrl]);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 900);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Search & Filters for Analytics view
  const [historySearch, setHistorySearch] = useState('');
  const [historyFilter, setHistoryFilter] = useState('ALL');

  // Leave Application state
  const [leaves, setLeaves] = useState([
    { id: 101, type: 'Medical Leave', from: '2026-08-01', to: '2026-08-03', reason: 'Viral Fever & Doctor prescribed rest', status: 'Approved', dateSubmitted: '2026-07-31' },
    { id: 102, type: 'Duty / Sports Leave', from: '2026-08-14', to: '2026-08-15', reason: 'Inter-College Hackathon Representation', status: 'Pending', dateSubmitted: '2026-08-10' }
  ]);
  const getTodayString = () => {
    const d = new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const [leaveDurationMode, setLeaveDurationMode] = useState('single'); // 'single' | 'multiple'
  const [leaveType, setLeaveType] = useState('Medical Leave');
  const [leaveFrom, setLeaveFrom] = useState(getTodayString());
  const [leaveTo, setLeaveTo] = useState(getTodayString());
  const [leaveReason, setLeaveReason] = useState('');
  const [leaveFile, setLeaveFile] = useState(null);
  const [leaveFileName, setLeaveFileName] = useState('');
  const [leaveMsg, setLeaveMsg] = useState(null);
  const [recipientsList, setRecipientsList] = useState([]);
  const [selectedRecipientId, setSelectedRecipientId] = useState('ADMIN');

  const handleLeaveFileChange = (e) => {
    isFilePickerOpenRef.current = false;
    const file = e.target.files && e.target.files[0];
    if (!file) return;

    if (file.size > 100 * 1024) {
      const errMsg = 'Maximum size is 100KB';
      if (typeof showToast === 'function') showToast(errMsg, 'error');
      setLeaveMsg({ text: errMsg, type: 'danger' });
      e.target.value = '';
      return;
    }

    const fileType = (file.type || '').toLowerCase();
    const fileName = (file.name || '').toLowerCase();
    const isPdf = fileType === 'application/pdf' || fileName.endsWith('.pdf');
    const isImage = fileType.startsWith('image/') || /\.(jpg|jpeg|png|webp|gif|bmp)$/i.test(fileName);

    if (!isPdf && !isImage) {
      const errMsg = 'Only PDF or Photo/Image files are allowed!';
      if (typeof showToast === 'function') showToast(errMsg, 'error');
      setLeaveMsg({ text: errMsg, type: 'danger' });
      e.target.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      setLeaveFile(reader.result);
      setLeaveFileName(file.name);
      if (typeof showToast === 'function') showToast(`Attached: ${file.name}`, 'info');
      setLeaveMsg({ text: `File attached: ${file.name}`, type: 'success' });
      setTimeout(() => setLeaveMsg(null), 3000);
    };
    reader.onerror = () => {
      const errMsg = 'Failed to read file';
      if (typeof showToast === 'function') showToast(errMsg, 'error');
      setLeaveMsg({ text: errMsg, type: 'danger' });
      e.target.value = '';
    };
    reader.readAsDataURL(file);
  };

  // Get or generate device ID for hardware cooldown
  const getDeviceId = () => {
    let devId = localStorage.getItem('attendance_device_id');
    if (!devId) {
      devId = 'dev_' + Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
      localStorage.setItem('attendance_device_id', devId);
    }
    return devId;
  };

  const [location, setLocation] = useState(null);
  const [collegeLoc, setCollegeLoc] = useState(null);
  const [distance, setDistance] = useState(null);
  const [locLoading, setLocLoading] = useState(false);
  const [locError, setLocError] = useState('');
  const [history, setHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [submitLoading, setSubmitLoading] = useState(false);
  const [otpInput, setOtpInput] = useState('');
  const [message, setMessage] = useState({ text: '', type: '' });
  const [popMessage, setPopMessage] = useState(null);
  const [toasts, setToasts] = useState([]);

  const showToast = (message, type = 'error', duration = 4000) => {
    const id = Date.now() + Math.random();
    setToasts(prev => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, duration);
  };

  const removeToast = (id) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  };

  // Dynamic Notices state (loaded from server API + local fallback)
  const [studentNotices, setStudentNotices] = useState([]);
  const [unreadNoticeCount, setUnreadNoticeCount] = useState(0);
  const [noticesLoading, setNoticesLoading] = useState(false);

  const loadStudentNotices = async () => {
    // 1. Fetch from server API if token available
    if (token) {
      try {
        setNoticesLoading(true);
        const res = await fetch('/api/notices/my', {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (res.ok) {
          const data = await res.json();
          if (data && Array.isArray(data.notices)) {
            setStudentNotices(data.notices);
            setUnreadNoticeCount(typeof data.unreadCount === 'number' ? data.unreadCount : 0);
            try {
              localStorage.setItem('attendance_system_notices', JSON.stringify(data.notices));
            } catch (e) { }
            setNoticesLoading(false);
            return;
          }
        }
      } catch (err) {
        console.warn('Notice API fetch fallback to local storage:', err);
      } finally {
        setNoticesLoading(false);
      }
    }

    // 2. Fallback to localStorage
    try {
      const allNotices = JSON.parse(localStorage.getItem('attendance_system_notices') || '[]');
      const filtered = allNotices.filter(n => {
        if (!n) return false;
        const targetEnroll = String(n.studentEnrollment || n.student_enrollment || '').trim().toLowerCase();
        if (targetEnroll === 'all') return true;
        if (!user) return false;

        const uId = String(user.id || '').trim().toLowerCase();
        const uEnroll = String(user.enrollment_no || '').trim().toLowerCase();
        const uRoll = String(user.roll_no || user.roll || '').trim().toLowerCase();
        const uEmail = String(user.email || '').trim().toLowerCase();
        const uUser = String(user.username || '').trim().toLowerCase();
        const uName = String(user.name || '').trim().toLowerCase();

        const targetId = String(n.studentId || n.student_id || '').trim().toLowerCase();
        const targetRoll = String(n.studentRollNo || n.roll_no || '').trim().toLowerCase();
        const targetEmail = String(n.studentEmail || n.email || '').trim().toLowerCase();
        const targetName = String(n.studentName || n.name || '').trim().toLowerCase();

        return (
          (uEnroll && (targetEnroll === uEnroll || targetId === uEnroll)) ||
          (uId && (targetEnroll === uId || targetId === uId)) ||
          (uRoll && (targetEnroll === uRoll || targetRoll === uRoll)) ||
          (uEmail && (targetEnroll === uEmail || targetEmail === uEmail)) ||
          (uUser && (targetEnroll === uUser || targetId === uUser)) ||
          (uName && targetName === uName)
        );
      });
      setStudentNotices(filtered);
      const studentIdentifier = String(user?.id || user?.enrollment_no || '').toLowerCase();
      const unread = filtered.filter(n => {
        const readBy = Array.isArray(n.readBy) ? n.readBy.map(x => String(x).toLowerCase()) : [];
        return !readBy.includes(studentIdentifier);
      }).length;
      setUnreadNoticeCount(unread);
    } catch (err) {
      setStudentNotices([]);
      setUnreadNoticeCount(0);
    }
  };

  const handleMarkNoticeAsRead = async (noticeId) => {
    try {
      const studentIdentifier = String(user?.id || user?.enrollment_no || 'STUDENT');
      setStudentNotices(prev => prev.map(n => {
        if (String(n.id) === String(noticeId)) {
          const currentRead = Array.isArray(n.readBy) ? n.readBy : [];
          return { ...n, readBy: [...currentRead, studentIdentifier] };
        }
        return n;
      }));
      setUnreadNoticeCount(prev => Math.max(0, prev - 1));

      if (token) {
        await fetch(`/api/notices/${noticeId}/read`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` }
        });
      }
    } catch (e) {
      console.error('Error acknowledging notice:', e);
    }
  };

  useEffect(() => {
    loadStudentNotices();

    // 1. Same-browser BroadcastChannel (0ms instant cross-tab sync)
    let bc = null;
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      try {
        bc = new BroadcastChannel('attendance_system_sync');
        bc.onmessage = (msg) => {
          if (msg && msg.data && (msg.data.type === 'DATA_CHANGED' || msg.data.type === 'NOTICES_UPDATED')) {
            loadStudentNotices();
          }
        };
      } catch (e) { }
    }

    // 2. Server-Sent Events (SSE) across browsers/devices
    let eventSource = null;
    if (typeof window !== 'undefined' && 'EventSource' in window) {
      try {
        eventSource = new EventSource('/api/sync/events');
        eventSource.onmessage = (e) => {
          try {
            const data = JSON.parse(e.data);
            if (data && (data.type === 'DATA_CHANGED' || data.payload?.entity === 'notices')) {
              loadStudentNotices();
            }
            if (data && data.type === 'DATA_CHANGED') {
              window.dispatchEvent(new CustomEvent('app_data_changed'));
            }
          } catch (err) { }
        };
      } catch (e) { }
    }

    window.addEventListener('storage', loadStudentNotices);
    window.addEventListener('notices_updated', loadStudentNotices);
    window.addEventListener('focus', loadStudentNotices);

    return () => {
      window.removeEventListener('storage', loadStudentNotices);
      window.removeEventListener('notices_updated', loadStudentNotices);
      window.removeEventListener('focus', loadStudentNotices);
      if (bc) bc.close();
      if (eventSource) eventSource.close();
    };
  }, [user, token]);
  const [attendanceData, setAttendanceData] = useState(null);
  const [trendLoading, setTrendLoading] = useState(true);
  const [subjectBreakdown, setSubjectBreakdown] = useState([]);
  const [weeklyAnalysis, setWeeklyAnalysis] = useState(null);
  const [weeklyLoading, setWeeklyLoading] = useState(true);

  // Scanner States
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerError, setScannerError] = useState('');
  const [cameras, setCameras] = useState([]);
  const [selectedCameraId, setSelectedCameraId] = useState('');
  const [isSwitchingCamera, setIsSwitchingCamera] = useState(false);
  const html5QrCodeRef = useRef(null);

  // Zoom States
  const [zoomLevel, setZoomLevel] = useState(1.0);
  const [zoomSupported, setZoomSupported] = useState(false);
  const [minZoom, setMinZoom] = useState(1.0);
  const [maxZoom, setMaxZoom] = useState(3.0);
  const videoTrackRef = useRef(null);
  const zoomLevelRef = useRef(1.0);
  const initialPinchDistanceRef = useRef(null);
  const initialZoomRef = useRef(1.0);
  const scannerContainerRef = useRef(null);
  const isScanProcessingRef = useRef(false);

  // GPS refresh requirement & Device Cooldown States
  const [isGpsRefreshed, setIsGpsRefreshed] = useState(false);
  const [cooldownTime, setCooldownTime] = useState(0);

  // Active Session Status State
  const [sessionStatus, setSessionStatus] = useState({
    unlocked: false,
    loading: true,
    type: null,
    message: '',
    semester: null,
    division: null,
    secondsLeft: 0
  });

  // Check device cooldown from localStorage
  useEffect(() => {
    const checkCooldown = () => {
      const until = localStorage.getItem('qr_attendance_cooldown');
      if (until) {
        const diff = Math.ceil((parseInt(until, 10) - Date.now()) / 1000);
        if (diff > 0) {
          setCooldownTime(diff);
        } else {
          setCooldownTime(0);
          localStorage.removeItem('qr_attendance_cooldown');
        }
      } else {
        setCooldownTime(0);
      }
    };

    checkCooldown();
    const timer = setInterval(checkCooldown, 1000);
    return () => clearInterval(timer);
  }, []);

  const formatCooldown = (secs) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}m ${s}s`;
  };

  // Haversine formula to compute distance in meters on client side for display
  function calculateDistance(lat1, lon1, lat2, lon2) {
    const R = 6371e3;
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

    return R * c;
  }

  // Load college location config
  const fetchCollegeLocation = async () => {
    try {
      const res = await fetch('/api/location', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setCollegeLoc(data);
      }
    } catch (err) {
      console.error('Error fetching college location:', err);
    }
  };

  // Load attendance history
  const fetchHistory = async (isBackground = false) => {
    if (!isBackground) setHistoryLoading(true);
    try {
      const res = await fetch('/api/attendance/history/student', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setHistory(data);
      }
    } catch (err) {
      console.error('Error fetching attendance history:', err);
    } finally {
      if (!isBackground) setHistoryLoading(false);
    }
  };

  // Load student attendance trend
  const fetchStudentTrend = async () => {
    setTrendLoading(true);
    try {
      const res = await fetch('/api/attendance/student-trend', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setAttendanceData(data);
      }
    } catch (err) {
      console.error('Error fetching student trend:', err);
    } finally {
      setTrendLoading(false);
    }
  };

  const fetchSessionStatus = async () => {
    try {
      const res = await fetch('/api/attendance/check-session', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setSessionStatus({ ...data, loading: false });
        if (!data.unlocked || data.type !== 'OTP') {
          setOtpInput('');
        }
      }
    } catch (err) {
      console.error('Error checking attendance session:', err);
    }
  };

  const fetchSubjectBreakdown = async () => {
    try {
      const res = await fetch('/api/attendance/subject-breakdown', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        if (data && Array.isArray(data.breakdown)) {
          setSubjectBreakdown(data.breakdown);
        }
      }
    } catch (err) {
      console.error('Error fetching subject breakdown:', err);
    }
  };

  const fetchWeeklyAnalysis = async (isBackground = false) => {
    if (!isBackground) setWeeklyLoading(true);
    try {
      const res = await fetch('/api/attendance/weekly-analysis', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setWeeklyAnalysis(data);
      }
    } catch (err) {
      console.error('Error fetching weekly analysis:', err);
    } finally {
      if (!isBackground) setWeeklyLoading(false);
    }
  };

  useEffect(() => {
    fetchCollegeLocation();
    fetchHistory();
    fetchStudentTrend();
    fetchSessionStatus();
    fetchSubjectBreakdown();
    fetchWeeklyAnalysis();

    const interval = setInterval(() => {
      fetchSessionStatus();
      fetchSubjectBreakdown();
      fetchWeeklyAnalysis(true);
      fetchHistory(true);
    }, 3000);

    const refreshAll = () => {
      fetchSessionStatus();
      fetchSubjectBreakdown();
      fetchWeeklyAnalysis(true);
      fetchHistory(true);
    };

    window.addEventListener('app_data_changed', refreshAll);

    let bc = null;
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      try {
        bc = new BroadcastChannel('attendance_system_sync');
        bc.onmessage = (msg) => {
          if (msg && msg.data && msg.data.type === 'DATA_CHANGED') {
            refreshAll();
          }
        };
      } catch (e) { }
    }

    let eventSource = null;
    if (typeof window !== 'undefined' && 'EventSource' in window) {
      try {
        eventSource = new EventSource('/api/sync/events');
        eventSource.onmessage = (e) => {
          try {
            const data = JSON.parse(e.data);
            if (data && data.type === 'DATA_CHANGED') {
              refreshAll();
            }
          } catch (err) { }
        };
      } catch (e) { }
    }

    return () => {
      clearInterval(interval);
      window.removeEventListener('app_data_changed', refreshAll);
      if (bc) bc.close();
      if (eventSource) eventSource.close();
    };
  }, []);

  // Pre-fetch & watch GPS location
  useEffect(() => {
    if (!navigator.geolocation) {
      setLocError('Geolocation is not supported by your browser.');
      return;
    }

    setLocLoading(true);
    setLocError('');

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = position.coords.latitude;
        const lon = position.coords.longitude;
        setLocation({ latitude: lat, longitude: lon, accuracy: position.coords.accuracy });
        if (collegeLoc) {
          const d = calculateDistance(lat, lon, collegeLoc.latitude, collegeLoc.longitude);
          setDistance(d);
        }
        setLocLoading(false);
      },
      (error) => {
        console.error("GPS init error:", error);
        setLocError('Location permission is required for attendance. Please allow GPS.');
        setLocLoading(false);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );

    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        const lat = position.coords.latitude;
        const lon = position.coords.longitude;
        setLocation({ latitude: lat, longitude: lon, accuracy: position.coords.accuracy });
        if (collegeLoc) {
          const d = calculateDistance(lat, lon, collegeLoc.latitude, collegeLoc.longitude);
          setDistance(d);
        }
        setLocError('');
      },
      (error) => {
        console.warn("GPS watch error:", error);
      },
      { enableHighAccuracy: true, timeout: 15000 }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [collegeLoc]);



  // Apply Zoom logic
  const applyZoom = (newZoom) => {
    zoomLevelRef.current = newZoom;
    setZoomLevel(newZoom);
    if (videoTrackRef.current && zoomSupported) {
      videoTrackRef.current.applyConstraints({
        advanced: [{ zoom: newZoom }]
      }).catch(e => console.warn("Native zoom failed:", e));
    } else {
      const videoEl = document.querySelector('#qr-reader-container video');
      if (videoEl) {
        videoEl.style.transform = `scale(${newZoom})`;
        videoEl.style.transformOrigin = 'center center';
        videoEl.style.transition = 'transform 0.1s ease-out';
      }
    }
  };

  const handleZoomIn = () => {
    const newZoom = Math.min(zoomLevelRef.current + 0.2, maxZoom);
    applyZoom(newZoom);
  };

  const handleZoomOut = () => {
    const newZoom = Math.max(zoomLevelRef.current - 0.2, minZoom);
    applyZoom(newZoom);
  };

  useEffect(() => {
    const container = scannerContainerRef.current;
    if (!container || !scannerOpen) return;

    const handleTouchStart = (e) => {
      if (e.touches.length === 2) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        initialPinchDistanceRef.current = Math.hypot(dx, dy);
        initialZoomRef.current = zoomLevelRef.current;
      }
    };

    const handleTouchMove = (e) => {
      if (e.touches.length === 2 && initialPinchDistanceRef.current) {
        e.preventDefault();
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const dist = Math.hypot(dx, dy);
        const scale = dist / initialPinchDistanceRef.current;

        let newZoom = initialZoomRef.current * scale;
        newZoom = Math.min(Math.max(newZoom, minZoom), maxZoom);
        applyZoom(newZoom);
      }
    };

    const handleTouchEnd = (e) => {
      if (e.touches.length < 2) {
        initialPinchDistanceRef.current = null;
      }
    };

    container.addEventListener('touchstart', handleTouchStart, { passive: false });
    container.addEventListener('touchmove', handleTouchMove, { passive: false });
    container.addEventListener('touchend', handleTouchEnd);
    container.addEventListener('touchcancel', handleTouchEnd);

    return () => {
      container.removeEventListener('touchstart', handleTouchStart);
      container.removeEventListener('touchmove', handleTouchMove);
      container.removeEventListener('touchend', handleTouchEnd);
      container.removeEventListener('touchcancel', handleTouchEnd);
    };
  }, [scannerOpen, minZoom, maxZoom, zoomSupported]);

  // Refresh GPS manually
  const handleGetLocation = () => {
    setIsGpsRefreshed(true);
    if (scannerError.includes("Set GPS")) {
      setScannerError('');
    }
    setLocLoading(true);
    setLocError('');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = position.coords.latitude;
        const lon = position.coords.longitude;
        setLocation({ latitude: lat, longitude: lon, accuracy: position.coords.accuracy });
        if (collegeLoc) {
          const d = calculateDistance(lat, lon, collegeLoc.latitude, collegeLoc.longitude);
          setDistance(d);
        }
        setLocLoading(false);
      },
      (error) => {
        setLocError('Unable to refresh location.');
        setLocLoading(false);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  // Shared Attendance Submission Helper (QR & OTP)
  const submitAttendancePayload = async (payload, isOtp = false) => {
    let currentLoc = location;
    if (!currentLoc) {
      try {
        currentLoc = await new Promise((resolve, reject) => {
          if (!navigator.geolocation) return reject(new Error('Geolocation not supported by device'));
          navigator.geolocation.getCurrentPosition(
            pos => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: pos.coords.accuracy }),
            err => reject(err),
            { enableHighAccuracy: true, timeout: 8000 }
          );
        });
        setLocation(currentLoc);
        setIsGpsRefreshed(true);
      } catch (geoErr) {
        setMessage({ text: 'GPS Location required. Please enable device location permission.', type: 'danger' });
        setPopMessage({
          type: 'error',
          title: 'GPS Location Required',
          message: 'Please allow GPS location permission on your browser/phone to mark attendance.'
        });
        isScanProcessingRef.current = false;
        return;
      }
    }

    setSubmitLoading(true);
    setMessage({ text: '', type: '' });

    try {
      const res = await fetch('/api/attendance/submit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          ...payload,
          latitude: currentLoc.latitude,
          longitude: currentLoc.longitude,
          ...(Number.isFinite(Number(currentLoc.accuracy)) ? { accuracy: Number(currentLoc.accuracy) } : {}),
          deviceId: getDeviceId()
        })
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || 'Failed to submit attendance.');
      }

      if (isOtp) {
        setOtpInput('');
      }

      if (data.alreadyMarked) {
        setMessage({ text: data.message || 'Attendance already marked successfully!', type: 'success' });
        setPopMessage({
          type: 'success',
          title: 'Attendance Already Marked!',
          message: data.message || 'Your attendance is already recorded successfully for this session.'
        });
        Swal.fire({
          icon: 'info',
          title: 'Already Marked! ℹ️',
          text: data.message || 'Aapki attendance is session ke liye pehle se recorded hai.',
          timer: 3500,
          showConfirmButton: false
        });
      } else {
        setMessage({ text: data.message || 'Attendance marked successfully!', type: 'success' });
        setPopMessage({
          type: 'success',
          title: 'Attendance Present! ✅',
          message: data.message || 'Student attendance has been recorded successfully.'
        });
        Swal.fire({
          icon: 'success',
          title: 'Attendance Present! ✅',
          text: data.message || 'Aapki attendance successfully PRESENT mark ho chuki hai.',
          timer: 3500,
          showConfirmButton: false
        });
      }

      // Sync across open windows and tabs
      if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
        try {
          const bc = new BroadcastChannel('attendance_system_sync');
          bc.postMessage({ type: 'DATA_CHANGED', scope: 'attendance' });
          bc.close();
        } catch (e) { }
      }
      window.dispatchEvent(new Event('app_data_changed'));

      setSessionStatus(prev => ({ ...prev, alreadySubmitted: true }));
      try { if (typeof fetchSessionStatus === 'function') fetchSessionStatus(); } catch (e) { }
      try { fetchHistory(); } catch (e) { }
      try { fetchStudentTrend(); } catch (e) { }
      try { fetchSubjectBreakdown(); } catch (e) { }
      try { fetchWeeklyAnalysis(); } catch (e) { }
    } catch (err) {
      setMessage({ text: err.message, type: 'danger' });
      setPopMessage({
        type: 'error',
        title: 'Attendance Rejected! ❌',
        message: err.message || 'Failed to submit attendance.'
      });
      Swal.fire({
        icon: 'error',
        title: 'Attendance Rejected! ❌',
        text: err.message || (isOtp ? 'Invalid OTP ya session expire ho chuka hai.' : 'Attendance submit nahi ho payi. Invalid QR code ya session expire ho chuka hai.'),
        confirmButtonColor: '#ef4444',
        confirmButtonText: 'OK'
      });
    } finally {
      setSubmitLoading(false);
      isScanProcessingRef.current = false;
    }
  };

  // Submit QR-based attendance logic
  const handleQrSubmit = async (qrData) => {
    await submitAttendancePayload({
      sessionId: qrData.sessionId,
      tokenIndex: qrData.tokenIndex,
      tokenValue: qrData.tokenValue
    }, false);
  };

  // Submit OTP-based attendance logic
  const handleOtpSubmit = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    const cleanOtp = String(otpInput || '').replace(/\s+/g, '').trim();
    if (!cleanOtp || cleanOtp.length < 4) {
      const errMsg = 'Please enter the 6-digit OTP shown by your faculty.';
      setMessage({ text: errMsg, type: 'danger' });
      if (typeof showToast === 'function') showToast(errMsg, 'warning');
      return;
    }
    await submitAttendancePayload({ otp: cleanOtp }, true);
  };

  // Scanner Controls & Camera Detection
  const pickBestCamera = (devices) => {
    if (!devices || devices.length === 0) return null;

    const isVirtual = (d) => /virtual|vcam|obs|droidcam|software/i.test(d.label || '');
    const isBack = (d) => /back|rear|environment/i.test(d.label || '');
    const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);

    // If mobile, prefer back/environment camera
    if (isMobile) {
      const backCam = devices.find(d => isBack(d));
      if (backCam) return backCam.id;
    }

    // Filter out virtual cameras first
    const physicalCams = devices.filter(d => !isVirtual(d));
    if (physicalCams.length > 0) {
      if (isMobile) {
        const physicalBack = physicalCams.find(d => isBack(d));
        if (physicalBack) return physicalBack.id;
      }
      return physicalCams[0].id;
    }

    return devices[0].id;
  };

  const setupZoomTrack = () => {
    setTimeout(() => {
      const videoEl = document.querySelector('#qr-reader-container video');
      if (videoEl && videoEl.srcObject) {
        const track = videoEl.srcObject.getVideoTracks()[0];
        if (track) {
          videoTrackRef.current = track;
          try {
            const capabilities = track.getCapabilities ? track.getCapabilities() : {};
            if (capabilities.focusMode && Array.isArray(capabilities.focusMode) && capabilities.focusMode.includes('continuous')) {
              track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => { });
            }
            if (capabilities.zoom) {
              setZoomSupported(true);
              setMinZoom(capabilities.zoom.min || 1.0);
              setMaxZoom(capabilities.zoom.max || 3.0);
              applyZoom(capabilities.zoom.min || 1.0);
            } else {
              setZoomSupported(false);
              setMinZoom(1.0);
              setMaxZoom(3.0);
              applyZoom(1.0);
            }
          } catch (e) {
            console.warn("Could not inspect track capabilities:", e);
          }
        }
      }
    }, 500);
  };

  const startScanningWithCamera = async (scannerInstance, targetCameraId, preferEnvironment = false) => {
    const scanConfig = {
      fps: 15,
      // Full frame decoding: do not restrict qrbox so ZXing and native BarcodeDetector scan the entire view without errors
      disableFlip: false
    };

    const handleScanSuccess = async (decodedText) => {
      console.log('✅ QR Code detected successfully:', decodedText);
      if (isScanProcessingRef.current) return;
      isScanProcessingRef.current = true;

      try {
        let qrData;
        const cleanText = String(decodedText || '').trim();
        if (cleanText.startsWith('{')) {
          qrData = JSON.parse(cleanText);
        } else {
          const parts = cleanText.split(',');
          qrData = {
            sessionId: parseInt(parts[0], 10),
            tokenIndex: parseInt(parts[1], 10),
            tokenValue: String(parts[2] || '').trim()
          };
        }

        if (!isNaN(qrData.sessionId) && qrData.sessionId > 0 && !isNaN(qrData.tokenIndex) && qrData.tokenIndex >= 0 && qrData.tokenValue) {
          if (html5QrCodeRef.current && html5QrCodeRef.current.isScanning) {
            try {
              await html5QrCodeRef.current.stop();
            } catch (e) { }
          }
          try { html5QrCodeRef.current?.clear(); } catch (e) { }
          html5QrCodeRef.current = null;
          setScannerOpen(false);
          await handleQrSubmit(qrData);
        } else {
          setScannerError('Invalid QR Code. Please scan the live QR code on the faculty screen.');
          setTimeout(() => {
            isScanProcessingRef.current = false;
          }, 1500);
        }
      } catch (e) {
        setScannerError('Invalid QR Code format. Please scan the live QR code on the faculty screen.');
        setTimeout(() => {
          isScanProcessingRef.current = false;
        }, 1500);
      }
    };

    // 1. If explicit camera ID provided
    if (targetCameraId) {
      try {
        await scannerInstance.start(
          targetCameraId,
          scanConfig,
          handleScanSuccess,
          () => { }
        );
        setupZoomTrack();
        return;
      } catch (e) {
        console.warn("Could not start camera with targetCameraId, falling back to facingMode:", e);
      }
    }

    // 2. If mobile device, prioritize back environment camera with autofocus
    if (preferEnvironment) {
      try {
        await scannerInstance.start(
          { facingMode: { exact: "environment" } },
          scanConfig,
          handleScanSuccess,
          () => { }
        );
        setupZoomTrack();
        return;
      } catch (e1) {
        try {
          await scannerInstance.start(
            { facingMode: "environment" },
            scanConfig,
            handleScanSuccess,
            () => { }
          );
          setupZoomTrack();
          return;
        } catch (e2) {
          console.warn("Environment camera not available, falling back:", e2);
        }
      }
    }

    // 3. Fallback to user facing camera
    try {
      await scannerInstance.start(
        { facingMode: "user" },
        scanConfig,
        handleScanSuccess,
        () => { }
      );
      setupZoomTrack();
    } catch (err) {
      // 4. Fallback to any default camera
      await scannerInstance.start(
        {},
        scanConfig,
        handleScanSuccess,
        () => { }
      );
      setupZoomTrack();
    }
  };

  const startScanner = () => {
    if (!sessionStatus.unlocked) {
      const lockMsg = sessionStatus.message || `No active attendance session for Semester ${user?.semester || ''}${user?.division ? ` - Div ${user.division}` : ''}. Scan button is locked until faculty starts attendance.`;
      setScannerError(lockMsg);
      if (typeof showToast === 'function') showToast(lockMsg, 'warning');
      return;
    }

    if (!location) {
      handleGetLocation();
    }

    setScannerError('');
    setMessage({ text: '', type: '' });
    isScanProcessingRef.current = false;
    setScannerOpen(true);

    setTimeout(async () => {
      const container = document.getElementById('qr-reader-container');
      if (!container) return;

      try {
        const html5QrCode = new Html5Qrcode('qr-reader-container', {
          formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
          verbose: false,
          experimentalFeatures: {
            useBarCodeDetectorIfSupported: true
          }
        });
        html5QrCodeRef.current = html5QrCode;

        // Enumerate devices
        let availableDevices = [];
        try {
          availableDevices = await Html5Qrcode.getCameras();
          setCameras(availableDevices || []);
        } catch (e) {
          console.warn("Could not list cameras:", e);
        }

        const isMobileDevice = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);

        if (isMobileDevice) {
          // On mobile, start with environment back camera with continuous auto-focus
          await startScanningWithCamera(html5QrCode, null, true);
        } else {
          const bestCamId = pickBestCamera(availableDevices);
          if (bestCamId) {
            setSelectedCameraId(bestCamId);
          }
          await startScanningWithCamera(html5QrCode, bestCamId, false);
        }

        // Once camera permission is granted, re-fetch cameras to get readable labels
        try {
          const freshDevices = await Html5Qrcode.getCameras();
          if (freshDevices && freshDevices.length > 0) {
            setCameras(freshDevices);
          }
        } catch (e) { }
      } catch (err) {
        console.error("Camera access error:", err);
        setScannerError('Camera access failed. Please ensure camera permissions are allowed and select a working camera.');
      }
    }, 250);
  };

  // Dynamic Camera Switcher
  const handleCameraChange = async (newCameraId) => {
    if (!newCameraId || newCameraId === selectedCameraId) return;
    setSelectedCameraId(newCameraId);
    if (!html5QrCodeRef.current || !scannerOpen) return;

    try {
      setIsSwitchingCamera(true);
      setScannerError('');
      if (html5QrCodeRef.current.isScanning) {
        await html5QrCodeRef.current.stop();
      }
      videoTrackRef.current = null;
      await startScanningWithCamera(html5QrCodeRef.current, newCameraId, false);
    } catch (err) {
      console.error("Error switching camera:", err);
      setScannerError('Failed to switch camera: ' + (err.message || 'Device error'));
    } finally {
      setIsSwitchingCamera(false);
    }
  };

  const stopScanner = async () => {
    isScanProcessingRef.current = false;
    if (html5QrCodeRef.current && html5QrCodeRef.current.isScanning) {
      try {
        await html5QrCodeRef.current.stop();
      } catch (err) {
        console.error("Error stopping scanner:", err);
      }
    }
    html5QrCodeRef.current = null;
    videoTrackRef.current = null;
    setScannerOpen(false);
    setIsSwitchingCamera(false);
  };

  // Refresh session status when opening QR tab & stop scanner if leaving tab or session ends
  useEffect(() => {
    if (activeTab === 'mark-attendance') {
      fetchSessionStatus();
    } else if (scannerOpen) {
      stopScanner();
    }
  }, [activeTab]);

  useEffect(() => {
    if (!sessionStatus.loading && !sessionStatus.unlocked && scannerOpen) {
      stopScanner();
    }
  }, [sessionStatus.loading, sessionStatus.unlocked, scannerOpen]);

  // Fetch Student's Leave Applications & Recipients list from backend
  const fetchLeaves = async () => {
    try {
      const res = await fetch('/api/leaves/my', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setLeaves(data);
      }
    } catch (err) {
      console.error('Error fetching student leaves:', err);
    }
  };

  const fetchRecipients = async () => {
    try {
      const res = await fetch('/api/leaves/recipients', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setRecipientsList(data);
      }
    } catch (err) {
      console.error('Error fetching recipients:', err);
    }
  };

  useEffect(() => {
    if (token) {
      fetchLeaves();
      fetchRecipients();
    }
  }, [token]);

  // Submit Leave Form to Backend
  const handleLeaveSubmit = async (e) => {
    e.preventDefault();
    const todayStr = getTodayString();
    const finalFrom = leaveFrom || todayStr;
    const finalTo = leaveDurationMode === 'single' ? finalFrom : (leaveTo || finalFrom);

    if (!finalFrom || !finalTo || !leaveReason) {
      setLeaveMsg({ text: 'Please fill out all leave fields.', type: 'danger' });
      return;
    }

    if (finalFrom < todayStr) {
      setLeaveMsg({ text: 'Past dates cannot be selected for leave application.', type: 'danger' });
      return;
    }

    if (finalTo < finalFrom) {
      setLeaveMsg({ text: 'To Date cannot be earlier than From Date.', type: 'danger' });
      return;
    }

    const matchedRecipient = recipientsList.find(r => String(r.id) === String(selectedRecipientId));
    const recipientName = matchedRecipient ? matchedRecipient.name : 'All Admin & Faculty';

    try {
      const res = await fetch('/api/leaves/apply', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          type: leaveType,
          recipient_id: selectedRecipientId,
          recipient_name: recipientName,
          from: finalFrom,
          to: finalTo,
          reason: leaveReason,
          attachment: leaveFile,
          file_name: leaveFileName
        })
      });

      const data = await res.json();

      if (res.ok) {
        setLeaveFrom(getTodayString());
        setLeaveTo(getTodayString());
        setLeaveReason('');
        setLeaveFile(null);
        setLeaveFileName('');
        const fileInp = document.getElementById('leave-file-input');
        if (fileInp) fileInp.value = '';
        setLeaveMsg({ text: 'Leave application submitted successfully for review!', type: 'success' });
        fetchLeaves();
        setTimeout(() => setLeaveMsg(null), 4000);
      } else {
        setLeaveMsg({ text: data.error || 'Failed to submit leave application.', type: 'danger' });
      }
    } catch (err) {
      console.error('Error submitting leave application:', err);
      setLeaveMsg({ text: 'Network error while submitting leave application.', type: 'danger' });
    }
  };

  // Render Weekly Analysis Card
  const renderWeeklyAnalysisCard = () => {
    if (weeklyLoading) {
      return (
        <div className="glass-panel" style={{ padding: '24px', textAlign: 'center', color: '#94a3b8' }}>
          <RefreshCw size={20} className="animate-spin" style={{ margin: '0 auto 8px', display: 'block' }} />
          Loading Weekly Analysis Data...
        </div>
      );
    }

    if (!weeklyAnalysis) return null;

    const {
      semester,
      division,
      weekRange,
      totalSessions,
      attendedSessions,
      absentSessions,
      leaveSessions = 0,
      leaveDaysInWeek = 0,
      percentage,
      days
    } = weeklyAnalysis;

    const pctBg = percentage >= 75
      ? 'rgba(34, 197, 94, 0.08)'
      : percentage >= 50
        ? 'rgba(245, 158, 11, 0.08)'
        : 'rgba(239, 68, 68, 0.08)';

    const pctBorder = percentage >= 75
      ? '1px solid rgba(34, 197, 94, 0.25)'
      : percentage >= 50
        ? '1px solid rgba(245, 158, 11, 0.25)'
        : '1px solid rgba(239, 68, 68, 0.25)';

    const pctTextColor = percentage >= 75
      ? '#4ade80'
      : percentage >= 50
        ? '#fbbf24'
        : '#f87171';

    return (
      <div className="glass-panel" style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <Calendar size={22} color="#fbbf24" />
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-primary)', margin: 0 }}>
                Weekly Attendance Analysis
              </h2>
            </div>
            <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', margin: '4px 0 0 32px' }}>
              Weekly Session Tracker • <strong style={{ color: '#fbbf24' }}>{weekRange}</strong>
            </p>
          </div>
        </div>

        {/* 5 Core Metric Cards (Glass Style) */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(155px, 1fr))', gap: '14px' }}>
          {/* Total Sessions Conducted */}
          <div style={{ padding: '16px', borderRadius: '12px', background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)', display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600 }}>
              Total Sessions Started
            </span>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px' }}>
              <span style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--text-primary)' }}>{totalSessions}</span>
              <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 500 }}>Lectures</span>
            </div>
            <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
              {totalSessions === 0 ? 'No sessions this week yet' : 'Conducted by Faculty'}
            </span>
          </div>

          {/* Attended (Present) */}
          <div style={{ padding: '16px', borderRadius: '12px', background: 'rgba(34, 197, 94, 0.08)', border: '1px solid rgba(34, 197, 94, 0.25)', display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <span style={{ fontSize: '0.78rem', color: '#4ade80', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600 }}>
              Sessions Attended
            </span>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px' }}>
              <span style={{ fontSize: '1.8rem', fontWeight: 800, color: '#4ade80' }}>{attendedSessions}</span>
              <span style={{ fontSize: '0.78rem', color: '#4ade80', fontWeight: 600 }}>Present</span>
            </div>
            <span style={{ fontSize: '0.72rem', color: '#4ade80' }}>
              Verified Attendance
            </span>
          </div>

          {/* Absent / Missed */}
          <div style={{ padding: '16px', borderRadius: '12px', background: 'rgba(239, 68, 68, 0.08)', border: '1px solid rgba(239, 68, 68, 0.25)', display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <span style={{ fontSize: '0.78rem', color: '#f87171', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600 }}>
              Sessions Missed
            </span>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px' }}>
              <span style={{ fontSize: '1.8rem', fontWeight: 800, color: '#f87171' }}>{absentSessions}</span>
              <span style={{ fontSize: '0.78rem', color: '#f87171', fontWeight: 600 }}>Absent</span>
            </div>
            <span style={{ fontSize: '0.72rem', color: '#f87171' }}>
              Unattended lectures
            </span>
          </div>

          {/* Total Weekly Leave */}
          <div style={{ padding: '16px', borderRadius: '12px', background: 'rgba(59, 130, 246, 0.08)', border: '1px solid rgba(59, 130, 246, 0.25)', display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <span style={{ fontSize: '0.78rem', color: '#3b82f6', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600 }}>
              Total Leave
            </span>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px' }}>
              <span style={{ fontSize: '1.8rem', fontWeight: 800, color: '#3b82f6' }}>{leaveSessions}</span>
              <span style={{ fontSize: '0.78rem', color: '#3b82f6', fontWeight: 600 }}>Leave</span>
            </div>
            <span style={{ fontSize: '0.72rem', color: '#3b82f6' }}>
              {leaveDaysInWeek > 0 ? `${leaveDaysInWeek} day${leaveDaysInWeek > 1 ? 's' : ''} approved leave` : 'Approved leave this week'}
            </span>
          </div>

          {/* Weekly Attendance Rate */}
          <div style={{ padding: '16px', borderRadius: '12px', background: pctBg, border: pctBorder, display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <span style={{ fontSize: '0.78rem', color: pctTextColor, textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600 }}>
              Weekly Percentage
            </span>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px' }}>
              <span style={{ fontSize: '1.8rem', fontWeight: 800, color: pctTextColor }}>{percentage}%</span>
              <span style={{ fontSize: '0.78rem', color: pctTextColor, fontWeight: 600 }}>
                {percentage >= 75 ? 'Eligible' : percentage >= 50 ? 'Average' : 'Low'}
              </span>
            </div>
            {/* Progress Bar */}
            <div style={{ width: '100%', height: '6px', background: 'rgba(255,255,255,0.1)', borderRadius: '3px', overflow: 'hidden', marginTop: '4px' }}>
              <div style={{ width: `${percentage}%`, height: '100%', background: pctTextColor, transition: 'width 0.5s ease' }} />
            </div>
          </div>
        </div>

        {/* Day by Day Pill Breakdown */}
        <div>
          <h4 style={{ fontSize: '0.9rem', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Clock size={15} color="#fbbf24" />
            Day-Wise Session Breakdown (Mon - Sun)
          </h4>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: '10px' }}>
            {(days || []).map((d, i) => {
              const dayTotal = d.total;
              const dayAttended = d.attended;
              const dayLeave = d.leave || 0;

              let dayBg = 'rgba(255,255,255,0.04)';
              let dayBorder = 'rgba(255,255,255,0.08)';
              let statusText = d.onLeave ? 'On Leave' : 'No Class';
              let statusColor = d.onLeave ? '#3b82f6' : 'var(--text-muted)';
              if (d.onLeave && dayTotal === 0) {
                dayBg = 'rgba(59, 130, 246, 0.06)';
                dayBorder = 'rgba(59, 130, 246, 0.2)';
              }

              if (dayTotal > 0) {
                if (dayAttended === dayTotal) {
                  statusText = `${dayAttended}/${dayTotal} Present`;
                  statusColor = '#4ade80';
                  dayBg = 'rgba(34, 197, 94, 0.06)';
                  dayBorder = 'rgba(34, 197, 94, 0.2)';
                } else if (dayLeave > 0 && dayAttended === 0 && dayLeave === dayTotal) {
                  statusText = `${dayLeave}/${dayTotal} Leave`;
                  statusColor = '#3b82f6';
                  dayBg = 'rgba(59, 130, 246, 0.06)';
                  dayBorder = 'rgba(59, 130, 246, 0.2)';
                } else if (dayAttended > 0) {
                  statusText = `${dayAttended}/${dayTotal} Attended`;
                  statusColor = '#fbbf24';
                  dayBg = 'rgba(245, 158, 11, 0.06)';
                  dayBorder = 'rgba(245, 158, 11, 0.2)';
                } else if (dayLeave > 0) {
                  statusText = `${dayLeave}/${dayTotal} Leave`;
                  statusColor = '#3b82f6';
                  dayBg = 'rgba(59, 130, 246, 0.06)';
                  dayBorder = 'rgba(59, 130, 246, 0.2)';
                } else {
                  statusText = `0/${dayTotal} Missed`;
                  statusColor = '#f87171';
                  dayBg = 'rgba(239, 68, 68, 0.06)';
                  dayBorder = 'rgba(239, 68, 68, 0.2)';
                }
              }

              return (
                <div key={i} style={{ background: dayBg, border: `1px solid ${dayBorder}`, borderRadius: '10px', padding: '10px 8px', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <span style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                    {d.dayName}
                  </span>
                  <span style={{ fontSize: '0.68rem', color: 'var(--text-secondary)' }}>
                    {d.date ? d.date.split('-').slice(1).join('/') : ''}
                  </span>
                  <span style={{ fontSize: '0.74rem', fontWeight: 600, color: statusColor, marginTop: '2px' }}>
                    {statusText}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  // Render Subject-Wise Attendance Breakdown Card
  const renderSubjectBreakdownCard = () => (
    <div className="glass-panel" style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <h3 style={{ fontSize: '1.05rem', fontWeight: '600', color: 'var(--text-primary)', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
        <BookOpen size={18} color="#fbbf24" />
        Subject-Wise Attendance Breakdown (Sem {user.semester})
      </h3>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '16px' }}>
        {subjectBreakdown.map((sub, i) => {
          const displayShortName = sub.shortName || sub.shortCode || sub.short || (sub.name && sub.name.length <= 16 ? sub.name : sub.name.split(' ').map(w => w[0]).join('').toUpperCase());
          const displayCode = (sub.code && sub.code !== sub.name && sub.code !== displayShortName) ? sub.code : (sub.subjectCode || sub.subject_code || `BCA-${user.semester || 1}0${i + 1}`);
          return (
            <div key={i} style={{ background: 'rgba(255, 255, 255, 0.04)', border: '1px solid rgba(255, 255, 255, 0.08)', borderRadius: '14px', padding: '16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <div>
                  <strong style={{ fontSize: '1.05rem', color: 'var(--text-primary)', display: 'block', fontWeight: '800' }}>
                    {displayShortName}
                  </strong>
                  <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', display: 'block', marginTop: '2px', fontWeight: '500' }}>
                    {displayCode}
                  </span>
                </div>
                <span style={{ fontSize: '0.95rem', fontWeight: '700', color: sub.pct >= 75 ? '#4ade80' : sub.pct >= 50 ? '#fbbf24' : '#f87171' }}>
                  {sub.pct}%
                </span>
              </div>

              <div style={{ width: '100%', height: '8px', background: 'rgba(255,255,255,0.1)', borderRadius: '4px', overflow: 'hidden' }}>
                <div style={{ width: `${sub.pct}%`, height: '100%', background: sub.pct >= 75 ? '#4ade80' : sub.pct >= 50 ? '#fbbf24' : '#f87171', borderRadius: '4px', transition: 'width 0.5s ease' }} />
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                <span>Attended: <strong>{sub.attended}</strong> / <strong>{sub.total}</strong> Lectures</span>
                <span style={{ color: sub.pct >= 75 ? '#4ade80' : sub.pct >= 50 ? '#fbbf24' : '#f87171', fontWeight: '600' }}>{sub.pct >= 75 ? 'Eligible' : sub.pct >= 50 ? 'Average' : 'Shortage'}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  // Render Gauge & Trend Graphs
  const renderRadialGauge = () => {
    const pct = attendanceData ? attendanceData.currentAttendance : 100.0;
    const radius = 40;
    const stroke = 8;
    const normRadius = radius - stroke * 2;
    const circumference = normRadius * 2 * Math.PI;
    const strokeDashoffset = circumference - (pct / 100) * circumference;

    return (
      <div className="student-radial-gauge" style={{ display: 'flex', alignItems: 'center', gap: '20px', minWidth: '0', width: '100%', paddingBottom: '16px', borderBottom: '1px solid rgba(255, 255, 255, 0.08)', flexWrap: 'wrap', boxSizing: 'border-box' }}>
        <div style={{ position: 'relative', width: '90px', height: '90px' }}>
          <svg height="90" width="90" style={{ transform: 'rotate(-90deg)' }}>
            <circle
              stroke="rgba(255, 255, 255, 0.05)"
              fill="transparent"
              strokeWidth={stroke}
              r={normRadius}
              cx="45"
              cy="45"
            />
            <circle
              stroke="#fbbf24"
              fill="transparent"
              strokeWidth={stroke}
              strokeDasharray={circumference + ' ' + circumference}
              style={{ strokeDashoffset, transition: 'stroke-dashoffset 0.5s ease' }}
              r={normRadius}
              cx="45"
              cy="45"
              strokeLinecap="round"
            />
          </svg>
          <div style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: '90px',
            height: '90px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '1rem',
            fontWeight: '700',
            fontFamily: 'var(--font-display)',
            color: 'var(--text-primary)'
          }}>
            {pct}%
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>Overall Attendance</span>
          <strong style={{ fontSize: '1.1rem', color: pct >= 75 ? '#34d399' : '#f87171' }}>
            {pct >= 75 ? 'Good Standing (Eligible)' : 'Low Attendance (<75%)'}
          </strong>
          <span style={{ fontSize: '0.78rem', color: '#94a3b8' }}>
            Semester {user.semester} {user.division ? `(Div ${user.division})` : ''}
          </span>
        </div>
      </div>
    );
  };

  const renderTrendGraph = () => {
    if (!attendanceData || !attendanceData.trend || attendanceData.trend.length === 0) {
      return <div style={{ color: '#94a3b8', fontSize: '0.85rem' }}>No trend data available yet.</div>;
    }

    const points = attendanceData.trend;
    const width = 380;
    const height = 130;
    const paddingLeft = 20;
    const paddingRight = 20;
    const paddingTop = 22;
    const paddingBottom = 22;

    const availableWidth = width - paddingLeft - paddingRight;
    const availableHeight = height - paddingTop - paddingBottom;
    const N = points.length;

    // Calculate bar width & gap dynamically
    const rawBarWidth = availableWidth / N;
    const barGap = Math.max(3, Math.min(6, rawBarWidth * 0.2));
    const barWidth = Math.max(6, Math.min(22, (availableWidth - (N - 1) * barGap) / N));
    const totalGroupWidth = N * barWidth + (N - 1) * barGap;
    const startX = paddingLeft + (availableWidth - totalGroupWidth) / 2;

    return (
      <div className="student-trend-graph" style={{ display: 'flex', flexDirection: 'column', gap: '10px', flex: 1, minWidth: '0', width: '100%', boxSizing: 'border-box', overflow: 'hidden' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', color: '#475569', fontWeight: '600' }}>
          <span>Attendance Trend (Bar Chart)</span>
          <span>Lectures →</span>
        </div>
        <div style={{ position: 'relative', width: '100%', background: '#ffffff', border: '1px solid #e2e8f0', boxShadow: '0 2px 8px rgba(0, 0, 0, 0.04)', borderRadius: '12px', padding: '12px' }}>
          <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
            <defs>
              <linearGradient id="barGradGood" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#fbbf24" stopOpacity="0.9" />
                <stop offset="100%" stopColor="#f59e0b" stopOpacity="0.75" />
              </linearGradient>
              <linearGradient id="barGradLow" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#ef4444" stopOpacity="0.9" />
                <stop offset="100%" stopColor="#dc2626" stopOpacity="0.75" />
              </linearGradient>
            </defs>

            {/* Gridlines */}
            <line x1={paddingLeft} y1={paddingTop} x2={width - paddingRight} y2={paddingTop} stroke="#e2e8f0" strokeDasharray="3 3" />
            <line x1={paddingLeft} y1={paddingTop + availableHeight / 2} x2={width - paddingRight} y2={paddingTop + availableHeight / 2} stroke="#f1f5f9" strokeDasharray="3 3" />
            <line x1={paddingLeft} y1={height - paddingBottom} x2={width - paddingRight} y2={height - paddingBottom} stroke="#cbd5e1" strokeWidth="1.5" />

            {/* Bars */}
            {points.map((p, idx) => {
              const barHeight = Math.max(4, (p.percentage / 100) * availableHeight);
              const x = startX + idx * (barWidth + barGap);
              const y = height - paddingBottom - barHeight;
              const isEligible = p.percentage >= 75;

              return (
                <g key={idx}>
                  {/* Column Bar */}
                  <rect
                    x={x}
                    y={y}
                    width={barWidth}
                    height={barHeight}
                    rx={Math.min(4, barWidth / 2)}
                    fill={isEligible ? "url(#barGradGood)" : "url(#barGradLow)"}
                  >
                    <title>{`${p.label || `Lecture ${idx + 1}`}: ${p.percentage}%`}</title>
                  </rect>

                  {/* Top percentage text for last item or max/highlighted bars */}
                  {(idx === N - 1 || N <= 12) && (
                    <text
                      x={x + barWidth / 2}
                      y={Math.max(10, y - 4)}
                      textAnchor="middle"
                      fill="#0f172a"
                      fontSize={N > 15 ? "7.5" : "9"}
                      fontWeight="bold"
                    >
                      {p.percentage}%
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      </div>
    );
  };

  // Format DOB into DD-Mon-YYYY when parseable, otherwise '-'
  const formatIdCardDob = (rawDob) => {
    if (!rawDob || String(rawDob).trim() === '') return '-';
    const str = String(rawDob).trim();
    const parsed = new Date(str);
    if (!isNaN(parsed.getTime()) && /^\d{4}-\d{2}-\d{2}/.test(str)) {
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const day = String(parsed.getDate()).padStart(2, '0');
      return `${day}-${months[parsed.getMonth()]}-${parsed.getFullYear()}`;
    }
    return str;
  };

  // Student Digital Pass with UIDAI-style Sliding Cover & Front/Back Flip
  const renderStudentIdCard = () => {
    const rawEnroll = String(user?.enrollment_no || '').trim();
    const visibleEnroll = rawEnroll
      ? (rawEnroll.length > 5 ? `${rawEnroll.slice(0, 5)} ${rawEnroll.slice(5)}` : rawEnroll)
      : '-';
    const maskedEnroll = rawEnroll
      ? (rawEnroll.length > 5
        ? `${rawEnroll.slice(0, 5)} ${rawEnroll.slice(5).replace(/./g, 'X')}`
        : rawEnroll)
      : 'XXXXX XXXXX';

    const rawName = String(
      user?.full_name ||
      [user?.first_name, user?.middle_name, user?.father_name, user?.last_name, user?.surname].filter(Boolean).join(' ') ||
      user?.name ||
      ''
    ).trim();
    const englishName = rawName.replace(/[^\x20-\x7E]/g, '').trim() || rawName || 'Student';
    const displayRollNo = user?.roll_no !== undefined && user?.roll_no !== null && String(user.roll_no).trim() !== ''
      ? String(user.roll_no).trim()
      : '-';
    const displaySemester = user?.semester !== undefined && user?.semester !== null && String(user.semester).trim() !== ''
      ? String(user.semester).trim()
      : '-';
    const displayDivision = user?.division !== undefined && user?.division !== null && String(user.division).trim() !== ''
      ? String(user.division).trim()
      : '-';
    const rawDeptCourse = String(user?.department_short_name || user?.department || user?.course || '').trim();
    const normalizedCourseKey = String(user?.course || user?.department || rawDeptCourse).trim().toLowerCase();
    const matchedDeptRow = departmentsCatalog.find(d => {
      const dName = String(d?.name || '').trim().toLowerCase();
      const dCode = String(d?.code || '').trim().toLowerCase();
      const dShort = String(d?.short_name || d?.shortName || '').trim().toLowerCase();
      return (
        normalizedCourseKey &&
        (dName === normalizedCourseKey || dCode === normalizedCourseKey || dShort === normalizedCourseKey)
      );
    });
    const resolvedCatalogShortName = String(matchedDeptRow?.short_name || matchedDeptRow?.shortName || '').trim();
    const displayDepartment = resolvedCatalogShortName || rawDeptCourse || '-';
    const displayDob = formatIdCardDob(user?.dob || user?.date_of_birth || user?.dateOfBirth);
    const rawGender = String(user?.gender || user?.sex || '').trim();
    const displayGender = rawGender ? rawGender.toUpperCase() : '-';
    const rawMobile = user?.mobile || user?.phone || user?.mobile_no || '';
    const displayMobile = String(rawMobile).trim() || '-';
    const rawAddress = String(user?.address || user?.permanent_address || user?.residence_address || '').trim();
    const englishAddress = rawAddress.replace(/[^\x20-\x7E]/g, '').trim() || '-';
    const hasPhoto = Boolean(studentPhotoUrl && !idPhotoError);

    const cardSurfaceStyle = {
      position: 'absolute',
      inset: 0,
      width: '100%',
      height: '100%',
      borderRadius: '18px',
      overflow: 'hidden',
      background: 'linear-gradient(180deg, #ffffff 0%, #f4f8ff 52%, #e6f0ff 100%)',
      border: '1.5px solid rgba(30, 64, 175, 0.18)',
      boxShadow: '0 14px 36px rgba(15, 53, 118, 0.14), 0 2px 8px rgba(59, 130, 246, 0.1)',
      backfaceVisibility: 'hidden',
      WebkitBackfaceVisibility: 'hidden',
      display: 'flex',
      flexDirection: 'column',
      userSelect: 'none',
      fontFamily: "'Inter', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif"
    };

    const renderCardHeaderAndBg = (interactive = true) => (
      <>
        {/* Faint Watermark Seal in Lower Right */}
        <div
          style={{
            position: 'absolute',
            right: '-18px',
            bottom: '64px',
            width: '130px',
            height: '130px',
            borderRadius: '50%',
            border: '3px solid rgba(15, 53, 118, 0.06)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: 'none',
            zIndex: 0
          }}
        >
          <GraduationCap size={72} color="rgba(15, 53, 118, 0.06)" strokeWidth={1.5} />
        </div>

        {/* Top Header Band: Enrollment Number + Hide/Show Eye Button */}
        <div
          style={{
            position: 'relative',
            zIndex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '4px 16px 3px 16px',
            background: 'linear-gradient(135deg, #dbeafe 0%, #eff6ff 55%, #ffffff 100%)',
            flexShrink: 0
          }}
        >
          <span
            style={{
              fontFamily: "ui-monospace, 'SFMono-Regular', Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace",
              fontSize: '0.96rem',
              fontWeight: '800',
              letterSpacing: '0.07em',
              lineHeight: '1.1',
              color: '#0f3576',
              whiteSpace: 'nowrap'
            }}
          >
            {hideEnrollment ? maskedEnroll : visibleEnroll}
          </span>

          {interactive ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setHideEnrollment(prev => !prev);
              }}
              aria-label={hideEnrollment ? 'Show Enrollment Number' : 'Hide Enrollment Number'}
              title={hideEnrollment ? 'Show Enrollment Number' : 'Hide Enrollment Number'}
              style={{
                background: 'transparent',
                border: 'none',
                boxShadow: 'none',
                outline: 'none',
                width: '26px',
                height: '22px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#0f3576',
                cursor: 'pointer',
                transition: 'opacity 0.2s ease',
                padding: 0
              }}
            >
              {hideEnrollment ? <EyeOff size={17} strokeWidth={2.2} /> : <Eye size={17} strokeWidth={2.2} />}
            </button>
          ) : (
            <div
              style={{
                width: '26px',
                height: '22px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#0f3576'
              }}
            >
              {hideEnrollment ? <EyeOff size={17} strokeWidth={2.2} /> : <Eye size={17} strokeWidth={2.2} />}
            </div>
          )}
        </div>

        {/* Metallic Blue-Silver-Blue-Silver-Blue-Silver-Blue Ribbon: Approved by LJCCA */}
        <div
          style={{
            position: 'relative',
            zIndex: 1,
            width: '100%',
            height: '21px',
            flexShrink: 0,
            background: 'linear-gradient(90deg, #60a5fa 0%, #e2e8f0 16%, #3b82f6 33%, #f8fafc 50%, #60a5fa 67%, #cbd5e1 84%, #3b82f6 100%)',
            borderTop: '1px solid rgba(255, 255, 255, 0.65)',
            borderBottom: '1px solid rgba(30, 58, 138, 0.22)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-start',
            padding: '0 16px',
            boxSizing: 'border-box'
          }}
        >
          <span
            style={{
              fontSize: '0.64rem',
              fontWeight: '800',
              letterSpacing: '0.13em',
              color: '#0a2540',
              textShadow: '0 1px 0 rgba(255, 255, 255, 0.75)'
            }}
          >
            Approved by LJCCA
          </span>
        </div>
      </>
    );

    const renderBottomSeal = () => (
      <div
        style={{
          width: '100%',
          display: 'flex',
          justifyContent: 'flex-end',
          alignItems: 'flex-end',
          marginTop: 'auto',
          paddingTop: '6px'
        }}
      >
        {/* Bottom-Right: College Crest Logo + LJCCA */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px' }}>
          <img
            src="/ljcca-logo.png"
            alt="LJCCA Logo"
            style={{
              width: '34px',
              height: '34px',
              objectFit: 'contain',
              display: 'block'
            }}
          />
          <span
            style={{
              fontSize: '0.68rem',
              fontWeight: '800',
              letterSpacing: '0.05em',
              lineHeight: '1.1',
              color: '#0f3576'
            }}
          >
            LJCCA
          </span>
        </div>
      </div>
    );

    const renderFrontCardBody = (interactive = true, gradId = 'studentIdBgGrad') => (
      <>
        {renderCardHeaderAndBg(interactive)}

        <div
          style={{
            position: 'relative',
            zIndex: 1,
            flex: 1,
            padding: '12px 14px 12px 14px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            textAlign: 'center',
            minHeight: 0
          }}
        >
          {/* Student Profile Photo / Default User Avatar */}
          <div
            style={{
              width: '88px',
              height: '104px',
              borderRadius: '10px',
              border: '2.5px solid #ffffff',
              boxShadow: '0 6px 18px rgba(0, 51, 102, 0.16)',
              overflow: 'hidden',
              background: 'linear-gradient(180deg, #dbeafe 0%, #93c5fd 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0
            }}
          >
            {hasPhoto ? (
              <img
                src={studentPhotoUrl}
                alt={englishName}
                crossOrigin="anonymous"
                onError={() => setIdPhotoError(true)}
                style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
              />
            ) : (
              <svg
                viewBox="0 0 120 140"
                style={{ width: '100%', height: '100%', display: 'block' }}
                aria-label="Default Student Avatar"
              >
                <defs>
                  <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#dbeafe" />
                    <stop offset="100%" stopColor="#93c5fd" />
                  </linearGradient>
                </defs>
                <rect width="120" height="140" fill={`url(#${gradId})`} />
                <circle cx="60" cy="48" r="24" fill="#0f3576" opacity="0.88" />
                <path
                  d="M 16,140 C 16,104 34,86 60,86 C 86,86 104,104 104,140 Z"
                  fill="#0f3576"
                  opacity="0.88"
                />
              </svg>
            )}
          </div>

          {/* Full Student Name (Never Truncated) */}
          <h2
            className="student-id-card-fullname"
            style={{
              margin: '10px 0 0 0',
              width: '100%',
              fontFamily: "'Outfit', 'Inter', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif",
              fontSize: englishName.length > 26 ? '0.88rem' : englishName.length > 18 ? '0.95rem' : '1.02rem',
              fontWeight: '800',
              color: '#0f172a',
              letterSpacing: '0.01em',
              lineHeight: '1.24',
              whiteSpace: 'normal',
              overflowWrap: 'break-word',
              wordBreak: 'break-word'
            }}
          >
            {englishName}
          </h2>

          {/* Roll No, Semester, Division & Department (Left-Aligned, matching back card text style) */}
          <div
            style={{
              marginTop: '8px',
              width: '100%',
              padding: '0 8px',
              boxSizing: 'border-box',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-start',
              textAlign: 'left',
              gap: '3.5px',
              fontSize: '0.82rem',
              fontWeight: '600',
              color: '#1e293b',
              lineHeight: '1.35',
              wordBreak: 'break-word'
            }}
          >
            <div>
              <strong style={{ fontWeight: '700', color: '#0f172a' }}>Roll No : </strong>
              <span>{displayRollNo}</span>
            </div>
            <div>
              <strong style={{ fontWeight: '700', color: '#0f172a' }}>Semester : </strong>
              <span>{displaySemester}</span>
            </div>
            <div>
              <strong style={{ fontWeight: '700', color: '#0f172a' }}>Division : </strong>
              <span>{displayDivision}</span>
            </div>
            <div>
              <strong style={{ fontWeight: '700', color: '#0f172a' }}>Department : </strong>
              <span>{displayDepartment}</span>
            </div>
          </div>

          {renderBottomSeal()}
        </div>
      </>
    );

    const renderBackCardBody = (interactive = true) => (
      <>
        {renderCardHeaderAndBg(interactive)}

        <div
          style={{
            position: 'relative',
            zIndex: 1,
            flex: 1,
            padding: '18px 18px 14px 18px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-start',
            textAlign: 'left',
            minHeight: 0
          }}
        >
          <div
            style={{
              width: '100%',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
              fontSize: '0.84rem',
              color: '#1e293b',
              lineHeight: '1.45',
              fontWeight: '600',
              wordBreak: 'break-word'
            }}
          >
            <div>
              <strong style={{ fontWeight: '700', color: '#0f172a' }}>Gender : </strong>
              <span>{displayGender}</span>
            </div>
            <div>
              <strong style={{ fontWeight: '700', color: '#0f172a' }}>DOB : </strong>
              <span>{displayDob}</span>
            </div>
            <div>
              <strong style={{ fontWeight: '700', color: '#0f172a' }}>Mobile Number : </strong>
              <span>{displayMobile}</span>
            </div>
            <div>
              <strong style={{ fontWeight: '700', color: '#0f172a' }}>Address : </strong>
              <span style={{ fontWeight: '500' }}>{englishAddress}</span>
            </div>
          </div>

          {renderBottomSeal()}
        </div>
      </>
    );

    const isDeviceLocked = Boolean(user?.device_id && String(user.device_id).trim() !== '');

    const buildStudentIdCardPdf = async () => {
      if (!frontCardExportRef.current || !backCardExportRef.current) {
        throw new Error('Digital Pass preview not ready');
      }
      if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
        await document.fonts.ready.catch(() => { });
      }
      const makeCaptureOpts = () => ({
        scale: 3,
        width: 266,
        height: 382,
        windowWidth: 1280,
        windowHeight: 800,
        scrollX: 0,
        scrollY: 0,
        backgroundColor: null,
        useCORS: true,
        logging: false,
        onclone: (clonedDoc) => {
          if (clonedDoc.documentElement) {
            clonedDoc.documentElement.style.fontSize = '16px';
          }
          if (clonedDoc.body) {
            clonedDoc.body.style.fontFamily = "'Inter', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif";
          }
          const staging = clonedDoc.querySelector('.student-id-pdf-export-staging');
          if (staging) {
            staging.style.position = 'fixed';
            staging.style.left = '0px';
            staging.style.top = '0px';
            staging.style.transform = 'none';
            staging.style.width = '552px';
            staging.style.minWidth = '552px';
            staging.style.maxWidth = 'none';
            staging.style.height = '382px';
            staging.style.maxHeight = 'none';
            staging.style.padding = '0px';
            staging.style.margin = '0px';
            staging.style.overflow = 'visible';
            staging.style.zIndex = '999999';
          }
        }
      });
      const frontCanvas = await html2canvas(frontCardExportRef.current, makeCaptureOpts());
      const backCanvas = await html2canvas(backCardExportRef.current, makeCaptureOpts());
      const frontImg = frontCanvas.toDataURL('image/png');
      const backImg = backCanvas.toDataURL('image/png');

      // 2-page PDF preserving exact portrait Front and Back Digital Pass pages
      const pageW = 92;
      const pageH = 128;
      const cardW = 74;
      const cardH = (382 / 266) * cardW;
      const offsetX = (pageW - cardW) / 2;
      const offsetY = (pageH - cardH) / 2;

      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: [pageW, pageH] });
      doc.setFillColor(255, 255, 255);
      doc.rect(0, 0, pageW, pageH, 'F');
      doc.addImage(frontImg, 'PNG', offsetX, offsetY, cardW, cardH);

      doc.addPage([pageW, pageH], 'portrait');
      doc.setFillColor(255, 255, 255);
      doc.rect(0, 0, pageW, pageH, 'F');
      doc.addImage(backImg, 'PNG', offsetX, offsetY, cardW, cardH);

      return doc;
    };

    const handleDownloadIdCardPdf = async () => {
      if (idActionLoading) return;
      setIdActionLoading('download');
      try {
        const doc = await buildStudentIdCardPdf();
        const fileName = `Digital_Pass_${rawEnroll || 'Student'}.pdf`;
        doc.save(fileName);
        if (typeof showToast === 'function') showToast('Digital Pass PDF downloaded!', 'success');
      } catch (err) {
        console.error('Error generating Digital Pass PDF:', err);
        if (typeof showToast === 'function') showToast('Could not generate Digital Pass PDF. Please try again.', 'error');
      } finally {
        setIdActionLoading(null);
      }
    };

    const handleShareIdCard = async () => {
      if (idActionLoading) return;
      setIdActionLoading('share');
      try {
        const fileName = `Digital_Pass_${rawEnroll || 'Student'}.pdf`;
        const shareSummary = `Student Digital Pass - LJCCA\nName: ${englishName}\nEnrollment No: ${visibleEnroll}\nRoll No: ${displayRollNo} | Sem: ${displaySemester} | Div: ${displayDivision} | Dept: ${displayDepartment}`;

        if (typeof navigator !== 'undefined' && navigator.share) {
          try {
            const doc = await buildStudentIdCardPdf();
            const pdfBlob = doc.output('blob');
            const pdfFile = new File([pdfBlob], fileName, { type: 'application/pdf' });
            if (navigator.canShare && navigator.canShare({ files: [pdfFile] })) {
              suppressBlurUntilRef.current = Date.now() + 60000;
              await navigator.share({
                title: `${englishName} - Digital Pass`,
                text: shareSummary,
                files: [pdfFile]
              });
              return;
            }
          } catch (fileShareErr) {
            if (fileShareErr?.name === 'AbortError') return;
          }

          suppressBlurUntilRef.current = Date.now() + 60000;
          await navigator.share({
            title: `${englishName} - Digital Pass`,
            text: shareSummary
          });
          return;
        }

        // Desktop fallback when Web Share API is unavailable: copy summary + download PDF for quick sharing
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(shareSummary).catch(() => { });
        }
        const doc = await buildStudentIdCardPdf();
        doc.save(fileName);
        if (typeof showToast === 'function') {
          showToast('Digital Pass PDF downloaded & details copied to share!', 'success');
        }
      } catch (err) {
        if (err?.name === 'AbortError') return;
        console.error('Error sharing Digital Pass:', err);
        if (typeof showToast === 'function') showToast('Unable to share Digital Pass right now.', 'error');
      } finally {
        suppressBlurUntilRef.current = 0;
        setIdActionLoading(null);
      }
    };

    const handleToggleCardCover = () => {
      if (isCardRevealed) {
        setIsCardRevealed(false);
        setCardFlipStep(0);
      } else {
        setIsCardRevealed(true);
      }
    };

    const handleRotateLeft = (e) => {
      e.stopPropagation();
      setCardFlipStep(prev => prev - 1);
    };

    const handleRotateRight = (e) => {
      e.stopPropagation();
      setCardFlipStep(prev => prev + 1);
    };

    return (
      <>
        {/* Hidden Flat Non-Rotated Clones for Exact Front & Back PDF Export (kept outside scaled home stage) */}
        <div
          className="student-id-pdf-export-staging"
          aria-hidden="true"
          style={{
            position: 'fixed',
            left: '-10000px',
            top: 0,
            width: '552px',
            minWidth: '552px',
            height: '382px',
            transform: 'none',
            pointerEvents: 'none',
            zIndex: -1,
            display: 'flex',
            gap: '20px'
          }}
        >
          <div
            ref={frontCardExportRef}
            style={{ width: '266px', minWidth: '266px', height: '382px', position: 'relative', flexShrink: 0 }}
          >
            <div style={{ ...cardSurfaceStyle, boxShadow: 'none' }}>
              {renderFrontCardBody(false, 'studentIdBgGradExport')}
            </div>
          </div>
          <div
            ref={backCardExportRef}
            style={{ width: '266px', minWidth: '266px', height: '382px', position: 'relative', flexShrink: 0 }}
          >
            <div style={{ ...cardSurfaceStyle, boxShadow: 'none' }}>
              {renderBackCardBody(false)}
            </div>
          </div>
        </div>

        <div
          className="student-id-home-stage"
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: isMobile ? 'flex-start' : 'center',
            alignItems: 'center',
            gap: isMobile ? '18px' : '14px',
            padding: isMobile ? '4px 0 92px 0' : '0',
            width: '100%',
            overflow: 'visible'
          }}
        >

        <div
          style={{
            position: 'relative',
            width: '100%',
            maxWidth: '376px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '0 36px',
            boxSizing: 'border-box'
          }}
        >
          {/* Left < Button (Always rotates card to the left) */}
          <button
            type="button"
            onClick={handleRotateLeft}
            aria-label="Rotate card left"
            title="Rotate Left"
            style={{
              position: 'absolute',
              left: '2px',
              top: '50%',
              transform: isCardRevealed ? 'translateY(-50%) scale(1)' : 'translateY(-50%) scale(0.8)',
              opacity: isCardRevealed ? 1 : 0,
              pointerEvents: isCardRevealed ? 'auto' : 'none',
              width: '32px',
              height: '32px',
              borderRadius: '50%',
              background: 'rgba(255, 255, 255, 0.94)',
              border: '1px solid rgba(15, 53, 118, 0.18)',
              boxShadow: '0 4px 14px rgba(15, 53, 118, 0.16)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#0f3576',
              cursor: 'pointer',
              zIndex: 20,
              padding: 0,
              transition: 'all 0.25s ease'
            }}
          >
            <ChevronLeft size={18} strokeWidth={2.4} />
          </button>

          {/* Portrait Card + Realistic 2-Layer Sleeve Cover Container */}
          <div
            className="student-id-card-box"
            onClick={handleToggleCardCover}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                handleToggleCardCover();
              }
            }}
            aria-label={isCardRevealed ? 'Tap to cover Student Digital Pass' : 'Tap to reveal Student Digital Pass'}
            style={{
              position: 'relative',
              width: '100%',
              maxWidth: '266px',
              height: '382px',
              cursor: 'pointer',
              perspective: '1200px',
              WebkitTapHighlightColor: 'transparent'
            }}
          >
            {/* Realistic Sleeve Back Layer (Taller & Wider Behind Card with Rounded Top Shoulders) */}
            <div
              aria-hidden="true"
              style={{
                position: 'absolute',
                top: '23px',
                left: '-6px',
                right: '-6px',
                bottom: '-10px',
                zIndex: 1,
                borderRadius: '11px 11px 22px 22px',
                background: 'linear-gradient(180deg, #e7eef8 0%, #dce6f4 52%, #d1deef 100%)',
                border: '1.2px solid rgba(100, 116, 139, 0.38)',
                boxShadow: '0 10px 26px rgba(15, 53, 118, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.85)',
                pointerEvents: 'none',
                transform: isCardRevealed ? 'translateY(430px)' : 'translateY(0px)',
                opacity: isCardRevealed ? 0 : 1,
                transition: isCardRevealed
                  ? 'transform 0.62s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.32s ease 0.22s'
                  : 'transform 0.58s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.22s ease'
              }}
            />

            {/* 3D Flippable Card Inner (Front & Back with Continuous Left/Right Rotation) */}
            <div
              style={{
                position: 'relative',
                zIndex: 4,
                width: '100%',
                height: '100%',
                transformStyle: 'preserve-3d',
                transition: 'transform 0.58s cubic-bezier(0.22, 1, 0.36, 1)',
                transform: isCardRevealed ? `rotateY(${cardFlipStep * 180}deg)` : 'rotateY(0deg)'
              }}
            >
              {/* FRONT SIDE */}
              <div
                style={{
                  ...cardSurfaceStyle,
                  pointerEvents: cardSide === 'front' ? 'auto' : 'none'
                }}
              >
                {renderFrontCardBody(true, 'studentIdBgGrad')}
              </div>

              {/* BACK SIDE (Gender, DOB, Mobile Number, Address) */}
              <div
                style={{
                  ...cardSurfaceStyle,
                  transform: 'rotateY(180deg)',
                  pointerEvents: cardSide === 'back' ? 'auto' : 'none'
                }}
              >
                {renderBackCardBody(true)}
              </div>
            </div>

            {/* Realistic Front Sleeve Pocket (Wider Than Card, Stepped Shoulder Top Lip, Thumb Notch & External Stitch) */}
            <div
              style={{
                position: 'absolute',
                top: '50px',
                left: '-10px',
                right: '-10px',
                bottom: '-10px',
                zIndex: 12,
                pointerEvents: isCardRevealed ? 'none' : 'auto',
                transform: isCardRevealed ? 'translateY(430px)' : 'translateY(0px)',
                opacity: isCardRevealed ? 0 : 1,
                transition: isCardRevealed
                  ? 'transform 0.62s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.32s ease 0.22s'
                  : 'transform 0.58s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.22s ease',
                filter: 'drop-shadow(0 8px 18px rgba(15, 53, 118, 0.16))'
              }}
            >
              {/* Front Pouch SVG with Smooth Stepped Shoulder Top Border & Thumb-Notch */}
              <svg
                viewBox="0 0 286 342"
                preserveAspectRatio="none"
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  display: 'block'
                }}
              >
                <defs>
                  <linearGradient id="idCoverBgGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#ffffff" />
                    <stop offset="55%" stopColor="#f2f6ff" />
                    <stop offset="100%" stopColor="#e4edfc" />
                  </linearGradient>
                  <clipPath id="idCoverClip">
                    <path d="M 0,8 Q 0,5 3,5 L 8,5 C 12,5 14,0 18,0 L 116,0 C 125,0 130,16 143,16 C 156,16 161,0 170,0 L 268,0 C 272,0 274,5 278,5 L 283,5 Q 286,5 286,8 L 286,324 Q 286,342 268,342 L 18,342 Q 0,342 0,324 Z" />
                  </clipPath>
                </defs>

                <g clipPath="url(#idCoverClip)">
                  {/* Smooth Pouch Cardstock Base */}
                  <rect width="286" height="342" fill="url(#idCoverBgGrad)" />
                  {/* Subtle Lower Corner Geometric Rosette Accent */}
                  <g stroke="rgba(255, 255, 255, 0.72)" strokeWidth="1.2" fill="none">
                    <circle cx="28" cy="334" r="24" />
                    <circle cx="28" cy="334" r="15" />
                    <circle cx="258" cy="334" r="24" />
                    <circle cx="258" cy="334" r="15" />
                  </g>
                  {/* Top Lip Edge Bevel Highlight */}
                  <path
                    d="M 1,6.5 L 8,6.5 C 12,6.5 14,1.5 18,1.5 L 116,1.5 C 125,1.5 130,17.5 143,17.5 C 156,17.5 161,1.5 170,1.5 L 268,1.5 C 272,1.5 274,6.5 278,6.5 L 285,6.5"
                    fill="none"
                    stroke="rgba(255, 255, 255, 0.9)"
                    strokeWidth="1.2"
                  />
                </g>

                {/* Crisp Pouch Outer Border Matching Red-Marked Top Contour */}
                <path
                  d="M 0.75,8.25 Q 0.75,5.75 3.25,5.75 L 8,5.75 C 12,5.75 14,0.75 18,0.75 L 116,0.75 C 125,0.75 130,16.5 143,16.5 C 156,16.5 161,0.75 170,0.75 L 268,0.75 C 272,0.75 274,5.75 278,5.75 L 282.75,5.75 Q 285.25,5.75 285.25,8.25 L 285.25,324 Q 285.25,341.25 268,341.25 L 18,341.25 Q 0.75,341.25 0.75,324 Z"
                  fill="none"
                  stroke="rgba(100, 116, 139, 0.36)"
                  strokeWidth="1.3"
                />

                {/* Real Stitched Dashed Line Outside the Inner Card Border */}
                <path
                  d="M 5.2,9.5 L 5.2,324 Q 5.2,336 18,336 L 268,336 Q 280.8,336 280.8,324 L 280.8,9.5"
                  fill="none"
                  stroke="rgba(71, 85, 105, 0.42)"
                  strokeWidth="1.25"
                  strokeDasharray="4.5 4"
                  strokeLinecap="round"
                />
              </svg>

              {/* Cover Instruction Text + Centered LJCCA Crest + Bottom-Right EduMark Seal */}
              <div
                style={{
                  position: 'relative',
                  zIndex: 2,
                  width: '100%',
                  height: '100%',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'flex-start',
                  paddingTop: '36px',
                  boxSizing: 'border-box'
                }}
              >
                <p
                  style={{
                    margin: 0,
                    fontSize: '0.88rem',
                    fontWeight: '600',
                    color: '#334155',
                    textAlign: 'center',
                    lineHeight: '1.45',
                    padding: '0 22px'
                  }}
                >
                  Tap to reveal your Student
                  <br />
                  Digital Pass
                </p>

                {/* Center Soft LJCCA Watermark Crest */}
                <img
                  src="/ljcca-logo.png"
                  alt=""
                  aria-hidden="true"
                  style={{
                    marginTop: '24px',
                    width: '146px',
                    height: '146px',
                    objectFit: 'contain',
                    opacity: 0.34,
                    filter: 'saturate(0.85) brightness(1.06)',
                    pointerEvents: 'none',
                    userSelect: 'none'
                  }}
                />

                {/* Bottom-Right Soft EduMark Emblem */}
                <div
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    right: '20px',
                    bottom: '18px',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: '3px',
                    opacity: 0.42,
                    pointerEvents: 'none',
                    userSelect: 'none'
                  }}
                >
                  <div
                    style={{
                      width: '32px',
                      height: '32px',
                      borderRadius: '9px',
                      background: 'linear-gradient(135deg, #fbbf24 0%, #f59e0b 100%)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                  >
                    <GraduationCap size={19} color="#001b3d" strokeWidth={2.3} />
                  </div>
                  <span
                    style={{
                      fontSize: '0.68rem',
                      fontWeight: '800',
                      letterSpacing: '0.02em',
                      lineHeight: '1.1',
                      color: '#003366'
                    }}
                  >
                    Edu<span style={{ color: '#d97706' }}>Mark</span>
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Right > Button (Always rotates card to the right) */}
          <button
            type="button"
            onClick={handleRotateRight}
            aria-label="Rotate card right"
            title="Rotate Right"
            style={{
              position: 'absolute',
              right: '2px',
              top: '50%',
              transform: isCardRevealed ? 'translateY(-50%) scale(1)' : 'translateY(-50%) scale(0.8)',
              opacity: isCardRevealed ? 1 : 0,
              pointerEvents: isCardRevealed ? 'auto' : 'none',
              width: '32px',
              height: '32px',
              borderRadius: '50%',
              background: 'rgba(255, 255, 255, 0.94)',
              border: '1px solid rgba(15, 53, 118, 0.18)',
              boxShadow: '0 4px 14px rgba(15, 53, 118, 0.16)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#0f3576',
              cursor: 'pointer',
              zIndex: 20,
              padding: 0,
              transition: 'all 0.25s ease'
            }}
          >
            <ChevronRight size={18} strokeWidth={2.4} />
          </button>
        </div>

        {/* Bottom Quick Action Bar: Share Digital Pass, Download Digital Pass (PDF), Device Lock Status (Read-only) */}
        <div
          className="student-id-actions-strip"
          style={{
            width: '100%',
            maxWidth: '300px',
            display: 'grid',
            gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
            gap: '12px',
            alignItems: 'start',
            justifyItems: 'center',
            marginTop: '4px'
          }}
        >
          {/* 1. Share Digital Pass */}
          <button
            type="button"
            onClick={handleShareIdCard}
            disabled={idActionLoading !== null}
            aria-label="Share Digital Pass"
            style={{
              background: 'transparent',
              border: 'none',
              padding: '2px 4px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '6px',
              cursor: idActionLoading ? 'wait' : 'pointer',
              opacity: idActionLoading === 'share' ? 0.65 : 1
            }}
          >
            <span
              style={{
                width: '46px',
                height: '46px',
                borderRadius: '14px',
                background: 'linear-gradient(180deg, #f8fbff 0%, #eaf2ff 100%)',
                border: '1px solid rgba(15, 53, 118, 0.14)',
                boxShadow: '0 4px 12px rgba(15, 53, 118, 0.08)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#0f3576'
              }}
            >
              <Share2 size={20} strokeWidth={2.1} />
            </span>
            <span
              style={{
                fontSize: '0.74rem',
                fontWeight: '600',
                color: '#1e293b',
                lineHeight: '1.25',
                textAlign: 'center'
              }}
            >
              Share
              <br />
              Digital Pass
            </span>
          </button>

          {/* 2. Download Digital Pass (Exact Front + Back PDF) */}
          <button
            type="button"
            onClick={handleDownloadIdCardPdf}
            disabled={idActionLoading !== null}
            aria-label="Download Digital Pass PDF"
            style={{
              background: 'transparent',
              border: 'none',
              padding: '2px 4px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '6px',
              cursor: idActionLoading ? 'wait' : 'pointer',
              opacity: idActionLoading === 'download' ? 0.65 : 1
            }}
          >
            <span
              style={{
                width: '46px',
                height: '46px',
                borderRadius: '14px',
                background: 'linear-gradient(180deg, #f8fbff 0%, #eaf2ff 100%)',
                border: '1px solid rgba(15, 53, 118, 0.14)',
                boxShadow: '0 4px 12px rgba(15, 53, 118, 0.08)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#0f3576'
              }}
            >
              <Download size={20} strokeWidth={2.1} />
            </span>
            <span
              style={{
                fontSize: '0.74rem',
                fontWeight: '600',
                color: '#1e293b',
                lineHeight: '1.25',
                textAlign: 'center'
              }}
            >
              Download
              <br />
              Digital Pass
            </span>
          </button>

          {/* 3. Device Lock Status Indicator (Non-interactive / Read-only) */}
          <div
            aria-label={isDeviceLocked ? 'Device Locked' : 'Device Unlocked'}
            style={{
              padding: '2px 4px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '6px',
              cursor: 'default',
              userSelect: 'none'
            }}
          >
            <span
              style={{
                position: 'relative',
                width: '46px',
                height: '46px',
                borderRadius: '50%',
                background: 'linear-gradient(180deg, #f8fbff 0%, #eaf2ff 100%)',
                border: '1px solid rgba(15, 53, 118, 0.14)',
                boxShadow: '0 4px 12px rgba(15, 53, 118, 0.08)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#3b82f6'
              }}
            >
              <Fingerprint size={23} strokeWidth={1.85} opacity={0.78} />
              <span
                style={{
                  position: 'absolute',
                  right: '4px',
                  bottom: '4px',
                  width: '17px',
                  height: '17px',
                  borderRadius: '50%',
                  background: isDeviceLocked ? '#16a34a' : '#dc2626',
                  border: '1.5px solid #ffffff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  boxShadow: '0 1px 4px rgba(0, 0, 0, 0.2)'
                }}
              >
                {isDeviceLocked ? (
                  <Lock size={9} color="#ffffff" strokeWidth={2.6} />
                ) : (
                  <Unlock size={9} color="#ffffff" strokeWidth={2.6} />
                )}
              </span>
            </span>
            <span
              style={{
                fontSize: '0.74rem',
                fontWeight: '600',
                color: '#1e293b',
                lineHeight: '1.25',
                textAlign: 'center'
              }}
            >
              Device
              <br />
              <span style={{ color: isDeviceLocked ? '#15803d' : '#dc2626', fontWeight: '700' }}>
                {isDeviceLocked ? 'Locked' : 'Unlocked'}
              </span>
            </span>
          </div>
        </div>
      </div>
      </>
    );
  };

  // Reusable QR Scanner & GPS Component Block
  const renderScannerAndGpsBlock = () => (
    <div className="glass-panel" style={{ padding: '24px', width: '100%', boxSizing: 'border-box' }}>
      <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.15rem', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '16px', display: 'flex', alignItems: 'center', gap: '8px' }}>
        {sessionStatus.unlocked && sessionStatus.type === 'OTP'
          ? <KeyRound size={20} color="#fbbf24" />
          : <QrCode size={20} color="#fbbf24" />}
        {sessionStatus.unlocked && sessionStatus.type === 'OTP'
          ? 'Submit Live OTP Attendance'
          : 'Submit Live QR Attendance'}
      </h2>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
        {message.text && (
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            padding: '12px 16px',
            borderRadius: '8px',
            fontSize: '0.9rem',
            fontWeight: '500',
            background: message.type === 'success' ? 'rgba(16, 185, 129, 0.15)' : 'rgba(239, 68, 68, 0.15)',
            border: message.type === 'success' ? '1px solid rgba(16, 185, 129, 0.3)' : '1px solid rgba(239, 68, 68, 0.3)',
            color: message.type === 'success' ? '#34d399' : '#f87171'
          }}>
            {message.type === 'success' ? <CheckCircle2 size={18} /> : <XCircle size={18} />}
            <span>{message.text}</span>
          </div>
        )}

        {/* Live Session Status Banner & QR Scanner / OTP Input */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
            <label style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', fontWeight: '600' }}>
              {sessionStatus.unlocked && sessionStatus.type === 'OTP' ? 'Live OTP Attendance' : 'Camera QR Attendance'}
            </label>
            {sessionStatus.loading ? (
              <span style={{ color: '#94a3b8', fontSize: '0.78rem', fontWeight: '600', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                ⏳ Checking Session...
              </span>
            ) : sessionStatus.unlocked ? (
              <span style={{ color: '#34d399', fontSize: '0.78rem', fontWeight: '700', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                🟢 {sessionStatus.type === 'OTP' ? 'OTP Live' : 'Session Live'} ({sessionStatus.secondsLeft ? `${sessionStatus.secondsLeft}s left` : 'Active'})
              </span>
            ) : (
              <span style={{ color: '#ef4444', fontSize: '0.78rem', fontWeight: '700', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                🔒 Locked
              </span>
            )}
          </div>

          {sessionStatus.unlocked ? (
            <div style={{
              padding: '12px 14px',
              borderRadius: '10px',
              background: 'rgba(52, 211, 153, 0.12)',
              border: '1px solid rgba(52, 211, 153, 0.35)',
              color: '#34d399',
              fontSize: '0.85rem',
              display: 'flex',
              alignItems: 'center',
              gap: '10px'
            }}>
              <CheckCircle2 size={20} style={{ flexShrink: 0 }} />
              <span>
                <strong>{sessionStatus.type === 'OTP' ? 'Live OTP Session Active!' : 'Live Attendance Active!'}</strong> {sessionStatus.subject ? `📚 ${sessionStatus.subject} • ` : ''}Faculty: {sessionStatus.facultyName || 'Faculty'} (Sem {sessionStatus.semester}{sessionStatus.division && sessionStatus.division !== 'ALL' ? ` Div ${sessionStatus.division}` : ''}).
              </span>
            </div>
          ) : (
            <div style={{
              padding: '10px 14px',
              borderRadius: '10px',
              background: 'rgba(245, 158, 11, 0.08)',
              border: '1px solid rgba(245, 158, 11, 0.25)',
              color: '#b45309',
              fontSize: '0.82rem',
              display: 'flex',
              alignItems: 'center',
              gap: '8px'
            }}>
              <Lock size={16} style={{ flexShrink: 0 }} />
              <span>
                {sessionStatus.loading
                  ? 'Checking active attendance session for your semester & division...'
                  : (sessionStatus.message || `Attendance has not started yet for Semester ${user?.semester || ''}${user?.division ? ` - Div ${user.division}` : ''}. The scan / OTP input will unlock automatically once started.`)}
              </span>
            </div>
          )}

          {sessionStatus.unlocked && sessionStatus.type === 'OTP' ? (
            <form onSubmit={handleOtpSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '4px' }}>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                className="glass-input"
                placeholder="Enter 6-Digit OTP"
                value={otpInput}
                onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                disabled={submitLoading || sessionStatus.alreadySubmitted}
                style={{
                  width: '100%',
                  textAlign: 'center',
                  fontSize: '1.45rem',
                  fontWeight: '800',
                  letterSpacing: '8px',
                  fontFamily: 'monospace',
                  padding: '12px 16px',
                  boxSizing: 'border-box',
                  borderRadius: '10px'
                }}
              />
              <button
                type="submit"
                className="btn btn-primary"
                disabled={submitLoading || sessionStatus.alreadySubmitted || otpInput.trim().length < 6}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  padding: '14px',
                  cursor: submitLoading ? 'wait' : (sessionStatus.alreadySubmitted || otpInput.trim().length < 6) ? 'not-allowed' : 'pointer',
                  background: sessionStatus.alreadySubmitted
                    ? 'rgba(34, 197, 94, 0.15)'
                    : 'linear-gradient(135deg, var(--primary) 0%, var(--primary-hover, #4f46e5) 100%)',
                  border: sessionStatus.alreadySubmitted
                    ? '1.5px solid rgba(34, 197, 94, 0.45)'
                    : 'none',
                  color: sessionStatus.alreadySubmitted ? '#34d399' : '#ffffff',
                  fontWeight: '700',
                  fontSize: '0.95rem',
                  boxShadow: sessionStatus.alreadySubmitted ? 'none' : '0 4px 14px rgba(245, 158, 11, 0.25)',
                  opacity: (!sessionStatus.alreadySubmitted && otpInput.trim().length < 6 && !submitLoading) ? 0.65 : 1,
                  transition: 'all 0.2s ease'
                }}
              >
                {submitLoading ? (
                  <>
                    <div className="spinner" style={{ width: '18px', height: '18px' }} />
                    <span>Verifying OTP...</span>
                  </>
                ) : sessionStatus.alreadySubmitted ? (
                  <>
                    <CheckCircle2 size={18} color="#34d399" />
                    <span>Attendance Recorded ✓</span>
                  </>
                ) : (
                  <>
                    <KeyRound size={18} />
                    <span>Verify OTP & Mark Attendance</span>
                  </>
                )}
              </button>
            </form>
          ) : scannerOpen ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', alignItems: 'center', width: '100%' }}>
              <div
                ref={scannerContainerRef}
                style={{ width: '100%', maxWidth: '320px', display: 'flex', flexDirection: 'column', gap: '8px' }}
              >
                {/* Camera Selector Dropdown */}
                {cameras.length > 1 && (
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '8px 12px',
                    background: 'rgba(255, 255, 255, 0.05)',
                    borderRadius: '10px',
                    border: '1px solid rgba(255, 255, 255, 0.12)',
                    boxSizing: 'border-box',
                    width: '100%'
                  }}>
                    <Camera size={16} color="#fbbf24" style={{ flexShrink: 0 }} />
                    <select
                      value={selectedCameraId}
                      onChange={(e) => handleCameraChange(e.target.value)}
                      disabled={isSwitchingCamera}
                      style={{
                        background: 'transparent',
                        color: 'var(--text-primary)',
                        border: 'none',
                        outline: 'none',
                        fontSize: '0.82rem',
                        fontWeight: '500',
                        width: '100%',
                        cursor: isSwitchingCamera ? 'not-allowed' : 'pointer'
                      }}
                    >
                      {cameras.map((c, i) => (
                        <option key={c.id || i} value={c.id} style={{ background: '#0f172a', color: '#f8fafc' }}>
                          {c.label || `Camera ${i + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div style={{ position: 'relative', width: '100%', aspectRatio: '1/1' }}>
                  <div
                    id="qr-reader-container"
                    style={{
                      width: '100%',
                      height: '100%',
                      borderRadius: '16px',
                      overflow: 'hidden',
                      border: '2px solid rgba(168, 85, 247, 0.4)',
                      background: '#000',
                      position: 'relative'
                    }}
                  />
                  {/* Visual Laser Reticle Overlay */}
                  <div style={{
                    position: 'absolute',
                    top: 0, left: 0, right: 0, bottom: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    pointerEvents: 'none',
                    zIndex: 10
                  }}>
                    <div style={{
                      width: '74%',
                      height: '74%',
                      border: '2px dashed rgba(168, 85, 247, 0.9)',
                      borderRadius: '16px',
                      boxShadow: '0 0 24px rgba(168, 85, 247, 0.45), inset 0 0 20px rgba(168, 85, 247, 0.15)',
                      position: 'relative',
                      overflow: 'hidden'
                    }}>
                      <div style={{
                        position: 'absolute',
                        top: 0, left: 0, right: 0,
                        height: '3px',
                        background: 'linear-gradient(90deg, transparent, #a855f7, #c084fc, #a855f7, transparent)',
                        boxShadow: '0 0 14px #a855f7',
                        animation: 'scanLaser 2.2s ease-in-out infinite'
                      }} />
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 12px', background: 'rgba(255, 255, 255, 0.05)', borderRadius: '12px', border: '1px solid rgba(255, 255, 255, 0.1)' }}>
                  <button type="button" onClick={handleZoomOut} disabled={zoomLevel <= minZoom} style={{ background: 'transparent', border: 'none', color: zoomLevel <= minZoom ? 'var(--text-muted)' : 'var(--primary)', cursor: zoomLevel <= minZoom ? 'not-allowed' : 'pointer', padding: '4px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <ZoomOut size={24} />
                  </button>
                  <span style={{ fontSize: '0.9rem', fontWeight: '600', color: 'var(--text-primary)', fontFamily: 'monospace' }}>
                    {isSwitchingCamera ? 'Switching...' : `${zoomLevel.toFixed(1)}x ${zoomSupported ? '(Native)' : '(Digital)'}`}
                  </span>
                  <button type="button" onClick={handleZoomIn} disabled={zoomLevel >= maxZoom} style={{ background: 'transparent', border: 'none', color: zoomLevel >= maxZoom ? 'var(--text-muted)' : 'var(--primary)', cursor: zoomLevel >= maxZoom ? 'not-allowed' : 'pointer', padding: '4px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <ZoomIn size={24} />
                  </button>
                </div>

                {cameras.length > 1 && (
                  <p style={{ margin: '2px 0 0 0', fontSize: '0.76rem', color: 'var(--text-secondary)', textAlign: 'center' }}>
                    💡 Agar screen black dikhe to upar dropdown se apna real webcam select karein.
                  </p>
                )}
              </div>

              <button className="btn btn-secondary" onClick={stopScanner} style={{ width: '100%', maxWidth: '320px' }}>
                Cancel Scan
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              onClick={startScanner}
              disabled={submitLoading || sessionStatus.loading || !sessionStatus.unlocked}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                padding: '14px',
                cursor: submitLoading ? 'wait' : (!sessionStatus.unlocked || sessionStatus.loading) ? 'not-allowed' : 'pointer',
                background: !sessionStatus.unlocked
                  ? 'rgba(148, 163, 184, 0.22)'
                  : sessionStatus.alreadySubmitted
                    ? 'rgba(34, 197, 94, 0.15)'
                    : 'linear-gradient(135deg, var(--primary) 0%, var(--primary-hover, #4f46e5) 100%)',
                border: !sessionStatus.unlocked
                  ? '1.5px solid rgba(148, 163, 184, 0.45)'
                  : sessionStatus.alreadySubmitted
                    ? '1.5px solid rgba(34, 197, 94, 0.45)'
                    : 'none',
                color: !sessionStatus.unlocked
                  ? '#64748b'
                  : sessionStatus.alreadySubmitted
                    ? '#34d399'
                    : '#ffffff',
                fontWeight: '700',
                fontSize: '0.95rem',
                boxShadow: (!sessionStatus.unlocked || sessionStatus.alreadySubmitted)
                  ? 'none'
                  : '0 4px 14px rgba(245, 158, 11, 0.25)',
                opacity: !sessionStatus.unlocked ? 0.85 : 1,
                transition: 'all 0.2s ease'
              }}
            >
              {submitLoading ? (
                <>
                  <div className="spinner" style={{ width: '18px', height: '18px' }} />
                  <span>Processing Scan...</span>
                </>
              ) : sessionStatus.loading ? (
                <>
                  <div className="spinner" style={{ width: '18px', height: '18px' }} />
                  <span>Checking Session...</span>
                </>
              ) : !sessionStatus.unlocked ? (
                <>
                  <Lock size={18} />
                  <span>Scan Attendance QR Code (Locked)</span>
                </>
              ) : sessionStatus.alreadySubmitted ? (
                <>
                  <CheckCircle2 size={18} color="#34d399" />
                  <span>Attendance Recorded ✓ (Tap to Scan Again)</span>
                </>
              ) : (
                <>
                  <Camera size={18} />
                  <span>Scan Attendance QR Code</span>
                </>
              )}
            </button>
          )}

          {scannerError && (
            <div className="status-badge failed" style={{ color: '#ef4444', background: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.3)', padding: '10px 14px', borderRadius: '8px', fontSize: '0.88rem', width: '100%', marginTop: '8px', textAlign: 'center', boxSizing: 'border-box' }}>
              {scannerError}
            </div>
          )}
        </div>

        {/* GPS Section */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <label style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', fontWeight: '500', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              GPS Location Verification
              {locLoading ? (
                <span style={{ color: '#fbbf24', fontSize: '0.75rem', marginLeft: '4px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <RefreshCw size={11} className="spin-slow" /> Refreshing...
                </span>
              ) : isGpsRefreshed && !locError ? (
                <span style={{ color: '#34d399', fontSize: '0.75rem', marginLeft: '4px' }}>✓ Ready</span>
              ) : null}
            </label>
            {!isMobile && (
              <button
                type="button"
                className="btn btn-secondary gps-refresh-btn"
                onClick={handleGetLocation}
                disabled={locLoading}
                style={{ padding: '6px 12px', fontSize: '0.8rem', gap: '6px', border: !isGpsRefreshed ? '1px solid #34d399' : '1px solid rgba(255,255,255,0.1)' }}
              >
                <RefreshCw size={12} className={locLoading ? 'spin-slow' : ''} />
                {locLoading ? 'Refreshing...' : 'Refresh GPS'}
              </button>
            )}
          </div>

          {locError && <div style={{ fontSize: '0.85rem', color: '#f87171', background: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.2)', padding: '8px 12px', borderRadius: '6px' }}>{locError}</div>}

          {location && distance !== null && (
            <div style={{ marginTop: '4px' }}>
              <div style={{
                background: distance <= (collegeLoc?.radius || 200.0) ? 'rgba(16, 185, 129, 0.1)' : 'rgba(239, 68, 68, 0.1)',
                border: distance <= (collegeLoc?.radius || 200.0) ? '1px solid rgba(16, 185, 129, 0.2)' : '1px solid rgba(239, 68, 68, 0.2)',
                borderRadius: '8px',
                padding: '10px 12px',
                display: 'flex',
                flexDirection: 'column',
                gap: '4px'
              }}>
                <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Distance to College Campus</span>
                <strong style={{
                  color: distance <= (collegeLoc?.radius || 200.0) ? '#34d399' : '#f87171',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  fontSize: '0.88rem'
                }}>
                  <Navigation size={14} />
                  <span>{distance.toFixed(1)} meters ({distance <= (collegeLoc?.radius || 200.0) ? 'Within Campus' : 'Out of Campus Range'})</span>
                </strong>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  const handleExportStudentReportPDF = () => {
    try {
      const doc = new jsPDF();
      doc.setFont('Helvetica', 'bold');
      doc.setFontSize(20);
      doc.setTextColor(245, 158, 11);
      doc.text('College Student Attendance Report', 14, 20);

      doc.setFontSize(10);
      doc.setFont('Helvetica', 'normal');
      doc.setTextColor(100);
      doc.text(`Student Name: ${user.name}`, 14, 28);
      doc.text(`Enrollment No: ${user.enrollment_no}`, 14, 34);
      doc.text(`Course & Semester: ${user.course} - Semester ${user.semester}`, 14, 40);
      const overallPct = weeklyAnalysis?.percentage || (attendanceData ? attendanceData.currentAttendance : 0);
      doc.text(`Overall Attendance: ${overallPct}%`, 14, 46);
      doc.text(`Generated On: ${new Date().toLocaleString()}`, 14, 52);

      const tableColumn = ['#', 'Date', 'Time', 'Subject', 'Faculty', 'Status'];
      const tableRows = [];

      (history || []).forEach((log, idx) => {
        const isPresent = log.status === 'Present' || log.status === 'Success';
        tableRows.push([
          idx + 1,
          log.date || '-',
          log.time || '-',
          log.subject || log.subject_name || 'Class Lecture',
          log.faculty_name || 'Faculty',
          isPresent ? 'PRESENT' : 'ABSENT'
        ]);
      });

      autoTable(doc, {
        head: [tableColumn],
        body: tableRows,
        startY: 58,
        theme: 'grid',
        headStyles: { fillColor: [245, 158, 11] },
        styles: { fontSize: 8 }
      });

      doc.save(`Attendance_Report_${user.name.replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}.pdf`);
    } catch (err) {
      console.error('Error exporting PDF:', err);
    }
  };

  const handleExportStudentReportExcel = () => {
    try {
      const cleanData = (history || []).map((log, idx) => {
        const isPresent = log.status === 'Present' || log.status === 'Success';
        return {
          'S.No': idx + 1,
          'Date': log.date || '-',
          'Time': log.time || '-',
          'Subject': log.subject || log.subject_name || 'Class Lecture',
          'Faculty': log.faculty_name || 'Faculty',
          'Semester': log.semester || user.semester,
          'Status': isPresent ? 'PRESENT' : 'ABSENT'
        };
      });

      const worksheet = XLSX.utils.json_to_sheet(cleanData);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Attendance Report');
      XLSX.writeFile(workbook, `Attendance_Report_${user.name.replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}.xlsx`);
    } catch (err) {
      console.error('Error exporting Excel:', err);
    }
  };

  return (
    <div className="admin-layout student-dashboard-layout">
      {/* Mobile Overlay */}
      {mobileMenuOpen && (
        <div
          className="admin-sidebar-overlay"
          onClick={() => setMobileMenuOpen(false)}
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: 'rgba(0, 0, 0, 0.5)',
            backdropFilter: 'blur(4px)',
            zIndex: 99
          }}
        />
      )}

      {/* Left Sidebar (Photo 2 EduMark Design matching Admin & Faculty Panels) */}
      <aside className={`admin-sidebar ${mobileMenuOpen ? 'open' : ''}`}>
        <SidebarCollapseButton />
        {/* Brand Logo Box */}
        <div className="admin-sidebar-brand">
          <div className="admin-logo-box">
            <GraduationCap size={24} color="#0f172a" strokeWidth={2.5} />
          </div>
          <div className="admin-brand-text">
            <span className="admin-brand-title">Edu<span className="brand-mark-accent">Mark</span></span>
            <span className="admin-brand-subtitle">Student Portal</span>
          </div>
        </div>

        {/* Sidebar Navigation Links */}
        <nav className="admin-sidebar-nav">
          <button
            className={`admin-nav-item ${activeTab === 'home' ? 'active' : ''}`}
            onClick={() => { setActiveTab('home'); setMobileMenuOpen(false); }}
          >
            <Home size={19} />
            <span>Home</span>
          </button>

          <button
            className={`admin-nav-item ${activeTab === 'mark-attendance' ? 'active' : ''}`}
            onClick={() => { setActiveTab('mark-attendance'); setMobileMenuOpen(false); }}
          >
            <QrCode size={19} />
            <span>Mark Attendance</span>
            {sessionStatus.unlocked && (
              <span className="status-badge success" style={{ marginLeft: 'auto', fontSize: '0.65rem', padding: '1px 6px', background: '#22c55e', color: '#0f172a', fontWeight: '800' }}>
                LIVE
              </span>
            )}
          </button>

          <button
            className={`admin-nav-item ${activeTab === 'report' ? 'active' : ''}`}
            onClick={() => { setActiveTab('report'); setMobileMenuOpen(false); }}
          >
            <BarChart3 size={19} />
            <span>Report</span>
          </button>

          <button
            className={`admin-nav-item ${activeTab === 'leave' ? 'active' : ''}`}
            onClick={() => { setActiveTab('leave'); setMobileMenuOpen(false); }}
          >
            <FileText size={19} />
            <span>Leave Request</span>
          </button>

          <button
            className={`admin-nav-item ${activeTab === 'notices' ? 'active' : ''}`}
            onClick={() => { setActiveTab('notices'); setMobileMenuOpen(false); }}
            style={{ position: 'relative' }}
          >
            <Bell size={19} />
            <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
              <span>Notice Board</span>
              {unreadNoticeCount > 0 && (
                <span style={{
                  background: '#ef4444',
                  color: '#ffffff',
                  fontSize: '0.68rem',
                  fontWeight: '800',
                  padding: '2px 7px',
                  borderRadius: '10px',
                  marginLeft: 'auto'
                }}>
                  {unreadNoticeCount}
                </span>
              )}
            </span>
          </button>

          <button
            className={`admin-nav-item ${activeTab === 'profile' ? 'active' : ''}`}
            onClick={() => { setActiveTab('profile'); setMobileMenuOpen(false); }}
          >
            <User size={19} />
            <span>My Profile</span>
          </button>

        </nav>

        {/* Sidebar Footer */}
        <div className="admin-sidebar-footer">
          <div className="admin-user-profile-card">
            <div className="admin-user-avatar">
              <GraduationCap size={20} color="#0f172a" />
            </div>
            <div className="admin-user-details">
              <span className="admin-user-profile-name">{user.name}</span>
              <span className="admin-user-profile-email">ID: {user.enrollment_no}</span>
            </div>
          </div>

          <button className="admin-logout-btn" onClick={handleLogoutConfirm}>
            <LogOut size={16} />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Right Workspace Wrapper */}
      <div className={`admin-main-wrapper content-light student-main-wrapper ${activeTab === 'home' ? 'student-home-active' : ''}`}>
        {/* Top Header Banner Card */}
        <header
          className="admin-top-header-banner student-top-banner"
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            background: 'linear-gradient(90deg, #003366 0%, #004080 50%, #003366 100%)'
          }}
        >
          <div className="admin-banner-content">
            <div className="admin-header-title-row">
              <button
                className="admin-mobile-toggle-btn"
                onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                title="Toggle Menu"
              >
                <Menu size={22} />
              </button>
              <h1 className="admin-banner-title">
                {activeTab === 'home' ? 'Home' :
                  activeTab === 'mark-attendance' ? 'Mark Attendance' :
                    activeTab === 'analytics' ? 'Attendance Analytics & Logs' :
                      activeTab === 'report' ? 'Attendance Report' :
                        activeTab === 'leave' ? 'Leave Applications' :
                          activeTab === 'notices' ? 'Notice Board & Announcements' :
                            activeTab === 'profile' ? 'My Student Profile' :
                              activeTab === 'settings' ? 'Account & Security Settings' : 'Student Portal'}
              </h1>
            </div>
            <p className="admin-banner-subtitle">
              Welcome back, <strong className="admin-banner-username">{user.name}</strong> 👋
            </p>
          </div>

          <div className="student-header-actions" style={{ display: 'flex', alignItems: 'center', gap: '10px', flexShrink: 0 }}>
            <button
              onClick={() => { setActiveTab('notices'); setMobileMenuOpen(false); }}
              className="student-header-bell-btn"
              style={{
                position: 'relative',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: '42px',
                height: '42px',
                borderRadius: '12px',
                border: unreadNoticeCount > 0 ? '1.5px solid rgba(239, 68, 68, 0.45)' : '1px solid #cbd5e1',
                background: unreadNoticeCount > 0 ? 'rgba(239, 68, 68, 0.08)' : '#f8fafc',
                cursor: 'pointer',
                transition: 'all 0.2s ease',
                boxShadow: unreadNoticeCount > 0 ? '0 2px 10px rgba(239, 68, 68, 0.2)' : 'none'
              }}
              title={unreadNoticeCount > 0 ? `${unreadNoticeCount} new notification(s)` : 'Notice Board'}
            >
              <Bell size={20} color={unreadNoticeCount > 0 ? '#ef4444' : '#475569'} />
              {unreadNoticeCount > 0 && (
                <span style={{
                  position: 'absolute',
                  top: '-4px',
                  right: '-4px',
                  background: '#ef4444',
                  color: '#ffffff',
                  fontSize: '0.68rem',
                  fontWeight: '800',
                  minWidth: '18px',
                  height: '18px',
                  padding: '0 4px',
                  borderRadius: '10px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  border: '2px solid #ffffff',
                  boxShadow: '0 2px 5px rgba(0,0,0,0.2)'
                }}>
                  {unreadNoticeCount}
                </span>
              )}
            </button>
          </div>
        </header>

        {/* Scrollable Main Content Space */}
        <main className="admin-main-content student-main-content">
          {/* Prominent Critical Defaulter Warning Banner */}
          {(() => {
            const criticalUnreadNotice = (studentNotices || []).find(n => {
              const isCrit = n.tagColor === '#ef4444' || n.category === 'DEFAULTER NOTICE' || n.statusKey === 'CRITICAL';
              if (!isCrit) return false;
              const studentIdentifier = String(user?.id || user?.enrollment_no || '').toLowerCase();
              const readBy = Array.isArray(n.readBy) ? n.readBy.map(x => String(x).toLowerCase()) : [];
              return !readBy.includes(studentIdentifier);
            });

            if (!criticalUnreadNotice || activeTab === 'notices') return null;

            return (
              <div style={{
                background: 'linear-gradient(135deg, #fee2e2 0%, #fef2f2 100%)',
                border: '1.5px solid #f87171',
                borderRadius: '16px',
                padding: '16px 20px',
                marginBottom: '20px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '12px',
                boxShadow: '0 4px 16px rgba(239, 68, 68, 0.15)'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: 1, minWidth: '260px' }}>
                  <div style={{
                    width: '42px', height: '42px', borderRadius: '12px',
                    background: '#ef4444', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0
                  }}>
                    <ShieldAlert size={24} color="#ffffff" />
                  </div>
                  <div>
                    <h4 style={{ margin: 0, fontSize: '0.98rem', fontWeight: '800', color: '#991b1b' }}>
                      {criticalUnreadNotice.title || 'Attendance Defaulter Warning Notice'}
                    </h4>
                    <p style={{ margin: '3px 0 0 0', fontSize: '0.84rem', color: '#b91c1c', fontWeight: '600' }}>
                      {criticalUnreadNotice.body ? (criticalUnreadNotice.body.length > 120 ? criticalUnreadNotice.body.slice(0, 120) + '...' : criticalUnreadNotice.body) : 'Your attendance is critically below requirement.'}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setActiveTab('notices')}
                  style={{
                    padding: '8px 18px',
                    borderRadius: '10px',
                    background: '#ef4444',
                    color: '#ffffff',
                    border: 'none',
                    fontWeight: '700',
                    fontSize: '0.84rem',
                    cursor: 'pointer',
                    boxShadow: '0 2px 8px rgba(239, 68, 68, 0.35)'
                  }}
                >
                  View Notice
                </button>
              </div>
            );
          })()}

          {/* TAB 0: HOME - Auto-Generated Student Digital Pass */}
          {activeTab === 'home' && renderStudentIdCard()}

          {/* TAB 1: MARK ATTENDANCE */}
          {activeTab === 'mark-attendance' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              {renderScannerAndGpsBlock()}
            </div>
          )}

          {/* TAB 3: ATTENDANCE RECORDS & ANALYTICS */}
          {activeTab === 'analytics' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
              {renderWeeklyAnalysisCard()}
              {renderSubjectBreakdownCard()}

              <div className="glass-panel" style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
                  <h3 style={{ fontSize: '1.05rem', fontWeight: '600', color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <History size={18} color="#d97706" />
                    Complete Attendance Log History
                  </h3>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                      <Search size={14} style={{ position: 'absolute', left: '10px', color: '#475569' }} />
                      <input
                        type="text"
                        placeholder="Search date or OTP..."
                        value={historySearch}
                        onChange={(e) => setHistorySearch(e.target.value)}
                        style={{ padding: '6px 10px 6px 30px', fontSize: '0.82rem', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', color: '#0f172a' }}
                      />
                    </div>

                    <div style={{ display: 'flex', gap: '4px', background: '#f1f5f9', padding: '3px', borderRadius: '8px' }}>
                      {['ALL', 'PRESENT', 'ABSENT'].map(f => (
                        <button
                          key={f}
                          className={`btn ${historyFilter === f ? 'btn-primary' : 'btn-secondary'}`}
                          onClick={() => setHistoryFilter(f)}
                          style={{ padding: '4px 10px', fontSize: '0.75rem', borderRadius: '6px' }}
                        >
                          {f}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="custom-table-container">
                  {historyLoading ? (
                    <div style={{ textAlign: 'center', padding: '30px', color: 'var(--text-secondary)' }}>Loading history records...</div>
                  ) : history.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '30px', color: 'var(--text-muted)' }}>No records found.</div>
                  ) : (
                    <table className="custom-table">
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Time</th>
                          <th>Session / OTP</th>
                          <th>Distance</th>
                          <th>Verification</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {history
                          .filter(row => {
                            if (historyFilter === 'PRESENT' && row.status !== 'Success') return false;
                            if (historyFilter === 'ABSENT' && row.status === 'Success') return false;
                            if (historySearch) {
                              const q = historySearch.toLowerCase();
                              return (row.date && row.date.toLowerCase().includes(q)) || (row.otp && row.otp.toLowerCase().includes(q));
                            }
                            return true;
                          })
                          .map((row) => (
                            <tr key={row.id}>
                              <td>{row.date}</td>
                              <td>{row.time}</td>
                              <td>
                                {row.qr_session_id ? (
                                  <span className="status-badge success" style={{ background: 'rgba(251, 191, 36, 0.15)', color: '#fbbf24', border: '1px solid rgba(251, 191, 36, 0.3)' }}>
                                    Live QR #{row.qr_session_id}
                                  </span>
                                ) : (
                                  <code>{row.otp || 'OTP'}</code>
                                )}
                              </td>
                              <td>{row.distance}m</td>
                              <td>
                                <span style={{ fontSize: '0.78rem', color: '#34d399', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                  <ShieldCheck size={14} /> GPS Verified
                                </span>
                              </td>
                              <td>
                                <span className={`status-badge ${row.status === 'Success' ? 'present' : 'failed'}`}>
                                  {row.status === 'Success' ? 'Present' : 'Rejected'}
                                </span>
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 3.5: ATTENDANCE REPORT & EXPORT */}
          {activeTab === 'report' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>


              {renderWeeklyAnalysisCard()}
              {renderSubjectBreakdownCard()}

              <div className="glass-panel" style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
                {/* Logs / Report Detail Table */}
                <div className="custom-table-container" style={{ marginTop: '10px' }}>
                  <table className="custom-table">
                    <thead>
                      <tr>
                        <th style={{ width: '40px', textAlign: 'center' }}>#</th>
                        <th>DATE</th>
                        <th>SUBJECT</th>
                        <th>FACULTY</th>
                        <th style={{ textAlign: 'center' }}>STATUS</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.length === 0 ? (
                        <tr>
                          <td colSpan="5" style={{ textAlign: 'center', padding: '30px', color: 'var(--text-muted)' }}>
                            No attendance records available for report.
                          </td>
                        </tr>
                      ) : (
                        history.map((log, idx) => {
                          const isPresent = log.status === 'Present' || log.status === 'Success';
                          return (
                            <tr key={log.id || idx}>
                              <td style={{ textAlign: 'center', fontWeight: '700', color: 'var(--text-muted)' }}>{idx + 1}</td>
                              <td style={{ fontWeight: '700' }}>{log.date}</td>
                              <td style={{ fontWeight: '700', color: 'var(--text-primary)' }}>{log.subject || log.subject_name || log.subjectName || '-'}</td>
                              <td style={{ fontWeight: '600' }}>{log.faculty_name || log.facultyName || log.faculty || 'Faculty'}</td>
                              <td style={{ textAlign: 'center' }}>
                                <span style={{
                                  padding: '3px 10px',
                                  borderRadius: '12px',
                                  fontSize: '0.75rem',
                                  fontWeight: '800',
                                  background: isPresent ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)',
                                  color: isPresent ? '#4ade80' : '#f87171',
                                  border: `1px solid ${isPresent ? 'rgba(34,197,94,0.3)' : 'rgba(239,68,68,0.3)'}`
                                }}>
                                  {isPresent ? 'PRESENT' : 'ABSENT'}
                                </span>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: LEAVE APPLICATION */}

          {/* TAB 5: LEAVE APPLICATION */}
          {activeTab === 'leave' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              <div className="glass-panel" style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '18px' }}>
                <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.2rem', fontWeight: 600, margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <FileText size={22} color="#fbbf24" />
                  Submit Absence / Leave Application
                </h2>

                {leaveMsg && (
                  <div style={{ padding: '12px', borderRadius: '8px', fontSize: '0.88rem', background: leaveMsg.type === 'success' ? 'rgba(16, 185, 129, 0.15)' : 'rgba(239, 68, 68, 0.15)', border: leaveMsg.type === 'success' ? '1px solid rgba(16, 185, 129, 0.3)' : '1px solid rgba(239, 68, 68, 0.3)', color: leaveMsg.type === 'success' ? '#34d399' : '#f87171' }}>
                    {leaveMsg.text}
                  </div>
                )}

                <form onSubmit={handleLeaveSubmit} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '16px' }}>
                  {/* Leave Duration Mode Selector */}
                  <div style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                    <label style={{ fontSize: '0.85rem', color: '#94a3b8', fontWeight: '600' }}>Leave Duration Mode:</label>
                    <div style={{ display: 'inline-flex', gap: '6px', background: 'rgba(255,255,255,0.05)', padding: '4px', borderRadius: '10px', border: '1px solid rgba(255,255,255,0.1)' }}>
                      <button
                        type="button"
                        onClick={() => {
                          setLeaveDurationMode('single');
                          const t = leaveFrom || getTodayString();
                          setLeaveFrom(t);
                          setLeaveTo(t);
                        }}
                        style={{
                          padding: '6px 14px', borderRadius: '8px', border: 'none',
                          fontSize: '0.82rem', fontWeight: '600', cursor: 'pointer',
                          background: leaveDurationMode === 'single' ? '#3b82f6' : 'transparent',
                          color: leaveDurationMode === 'single' ? '#fff' : '#94a3b8',
                          transition: 'all 0.2s'
                        }}
                      >
                        📅 Single Day Leave
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setLeaveDurationMode('multiple');
                          if (!leaveFrom) setLeaveFrom(getTodayString());
                          if (!leaveTo) setLeaveTo(leaveFrom || getTodayString());
                        }}
                        style={{
                          padding: '6px 14px', borderRadius: '8px', border: 'none',
                          fontSize: '0.82rem', fontWeight: '600', cursor: 'pointer',
                          background: leaveDurationMode === 'multiple' ? '#3b82f6' : 'transparent',
                          color: leaveDurationMode === 'multiple' ? '#fff' : '#94a3b8',
                          transition: 'all 0.2s'
                        }}
                      >
                        🗓️ Multiple Days (Range)
                      </button>
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <label style={{ fontSize: '0.82rem', color: '#94a3b8' }}>Leave Type</label>
                    <select
                      value={leaveType}
                      onChange={(e) => setLeaveType(e.target.value)}
                      style={{
                        width: '100%',
                        maxWidth: '100%',
                        boxSizing: 'border-box',
                        padding: '10px 12px',
                        borderRadius: '8px',
                        border: '1px solid rgba(255,255,255,0.1)',
                        background: 'rgba(255,255,255,0.05)',
                        color: '#fff',
                        fontSize: '0.88rem'
                      }}
                    >
                      <option value="Medical Leave" style={{ background: '#0b1329' }}>Medical Leave</option>
                      <option value="Duty / Sports Leave" style={{ background: '#0b1329' }}>Duty / Sports</option>
                      <option value="Personal Leave" style={{ background: '#0b1329' }}>Personal Leave</option>
                    </select>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <label style={{ fontSize: '0.82rem', color: '#94a3b8' }}>Send Application To (Faculty / Admin)</label>
                    <select
                      value={selectedRecipientId}
                      onChange={(e) => setSelectedRecipientId(e.target.value)}
                      style={{ padding: '10px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.1)', background: 'rgba(255,255,255,0.05)', color: '#fff' }}
                    >
                      {recipientsList.map((r) => {
                        let cleanName = String(r.name || '').trim();
                        if (cleanName.includes('(')) cleanName = cleanName.split('(')[0].trim();
                        if (cleanName.includes('||')) cleanName = cleanName.split('||')[0].trim();

                        return (
                          <option key={r.id} value={r.id} style={{ background: '#0b1329' }}>
                            {cleanName}
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  {leaveDurationMode === 'single' ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      <label style={{ fontSize: '0.82rem', color: '#94a3b8' }}>Leave Date (Single Day)</label>
                      <input
                        type="date"
                        min={getTodayString()}
                        value={leaveFrom || getTodayString()}
                        onChange={(e) => {
                          setLeaveFrom(e.target.value);
                          setLeaveTo(e.target.value);
                        }}
                        style={{ padding: '10px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.1)', background: 'rgba(255,255,255,0.05)', color: '#fff' }}
                      />
                    </div>
                  ) : (
                    <>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        <label style={{ fontSize: '0.82rem', color: '#94a3b8' }}>From Date</label>
                        <input
                          type="date"
                          min={getTodayString()}
                          value={leaveFrom || getTodayString()}
                          onChange={(e) => {
                            setLeaveFrom(e.target.value);
                            if (leaveTo && e.target.value > leaveTo) {
                              setLeaveTo(e.target.value);
                            }
                          }}
                          style={{ padding: '10px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.1)', background: 'rgba(255,255,255,0.05)', color: '#fff' }}
                        />
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        <label style={{ fontSize: '0.82rem', color: '#94a3b8' }}>To Date</label>
                        <input
                          type="date"
                          min={leaveFrom || getTodayString()}
                          value={leaveTo || leaveFrom || getTodayString()}
                          onChange={(e) => setLeaveTo(e.target.value)}
                          style={{ padding: '10px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.1)', background: 'rgba(255,255,255,0.05)', color: '#fff' }}
                        />
                      </div>
                    </>
                  )}

                  <div style={{ gridColumn: isMobile ? '1 / -1' : 'span 2', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <label style={{ fontSize: '0.82rem', color: '#94a3b8' }}>Reason / Remarks</label>
                    <textarea
                      rows={2}
                      placeholder="Specify detailed reason for absence..."
                      value={leaveReason}
                      onChange={(e) => setLeaveReason(e.target.value)}
                      style={{ padding: '10px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.1)', background: 'rgba(255,255,255,0.05)', color: '#fff', resize: 'vertical' }}
                    />
                  </div>

                  {/* File Upload Field beside Reason / Remarks */}
                  <div style={{ gridColumn: isMobile ? '1 / -1' : 'span 1', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <label style={{ fontSize: '0.82rem', color: '#94a3b8', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span>Attach Document</span>
                      <span style={{ fontSize: '0.75rem', color: '#64748b' }}>PDF / Image (Max 100KB)</span>
                    </label>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      <input
                        type="file"
                        id="leave-file-input"
                        accept="application/pdf,image/*,.pdf,.jpg,.jpeg,.png,.webp"
                        onClick={() => { isFilePickerOpenRef.current = true; }}
                        onChange={handleLeaveFileChange}
                        onCancel={() => { isFilePickerOpenRef.current = false; }}
                        style={{ display: 'none' }}
                      />
                      <label
                        htmlFor="leave-file-input"
                        onClick={() => { isFilePickerOpenRef.current = true; }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justify: 'center',
                          gap: '8px',
                          padding: '10px 14px',
                          borderRadius: '8px',
                          border: '1px dashed rgba(59, 130, 246, 0.4)',
                          background: leaveFileName ? 'rgba(16, 185, 129, 0.1)' : 'rgba(59, 130, 246, 0.08)',
                          color: leaveFileName ? '#34d399' : '#60a5fa',
                          fontSize: '0.84rem',
                          fontWeight: '600',
                          cursor: 'pointer',
                          transition: 'all 0.2s ease',
                          textAlign: 'center'
                        }}
                      >
                        <Paperclip size={16} />
                        {leaveFileName ? 'Change File' : 'Upload File (PDF / Photo)'}
                      </label>

                      {leaveFileName && (
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: 'rgba(16, 185, 129, 0.1)', border: '1px solid rgba(16, 185, 129, 0.25)', padding: '6px 10px', borderRadius: '6px', fontSize: '0.78rem', color: '#34d399' }}>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '170px' }}>
                            📎 {leaveFileName}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setLeaveFile(null);
                              setLeaveFileName('');
                              const inp = document.getElementById('leave-file-input');
                              if (inp) inp.value = '';
                            }}
                            style={{ background: 'transparent', border: 'none', color: '#ef4444', cursor: 'pointer', padding: '0 4px', fontSize: '0.9rem', fontWeight: 'bold' }}
                            title="Remove attached file"
                          >
                            ✕
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  <div style={{ gridColumn: isMobile ? '1 / -1' : 'span 1', display: 'flex', alignItems: 'flex-end' }}>
                    <button type="submit" className="btn btn-primary" style={{ padding: '12px 20px', width: '100%', gap: '8px', display: 'flex', justifyContent: 'center', fontWeight: '600' }}>
                      <Send size={16} /> Submit Leave Application
                    </button>
                  </div>
                </form>
              </div>

              <div className="glass-panel" style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <h3 style={{ fontSize: '1.05rem', fontWeight: '600', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <History size={18} color="#fbbf24" />
                  My Leave Applications Status
                </h3>

                <div className="custom-table-container">
                  <table className="custom-table">
                    <thead>
                      <tr>
                        <th>Leave Type</th>
                        <th>Sent To</th>
                        <th>Dates</th>
                        <th>Reason</th>
                        <th>Submitted On</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {leaves.length === 0 ? (
                        <tr>
                          <td colSpan="6" style={{ textAlign: 'center', color: '#94a3b8', padding: '20px' }}>
                            No leave applications submitted yet.
                          </td>
                        </tr>
                      ) : (
                        leaves.map((l) => (
                          <tr key={l.id}>
                            <td><strong>{l.type}</strong></td>
                            <td><span style={{ fontSize: '0.82rem', color: '#60a5fa', fontWeight: '600' }}>{l.recipient_name || 'All Admin & Faculty'}</span></td>
                            <td>{l.from_date || l.from} to {l.to_date || l.to}</td>
                            <td>
                              <div>{l.reason}</div>
                              {l.attachment && (
                                <div style={{ marginTop: '4px' }}>
                                  <a
                                    href={l.attachment}
                                    download={l.file_name || `Leave_Attachment_${l.id}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '4px',
                                      fontSize: '0.78rem',
                                      color: '#60a5fa',
                                      textDecoration: 'none',
                                      background: 'rgba(59, 130, 246, 0.15)',
                                      padding: '2px 8px',
                                      borderRadius: '4px',
                                      border: '1px solid rgba(59, 130, 246, 0.3)'
                                    }}
                                  >
                                    <Paperclip size={12} /> {l.file_name || 'Attached Document'}
                                  </a>
                                </div>
                              )}
                            </td>
                            <td>{l.date_submitted || l.dateSubmitted}</td>
                            <td>
                              <span className={`status-badge ${l.status === 'Approved' ? 'success' : l.status === 'Pending' ? 'warning' : 'failed'}`}>
                                {l.status === 'Approved' ? '🟢 Approved' : l.status === 'Pending' ? '🟡 Pending Review' : '🔴 Rejected'}
                              </span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 6: NOTICES & ANNOUNCEMENTS */}
          {activeTab === 'notices' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              <div className="glass-panel" style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '18px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                  <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.2rem', fontWeight: 600, margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Bell size={22} color="#fbbf24" />
                    Notice Board & Campus Announcements
                  </h2>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <span style={{ fontSize: '0.8rem', color: '#94a3b8' }}>
                      {studentNotices.length > 0 ? `${studentNotices.length} Notice(s)` : 'Live Feed'}
                    </span>
                    <button
                      onClick={loadStudentNotices}
                      disabled={noticesLoading}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '8px',
                        background: '#f1f5f9',
                        border: '1px solid #cbd5e1',
                        color: '#334155',
                        fontSize: '0.78rem',
                        fontWeight: '700',
                        cursor: noticesLoading ? 'default' : 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px'
                      }}
                      title="Refresh Notices"
                    >
                      <RefreshCw size={13} className={noticesLoading ? 'spin-anim' : ''} />
                      <span>{noticesLoading ? 'Checking...' : 'Refresh'}</span>
                    </button>
                  </div>
                </div>

                {studentNotices.length === 0 ? (
                  <div style={{ padding: '40px 20px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '12px', background: 'rgba(255, 255, 255, 0.02)', borderRadius: '14px', border: '1px solid rgba(255, 255, 255, 0.05)' }}>
                    <Bell size={48} color="#94a3b8" style={{ opacity: 0.3 }} />
                    <h3 style={{ fontSize: '1.05rem', fontWeight: '700', color: '#ffffff', margin: 0 }}>
                      No Notices Received Yet
                    </h3>
                    <p style={{ fontSize: '0.85rem', color: '#94a3b8', margin: 0, maxWidth: '420px', lineHeight: '1.4' }}>
                      You have not received any attendance warning or defaulter notices from the administration yet.
                    </p>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                    {studentNotices.map((notice) => {
                      const isCritical = notice.tagColor === '#ef4444' || notice.category === 'DEFAULTER NOTICE' || notice.statusKey === 'CRITICAL';
                      const studentIdentifier = String(user?.id || user?.enrollment_no || '').toLowerCase();
                      const readBy = Array.isArray(notice.readBy) ? notice.readBy.map(x => String(x).toLowerCase()) : [];
                      const isRead = readBy.includes(studentIdentifier);

                      return (
                        <div key={notice.id} style={{
                          background: '#ffffff',
                          border: `1.5px solid ${isCritical ? '#fca5a5' : '#fde68a'}`,
                          borderRadius: '14px',
                          padding: '18px 20px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '10px',
                          boxShadow: isCritical ? '0 4px 16px rgba(239, 68, 68, 0.08)' : '0 4px 14px rgba(0, 0, 0, 0.04)',
                          position: 'relative'
                        }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <span style={{
                                fontSize: '0.74rem',
                                fontWeight: '800',
                                color: isCritical ? '#dc2626' : '#d97706',
                                background: isCritical ? '#fee2e2' : '#fef3c7',
                                padding: '3px 10px',
                                borderRadius: '6px',
                                border: `1px solid ${isCritical ? '#fca5a5' : '#fcd34d'}`
                              }}>
                                {notice.category || (isCritical ? 'DEFAULTER NOTICE' : 'ATTENDANCE WARNING')}
                              </span>
                              {!isRead && (
                                <span style={{
                                  background: '#ef4444',
                                  color: '#ffffff',
                                  fontSize: '0.68rem',
                                  fontWeight: '800',
                                  padding: '2px 7px',
                                  borderRadius: '6px'
                                }}>
                                  NEW
                                </span>
                              )}
                            </div>
                            <span style={{ fontSize: '0.8rem', color: '#475569', fontWeight: '600' }}>{notice.date}</span>
                          </div>
                          <h4 style={{ fontSize: '1.02rem', fontWeight: '800', color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <ShieldAlert size={18} color={isCritical ? '#dc2626' : '#d97706'} />
                            {notice.title}
                          </h4>
                          <p style={{ fontSize: '0.92rem', color: '#0f172a', fontWeight: '600', margin: 0, lineHeight: '1.55' }}>
                            {notice.body}
                          </p>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '6px', paddingTop: '10px', borderTop: '1px solid #f1f5f9', flexWrap: 'wrap', gap: '8px' }}>
                            {notice.attendancePercentage !== undefined || notice.percentage !== undefined ? (
                              <span style={{ fontSize: '0.8rem', color: '#64748b', fontWeight: '700' }}>
                                Attendance: <span style={{ color: isCritical ? '#dc2626' : '#d97706', fontWeight: '800' }}>{notice.attendancePercentage ?? notice.percentage}%</span>
                                {notice.attendedLectures !== undefined && notice.totalLectures !== undefined && (
                                  <span style={{ color: '#94a3b8', fontWeight: '600', marginLeft: '6px' }}>
                                    ({notice.attendedLectures}/{notice.totalLectures} lectures)
                                  </span>
                                )}
                              </span>
                            ) : <span />}
                            {isRead ? (
                              <span style={{ color: '#16a34a', fontSize: '0.78rem', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <CheckCircle2 size={14} /> Acknowledged
                              </span>
                            ) : (
                              <button
                                onClick={() => handleMarkNoticeAsRead(notice.id)}
                                style={{
                                  padding: '6px 14px',
                                  borderRadius: '8px',
                                  background: isCritical ? '#ef4444' : '#d97706',
                                  color: '#ffffff',
                                  border: 'none',
                                  fontWeight: '700',
                                  fontSize: '0.78rem',
                                  cursor: 'pointer',
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '6px',
                                  boxShadow: isCritical ? '0 2px 8px rgba(239, 68, 68, 0.3)' : '0 2px 8px rgba(217, 119, 6, 0.3)'
                                }}
                              >
                                <Check size={13} /> Mark as Read / Acknowledge
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 7: MY PROFILE */}
          {activeTab === 'profile' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              <div className="glass-panel student-profile-main-card" style={{ padding: '28px', borderRadius: '18px', background: '#ffffff', border: '1px solid #e2e8f0', boxShadow: '0 10px 30px rgba(0, 0, 0, 0.05)', display: 'flex', flexDirection: 'column', gap: '24px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '20px', flexWrap: 'wrap', borderBottom: '1px solid #e2e8f0', paddingBottom: '20px' }}>
                  <div style={{ width: '84px', height: '84px', borderRadius: '50%', background: 'linear-gradient(135deg, #fbbf24, #f59e0b)', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 4px 16px rgba(251, 191, 36, 0.35)' }}>
                    <User size={44} color="#ffffff" strokeWidth={2.5} />
                  </div>
                  <div>
                    <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.5rem', fontWeight: 800, margin: 0, color: '#0f172a', letterSpacing: '0.01em' }}>{user.name}</h2>
                    <span style={{ fontSize: '0.92rem', color: '#d97706', fontWeight: '700', display: 'inline-block', marginTop: '3px' }}>Enrollment No: {user.enrollment_no}</span>
                    <div style={{ display: 'flex', gap: '10px', marginTop: '8px', flexWrap: 'wrap' }}>
                      <span style={{ background: '#e6f4ea', color: '#137333', border: '1px solid #ceead6', padding: '4px 12px', borderRadius: '14px', fontSize: '0.78rem', fontWeight: '700' }}>
                        ✓ Active Student
                      </span>
                      <span style={{ background: '#e8f0fe', color: '#1a73e8', border: '1px solid #d2e3fc', padding: '4px 12px', borderRadius: '14px', fontSize: '0.78rem', fontWeight: '700' }}>
                        Regular Admission
                      </span>
                    </div>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '20px' }}>
                  {/* Academic Info Box */}
                  <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                    <h4 style={{ fontSize: '1rem', color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: '8px', fontWeight: '700' }}>
                      <Award size={18} color="#d97706" /> Academic Information
                    </h4>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', fontSize: '0.9rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ color: '#1e293b', fontWeight: '600' }}>Course Program</span>
                        <strong style={{ color: '#0f172a', background: '#ffffff', padding: '4px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontWeight: '700' }}>{user.course}</strong>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ color: '#1e293b', fontWeight: '600' }}>Current Semester</span>
                        <strong style={{ color: '#0f172a', background: '#ffffff', padding: '4px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontWeight: '700' }}>Semester {user.semester}</strong>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ color: '#1e293b', fontWeight: '600' }}>Division / Section</span>
                        <strong style={{ color: '#0f172a', background: '#ffffff', padding: '4px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontWeight: '700' }}>Division {user.division || 'A'}</strong>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ color: '#1e293b', fontWeight: '600' }}>Academic Session</span>
                        <strong style={{ color: '#0f172a', background: '#ffffff', padding: '4px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontWeight: '700' }}>2025 - 2026</strong>
                      </div>
                    </div>
                  </div>

                  {/* Contact Details Box */}
                  <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                    <h4 style={{ fontSize: '1rem', color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: '8px', fontWeight: '700' }}>
                      <Smartphone size={18} color="#2563eb" /> Contact Details
                    </h4>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', fontSize: '0.9rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ color: '#1e293b', fontWeight: '600' }}>Mobile Number</span>
                        <strong style={{ color: '#0f172a', background: '#ffffff', padding: '4px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontWeight: '700' }}>{user.mobile}</strong>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ color: '#1e293b', fontWeight: '600' }}>Student Email</span>
                        <strong style={{ color: '#0f172a', background: '#ffffff', padding: '4px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontWeight: '700' }}>
                          {(user.email && user.email.includes('@'))
                            ? user.email
                            : (user.username && user.username.includes('@'))
                              ? user.username
                              : `${(user.enrollment_no || 'student').toLowerCase()}@student.edu`}
                        </strong>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ color: '#1e293b', fontWeight: '600' }}>Campus Location</span>
                        <strong style={{ color: '#0f172a', background: '#ffffff', padding: '4px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontWeight: '700' }}>Main Campus</strong>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Sign Out Button inside Profile Page */}
                <button
                  type="button"
                  className="student-profile-mobile-logout-btn"
                  onClick={handleLogoutConfirm}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '10px',
                    width: '100%',
                    padding: '14px 20px',
                    borderRadius: '14px',
                    fontSize: '0.95rem',
                    fontWeight: '700',
                    background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                    color: '#ffffff',
                    border: 'none',
                    boxShadow: '0 4px 16px rgba(239, 68, 68, 0.35)',
                    cursor: 'pointer',
                    marginTop: '10px',
                    transition: 'all 0.2s ease'
                  }}
                >
                  <LogOut size={20} color="#ffffff" />
                  <span style={{ color: '#ffffff' }}>Sign Out of Account</span>
                </button>
              </div>
            </div>
          )}

          {/* TAB 8: SETTINGS & SECURITY */}
          {activeTab === 'settings' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              <div className="glass-panel" style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
                <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.2rem', fontWeight: 600, margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Settings size={22} color="#fbbf24" />
                  Settings & Security Configuration
                </h2>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '20px' }}>
                  <div style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)', borderRadius: '14px', padding: '18px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                    <h4 style={{ fontSize: '0.95rem', color: '#ffffff', margin: 0 }}>Appearance Theme</h4>
                    <p style={{ fontSize: '0.82rem', color: '#94a3b8', margin: 0 }}>Toggle interface light or dark mode theme styling.</p>
                    <button className="btn btn-secondary" onClick={toggleTheme} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '10px' }}>
                      {theme === 'light' ? <Moon size={18} /> : <Sun size={18} />}
                      Switch to {theme === 'light' ? 'Dark Mode' : 'Light Mode'}
                    </button>
                  </div>

                  <div style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)', borderRadius: '14px', padding: '18px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    <h4 style={{ fontSize: '0.95rem', color: '#ffffff', margin: 0 }}>Hardware Device Identification</h4>
                    <div style={{ fontSize: '0.82rem', color: '#cbd5e1', wordBreak: 'break-all' }}>
                      Device ID: <code>{getDeviceId()}</code>
                    </div>
                    <div style={{ fontSize: '0.82rem', color: '#34d399' }}>
                      ✓ Hardware Binding Active (Anti-Proxy Protection)
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Mobile Curved Dock Bottom Navigation Bar (Matching Reference UI) */}
      <div className="student-mobile-curved-dock">
        {/* SVG Curved Scoop Notch Background matching reference image 2 */}
        <svg className="student-dock-svg-bg" viewBox="0 0 375 70" preserveAspectRatio="none">
          {/* Main White Dock Body with Smooth Rounded Corners & Shoulders */}
          <path
            d="M 0,26 C 0,16 8,10 20,10 L 130,10 C 142,10 149,14 155,22 C 161,30 172,45 187.5,45 C 203,45 214,30 220,22 C 226,14 233,10 245,10 L 355,10 C 367,10 375,16 375,26 L 375,70 L 0,70 Z"
            fill="#ffffff"
          />
          {/* Top Border Line with Rounded Curvature */}
          <path
            d="M 0,26 C 0,16 8,10 20,10 L 130,10 C 142,10 149,14 155,22 C 161,30 172,45 187.5,45 C 203,45 214,30 220,22 C 226,14 233,10 245,10 L 355,10 C 367,10 375,16 375,26"
            fill="none"
            stroke="#e2e8f0"
            strokeWidth="1.2"
          />
        </svg>

        <div className="student-dock-content">
          {/* Slot 1: Home */}
          <button
            type="button"
            className={`student-dock-item ${activeTab === 'home' ? 'active' : ''}`}
            onClick={() => setActiveTab('home')}
          >
            <Home size={21} strokeWidth={activeTab === 'home' ? 2.4 : 2} />
            <span>Home</span>
          </button>

          {/* Slot 2: Leave */}
          <button
            type="button"
            className={`student-dock-item ${activeTab === 'leave' ? 'active' : ''}`}
            onClick={() => setActiveTab('leave')}
          >
            <FileText size={21} strokeWidth={activeTab === 'leave' ? 2.4 : 2} />
            <span>Leave</span>
          </button>

          {/* Center Elevated Floating Action Button (FAB): Scan / QR */}
          <div className="student-fab-container">
            <button
              type="button"
              className="student-fab-btn"
              onClick={() => {
                setActiveTab('mark-attendance');
                fetchSessionStatus();
                handleGetLocation();
              }}
              title="Mark Attendance & Refresh GPS"
            >
              <ScanQrCode size={22} color="#ffffff" strokeWidth={2.4} />
            </button>
          </div>

          {/* Slot 4: Report */}
          <button
            type="button"
            className={`student-dock-item ${activeTab === 'report' ? 'active' : ''}`}
            onClick={() => setActiveTab('report')}
          >
            <BarChart3 size={20} strokeWidth={activeTab === 'report' ? 2.4 : 2} />
            <span>Report</span>
          </button>

          {/* Slot 5: Profile */}
          <button
            type="button"
            className={`student-dock-item ${activeTab === 'profile' ? 'active' : ''}`}
            onClick={() => setActiveTab('profile')}
          >
            <User size={20} strokeWidth={activeTab === 'profile' ? 2.4 : 2} />
            <span>Profile</span>
          </button>
        </div>
      </div>

      {/* Toast Notification Container */}
      <ToastContainer toasts={toasts} removeToast={removeToast} />

      {/* Attendance Notification Popup */}
      {popMessage && (
        <AttendanceNotification
          type={popMessage.type}
          title={popMessage.title}
          message={popMessage.message}
          duration={3000}
          onClose={() => setPopMessage(null)}
        />
      )}
    </div>
  );
}
