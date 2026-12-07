// Org chart: everyone can browse the whole organisation, one person at a time.
// The chart is centred on a "focus" person (you, at first): their manager chain up to the
// directors above, their peers beside them (everyone under the same managers), and their team
// below. Click any card to centre on that person; the ▾ button under a card opens or closes
// that person's team in place. There is deliberately no "expand all". A level with more than
// GROUP_AT people wraps into rows inside one box instead of a long row that scrolls sideways.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Avatar, Empty, Icon, Toasts, call } from './ui.jsx';

const ROLE_TAG = { director: 'Director', manager: 'Manager' };
const GROUP_AT = 4; // more people than this on one level: wrap them into a box of rows

/** Lookup tables over the flat list from GET /api/org-chart. */
function buildIndex(people) {
  const byId = new Map(people.map((p) => [p.id, p]));
  const name = (id) => byId.get(id)?.name || '';
  // manager id -> (report id -> projects); one person can report on several projects
  const reports = new Map();
  for (const p of people) {
    for (const l of p.managers) {
      if (!byId.has(l.managerId)) continue;
      if (!reports.has(l.managerId)) reports.set(l.managerId, new Map());
      const team = reports.get(l.managerId);
      if (!team.has(p.id)) team.set(p.id, []);
      if (l.project) team.get(p.id).push(l.project);
    }
  }
  const byName = (a, b) => name(a).localeCompare(name(b), undefined, { numeric: true, sensitivity: 'base' });
  const teamOf = (id) => [...(reports.get(id)?.keys() || [])].sort(byName);
  const projectsUnder = (managerIds, id) => {
    const out = new Set();
    for (const m of managerIds) for (const pr of reports.get(m)?.get(id) || []) out.add(pr);
    return [...out];
  };
  const isDirector = (id) => byId.get(id)?.roles.includes('director');
  const directors = people.filter((p) => p.roles.includes('director')).map((p) => p.id).sort(byName);
  const unassigned = people.filter((p) => !p.roles.includes('director') && p.managers.length === 0);
  return { byId, teamOf, projectsUnder, isDirector, directors, unassigned, byName };
}

/**
 * Managers above a person, level by level, nearest last. A manager reachable at two depths is
 * shown once, at the nearest one; cycles in the data are cut.
 */
function chainAbove(idx, id) {
  const levels = [];
  const seen = new Set([id]);
  let frontier = [id];
  for (;;) {
    const next = [];
    for (const pid of frontier) {
      for (const l of idx.byId.get(pid)?.managers || []) {
        if (seen.has(l.managerId) || !idx.byId.has(l.managerId)) continue;
        seen.add(l.managerId);
        next.push(l.managerId);
      }
    }
    if (!next.length) return levels;
    next.sort(idx.byName);
    levels.unshift(next);
    frontier = next;
  }
}

function OrgCard({ idx, id, me, focus, projects, onFocus }) {
  const p = idx.byId.get(id);
  const size = idx.teamOf(id).length;
  const tag = p.roles.find((r) => ROLE_TAG[r]);
  // A director who isn't also an employee has no employee ID by design: leave the empty labels out.
  const staff = p.roles.includes('employee') || !p.roles.includes('director');
  return (
    <button type="button" className={`org-card ${id === focus ? 'focus' : ''} ${id === me.id ? 'me' : ''}`}
            onClick={() => onFocus(id)} title={id === focus ? undefined : `Centre the chart on ${p.name}`}>
      <Avatar label={p.name} accountId={id} />
      <span className="org-card-body">
        <b>{p.name}{id === me.id && <em> (you)</em>}</b>
        {(p.designation || staff) && <span className={p.designation ? '' : 'dim'}>{p.designation || 'No designation'}</span>}
        {(p.employeeCode || staff) && <small>{p.employeeCode ? `ID ${p.employeeCode}` : 'No employee ID'}</small>}
        {size > 0 && <small>{size} report{size === 1 ? '' : 's'}</small>}
        {(tag || projects?.length > 0) && (
          <span className="org-tags">
            {tag && <i className={`org-role ${tag}`}>{ROLE_TAG[tag]}</i>}
            {projects?.map((pr) => <i key={pr} className="org-project">{pr}</i>)}
          </span>
        )}
      </span>
    </button>
  );
}

/** Columns for a box of n people: balanced rows, at most GROUP_AT wide (5 -> 3+2, 7 -> 4+3). */
const groupColumns = (n) => Math.min(GROUP_AT, Math.ceil(n / Math.ceil(n / GROUP_AT)));

/**
 * People on one level wrapped into rows inside a box. There is no room to open a team inside the
 * box, so a member's "Team" button centres the chart on them instead.
 */
