import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { schema, withScope, writeAudit, type Tx } from '@viking/db';
import {
  AppError,
  ATTENDANCE_EDIT_DAYS,
  DEFAULT_LEAVE_ALLOWANCE,
  LEAVE_STATUSES,
  MAX_LEAVE_SPAN_DAYS,
  PAID_LEAVE_KINDS,
  addDaysIso,
  attendanceMarkSchema,
  leaveAllowanceSchema,
  leaveApproveSchema,
  leaveBalances,
  leaveDayList,
  leaveRejectSchema,
  leaveRequestSchema,
  monthRange,
  monthSchema,
  type PaidLeaveKind,
} from '@viking/domain';
import type { AppEnv, Principal } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { todayIst } from '../ledger.js';
import { requirePermission, scopeOf, tenantOf } from '../middleware.js';

/** Staff attendance and leave: each person's own, and the office's view of everyone. */
export const attendanceRoutes = new Hono<AppEnv>();

// Attendance is for the company's own staff, not for fleet owners' logins.
const staffOnly = createMiddleware<AppEnv>(async (c, next) => {
  const p = c.get('principal');
  if (p.fleetOwnerId) throw new AppError('FORBIDDEN', 'Not available in the vendor portal');
  await next();
});
for (const path of ['/me/attendance', '/me/attendance/*', '/me/leave', '/me/leave/*', '/attendance', '/attendance/*', '/leave', '/leave/*']) attendanceRoutes.use(path, staffOnly);

const self = (p: Principal) => {
  if (!p.userId) throw new AppError('FORBIDDEN', 'Sign in as a member of the company');
  return p.userId;
};
const monthOf = (raw: string | undefined, today: string) => {
  const month = raw ?? today.slice(0, 7);
  if (!monthSchema.safeParse(month).success) throw new AppError('VALIDATION', 'Give the month as YYYY-MM');
  return month;
};

async function allowances(tx: Tx): Promise<Record<PaidLeaveKind, number>> {
  const rows = await tx.select().from(schema.leaveAllowance);
  const out = { ...DEFAULT_LEAVE_ALLOWANCE };
  for (const r of rows) if ((PAID_LEAVE_KINDS as readonly string[]).includes(r.kind)) out[r.kind as PaidLeaveKind] = r.daysPerYear;
  return out;
}
async function balancesOf(tx: Tx, userId: string, year: string) {
  const requests = await tx
    .select({ kind: schema.leaveRequest.kind, status: schema.leaveRequest.status, days: schema.leaveRequest.days })
    .from(schema.leaveRequest)
    .where(and(eq(schema.leaveRequest.userId, userId), gte(schema.leaveRequest.fromDay, `${year}-01-01`), lte(schema.leaveRequest.fromDay, `${year}-12-31`)));
  return leaveBalances(await allowances(tx), requests);
}
/** The company's own people who can be at work: not disabled, not a fleet owner's login. */
const staff = (tx: Tx) =>
  tx
    .select({ id: schema.appUser.id, fullName: schema.appUser.fullName, employeeCode: schema.appUser.employeeCode })
    .from(schema.appUser)
    .where(and(isNull(schema.appUser.fleetOwnerId), ne(schema.appUser.status, 'DISABLED')))
    .orderBy(asc(schema.appUser.fullName));

// ------------------------------------------------------------------ my attendance
attendanceRoutes.get('/me/attendance', requirePermission('attendance:self'), async (c) => {
  const p = c.get('principal');
  const userId = self(p);
  const today = todayIst();
  const month = monthOf(c.req.query('month'), today);
  const { from, to } = monthRange(month);
  const out = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const days = await tx
      .select()
      .from(schema.attendance)
      .where(and(eq(schema.attendance.userId, userId), gte(schema.attendance.day, from), lte(schema.attendance.day, to)))
      .orderBy(asc(schema.attendance.day));
    const [todayRow] = await tx.select().from(schema.attendance).where(and(eq(schema.attendance.userId, userId), eq(schema.attendance.day, today)));
    const leave = await tx.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.userId, userId)).orderBy(desc(schema.leaveRequest.fromDay)).limit(50);
    return { today, month, todayRow: todayRow ?? null, days, balanceYear: month.slice(0, 4), balances: await balancesOf(tx, userId, month.slice(0, 4)), leave };
  });
  return c.json(out);
});

