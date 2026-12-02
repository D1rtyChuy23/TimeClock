import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import {
  ACCESS_NEXT,
  INVITE_DAYS,
  OFFLINE_MAX_DAYS,
  PTO_NEXT,
  canPto,
  canSetAccess,
  parseAccess,
  type Access,
  type AccessAction,
  canSetRole,
  inviteState,
  type PtoAction,
  type PtoStatus,
} from "@/lib/clock-machine";
import type { Sql } from "@/lib/db";
import { PTO_DAY_HOURS } from "@/lib/pay-period";
import { parseLocation, parseMiss, type LocationMiss, type PunchLocation } from "@/lib/location";
import { parseClockRule, readsLocation, siteCheck, type ClockRule, type WorkSite } from "@/lib/work-sites";

export type Role = "admin" | "employee";

export type Profile = {
  userId: string;
  fullName: string;
  email: string;
  role: Role;
  ptoAllowance: number;
  /** Where they may clock in and out from (work-sites.ts). Set by an admin. */
  clockRule: ClockRule;
  /** pending (waiting for an admin), active, or blocked (access turned off). Access machine in clock-machine.ts. */
  access: Access;
  createdAt: string;
};

export type Punch = {
  id: number;
  userId: string;
  clockIn: string;
  clockOut: string | null;
  manual: boolean;
  /** Tapped while the device was offline and sent later (offline.ts). */
  late: boolean;
  createdBy: string | null;
  /** Where a remote worker clocked in / out (location.ts). Null when not recorded. */
  inLoc: PunchLocation | null;
  outLoc: PunchLocation | null;
  /** Why a remote worker's location is missing, when the device couldn't give one. */
  inLocMiss: LocationMiss | null;
  outLocMiss: LocationMiss | null;
  /** Set when an admin changed the times (updatePunch): who, when, and what it said before. */
  editedBy: string | null;
  /** The admin's name, so an employee (who doesn't see the team list) knows who changed it. */
  editedByName: string | null;
  editedAt: string | null;
  origIn: string | null;
  origOut: string | null;
  /** Client only: still waiting on this device to be sent. */
  pending?: boolean;
};

export type PtoRequest = {
  id: number;
  userId: string;
  day: string;
  hours: number;
  note: string | null;
  status: "pending" | "approved" | "denied";
  decidedBy: string | null;
  createdAt: string;
};

export type Holiday = { day: string; name: string };

/** Approved time off everyone can see. Notes stay off this list. */
export type OffDay = {
  id: number;
  userId: string;
  fullName: string;
  day: string;
  hours: number;
};

/** An invitation that has not been accepted yet. Admins only. */
export type Invite = {
  id: number;
  email: string;
  role: Role;
  /** Goes in the link: `/?invite=<token>`. */
  token: string;
  createdAt: string;
  expiresAt: string;
};

export type Snapshot = {
  me: Profile;
  people: Profile[];
  /** Open invitations (admins only; empty for employees). */
  invites: Invite[];
  /** Whether the server can send email. When false, invitations are shared by copying the link. */
  emailReady: boolean;
  punches: Punch[];
  pto: PtoRequest[];
  holidays: Holiday[];
  offDays: OffDay[];
  /** Places on-site people must be inside to clock in or out (work-sites.ts). */
  sites: WorkSite[];
  serverNow: string;
};

export type ClockResult = { ok: true; data: Snapshot } | { ok: false; error: string };

const CODES = new Set([
  "not_allowed",
  "not_found",
  "too_long",
  "bad_range",
  "future",
  "bad_hours",
  "bad_day",
  "bad_note",
  "bad_name",
  "last_admin",
  "duplicate",
  "not_open",
  "already_in",
  "already_out",
  "need_location",
  "off_site",
  "rough_location",
  "no_sites",
  "bad_site",
  "no_access",
  "self_access",
  "overlap",
  "too_old",
  "changed",
  "bad_email",
  "already_member",
  "email_failed",
  "bad_invite",
  "invite_email",
  "error",
]);

function fail(error: string): ClockResult {
  return { ok: false, error: CODES.has(error) ? error : "error" };
}

function asRecord(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== "object") return {};
  return v as Record<string, unknown>;
}

function num(v: unknown): number {
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "") return Number(v);
  return Number.NaN;
}

