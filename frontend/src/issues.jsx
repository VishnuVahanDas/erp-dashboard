/*
 * Issues / complaints: anyone registers one (against a person or an area) and may assign it.
 * The issuer, the assignee, the issuer's managers and directors move it on hold -> in progress ->
 * resolved, each change kept in the history. Each dashboard shows its part: employee = issues they
 * raised or were assigned; manager = their team's plus the ones assigned to them; director = all.
 */

import { useCallback, useEffect, useState } from 'react';
import { Avatar, Empty, Icon, Modal, Toasts, call, usePeople } from './ui.jsx';

const STATUS_PILL = { hold: 'idle', on: 'warn', resolved: 'live' };
const STATUS_LABEL = { hold: 'On hold', on: 'In progress', resolved: 'Resolved' };
const fmtStamp = (ms) => ms ? new Date(ms).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';

function IssueTable({ rows, onOpen, empty }) {
  if (!rows.length) return <Empty title={empty} hint="Issues show up here once they're registered." />;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr><th>Issue</th><th>Raised by</th><th>Assigned to</th><th>Status</th><th>Updated</th><th /></tr>
        </thead>
        <tbody>
          {rows.map((i) => (
            <tr key={i.id}>
              <td><b>{i.subject}</b><small className="sub reason" title={i.description || ''}>against {i.against}</small></td>
              <td><div className="who"><Avatar label={i.creatorName} accountId={i.createdBy} /><span>{i.creatorName}</span></div></td>
              <td>{i.assignedName || <span className="dim">unassigned</span>}</td>
              <td><span className={`pill ${STATUS_PILL[i.status] || 'idle'}`}>{STATUS_LABEL[i.status] || i.status}</span></td>
              <td className="mono dim">{fmtStamp(i.updatedAt)}</td>
              <td className="row-act"><button className="btn ghost small" onClick={() => onOpen(i)}>Open</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** scope: the dashboard being viewed (employee | manager | director). */
export function Issues({ me, scope = 'employee' }) {
  const people = usePeople(me.token);
  const [list, setList] = useState([]);
  const [selected, setSelected] = useState(null);
  const [openCreate, setOpenCreate] = useState(false);
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');

  const load = useCallback(async () => {
    try { setList((await call('GET', `/api/issues?as=${scope}`, null, me.token)).issues || []); }
    catch (err) { setError(err.message); }
  }, [me.token, scope]);
  useEffect(() => { load(); }, [load]);

  const ops = scope !== 'employee';
  const open = list.filter((i) => i.status !== 'resolved');
  // a manager / director works through every open issue in view; an employee through the ones assigned to them
  const attention = ops ? open : open.filter((i) => i.assignedTo === me.id);
  const canRegister = !ops || !me.roles.includes('employee');
  const shown = list.filter((i) => (!status || i.status === status) &&
    (!q || `${i.subject} ${i.against} ${i.creatorName} ${i.assignedName || ''}`.toLowerCase().includes(q.toLowerCase())));

  return (
    <>
      <Toasts notice={notice} error={error} onClose={() => setError(null)} />
      {openCreate && (
        <CreateIssueDialog me={me} people={people} onClose={() => setOpenCreate(false)}
                           onDone={(msg) => { setNotice(msg); setOpenCreate(false); load(); }} />
      )}
      {selected && (
        <IssueDetailDialog issue={selected} me={me} people={people} onClose={() => setSelected(null)}
                           onUpdate={() => { setNotice('Issue updated'); setSelected(null); load(); }} />
      )}

      {(ops || attention.length > 0) && (
        <section className="panel">
          <div className="panel-head">
            <h3>{ops ? 'Open issues' : 'Assigned to you'}</h3>
            <span className="muted">{attention.length} open</span>
          </div>
          <IssueTable rows={attention} onOpen={setSelected}
                      empty={ops ? `No open issues ${scope === 'director' ? 'anywhere' : 'in your team'}` : 'Nothing assigned to you'} />
        </section>
      )}

      <section className="panel">
        <div className="toolbar">
          <label className="search"><Icon name="search" /><input placeholder="Search subject, person or area…" value={q} onChange={(e) => setQ(e.target.value)} /></label>
          <select className="date" value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 'auto' }}>
            <option value="">All statuses</option>
            {Object.keys(STATUS_LABEL).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </select>
          <span className="muted push">{shown.length} issue(s)</span>
          {canRegister && <button className="btn primary" onClick={() => setOpenCreate(true)}><Icon name="plus" size={15} />Register issue</button>}
        </div>
        <IssueTable rows={shown} onOpen={setSelected}
                    empty={list.length ? 'No matches' : ops ? 'No issues registered yet' : 'You have no issues yet'} />
      </section>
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
              {people?.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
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
