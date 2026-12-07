/* Expenses — employees submit claims, directors/managers approve or reject. */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Avatar, Empty, Icon, Modal, Stat, Toasts, call } from './ui.jsx';

const STATUS = { pending: 'warn', approved: 'live', rejected: 'bad', paid: 'done' };
const fmtStamp = (ms) => (ms ? new Date(ms).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const CATEGORIES = ['Travel', 'Meals', 'Office supplies', 'Equipment', 'Other'];

function useFlash() {
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);
  const flash = useCallback((m) => { setNotice(m); setTimeout(() => setNotice(null), 5000); }, []);
  return { notice, error, setError, flash };
}

function SubmitDialog({ me, onClose, onDone }) {
  const [form, setForm] = useState({ category: 'Travel', amount: '', description: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await call('POST', '/api/expenses', {
        category: form.category,
        amount: Number(form.amount),
        description: form.description
      }, me.token);
      onDone('Expense claim submitted');
    } catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <Modal title="Submit expense claim" eyebrow="Expenses" onClose={onClose}>
      <form className="person-form" onSubmit={submit}>
        <label className="field"><span>Category</span>
          <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <label className="field"><span>Amount (₹)</span>
          <input type="number" step="0.01" min="0" required value={form.amount}
                 onChange={(e) => setForm({ ...form, amount: e.target.value })} autoFocus />
        </label>
        <label className="field"><span>Description (optional)</span>
          <textarea rows={3} maxLength={500} value={form.description}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                    placeholder="e.g. Flight to Delhi for client meeting on 15th Dec" />
        </label>
        {error && <div className="inline err">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || !form.amount}>{busy ? 'Submitting…' : 'Submit claim'}</button>
        </div>
      </form>
    </Modal>
  );
}

