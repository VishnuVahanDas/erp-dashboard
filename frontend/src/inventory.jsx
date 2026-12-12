/*
 * Inventory — anyone asks for an item; an inventory in-charge (named by a director) approves it, which takes
 * the stock, or declines it with a reason; the person who asked confirms once they have received it.
 * Directors see everyone's requests and managers their reportees', read only.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Avatar, Empty, Icon, Modal, Toasts, call } from './ui.jsx';

const PILL = { pending: 'warn', approved: 'done', delivered: 'live', rejected: 'bad', cancelled: 'idle' };
const STATUS = { pending: 'waiting', approved: 'approved · to receive', delivered: 'received', rejected: 'declined', cancelled: 'withdrawn' };
/** "brand · category · SKU …" for an item, empty when none is set. */
const tags = (i) => [i.brand, i.category, i.sku && `SKU ${i.sku}`].filter(Boolean).join(' · ');
const RETURN_PILL ={ pending: 'warn', good: 'done', damaged: 'idle' };
const RETURN_STATE = { pending: 'returned · being inspected', good: 'returned · back in stock', damaged: 'returned · written off' };
const PRIORITY_PILL = { low: 'idle', medium: 'warn', high: 'bad', critical: 'bad' };
const PRIORITY_LABEL = { low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical' };
const fmtStamp = (ms) => (ms ? new Date(ms).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const what = (r) => `${r.quantity} × ${r.item}`;

function useFlash() {
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);
  const flash = useCallback((m) => { setNotice(m); setTimeout(() => setNotice(null), 5000); }, []);
  return { notice, error, setError, flash };
}

/** Ask for an item. */
function RequestDialog({ me, items, onClose, onDone }) {
  const [itemId, setItemId] = useState(items[0]?.id || '');
  const [quantity, setQuantity] = useState(1);
  const [reason, setReason] = useState('');
  const [priority, setPriority] = useState('medium');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const item = items.find((i) => String(i.id) === String(itemId));

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await call('POST', '/api/inventory/requests', { itemId: Number(itemId), quantity: Number(quantity), reason, priority }, me.token);
      onDone('Sent to the inventory in-charge');
    } catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <Modal title="Ask for an item" eyebrow="Inventory" onClose={onClose}>
      <form className="person-form" onSubmit={submit}>
        <label className="field"><span>Item</span>
          <select value={itemId} onChange={(e) => setItemId(e.target.value)} required autoFocus>
            {items.map((i) => <option key={i.id} value={i.id}>{i.name}{i.brand ? ` (${i.brand})` : ''} — {i.stock} in stock</option>)}
          </select>
        </label>
        {item?.description && <small className="dim">{item.description}</small>}
        <label className="field"><span>Quantity</span>
          <input type="number" min={1} max={10000} step={1} required value={quantity} onChange={(e) => setQuantity(e.target.value)} />
        </label>
        {item && Number(quantity) > item.stock && (
          <small className="pay-rejected">Only {item.stock} in stock now; the in-charge can approve it once more arrives.</small>
        )}
        <label className="field"><span>What is it for? (optional)</span>
          <textarea rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)}
                    placeholder="e.g. Spare propellers for the site test on Friday." />
        </label>
        <label className="field"><span>Priority</span>
          <select value={priority} onChange={(e) => setPriority(e.target.value)}>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
            <option value="critical">Critical</option>
          </select>
        </label>
        {error && <div className="inline err">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || !itemId}><Icon name="plus" size={15} />{busy ? 'Sending…' : 'Send request'}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Employee requests return for a delivered item. */
function ReturnDialog({ me, request: r, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await call('POST', `/api/inventory/returns`, { requestId: r.id, reason }, me.token);
      onDone(`Return request submitted for ${r.item}`);
    } catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <Modal title="Return item" eyebrow={r.name} onClose={onClose}>
      <form className="person-form" onSubmit={submit}>
        <div className="leave-sum"><Icon name="box" /><span><b>{what(r)}</b></span></div>
        <label className="field"><span>Why are you returning it?</span>
          <textarea rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus
                    placeholder="e.g. Not needed for the project, damaged, or other reason." />
        </label>
        <small className="dim">The in-charge will inspect the item and decide if it should be returned to stock or discarded.</small>
        {error && <div className="inline err">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Submitting…' : 'Request return'}</button>
        </div>
      </form>
    </Modal>
  );
}

