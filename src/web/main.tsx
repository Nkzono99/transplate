import './shims/globals';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { webApi } from './api';
import 'katex/dist/katex.min.css';
import '../theme.css';
import '../style.css';

// A page opened before an update can ask for chunks the new version no longer has; load the new version once.
window.addEventListener('vite:preloadError', event => {
  const last = Number(sessionStorage.getItem('transplate.reloadedForUpdate') ?? 0);
  if (Date.now() - last < 60_000) return;
  event.preventDefault();
  sessionStorage.setItem('transplate.reloadedForUpdate', String(Date.now()));
  location.reload();
});

// The App reads its platform from window.transplate, so set it before the App module loads.
window.transplate = webApi;
const { App } = await import('../App');
createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);

// Offline: the service worker keeps the app itself; manuscripts are in IndexedDB.
if ('serviceWorker' in navigator && import.meta.env.PROD) void navigator.serviceWorker.register('./sw.js').catch(() => {});
// Ask the browser not to evict saved manuscripts and unsynced comments under storage pressure.
void navigator.storage?.persist?.().catch(() => false);