attendanceRoutes.post('/me/attendance/check-in', requirePermission('attendance:self'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const userId = self(p);
  const day = todayIst();
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [had] = await tx.select().from(schema.attendance).where(and(eq(schema.attendance.userId, userId), eq(schema.attendance.day, day))).for('update');
    if (had?.checkInAt) throw new AppError('CONFLICT', 'You have already checked in today');
    if (had?.source === 'LEAVE') throw new AppError('CONFLICT', 'You are on approved leave today. Ask the office to correct it if you are at work.');
    const values = { status: 'PRESENT', source: 'SELF', checkInAt: new Date(), updatedAt: new Date() };
    const [saved] = await tx
      .insert(schema.attendance)
      .values({ tenantId, userId, day, ...values })
      .onConflictDoUpdate({ target: [schema.attendance.tenantId, schema.attendance.userId, schema.attendance.day], set: values })
      .returning();
    return saved!;
  });
  return c.json(row);
});

attendanceRoutes.post('/me/attendance/check-out', requirePermission('attendance:self'), async (c) => {
  const p = c.get('principal');
  const userId = self(p);
  const day = todayIst();
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [had] = await tx.select().from(schema.attendance).where(and(eq(schema.attendance.userId, userId), eq(schema.attendance.day, day))).for('update');
    if (!had?.checkInAt) throw new AppError('CONFLICT', 'Check in first');
    if (had.checkOutAt) throw new AppError('CONFLICT', 'You have already checked out today');
    const [saved] = await tx
      .update(schema.attendance)
      .set({ checkOutAt: new Date(), updatedAt: new Date() })
      .where(and(eq(schema.attendance.userId, userId), eq(schema.attendance.day, day)))
      .returning();
    return saved!;
  });
  return c.json(row);
});

// ------------------------------------------------------------------ my leave
attendanceRoutes.post('/me/leave', requirePermission('attendance:self'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const userId = self(p);
  const input = await parseBody(c, leaveRequestSchema);
  const today = todayIst();
  if (input.fromDay < addDaysIso(today, -ATTENDANCE_EDIT_DAYS)) throw new AppError('VALIDATION', 'That is too far back; ask the office to correct your attendance instead', [{ path: 'fromDay', message: 'Too far back' }]);
  const days = leaveDayList(input.fromDay, input.toDay);
  if (!days.length) throw new AppError('VALIDATION', 'Those days are all weekly offs', [{ path: 'fromDay', message: 'Only a Sunday' }]);
  if (days.length > MAX_LEAVE_SPAN_DAYS) throw new AppError('VALIDATION', `Ask for at most ${MAX_LEAVE_SPAN_DAYS} days at a time`, [{ path: 'toDay', message: 'Too long' }]);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    // One request at a time per person, so two at once cannot both pass the balance check.
    await tx.select({ id: schema.appUser.id }).from(schema.appUser).where(eq(schema.appUser.id, userId)).for('update');
    const [overlap] = await tx
      .select({ fromDay: schema.leaveRequest.fromDay, toDay: schema.leaveRequest.toDay })
      .from(schema.leaveRequest)
      .where(and(eq(schema.leaveRequest.userId, userId), inArray(schema.leaveRequest.status, ['PENDING', 'APPROVED']), lte(schema.leaveRequest.fromDay, input.toDay), gte(schema.leaveRequest.toDay, input.fromDay)));
    if (overlap) throw new AppError('CONFLICT', `You already have leave from ${overlap.fromDay} to ${overlap.toDay}`);
    if (input.kind !== 'UNPAID') {
      const b = (await balancesOf(tx, userId, input.fromDay.slice(0, 4))).find((x) => x.kind === input.kind)!;
      if (days.length > b.left) throw new AppError('VALIDATION', `You have ${Math.max(b.left, 0)} ${input.kind.toLowerCase()} leave days left this year; this needs ${days.length}`, [{ path: 'toDay', message: 'Not enough leave left' }]);
    }
    const [saved] = await tx.insert(schema.leaveRequest).values({ tenantId, userId, ...input, days: days.length }).returning();
    await writeAudit(tx, { tenantId, actorUserId: userId, action: 'leave.requested', entity: 'leave_request', entityId: saved!.id, after: input });
    return saved!;
  });
  return c.json(row, 201);
});