/** In-charge: inspect return and mark condition. */
function ReturnInspectionDialog({ me, ret, onClose, onDone }) {
  const [condition, setCondition] = useState('good');
  const [note, setNote] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await call('POST', `/api/inventory/returns/${ret.id}/inspect`, { condition, note }, me.token);
      onDone(`Return inspected for ${ret.item} — marked as ${condition}`);
    } catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <Modal title="Inspect return" eyebrow={ret.name} onClose={onClose}>
      <form className="person-form" onSubmit={submit}>
        <div className="leave-sum"><Icon name="box" /><span><b>{ret.quantity} × {ret.item}</b></span></div>
        <small className="dim">Returned by {ret.name}. Reason: “{ret.reason}”</small>
        <label className="field"><span>Condition</span>
          <select value={condition} onChange={(e) => setCondition(e.target.value)}>
            <option value="good">Good — restore to stock</option>
            <option value="damaged">Damaged — discard</option>
          </select>
        </label>
        <label className="field"><span>Inspection note (optional)</span>
          <textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} autoFocus
                    placeholder="e.g. Item is damaged on the left side." />
        </label>
        {error && <div className="inline err">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Inspecting…' : 'Mark & complete'}</button>
        </div>
      </form>
    </Modal>
  );
}

/** In-charge: approve or decline one request. */
function DecideDialog({ me, mode, request: r, stock, onClose, onDone }) {
  const [note, setNote] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const reject = mode === 'reject';
  const first = r.name.split(' ')[0];

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await call('POST', `/api/inventory/requests/${r.id}/${mode}`, { note }, me.token);
      onDone(`${reject ? 'Declined' : 'Approved'} ${r.name}'s request`);
    } catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <Modal title={reject ? 'Decline request' : 'Approve request'} eyebrow={r.name} onClose={onClose}>
      <form className="person-form" onSubmit={submit}>
        <div className="leave-sum"><Icon name="box" /><span>
          <b>{what(r)}</b>{stock != null && <> · {stock} in stock{!reject && ` → ${stock - r.quantity} after`}</>}
        </span></div>
        {r.reason && <p className="muted">“{r.reason}”</p>}
        <label className="field"><span>{reject ? `Reason (shown to ${first})` : `Note for ${first} (optional)`}</span>
          <textarea rows={2} maxLength={500} required={reject} value={note} autoFocus onChange={(e) => setNote(e.target.value)}
                    placeholder={reject ? 'e.g. Out of stock until next month.' : 'e.g. Collect it from the store room.'} />
        </label>
        {!reject && <small className="dim">The stock is taken now; {first} confirms when they receive it.</small>}
        {error && <div className="inline err">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className={`btn ${reject ? 'danger' : 'primary'}`} disabled={busy || (reject && !note.trim())}>
            {!reject && <Icon name="approve" size={15} />}{busy ? 'Saving…' : reject ? 'Decline' : 'Approve'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** In-charge: add or edit an item. */
function ItemDialog({ me, item, onClose, onDone }) {
  const [form, setForm] = useState({
    name: item?.name || '', description: item?.description || '', stock: item?.stock ?? 0, active: item?.active ?? true,
    brand: item?.brand || '', category: item?.category || '', sku: item?.sku || '',
  });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    const body = { ...form, stock: Number(form.stock) };
    try {
      if (item) await call('PUT', `/api/inventory/items/${item.id}`, body, me.token);
      else await call('POST', '/api/inventory/items', body, me.token);
      onDone(item ? `Saved ${form.name.trim()}` : `Added ${form.name.trim()}`);
    } catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <Modal title={item ? 'Edit item' : 'Add item'} eyebrow="Inventory" onClose={onClose}>
      <form className="person-form" onSubmit={submit}>
        <label className="field"><span>Name</span>
          <input required maxLength={120} value={form.name} onChange={set('name')} autoFocus placeholder="e.g. Propeller set 10-inch" />
        </label>
        <label className="field"><span>Description (optional)</span>
          <textarea rows={2} maxLength={500} value={form.description} onChange={set('description')} />
        </label>
        <div className="form-grid">
          <label className="field"><span>Brand (optional)</span>
            <input maxLength={60} value={form.brand} onChange={set('brand')} placeholder="e.g. T-Motor" />
          </label>
          <label className="field"><span>Category (optional)</span>
            <input maxLength={60} value={form.category} onChange={set('category')} placeholder="e.g. Propellers" />
          </label>
          <label className="field"><span>SKU (optional)</span>
            <input maxLength={60} value={form.sku} onChange={set('sku')} placeholder="stock-keeping code" />
          </label>
          <label className="field"><span>In stock</span>
            <input type="number" min={0} step={1} required value={form.stock} onChange={set('stock')} />
          </label>
        </div>
        {item && (
          <label className={`role-pick ${form.active ? 'on' : ''}`}><input type="checkbox" checked={form.active} onChange={set('active')} />
            <span>Available to request (untick to retire it; its history stays)</span></label>
        )}
        {error && <div className="inline err">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : item ? 'Save' : 'Add item'}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Requests as a table: who asked, what, status, who approved and when it was received. */
function RequestTable({ requests, showName = true, empty }) {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const shown = requests.filter((r) => (!status || r.status === status)
    && (!q || `${r.name} ${r.email} ${r.item}`.toLowerCase().includes(q.toLowerCase())));
  return (<>
    <div className="toolbar">
      <div className="search"><Icon name="search" size={16} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={showName ? 'Search person or item' : 'Search item'} /></div>
      <select className="date" value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 'auto' }}>
        <option value="">Any status</option>
        {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      <span className="push" />
      <span className="muted">{shown.length} request{shown.length === 1 ? '' : 's'}</span>
    </div>
    {!shown.length ? <Empty title="No requests" hint={empty} /> : (
      <div className="table-wrap">
        <table className="leave-table">
          <thead><tr>{showName && <th>Requested by</th>}<th>Item</th><th>Asked</th><th>Status</th><th>Decided</th><th>Received</th></tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                {showName && <td><span className="who"><Avatar label={r.name} /><span>{r.name}<small>{r.email}</small></span></span></td>}
                <td><b>{what(r)}</b>{r.reason && <small className="sub reason" title={r.reason}>“{r.reason}”</small>}</td>
                <td className="mono">{fmtStamp(r.createdAt)}</td>
                <td><span className={`pill ${PRIORITY_PILL[r.priority] || 'idle'}`}>{PRIORITY_LABEL[r.priority] || r.priority}</span></td>
                <td><span className={`pill ${PILL[r.status]}`}>{STATUS[r.status]}</span></td>
                <td>{r.decidedBy || '—'}<small className="sub">{r.decidedAt ? fmtStamp(r.decidedAt) : ''}</small>
                  {r.decisionNote && <small className="sub reason" title={r.decisionNote}>“{r.decisionNote}”</small>}</td>
                <td className="mono">{r.deliveredAt ? fmtStamp(r.deliveredAt) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}
  </>);
}

/** The in-charge desk: requests to decide, the item list with stock, and every request. */
function InchargeDesk({ me, flash, setError }) {
  const [data, setData] = useState(null);
  const [returns, setReturns] = useState([]);
  const [deciding, setDeciding] = useState(null); // { mode, request }
  const [editing, setEditing] = useState(null); // item | 'new'
  const [inspecting, setInspecting] = useState(null); // return item
  const load = useCallback(async () => {
    try {
      const d = await call('GET', '/api/inventory/desk', null, me.token);
      setData(d);
      const r = await call('GET', '/api/inventory/returns', null, me.token).catch(() => ({ returns: [] }));
      setReturns(r.returns || []);
    }
    catch (e) { setError(e.message); setData({ items: [], requests: [] }); setReturns([]); }
  }, [me.token, setError]);
  useEffect(() => { load(); }, [load]);

  const stockOf = useMemo(() => new Map((data?.items || []).map((i) => [i.id, i.stock])), [data]);
  if (!data) return <section className="panel"><p className="muted">Loading…</p></section>;
  const pending = data.requests.filter((r) => r.status === 'pending' && r.accountId !== me.id)
    .sort((a, b) => a.createdAt - b.createdAt);
  const pendingReturns = returns.filter((r) => r.status === 'pending' && r.accountId !== me.id); // another in-charge inspects yours
  const done = (m) => { setDeciding(null); setEditing(null); setInspecting(null); flash(m); load(); };

  return (<>
    <section className="panel">
      <div className="panel-head"><h3>Requests to approve</h3>
        <span className="muted">{pending.length ? `${pending.length} waiting · you're an inventory in-charge` : 'you’re an inventory in-charge'}</span></div>
      {!pending.length ? <p className="dim">Nothing waiting. New requests show here and in the bell.</p> : (
        <div className="leave-cards">
          {pending.map((r) => {
            const stock = stockOf.get(r.itemId) ?? 0;
            return (
              <div key={r.id} className="leave-card">
                <div className="who"><Avatar label={r.name} /><span>{r.name}<small>asked {fmtStamp(r.createdAt)}</small></span></div>
                <div className="leave-what"><b>{what(r)}</b>
                  <span className={stock < r.quantity ? 'pay-rejected' : 'muted'}>{stock} in stock</span></div>
                {r.reason && <p title={r.reason}>{r.reason}</p>}
                <div className="leave-act">
                  <button className="btn danger small" onClick={() => setDeciding({ mode: 'reject', request: r })}>Decline</button>
                  <button className="btn primary small" disabled={stock < r.quantity} title={stock < r.quantity ? 'Not enough in stock — update the stock first' : ''}
                          onClick={() => setDeciding({ mode: 'approve', request: r })}><Icon name="approve" size={15} />Approve</button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>

    {pendingReturns.length > 0 && (
      <section className="panel">
        <div className="panel-head"><h3>Returns to inspect</h3>
          <span className="muted">{pendingReturns.length} item{pendingReturns.length === 1 ? '' : 's'} waiting</span></div>
        <div className="leave-cards">
          {pendingReturns.map((r) => (
            <div key={r.id} className="leave-card">
              <div className="who"><Avatar label={r.name} /><span>{r.name}<small>returned {fmtStamp(r.createdAt)}</small></span></div>
              <div className="leave-what"><b>{r.quantity} × {r.item}</b><span className="muted">{r.reason}</span></div>
              <div className="leave-act">
                <button className="btn primary small" onClick={() => setInspecting(r)}><Icon name="edit" size={15} />Inspect & decide</button>
              </div>
            </div>
          ))}
        </div>
      </section>
    )}

    <section className="panel">
      <div className="panel-head"><h3>Items &amp; stock</h3>
        <button className="btn primary small" onClick={() => setEditing('new')}><Icon name="plus" size={15} />Add item</button></div>
      {!data.items.length ? <Empty title="No items yet" hint="Add the things people can ask for, with how many you have." /> : (
        <div className="table-wrap">
          <table className="leave-table">
            <thead><tr><th>Item</th><th>In stock</th><th>Asked, waiting</th><th>Status</th><th /></tr></thead>
            <tbody>
              {data.items.map((i) => (
                <tr key={i.id}>
                  <td><b>{i.name}</b>{tags(i) && <small className="sub">{tags(i)}</small>}
                    {i.description && <small className="sub">{i.description}</small>}</td>
                  <td className={`mono strong ${i.stock === 0 ? 'pay-rejected' : ''}`}>{i.stock}</td>
                  <td className="mono">{i.pending || '—'}</td>
                  <td><span className={`pill ${i.active ? 'live' : 'idle'}`}>{i.active ? 'available' : 'retired'}</span></td>
                  <td className="row-act"><button className="btn ghost small" onClick={() => setEditing(i)}><Icon name="edit" size={14} />Edit</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>

    <section className="panel">
      <div className="panel-head"><h3>All requests</h3><span className="muted">who asked, who approved, when it was received</span></div>
      <RequestTable requests={data.requests} empty="Requests show here once people ask for items." />
    </section>

    {deciding && <DecideDialog me={me} mode={deciding.mode} request={deciding.request} stock={stockOf.get(deciding.request.itemId)}
                               onClose={() => setDeciding(null)} onDone={done} />}
    {editing && <ItemDialog me={me} item={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onDone={done} />}
    {inspecting && <ReturnInspectionDialog me={me} ret={inspecting} onClose={() => setInspecting(null)} onDone={done} />}
  </>);
}

/** Employee → Inventory: ask for items, withdraw, confirm receipt; plus the desk for an in-charge. */
export function EmployeeInventory({ me }) {
  const [data, setData] = useState(null);
  const [asking, setAsking] = useState(false);
  const [returning, setReturning] = useState(null);
  const { notice, error, setError, flash } = useFlash();
  const load = useCallback(async () => {
    try { setData(await call('GET', '/api/inventory/my', null, me.token)); }
    catch (e) { setError(e.message); setData({ incharge: false, items: [], requests: [] }); }
  }, [me.token, setError]);
  useEffect(() => { load(); }, [load]);

  const act = async (r, action, confirmText, done) => {
    if (!window.confirm(confirmText)) return;
    try { await call('POST', `/api/inventory/requests/${r.id}/${action}`, {}, me.token); flash(done); load(); }
    catch (e) { setError(e.message); }
  };
  const toReceive = (data?.requests || []).filter((r) => r.status === 'approved');
  const delivered = (data?.requests || []).filter((r) => r.status === 'delivered');

  return (<>
    <Toasts notice={notice} error={error} onClose={() => setError(null)} />
    <section className="panel">
      <div className="panel-head">
        <h3>My item requests</h3>
        <button className="btn primary small" disabled={!data?.items.length} onClick={() => setAsking(true)}
                title={data && !data.items.length ? 'The in-charge hasn’t added any items yet' : ''}><Icon name="plus" size={15} />Ask for an item</button>
      </div>
      {!data ? <p className="muted">Loading…</p> : (<>
        {toReceive.length > 0 && (
          <div className="missing-box ot-box">
            <b><Icon name="box" size={15} />{toReceive.length} approved item{toReceive.length === 1 ? '' : 's'} to collect</b>
            <small className="dim">Confirm once you have it in hand.</small>
            <ul className="perf-list">
              {toReceive.map((r) => (
                <li key={r.id}>
                  <span><b>{what(r)}</b><small>approved by {r.decidedBy || '—'} {fmtStamp(r.decidedAt)}{r.decisionNote ? ` — “${r.decisionNote}”` : ''}</small></span>
                  <button className="btn primary small" onClick={() => act(r, 'received', `Confirm you have received ${what(r)}?`, 'Marked as received')}>
                    <Icon name="approve" size={14} />I’ve received it</button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {delivered.length > 0 && (
          <div className="missing-box ot-box" style={{ marginTop: '1em' }}>
            <b><Icon name="box" size={15} />Items received</b>
            <ul className="perf-list">
              {delivered.map((r) => (
                <li key={r.id}>
                  <span><b>{what(r)}</b><small>received {fmtStamp(r.deliveredAt)}</small></span>
                  {r.returnState
                    ? <span className={`pill ${RETURN_PILL[r.returnState]}`}>{RETURN_STATE[r.returnState]}</span>
                    : <button className="btn primary small" onClick={() => setReturning(r)}><Icon name="minus" size={14} />Return</button>}
                </li>
              ))}
            </ul>
          </div>
        )}
        {!data.requests.length ? <p className="dim">You haven’t asked for anything yet. The inventory in-charge approves requests; you confirm when you receive the item.</p> : (
          <ul className="perf-list">
            {data.requests.filter((r) => r.status !== 'approved').slice(0, 30).map((r) => (
              <li key={r.id}>
                <span>
                  <b>{what(r)}</b>
                  <small>asked {fmtStamp(r.createdAt)}{r.reason ? ` — “${r.reason}”` : ''}</small>
                  {(r.status === 'rejected' || r.status === 'delivered') && (
                    <small className={r.status === 'rejected' ? 'pay-rejected' : ''}>
                      {r.status === 'rejected' ? 'declined' : 'approved'} by {r.decidedBy || '—'} {fmtStamp(r.decidedAt)}
                      {r.decisionNote ? ` — “${r.decisionNote}”` : ''}
                      {r.deliveredAt ? ` · received ${fmtStamp(r.deliveredAt)}` : ''}</small>
                  )}
                </span>
                <span className="leave-act">
                  <span className={`pill ${PILL[r.status]}`}>{STATUS[r.status]}</span>
                  {r.status === 'pending' && <button className="btn ghost small"
                    onClick={() => act(r, 'cancel', `Withdraw your request for ${what(r)}?`, 'Request withdrawn')}>Withdraw</button>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </>)}
    </section>
    {data?.incharge && <InchargeDesk me={me} flash={flash} setError={setError} />}
    {asking && <RequestDialog me={me} items={data.items} onClose={() => setAsking(false)}
                              onDone={(m) => { setAsking(false); flash(m); load(); }} />}
    {returning && <ReturnDialog me={me} request={returning} onClose={() => setReturning(null)}
                               onDone={(m) => { setReturning(null); flash(m); load(); }} />}
  </>);
}

/** Director: who the inventory in-charges are. */
function InchargesPanel({ me, people, flash, setError }) {
  const [list, setList] = useState(null);
  const [pick, setPick] = useState('');
  const load = useCallback(async () => {
    try { setList((await call('GET', '/api/inventory/incharges', null, me.token)).incharges); }
    catch (e) { setError(e.message); setList([]); }
  }, [me.token, setError]);
  useEffect(() => { load(); }, [load]);

  const taken = new Set((list || []).map((i) => i.id));
  const options = [...new Map(people.filter((p) => p.status === 'active' && !taken.has(p.id)).map((p) => [p.id, p])).values()]
    .sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email));
  const add = async () => {
    try { await call('POST', '/api/inventory/incharges', { accountId: Number(pick) }, me.token); setPick(''); flash('In-charge added'); load(); }
    catch (e) { setError(e.message); }
  };
  const remove = async (i) => {
    if (!window.confirm(`Remove ${i.name} as inventory in-charge?`)) return;
    try { await call('DELETE', `/api/inventory/incharges/${i.id}`, null, me.token); flash(`${i.name} is no longer an in-charge`); load(); }
    catch (e) { setError(e.message); }
  };

  return (
    <section className="panel">
      <div className="panel-head"><h3>Inventory in-charges</h3><span className="muted">they keep the stock and approve requests</span></div>
      {!list ? <p className="muted">Loading…</p> : (<>
        {!list.length ? <p className="dim">Nobody yet — requests wait until you name an in-charge.</p> : (
          <ul className="perf-list">
            {list.map((i) => (
              <li key={i.id}>
                <span className="who"><Avatar label={i.name} /><span>{i.name}<small>{i.email}{i.status !== 'active' ? ` · ${i.status}` : ''}</small></span></span>
                <button className="btn ghost small" onClick={() => remove(i)}>Remove</button>
              </li>
            ))}
          </ul>
        )}
        <div className="toolbar">
          <select className="date" value={pick} onChange={(e) => setPick(e.target.value)} style={{ width: 'auto' }}>
            <option value="">Pick a person…</option>
            {options.map((p) => <option key={p.id} value={p.id}>{p.name || p.email}</option>)}
          </select>
          <button className="btn primary small" disabled={!pick} onClick={add}><Icon name="plus" size={15} />Make in-charge</button>
        </div>
      </>)}
    </section>
  );
}

/** Director (everyone) / manager (reportees) → Inventory: the request history, read only. */
export function OpsInventory({ me, isDirector, people }) {
  const [history, setHistory] = useState(null);
  const [incharge, setIncharge] = useState(false);
  const { notice, error, setError, flash } = useFlash();
  const load = useCallback(async () => {
    try {
      const [h, my] = await Promise.all([
        call('GET', '/api/inventory/history', null, me.token),
        call('GET', '/api/inventory/my', null, me.token),
      ]);
      setHistory(h.requests); setIncharge(my.incharge);
    } catch (e) { setError(e.message); setHistory([]); }
  }, [me.token, setError]);
  useEffect(() => { load(); }, [load]);

  const delivered = (history || []).filter((r) => r.status === 'delivered').length;
  return (<>
    <Toasts notice={notice} error={error} onClose={() => setError(null)} />
    {incharge && <InchargeDesk me={me} flash={(m) => { flash(m); load(); }} setError={setError} />}
    <section className="panel">
      <div className="panel-head"><h3>Item requests</h3>
        <span className="muted">{isDirector ? 'everyone' : 'your reportees'} · read only{history ? ` · ${delivered} received` : ''}</span></div>
      {!history ? <p className="muted">Loading…</p>
        : <RequestTable requests={history} empty={isDirector ? 'Nobody has asked for an item yet.' : 'Your reportees haven’t asked for any items yet.'} />}
    </section>
    {isDirector && <InchargesPanel me={me} people={people} flash={flash} setError={setError} />}
  </>);
}
