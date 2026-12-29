/*
 * Inventory — anyone asks for an item; an inventory in-charge (named by a director) approves it, which takes
 * the stock, or declines it with a reason; the person who asked confirms once they have received it.
 * Items are kept in warehouses, which the in-charges add.
 * Directors see everyone's requests and managers their reportees', read only.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Avatar, Empty, Icon, Modal, Stat, Toasts, call, todayStr } from './ui.jsx';
import { PeoplePicker } from './mailbox.jsx';
import { ChangeHistory } from './activity.jsx';

const PILL = { pending: 'warn', approved: 'done', delivered: 'live', rejected: 'bad', cancelled: 'idle' };
const STATUS = { pending: 'waiting', approved: 'approved · to receive', delivered: 'received', rejected: 'declined', cancelled: 'withdrawn' };
/** An item that needs it waits for a manager before the in-charge can approve it. */
const waitsForManager = (r) => r.status === 'pending' && r.managerState === 'waiting';
const statusOf = (r) => (waitsForManager(r) ? 'waiting for manager' : STATUS[r.status]);
const isLow = (i) => i.stock < i.minStock;
/** "brand · category · SKU …" for an item, empty when none is set. */
const tags = (i) => [i.brand, i.category, i.sku && `SKU ${i.sku}`].filter(Boolean).join(' · ');
/** Items grouped by warehouse, by name; items without one come last. */
const byWarehouse = (items) => {
  const groups = new Map();
  items.forEach((i) => groups.set(i.warehouse, [...(groups.get(i.warehouse) || []), i]));
  return [...groups].sort(([a], [b]) => (!a) - (!b) || a.localeCompare(b));
};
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

/** The categories in use, by name. */
const categoriesOf = (items) => [...new Map(items.filter((i) => i.category).map((i) => [i.category.toLowerCase(), i.category])).values()]
  .sort((a, b) => a.localeCompare(b));

const squash = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
/**
 * Items matching what was typed, closest first: the name starts with it, a word of the name does, the name
 * contains it (spaces and dashes ignored: "x9d p" finds "X9D-P"), the name has every typed word in any order,
 * then a brand, category, SKU or warehouse word starting with a typed word counts too. Nothing typed = every item, by warehouse.
 */
function searchItems(items, q) {
  const all = byWarehouse(items).flatMap(([, list]) => list);
  const needle = q.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!needle) return all;
  const words = needle.split(' ');
  const rank = (i) => {
    const name = i.name.toLowerCase();
    if (name.startsWith(needle)) return 0;
    if (name.split(/[^a-z0-9.]+/).some((w, n, l) => l.slice(n).join(' ').startsWith(needle))) return 1;
    if (name.includes(needle) || (squash(needle) && squash(name).includes(squash(needle)))) return 2;
    if (words.every((w) => name.includes(w))) return 3;
    const other = [i.brand, i.category, i.sku, i.warehouse].join(' ').toLowerCase().split(/[\s,/]+/);
    return words.every((w) => name.includes(w) || other.some((o) => o.startsWith(w))) ? 4 : -1;
  };
  return all.map((i) => [rank(i), i]).filter(([r]) => r >= 0).sort((x, y) => x[0] - y[0]).map(([, i]) => i); // stable within a rank
}

