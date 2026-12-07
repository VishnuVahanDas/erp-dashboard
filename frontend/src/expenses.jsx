/* Expense claims: employee submit, manager approve, accounts mark paid, receiver confirm. */

import { useCallback, useEffect, useState } from 'react';
import { Empty, Icon, Modal, Toasts, call, usePeople } from './ui.jsx';

const EXPENSE_TYPES = [
  'Travel',
  'Food',
  'Bike Petrol',
  'Inventory Transportation (Park to CP Colony)',
  'Inventory Transportation (CP Colony to Park)',
  'Travel to Goshala',
];

const STATUS_PILL = { pending: 'warn', approved: 'live', accounts_review: 'warn', receiver_pending: 'warn', completed: 'live', cancelled: 'bad' };
const STATUS_LABEL = { pending: 'Pending', approved: 'Approved', accounts_review: 'Awaiting Accounts', receiver_pending: 'Awaiting Receiver', completed: 'Completed', cancelled: 'Cancelled' };
const PAID_LABEL = { paid: 'Paid', unpaid: 'Unpaid' };
const fmtStamp = (ms) => ms ? new Date(ms).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

function ActionDialog({ selected, me, action, busy, error, onConfirm, onCancel }) {
  if (!selected) return null;

  const isApprove = action === 'approve';
  const isReject = action === 'reject';
  const isMark = action?.includes('mark');
  const isReceipt = action?.includes('received');

  return (
    <Modal title={isApprove ? 'Approve expense' : isReject ? 'Reject expense' : isMark ? 'Mark expense' : 'Confirm receipt'}
           eyebrow={selected.name} onClose={onCancel}>
      <form className="person-form" onSubmit={onConfirm}>
        <div className="leave-sum"><Icon name="money" /><span>
          <b>Rs {selected.amount}</b> · {selected.type}
        </span></div>
        {selected.remark && <p className="muted">"{selected.remark}"</p>}

        {(isReject || (isApprove && selected.status === 'pending')) && (
          <label className="field"><span>Note (optional)</span>
            <textarea rows={2} maxLength={500} placeholder="e.g. Please attach receipt" defaultValue="" />
          </label>
        )}

        {error && <div className="inline err">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Processing…' : 'Confirm'}</button>
        </div>
      </form>
    </Modal>
  );
}

function ExpenseRow({ e, me, onSelect }) {
  return (
    <div className="list-item" onClick={() => onSelect(e)}>
      <div className="item-head">
        <span className="item-title"><b>{e.type}</b></span>
        <span className={`pill ${STATUS_PILL[e.status] || 'idle'}`}>{STATUS_LABEL[e.status]}</span>
      </div>
      <div className="item-meta">
        <span>Rs {e.amount}{e.paidStatus ? ` (${PAID_LABEL[e.paidStatus]})` : ''}</span>
        <span>{e.name}</span>
        {e.remark && <span className="sub">"{e.remark}"</span>}
      </div>
    </div>
  );
}

export function ExpensesTab({ me }) {
  const people = usePeople(me.token);
  const [list, setList] = useState([]);
  const [openForm, setOpenForm] = useState(false);
  const [selected, setSelected] = useState(null);
  const [action, setAction] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    try {
      const e = await call('GET', '/api/expenses', null, me.token);
      setList(e.expenses || []);
    } catch (err) {
      setError(err.message);
    }
  }, [me.token]);

  useEffect(() => { load(); }, [load]);

  const submit = async (e) => {
    e?.preventDefault?.();
    setBusy(true);
    setError(null);
    try {
      if (action === 'approve') await call('POST', `/api/expenses/${selected.id}/approve`, {}, me.token);
      else if (action === 'reject') await call('POST', `/api/expenses/${selected.id}/reject`, {}, me.token);
      else if (action === 'mark-paid') await call('POST', `/api/expenses/${selected.id}/mark-paid`, { status: 'paid' }, me.token);
      else if (action === 'mark-unpaid') await call('POST', `/api/expenses/${selected.id}/mark-paid`, { status: 'unpaid' }, me.token);
      else if (action === 'received') await call('POST', `/api/expenses/${selected.id}/confirm-receipt`, { status: 'received' }, me.token);
      else if (action === 'not-received') await call('POST', `/api/expenses/${selected.id}/confirm-receipt`, { status: 'not_received' }, me.token);

      setNotice('Updated successfully');
      setSelected(null);
      setAction(null);
      load();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const canApprove = selected?.status === 'pending' && selected?.accountId !== me.id
    && (me.roles.includes('director') || me.roles.includes('manager'));
  const canMarkPaid = selected?.status === 'accounts_review' && me.roles.includes('accounts');
  const canConfirmReceipt = selected?.status === 'receiver_pending' && selected?.receiverId === me.id;

  return (
    <>
      {notice && <Toasts items={[{ text: notice }]} />}
      {error && <Toasts items={[{ text: error, style: 'bad' }]} />}

      {openForm && (
        <ExpenseSubmitDialog me={me} people={people} onClose={() => setOpenForm(false)}
                             onDone={msg => { setNotice(msg); setOpenForm(false); load(); }} />
      )}

      {selected && (canApprove || canMarkPaid || canConfirmReceipt) && (
        <Modal onClose={() => { setSelected(null); setAction(null); }}>
          <form className="person-form" onSubmit={submit}>
            <div className="item-detail">
              <div className="detail-head">
                <span>{selected.type}</span>
                <span className={`pill ${STATUS_PILL[selected.status]}`}>{STATUS_LABEL[selected.status]}</span>
              </div>
              <div className="detail-meta">
                <p><b>Amount:</b> Rs {selected.amount}</p>
                <p><b>Claimant:</b> {selected.name}</p>
                <p><b>Receiver:</b> {selected.receiverName}</p>
                {selected.remark && <p><b>Remark:</b> {selected.remark}</p>}
              </div>
            </div>

            {error && <div className="inline err">{error}</div>}

            <div className="modal-actions">
              {canApprove && (
                <>
                  <button type="button" className="btn ghost" onClick={() => setAction('reject')}>Reject</button>
                  <button className="btn primary" onClick={() => { setAction('approve'); submit(); }} disabled={busy}>
                    {busy ? 'Approving…' : 'Approve'}
                  </button>
                </>
              )}
              {canMarkPaid && (
                <>
                  <button type="button" className="btn ghost" onClick={() => { setAction('mark-unpaid'); submit(); }} disabled={busy}>
                    {busy ? 'Updating…' : 'Mark Unpaid'}
                  </button>
                  <button className="btn primary" onClick={() => { setAction('mark-paid'); submit(); }} disabled={busy}>
                    {busy ? 'Updating…' : 'Mark Paid'}
                  </button>
                </>
              )}
              {canConfirmReceipt && (
                <>
                  <button type="button" className="btn ghost" onClick={() => { setAction('not-received'); submit(); }} disabled={busy}>
                    {busy ? 'Updating…' : 'Not Received'}
                  </button>
                  <button className="btn primary" onClick={() => { setAction('received'); submit(); }} disabled={busy}>
                    {busy ? 'Updating…' : 'Received'}
                  </button>
                </>
              )}
              <button type="button" className="btn ghost" onClick={() => setSelected(null)}>Close</button>
            </div>
          </form>
        </Modal>
      )}

      <div className="toolbar">
        <button onClick={() => setOpenForm(true)} className="btn primary"><Icon name="plus" size={15} /> New Expense</button>
      </div>

      {!list?.length ? (
        <section className="panel"><Empty title="No expense claims" hint="Submit your first expense claim above." /></section>
      ) : (
        <div className="list">
          {list.map(e => <ExpenseRow key={e.id} e={e} me={me} onSelect={setSelected} />)}
        </div>
      )}
    </>
  );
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

  const finalType = type === 'other' ? customType : type;

  const submit = async (e) => {
    e.preventDefault();
    if (!finalType || !amount || !receiverId) {
      setError('Type, amount, and receiver are required');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('type', finalType);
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
    <Modal title="Submit Expense Claim" eyebrow="Expenses" onClose={onClose}>
      <form className="person-form" onSubmit={submit}>
        <label className="field"><span>Expense Type</span>
          <select value={type} onChange={e => setType(e.target.value)} required>
            <option value="">Choose type…</option>
            {EXPENSE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
            <option value="other">Other (write your own)</option>
          </select>
        </label>

        {type === 'other' && (
          <label className="field"><span>Custom Type</span>
            <input type="text" placeholder="Enter expense type" value={customType} onChange={e => setCustomType(e.target.value)} required />
          </label>
        )}

        <label className="field"><span>Amount (Rs)</span>
          <input type="number" placeholder="0.00" step="0.01" min="0" value={amount} onChange={e => setAmount(e.target.value)} required />
        </label>

        <label className="field"><span>Remark / Project</span>
          <input type="text" placeholder="e.g., Site visit" value={remark} onChange={e => setRemark(e.target.value)} />
        </label>

        <label className="field"><span>Receiver (who gets reimbursed)</span>
          <select value={receiverId} onChange={e => setReceiverId(e.target.value)} required>
            <option value="">Select receiver…</option>
            {people?.map(p => <option key={p.id} value={p.id}>{p.name} ({p.email})</option>)}
          </select>
        </label>

        <label className="field"><span>Receipt / Bill (optional)</span>
          <input type="file" onChange={e => setFile(e.target.files?.[0])} accept="image/*,.pdf" />
          {file && <small className="dim">Selected: {file.name}</small>}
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
