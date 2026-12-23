import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ShieldCheck, MapPin, TrendingUp, GraduationCap,
  CheckCircle, Users, Zap, ChevronRight, Smartphone,
  Code, Globe
} from 'lucide-react';

const LinkedInBadgeIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.88 8.56a1.68 1.68 0 0 0 1.68-1.68c0-.93-.75-1.69-1.68-1.69a1.69 1.69 0 0 0-1.69 1.69c0 .93.76 1.68 1.69 1.68m1.39 9.94v-8.37H5.5v8.37h2.77z" />
  </svg>
);

const RummyCardBack = ({ tag = 'Developer Card' }) => (
  <div className="rummy-card-face rummy-card-back" aria-hidden="true">
    <div className="rummy-card-back-inner">
      <span className="rummy-corner-pip top-left">♦</span>
      <span className="rummy-corner-pip top-right">♦</span>
      <div className="rummy-back-emblem">
        <div className="rummy-back-logo-badge">
          <GraduationCap size={28} color="#001b3d" strokeWidth={2.4} />
        </div>
        <span className="rummy-back-brand">Edu<span>Mark</span></span>
        <span className="rummy-back-tag">{tag}</span>
      </div>
      <span className="rummy-corner-pip bottom-left">♦</span>
      <span className="rummy-corner-pip bottom-right">♦</span>
    </div>
  </div>
);

