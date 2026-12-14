import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './apiConfig.js'
import './index.css'
import App from './App.jsx'

// Service Worker Registration for PWA (Only in Production)
if (import.meta.env.PROD && 'serviceWorker' in navigator && window.location.protocol !== 'file:') {
  window.addEventListener('load', () => {
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      try {
        if (sessionStorage.getItem('sw_reloaded_v5')) return;
        sessionStorage.setItem('sw_reloaded_v5', '1');
      } catch {}
      refreshing = true;
      window.location.reload();
    });

    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        console.log('[PWA] Service Worker registered:', reg.scope);
        reg.update().catch(() => {});
      })
      .catch((err) => console.warn('[PWA] Service Worker registration failed:', err));
  });
} else if (import.meta.env.DEV && 'serviceWorker' in navigator) {
  // Unregister any stale service workers in development mode to prevent blank screen cache issues
  navigator.serviceWorker.getRegistrations().then((registrations) => {
    for (const registration of registrations) {
      registration.unregister();
    }
  });
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
