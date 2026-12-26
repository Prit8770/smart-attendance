import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Lock, Mail, ShieldCheck } from 'lucide-react';

const CONFETTI_PARTICLES = [
  { tx: '-88px', ty: '-72px', color: '#22c55e', shape: 'circle', size: 8, delay: '0ms' },
  { tx: '84px', ty: '-68px', color: '#38bdf8', shape: 'square', size: 7, delay: '30ms' },
  { tx: '-105px', ty: '-14px', color: '#60a5fa', shape: 'square', size: 9, delay: '50ms' },
  { tx: '108px', ty: '-18px', color: '#4ade80', shape: 'circle', size: 8, delay: '20ms' },
  { tx: '-76px', ty: '64px', color: '#4ade80', shape: 'square', size: 8, delay: '40ms' },
  { tx: '78px', ty: '68px', color: '#38bdf8', shape: 'circle', size: 9, delay: '60ms' },
  { tx: '-28px', ty: '-94px', color: '#a7f3d0', shape: 'square', size: 6, delay: '25ms' },
  { tx: '34px', ty: '-96px', color: '#22c55e', shape: 'circle', size: 7, delay: '45ms' },
  { tx: '-44px', ty: '92px', color: '#93c5fd', shape: 'circle', size: 7, delay: '35ms' },
  { tx: '48px', ty: '90px', color: '#22c55e', shape: 'square', size: 8, delay: '55ms' },
  { tx: '-118px', ty: '34px', color: '#bae6fd', shape: 'circle', size: 6, delay: '70ms' },
  { tx: '116px', ty: '30px', color: '#34d399', shape: 'square', size: 7, delay: '15ms' },
  { tx: '0px', ty: '-108px', color: '#38bdf8', shape: 'circle', size: 7, delay: '40ms' },
  { tx: '0px', ty: '106px', color: '#4ade80', shape: 'square', size: 7, delay: '50ms' }
];

const getVerifiedPalette = (isLightTheme) => (
  isLightTheme
    ? {
        textPrimary: '#0f172a',
        textSecondary: '#475569',
        greenAccent: '#16a34a',
        greenGlow: 'rgba(34, 197, 94, 0.25)',
        greenBoxBg: '#f0fdf4'
      }
    : {
        textPrimary: '#f8fafc',
        textSecondary: '#94a3b8',
        greenAccent: '#22c55e',
        greenGlow: 'rgba(34, 197, 94, 0.35)',
        greenBoxBg: 'rgba(20, 83, 45, 0.35)'
      }
);

