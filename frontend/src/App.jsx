import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Avatar, DroneMark, Empty, Icon, Modal, Stat, Toasts, call, dayOf, fmtDuration, greeting, groupByDay, hhmm,
  minutesBetween, roster, ThemeToggle, todayStr,
} from './ui.jsx';
import { DashboardLeave, EmployeeLeave, LeaveBalance, OpsLeave, makeBalanceOf } from './leave.jsx';
import { EmployeeMbo, OpsMbo, myTurn } from './mbo.jsx';
import { EmployeePayslips, OpsPayroll } from './payroll.jsx';
import { PersonDialog, TeamsView } from './team.jsx';
import { MyPunchFixes, PunchFixQueue } from './punchfix.jsx';
import { MyOnField, OnFieldHistory, OnFieldQueue, onFieldFor, pendingOnField } from './onduty.jsx';
import { PeopleCalendar, WorkCalendar } from './calendar.jsx';
import { NotificationBell } from './notify.jsx';
import { EmployeeInventory, OpsInventory } from './inventory.jsx';
import { OrgChart } from './orgchart.jsx';
import { ActivityLog } from './activity.jsx';
import { ExpensesTab } from './expenses.jsx';
import { Mailbox } from './mailbox.jsx';
import { PhotoUpload, ProfileMenu } from './profile.jsx';
import { InstallButton } from './install.jsx';

const TOKEN_KEY = 'attendance_token';
const roleKey = (id) => `vyom_role_${id}`;

/** Highest first — matches the backend's ordering. */
const ROLE_META = {
  director: { label: 'Director', icon: 'star', nav: 'Command' },
  manager: { label: 'Manager', icon: 'team', nav: 'My team' },
  employee: { label: 'Employee', icon: 'user', nav: 'My space' },
};
const ROLE_ORDER = ['director', 'manager', 'employee'];

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* private mode */ } },
};

/* The open module, per person and dashboard, kept for this browser tab only (sessionStorage):
   a refresh comes back to it, a new tab or a new sign-in starts on the first module. */
const EMPLOYEE_TABS = ['home', 'log', 'leave', 'mbo', 'payslips', 'inventory', 'expenses', 'mailbox', 'org'];
const OPS_TABS = ['today', 'all', 'people', 'leave', 'mbo', 'payroll', 'inventory', 'expenses', 'mailbox', 'org'];
const DIRECTOR_TABS = [...OPS_TABS, 'activity']; // the Activity log is the director's only
function useSavedTab(me, role, tabs, startTab) {
  const key = `vyom_tab_${me.id}_${role}`;
  const [tab, setTab] = useState(() => {
    if (startTab) return startTab;
    let saved = null;
    try { saved = sessionStorage.getItem(key); } catch { /* storage unavailable */ }
    return tabs.includes(saved) ? saved : tabs[0];
  });
  useEffect(() => {
    try { sessionStorage.setItem(key, tab); } catch { /* storage unavailable */ }
  }, [key, tab]);
  return [tab, setTab];
}


/* ---------------------------------------------------------------- shared */

function Clock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="clock">
      <span className="clock-time">{now.toLocaleTimeString('en-GB')}</span>
      <span className="clock-date">{now.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })}</span>
    </div>
  );
}



function RoleSwitch({ roles, role, onSwitch }) {
  const dashboards = ROLE_ORDER.filter((r) => roles.includes(r));
  if (dashboards.length < 2) return null;
  return (
    <div className="role-switch" role="tablist" aria-label="Switch dashboard role">
      {dashboards.map((r) => (
        <button key={r} role="tab" aria-selected={r === role} className={r === role ? 'active' : ''}
                title={`Switch to ${ROLE_META[r].label} dashboard`} onClick={() => onSwitch(r)}>
          <Icon name={ROLE_META[r].icon} size={15} /><span>{ROLE_META[r].label}</span>
        </button>
      ))}
    </div>
  );
}

