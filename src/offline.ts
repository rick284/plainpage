/**
 * Calls back when a newer version has been fetched and is ready to run. Looks each time the app
 * comes back on screen, because a phone can keep one open for days without starting it afresh.
 */
export function whenUpdated(ready: () => void): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  let had = navigator.serviceWorker.controller !== null;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // The first one is this same version, taking over so it can work offline.
    if (had) ready();
    had = true;
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    void navigator.serviceWorker.getRegistration().then((r) => r?.update()).catch(() => { /* No network. It looks again next time. */ });
  });
}

/** Resolves true once every file needed to open the app with no network is cached. */
export async function prepareOffline(): Promise<boolean> {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return false;
  try {
    await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
    await navigator.serviceWorker.ready;
    return true;
  } catch {
    return false;
  }
}
