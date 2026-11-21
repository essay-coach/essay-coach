// Entry point. The logic lives in controller.js and the pure modules; this file only loads the
// Firebase module and hands it to the controller. If the SDK cannot load (offline, blocked CDN),
// the page still starts and explains what is missing.
import { startApp } from './controller.js';
import { startCompare } from './compare.js';

// Plain code without the SDK, so it works even when Firebase cannot load.
startCompare();

const fb = await import('./firebase.js').catch((error) => ({ loadError: error }));

startApp(fb).catch((error) => {
  const status = document.getElementById('check-status');
  if (status) status.textContent = `The page could not start (${error.message}). Reload it to try again.`;
});
