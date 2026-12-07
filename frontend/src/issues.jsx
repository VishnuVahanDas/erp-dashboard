/* Issues/Complaints: register, track status, resolve. */

import { useCallback, useEffect, useState } from 'react';
import { Empty, Icon, Modal, Toasts, call, usePeople } from './ui.jsx';

const STATUS_PILL = { hold: 'idle', on: 'warn', resolved: 'live' };
const STATUS_LABEL = { hold: 'On Hold', on: 'In Progress', resolved: 'Resolved' };

function IssueRow({ i, me, onSelect }) {
  return (
    <div className="list-item" onClick={() => onSelect(i)}>
      <div className="item-head">
        <span className="item-title"><b>{i.subject}</b></span>
        <span className={`pill ${STATUS_PILL[i.status]}`}>{STATUS_LABEL[i.status]}</span>
      </div>
      <div className="item-meta">
        <span>Against: {i.against}</span>
        <span>Filed by: {i.creatorName}</span>
        {i.assignedName && <span className="sub">Assigned to: {i.assignedName}</span>}
      </div>
    </div>
  );
}

export function Issues({ me }) {
  const people = usePeople(me.token);
  const [list, setList] = useState([]);
  const [selected, setSelected] = useState(null);
  const [openCreate, setOpenCreate] = useState(false);
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    try {
      const data = await call('GET', '/api/issues', null, me.token);
      setList(data.issues || []);
    } catch (err) {
      setError(err.message);
    }
  }, [me.token]);

  useEffect(() => { load(); }, [load]);

  const canEdit = selected && (
    selected.createdBy === me.id ||
    selected.assignedTo === me.id ||
    me.roles.includes('director')
  );

  return (
    <>
      {notice && <Toasts items={[{ text: notice }]} />}
      {error && <Toasts items={[{ text: error, style: 'bad' }]} />}

      {openCreate && (
        <CreateIssueDialog me={me} people={people} onClose={() => setOpenCreate(false)}
                           onDone={msg => { setNotice(msg); setOpenCreate(false); load(); }} />
      )}

      {selected && canEdit && (
        <IssueDetailDialog issue={selected} me={me} people={people} onClose={() => setSelected(null)}
                           onUpdate={() => { load(); setSelected(null); }} />
      )}

      <div className="toolbar">
        <button onClick={() => setOpenCreate(true)} className="btn primary"><Icon name="plus" size={15} /> Register Issue</button>
      </div>

      {!list?.length ? (
        <section className="panel"><Empty title="No issues registered" hint="Register your first issue above." /></section>
      ) : (
        <div className="list">
          {list.map(i => <IssueRow key={i.id} i={i} me={me} onSelect={setSelected} />)}
        </div>
      )}
    </>
  );
}

function CreateIssueDialog({ me, people, onClose, onDone }) {
  const [subject, setSubject] = useState('');
  const [againstType, setAgainstType] = useState('person');
  const [againstPerson, setAgainstPerson] = useState('');
  const [againstDept, setAgainstDept] = useState('');
  const [description, setDescription] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const against = againstType === 'person' ? againstPerson : againstDept;

  const submit = async (e) => {
    e.preventDefault();
    if (!subject || !against) {
      setError('Subject and Against field are required');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const person = people.find(p => String(p.id) === againstPerson);
      const againstLabel = againstType === 'person' ? person?.name : against;

      await call('POST', '/api/issues', {
        subject,
        against: againstLabel,
        description,
        assignedTo: assignedTo ? Number(assignedTo) : null
      }, me.token);
      onDone('Issue registered successfully');
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal title="Register Issue" eyebrow="Issues" onClose={onClose}>
      <form className="person-form" onSubmit={submit}>
        <label className="field"><span>Subject</span>
          <input type="text" placeholder="Issue title" value={subject} onChange={e => setSubject(e.target.value)} required autoFocus />
        </label>

        <label className="field"><span>Against</span>
          <select value={againstType} onChange={e => setAgainstType(e.target.value)}>
            <option value="person">Person</option>
            <option value="department">Department</option>
          </select>
        </label>

        {againstType === 'person' ? (
          <label className="field"><span>Select Person</span>
            <select value={againstPerson} onChange={e => setAgainstPerson(e.target.value)} required>
              <option value="">Choose person…</option>
              {people?.map(p => <option key={p.id} value={p.id}>{p.name} ({p.email})</option>)}
            </select>
          </label>
        ) : (
          <label className="field"><span>Department / Area</span>
            <input type="text" placeholder="e.g., IT, HR, Inventory" value={againstDept} onChange={e => setAgainstDept(e.target.value)} required />
          </label>
        )}

        <label className="field"><span>Description</span>
          <textarea rows={3} maxLength={1000} placeholder="Describe the issue in detail…" value={description} onChange={e => setDescription(e.target.value)} />
        </label>

        <label className="field"><span>Assign to (optional)</span>
          <select value={assignedTo} onChange={e => setAssignedTo(e.target.value)}>
            <option value="">Unassigned</option>
            {people?.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>

        {error && <div className="inline err">{error}</div>}

        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || !subject || !against}>{busy ? 'Registering…' : 'Register'}</button>
        </div>
      </form>
    </Modal>
  );
}

function IssueDetailDialog({ issue, me, people, onClose, onUpdate }) {
  const [newStatus, setNewStatus] = useState(issue.status);
  const [comment, setComment] = useState('');
  const [comments, setComments] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    call('GET', `/api/issues/${issue.id}`, null, me.token)
      .then(data => setComments(data.comments || []))
      .catch(() => {});
  }, [issue.id, me.token]);

  const submit = async (e) => {
    e.preventDefault();
    if (newStatus === issue.status && !comment.trim()) return;

    setBusy(true);
    setError(null);
    try {
      await call('POST', `/api/issues/${issue.id}/status`, { status: newStatus, comment }, me.token);
      onUpdate();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal title={issue.subject} eyebrow="Issue Details" onClose={onClose}>
      <form className="person-form" onSubmit={submit}>
        <div className="item-detail">
          <div className="detail-head">
            <span className={`pill ${STATUS_PILL[issue.status]}`}>{STATUS_LABEL[issue.status]}</span>
          </div>
          <div className="detail-meta">
            <p><b>Against:</b> {issue.against}</p>
            <p><b>Created by:</b> {issue.creatorName}</p>
            {issue.assignedName && <p><b>Assigned to:</b> {issue.assignedName}</p>}
            {issue.description && <p><b>Description:</b> {issue.description}</p>}
          </div>
        </div>

        <label className="field"><span>Status</span>
          <select value={newStatus} onChange={e => setNewStatus(e.target.value)}>
            <option value="hold">On Hold</option>
            <option value="on">In Progress</option>
            <option value="resolved">Resolved</option>
          </select>
        </label>

        <label className="field"><span>Add Comment (optional)</span>
          <textarea rows={2} maxLength={500} placeholder="Add a note about status change…" value={comment} onChange={e => setComment(e.target.value)} />
        </label>

        {comments.length > 0 && (
          <div className="comments">
            <h4>History</h4>
            {comments.map(c => (
              <div key={c.id} className="comment-item">
                <div className="comment-header">
                  <span><b>{c.changerName}</b></span>
                  <span className="dim">{new Date(c.changedAt).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                </div>
                <p className="comment-change">{c.oldStatus || 'Created'} → {c.newStatus}</p>
                {c.comment && <p className="comment-text">"{c.comment}"</p>}
              </div>
            ))}
          </div>
        )}

        {error && <div className="inline err">{error}</div>}

        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Close</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Updating…' : 'Update'}</button>
        </div>
      </form>
    </Modal>
  );
}
