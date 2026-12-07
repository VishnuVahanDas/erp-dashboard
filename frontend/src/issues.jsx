/* Issues/Complaints: register, track status, resolve. */

import { useCallback, useEffect, useState } from 'react';
import { Empty, Modal, Toasts, call, usePeople } from './ui.jsx';

const STATUS_PILL = { hold: 'idle', on: 'warn', resolved: 'live' };
const STATUS_LABEL = { hold: 'On Hold', on: 'In Progress', resolved: 'Resolved' };

function IssueList({ issues, me, onSelect, onStatusChange, onRefresh }) {
  if (!issues?.length) return <Empty title="No issues" />;

  return (
    <div className="list">
      {issues.map(i => (
        <div key={i.id} className="item" onClick={() => onSelect(i)}>
          <div className="header">
            <div className="title">{i.subject}</div>
            <div className={`pill ${STATUS_PILL[i.status] || 'idle'}`}>{STATUS_LABEL[i.status]}</div>
          </div>
          <div className="meta">
            <span>Against: {i.against}</span>
            <span>By: {i.creatorName}</span>
            {i.assignedName && <span>Assigned: {i.assignedName}</span>}
          </div>
        </div>
      ))}
    </div>
  );
}

function IssueDetail({ issue, me, onClose, onStatusChange, onRefresh }) {
  const [newStatus, setNewStatus] = useState(issue.status);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [comments, setComments] = useState([]);

  useEffect(() => {
    call('GET', `/api/issues/${issue.id}`, null, me.token)
      .then(data => setComments(data.comments || []))
      .catch(err => setError(err.message));
  }, [issue.id, me.token]);

  const canUpdate = issue.createdBy === me.id || issue.assignedTo === me.id || me.roles.includes('director');

  const submit = async (e) => {
    e.preventDefault();
    if (newStatus === issue.status && !comment) return;

    setBusy(true);
    setError(null);
    try {
      await call('POST', `/api/issues/${issue.id}/status`, { status: newStatus, comment }, me.token);
      onRefresh();
      onClose();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal title="Issue" onClose={onClose}>
      <div className="detail">
        <h3>{issue.subject}</h3>
        {error && <p className="error">{error}</p>}

        <p><strong>Against:</strong> {issue.against}</p>
        <p><strong>Description:</strong> {issue.description}</p>
        <p><strong>Created by:</strong> {issue.creatorName}</p>
        {issue.assignedName && <p><strong>Assigned to:</strong> {issue.assignedName}</p>}

        {canUpdate && (
          <form onSubmit={submit}>
            <select value={newStatus} onChange={e => setNewStatus(e.target.value)}>
              <option value="hold">On Hold</option>
              <option value="on">In Progress</option>
              <option value="resolved">Resolved</option>
            </select>
            <textarea placeholder="Add a comment..." value={comment} onChange={e => setComment(e.target.value)} />
            <button type="submit" disabled={busy}>{busy ? 'Updating...' : 'Update Status'}</button>
          </form>
        )}

        {comments.length > 0 && (
          <div className="comments">
            <h4>History</h4>
            {comments.map(c => (
              <div key={c.id} className="comment">
                <div className="meta">{c.changerName} • {new Date(c.changedAt).toLocaleString()}</div>
                <p>{c.oldStatus} → {c.newStatus}</p>
                {c.comment && <p className="text">{c.comment}</p>}
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}

function CreateIssueDialog({ me, onClose, onDone, accountList = [] }) {
  const [subject, setSubject] = useState('');
  const [against, setAgainst] = useState('');
  const [description, setDescription] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    if (!subject || !against) {
      setError('Subject and Against are required');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      await call('POST', '/api/issues', {
        subject,
        against,
        description,
        assignedTo: assignedTo ? Number(assignedTo) : null
      }, me.token);
      onDone('Issue registered');
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal title="Register issue" onClose={onClose}>
      <form onSubmit={submit} className="form">
        <h3>Register Issue</h3>
        {error && <p className="error">{error}</p>}

        <input type="text" placeholder="Subject" value={subject} onChange={e => setSubject(e.target.value)} required />
        <input type="text" placeholder="Against (person/department)" value={against} onChange={e => setAgainst(e.target.value)} required />
        <textarea placeholder="Description" value={description} onChange={e => setDescription(e.target.value)} />
        <select value={assignedTo} onChange={e => setAssignedTo(e.target.value)}>
          <option value="">Assign to (optional)</option>
          {accountList.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>

        <button type="submit" disabled={busy}>{busy ? 'Creating...' : 'Register'}</button>
      </form>
    </Modal>
  );
}

export function Issues({ me, onLoaded }) {
  const [list, setList] = useState([]);
  const [selected, setSelected] = useState(null);
  const [openCreate, setOpenCreate] = useState(false);
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);
  const people = usePeople(me.token);

  const load = useCallback(async () => {
    try {
      const data = await call('GET', '/api/issues', null, me.token);
      setList(data.issues || []);
      onLoaded?.(data.issues || []);
    } catch (err) {
      setError(err.message);
    }
  }, [me.token, onLoaded]);

  useEffect(() => { load(); }, [load]);

  return (
    <>
      <Toasts notice={notice} error={error} onClose={() => setError(null)} />

      <div className="toolbar">
        <button onClick={() => setOpenCreate(true)} className="primary">+ Register Issue</button>
      </div>

      {openCreate && (
        <CreateIssueDialog me={me} accountList={people} onClose={() => setOpenCreate(false)}
                           onDone={msg => { setNotice(msg); setOpenCreate(false); load(); }} />
      )}

      {selected && (
        <IssueDetail issue={selected} me={me} onClose={() => setSelected(null)} onRefresh={load} />
      )}

      <IssueList issues={list} me={me} onSelect={setSelected} onRefresh={load} />
    </>
  );
}
