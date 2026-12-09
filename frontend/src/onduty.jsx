/*
 * On field — work outside the office (a site, a client, another city). It lives in Punch history only, next to
 * missed-punch fixes: the employee says where they worked, on which dates and from when to when; their reporting
 * manager (or a director) approves it in their Punch history. An approved request counts like a punch in at its
 * start and a punch out at its end on each day, so payroll and the attendance views treat the day as worked. On a
 * Sunday or holiday the work is overtime from its first hour (PayrollRules.addFieldWorkOnDaysOff). It uses no
 * leave. The API is /api/on-duty.
 */

import { useCallback, useEffect, useState } from 'react';
import { Avatar, Empty, Icon, Modal, Toasts, call, fmtDuration, todayStr } from './ui.jsx';
import { countDays, useHolidays } from './leave.jsx';

const PILL = { pending: 'warn', approved: 'live', rejected: 'bad', cancelled: 'idle' };
const STATUS = { pending: 'pending', approved: 'approved', rejected: 'declined', cancelled: 'cancelled' };
/** Usual times for a day out; "custom" keeps whatever is typed. */
const PRESETS = [
  ['full', 'Full day', '09:00', '18:00'],
  ['morning', 'Morning', '09:00', '13:30'],
  ['afternoon', 'Afternoon', '13:30', '18:00'],
  ['custom', 'Other times'],
];
const MAX_DAYS = 31; // OnDutyService.MAX_DAYS

