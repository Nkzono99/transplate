import './shims/globals';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { setOfflineReady, updateReady, webApi } from './api';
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
if ('serviceWorker' in navigator && import.meta.env.PROD) void watchForUpdates();

/**
 * The page is served from the cache, so a new version only takes over on the next load. A home-screen app is
 * rarely loaded again, so look for one whenever it comes back to the front, and tell the reader once it is ready.
 */
async function watchForUpdates() {
  const updated = !!navigator.serviceWorker.controller;
  if (updated) setOfflineReady(true);
  const registration = await navigator.serviceWorker.register('./sw.js').catch(() => undefined);
  if (!registration) return;
  if (registration.active) setOfflineReady(true);
  const track = (worker: ServiceWorker | null) => {
    if (!worker) return;
    if (worker.state === 'activated') { setOfflineReady(true); return; }
    worker.addEventListener('statechange', () => { if (worker.state === 'activated') setOfflineReady(true); });
  };
  track(registration.installing ?? registration.waiting);
  registration.addEventListener('updatefound', () => track(registration.installing));
  // The first install also takes control of the page; that is not a new version.
  if (updated) navigator.serviceWorker.addEventListener('controllerchange', async () => {
    const script = await fetch('./sw.js', { cache: 'no-store' }).then(response => response.text(), () => '');
    updateReady(/transplate-(\d+\.\d+\.\d+)-/.exec(script)?.[1]);
  }, { once: true });
  else navigator.serviceWorker.addEventListener('controllerchange', () => setOfflineReady(true), { once: true });
  const check = () => { if (navigator.onLine) void registration.update().catch(() => {}); };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  setInterval(check, 60 * 60 * 1000);
}
// Ask the browser not to evict saved manuscripts and unsynced comments under storage pressure.
void navigator.storage?.persist?.().catch(() => false);
