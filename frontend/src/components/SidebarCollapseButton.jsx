import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';

function extractSidebarItemLabel(targetEl) {
  if (!targetEl) return '';
  if (targetEl.classList.contains('sidebar-nav-search-box')) {
    return 'Search';
  }
  if (targetEl.classList.contains('admin-logout-btn')) {
    return targetEl.querySelector('span')?.textContent?.trim() || 'Sign Out';
  }
  if (targetEl.classList.contains('admin-user-profile-card')) {
    return targetEl.querySelector('.admin-user-profile-name')?.textContent?.trim() || '';
  }
  const primarySpan = targetEl.querySelector('span > span') || targetEl.querySelector('span');
  return primarySpan?.textContent?.trim() || '';
}

/**
 * Desktop-only circular frosted-glass toggle button placed on the upper-right
 * edge of the sidebar to collapse it into icon-only mode or expand it back.
 * Manages its own state & toggles classes directly on the parent <aside> so
 * heavy dashboard trees do not re-render during the slide animation.
 */
export default function SidebarCollapseButton() {
  const btnRef = useRef(null);
  const animTimerRef = useRef(null);
  const [collapsed, setCollapsed] = useState(false);
  const [tooltip, setTooltip] = useState(null);

  const handleToggle = () => {
    const next = !collapsed;
    const sidebarEl = btnRef.current?.closest('.admin-sidebar');
    const layoutEl = sidebarEl?.closest('.admin-layout');

    if (layoutEl) {
      layoutEl.classList.add('sidebar-animating');
      if (animTimerRef.current) clearTimeout(animTimerRef.current);
      animTimerRef.current = setTimeout(() => {
        layoutEl.classList.remove('sidebar-animating');
      }, 220);
    }

    if (sidebarEl) {
      sidebarEl.classList.toggle('collapsed', next);
    }

    setCollapsed(next);
  };

  useEffect(() => {
    return () => {
      if (animTimerRef.current) clearTimeout(animTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!collapsed) {
      setTooltip(null);
      return;
    }

    const sidebarEl = btnRef.current?.closest('.admin-sidebar');
    if (!sidebarEl) return;

    const navEl = sidebarEl.querySelector('.admin-sidebar-nav');

    const handleMouseOver = (e) => {
      const itemEl = e.target.closest('.admin-nav-item, .admin-logout-btn, .admin-user-profile-card, .sidebar-nav-search-box');
      if (!itemEl || !sidebarEl.contains(itemEl)) {
        setTooltip(null);
        return;
      }
      const label = extractSidebarItemLabel(itemEl);
      if (!label) {
        setTooltip(null);
        return;
      }
      const rect = itemEl.getBoundingClientRect();
      setTooltip({
        label,
        left: rect.right + 14,
        top: rect.top + rect.height / 2
      });
    };

    const hideTooltip = () => setTooltip(null);

    sidebarEl.addEventListener('mouseover', handleMouseOver);
    sidebarEl.addEventListener('mouseleave', hideTooltip);
    if (navEl) navEl.addEventListener('scroll', hideTooltip, { passive: true });
    window.addEventListener('resize', hideTooltip);

    return () => {
      sidebarEl.removeEventListener('mouseover', handleMouseOver);
      sidebarEl.removeEventListener('mouseleave', hideTooltip);
      if (navEl) navEl.removeEventListener('scroll', hideTooltip);
      window.removeEventListener('resize', hideTooltip);
    };
  }, [collapsed]);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className="sidebar-collapse-btn"
        onClick={handleToggle}
        title={collapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
        aria-label={collapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
      >
        {collapsed ? <ChevronRight size={17} strokeWidth={2.6} /> : <ChevronLeft size={17} strokeWidth={2.6} />}
      </button>

      {collapsed && tooltip && typeof document !== 'undefined' && createPortal(
        <div
          className="collapsed-sidebar-glass-tooltip"
          style={{
            left: `${tooltip.left}px`,
            top: `${tooltip.top}px`
          }}
        >
          <span className="collapsed-sidebar-glass-tooltip-arrow" />
          <span>{tooltip.label}</span>
        </div>,
        document.body
      )}
    </>
  );
}