/** Phone / small tablet layout: the sidebar becomes a top bar and the modules a slide-in menu (App.css, max-width: 900px). */
const MOBILE_QUERY = '(max-width: 900px)';
function useIsMobile() {
  const [mobile, setMobile] = useState(() => window.matchMedia?.(MOBILE_QUERY).matches ?? false);
  useEffect(() => {
    const mq = window.matchMedia?.(MOBILE_QUERY);
    if (!mq) return undefined;
    const on = (e) => setMobile(e.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return mobile;
}

function Shell({ me, ctx, nav, tab, setTab, title, subtitle, actions, children }) {
  const mobile = useIsMobile();
  const [navOpen, setNavOpen] = useState(false);
  const menuOpen = mobile && navOpen;
  useEffect(() => { if (!mobile) setNavOpen(false); }, [mobile]);
  // While the menu is open: Escape closes it and the page behind doesn't scroll.
  useEffect(() => {
    if (!menuOpen) return undefined;
    const esc = (e) => e.key === 'Escape' && setNavOpen(false);
    window.addEventListener('keydown', esc);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', esc); document.body.style.overflow = overflow; };
  }, [menuOpen]);
  const waiting = nav.some((n) => n.count);
  // One bell and one profile menu at a time: in the top bar on a phone, in the page header on a computer.
  const bell = (
    <NotificationBell me={me} role={ctx.role}
                      onGo={(t, as) => (as && as !== ctx.role ? ctx.switchRole(as, t) : setTab(t))} />
  );
  const profile = (
    <ProfileMenu me={me} onPhotoChange={() => window.location.reload()}
                 onPassword={ctx.openPassword} onLogout={ctx.logout} />
  );
  const go = (key) => { setTab(key); setNavOpen(false); };

  return (
    <div className="shell">
      <aside className={`sidebar ${menuOpen ? 'nav-open' : ''}`}>
        {mobile && (
          <button type="button" className="icon-btn neutral nav-toggle" aria-label="Open menu" aria-expanded={menuOpen}
                  aria-controls="side-nav" onClick={() => setNavOpen(true)}>
            <Icon name="menu" />
            {waiting && <i className="nav-toggle-dot" aria-hidden="true" />}
          </button>
        )}
        <div className="brand">
          <DroneMark size={38} />
          <div>
            <b>VYOM</b>
            <span>Drones ERP</span>
          </div>
        </div>
        <RoleSwitch roles={me.roles} role={ctx.role} onSwitch={(r) => { setNavOpen(false); ctx.switchRole(r); }} />
        <nav className="side-nav" id="side-nav" aria-label="Modules" {...(mobile && !menuOpen ? { inert: '' } : {})}>
          {mobile && (
            <div className="drawer-head">
              <div className="brand"><DroneMark size={32} /><div><b>VYOM</b><span>Drones ERP</span></div></div>
              <button type="button" className="icon-btn neutral" aria-label="Close menu" onClick={() => setNavOpen(false)}>
                <Icon name="close" />
              </button>
            </div>
          )}
          <span className="nav-label">{ROLE_META[ctx.role].nav}</span>
          {nav.map((n) => (
            <button key={n.key} className={`nav-item ${tab === n.key ? 'active' : ''}`} onClick={() => go(n.key)}>
              <Icon name={n.icon} />
              <span>{n.label}</span>
              {n.count ? <em className="nav-count">{n.count}</em> : null}
            </button>
          ))}
        </nav>
        {menuOpen && <div className="nav-backdrop" aria-hidden="true" onClick={() => setNavOpen(false)} />}
        <div className="side-foot">
          <div className="me-chip">
            <Avatar label={me.name || me.email} />
            <div>
              <b>{me.name || me.email.split('@')[0]}</b>
              <span>{ROLE_META[ctx.role].label}{me.enrollNumber ? ` · #${me.enrollNumber}` : ''}</span>
            </div>
          </div>
          {mobile && bell}
          {mobile && profile}
          <InstallButton />
          <ThemeToggle />
        </div>
      </aside>

      <main className="main">
        <header className="main-head">
          <div>
            <span className="eyebrow">{subtitle}</span>
            <h1>{title}</h1>
          </div>
          <div className="head-right">
            {/* an item can belong to another role (your own missed punch while viewing as manager) */}
            {!mobile && bell}
            <Clock />
            {!mobile && profile}
            {actions}
          </div>
        </header>
        {children}
      </main>
    </div>
  );
}


const ago = (s) => s == null ? 'never' : s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : `${Math.floor(s / 3600)}h ago`;

function AgentChip({ agent }) {
  if (!agent) return null;
  const name = agent.mode === 'local' ? 'Local device' : agent.host ? `Agent ${agent.host}` : 'Sync agent';
  const state = !agent.host && agent.mode === 'agent' ? 'never connected'
    : !agent.online ? `offline · seen ${ago(agent.lastSeenSecondsAgo)}`
    : agent.lastError ? 'last sync failed'
    : `synced ${ago(agent.lastSyncSecondsAgo)}`;
  const cls = !agent.online ? 'off' : agent.lastError ? 'warn' : 'on';
  return (
    <div className={`agent-chip ${cls}`} title={agent.lastError || agent.device || ''}>
      <i />
      <div><b>{name}</b><span>{state}</span></div>
    </div>
  );
}

/** How a punch was recorded; an approved missed-punch fix says who added it, an on-field day where it was. */
function ModeTag({ label, addedBy }) {
  if (addedBy && label?.startsWith('On field')) return <span className="mode-tag duty" title={`Work outside the office, approved by ${addedBy}`}>{label}</span>;
  if (addedBy) return <span className="mode-tag manual" title="Not from the device: an approved missed-punch request">Added by {addedBy} on request</span>;
  const k = (label || '').toLowerCase();
  const cls = k.includes('face') ? 'face' : k.includes('card') ? 'card' : k.includes('finger') ? 'finger' : 'other';
  return <span className={`mode-tag ${cls}`}>{label || '—'}</span>;
}

/* ------------------------------------------------------------------ auth */

function AuthScreen({ onLogin }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      onLogin(await call('POST', '/api/auth/login', { email, password }));
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  return (
    <div className="auth">
      <section className="auth-hero">
        <div className="sky-grid" />
        <svg className="flight" viewBox="0 0 600 400" preserveAspectRatio="none" aria-hidden="true">
          <path id="fp" d="M-20 340 C 120 300, 180 120, 320 160 S 520 60, 640 40" />
          <circle r="5" className="flight-dot">
            <animateMotion dur="9s" repeatCount="indefinite"><mpath href="#fp" /></animateMotion>
          </circle>
        </svg>
        <div className="radar"><div className="sweep" /><i style={{ top: '30%', left: '62%' }} /><i style={{ top: '64%', left: '28%' }} /><i style={{ top: '45%', left: '78%' }} /></div>
        <div className="hero-copy">
          <div className="hero-brand"><DroneMark size={54} /><span>VYOM DRONES</span></div>
          <h2>Every crew member,<br /><em>on the radar.</em></h2>
          <p>Attendance, approvals and crew operations for Vyom Drones Pvt Ltd — synced straight from the hangar terminal.</p>
          <div className="hero-telemetry">
            <div><span>ALT</span><b>120 m</b></div>
            <div><span>HDG</span><b>072°</b></div>
            <div><span>LINK</span><b className="ok">● LIVE</b></div>
          </div>
        </div>
      </section>

      <section className="auth-panel">
        <ThemeToggle className="theme-corner" />
        <form className="auth-card" onSubmit={submit}>
          <div className="auth-mobile-brand"><DroneMark size={40} /><b>VYOM DRONES</b></div>
          <span className="eyebrow">Pre-flight check</span>
          <h1>Sign in to the ERP</h1>
          <p className="muted">
            Use the company email and password your director or manager set up for you.
          </p>
          <label className="field">
            <span>Email</span>
            <input type="email" placeholder="you@vyomdrones.com" value={email}
                   onChange={(e) => setEmail(e.target.value)} required autoFocus />
          </label>
          <label className="field">
            <span>Password</span>
            <input type="password" placeholder="Your password" value={password}
                   onChange={(e) => setPassword(e.target.value)} required />
          </label>
          <button className="btn primary block" disabled={busy}>
            {busy ? 'Contacting tower…' : 'Take off  →'}
          </button>
          {error && <div className="inline err">{error}</div>}
          <p className="auth-hint">No account yet? Ask a director or your manager to add you.</p>
          <InstallButton variant="button" />
        </form>
        <p className="auth-foot">© {new Date().getFullYear()} Vyom Drones Pvt Ltd</p>
      </section>
    </div>
  );
}

/* -------------------------------------------------------------- punch UI */

function PunchTable({ punches, showName, empty = 'No punches recorded yet.' }) {
  if (!punches.length) return <Empty title={empty} hint="Punches appear here after the device syncs." />;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {showName && <th>Crew member</th>}
            <th>Date</th>
            <th>Time</th>
            <th>Verified by</th>
          </tr>
        </thead>
        <tbody>
          {punches.map((p, i) => (
            <tr key={i} className={p.addedBy ? 'manual-row' : ''}>
              {showName && (
                <td><div className="who"><Avatar label={p.name || `#${p.enrollNumber}`} /><span>{p.name || `Crew #${p.enrollNumber}`}<small>#{p.enrollNumber}</small></span></div></td>
              )}
              <td className="mono dim">{dayOf(p.time)}</td>
              <td className="mono strong">{hhmm(p.time)}</td>
              <td><ModeTag label={p.verifyLabel} addedBy={p.addedBy} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function HourChart({ punches }) {
  const hours = Array.from({ length: 17 }, (_, i) => i + 6); // 06..22
  const counts = hours.map((h) => punches.filter((p) => Number(p.time.slice(11, 13)) === h).length);
  const max = Math.max(1, ...counts);
  const nowH = new Date().getHours();
  return (
    <div className="hours">
      {hours.map((h, i) => (
        <div key={h} className={`hour ${h === nowH ? 'now' : ''}`} title={`${counts[i]} punch(es) at ${h}:00`}>
          <div className="bar-track"><div className="bar" style={{ height: `${(counts[i] / max) * 100}%` }}>{counts[i] > 0 && <em>{counts[i]}</em>}</div></div>
          <span>{String(h).padStart(2, '0')}</span>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------- employee */

function EmployeeView({ me, ctx }) {
  const [tab, setTab] = useSavedTab(me, 'employee', EMPLOYEE_TABS, ctx.startTab);
  const [punches, setPunches] = useState([]);
  const [myFixes, setMyFixes] = useState([]); // own punch-fix requests, from MyPunchFixes
  const [myField, setMyField] = useState([]); // own on-field requests, from MyOnField
  const [error, setError] = useState(null);
  const linked = me.enrollNumber != null;
  // latest live request per day (the list is newest first), for the Note column
  const fixByDay = {};
  for (const f of myFixes) if (f.status !== 'cancelled' && !fixByDay[f.day]) fixByDay[f.day] = f;

  const load = useCallback(async () => {
    if (!linked) return;
    try {
      const d = await call('GET', '/api/attendance/my', null, me.token);
      setPunches(d.punches || []);
      setError(null);
    } catch (e) { setError(e.message); }
  }, [me.token, linked]);

  const [mbos, setMbos] = useState([]);
  const loadMbo = useCallback(async () => {
    try { setMbos((await call('GET', '/api/mbo/my', null, me.token)).threads || []); }
    catch (e) { setError(e.message); }
  }, [me.token]);

  const [mailUnread, setMailUnread] = useState(0);
  const loadMail = useCallback(() => {
    call('GET', '/api/mail/unread', null, me.token).then((d) => setMailUnread(d.unread || 0)).catch(() => {});
  }, [me.token]);

  useEffect(() => {
    load(); loadMbo(); loadMail();
    const t = setInterval(() => { load(); loadMbo(); loadMail(); }, 30000); // live-ish updates
    return () => clearInterval(t);
  }, [load, loadMbo, loadMail]);
  const mboWaiting = mbos.filter((t) => t.status === 'open' && t.waitingOn === 'employee').length;

  const days = useMemo(() => groupByDay(punches), [punches]);
  const today = days[todayStr()] || [];
  const onDuty = today.length % 2 === 1;
  const todayMin = today.length ? minutesBetween(today[0].time, onDuty ? new Date().toLocaleString('sv') : today[today.length - 1].time) : 0;

  const week = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(); d.setDate(d.getDate() - (6 - i));
    const key = d.toLocaleDateString('sv');
    const list = days[key] || [];
    return {
      key, label: d.toLocaleDateString('en-GB', { weekday: 'short' }), date: d.getDate(),
      minutes: list.length > 1 ? minutesBetween(list[0].time, list[list.length - 1].time) : 0,
      present: list.length > 0,
    };
  });
  const weekMin = week.reduce((s, d) => s + d.minutes, 0);
  const presentDays = week.filter((d) => d.present).length;
  const name = me.name || me.email.split('@')[0];

  return (
    <Shell me={me} ctx={ctx} tab={tab} setTab={setTab}
           nav={[
             { key: 'home', label: 'My dashboard', icon: 'radar' },
             { key: 'log', label: 'Punch history', icon: 'log' },
             { key: 'leave', label: 'Leave', icon: 'calendar' },
             { key: 'mbo', label: 'Objectives', icon: 'chat', count: mboWaiting },
             { key: 'payslips', label: 'Payslips', icon: 'money' },
             { key: 'inventory', label: 'Inventory', icon: 'box' },
             { key: 'expenses', label: 'Expenses', icon: 'money' },
             { key: 'mailbox', label: 'Mailbox', icon: 'mail', count: mailUnread },
             { key: 'org', label: 'Org chart', icon: 'org' },
           ]}
           subtitle={{ home: greeting(), leave: 'Leave tracking', mbo: 'Weekly objectives & conversations', payslips: 'Payroll', inventory: 'Items & assets', expenses: 'Claims & reimbursements', mailbox: 'Messages · To, Cc & Bcc by name', org: 'Who reports to whom' }[tab] || 'Personal history'}
           title={{ home: name, leave: 'My leave', mbo: 'My objectives', payslips: 'My payslips', inventory: 'Inventory', expenses: 'My expenses', mailbox: 'Mailbox', org: 'Org chart' }[tab] || 'My punch history'}>
      <Toasts error={error} onClose={() => setError(null)} />

      {tab === 'home' && <LeaveBalance me={me} />}
      {tab === 'leave' && <EmployeeLeave me={me} />}
      {tab === 'mbo' && <EmployeeMbo me={me} threads={mbos} reload={loadMbo} />}
      {tab === 'payslips' && <EmployeePayslips me={me} />}
      {tab === 'inventory' && <EmployeeInventory me={me} />}
      {tab === 'expenses' && <ExpensesTab me={me} />}
      {tab === 'mailbox' && <Mailbox me={me} onUnread={setMailUnread} />}
      {tab === 'org' && <OrgChart me={me} />}

      {!linked && (tab === 'home' || tab === 'log') && (
        <section className="panel">
          <Empty title="Not linked to a device user yet"
                 hint="A director needs to link your account to your profile on the attendance terminal before your punches show up here." />
        </section>
      )}

      {linked && tab === 'home' && (<>
        <section className={`duty ${onDuty ? 'on' : ''}`}>
          <div className="duty-ring">
            <svg viewBox="0 0 120 120">
              <circle cx="60" cy="60" r="52" className="ring-bg" />
              <circle cx="60" cy="60" r="52" className="ring-fg"
                      style={{ strokeDashoffset: 327 - 327 * Math.min(1, todayMin / 480) }} />
            </svg>
            <div><b>{fmtDuration(todayMin)}</b><span>of 8h shift</span></div>
          </div>
          <div className="duty-info">
            <span className={`pill ${onDuty ? 'live' : today.length ? 'done' : 'idle'}`}>
              {onDuty ? '● On base' : today.length ? 'Signed out' : 'Not checked in'}
            </span>
            <h2>{onDuty ? 'You are cleared for operations.' : today.length ? 'Shift logged for today.' : 'Awaiting your first punch today.'}</h2>
            <div className="duty-facts">
              <div><span>First in</span><b>{today[0] ? hhmm(today[0].time) : '--:--'}</b></div>
              <div><span>Last punch</span><b>{today.length ? hhmm(today[today.length - 1].time) : '--:--'}</b></div>
              <div><span>Punches</span><b>{today.length}</b></div>
              <div><span>Device ID</span><b>#{me.enrollNumber ?? '—'}</b></div>
            </div>
          </div>
        </section>

        <div className="grid-2">
          <section className="panel">
            <div className="panel-head"><h3>Last 7 days</h3><span className="muted">{fmtDuration(weekMin)} · {presentDays}/7 days</span></div>
            <div className="week">
              {week.map((d) => (
                <div key={d.key} className={`wday ${d.key === todayStr() ? 'today' : ''} ${d.present ? 'present' : ''}`}>
                  <div className="wbar"><div style={{ height: `${Math.min(100, (d.minutes / 600) * 100)}%` }} /></div>
                  <b>{d.date}</b><span>{d.label}</span>
                </div>
              ))}
            </div>
          </section>
          <section className="panel">
            <div className="panel-head"><h3>Today's timeline</h3></div>
            {today.length === 0 ? <Empty title="No punches today" hint="Punch in at the hangar terminal to start your shift." /> : (
              <ol className="timeline">
                {today.map((p, i) => (
                  <li key={i} className={i % 2 === 0 ? 'in' : 'out'}>
                    <b className="mono">{hhmm(p.time)}</b>
                    <span>{i % 2 === 0 ? 'Checked in' : 'Checked out'}</span>
                    <ModeTag label={p.verifyLabel} addedBy={p.addedBy} />
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      </>)}

      {tab === 'home' && <WorkCalendar me={me} days={days} linked={linked} />}

      {tab === 'log' && <MyPunchFixes me={me} onLoaded={setMyFixes} />}
      {tab === 'log' && <MyOnField me={me} onLoaded={setMyField} />}

      {linked && tab === 'log' && (
        <section className="panel">
          {Object.keys(days).length === 0 ? <Empty title="No history yet" hint="Your punches will appear here once synced." /> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Date</th><th>First in</th><th>Last out</th><th>Duration</th><th>Punches</th><th>Note</th></tr></thead>
                <tbody>
                  {Object.entries(days).map(([d, list]) => {
                    const added = list.filter((p) => p.addedBy);
                    const incomplete = list.length % 2 === 1 && d !== todayStr();
                    const fix = fixByDay[d];
                    const field = onFieldFor(myField, d);
                    return (
                      <tr key={d} className={added.length ? 'manual-row' : ''}>
                        <td className="strong">{new Date(d).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' })}</td>
                        <td className={`mono ${list[0].addedBy ? 'manual-time' : ''}`}>{hhmm(list[0].time)}</td>
                        <td className={`mono ${list.length > 1 && list[list.length - 1].addedBy ? 'manual-time' : ''}`}>{list.length > 1 ? hhmm(list[list.length - 1].time) : '—'}</td>
                        <td className="mono strong">{fmtDuration(list.length > 1 ? minutesBetween(list[0].time, list[list.length - 1].time) : 0)}</td>
                        <td><span className="count">{list.length}</span></td>
                        <td className="note-cell">{added.length
                          ? <ModeTag label={added[0].verifyLabel} addedBy={added[0].addedBy} />
                          : incomplete ? <span className="pay-flag">missing punch</span> : <span className="dim">—</span>}
                          {fix?.status === 'approved' && fix.decisionNote && <small className="sub">“{fix.decisionNote}”</small>}
                          {fix?.status === 'rejected' && <small className="sub">declined by {fix.decidedBy || '—'}{fix.decisionNote ? ` — “${fix.decisionNote}”` : ''}</small>}
                          {fix?.status === 'pending' && <small className="sub">fix requested · waiting for approval</small>}
                          {field?.status === 'pending' && <small className="sub">on field requested · waiting for approval</small>}
                          {field?.status === 'rejected' && <small className="sub">on field declined by {field.decidedBy || '—'}{field.note ? ` — “${field.note}”` : ''}</small>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </Shell>
  );
}

/* --------------------------------------------------------------- people */


function RoleChips({ roles }) {
  return (
    <div className="role-chips">
      {ROLE_ORDER.filter((r) => roles.includes(r)).map((r) => (
        <span key={r} className={`role ${r}`}>{ROLE_META[r].label}</span>
      ))}
    </div>
  );
}

function ReportsTo({ lines }) {
  if (!lines?.length) return <span className="dim">—</span>;
  return (
    <div className="reports">
      {lines.map((l, i) => (
        <span key={i}>{l.managerName}{l.project && <small>{l.project}</small>}</span>
      ))}
    </div>
  );
}

/**
 * Create or edit a person. Directors can grant any role and edit everything;
 * managers can only add employees and must name at least one reporting manager.
 */
function PersonForm({ me, isDirector, person, onClose, onSaved }) {
  const editing = !!person;
  const [opts, setOpts] = useState({ managers: [], deviceUsers: {} });
  const [name, setName] = useState(person?.name || '');
  const [email, setEmail] = useState(person?.email || '');
  const [employeeCode, setEmployeeCode] = useState(person?.employeeCode || '');
  const [pan, setPan] = useState(person?.pan || '');
  const [designation, setDesignation] = useState(person?.designation || '');
  const [password, setPassword] = useState('');
  const [enroll, setEnroll] = useState(person?.enrollNumber ?? '');
  const [roles, setRoles] = useState(person?.roles || ['employee']);
  const [status, setStatus] = useState(person?.status || 'active');
  const [lines, setLines] = useState(
    person ? person.reportsTo.map((l) => ({ managerId: l.managerId, project: l.project }))
      : isDirector ? [] : [{ managerId: me.id, project: '' }]);
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    call('GET', '/api/people/options', null, me.token).then(setOpts).catch((e) => setError(e.message));
  }, [me.token]);

  const managers = opts.managers.filter((m) => m.id !== person?.id);
  const deviceUsers = { ...opts.deviceUsers };
  if (person?.enrollNumber != null) deviceUsers[person.enrollNumber] = `${person.name || person.email} (current)`;
  // directors sit at the top and report to nobody
  const topLevel = roles.includes('director');
  // managers must name a reporting manager; directors may leave it empty
  const needsManager = !isDirector;

  // employee is optional only for a director (director only); dropping director makes them an employee again
  const toggleRole = (r) => setRoles((rs) => {
    const next = rs.includes(r) ? rs.filter((x) => x !== r) : [...rs, r];
    return next.includes('director') || next.includes('employee') ? next : [...next, 'employee'];
  });
  const setLine = (i, patch) => setLines((ls) => ls.map((l, j) => j === i ? { ...l, ...patch } : l));

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const reportsTo = topLevel ? []
        : lines.filter((l) => l.managerId).map((l) => ({ managerId: Number(l.managerId), project: l.project.trim() }));
      if (needsManager && reportsTo.length === 0) throw new Error('pick at least one reporting manager');
      const body = {
        name, enrollNumber: enroll === '' ? null : Number(enroll), reportsTo, designation: designation.trim(),
        ...(isDirector ? { roles, employeeCode: employeeCode.trim(), pan: pan.trim() } : {}),
      };
      if (editing) {
        await call('PUT', `/api/people/${person.id}`, { ...body, email, status }, me.token);
      } else {
        await call('POST', '/api/people', { ...body, email, password }, me.token);
      }
      onSaved(editing ? `Updated ${name}` : `Added ${name}`);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  const resetPassword = async () => {
    setBusy(true); setError(null); setNotice(null);
    try {
      await call('POST', `/api/people/${person.id}/password`, { password: newPassword }, me.token);
      setNewPassword('');
      setNotice('Password reset. They have been signed out everywhere.');
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  return (
    <Modal title={editing ? (person.name || person.email) : isDirector ? 'Add a person' : 'Add an employee'}
           eyebrow={editing ? 'Edit person' : 'New account'} onClose={onClose}>
      <form className="person-form" onSubmit={submit}>
        <div className="form-grid">
          <label className="field">
            <span>Full name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
          </label>
          <label className="field">
            <span>Email {editing && <em className="dim">(their sign-in)</em>}</span>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <label className="field">
            <span>Designation <em className="dim">(optional, shown on the org chart)</em></span>
            <input value={designation} onChange={(e) => setDesignation(e.target.value)} maxLength={80} placeholder="e.g. Flight Engineer" />
          </label>
          {isDirector && (<>
            <label className="field">
              <span>Employee ID <em className="dim">(optional)</em></span>
              <input value={employeeCode} onChange={(e) => setEmployeeCode(e.target.value)} maxLength={40} placeholder="e.g. VD-014" />
            </label>
            <label className="field">
              <span>PAN <em className="dim">(optional)</em></span>
              <input value={pan} onChange={(e) => setPan(e.target.value.toUpperCase())} maxLength={10}
                     pattern="[A-Za-z]{5}[0-9]{4}[A-Za-z]" title="5 letters, 4 digits, 1 letter (ABCDE1234F)"
                     placeholder="ABCDE1234F" className="mono" />
            </label>
          </>)}
          {!editing && (
            <label className="field">
              <span>Initial password</span>
              <input type="text" value={password} onChange={(e) => setPassword(e.target.value)}
                     required minLength={6} placeholder="Minimum 6 characters — share it with them" />
            </label>
          )}
          <label className="field">
            <span>Device user (attendance terminal)</span>
            <select value={enroll} onChange={(e) => setEnroll(e.target.value)}>
              <option value="">Not linked yet</option>
              {Object.entries(deviceUsers).map(([n, label]) => (
                <option key={n} value={n}>{label} (#{n})</option>
              ))}
            </select>
          </label>
        </div>

        {isDirector && (
          <fieldset className="field">
            <span>Roles</span>
            <div className="role-picks">
              {ROLE_ORDER.map((r) => (
                <label key={r} className={`role-pick ${roles.includes(r) ? 'on' : ''} ${r === 'employee' && !topLevel ? 'locked' : ''}`}>
                  <input type="checkbox" checked={roles.includes(r)} disabled={r === 'employee' && !topLevel}
                         onChange={() => toggleRole(r)} />
                  <Icon name={ROLE_META[r].icon} size={15} />{ROLE_META[r].label}
                </label>
              ))}
            </div>
            <small className="dim">Everyone is an employee. Add Manager or Director on top; they switch between dashboards.
              A director who isn't on the staff can untick Employee (no My dashboard, no employee ID on the org chart).</small>
          </fieldset>
        )}

        {topLevel ? (
          <div className="field">
            <span>Reporting managers</span>
            <small className="dim">Directors don’t report to anyone{editing && person.reportsTo?.length ? ' — their old reporting lines are removed when you save' : ''}.</small>
          </div>
        ) : (
        <fieldset className="field">
          <span>Reporting managers {needsManager ? <em className="req">required</em> : <em className="dim">(optional)</em>}</span>
          <div className="lines">
            {lines.length === 0 && <small className="dim">No reporting manager yet.</small>}
            {lines.map((l, i) => (
              <div className="line" key={i}>
                <select value={l.managerId} onChange={(e) => setLine(i, { managerId: e.target.value })} required>
                  <option value="">Pick a manager…</option>
                  {managers.map((m) => (
                    <option key={m.id} value={m.id}>{m.name || m.email}{m.id === me.id ? ' (you)' : ''}</option>
                  ))}
                </select>
                <input placeholder="Project (optional)" value={l.project} onChange={(e) => setLine(i, { project: e.target.value })} />
                <button type="button" className="icon-btn" title="Remove" onClick={() => setLines(lines.filter((_, j) => j !== i))}>×</button>
              </div>
            ))}
            <button type="button" className="btn ghost small" onClick={() => setLines([...lines, { managerId: '', project: '' }])}>
              <Icon name="plus" size={15} />Add reporting manager
            </button>
          </div>
          <small className="dim">One person can report to different managers on different projects.</small>
        </fieldset>
        )}

        {editing && (
          <label className="field">
            <span>Status</span>
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="active">Active — can sign in</option>
              <option value="disabled">Disabled — signed out, can't sign in</option>
            </select>
          </label>
        )}

        {error && <div className="inline err">{error}</div>}
        {notice && <div className="inline ok">{notice}</div>}

        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Create account'}</button>
        </div>
      </form>

      {editing && (
        <div className="reset">
          <span className="eyebrow">Reset password</span>
          <div className="line">
            <input type="text" placeholder="New password (min 6)" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
            <button className="btn danger" disabled={busy || newPassword.length < 6} onClick={resetPassword}>Reset</button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function PasswordDialog({ me, onClose }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    if (next !== confirm) { setError("new passwords don't match"); return; }
    setBusy(true);
    try {
      await call('POST', '/api/auth/password', { current, next }, me.token);
      setDone(true);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  return (
    <Modal title="Change password" eyebrow="Your account" onClose={onClose}>
      {done ? (<>
        <div className="inline ok">Password changed.</div>
        <div className="modal-actions"><button className="btn primary" onClick={onClose}>Done</button></div>
      </>) : (
        <form className="person-form" onSubmit={submit}>
          <label className="field"><span>Current password</span>
            <input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} required autoFocus /></label>
          <label className="field"><span>New password</span>
            <input type="password" value={next} onChange={(e) => setNext(e.target.value)} required minLength={6} /></label>
          <label className="field"><span>Confirm new password</span>
            <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required minLength={6} /></label>
          {error && <div className="inline err">{error}</div>}
          <div className="modal-actions">
            <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
            <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button>
          </div>
        </form>
      )}
    </Modal>
  );
}

/* ------------------------------------------------- director & manager */

/**
 * Operations dashboard. Directors see everyone and manage all people;
 * managers see only the people who report to them and can add employees.
 */
function OpsView({ me, ctx, scope }) {
  const isDirector = scope === 'director';
  const [tab, setTab] = useSavedTab(me, scope, isDirector ? DIRECTOR_TABS : OPS_TABS, ctx.startTab);
  const [today, setToday] = useState([]);
  const [all, setAll] = useState([]);
  const [people, setPeople] = useState([]);
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  const [day, setDay] = useState('');
  const [pq, setPq] = useState('');
  const [peopleView, setPeopleView] = useState('teams'); // director: teams | all
  const [viewing, setViewing] = useState(null); // person whose details are open
  const [calendarOf, setCalendarOf] = useState(null); // account id picked in the calendar under the people list (null = the first)
  const [editing, setEditing] = useState(null); // null | 'new' | person
  const [leaves, setLeaves] = useState([]);
  const [leaveBalanceOf, setLeaveBalanceOf] = useState(null); // (accountId, year) -> balances
  const [mbos, setMbos] = useState([]);

  const [fixes, setFixes] = useState([]);
  const loadFixes = useCallback(async () => {
    try { setFixes((await call('GET', '/api/punch-fixes/team', null, me.token)).fixes || []); }
    catch (e) { setError(e.message); }
  }, [me.token]);

  // on-field requests (API: /api/on-duty), shown in Punch history next to the punches
  const [onDuty, setOnDuty] = useState([]);
  const [punchView, setPunchView] = useState('punches'); // Punch history: 'punches' | 'field'
  const loadOnDuty = useCallback(async () => {
    try { setOnDuty((await call('GET', isDirector ? '/api/on-duty/all' : '/api/on-duty/team', null, me.token)).requests || []); }
    catch (e) { setError(e.message); }
  }, [me.token, isDirector]);

  const loadMbo = useCallback(async () => {
    try {
      const d = await call('GET', isDirector ? '/api/mbo/all' : '/api/mbo/team', null, me.token);
      setMbos(d.threads || []);
    } catch (e) { setError(e.message); }
  }, [me.token, isDirector]);

  const loadLeave = useCallback(async () => {
    try {
      const d = await call('GET', isDirector ? '/api/leave/all' : '/api/leave/team', null, me.token);
      setLeaves(d.requests || []);
      setLeaveBalanceOf(() => makeBalanceOf(d.usage, d.quotas, d.personQuotas));
    } catch (e) { setError(e.message); }
  }, [me.token, isDirector]);

  const load = useCallback(async () => {
    // a picked day is fetched server-side; the unfiltered log is capped at 500 rows
    const dateQ = day ? `?date=${encodeURIComponent(day)}` : '';
    try {
      const [t, a, p] = await Promise.all(isDirector ? [
        call('GET', '/api/attendance/today', null, me.token),
        call('GET', `/api/attendance/all${dateQ}`, null, me.token),
        call('GET', '/api/people', null, me.token),
      ] : [
        call('GET', '/api/attendance/team?range=today', null, me.token),
        call('GET', `/api/attendance/team${dateQ}`, null, me.token),
        call('GET', '/api/team', null, me.token),
      ]);
      setToday(t.punches || []);
      setAll(a.punches || []);
      setPeople(isDirector ? p.people || [] : p.members || []);
      setError(null);
    } catch (e) { setError(e.message); }
  }, [me.token, isDirector, day]);

  const [agent, setAgent] = useState(null);
  const loadAgent = useCallback(async () => {
    if (!isDirector) return;
    try { setAgent(await call('GET', '/api/sync/status', null, me.token)); }
    catch { setAgent(null); }
  }, [me.token, isDirector]);

  useEffect(() => {
    load(); loadAgent(); loadLeave(); loadMbo(); loadFixes(); loadOnDuty();
    // the agent auto-syncs in the background; keep the dashboard fresh
    const t = setInterval(() => { load(); loadAgent(); loadLeave(); loadMbo(); loadFixes(); loadOnDuty(); }, 20000);
    return () => clearInterval(t);
  }, [load, loadAgent, loadLeave, loadMbo, loadFixes, loadOnDuty]);

  const flash = (msg) => { setNotice(msg); setTimeout(() => setNotice(null), 5000); };

  // full=true re-pulls every punch still on the device (inserts are idempotent)
  const sync = async (full = false) => {
    if (full && !window.confirm('Re-sync every punch still stored on the device? Existing punches are kept; duplicates are skipped.')) return;
    setBusy(true); setError(null);
    try {
      const r = await call('POST', '/api/sync', full ? { since: '2000-01-01T00:00:00' } : {}, me.token);
      flash(r.queued ? r.message
        : `Synced ${r.appended} new punch(es)${r.via?.startsWith('agent:') ? ` via ${r.via.slice(6)}` : ''}`);
      await load();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); loadAgent(); }
  };

  const crew = useMemo(() => roster(today), [today]);
  const onBase = crew.filter((c) => c.onBase).length;
  // a manager's team list has one row per project line; count people once
  const headcount = new Set(people.map((p) => p.id)).size;
  const activeCount = new Set(people.filter((p) => p.status === 'active').map((p) => p.id)).size;
  const filtered = all.filter((p) =>
    (!day || dayOf(p.time) === day) &&
    (!q || `${p.name} ${p.enrollNumber}`.toLowerCase().includes(q.toLowerCase())));
  const shownPeople = people.filter((p) => !pq ||
    `${p.name} ${p.email} ${p.employeeCode || ''} ${p.designation || ''} ${p.pan || ''} ${p.project || ''} ${(p.reportsTo || []).map((l) => `${l.managerName} ${l.project}`).join(' ')}`
      .toLowerCase().includes(pq.toLowerCase()));

  const peopleLabel = isDirector ? 'People' : 'My team';
  const titles = {
    today: [isDirector ? 'Dashboard' : 'Team today', isDirector ? 'Live operations' : 'Your reportees'],
    all: [isDirector ? 'Punch history' : 'Team punches', isDirector ? 'All punches' : 'Your reportees'],
    people: [peopleLabel, isDirector ? 'Roles & reporting' : 'People who report to you'],
    leave: ['Leave requests', isDirector ? 'Everyone · LTS' : 'Your team · LTS'],
    mbo: ['Objectives', isDirector ? 'Everyone · weekly objectives & conversations' : 'Your team · weekly objectives & conversations'],
    payroll: ['Payroll', isDirector ? 'Salaries, holidays & monthly runs' : 'Your team · finalized months'],
    inventory: ['Inventory', isDirector ? 'Ask for items · everyone’s requests' : 'Ask for items · your team’s requests'],
    expenses: ['Expenses', isDirector ? 'Everyone · approve, then an accountant pays' : 'Your team · approve, then an accountant pays'],
    mailbox: ['Mailbox', 'Messages · To, Cc & Bcc by name'],
    org: ['Org chart', 'Who reports to whom'],
    activity: ['Activity log', 'Who did what, and when · every module'],
  };
  const mboWaiting = mbos.filter((t) => myTurn(t, me)).length;
  const pendingLeave = leaves.filter((r) => r.status === 'pending' && r.accountId !== me.id).length;
  // badges: claims awaiting this person's decision, unread mail (refreshed when the tab changes)
  const [waiting, setWaiting] = useState({ expenses: 0, mail: 0 });
  const setMailUnread = useCallback((n) => setWaiting((w) => (w.mail === n ? w : { ...w, mail: n })), []);
  useEffect(() => {
    Promise.all([call('GET', `/api/expenses?as=${scope}`, null, me.token), call('GET', '/api/mail/unread', null, me.token)])
      .then(([e, m]) => setWaiting({
        expenses: (e.expenses || []).filter((r) => r.status === 'pending' && r.accountId !== me.id).length,
        mail: m.unread || 0,
      }))
      .catch(() => {});
  }, [me.token, me.id, scope, tab]);

  return (
    <Shell me={me} ctx={ctx} tab={tab} setTab={setTab}
           title={titles[tab][0]} subtitle={titles[tab][1]}
           nav={[
             { key: 'today', label: isDirector ? 'Dashboard' : 'Team today', icon: 'radar' },
             { key: 'all', label: isDirector ? 'Punch history' : 'Team punches', icon: 'log', count: pendingOnField(onDuty, me) },
             { key: 'people', label: peopleLabel, icon: 'crew', count: isDirector ? 0 : headcount },
             { key: 'leave', label: 'Leave requests', icon: 'calendar', count: pendingLeave },
             { key: 'mbo', label: 'Objectives', icon: 'chat', count: mboWaiting },
             { key: 'payroll', label: 'Payroll', icon: 'money' },
             { key: 'inventory', label: 'Inventory', icon: 'box' },
             { key: 'expenses', label: 'Expenses', icon: 'money', count: waiting.expenses },
             { key: 'mailbox', label: 'Mailbox', icon: 'mail', count: waiting.mail },
             { key: 'org', label: 'Org chart', icon: 'org' },
             ...(isDirector ? [{ key: 'activity', label: 'Activity log', icon: 'activity' }] : []),
           ]}
           actions={isDirector ? <>
             <AgentChip agent={agent} />
             <button className="btn ghost" onClick={() => sync(true)} disabled={busy || (agent && !agent.online)}
                     title="Re-pull every punch still stored on the device">
               Sync all history
             </button>
             <button className="btn primary" onClick={() => sync()} disabled={busy || (agent && !agent.online)}>
               <Icon name="sync" />{busy ? 'Syncing…' : 'Sync device'}
             </button>
           </> : (
             <button className="btn primary" onClick={() => setEditing('new')}><Icon name="plus" />Add employee</button>
           )}>
      <Toasts notice={notice} error={error} onClose={() => setError(null)} />

      {tab === 'today' && (<>
        <div className="stats">
          <Stat label="On base now" value={onBase} unit={` / ${crew.length}`} accent="cyan" icon="plane" foot="checked in, not yet out" />
          <Stat label={isDirector ? 'Crew present today' : 'Team present today'} value={crew.length} unit={isDirector ? '' : ` / ${headcount}`}
                accent="saffron" icon="crew" foot={`${activeCount} active account(s)`} />
          <Stat label="Punches today" value={today.length} icon="clock" foot={today[0] ? `last at ${hhmm(today[0].time)}` : 'no activity yet'} />
          <Stat label={isDirector ? 'People' : 'Reportees'} value={headcount} icon="team"
                foot={<button className="link" onClick={() => setTab('people')}>{isDirector ? 'Manage people →' : 'View team →'}</button>} />
        </div>

        <PunchFixQueue me={me} fixes={fixes} reload={loadFixes} />
        {isDirector && <DashboardLeave me={me} requests={leaves} balanceOf={leaveBalanceOf} reload={loadLeave} onOpenAll={() => setTab('leave')} />}

        <div className="grid-2 wide-left">
          <section className="panel">
            <div className="panel-head"><h3>Arrivals by hour</h3><span className="muted">06:00 – 22:00</span></div>
            <HourChart punches={today} />
          </section>
          <section className="panel">
            <div className="panel-head"><h3>Activity feed</h3><span className="live-dot">LIVE</span></div>
            {today.length === 0 ? <Empty title="Quiet skies" hint="No punches yet today." /> : (
              <ol className="feed">
                {today.slice(0, 8).map((p, i) => (
                  <li key={i}><Avatar label={p.name || `#${p.enrollNumber}`} /><div><b>{p.name || `Crew #${p.enrollNumber}`}</b><span>{p.verifyLabel}</span></div><time className="mono">{hhmm(p.time)}</time></li>
                ))}
              </ol>
            )}
          </section>
        </div>

        <section className="panel">
          <div className="panel-head"><h3>{isDirector ? "Today's crew" : "Today's team"}</h3><span className="muted">{crew.length} member(s)</span></div>
          {crew.length === 0 ? (
            <Empty title={!isDirector && headcount === 0 ? 'Nobody reports to you yet' : 'No one checked in yet'}
                   hint={!isDirector && headcount === 0 ? 'Add an employee, or ask a director to set you as someone’s reporting manager.' : 'Punches appear after the device syncs.'} />
          ) : (
            <div className="crew-grid">
              {crew.map((c) => (
                <div key={c.enrollNumber} className={`crew-card ${c.onBase ? 'on' : ''}`}>
                  <div className="crew-top"><Avatar label={c.name} /><div><b>{c.name}</b><span>#{c.enrollNumber}</span></div>
                    <span className={`pill ${c.onBase ? 'live' : 'done'}`}>{c.onBase ? 'On base' : 'Out'}</span></div>
                  <div className="crew-facts">
                    <div><span>In</span><b>{hhmm(c.first)}</b></div>
                    <div><span>Last</span><b>{hhmm(c.last)}</b></div>
                    <div><span>Logged</span><b>{fmtDuration(c.minutes)}</b></div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </>)}

      {tab === 'all' && <OnFieldQueue me={me} requests={onDuty} reload={loadOnDuty} />}
      {tab === 'all' && (
        <div className="role-picks pay-sections">
          {[['punches', 'Punches'], ['field', `On field${onDuty.length ? ` (${onDuty.length})` : ''}`]].map(([k, label]) => (
            <button key={k} className={`role-pick ${punchView === k ? 'on' : ''}`} onClick={() => setPunchView(k)}>{label}</button>
          ))}
        </div>
      )}
      {tab === 'all' && punchView === 'field' && <OnFieldHistory me={me} isDirector={isDirector} requests={onDuty} reload={loadOnDuty} />}
      {tab === 'all' && punchView === 'punches' && (
        <section className="panel">
          <div className="toolbar">
            <label className="search"><Icon name="search" /><input placeholder="Search crew name or ID…" value={q} onChange={(e) => setQ(e.target.value)} /></label>
            <input type="date" className="date" value={day} onChange={(e) => setDay(e.target.value)} />
            {(q || day) && <button className="btn ghost" onClick={() => { setQ(''); setDay(''); }}>Clear</button>}
            <span className="muted push">{filtered.length} record(s)</span>
          </div>
          <PunchTable punches={filtered} showName empty={all.length ? 'No matches for this filter' : 'No punches recorded yet.'} />
        </section>
      )}

      {tab === 'people' && isDirector && (
        <div className="role-picks pay-sections">
          {[['teams', 'Teams'], ['all', 'Everyone']].map(([k, label]) => (
            <button key={k} className={`role-pick ${peopleView === k ? 'on' : ''}`} onClick={() => setPeopleView(k)}>{label}</button>
          ))}
          <button className="btn primary push" onClick={() => setEditing('new')}><Icon name="plus" />Add person</button>
        </div>
      )}
      {tab === 'people' && isDirector && peopleView === 'teams' && (
        <TeamsView people={people} leaves={leaves} onOpenPerson={setViewing} />
      )}

      {tab === 'people' && (!isDirector || peopleView === 'all') && (
        <section className="panel">
          <div className="toolbar">
            <label className="search"><Icon name="search" /><input placeholder="Search name, employee ID, manager or project…" value={pq} onChange={(e) => setPq(e.target.value)} /></label>
            <span className="muted push">{headcount} {isDirector ? 'people' : 'reportee(s)'} · click a row for details</span>
            {!isDirector && <button className="btn primary" onClick={() => setEditing('new')}><Icon name="plus" />Add employee</button>}
          </div>
          {shownPeople.length === 0 ? (
            <Empty title={people.length ? 'No matches' : isDirector ? 'No people yet' : 'Nobody reports to you yet'}
                   hint={people.length ? 'Try a different search.' : 'Use “Add” to create the first account.'} />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  {isDirector
                    ? <tr><th>Person</th><th>PAN</th><th>Roles</th><th>Reports to</th><th>Device user</th><th>Status</th><th /></tr>
                    : <tr><th>Person</th><th>Project</th><th>Device user</th><th>Status</th></tr>}
                </thead>
                <tbody>
                  {shownPeople.map((p, i) => (
                    <tr key={`${p.id}-${i}`} className="mbo-row" onClick={() => setViewing(p)}>
                      <td><div className="who"><Avatar label={p.name || p.email} /><span>{p.name || p.email.split('@')[0]}{p.id === me.id && ' (you)'}<small>{[p.designation, p.employeeCode ? `ID ${p.employeeCode}` : 'no employee ID'].filter(Boolean).join(' · ')}</small></span></div></td>
                      {isDirector ? (<>
                        <td className="mono">{p.pan || <span className="dim">—</span>}</td>
                        <td><RoleChips roles={p.roles} /></td>
                        <td><ReportsTo lines={p.reportsTo} /></td>
                      </>) : <td>{p.project || <span className="dim">—</span>}</td>}
                      <td className="mono">{p.enrollNumber != null ? `#${p.enrollNumber}` : <span className="dim">not linked</span>}</td>
                      <td><span className={`pill ${p.status === 'active' ? 'live' : 'idle'}`}>{p.status}</span></td>
                      {isDirector && <td className="row-act"><button className="icon-btn neutral" title="Edit" onClick={(e) => { e.stopPropagation(); setEditing(p); }}><Icon name="edit" /></button></td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {tab === 'people' && (
        <div id="people-calendar" className="people-calendar">
          <PeopleCalendar me={me} people={people} personId={calendarOf} onPick={setCalendarOf} />
        </div>
      )}

      {viewing && <PersonDialog me={me} person={viewing} leaves={leaves} balanceOf={leaveBalanceOf} mbos={mbos}
                                onLeaveChanged={loadLeave} onClose={() => setViewing(null)}
                                onCalendar={viewing.status === 'active' ? () => {
                                  setCalendarOf(viewing.id); setViewing(null);
                                  requestAnimationFrame(() => document.getElementById('people-calendar')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
                                } : undefined}
                                onEdit={isDirector ? () => { setEditing(viewing); setViewing(null); } : undefined} />}

      {tab === 'leave' && <OpsLeave me={me} isDirector={isDirector} requests={leaves} balanceOf={leaveBalanceOf} reload={loadLeave} />}
      {tab === 'mbo' && <OpsMbo me={me} isDirector={isDirector} threads={mbos} people={people} reload={loadMbo} />}
      {tab === 'payroll' && <OpsPayroll me={me} isDirector={isDirector} people={people} />}
      {tab === 'inventory' && <OpsInventory me={me} isDirector={isDirector} people={people} />}
      {tab === 'expenses' && <ExpensesTab me={me} scope={scope} people={people} />}
      {tab === 'mailbox' && <Mailbox me={me} onUnread={setMailUnread} />}
      {tab === 'org' && <OrgChart me={me} isDirector={isDirector} />}
      {tab === 'activity' && isDirector && <ActivityLog me={me} people={people} />}

      {editing && (
        <PersonForm me={me} isDirector={isDirector} person={editing === 'new' ? null : editing}
                    onClose={() => setEditing(null)}
                    onSaved={async (msg) => {
                      setEditing(null); flash(msg); await load();
                      // own roles/name may have changed
                      if (editing !== 'new' && editing.id === me.id) ctx.refreshMe();
                    }} />
      )}
    </Shell>
  );
}

/* ------------------------------------------------------------------ app */

/** Remembered role if still held, else the highest one. */
function pickRole(me) {
  const saved = store.get(roleKey(me.id));
  return me.roles.includes(saved) ? saved : ROLE_ORDER.find((r) => me.roles.includes(r)) || 'employee';
}

export default function App() {
  const [me, setMe] = useState(undefined); // undefined = restoring session
  const [role, setRole] = useState('employee');
  const [startTab, setStartTab] = useState(null); // tab to open after a role switch
  const [pwOpen, setPwOpen] = useState(false);
  const token = me?.token || store.get(TOKEN_KEY);

  const adopt = useCallback((a, t) => {
    const next = { ...a, roles: a.roles?.length ? a.roles : ['employee'], token: t };
    setMe(next);
    setRole(pickRole(next));
  }, []);

  useEffect(() => {
    (async () => {
      const t = store.get(TOKEN_KEY);
      if (!t) { setMe(null); return; }
      try {
        adopt(await call('GET', '/api/auth/me', null, t), t);
      } catch {
        store.del(TOKEN_KEY);
        setMe(null);
      }
    })();
  }, [adopt]);

  const onLogin = (data) => {
    store.set(TOKEN_KEY, data.token);
    adopt(data, data.token);
  };

  const logout = async () => {
    await call('POST', '/api/auth/logout', null, token).catch(() => {});
    store.del(TOKEN_KEY);
    setMe(null);
  };

  const refreshMe = async () => {
    try { adopt(await call('GET', '/api/auth/me', null, token), token); }
    catch { logout(); }
  };

  if (me === undefined) return <div className="boot"><DroneMark size={64} /><span>Initialising systems…</span></div>;
  if (!me) return <AuthScreen onLogin={onLogin} />;

  const ctx = {
    role,
    startTab,
    switchRole: (r, tab = null) => { store.set(roleKey(me.id), r); setStartTab(tab); setRole(r); },
    logout,
    refreshMe,
    openPassword: () => setPwOpen(true),
  };

  return (<>
    {role === 'employee'
      ? <EmployeeView key="employee" me={me} ctx={ctx} />
      : <OpsView key={role} me={me} ctx={ctx} scope={role} />}
    {pwOpen && <PasswordDialog me={me} onClose={() => setPwOpen(false)} />}
  </>);
}