const parse = (s) => new Date(`${s}T00:00:00Z`);
const fmtDay = (s) => parse(s).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' });
const fmtStamp = (ms) => (ms ? new Date(ms).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const fieldRange = (r) => (r.from === r.to ? fmtDay(r.from) : `${fmtDay(r.from)} – ${fmtDay(r.to)}`);
const minutes = (a, b) => Math.max(0, (+b.slice(0, 2) * 60 + +b.slice(3, 5)) - (+a.slice(0, 2) * 60 + +a.slice(3, 5)));
const calendarDays = (from, to) => Math.round((parse(to) - parse(from)) / 86400000) + 1;
/** Overtime days for this many minutes on a day off: whole hours, in 2-hour bands (OvertimeService.otDays). */
const otDaysFor = (min) => { const h = Math.floor(min / 60); return h < 1 ? 0 : h <= 2 ? 0.25 : h <= 4 ? 0.5 : h <= 6 ? 0.75 : 1; };
const OT_TEXT = { 0.25: '¼ day', 0.5: '½ day', 0.75: '¾ day', 1: '1 day' };
/** "2 working days + 1 day off as overtime"; r.days counts the working days, the rest are Sundays / holidays. */
const dayCount = (r) => {
  const off = calendarDays(r.from, r.to) - r.days;
  return [r.days > 0 && `${r.days} working day${r.days === 1 ? '' : 's'}`,
    off > 0 && `${off} day${off === 1 ? '' : 's'} off as overtime`].filter(Boolean).join(' + ');
};

/** Approved requests covering day d (yyyy-MM-dd). */
const onFieldOn = (requests, d) => requests.filter((r) => r.status === 'approved' && r.from <= d && r.to >= d);
/** Requests waiting for someone other than their sender to decide. */
export const pendingOnField = (requests, me) => requests.filter((r) => r.status === 'pending' && r.accountId !== me.id).length;
/** The latest live (pending / approved / declined) request covering day d, for the punch table's Note column. */
export const onFieldFor = (requests, d) => requests.find((r) => r.status !== 'cancelled' && r.from <= d && r.to >= d);

/* ------------------------------------------------------------- request */

function RequestDialog({ me, onClose, onDone }) {
  const holidays = useHolidays(me);
  const [from, setFrom] = useState(todayStr());
  const [to, setTo] = useState(todayStr());
  const [preset, setPreset] = useState('full');
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('18:00');
  const [place, setPlace] = useState('');
  const [purpose, setPurpose] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const mins = start && end ? minutes(start, end) : 0;
  const days = countDays(from, to, '', 0, holidays);
  const tooLong = from && to && to >= from && calendarDays(from, to) > MAX_DAYS;
  const problem = !from || !to || to < from ? "'To' must be on or after 'From'"
    : tooLong ? `One request covers at most ${MAX_DAYS} days — send another for the rest`
      : mins <= 0 ? 'The end time must be after the start time' : null;
  const off = problem ? 0 : calendarDays(from, to) - days;
  const ot = otDaysFor(mins);

  const pick = (k) => {
    setPreset(k);
    const p = PRESETS.find(([key]) => key === k);
    if (p[2]) { setStart(p[2]); setEnd(p[3]); }
  };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await call('POST', '/api/on-duty', { from, to, start, end, place, purpose }, me.token);
      onDone('Sent to your reporting manager');
    } catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <Modal title="Request on field" eyebrow="Work outside the office" onClose={onClose}>
      <form className="person-form" onSubmit={submit}>
        <p className="muted">Working at a site, a client or another city? Ask before you go or after you're back —
          once approved, the time counts as worked even without a punch.</p>
        <div className="form-grid">
          <label className="field"><span>From</span>
            <input type="date" required value={from}
                   onChange={(e) => { setFrom(e.target.value); if (!to || to < e.target.value) setTo(e.target.value); }} />
          </label>
          <label className="field"><span>To</span>
            <input type="date" required min={from} value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
        </div>
        <fieldset className="field">
          <span>Hours each day</span>
          <div className="role-picks">
            {PRESETS.map(([k, label, s, t]) => (
              <label key={k} className={`role-pick ${preset === k ? 'on' : ''}`}>
                <input type="radio" name="preset" checked={preset === k} onChange={() => pick(k)} />
                {label}{s && <small className="dim">&nbsp;{s}–{t}</small>}
              </label>
            ))}
          </div>
        </fieldset>
        {preset === 'custom' && (
          <div className="form-grid">
            <label className="field"><span>Start</span><input type="time" required value={start} onChange={(e) => setStart(e.target.value)} /></label>
            <label className="field"><span>End</span><input type="time" required value={end} onChange={(e) => setEnd(e.target.value)} /></label>
          </div>
        )}
        <label className="field"><span>Where</span>
          <input required maxLength={200} value={place} onChange={(e) => setPlace(e.target.value)}
                 placeholder="e.g. Survey site, Nashik  ·  ABC Agro office, Pune" />
        </label>
        <label className="field"><span>What was the work?</span>
          <textarea rows={3} maxLength={1000} required value={purpose} onChange={(e) => setPurpose(e.target.value)}
                    placeholder="e.g. Drone survey of 40 acres for the client; demo flight for their team." />
        </label>
        <div className={`leave-sum ${problem ? 'err' : ''}`}><Icon name="pin" /><span>
          {problem || <><b>{dayCount({ from, to, days })}</b> · {start}–{end} ({fmtDuration(mins)}) each day.
            {off > 0 && (ot ? <> Each Sunday / holiday pays <b>{OT_TEXT[ot]}</b> of overtime.</> : ' Under an hour on a day off isn’t overtime.')}</>}
        </span></div>
        <small className="dim">Your reporting manager (or a director) approves it; managers ask their own reporting manager.
          On each day it counts like a punch in at the start and a punch out at the end — if you also punch at the office that
          day, the earliest in and the latest out count. It uses no leave. On a working day it isn’t overtime; on a Sunday or
          holiday every hour is: paid at the day rate, 1–2 h ¼ day, 3–4 h ½, 5–6 h ¾, 7 h or more a full day. Didn’t work
          on a Sunday in between? Send separate requests for the days you worked.</small>
        {error && <div className="inline err">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || !!problem || !place.trim() || !purpose.trim()}>
            {busy ? 'Sending…' : 'Send request'}</button>
        </div>
      </form>
    </Modal>
  );
}

/* -------------------------------------------------------------- employee */

