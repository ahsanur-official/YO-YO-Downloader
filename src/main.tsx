import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

async function registerServiceWorkerSafely(): Promise<void> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return;
  }

  try {
    const res = await fetch('/sw.js', { cache: 'no-store' });
    if (!res.ok) {
      return;
    }
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('javascript')) {
      return;
    }

    let hasController = Boolean(navigator.serviceWorker.controller);
    let reloadedForSw = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hasController && !reloadedForSw) {
        reloadedForSw = true;
        window.location.reload();
      }
      hasController = true;
    });

    const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    void registration.update().catch(() => {});
  } catch {
    // Guarded registration: never let service worker failures break the app
  }
}

void registerServiceWorkerSafely();

createRoot(document.getElementById('root')!).render(<App />);
