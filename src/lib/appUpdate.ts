import { isPosBusy } from './posBusy';
import { shouldAcceptUpdateNow } from './swUpdatePolicy';

declare global {
  interface Window {
    __ssbPendingReload?: boolean;
  }
}

export function announceClientReady(): void {
  navigator.serviceWorker?.controller?.postMessage('ssb-client-ready');
}

export function acceptAppUpdateAndReload(): void {
  window.__ssbPendingReload = false;
  navigator.serviceWorker?.controller?.postMessage('ssb-accept-update');
  window.location.reload();
}

export function requestAppUpdateReload(): void {
  if (!shouldAcceptUpdateNow(isPosBusy())) {
    window.__ssbPendingReload = true;
    return;
  }
  acceptAppUpdateAndReload();
}

export async function waitForServiceWorkerActivation(): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) return;
  await registration.update();
  const worker = registration.installing || registration.waiting;
  if (!worker || worker.state === 'activated') return;
  await new Promise<void>((resolve) => {
    const finish = () => {
      if (worker.state === 'activated' || worker.state === 'redundant') {
        worker.removeEventListener('statechange', finish);
        resolve();
      }
    };
    worker.addEventListener('statechange', finish);
    finish();
    window.setTimeout(resolve, 8000);
  });
}