/** Employee, in Punch history under "Missed punches": ask for on field, see the answers, withdraw. */
export function MyOnField({ me, onLoaded }) {
  const [list, setList] = useState([]);
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);
  const today = todayStr();

  const load = useCallback(async () => {
    try {
      const l = (await call('GET', '/api/on-duty/my', null, me.token)).requests || [];
      setList(l);
      onLoaded?.(l);
    } catch (e) { setError(e.message); }
  }, [me.token, onLoaded]);
  useEffect(() => { load(); }, [load]);
  const flash = (m) => { setNotice(m); setTimeout(() => setNotice(null), 5000); };

  const withdraw = async (r) => {
    if (!window.confirm(`Withdraw your on-field request for ${fieldRange(r)}?`)) return;
    try { await call('POST', `/api/on-duty/${r.id}/cancel`, {}, me.token); flash('Request withdrawn'); load(); }
    catch (e) { setError(e.message); }
  };
  const canWithdraw = (r) => r.status === 'pending' || (r.status === 'approved' && r.from > today);
  const out = onFieldOn(list, today);

  // Toasts and the dialog stay outside .panel: its backdrop-filter would trap their position: fixed.
  return (<>
    <Toasts notice={notice} error={error} onClose={() => setError(null)} />
    <section className="panel">
      <div className="panel-head">
        <h3>On field</h3>
        <button className="btn primary" onClick={() => setOpen(true)}><Icon name="plus" />Request on field</button>
      </div>
      {out.length > 0 && (
        <div className="leave-sum"><Icon name="pin" /><span>You're on field today at <b>{out[0].place}</b>, {out[0].start}–{out[0].end}.</span></div>
      )}
      {!list.length ? <p className="dim">Working at a site, a client or another city? Ask here — once approved, the time counts as worked even without a punch.</p> : (
        <ul className="perf-list">
          {list.slice(0, 10).map((r) => (
            <li key={r.id}>
              <span><b>{fieldRange(r)} · {r.start}–{r.end} · {r.place}</b>
                <small>{dayCount(r)} — {r.purpose}</small>
                {r.status !== 'pending' && r.status !== 'cancelled' && (
                  <small className={r.status === 'rejected' ? 'pay-rejected' : ''}>
                    {STATUS[r.status]} by {r.decidedBy || '—'} {fmtStamp(r.decidedAt)}{r.note ? ` — “${r.note}”` : ''}</small>
                )}
                {r.status === 'cancelled' && r.cancelledBy && <small>cancelled by {r.cancelledBy} {fmtStamp(r.cancelledAt)}</small>}
              </span>
              <span className="leave-act">
                <span className={`pill ${PILL[r.status]}`}>{STATUS[r.status]}</span>
                {canWithdraw(r) && <button className="btn ghost small" onClick={() => withdraw(r)}>Withdraw</button>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
    {open && <RequestDialog me={me} onClose={() => setOpen(false)} onDone={(m) => { setOpen(false); flash(m); load(); }} />}
  </>);
}

/* --------------------------------------------------------------- approvers */

function DecideDialog({ me, req, approve, onClose, onDone }) {
  const [note, setNote] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const first = req.name.split(' ')[0];
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await call('POST', `/api/on-duty/${req.id}/${approve ? 'approve' : 'reject'}`, { note }, me.token);
      onDone(`${approve ? 'Approved' : 'Declined'} ${req.name}'s on-field request`);
    } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <Modal title={approve ? 'Approve on field' : 'Decline on field'} eyebrow={req.name} onClose={onClose}>
      <form className="person-form" onSubmit={submit}>
        <p className="muted">{fieldRange(req)} · {req.start}–{req.end} at <b>{req.place}</b> — “{req.purpose}”</p>
        <label className="field"><span>{approve ? 'Comment (optional)' : 'Reason'} (shown to {first})</span>
          <textarea rows={3} maxLength={1000} required={!approve} value={note} onChange={(e) => setNote(e.target.value)} autoFocus
                    placeholder={approve ? 'e.g. OK — share the survey report when you are back.'
                                         : 'e.g. This was a day off — apply for leave instead.'} />
        </label>
        {error && <div className="inline err">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Back</button>
          <button className={`btn ${approve ? 'primary' : 'danger'}`} disabled={busy || (!approve && !note.trim())}>
            {approve && <Icon name="approve" size={15} />}{busy ? 'Saving…' : approve ? 'Approve' : 'Decline'}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Managers / directors, top of Punch history: on-field requests they can decide (never their own). */
export function OnFieldQueue({ me, requests, reload }) {
  const [deciding, setDeciding] = useState(null); // { req, approve }
  const [notice, setNotice] = useState(null);
  const flash = (m) => { setNotice(m); setTimeout(() => setNotice(null), 5000); };
  const pending = requests.filter((r) => r.status === 'pending' && r.accountId !== me.id)
    .sort((a, b) => a.from.localeCompare(b.from));
  if (!pending.length && !notice) return null;

  return (<>
    <Toasts notice={notice} />
    {pending.length > 0 && (
      <section className="panel">
        <div className="panel-head"><h3>On field waiting</h3><span className="muted">{pending.length} to decide · counts as worked once approved</span></div>
        <div className="leave-cards">
          {pending.map((r) => (
            <div key={r.id} className="leave-card">
              <div className="who"><Avatar label={r.name} accountId={r.accountId} /><span>{r.name}<small>asked {fmtStamp(r.appliedAt)}</small></span></div>
              <div className="leave-what"><span className="cat-tag duty">On field</span><b>{fieldRange(r)}</b>
                <span className="muted">{r.start}–{r.end} · {dayCount(r)}</span></div>
              <div><b>{r.place}</b><p title={r.purpose}>{r.purpose}</p></div>
              <div className="leave-act">
                <button className="btn danger small" onClick={() => setDeciding({ req: r, approve: false })}>Decline</button>
                <button className="btn primary small" onClick={() => setDeciding({ req: r, approve: true })}><Icon name="approve" size={15} />Approve</button>
              </div>
            </div>
          ))}
        </div>
      </section>
    )}
    {deciding && <DecideDialog me={me} req={deciding.req} approve={deciding.approve} onClose={() => setDeciding(null)}
                               onDone={(m) => { setDeciding(null); flash(m); reload(); }} />}
  </>);
}

/** Managers / directors, Punch history → On field: every request in scope, searchable, with cancel. */
export function OnFieldHistory({ me, isDirector, requests, reload }) {
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);
  const flash = (m) => { setNotice(m); setTimeout(() => setNotice(null), 5000); };
  const today = todayStr();
  const out = onFieldOn(requests, today);
  const shown = requests.filter((r) => (!status || r.status === status) &&
    (!q || `${r.name} ${r.email} ${r.place} ${r.purpose}`.toLowerCase().includes(q.toLowerCase())));

  const cancel = async (r) => {
    if (!window.confirm(`Cancel ${r.name}'s ${r.status} on-field request for ${fieldRange(r)}?`)) return;
    try { await call('POST', `/api/on-duty/${r.id}/cancel`, {}, me.token); flash('Request cancelled'); reload(); }
    catch (e) { setError(e.message); }
  };

  return (<>
    <Toasts notice={notice} error={error} onClose={() => setError(null)} />
    <section className="panel">
      <div className="toolbar">
        <label className="search"><Icon name="search" /><input placeholder="Search name, place or work…" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <select className="date" value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 'auto' }}>
          <option value="">All statuses</option>
          {Object.keys(PILL).map((s) => <option key={s} value={s}>{STATUS[s][0].toUpperCase() + STATUS[s].slice(1)}</option>)}
        </select>
        <span className="muted push">
          {out.length ? `On field today: ${out.map((r) => r.name.split(' ')[0]).join(', ')} · ` : ''}{shown.length} request(s)
        </span>
      </div>
      {!shown.length ? (
        <Empty title={requests.length ? 'No matches' : 'No on-field requests yet'}
               hint={isDirector ? 'Requests from everyone appear here.' : 'Requests from your reportees appear here.'} />
      ) : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Person</th><th>Dates</th><th>Hours</th><th>Where & what</th><th>Status</th><th /></tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id}>
                  <td><div className="who"><Avatar label={r.name} accountId={r.accountId} /><span>{r.name}<small>asked {fmtStamp(r.appliedAt)}</small></span></div></td>
                  <td className="strong">{fieldRange(r)}<small className="sub">{dayCount(r)}</small></td>
                  <td className="mono">{r.start}–{r.end}</td>
                  <td><b>{r.place}</b><small className="sub reason" title={r.purpose}>{r.purpose}</small></td>
                  <td>
                    <span className={`pill ${PILL[r.status]}`}>{STATUS[r.status]}</span>
                    {r.decidedBy && r.status !== 'pending' && (
                      <small className="sub">by {r.decidedBy} {fmtStamp(r.decidedAt)}{r.note ? ` — “${r.note}”` : ''}</small>)}
                    {r.status === 'cancelled' && r.cancelledBy && <small className="sub">by {r.cancelledBy} {fmtStamp(r.cancelledAt)}</small>}
                  </td>
                  <td className="row-act">{(r.status === 'approved' || r.status === 'pending') && r.accountId !== me.id && (
                    <button className="btn ghost small" onClick={() => cancel(r)}>Cancel</button>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  </>);
}
