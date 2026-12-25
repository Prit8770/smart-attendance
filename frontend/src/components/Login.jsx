import React, { useState, useEffect } from 'react';
import { User, ShieldAlert, KeyRound, Mail, GraduationCap, ArrowLeft, Eye, EyeOff, ArrowRight } from 'lucide-react';
import { API_BASE_URL, getApiUrl } from '../apiConfig';

export default function Login({ onLoginSuccess, onBack }) {
  // Automatically enforce Dark Theme & pre-warm backend server while user enters credentials
  useEffect(() => {
    document.body.classList.remove('light-theme');
    fetch(getApiUrl('/api/health'), { method: 'GET', cache: 'no-store' }).catch(() => {});
  }, []);

  const [identifier, setIdentifier] = useState('');
  const [showEmail, setShowEmail] = useState(false);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [cooldownTime, setCooldownTime] = useState(0);
  const [staffCooldownTime, setStaffCooldownTime] = useState(0);
  const [staffLockInfo, setStaffLockInfo] = useState(() => ({
    identifier: localStorage.getItem('staff_lockout_user_id') || '',
    accountType: localStorage.getItem('staff_lockout_role') || 'Admin / Faculty'
  }));



  const formatCooldown = (seconds) => {
    if (seconds <= 0) return '00:00';
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  useEffect(() => {
    // Check if browser autofilled credentials on initial render or page switch
    const syncAutofill = () => {
      const u = document.getElementById('username')?.value;
      const p = document.getElementById('password')?.value;
      if (u) setIdentifier(prev => prev || u);
      if (p) setPassword(prev => prev || p);
    };

    syncAutofill();
    const timer1 = setTimeout(syncAutofill, 150);
    const timer2 = setTimeout(syncAutofill, 500);
    return () => {
      clearTimeout(timer1);
      clearTimeout(timer2);
    };
  }, []);

  useEffect(() => {
    const checkLock = () => {
      const now = Date.now();
      const lockUntil = localStorage.getItem('student_lockout_until');
      if (lockUntil) {
        const lockMs = parseInt(lockUntil, 10);
        if (now < lockMs) {
          setCooldownTime(Math.ceil((lockMs - now) / 1000));
        } else {
          setCooldownTime(0);
          localStorage.removeItem('student_lockout_until');
          setError(prev => (prev && (prev.includes('locked') || prev.includes('wait')) ? '' : prev));
        }
      } else {
        setCooldownTime(0);
      }

      const staffLockUntil = localStorage.getItem('staff_lockout_until');
      if (staffLockUntil) {
        const staffLockMs = parseInt(staffLockUntil, 10);
        if (now < staffLockMs) {
          setStaffCooldownTime(Math.ceil((staffLockMs - now) / 1000));
        } else {
          setStaffCooldownTime(0);
          localStorage.removeItem('staff_lockout_until');
          localStorage.removeItem('staff_lockout_user_id');
          localStorage.removeItem('staff_lockout_role');
          setStaffLockInfo({ identifier: '', accountType: 'Admin / Faculty' });
          setError(prev => (prev && (prev.includes('locked') || prev.includes('wait') || prev.includes('attempts')) ? '' : prev));
        }
      } else {
        setStaffCooldownTime(0);
      }
    };

    checkLock();
    const interval = setInterval(checkLock, 1000);
    return () => clearInterval(interval);
  }, []);

  const getOrCreateDeviceId = () => {
    let devId = localStorage.getItem('attendance_device_id');
    if (!devId) {
      const match = document.cookie.match(/(?:^|; )attendance_device_id=([^;]*)/);
      if (match && match[1]) {
        devId = decodeURIComponent(match[1]);
      }
    }
    if (!devId) {
      devId = 'dev_' + Math.random().toString(36).substring(2, 11) + '_' + Date.now();
    }
    try {
      localStorage.setItem('attendance_device_id', devId);
      document.cookie = `attendance_device_id=${encodeURIComponent(devId)}; path=/; max-age=315360000; SameSite=Lax`;
    } catch (e) { }
    return devId;
  };

  const getDeviceFingerprint = () => {
    try {
      const screenDetails = `${window.screen.width}x${window.screen.height}x${window.screen.colorDepth}_${window.devicePixelRatio || 1}`;
      const userAgent = navigator.userAgent || '';
      const lang = navigator.language || '';
      const platform = navigator.platform || '';
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
      const cores = navigator.hardwareConcurrency || '';

      const str = `${screenDetails}|${userAgent}|${lang}|${platform}|${timeZone}|${cores}`;

      let hash = 0;
      for (let i = 0; i < str.length; i++) {
        const char = str.charCodeAt(i);
        hash = (hash << 5) - hash + char;
        hash |= 0;
      }
      return 'fp_' + Math.abs(hash).toString(36);
    } catch (e) {
      return '';
    }
  };

  const handleSubmit = async (e) => {
    if (e && typeof e.preventDefault === 'function') {
      e.preventDefault();
    }
    setError('');

    // DOM Autofill Fallback: Ensure credentials are read even if browser password manager autofilled without firing onChange
    const domUser = document.getElementById('username')?.value || '';
    const domPass = document.getElementById('password')?.value || '';
    const activeId = (identifier || domUser || '').trim();
    const activePass = password || domPass || '';

    // Synchronize React state so UI stays aligned
    if (!identifier && activeId) setIdentifier(activeId);
    if (!password && activePass) setPassword(activePass);

    if (!activeId || !activePass) {
      setError('Please enter your email and password.');
      return;
    }

    setLoading(true);

    const devId = getOrCreateDeviceId();
    const devFp = getDeviceFingerprint();

    const payload = {
      identifier: activeId,
      email: activeId,
      username: activeId,
      password: activePass,
      deviceId: devId,
      deviceFingerprint: devFp
    };

    // Candidate endpoints: proxied route and direct backend port (in local dev) to bypass proxy socket issues
    const endpoints = [getApiUrl('/api/auth/login')];
    if (
      import.meta.env.DEV &&
      !API_BASE_URL &&
      typeof window !== 'undefined' &&
      window.location.port !== '5000'
    ) {
      const directDevEndpoint = `${window.location.protocol}//${window.location.hostname}:5000/api/auth/login`;
      if (!endpoints.includes(directDevEndpoint)) {
        endpoints.push(directDevEndpoint);
      }
    }

    let lastError = null;
    let data = null;
    let stopRetrying = false;

    try {
      let loggedIn = false;

      // Auto-retry loop (up to 3 attempts) to absorb idle proxy socket hangup (ECONNRESET) or initial cold handshake
      for (let attempt = 0; attempt < 3 && !loggedIn && !stopRetrying; attempt++) {
        for (const endpoint of endpoints) {
          try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 12000);

            const response = await fetch(endpoint, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              cache: 'no-store',
              body: JSON.stringify(payload),
              signal: controller.signal
            });
            clearTimeout(timeoutId);

            const rawText = await response.text();
            let parsed = null;
            try {
              if (rawText) parsed = JSON.parse(rawText);
            } catch (pErr) {
              parsed = null;
            }

            // 1. Success condition
            if (response.ok && parsed && parsed.user && parsed.token) {
              localStorage.removeItem('student_lockout_until');
              localStorage.removeItem('student_lockout_user_id');
              localStorage.removeItem('staff_lockout_until');
              localStorage.removeItem('staff_lockout_user_id');
              localStorage.removeItem('staff_lockout_role');
              setStaffCooldownTime(0);
              setStaffLockInfo({ identifier: '', accountType: 'Admin / Faculty' });
              localStorage.setItem('attendance_token', parsed.token);
              localStorage.setItem('attendance_user', JSON.stringify(parsed.user));
              onLoginSuccess(parsed.user, parsed.token);
              loggedIn = true;
              return;
            }

            // 2. Transient gateway / proxy / server errors (502, 503, 504): retry next endpoint / attempt
            if (response.status === 502 || response.status === 503 || response.status === 504) {
              lastError = new Error(
                parsed?.code === 'ECONNREFUSED'
                  ? 'Backend server is offline on port 5000. Please start the backend server and try again.'
                  : (parsed?.error || 'Server connection error. Please check that the backend is running.')
              );
              continue;
            }

            // 3. Legitimate business rejection from backend (e.g. lockout or invalid credentials)
            if (parsed && (parsed.error || parsed.lockedUntil)) {
              data = parsed;
              stopRetrying = true;
              if (data.lockedUntil) {
                const remSec = data.remainingSeconds || Math.max(0, Math.ceil((data.lockedUntil - Date.now()) / 1000));
                if (data.lockType === 'staff') {
                  const accLabel = data.accountType === 'admin' ? 'Admin' : 'Faculty';
                  localStorage.setItem('staff_lockout_until', String(data.lockedUntil));
                  localStorage.setItem('staff_lockout_role', accLabel);
                  if (activeId) localStorage.setItem('staff_lockout_user_id', activeId.toLowerCase());
                  setStaffLockInfo({ identifier: activeId.toLowerCase(), accountType: accLabel });
                  setStaffCooldownTime(remSec);
                } else {
                  localStorage.setItem('student_lockout_until', String(data.lockedUntil));
                  if (activeId) localStorage.setItem('student_lockout_user_id', activeId.toLowerCase());
                  setCooldownTime(remSec);
                }
              }
              lastError = new Error(data.error || 'Login failed. Please check your credentials.');
              break;
            }

            // 4. 401 Unauthorized or 400 Bad Request or 429 Too Many Requests
            if (response.status === 401 || response.status === 400 || response.status === 429) {
              stopRetrying = true;
              lastError = new Error(parsed?.error || 'Invalid Email Address (Gmail) or Password. Please check your credentials.');
              break;
            }

            // 5. Other 5xx / non-JSON HTML error -> retry next endpoint / attempt
            lastError = new Error('Temporary server error. Please try again.');
          } catch (netErr) {
            // Socket drop / connection refused / timeout -> continue to fallback endpoint or next attempt
            lastError = new Error('Cannot connect to backend server. Please ensure the server is running.');
          }
        }

        // If legitimate credential failure or lockout occurred, do not keep retrying
        if (stopRetrying || (lastError && (data?.lockedUntil || lastError.message.includes('Invalid') || lastError.message.includes('password') || lastError.message.includes('locked')))) {
          break;
        }

        // Small 120ms pause before next attempt if transient proxy socket issue
        if (attempt < 2 && !loggedIn) {
          await new Promise((resolve) => setTimeout(resolve, 120));
        }
      }

      if (lastError) {
        throw lastError;
      }

      throw new Error('Login failed. Please check your credentials.');
    } catch (err) {
      setError(err.message || 'Login failed. Please check your credentials.');
    } finally {
      setLoading(false);
    }
  };

  const cleanId = identifier.trim().toLowerCase();
  const isStudentLocked = cooldownTime > 0;
  const isStaffLocked = staffCooldownTime > 0;
  const isCurrentStaffLocked = isStaffLocked && (!staffLockInfo.identifier || cleanId === staffLockInfo.identifier);

  const getDisplayError = () => {
    if (!error) return null;
    if ((cooldownTime > 0 || staffCooldownTime > 0) && (error.includes('locked') || error.includes('wait') || error.includes('tab change'))) {
      return null;
    }
    return error;
  };

  return (
    <div style={styles.container}>
      {/* Decorative Blurs */}
      <div style={styles.blurCircle1}></div>
      <div style={styles.blurCircle2}></div>

      <div className="glass-panel" style={styles.loginCard}>
        {onBack && (
          <button style={styles.backBtn} onClick={onBack} type="button">
            <ArrowLeft size={20} />
          </button>
        )}
        <div style={styles.header}>
          <div style={{
            width: '64px',
            height: '64px',
            background: 'linear-gradient(135deg, #fbbf24, #f59e0b)',
            borderRadius: '16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 16px auto',
            boxShadow: '0 6px 20px rgba(251, 191, 36, 0.4)'
          }}>
            <GraduationCap size={32} color="#001b3d" />
          </div>
          <h2 style={{ fontSize: '1.9rem', fontWeight: '800', margin: '4px 0 6px', color: '#ffffff' }}>Edu<span style={{ color: '#fbbf24' }}>Mark</span></h2>
          <p style={{ color: '#93c5fd', fontSize: '0.9rem', margin: 0 }}>Sign in to access your academic dashboard</p>
        </div>

        {isStudentLocked && (
          <div style={styles.lockoutBanner}>
            <ShieldAlert size={26} color="#fbbf24" style={{ flexShrink: 0 }} />
            <div>
              <div style={{ fontWeight: '700', fontSize: '0.95rem', color: '#fbbf24' }}>
                Student Account Temporarily Locked
              </div>
              <div style={{ fontSize: '0.85rem', color: '#e2e8f0', marginTop: '3px', lineHeight: '1.4' }}>
                Tab changed or app exited. Student login blocked for <span style={{ fontWeight: '800', color: '#fbbf24', fontSize: '1rem' }}>{formatCooldown(cooldownTime)}</span>. <span style={{ color: '#93c5fd', fontSize: '0.82rem', fontWeight: '500' }}>(Admin & Faculty can sign in anytime)</span>
              </div>
            </div>
          </div>
        )}

        {isStaffLocked && (
          <div style={styles.lockoutBanner}>
            <ShieldAlert size={26} color="#f87171" style={{ flexShrink: 0 }} />
            <div>
              <div style={{ fontWeight: '700', fontSize: '0.95rem', color: '#f87171' }}>
                {staffLockInfo.accountType} Account Temporarily Locked
              </div>
              <div style={{ fontSize: '0.85rem', color: '#e2e8f0', marginTop: '3px', lineHeight: '1.4' }}>
                5 wrong password attempts detected{staffLockInfo.identifier ? ` for ${staffLockInfo.identifier}` : ''}. Please wait <span style={{ fontWeight: '800', color: '#fbbf24', fontSize: '1rem' }}>{formatCooldown(staffCooldownTime)}</span> before trying again.
              </div>
            </div>
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          style={styles.form}
          autoComplete="on"
          onFocusCapture={() => {
            const u = document.getElementById('username')?.value;
            const p = document.getElementById('password')?.value;
            if (u) setIdentifier(prev => prev || u);
            if (p) setPassword(prev => prev || p);
          }}
        >
          {getDisplayError() && <div style={styles.errorAlert}>{getDisplayError()}</div>}

          <div style={styles.inputGroup}>
            <label style={{ ...styles.label, fontSize: '0.9rem', fontWeight: '600', color: '#e2e8f0', marginBottom: '8px', display: 'block' }}>
              Email ID (Gmail) <span style={{ color: '#fbbf24' }}>*</span>
            </label>
            <div style={styles.inputWrapper}>
              <Mail size={18} style={styles.inputIcon} />
              <input
                type="text"
                className={`glass-input login-input-with-icon${showEmail ? '' : ' login-masked-input'}`}
                placeholder="Enter Your Email ID (Gmail)"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                required
                autoComplete="username email"
                name="username"
                id="username"
                style={{
                  paddingLeft: '46px',
                  paddingRight: '44px',
                  width: '100%',
                  WebkitTextSecurity: showEmail ? 'none' : 'disc'
                }}
              />
              <button
                type="button"
                onClick={() => setShowEmail(!showEmail)}
                style={{
                  position: 'absolute',
                  right: '12px',
                  background: 'transparent',
                  border: 'none',
                  color: '#94a3b8',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '4px',
                  zIndex: 2
                }}
                title={showEmail ? "Hide Email ID" : "Show Email ID"}
              >
                {showEmail ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          <div style={styles.inputGroup}>
            <label style={{ ...styles.label, fontSize: '0.9rem', fontWeight: '600', color: '#e2e8f0', marginBottom: '8px', display: 'block' }}>
              Password <span style={{ color: '#fbbf24' }}>*</span>
            </label>
            <div style={styles.inputWrapper}>
              <KeyRound size={18} style={styles.inputIcon} />
              <input
                type={showPassword ? 'text' : 'password'}
                className="glass-input login-input-with-icon"
                placeholder="Enter your password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
                name="password"
                id="password"
                style={{ paddingLeft: '46px', paddingRight: '44px', width: '100%' }}
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                style={{
                  position: 'absolute',
                  right: '12px',
                  background: 'transparent',
                  border: 'none',
                  color: '#94a3b8',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '4px',
                  zIndex: 2
                }}
                title={showPassword ? "Hide Password" : "Show Password"}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading || isCurrentStaffLocked}
            style={{
              width: '100%',
              padding: '14px 24px',
              fontSize: '1rem',
              fontWeight: '700',
              borderRadius: '12px',
              border: 'none',
              background: 'linear-gradient(135deg, #fbbf24, #f59e0b)',
              color: '#001b3d',
              cursor: (loading || isCurrentStaffLocked) ? 'not-allowed' : 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              boxShadow: '0 6px 20px rgba(251, 191, 36, 0.4)',
              transition: 'all 0.15s ease',
              opacity: (loading || isCurrentStaffLocked) ? 0.7 : 1,
              marginTop: '10px'
            }}
          >
            {loading ? 'Signing in...' : isCurrentStaffLocked ? (
              <span>Locked ({formatCooldown(staffCooldownTime)})</span>
            ) : (
              <>
                <span>Sign In</span>
                <ArrowRight size={18} />
              </>
            )}
          </button>
        </form>
        <p style={{ marginTop: '65px', textAlign: 'center', fontSize: '0.82rem', color: '#93c5fd', fontWeight: '400', lineHeight: '1.5' }}>
          EduMark © {new Date().getFullYear()} • This Module is Build, Designed, and Devloped by <span style={{ color: '#fbbf24', fontWeight: '800' }}>Dabhi Prit, Jadav Dashrath and <br />Jiya Rampariya</span>
        </p>
      </div>
    </div>
  );
}

const styles = {
  container: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: '100vh',
    width: '100vw',
    position: 'relative',
    padding: '20px',
    overflow: 'hidden',
    background: 'linear-gradient(180deg, #003366 0%, #004080 50%, #003366 100%)'
  },
  blurCircle1: {
    position: 'absolute',
    width: '450px',
    height: '450px',
    borderRadius: '50%',
    background: 'radial-gradient(circle, rgba(0, 64, 128, 0.6) 0%, rgba(0,0,0,0) 70%)',
    top: '-10%',
    left: '-10%',
    zIndex: 0
  },
  blurCircle2: {
    position: 'absolute',
    width: '450px',
    height: '450px',
    borderRadius: '50%',
    background: 'radial-gradient(circle, rgba(0, 51, 102, 0.45) 0%, rgba(0,0,0,0) 70%)',
    bottom: '-10%',
    right: '-10%',
    zIndex: 0
  },
  loginCard: {
    width: '100%',
    maxWidth: '420px',
    padding: '40px 32px',
    zIndex: 1,
    boxShadow: '0 24px 50px rgba(0, 0, 0, 0.35), 0 0 40px rgba(0, 64, 128, 0.25)',
    position: 'relative',
    borderRadius: '24px',
    background: 'rgba(0, 51, 102, 0.35)',
    backdropFilter: 'blur(16px)',
    border: '1px solid rgba(255, 255, 255, 0.12)'
  },
  backBtn: {
    position: 'absolute',
    top: '20px',
    left: '20px',
    background: 'rgba(255, 255, 255, 0.05)',
    border: '1px solid rgba(255, 255, 255, 0.1)',
    color: 'var(--text-secondary)',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '10px',
    borderRadius: '50%',
    transition: 'all 0.3s ease',
  },
  header: {
    textAlign: 'center',
    marginBottom: '32px'
  },
  logoContainer: {
    width: '90px',
    height: '90px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    margin: '0 auto 20px auto',
    background: 'rgba(255, 255, 255, 0.05)',
    borderRadius: '20px',
    padding: '12px',
    boxShadow: 'inset 0 0 20px rgba(255, 255, 255, 0.05), 0 8px 16px rgba(0,0,0,0.1)'
  },
  title: {
    fontFamily: 'var(--font-display)',
    fontWeight: '800',
    fontSize: '2rem',
    color: 'var(--text-primary)',
    marginBottom: '8px',
    letterSpacing: '-0.02em'
  },
  subtitle: {
    fontSize: '0.95rem',
    color: 'var(--text-secondary)',
    fontWeight: '500'
  },
  tabContainer: {
    display: 'flex',
    background: 'rgba(0, 0, 0, 0.15)',
    borderRadius: '12px',
    padding: '6px',
    marginBottom: '32px',
    boxShadow: 'inset 0 2px 4px rgba(0,0,0,0.1)'
  },
  tab: {
    flex: 1,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '8px',
    border: 'none',
    background: 'transparent',
    color: 'var(--text-muted)',
    padding: '12px 8px',
    borderRadius: '8px',
    cursor: 'pointer',
    fontSize: '0.88rem',
    fontWeight: '600',
    transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)'
  },
  activeTab: {
    background: 'linear-gradient(135deg, #fbbf24, #f59e0b)',
    color: '#001b3d',
    fontWeight: '700',
    boxShadow: '0 4px 14px rgba(251, 191, 36, 0.35)',
  },
  form: {
    display: 'flex',
    flexDirection: 'column',
    gap: '24px'
  },
  inputGroup: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px'
  },
  label: {
    fontSize: '0.9rem',
    color: 'var(--text-secondary)',
    fontWeight: '600',
    paddingLeft: '6px'
  },
  inputWrapper: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center'
  },
  inputIcon: {
    position: 'absolute',
    left: '14px',
    color: '#94a3b8',
    pointerEvents: 'none',
    zIndex: 2
  },
  errorAlert: {
    background: 'rgba(251, 191, 36, 0.12)',
    border: '1px solid rgba(251, 191, 36, 0.3)',
    color: '#fbbf24',
    padding: '14px',
    borderRadius: '12px',
    fontSize: '0.9rem',
    textAlign: 'center',
    fontWeight: '500',
    boxShadow: '0 4px 15px rgba(251, 191, 36, 0.15)'
  },
  lockoutBanner: {
    background: 'rgba(251, 191, 36, 0.12)',
    border: '1px solid rgba(251, 191, 36, 0.3)',
    borderRadius: '16px',
    padding: '14px 16px',
    marginBottom: '20px',
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    boxShadow: '0 4px 15px rgba(251, 191, 36, 0.15)'
  }
};