function DecideDialog({ me, expense: e, mode, onClose, onDone }) {
  const [note, setNote] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const reject = mode === 'reject';

  // `e` is the expense, so the form event gets another name
  const submit = async (ev) => {
    ev.preventDefault();
    setBusy(true); setError(null);
    try {
      await call('POST', `/api/expenses/${e.id}/${mode}`, { note }, me.token);
      onDone(`${reject ? 'Rejected' : 'Approved'} ₹${e.amount} expense claim`);
    } catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <Modal title={reject ? 'Reject expense' : 'Approve expense'} eyebrow={e.name} onClose={onClose}>
      <form className="person-form" onSubmit={submit}>
        <div className="leave-sum"><Icon name="money" /><span>
          <b>{e.category} — {money(e.amount)}</b><span className="muted">{e.description}</span>
        </span></div>
        <label className="field"><span>{reject ? 'Reason' : 'Note (optional)'}</span>
          <textarea rows={2} maxLength={500} required={reject} value={note} autoFocus
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={reject ? 'e.g. Receipt missing' : ''} />
        </label>
        {error && <div className="inline err">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Deciding…' : reject ? 'Reject' : 'Approve'}</button>
        </div>
      </form>
    </Modal>
  );
}

function ExpensesTable({ expenses, me, isDirector, onDecide }) {
  const [status, setStatus] = useState('');
  const shown = status ? expenses.filter((e) => e.status === status) : expenses;
  return (
    <>
      <div className="toolbar">
        <select className="date" value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 'auto' }}>
          <option value="">All expenses</option>
          <option value="pending">Pending</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
        </select>
        <span className="push" /><span className="muted">{shown.length}</span>
      </div>
      {!shown.length ? <Empty title="No expenses" hint="No expenses with this status" /> : (
        <div className="table-wrap">
          <table className="leave-table">
            <thead><tr><th>Submitted by</th><th>Category</th><th>Amount</th><th>Submitted</th><th>Status</th><th>Decided</th><th /></tr></thead>
            <tbody>
              {shown.map((e) => (
                <tr key={e.id}>
                  <td><span className="who"><Avatar label={e.name} /><span>{e.name}<small>{e.email}</small></span></span></td>
                  <td>{e.category}</td>
                  <td className="mono strong">{money(e.amount)}</td>
                  <td className="mono">{fmtStamp(e.submittedAt)}</td>
                  <td><span className={`pill ${STATUS[e.status]}`}>{e.status}</span></td>
                  <td>{e.decidedBy || '—'}<small className="sub">{e.decidedAt ? fmtStamp(e.decidedAt) : ''}</small>
                    {e.decisionNote && <small className="sub reason" title={e.decisionNote}>"{e.decisionNote}"</small>}</td>
                  <td className="row-act">
                    {e.accountId !== me.id && e.status === 'pending' && (
                      <div className="leave-act">
                        <button className="btn danger small" onClick={() => onDecide(e, 'reject')}>Reject</button>
                        <button className="btn primary small" onClick={() => onDecide(e, 'approve')}><Icon name="approve" size={14} />Approve</button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export function EmployeeExpenses({ me }) {
  const [expenses, setExpenses] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [deciding, setDeciding] = useState(null);
  const { notice, error, setError, flash } = useFlash();
  const load = useCallback(async () => {
    try { setExpenses((await call('GET', '/api/expenses/my', null, me.token)).expenses || []); }
    catch (e) { setError(e.message); }
  }, [me.token, setError]);
  useEffect(() => { load(); }, [load]);

  const pending = expenses.filter((e) => e.status === 'pending').length;
  const total = expenses.reduce((s, e) => s + (e.status === 'pending' ? e.amount : 0), 0);

  return (<>
    <Toasts notice={notice} error={error} onClose={() => setError(null)} />
    <section className="panel">
      <div className="panel-head">
        <h3>My expense claims</h3>
        <button className="btn primary small" onClick={() => setSubmitting(true)}><Icon name="plus" size={15} />Submit claim</button>
      </div>
      {pending > 0 && <div className="inline pay-note">
        <Icon name="clock" size={16} />{pending} pending claim{pending === 1 ? '' : 's'} · {money(total)} awaiting approval
      </div>}
      <ExpensesTable expenses={expenses} me={me} isDirector={false} onDecide={(e, mode) => setDeciding({ e, mode })} />
    </section>
    {submitting && <SubmitDialog me={me} onClose={() => setSubmitting(false)} onDone={(m) => { setSubmitting(false); flash(m); load(); }} />}
    {deciding && <DecideDialog me={me} expense={deciding.e} mode={deciding.mode} onClose={() => setDeciding(null)} onDone={(m) => { setDeciding(null); flash(m); load(); }} />}
  </>);
}

export function ManagerExpenses({ me, isDirector }) {
  const [expenses, setExpenses] = useState([]);
  const [deciding, setDeciding] = useState(null);
  const { notice, error, setError, flash } = useFlash();
  const load = useCallback(async () => {
    try { setExpenses((await call('GET', '/api/expenses', null, me.token)).expenses || []); }
    catch (e) { setError(e.message); }
  }, [me.token, setError]);
  useEffect(() => { load(); }, [load]);

  const pending = expenses.filter((e) => e.status === 'pending');
  const total = expenses.reduce((s, e) => s + e.amount, 0);

  return (<>
    <Toasts notice={notice} error={error} onClose={() => setError(null)} />
    <section className="panel">
      <div className="panel-head">
        <h3>{isDirector ? 'All' : 'Team'} expense claims</h3>
      </div>
      <div className="stats">
        <Stat label="Pending" value={pending.length} icon="clock" foot={`${money(pending.reduce((s, e) => s + e.amount, 0))} waiting`} />
        <Stat label="Total" value={money(total)} icon="money" foot={`${expenses.length} claim${expenses.length === 1 ? '' : 's'}`} />
      </div>
      <ExpensesTable expenses={expenses} me={me} isDirector={isDirector} onDecide={(e, mode) => setDeciding({ e, mode })} />
    </section>
    {deciding && <DecideDialog me={me} expense={deciding.e} mode={deciding.mode} onClose={() => setDeciding(null)} onDone={(m) => { setDeciding(null); flash(m); load(); }} />}
  </>);
}