function iso(v: unknown): string | null {
  if (v == null) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
  if (typeof v === "string") {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}

function dayStr(v: unknown): string {
  if (typeof v === "string") return v.slice(0, 10);
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  return "";
}

function isDay(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function mapProfile(row: Record<string, unknown>): Profile {
  const role = row.role === "admin" ? "admin" : "employee";
  return {
    userId: String(row.user_id),
    fullName: String(row.full_name ?? ""),
    email: String(row.email ?? ""),
    role,
    ptoAllowance: num(row.pto_allowance) || 0,
    clockRule: parseClockRule(row.clock_rule),
    access: parseAccess(row.access),
    createdAt: iso(row.created_at) ?? new Date().toISOString(),
  };
}

function mapPunch(row: Record<string, unknown>): Punch {
  return {
    id: num(row.id),
    userId: String(row.user_id),
    clockIn: iso(row.clock_in) ?? new Date(0).toISOString(),
    clockOut: iso(row.clock_out),
    manual: row.manual === true || row.manual === "t" || row.manual === "true",
    late: row.late === true || row.late === "t" || row.late === "true",
    createdBy: row.created_by == null ? null : String(row.created_by),
    inLoc: row.in_lat == null ? null : parseLocation({ lat: row.in_lat, lng: row.in_lng, acc: row.in_acc ?? 0 }),
    outLoc: row.out_lat == null ? null : parseLocation({ lat: row.out_lat, lng: row.out_lng, acc: row.out_acc ?? 0 }),
    inLocMiss: parseMiss(row.in_loc_miss),
    outLocMiss: parseMiss(row.out_loc_miss),
    editedBy: row.edited_by == null ? null : String(row.edited_by),
    editedByName: row.edited_by_name == null ? null : String(row.edited_by_name),
    editedAt: row.edited_at == null ? null : iso(row.edited_at),
    origIn: row.edited_at == null || row.orig_clock_in == null ? null : iso(row.orig_clock_in),
    origOut: row.edited_at == null || row.orig_clock_out == null ? null : iso(row.orig_clock_out),
  };
}

function mapPto(row: Record<string, unknown>): PtoRequest {
  const status = row.status === "approved" || row.status === "denied" ? row.status : "pending";
  const note = row.note == null || row.note === "" ? null : String(row.note);
  return {
    id: num(row.id),
    userId: String(row.user_id),
    day: dayStr(row.day),
    hours: num(row.hours),
    note,
    status,
    decidedBy: row.decided_by == null ? null : String(row.decided_by),
    createdAt: iso(row.created_at) ?? new Date().toISOString(),
  };
}

async function sqlClient(): Promise<Sql> {
  const { getSql } = await import("@/lib/db");
  return getSql();
}

async function ensureProfile(sql: Sql, userId: string): Promise<Profile> {
  const users = await sql<Record<string, unknown>>`
    select id, name, email from "user" where id = ${userId}
  `;
  const user = users[0];
  if (!user) throw new Error("not_found");
  const name = String(user.name ?? "").trim().slice(0, 80);
  const email = String(user.email ?? "").slice(0, 200);
  const rows = await sql<Record<string, unknown>>`
    insert into profiles (user_id, full_name, email, role, access)
    select ${userId}, ${name}, ${email},
      case when exists (select 1 from profiles where role = 'admin') then 'employee' else 'admin' end,
      -- Only the very first account starts active; everyone else waits for an admin or an invitation.
      case when exists (select 1 from profiles) then 'pending' else 'active' end
    on conflict (user_id) do update set
      email = excluded.email,
      full_name = case when profiles.full_name = '' then excluded.full_name else profiles.full_name end
    returning user_id, full_name, email, role, pto_allowance, clock_rule, access, created_at
  `;
  return mapProfile(rows[0]);
}

async function snapshot(sql: Sql, userId: string): Promise<Snapshot> {
  const me = await ensureProfile(sql, userId);
  // Waiting for approval or turned off: nothing about the team, only who they are.
  if (me.access !== "active") {
    return {
      me,
      people: [me],
      invites: [],
      emailReady: false,
      sites: [],
      punches: [],
      pto: [],
      holidays: [],
      offDays: [],
      serverNow: new Date().toISOString(),
    };
  }
  const admin = me.role === "admin";
  const people = admin
    ? (await sql<Record<string, unknown>>`
        select user_id, full_name, email, role, pto_allowance, clock_rule, access, created_at
        from profiles order by full_name asc, email asc
      `).map(mapProfile)
    : [me];
  const punchRows = admin
    ? await sql<Record<string, unknown>>`
        select id, user_id, clock_in, clock_out, manual, late, created_by,
          in_lat, in_lng, in_acc, in_loc_miss, out_lat, out_lng, out_acc, out_loc_miss,
          edited_by, edited_at, orig_clock_in, orig_clock_out,
          (select coalesce(nullif(pr.full_name, ''), pr.email) from profiles pr where pr.user_id = punches.edited_by) as edited_by_name
        from punches
        where clock_in >= now() - interval '90 days'
           or clock_out is null
           or clock_out >= now() - interval '90 days'
        order by clock_in desc
      `
    : await sql<Record<string, unknown>>`
        select id, user_id, clock_in, clock_out, manual, late, created_by,
          in_lat, in_lng, in_acc, in_loc_miss, out_lat, out_lng, out_acc, out_loc_miss,
          edited_by, edited_at, orig_clock_in, orig_clock_out,
          (select coalesce(nullif(pr.full_name, ''), pr.email) from profiles pr where pr.user_id = punches.edited_by) as edited_by_name
        from punches
        where user_id = ${userId}
          and (
            clock_in >= now() - interval '90 days'
            or clock_out is null
            or clock_out >= now() - interval '90 days'
          )
        order by clock_in desc
      `;
  const ptoRows = admin
    ? await sql<Record<string, unknown>>`
        select id, user_id, day, hours, note, status, decided_by, created_at
        from pto_requests
        where day >= date_trunc('year', current_date)::date
           or status = 'pending'
        order by day desc, id desc
      `
    : await sql<Record<string, unknown>>`
        select id, user_id, day, hours, note, status, decided_by, created_at
        from pto_requests
        where user_id = ${userId}
          and (day >= date_trunc('year', current_date)::date or status = 'pending')
        order by day desc, id desc
      `;
  const holidayRows = await sql<Record<string, unknown>>`
    select day, name from holidays order by day asc
  `;
  const offRows = await sql<Record<string, unknown>>`
    select r.id, r.user_id, r.day, r.hours,
           coalesce(nullif(p.full_name, ''), p.email, '') as full_name
    from pto_requests r
    join profiles p on p.user_id = r.user_id
    where r.status = 'approved'
    order by r.day asc, full_name asc
  `;
  const sites = await loadSites(sql);
  const inviteRows = admin
    ? await sql<Record<string, unknown>>`
        select id, email, role, token, created_at, expires_at
        from invites where accepted_at is null order by created_at desc
      `
    : [];
  const { emailConfigured } = await import("@/lib/email.server");
  return {
    me,
    people,
    invites: inviteRows.map((row) => ({
      id: num(row.id),
      email: String(row.email),
      role: row.role === "admin" ? "admin" : "employee",
      token: String(row.token),
      createdAt: iso(row.created_at) ?? "",
      expiresAt: iso(row.expires_at) ?? "",
    })),
    emailReady: emailConfigured(),
    sites,
    punches: punchRows.map(mapPunch),
    pto: ptoRows.map(mapPto),
    holidays: holidayRows.map((row) => ({ day: dayStr(row.day), name: String(row.name ?? "") })),
    offDays: offRows.map((row) => ({
      id: num(row.id),
      userId: String(row.user_id),
      fullName: String(row.full_name ?? ""),
      day: dayStr(row.day),
      hours: num(row.hours),
    })),
    serverNow: new Date().toISOString(),
  };
}

/** The signed-in person, refused unless an admin approved them and their access is on. */
async function requireActive(sql: Sql, userId: string): Promise<Profile> {
  const me = await ensureProfile(sql, userId);
  if (me.access !== "active") throw new Error("no_access");
  return me;
}

async function requireAdmin(sql: Sql, userId: string): Promise<Profile> {
  const me = await requireActive(sql, userId);
  if (me.role !== "admin") throw new Error("not_allowed");
  return me;
}

function knownError(e: unknown): string | null {
  if (!(e instanceof Error)) return null;
  if (CODES.has(e.message)) return e.message;
  if (/duplicate key|unique constraint/i.test(e.message)) return "duplicate";
  return null;
}

async function run(userId: string, fn: (sql: Sql) => Promise<void>): Promise<ClockResult> {
  try {
    const sql = await sqlClient();
    await fn(sql);
    return { ok: true, data: await snapshot(sql, userId) };
  } catch (e) {
    const code = knownError(e);
    if (!code) console.error(e);
    return fail(code ?? "error");
  }
}

export const loadClock = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<Snapshot> => {
    const sql = await sqlClient();
    return snapshot(sql, context.userId);
  });

export const togglePunch = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((raw: unknown) => {
    const o = asRecord(raw);
    const target = typeof o.targetUserId === "string" ? o.targetUserId : "";
    const action = o.action === "in" || o.action === "out" ? o.action : "";
    // Set only for a punch that was tapped offline and is being sent now (offline.ts).
    const at = typeof o.at === "string" ? o.at : "";
    // Remote workers only (location.ts): where they were, or why that couldn't be read.
    const place: Place = { loc: parseLocation(o.loc), miss: parseMiss(o.locMiss) };
    return { targetUserId: target, action, at, place };
  })
  .handler(async ({ context, data }): Promise<ClockResult> => {
    return run(context.userId, async (sql) => {
      const me = await requireActive(sql, context.userId);
      const target = data.targetUserId && data.targetUserId !== context.userId ? data.targetUserId : context.userId;
      if (target !== context.userId && me.role !== "admin") throw new Error("not_allowed");
      if (data.at) {
        if (target !== context.userId || !data.action) throw new Error("not_allowed");
        await checkPlace(sql, me.clockRule, data.place);
        const id = await offlinePunch(sql, target, data.action === "in" ? "in" : "out", data.at);
        if (readsLocation(me.clockRule)) await savePlace(sql, id, data.action === "in" ? "in" : "out", data.place);
        return;
      }
      // Only someone punching for themselves has a location to give, and must be on site
      // if that is their rule. An admin punching for someone (or forcing them out) is not checked.
      const self = target === context.userId;
      if (self) await checkPlace(sql, me.clockRule, data.place);
      const place = self && readsLocation(me.clockRule) ? data.place : null;
      // Shift machine (clock-machine.ts): the screen names the direction. With no
      // action (a page loaded before this change) it still flips, as it used to.
      if (data.action !== "in") {
        const closed = await sql<{ id: number }>`
          update punches set clock_out = now()
          where user_id = ${target} and clock_out is null
          returning id
        `;
        if (closed.length > 0) {
          if (place) await savePlace(sql, num(closed[0].id), "out", place);
          return;
        }
        if (data.action === "out") throw new Error("already_out");
      }
      // one_open_punch makes a second open shift a no-op instead of an error.
      const opened = await sql<{ id: number }>`
        insert into punches (user_id, clock_in, manual, created_by)
        values (${target}, now(), false, ${context.userId})
        on conflict do nothing
        returning id
      `;
      if (opened.length === 0) throw new Error("already_in");
      if (place) await savePlace(sql, num(opened[0].id), "in", place);
    });
  });

type Place = { loc: PunchLocation | null; miss: LocationMiss | null };

async function loadSites(sql: Sql): Promise<WorkSite[]> {
  const rows = await sql<Record<string, unknown>>`select id, name, lat, lng, radius_m from work_sites order by name asc, id asc`;
  return rows.map((r) => ({ id: num(r.id), name: String(r.name ?? ""), lat: num(r.lat), lng: num(r.lng), radiusM: num(r.radius_m) }));
}

/** On-site rule (work-sites.ts): refuse a punch without a location, or away from every work site. */
async function checkPlace(sql: Sql, rule: ClockRule, place: Place): Promise<void> {
  if (rule !== "onsite") return;
  if (!place.loc) throw new Error("need_location");
  const result = siteCheck(place.loc, await loadSites(sql));
  if (!result.ok) throw new Error(result.reason);
}

/** Saves where a remote worker clocked in or out, or why the device couldn't say. */
async function savePlace(sql: Sql, punchId: number, action: "in" | "out", place: Place): Promise<void> {
  const { loc } = place;
  const miss = loc ? null : (place.miss ?? "unavailable");
  if (action === "in") {
    await sql`
      update punches set in_lat = ${loc?.lat ?? null}, in_lng = ${loc?.lng ?? null},
        in_acc = ${loc?.acc ?? null}, in_loc_miss = ${miss}
      where id = ${punchId}
    `;
  } else {
    await sql`
      update punches set out_lat = ${loc?.lat ?? null}, out_lng = ${loc?.lng ?? null},
        out_acc = ${loc?.acc ?? null}, out_loc_miss = ${miss}
      where id = ${punchId}
    `;
  }
}

/**
 * A punch tapped offline, stamped with the time it was tapped. Checked the same way an
 * admin's manual shift is, so a wrong device clock can't stamp the future or overlap
 * another shift. Marked `late` either way.
 */
async function offlinePunch(sql: Sql, userId: string, action: "in" | "out", atText: string): Promise<number> {
  const at = new Date(atText);
  if (Number.isNaN(at.getTime())) throw new Error("bad_range");
  if (at.getTime() > Date.now() + 120_000) throw new Error("future");
  if (at.getTime() < Date.now() - OFFLINE_MAX_DAYS * 86_400_000) throw new Error("too_old");
  const stamp = at.toISOString();
  if (action === "in") {
    const open = await sql`select id from punches where user_id = ${userId} and clock_out is null`;
    if (open.length > 0) throw new Error("already_in");
    const after = await sql`select id from punches where user_id = ${userId} and clock_out > ${stamp}`;
    if (after.length > 0) throw new Error("overlap");
    const opened = await sql<{ id: number }>`
      insert into punches (user_id, clock_in, manual, late, created_by)
      values (${userId}, ${stamp}, false, true, ${userId})
      on conflict do nothing
      returning id
    `;
    if (opened.length === 0) throw new Error("already_in");
    return num(opened[0].id);
  }
  const closed = await sql<{ id: number }>`
    update punches set clock_out = ${stamp}, late = true
    where user_id = ${userId} and clock_out is null and clock_in < ${stamp}
    returning id
  `;
  if (closed.length > 0) return num(closed[0].id);
  const open = await sql`select id from punches where user_id = ${userId} and clock_out is null`;
  throw new Error(open.length > 0 ? "bad_range" : "already_out");
}

export const forceOut = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((raw: unknown) => {
    const o = asRecord(raw);
    return { userId: typeof o.userId === "string" ? o.userId : "" };
  })
  .handler(async ({ context, data }): Promise<ClockResult> => {
    return run(context.userId, async (sql) => {
      await requireAdmin(sql, context.userId);
      if (!data.userId) throw new Error("not_found");
      const closed = await sql`
        update punches set clock_out = now()
        where user_id = ${data.userId} and clock_out is null
        returning id
      `;
      if (closed.length === 0) throw new Error("not_open");
    });
  });

export const requestPto = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((raw: unknown) => {
    const o = asRecord(raw);
    return {
      day: typeof o.day === "string" ? o.day : "",
      note: typeof o.note === "string" ? o.note : "",
    };
  })
  .handler(async ({ context, data }): Promise<ClockResult> => {
    return run(context.userId, async (sql) => {
      await requireActive(sql, context.userId);
      if (!isDay(data.day)) throw new Error("bad_day");
      const note = data.note.trim().slice(0, 200);
      if (data.note.trim().length > 200) throw new Error("bad_note");
      // PTO is taken in whole days, each paid as PTO_DAY_HOURS. One request per day.
      const taken = await sql`
        select id from pto_requests
        where user_id = ${context.userId} and day = ${data.day} and status <> 'denied'
      `;
      if (taken.length > 0) throw new Error("duplicate");
      await sql`
        insert into pto_requests (user_id, day, hours, note, status)
        values (${context.userId}, ${data.day}, ${PTO_DAY_HOURS}, ${note || null}, 'pending')
      `;
    });
  });

export const cancelPto = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((raw: unknown) => ({ id: num(asRecord(raw).id) }))
  .handler(async ({ context, data }): Promise<ClockResult> => {
    return run(context.userId, async (sql) => {
      const me = await requireActive(sql, context.userId);
      const rows = await sql<Record<string, unknown>>`
        select id, user_id, status, day from pto_requests where id = ${data.id}
      `;
      const row = rows[0];
      if (!row) throw new Error("not_found");
      // The server does not know the person's time zone, so "today" here is UTC
      // yesterday: nobody is refused a cancel their own screen still offers.
      const cutoff = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
      const who = {
        owner: String(row.user_id) === context.userId,
        admin: me.role === "admin",
        daysUntil: Math.round((Date.parse(dayStr(row.day)) - Date.parse(cutoff)) / 86_400_000),
      };
      if (!canPto("cancel", mapPto(row).status, who)) throw new Error("not_allowed");
      await sql`delete from pto_requests where id = ${data.id}`;
    });
  });

export const decidePto = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((raw: unknown) => {
    const o = asRecord(raw);
    const status = o.status === "approved" || o.status === "denied" || o.status === "pending" ? o.status : "";
    return { id: num(o.id), status };
  })
  .handler(async ({ context, data }): Promise<ClockResult> => {
    return run(context.userId, async (sql) => {
      await requireAdmin(sql, context.userId);
      const action = (Object.keys(PTO_NEXT) as Array<Exclude<PtoAction, "cancel">>).find(
        (a) => PTO_NEXT[a] === data.status,
      );
      if (!action) throw new Error("not_allowed");
      const found = await sql<{ status: PtoStatus }>`select status from pto_requests where id = ${data.id}`;
      if (found.length === 0) throw new Error("not_found");
      // Someone else already decided it: refuse instead of silently overwriting.
      if (!canPto(action, found[0].status, { owner: false, admin: true, daysUntil: 0 })) {
        throw new Error("changed");
      }
      const rows = await sql`
        update pto_requests
        set status = ${data.status}, decided_by = ${data.status === "pending" ? null : context.userId}
        where id = ${data.id} and status = ${found[0].status}
        returning id
      `;
      if (rows.length === 0) throw new Error("changed");
    });
  });

export const setAllowance = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((raw: unknown) => {
    const o = asRecord(raw);
    // `days` is what the screen sends. `hours` is still read so a page loaded before this change keeps working.
    const hours = o.days !== undefined ? num(o.days) * PTO_DAY_HOURS : num(o.hours);
    return { userId: typeof o.userId === "string" ? o.userId : "", hours };
  })
  .handler(async ({ context, data }): Promise<ClockResult> => {
    return run(context.userId, async (sql) => {
      await requireAdmin(sql, context.userId);
      if (!data.userId) throw new Error("not_found");
      // profiles.pto_allowance is stored in hours (days x PTO_DAY_HOURS).
      if (!Number.isFinite(data.hours) || data.hours < 0 || data.hours > 999.99) throw new Error("bad_hours");
      const hours = Math.round(data.hours * 100) / 100;
      const rows = await sql`
        update profiles set pto_allowance = ${hours} where user_id = ${data.userId} returning user_id
      `;
      if (rows.length === 0) throw new Error("not_found");
    });
  });

export const setRole = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((raw: unknown) => {
    const o = asRecord(raw);
    const role = o.role === "admin" || o.role === "employee" ? o.role : "";
    return { userId: typeof o.userId === "string" ? o.userId : "", role };
  })
  .handler(async ({ context, data }): Promise<ClockResult> => {
    return run(context.userId, async (sql) => {
      await requireAdmin(sql, context.userId);
      if (!data.userId || (data.role !== "admin" && data.role !== "employee")) throw new Error("not_allowed");
      const left = await sql<{ n: number }>`
        select count(*) as n from profiles where role = 'admin' and user_id <> ${data.userId}
      `;
      if (!canSetRole(data.role, num(left[0]?.n))) throw new Error("last_admin");
      const rows = await sql`
        update profiles set role = ${data.role} where user_id = ${data.userId} returning user_id
      `;
      if (rows.length === 0) throw new Error("not_found");
    });
  });

/** Admin: mark a person as a remote worker, so their clock in / out saves where they were. */
export const setRemote = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((raw: unknown) => {
    const o = asRecord(raw);
    return { userId: typeof o.userId === "string" ? o.userId : "", remote: o.remote === true };
  })
  .handler(async ({ context, data }): Promise<ClockResult> => {
    return run(context.userId, async (sql) => {
      await requireAdmin(sql, context.userId);
      if (!data.userId) throw new Error("not_found");
      const rows = await sql`
        update profiles set remote = ${data.remote}, clock_rule = ${data.remote ? "remote" : "anywhere"}
        where user_id = ${data.userId} returning user_id
      `;
      if (rows.length === 0) throw new Error("not_found");
    });
  });

/** Admin: approve a new account, deny it, turn off access for someone who left, or restore it (access machine). */
export const setAccess = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((raw: unknown) => {
    const o = asRecord(raw);
    const action = (["approve", "deny", "block", "restore"] as const).find((a) => a === o.action) ?? null;
    return { userId: typeof o.userId === "string" ? o.userId : "", action };
  })
  .handler(async ({ context, data }): Promise<ClockResult> => {
    return run(context.userId, async (sql) => {
      await requireAdmin(sql, context.userId);
      const action: AccessAction | null = data.action;
      if (!action) throw new Error("not_allowed");
      const rows = await sql<Record<string, unknown>>`select role, access from profiles where user_id = ${data.userId}`;
      if (!rows[0]) throw new Error("not_found");
      const target = { access: parseAccess(rows[0].access), admin: rows[0].role === "admin" };
      const others = await sql<{ n: number }>`
        select count(*) as n from profiles where role = 'admin' and access = 'active' and user_id <> ${data.userId}
      `;
      const self = data.userId === context.userId;
      if (!canSetAccess(action, target, self, num(others[0]?.n))) {
        throw new Error(self ? "self_access" : target.admin ? "last_admin" : "not_allowed");
      }
      await sql`update profiles set access = ${ACCESS_NEXT[action]} where user_id = ${data.userId}`;
      // Turned off while on the clock: close the shift now, so it doesn't run on.
      if (ACCESS_NEXT[action] === "blocked") {
        await sql`update punches set clock_out = now() where user_id = ${data.userId} and clock_out is null`;
      }
    });
  });

/** Admin: change how a person's name shows everywhere (Team, reports, downloads). Sign-in never overwrites it. */
export const setName = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((raw: unknown) => {
    const o = asRecord(raw);
    const name = typeof o.name === "string" ? o.name.replace(/\s+/g, " ").trim() : "";
    return { userId: typeof o.userId === "string" ? o.userId : "", name };
  })
  .handler(async ({ context, data }): Promise<ClockResult> => {
    return run(context.userId, async (sql) => {
      await requireAdmin(sql, context.userId);
      if (data.name.length < 1 || data.name.length > 80) throw new Error("bad_name");
      const rows = await sql`update profiles set full_name = ${data.name} where user_id = ${data.userId} returning user_id`;
      if (rows.length === 0) throw new Error("not_found");
    });
  });

/** Admin: where a person may clock in and out from: anywhere, anywhere with location saved, or only on site. */
export const setClockRule = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((raw: unknown) => {
    const o = asRecord(raw);
    return { userId: typeof o.userId === "string" ? o.userId : "", rule: parseClockRule(o.rule) };
  })
  .handler(async ({ context, data }): Promise<ClockResult> => {
    return run(context.userId, async (sql) => {
      await requireAdmin(sql, context.userId);
      if (!data.userId) throw new Error("not_found");
      const rows = await sql`
        update profiles set clock_rule = ${data.rule}, remote = ${data.rule !== "anywhere"}
        where user_id = ${data.userId} returning user_id
      `;
      if (rows.length === 0) throw new Error("not_found");
    });
  });

/** Admin: add a work site, a circle around a point that on-site people must be inside. */
export const addSite = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((raw: unknown) => {
    const o = asRecord(raw);
    return {
      name: typeof o.name === "string" ? o.name.trim() : "",
      lat: num(o.lat),
      lng: num(o.lng),
      radiusM: Math.round(num(o.radiusM)),
    };
  })
  .handler(async ({ context, data }): Promise<ClockResult> => {
    return run(context.userId, async (sql) => {
      await requireAdmin(sql, context.userId);
      if (data.name.length < 1 || data.name.length > 60) throw new Error("bad_name");
      const ok =
        Number.isFinite(data.lat) && Number.isFinite(data.lng) && Math.abs(data.lat) <= 90 && Math.abs(data.lng) <= 180 &&
        !(data.lat === 0 && data.lng === 0) && data.radiusM >= 30 && data.radiusM <= 5000;
      if (!ok) throw new Error("bad_site");
      await sql`
        insert into work_sites (name, lat, lng, radius_m)
        values (${data.name}, ${Math.round(data.lat * 1e6) / 1e6}, ${Math.round(data.lng * 1e6) / 1e6}, ${data.radiusM})
      `;
    });
  });

export const deleteSite = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((raw: unknown) => ({ id: num(asRecord(raw).id) }))
  .handler(async ({ context, data }): Promise<ClockResult> => {
    return run(context.userId, async (sql) => {
      await requireAdmin(sql, context.userId);
      const rows = await sql`delete from work_sites where id = ${data.id} returning id`;
      if (rows.length === 0) throw new Error("not_found");
    });
  });

export const deletePunch = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((raw: unknown) => ({ id: num(asRecord(raw).id) }))
  .handler(async ({ context, data }): Promise<ClockResult> => {
    return run(context.userId, async (sql) => {
      await requireAdmin(sql, context.userId);
      const rows = await sql`delete from punches where id = ${data.id} returning id`;
      if (rows.length === 0) throw new Error("not_found");
    });
  });

export const addPunch = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((raw: unknown) => {
    const o = asRecord(raw);
    return {
      userId: typeof o.userId === "string" ? o.userId : "",
      clockIn: typeof o.clockIn === "string" ? o.clockIn : "",
      clockOut: typeof o.clockOut === "string" ? o.clockOut : "",
    };
  })
  .handler(async ({ context, data }): Promise<ClockResult> => {
    return run(context.userId, async (sql) => {
      await requireAdmin(sql, context.userId);
      const start = new Date(data.clockIn);
      const end = new Date(data.clockOut);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
        throw new Error("bad_range");
      }
      const hours = (end.getTime() - start.getTime()) / 3_600_000;
      if (hours > 16) throw new Error("too_long");
      if (end.getTime() > Date.now() + 120_000) throw new Error("future");
      const who = await sql`select user_id from profiles where user_id = ${data.userId}`;
      if (who.length === 0) throw new Error("not_found");
      await refuseOverlap(sql, data.userId, start, end, null);
      await sql`
        insert into punches (user_id, clock_in, clock_out, manual, created_by)
        values (${data.userId}, ${start.toISOString()}, ${end.toISOString()}, true, ${context.userId})
      `;
    });
  });