function Group({ idx, ids, path, managerIds, ctx, root = false }) {
  return (
    <div className={`org-group ${root ? 'root' : ''}`} style={{ '--cols': groupColumns(ids.length) }}>
      {ids.map((id) => {
        const size = idx.teamOf(id).length;
        return (
          <div className="org-cell" key={id} data-key={[...path, id].join('/')}>
            <OrgCard idx={idx} id={id} me={ctx.me} focus={ctx.focus} projects={idx.projectsUnder(managerIds, id)} onFocus={ctx.onFocus} />
            {size > 0 && id !== ctx.focus && (
              <button type="button" className="org-toggle" onClick={() => ctx.onFocus(id)}
                      title={`Centre the chart on ${idx.byId.get(id).name} to see their team`}>
                <span className="chev">▾</span>Team · {size}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Someone's team below their card: a branching tree when small, a wrapped box when large. */
function Team({ idx, id, path, ctx, standalone = false }) {
  const team = idx.teamOf(id).filter((r) => !path.includes(r) && r !== id); // cut cycles
  if (!team.length) return null;
  if (team.length > GROUP_AT) return <Group idx={idx} ids={team} path={[...path, id]} managerIds={[id]} ctx={ctx} />;
  return (<>
    {standalone && <i className="org-link" />}
    <ul className={standalone ? 'org-tree' : undefined}>
      {team.map((r) => (
        <TreeNode key={r} idx={idx} id={r} path={[...path, id]} projects={idx.projectsUnder([id], r)} ctx={ctx} />
      ))}
    </ul>
  </>);
}

/** One person in the tree: the card, its ▾ toggle and (when open) their team below. */
function TreeNode({ idx, id, path, projects, ctx }) {
  const key = [...path, id].join('/');
  const team = idx.teamOf(id).filter((r) => !path.includes(r) && r !== id); // cut cycles
  const open = ctx.expanded.has(key);
  return (
    <li data-key={key}>
      <OrgCard idx={idx} id={id} me={ctx.me} focus={ctx.focus} projects={projects} onFocus={ctx.onFocus} />
      {team.length > 0 && (
        <button type="button" className={`org-toggle ${open ? 'open' : ''}`} aria-expanded={open}
                onClick={() => ctx.toggle(key)}
                title={open ? 'Hide this team' : `Show ${idx.byId.get(id).name}'s team`}>
          <span className="chev">▾</span>{open ? 'Hide team' : `Team · ${team.length}`}
        </button>
      )}
      {open && <Team idx={idx} id={id} path={path} ctx={ctx} />}
    </li>
  );
}

function Search({ people, onPick }) {
  const [q, setQ] = useState('');
  const term = q.trim().toLowerCase();
  const hits = term
    ? people.filter((p) => `${p.name} ${p.employeeCode} ${p.designation}`.toLowerCase().includes(term)).slice(0, 8)
    : [];
  const pick = (id) => { onPick(id); setQ(''); };
  return (
    <div className="org-search">
      <label className="search">
        <Icon name="search" />
        <input placeholder="Find a person by name, employee ID or designation…" value={q}
               onChange={(e) => setQ(e.target.value)}
               onKeyDown={(e) => { if (e.key === 'Enter' && hits[0]) pick(hits[0].id); if (e.key === 'Escape') setQ(''); }} />
      </label>
      {term && (
        <ul className="org-hits" role="listbox">
          {hits.length === 0 && <li className="dim">No one matches “{q}”.</li>}
          {hits.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => pick(p.id)}>
                <Avatar label={p.name} accountId={p.id} />
                <span><b>{p.name}</b><small>{[p.designation, p.employeeCode && `ID ${p.employeeCode}`].filter(Boolean).join(' · ') || '—'}</small></span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function OrgChart({ me, isDirector }) {
  const [people, setPeople] = useState(null);
  const [error, setError] = useState(null);
  const [focus, setFocus] = useState(me.id);
  const [expanded, setExpanded] = useState(() => new Set([String(me.id)])); // path keys of open teams
  const chartRef = useRef(null);
  const [centreOn, setCentreOn] = useState(null); // path key of the team just opened

  useEffect(() => {
    call('GET', '/api/org-chart', null, me.token)
      .then((d) => setPeople(d.people || []))
      .catch((e) => setError(e.message));
  }, [me.token]);

  const idx = useMemo(() => buildIndex(people || []), [people]);

  // centring on someone opens their own team and folds everything else
  const onFocus = (id) => {
    setFocus(id);
    setCentreOn(null);
    setExpanded(new Set([String(id)]));
  };
  // a wide team pushes cards out of view sideways: bring the focus, or the team just opened, to the middle
  useEffect(() => {
    const root = chartRef.current;
    const card = centreOn
      ? root?.querySelector(`[data-key="${centreOn}"] > .org-card`)
      : root?.querySelector('.org-card.focus');
    card?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }, [focus, people, centreOn, expanded]);

  const toggle = (key) => {
    setCentreOn(key);
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key); else n.add(key);
      return n;
    });
  };

  if (error) return <Toasts error={error} onClose={() => setError(null)} />;
  if (!people) return <section className="panel"><Empty title="Loading the organisation…" /></section>;
  if (!people.length) return <section className="panel"><Empty title="No one here yet" /></section>;

  // you may not be on the chart (e.g. just disabled): start at the top instead
  const f = idx.byId.has(focus) ? focus : idx.directors[0] ?? people[0].id;
  const person = idx.byId.get(f);
  const levels = chainAbove(idx, f);
  const managers = levels.pop() || []; // the focus person's own managers, drawn as the tree's top
  const ownManagers = person.managers.map((l) => l.managerId);

  // peers: everyone under the same managers; directors sit side by side at the top
  const siblings = ownManagers.length
    ? [...new Set(ownManagers.flatMap((m) => idx.teamOf(m)))].sort(idx.byName)
    : idx.isDirector(f) ? idx.directors : [f];
  // many peers: wrap them into a box, and hang the focus person's own team below it
  const grouped = siblings.length > GROUP_AT;
  const focusTeam = idx.teamOf(f).length;

  const ctx = { me, focus: f, expanded, toggle, onFocus };
  const peerCount = siblings.length - 1;

  return (<>
    <section className="panel org-panel">
      <div className="toolbar">
        <Search people={people} onPick={onFocus} />
        <div className="push org-actions">
          {f !== me.id && idx.byId.has(me.id) && (
            <button className="btn ghost small" onClick={() => onFocus(me.id)}><Icon name="user" size={15} />Back to me</button>
          )}
          {idx.directors.length > 0 && !idx.isDirector(f) && (
            <button className="btn ghost small" onClick={() => onFocus(idx.directors[0])}><Icon name="star" size={15} />Top of the organisation</button>
          )}
        </div>
      </div>
      <p className="muted org-caption">
        {f === me.id ? 'Your place in the organisation' : <>Showing <b>{person.name}</b>{person.designation ? `, ${person.designation}` : ''}</>}
        {' · '}{ownManagers.length ? `${managers.length} manager${managers.length === 1 ? '' : 's'} above` : idx.isDirector(f) ? 'top level' : 'no reporting manager'}
        {' · '}{peerCount} peer{peerCount === 1 ? '' : 's'} · click a card to centre on that person
      </p>

      <div className="org-chart" ref={chartRef}>
        <div className="org-canvas">
        {levels.map((level, i) => (
          <div className="org-level" key={i}>
            {level.map((id) => <OrgCard key={id} idx={idx} id={id} me={me} focus={f} onFocus={onFocus} />)}
          </div>
        ))}
        {managers.length > 0 && (
          <div className="org-level">
            {managers.map((id) => <OrgCard key={id} idx={idx} id={id} me={me} focus={f} onFocus={onFocus} />)}
          </div>
        )}
        {grouped ? (<>
          <Group idx={idx} ids={siblings} path={[]} managerIds={ownManagers} ctx={ctx} root={!managers.length} />
          {focusTeam > 0 && (
            <div className="org-team-of">
              <i className="org-link" />
              <span className="org-team-label">{f === me.id ? 'Your team' : `${person.name}'s team`} · {focusTeam}</span>
              <Team idx={idx} id={f} path={[]} ctx={ctx} standalone />
            </div>
          )}
        </>) : (
          <ul className={`org-tree ${managers.length ? '' : 'root'}`}>
            {siblings.map((id) => (
              <TreeNode key={id} idx={idx} id={id} path={[]} ctx={ctx}
                        projects={idx.projectsUnder(ownManagers, id)} />
            ))}
          </ul>
        )}
        </div>
      </div>
    </section>

    {isDirector && idx.unassigned.length > 0 && (
      <section className="panel">
        <div className="panel-head">
          <h3>No reporting manager</h3>
          <span className="muted">{idx.unassigned.length} active {idx.unassigned.length === 1 ? 'person is' : 'people are'} not on the tree · set one in People</span>
        </div>
        <div className="org-unassigned">
          {idx.unassigned.map((p) => <OrgCard key={p.id} idx={idx} id={p.id} me={me} focus={f} onFocus={onFocus} />)}
        </div>
      </section>
    )}
  </>);
}
