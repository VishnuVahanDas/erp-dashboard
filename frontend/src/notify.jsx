/* Notifications bell — everything waiting on you in the role you're viewing as. */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icon, call } from './ui.jsx';

const ago = (ms) => {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  return s < 3600 ? `${Math.max(1, Math.round(s / 60))}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`;
};
const ICON = {
  leave: 'calendar', 'leave-decided': 'calendar', fix: 'clock', 'fix-decided': 'clock', 'missed-punch': 'clock',
  onduty: 'pin', 'onduty-decided': 'pin',
  recommendation: 'money', salary: 'money', mbo: 'chat', overtime: 'bolt', 'overtime-decided': 'bolt',
  inventory: 'box', 'inventory-low': 'box', 'inventory-manager': 'box', 'inventory-approved': 'box', 'inventory-decided': 'box',
  expense: 'money', 'expense-decided': 'money', 'expense-receive': 'money', 'expense-pay': 'money', mail: 'mail',
};

export function NotificationBell({ me, role, onGo }) {
  const [data, setData] = useState({ count: 0, items: [] });
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const load = useCallback(async () => {
    try { setData(await call('GET', `/api/notifications?as=${role}`, null, me.token)); }
    catch { /* the bell stays quiet on errors; each tab shows its own */ }
  }, [me.token, role]);
  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    const esc = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); window.removeEventListener('keydown', esc); };
  }, [open]);
  // The panel hangs from the bell's right edge, but on phones the bell sits at the left of the header, so
  // that would put most of the panel off-screen: slide it to stay 16px inside the window on both sides.
  const [shift, setShift] = useState(null);
  useLayoutEffect(() => {
    if (!open) return undefined;
    const place = () => {
      if (!box.current) return;
      const vw = document.documentElement.clientWidth;
      const bell = box.current.getBoundingClientRect();
      const width = Math.min(380, vw - 32);
      const left = Math.max(16, Math.min(bell.right - width, vw - 16 - width));
      setShift(left - bell.left);
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);

  return (
    <div className="bell" ref={box}>
      <button className={`icon-btn neutral ${data.count ? 'has' : ''}`} title="Notifications"
              onClick={() => { setOpen(!open); if (!open) load(); }} aria-expanded={open}>
        <Icon name="bell" />
        {data.count > 0 && <em className="bell-count">{data.count > 99 ? '99+' : data.count}</em>}
      </button>
      {open && (
        <div className="bell-panel" role="dialog" aria-label="Notifications"
             style={shift == null ? undefined : { left: `${shift}px`, right: 'auto' }}>
          <div className="bell-head"><b>Waiting on you</b><span className="muted">{data.count || 'nothing'}</span></div>
          {!data.items.length ? <p className="dim bell-empty">You're all caught up.</p> : (
            <ul>
              {data.items.slice(0, 30).map((n) => (
                <li key={`${n.kind}${n.id}`}>
                  <button onClick={() => { setOpen(false); onGo(n.tab, n.as); }}>
                    <Icon name={ICON[n.kind] || 'bolt'} size={16} />
                    <span><b>{n.title}</b><small>{n.detail}</small></span>
                    <time>{ago(n.at)}</time>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