/** A shift for this person that shares any time with [start, end), other than `exceptId`. Open shifts run until now. */
async function refuseOverlap(sql: Sql, userId: string, start: Date, end: Date | null, exceptId: number | null): Promise<void> {
  const rows = await sql`
    select id from punches
    where user_id = ${userId}
      and (${exceptId}::bigint is null or id <> ${exceptId}::bigint)
      and clock_in < ${end ? end.toISOString() : "infinity"}::timestamptz
      and coalesce(clock_out, now()) > ${start.toISOString()}::timestamptz
    limit 1
  `;
  if (rows.length > 0) throw new Error("overlap");
}

/**
 * Admin: change the times of a shift. An empty clock-out keeps a shift that is still
 * open on the clock. The first change keeps the original times for everyone to see.
 */
export const updatePunch = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((raw: unknown) => {
    const o = asRecord(raw);
    return {
      id: num(o.id),
      clockIn: typeof o.clockIn === "string" ? o.clockIn : "",
      clockOut: typeof o.clockOut === "string" ? o.clockOut : "",
    };
  })
  .handler(async ({ context, data }): Promise<ClockResult> => {
    return run(context.userId, async (sql) => {
      const me = await requireAdmin(sql, context.userId);
      const rows = await sql<Record<string, unknown>>`select user_id, clock_in, clock_out from punches where id = ${data.id}`;
      const row = rows[0];
      if (!row) throw new Error("not_found");
      const start = new Date(data.clockIn);
      const end = data.clockOut ? new Date(data.clockOut) : null;
      if (Number.isNaN(start.getTime()) || (end && Number.isNaN(end.getTime()))) throw new Error("bad_range");
      if (start.getTime() > Date.now() + 120_000) throw new Error("future");
      if (end) {
        if (end <= start) throw new Error("bad_range");
        if (end.getTime() > Date.now() + 120_000) throw new Error("future");
        if ((end.getTime() - start.getTime()) / 3_600_000 > 16) throw new Error("too_long");
      } else if (row.clock_out != null) {
        // Only a shift that is still open may stay open: a finished shift needs a clock-out.
        throw new Error("bad_range");
      }
      const unchanged =
        new Date(iso(row.clock_in) ?? "").getTime() === start.getTime() &&
        (row.clock_out == null ? end === null : !!end && new Date(iso(row.clock_out) ?? "").getTime() === end.getTime());
      if (unchanged) return;
      const userId = String(row.user_id);
      await refuseOverlap(sql, userId, start, end, data.id);
      // In an UPDATE every right-hand side sees the row as it was, so orig_* keep the times from before the first edit.
      await sql`
        update punches set
          orig_clock_in = case when edited_at is null then clock_in else orig_clock_in end,
          orig_clock_out = case when edited_at is null then clock_out else orig_clock_out end,
          clock_in = ${start.toISOString()},
          clock_out = ${end ? end.toISOString() : null},
          edited_by = ${me.userId},
          edited_at = now()
        where id = ${data.id}
      `;
    });
  });

