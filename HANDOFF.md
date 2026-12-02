# Time Clock: handoff notes

Read this before changing anything. It describes the app as it is on this branch.

> **History:** the first version of this app was a single `index.html` backed by Supabase. It was replaced by the current app (commit "Add the Time Clock app."). The old version is still in git history and on the `state-machines` branch. The Supabase project `team-time-clock` is **not used** by this app.

---

## 1. What the app does

A time clock for a small team (about 9 people: 3 admins, 6 employees). It must stay **very easy to use** and **fully bilingual (English / Spanish)**.

**Language.** English is the default for everyone. Spanish is the second option, chosen with the **ES** button in the header or in Settings, and only that choice is saved on the device (`tc-language` in `localStorage`). The app never switches language based on the phone's own setting.

**Sections.** The app is split into sections chosen from a side menu (left column on wide screens; a **Menu** button that opens a drawer on phones). The section is kept in the address (`#clock`, `#timeoff`, `#calendar`, `#daysoff`, `#team`, `#invite`, `#reports`), so a refresh or a bookmark opens it.

| Group | Section | What is there |
|---|---|---|
| You | Clock | The clock button, hours today / this week / this pay period, PTO days left, recent shifts, the next-day-off notice |
| You | Time off | Request a day off, my requests |
| You | Settings | Display settings for this device: color scheme, light or dark, text size, spacing, motion, language |
| Everyone | Calendar | Month calendar of closures and approved time off; "Request this day" opens Time off with the day filled in |
| Everyone | Company days off | **Every day the shop is closed, in date order**, with past ones folded away; admins add or remove days here and switch federal holidays on or off (with arrows to move between years) |
| Admin | Team | Each person: email (on the card, tap to email), editable name (`setName`; sign-in never overwrites it), hours, PTO, shifts, role, and **Where they can clock in**: Anywhere / Anywhere, save location / Only at a work site |
| Admin | Work sites | The places on-site people must be inside to clock in or out: name, spot ("Use my current location" or pasted coordinates), and how far counts (300 ft to ½ mile) |
| Admin | Invite people | Invitations and who has not joined yet |
| Admin | Reports | Pay-period hours, PTO, missed punches, downloads |

**Everyone**
- Signs in with email and password (or Google / X); "Forgot your password?" emails a reset link
- One big **Clock in / Clock out** button
- Sees hours today, this week (Monday–Sunday) and this pay period (worked hours plus approved PTO), and PTO days left this year
- Requests PTO **one whole day at a time** (each day is paid as 8 hours; no hours box), and can cancel a request while it is pending, or an approved one until the day has passed
- Sees a shared calendar of shop closures and approved days off (pending requests stay private)

**Admins** also get a **Team** tab
- Who is on the clock, hours this week and last week, pending request counts
- Per person: approve or deny PTO, **Undo** a decision (back to pending), set **PTO days per year**, clock someone out, add a missed shift (16 hours max), delete a shift, make someone an admin or employee
- Add and delete shop closures on the calendar
- **Reports** tab: hours for everyone in a pay period (week 1, week 2, PTO days, total to pay, PTO days left), missed punches, and two spreadsheet downloads (hours per person, every shift). Arrows move between pay periods.
- **Invite people** by email with a role (employee or admin); see who has not joined yet, copy the link, send again, or remove the invitation
- **Federal holidays:** the 11 US federal holidays are listed for each year with a switch. Off means the shop is closed that day. They start as Open.

The first account ever created becomes the admin.

**New accounts wait for approval.** Anyone can reach the sign-up form, so an account created without an invitation link starts as **Waiting for approval**: it sees only a notice, and the server refuses everything else (`no_access`). Admins approve or deny it in Team. Opening an invitation link approves the account automatically. An admin can also **Turn off access** for someone who left (their open shift is closed, their hours stay in reports) and restore it later. See the **Access** machine in section 4.

**Works without internet.** If the connection drops, Clock in / Clock out still work: the punch is saved on the device with the time it was tapped, a notice says it is waiting, and it is sent automatically when the connection comes back (or on **Send now**). The app also opens with no internet on a device that has used it before, showing the last data it had. Punches sent this way are marked "Punched offline" and listed under missed punches in Reports so an admin can check the time. See **Offline punches** in section 4.

---

## 2. Stack and layout