const LandingPage = ({ onGetStarted }) => {
  const heroVisualRef = useRef(null);
  const heroCard1Ref = useRef(null);
  const heroCard2Ref = useRef(null);
  const heroCard3Ref = useRef(null);
  const featuresSectionRef = useRef(null);
  const featuresRunwayRef = useRef(null);
  const featuresStageRef = useRef(null);
  const featuresGridRef = useRef(null);
  const featureCardRefs = useRef([]);
  const mentorGridRef = useRef(null);
  const teamCardsRef = useRef(null);
  const targetProgressRef = useRef(0);
  const currentProgressRef = useRef(0);
  const progressRafRef = useRef(null);
  const [heroScrollProgress, setHeroScrollProgress] = useState(0);
  const [heroStackOffsets, setHeroStackOffsets] = useState({ dy1: 150, dy2: 4, dy3: -142 });
  const [featuresScrollProgress, setFeaturesScrollProgress] = useState(0);
  const [featureStackOffsets, setFeatureStackOffsets] = useState(() =>
    Array.from({ length: 6 }, () => ({ dx: 0, dy: 0 }))
  );
  const [isCompactViewport, setIsCompactViewport] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth <= 900 : false
  );
  const [featuresRevealed, setFeaturesRevealed] = useState(false);
  const [mentorRevealed, setMentorRevealed] = useState(false);
  const [teamCardsRevealed, setTeamCardsRevealed] = useState(false);
  const [flippedCardMap, setFlippedCardMap] = useState({});

  useEffect(() => {
    document.body.classList.remove('light-theme');
  }, []);

  // Measure true layout positions of Hero stack cards & Features grid cards for centered overlap
  useLayoutEffect(() => {
    const measureOffsets = () => {
      setIsCompactViewport(window.innerWidth <= 900);

      const c1 = heroCard1Ref.current;
      const c2 = heroCard2Ref.current;
      const c3 = heroCard3Ref.current;
      if (c1 && c2 && c3) {
        const top1 = c1.offsetTop;
        const top2 = c2.offsetTop;
        const top3 = c3.offsetTop;
        setHeroStackOffsets({
          dy1: (top2 - top1) - 10,
          dy2: 4,
          dy3: (top2 - top3) + 18
        });
      }

      const grid = featuresGridRef.current;
      if (grid) {
        const gridCx = grid.clientWidth / 2;
        const gridCy = grid.clientHeight / 2;
        const fanX = [-18, -8, 2, 12, 22, 32];
        const fanY = [-12, -5, 2, 9, 16, 23];
        const nextOffsets = Array.from({ length: 6 }, (_, idx) => {
          const el = featureCardRefs.current[idx];
          if (!el) return { dx: 0, dy: 0 };
          const cardCx = el.offsetLeft + el.offsetWidth / 2;
          const cardCy = el.offsetTop + el.offsetHeight / 2;
          return {
            dx: gridCx - cardCx + (fanX[idx] ?? 0),
            dy: gridCy - cardCy + (fanY[idx] ?? 0)
          };
        });
        setFeatureStackOffsets(nextOffsets);
      }
    };

    measureOffsets();
    let ro = null;
    if (typeof ResizeObserver !== 'undefined' && featuresGridRef.current) {
      ro = new ResizeObserver(measureOffsets);
      ro.observe(featuresGridRef.current);
    }
    window.addEventListener('resize', measureOffsets);
    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener('resize', measureOffsets);
    };
  }, []);

  // Scroll-pinned Features deck reveal: overlap in center -> deal card-by-card -> continue page scroll
  useEffect(() => {
    let rafId = null;

    const updateFeaturesProgress = () => {
      rafId = null;
      const runway = featuresRunwayRef.current;
      const stage = featuresStageRef.current;
      if (!runway || !stage) return;

      const rect = runway.getBoundingClientRect();
      if (window.innerWidth <= 900) {
        const vh = window.innerHeight || 800;
        const raw = Math.min(1, Math.max(0, (vh * 0.85 - rect.top) / (vh * 0.58)));
        setFeaturesScrollProgress((prev) => (Math.abs(prev - raw) < 0.001 ? prev : raw));
        return;
      }

      const maxTravel = Math.max(1, runway.offsetHeight - stage.offsetHeight);
      const raw = Math.min(1, Math.max(0, -rect.top / maxTravel));
      setFeaturesScrollProgress((prev) => (Math.abs(prev - raw) < 0.0005 ? prev : raw));
    };

    const scheduleUpdate = () => {
      if (rafId === null) {
        rafId = requestAnimationFrame(updateFeaturesProgress);
      }
    };

    updateFeaturesProgress();
    window.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', scheduleUpdate, { passive: true });
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
    };
  }, []);

  // Reveal all 3 stacked cards line-by-line first before scrolling the landing page
  useEffect(() => {
    const REVEAL_SPAN_PX = 680;

    const tickAnim = () => {
      const target = targetProgressRef.current;
      const cur = currentProgressRef.current;
      const diff = target - cur;
      if (Math.abs(diff) < 0.0012) {
        currentProgressRef.current = target;
        setHeroScrollProgress(target);
        progressRafRef.current = null;
        return;
      }
      const next = cur + diff * 0.085;
      currentProgressRef.current = next;
      setHeroScrollProgress(next);
      progressRafRef.current = requestAnimationFrame(tickAnim);
    };

    const startAnim = () => {
      if (progressRafRef.current === null) {
        progressRafRef.current = requestAnimationFrame(tickAnim);
      }
    };

    const initY = window.scrollY || window.pageYOffset || 0;
    if (initY > 6) {
      targetProgressRef.current = 1;
      currentProgressRef.current = 1;
      setHeroScrollProgress(1);
    }

    const onWheel = (e) => {
      if (window.innerWidth <= 900) return;
      const y = window.scrollY || window.pageYOffset || 0;
      let delta = e.deltaY;
      if (e.deltaMode === 1) delta *= 32;
      else if (e.deltaMode === 2) delta *= 400;
      if (!delta) return;

      // Clamp single wheel burst so each card reveals calmly with clear delay between steps
      const clampedDelta = Math.sign(delta) * Math.min(Math.abs(delta), 95);

      if (delta > 0 && y <= 4 && (targetProgressRef.current < 1 || currentProgressRef.current < 0.99)) {
        e.preventDefault();
        e.stopPropagation();
        targetProgressRef.current = Math.min(1, targetProgressRef.current + clampedDelta / REVEAL_SPAN_PX);
        startAnim();
      } else if (delta < 0 && y <= 2 && (targetProgressRef.current > 0 || currentProgressRef.current > 0.01)) {
        e.preventDefault();
        e.stopPropagation();
        targetProgressRef.current = Math.max(0, targetProgressRef.current + clampedDelta / REVEAL_SPAN_PX);
        startAnim();
      }
    };

    let lastTouchY = null;
    const onTouchStart = (e) => {
      if (e.touches && e.touches.length > 0) {
        lastTouchY = e.touches[0].clientY;
      }
    };
    const onTouchMove = (e) => {
      if (window.innerWidth <= 900 || lastTouchY === null || !e.touches?.length) return;
      const curTouchY = e.touches[0].clientY;
      const delta = lastTouchY - curTouchY;
      lastTouchY = curTouchY;
      const y = window.scrollY || window.pageYOffset || 0;

      if (delta > 0 && y <= 4 && (targetProgressRef.current < 1 || currentProgressRef.current < 0.99)) {
        if (e.cancelable) e.preventDefault();
        e.stopPropagation();
        targetProgressRef.current = Math.min(1, targetProgressRef.current + delta / REVEAL_SPAN_PX);
        startAnim();
      } else if (delta < 0 && y <= 2 && (targetProgressRef.current > 0 || currentProgressRef.current > 0.01)) {
        if (e.cancelable) e.preventDefault();
        e.stopPropagation();
        targetProgressRef.current = Math.max(0, targetProgressRef.current + delta / REVEAL_SPAN_PX);
        startAnim();
      }
    };

    const onKeyDown = (e) => {
      if (window.innerWidth <= 900) return;
      const tag = e.target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return;
      const y = window.scrollY || window.pageYOffset || 0;

      if ((e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === ' ') && y <= 4 && currentProgressRef.current < 0.99) {
        e.preventDefault();
        e.stopPropagation();
        targetProgressRef.current = Math.min(1, targetProgressRef.current + 0.24);
        startAnim();
      } else if ((e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === 'Home') && y <= 2 && currentProgressRef.current > 0.01) {
        e.preventDefault();
        e.stopPropagation();
        targetProgressRef.current = Math.max(0, targetProgressRef.current - 0.24);
        startAnim();
      }
    };

    const onScroll = () => {
      const y = window.scrollY || window.pageYOffset || 0;
      if (window.innerWidth <= 900) {
        const p = Math.min(1, Math.max(0, y / 300));
        targetProgressRef.current = p;
        startAnim();
      } else if (y > 8 && targetProgressRef.current < 1) {
        // Fallback if user drags scrollbar directly
        targetProgressRef.current = 1;
        startAnim();
      }
    };

    window.addEventListener('wheel', onWheel, { passive: false, capture: true });
    window.addEventListener('touchstart', onTouchStart, { passive: true, capture: true });
    window.addEventListener('touchmove', onTouchMove, { passive: false, capture: true });
    window.addEventListener('keydown', onKeyDown, { passive: false, capture: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      if (progressRafRef.current !== null) cancelAnimationFrame(progressRafRef.current);
      window.removeEventListener('wheel', onWheel, { capture: true });
      window.removeEventListener('touchstart', onTouchStart, { capture: true });
      window.removeEventListener('touchmove', onTouchMove, { capture: true });
      window.removeEventListener('keydown', onKeyDown, { capture: true });
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  useEffect(() => {
    const observeReveal = (el, onReveal, threshold = 0.18) => {
      if (!el || typeof IntersectionObserver === 'undefined') {
        onReveal(true);
        return () => {};
      }
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            onReveal(true);
            observer.disconnect();
          }
        },
        { threshold, rootMargin: '0px 0px -30px 0px' }
      );
      observer.observe(el);
      return () => observer.disconnect();
    };

    const cleanupFeatures = observeReveal(featuresSectionRef.current, setFeaturesRevealed, 0.05);
    const cleanupMentor = observeReveal(mentorGridRef.current, setMentorRevealed);
    const cleanupTeam = observeReveal(teamCardsRef.current, setTeamCardsRevealed);
    return () => {
      cleanupFeatures();
      cleanupMentor();
      cleanupTeam();
    };
  }, []);

  const toggleDevCardFlip = (cardKey) => {
    setFlippedCardMap((prev) => ({
      ...prev,
      [cardKey]: !prev[cardKey]
    }));
  };

  const features = [
    {
      icon: <CheckCircle size={28} />,
      title: 'Smart Attendance',
      desc: 'Real-time tracking with automated calculations, defaulter alerts, and comprehensive NAAC-compliant reporting system.',
      variant: 'navy',
    },
    {
      icon: <ShieldCheck size={28} />,
      title: 'Anti-Proxy Protection',
      desc: 'Combines real-time location mapping with dynamic timed OTPs & 15-second rotating QR codes to stop proxy attempts.',
      variant: 'amber',
    },
    {
      icon: <TrendingUp size={28} />,
      title: 'Advanced Analytics',
      desc: 'Deep insights into student performance, attendance patterns, and institutional metrics with beautiful visualizations.',
      variant: 'dark',
    },
    {
      icon: <MapPin size={28} />,
      title: 'Geofencing Validation',
      desc: 'Ensures students are physically present in the classroom radius before marking attendance using high-accuracy geolocation APIs.',
      variant: 'dark',
    },
    {
      icon: <Users size={28} />,
      title: 'Multi-Role Access',
      desc: 'Tailored dashboards for administrators, faculty, and students with personalized workflows and permissions.',
      variant: 'amber',
    },
    {
      icon: <Zap size={28} />,
      title: 'Lightning Fast',
      desc: 'Optimized performance with instant search, quick filters, and responsive design for seamless user experience.',
      variant: 'navy',
    },
  ];

  const steps = [
    {
      num: '1',
      title: 'Faculty Starts Session',
      desc: 'Instructor generates a live QR code and dynamic OTP from their dashboard.',
    },
    {
      num: '2',
      title: 'Student Scans QR',
      desc: 'Students scan the code or enter the OTP via the student portal on their phones.',
    },
    {
      num: '3',
      title: 'GPS Validates',
      desc: 'The system cross-checks the student location. If they are in class, attendance is marked.',
    },
  ];

  const developers = [
    {
      name: 'Jadav Dashrath',
      image: '/dev-dashrath-v5.jpg',
      linkedin: 'https://www.linkedin.com/in/dashrath-jadav-393673424?utm_source=share_via&utm_content=profile&utm_medium=member_android',
    },
    {
      name: 'Dabhi Prit',
      image: '/dev-prit-v2.jpg',
      linkedin: 'https://www.linkedin.com/in/prit-dabhi-435978372?utm_source=share_via&utm_content=profile&utm_medium=member_android',
    },
    {
      name: 'Jiya Rampariya',
      image: '/dev-jiya-v2.jpg',
      objectPosition: 'center 6%',
      linkedin: 'https://www.linkedin.com/in/jiya-rampariya-702b573b6?utm_source=share_via&utm_content=profile&utm_medium=member_android',
    },
  ];

  return (
    <div style={s.page} className="landing-page-root">

      {/* HERO SECTION */}
      <section style={s.hero} className="landing-hero-section">
        <div style={s.heroLayout} className="animate-fade-in-up landing-hero-layout">

          {/* Left Hero Text Column */}
          <div style={s.heroTextCol}>
            <div style={s.badge}>
              <Zap size={16} color="#fbbf24" className="spin-slow" />
              <span>Edu<span style={{ color: '#fbbf24' }}>Mark</span> Academic Platform</span>
            </div>

            <div style={s.heroBrandWrap}>
              <div style={s.heroLogoIcon}>
                <GraduationCap size={36} color="#001b3d" />
              </div>
              <h1 style={s.heroTitle}>Edu<span style={{ color: '#fbbf24' }}>Mark</span></h1>
            </div>

            <h2 style={s.heroSubtitle}>
              Transform Academic Management <br />
              <span style={{ color: '#fbbf24' }}>with Intelligence & Security</span>
            </h2>

            <p style={s.heroDesc}>
              The most comprehensive platform for universities to track attendance,
              manage examinations, and analyze student performance with AI-powered insights.
            </p>

            <div style={s.heroBtns}>
              <button style={s.btnPrimary} onClick={onGetStarted} id="landing-get-started-btn">
                Get Started <Zap size={18} color="#c2410c" fill="#ea580c" style={{ display: 'inline-flex', verticalAlign: 'middle' }} />
              </button>
              <button
                style={s.btnGhost}
                onClick={() => {
                  targetProgressRef.current = 1;
                  currentProgressRef.current = 1;
                  setHeroScrollProgress(1);
                  document.getElementById('how-it-works')?.scrollIntoView({ behavior: 'smooth' });
                }}
                id="landing-how-it-works-btn"
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = 'rgba(229, 231, 235, 0.28)';
                  e.currentTarget.style.borderColor = '#e5e7eb';
                  e.currentTarget.style.transform = 'translateY(-2px)';
                  e.currentTarget.style.boxShadow = '0 10px 25px rgba(0, 0, 0, 0.25), 0 0 16px rgba(229, 231, 235, 0.35)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = 'rgba(229, 231, 235, 0.16)';
                  e.currentTarget.style.borderColor = 'rgba(229, 231, 235, 0.45)';
                  e.currentTarget.style.transform = 'none';
                  e.currentTarget.style.boxShadow = '0 8px 24px rgba(0, 0, 0, 0.18), inset 0 1px 1px rgba(255, 255, 255, 0.3)';
                }}
              >
                How it Works
              </button>
            </div>

            <div style={s.trustRow}>
              <span style={s.trustItem}><CheckCircle size={15} color="#10b981" /> No Hardware Needed</span>
              <span style={s.trustItem}><CheckCircle size={15} color="#10b981" /> Cloud Synced</span>
              <span style={s.trustItem}><CheckCircle size={15} color="#10b981" /> 100% Anti-Proxy</span>
            </div>
          </div>

          {/* Right Hero Preview Cards Column — starts stacked, reveals line-by-line on scroll */}
          {(() => {
            const easeOut = (t) => 1 - Math.pow(1 - t, 3);
            const clamp01 = (v) => Math.min(1, Math.max(0, v));
            const p = heroScrollProgress;

            // Delayed staggered reveal windows: Card 1 -> Card 2 -> Card 3
            const t1 = easeOut(clamp01((p - 0.06) / 0.36));
            const t2 = easeOut(clamp01((p - 0.32) / 0.38));
            const t3 = easeOut(clamp01((p - 0.58) / 0.42));

            const c1Style = {
              ...s.cardPreview1,
              position: 'relative',
              zIndex: 3,
              transform: `translate3d(0, ${(heroStackOffsets.dy1 * (1 - t1)).toFixed(2)}px, 0) scale(${(1).toFixed(4)})`,
              opacity: 1,
              willChange: 'transform, opacity'
            };
            const c2Style = {
              ...s.cardPreview2,
              position: 'relative',
              zIndex: 2,
              transform: `translate3d(0, ${(heroStackOffsets.dy2 * (1 - t2)).toFixed(2)}px, 0) scale(${(0.95 + 0.05 * t2).toFixed(4)}) rotate(${(-1.6 * (1 - t2)).toFixed(2)}deg)`,
              opacity: Number((0.72 + 0.28 * t2).toFixed(3)),
              willChange: 'transform, opacity'
            };
            const c3Style = {
              ...s.cardPreview3,
              position: 'relative',
              zIndex: 1,
              transform: `translate3d(0, ${(heroStackOffsets.dy3 * (1 - t3)).toFixed(2)}px, 0) scale(${(0.90 + 0.10 * t3).toFixed(4)}) rotate(${(1.6 * (1 - t3)).toFixed(2)}deg)`,
              opacity: Number((0.55 + 0.45 * t3).toFixed(3)),
              willChange: 'transform, opacity'
            };

            return (
              <div ref={heroVisualRef} style={s.heroVisualCol} className="landing-hero-stack-col">
                <div ref={heroCard1Ref} style={c1Style}>
                  <div style={s.previewCardHeader}>
                    <Smartphone size={16} color="#fbbf24" />
                    <span>Active Session</span>
                    <span style={s.livePingDot}></span>
                  </div>
                  <div style={s.previewCardTitle}>Operating Systems - CS301</div>
                  <div style={s.previewCardData}>
                    <span style={s.previewCardLabel}>Attendance Rate</span>
                    <span style={s.previewCardValue}>84% Present</span>
                  </div>
                </div>

                <div ref={heroCard2Ref} style={c2Style}>
                  <div style={s.previewCardHeader}>
                    <MapPin size={16} color="#10b981" />
                    <span>GPS Verification</span>
                    <span style={{ ...s.livePingDot, backgroundColor: '#10b981' }}></span>
                  </div>
                  <div style={s.previewCardTitle}>Location Locked</div>
                  <div style={s.previewCardData}>
                    <span style={s.previewCardLabel}>Distance</span>
                    <span style={{ ...s.previewCardValue, color: '#10b981' }}>12m (In Radius)</span>
                  </div>
                </div>

                <div ref={heroCard3Ref} style={c3Style}>
                  <div style={s.previewCardHeader}>
                    <ShieldCheck size={16} color="#fbbf24" />
                    <span>Security Engine</span>
                  </div>
                  <div style={s.previewCardTitle}>3-Way Verification</div>
                  <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
                    <span style={s.miniTag}>Live QR</span>
                    <span style={s.miniTagSuccess}>GPS Verified</span>
                    <span style={s.miniTagAmber}>Dynamic OTP</span>
                  </div>
                </div>
              </div>
            );
          })()}

        </div>

        {/* Stats Row */}
        <div style={s.statsRow} className="animate-fade-in-up delay-3 landing-stats-row">
          <div style={s.statCard} className="stat-box-hover landing-stat-card">
            <div style={s.statNum} className="stat-num-glow">100%</div>
            <div style={s.statLabel}>Proxy Prevention</div>
          </div>
          <div style={s.statCard} className="stat-box-hover landing-stat-card">
            <div style={s.statNum} className="stat-num-glow">&#60;&nbsp;5s</div>
            <div style={s.statLabel}>Average Scan Time</div>
          </div>
          <div style={s.statCard} className="stat-box-hover landing-stat-card">
            <div style={s.statNum} className="stat-num-glow">NAAC</div>
            <div style={s.statLabel}>Compliant Reports</div>
          </div>
        </div>
      </section>

      {/* FEATURES SECTION (Light Theme background with scroll-pinned overlapped deck reveal) */}
      <section
        ref={featuresSectionRef}
        style={{ ...s.featuresSection, padding: 0 }}
        className={`landing-features-section ${featuresRevealed ? 'is-revealed' : ''}`}
      >
        <div ref={featuresRunwayRef} className="features-pin-runway">
          <div ref={featuresStageRef} className="features-sticky-stage">
            <div style={s.sectionHead} className="landing-features-head">
              <h2 style={s.sectionTitle}>Everything You Need in One Platform</h2>
              <p style={s.sectionSub}>Powerful features designed for modern educational institutions</p>
            </div>
            <div
              ref={featuresGridRef}
              style={{ ...s.featuresGrid, position: 'relative' }}
              className="landing-features-grid"
            >
              {(() => {
                const clamp01 = (v) => Math.min(1, Math.max(0, v));
                const easeOutCubic = (v) => 1 - Math.pow(1 - v, 3);
                const slotWindows = [
                  [0.05, 0.30],
                  [0.16, 0.42],
                  [0.28, 0.54],
                  [0.40, 0.66],
                  [0.52, 0.78],
                  [0.64, 0.92]
                ];
                const stackRots = [-4.0, -1.8, 0.5, 2.4, 4.2, 6.0];
                const stackScales = [0.96, 0.94, 0.92, 0.90, 0.88, 0.86];

                return features.map((f, i) => {
                  const isAmber = f.variant === 'amber';
                  const isDark = f.variant === 'dark';
                  const cardBg = isAmber ? '#f59e0b' : isDark ? '#1e2a3a' : '#003580';
                  const iconBg = isAmber ? '#001b3d' : '#f59e0b';
                  const iconCol = isAmber ? '#f59e0b' : '#001b3d';
                  const titleCol = isAmber ? '#001b3d' : '#ffffff';
                  const descCol = isAmber ? 'rgba(0,27,61,0.85)' : 'rgba(255,255,255,0.85)';

                  const [winStart, winEnd] = slotWindows[i] || [0, 1];
                  const rawT = clamp01((featuresScrollProgress - winStart) / (winEnd - winStart));
                  const t = easeOutCubic(rawT);
                  const stackOff = featureStackOffsets[i] || { dx: 0, dy: 0 };

                  const curX = isCompactViewport ? 0 : stackOff.dx * (1 - t);
                  const curY = isCompactViewport ? (32 + i * 8) * (1 - t) : stackOff.dy * (1 - t);
                  const baseScale = stackScales[i] ?? 0.9;
                  const curScale = isCompactViewport
                    ? (0.94 + 0.06 * t)
                    : (baseScale + (1 - baseScale) * t);
                  const curRot = isCompactViewport
                    ? ((i % 2 === 0 ? -1.8 : 1.8) * (1 - t))
                    : ((stackRots[i] ?? 0) * (1 - t));
                  const curOpacity = isCompactViewport ? (0.45 + 0.55 * t) : 1;
                  const stackShadowOpacity = (0.32 * (1 - t)).toFixed(3);

                  return (
                    <div
                      key={i}
                      ref={(el) => { featureCardRefs.current[i] = el; }}
                      className="landing-feature-reveal-slot"
                      style={{
                        position: 'relative',
                        zIndex: rawT >= 0.98 ? 1 : 12 - i,
                        transform: `translate3d(${curX.toFixed(2)}px, ${curY.toFixed(2)}px, 0) scale(${curScale.toFixed(4)}) rotate(${curRot.toFixed(2)}deg)`,
                        opacity: Number(curOpacity.toFixed(3)),
                        pointerEvents: featuresScrollProgress >= 0.9 ? 'auto' : 'none',
                        willChange: 'transform, opacity'
                      }}
                    >
                      <div
                        style={{
                          ...s.featureCard,
                          background: cardBg,
                          position: 'relative',
                          overflow: 'hidden',
                          height: '100%',
                          boxShadow: Number(stackShadowOpacity) > 0.02
                            ? `0 22px 46px rgba(0, 27, 61, ${stackShadowOpacity})`
                            : undefined
                        }}
                        className={`feature-card-hover variant-${f.variant} landing-feature-card`}
                      >
                        <div style={{ ...s.featureIconBox, background: iconBg }} className="landing-feature-icon">
                          <span style={{ color: iconCol, display: 'flex' }}>{f.icon}</span>
                        </div>
                        <h3 style={{ ...s.featureCardTitle, color: titleCol }}>{f.title}</h3>
                        <p style={{ ...s.featureCardDesc, color: descCol }}>{f.desc}</p>
                        <span
                          className={`feature-reveal-shine ${rawT >= 0.92 ? 'is-settled' : ''}`}
                          aria-hidden="true"
                        />
                      </div>
                    </div>
                  );
                });
              })()}
            </div>
          </div>
        </div>
      </section>

      {/* HOW IT WORKS & CTA (Combined in seamless dark background) */}
      <section id="how-it-works" style={s.stepsSection} className="landing-steps-section">
        <div style={s.sectionHead} className="landing-section-head">
          <h2 style={{ ...s.sectionTitle, color: '#ffffff' }}>3 Simple Steps</h2>
          <p style={{ ...s.sectionSub, color: 'rgba(147,197,253,0.85)' }}>No biometric scanners or ID cards required. Just your smartphone.</p>
        </div>
        <div style={s.stepsGrid} className="landing-steps-grid">
          {steps.map((st, i) => (
            <React.Fragment key={i}>
              <div style={s.stepCard} className="landing-step-card">
                <div style={{ ...s.stepCircle, animationDelay: `${i * 0.8}s` }} className="step-icon-glow landing-step-circle">{st.num}</div>
                <h3 style={s.stepTitle} className="landing-step-title">{st.title}</h3>
                <p style={s.stepDesc} className="landing-step-desc">{st.desc}</p>
              </div>
              {i < steps.length - 1 && <div style={s.stepConnector} className="landing-step-connector" />}
            </React.Fragment>
          ))}
        </div>

        {/* CTA CARD (Seamlessly embedded) */}
        <div style={s.ctaContainer} className="landing-cta-container">
          <div style={s.ctaCard} className="shimmer-wrapper landing-cta-card">
            <div style={s.ctaBadgeIcon}>
              <GraduationCap size={24} color="#001b3d" />
            </div>
            <h2 style={s.ctaTitle} className="landing-cta-title">Ready to Transform Your Campus Attendance?</h2>
            <p style={s.ctaDesc} className="landing-cta-desc">Join the portal now and experience seamless attendance tracking.</p>
            <button style={s.btnPrimary} onClick={onGetStarted} id="landing-cta-btn" className="landing-cta-btn">
              Login to Portal &nbsp;<ChevronRight size={18} style={{ display: 'inline', verticalAlign: 'middle' }} />
            </button>
          </div>
        </div>
      </section>

      {/* ACADEMIC VISIONARY & TEAM SECTION */}
      <section id="leadership-team" style={s.teamSection} className="landing-team-section">
        <div style={s.topYellowDivider} />
        <div
          ref={mentorGridRef}
          style={s.mentorGrid}
          className={`landing-mentor-grid ${mentorRevealed ? 'is-revealed' : ''}`}
        >
          <div style={s.mentorLeftCol} className="landing-mentor-left">
            <div style={s.visionBadge}>
              <GraduationCap size={14} color="#fbbf24" />
              <span>ACADEMIC VISIONARY</span>
            </div>
            <div style={s.visionHeadline}>
              <span style={s.mentorBoldLine}>The</span>
              <span style={s.mentorBoldLine}>mind</span>
              <span style={s.mentorSerifLine}>behind the</span>
              <span style={s.mentorSerifLine}>vision.</span>
            </div>
          </div>

          <div
            className="rummy-card-stage rummy-mentor-stage"
            style={{ '--rummy-tilt': '-5deg', '--deal-delay': '120ms' }}
          >
            <div
              className={`rummy-card-inner ${flippedCardMap.mentor ? 'is-flipped-back' : ''}`}
              onClick={() => toggleDevCardFlip('mentor')}
              role="button"
              tabIndex={0}
              title={flippedCardMap.mentor ? 'Reveal Prof. Parth Joshi' : "Flip Prof. Parth Joshi's card"}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  toggleDevCardFlip('mentor');
                }
              }}
            >
              <div style={s.mentorPortraitFrame} className="landing-portrait-card rummy-card-face rummy-card-front">
                <div style={s.mentorPortraitInner}>
                  <img src="/mentor-parth-joshi.jpg" alt="Prof. Parth Joshi" style={s.portraitImg} className="landing-portrait-img" />
                </div>
                <span className="rummy-card-shine" aria-hidden="true" />
              </div>

              <RummyCardBack tag="Mentor Card" />
            </div>
          </div>

          <div style={s.mentorBioCol} className="landing-mentor-bio-col">
            <div style={s.mentorEyebrow}>LEADERSHIP &amp; MENTORSHIP</div>
            <div style={s.mentorName}>Prof. Parth Joshi</div>
            <div style={s.mentorRole}>PROJECT MENTOR &amp; GUIDE</div>
            <p style={s.mentorBio}>
              Guiding the vision and academic excellence of EduMark, fostering student innovation, and driving institutional digital transformation with scalable modern architecture.
            </p>
            <div style={s.mentorActions} className="landing-mentor-actions">
              <a
                href="https://www.linkedin.com/in/parthjoshi26?utm_source=share_via&utm_content=profile&utm_medium=member_android"
                target="_blank"
                rel="noopener noreferrer"
                style={{ ...s.teamBtnPrimary, textDecoration: 'none' }}
                className="landing-team-btn-primary"
              >
                <span>LinkedIn</span>
                <LinkedInBadgeIcon />
              </a>
              <button type="button" style={s.teamBtnGhost} className="landing-team-btn-ghost">
                <span>Portfolio</span>
                <Globe size={15} color="#fbbf24" />
              </button>
            </div>
          </div>
        </div>

        <div style={s.teamDivider} />

        <div style={s.teamHeader}>
          <div style={s.visionBadge}>
            <Code size={13} color="#fbbf24" />
            <span>ENGINEERING &amp; INNOVATION</span>
          </div>
          <div style={s.teamHeadline}>
            <div style={s.visionBoldLine}>The minds</div>
            <div style={s.visionSerifLine}>behind the code.</div>
          </div>
          <p style={s.teamSub}>Architecting, designing, and engineering the EduMark platform.</p>
        </div>

        <div
          ref={teamCardsRef}
          style={s.teamCardsRow}
          className={`landing-team-cards ${teamCardsRevealed ? 'is-revealed' : ''}`}
        >
          {developers.map((dev, idx) => {
            const tilts = ['-7deg', '0deg', '7deg'];
            const delays = ['80ms', '320ms', '560ms'];
            const isFlippedBack = Boolean(flippedCardMap[dev.name]);
            return (
              <div
                key={dev.name}
                style={{
                  ...s.devCard,
                  '--rummy-tilt': tilts[idx] || '0deg',
                  '--deal-delay': delays[idx] || '0ms'
                }}
                className="rummy-dev-card-item"
              >
                <div className="rummy-card-stage">
                  <div
                    className={`rummy-card-inner ${isFlippedBack ? 'is-flipped-back' : ''}`}
                    onClick={() => toggleDevCardFlip(dev.name)}
                    role="button"
                    tabIndex={0}
                    title={isFlippedBack ? `Reveal ${dev.name}` : `Flip ${dev.name}'s card`}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleDevCardFlip(dev.name);
                      }
                    }}
                  >
                    {/* Front Portrait Card */}
                    <div style={s.devPortraitFrame} className="landing-dev-portrait-card rummy-card-face rummy-card-front">
                      <img
                        src={dev.image}
                        alt={dev.name}
                        style={{ ...s.devPortraitImg, objectPosition: dev.objectPosition || 'center top' }}
                        className="landing-portrait-img"
                      />
                      <span className="rummy-card-shine" aria-hidden="true" />
                    </div>

                    {/* Rummy Playing-Card Back */}
                    <RummyCardBack tag="Developer Card" />
                  </div>
                </div>

                <div style={s.devName} className="rummy-card-caption">{dev.name}</div>
                {dev.linkedin ? (
                  <a
                    href={dev.linkedin}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ ...s.teamBtnPrimary, textDecoration: 'none' }}
                    className="landing-team-btn-primary rummy-card-caption"
                  >
                    <span>LinkedIn</span>
                    <LinkedInBadgeIcon />
                  </a>
                ) : (
                  <button type="button" style={s.teamBtnPrimary} className="landing-team-btn-primary rummy-card-caption">
                    <span>LinkedIn</span>
                    <LinkedInBadgeIcon />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* FOOTER */}
      <footer style={s.footer} className="landing-footer">
        <div style={s.footerLogo}>
          <div style={s.logoIcon}><GraduationCap size={18} color="#001b3d" /></div>
          <span style={{ ...s.navBrand, fontSize: '1.2rem' }}>Edu<span style={{ color: '#fbbf24' }}>Mark</span></span>
        </div>
        <p style={s.footerText}>&#169; {new Date().getFullYear()} EduMark Smart Attendance System.</p>
        <p style={s.footerCredit}>This Module is Build, Designed, and Devloped by <span style={{ color: '#fbbf24', fontWeight: '700' }}>Dabhi Prit, Jadav Dashrath</span> and <span style={{ color: '#fbbf24', fontWeight: '700' }}>Jiya Rampariya</span></p>
      </footer>
    </div>
  );
};

