import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './lib/randomUUID';
import App from './App.tsx';
import './index.css';
import { announceClientReady, requestAppUpdateReload } from './lib/appUpdate';
import { installMeasureCounters } from './lib/measureCommits';

installMeasureCounters();

declare global {
  interface Window {
    __ssbPendingReload?: boolean;
  }
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const swUrl = `${import.meta.env.BASE_URL}sw.js`;

    navigator.serviceWorker.register(swUrl).then(
      (registration) => {
        console.log('ServiceWorker registered:', registration.scope);
        setInterval(() => registration.update(), 5 * 60 * 1000);
        announceClientReady();
      },
      (error) => {
        console.log('ServiceWorker registration failed:', error);
      }
    );
  });

  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    requestAppUpdateReload();
    if (window.__ssbPendingReload) {
      refreshing = false;
    }
  });
}

const rootElement = document.getElementById('root');

if (!rootElement) {
  console.error('Root element with id="root" was not found in the document.');
} else {
  createRoot(rootElement).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
}