- **TanStack Start** (React 19, Vite, file routes in `src/routes/`), **Tailwind 4**
- **Better Auth** for sign-in (`src/lib/auth/`)
- **Postgres**: Neon when `DATABASE_URL` is set, otherwise an embedded **PGLite** database, so `npm run dev` works with nothing configured (`src/lib/db.ts`)
- SQL migrations in `migrations/`; `npm run build` runs them (`scripts/migrate.mjs`)
- Built with Grok Build. The repo does not record where it is deployed. It needs a server and a database, so it cannot run as a static GitHub Page.

### Files that are the app (change these)

| File | What it is |
|---|---|
| `src/lib/clock-machine.ts` | **The state machines.** Pure rules shared by server and screens. Start here. |
| `src/lib/timeclock.functions.ts` | Every server function (load, clock in/out, PTO, shifts, roles, closures) |
| `src/components/clock-app.tsx` | The signed-in app: My time, calendar, PTO, Team |
| `src/components/auth-screen.tsx` | Sign in / create account |
| `src/lib/i18n.tsx` | All text, English and Spanish, plus error-code-to-text maps |
| `src/lib/time.ts` | Hours and date helpers with a built-in `selfCheck()` |
| `src/lib/pay-period.ts` | **Pay periods, PTO days and the payroll report.** Pure and tested. Start here for anything about pay. |
| `src/lib/federal-holidays.ts` | The federal holiday dates for any year (pure, tested) |
| `src/lib/email.server.ts` | Outgoing email through Resend, plus the invitation and reset messages (English and Spanish in one email) |
| `src/lib/auth/reset-password.server.ts` | Password-reset options handed to Better Auth |
| `migrations/0002_timeclock.sql` | Tables: `profiles`, `punches`, `pto_requests`, `holidays` |
| `migrations/0003_invites.sql` | Table: `invites` |
| `migrations/0004_offline_punches.sql` | `punches.late`: the punch was tapped offline and sent later |
| `migrations/0005_remote_location.sql` | `profiles.remote`; `punches.in_lat/in_lng/in_acc/in_loc_miss` and the same for `out_` |
| `migrations/0008_shift_edits.sql` | `punches.edited_by`, `edited_at`, `orig_clock_in`, `orig_clock_out`: who changed a shift's times, when, and what it said before the first change |
| `migrations/0007_access.sql` | `profiles.access`: `pending`, `active`, `blocked`. Everyone already there became `active` |
| `server/middleware/security-headers.ts` | `nosniff`, `Referrer-Policy`, `Permissions-Policy` (location only for this app) on every response of the deployed app |
| `migrations/0006_work_sites.sql` | `profiles.clock_rule` (`anywhere`, `remote`, `onsite`; old Remote workers become `remote`) and the `work_sites` table |
| `src/lib/work-sites.ts` | **Clock-in rules and work sites**: distance, the inside-the-circle check with accuracy slack, distance wording, pasted coordinates. Used by the server and the screen. Tested in `work-sites.test.ts` |
| `src/lib/location.ts` | **Remote worker locations**: reading the device location once per punch, checking it, map links, accuracy in feet. Tested in `location.test.ts` |
| `src/lib/offline.ts` | **Offline support on the device**: the punch queue, the last good data, the last signed-in person (all `localStorage`). Pure helpers, tested in `offline.test.ts` |
| `public/sw.js` | Service worker: keeps a copy of the page and its files so the app opens offline. Network first; never caches `/api/` or server functions. Installed by `OfflineSupport` in `__root.tsx`, built app only |
| `src/routes/index.tsx`, `login.tsx` | Booting / signed out / signed in gate |
| `src/routes/reset-password.tsx` | Where the link in a reset email lands |

### Colors and display settings

All colors are tokens in `src/styles.css`. Components use only the tokens, never raw hex values, so every screen works in every scheme.

**Eight color schemes**, each with a light and a dark version, chosen in Settings. Every text color passes WCAG AA (4.5:1) on its background in both versions.

| Scheme | Look |
|---|---|
| `harbor` (default) | Deep navy with a marigold Clock in button |
| `mint` | Near-black ink with a fresh green Clock in button |
| `teal` | Deep teal with an aqua Clock in button |
| `slate` | Graphite with a sky blue Clock in button |
| `violet` | Deep plum with a soft violet Clock in button |
| `rose` | Raspberry with a soft pink Clock in button |
| `copper` | Espresso with a bright orange Clock in button |
| `contrast` | High contrast: black and white with a yellow accent; edges drawn in full, links underlined |

