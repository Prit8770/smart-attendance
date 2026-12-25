import { useEffect } from 'react';
import Lenis from 'lenis';
import 'lenis/dist/lenis.css';

/**
 * Mounts Lenis smooth scrolling globally across the Landing Page, Login Page,
 * and nested dashboard workspaces (.admin-main-wrapper, sidebar nav, tables, modals).
 */
export default function SmoothScrollManager() {
  useEffect(() => {
    const lenis = new Lenis({
      autoRaf: true,
      lerp: 0.085,
      smoothWheel: true,
      smoothKeyboard: true,
      wheelMultiplier: 0.95,
      touchMultiplier: 1.2,
      anchors: true,
      allowNestedScroll: 'smooth',
      prevent: (node) => {
        if (!node || typeof node.closest !== 'function') return false;
        return Boolean(
          node.closest('.leaflet-container') ||
          node.closest('.swal2-container') ||
          node.closest('[data-lenis-prevent]')
        );
      }
    });

    // Keep adopted nested dashboard scroller dimensions updated across tab/filter changes
    let resizeRaf = null;
    const scheduleNestedResize = () => {
      if (resizeRaf) return;
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = null;
        document.querySelectorAll('.admin-main-wrapper, .admin-sidebar-nav').forEach((el) => {
          const nested = Lenis.get(el);
          if (nested) nested.resize();
        });
      });
    };

    const mutationObserver = new MutationObserver(scheduleNestedResize);
    const rootEl = document.getElementById('root') || document.body;
    mutationObserver.observe(rootEl, { childList: true, subtree: true });

    let resizeObserver = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(scheduleNestedResize);
      resizeObserver.observe(document.body);
    }

    return () => {
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      mutationObserver.disconnect();
      if (resizeObserver) resizeObserver.disconnect();
      lenis.destroy();
    };
  }, []);

  return null;
}
