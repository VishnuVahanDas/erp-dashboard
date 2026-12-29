# Vyom ERP — Web Dashboard

Attendance portal: Java REST API (`backend/`) + React UI (`frontend/`), backed
by PostgreSQL. Punches are written into the same database by the Windows sync
agent (the **sdk** repo); this project never talks to the device.

```
frontend (React, nginx) ──/api──> backend (Java :8080) ──> PostgreSQL <── sync agent (Windows)
```

```
web-dashboard/
├── docker-compose.yml   db + backend + web (dev and VPS)
├── .env.example         copy to .env
├── backend/             Java 25, Spring Boot 4.1, Maven wrapper -> target/vyom-erp.jar
│   ├── src/main/resources/application.properties   settings (env vars, then .env)
│   └── src/main/java/org/ajeet/
│       ├── ErpApplication.java             Spring Boot entry point
│       ├── web/                            CORS, session parameter, role guard, errors -> {"error"}, 404
│       ├── notify/NotificationController.java  the bell: /notifications
│       ├── auth/{Auth,People}Controller.java, AuthService.java, AuthRepository.java  accounts, roles, sessions
│       ├── orgchart/OrgChart{Controller,Service,Repository}.java  the org chart (read-only, everyone)
│       ├── attendance/Attendance{Controller,Service,Repository}.java  punches + device users, read side
│       ├── attendance/PunchFix{Controller,Service,Repository}.java  missed-punch requests and approved fixes
│       ├── onduty/OnDuty{Controller,Service,Repository}.java  on-duty (field work) requests and approvals
│       ├── sync/SyncController.java        Spring controller: /status, device sync
│       ├── sync/SyncRepository.java        "Sync device" queue + agent heartbeat
│       ├── leave/Leave{Controller,Service,Repository}.java  leave requests, approvals, company + personal yearly quotas (LTS)
│       ├── mbo/Mbo{Controller,Service,Repository}.java  weekly MBOs ("Objectives", 6 per manager per week): propose / acknowledge / deny / suggest, expiry
│       ├── payroll/Payroll{Controller,Service,Repository}.java  salaries, holidays, monthly payroll runs, payslips
│       ├── payroll/PayrollRules.java       the pay rules (no database; unit-tested)
│       ├── overtime/Overtime{Controller,Service,Repository}.java  overtime claims and approvals (quarter-day tiers)
│       ├── inventory/Inventory{Controller,Service,Repository}.java  items, stock, item requests, returns, in-charges
│       ├── expense/Expense{Controller,Service,Repository}.java  expense claims, receipts, accountants, receiver
│       ├── mail/Mail{Controller,Service,Repository}.java  the mailbox: messages by name, To / Cc / Bcc
│       └── photo/Photo{Controller,Service,Repository}.java  employee profile photos (150 KB max per person, signed-in only)
├── tools/parity/        API snapshot + diff (see Testing)
└── frontend/            React 19 + Vite 6 (Node 22, see .nvmrc)
```

## Development

Needs **Docker Desktop**, **JDK 25** and **Node 22**. Maven isn't needed — use
the wrapper in `backend/`.

The backend runs on **Spring Boot** (moved from a plain JDK HTTP server on
branch `feat/spring-boot`; the API, the JSON and the database are unchanged).
Settings use the same names as before: process environment first, then `.env`
(read as a properties file, so a value containing a backslash needs it doubled).

Deliberate changes in the move: a request body that is not valid JSON answers
**400** `request body is not valid JSON` (it was a 500 with the parser message);
a query parameter given twice (`?as=a&as=b`) is read as `a,b` (it was the first
value). The UI never sends either. Simultaneous requests are now handled in
parallel, with database locks where a rule needs it (leave quota and overlap,
the weekly MBO limit, the last director, payroll month changes).

```bash
cp .env.example .env              # once
docker compose up -d db           # PostgreSQL on localhost:5433

cd backend && ./mvnw -q spring-boot:run          # API on :8080 (reads ../.env); health: /actuator/health
cd frontend && npm install && npm run dev        # UI on http://localhost:5173 (proxies /api)
```

Or run the whole stack in Docker (same as production):

```bash
docker compose up -d --build      # http://localhost:8088
docker compose logs -f backend
docker compose down               # stop (data kept in the pgdata volume)
docker compose down -v            # stop AND wipe the database
```

To test **Sync device** locally, run the sdk agent on a Windows PC pointed at
your database; without an agent the dashboard shows it as offline.

### Testing

```bash
cd backend && ./mvnw -q test      # unit tests: pay (PayrollRules.compute), leave day counting, overtime bands, mail To/Cc/Bcc
```

**API parity check** (for backend changes that must not change any response):

```bash
cp tools/parity/accounts.example.json tools/parity/accounts.json   # real director / manager / employee logins
node tools/parity/snapshot.mjs old      # against the running stack (baseUrl, default :8088)
# ... switch the backend to the new code ...
node tools/parity/snapshot.mjs new
node tools/parity/diff.mjs old new      # lists every response whose status or JSON changed
```

The snapshot only sends GET requests (plus one login per account). Each account
also asks for the others' data, so permission answers are compared too.
`accounts.json` and `tools/parity/out/` are git-ignored: they hold passwords
and personal data.

## Production (VPS)

Copy (or `git clone`) only this folder to the VPS, then:

```bash
cp .env.example .env   # set strong POSTGRES_PASSWORD and ADMIN_PASSWORD
docker compose up -d --build
```

