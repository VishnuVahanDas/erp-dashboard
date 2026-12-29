/*
 * Activity log (directors): who did what, to whom and when, from GET /api/activity. Newest first, grouped by
 * day, filtered by date range, area, person and text; "Load more" pages back; CSV of what is shown.
 * ChangeHistory: the same entries for one list (in-charges, accountants), inside the panel that keeps it.
 * The server decides what is logged (ActivityService): never passwords or the mailbox.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Avatar, Empty, Icon, call, todayStr } from './ui.jsx';

export const AREAS = {
  account: { label: 'Sign-in & account', icon: 'key' },
  people: { label: 'People', icon: 'crew' },
  'punch-fix': { label: 'Punch fixes', icon: 'clock' },
  'on-field': { label: 'On field', icon: 'pin' },
  leave: { label: 'Leave', icon: 'calendar' },
  overtime: { label: 'Overtime', icon: 'bolt' },
  mbo: { label: 'Objectives', icon: 'chat' },
  payroll: { label: 'Payroll', icon: 'money' },
  inventory: { label: 'Inventory', icon: 'box' },
  expenses: { label: 'Expenses', icon: 'money' },
  sync: { label: 'Device sync', icon: 'sync' },
};

/*
 * What each action says. {s} is the person it was about; when that is the one who did it, the phrase
 * without {s} (own) is used if there is one. Unknown actions fall back to the raw key.
 */
const SAYS = {
  account: {
    'signed-in': 'signed in', 'signed-out': 'signed out', 'sign-in-failed': 'sign-in failed for {s}',
    'password-changed': 'changed their password',
  },
  people: {
    'person-added': 'added {s}', 'person-updated': 'edited {s}', 'password-reset': 'reset the password of {s}',
    'photo-changed': 'changed their photo', 'photo-removed': ['removed the photo of {s}', 'removed their photo'],
  },
  'punch-fix': {
    requested: 'asked for a punch fix', cancelled: 'withdrew a punch fix',
    approved: 'approved the punch fix of {s}', declined: 'declined the punch fix of {s}',
  },
  'on-field': {
    requested: 'asked for on-field days', cancelled: ['cancelled the on-field request of {s}', 'withdrew an on-field request'],
    approved: 'approved on-field days of {s}', declined: 'declined on-field days of {s}',
  },
  leave: {
    requested: 'applied for leave', cancelled: ['cancelled leave of {s}', 'cancelled their leave'],
    approved: 'approved leave of {s}', declined: 'declined leave of {s}',
    'quota-set': 'set the leave quota of {s}', 'company-quota-set': 'set the company leave quota',
  },
  overtime: {
    requested: 'claimed overtime', cancelled: 'withdrew an overtime claim',
    approved: 'approved overtime of {s}', declined: 'declined overtime of {s}', granted: 'granted overtime to {s}',
  },
  mbo: {
    started: ['started an objective for {s}', 'raised an objective'], acknowledged: ['acknowledged the objective of {s}', 'acknowledged an objective'],
    denied: ['denied the objective of {s}', 'denied an objective'], suggested: ['suggested a change to the objective of {s}', 'suggested a change to an objective'],
  },
  payroll: {
    'salary-set': 'set the salary of {s}', 'salary-approved': 'approved the salary proposal for {s}',
    'salary-declined': 'declined the salary proposal for {s}', recommended: 'recommended {s} for payroll',
    'recommendation-declined': 'declined the payroll recommendation for {s}',
    'holiday-added': 'added a holiday', 'holiday-removed': 'removed a holiday', generated: 'generated payroll',
    'hours-corrected': 'corrected the hours of {s}', 'deductions-set': 'set bonus and deductions of {s}',
    finalized: 'finalized payroll', reopened: 'reopened payroll', paid: 'marked payroll as paid',
  },
  inventory: {
    requested: 'asked for an item', cancelled: 'withdrew an item request', received: 'confirmed receiving an item',
    'manager-approved': 'approved, as manager, the item request of {s}', 'manager-declined': 'declined, as manager, the item request of {s}',
    approved: 'approved the item request of {s}', declined: 'declined the item request of {s}',
    'warehouse-added': 'added a warehouse', 'item-added': 'added an item', 'item-updated': 'edited an item',
    'stock-in': 'recorded stock in', moved: 'moved stock', sold: 'recorded a sale', 'sale-cancelled': 'cancelled a sale',
    'incharge-added': 'made {s} an inventory in-charge', 'incharge-removed': 'removed {s} as inventory in-charge',
    'return-requested': 'handed back an item', 'return-good': 'took back, in good condition, an item from {s}',
    'return-damaged': 'wrote off, as damaged, an item handed back by {s}',
  },
  expenses: {
    claimed: 'claimed an expense', approved: 'approved the expense claim of {s}', declined: 'declined the expense claim of {s}',
    paid: 'paid the expense claim of {s}', 'not-paid': 'declined to pay the expense claim of {s}',
    'money-received': 'confirmed receiving the money', 'money-not-received': 'reported the money as not received',
    'accountant-added': 'made {s} an accountant', 'accountant-removed': 'removed {s} as accountant',
  },
  sync: { requested: 'asked the device to sync' },
};