/** Pick one item: a list to choose from that narrows while typing; arrows + Enter work too. */
function ItemPicker({ items, value, onPick }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef(null);
  const list = useRef(null);
  const matches = useMemo(() => searchItems(items, q), [items, q]);
  useEffect(() => { if (open) list.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' }); }, [open, active]);

  const show = () => { setQ(''); setActive(0); setOpen(true); };
  const pick = (i) => { onPick(i); setQ(''); setOpen(false); };
  const onKey = (e) => {
    if (e.key === 'Enter' && open) { e.preventDefault(); if (matches[active]) pick(matches[active]); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); if (open) setActive((a) => Math.min(a + 1, matches.length - 1)); else show(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); }
  };

  return (
    <div className="mail-field">
      <div className="mail-label">Item<small>{open ? `${matches.length} found` : 'click to see all, or type to search'}</small></div>
      <div className="mail-picker" onClick={() => { input.current?.focus(); if (!open) show(); }}>
        <Icon name="search" size={16} />
        <input ref={input} value={value ? value.name : q} autoFocus autoComplete="off" role="combobox" aria-label="Item" aria-expanded={open}
               aria-controls="item-options" placeholder="Search by name, brand or category"
               onFocus={(e) => e.target.select()} onBlur={() => setOpen(false)} onKeyDown={onKey}
               onChange={(e) => { onPick(null); setQ(e.target.value); setActive(0); setOpen(true); }} />
      </div>
      {open && (
        <ul className="mail-suggest" id="item-options" role="listbox" ref={list} onMouseDown={(e) => e.preventDefault() /* keep the box focused */}>
          {matches.length ? matches.map((i, n) => (
            <li key={i.id} role="option" aria-selected={n === active}>
              <button type="button" tabIndex={-1} className={n === active ? 'on' : ''} onMouseEnter={() => setActive(n)} onClick={() => pick(i)}>
                <span className="item-option"><b>{i.name}</b><small>{[tags(i), i.warehouse].filter(Boolean).join(' · ')}</small></span>
                <small className={i.stock ? 'muted' : 'pay-rejected'}>{i.stock} in stock</small>
              </button>
            </li>
          )) : <li className="dim">No item matches “{q.trim()}”</li>}
        </ul>
      )}
    </div>
  );
}

/** Ask for an item. */
function RequestDialog({ me, items, onClose, onDone }) {
  const [itemId, setItemId] = useState('');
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
        <ItemPicker items={items} value={item} onPick={(i) => setItemId(i ? i.id : '')} />
        {item && (tags(item) || item.description) && <small className="dim">{[tags(item), item.description].filter(Boolean).join(' — ')}</small>}
        {item?.needsApproval && !me.roles?.includes('director') && <small className="dim">This item needs your manager’s approval first, then the in-charge’s.</small>}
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

/** Approve or decline one request: the in-charge (mode approve / reject) or the manager before them (manager-approve / -reject). */
function DecideDialog({ me, mode, request: r, stock, onClose, onDone }) {
  const [note, setNote] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const reject = mode.endsWith('reject');
  const manager = mode.startsWith('manager');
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
          <b>{what(r)}</b>{r.warehouse && ` · ${r.warehouse}`}{stock != null && <> · {stock} in stock{!reject && ` → ${stock - r.quantity} after`}</>}
        </span></div>
        {r.reason && <p className="muted">“{r.reason}”</p>}
        <label className="field"><span>{reject ? `Reason (shown to ${first})` : `Note for ${first} (optional)`}</span>
          <textarea rows={2} maxLength={500} required={reject} value={note} autoFocus onChange={(e) => setNote(e.target.value)}
                    placeholder={reject ? 'e.g. Out of stock until next month.' : manager ? '' : 'e.g. Collect it from the store room.'} />
        </label>
        {!reject && <small className="dim">{manager ? 'It then goes to the inventory in-charge.' : `The stock is taken now; ${first} confirms when they receive it.`}</small>}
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

/** In-charge: add or edit an item; a new one starts in warehouseId. A missing warehouse is added right here. */
function ItemDialog({ me, item, warehouses: known, warehouseId, categories, onWarehouse, onClose, onDone }) {
  const [warehouses, setWarehouses] = useState(known);
  const [adding, setAdding] = useState(null); // the new warehouse being typed: { name, location }
  const [form, setForm] = useState({
    name: item?.name || '', description: item?.description || '', stock: item?.stock ?? 0, active: item?.active ?? true,
    brand: item?.brand || '', category: item?.category || '', sku: item?.sku || '',
    warehouseId: (item ? item.warehouseId : warehouseId) ?? '', minStock: item?.minStock ?? 0, needsApproval: item?.needsApproval ?? false, stockReason: '',
  });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const recount = !!item && Number(form.stock) !== item.stock;
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  const saveWarehouse = async () => {
    const { id } = await call('POST', '/api/inventory/warehouses', adding, me.token);
    setWarehouses((l) => [...l, { id, name: adding.name.trim() }]);
    setForm((f) => ({ ...f, warehouseId: id }));
    setAdding(null);
    onWarehouse();
    return id;
  };
  const addWarehouse = async () => {
    if (!adding.name.trim() || busy) return;
    setBusy(true); setError(null);
    try { await saveWarehouse(); } catch (err) { setError(err.message); }
    setBusy(false);
  };
  const warehouseKey = (e) => { if (e.key === 'Enter') { e.preventDefault(); addWarehouse(); } }; // not the whole form

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      // a warehouse typed but not saved yet is meant for this item
      const place = adding?.name.trim() ? await saveWarehouse() : form.warehouseId;
      // an untouched stock isn't sent: it may have changed since this dialog opened
      const body = { ...form, stock: item && !recount ? null : Number(form.stock), minStock: Number(form.minStock), warehouseId: place === '' ? null : Number(place) };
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
        <label className="field"><span>Category / Type *</span>
          <input required maxLength={60} value={form.category} onChange={set('category')} list="item-categories" autoComplete="off"
                 placeholder="pick one or type a new one, e.g. Propeller" />
          <datalist id="item-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
        </label>
        <div className="warehouse-pick">
          <label className="field"><span>Warehouse</span>
            <select value={form.warehouseId} onChange={set('warehouseId')} disabled={!!adding}>
              <option value="">No warehouse</option>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </label>
          {!adding && <button type="button" className="btn ghost" onClick={() => setAdding({ name: '', location: '' })}><Icon name="plus" size={15} />Add warehouse</button>}
        </div>
        {adding && (
          <div className="missing-box ot-box">
            <b>New warehouse</b>
            <div className="form-grid">
              <label className="field"><span>Warehouse name</span>
                <input maxLength={60} value={adding.name} autoFocus onKeyDown={warehouseKey} placeholder="e.g. CP Colony"
                       onChange={(e) => setAdding({ ...adding, name: e.target.value })} />
              </label>
              <label className="field"><span>Location (optional)</span>
                <input maxLength={500} value={adding.location} onKeyDown={warehouseKey} placeholder="address or floor"
                       onChange={(e) => setAdding({ ...adding, location: e.target.value })} />
              </label>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn ghost small" onClick={() => setAdding(null)}>Cancel</button>
              <button type="button" className="btn primary small" disabled={busy || !adding.name.trim()} onClick={addWarehouse}>Save warehouse</button>
            </div>
          </div>
        )}
        <label className="field"><span>Description (optional)</span>
          <textarea rows={2} maxLength={500} value={form.description} onChange={set('description')} />
        </label>
        <div className="form-grid">
          <label className="field"><span>Brand (optional)</span>
            <input maxLength={60} value={form.brand} onChange={set('brand')} placeholder="e.g. T-Motor" />
          </label>
          <label className="field"><span>SKU (optional)</span>
            <input maxLength={60} value={form.sku} onChange={set('sku')} placeholder="stock-keeping code" />
          </label>
          <label className="field"><span>In stock</span>
            <input type="number" min={0} step={1} required value={form.stock} onChange={set('stock')} />
          </label>
          <label className="field"><span>Minimum stock (0 = no alert)</span>
            <input type="number" min={0} step={1} required value={form.minStock} onChange={set('minStock')} />
          </label>
        </div>
        {recount && (
          <label className="field"><span>Why is the stock changed from {item.stock} to {form.stock}? *</span>
            <input required maxLength={500} value={form.stockReason} onChange={set('stockReason')} placeholder="e.g. recount, 2 found damaged" />
            <small className="dim">For a purchase use “Stock in”, for a sale “Sold”.</small></label>
        )}
        <label className={`role-pick ${form.needsApproval ? 'on' : ''}`}><input type="checkbox" checked={form.needsApproval} onChange={set('needsApproval')} />
          <span>Needs a manager’s approval first (costly items)</span></label>
        {item && (
          <label className={`role-pick ${form.active ? 'on' : ''}`}><input type="checkbox" checked={form.active} onChange={set('active')} />
            <span>Available to request (untick for office use or to retire it; its history stays)</span></label>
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
          <thead><tr>{showName && <th>Requested by</th>}<th>Item</th><th>Asked</th><th>Priority</th><th>Status</th><th>Decided</th><th>Received</th></tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                {showName && <td><span className="who"><Avatar label={r.name} /><span>{r.name}<small>{r.email}</small></span></span></td>}
                <td><b>{what(r)}</b>{r.warehouse && <small className="sub">{r.warehouse}</small>}{r.reason && <small className="sub reason" title={r.reason}>“{r.reason}”</small>}</td>
                <td className="mono">{fmtStamp(r.createdAt)}</td>
                <td><span className={`pill ${PRIORITY_PILL[r.priority] || 'idle'}`}>{PRIORITY_LABEL[r.priority] || r.priority}</span></td>
                <td><span className={`pill ${PILL[r.status]}`}>{statusOf(r)}</span></td>
                <td>{r.decidedBy || '—'}<small className="sub">{r.decidedAt ? fmtStamp(r.decidedAt) : ''}</small>
                  {r.managerState === 'approved' && <small className="sub">manager: {r.managerBy || '—'}</small>}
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

const DAY = (d) => new Date(`${d}T00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
const count = (n) => n.toLocaleString('en-IN');

/**
 * Items & stock as one sheet: the totals, then a row per item. Search and the filters narrow it, and its first
 * row totals what is shown. The in-charge passes onAdd(warehouseId) and onAct(action, item or null), where action is
 * receive | sell | move | edit; without them (a director) it is read only. onHistory(item) is for both.
 */
function ItemsPanel({ items, warehouses, onAdd, onAct, onHistory }) {
  const [q, setQ] = useState('');
  const [warehouse, setWarehouse] = useState(''); // '' = all, 'none' = items without one, else a warehouse id
  const [type, setType] = useState('');
  const [lowOnly, setLowOnly] = useState(false);
  const low = items.filter(isLow).length;
  const types = categoriesOf(items);
  const shown = useMemo(() => searchItems(items.filter((i) => (!warehouse || String(i.warehouseId ?? 'none') === warehouse)
    && (!type || i.category.toLowerCase() === type.toLowerCase()) && (!lowOnly || isLow(i))), q), [items, q, warehouse, type, lowOnly]);
  const units = (list) => list.reduce((n, i) => n + i.stock, 0);
  const hasSku = items.some((i) => i.sku);

  return (
    <section className="panel">
      <div className="panel-head"><h3>Items &amp; stock</h3>
        {onAdd ? (
          <span className="leave-act">
            <button className="btn ghost small" disabled={!items.length} onClick={() => onAct('receive', null)}><Icon name="box" size={15} />Stock received</button>
            <button className="btn ghost small" disabled={!items.length} onClick={() => onAct('sell', null)}><Icon name="money" size={15} />Record a sale</button>
            <button className="btn primary small" onClick={() => onAdd(warehouse === 'none' ? null : Number(warehouse) || warehouses[0]?.id)}><Icon name="plus" size={15} />Add item</button>
          </span>
        ) : <span className="muted">read only</span>}</div>
      <div className="stats three">
        <Stat label="Total items in stock" value={count(units(items))} accent="cyan" icon="box" foot="units, all warehouses" />
        <Stat label="Item types" value={types.length} icon="box" foot="categories" />
        <Stat label="Different items" value={items.length} icon="box" foot="on the item list" />
      </div>
      <div className="toolbar">
        <div className="search"><Icon name="search" size={16} />
          <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search items" placeholder="Search name, type, brand or warehouse" /></div>
        <select className="date" aria-label="Type" value={type} onChange={(e) => setType(e.target.value)} style={{ width: 'auto' }}>
          <option value="">All types</option>
          {types.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <select className="date" aria-label="Warehouse" value={warehouse} onChange={(e) => setWarehouse(e.target.value)} style={{ width: 'auto' }}>
          <option value="">All warehouses</option>
          {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          {items.some((i) => i.warehouseId == null) && <option value="none">No warehouse</option>}
        </select>
        {(low > 0 || lowOnly) && <button type="button" className={`btn small ${lowOnly ? 'primary' : 'ghost'}`} aria-pressed={lowOnly}
                                         onClick={() => setLowOnly(!lowOnly)}>Low stock ({low})</button>}
      </div>
      {!shown.length ? <Empty title={items.length ? 'No items match' : 'No items yet'}
                              hint={items.length ? 'Try another word, type or warehouse.' : 'The in-charge adds the things people can ask for.'} /> : (
        <div className="sheet-wrap">
          <table className="sheet items">
            <thead><tr><th className="num">No.</th><th>Item</th><th className="num">In stock</th><th>Type</th><th>Brand</th>{hasSku && <th>SKU</th>}<th>Warehouse</th>
              <th className="num">Asked</th><th>Description</th><th>Status</th><th className="sheet-act" /></tr></thead>
            <tbody>
              <tr className="total"><td /><td>Total · {shown.length} item{shown.length === 1 ? '' : 's'}</td><td className="num">{count(units(shown))}</td><td /><td />{hasSku && <td />}<td />
                <td className="num">{count(shown.reduce((n, i) => n + i.pending, 0))}</td><td /><td /><td className="sheet-act" /></tr>
              {shown.map((i, n) => (
                <tr key={i.id}>
                  <td className="num dim">{n + 1}</td><td className="wide"><b>{i.name}</b></td>
                  <td className={`num strong ${i.stock === 0 || isLow(i) ? 'pay-rejected' : ''}`}>{count(i.stock)}{isLow(i) && <small className="sub">min {i.minStock}</small>}</td>
                  <td>{i.category || '—'}</td><td>{i.brand || '—'}</td>
                  {hasSku && <td>{i.sku || '—'}</td>}<td>{i.warehouse || '—'}</td>
                  <td className="num">{i.pending || '—'}</td>
                  <td className="wide dim">{i.description}</td>
                  <td>{i.active ? 'available' : 'not requestable'}{i.needsApproval && <small className="sub">manager first</small>}</td>
                  <td className="sheet-act">{onAct ? (<>
                    <button className="btn ghost small quick" onClick={() => onAct('receive', i)}>Stock in</button>
                    <button className="btn ghost small quick" disabled={!i.stock} title={i.stock ? '' : 'None in stock'} onClick={() => onAct('sell', i)}>Sold</button>
                    <select className="row-more" aria-label={`More for ${i.name}`} value=""
                            onChange={(e) => (e.target.value === 'history' ? onHistory(i) : onAct(e.target.value, i))}>
                      <option value="" disabled>More</option>
                      <option value="receive">Stock in</option>
                      <option value="sell" disabled={!i.stock}>Sold</option>
                      <option value="move" disabled={!i.stock}>Move to warehouse</option>
                      <option value="edit">Edit</option>
                      <option value="history">History</option>
                    </select></>) : <button className="btn ghost small" onClick={() => onHistory(i)}>History</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const MOVE = { opening: 'opening stock', received: 'received', issued: 'issued', returned: 'returned', damaged: 'returned damaged',
  sold: 'sold', sale_cancelled: 'sale cancelled', corrected: 'corrected', moved: 'moved' };

/** Every stock change of one item, latest first, like the Excel IN & OUT sheet. */
function HistoryDialog({ me, item, onClose }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    call('GET', `/api/inventory/items/${item.id}/history`, null, me.token).then((d) => setList(d.movements)).catch((e) => setError(e.message));
  }, [item.id, me.token]);
  return (
    <Modal title={item.name} eyebrow={`History${item.warehouse ? ` · ${item.warehouse}` : ''}`} onClose={onClose}>
      {error && <div className="inline err">{error}</div>}
      {!list ? !error && <p className="muted">Loading…</p> : (
        <div className="sheet-wrap history">
          <table className="sheet">
            <thead><tr><th>Date</th><th>What</th><th className="num">In</th><th className="num">Out</th><th className="num">Stock after</th><th>From / to</th><th>Invoice</th><th>Note</th><th>By</th></tr></thead>
            <tbody>
              {list.map((m) => (
                <tr key={m.id}>
                  <td className="mono">{m.day ? DAY(m.day) : fmtStamp(m.at)}</td><td>{MOVE[m.kind] || m.kind}</td>
                  <td className="num">{m.delta > 0 ? count(m.delta) : ''}</td><td className="num">{m.delta < 0 ? count(-m.delta) : ''}</td>
                  <td className="num strong">{count(m.balance)}</td><td>{m.party || '—'}</td><td>{m.ref || '—'}</td><td className="wide dim">{m.note}</td><td>{m.by || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

/** In-charge: units that came in. */
function ReceiveDialog({ me, items, item: preset, onClose, onDone }) {
  const [item, setItem] = useState(preset);
  const [form, setForm] = useState({ quantity: 1, supplier: '', invoice: '', day: todayStr(), note: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await call('POST', `/api/inventory/items/${item.id}/receive`, { ...form, quantity: Number(form.quantity) }, me.token);
      onDone(`Received ${form.quantity} × ${item.name}`);
    } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <Modal title="Stock received" eyebrow="Inventory" onClose={onClose}>
      <form className="person-form" onSubmit={submit}>
        <ItemPicker items={items} value={item} onPick={setItem} />
        <div className="form-grid">
          <label className="field"><span>Quantity received</span>
            <input type="number" min={1} max={10000} step={1} required value={form.quantity} onChange={set('quantity')} /></label>
          <label className="field"><span>Received on</span>
            <input type="date" required max={todayStr()} value={form.day} onChange={set('day')} /></label>
          <label className="field"><span>Supplier</span>
            <input required maxLength={120} value={form.supplier} onChange={set('supplier')} placeholder="who it came from" /></label>
          <label className="field"><span>Invoice (optional)</span>
            <input maxLength={60} value={form.invoice} onChange={set('invoice')} placeholder="invoice number" /></label>
        </div>
        {item && <small className="dim">{item.stock} in stock → {item.stock + Number(form.quantity)} after this{item.warehouse && ` · ${item.warehouse}`}</small>}
        <label className="field"><span>Note (optional)</span><input maxLength={500} value={form.note} onChange={set('note')} /></label>
        {error && <div className="inline err">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || !item}>{busy ? 'Saving…' : 'Add to stock'}</button>
        </div>
      </form>
    </Modal>
  );
}

/** In-charge: some units of an item to another warehouse. */
function MoveDialog({ me, item, warehouses, onClose, onDone }) {
  const places = warehouses.filter((w) => w.id !== item.warehouseId);
  const [form, setForm] = useState({ quantity: 1, warehouseId: places[0]?.id ?? '', note: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await call('POST', `/api/inventory/items/${item.id}/move`, { quantity: Number(form.quantity), warehouseId: Number(form.warehouseId), note: form.note }, me.token);
      onDone(`Moved ${form.quantity} × ${item.name} to ${places.find((w) => w.id === Number(form.warehouseId))?.name}`);
    } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <Modal title="Move to warehouse" eyebrow="Inventory" onClose={onClose}>
      <form className="person-form" onSubmit={submit}>
        <div className="leave-sum"><Icon name="box" /><span><b>{item.name}</b> · {item.stock} in {item.warehouse || 'no warehouse'}</span></div>
        {!places.length ? <p className="dim">There is no other warehouse yet. Add one from “Add item” → “Add warehouse”.</p> : (<>
          <div className="form-grid">
            <label className="field"><span>Quantity to move</span>
              <input type="number" min={1} max={item.stock} step={1} required autoFocus value={form.quantity} onChange={set('quantity')} /></label>
            <label className="field"><span>To</span>
              <select value={form.warehouseId} onChange={set('warehouseId')}>{places.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
          </div>
          <label className="field"><span>Note (optional)</span><input maxLength={500} value={form.note} onChange={set('note')} /></label>
        </>)}
        {error && <div className="inline err">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || !places.length}>{busy ? 'Moving…' : 'Move'}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Director (everyone) / manager (reportees): items people received and haven't handed back. */
function HoldingsPanel({ holdings, isDirector }) {
  const [q, setQ] = useState('');
  const shown = holdings.filter((h) => `${h.name} ${h.email} ${h.item} ${h.category}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <section className="panel">
      <div className="panel-head"><h3>Who has what</h3><span className="muted">received and not returned · {isDirector ? 'everyone' : 'your reportees'}</span></div>
      {!holdings.length ? <p className="dim">Nobody holds an item right now.</p> : (<>
        <div className="toolbar"><div className="search"><Icon name="search" size={16} />
          <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search holdings" placeholder="Search person or item" /></div></div>
        <div className="sheet-wrap">
          <table className="sheet">
            <thead><tr><th>Person</th><th>Item</th><th>Type</th><th className="num">Qty</th><th>Since</th></tr></thead>
            <tbody>
              <tr className="total"><td>Total</td><td>{shown.length} item{shown.length === 1 ? '' : 's'}</td><td />
                <td className="num">{count(shown.reduce((n, h) => n + h.quantity, 0))}</td><td /></tr>
              {shown.map((h) => (
                <tr key={h.requestId}><td className="wide"><b>{h.name}</b>{h.accountStatus !== 'active' && <small className="sub pay-rejected">account {h.accountStatus}</small>}</td>
                  <td className="wide">{h.item}</td><td>{h.category || '—'}</td><td className="num">{count(h.quantity)}</td><td className="mono">{fmtStamp(h.since)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </>)}
    </section>
  );
}

/** Units sold without a request, newest first; an in-charge (onCancel) can cancel a wrong one, which stays listed. */
function SalesPanel({ sales, onCancel }) {
  const [q, setQ] = useState('');
  const shown = sales.filter((s) => `${s.item} ${s.customer} ${s.note} ${s.recordedBy || ''}`.toLowerCase().includes(q.trim().toLowerCase()));
  const sold = shown.filter((s) => !s.cancelledAt).reduce((n, s) => n + s.quantity, 0);
  return (
    <section className="panel">
      <div className="panel-head"><h3>Items sold</h3><span className="muted">sold without a request{onCancel ? '' : ' · read only'}</span></div>
      {!sales.length ? <p className="dim">No sales recorded yet.{onCancel ? ' Use “Record a sale” or “Sold” on an item: it takes the units out of stock.' : ''}</p> : (<>
        <div className="toolbar"><div className="search"><Icon name="search" size={16} />
          <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search sales" placeholder="Search item, customer or note" /></div></div>
        <div className="sheet-wrap">
          <table className="sheet">
            <thead><tr><th>Sold on</th><th>Item</th><th className="num">Qty</th><th>Customer</th><th>Note</th><th>Warehouse</th><th>Recorded by</th><th className="sheet-act">Status</th></tr></thead>
            <tbody>
              <tr className="total"><td>Total</td><td>{shown.length} sale{shown.length === 1 ? '' : 's'}</td><td className="num">{count(sold)}</td><td /><td /><td /><td /><td className="sheet-act" /></tr>
              {shown.map((s) => (
                <tr key={s.id} className={s.cancelledAt ? 'cancelled' : ''}>
                  <td className="mono">{DAY(s.soldOn)}</td><td className="wide"><b>{s.item}</b></td><td className="num">{count(s.quantity)}</td>
                  <td className="wide">{s.customer}</td><td className="wide dim">{s.note}</td><td>{s.warehouse || '—'}</td>
                  <td>{s.recordedBy || '—'}<small className="sub">{fmtStamp(s.createdAt)}</small></td>
                  <td className="sheet-act keep">{s.cancelledAt ? <>cancelled by {s.cancelledBy || '—'}<small className="sub">“{s.cancelReason}”</small></>
                    : onCancel ? <button className="btn ghost small" onClick={() => onCancel(s)}>Cancel sale</button> : 'sold'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>)}
    </section>
  );
}

/** In-charge: units sold without a request. */
function SaleDialog({ me, items, item: preset, onClose, onDone }) {
  const [item, setItem] = useState(preset);
  const [form, setForm] = useState({ quantity: 1, customer: '', soldOn: todayStr(), note: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const after = item ? item.stock - Number(form.quantity) : 0;

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await call('POST', '/api/inventory/sales', { ...form, itemId: item.id, quantity: Number(form.quantity) }, me.token);
      onDone(`Recorded: ${form.quantity} × ${item.name} sold`);
    } catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <Modal title="Record a sale" eyebrow="Inventory" onClose={onClose}>
      <form className="person-form" onSubmit={submit}>
        <ItemPicker items={items} value={item} onPick={setItem} />
        <div className="form-grid">
          <label className="field"><span>Quantity sold</span>
            <input type="number" min={1} max={item?.stock || 10000} step={1} required value={form.quantity} onChange={set('quantity')} /></label>
          <label className="field"><span>Sold on</span>
            <input type="date" required max={todayStr()} value={form.soldOn} onChange={set('soldOn')} /></label>
        </div>
        {item && <small className={after < 0 ? 'pay-rejected' : 'dim'}>{after < 0 ? `Only ${item.stock} in stock.` : `${item.stock} in stock → ${after} after this sale`}</small>}
        <label className="field"><span>Customer</span>
          <input required maxLength={120} value={form.customer} onChange={set('customer')} placeholder="who bought it" /></label>
        <label className="field"><span>Note (optional)</span>
          <input maxLength={500} value={form.note} onChange={set('note')} placeholder="e.g. invoice number" /></label>
        {error && <div className="inline err">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || !item || after < 0}>{busy ? 'Saving…' : 'Record sale'}</button>
        </div>
      </form>
    </Modal>
  );
}

/** In-charge: cancel a sale recorded by mistake. */
function CancelSaleDialog({ me, sale, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await call('POST', `/api/inventory/sales/${sale.id}/cancel`, { reason }, me.token);
      onDone(`Sale cancelled, ${sale.quantity} × ${sale.item} back in stock`);
    } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <Modal title="Cancel sale" eyebrow={sale.customer} onClose={onClose}>
      <form className="person-form" onSubmit={submit}>
        <div className="leave-sum"><Icon name="box" /><span><b>{what(sale)}</b> · goes back in stock</span></div>
        <label className="field"><span>Why? (stays on the record)</span>
          <input required maxLength={500} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. wrong item, customer returned it" /></label>
        {error && <div className="inline err">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Keep the sale</button>
          <button className="btn danger" disabled={busy || !reason.trim()}>{busy ? 'Saving…' : 'Cancel sale'}</button>
        </div>
      </form>
    </Modal>
  );
}

/** The in-charge desk: requests to decide, the item list with stock, and every request. */
function InchargeDesk({ me, flash, setError }) {
  const [data, setData] = useState(null);
  const [returns, setReturns] = useState([]);
  const [deciding, setDeciding] = useState(null); // { mode, request }
  const [editing, setEditing] = useState(null); // item | { warehouseId } for a new one
  const [acting, setActing] = useState(null); // { action: receive | sell | move, item } (item null = pick one)
  const [history, setHistory] = useState(null); // item
  const [cancelling, setCancelling] = useState(null); // sale
  const [inspecting, setInspecting] = useState(null); // return item
  const load = useCallback(async () => {
    try {
      const d = await call('GET', '/api/inventory/desk', null, me.token);
      setData(d);
      const r = await call('GET', '/api/inventory/returns', null, me.token).catch(() => ({ returns: [] }));
      setReturns(r.returns || []);
    }
    catch (e) { setError(e.message); setData({ warehouses: [], items: [], requests: [], sales: [] }); setReturns([]); }
  }, [me.token, setError]);
  useEffect(() => { load(); }, [load]);

  const stockOf = useMemo(() => new Map((data?.items || []).map((i) => [i.id, i.stock])), [data]);
  if (!data) return <section className="panel"><p className="muted">Loading…</p></section>;
  const withManager = data.requests.filter(waitsForManager).length;
  const pending = data.requests.filter((r) => r.status === 'pending' && r.accountId !== me.id && !waitsForManager(r))
    .sort((a, b) => a.createdAt - b.createdAt);
  const pendingReturns = returns.filter((r) => r.status === 'pending' && r.accountId !== me.id); // another in-charge inspects yours
  const done = (m) => { setDeciding(null); setEditing(null); setInspecting(null); setActing(null); setCancelling(null); flash(m); load(); };

  return (<>
    <section className="panel">
      <div className="panel-head"><h3>Requests to approve</h3>
        <span className="muted">{pending.length ? `${pending.length} waiting · you're an inventory in-charge` : 'you’re an inventory in-charge'}</span></div>
      {!pending.length ? <p className="dim">Nothing waiting. New requests show here and in the bell.{withManager > 0 && ` ${withManager} still with a manager.`}</p> : (
        <div className="leave-cards">
          {pending.map((r) => {
            const stock = stockOf.get(r.itemId) ?? 0;
            return (
              <div key={r.id} className="leave-card">
                <div className="who"><Avatar label={r.name} /><span>{r.name}<small>asked {fmtStamp(r.createdAt)}</small></span></div>
                <div className="leave-what"><b>{what(r)}</b>
                  <span className={stock < r.quantity ? 'pay-rejected' : 'muted'}>{stock} in stock{r.warehouse && ` · ${r.warehouse}`}</span></div>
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

    <ItemsPanel items={data.items} warehouses={data.warehouses} onAdd={(warehouseId) => setEditing({ warehouseId })} onHistory={setHistory}
                onAct={(action, item) => (action === 'edit' ? setEditing(item) : setActing({ action, item }))} />
    <SalesPanel sales={data.sales} onCancel={setCancelling} />

    <section className="panel">
      <div className="panel-head"><h3>All requests</h3><span className="muted">who asked, who approved, when it was received</span></div>
      <RequestTable requests={data.requests} empty="Requests show here once people ask for items." />
    </section>

    {deciding && <DecideDialog me={me} mode={deciding.mode} request={deciding.request} stock={stockOf.get(deciding.request.itemId)}
                               onClose={() => setDeciding(null)} onDone={done} />}
    {editing && <ItemDialog me={me} item={editing.id ? editing : null} warehouses={data.warehouses} categories={categoriesOf(data.items)} onWarehouse={load}
                            warehouseId={editing.warehouseId} onClose={() => setEditing(null)} onDone={done} />}
    {acting?.action === 'sell' && <SaleDialog me={me} items={data.items.filter((i) => i.stock > 0)} item={acting.item} onClose={() => setActing(null)} onDone={done} />}
    {acting?.action === 'receive' && <ReceiveDialog me={me} items={data.items} item={acting.item} onClose={() => setActing(null)} onDone={done} />}
    {acting?.action === 'move' && <MoveDialog me={me} item={acting.item} warehouses={data.warehouses} onClose={() => setActing(null)} onDone={done} />}
    {history && <HistoryDialog me={me} item={history} onClose={() => setHistory(null)} />}
    {cancelling && <CancelSaleDialog me={me} sale={cancelling} onClose={() => setCancelling(null)} onDone={done} />}
    {inspecting && <ReturnInspectionDialog me={me} ret={inspecting} onClose={() => setInspecting(null)} onDone={done} />}
  </>);
}

/** Every dashboard → Inventory: ask for items, withdraw, confirm receipt; plus the desk for an in-charge. */
export function EmployeeInventory({ me, onChange }) {
  const [data, setData] = useState(null);
  const [asking, setAsking] = useState(false);
  const [returning, setReturning] = useState(null);
  const { notice, error, setError, flash } = useFlash();
  const load = useCallback(async () => {
    try { setData(await call('GET', '/api/inventory/my', null, me.token)); }
    catch (e) { setError(e.message); setData({ incharge: false, items: [], requests: [] }); }
  }, [me.token, setError]);
  useEffect(() => { load(); }, [load]);

  const changed = (m) => { flash(m); load(); onChange?.(); };
  const act = async (r, action, confirmText, done) => {
    if (!window.confirm(confirmText)) return;
    try { await call('POST', `/api/inventory/requests/${r.id}/${action}`, {}, me.token); changed(done); }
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
                  <span><b>{what(r)}</b><small>{r.warehouse && `collect from ${r.warehouse} · `}approved by {r.decidedBy || '—'} {fmtStamp(r.decidedAt)}{r.decisionNote ? ` — “${r.decisionNote}”` : ''}</small></span>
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
                  <span className={`pill ${PILL[r.status]}`}>{statusOf(r)}</span>
                  {r.status === 'pending' && <button className="btn ghost small"
                    onClick={() => act(r, 'cancel', `Withdraw your request for ${what(r)}?`, 'Request withdrawn')}>Withdraw</button>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </>)}
    </section>
    {data?.incharge && <InchargeDesk me={me} flash={changed} setError={setError} />}
    {asking && <RequestDialog me={me} items={data.items} onClose={() => setAsking(false)}
                              onDone={(m) => { setAsking(false); changed(m); }} />}
    {returning && <ReturnDialog me={me} request={returning} onClose={() => setReturning(null)}
                               onDone={(m) => { setReturning(null); changed(m); }} />}
  </>);
}

/**
 * Director: who the inventory in-charges are, at the top of their Inventory tab, and a dialog to add
 * (one or several at once) or remove them. Requests wait while there is nobody.
 */
function InchargesBar({ me, people, flash, setError, onChange }) {
  const [list, setList] = useState(null);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState([]); // people to add: { id, name }
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setList((await call('GET', '/api/inventory/incharges', null, me.token)).incharges); }
    catch (e) { setError(e.message); setList([]); }
  }, [me.token, setError]);
  useEffect(() => { load(); }, [load]);

  const taken = new Set((list || []).map((i) => i.id));
  const options = [...new Map(people.filter((p) => p.status === 'active').map((p) => [p.id, { id: p.id, name: p.name || p.email }])).values()]
    .sort((a, b) => a.name.localeCompare(b.name));
  const free = options.filter((p) => !taken.has(p.id) && !picked.some((x) => x.id === p.id));
  const add = async () => {
    setBusy(true);
    try {
      for (const p of picked) await call('POST', '/api/inventory/incharges', { accountId: p.id }, me.token); // adding someone twice is harmless
      flash(picked.length === 1 ? `${picked[0].name} is now an in-charge` : `${picked.length} in-charges added`);
      setPicked([]);
    } catch (e) { setError(e.message); }
    setBusy(false); load(); onChange();
  };
  const remove = async (i) => {
    if (!window.confirm(`Remove ${i.name} as inventory in-charge?`)) return;
    try { await call('DELETE', `/api/inventory/incharges/${i.id}`, null, me.token); flash(`${i.name} is no longer an in-charge`); load(); onChange(); }
    catch (e) { setError(e.message); }
  };
  const close = () => { setOpen(false); setPicked([]); };

  return (<>
    <section className="panel incharge-bar">
      <div className="incharge-who">
        <h3>Inventory in-charges</h3>
        {!list ? <span className="muted">Loading…</span>
          : !list.length ? <span className="pay-rejected">Nobody yet: requests wait until you name one.</span>
            : <span className="incharge-names">{list.map((i) => (
              <span key={i.id} className="mail-chip"><Avatar label={i.name} accountId={i.id} />{i.name}</span>))}</span>}
      </div>
      <button className="btn primary small" onClick={() => setOpen(true)}><Icon name="crew" size={15} />Manage in-charges</button>
    </section>
    {open && (
      <Modal title="Inventory in-charges" eyebrow="They keep the stock and approve requests" onClose={close}>
        {!list?.length ? <p className="dim">Nobody yet: requests wait until you name an in-charge.</p> : (
          <ul className="perf-list">
            {list.map((i) => (
              <li key={i.id}>
                <span className="who"><Avatar label={i.name} accountId={i.id} /><span>{i.name}<small>{i.email}{i.status !== 'active' ? ` · ${i.status}` : ''}</small></span></span>
                <button className="btn ghost small" onClick={() => remove(i)}>Remove</button>
              </li>
            ))}
          </ul>
        )}
        <PeoplePicker label="Add in-charges" hint="type a name, or pick below; one or more people" value={picked} onChange={setPicked}
                      people={options} taken={new Set([...taken, ...picked.map((p) => p.id)])} me={{}} autoFocus />
        {free.length > 0 && (
          <select className="incharge-pick" value="" aria-label="Pick a person to add"
                  onChange={(e) => { const p = free.find((x) => String(x.id) === e.target.value); if (p) setPicked([...picked, p]); }}>
            <option value="">Pick from everyone ({free.length})…</option>
            {free.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
        <ChangeHistory me={me} area="inventory" actions="incharge-added,incharge-removed" changed={list} />
        <div className="modal-actions">
          <button className="btn ghost" onClick={close}>Done</button>
          <button className="btn primary" disabled={!picked.length || busy} onClick={add}><Icon name="plus" size={15} />
            {picked.length > 1 ? `Make ${picked.length} people in-charge` : 'Make in-charge'}</button>
        </div>
      </Modal>
    )}
  </>);
}

/** Director (everyone) / manager (reportees) → Inventory: own requests (and the in-charge desk), then the request history, read only. */
export function OpsInventory({ me, isDirector, people }) {
  const [history, setHistory] = useState(null);
  const [stock, setStock] = useState(null); // director: {incharge, warehouses, items, sales}
  const [holdings, setHoldings] = useState([]);
  const [deciding, setDeciding] = useState(null); // { mode, request }: the manager's step
  const [viewing, setViewing] = useState(null); // item whose history is open
  const [staff, setStaff] = useState(0); // bumped when the in-charges change: the director may be one of them
  const { notice, error, setError, flash } = useFlash();
  const load = useCallback(async () => {
    try {
      const [h, s, w] = await Promise.all([
        call('GET', '/api/inventory/history', null, me.token),
        isDirector ? call('GET', '/api/inventory/stock', null, me.token) : null,
        call('GET', '/api/inventory/holdings', null, me.token),
      ]);
      setHistory(h.requests); setStock(s); setHoldings(w.holdings);
    } catch (e) { setError(e.message); setHistory([]); }
  }, [me.token, isDirector, setError]);
  useEffect(() => { load(); }, [load]);

  const delivered = (history || []).filter((r) => r.status === 'delivered').length;
  const toApprove = (history || []).filter((r) => waitsForManager(r) && r.accountId !== me.id);
  return (<>
    <Toasts notice={notice} error={error} onClose={() => setError(null)} />
    {isDirector && <InchargesBar me={me} people={people} flash={flash} setError={setError}
                                 onChange={() => { setStaff((n) => n + 1); load(); }} />}
    {toApprove.length > 0 && (
      <section className="panel">
        <div className="panel-head"><h3>Item requests for your approval</h3><span className="muted">{toApprove.length} waiting · then the in-charge decides</span></div>
        <div className="leave-cards">
          {toApprove.map((r) => (
            <div key={r.id} className="leave-card">
              <div className="who"><Avatar label={r.name} /><span>{r.name}<small>asked {fmtStamp(r.createdAt)}</small></span></div>
              <div className="leave-what"><b>{what(r)}</b><span className="muted">{r.warehouse}</span></div>
              {r.reason && <p title={r.reason}>{r.reason}</p>}
              <div className="leave-act">
                <button className="btn danger small" onClick={() => setDeciding({ mode: 'manager-reject', request: r })}>Decline</button>
                <button className="btn primary small" onClick={() => setDeciding({ mode: 'manager-approve', request: r })}><Icon name="approve" size={15} />Approve</button>
              </div>
            </div>
          ))}
        </div>
      </section>
    )}
    <EmployeeInventory key={staff} me={me} onChange={load} />
    {stock && !stock.incharge && (<> {/* an in-charge has these on the desk */}
      <ItemsPanel items={stock.items} warehouses={stock.warehouses} onHistory={setViewing} />
      <SalesPanel sales={stock.sales} />
    </>)}
    <section className="panel">
      <div className="panel-head"><h3>{isDirector ? 'All item requests' : 'Team item requests'}</h3>
        <span className="muted">{isDirector ? 'everyone' : 'your reportees'} · read only{history ? ` · ${delivered} received` : ''}</span></div>
      {!history ? <p className="muted">Loading…</p>
        : <RequestTable requests={history} empty={isDirector ? 'Nobody has asked for an item yet.' : 'Your reportees haven’t asked for any items yet.'} />}
    </section>
    <HoldingsPanel holdings={holdings} isDirector={isDirector} />
    {deciding && <DecideDialog me={me} mode={deciding.mode} request={deciding.request} onClose={() => setDeciding(null)}
                               onDone={(m) => { setDeciding(null); flash(m); setStaff((n) => n + 1); load(); }} />}
    {viewing && <HistoryDialog me={me} item={viewing} onClose={() => setViewing(null)} />}
  </>);
}
