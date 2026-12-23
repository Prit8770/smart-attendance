import React, { useState, useEffect, useRef, Suspense, lazy } from 'react';
import Login from './components/Login';
import LandingPage from './components/LandingPage';
import PwaInstallPrompt from './components/PwaInstallPrompt';
import PageLoader from './components/PageLoader';
import SmoothScrollManager from './components/SmoothScrollManager';
import { getApiUrl } from './apiConfig';

const AdminDashboard = lazy(() => import('./components/AdminDashboard'));
const StudentDashboard = lazy(() => import('./components/StudentDashboard'));
const FacultyDashboard = lazy(() => import('./components/FacultyDashboard'));

const getNavigationType = () => {
  try {
    const entries = window.performance?.getEntriesByType?.('navigation');
    if (entries && entries.length > 0 && entries[0].type) {
      return entries[0].type;
    }
    if (window.performance?.navigation) {
      if (window.performance.navigation.type === 1) return 'reload';
      if (window.performance.navigation.type === 2) return 'back_forward';
    }
  } catch (e) {}
  return 'navigate';
};

const clearAuthStorage = () => {
  try {
    localStorage.removeItem('attendance_token');
    localStorage.removeItem('attendance_user');
    localStorage.removeItem('attendance_active_role');
  } catch (e) {}
  try {
    sessionStorage.removeItem('student_tab_session');
    sessionStorage.removeItem('student_unload_marker');
  } catch (e) {}
};

const triggerStudentLockoutServer = (studentUser, authToken) => {
  const lockUntil = Date.now() + 3 * 60 * 1000;
  try {
    localStorage.setItem('student_lockout_until', lockUntil.toString());
    let devId = localStorage.getItem('attendance_device_id');
    if (!devId) {
      devId = 'dev_' + Math.random().toString(36).substring(2, 11) + '_' + Date.now();
      localStorage.setItem('attendance_device_id', devId);
    }
    const idVal = studentUser?.email || studentUser?.username || studentUser?.enrollment_no || studentUser?.id || '';
    if (idVal) localStorage.setItem('student_lockout_user_id', String(idVal));

    const payload = JSON.stringify({
      studentId: studentUser?.id,
      identifier: studentUser?.email || studentUser?.username || studentUser?.enrollment_no,
      deviceId: devId,
      durationMs: 3 * 60 * 1000
    });
    const endpoint = getApiUrl('/api/auth/student/lockout');
    fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
      },
      body: payload,
      keepalive: true
    }).catch(() => {
      try {
        if (navigator.sendBeacon) {
          const blob = new Blob([payload], { type: 'application/json' });
          navigator.sendBeacon(endpoint, blob);
        }
      } catch (e) {}
    });
  } catch (e) {}
};

