import { prisma } from "./prisma.js";
import { TIMEZONE, toDbDate, todayString } from "./dates.js";
import { holidayList, holidayOn } from "./holidays.js";
import {
  FREE_SHORT_LEAVES, GRACE_MIN, LATES_PER_ABSENCE, LEAVE_CARRY_FROM, LEAVE_PER_MONTH, LEAVE_POLICY_START, SHORT_LEAVE_MAX_MIN, parseTimings,
  worksSaturdays, typeOn, noTimingRules, type WorkType, SHORT_LEAVE_RULE_FROM, LATE_SHORT_LEAVE_MIN, EARLY_SHORT_LEAVE_MIN, WFH_REPORT_FROM, FORGOT_CHECKOUT_NOTE,
  INTERN_DAY_MIN, INTERN_HOURS_RULE_FROM, isIntern, FREE_EMERGENCY_PER_MONTH,
} from "./policy.js";
import type { Attendance, Break } from "../generated/prisma/client.js";

type Day = Attendance & { breaks: Break[] };

export type DayStatus = "NOT_IN" | "WORKING" | "ON_BREAK" | "DONE";

export function dayStatus(day: Day | undefined): DayStatus {
  if (!day) return "NOT_IN";
  if (day.checkOut) return "DONE";
  return day.breaks.some((b) => !b.end) ? "ON_BREAK" : "WORKING";
}

export function dayTotals(day: Day, now = Date.now()) {
  const breakMs = day.breaks.reduce((sum, b) => sum + ((b.end?.getTime() ?? now) - b.start.getTime()), 0);
  const end = day.checkOut?.getTime() ?? now;
  return { breakMs, workedMs: Math.max(0, end - day.checkIn.getTime() - breakMs) };
}

export function daysOfMonth(month: string): string[] {
  const [y, m] = month.split("-").map(Number);
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export const isSunday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay() === 0;

export function isOffDay(date: string, who?: WorkType) {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  if (weekday === 0 || holidayOn(date)) return true;
  return weekday === 6 && !worksSaturdays(who, date);
}

export type DayRow = {
  date: string;
  weekday: string;
  status: "PRESENT" | "WORKING" | "ABSENT" | "LEAVE" | "LEAVE_PENDING" | "WEEKEND" | "HOLIDAY" | "UPCOMING" | "NOT_JOINED" | "LEFT";
  holiday?: string;
  place?: "IN_OFFICE" | "WFH";
  checkIn?: Date;
  checkOut?: Date | null;
  breaks?: number;
  breakMs?: number;
  workedMs?: number;
  halfDay?: "MARKED" | "EXTRA_WFH" | "OVER_2H";
  lateMin?: number;
  lateAfter?: number;
  earlyBefore?: number;
  earlyMin?: number;
  shortMin?: number;
  madeUp?: boolean;
  lateCounts?: boolean;
  extraMin?: number;
  extraDay?: boolean;
  wfhFullDay?: boolean;
  noReport?: boolean;
  absentReason?: string;
  requests?: { kind: "WFH" | "HALF_DAY" | "SHORT_LEAVE" | "LATE_EARLY" | "WFH_REPORT"; status: "PENDING" | "APPROVED"; time: string | null }[];
  shortLeave?: "FREE" | "COUNTED";
  plan?: string | null;
  report?: string | null;
  compensates?: string;
  leave?: { id: string; reason: string | null; compensatedOn: string | null; emergency: boolean };
  note?: string | null;
  dayNotes?: { text: string; author: string }[];
  pendingChange?: string;
};

export type MonthSummary = {
  present: number;
  inOffice: number;
  wfh: number;
  wfhAllowance: number;
  remote: boolean;
  halfDays: number;
  daysWorked: number;
  weeklyHours: number | null;
  leaves: number;
  leavesCompensated: number;
  leavesPending: number;
  absent: number;
  shortLeaves: number;
  extraMs: number;
  hoursTargetMin: number;
  hoursCovered: boolean;
  latePenaltyDays: number;
  lateDays: number;
  lateCounted: number;
  unpaidLeaves: number;
  halfDaysPaid: number;
  emergencyCount: number;
  emergencyPenalty: number;
  leaveBalance: number | null;
  workedMs: number;
  avgMs: number;
};

const dayKey = (d: Date) => d.toISOString().slice(0, 10);

const monthsBetween = (a: string, b: string) => {
  const [ay, am] = a.split("-").map(Number);
  const [by, bm] = b.split("-").map(Number);
  return (by - ay) * 12 + (bm - am);
};

const previousMonth = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};

