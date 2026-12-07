/*
 * Expense claims, in the ERP's usual flow: an employee submits a claim (with the bill), their
 * reporting manager or a director approves or declines it, an accountant pays it or declines it
 * with a reason, and the receiver confirms the money arrived. Accountants are a list directors
 * keep (like the inventory in-charges), not a role. Each dashboard shows its own part of that
 * flow: employee = own claims + money to confirm; manager / director = claims awaiting a decision
 * + the team's (or everyone's) history; an accountant also gets the claims to pay, on every
 * dashboard; a director also keeps the accountants list.
 */

import { useCallback, useEffect, useState } from 'react';
import { Avatar, Empty, Icon, Modal, Toasts, call, usePeople } from './ui.jsx';

const EXPENSE_TYPES = [
  'Travel',
  'Food',
  'Bike Petrol',
  'Inventory Transportation (Park to CP Colony)',
  'Inventory Transportation (CP Colony to Park)',
  'Travel to Goshala',
];

const STATUS_PILL = { pending: 'warn', approved: 'live', accounts_review: 'warn', receiver_pending: 'warn', completed: 'live', cancelled: 'bad' };
const STATUS_LABEL = { pending: 'Pending', approved: 'Approved', accounts_review: 'To pay', receiver_pending: 'Paid · to confirm', completed: 'Completed', cancelled: 'Declined' };
const rs = (n) => `Rs ${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const fmtStamp = (ms) => ms ? new Date(ms).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';

/** Opens the claim's first bill in a new tab (the download needs the session header, so it goes through a blob). */
async function openReceipt(me, r, setError) {
  const w = window.open('', '_blank'); // opened inside the click, so pop-up blockers allow it
  try {
    const a = (await call('GET', `/api/expenses/${r.id}`, null, me.token)).attachments?.[0];
    if (!a) throw new Error('No bill was attached to this claim');
    const res = await fetch(`/api/expenses/${r.id}/attachment/${a.id}`, { headers: { Authorization: `Bearer ${me.token}` } });
    if (!res.ok) throw new Error(`could not load the bill (${res.status})`);
    const ext = (a.fileName.split('.').pop() || '').toLowerCase();
    const type = ext === 'pdf' ? 'application/pdf'
      : ['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext) ? `image/${ext === 'jpg' ? 'jpeg' : ext}` : 'application/octet-stream';
    const url = URL.createObjectURL(new Blob([await res.blob()], { type }));
    if (w) w.location = url; else window.open(url, '_blank');
  } catch (e) {
    w?.close();
    setError(e.message);
  }
}

function ExpenseTable({ rows, showName, actions, empty }) {
  if (!rows.length) return <Empty title={empty} hint="Claims show up here once they're submitted." />;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {showName && <th>Person</th>}
            <th>Expense</th>
            <th>Amount</th>
            <th>Pay to</th>
            <th>Submitted</th>
            <th>Status</th>
            <th>Decided by</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              {showName && <td><div className="who"><Avatar label={r.name} accountId={r.accountId} /><span>{r.name}<small>{r.email}</small></span></div></td>}
              <td><b>{r.type}</b>{r.remark && <small className="sub reason" title={r.remark}>{r.remark}</small>}</td>
              <td className="mono strong">{rs(r.amount)}</td>
              <td>{r.receiverName}</td>
              <td className="mono dim">{fmtStamp(r.createdAt)}</td>
              <td>
                <span className={`pill ${STATUS_PILL[r.status] || 'idle'}`}>{STATUS_LABEL[r.status] || r.status}</span>
                {r.paidStatus === 'paid' && <small className="sub">paid by {r.accountsName}</small>}
                {r.paidStatus === 'unpaid' && <small className="sub reason" title={r.accountsNote}>declined by {r.accountsName}{r.accountsNote ? ` · “${r.accountsNote}”` : ''}</small>}
                {r.receiptStatus && <small className="sub">{r.receiptStatus === 'received' ? 'money received' : 'not received'}</small>}
              </td>
              <td>
                {r.approverName || <span className="dim">—</span>}
                {r.approvalNote && <small className="sub reason" title={r.approvalNote}>“{r.approvalNote}”</small>}
              </td>
              <td className="row-act">{actions?.(r)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A claim in one of the action queues, with the queue's buttons. */
function ClaimCard({ r, me, setError, children }) {
  return (
    <div className="leave-card">
      <div className="who"><Avatar label={r.name} accountId={r.accountId} /><span>{r.name}<small>submitted {fmtStamp(r.createdAt)}</small></span></div>
      <div className="leave-what"><b>{rs(r.amount)}</b><span className="muted">{r.type}</span></div>
      {r.remark && <p title={r.remark}>{r.remark}</p>}
      <small className="sub">Pay to {r.receiverName}{r.approverName ? ` · approved by ${r.approverName}` : ''}</small>
      <div className="leave-act">
        <button className="btn ghost small" onClick={() => openReceipt(me, r, setError)}>Bill</button>
        {children}
      </div>
    </div>
  );
}

/** The decisions that take a note: the manager's approve / decline and the accountant's decline. */
const DECISIONS = {
  approve: { title: 'Approve expense', button: 'Approve', danger: false, field: 'Note (optional)', hint: 'e.g. Approved for the site visit',
             path: 'approve', body: (note) => ({ note }), done: 'Claim approved · an accountant pays next' },
  reject: { title: 'Decline expense', button: 'Decline', danger: true, field: 'Reason (optional)', hint: 'e.g. Please attach the bill',
            path: 'reject', body: (note) => ({ note }), done: 'Claim declined' },
  unpaid: { title: 'Decline payment', button: 'Decline', danger: true, field: 'Reason', hint: 'e.g. The bill is not readable', required: true,
            path: 'mark-paid', body: (note) => ({ status: 'unpaid', note }), done: 'Payment declined · they see your reason' },
};

function DecideDialog({ r, kind, busy, error, onClose, onConfirm }) {
  const d = DECISIONS[kind];
  const [note, setNote] = useState('');
  return (
    <Modal title={d.title} eyebrow={r.name} onClose={onClose}>
      <form className="person-form" onSubmit={(e) => { e.preventDefault(); onConfirm(note.trim()); }}>
        <div className="leave-sum"><Icon name="money" /><span><b>{rs(r.amount)}</b> · {r.type} · pay to {r.receiverName}</span></div>
        {r.remark && <p className="muted">“{r.remark}”</p>}
        <label className="field"><span>{d.field}</span>
          <textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder={d.hint} required={d.required} />
        </label>
        {error && <div className="inline err">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className={`btn ${d.danger ? 'danger' : 'primary'}`} disabled={busy || (d.required && !note.trim())}>{busy ? 'Saving…' : d.button}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Director: who the accountants are (they pay approved claims). Like the inventory in-charges. */
function AccountantsPanel({ me, people, flash, setError }) {
  const [list, setList] = useState(null);
  const [pick, setPick] = useState('');
  const load = useCallback(async () => {
    try { setList((await call('GET', '/api/expenses/accountants', null, me.token)).accountants); }
    catch (e) { setError(e.message); setList([]); }
  }, [me.token, setError]);
  useEffect(() => { load(); }, [load]);

  const taken = new Set((list || []).map((a) => a.id));
  const options = [...new Map((people || []).filter((p) => p.status === 'active' && !taken.has(p.id)).map((p) => [p.id, p])).values()]
    .sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email));
  const add = async () => {
    try { await call('POST', '/api/expenses/accountants', { accountId: Number(pick) }, me.token); setPick(''); flash('Accountant added'); load(); }
    catch (e) { setError(e.message); }
  };
  const remove = async (a) => {
    if (!window.confirm(`Remove ${a.name} as accountant?`)) return;
    try { await call('DELETE', `/api/expenses/accountants/${a.id}`, null, me.token); flash(`${a.name} is no longer an accountant`); load(); }
    catch (e) { setError(e.message); }
  };

  return (
    <section className="panel">
      <div className="panel-head"><h3>Accountants</h3><span className="muted">they pay approved claims</span></div>
      {!list ? <p className="muted">Loading…</p> : (<>
        {!list.length ? <p className="dim">Nobody yet — approved claims wait until you name an accountant.</p> : (
          <ul className="perf-list">
            {list.map((a) => (
              <li key={a.id}>
                <span className="who"><Avatar label={a.name} /><span>{a.name}<small>{a.email}{a.status !== 'active' ? ` · ${a.status}` : ''}</small></span></span>
                <button className="btn ghost small" onClick={() => remove(a)}>Remove</button>
              </li>
            ))}
          </ul>
        )}
        <div className="toolbar">
          <select className="date" value={pick} onChange={(e) => setPick(e.target.value)} style={{ width: 'auto' }}>
            <option value="">Pick a person…</option>
            {options.map((p) => <option key={p.id} value={p.id}>{p.name || p.email}</option>)}
          </select>
          <button className="btn primary small" disabled={!pick} onClick={add}><Icon name="plus" size={15} />Make accountant</button>
        </div>
      </>)}
    </section>
  );
}

/** scope: the dashboard being viewed (employee | manager | director); people: the director's people list. */
export function ExpensesTab({ me, scope = 'employee', people: staff }) {
  const people = usePeople(me.token);
  const [list, setList] = useState([]);
  const [accountant, setAccountant] = useState(false);
  const [toPay, setToPay] = useState([]);
  const [form, setForm] = useState(false);
  const [deciding, setDeciding] = useState(null); // { r, kind: approve | reject | unpaid }
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');

  const load = useCallback(async () => {
    try {
      const d = await call('GET', `/api/expenses?as=${scope}`, null, me.token);
      setList(d.expenses || []);
      setAccountant(!!d.accountant);
      // an accountant never pays a claim that is theirs or pays them: another accountant does
      setToPay(d.accountant ? ((await call('GET', '/api/expenses/accounts', null, me.token)).expenses || [])
        .filter((r) => r.accountId !== me.id && r.receiverId !== me.id) : []);
    } catch (e) { setError(e.message); }
  }, [me.token, me.id, scope]);
  useEffect(() => { load(); }, [load]);

  const act = async (r, path, body, msg) => {
    setBusy(true); setError(null);
    try {
      await call('POST', `/api/expenses/${r.id}/${path}`, body, me.token);
      setNotice(msg); setDeciding(null);
      await load();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const ops = scope !== 'employee';
  const pending = ops ? list.filter((r) => r.status === 'pending' && r.accountId !== me.id) : [];
  const toConfirm = list.filter((r) => r.status === 'receiver_pending' && r.receiverId === me.id);
  // claims are submitted from My dashboard; someone with no employee role submits from here
  const canSubmit = !ops || !me.roles.includes('employee');
  const shown = list.filter((r) => (!status || r.status === status) &&
    (!q || `${r.name} ${r.type} ${r.remark} ${r.receiverName}`.toLowerCase().includes(q.toLowerCase())));

  return (<>
    <Toasts notice={notice} error={error} onClose={() => setError(null)} />
    {form && <ExpenseSubmitDialog me={me} people={people} onClose={() => setForm(false)}
                                  onDone={(m) => { setNotice(m); setForm(false); load(); }} />}
    {deciding && <DecideDialog r={deciding.r} kind={deciding.kind} busy={busy} error={error}
                               onClose={() => setDeciding(null)}
                               onConfirm={(note) => { const d = DECISIONS[deciding.kind]; act(deciding.r, d.path, d.body(note), d.done); }} />}

    {ops && (
      <section className="panel">
        <div className="panel-head"><h3>Awaiting your decision</h3><span className="muted">{pending.length} pending</span></div>
        {pending.length === 0
          ? <Empty title="No pending claims" hint={`New expense claims from ${scope === 'director' ? 'everyone' : 'your team'} will appear here.`} />
          : (
            <div className="leave-cards">
              {pending.map((r) => (
                <ClaimCard key={r.id} r={r} me={me} setError={setError}>
                  <button className="btn danger small" onClick={() => setDeciding({ r, kind: 'reject' })}>Decline</button>
                  <button className="btn primary small" onClick={() => setDeciding({ r, kind: 'approve' })}><Icon name="approve" size={15} />Approve</button>
                </ClaimCard>
              ))}
            </div>
          )}
      </section>
    )}

    {accountant && (
      <section className="panel">
        <div className="panel-head"><h3>Accountant · approved claims to pay</h3><span className="muted">{toPay.length} claim(s)</span></div>
        {toPay.length === 0 ? <Empty title="Nothing to pay" hint="Claims come here once a manager or director approves them." /> : (
          <div className="leave-cards">
            {toPay.map((r) => (
              <ClaimCard key={r.id} r={r} me={me} setError={setError}>
                <button className="btn danger small" disabled={busy} onClick={() => setDeciding({ r, kind: 'unpaid' })}>Decline</button>
                <button className="btn primary small" disabled={busy} onClick={() => act(r, 'mark-paid', { status: 'paid' }, 'Marked paid · the receiver confirms next')}><Icon name="money" size={15} />Paid</button>
              </ClaimCard>
            ))}
          </div>
        )}
      </section>
    )}

    {toConfirm.length > 0 && (
      <section className="panel">
        <div className="panel-head"><h3>Did you receive the money?</h3><span className="muted">{toConfirm.length} claim(s)</span></div>
        <div className="leave-cards">
          {toConfirm.map((r) => (
            <ClaimCard key={r.id} r={r} me={me} setError={setError}>
              <button className="btn ghost small" disabled={busy} onClick={() => act(r, 'confirm-receipt', { status: 'not_received' }, 'Marked not received')}>Not received</button>
              <button className="btn primary small" disabled={busy} onClick={() => act(r, 'confirm-receipt', { status: 'received' }, 'Receipt confirmed')}>Received</button>
            </ClaimCard>
          ))}
        </div>
      </section>
    )}

    <section className="panel">
      <div className="toolbar">
        <label className="search"><Icon name="search" /><input placeholder="Search person, type or remark…" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <select className="date" value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 'auto' }}>
          <option value="">All statuses</option>
          {['pending', 'accounts_review', 'receiver_pending', 'completed', 'cancelled'].map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </select>
        <span className="muted push">{shown.length} claim(s)</span>
        {canSubmit && <button className="btn primary" onClick={() => setForm(true)}><Icon name="plus" size={15} />New expense</button>}
      </div>
      <ExpenseTable rows={shown} showName={ops || list.some((r) => r.accountId !== me.id)}
                    empty={list.length ? 'No matches' : ops ? 'No expense claims yet' : 'You have no expense claims yet'}
                    actions={(r) => <button className="btn ghost small" onClick={() => openReceipt(me, r, setError)}>Bill</button>} />
    </section>

    {scope === 'director' && <AccountantsPanel me={me} people={staff} flash={setNotice} setError={setError} />}
  </>);
}

function ExpenseSubmitDialog({ me, people, onClose, onDone }) {
  const [type, setType] = useState('');
  const [customType, setCustomType] = useState('');
  const [remark, setRemark] = useState('');
  const [amount, setAmount] = useState('');
  const [receiverId, setReceiverId] = useState(String(me.id));
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const finalType = type === 'other' ? customType.trim() : type;

  const submit = async (e) => {
    e.preventDefault();
    if (!finalType || !amount || !receiverId) { setError('Type, amount and receiver are required'); return; }
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('type', finalType);
      form.append('remark', remark);
      form.append('amount', amount);
      form.append('receiverId', receiverId);
      if (file) form.append('attachment', file);
      const res = await fetch('/api/expenses', { method: 'POST', headers: { Authorization: `Bearer ${me.token}` }, body: form });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `submit failed (${res.status})`);
      }
      onDone('Expense claim submitted · your manager decides next');
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal title="Submit expense claim" eyebrow="Expenses" onClose={onClose}>
      <form className="person-form" onSubmit={submit}>
        <label className="field"><span>Expense type</span>
          <select value={type} onChange={(e) => setType(e.target.value)} required>
            <option value="">Choose type…</option>
            {EXPENSE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            <option value="other">Other (write your own)</option>
          </select>
        </label>
        {type === 'other' && (
          <label className="field"><span>Custom type</span>
            <input type="text" placeholder="Enter expense type" value={customType} onChange={(e) => setCustomType(e.target.value)} required />
          </label>
        )}
        <label className="field"><span>Amount (Rs)</span>
          <input type="number" placeholder="0.00" step="0.01" min="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required />
        </label>
        <label className="field"><span>Remark / project</span>
          <input type="text" placeholder="e.g. Site visit" value={remark} onChange={(e) => setRemark(e.target.value)} />
        </label>
        <label className="field"><span>Pay to (who gets reimbursed)</span>
          <select value={receiverId} onChange={(e) => setReceiverId(e.target.value)} required>
            <option value="">Select person…</option>
            {people?.map((p) => <option key={p.id} value={p.id}>{p.name}{p.id === me.id ? ' (you)' : ''}</option>)}
          </select>
        </label>
        <label className="field"><span>Bill / receipt (optional, up to 5 MB)</span>
          <input type="file" onChange={(e) => setFile(e.target.files?.[0])} accept="image/*,.pdf" />
        </label>
        {error && <div className="inline err">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || !finalType}>{busy ? 'Submitting…' : 'Submit'}</button>
        </div>
      </form>
    </Modal>
  );
}
