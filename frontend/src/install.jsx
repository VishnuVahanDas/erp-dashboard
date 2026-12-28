/* "Install app": the portal installs on a phone or computer as an app (a PWA: public/manifest.webmanifest
 * + public/sw.js), no app store needed. Chrome / Edge / Samsung Internet on Android and desktop give us an
 * install prompt to show; iPhone Safari has none, so there the button explains Share -> Add to Home Screen. */

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon, Modal } from './ui.jsx';

// The browser fires beforeinstallprompt once, possibly before React draws anything: keep it here.
let deferred = null;
const listeners = new Set();
const changed = () => listeners.forEach((f) => f());
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; changed(); });
  window.addEventListener('appinstalled', () => { deferred = null; changed(); });
}

const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
// iPadOS reports itself as a Mac, so a touch "Mac" is an iPad.
const ios = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** Shown only where installing is possible and the app isn't already running installed. */
export function InstallButton({ variant = 'icon' }) {
  const [, rerender] = useState(0);
  const [help, setHelp] = useState(false);
  useEffect(() => {
    const f = () => rerender((n) => n + 1);
    listeners.add(f);
    return () => listeners.delete(f);
  }, []);

  if (standalone() || (!deferred && !ios())) return null;

  const install = async () => {
    if (!deferred) { setHelp(true); return; }
    const prompt = deferred;
    deferred = null; // a prompt can be shown only once
    changed();
    await prompt.prompt();
  };

  return (
    <>
      {variant === 'icon'
        ? <button type="button" className="icon-btn neutral" title="Install app" aria-label="Install app" onClick={install}><Icon name="download" /></button>
        : <button type="button" className="btn ghost" onClick={install}><Icon name="download" size={16} />Install the app</button>}
      {help && createPortal(
        <Modal title="Install on iPhone" eyebrow="Vyom ERP app" onClose={() => setHelp(false)}>
          <ol className="install-steps">
            <li>Open this page in <b>Safari</b>.</li>
            <li>Tap the <b>Share</b> button (the square with an arrow, at the bottom or top of the screen).</li>
            <li>Scroll down and tap <b>Add to Home Screen</b>, then <b>Add</b>.</li>
          </ol>
          <p className="muted">Vyom ERP then opens from your home screen, full screen like an app.</p>
        </Modal>,
        document.body,
      )}
    </>
  );
}