const RANGES = [['today', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['all', 'All time'], ['custom', 'Pick dates']];

const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toLocaleDateString('sv'); };
const dayKey = (ms) => new Date(ms).toLocaleDateString('sv');
const timeOf = (ms) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const stamp = (ms) => new Date(ms).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
function dayTitle(key) {
  const label = new Date(`${key}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  if (key === todayStr()) return `Today · ${label}`;
  if (key === daysAgo(1)) return `Yesterday · ${label}`;
  return label;
}

/** The action as words: [before the subject's name, the name or null, after it]. */
function phrase(e) {
  const said = SAYS[e.area]?.[e.action];
  const [withS, own] = Array.isArray(said) ? said : [said, null];
  if (!withS) return [e.action.replaceAll('-', ' '), null, ''];
  const self = e.subjectId != null && e.subjectId === e.actorId;
  if (self && own) return [own, null, ''];
  if (!withS.includes('{s}')) return [withS, null, ''];
  const [a, b] = withS.split('{s}');
  return [a, self ? 'themselves' : (e.subject || 'someone removed'), b];
}

/** "Arvind Singh made Pravesh Shukla an inventory in-charge" as plain text (CSV, titles). */
export function sentence(e) {
  const [a, s, b] = phrase(e);
  return `${e.actor || (e.action === 'sign-in-failed' ? 'Someone' : 'System')} ${a}${s ?? ''}${b}`.replace(/\s+/g, ' ').trim();
}

function Line({ e }) {
  const [a, s, b] = phrase(e);
  return (
    <span className="act-says">
      <b>{e.actor || (e.action === 'sign-in-failed' ? 'Someone' : 'System')}</b> {a}{s && <b>{s}</b>}{b}
    </span>
  );
}

function csv(entries) {
  const q = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
  const rows = [['When', 'Area', 'Who', 'What', 'About', 'Detail'],
    ...entries.map((e) => [stamp(e.at), AREAS[e.area]?.label || e.area, e.actor || '', sentence(e), e.subject || '', e.detail])];
  return '\uFEFF' + rows.map((r) => r.map(q).join(',')).join('\r\n'); // BOM: Excel reads it as UTF-8
}

/** The director's Activity log tab. people: everyone (for the person filter). */
export function ActivityLog({ me, people }) {
  const [range, setRange] = useState('7');
  const [from, setFrom] = useState(daysAgo(6));
  const [to, setTo] = useState(todayStr());
  const [area, setArea] = useState('');
  const [person, setPerson] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState(''); // q, once typing pauses
  const [entries, setEntries] = useState(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => { const t = setTimeout(() => setQuery(q.trim()), 350); return () => clearTimeout(t); }, [q]);
  const pickRange = (r) => {
    setRange(r);
    if (r === 'today') { setFrom(todayStr()); setTo(todayStr()); }
    else if (r === '7' || r === '30') { setFrom(daysAgo(Number(r) - 1)); setTo(todayStr()); }
    else if (r === 'all') { setFrom(''); setTo(''); }
  };

  const params = useMemo(() => {
    const p = new URLSearchParams();
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    if (area) p.set('area', area);
    if (person) p.set('person', person);
    if (query) p.set('q', query);
    return p;
  }, [from, to, area, person, query]);

  const load = useCallback(async (before) => {
    setBusy(true);
    try {
      const p = new URLSearchParams(params);
      if (before) p.set('before', before);
      const d = await call('GET', `/api/activity?${p}`, null, me.token);
      setEntries((old) => (before ? [...(old || []), ...d.entries] : d.entries));
      setMore(d.more); setError(null);
    } catch (e) { setError(e.message); if (!before) setEntries([]); }
    setBusy(false);
  }, [params, me.token]);
  useEffect(() => { load(null); }, [load]);

  const everyone = useMemo(() => [...new Map(people.map((p) => [p.id, p])).values()]
    .sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email)), [people]);
  const days = useMemo(() => {
    const out = [];
    for (const e of entries || []) {
      const k = dayKey(e.at);
      if (!out.length || out[out.length - 1].key !== k) out.push({ key: k, items: [] });
      out[out.length - 1].items.push(e);
    }
    return out;
  }, [entries]);
  const byArea = useMemo(() => {
    const n = {};
    for (const e of entries || []) n[e.area] = (n[e.area] || 0) + 1;
    return n;
  }, [entries]);
  const filtered = area || person || query;
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv(entries)], { type: 'text/csv;charset=utf-8' }));
    a.download = `activity-log-${from || 'start'}-to-${to || todayStr()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return (<>
    <section className="panel act-filters">
      <div className="role-picks act-ranges">
        {RANGES.map(([k, label]) => (
          <button key={k} className={`role-pick ${range === k ? 'on' : ''}`} onClick={() => pickRange(k)}>{label}</button>
        ))}
      </div>
      {range === 'custom' && (
        <div className="toolbar">
          <label className="act-date">From<input type="date" className="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="act-date">To<input type="date" className="date" value={to} min={from || undefined} max={todayStr()} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
      )}
      <div className="toolbar">
        <label className="search"><Icon name="search" /><input placeholder="Search names or details…" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <select className="date" value={area} onChange={(e) => setArea(e.target.value)} aria-label="Area">
          <option value="">All areas</option>
          {Object.entries(AREAS).map(([k, a]) => <option key={k} value={k}>{a.label}</option>)}
        </select>
        <select className="date" value={person} onChange={(e) => setPerson(e.target.value)} aria-label="Person">
          <option value="">Everyone</option>
          {everyone.map((p) => <option key={p.id} value={p.id}>{p.name || p.email}</option>)}
        </select>
        {filtered && <button className="btn ghost small" onClick={() => { setArea(''); setPerson(''); setQ(''); }}>Clear</button>}
        <button className="btn ghost small push" disabled={!entries?.length} onClick={download}><Icon name="download" size={15} />CSV</button>
      </div>
      {entries?.length > 0 && !area && (
        <div className="act-chips">
          {Object.entries(AREAS).filter(([k]) => byArea[k]).map(([k, a]) => (
            <button key={k} className={`act-chip act-${k}`} onClick={() => setArea(k)} title={`Only ${a.label}`}>
              <Icon name={a.icon} size={13} />{a.label}<b>{byArea[k]}</b>
            </button>
          ))}
        </div>
      )}
    </section>

    <section className="panel">
      <div className="panel-head">
        <h3>{entries ? `${entries.length}${more ? '+' : ''} entr${entries.length === 1 ? 'y' : 'ies'}` : 'Activity'}</h3>
        <span className="muted">newest first · times are your device’s</span>
      </div>
      {error && <p className="pay-rejected">{error}</p>}
      {!entries ? <p className="muted">Loading…</p> : !entries.length ? (
        <Empty title="Nothing in this range" hint={filtered ? 'Try another area, person or word.' : 'Changes appear here as people use the portal.'} />
      ) : (<>
        {days.map((d) => (
          <div key={d.key} className="act-day">
            <h4 className="act-day-head">{dayTitle(d.key)}<span>{d.items.length}</span></h4>
            <ul className="act-list">
              {d.items.map((e) => (
                <li key={e.id} className={e.action === 'sign-in-failed' ? 'act-warn' : ''}>
                  <span className="act-time mono">{timeOf(e.at)}</span>
                  <span className={`act-area act-${e.area}`} title={AREAS[e.area]?.label}><Icon name={AREAS[e.area]?.icon || 'log'} size={14} /></span>
                  <Avatar label={e.actor || '?'} /> {/* initials only: a page can hold 200 rows, each would fetch a photo */}
                  <span className="act-body">
                    <Line e={e} />
                    {e.detail && <small>{e.detail}</small>}
                  </span>
                  <span className="act-tag">{AREAS[e.area]?.label || e.area}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {more && (
          <div className="act-more">
            <button className="btn ghost" disabled={busy} onClick={() => load(entries[entries.length - 1].id)}>
              {busy ? 'Loading…' : 'Load older entries'}</button>
          </div>
        )}
      </>)}
    </section>
  </>);
}

/**
 * The history of one list a director keeps (in-charges, accountants): its entries, newest first, folded
 * away under a summary line. changed: anything that changes when the list does, to load again.
 */
export function ChangeHistory({ me, area, actions, changed }) {
  const [entries, setEntries] = useState(null);
  useEffect(() => {
    let live = true;
    call('GET', `/api/activity?area=${area}&action=${actions}`, null, me.token)
      .then((d) => live && setEntries(d.entries)).catch(() => live && setEntries([]));
    return () => { live = false; };
  }, [me.token, area, actions, changed]);
  if (!entries) return null;
  return (
    <details className="act-history">
      <summary>History of changes <span className="muted">({entries.length}{entries.length === 200 ? '+' : ''})</span></summary>
      {!entries.length ? <p className="dim">No changes yet.</p> : (
        <ul className="act-list compact">
          {entries.map((e) => (
            <li key={e.id}>
              <span className="act-time mono">{stamp(e.at)}</span>
              <span className="act-body"><Line e={e} />{e.detail && <small>{e.detail}</small>}</span>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