export default function App() {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(null);
  const [initializing, setInitializing] = useState(true);
  const [theme, setTheme] = useState(localStorage.getItem('theme') || 'dark');
  const [showLogin, setShowLogin] = useState(false);
  const [activeRole, setActiveRole] = useState(() => localStorage.getItem('attendance_active_role') || 'admin');
  const sessionEpochRef = useRef(0);
  const userRoleRef = useRef(null);
  userRoleRef.current = user?.role || null;

  useEffect(() => {
    if (theme === 'light') {
      document.body.classList.add('light-theme');
    } else {
      document.body.classList.remove('light-theme');
    }
    localStorage.setItem('theme', theme);
  }, [theme]);

  const toggleTheme = () => {
    setTheme(prev => prev === 'dark' ? 'light' : 'dark');
  };

  // Smoothly dismiss the initial HTML splash loader once React initialization completes
  useEffect(() => {
    if (initializing) return;
    const splashEl = document.getElementById('edumark-splash-loader');
    if (!splashEl) return;

    const minDisplayMs = 1200;
    const startTs = window.__edumarkLoaderStart || Date.now();
    const elapsed = Date.now() - startTs;
    const remaining = Math.max(0, minDisplayMs - elapsed);

    let removeTimer = null;
    const hideTimer = setTimeout(() => {
      splashEl.classList.add('edumark-splash-hide');
      removeTimer = setTimeout(() => {
        if (splashEl.parentNode) splashEl.parentNode.removeChild(splashEl);
      }, 580);
    }, remaining);

    return () => {
      clearTimeout(hideTimer);
      if (removeTimer) clearTimeout(removeTimer);
    };
  }, [initializing]);

  const handleSwitchRole = (newRole) => {
    setActiveRole(newRole);
    localStorage.setItem('attendance_active_role', newRole);
  };

  useEffect(() => {
    // Check if user session exists in localStorage and is valid
    const savedToken = localStorage.getItem('attendance_token');
    const savedUserStr = localStorage.getItem('attendance_user');

    if (savedToken && savedUserStr && !savedToken.startsWith('fallback_admin_token')) {
      let parsedUser = null;
      try {
        parsedUser = JSON.parse(savedUserStr);
      } catch (e) {}

      if (parsedUser && parsedUser.role === 'student') {
        const navType = getNavigationType();
        let unloadMarker = null;
        let hasTabSession = false;
        let lockUntilMs = 0;
        try {
          unloadMarker = sessionStorage.getItem('student_unload_marker');
          hasTabSession = sessionStorage.getItem('student_tab_session') === '1';
          lockUntilMs = parseInt(localStorage.getItem('student_lockout_until') || '0', 10);
        } catch (e) {}

        // If student is already locked out, ensure they cannot stay logged in
        if (lockUntilMs > Date.now()) {
          clearAuthStorage();
          setShowLogin(true);
          setInitializing(false);
          return;
        }

        // Page Refresh (F5 / Ctrl+R / Browser Reload): keep student logged in so updated details load cleanly
        if (navType === 'reload') {
          try {
            sessionStorage.removeItem('student_unload_marker');
            sessionStorage.setItem('student_tab_session', '1');
          } catch (e) {}
        } else if (unloadMarker) {
          // Navigated away to another website in the same tab and came back (Back / URL re-entry): enforce lockout
          triggerStudentLockoutServer(parsedUser, savedToken);
          clearAuthStorage();
          setShowLogin(true);
          setInitializing(false);
          return;
        } else if (!hasTabSession) {
          // Opened a new tab or reopened browser without an active student tab session: require fresh login
          clearAuthStorage();
          setShowLogin(true);
          setInitializing(false);
          return;
        }
      }

      if (parsedUser) {
        setUser(parsedUser);
        setToken(savedToken);
      }

      const bootEpoch = sessionEpochRef.current;

      // Unblock UI immediately for 1-second instant loading
      setInitializing(false);

      fetch(getApiUrl('/api/auth/me'), {
        headers: { Authorization: `Bearer ${savedToken}` }
      })
      .then(res => {
        if (res.ok) return res.json();
        throw new Error('Token expired or invalid');
      })
      .then(data => {
        if (sessionEpochRef.current !== bootEpoch || localStorage.getItem('attendance_token') !== savedToken) {
          return;
        }
        if (data.user) {
          setUser(data.user);
          setToken(savedToken);
          localStorage.setItem('attendance_user', JSON.stringify(data.user));
        } else {
          handleLogout();
        }
      })
      .catch(() => {
        if (sessionEpochRef.current !== bootEpoch) return;
        clearAuthStorage();
        setUser(null);
        setToken(null);
      });
    } else {
      setInitializing(false);
      // Pre-warm backend server while user views Landing / Login page to eliminate cold-start login delay
      fetch(getApiUrl('/api/health'), { method: 'GET', cache: 'no-store' }).catch(() => {});
    }
  }, []);

  const handleLoginSuccess = (loggedInUser, userToken) => {
    sessionEpochRef.current += 1;
    setUser(loggedInUser);
    setToken(userToken);
    if (loggedInUser?.role === 'student') {
      try {
        sessionStorage.setItem('student_tab_session', '1');
        sessionStorage.removeItem('student_unload_marker');
      } catch (e) {}
      setActiveRole('student');
      localStorage.setItem('attendance_active_role', 'student');
    } else if (loggedInUser?.role === 'admin' || loggedInUser?.hasAdminAccess) {
      try {
        sessionStorage.removeItem('student_tab_session');
        sessionStorage.removeItem('student_unload_marker');
      } catch (e) {}
      setActiveRole('admin');
      localStorage.setItem('attendance_active_role', 'admin');
    } else if (loggedInUser?.role === 'faculty') {
      try {
        sessionStorage.removeItem('student_tab_session');
        sessionStorage.removeItem('student_unload_marker');
      } catch (e) {}
      setActiveRole('faculty');
      localStorage.setItem('attendance_active_role', 'faculty');
    }
  };

  const handleUpdateUser = (updatedUser, updatedToken) => {
    setUser(updatedUser);
    localStorage.setItem('attendance_user', JSON.stringify(updatedUser));
    if (updatedToken) {
      setToken(updatedToken);
      localStorage.setItem('attendance_token', updatedToken);
    }
  };

  const handleLogout = async (options = {}) => {
    const { broadcast = true, showLoginView = true } = (options && typeof options === 'object' && !('nativeEvent' in options)) ? options : {};
    sessionEpochRef.current += 1;
    clearAuthStorage();
    setActiveRole('admin');
    setUser(null);
    setToken(null);
    if (showLoginView) {
      setShowLogin(true);
    }
    if (broadcast && typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      try {
        const bc = new BroadcastChannel('attendance_system_sync');
        bc.postMessage({ type: 'STUDENT_FORCE_LOGOUT' });
        bc.close();
      } catch (e) {}
    }
  };

  // Real-time synchronization for role changes & session updates
  useEffect(() => {
    if (!token) return;

    const refreshUserRole = async () => {
      const reqEpoch = sessionEpochRef.current;
      const activeToken = localStorage.getItem('attendance_token');
      if (!activeToken || activeToken !== token) {
        handleLogout({ broadcast: false });
        return;
      }
      try {
        const res = await fetch(getApiUrl('/api/auth/me'), {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (sessionEpochRef.current !== reqEpoch || localStorage.getItem('attendance_token') !== token) {
          return;
        }
        if (res.ok) {
          const data = await res.json();
          if (sessionEpochRef.current !== reqEpoch || localStorage.getItem('attendance_token') !== token) {
            return;
          }
          if (data && data.user) {
            setUser(prev => {
              const prevStr = JSON.stringify(prev);
              const nextStr = JSON.stringify(data.user);
              if (prevStr !== nextStr) {
                localStorage.setItem('attendance_user', nextStr);
                return data.user;
              }
              return prev;
            });
          }
        } else if (res.status === 401 || res.status === 403) {
          handleLogout();
        }
      } catch (e) {
        console.error('Error refreshing user role in App:', e);
      }
    };

    // 1. Same-browser BroadcastChannel (0ms delay)
    let bc = null;
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      try {
        bc = new BroadcastChannel('attendance_system_sync');
        bc.onmessage = (msg) => {
          if (!msg || !msg.data) return;
          if (msg.data.type === 'STUDENT_FORCE_LOGOUT' && userRoleRef.current === 'student') {
            handleLogout({ broadcast: false });
            return;
          }
          if (msg.data.type === 'DATA_CHANGED' || msg.data.type === 'FACULTY_CHANGED') {
            refreshUserRole();
          }
        };
      } catch (e) {}
    }

    // 2. Cross-tab localStorage sync (log out other open student tabs immediately)
    const handleStorageChange = (e) => {
      if (e.key === 'attendance_token' && !e.newValue) {
        handleLogout({ broadcast: false });
      } else if (
        e.key === 'student_lockout_until' &&
        e.newValue &&
        userRoleRef.current === 'student' &&
        parseInt(e.newValue, 10) > Date.now()
      ) {
        handleLogout({ broadcast: false });
      }
    };
    window.addEventListener('storage', handleStorageChange);

    // 3. Server-Sent Events (SSE) across browsers/devices
    let eventSource = null;
    if (typeof window !== 'undefined' && 'EventSource' in window) {
      try {
        eventSource = new EventSource(getApiUrl('/api/sync/events'));
        eventSource.onmessage = (e) => {
          try {
            const data = JSON.parse(e.data);
            if (data && (data.type === 'DATA_CHANGED' || data.type === 'FACULTY_CHANGED')) {
              refreshUserRole();
            }
          } catch (err) {}
        };
      } catch (e) {}
    }

    window.addEventListener('app_data_changed', refreshUserRole);
    window.addEventListener('focus', refreshUserRole);

    return () => {
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('app_data_changed', refreshUserRole);
      window.removeEventListener('focus', refreshUserRole);
      if (bc) bc.close();
      if (eventSource) eventSource.close();
    };
  }, [token]);

  const isPrimaryAdmin = user?.isPrimaryAdmin === true || user?.email === 'admin@ljcca.edu' || String(user?.id) === '78' || user?.id === 'admin_primary';
  const userRoles = Array.isArray(user?.roles) ? user.roles : (user?.role ? [user.role] : []);
  
  // Clean, accurate role computation
  const isStudent = user?.role === 'student' || (!userRoles.includes('admin') && !userRoles.includes('faculty') && !user?.isFacultyUser && !user?.hasAdminAccess && !isPrimaryAdmin);

  const hasAdminRole = !isStudent && (isPrimaryAdmin || userRoles.includes('admin') || user?.hasAdminAccess === true);
  const hasFacultyRole = !isStudent && (isPrimaryAdmin 
    ? (userRoles.includes('faculty') || user?.hasFacultyAccess === true) 
    : (userRoles.includes('faculty') || user?.isFacultyUser === true || user?.role === 'faculty'));
  
  // Can switch role only if user has BOTH Admin and Faculty roles active
  const canSwitchRole = hasAdminRole && hasFacultyRole;

  // If admin access was revoked and user was currently in admin mode, kick back to faculty immediately
  useEffect(() => {
    if (user && !isStudent && !isPrimaryAdmin && !hasAdminRole && activeRole === 'admin') {
      setActiveRole('faculty');
      localStorage.setItem('attendance_active_role', 'faculty');
    }
  }, [hasAdminRole, activeRole, isPrimaryAdmin, isStudent, user]);

  let effectiveRole = 'student';
  if (isStudent) {
    effectiveRole = 'student';
  } else if (canSwitchRole) {
    effectiveRole = (activeRole === 'admin') ? 'admin' : 'faculty';
  } else if (hasAdminRole) {
    effectiveRole = 'admin';
  } else if (hasFacultyRole) {
    effectiveRole = 'faculty';
  }

  return (
    <>
      <SmoothScrollManager />
      {initializing ? (
        <PageLoader message="Attendance Management System" />
      ) : (
        <div style={styles.container}>
          {!user ? (
            !showLogin ? (
              <>
                <LandingPage onGetStarted={() => setShowLogin(true)} />
                <PwaInstallPrompt />
              </>
            ) : (
              <Login onLoginSuccess={handleLoginSuccess} onBack={() => setShowLogin(false)} />
            )
          ) : (
            <Suspense
              fallback={<PageLoader message="Attendance Management System" />}
            >
              {effectiveRole === 'admin' ? (
                <AdminDashboard
                  user={user}
                  token={token}
                  onLogout={handleLogout}
                  theme={theme}
                  toggleTheme={toggleTheme}
                  onUpdateUser={handleUpdateUser}
                  onSwitchRole={handleSwitchRole}
                  activeRole="admin"
                  canSwitchRole={canSwitchRole}
                />
              ) : effectiveRole === 'faculty' ? (
                <FacultyDashboard
                  user={{
                    ...user,
                    role: 'faculty',
                    hasAdminAccess: hasAdminRole,
                    canSwitchRole: canSwitchRole,
                    roles: userRoles,
                    originalRole: hasAdminRole ? 'admin' : 'faculty',
                    name: user.name || (isPrimaryAdmin ? 'Administrative' : 'Faculty Member'),
                    email: user.email || (isPrimaryAdmin ? 'admin@ljcca.edu' : '')
                  }}
                  token={token}
                  onLogout={handleLogout}
                  theme={theme}
                  toggleTheme={toggleTheme}
                  onUpdateUser={handleUpdateUser}
                  onSwitchRole={handleSwitchRole}
                  activeRole="faculty"
                  canSwitchRole={canSwitchRole}
                />
              ) : (
                <StudentDashboard
                  user={user}
                  token={token}
                  onLogout={handleLogout}
                  theme={theme}
                  toggleTheme={toggleTheme}
                  onUpdateUser={handleUpdateUser}
                />
              )}
            </Suspense>
          )}
        </div>
      )}
    </>
  );
}

const styles = {
  container: {
    minHeight: '100vh',
    width: '100vw',
    overflowX: 'clip'
  }
};