Saved choices from older versions (`classic`, `forest`) fall back to `harbor`.

| Token | Use |
|---|---|
| `paper`, `paper-2`, `card` | Page, tinted surfaces (selected choices, notices), sections |
| `ink`, `muted`, `line` | Text, quieter text, edges |
| `pine` + `foam` | Dark buttons (Clock out, selected tabs) and the text on them |
| `leaf` + `leaf-ink` | The brand accent (Clock in, header rule, selected menu item) and the text on it. Never white text on `leaf`. |
| `leaf-text` | Small emphasis on paper, such as "On the clock" |
| `bar` + `bar-ink` | The header and the sign-in band |

To add a scheme: add its swatches to `SCHEME_SWATCHES` and its name to `SCHEMES` in `src/lib/appearance.ts`, add `scheme_<name>` and `scheme_<name>Note` text in both languages, and add three blocks to `styles.css` (light, dark when the device is dark, dark when chosen), copying the `mint` ones.

**Display settings** (`src/lib/appearance.ts`, screen in `src/components/settings-panel.tsx`) are saved on the device in `localStorage` (`tc-appearance`), not on the account. They are applied as attributes on `<html>`:

| Attribute | Values | Effect |
|---|---|---|
| `data-scheme` | `harbor`, `mint`, `teal`, `slate`, `violet`, `rose`, `copper`, `contrast` | Color scheme |
| `data-mode` | `light`, `dark`, or absent | Absent follows the device |
| `data-text` | `default`, `large` (112.5%), `xlarge` (125%) | Root font size, so text, spacing and buttons all scale |
| `data-density` | `compact`, `comfortable`, `roomy` | Tailwind's `--spacing` (0.2 / 0.25 / 0.3 rem), which sizes padding, gaps and button heights |
| `data-motion` | `reduce`, or absent | Stops animation even if the device allows it |

`APPEARANCE_BOOT_SCRIPT` runs in `<head>` (see `src/routes/__root.tsx`) and applies the saved choice before the first paint, so there is no flash of the default colors, including on the sign-in screen. On phones the header shows one language switch button (`#lang-switch`) so the menu button keeps its label at large text sizes.

Shared styles in `src/styles.css`:

- `.panel` is every section of a page. Use `className="panel p-4 sm:p-6"` so edges line up.
- `.ruled` on a `<ul>` rules its rows with dashed lines, like a paper time card (used for shifts).
- `.live-dot` is the pulsing "on the clock" dot.
- Headings use the display face in normal capitalization (`font-display text-[1.75rem] font-bold`). Capitals are kept for the wordmark and the Clock in / Clock out button only.
- The Clock screen is one time card (`#timecard`): status and date, the clock face (`#clock-face`), the button, then today / this week / pay period, then the pay period dates and PTO days left.

### Platform scaffold (leave alone unless you know why)

`scripts/`, `server/`, `public/__grok/`, `src/lib/auth/`, `src/lib/app-data/`, `src/lib/og/`, `src/lib/preview-*`, `src/lib/multiplayer/`, `src/components/ui/`. Two deliberate changes were made there:

- `UserButton` in `src/lib/auth/gates.tsx` takes optional `labels` so "Sign out" can be translated.
- `src/lib/auth/server.ts` spreads `resetPasswordOptions` into `emailAndPassword` (one line plus its import). **If that file is ever regenerated, put the line back**, or "Forgot your password?" stops sending email.

### Email (needed for emailed invitations and password reset)

Set these where the app is deployed:

| Variable | Value |
|---|---|
| `RESEND_API_KEY` | An API key from resend.com |
| `EMAIL_FROM` | A sender Resend has verified, for example `Time Clock <clock@yourdomain.com>` |

Until both are set, the server emails nothing. Invitations still go out by email another way: each pending invitation has an **Email it** button, a `mailto:` link that opens the admin's own email app with the message already written (and a Copy link button beside it), and the sign-in screen says password reset by email is not set up. In local development (no key) each message is printed in the server log instead.

---

## 3. Pay periods and PTO

