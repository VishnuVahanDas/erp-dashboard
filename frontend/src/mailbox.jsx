/*
 * Mailbox — messages between people in the company. Recipients are picked by name (nobody types an
 * email address) as To, Cc or Bcc. Bcc stays hidden: only the sender sees the whole Bcc list, and a
 * Bcc recipient sees just themselves there. Inbox / Sent list conversations, newest first; opening
 * one marks it read and offers Reply / Reply all (never to Bcc). Same tab on every dashboard.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Avatar, Empty, Icon, Modal, Toasts, call, usePeople } from './ui.jsx';

const SUBJECT_MAX = 200;   // MailService.SUBJECT_MAX
const BODY_MAX = 10000;    // MailService.BODY_MAX

const sameDay = (a, b) => a.toDateString() === b.toDateString();
const fmtWhen = (ms) => {
  const d = new Date(ms), now = new Date();
  if (sameDay(d, now)) return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
};
const fmtFull = (ms) => new Date(ms).toLocaleString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const replySubject = (s) => (/^re:/i.test(s.trim()) ? s.trim() : `Re: ${s.trim()}`).slice(0, SUBJECT_MAX);
const nameList = (list, me) => list.map((p) => (p.id === me.id ? 'you' : p.name)).join(', ');

/** A box's messages (newest first) as conversations: the newest message of each, how many, any unread. */
function conversations(messages) {
  const byThread = new Map();
  for (const m of messages) {
    const c = byThread.get(m.threadId);
    if (c) { c.count += 1; c.unread = c.unread || m.unread; }
    else byThread.set(m.threadId, { latest: m, count: 1, unread: m.unread });
  }
  return [...byThread.values()];
}

/** The Mailbox tab. onUnread(n) reports the unread count to the dashboard's badge. */
export function Mailbox({ me, onUnread }) {
  const people = usePeople(me.token);
  const [box, setBox] = useState('inbox');
  const [messages, setMessages] = useState(null);
  const [unread, setUnread] = useState(0);
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState(null);   // a message id: its conversation is shown
  const [draft, setDraft] = useState(null);     // compose: {to, cc, bcc, subject, body, replyTo, note}
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);
  const report = useRef(onUnread);
  report.current = onUnread;

  const load = useCallback(async () => {
    try {
      const d = await call('GET', `/api/mail?box=${box}`, null, me.token);
      setMessages(d.messages || []);
      setUnread(d.unread || 0);
      report.current?.(d.unread || 0);
    } catch (e) { setError(e.message); }
  }, [box, me.token]);
  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load]);

  const switchBox = (b) => { if (b !== box) { setMessages(null); setBox(b); } };
  const rows = conversations(messages || []);
  const needle = q.trim().toLowerCase();
  const shown = rows.filter(({ latest: m }) => !needle ||
    `${m.senderName} ${m.to.map((p) => p.name).join(' ')} ${m.cc.map((p) => p.name).join(' ')} ${m.subject} ${m.body}`
      .toLowerCase().includes(needle));

  return (
    <>
      <Toasts notice={notice} error={error} onClose={() => setError(null)} />
      {draft && (
        <ComposeDialog me={me} people={people} draft={draft} onClose={() => setDraft(null)}
                       onSent={(sent, reply) => {
                         setDraft(null); setNotice(reply ? 'Reply sent' : 'Message sent'); load();
                         if (reply) setOpenId(sent.id);
                       }} />
      )}
      {openId && !draft && (
        <ConversationDialog me={me} id={openId} onClose={() => { setOpenId(null); load(); }} onRead={load}
                            onReply={(d) => { setOpenId(null); setDraft(d); }} />
      )}

      <section className="panel">
        <div className="toolbar">
          <div className="role-picks mail-boxes">
            {[['inbox', `Inbox${unread ? ` (${unread} new)` : ''}`], ['sent', 'Sent']].map(([k, label]) => (
              <button key={k} className={`role-pick ${box === k ? 'on' : ''}`} onClick={() => switchBox(k)}>{label}</button>
            ))}
          </div>
          <label className="search"><Icon name="search" />
            <input placeholder="Search people, subject or text…" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <span className="muted push">{shown.length} conversation(s)</span>
          <button className="btn primary" onClick={() => setDraft({})}><Icon name="plus" size={15} />New message</button>
        </div>

        {messages === null ? <p className="muted">Loading…</p>
          : !shown.length ? (
            rows.length ? <Empty title="No matches" hint="Try another name or word." />
              : box === 'inbox'
                ? <Empty title="No messages yet" hint="Messages sent to you, as To, Cc or Bcc, show up here." />
                : <Empty title="Nothing sent yet" hint="Use New message to write to anyone in the company, by name." />
          ) : (
            <ul className="mail-list">
              {shown.map((c) => <MailRow key={c.latest.threadId} c={c} me={me} box={box} onOpen={() => setOpenId(c.latest.id)} />)}
            </ul>
          )}
      </section>
    </>
  );
}