export const addHoliday = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((raw: unknown) => {
    const o = asRecord(raw);
    return {
      day: typeof o.day === "string" ? o.day : "",
      name: typeof o.name === "string" ? o.name : "",
    };
  })
  .handler(async ({ context, data }): Promise<ClockResult> => {
    return run(context.userId, async (sql) => {
      await requireAdmin(sql, context.userId);
      const name = data.name.trim();
      if (!isDay(data.day)) throw new Error("bad_day");
      if (name.length < 1 || name.length > 60) throw new Error("bad_name");
      await sql`insert into holidays (day, name) values (${data.day}, ${name})`;
    });
  });

export const deleteHoliday = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((raw: unknown) => {
    const o = asRecord(raw);
    return { day: typeof o.day === "string" ? o.day : "" };
  })
  .handler(async ({ context, data }): Promise<ClockResult> => {
    return run(context.userId, async (sql) => {
      await requireAdmin(sql, context.userId);
      const rows = await sql`delete from holidays where day = ${data.day} returning day`;
      if (rows.length === 0) throw new Error("not_found");
    });
  });

// ---------------------------------------------------------------------------
// Invitations (invitation machine in clock-machine.ts)
// ---------------------------------------------------------------------------

/** Where this app is reachable, for links in emails. */
async function appOrigin(): Promise<string> {
  const { env } = await import("@/lib/env.server");
  const fixed = env("BETTER_AUTH_URL");
  if (fixed) return fixed.replace(/\/+$/, "");
  const { getRequestHeader } = await import("@tanstack/react-start/server");
  return getRequestHeader("origin") ?? "";
}