export type WeekRow = { from: string; to: string; workedMs: number };
type MonthReports = Map<string, { days: DayRow[]; summary: MonthSummary; weeks: WeekRow[] }>;
export const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
export const mondayOf = (date: string) => addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));

export async function monthReports(userIds: string[], month: string): Promise<MonthReports> {
  const dates = daysOfMonth(month);
  const range = { gte: toDbDate(dates[0]), lte: toDbDate(dates.at(-1)!) };
  const firstMonday = mondayOf(dates[0]);
  const lastSunday = addDays(mondayOf(dates.at(-1)!), 6);

  const people = await prisma.user.findMany({
    where: { id: { in: userIds } },
    select: {
      id: true, joinedOn: true, leftOn: true, createdAt: true, wfhAllowance: true, weeklyHours: true,
      timings: true, employmentType: true, fullTimeFrom: true, sixDayWeek: true, leaveOpening: true,
    },
  });
  const personOf = new Map(people.map((p) => [p.id, p]));

  const startOf = (p: (typeof people)[number]) =>
    p.joinedOn?.toISOString().slice(0, 10) ?? p.createdAt.toLocaleDateString("en-CA", { timeZone: TIMEZONE });
  const leaveFrom = (p: (typeof people)[number]) =>
    [startOf(p).slice(0, 7), LEAVE_POLICY_START, p.fullTimeFrom?.toISOString().slice(0, 7) ?? ""].sort().at(-1)!;
  const prev = previousMonth(month);
  const carryIds =
    month >= LEAVE_CARRY_FROM ? people.filter((p) => typeOn(p, dates.at(-1)!) === "FULL_TIME" && prev >= leaveFrom(p)).map((p) => p.id) : [];

  const [rows, leaves, pendingChanges, carried, leavesUsed, dayRequests] = await Promise.all([
    prisma.attendance.findMany({
      where: { userId: { in: userIds }, date: { gte: toDbDate(firstMonday), lte: toDbDate(lastSunday) } },
      include: { breaks: true, notes: { orderBy: { createdAt: "asc" }, select: { text: true, author: { select: { name: true } } } } },
    }),
    prisma.leave.findMany({
      where: { userId: { in: userIds }, status: { not: "REJECTED" }, OR: [{ date: range }, { compensatedOn: range }] },
    }),
    prisma.attendanceCorrection.findMany({
      where: { userId: { in: userIds }, status: "PENDING", date: range },
      select: { id: true, userId: true, date: true },
    }),
    carryIds.length ? monthReports(carryIds, prev) : Promise.resolve(new Map() as MonthReports),
    month < LEAVE_CARRY_FROM
      ? prisma.leave.findMany({
          where: {
            userId: { in: userIds },
            status: "APPROVED",
            compensatedOn: null,
            date: { gte: toDbDate(`${LEAVE_POLICY_START}-01`), lte: toDbDate(dates.at(-1)!) },
          },
          select: { userId: true, date: true },
        })
      : Promise.resolve([]),
    prisma.dayRequest.findMany({
      where: { userId: { in: userIds }, status: { not: "REJECTED" }, date: range },
      select: { userId: true, date: true, kind: true, status: true, time: true },
    }),
  ]);

  const today = todayString();
  const holidayByDate = new Map(holidayList().map((h) => [h.date, h.name]));
  const reports: MonthReports = new Map();

  for (const userId of userIds) {
    const person = personOf.get(userId);
    const start =
      person?.joinedOn?.toISOString().slice(0, 10) ??
      person?.createdAt.toLocaleDateString("en-CA", { timeZone: TIMEZONE }) ??
      dates[0];
    const leftOn = person?.leftOn?.toISOString().slice(0, 10);
    const attByDate = new Map(rows.filter((r) => r.userId === userId).map((r) => [dayKey(r.date), r]));
    const myLeaves = leaves.filter((l) => l.userId === userId);
    const leaveByDate = new Map(myLeaves.map((l) => [dayKey(l.date), l]));
    const leaveByMakeUpDay = new Map(
      myLeaves.filter((l) => l.compensatedOn).map((l) => [dayKey(l.compensatedOn!), l]),
    );

    const summary: MonthSummary = {
      present: 0, inOffice: 0, wfh: 0, wfhAllowance: person?.wfhAllowance ?? 0, halfDays: 0,
      leaves: 0, leavesCompensated: 0, leavesPending: 0, absent: 0, workedMs: 0, avgMs: 0, daysWorked: 0,
      weeklyHours: person?.weeklyHours ?? null, shortLeaves: 0, latePenaltyDays: 0, lateDays: 0, lateCounted: 0, unpaidLeaves: 0, halfDaysPaid: 0, emergencyCount: 0, emergencyPenalty: 0, leaveBalance: null, extraMs: 0, hoursTargetMin: 0, hoursCovered: false,
      remote: person?.employmentType === "REMOTE_INTERN",
    };

    const days = dates.map((date): DayRow => {
      const weekdayIndex = new Date(`${date}T00:00:00Z`).getUTCDay();
      const base = { date, weekday: WEEKDAYS[weekdayIndex], holiday: holidayByDate.get(date) };
      const att = attByDate.get(date);
      const leave = leaveByDate.get(date);
      const pending = pendingChanges.find((c) => c.userId === userId && dayKey(c.date) === date);
      const dayReqs = dayRequests
        .filter((q) => q.userId === userId && dayKey(q.date) === date)
        .map((q) => ({ kind: q.kind, status: q.status as "PENDING" | "APPROVED", time: q.time }));
      const approved = (kind: string) => dayReqs.some((q) => q.kind === kind && q.status === "APPROVED");
      const flags = { ...(pending && { pendingChange: pending.id }), ...(dayReqs.length && { requests: dayReqs }) };

      if (att) {
        const { breakMs, workedMs } = dayTotals(att);
        const noReport =
          att.place === "WFH" &&
          date >= WFH_REPORT_FROM &&
          !att.report?.trim() &&
          (!!att.checkOut || date < today) &&
          !isOffDay(date, person) &&
          !noTimingRules(person?.employmentType);
        if (noReport) {
          summary.absent++;
          return {
            ...base,
            status: "ABSENT",
            noReport: true,
            absentReason:
              att.note?.startsWith(FORGOT_CHECKOUT_NOTE) || att.note === "Auto checked out"
                ? "Forgot to check out, no report"
                : "No WFH report",
            place: att.place,
            checkIn: att.checkIn,
            checkOut: att.checkOut,
            breaks: att.breaks.length,
            breakMs,
            workedMs,
            note: att.note,
            plan: att.plan,
            ...flags,
          };
        }
        summary.present++;
        summary[att.place === "WFH" ? "wfh" : "inOffice"]++;
        summary.workedMs += workedMs;
        const halfDay = att.halfDay || approved("HALF_DAY");
        if (halfDay) summary.halfDays++;
        const madeUp = leaveByMakeUpDay.get(date);
        const extraDay = isOffDay(date, person) && !madeUp;
        const extraMin = extraDay && att.checkOut ? Math.round(workedMs / 60000) : 0;
        if (extraMin) summary.extraMs += extraMin * 60000;
        return {
          ...base,
          status: att.checkOut ? "PRESENT" : "WORKING",
          place: att.place,
          checkIn: att.checkIn,
          checkOut: att.checkOut,
          breaks: att.breaks.length,
          breakMs,
          workedMs,
          note: att.note,
          plan: att.plan,
          ...(att.notes.length && { dayNotes: att.notes.map((n) => ({ text: n.text, author: n.author.name })) }),
          report: att.report,
          ...(halfDay && { halfDay: "MARKED" as const }),
          ...flags,
          ...(madeUp && { compensates: dayKey(madeUp.date) }),
          ...(extraDay && { extraDay: true }),
          ...((att.wfhFullDay || approved("WFH")) && { wfhFullDay: true }),
          ...(extraMin && { extraMin }),
        };
      }
      if (leave) {
        const compensatedOn = leave.compensatedOn ? dayKey(leave.compensatedOn) : null;
        if (leave.status === "APPROVED") {
          summary.leaves++;
          if (compensatedOn) summary.leavesCompensated++;
        } else summary.leavesPending++;
        return {
          ...base,
          status: leave.status === "APPROVED" ? "LEAVE" : "LEAVE_PENDING",
          leave: { id: leave.id, reason: leave.reason, compensatedOn, emergency: leave.emergency },
        };
      }
      if (leftOn && date > leftOn) return { ...base, status: "LEFT" };
      if (holidayByDate.has(date)) return { ...base, status: "HOLIDAY" };
      if (isOffDay(date, person)) return { ...base, status: "WEEKEND" };
      if (date >= today) return { ...base, status: "UPCOMING", ...flags };
      if (date < start) return { ...base, status: "NOT_JOINED" };
      if (approved("HALF_DAY")) {
        summary.present++;
        summary.halfDays++;
        return { ...base, status: "PRESENT", halfDay: "MARKED", ...flags };
      }
      summary.absent++;
      return { ...base, status: "ABSENT", ...flags };
    });

    const autoShort = new Set<string>();
    const internHours = (date: string) => date >= INTERN_HOURS_RULE_FROM && isIntern(typeOn(person, date) ?? "");
    const shift = noTimingRules(person?.employmentType) ? null : parseTimings(person?.timings);
    if (shift) {
      const shiftLength = shift.end - shift.start;
      for (const d of days) {
        if (!d.checkIn || d.noReport) continue;
        const dayStart = Date.parse(`${d.date}T00:00:00+05:30`);
        const minuteOf = (t: Date) => Math.round((t.getTime() - dayStart) / 60000);
        if (isOffDay(d.date, person)) {
          const over = d.compensates && d.checkOut ? minuteOf(d.checkOut) - minuteOf(d.checkIn) - shiftLength : 0;
          if (over >= GRACE_MIN) {
            d.extraMin = over;
            summary.extraMs += over * 60000;
          }
          continue;
        }
        if (d.halfDay) continue;
        const flexible = d.place === "WFH";
        const late = minuteOf(d.checkIn) - shift.start;
        const strictLate = typeOn(person, d.date) === "FULL_TIME" && d.date >= SHORT_LEAVE_RULE_FROM;
        if (!flexible && late > GRACE_MIN) {
          d.lateMin = late - GRACE_MIN;
          d.lateAfter = shift.start + GRACE_MIN;
          summary.lateDays++;
          if (strictLate) {
            d.lateCounts = true;
            summary.lateCounted++;
          }
        }
        if (!d.checkOut) continue;
        const early = shift.end - minuteOf(d.checkOut);
        if (!flexible && early > GRACE_MIN) {
          d.earlyMin = early - GRACE_MIN;
          d.earlyBefore = shift.end - GRACE_MIN;
        }
        if (d.halfDay) continue;

        const short = shiftLength - (minuteOf(d.checkOut) - minuteOf(d.checkIn));
        if (-short >= GRACE_MIN && !internHours(d.date)) {
          d.extraMin = -short;
          summary.extraMs += -short * 60000;
        }
        const counted = short - GRACE_MIN;
        if (counted > SHORT_LEAVE_MAX_MIN) {
          d.shortMin = counted;
          d.halfDay = "OVER_2H";
          summary.halfDays++;
          if (d.lateMin) summary.lateDays--;
          if (d.lateCounts) summary.lateCounted--;
          delete d.lateMin;
          delete d.lateAfter;
          delete d.lateCounts;
          delete d.earlyMin;
          delete d.earlyBefore;
          continue;
        }
        if (counted > 0) d.shortMin = counted;
        const triggered =
          d.date >= SHORT_LEAVE_RULE_FROM
            ? !flexible && ((!strictLate && late > LATE_SHORT_LEAVE_MIN) || early > EARLY_SHORT_LEAVE_MIN)
            : counted > 0;
        if (triggered) autoShort.add(d.date);
        else if (d.lateMin || d.earlyMin) d.madeUp = !d.lateCounts && counted <= 0;
      }
    }
    for (const d of days) {
      const marked = d.requests?.some((q) => q.status === "APPROVED" && (q.kind === "SHORT_LEAVE" || q.kind === "LATE_EARLY"));
      if (d.halfDay || d.noReport || (!autoShort.has(d.date) && !marked)) continue;
      d.madeUp = false;
      summary.shortLeaves++;
      d.shortLeave = summary.shortLeaves <= FREE_SHORT_LEAVES ? "FREE" : "COUNTED";
    }
    for (const d of days) {
      if (!internHours(d.date) || !d.checkOut || !d.workedMs || d.halfDay || d.noReport || isOffDay(d.date, person)) continue;
      const over = Math.floor(d.workedMs / 60000) - INTERN_DAY_MIN;
      if (over > 0) {
        d.extraMin = over;
        summary.extraMs += over * 60000;
      }
    }
    summary.latePenaltyDays =
      Math.floor(Math.max(0, summary.shortLeaves - FREE_SHORT_LEAVES) / LATES_PER_ABSENCE) + Math.floor(summary.lateCounted / LATES_PER_ABSENCE);

    const leavesCut = days.filter((d) => d.status === "LEAVE" && !d.leave?.compensatedOn && d.date <= today);
    const leaveDaysCut = leavesCut.length + summary.absent;
    const carryRules = month >= LEAVE_CARRY_FROM;
    const halfDayLeaves = carryRules ? days.filter((d) => d.halfDay === "MARKED" && d.date <= today).length * 0.5 : 0;
    let balanceToday: number | null = null;
    if (person && typeOn(person, dates.at(-1)!) === "FULL_TIME") {
      const from = leaveFrom(person);
      if (carryRules) {
        const opening = month > from ? Math.max(0, carried.get(userId)?.summary.leaveBalance ?? 0) : person.leaveOpening;
        const taken = myLeaves.filter((l) => l.status === "APPROVED" && !l.compensatedOn && dayKey(l.date).startsWith(month));
        balanceToday = opening + (month >= from ? LEAVE_PER_MONTH : 0) - taken.filter((l) => dayKey(l.date) <= today).length - summary.absent - halfDayLeaves;
        summary.leaveBalance = balanceToday - taken.filter((l) => dayKey(l.date) > today).length;
      } else {
        const months = month < from ? 0 : monthsBetween(from, month) + 1;
        const used = leavesUsed.filter((l) => l.userId === userId && dayKey(l.date) >= `${from}-01`).length;
        summary.leaveBalance = balanceToday = person.leaveOpening + months * LEAVE_PER_MONTH - used - summary.absent;
      }
    }
    const overBalance = balanceToday === null ? Infinity : Math.max(0, -balanceToday);
    summary.unpaidLeaves = Math.min(leaveDaysCut, overBalance);
    summary.halfDaysPaid = summary.leaveBalance === null ? 0 : halfDayLeaves - Math.min(halfDayLeaves, overBalance - summary.unpaidLeaves);
    summary.emergencyCount = leavesCut.filter((d) => d.leave?.emergency).length + summary.absent;
    summary.emergencyPenalty = Math.max(0, summary.emergencyCount - FREE_EMERGENCY_PER_MONTH);

    days
      .filter((d) => d.place === "WFH" && !summary.remote && !noTimingRules(person?.employmentType) && !d.extraDay && !d.noReport)
      .slice(summary.wfhAllowance)
      .forEach((d) => {
        if (d.halfDay || d.wfhFullDay) return;
        d.halfDay = "EXTRA_WFH";
        summary.halfDays++;
      });
    summary.daysWorked = summary.present - summary.halfDays / 2;

    const lastDate = dates.at(-1)!;
    if (lastDate >= INTERN_HOURS_RULE_FROM && isIntern(typeOn(person, lastDate) ?? "")) {
      const due = days.filter(
        (d) => !isOffDay(d.date, person) && d.status !== "NOT_JOINED" && d.status !== "LEFT" && d.status !== "UPCOMING" && !(d.date === today && !d.checkIn) && d.date <= today,
      ).length;
      summary.hoursTargetMin = due * INTERN_DAY_MIN;
      summary.hoursCovered = due > 0 && summary.workedMs >= summary.hoursTargetMin * 60000;
    }
    summary.avgMs = summary.present ? Math.round(summary.workedMs / summary.present) : 0;

    const weeks: WeekRow[] = [];
    for (let from = firstMonday; from <= dates.at(-1)!; from = addDays(from, 7)) {
      const to = addDays(from, 6);
      const workedMs = rows
        .filter((r) => r.userId === userId && dayKey(r.date) >= from && dayKey(r.date) <= to)
        .reduce((sum, r) => sum + dayTotals(r).workedMs, 0);
      weeks.push({ from, to, workedMs });
    }
    reports.set(userId, { days, summary, weeks });
  }
  return reports;
}

export const thisMonth = () => todayString().slice(0, 7);