const s = {
  page: { minHeight: '100vh', width: '100%', maxWidth: '100%', display: 'flex', flexDirection: 'column', fontFamily: "'Inter', system-ui, sans-serif", overflowX: 'clip' },
  hero: {
    background: 'linear-gradient(180deg, #003366 0%, #004080 50%, #003366 100%)',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    padding: '40px 0 80px 0',
    width: '100%',
  },
  heroLayout: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))',
    gap: '40px',
    width: '100%',
    maxWidth: '1350px',
    padding: '20px 4% 50px 4%',
    alignItems: 'center',
  },
  heroTextCol: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    textAlign: 'left',
  },
  badge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
    padding: '8px 16px',
    borderRadius: '99px',
    fontSize: '0.85rem',
    fontWeight: '600',
    color: '#fbbf24',
    background: 'rgba(251, 191, 36, 0.1)',
    marginBottom: '20px',
    border: '1px solid rgba(251, 191, 36, 0.25)',
  },
  heroBrandWrap: {
    display: 'flex',
    alignItems: 'center',
    gap: '14px',
    marginBottom: '16px',
  },
  heroLogoIcon: {
    width: '60px',
    height: '60px',
    borderRadius: '16px',
    background: 'linear-gradient(135deg, #fbbf24, #f59e0b)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: '0 6px 20px rgba(251, 191, 36, 0.45)',
    flexShrink: 0,
  },
  heroTitle: {
    fontFamily: "'Outfit', sans-serif",
    fontSize: 'clamp(2.5rem, 5vw, 4rem)',
    fontWeight: '800',
    color: '#ffffff',
    margin: 0,
    letterSpacing: '-1.5px',
    lineHeight: '1',
  },
  heroSubtitle: {
    fontFamily: "'Outfit', sans-serif",
    fontSize: 'clamp(1.4rem, 2.5vw, 2.2rem)',
    color: '#ffffff',
    fontWeight: '700',
    lineHeight: '1.25',
    margin: '0 0 16px 0',
    letterSpacing: '-0.5px',
  },
  heroDesc: {
    fontSize: '1.05rem',
    color: 'rgba(147, 197, 253, 0.9)',
    lineHeight: '1.65',
    margin: '0 0 32px 0',
    maxWidth: '580px',
  },
  heroBtns: {
    display: 'flex',
    gap: '16px',
    flexWrap: 'wrap',
    marginBottom: '28px',
  },
  btnPrimary: {
    background: 'linear-gradient(135deg, #fbbf24, #f59e0b)',
    border: 'none',
    color: '#001b3d',
    fontWeight: '700',
    fontSize: '1rem',
    padding: '14px 32px',
    borderRadius: '12px',
    cursor: 'pointer',
    boxShadow: '0 4px 12px rgba(0, 0, 0, 0.2)',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
  },
  btnGhost: {
    background: 'rgba(229, 231, 235, 0.16)',
    border: '1.5px solid rgba(229, 231, 235, 0.45)',
    color: '#ffffff',
    fontWeight: '700',
    fontSize: '1rem',
    padding: '12px 32px',
    borderRadius: '12px',
    cursor: 'pointer',
    backdropFilter: 'blur(12px)',
    WebkitBackdropFilter: 'blur(12px)',
    boxShadow: '0 8px 24px rgba(0, 0, 0, 0.18), inset 0 1px 1px rgba(255, 255, 255, 0.3)',
    transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  trustRow: {
    display: 'flex',
    gap: '20px',
    flexWrap: 'wrap',
    fontSize: '0.88rem',
    color: 'rgba(147, 197, 253, 0.8)',
    fontWeight: '500',
  },
  trustItem: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
  },
  heroVisualCol: {
    display: 'flex',
    flexDirection: 'column',
    gap: '26px',
    position: 'relative',
    padding: '10px 0',
  },
  cardPreview1: {
    background: 'rgba(0, 31, 68, 0.94)',
    border: '1px solid rgba(251, 191, 36, 0.42)',
    boxShadow: '0 18px 40px rgba(0, 0, 0, 0.42)',
    padding: '22px 26px',
    borderRadius: '18px',
    backdropFilter: 'blur(16px)',
    WebkitBackdropFilter: 'blur(16px)',
  },
  cardPreview2: {
    background: 'rgba(0, 31, 68, 0.94)',
    border: '1px solid rgba(16, 185, 129, 0.42)',
    boxShadow: '0 18px 40px rgba(0, 0, 0, 0.4)',
    padding: '22px 26px',
    borderRadius: '18px',
    backdropFilter: 'blur(16px)',
    WebkitBackdropFilter: 'blur(16px)',
  },
  cardPreview3: {
    background: 'rgba(0, 31, 68, 0.94)',
    border: '1px solid rgba(14, 165, 233, 0.42)',
    boxShadow: '0 18px 40px rgba(0, 0, 0, 0.38)',
    padding: '22px 26px',
    borderRadius: '18px',
    backdropFilter: 'blur(16px)',
    WebkitBackdropFilter: 'blur(16px)',
  },
  previewCardHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    fontSize: '0.82rem',
    color: 'rgba(147, 197, 253, 0.9)',
    textTransform: 'uppercase',
    letterSpacing: '1px',
    fontWeight: '600',
    marginBottom: '10px',
  },
  livePingDot: {
    width: '8px',
    height: '8px',
    borderRadius: '50%',
    backgroundColor: '#fbbf24',
    marginLeft: 'auto',
  },
  previewCardTitle: {
    fontFamily: "'Outfit', sans-serif",
    fontWeight: '700',
    fontSize: '1.15rem',
    color: '#ffffff',
    marginBottom: '12px',
  },
  previewCardData: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '10px 14px',
    background: 'rgba(255, 255, 255, 0.06)',
    borderRadius: '10px',
  },
  previewCardLabel: {
    fontSize: '0.85rem',
    color: 'rgba(147, 197, 253, 0.8)',
  },
  previewCardValue: {
    fontSize: '0.9rem',
    fontWeight: '700',
    color: '#ffffff',
  },
  miniTag: {
    padding: '4px 10px',
    borderRadius: '6px',
    fontSize: '0.78rem',
    background: 'rgba(14, 165, 233, 0.15)',
    color: '#38bdf8',
    fontWeight: '600',
  },
  miniTagSuccess: {
    padding: '4px 10px',
    borderRadius: '6px',
    fontSize: '0.78rem',
    background: 'rgba(16, 185, 129, 0.15)',
    color: '#10b981',
    fontWeight: '600',
  },
  miniTagAmber: {
    padding: '4px 10px',
    borderRadius: '6px',
    fontSize: '0.78rem',
    background: 'rgba(251, 191, 36, 0.15)',
    color: '#fbbf24',
    fontWeight: '600',
  },

  statsRow: {
    display: 'flex',
    gap: '24px',
    flexWrap: 'wrap',
    justifyContent: 'center',
    padding: '0 4%',
    width: '100%',
    maxWidth: '1350px',
  },
  statCard: {
    flex: '1 1 260px',
    background: 'rgba(0,35,75,0.65)',
    border: '1px solid rgba(255,255,255,0.12)',
    borderRadius: '18px',
    padding: '30px 24px',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    textAlign: 'center',
    gap: '8px',
    backdropFilter: 'blur(8px)',
  },
  statNum: {
    fontFamily: "'Outfit', sans-serif",
    fontSize: '2.6rem',
    fontWeight: '800',
    color: '#fbbf24',
    lineHeight: '1',
  },
  statLabel: {
    fontSize: '0.88rem',
    color: 'rgba(255,255,255,0.75)',
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: '0.5px',
  },
  featuresSection: {
    background: '#f0f4f8',
    padding: '90px 4%',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    width: '100%',
  },
  sectionHead: {
    textAlign: 'center',
    marginBottom: '56px',
    maxWidth: '750px',
  },
  sectionTitle: {
    fontFamily: "'Outfit', sans-serif",
    fontSize: 'clamp(1.8rem, 3.5vw, 2.6rem)',
    fontWeight: '800',
    color: '#002d62',
    margin: '0 0 14px',
    letterSpacing: '-0.5px',
  },
  sectionSub: {
    fontSize: '1.05rem',
    color: '#5a7a9e',
    lineHeight: '1.6',
    margin: 0,
  },
  featuresGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
    columnGap: '24px',
    rowGap: '48px',
    width: '100%',
    maxWidth: '1350px',
  },
  featureCard: {
    borderRadius: '20px',
    padding: '36px 30px',
    display: 'flex',
    flexDirection: 'column',
    gap: '16px',
    transition: 'transform 0.3s ease, box-shadow 0.3s ease',
  },
  featureIconBox: {
    width: '56px',
    height: '56px',
    borderRadius: '14px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  featureCardTitle: {
    fontFamily: "'Outfit', sans-serif",
    fontSize: '1.25rem',
    fontWeight: '700',
    margin: 0,
  },
  featureCardDesc: {
    fontSize: '0.95rem',
    lineHeight: '1.65',
    margin: 0,
  },
  stepsSection: {
    background: 'linear-gradient(180deg, #003366 0%, #004080 50%, #003366 100%)',
    padding: '90px 4% 90px 4%',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    width: '100%',
  },
  stepsGrid: {
    display: 'flex',
    gap: '0',
    alignItems: 'flex-start',
    justifyContent: 'center',
    width: '100%',
    maxWidth: '1200px',
    flexWrap: 'wrap',
  },
  stepCard: {
    flex: '1 1 240px',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    textAlign: 'center',
    gap: '16px',
    padding: '0 20px',
  },
  stepCircle: {
    width: '68px',
    height: '68px',
    borderRadius: '50%',
    background: 'linear-gradient(135deg, #fbbf24, #f59e0b)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: '1.6rem',
    fontWeight: '800',
    color: '#001b3d',
    boxShadow: '0 10px 24px rgba(251,191,36,0.45)',
    flexShrink: 0,
  },
  stepConnector: {
    height: '2px',
    width: '60px',
    minWidth: '40px',
    background: 'rgba(255,255,255,0.15)',
    marginTop: '34px',
    flexShrink: 0,
  },
  stepTitle: {
    fontFamily: "'Outfit', sans-serif",
    fontSize: '1.1rem',
    fontWeight: '700',
    color: '#ffffff',
    margin: 0,
  },
  stepDesc: {
    fontSize: '0.9rem',
    color: 'rgba(147,197,253,0.8)',
    lineHeight: '1.6',
    margin: 0,
  },
  ctaContainer: {
    width: '100%',
    maxWidth: '1200px',
    marginTop: '70px',
    display: 'flex',
    justifyContent: 'center',
  },
  ctaCard: {
    width: '100%',
    background: 'linear-gradient(135deg, rgba(0, 64, 128, 0.6) 0%, rgba(0, 51, 102, 0.85) 100%)',
    border: '1px solid rgba(251, 191, 36, 0.35)',
    borderRadius: '24px',
    padding: '50px 36px',
    textAlign: 'center',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '14px',
    boxShadow: '0 20px 50px rgba(0, 0, 0, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.1)',
    backdropFilter: 'blur(12px)',
  },
  ctaBadgeIcon: {
    width: '52px',
    height: '52px',
    borderRadius: '16px',
    background: 'linear-gradient(135deg, #fbbf24, #f59e0b)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: '0 6px 18px rgba(251, 191, 36, 0.4)',
    marginBottom: '4px',
  },
  ctaTitle: {
    fontFamily: "'Outfit', sans-serif",
    fontSize: 'clamp(1.6rem, 3.2vw, 2.3rem)',
    fontWeight: '800',
    color: '#ffffff',
    margin: 0,
    letterSpacing: '-0.5px',
  },
  ctaDesc: {
    fontSize: '1.05rem',
    color: 'rgba(147, 197, 253, 0.9)',
    margin: '0 0 12px',
    maxWidth: '560px',
  },
  teamSection: {
    background: 'linear-gradient(180deg, #003366 0%, #003c75 50%, #002e5e 100%)',
    padding: '30px 4% 90px 4%',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    width: '100%',
  },
  mentorGrid: {
    width: '100%',
    maxWidth: '1280px',
    display: 'grid',
    gridTemplateColumns: 'minmax(220px, 1fr) auto minmax(300px, 1.1fr)',
    gap: '56px',
    alignItems: 'center',
  },
  mentorLeftCol: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    textAlign: 'left',
  },
  visionBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
    padding: '8px 18px',
    borderRadius: '999px',
    background: 'rgba(0, 27, 61, 0.65)',
    border: '1px solid rgba(147, 197, 253, 0.28)',
    color: '#fbbf24',
    fontSize: '0.82rem',
    fontWeight: '700',
    letterSpacing: '0.9px',
    textTransform: 'uppercase',
    marginBottom: '22px',
  },
  visionHeadline: {
    display: 'flex',
    flexDirection: 'column',
    lineHeight: '1.06',
  },
  mentorBoldLine: {
    fontFamily: "'Outfit', sans-serif",
    fontSize: 'clamp(2.85rem, 5vw, 4.1rem)',
    fontWeight: '800',
    color: '#ffffff',
    letterSpacing: '-1px',
    lineHeight: '1.05',
  },
  mentorSerifLine: {
    fontFamily: "'Playfair Display', Georgia, 'Times New Roman', serif",
    fontStyle: 'italic',
    fontWeight: '500',
    fontSize: 'clamp(2.9rem, 5.1vw, 4.2rem)',
    color: '#fbbf24',
    lineHeight: '1.08',
  },
  visionBoldLine: {
    fontFamily: "'Outfit', sans-serif",
    fontSize: 'clamp(2.1rem, 3.6vw, 2.75rem)',
    fontWeight: '800',
    color: '#ffffff',
    letterSpacing: '-0.8px',
    lineHeight: '1.12',
  },
  visionSerifLine: {
    fontFamily: "'Playfair Display', Georgia, 'Times New Roman', serif",
    fontStyle: 'italic',
    fontWeight: '500',
    fontSize: 'clamp(2.15rem, 3.7vw, 2.8rem)',
    color: '#fbbf24',
    lineHeight: '1.14',
  },
  mentorPortraitFrame: {
    width: 'min(304px, 86vw)',
    aspectRatio: '304 / 382',
    borderRadius: '20px',
    padding: '10px',
    border: '2px solid rgba(251, 191, 36, 0.65)',
    boxShadow: '0 0 32px rgba(251, 191, 36, 0.25), 0 20px 45px rgba(0, 0, 0, 0.45)',
    background: '#22242a',
    flexShrink: 0,
  },
  mentorPortraitInner: {
    width: '100%',
    height: '100%',
    borderRadius: '12px',
    overflow: 'hidden',
  },
  portraitImg: {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    objectPosition: 'center top',
    display: 'block',
  },
  mentorBioCol: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    textAlign: 'left',
  },
  mentorEyebrow: {
    fontSize: '0.75rem',
    fontWeight: '700',
    letterSpacing: '1.8px',
    color: '#fbbf24',
    textTransform: 'uppercase',
    marginBottom: '8px',
  },
  mentorName: {
    fontFamily: "'Playfair Display', Georgia, 'Times New Roman', serif",
    fontSize: 'clamp(2rem, 3.2vw, 2.65rem)',
    fontWeight: '700',
    color: '#ffffff',
    lineHeight: '1.15',
    marginBottom: '6px',
  },
  mentorRole: {
    fontSize: '0.75rem',
    fontWeight: '700',
    letterSpacing: '1.6px',
    color: 'rgba(147, 197, 253, 0.85)',
    textTransform: 'uppercase',
    marginBottom: '20px',
  },
  mentorBio: {
    fontSize: '0.96rem',
    lineHeight: '1.68',
    color: 'rgba(226, 232, 240, 0.85)',
    margin: '0 0 26px 0',
    maxWidth: '430px',
  },
  mentorActions: {
    display: 'flex',
    gap: '14px',
    flexWrap: 'wrap',
  },
  teamBtnPrimary: {
    background: 'linear-gradient(135deg, #fbbf24, #f59e0b)',
    border: 'none',
    color: '#001b3d',
    fontWeight: '700',
    fontSize: '0.88rem',
    padding: '12px 24px',
    borderRadius: '12px',
    cursor: 'pointer',
    boxShadow: '0 6px 18px rgba(251, 191, 36, 0.25)',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
  },
  teamBtnGhost: {
    background: 'rgba(255, 255, 255, 0.08)',
    border: '1px solid rgba(147, 197, 253, 0.35)',
    color: '#ffffff',
    fontWeight: '600',
    fontSize: '0.88rem',
    padding: '12px 24px',
    borderRadius: '12px',
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
  },
  topYellowDivider: {
    width: '100%',
    maxWidth: '1280px',
    height: '1px',
    transform: 'scaleY(0.4)',
    transformOrigin: 'center',
    background: 'linear-gradient(90deg, rgba(251, 191, 36, 0.08) 0%, rgba(251, 191, 36, 0.9) 20%, rgba(251, 191, 36, 0.95) 50%, rgba(251, 191, 36, 0.9) 80%, rgba(251, 191, 36, 0.08) 100%)',
    margin: '0 auto 44px auto',
  },
  teamDivider: {
    width: '100%',
    maxWidth: '1280px',
    height: '1px',
    background: 'linear-gradient(90deg, rgba(147,197,253,0.03) 0%, rgba(147,197,253,0.25) 50%, rgba(147,197,253,0.03) 100%)',
    margin: '64px auto',
  },
  teamHeader: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    textAlign: 'center',
  },
  teamHeadline: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    lineHeight: '1.14',
  },
  teamSub: {
    fontSize: '0.9rem',
    color: 'rgba(147, 197, 253, 0.8)',
    margin: '14px 0 0 0',
    lineHeight: '1.5',
  },
  teamCardsRow: {
    display: 'flex',
    justifyContent: 'center',
    gap: '40px',
    flexWrap: 'wrap',
    marginTop: '44px',
    width: '100%',
    maxWidth: '1100px',
  },
  devCard: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    textAlign: 'left',
  },
  devPortraitFrame: {
    width: 'min(285px, 84vw)',
    aspectRatio: '285 / 335',
    borderRadius: '20px',
    overflow: 'hidden',
    background: 'transparent',
    backgroundClip: 'padding-box',
    border: '2px solid transparent',
    boxShadow: '0 18px 40px rgba(0, 0, 0, 0.4)',
  },
  devPortraitImg: {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    objectPosition: 'center top',
    display: 'block',
  },
  devName: {
    fontFamily: "'Playfair Display', Georgia, 'Times New Roman', serif",
    fontSize: '1.25rem',
    fontWeight: '600',
    color: '#ffffff',
    margin: '26px 0 12px 0',
    width: '100%',
    textAlign: 'center',
  },
  footer: {
    background: '#00264d',
    padding: '40px 4%',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '10px',
    borderTop: '1px solid rgba(255,255,255,0.06)',
    width: '100%',
  },
  footerLogo: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    marginBottom: '6px',
  },
  footerText: {
    fontSize: '0.9rem',
    color: 'rgba(147,197,253,0.7)',
    margin: 0,
    textAlign: 'center',
  },
  footerCredit: {
    fontSize: '0.88rem',
    color: 'rgba(147,197,253,0.6)',
    margin: 0,
    textAlign: 'center',
  },
  logoIcon: {
    width: '38px',
    height: '38px',
    borderRadius: '10px',
    background: 'linear-gradient(135deg, #fbbf24, #f59e0b)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: '0 4px 14px rgba(251,191,36,0.4)',
    flexShrink: 0,
  },
  navBrand: {
    fontFamily: "'Outfit', sans-serif",
    fontWeight: '800',
    fontSize: '1.5rem',
    color: '#ffffff',
    letterSpacing: '-0.5px',
  },
};

export default LandingPage;