/** Create an invitation, or refresh the open one for the same address ("send again"). */
export const createInvite = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((raw: unknown) => {
    const o = asRecord(raw);
    const role = o.role === "admin" || o.role === "employee" ? o.role : "";
    return { email: typeof o.email === "string" ? o.email : "", role };
  })
  .handler(async ({ context, data }): Promise<ClockResult> => {
    return run(context.userId, async (sql) => {
      const me = await requireAdmin(sql, context.userId);
      const email = data.email.trim().toLowerCase();
      if (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("bad_email");
      if (data.role !== "admin" && data.role !== "employee") throw new Error("not_allowed");
      const member = await sql`select user_id from profiles where lower(email) = ${email}`;
      if (member.length > 0) throw new Error("already_member");
      const bytes = crypto.getRandomValues(new Uint8Array(24));
      const token = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
      const expires = new Date(Date.now() + INVITE_DAYS * 86_400_000).toISOString();
      await sql`delete from invites where lower(email) = ${email} and accepted_at is null`;
      await sql`
        insert into invites (email, role, token, invited_by, expires_at)
        values (${email}, ${data.role}, ${token}, ${context.userId}, ${expires})
      `;
      const { emailConfigured, inviteEmail, sendEmail } = await import("@/lib/email.server");
      if (!emailConfigured()) return; // the admin copies the link instead
      const link = `${await appOrigin()}/?invite=${token}`;
      // The invitation is saved either way, so a failed send still leaves a link to copy.
      if (!(await sendEmail(inviteEmail(email, me.fullName, link, INVITE_DAYS)))) throw new Error("email_failed");
    });
  });

export const removeInvite = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((raw: unknown) => ({ id: num(asRecord(raw).id) }))
  .handler(async ({ context, data }): Promise<ClockResult> => {
    return run(context.userId, async (sql) => {
      await requireAdmin(sql, context.userId);
      const rows = await sql`delete from invites where id = ${data.id} and accepted_at is null returning id`;
      if (rows.length === 0) throw new Error("not_found");
    });
  });

/** The signed-in person claims the invitation they arrived with, and gets its role. */
export const acceptInvite = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((raw: unknown) => {
    const o = asRecord(raw);
    return { token: typeof o.token === "string" ? o.token : "" };
  })
  .handler(async ({ context, data }): Promise<ClockResult> => {
    return run(context.userId, async (sql) => {
      const me = await ensureProfile(sql, context.userId);
      const rows = data.token
        ? await sql<Record<string, unknown>>`
            select id, email, role, accepted_at, expires_at from invites where token = ${data.token}
          `
        : [];
      const row = rows[0];
      if (!row) throw new Error("bad_invite");
      const state = inviteState({ acceptedAt: iso(row.accepted_at), expiresAt: iso(row.expires_at) ?? "" }, new Date());
      if (state !== "open") throw new Error("bad_invite");
      // The link alone is not enough: it only works for the address it was sent to.
      if (String(row.email).toLowerCase() !== me.email.toLowerCase()) throw new Error("invite_email");
      const role = row.role === "admin" ? "admin" : "employee";
      const left = await sql<{ n: number }>`
        select count(*) as n from profiles where role = 'admin' and user_id <> ${context.userId}
      `;
      if (canSetRole(role, num(left[0]?.n))) {
        await sql`update profiles set role = ${role} where user_id = ${context.userId}`;
      }
      // An invitation is an admin's approval in advance. It never undoes a turned-off access.
      await sql`update profiles set access = 'active' where user_id = ${context.userId} and access = 'pending'`;
      await sql`update invites set accepted_at = now() where id = ${num(row.id)}`;
    });
  });

/**
 * What the sign-in screen needs before anyone is signed in: whether password
 * reset by email works, and which address an invitation link is for.
 * No auth: it only answers for someone who already holds the link.
 */
export const signInInfo = createServerFn({ method: "GET" })
  .validator((raw: unknown) => {
    const o = asRecord(raw);
    return { token: typeof o.token === "string" ? o.token : "" };
  })
  .handler(async ({ data }): Promise<{ emailReady: boolean; invite: { email: string; open: boolean } | null }> => {
    const { emailConfigured } = await import("@/lib/email.server");
    const emailReady = emailConfigured();
    if (!data.token) return { emailReady, invite: null };
    const sql = await sqlClient();
    const rows = await sql<Record<string, unknown>>`
      select email, accepted_at, expires_at from invites where token = ${data.token}
    `;
    const row = rows[0];
    if (!row) return { emailReady, invite: { email: "", open: false } };
    const state = inviteState({ acceptedAt: iso(row.accepted_at), expiresAt: iso(row.expires_at) ?? "" }, new Date());
    return { emailReady, invite: { email: state === "open" ? String(row.email) : "", open: state === "open" } };
  });

// ---------------------------------------------------------------------------
// Payroll report (admins). The screen picks the pay period and does the math
// in `pay-period.ts`, in the shop's local time; this only fetches the rows.
// ---------------------------------------------------------------------------

export type ReportData = {
  people: Profile[];
  /** Every shift overlapping [from, to), plus any still open. */
  punches: Punch[];
  /** Approved time off from `yearStart` through `lastDay`. */
  pto: Array<{ userId: string; day: string; hours: number }>;
};
export type ReportResult = { ok: true; data: ReportData } | { ok: false; error: string };

export const loadReport = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((raw: unknown) => {
    const o = asRecord(raw);
    const text = (v: unknown) => (typeof v === "string" ? v : "");
    return { from: text(o.from), to: text(o.to), yearStart: text(o.yearStart), lastDay: text(o.lastDay) };
  })
  .handler(async ({ context, data }): Promise<ReportResult> => {
    try {
      const sql = await sqlClient();
      await requireAdmin(sql, context.userId);
      const from = Date.parse(data.from);
      const to = Date.parse(data.to);
      if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > 40 * 86_400_000) {
        throw new Error("bad_range");
      }
      if (!isDay(data.yearStart) || !isDay(data.lastDay)) throw new Error("bad_day");
      const people = await sql<Record<string, unknown>>`
        select user_id, full_name, email, role, pto_allowance, clock_rule, access, created_at
        from profiles where access <> 'pending' order by lower(full_name), email
      `;
      const punches = await sql<Record<string, unknown>>`
        select id, user_id, clock_in, clock_out, manual, late, created_by,
          in_lat, in_lng, in_acc, in_loc_miss, out_lat, out_lng, out_acc, out_loc_miss,
          edited_by, edited_at, orig_clock_in, orig_clock_out,
          (select coalesce(nullif(pr.full_name, ''), pr.email) from profiles pr where pr.user_id = punches.edited_by) as edited_by_name from punches
        where clock_in < ${data.to} and (clock_out is null or clock_out > ${data.from})
        order by clock_in
      `;
      const pto = await sql<Record<string, unknown>>`
        select user_id, day, hours from pto_requests
        where status = 'approved' and day >= ${data.yearStart} and day <= ${data.lastDay}
      `;
      return {
        ok: true,
        data: {
          people: people.map(mapProfile),
          punches: punches.map(mapPunch),
          pto: pto.map((r) => ({ userId: String(r.user_id), day: dayStr(r.day), hours: num(r.hours) })),
        },
      };
    } catch (e) {
      const code = knownError(e);
      if (!code) console.error(e);
      return { ok: false, error: code ?? "error" };
    }
  });