function MailRow({ c, me, box, onOpen }) {
  const m = c.latest;
  const mine = m.senderId === me.id;
  // inbox: who wrote; sent: who it went to
  const who = box === 'sent' || mine ? `To ${nameList(m.to, me)}` : m.senderName;
  const face = box === 'sent' || mine ? m.to[0] : { id: m.senderId, name: m.senderName };
  return (
    <li>
      <button className={`mail-row ${c.unread ? 'unread' : ''}`} onClick={onOpen}>
        <Avatar label={face?.name} accountId={face?.id} />
        <div className="mail-row-main">
          <div className="mail-row-top">
            <b className="mail-who">{who}</b>
            {c.count > 1 && <span className="count">{c.count}</span>}
            {m.kind && m.kind !== 'to' && <span className="mail-kind">{m.kind}</span>}
            <span className="mail-when">{fmtWhen(m.sentAt)}</span>
          </div>
          <div className="mail-subject">{c.unread && <i className="mail-dot" />}{m.subject}</div>
          <div className="mail-snippet">{m.body}</div>
        </div>
      </button>
    </li>
  );
}

/** One conversation: every message of it you sent or received, oldest first. */
function ConversationDialog({ me, id, onClose, onRead, onReply }) {
  const [conv, setConv] = useState(null);
  const [error, setError] = useState(null);
  const read = useRef(onRead);
  read.current = onRead;

  useEffect(() => {
    let live = true;
    call('GET', `/api/mail/${id}`, null, me.token)
      .then((c) => {
        if (!live) return;
        setConv(c);
        if (c.messages.some((m) => m.unread))
          call('POST', `/api/mail/${id}/read`, null, me.token).then(() => read.current?.()).catch(() => {});
      })
      .catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [id, me.token]);

  const reply = (m, all) => {
    const mine = m.senderId === me.id;
    const others = (list) => list.filter((p) => p.id !== me.id);
    const from = { id: m.senderId, name: m.senderName };
    const to = mine ? m.to : all ? [from, ...others(m.to)] : [from];
    onReply({
      to, cc: all ? others(m.cc) : [], bcc: [],
      subject: replySubject(conv.subject), body: '', replyTo: m.id,
      note: all && m.kind === 'bcc' ? 'You got this as Bcc: replying to all shows the others that you received it.' : null,
    });
  };
  // Reply all differs from Reply: you sent it to 2+ people, or others besides you got it in To / Cc
  const hasOthers = (m) => [...m.to, ...m.cc].filter((p) => p.id !== me.id).length > (m.senderId === me.id ? 1 : 0);
  const latest = conv?.messages[conv.messages.length - 1];
  // the main button: Reply all when others got it too, but plain Reply for a Bcc copy (stays hidden)
  const replyAllFirst = latest && hasOthers(latest) && latest.kind !== 'bcc';

  return (
    <Modal title={conv ? conv.subject : 'Conversation'} eyebrow={conv ? `Mailbox · ${conv.messages.length} message(s)` : 'Mailbox'} onClose={onClose}>
      {error && <div className="inline err">{error}</div>}
      {!conv && !error && <p className="muted">Loading…</p>}
      {conv && (
        <div className="mail-thread">
          {conv.messages.map((m) => (
            <article key={m.id} className={`mail-msg ${m.unread ? 'unread' : ''}`}>
              <header>
                <Avatar label={m.senderName} accountId={m.senderId} />
                <div className="mail-msg-who">
                  <b>{m.senderId === me.id ? 'You' : m.senderName}</b>
                  <small className="sub">
                    to {nameList(m.to, me)}
                    {m.cc.length > 0 && <> · cc {nameList(m.cc, me)}</>}
                    {m.bcc.length > 0 && <> · bcc {nameList(m.bcc, me)}</>}
                  </small>
                </div>
                <span className="mail-when" title={fmtFull(m.sentAt)}>{fmtFull(m.sentAt)}</span>
              </header>
              {m.kind === 'bcc' && <div className="mail-note">You got this as Bcc: the others don't see you on it.</div>}
              <p className="mail-body">{m.body}</p>
              <div className="mail-msg-actions">
                <button className="btn ghost small" onClick={() => reply(m, false)}>Reply</button>
                {hasOthers(m) && <button className="btn ghost small" onClick={() => reply(m, true)}>Reply all</button>}
              </div>
            </article>
          ))}
        </div>
      )}
      <div className="modal-actions">
        <button className="btn ghost" onClick={onClose}>Close</button>
        {latest && <button className="btn primary" onClick={() => reply(latest, replyAllFirst)}>
          {replyAllFirst ? 'Reply all' : 'Reply'}
        </button>}
      </div>
    </Modal>
  );
}

function ComposeDialog({ me, people, draft, onClose, onSent }) {
  const [to, setTo] = useState(draft.to || []);
  const [cc, setCc] = useState(draft.cc || []);
  const [bcc, setBcc] = useState(draft.bcc || []);
  const [subject, setSubject] = useState(draft.subject || '');
  const [body, setBody] = useState(draft.body || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const reply = !!draft.replyTo;
  const taken = new Set([...to, ...cc, ...bcc].map((p) => p.id));
  const ready = to.length > 0 && subject.trim() && body.trim();

  const send = async (e) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true); setError(null);
    try {
      const sent = await call('POST', '/api/mail', {
        to: to.map((p) => p.id), cc: cc.map((p) => p.id), bcc: bcc.map((p) => p.id),
        subject: subject.trim(), body, replyTo: draft.replyTo || null,
      }, me.token);
      onSent(sent, reply);
    } catch (err) { setError(err.message); setBusy(false); }
  };

  const picker = (label, hint, value, set, focus) => (
    <PeoplePicker label={label} hint={hint} value={value} onChange={set} people={people} taken={taken} me={me} autoFocus={focus} />
  );
  return (
    <Modal title={reply ? 'Reply' : 'New message'} eyebrow="Mailbox" onClose={onClose}>
      <form className="person-form" onSubmit={send}>
        {draft.note && <div className="mail-note">{draft.note}</div>}
        {picker('To', 'who it is for', to, setTo, !reply)}
        {picker('Cc', 'a copy, everyone sees who got it', cc, setCc, false)}
        {picker('Bcc', 'a hidden copy, nobody else sees who got it', bcc, setBcc, false)}
        <label className="field"><span>Subject</span>
          <input value={subject} maxLength={SUBJECT_MAX} onChange={(e) => setSubject(e.target.value)} placeholder="What it's about" />
        </label>
        <label className="field"><span>Message</span>
          <textarea rows={7} maxLength={BODY_MAX} value={body} onChange={(e) => setBody(e.target.value)}
                    placeholder="Write your message…" autoFocus={reply} />
        </label>
        {error && <div className="inline err">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || !ready}>{busy ? 'Sending…' : 'Send'}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Pick people by name: type, then click a name or press Enter. Backspace on an empty box removes the last. */
export function PeoplePicker({ label, hint, value, onChange, people, taken, me, autoFocus }) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef(null);
  const needle = q.trim().toLowerCase();
  const rank = (name) => {
    const n = name.toLowerCase();
    return n.startsWith(needle) ? 0 : n.split(/\s+/).some((w) => w.startsWith(needle)) ? 1 : n.includes(needle) ? 2 : -1;
  };
  const matches = needle
    ? people.filter((p) => p.id !== me.id && !taken.has(p.id) && rank(p.name) >= 0)
      .sort((a, b) => rank(a.name) - rank(b.name)).slice(0, 8) // stable: alphabetical within a rank
    : [];
  const add = (p) => { onChange([...value, p]); setQ(''); setActive(0); input.current?.focus(); };
  const onKey = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); if (matches[active]) add(matches[active]); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, matches.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === 'Escape' && q) { e.stopPropagation(); setQ(''); }
    else if (e.key === 'Backspace' && !q && value.length) onChange(value.slice(0, -1));
  };

  return (
    <div className="mail-field">
      <div className="mail-label">{label}<small>{hint}</small></div>
      <div className="mail-picker" onClick={() => input.current?.focus()}>
        {value.map((p) => (
          <span key={p.id} className="mail-chip">
            <Avatar label={p.name} accountId={p.id} />{p.name}
            <button type="button" title={`Remove ${p.name}`} aria-label={`Remove ${p.name}`}
                    onClick={(e) => { e.stopPropagation(); onChange(value.filter((x) => x.id !== p.id)); }}>×</button>
          </span>
        ))}
        <input ref={input} value={q} autoFocus={autoFocus} aria-label={`${label}: type a name`}
               placeholder={value.length ? '' : 'Type a name…'}
               onChange={(e) => { setQ(e.target.value); setActive(0); }} onKeyDown={onKey} />
      </div>
      {needle && (
        <ul className="mail-suggest" role="listbox">
          {matches.length ? matches.map((p, i) => (
            <li key={p.id}>
              <button type="button" className={i === active ? 'on' : ''} onMouseEnter={() => setActive(i)} onClick={() => add(p)}>
                <Avatar label={p.name} accountId={p.id} />{p.name}
              </button>
            </li>
          )) : <li className="dim">No one by that name{taken.size ? ' (or already added)' : ''}</li>}
        </ul>
      )}
    </div>
  );
}