All in `src/lib/pay-period.ts` (tested in `pay-period.test.ts`):

| Constant | Value | Meaning |
|---|---|---|
| `PAY_ANCHOR` | `2026-11-09` | The Monday the bi-weekly cycle started. Every period starts a multiple of 14 days from here, forward and back. |
| `PERIOD_DAYS` | 14 | Pay is every two weeks, Monday through the second Sunday. |
| `PTO_DAY_HOURS` | 8 | One PTO day is paid as 8 hours. |
| `LONG_SHIFT_HOURS` | 12 | A finished shift longer than this is flagged as a likely missed clock-out. |

- **PTO is stored in hours.** `pto_requests.hours` is always 8 for new requests (the server sets it; the screen sends only the day), and `profiles.pto_allowance` holds days × 8. The screens and the report divide by `PTO_DAY_HOURS`. Requests made before this change may hold other hour amounts; they still count correctly.
- **One request per day:** asking for a day that already has a pending or approved request returns `duplicate`.
- **`setAllowance` takes `days`.** It still accepts `hours` so an old open page keeps working.
- **The report** is fetched by `loadReport` (admin only, at most 40 days) and computed in the browser by `buildPayReport()`, because pay-period days are the shop's local days and the server does not know the time zone. Total to pay = worked hours + approved PTO hours in the period.
- **Missed punches** (`missedKind()`): `open` = still clocked in from an earlier day (counts **0 hours** until an admin fixes it, so a forgotten clock-out never inflates pay); `long` = a finished shift over 12 hours; `manual` = a shift an admin typed in, listed so it can be double-checked.
- Downloads are CSV with a byte-order mark so Excel shows Spanish accents correctly. Times are written as `YYYY-MM-DD HH:MM` in local time.

## 4. State machines: read this before changing any flow

The rules live in **`src/lib/clock-machine.ts`**. The server functions use them to decide what is allowed, and the screens use the same functions to decide which buttons to draw. Change a flow there, then run the tests.

| Machine | States and moves | Where it is enforced |
|---|---|---|
| **Screen** | `booting` → `ready` or `failed`; `booting`/`failed` → `stale` on `RESTORED` (first load failed but this device saved data from last time); `ready` → `stale` when a refresh fails; any → `ready` on a good load | `LOAD` table + `screenReducer` in `clock-app.tsx` |
| **Queued punch** (offline) | `queued` → sent (`late`); `already_in`/`already_out` → dropped; `overlap`/`too_old`/`bad_range`/`future` → dropped with a warning; no connection or signed out → stays queued | `queuedOutcome()`; `punch()` and `flushRef` in `clock-app.tsx`; `offlinePunch()` on the server |
| **Shift** (per person) | `out` → `in` → `out` | `togglePunch` with an explicit `action`; the `one_open_punch` unique index |
| **Time-off request** | `pending` → `approved` / `denied` (admin); `approved` / `denied` → `pending` (admin, "Undo"); cancel = delete (owner while pending, or approved until the day passes; admin any time) | `ptoActions()` used by `decidePto`, `cancelPto` and the buttons |
| **Role** | `employee` ⇄ `admin`, never zero admins, first profile is admin | `canSetRole()` in `setRole`; `ensureProfile()` |
| **Invitation** | `open` → `accepted`; `open` → `expired` after 14 days → `open` again on "Send again"; remove = delete | `inviteState()` used by `acceptInvite`, `signInInfo` and the Team tab |
| **Federal holiday** | `open` ⇄ `off` (admin switch). Off is an ordinary `holidays` row, so the banner, calendar and delete all treat it like any closure | `addHoliday` / `deleteHoliday` |
| **Section** | one of `VIEWS`; admin-only ones (`team`, `invite`, `reports`) fall back to `clock` for employees, including when typed into the address | `viewFor()`; `go()` in `clock-app.tsx` |
| **Sign-in form** | `in` ⇄ `up`; `in` → `forgot` → `sent`; an invitation link opens on `up` with the email locked | `Mode` in `auth-screen.tsx` |
| **Session** | `pending` → `signed_in` / `signed_out` when the server answers; `pending` → `offline_known` (no answer, this device remembers who was signed in: the clock opens) or `offline_unknown` (no answer, nobody remembered: "connect to sign in", no form); `offline_*` → `signed_in` / `signed_out` when the connection is back | `sessionState()` + `sessionUserId()`, used by `src/routes/index.tsx` |
| **Access** | `pending` → `active` (approve, or the invitation link) / `blocked` (deny); `active` ⇄ `blocked` (turn off access / restore). Only the very first account starts `active`. Nobody can turn off their own access or the last active admin | `ACCESS_NEXT`, `accessActions()`, `canSetAccess()`; server `setAccess`, `requireActive()` |
| **Sync** | `synced` ⇄ `offline` (a load fails / works); → `waiting` (a punch is queued, no connection) → `sending` → `synced`; `sending` → `blocked` when the server was reached but did not take the punch (signed out, server error) | `syncState()`; it alone picks the notice in `clock-app.tsx` |
| **Saving** | idle ⇄ saving, one save at a time | `act()` in `clock-app.tsx` |

