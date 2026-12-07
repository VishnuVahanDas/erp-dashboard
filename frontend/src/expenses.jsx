/* Expense claims: employee submit, manager approve, accounts mark paid, receiver confirm. */

import { useCallback, useEffect, useState } from 'react';
import { Empty, Modal, Toasts, call, usePeople } from './ui.jsx';

const STATUS_PILL = { pending: 'warn', approved: 'live', accounts_review: 'warn', receiver_pending: 'warn', completed: 'live', cancelled: 'bad' };
const STATUS_LABEL = { pending: 'Pending', approved: 'Approved', accounts_review: 'Awaiting Accounts', receiver_pending: 'Awaiting Receiver', completed: 'Completed', cancelled: 'Cancelled' };
const PAID_LABEL = { paid: 'Paid', unpaid: 'Unpaid' };

function ExpenseList({ expenses, me, onApprove, onReject, onMarkPaid, onConfirmReceipt, onRefresh }) {
  const [selected, setSelected] = useState(null);
  const [action, setAction] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e?.preventDefault?.();
    setBusy(true);
    setError(null);
    try {
      if (action === 'approve') await onApprove(selected.id, '');
      else if (action === 'reject') await onReject(selected.id, '');
      else if (action === 'mark-paid') await onMarkPaid(selected.id, 'paid');
      else if (action === 'mark-unpaid') await onMarkPaid(selected.id, 'unpaid');
      else if (action === 'received') await onConfirmReceipt(selected.id, 'received');
      else if (action === 'not-received') await onConfirmReceipt(selected.id, 'not_received');

      setSelected(null);
      setAction(null);
      onRefresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (!expenses?.length) return <Empty title="No expense claims" />;

  return (
    <div className="list">
      {selected && (
        <Modal title="Expense claim" onClose={() => { setSelected(null); setAction(null); setError(null); }}>
          <h3>{STATUS_LABEL[selected.status]}</h3>
          <p>{selected.type} · {selected.remark} · Rs {selected.amount}</p>
          <p>{selected.name} → {selected.receiverName}</p>
          {error && <p className="error">{error}</p>}
          <div className="actions">
            {selected.status === 'pending' && selected.accountId !== me.id
              && (me.roles.includes('director') || me.roles.includes('manager')) && (
              <>
                <button onClick={() => setAction('approve')} disabled={busy}>Approve</button>
                <button onClick={() => setAction('reject')} disabled={busy} className="alt">Reject</button>
              </>
            )}
            {selected.status === 'accounts_review' && me.roles.includes('accounts') && (
              <>
                <button onClick={() => setAction('mark-paid')} disabled={busy}>Mark Paid</button>
                <button onClick={() => setAction('mark-unpaid')} disabled={busy} className="alt">Mark Unpaid</button>
              </>
            )}
            {selected.status === 'receiver_pending' && selected.receiverId === me.id && (
              <>
                <button onClick={() => setAction('received')} disabled={busy}>Received</button>
                <button onClick={() => setAction('not-received')} disabled={busy} className="alt">Not Received</button>
              </>
            )}
            {action && <button onClick={submit} disabled={busy}>{busy ? 'Loading...' : 'Confirm'}</button>}
          </div>
        </Modal>
      )}

      {expenses.map(e => (
        <div key={e.id} className="item" onClick={() => setSelected(e)}>
          <div className="header">
            <div className="title">{e.type} • {e.remark}</div>
            <div className={`pill ${STATUS_PILL[e.status] || 'idle'}`}>{STATUS_LABEL[e.status]}</div>
          </div>
          <div className="meta">
            <span>Rs {e.amount}</span>
            <span>{e.name}</span>
            {e.paidStatus && <span>({PAID_LABEL[e.paidStatus]})</span>}
          </div>
        </div>
      ))}
    </div>
  );
}

function ExpenseForm({ me, onDone, onCancel, receiverList = [] }) {
  const [type, setType] = useState('');
  const [remark, setRemark] = useState('');
  const [amount, setAmount] = useState('');
  const [receiverId, setReceiverId] = useState(String(me.id)); // usually the claimant is paid back
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    if (!type || !amount || !receiverId) {
      setError('Type, amount, and receiver are required');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('type', type);
      form.append('remark', remark);
      form.append('amount', amount);
      form.append('receiverId', receiverId);
      if (file) form.append('attachment', file);

      const response = await fetch('/api/expenses', {
        method: 'POST',
        headers: { Authorization: `Bearer ${me.token}` },
        body: form
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || `submit failed (${response.status})`);
      }

      onDone('Expense claim submitted');
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="form">
      <h2>Submit Expense Claim</h2>
      {error && <p className="error">{error}</p>}

      <input type="text" placeholder="Type (e.g., Money from pocket)" value={type} onChange={e => setType(e.target.value)} required />
      <input type="text" placeholder="Remark (project/tag)" value={remark} onChange={e => setRemark(e.target.value)} />
      <input type="number" placeholder="Amount (Rs)" value={amount} onChange={e => setAmount(e.target.value)} required />

      <select value={receiverId} onChange={e => setReceiverId(e.target.value)} required>
        <option value="">Select receiver</option>
        {receiverList.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
      </select>

      <input type="file" onChange={e => setFile(e.target.files?.[0])} />

      <button type="submit" disabled={busy}>{busy ? 'Submitting...' : 'Submit'}</button>
      <button type="button" className="alt" onClick={onCancel} disabled={busy}>Cancel</button>
    </form>
  );
}

/**
 * Own claims (managers: plus their reportees'; directors: everyone's), plus the claims waiting on
 * me as the receiver, so whoever was named receiver can confirm from here.
 */
export function MyExpenses({ me, onLoaded }) {
  const [list, setList] = useState([]);
  const [openForm, setOpenForm] = useState(false);
  const receivers = usePeople(me.token);
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    try {
      const [mine, toReceive] = await Promise.all([
        call('GET', '/api/expenses', null, me.token),
        call('GET', '/api/expenses/receive-queue', null, me.token),
      ]);
      const seen = new Set((mine.expenses || []).map((e) => e.id));
      const all = [...(toReceive.expenses || []).filter((e) => !seen.has(e.id)), ...(mine.expenses || [])];
      setList(all);
      onLoaded?.(all);
    } catch (err) {
      setError(err.message);
    }
  }, [me.token, onLoaded]);

  useEffect(() => { load(); }, [load]);

  const approve = useCallback(async (id, note) => {
    await call('POST', `/api/expenses/${id}/approve`, { note }, me.token);
    load();
  }, [me.token, load]);

  const reject = useCallback(async (id, note) => {
    await call('POST', `/api/expenses/${id}/reject`, { note }, me.token);
    load();
  }, [me.token, load]);

  const markPaid = useCallback(async (id, status) => {
    await call('POST', `/api/expenses/${id}/mark-paid`, { status }, me.token);
    load();
  }, [me.token, load]);

  const confirmReceipt = useCallback(async (id, status) => {
    await call('POST', `/api/expenses/${id}/confirm-receipt`, { status }, me.token);
    load();
  }, [me.token, load]);

  return (
    <>
      <Toasts notice={notice} error={error} onClose={() => setError(null)} />

      {openForm ? (
        <ExpenseForm me={me} onDone={notice => { setNotice(notice); setOpenForm(false); load(); }}
                     onCancel={() => setOpenForm(false)} receiverList={receivers} />
      ) : (
        <>
          <div className="toolbar">
            <button onClick={() => setOpenForm(true)} className="primary">+ New Expense</button>
          </div>
          <ExpenseList expenses={list} me={me} onApprove={approve} onReject={reject} onMarkPaid={markPaid} onConfirmReceipt={confirmReceipt} onRefresh={load} />
        </>
      )}
    </>
  );
}

/** The accounts team's queue: approved claims to mark paid / unpaid. */
export function AccountsExpenses({ me }) {
  const [list, setList] = useState([]);
  const [error, setError] = useState(null);

  const load = useCallback(() => {
    call('GET', '/api/expenses/accounts', null, me.token)
      .then(e => setList(e.expenses || []))
      .catch(err => setError(err.message));
  }, [me.token]);

  useEffect(() => { load(); }, [load]);

  const markPaid = useCallback(async (id, status) => {
    await call('POST', `/api/expenses/${id}/mark-paid`, { status }, me.token);
  }, [me.token]);

  return (
    <>
      <Toasts error={error} onClose={() => setError(null)} />
      <h3>Awaiting accounts</h3>
      <ExpenseList expenses={list} me={me} onMarkPaid={markPaid} onRefresh={load} />
    </>
  );
}

/** The Expenses tab: the accounts queue for the accounts team, then one's own claims. */
export function ExpensesTab({ me }) {
  return (
    <>
      {me.roles.includes('accounts') && <AccountsExpenses me={me} />}
      <MyExpenses me={me} />
    </>
  );
}
