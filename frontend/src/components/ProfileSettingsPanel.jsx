import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { KeyRound, Mail, Phone, ShieldCheck } from 'lucide-react';
import AdminModalCloseBtn from './AdminModalCloseBtn';
import OtpVerifyModalContent from './OtpVerifyModalContent';

/** Returns 1-2 uppercase initials: first word's first letter + second word's first letter. */
function getNameInitials(fullName) {
  const words = String(fullName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) {
    return `${words[0].charAt(0)}${words[1].charAt(0)}`.toUpperCase();
  }
  if (words.length === 1) {
    return words[0].charAt(0).toUpperCase();
  }
  return 'U';
}

export default function ProfileSettingsPanel({
  user,
  token,
  theme = 'light',
  showToast,
  roleLabel = 'Administrator',
  isFaculty = false,
  isMobile = false,
  styles = {},
  onProfileSynced
}) {
  const currentName = String(user?.name || '').trim();
  const currentEmail = String(user?.email || user?.username || '').trim().toLowerCase();
  const currentMobile = String(user?.mobile || '').trim();
  const displayDept = user?.department
    ? String(user.department).split('||SUB:')[0].trim()
    : '';
  const displayEmpNo = user?.employee_no ? String(user.employee_no).trim() : '';

  const [fullNameInput, setFullNameInput] = useState(currentName);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMessage, setProfileMessage] = useState({ text: '', type: '' });

  // Active sub-form: null | 'email' | 'phone' | 'password'
  const [activeSubForm, setActiveSubForm] = useState(null);
  const [subFormMessage, setSubFormMessage] = useState({ text: '', type: '' });

  // Change Email ID state
  const [newEmailInput, setNewEmailInput] = useState('');
  const [emailOtpState, setEmailOtpState] = useState({
    requested: false,
    sentTo: '',
    targetNewEmail: '',
    sending: false,
    cooldown: 0
  });
  const pendingVerifiedResultRef = useRef(null);

  // Change Phone Number state
  const [newPhoneInput, setNewPhoneInput] = useState('');
  const [phoneOtpState, setPhoneOtpState] = useState({
    requested: false,
    sentTo: '',
    targetNewPhone: '',
    sending: false,
    cooldown: 0
  });

  // Forget / Reset Password state
  const [resetPassForm, setResetPassForm] = useState({
    newPassword: '',
    confirmPassword: ''
  });
  const [passwordOtpState, setPasswordOtpState] = useState({
    requested: false,
    sentTo: '',
    sending: false,
    cooldown: 0
  });

  useEffect(() => {
    setFullNameInput(String(user?.name || '').trim());
  }, [user?.name]);

  useEffect(() => {
    if (emailOtpState.cooldown <= 0) return;
    const t = setTimeout(
      () => setEmailOtpState((prev) => ({ ...prev, cooldown: Math.max(0, prev.cooldown - 1) })),
      1000
    );
    return () => clearTimeout(t);
  }, [emailOtpState.cooldown]);

  useEffect(() => {
    if (phoneOtpState.cooldown <= 0) return;
    const t = setTimeout(
      () => setPhoneOtpState((prev) => ({ ...prev, cooldown: Math.max(0, prev.cooldown - 1) })),
      1000
    );
    return () => clearTimeout(t);
  }, [phoneOtpState.cooldown]);

  useEffect(() => {
    if (passwordOtpState.cooldown <= 0) return;
    const t = setTimeout(
      () => setPasswordOtpState((prev) => ({ ...prev, cooldown: Math.max(0, prev.cooldown - 1) })),
      1000
    );
    return () => clearTimeout(t);
  }, [passwordOtpState.cooldown]);

  useEffect(() => {
    if (!activeSubForm) return undefined;
    document.documentElement.classList.add('profile-modal-scroll-locked');
    document.body.classList.add('profile-modal-scroll-locked');
    const handleEsc = (e) => {
      if (e.key === 'Escape') setActiveSubForm(null);
    };
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('keydown', handleEsc);
      document.documentElement.classList.remove('profile-modal-scroll-locked');
      document.body.classList.remove('profile-modal-scroll-locked');
    };
  }, [activeSubForm]);

  const openSubForm = (mode) => {
    setSubFormMessage({ text: '', type: '' });
    pendingVerifiedResultRef.current = null;
    if (activeSubForm === mode) {
      setActiveSubForm(null);
      return;
    }
    setActiveSubForm(mode);
    if (mode === 'email') {
      setNewEmailInput('');
      setEmailOtpState({ requested: false, sentTo: '', targetNewEmail: '', sending: false, cooldown: 0 });
    } else if (mode === 'phone') {
      setNewPhoneInput(currentMobile);
      setPhoneOtpState({ requested: false, sentTo: '', targetNewPhone: '', sending: false, cooldown: 0 });
    } else if (mode === 'password') {
      setResetPassForm({ newPassword: '', confirmPassword: '' });
      setPasswordOtpState({ requested: false, sentTo: '', sending: false, cooldown: 0 });
    }
  };

  const applyUserUpdate = (updatedUser, updatedToken) => {
    if (onProfileSynced) {
      onProfileSynced(updatedUser, updatedToken);
    } else {
      if (updatedUser) localStorage.setItem('attendance_user', JSON.stringify(updatedUser));
      if (updatedToken) localStorage.setItem('attendance_token', updatedToken);
    }
  };

  const notifyProfileResult = (text, type = 'success') => {
    if (!text) return;
    if (showToast) {
      showToast(text, type === 'danger' ? 'error' : type);
      setProfileMessage({ text: '', type: '' });
    } else {
      setProfileMessage({ text, type });
    }
  };

  // Save basic Full Name update
  const handleSaveBasicName = async (e) => {
    e.preventDefault();
    setProfileMessage({ text: '', type: '' });
    const cleanName = String(fullNameInput || '').trim();
    if (!cleanName) {
      notifyProfileResult('Full Name is required.', 'danger');
      return;
    }
    setProfileSaving(true);
    try {
      const res = await fetch('/api/auth/update-profile', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          name: cleanName,
          email: currentEmail,
          mobile: currentMobile
        })
      });
      const data = await res.json();
      if (res.ok) {
        notifyProfileResult('Profile details saved successfully!', 'success');
        applyUserUpdate(data.user, data.token);
      } else {
        notifyProfileResult(data.error || 'Failed to save profile details.', 'danger');
      }
    } catch (err) {
      console.error('Save name error:', err);
      notifyProfileResult('Network error. Failed to connect to server.', 'danger');
    } finally {
      setProfileSaving(false);
    }
  };

  // Send OTP to CURRENT Gmail for Email Change
  const handleSendEmailOtp = async () => {
    setSubFormMessage({ text: '', type: '' });
    const targetEmail = String(newEmailInput || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
      setSubFormMessage({ text: 'Please enter a valid new Gmail address.', type: 'danger' });
      return;
    }
    if (targetEmail === currentEmail) {
      setSubFormMessage({ text: 'New Gmail must be different from your current Gmail.', type: 'danger' });
      return;
    }

    setEmailOtpState((prev) => ({ ...prev, sending: true }));
    try {
      const res = await fetch('/api/auth/send-settings-otp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ purpose: 'email_change', newEmail: targetEmail })
      });
      const data = await res.json();
      if (res.ok) {
        setEmailOtpState((prev) => ({
          ...prev,
          requested: true,
          sentTo: data.sentTo || currentEmail,
          targetNewEmail: targetEmail,
          sending: false,
          cooldown: data.cooldownSeconds || 45
        }));
      } else {
        setEmailOtpState((prev) => ({
          ...prev,
          sending: false,
          cooldown: data.retryAfterSeconds || prev.cooldown
        }));
        setSubFormMessage({ text: data.error || 'Failed to send verification OTP.', type: 'danger' });
      }
    } catch (err) {
      console.error('Send email OTP error:', err);
      setEmailOtpState((prev) => ({ ...prev, sending: false }));
      setSubFormMessage({ text: 'Network error while sending verification OTP.', type: 'danger' });
    }
  };

  const handleSubmitEmailChange = async (e) => {
    e.preventDefault();
    await handleSendEmailOtp();
  };

  // Auto-verify 4-digit OTP for Email Change
  const verifyEmailChangeOtp = async (code) => {
    try {
      const res = await fetch('/api/auth/update-profile', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          name: String(fullNameInput || currentName).trim() || currentName,
          email: String(emailOtpState.targetNewEmail || newEmailInput || '').trim().toLowerCase(),
          mobile: currentMobile,
          otp: String(code || '').trim()
        })
      });
      const data = await res.json();
      if (res.ok) {
        const msg = `Email updated to ${data.user?.email || newEmailInput} successfully!`;
        applyUserUpdate(data.user, data.token);
        pendingVerifiedResultRef.current = {
          kind: 'email',
          message: msg
        };
        return { ok: true };
      }
      return { ok: false, error: data.error || 'Invalid OTP code. Please try again.' };
    } catch (err) {
      console.error('Change email verify error:', err);
      return { ok: false, error: 'Network error while verifying OTP.' };
    }
  };

  const finishVerifiedEmailChange = () => {
    const res = pendingVerifiedResultRef.current;
    pendingVerifiedResultRef.current = null;
    if (res && res.kind === 'email' && res.message) {
      notifyProfileResult(res.message, 'success');
    }
    setActiveSubForm(null);
    setNewEmailInput('');
    setEmailOtpState({ requested: false, sentTo: '', targetNewEmail: '', sending: false, cooldown: 0 });
  };

  // Send OTP to Registered Gmail for Phone Change
  const handleSendPhoneOtp = async () => {
    setSubFormMessage({ text: '', type: '' });
    const cleanPhone = String(newPhoneInput || '').trim();
    const digitsOnly = cleanPhone.replace(/\D/g, '');
    if (!cleanPhone || digitsOnly.length < 7) {
      setSubFormMessage({ text: 'Please enter a valid mobile number.', type: 'danger' });
      return;
    }
    if (cleanPhone === currentMobile) {
      setSubFormMessage({ text: 'New mobile number must be different from your current phone number.', type: 'danger' });
      return;
    }

    setPhoneOtpState((prev) => ({ ...prev, sending: true }));
    try {
      const res = await fetch('/api/auth/send-settings-otp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ purpose: 'phone_change', newPhone: cleanPhone })
      });
      const data = await res.json();
      if (res.ok) {
        setPhoneOtpState((prev) => ({
          ...prev,
          requested: true,
          sentTo: data.sentTo || currentEmail,
          targetNewPhone: cleanPhone,
          sending: false,
          cooldown: data.cooldownSeconds || 45
        }));
      } else {
        setPhoneOtpState((prev) => ({
          ...prev,
          sending: false,
          cooldown: data.retryAfterSeconds || prev.cooldown
        }));
        setSubFormMessage({ text: data.error || 'Failed to send verification OTP.', type: 'danger' });
      }
    } catch (err) {
      console.error('Send phone OTP error:', err);
      setPhoneOtpState((prev) => ({ ...prev, sending: false }));
      setSubFormMessage({ text: 'Network error while sending verification OTP.', type: 'danger' });
    }
  };

  const handleSubmitPhoneChange = async (e) => {
    e.preventDefault();
    await handleSendPhoneOtp();
  };

  // Auto-verify 4-digit OTP for Phone Change
  const verifyPhoneChangeOtp = async (code) => {
    try {
      const res = await fetch('/api/auth/update-profile', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          name: String(fullNameInput || currentName).trim() || currentName,
          email: currentEmail,
          mobile: String(phoneOtpState.targetNewPhone || newPhoneInput || '').trim(),
          otp: String(code || '').trim()
        })
      });
      const data = await res.json();
      if (res.ok) {
        applyUserUpdate(data.user, data.token);
        pendingVerifiedResultRef.current = {
          kind: 'phone',
          message: 'Mobile number updated successfully!'
        };
        return { ok: true };
      }
      return { ok: false, error: data.error || 'Invalid OTP code. Please try again.' };
    } catch (err) {
      console.error('Change phone verify error:', err);
      return { ok: false, error: 'Network error while verifying OTP.' };
    }
  };

  const finishVerifiedPhoneChange = () => {
    const res = pendingVerifiedResultRef.current;
    pendingVerifiedResultRef.current = null;
    if (res && res.kind === 'phone' && res.message) {
      notifyProfileResult(res.message, 'success');
    }
    setActiveSubForm(null);
    setNewPhoneInput('');
    setPhoneOtpState({ requested: false, sentTo: '', targetNewPhone: '', sending: false, cooldown: 0 });
  };

  // Send OTP to Registered Gmail for Forget Password
  const handleSendForgetPasswordOtp = async () => {
    setSubFormMessage({ text: '', type: '' });
    if (!resetPassForm.newPassword || resetPassForm.newPassword.length < 6) {
      setSubFormMessage({ text: 'New password must be at least 6 characters long.', type: 'danger' });
      return;
    }
    if (resetPassForm.newPassword !== resetPassForm.confirmPassword) {
      setSubFormMessage({ text: 'New password and confirm password do not match.', type: 'danger' });
      return;
    }

    setPasswordOtpState((prev) => ({ ...prev, sending: true }));
    try {
      const res = await fetch('/api/auth/send-settings-otp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ purpose: 'password_reset' })
      });
      const data = await res.json();
      if (res.ok) {
        setPasswordOtpState((prev) => ({
          ...prev,
          requested: true,
          sentTo: data.sentTo || currentEmail,
          sending: false,
          cooldown: data.cooldownSeconds || 45
        }));
      } else {
        setPasswordOtpState((prev) => ({
          ...prev,
          sending: false,
          cooldown: data.retryAfterSeconds || prev.cooldown
        }));
        setSubFormMessage({ text: data.error || 'Failed to send reset OTP.', type: 'danger' });
      }
    } catch (err) {
      console.error('Send password reset OTP error:', err);
      setPasswordOtpState((prev) => ({ ...prev, sending: false }));
      setSubFormMessage({ text: 'Network error while sending reset OTP.', type: 'danger' });
    }
  };

  const handleSubmitForgetPassword = async (e) => {
    e.preventDefault();
    await handleSendForgetPasswordOtp();
  };

  // Auto-verify 4-digit OTP for Forget / Reset Password
  const verifyForgetPasswordOtp = async (code) => {
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          newPassword: resetPassForm.newPassword,
          otp: String(code || '').trim(),
          resetWithOtp: true
        })
      });
      const data = await res.json();
      if (res.ok) {
        const msg = 'Password reset successfully! Your account session stays active.';
        if (data.token) applyUserUpdate(user, data.token);
        pendingVerifiedResultRef.current = {
          kind: 'password',
          message: msg
        };
        return { ok: true };
      }
      return { ok: false, error: data.error || 'Invalid OTP code. Please try again.' };
    } catch (err) {
      console.error('Reset password verify error:', err);
      return { ok: false, error: 'Network error while verifying OTP.' };
    }
  };

  const finishVerifiedPasswordReset = () => {
    const res = pendingVerifiedResultRef.current;
    pendingVerifiedResultRef.current = null;
    if (res && res.kind === 'password' && res.message) {
      notifyProfileResult(res.message, 'success');
    }
    setActiveSubForm(null);
    setResetPassForm({ newPassword: '', confirmPassword: '' });
    setPasswordOtpState({ requested: false, sentTo: '', sending: false, cooldown: 0 });
  };

  const isLightTheme = theme === 'light' || (typeof document !== 'undefined' && Boolean(document.querySelector('.admin-main-wrapper.content-light')));

  const avatarInitials = getNameInitials(fullNameInput || currentName);

  const readonlyFieldStyle = {
    background: isLightTheme ? '#f8fafc' : 'rgba(148, 163, 184, 0.08)',
    border: isLightTheme ? '1.5px solid #e2e8f0' : '1px solid var(--border-light, rgba(148, 163, 184, 0.25))',
    color: isLightTheme ? '#334155' : 'var(--text-primary)',
    cursor: 'default'
  };

  const linkButtonStyle = (isActive) => ({
    background: 'transparent',
    border: 'none',
    padding: '4px 6px',
    cursor: 'pointer',
    fontSize: '0.86rem',
    fontWeight: '700',
    color: isActive ? '#d97706' : '#2563eb',
    textDecoration: 'underline',
    textUnderlineOffset: '3px',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px'
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', gridColumn: '1 / -1' }}>
      {/* MAIN PROFILE CARD */}
      <div
        className="glass-panel"
        style={{
          padding: isMobile ? '22px 16px' : '32px',
          display: 'flex',
          flexDirection: 'column',
          gap: '22px'
        }}
      >
        {/* TOP HEADER: INITIALS AVATAR + NAME + STATUS */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '16px',
            borderBottom: '1px solid var(--border-light, rgba(148, 163, 184, 0.2))',
            paddingBottom: '20px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexWrap: 'wrap' }}>
            <div
              aria-label="Profile Initials Avatar"
              style={{
                width: '60px',
                height: '60px',
                borderRadius: '50%',
                background: 'linear-gradient(135deg, #0f2d6b 0%, #2563eb 100%)',
                color: '#ffffff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '1.35rem',
                fontWeight: '800',
                letterSpacing: '0.5px',
                boxShadow: '0 6px 16px rgba(37, 99, 235, 0.25)',
                flexShrink: 0,
                userSelect: 'none'
              }}
            >
              {avatarInitials}
            </div>

            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <h3 style={{ ...styles.cardTitle, margin: 0, fontSize: '1.22rem' }}>
                  {currentName || roleLabel}
                </h3>
                <span
                  className="status-badge success"
                  style={{ fontSize: '0.75rem', padding: '4px 10px', fontWeight: '700' }}
                >
                  {roleLabel} (Active)
                </span>
              </div>
              <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
                {currentEmail || 'No email linked'}
                {isFaculty && displayDept ? ` • Dept: ${displayDept}` : ''}
                {isFaculty && displayEmpNo ? ` • ID: ${displayEmpNo}` : ''}
              </div>
            </div>
          </div>
        </div>

        {profileMessage.text && profileMessage.type !== 'success' && (
          <div
            style={{
              ...styles.statusAlert,
              ...styles.statusDanger,
              margin: 0
            }}
          >
            {profileMessage.text}
          </div>
        )}

        {/* PROFILE FORM GRID */}
        <form onSubmit={handleSaveBasicName} style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: isMobile ? '1fr' : 'repeat(2, minmax(0, 1fr))',
              gap: '18px 24px'
            }}
          >
            {/* LEFT SECTION */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <div style={{ fontWeight: '700', fontSize: '0.96rem', color: 'var(--text-primary)' }}>
                  Basic Information
                </div>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                  Account identity and registered Gmail
                </div>
              </div>

              <div style={styles.formGroup}>
                <label style={styles.formLabel}>Full Name</label>
                <input
                  type="text"
                  className="glass-input"
                  placeholder="Enter Full Name"
                  value={fullNameInput}
                  onChange={(e) => setFullNameInput(e.target.value)}
                  required
                />
              </div>

              <div style={styles.formGroup}>
                <label style={styles.formLabel}>Email Address</label>
                <input
                  type="email"
                  className="glass-input"
                  style={readonlyFieldStyle}
                  value={currentEmail}
                  readOnly
                />
              </div>
            </div>

            {/* RIGHT SECTION */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <div style={{ fontWeight: '700', fontSize: '0.96rem', color: 'var(--text-primary)' }}>
                  More Information
                </div>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                  Contact number and account role
                </div>
              </div>

              <div style={styles.formGroup}>
                <label style={styles.formLabel}>Mobile Number</label>
                <input
                  type="tel"
                  className="glass-input"
                  style={readonlyFieldStyle}
                  value={currentMobile || 'Not set'}
                  readOnly
                />
              </div>

              <div style={styles.formGroup}>
                <label style={styles.formLabel}>{isFaculty && displayEmpNo ? 'Role & Employee ID' : 'Role'}</label>
                <input
                  type="text"
                  className="glass-input"
                  style={readonlyFieldStyle}
                  value={
                    isFaculty
                      ? `${roleLabel}${displayDept ? ` (${displayDept})` : ''}${displayEmpNo ? ` • ${displayEmpNo}` : ''}`
                      : 'Administrator'
                  }
                  readOnly
                />
              </div>
            </div>
          </div>

          {/* FOOTER ROW: SAVE CHANGES ON LEFT + 3 ACTION LINKS ON RIGHT */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '14px',
              paddingTop: '8px',
              borderTop: '1px solid var(--border-light, rgba(148, 163, 184, 0.18))'
            }}
          >
            <button
              type="submit"
              className="btn"
              disabled={profileSaving}
              style={{
                background: 'linear-gradient(135deg, #f59e0b 0%, #eab308 100%)',
                color: '#ffffff',
                fontWeight: '700',
                padding: '10px 24px',
                borderRadius: '10px',
                border: 'none',
                boxShadow: '0 4px 12px rgba(245, 158, 11, 0.25)',
                cursor: 'pointer'
              }}
            >
              {profileSaving ? 'Saving...' : 'Save Changes'}
            </button>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: isMobile ? '10px 14px' : '18px',
                justifyContent: isMobile ? 'flex-start' : 'flex-end'
              }}
            >
              <button
                type="button"
                style={linkButtonStyle(activeSubForm === 'email')}
                onClick={() => openSubForm('email')}
              >
                <Mail size={14} />
                <span>Change Email ID?</span>
              </button>

              <button
                type="button"
                style={linkButtonStyle(activeSubForm === 'phone')}
                onClick={() => openSubForm('phone')}
              >
                <Phone size={14} />
                <span>Change Phone Number?</span>
              </button>

              <button
                type="button"
                style={linkButtonStyle(activeSubForm === 'password')}
                onClick={() => openSubForm('password')}
              >
                <KeyRound size={14} />
                <span>Forget Password?</span>
              </button>
            </div>
          </div>
        </form>
      </div>

      {/* CENTERED MODAL POPUP (MATCHING ADD STUDENT / ADD FACULTY MODALS) */}
      {activeSubForm && typeof document !== 'undefined' && createPortal(
        <div
          className={`admin-main-wrapper ${isLightTheme ? 'content-light' : ''}`.trim()}
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveSubForm(null);
          }}
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            width: '100vw',
            height: '100vh',
            background: 'transparent',
            backdropFilter: 'blur(5px)',
            WebkitBackdropFilter: 'blur(5px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 999999,
            padding: '16px',
            boxSizing: 'border-box'
          }}
        >
          <div
            className="glass-panel"
            style={{
              width: '100%',
              maxWidth: '500px',
              maxHeight: '85vh',
              display: 'flex',
              flexDirection: 'column',
              padding: isMobile ? '20px 18px' : '24px',
              background: isLightTheme ? 'rgba(255, 255, 255, 0.96)' : undefined,
              boxShadow: '0 20px 40px rgba(0,0,0,0.5)',
              borderRadius: '16px',
              overflow: 'hidden',
              gap: '16px'
            }}
          >
            {(() => {
              const isOtpScreenActive =
                (activeSubForm === 'email' && emailOtpState.requested) ||
                (activeSubForm === 'password' && passwordOtpState.requested) ||
                (activeSubForm === 'phone' && phoneOtpState.requested);
              return (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: isOtpScreenActive ? 'flex-end' : 'space-between',
                    gap: '12px'
                  }}
                >
                  {!isOtpScreenActive && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                      <div
                        style={{
                          width: '38px',
                          height: '38px',
                          borderRadius: '12px',
                          background: activeSubForm === 'password'
                            ? 'linear-gradient(135deg, #9333ea, #7e22ce)'
                            : activeSubForm === 'phone'
                              ? 'linear-gradient(135deg, #10b981, #059669)'
                              : 'linear-gradient(135deg, #f59e0b, #d97706)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          boxShadow: activeSubForm === 'password'
                            ? '0 4px 12px rgba(147, 51, 234, 0.3)'
                            : activeSubForm === 'phone'
                              ? '0 4px 12px rgba(16, 185, 129, 0.3)'
                              : '0 4px 12px rgba(245, 158, 11, 0.3)',
                          flexShrink: 0
                        }}
                      >
                        {activeSubForm === 'email' && <Mail size={20} color="#ffffff" />}
                        {activeSubForm === 'phone' && <Phone size={20} color="#ffffff" />}
                        {activeSubForm === 'password' && <KeyRound size={20} color="#ffffff" />}
                      </div>
                      <div>
                        <h3 style={{ ...styles.modalTitle, margin: 0, textAlign: 'left', fontSize: '1.2rem' }}>
                          {activeSubForm === 'email' && 'Change Email ID'}
                          {activeSubForm === 'phone' && 'Change Phone Number'}
                          {activeSubForm === 'password' && 'Forget / Reset Password'}
                        </h3>
                        <p style={{ margin: '2px 0 0 0', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                          {activeSubForm === 'email' && `OTP will be sent to ${currentEmail}`}
                          {activeSubForm === 'phone' && `OTP will be sent to ${currentEmail}`}
                          {activeSubForm === 'password' && `OTP will be sent to ${currentEmail}`}
                        </p>
                      </div>
                    </div>
                  )}

                  <AdminModalCloseBtn
                    onClick={() => setActiveSubForm(null)}
                    title="Close Form"
                  />
                </div>
              );
            })()}

            {subFormMessage.text && (
              <div
                style={{
                  ...styles.statusAlert,
                  ...(subFormMessage.type === 'success' ? styles.statusSuccess : styles.statusDanger),
                  margin: 0
                }}
              >
                {subFormMessage.text}
              </div>
            )}

            <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {/* MODAL 1: CHANGE EMAIL ID */}
              {activeSubForm === 'email' && (
                emailOtpState.requested ? (
                  <OtpVerifyModalContent
                    titlePrefix="Verify Your"
                    titleAccent="Gmail"
                    maskedTarget={emailOtpState.sentTo || currentEmail}
                    verifiedSubtitle="Your Gmail address has been verified & updated."
                    isLightTheme={isLightTheme}
                    cooldown={emailOtpState.cooldown}
                    resending={emailOtpState.sending}
                    onVerify={verifyEmailChangeOtp}
                    onVerifiedDone={finishVerifiedEmailChange}
                    onResend={handleSendEmailOtp}
                    onBack={() => {
                      setSubFormMessage({ text: '', type: '' });
                      setEmailOtpState((prev) => ({ ...prev, requested: false }));
                    }}
                  />
                ) : (
                  <form onSubmit={handleSubmitEmailChange} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                    <div style={styles.formGroup}>
                      <label style={styles.formLabel}>Current Gmail (OTP Receiver)</label>
                      <input type="email" className="glass-input" style={readonlyFieldStyle} value={currentEmail} readOnly />
                    </div>

                    <div style={styles.formGroup}>
                      <label style={styles.formLabel}>New Gmail Address</label>
                      <input
                        type="email"
                        className="glass-input"
                        autoComplete="off"
                        placeholder="Enter new Gmail address"
                        value={newEmailInput}
                        autoFocus
                        onChange={(e) => setNewEmailInput(e.target.value.toLowerCase())}
                        required
                      />
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '6px', paddingTop: '12px', borderTop: '1px solid var(--border-light, #e2e8f0)' }}>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ flex: 1 }}
                        onClick={() => setActiveSubForm(null)}
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="btn btn-primary"
                        style={{ flex: 1 }}
                        disabled={emailOtpState.sending}
                      >
                        {emailOtpState.sending ? 'Sending OTP...' : 'Send OTP'}
                      </button>
                    </div>
                  </form>
                )
              )}

              {/* MODAL 2: CHANGE PHONE NUMBER */}
              {activeSubForm === 'phone' && (
                phoneOtpState.requested ? (
                  <OtpVerifyModalContent
                    titlePrefix="Verify Your"
                    titleAccent="Number"
                    maskedTarget={phoneOtpState.sentTo || currentEmail}
                    verifiedSubtitle="Your phone number has been verified & updated."
                    isLightTheme={isLightTheme}
                    cooldown={phoneOtpState.cooldown}
                    resending={phoneOtpState.sending}
                    onVerify={verifyPhoneChangeOtp}
                    onVerifiedDone={finishVerifiedPhoneChange}
                    onResend={handleSendPhoneOtp}
                    onBack={() => {
                      setSubFormMessage({ text: '', type: '' });
                      setPhoneOtpState((prev) => ({ ...prev, requested: false }));
                    }}
                  />
                ) : (
                  <form onSubmit={handleSubmitPhoneChange} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                    <div style={styles.formGroup}>
                      <label style={styles.formLabel}>Current Phone Number</label>
                      <input
                        type="text"
                        className="glass-input"
                        style={readonlyFieldStyle}
                        value={currentMobile || 'Not set'}
                        readOnly
                      />
                    </div>

                    <div style={styles.formGroup}>
                      <label style={styles.formLabel}>New Phone Number</label>
                      <input
                        type="tel"
                        className="glass-input"
                        autoComplete="off"
                        placeholder="Enter new phone number"
                        value={newPhoneInput}
                        autoFocus
                        onChange={(e) => setNewPhoneInput(e.target.value)}
                        required
                      />
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '6px', paddingTop: '12px', borderTop: '1px solid var(--border-light, #e2e8f0)' }}>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ flex: 1 }}
                        onClick={() => setActiveSubForm(null)}
                      >
                        Cancel
                      </button>
                      <button type="submit" className="btn btn-primary" style={{ flex: 1 }} disabled={phoneOtpState.sending}>
                        {phoneOtpState.sending ? 'Sending OTP...' : 'Send OTP'}
                      </button>
                    </div>
                  </form>
                )
              )}

              {/* MODAL 3: FORGET PASSWORD */}
              {activeSubForm === 'password' && (
                passwordOtpState.requested ? (
                  <OtpVerifyModalContent
                    titlePrefix="Verify Your"
                    titleAccent="Identity"
                    maskedTarget={passwordOtpState.sentTo || currentEmail}
                    verifiedSubtitle="Your password has been verified & reset."
                    isLightTheme={isLightTheme}
                    cooldown={passwordOtpState.cooldown}
                    resending={passwordOtpState.sending}
                    onVerify={verifyForgetPasswordOtp}
                    onVerifiedDone={finishVerifiedPasswordReset}
                    onResend={handleSendForgetPasswordOtp}
                    onBack={() => {
                      setSubFormMessage({ text: '', type: '' });
                      setPasswordOtpState((prev) => ({ ...prev, requested: false }));
                    }}
                  />
                ) : (
                  <form onSubmit={handleSubmitForgetPassword} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                    <div
                      style={{
                        padding: '10px 14px',
                        borderRadius: '10px',
                        background: isLightTheme ? '#f5f3ff' : 'rgba(147, 51, 234, 0.14)',
                        border: '1px solid rgba(147, 51, 234, 0.25)',
                        fontSize: '0.82rem',
                        color: isLightTheme ? '#4c1d95' : 'var(--text-primary)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px'
                      }}
                    >
                      <ShieldCheck size={17} color="#9333ea" style={{ flexShrink: 0 }} />
                      <span>
                        Choose your new password and click <strong>Send OTP</strong>. A 4-digit verification code will be sent to <strong>{currentEmail}</strong>.
                      </span>
                    </div>

                    <div style={styles.formGroup}>
                      <label style={styles.formLabel}>New Password</label>
                      <input
                        type="password"
                        className="glass-input"
                        placeholder="Enter new password"
                        value={resetPassForm.newPassword}
                        autoFocus
                        onChange={(e) => setResetPassForm((prev) => ({ ...prev, newPassword: e.target.value }))}
                        required
                      />
                    </div>

                    <div style={styles.formGroup}>
                      <label style={styles.formLabel}>Confirm New Password</label>
                      <input
                        type="password"
                        className="glass-input"
                        placeholder="Confirm new password"
                        value={resetPassForm.confirmPassword}
                        onChange={(e) => setResetPassForm((prev) => ({ ...prev, confirmPassword: e.target.value }))}
                        required
                      />
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '6px', paddingTop: '12px', borderTop: '1px solid var(--border-light, #e2e8f0)' }}>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ flex: 1 }}
                        onClick={() => setActiveSubForm(null)}
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="btn btn-primary"
                        style={{ flex: 1 }}
                        disabled={passwordOtpState.sending}
                      >
                        {passwordOtpState.sending ? 'Sending OTP...' : 'Send OTP'}
                      </button>
                    </div>
                  </form>
                )
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