attendanceRoutes.post('/me/leave/:id/cancel', requirePermission('attendance:self'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const userId = self(p);
  const id = idParam(c);
  const today = todayIst();
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [found] = await tx.select().from(schema.leaveRequest).where(and(eq(schema.leaveRequest.id, id), eq(schema.leaveRequest.userId, userId))).for('update');
    const before = assertFound(found, 'Leave request');
    if (before.status !== 'PENDING' && before.status !== 'APPROVED') throw new AppError('CONFLICT', `This leave is already ${before.status.toLowerCase()}`);
    if (before.status === 'APPROVED' && before.fromDay <= today) throw new AppError('CONFLICT', 'This leave has already started; ask the office to correct your attendance');
    const [saved] = await tx.update(schema.leaveRequest).set({ status: 'CANCELLED', decidedBy: userId, decidedAt: new Date() }).where(eq(schema.leaveRequest.id, id)).returning();
    if (before.status === 'APPROVED') {
      await tx
        .delete(schema.attendance)
        .where(and(eq(schema.attendance.userId, userId), eq(schema.attendance.source, 'LEAVE'), gte(schema.attendance.day, before.fromDay), lte(schema.attendance.day, before.toDay)));
    }
    await writeAudit(tx, { tenantId, actorUserId: userId, action: 'leave.cancelled', entity: 'leave_request', entityId: id });
    return saved!;
  });
  return c.json(row);
});

// ------------------------------------------------------------------ everyone, one day
attendanceRoutes.get('/attendance', requirePermission('attendance:read'), async (c) => {
  const p = c.get('principal');
  const today = todayIst();
  const day = c.req.query('day') ?? today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day))) throw new AppError('VALIDATION', 'Give the day as YYYY-MM-DD');
  const out = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const people = await staff(tx);
    const rows = await tx.select().from(schema.attendance).where(eq(schema.attendance.day, day));
    const by = new Map(rows.map((r) => [r.userId, r]));
    const items = people.map((u) => {
      const r = by.get(u.id);
      return { userId: u.id, fullName: u.fullName, employeeCode: u.employeeCode, status: r?.status ?? null, source: r?.source ?? null, checkInAt: r?.checkInAt ?? null, checkOutAt: r?.checkOutAt ?? null, note: r?.note ?? null };
    });
    const count = (s: string | null) => items.filter((i) => i.status === s).length;
    return {
      day,
      today,
      editableFrom: addDaysIso(today, -ATTENDANCE_EDIT_DAYS),
      summary: { people: items.length, present: count('PRESENT') + count('HALF_DAY'), onLeave: count('ON_LEAVE'), absent: count('ABSENT'), notMarked: count(null) },
      items,
    };
  });
  return c.json(out);
});

attendanceRoutes.get('/attendance/summary', requirePermission('attendance:read'), async (c) => {
  const p = c.get('principal');
  const today = todayIst();
  const month = monthOf(c.req.query('month'), today);
  const { from, to } = monthRange(month);
  const out = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const people = await staff(tx);
    const rows = await tx
      .select({ userId: schema.attendance.userId, status: schema.attendance.status, n: sql<number>`count(*)::int` })
      .from(schema.attendance)
      .where(and(gte(schema.attendance.day, from), lte(schema.attendance.day, to)))
      .groupBy(schema.attendance.userId, schema.attendance.status);
    const items = people.map((u) => {
      const n = (s: string) => rows.find((r) => r.userId === u.id && r.status === s)?.n ?? 0;
      return {
        userId: u.id,
        fullName: u.fullName,
        employeeCode: u.employeeCode,
        present: n('PRESENT'),
        halfDays: n('HALF_DAY'),
        absent: n('ABSENT'),
        onLeave: n('ON_LEAVE'),
        off: n('WEEKLY_OFF') + n('HOLIDAY'),
        /** Days worked, a half day counting as half. */
        worked: n('PRESENT') + n('HALF_DAY') / 2,
      };
    });
    return { month, from, to, items };
  });
  return c.json(out);
});

attendanceRoutes.put('/attendance', requirePermission('attendance:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, attendanceMarkSchema);
  const today = todayIst();
  if (input.day > today) throw new AppError('VALIDATION', 'Attendance cannot be marked for a day that has not come', [{ path: 'day', message: 'In the future' }]);
  if (input.day < addDaysIso(today, -ATTENDANCE_EDIT_DAYS)) throw new AppError('VALIDATION', `Attendance can be corrected for the last ${ATTENDANCE_EDIT_DAYS} days only`, [{ path: 'day', message: 'Too far back' }]);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [person] = await tx.select({ id: schema.appUser.id, fleetOwnerId: schema.appUser.fleetOwnerId }).from(schema.appUser).where(eq(schema.appUser.id, input.userId));
    if (!person || person.fleetOwnerId) throw new AppError('NOT_FOUND', 'Person not found');
    const [had] = await tx.select().from(schema.attendance).where(and(eq(schema.attendance.userId, input.userId), eq(schema.attendance.day, input.day))).for('update');
    const values = { status: input.status, source: 'OFFICE', note: input.note || null, markedBy: p.userId, updatedAt: new Date() };
    const [saved] = await tx
      .insert(schema.attendance)
      .values({ tenantId, userId: input.userId, day: input.day, ...values })
      .onConflictDoUpdate({ target: [schema.attendance.tenantId, schema.attendance.userId, schema.attendance.day], set: values })
      .returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'attendance.marked', entity: 'attendance', entityId: input.userId, before: had ? { day: had.day, status: had.status, source: had.source } : null, after: input });
    return saved!;
  });
  return c.json(row);
});

