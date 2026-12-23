import React, { useEffect, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';

/**
 * Search option placed at the top of the 2nd sidebar card (.admin-sidebar-nav)
 * above a horizontal divider line.
 * - Expanded: renders as a rounded pill search input that filters sidebar menu items live.
 * - Collapsed: renders as a centered circular Search icon button (clicking it expands & focuses).
 */
export default function SidebarNavSearch({ placeholder = 'Search menu...' }) {
  const wrapRef = useRef(null);
  const inputRef = useRef(null);
  const [query, setQuery] = useState('');
  const [emptyMatch, setEmptyMatch] = useState(false);

  // Filter sibling nav items cleanly inside the 2nd card without forcing parent re-renders
  useEffect(() => {
    const navEl = wrapRef.current?.closest('.admin-sidebar-nav');
    if (!navEl) return;

    const clean = query.trim().toLowerCase();
    const items = navEl.querySelectorAll('.admin-nav-item');
    let visibleCount = 0;

    items.forEach((btn) => {
      if (!clean) {
        btn.classList.remove('sidebar-search-hidden');
        visibleCount++;
      } else {
        const text = (btn.textContent || '').trim().toLowerCase();
        if (text.includes(clean)) {
          btn.classList.remove('sidebar-search-hidden');
          visibleCount++;
        } else {
          btn.classList.add('sidebar-search-hidden');
        }
      }
    });

    setEmptyMatch(Boolean(clean) && visibleCount === 0);
  }, [query]);

  // Clear search filter automatically whenever sidebar collapses into icon-only mode
  useEffect(() => {
    const sidebarEl = wrapRef.current?.closest('.admin-sidebar');
    if (!sidebarEl || typeof MutationObserver === 'undefined') return;

    const observer = new MutationObserver(() => {
      if (sidebarEl.classList.contains('collapsed')) {
        setQuery('');
      }
    });
    observer.observe(sidebarEl, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  const handleBoxClick = () => {
    const sidebarEl = wrapRef.current?.closest('.admin-sidebar');
    if (sidebarEl && sidebarEl.classList.contains('collapsed')) {
      const collapseBtn = sidebarEl.querySelector('.sidebar-collapse-btn');
      if (collapseBtn) collapseBtn.click();
      setTimeout(() => {
        inputRef.current?.focus();
      }, 60);
    } else {
      inputRef.current?.focus();
    }
  };

  return (
    <div ref={wrapRef} className="sidebar-nav-search-wrap">
      <div
        className="sidebar-nav-search-box"
        role="search"
        onClick={handleBoxClick}
      >
        <Search size={18} className="sidebar-nav-search-icon" />
        <input
          ref={inputRef}
          type="text"
          className="sidebar-nav-search-input"
          placeholder={placeholder}
          value={query}
          aria-label="Search sidebar menu"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setQuery('');
              inputRef.current?.blur();
            }
          }}
        />
        {query && (
          <button
            type="button"
            className="sidebar-nav-search-clear"
            aria-label="Clear search"
            onClick={(e) => {
              e.stopPropagation();
              setQuery('');
              inputRef.current?.focus();
            }}
          >
            <X size={14} />
          </button>
        )}
      </div>

      <div className="sidebar-nav-search-divider" aria-hidden="true" />

      {emptyMatch && (
        <div className="sidebar-nav-search-empty">No matching menu found</div>
      )}
    </div>
  );
}