export function VerifiedSuccessView({
  titleLead = 'Verified',
  titleAccent = 'Successfully',
  subtitle = 'Your account has been verified.',
  footerLabel = 'Verified and Secure',
  isLightTheme = true
}) {
  const palette = getVerifiedPalette(isLightTheme);
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        textAlign: 'center',
        padding: '10px 4px 8px',
        gap: '14px'
      }}
    >
      <div
        style={{
          width: '44px',
          height: '44px',
          borderRadius: '12px',
          background: palette.greenBoxBg,
          border: `1.5px solid ${palette.greenAccent}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          boxShadow: `0 0 18px ${palette.greenGlow}`
        }}
      >
        <ShieldCheck size={22} color={palette.greenAccent} />
      </div>

      <div className="otp-v2-fade-up" style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
        <h3 style={{ margin: 0, fontSize: '1.4rem', fontWeight: '800', color: palette.textPrimary }}>
          {titleLead} <span style={{ color: palette.greenAccent }}>{titleAccent}</span>
        </h3>
        <p style={{ margin: 0, fontSize: '0.84rem', color: palette.textSecondary, lineHeight: 1.45 }}>
          {subtitle}<br />
          You&apos;re all set to continue.
        </p>
      </div>

      <div
        style={{
          position: 'relative',
          width: '100%',
          minHeight: '140px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '16px',
          overflow: 'visible'
        }}
      >
        <div style={{ position: 'relative', width: '62px', height: '62px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div
            className="otp-v2-ring-expand"
            style={{
              position: 'absolute',
              inset: '-16px',
              borderRadius: '24px',
              border: `1.5px solid ${palette.greenAccent}`,
              pointerEvents: 'none'
            }}
          />

          {CONFETTI_PARTICLES.map((p, idx) => (
            <span
              key={idx}
              className="otp-v2-confetti"
              style={{
                position: 'absolute',
                width: `${p.size}px`,
                height: `${p.size}px`,
                background: p.color,
                borderRadius: p.shape === 'circle' ? '50%' : '2px',
                '--tx': p.tx,
                '--ty': p.ty,
                animationDelay: p.delay,
                pointerEvents: 'none'
              }}
            />
          ))}

          <div
            className="otp-v2-check-pop"
            style={{
              width: '56px',
              height: '56px',
              borderRadius: '16px',
              background: palette.greenBoxBg,
              border: `2px solid ${palette.greenAccent}`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: `0 0 24px ${palette.greenGlow}`,
              zIndex: 2
            }}
          >
            <Check size={28} color={palette.greenAccent} strokeWidth={3} />
          </div>
        </div>

        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            fontSize: '0.84rem',
            fontWeight: '700',
            color: palette.greenAccent
          }}
        >
          <Lock size={14} />
          <span>{footerLabel}</span>
        </div>
      </div>
    </div>
  );
}

export default function OtpVerifyModalContent({
  titlePrefix = 'Verify Your',
  titleAccent = 'Gmail',
  maskedTarget = '',
  verifiedSubtitle = 'Your account has been verified.',
  isLightTheme = true,
  cooldown = 0,
  resending = false,
  onVerify,
  onVerifiedDone,
  onResend,
  onBack
}) {
  const [digits, setDigits] = useState(['', '', '', '']);
  const [activeIdx, setActiveIdx] = useState(0);
  // 'enter' | 'connecting' | 'collapsing' | 'verified'
  const [phase, setPhase] = useState('enter');
  const [errorText, setErrorText] = useState('');
  const [shakeTick, setShakeTick] = useState(0);
  const inputRefs = useRef([]);
  const isMountedRef = useRef(true);
  const verifyingRef = useRef(false);
  const doneTimerRef = useRef(null);

  useEffect(() => {
    isMountedRef.current = true;
    const t = setTimeout(() => {
      inputRefs.current[0]?.focus();
    }, 60);
    return () => {
      isMountedRef.current = false;
      clearTimeout(t);
      if (doneTimerRef.current) clearTimeout(doneTimerRef.current);
    };
  }, []);

  const triggerVerify = async (code) => {
    if (verifyingRef.current) return;
    verifyingRef.current = true;
    setErrorText('');
    setPhase('connecting');

    const minAnimDelay = new Promise((r) => setTimeout(r, 1550));
    try {
      const [result] = await Promise.all([onVerify(code), minAnimDelay]);
      if (!isMountedRef.current) return;

      if (result && result.ok) {
        setPhase('collapsing');
        setTimeout(() => {
          if (!isMountedRef.current) return;
          setPhase('verified');
          doneTimerRef.current = setTimeout(() => {
            if (!isMountedRef.current) return;
            verifyingRef.current = false;
            onVerifiedDone?.();
          }, 1850);
        }, 320);
      } else {
        verifyingRef.current = false;
        setPhase('enter');
        setErrorText(result?.error || 'Invalid OTP code. Please try again.');
        setDigits(['', '', '', '']);
        setActiveIdx(0);
        setShakeTick((n) => n + 1);
        setTimeout(() => inputRefs.current[0]?.focus(), 60);
      }
    } catch (err) {
      if (!isMountedRef.current) return;
      verifyingRef.current = false;
      setPhase('enter');
      setErrorText(err?.message || 'Verification failed. Please try again.');
      setDigits(['', '', '', '']);
      setActiveIdx(0);
      setShakeTick((n) => n + 1);
      setTimeout(() => inputRefs.current[0]?.focus(), 60);
    }
  };

  const handleDigitChange = (idx, rawVal) => {
    if (phase !== 'enter') return;
    const onlyNums = String(rawVal || '').replace(/\D/g, '');

    if (onlyNums.length > 1) {
      // Handle full/partial paste into any slot
      const next = [...digits];
      let writeIdx = idx;
      for (const ch of onlyNums) {
        if (writeIdx >= 4) break;
        next[writeIdx] = ch;
        writeIdx += 1;
      }
      setDigits(next);
      setErrorText('');
      if (next.every((d) => /^\d$/.test(d))) {
        triggerVerify(next.join(''));
      } else {
        const focusTarget = Math.min(3, writeIdx);
        setActiveIdx(focusTarget);
        inputRefs.current[focusTarget]?.focus();
      }
      return;
    }

    const ch = onlyNums;
    const next = [...digits];
    next[idx] = ch;
    setDigits(next);
    setErrorText('');

    if (ch) {
      if (idx < 3) {
        setActiveIdx(idx + 1);
        inputRefs.current[idx + 1]?.focus();
      } else if (next.every((d) => /^\d$/.test(d))) {
        triggerVerify(next.join(''));
      }
    }
  };

  const handleKeyDown = (idx, e) => {
    if (phase !== 'enter') return;
    if (e.key === 'Backspace') {
      e.preventDefault();
      const next = [...digits];
      if (next[idx]) {
        next[idx] = '';
        setDigits(next);
        setActiveIdx(idx);
      } else if (idx > 0) {
        next[idx - 1] = '';
        setDigits(next);
        setActiveIdx(idx - 1);
        inputRefs.current[idx - 1]?.focus();
      }
    } else if (e.key === 'ArrowLeft' && idx > 0) {
      e.preventDefault();
      setActiveIdx(idx - 1);
      inputRefs.current[idx - 1]?.focus();
    } else if (e.key === 'ArrowRight' && idx < 3) {
      e.preventDefault();
      setActiveIdx(idx + 1);
      inputRefs.current[idx + 1]?.focus();
    }
  };

  const handlePaste = (e) => {
    if (phase !== 'enter') return;
    const pasted = (e.clipboardData?.getData('text') || '').replace(/\D/g, '').slice(0, 4);
    if (!pasted) return;
    e.preventDefault();
    const next = ['', '', '', ''];
    for (let i = 0; i < pasted.length; i++) {
      next[i] = pasted[i];
    }
    setDigits(next);
    setErrorText('');
    if (next.every((d) => /^\d$/.test(d))) {
      triggerVerify(next.join(''));
    } else {
      const nextFocus = Math.min(3, pasted.length);
      setActiveIdx(nextFocus);
      inputRefs.current[nextFocus]?.focus();
    }
  };

  const stageBoxPositions = useMemo(() => {
    // Container width = 244px, box = 52x56 -> centered X for 2x2 is 56 & 136; center converge is (96, 38)
    if (phase === 'collapsing') {
      return [
        { x: 96, y: 38, scale: 0.45, opacity: 0 },
        { x: 96, y: 38, scale: 0.45, opacity: 0 },
        { x: 96, y: 38, scale: 0.45, opacity: 0 },
        { x: 96, y: 38, scale: 0.45, opacity: 0 }
      ];
    }
    if (phase === 'connecting') {
      return [
        { x: 56, y: 4, scale: 1, opacity: 1 },
        { x: 136, y: 4, scale: 1, opacity: 1 },
        { x: 56, y: 80, scale: 1, opacity: 1 },
        { x: 136, y: 80, scale: 1, opacity: 1 }
      ];
    }
    // 'enter': 1x4 horizontal row centered vertically
    return [
      { x: 0, y: 42, scale: 1, opacity: 1 },
      { x: 64, y: 42, scale: 1, opacity: 1 },
      { x: 128, y: 42, scale: 1, opacity: 1 },
      { x: 192, y: 42, scale: 1, opacity: 1 }
    ];
  }, [phase]);

  const palette = useMemo(() => (
    isLightTheme
      ? {
          textPrimary: '#0f172a',
          textSecondary: '#475569',
          accentBlue: '#0284c7',
          accentGlow: 'rgba(2, 132, 199, 0.25)',
          boxBg: '#ffffff',
          boxBorder: '#cbd5e1',
          boxFilledBorder: '#f59e0b',
          topBadgeBg: '#eff6ff',
          topBadgeBorder: '#bae6fd',
          topBadgeIcon: '#0284c7',
          greenAccent: '#16a34a',
          greenGlow: 'rgba(34, 197, 94, 0.25)',
          greenBoxBg: '#f0fdf4'
        }
      : {
          textPrimary: '#f8fafc',
          textSecondary: '#94a3b8',
          accentBlue: '#38bdf8',
          accentGlow: 'rgba(56, 189, 248, 0.35)',
          boxBg: 'rgba(0, 24, 52, 0.78)',
          boxBorder: 'rgba(255, 255, 255, 0.22)',
          boxFilledBorder: '#fbbf24',
          topBadgeBg: 'rgba(56, 189, 248, 0.14)',
          topBadgeBorder: 'rgba(56, 189, 248, 0.35)',
          topBadgeIcon: '#38bdf8',
          greenAccent: '#22c55e',
          greenGlow: 'rgba(34, 197, 94, 0.35)',
          greenBoxBg: 'rgba(20, 83, 45, 0.35)'
        }
  ), [isLightTheme]);

  const isMorphingGrid = phase === 'connecting' || phase === 'collapsing';

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        textAlign: 'center',
        padding: '8px 4px 6px',
        gap: '14px'
      }}
    >
      {/* TOP ICON SQUIRCLE BADGE */}
      <div
        style={{
          width: '44px',
          height: '44px',
          borderRadius: '12px',
          background: phase === 'verified' ? palette.greenBoxBg : palette.topBadgeBg,
          border: `1.5px solid ${phase === 'verified' ? palette.greenAccent : palette.topBadgeBorder}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          transition: 'all 0.35s ease',
          boxShadow: phase === 'verified'
            ? `0 0 18px ${palette.greenGlow}`
            : `0 0 14px ${palette.accentGlow}`
        }}
      >
        {phase === 'verified' ? (
          <ShieldCheck size={22} color={palette.greenAccent} />
        ) : (
          <Mail size={20} color={palette.topBadgeIcon} />
        )}
      </div>

      {/* HEADING & SUBTITLE */}
      {phase === 'verified' ? (
        <div className="otp-v2-fade-up" style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <h3 style={{ margin: 0, fontSize: '1.4rem', fontWeight: '800', color: palette.textPrimary }}>
            Verified <span style={{ color: palette.greenAccent }}>Successfully</span>
          </h3>
          <p style={{ margin: 0, fontSize: '0.84rem', color: palette.textSecondary, lineHeight: 1.45 }}>
            {verifiedSubtitle}<br />
            You&apos;re all set to continue.
          </p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <h3 style={{ margin: 0, fontSize: '1.35rem', fontWeight: '800', color: palette.textPrimary }}>
            {titlePrefix} <span style={{ color: palette.accentBlue }}>{titleAccent}</span>
          </h3>
          <p style={{ margin: 0, fontSize: '0.83rem', color: palette.textSecondary, lineHeight: 1.45 }}>
            We&apos;ve sent a 4-digit code to <strong style={{ color: palette.textPrimary }}>{maskedTarget}</strong>.<br />
            It&apos;ll auto-verify once entered.
          </p>
        </div>
      )}

      {/* STAGE AREA: 6 DIGIT BOXES -> 3x2 CONNECTED GRID -> COLLAPSE -> CHECKMARK + CONFETTI */}
      {phase === 'verified' ? (
        <div
          style={{
            position: 'relative',
            width: '100%',
            minHeight: '140px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '16px',
            overflow: 'visible'
          }}
        >
          {/* Expanding green ring + confetti burst */}
          <div style={{ position: 'relative', width: '62px', height: '62px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <div
              className="otp-v2-ring-expand"
              style={{
                position: 'absolute',
                inset: '-16px',
                borderRadius: '24px',
                border: `1.5px solid ${palette.greenAccent}`,
                pointerEvents: 'none'
              }}
            />

            {CONFETTI_PARTICLES.map((p, idx) => (
              <span
                key={idx}
                className="otp-v2-confetti"
                style={{
                  position: 'absolute',
                  width: `${p.size}px`,
                  height: `${p.size}px`,
                  background: p.color,
                  borderRadius: p.shape === 'circle' ? '50%' : '2px',
                  '--tx': p.tx,
                  '--ty': p.ty,
                  animationDelay: p.delay,
                  pointerEvents: 'none'
                }}
              />
            ))}

            <div
              className="otp-v2-check-pop"
              style={{
                width: '56px',
                height: '56px',
                borderRadius: '16px',
                background: palette.greenBoxBg,
                border: `2px solid ${palette.greenAccent}`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: `0 0 24px ${palette.greenGlow}`,
                zIndex: 2
              }}
            >
              <Check size={28} color={palette.greenAccent} strokeWidth={3} />
            </div>
          </div>

          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '0.84rem',
              fontWeight: '700',
              color: palette.greenAccent
            }}
          >
            <Lock size={14} />
            <span>Verified and Secure</span>
          </div>
        </div>
      ) : (
        <div
          key={shakeTick}
          className={errorText ? 'otp-v2-shake' : ''}
          style={{
            position: 'relative',
            margin: '8px auto 4px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '12px'
          }}
        >
          {/* OTP DIGIT BOXES (Smooth 2D GPU glide: 1x4 horizontal row -> 2x2 connected square -> center collapse) */}
          <div
            style={{
              position: 'relative',
              width: '244px',
              height: '140px',
              margin: '0 auto'
            }}
          >
            {/* Glowing square circuit lines connecting 2x2 centers: (82,32), (162,32), (82,108), (162,108) */}
            {isMorphingGrid && (
              <svg
                width="244"
                height="140"
                viewBox="0 0 244 140"
                style={{
                  position: 'absolute',
                  inset: 0,
                  pointerEvents: 'none',
                  opacity: phase === 'collapsing' ? 0 : 1,
                  transition: 'opacity 0.22s ease',
                  zIndex: 0
                }}
              >
                {/* Sequential clockwise/linked trace matching the video */}
                <line x1="82" y1="32" x2="82" y2="108" stroke={palette.accentBlue} strokeWidth="2.2" strokeLinecap="round" className="otp-v2-line-draw otp-v2-line-1" />
                <line x1="82" y1="32" x2="162" y2="32" stroke={palette.accentBlue} strokeWidth="2.2" strokeLinecap="round" className="otp-v2-line-draw otp-v2-line-2" />
                <line x1="162" y1="32" x2="162" y2="108" stroke={palette.accentBlue} strokeWidth="2.2" strokeLinecap="round" className="otp-v2-line-draw otp-v2-line-3" />
                <line x1="162" y1="108" x2="82" y2="108" stroke={palette.accentBlue} strokeWidth="2.2" strokeLinecap="round" className="otp-v2-line-draw otp-v2-line-4" />
              </svg>
            )}

            {digits.map((digit, idx) => {
              const isFocused = phase === 'enter' && activeIdx === idx;
              const hasValue = Boolean(digit);
              const pos = stageBoxPositions[idx] || { x: 0, y: 42, scale: 1, opacity: 1 };
              return (
                <div
                  key={idx}
                  onClick={() => {
                    if (phase !== 'enter') return;
                    setActiveIdx(idx);
                    inputRefs.current[idx]?.focus();
                  }}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '52px',
                    height: '56px',
                    transform: `translate3d(${pos.x}px, ${pos.y}px, 0) scale(${pos.scale})`,
                    opacity: pos.opacity,
                    borderRadius: '13px',
                    overflow: 'hidden',
                    background: errorText
                      ? '#ef4444'
                      : isFocused
                        ? palette.accentBlue
                        : isMorphingGrid
                          ? (isLightTheme ? '#bae6fd' : 'rgba(56, 189, 248, 0.22)')
                          : hasValue
                            ? palette.boxFilledBorder
                            : palette.boxBorder,
                    boxShadow: isFocused
                      ? `0 0 0 3px ${palette.accentGlow}`
                      : isMorphingGrid
                        ? `0 0 12px ${palette.accentGlow}`
                        : 'none',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: phase === 'enter' ? 'text' : 'default',
                    transition: 'transform 0.38s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.28s ease, box-shadow 0.2s ease',
                    zIndex: 1
                  }}
                >
                  {/* Rotating glowing light beam around each box's perimeter during 2x2 verification */}
                  {isMorphingGrid && <span className="otp-v2-orbit-beam" />}

                  {/* Inner card surface leaving a crisp 2px animated border rim */}
                  <div
                    style={{
                      position: 'relative',
                      width: '48px',
                      height: '52px',
                      borderRadius: '11px',
                      background: palette.boxBg,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      zIndex: 1
                    }}
                  >
                    <input
                      ref={(el) => { inputRefs.current[idx] = el; }}
                      type="text"
                      inputMode="numeric"
                      autoComplete={idx === 0 ? 'one-time-code' : 'off'}
                      aria-label={`OTP digit ${idx + 1}`}
                      className="otp-v2-digit-input"
                      value={digit}
                      disabled={phase !== 'enter'}
                      onFocus={() => setActiveIdx(idx)}
                      onChange={(e) => handleDigitChange(idx, e.target.value)}
                      onKeyDown={(e) => handleKeyDown(idx, e)}
                      onPaste={handlePaste}
                      style={{
                        width: '100%',
                        height: '100%',
                        background: 'transparent',
                        border: 'none',
                        outline: 'none',
                        boxShadow: 'none',
                        textAlign: 'center',
                        fontSize: '1.25rem',
                        fontWeight: '800',
                        color: palette.textPrimary,
                        opacity: phase === 'collapsing' ? 0 : 1,
                        transition: 'opacity 0.18s ease',
                        caretColor: 'transparent',
                        padding: 0,
                        margin: 0
                      }}
                    />
                    {/* Custom glowing vertical cursor line inside active empty box */}
                    {isFocused && !hasValue && (
                      <span
                        className="otp-v2-cursor"
                        style={{
                          position: 'absolute',
                          width: '2px',
                          height: '22px',
                          background: palette.accentBlue,
                          borderRadius: '2px',
                          pointerEvents: 'none'
                        }}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {errorText && (
            <div style={{ fontSize: '0.82rem', fontWeight: '600', color: '#dc2626', marginTop: '2px' }}>
              {errorText}
            </div>
          )}

          {phase === 'connecting' && (
            <div style={{ fontSize: '0.8rem', fontWeight: '600', color: palette.accentBlue }}>
              Verifying 4-digit code...
            </div>
          )}

          {/* RESEND & BACK FOOTER */}
          {phase === 'enter' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', alignItems: 'center', marginTop: '4px' }}>
              <div style={{ fontSize: '0.82rem', color: palette.textSecondary }}>
                Didn&apos;t receive the code?{' '}
                {cooldown > 0 ? (
                  <span style={{ fontWeight: '700', color: palette.textSecondary }}>Resend in {cooldown}s</span>
                ) : (
                  <button
                    type="button"
                    disabled={resending}
                    onClick={() => onResend?.()}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      padding: 0,
                      fontWeight: '700',
                      color: palette.accentBlue,
                      cursor: resending ? 'wait' : 'pointer',
                      fontSize: '0.82rem'
                    }}
                  >
                    {resending ? 'Sending...' : 'Resend'}
                  </button>
                )}
              </div>

              {onBack && (
                <button
                  type="button"
                  onClick={onBack}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    padding: '2px 6px',
                    fontSize: '0.78rem',
                    fontWeight: '600',
                    color: palette.textSecondary,
                    cursor: 'pointer',
                    textDecoration: 'underline'
                  }}
                >
                  Change details / Back
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