// ------------------------------------------------------------------ leave requests
attendanceRoutes.get('/leave', requirePermission('attendance:read'), async (c) => {
  const p = c.get('principal');
  const status = c.req.query('status');
  if (status && !(LEAVE_STATUSES as readonly string[]).includes(status)) throw new AppError('VALIDATION', 'Unknown status');
  const items = await withScope(c.get('deps').db, scopeOf(p), (tx) =>
    tx
      .select({ leave: schema.leaveRequest, fullName: schema.appUser.fullName, employeeCode: schema.appUser.employeeCode })
      .from(schema.leaveRequest)
      .innerJoin(schema.appUser, and(eq(schema.appUser.id, schema.leaveRequest.userId), eq(schema.appUser.tenantId, schema.leaveRequest.tenantId)))
      .where(status ? eq(schema.leaveRequest.status, status) : undefined)
      .orderBy(desc(schema.leaveRequest.createdAt))
      .limit(500),
  );
  return c.json({ items: items.map((r) => ({ ...r.leave, fullName: r.fullName, employeeCode: r.employeeCode, mine: r.leave.userId === p.userId })) });
});

async function pendingForDecision(tx: Tx, p: Principal, id: string) {
  const [found] = await tx.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.id, id)).for('update');
  const before = assertFound(found, 'Leave request');
  if (before.status !== 'PENDING') throw new AppError('CONFLICT', `This leave is already ${before.status.toLowerCase()}`);
  if (before.userId === p.userId) throw new AppError('FORBIDDEN', 'Someone else has to decide your own leave');
  return before;
}

attendanceRoutes.post('/leave/:id/approve', requirePermission('attendance:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const { note } = await parseBody(c, leaveApproveSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const before = await pendingForDecision(tx, p, id);
    const [saved] = await tx.update(schema.leaveRequest).set({ status: 'APPROVED', decidedBy: p.userId, decidedAt: new Date(), decisionNote: note || null }).where(eq(schema.leaveRequest.id, id)).returning();
    // The leave days show on the person's attendance at once, including days still to come.
    const values = { status: 'ON_LEAVE', source: 'LEAVE', checkInAt: null, checkOutAt: null, note: `${before.kind.charAt(0)}${before.kind.slice(1).toLowerCase()} leave`, markedBy: p.userId, updatedAt: new Date() };
    for (const day of leaveDayList(before.fromDay, before.toDay)) {
      await tx
        .insert(schema.attendance)
        .values({ tenantId, userId: before.userId, day, ...values })
        .onConflictDoUpdate({ target: [schema.attendance.tenantId, schema.attendance.userId, schema.attendance.day], set: values });
    }
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'leave.approved', entity: 'leave_request', entityId: id, after: { note } });
    return saved!;
  });
  return c.json(row);
});

attendanceRoutes.post('/leave/:id/reject', requirePermission('attendance:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const { note } = await parseBody(c, leaveRejectSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    await pendingForDecision(tx, p, id);
    const [saved] = await tx.update(schema.leaveRequest).set({ status: 'REJECTED', decidedBy: p.userId, decidedAt: new Date(), decisionNote: note }).where(eq(schema.leaveRequest.id, id)).returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'leave.rejected', entity: 'leave_request', entityId: id, after: { note } });
    return saved!;
  });
  return c.json(row);
});

// ------------------------------------------------------------------ allowances
attendanceRoutes.get('/leave-allowances', staffOnly, requirePermission('attendance:read'), async (c) => {
  const p = c.get('principal');
  return c.json(await withScope(c.get('deps').db, scopeOf(p), (tx) => allowances(tx)));
});

attendanceRoutes.put('/leave-allowances', staffOnly, requirePermission('attendance:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, leaveAllowanceSchema);
  const out = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const before = await allowances(tx);
    for (const kind of PAID_LEAVE_KINDS) {
      const values = { daysPerYear: input[kind], updatedBy: p.userId, updatedAt: new Date() };
      await tx.insert(schema.leaveAllowance).values({ tenantId, kind, ...values }).onConflictDoUpdate({ target: [schema.leaveAllowance.tenantId, schema.leaveAllowance.kind], set: values });
    }
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'leave.allowances_set', entity: 'leave_allowance', entityId: tenantId, before, after: input });
    return allowances(tx);
  });
  return c.json(out);
});