- **Web access:** `web` listens on `127.0.0.1:8088`. Put a TLS reverse proxy
  (Caddy / nginx + Let's Encrypt) in front of it, or set `WEB_BIND=0.0.0.0`.
- **Sync agent access:** the Windows agent connects straight to PostgreSQL. Set
  `DB_BIND=0.0.0.0` (and `DB_PORT`), then allow that port **only from the
  office's public IP** in the VPS firewall (e.g. `ufw allow from <office-ip> to
  any port 5433`). Never leave it open to everyone.
- Updates: `git pull && docker compose up -d --build`. Data lives in the
  `pgdata` volume.

## Roles & people

There is no self sign-up. Accounts are created inside the portal:

| Role     | Can do |
| -------- | ------ |
| Director | See everyone's attendance; add anyone as director / manager / employee; edit anyone's details (name, email, employee ID, PAN, designation), roles, reporting lines, device link and status; reset passwords; run device sync. All directors have equal access. Directors report to nobody (no reporting manager). |
| Manager  | See attendance of the people who report to them; add **employees** only (must name at least one reporting manager); set a reportee's personal leave quota. |
| Employee | See their own attendance. Every account is an employee, except a director who is only a director (not on the staff): for a director the Employee role can be unticked, which removes their My dashboard and the "No employee ID / No designation" placeholders on the org chart. Removing Director from such a person makes them an employee again. |
| Inventory in-charge | Not a role but a list a director keeps (**Inventory → Manage in-charges**, at the top of the director's Inventory tab; one or several at once); any account can be on it. Keeps the items and stock and approves or declines item requests (never their own). |
| Accountant | Not a role but a list a director keeps (**Expenses → Accountants** on the director dashboard); any account can be on it. Pays approved expense claims or declines them with a reason (never a claim that is theirs or pays them) and may open any claim. |

One person can hold several roles; the sidebar switcher changes the dashboard
(the last choice is remembered per browser). An employee can report to several
managers, each optionally tagged with a project. Directors sit at the top and
have no reporting manager: the API refuses reporting lines for a director, and
saving someone as a director removes any lines they had (lines left from before
this rule, or on the `.env`-seeded director, are dropped at startup). A reporting
manager is optional when a director adds someone; managers must name one.

Directors keep each person's **employee ID** (free text, e.g. `VD-014`, unique)
and **PAN** (`ABCDE1234F`, stored upper case, unique); both are optional. The
People lists show the employee ID under the name instead of the email; the
email stays the sign-in and can be changed in the edit dialog. PAN is only
returned to directors (`/api/people`); the payslip's Employee ID is the
employee ID when set, else the account number. The last active
director can't be demoted or disabled. `ADMIN_EMAIL` / `ADMIN_PASSWORD` seed the first director
when no active director exists; on first start, old `admin` accounts become
directors and old pending/rejected sign-ups become `disabled`.

Each person can also have a **designation** (job title, e.g. `Flight Engineer`,
up to 80 characters, optional). Directors set it when adding or editing
someone (the pencil in People → Everyone, or **Edit details** on a person's
details card, e.g. from People → Teams); managers can set it on the employees
they add.

### Org chart

**Org chart** in the sidebar, for every role. It opens centred on you: your
managers up to the directors above, your peers (everyone under the same
managers) beside you, and your team below. Click any card to centre the chart
on that person, so anyone can walk the whole organisation one person at a time.
Each card's **Team · N** button opens or closes that person's team in place
(there is no "expand all"). A level with more than 4 people wraps into rows
of up to 4 inside one box instead of one long row; a box member's **Team** button
centres the chart on them, and when your peers are boxed your own team hangs
below the box. Use the search box to find a person by name, employee ID or
designation. Someone who reports to several managers sits under each of them,
tagged with the project. Directors sit side by side at the top. Disabled
accounts are left out. Only directors see the **No reporting manager** list
(active non-directors with no active manager), so they can fix those people in
People. Cards show name, designation, employee ID, Director/Manager tag and
team size, never email or PAN. A director without the Employee role (director
only) shows no "No employee ID" / "No designation" placeholders (a designation
set for them still shows).

### Activity log

**Activity log** in the director's sidebar: every change anyone makes in the
portal, newest first and grouped by day, as a sentence (*Meera Manager approved
leave of Ravi Kumar*) with its details. Filter by range (today, 7 or 30 days,
all time or picked dates; days are office days, India time), area, person (who
did it or whom it was about) and text; the chips count the shown entries per
area and filter on a click. **Load older entries** pages back 200 at a time;
**CSV** downloads what is shown (opens in Excel). The Inventory in-charges
dialog and the Accountants panel show the same history for their list under
**History of changes**.

What is logged: sign-ins, sign-outs and failed sign-ins (only for an existing
account, never with what was typed), password changes and resets, people added
or edited (what changed; a PAN only as "PAN changed"), photos, and every request
and decision for punch fixes, on field, leave (and quotas), overtime, objectives
(the title, never the discussion), payroll (salaries, recommendations, holidays,
runs, corrections, finalize / reopen / paid), inventory (requests, decisions,
items, stock in, moves, sales, returns, warehouses, in-charges), expenses
(claims, decisions, payments, receipts, accountants) and device sync. Never
logged: passwords, session tokens and the mailbox (who writes to whom stays
between them). The log is append-only: entries are never edited or deleted, and
each is written in the same transaction as its change. It starts on the first
start of this version; in-charges and accountants named before then are copied
in once as its first entries.

| Method | Path | Who | Body / result |
| ------ | ---- | --- | ------------- |
| GET | `/api/activity` | director | `{entries: [{id, at, area, action, actorId, actor, subjectId, subject, detail}], more}`, newest first, 200 at a time. Optional: `from` / `to` (`YYYY-MM-DD`, India days, `to` included), `area` and `action` (comma-separated), `person` (account id: who did it or whom it was about), `q` (text in the names or detail), `before` (the last `id` of the previous page) |

### Photos

Employees can upload a profile photo (optional) on **My dashboard**. The photo
replaces initials everywhere it appears (org chart, People, leave and expense
queues, etc). Any signed-in user can view a colleague's photo. Upload is **150 KB
max** per person; directors can remove any photo; employees can remove their own.
Photos are stored in the database and cached by the browser (privately, never by shared caches) for 24 hours. Without a session `GET /api/photos/{accountId}` is refused (403).

| Method | Path | Who | Body / result |
| ------ | ---- | --- | ------------- |
| POST | `/api/auth/login` | anyone | `{email, password}` → account + `roles` + `token` |
| POST | `/api/auth/password` | signed in | `{current, next}` |
| GET  | `/api/photos/{accountId}` | signed in | binary image data (or 404 if no photo); jpeg, cached privately 24 h |
| POST | `/api/photos` | signed in | multipart: `photo` field, under 150 KB; uploads for the current user |
| DELETE | `/api/photos/{accountId}` | account owner, director | remove a photo |
| GET  | `/api/attendance/my` | employee | own punches, plus approved fixes and on-duty days (past days; `verifyLabel` "On field · place") as entries with `addedBy` (the approver) |
| GET  | `/api/attendance/team[?range=today]` | manager | reportees' punches (+ approved fixes and on-duty days, as above; not for `today`) |
| GET  | `/api/notifications?as=employee\|manager\|director` | signed in (a role you hold) | items waiting on you in that role: `{kind, id, title, detail, tab, at}` |
| GET  | `/api/punch-fixes/my` | signed in | own missed-punch requests |
| GET  | `/api/punch-fixes/missing` | signed in | own past days (last 31, month not locked) with an odd number of punches and no fix asked for: `{day, punches: [HH:mm]}` |
| POST | `/api/punch-fixes` | signed in | `{day, in: HH:mm, out: HH:mm, reason}` — a past day, month not finalized, one open fix per day |
| POST | `/api/punch-fixes/{id}/cancel` | owner | while pending |
| GET  | `/api/punch-fixes/team` | manager (reportees), director (all) | requests to decide |
| POST | `/api/punch-fixes/{id}/approve`, `/reject` | director, the person's manager (never own) | `{note}`: optional to approve (a comment), required to reject; shown to the employee |
| GET  | `/api/on-duty/my` | signed in | own on-duty requests: `{id, from, to, start, end, days, place, purpose, status, decidedBy, note, ...}` |
| POST | `/api/on-duty` | signed in | `{from, to, start: HH:mm, end: HH:mm, place, purpose}` — at most 31 days with at least one working day, no overlap with your own pending / approved requests, no date in a finalized/paid payroll month |
| POST | `/api/on-duty/{id}/approve`, `/reject` | director, the person's manager (never own) | `{note}`: optional to approve, required to reject; first decision wins; approve refused in a finalized/paid payroll month |
| POST | `/api/on-duty/{id}/cancel` | owner, the person's manager, director | owner: pending, or approved and not started; an approved request in a finalized/paid payroll month can't be cancelled |
| GET  | `/api/on-duty/team` | manager | reportees' requests (never your own) |
| GET  | `/api/on-duty/all` | director | everyone's requests |
| GET  | `/api/attendance/person/{accountId}?month=YYYY-MM` | director (anyone), manager (reportees) | one person's punches that month (+ approved fixes and on-duty days) + `linked` and `since` (the day of their first device punch, or `null`); for the People details and the calendar under the People / My team list |
| GET  | `/api/attendance/today`, `/all` | director | everyone's punches (`/all` + approved fixes and on-duty days) |
| GET  | `/api/team` | manager | reportees (one row per project line) |
| GET  | `/api/people` | director | everyone + roles + `reportsTo` + `employeeCode` + `pan` + `designation` |
| GET  | `/api/people/options` | director, manager | pickable managers + unlinked device users |
| POST | `/api/people` | director, manager | `{email, name, password, enrollNumber?, roles?, reportsTo: [{managerId, project?}], employeeCode?, pan?, designation?}` (employee ID / PAN: directors only) |
| PUT  | `/api/people/{id}` | director | `{email?, name?, enrollNumber, roles?, status?, reportsTo?, employeeCode?, pan?, designation?}` (missing `enrollNumber` unlinks; other missing fields keep their value) |
| POST | `/api/people/{id}/password` | director | `{password}`; signs them out |
| GET  | `/api/org-chart` | signed in | active people: `{id, name, employeeCode, designation, roles, managers: [{managerId, project}]}` (lines between active accounts only; no email or PAN) |
| POST | `/api/sync` | director | `{since?}` → queues a sync for the agent, waits up to 25 s (`202` if still running) |
| GET  | `/api/sync/status` | director | agent `online`, host, last sync, last error |
| GET  | `/api/leave/my` | signed in | own requests + this year's `balance` per category |
| POST | `/api/leave` | signed in | `{category: personal\|sick, from, to, halfDay?: first\|second\|late\|early, hours?, reason}`; `hours` only for late/early; no date in a finalized/paid payroll month |
| POST | `/api/leave/{id}/approve`, `/reject` | reporting manager, director | `{note?}`; not your own request; first decision wins; approve refused in a finalized/paid payroll month |
| POST | `/api/leave/{id}/cancel` | owner, reporting manager, director | owner: pending, or approved and not started; approved leave in a finalized/paid payroll month can't be cancelled |
| GET  | `/api/leave/team` | manager | reportees' `requests`, plus `usage` (approved + pending days per person, year and category), `quotas` and `personQuotas` (`{accountId, category, days, setBy, setAt}`) |
| GET  | `/api/leave/all` | director | everyone's `requests`, `usage`, `quotas` and `personQuotas` |
| GET  | `/api/leave/person/{accountId}` | director (anyone), manager (reportees) | that person's `requests`; for the calendar under the People / My team list |
| GET / PUT | `/api/leave/quotas` | signed in / director | company default `{personal, sick}` days per calendar year |
| PUT  | `/api/leave/quotas/{accountId}` | director (anyone), the person's manager (reportees); never your own | `{personal?, sick?}`: that person's own days per year; `null` = back to the company default, a missing key = unchanged. Returns their `balance` |

**Leave (LTS):** Sundays and company holidays (the list a director keeps in
Payroll → Holidays, also shown on the leave calendar) inside a range don't count; a half-day is 0.5. A
**late arrival** or **early departure** is 0.5–3 hours of one date in
half-hour steps, counted as hours ÷ 8 of a day; 3.5 hours or more is a half day
(first half for late, second half for early), so the API refuses more than 3. Every partial request (half-day,
late, early) is a single date. Late and first half take the morning, early and
second half the evening, so late + early on one day is fine but late + first
half clashes. A request must fit in the yearly quota counting approved + pending
days, and can't cross into a new year. The company quotas default to 12
personal / 6 sick. Leave touching a month whose payroll is finalized or paid
can't be applied for, approved, or cancelled once approved (the payslip is
already fixed); rejecting or withdrawing a pending request still works. A
director reopens the month first (see Payroll).

**On field (work outside the office):** for a site, a client or another city,
where there is no device to punch. It lives in **Punch history** only (the API
and table keep the name on-duty). The employee asks from the **On field** panel
under "Missed punches", before going or after coming back: dates (up to 31
days), the hours each day (full day 09:00–18:00, morning, afternoon or other
times), where and what the work was. Their reporting manager or a director
approves it, or declines it with a reason, from the "On field waiting" cards at
the top of their Punch history (Team punches for a manager; the tab shows the
waiting count), and finds every request under Punch history → **On field**;
nobody decides their own and the first decision wins. An
approved request counts like a punch in at its start and a punch out at its end
on each day of the range: payroll widens the day's span with it, exactly as for
a missed-punch fix, so office in the morning plus a site in the afternoon still
makes a full day. The punch history views show those entries as "On field ·
place" (past days only; My calendar counts them as worked through the same
entries), and the "you didn't punch properly" reminder and payroll's
missing-punch warning skip days covered by a pending or approved request. It
uses no leave. On a working day it isn't overtime (a manager can still grant
overtime for a long day in the field). **On a Sunday or company holiday it is
overtime from the first hour**, like any work on a day off (see Overtime):
approving the request approves it, and 09:00–18:00 on a Sunday pays a full
day on top of the salary. A request may cover only days off; someone who
rested on a Sunday in the middle sends two requests. One open request per
person per day. Like leave, it can't be sent, approved or
cancelled once approved in a month whose payroll is finalized or paid.

**Personal quotas:** quotas differ per person. A director (anyone) or the
person's manager (their reportees) sets that person's own days per category
with **Edit quota** in their details (People / My team, click the person);
nobody sets their own. An empty box keeps the company default. The personal
quota is used for the balance, for applying and for approving, every year
until it's changed; leave already approved stays approved. Each personal
quota records who set it and when (`leave_person_quotas`).

The director's **Dashboard** has a leave panel: pending requests with Approve /
Reject, who is on leave today, upcoming approved leave, and shortcuts to the
quotas and the full Leave requests tab. Employees see their leave balance on
their home page. Approvers see the employee's Personal and Sick balance (for
the request's year, pending counted as booked) on each pending request and in
the Approve / Reject dialog.

The employee's home page (**My dashboard**) also has **My calendar**: one month
at a time, each day marked as a holiday, Sunday, approved or pending leave, or
by attendance: worked (with the first-to-last span), short of the day, a missing
punch or absent. It uses the payroll day rules: Mon-Sat, not a holiday, an
8:30 h span lowered by approved leave, 10 minutes of grace. Pending leave
doesn't excuse a day. Days before the person's first punch aren't marked absent.
Clicking a day shows its punches, leave and holiday. It is built in the browser
from `/api/attendance/my`, `/api/leave/my` and `/api/payroll/holidays`, with no
endpoint of its own.

Managers and directors have the same calendar in their **Calendar** tab for one
person at a time: a manager picks from their reportees, a director from every
active person. **Open calendar** in the person's details (People / My team) goes
straight to it. It reads `/api/attendance/person/{id}` for the month and
`/api/leave/person/{id}`, both checked on the server.

| Method | Path | Who | Notes |
|---|---|---|---|
| GET  | `/api/mbo/my` | signed in | own MBO threads with every entry; each has `weekStart` (that Monday, `yyyy-MM-dd`; `null` for an earlier MBO) and `status` open / acknowledged / denied / expired |
| GET  | `/api/mbo/team` | manager | reportees' threads |
| GET  | `/api/mbo/all` | director | everyone's threads except your own |
| GET  | `/api/mbo/managers` | signed in | who you can send an MBO to: your reporting managers + directors |
| POST | `/api/mbo` | signed in | manager: `{employeeId, title, body}`; employee: `{managerId, title, body}`. Always for the current week; 400 once that employee already has 6 this week with that manager |
| POST | `/api/mbo/{id}/acknowledge`, `/deny`, `/suggest` | the side whose turn it is (employee, or the named manager / a director) | `{body}`; required for deny/suggest |

**MBOs (shown as Objectives):** the UI calls an MBO an **objective** and its
back-and-forth a **conversation** (sidebar tab *Objectives*); the API paths
(`/api/mbo/...`) and tables (`mbo_threads`, `mbo_entries`) keep the MBO name.
A thread is between one employee and one named manager. A manager
starting it is that manager; an employee picks one of their reporting managers
or a director. The manager side is answered by that manager or any director
(other reporting managers can read it). Whoever starts it proposes; the other side then
acknowledges (closed, agreed), denies (closed, not agreed) or suggests changes
(turn flips back). Entries are never edited or deleted, so the trail can back
promotion reviews.

**Weekly objectives:** objectives are weekly and grouped by month: a year is 12
months of 4–5 weeks. A week runs Monday–Sunday and belongs to the month its
Monday is in (Mon 30 Nov – Sun 6 Dec is November · Week 5). Each employee can
have up to **6 per manager per week**, whatever their status (someone with two
reporting managers can have 12); only the current week's can be started, and
the 7th is refused until next Monday. An objective still open when its week
ends is closed as **expired**: nobody can answer it any more, its entries stay
as they were, and it counts as not agreed. "Today" is the database's date.
MBOs from before weekly objectives have no week, stay as they were (they don't
expire) and are listed under **Earlier objectives**.

Managers and directors also get a **Performance** panel on the Objectives tab: per
employee, over a chosen period, the objectives agreed, agreement rate (agreed ÷
agreed + denied + expired), MBOs they
raised themselves, average reply time and anything waiting on them, plus "Most
agreed", "Most initiative" and "Quickest replies" badges. It is computed in the
browser from the threads the tab already loads; there is no extra API.

| Method | Path | Who | Notes |
|---|---|---|---|
| GET / POST | `/api/payroll/salaries` | director, manager | salary rows with `status`, `employerPf`, `gratuity`, `variablePay` and `annualCtc` (managers: their reportees) / `{accountId, basic, hra?, otherAllowance?, effectiveFrom, employerPf?, gratuity?, variablePay?}` adds an approved row — directors for anyone, managers for their reportees, never yourself. `employerPf` / `gratuity` are a month (left out: the standard rates), `variablePay` a year (left out: 0) |
| POST | `/api/payroll/salaries/{id}/approve`, `/reject` | director, the person's manager | `{note}` (required to reject); pending proposals only, first decision wins |
| GET  | `/api/payroll/recommendations` | director, manager | recommendations (managers: their reportees) with `status` pending/accepted/declined |
| POST | `/api/payroll/recommendations` | manager (reportees only) | `{accountId, startDate?, note?}` — put someone on payroll without an amount |
| POST | `/api/payroll/recommendations/{id}/decline` | director, the person's manager | `{note}` required |
| GET  | `/api/payroll/holidays` | signed in | `{day, name}` list |
| POST, DELETE | `/api/payroll/holidays`, `/api/payroll/holidays/{yyyy-MM-dd}` | director | add/rename `{day, name}` / remove |
| GET  | `/api/payroll/runs` | director, manager | months with status, `people` and `totalNet`; managers only see finalized/paid months, and their `people` / `totalNet` cover only their reportees (never company totals) |
| GET  | `/api/payroll/runs/{yyyy-MM}` | director, manager | lines; managers get their reportees, finalized/paid months only |
| GET  | `/api/payroll/runs/{yyyy-MM}/{accountId}/days` | director, the employee, their manager | day-by-day breakdown (finalized months for non-directors) |
| POST | `/api/payroll/runs/{yyyy-MM}/generate` | director | (re)builds a draft month; corrections are kept |
| POST | `/api/payroll/runs/{yyyy-MM}/{accountId}/correction` | director | `{hours, note}` ± missed hours, draft only; note required |
| POST | `/api/payroll/runs/{yyyy-MM}/{accountId}/deductions` | director | `{bonus, pf, miscellaneous}` (each ≥ 0), draft only; recomputes net |
| GET  | `/api/payroll/runs/{yyyy-MM}/checks` | director | before finalizing: `pending` requests (`{kind: punch\|overtime\|onduty\|leave, id, accountId, name, from, to, detail}`), `changed` (decisions since the draft was generated, kind → count), `missingPunches` (`{accountId, name, day, punches}`, warning only) and the month's `history` (`{action: finalized\|reopened\|paid, by, note, at}`, newest first) |
| POST | `/api/payroll/runs/{yyyy-MM}/finalize`, `/paid` | director | draft → finalized (locked) → paid `{paidOn?}`; finalize is refused (400) while `checks` shows anything `pending` or `changed` |
| POST | `/api/payroll/runs/{yyyy-MM}/reopen` | director | `{reason}` required: finalized → draft; refused for a paid month |
| GET  | `/api/payroll/my` | signed in | own finalized/paid payslips |
| GET  | `/api/payroll/person/{accountId}` | director (every month), the person's manager, self (finalized/paid months) | one person's lines across months, newest first |

Lines carry `overtimeDays` and `overtimePay`, and the CTC parts of the salary
they were built from (`employerPf`, `gratuity`, `variablePay`, `annualCtc`, kept
with the line like basic and HRA, so a later raise doesn't change an old
payslip); each day of the breakdown carries
`otMin` and `otDays`; a run carries `overtimeChanged` (a draft with overtime
approved after it was generated, so it needs regenerating) and, for directors,
the latest reopen: `reopenedAt`, `reopenedBy`, `reopenNote` (null otherwise).

| Method | Path | Who | Notes |
|---|---|---|---|
| GET  | `/api/overtime/my` | signed in | `{claims, available}`: own claims, and own past days (last 62, month not locked) with overtime that nobody claimed |
| POST | `/api/overtime` | signed in | `{day, reason?}` — a past working day whose punches show a 10:00 h span or more; the server works out the overtime. Sundays / holidays are refused (paid automatically) |
| POST | `/api/overtime/{id}/cancel` | owner | while pending |
| GET  | `/api/overtime/team` | director (all), manager (reportees) | `{claims, available}` to decide or approve directly |
| GET  | `/api/overtime/person/{accountId}` | director, the person's manager, self | one person's claims |
| POST | `/api/overtime/{id}/approve`, `/reject` | director, the person's manager (never own) | `{note}`: optional to approve, required to reject; approving re-reads the punches |
| POST | `/api/overtime/grant` | director, the person's manager (never own) | `{accountId, day, note?}` — approve a working day without a claim (not a Sunday / holiday) |

**Payroll:** fixed monthly salary (basic + HRA + other allowance), cut only for
hours missed, plus approved overtime. Day rate = gross ÷ days in that month
(28–31); hour rate = day rate ÷ 8. Every Mon–Sat that isn't a holiday needs an
8:30 h first-to-last punch span (lunch included). Approved leave lowers it:
full day → not counted, half-day → 4 h, late/early of X h → 8:30 − X h. Missed time per day is capped at
8 h (an absent day costs one day's pay); up to 10 minutes is forgiven, more is
rounded up to the next half hour. Sundays and holidays are paid. While a month
is running, only days up to yesterday count. Someone whose first salary row
starts mid-month is paid from that date. The director can add a ± hours
correction with a note (forgotten punch, unlinked account) before finalizing;
a finalized month can't change. On a draft month the director can also add a
**bonus**, **PF** and **miscellaneous** deduction per person (Payroll → the
month → **Deductions**). Net pay = max(0, gross − cut − PF − miscellaneous) +
overtime pay + bonus (`PayrollRules.net`). Regenerating the month keeps the
corrections, bonus, PF and miscellaneous already entered. The payslip (on
screen and the downloaded PDF, one A4 page) always lists bonus, cut, PF and
miscellaneous (₹0.00 when they don't apply), a summary row (gross / month,
bonus, cut, PF + misc, net pay, annual CTC) and the CTC structure per month and
per year; the director's month table has Bonus and PF + misc columns.

**CTC (Cost to Company)** is yearly, as in a standard Indian salary structure:
**CTC = 12 × (gross salary + employer EPF + gratuity) + variable pay & indirect
benefits** (`PayrollRules.annualCtc`). Each salary row keeps the employer's
part: employer EPF a month (standard: 12% of basic on basic up to the ₹15,000
PF wage ceiling, so ₹1,800 at most), gratuity a month (standard: 4.81% of
basic, i.e. 15 days' basic per year of service) and variable pay & indirect
benefits a year (performance pay, insurance...). The salary form fills EPF and
gratuity at the standard rates from the basic until they are changed (0 for
someone without PF). Salary rows from before this got the standard rates and no
variable pay. The employer's EPF and gratuity aren't paid out monthly, and a
month's bonus is a payout, not part of CTC. The Salaries table shows each
person's annual CTC.

**Finalizing and reopening:** a month can only be finalized once nothing for
it is waiting: no pending missed-punch fix, overtime claim, on-duty request or
leave request (for people in that month's run). A fix, claim, on-duty request or leave decided after the draft
was generated (or a salary approved since) also blocks it until the director
regenerates, so the locked numbers include it. Days with a **missing punch**
(an odd number of device punches, no fix asked for) are only a warning: the
director can still finalize. Monthly payroll shows all of this above the lines
before finalizing. A director can **Reopen** a finalized month with a reason:
it goes back to draft, payslips disappear for employees and managers until
it's finalized again, and requests for the month can be decided again. A
**paid** month can't be reopened (the money is out); correct it in the next
month. Finalize, reopen and paid are kept, with who and when, in
`payroll_run_events` (append-only), shown as the month's **History**. Punch
fix, overtime, on-duty and leave writes take the month's payroll lock shared, so
nothing slips in while a month is being finalized.

**Overtime:** on a working day, counted past the 9 h office day (first to last
punch, 1 h lunch included, widened by an approved missed-punch fix; on-field
time doesn't count, a manager grants overtime for a long day in the field), in
whole hours rounded down, one quarter day per 2-hour band. 8:30 h is a full day
with no cut; between 8:30 and 10:00 nothing is cut or paid.

| Span (in → out) | Whole hours past 9 h | Paid |
|---|---|---|
| under 10:00 | 0 | nothing |
| 10:00 – 11:59 | 1–2 | ¼ day |
| 12:00 – 13:59 | 3–4 | ½ day |
| 14:00 – 15:59 | 5–6 | ¾ day |
| 16:00 or more | 7+ | 1 day (the most for one day) |

**Sundays and company holidays:** any work on them is overtime from the first
hour, with no claim. Payroll takes the day's whole span (device punches, an
approved missed-punch fix, approved on-field hours) and pays it in the same
bands counted from zero: 1–2 h ¼ day, 3–4 h ½, 5–6 h ¾, 7 h or more 1 day (so
09:00–18:00 on a Sunday pays a full day); a single punch is no span and pays
nothing. It replaces a smaller claim for that day (approved before this rule)
and is never added to one; days later in a running month are paid once they
have passed. Those days aren't offered in **Overtime**, and claiming or granting
one is refused (400).

On working days only approved overtime is paid, at the day rate
(overtime days × gross ÷ days in the month), in the month it was worked. An
employee claims a past day from **Payslips → Overtime**, where days whose
punches show overtime are listed; their reporting manager or a director
approves or declines it (with a reason) in **Payroll → Overtime**. They can
also approve a day found in the punches straight away, without a claim. Nobody
decides their own, and a manager only sees their reportees. One open claim per
person per day; once a month's payroll is finalized its overtime can't be
claimed or decided. Approvals after a draft was generated must be included by
regenerating before the month can be finalized. The run lines, day breakdown and payslip show the overtime
days and amount, and clicking a person in Payroll opens their pay and overtime
history (managers: reportees, finalized months only).

**Who sets pay:** a director for anyone, or a manager for their own reportees
(never for themselves). A salary saved by either applies at once and closes
open requests for that person (a pending recommendation is accepted, a waiting
proposal is marked replaced). A manager can also **recommend** a reportee who
isn't on payroll without naming an amount; a director or another of that
person's managers accepts it by setting the salary, or declines it with a
reason. Managers open Payroll on **My team**: every reportee with their payroll
status, **Add reportee to payroll** / **Set salary** / **Change**, and the
requests waiting for them. Directors still see and decide everything. Each line stores its day-by-day breakdown as
generated, so a payslip doesn't change if punches are re-synced later. An approved missed-punch
fix or on-duty request widens that day's span (earliest in, latest out of device
punches, the fix and the field work) and is noted in the breakdown; pending or
rejected ones are ignored.
Employees see finalized months in a **Payslips** tab; **Download PDF** prints
the payslip as one A4 page on the company letterhead (logo, address, phone,
email; net pay also in words) through the browser's "Save as PDF", named
`Payslip <yyyy-MM> <name>`. The letterhead details are `COMPANY` in
`frontend/src/payslip.jsx` and the logo is `frontend/src/assets/vyom-logo.png`.
Directors can export a month as CSV for the bank or accountant.

**Notifications:** the bell in the header lists what's waiting on you in the
role you're viewing as — as a director or manager: pending leave, punch fixes,
on-field requests, payroll recommendations / proposals and MBOs on your turn, for the people you
can decide for; as an employee: MBOs on your turn and your own leave / punch
fixes / on-field requests decided in the last week, and items approved for them to confirm (or
declined in the last week). An inventory in-charge also gets pending item
requests in every role. In every role it also lists your newest unread
messages ("Message from …", with "· cc" / "· bcc" when you weren't in To) and your own days with
a missing punch ("You didn't punch properly"); clicking one opens your
employee Punch history, where the fix is requested. It is worked out on each request (no stored
read state) and refreshes every 30 s; clicking an item opens its tab.

**Inventory:** anyone signed in asks for an item and a quantity from
**Inventory → Ask for an item** (the items an in-charge has listed, with what
is in stock). An inventory in-charge approves it, which takes the units from
stock at once (refused when there aren't enough), or declines it with a
reason; nobody decides their own request. The person who asked then sees it
under "approved items to collect" and in the bell, and presses **I've received
it** once they have it: only they can confirm. A pending request can be
withdrawn. Directors see everyone's requests and managers their reportees', read only — who
asked, who approved and when, and when it was received — on their dashboard's
Inventory tab. Managers and directors also ask for items there (and collect, confirm
and return them) as employees do, with the same bell items. The item is picked from a list
that narrows while typing, closest names first (then brand, category, SKU, warehouse). In-charges get pending requests in the bell in every role and
work from an **in-charge desk** on the Inventory tab: requests to approve,
**Items & stock** (search, filter by warehouse, add an item, edit its
warehouse / name / description / brand / category / SKU, set the stock
after a recount or restock, retire it so nobody can ask for it; items are never
deleted) and every request. Requests are never deleted. Two approvals of the
same item run one at a time (the item row is locked), so stock can't go below
zero. A received item can be handed back once (**Return** under "Items
received"); another in-charge inspects it: good puts the units back in stock,
damaged writes them off. Each request's `returnState` is `null` (not handed
back), `pending` (being inspected), `good` or `damaged`.

**Warehouses:** each item is kept in one warehouse (or none: items from before
warehouses). In-charges add one from the item dialog (**Add warehouse** beside the
warehouse list); a name is used once per warehouse, so the
same item can be stocked in two. On the first start without any warehouse, the
backend creates **IT Park** with the items of the inventory master sheet's
"IT Park Inventory" tab (`backend/src/main/resources/inventory/it-park.tsv`): the
stock is the dated physical count where there is one, else the sheet quantity
(where they differ, the description says so). Office furniture and computers come
in as not requestable. Changing that file later changes nothing on a database
that already has a warehouse.

**Items & stock** is one sheet: the total units in stock, the number of item types and
of items, then a row per item, with a search (name, type, brand, SKU, warehouse;
closest names first) and type / warehouse filters; its first row totals what is shown.
Directors get the same sheet and search, read only. A category / type is required on
every item.

**Stock changes and history:** stock only changes through a movement, kept for good and
shown per item under **History** (in-charges and directors): received (**Stock in**:
quantity, supplier, day, invoice), issued, returned, sold, sale cancelled, moved,
corrected, each with who, when and the stock after it. Changing the count in **Edit**
is a correction and needs a reason. Items from before the history start with an
"opening stock" row. **Move to warehouse** moves part of an item's stock; the item is
added to the other warehouse when it isn't there yet.

**Low stock:** an item with a minimum shows in red and in every in-charge's bell while
its stock is below it (0 = no alert).

**Manager first:** requests for an item marked "needs a manager's approval first" wait
(`managerState: waiting`) for one of the requester's managers or a director; only then
can the in-charge approve (they can decline any time). A director's own requests skip
this step. The mark counts when the request is made.

**Who has what:** directors (everyone) and managers (their reportees) see the items
people received and haven't handed back, also for disabled accounts.

**Sales:** when an item is sold without a request, an in-charge records it (**Record a
sale**, or **Sold** on the item: quantity, customer, day, note such as the invoice
number), which takes the units from stock at once. Sales are never edited or deleted: a
wrong one is cancelled with a reason, which puts the units back and keeps the record.
Directors see the list, read only.

| Method | Path | Who | Body / result |
| ------ | ---- | --- | ------------- |
| GET  | `/api/inventory/my` | signed in | `{incharge, items (available), requests (own)}` |
| POST | `/api/inventory/requests` | signed in | `{itemId, quantity, reason?, priority?}` — priority `low` / `medium` / `high` / `critical`; lists show the highest first |
| POST | `/api/inventory/requests/{id}/cancel` | requester | while pending |
| POST | `/api/inventory/requests/{id}/received` | requester | confirms delivery of an approved request |
| POST | `/api/inventory/requests/{id}/approve`, `/reject` | in-charge (never own) | `{note}`: optional to approve, required to reject; approve takes the stock |
| GET  | `/api/inventory/desk` | in-charge | `{warehouses, items (retired too, with pending units), requests (everyone's), sales}` |
| GET  | `/api/inventory/stock` | director | `{incharge, warehouses, items (retired too), sales}`, read only |
| POST | `/api/inventory/items/{id}/receive` | in-charge | `{quantity, supplier, day (yyyy-MM-dd), invoice?, note?}` |
| POST | `/api/inventory/items/{id}/move` | in-charge | `{quantity, warehouseId, note?}` |
| GET  | `/api/inventory/items/{id}/history` | in-charge, director | `{movements}`, latest first |
| POST | `/api/inventory/requests/{id}/manager-approve`, `/manager-reject` | requester's manager, director (never own) | `{note}`: required to reject |
| GET  | `/api/inventory/holdings` | director (all), manager (reportees) | `{holdings}`: received and not handed back |
| POST | `/api/inventory/sales` | in-charge | `{itemId, quantity, customer, soldOn (yyyy-MM-dd), note?}`: sold without a request; takes the stock |
| POST | `/api/inventory/sales/{id}/cancel` | in-charge | `{reason}`: puts the units back; the sale stays listed as cancelled |
| POST | `/api/inventory/warehouses` | in-charge | `{name, location?}` — names are unique, ignoring case, up to 60 characters |
| POST | `/api/inventory/items` | in-charge | `{name, category, description?, stock, brand?, sku?, warehouseId?, minStock?, needsApproval?}` — names are unique in a warehouse, ignoring case; brand / category / SKU up to 60 characters |
| PUT  | `/api/inventory/items/{id}` | in-charge | `{name, category, description?, stock?, stockReason?, active, brand?, sku?, warehouseId?, minStock?, needsApproval?}` (send all fields: a missing one is cleared, but a missing stock stays; a different stock needs `stockReason`) |
| GET  | `/api/inventory/history` | director (all), manager (reportees) | `{requests}`, read only |
| GET  | `/api/inventory/incharges` | director | `{incharges}` |
| POST | `/api/inventory/incharges` | director | `{accountId}` (an active account) |
| DELETE | `/api/inventory/incharges/{accountId}` | director | removes them from the list |
| POST | `/api/inventory/returns` | requester | `{requestId, reason?}`: hand back a delivered item, once per request (400 when already handed back) |
| GET  | `/api/inventory/returns` | in-charge | `{returns}`: all returns, newest first (`status: pending` = waiting for inspection) |
| POST | `/api/inventory/returns/{id}/inspect` | in-charge (never own) | `{condition: good \| damaged, note?}`: good puts the stock back, damaged writes it off |

**Expenses:** anyone signed in claims money back on the **Expenses** tab: type,
remark (project / tag), amount, the **receiver** (the person to be paid, you by
default; any active person) and an optional receipt (photo, PDF..., up to 5 MB,
stored in the database). The claimant's reporting manager or a director approves
or rejects it (nobody decides their own claim); an **accountant** then pays it
or declines it with a reason, and the receiver confirms they received it (or
not), which completes it. Accountants work like the inventory in-charges: a list
a director keeps (**Expenses → Accountants**), not a role, and an accountant
never pays a claim that is theirs or pays them (another accountant does).
`pending → accounts_review → receiver_pending → completed`; a manager's or an
accountant's decline ends it as `cancelled`. Each dashboard's Expenses tab shows
its part of that flow: on My dashboard your own claims, the ones paid to you and
"Did you receive the money?" to confirm; on the manager / director dashboard an
"Awaiting your decision" queue (Approve / Decline, with the bill) above the
team's (director: everyone's) claims, with the number waiting on the tab. An
accountant also gets "Accountant · approved claims to pay" (Paid / Decline) on
whichever dashboard they open. The bell announces each step: a new claim to its
approvers, the decision to the claimant, a claim to pay to the accountants, the
payment to the receiver and an accountant's decline to the claimant. A claim and
its receipt can be opened only by the claimant, the receiver, a director, the
accountants and the claimant's managers.

| Method | Path | Who | Body / result |
| ------ | ---- | --- | ------------- |
| GET  | `/api/expenses?as=employee\|manager\|director` | signed in (a role you hold) | `{expenses, accountant}` (`accountant`: you are on the list) for that dashboard: own + paid to you (employee); reportees' (manager); all (director). Without `as`: own; own + reportees' (manager); all (director) |
| GET  | `/api/expenses/receive-queue` | signed in | claims waiting on you as receiver |
| GET  | `/api/expenses/accounts` | accountant | `{expenses}`: approved claims waiting to be paid |
| GET  | `/api/expenses/{id}` | see above | `{expense, attachments}` |
| GET  | `/api/expenses/{id}/attachment/{attachmentId}` | see above | the receipt file |
| POST | `/api/expenses` | signed in | multipart form: `type, remark?, amount, receiverId, attachment?` → `{id}` |
| POST | `/api/expenses/{id}/approve`, `/reject` | claimant's manager or a director (never own) | `{note?}` while pending |
| POST | `/api/expenses/{id}/mark-paid` | accountant (never a claim that is theirs or pays them) | `{status: paid \| unpaid, note?}`; paid → the receiver confirms next, unpaid declines it (the note says why) |
| POST | `/api/expenses/{id}/confirm-receipt` | the receiver | `{status: received \| not_received}` |
| GET  | `/api/expenses/accountants` | director | `{accountants: [{id, name, email, status, addedBy, addedAt}]}` |
| POST | `/api/expenses/accountants` | director | `{accountId}` (an active account) |
| DELETE | `/api/expenses/accountants/{accountId}` | director | removes them from the list |

**Mailbox:** everyone has a **Mailbox** tab (the same one on every dashboard)
to message anyone active in the company. Recipients are picked **by name**
(type a few letters, click the person or press Enter); nobody types an email
address. Each person goes in **To**, **Cc** (a copy; everyone on the message
sees who got it) or **Bcc** (a hidden copy). At least one person in To, at most
100 people in all, not yourself; someone picked twice is kept in the first field
(To before Cc before Bcc). Subject up to 200 characters, message up to 10,000.

A message is seen only by its sender and its recipients. To and Cc show to all
of them; **Bcc shows only to the sender**, and each Bcc recipient sees just
themselves there ("You got this as Bcc"). **Reply** answers the sender,
**Reply all** the sender plus To and Cc (never Bcc; a Bcc recipient is warned
that replying to all shows the others they got it). A reply joins the
conversation of the message it answers (subject "Re: …" unless you write one),
and each person sees only the messages of a conversation they sent or received,
so someone Bcc'd on the first message doesn't see replies they weren't on.
Inbox and Sent list conversations, newest first. Opening one marks what you
received in it as read; the unread count shows on the tab and in the bell.
Messages are never edited or deleted. The old Issues tab is gone; its tables
(`issues`, `issue_comments`, empty) are left in the database, unused.

| Method | Path | Who | Body / result |
| ------ | ---- | --- | ------------- |
| GET  | `/api/mail?box=inbox\|sent` | signed in | `{messages, unread}`: what you received (inbox, the default) or sent, newest first (500 at most), each `{id, threadId, senderId, senderName, subject, body (first 200 characters), sentAt, kind, unread, to, cc, bcc}`; `kind` = how it reached you (`to` / `cc` / `bcc`, null when you sent it); `to` / `cc` / `bcc` are `[{id, name}]`, and `bcc` lists everyone only for the sender, else just you if you were Bcc'd |
| GET  | `/api/mail/unread` | signed in | `{unread}` |
| GET  | `/api/mail/{id}` | sender or a recipient of a message in it | the conversation of message `id`: `{id, subject, messages}`, oldest first, only the ones you sent or received, bodies in full; 403 when you're on none of them |
| POST | `/api/mail` | signed in | `{to, cc?, bcc?: [account ids], subject, body, replyTo?}` → `{id, threadId}`. With `replyTo` (a message you sent or received) it joins that conversation and a blank subject becomes "Re: …". 400 for no one in To, yourself, someone not active, a missing subject or message |
| POST | `/api/mail/{id}/read` | signed in | marks what you received in the conversation of message `id` as read → `{read}` (how many were unread) |

**Missed punches:** a past day with an odd number of device punches (checked in
but never out, or out without an in) counts as incomplete. For the last 31 days
(skipping months whose payroll is locked, and days that already have a fix
request) it shows in the bell and at the top of the employee's Punch history with
**Request fix**, prefilled from the device punch (a lone punch before 1 pm is
taken as the check-in, a later one as the check-out). The employee asks for a
fix ("in 09:00, out 18:00 on 12 Sep") and picks what happened from a list
("Forgot to punch out in the evening" / "…in in the morning" is chosen from the
device punch; also both, device didn't record, site visit, other) with optional
details; the reason is stored as that text. Their reporting manager or a
director decides it on the Dashboard: **Approve** in one click, **Decline** with
a reason, or **Comment** to write a note and then approve or decline with it.
The note is shown to the employee in their requests, in the bell and on that
day's row in their Punch history (which also says when a fix is waiting or was
declined). A manager who forgot asks the same
way and their own reporting manager decides; a director's request goes to
another director. Fixes are kept in `punch_fixes` — the device `punches` are
never changed — and payroll uses approved ones when a month is generated. In
the Punch history, Team punches and a person's attendance an approved fix shows as
entries marked **Added by <approver> on request** (a fix time within a minute
of a device punch isn't repeated).

**People → Teams:** directors open People on teams — one per manager, built
from `reporting_lines` (someone with two managers is in both; managers can sit
in another team) — with the total headcount and who isn't in a team. Clicking a
team lists its members; clicking anyone (here, in Everyone, or in a manager's
team list) opens their details: leave taken / pending / left this year and
recent requests, attendance for a month (days present, hours, short days),
current salary and last payslip, and MBO results.

Accounts are created only inside the portal (no sign-up). The backend needs
`PG_URL` and won't start without it.

## Database contract with the sync agent

Both projects create these tables with `CREATE TABLE IF NOT EXISTS`, so either
can start first. If you change one, change the other repo too.

| Table | Written by | Read by |
| ----- | ---------- | ------- |
| `punches` (`enroll_number`, `punch_time`, `verify_label`; unique on all three) | agent | dashboard |
| `users` (`enroll_number`, `name`) — device-enrolled people | agent | dashboard |
| `sync_requests` — "Sync device" queue | dashboard (request), agent (claim/finish) | both |
| `sync_agent` — single heartbeat row | agent | dashboard |
| `accounts`, `account_roles`, `reporting_lines`, `sessions` | dashboard | dashboard |
| `leave_requests`, `leave_quotas`, `leave_person_quotas` | dashboard | dashboard |
| `mbo_threads`, `mbo_entries` | dashboard | dashboard |
| `punch_fixes` — approved missed-punch fixes (never written to `punches`) | dashboard | dashboard |
| `on_duty_requests` — field work outside the office (never written to `punches`) | dashboard | dashboard |
| `payroll_salaries`, `payroll_recommendations`, `payroll_holidays`, `payroll_runs`, `payroll_lines`, `payroll_run_events` (reads `punches`, `leave_requests`, `punch_fixes`, `on_duty_requests`, `overtime_claims`) | dashboard | dashboard |
| `overtime_claims` — overtime claims and approvals (reads `punches`, `punch_fixes`) | dashboard | dashboard |
| `inventory_incharges`, `inventory_warehouses`, `inventory_items`, `inventory_requests`, `inventory_returns`, `inventory_sales`, `inventory_movements` — items, stock and its history, item requests, returns and sales, by warehouse | dashboard | dashboard |
| `expense_accountants`, `expense_requests`, `expense_attachments` — expense claims, receipts and who pays them | dashboard | dashboard |
| `mail_messages`, `mail_recipients` — the mailbox: messages and who got each one (To / Cc / Bcc, read time) | dashboard | dashboard |
| `activity_log` — the activity log: who did what, to whom and when (append-only) | dashboard | dashboard |
| `issues`, `issue_comments` — the old Issues tab (replaced by the mailbox; left in place, unused) | — | — |

## Local dev with production data

The `db/` folder is **git-ignored and must never be committed**: a production
snapshot holds personal data and password hashes. It was once committed by
mistake and had to be purged from the repo history. Keep dumps on your machine
only, and pass them around by a private channel, never through git.

To take a snapshot on the VPS (login sessions excluded), then copy it to
`db/vyom_erp.sql` on your machine:

```bash
docker exec vyom-erp-db-1 sh -c 'pg_dump -U $POSTGRES_USER -d $POSTGRES_DB --no-owner --no-privileges --clean --if-exists --exclude-table-data=sessions' > vyom_erp.sql
```

To load it into your local docker Postgres (this replaces the local tables),
start the database and pipe the dump in:

```bash
docker compose up -d db
docker compose exec -T db psql -q -v ON_ERROR_STOP=1 -U vyom -d vyom_erp < db/vyom_erp.sql
```

Then log in with your production credentials.