```mermaid
stateDiagram-v2
  [*] --> booting
  booting --> ready: LOADED
  booting --> failed: FAILED
  booting --> stale: RESTORED
  failed --> stale: RESTORED
  failed --> ready: LOADED
  ready --> stale: FAILED
  stale --> ready: LOADED
```

Things worth knowing:

- **Clock in/out names its direction.** The screen sends `action: "in"` or `"out"`. If the shift is already in that state the server answers `already_in` / `already_out` and changes nothing. A stale screen, a second device or a double tap can therefore never flip a shift the wrong way. (`togglePunch` still flips when no `action` is sent, only so a page loaded before this change keeps working. Always send `action`.)
- **`failed` and `stale` are different.** `failed` means nothing has loaded yet: a full card with "Try again". `stale` means a later refresh failed: the last good data stays on screen under a "No connection" notice.
- **One save at a time.** `act()` ignores a second save while one is running and resolves `true` only when the save worked, so forms clear only on success. After a refused save it reloads, because a refusal usually means the screen was out of date.
- **Newest answer wins.** Every load and save takes a ticket; an answer that is no longer the newest request is dropped, so a slow background refresh cannot paint over the result of a save.
- **A decided PTO request must be reopened before it can be decided again.** If two admins act on the same request, the second gets the `changed` error and fresh data instead of silently overwriting the first.
- **An invitation link only works for the address it was sent to.** The token rides in `sessionStorage` (`tc-invite`) from the link to the first load after sign-up, where `acceptInvite` checks it against the signed-in email and applies the role. Signing up is still open to anyone with the app's address; they join as an employee and see only their own data.
- **Password reset** is Better Auth's own flow (one-hour, single-use token). The form answers the same way whether or not the address has an account. Saving a new password ends other sessions; a device already signed in notices within about five minutes.
- **Federal holidays are computed, not stored.** Only the admin's "off" decision is saved, under the holiday's English name; the screen shows it translated.
- **Offline punches.** `punch()` tries the server for up to 8 seconds; if it can't reach it, the tap goes into the queue (`tc-queue:<userId>` in `localStorage`) stamped with the device time corrected by the last known server-clock gap. While anything is queued, new taps queue behind it so they arrive in order. The queue is sent oldest first after every good load, on the browser's `online` event, every 20 seconds while waiting, and on **Send now**. The server (`offlinePunch`) accepts a time no more than 2 minutes ahead and no more than `OFFLINE_MAX_DAYS` (7) back, refuses a clock-in that overlaps a finished shift, and sets `late = true`. A punch that already happened (`already_in`/`already_out`) is dropped silently; this is also why a slow request that both timed out and got through is harmless. The screen shows server data plus the queue (`withQueued()`), so the button, elapsed time and hours stay right offline. The pay report flags `late` shifts as `data-missed="late"`.
- **Opening offline.** Every good load is saved (`tc-last-snapshot`) and so is the signed-in person (`tc-last-user`). If the session check can't reach the server (`unreachable` from `useCurrentUserState`), `index.tsx` opens the clock for the remembered person, and the first failed load opens on the saved data as `stale`. Signing out clears both; queued punches are kept and sent the next time that person signs in on the device. Nothing saved on the device is trusted by the server.
- **`waiting` and `blocked` are different.** `waiting` means no connection: the notice says so and the app retries by itself. `blocked` means the server answered but did not take the punch, usually an expired sign-in: the notice says to tap Send now or sign in again, and does not blame the internet. Derive what to show from `syncState()`; do not test `status`, the queue length or flags separately in a component.
- **Clock-in rules** (`work-sites.ts`). Each person has one, set in Team (`setClockRule`): `anywhere` (default, no location), `remote` (location saved), `onsite` (must be inside a work site; location checked and saved). `onsite` checks both clock in and clock out. The screen runs `siteCheck()` first so it can say "You're about 1.0 mi from Main shop"; the server runs the same check in `checkPlace()` before recording and refuses with `need_location`, `off_site`, `rough_location` or `no_sites`. Inside means within the radius plus up to 75 m of the phone's own accuracy; a reading rougher than 500 m that might be inside asks for a better one instead of saying too far. Punches always ask the phone for a fresh reading (`maximumAge: 0`), so someone who just walked in is not judged on where they were. An admin punching for someone, Clock out from Team, and Add shift are never checked, which is how a person who left without clocking out gets fixed. Offline punches are checked when they arrive and dropped with a warning if off site. `setRemote` and `profiles.remote` are kept for pages loaded before this change and stay in step with `clock_rule`.
- **Remote worker locations.** For `remote` and `onsite` people, their own Clock in / Clock out first reads the device location once (`getLocation()`, up to 10 seconds, high accuracy), then punches. The punch time is the tap, not the end of the wait. The location is never read at any other time, and never for people who are not remote or when an admin punches for someone else. If the reading fails, the punch still goes through and the reason is saved (`denied`, `unavailable`, `timeout`, `unsupported`); the person sees a message saying how to fix it, and the pay report lists the shift as `noloc`. GPS works without internet, so queued offline punches carry their location too. Every shift row shows **Clock in: view on map** / **Clock out: view on map** (a Google Maps link to the pin) with the accuracy, and the shifts download has **Clock-in location** and **Clock-out location** columns. The server keeps only readings in range, rounded to about a meter.
- **Changing shift times** (`updatePunch`, any admin). Team → person → **Edit** on a shift. Same checks as Add shift (end after start, at most 16 hours, nothing in the future) plus **no overlap** with that person's other shifts (`refuseOverlap`, also used by Add shift now). An open shift may keep an empty end, so the start can be fixed while they stay on the clock; a finished shift always needs an end. The first edit keeps the original times in `orig_*`; later edits keep them, so "was" always shows what the person punched. The note "Changed by <admin> · was <times>" shows to the admin and on the employee's own shift (`edited_by_name` comes with the shift, since employees don't load the team list). The shifts download has a **Changed by** column.
- **Every server action starts with `requireActive()` or `requireAdmin()`** (which includes it). The only exceptions are `loadClock` (returns just the person, with no team data, when not active), `acceptInvite` (how an invited person becomes active) and `signInInfo` (needs the invitation token). Add new actions the same way.
- **What stays on the device.** The offline copy (`tc-last-snapshot`) holds only the person's own data (`ownSnapshot()`): never other people, their locations or emails, or invitation links, even on an admin's phone.
- **Spreadsheet downloads** write any text starting with `=`, `+`, `-`, `@`, tab or return with a leading `'`, so a name can't run as a formula in Excel or Sheets.
- **Offline is not signed out.** A failed session check never shows the sign-in form: the form cannot work without the server. Use `sessionState()`; do not branch on `user === null` alone.
- **Confirm-before-delete** states are small local `id | null` values in the component that owns the list (`confirmId`, `confirmHoliday`, `confirmPto`, `confirm`). They are deliberately not in the shared module.

### Reading state from outside (tests, agents, debugging)

The root element of the signed-in app carries the live state. Wait on these instead of sleeping:

| Attribute | Values |
|---|---|
| `data-status` | `booting`, `failed`, `ready`, `stale` |
| `data-busy` | `true`, `false` |
| `data-view` | `clock`, `timeoff`, `settings`, `calendar`, `daysoff`, `team`, `invite`, `reports` (replaces the old `data-tab`) |
| `data-role` | `admin`, `employee` |
| `data-shift` | `in`, `out` |
| `data-queued` | Number of punches waiting on this device (`0` when none) |
| `data-sync` | `synced`, `offline`, `waiting`, `sending`, `blocked` |
| `data-locating` | `true` while a remote or on-site worker's tap is reading the location |

The `<html>` element carries `data-session`: `pending`, `signed_in`, `signed_out`, `offline_known`, `offline_unknown`. The offline sign-in card is `#offline-signin`.

Example: `[data-status="ready"][data-busy="false"]`. PTO decision buttons carry `data-action="approve" | "deny" | "reopen"`. Federal switches carry `data-federal="thanksgiving"` (and so on) with `role="switch"`; invitation rows carry `data-invite="<email>"`; the sign-in form carries `data-mode`. Settings: each choice is a native radio inside `fieldset[data-setting="scheme|mode|text|density|motion|language"]`, plus `#reset-settings`. Menu links carry `data-nav="<section>"` (in `aside` on wide screens, in `#menu-drawer` after clicking `#menu-btn` on phones). Company days off: `#days-off` (rows carry `data-day-off="YYYY-MM-DD"`), `#add-day-off`, `#day-off-date`. Stable ids: `#invite`, `#invite-email`, `#federal-holidays`, `#forgot-link`, `#clock-btn`, `#pto-request`, `#pto-day`, `#pto-note`, `#pay-period-note`, `#pto-days-left`, `#reports` (with `data-report-status` = `loading` / `ready` / `failed`), `#report-period`, `#report-table` (rows carry `data-report-row="<email>"`, the total cell `data-total`), `#missed-punches` (items carry `data-missed="open|long|noloc|late|manual"`), `#queued-notice` (with its **Send now** button), `data-access` on the app root (`pending`, `active`, `blocked`), `#access-notice`, Team `#waiting-approval` (rows `[data-waiting="<email>"]`), `#access-off` (rows `[data-access-off="<email>"]`), the confirm button `[data-turn-off="<userId>"]`, `[data-person-email="<userId>"]`, the name form `[data-name-form="<userId>"]`, `#remote-note`, `#onsite-note`, the Team rule radios `fieldset[data-clock-rule="<userId>"] input[value="anywhere|remote|onsite"]`, Work sites `#work-sites` (rows `[data-site="<name>"]`), `#onsite-people`, `#add-site`, `#site-name`, `#site-here`, `#site-coords`, `#site-radius`, shift locations `[data-place="in|out"]` with `data-place-status="pinned|denied|unavailable|timeout|unsupported"`, shift rows' `[data-punch="pending|late"]`, `#download-hours`, `#download-shifts`, `input[data-allowance]`, `#holiday-name`, `#auth-submit`, `#name`, `#email`, `#password`. Prefer these to visible text, which changes with the language.

---

## 5. Server functions (`src/lib/timeclock.functions.ts`)

Every function runs behind `authMiddleware`, takes the caller's id from the session (never from the request), and reads the caller's role from the database. Admin-only functions call `requireAdmin()`.

- Writes return `{ ok: true, data: Snapshot }` or `{ ok: false, error: code }`. Add new codes to `CODES` **and** to `ERROR_KEYS` in `i18n.tsx`, with text in both languages.
- `signInInfo` is the one function without sign-in: it tells the sign-in screen whether email works and which address an invitation link is for.
- `loadClock` returns the `Snapshot` (admins also get `invites`; everyone gets `emailReady`): employees get only their own profile, shifts and requests; admins get everyone's. `offDays` (approved time off, no notes) and `holidays` go to everyone.
- Clock in/out uses the database clock (`now()`), so a wrong phone clock cannot change a punch. The one exception is a punch sent late from the offline queue (`at` is set): it uses the tap time, checked by `offlinePunch()` and marked `late` for review.

---

## 6. Running and checking

```
npm install
npm run dev          # http://127.0.0.1:8080, embedded database, real sign-up works
npm run typecheck
npm run lint
```

Unit tests for the app code:

```
node --experimental-strip-types --test src/lib/app-data/app-data.test.ts src/lib/app-data/readiness-schedule.test.ts src/lib/auth/gate-identity.test.ts src/lib/auth/sign-in-gate.test.ts src/lib/preview-path-prefix.test.ts src/lib/clock-machine.test.ts src/lib/federal-holidays.test.ts src/lib/pay-period.test.ts src/lib/appearance.test.ts src/lib/offline.test.ts src/lib/location.test.ts src/lib/work-sites.test.ts
```

`npm test` runs the scaffold's script tests first. Outside a Grok Build workspace 17 of those fail because they read `.grok/` files that are not in this repository, and `npm test` then stops before it reaches the app tests. Use the command above to run the app tests on their own.

---

## 7. Rules for changes

- Keep it simple for employees: one obvious button, no extra steps.
- **Every user-facing string goes in `en` and `es`** in `i18n.tsx`. The `es` table is typed against `en`, so a missing translation fails `npm run typecheck`.
- **Change flows in `clock-machine.ts`**, add a case to `clock-machine.test.ts`, and let the server and the screen both read the rule from there. Do not re-implement a rule in a component.
- Never trust the client for who someone is or what role they hold.
- Keep clock in/out on the database clock, and keep sending `action`. Only offline-queued punches carry a time, and they are always marked `late`.
- After changing `public/sw.js`, bump `CACHE` in it so old copies are dropped.

## 8. Known gaps

- There is no pay day, overtime rule, or holiday pay in the report. Week 1 and week 2 are shown separately so hours over 40 in a week are easy to spot.
- To fix a shift left open from an earlier day, an admin deletes it on the Team tab and adds the correct shift; "Clock them out" would end it at the current time.
- The report only covers the current and earlier pay periods.

- Emailed invitations and password reset need the two email variables above. Real delivery through Resend has not been tested.
- Federal holidays use the actual calendar date, not the "observed" weekday when one lands on a weekend.
- Anyone who knows the app's address can still create an employee account without an invitation.
- No CSV or payroll export, no overtime rules, no pay periods other than Monday–Sunday weeks.
- Two people signing up at the same instant as the very first accounts could both become admin. The Team tab can fix it.
- **Security notes for whoever hosts this.** `npm audit` still lists one advisory in Better Auth's database adapters (GHSA-44jh-23m7-hpcf, rate limits under concurrent requests when rate-limit storage is the database). This app keeps rate limits in memory, so it does not apply today; it is fixed by upgrading `better-auth` to 1.7.28 or later, which is outside the current version range and touches the pre-wired auth files, so do it on its own and test sign-in. Email addresses are not verified at sign-up, which is one reason new accounts wait for approval: approve only people you know. The app does not yet send `frame-ancestors` (the Grok preview needs framing); add it once that is not needed.
- The on-site check trusts the phone's reported location. A determined person with a fake-GPS app could get around it; the saved pin and accuracy on every shift are there so an admin can spot odd ones.
- A location is only as good as the phone's reading: indoors or with location set to "approximate" it can be off by hundreds of feet, which the accuracy note shows. A person can also turn location off for the site; the punch still counts and is flagged.
- Tell remote workers their location is recorded at clock in and out (the app says so on their clock screen), and check any local notice rules that apply.
- Offline, only Clock in / Clock out work. Time off, Team, Reports and other saves need the internet and say so.
- An offline punch is stamped with the device's clock, corrected by the gap seen at the last good load. A device clock changed while offline would shift it, which is why these punches are flagged for review.
- The app opens offline only on a device that has opened it online at least once since this change, and only on the main page (sign-in and password reset need the internet).

## 9. Test status

- App unit tests: 105 of 105 pass, including the access machine, the device copy holding only the person's own data, formula-safe downloads, work sites (`work-sites.test.ts`: distance, inside/outside, accuracy slack, rough readings, pasted coordinates), remote locations (`location.test.ts`, the `noloc` report flag, queued locations), the offline queue, the RESTORED screen move, and the sync and session machines (state machines including sections, federal holiday dates, pay periods and the report, display settings including the boot script).
- End to end, in a headless browser on Central time against `npm run dev` with real sign-up and the embedded database, on 2026-11-10: 109 of 109. On 2026-11-13, with offline support: 135 of 135 against `npm run dev`, plus the 27-check offline suite against the built app (`vite build` + `vite preview`), which covers a reload with no internet through the service worker.
  - Display settings: all three schemes in light and dark, text sizes, spacing, motion, language, arrow keys between choices, saved across a reload, applied before first paint, the sign-in screen, reset, and no sideways scrolling on any section at extra large text with roomy spacing on a phone.
  - Sections and menu, Company days off, pay periods and reports, invitations, sign-in and password reset, clock in/out, time off, lost connection and sign-in errors.
- Not tested: real email delivery, a deployed build on Neon, Google / X sign-in.
