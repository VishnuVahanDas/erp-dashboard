/* "Install app": the portal installs on a phone or computer as an app (a PWA: public/manifest.webmanifest
 * + public/sw.js), no app store needed. Chrome / Edge / Samsung Internet on Android and desktop give us an
 * install prompt to show; iPhone and Mac Safari have none, so there the button explains the menu steps
 * (Share -> Add to Home Screen, File -> Add to Dock). */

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
// Browsers with no install prompt but a menu item for it: iPhone / iPad (Share -> Add to Home Screen) and
// Safari 17+ on a Mac (File -> Add to Dock, macOS 14 Sonoma). iPadOS reports itself as a Mac, so a touch
// "Mac" is an iPad. Chrome, Edge, Firefox and Opera on a Mac also say "Safari" in their user agent.
const manual = () => {
  const ua = navigator.userAgent;
  if (/iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'ios';
  const safari = /Macintosh/.test(ua) && /Safari\//.test(ua) && !/Chrome|Chromium|Edg\/|Firefox|OPR\//.test(ua);
  return safari && Number(ua.match(/Version\/(\d+)/)?.[1]) >= 17 ? 'mac' : null;
};

/** Shown only where installing is possible and the app isn't already running installed. */
export function InstallButton({ variant = 'icon' }) {
  const [, rerender] = useState(0);
  const [help, setHelp] = useState(false);
  useEffect(() => {
    const f = () => rerender((n) => n + 1);
    listeners.add(f);
    return () => listeners.delete(f);
  }, []);

  const how = manual();
  if (standalone() || (!deferred && !how)) return null;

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
      {help && how === 'mac' && createPortal(
        <Modal title="Install on your Mac" eyebrow="Vyom ERP app" onClose={() => setHelp(false)}>
          <ol className="install-steps">
            <li>In Safari's menu bar, open <b>File</b>.</li>
            <li>Choose <b>Add to Dock…</b>, then <b>Add</b>.</li>
          </ol>
          <p className="muted">Vyom ERP then opens from the Dock and Launchpad in its own window, like an app.
            Needs macOS 14 Sonoma or later; in Chrome or Edge on a Mac this button installs it directly.</p>
        </Modal>,
        document.body,
      )}
      {help && how === 'ios' && createPortal(
        <Modal title="Install on iPhone or iPad"eyebrow="Vyom ERP app" onClose={() => setHelp(false)}>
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
