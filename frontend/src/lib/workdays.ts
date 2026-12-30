import type { DayRow, MonthSummary } from "./api";
import { todayIST } from "./format";

export function workedDays(days: DayRow[]) {
  const today = todayIST();
  const official = days.filter((d) => d.status !== "WEEKEND" && d.status !== "HOLIDAY" && !d.extraDay && !d.compensates);
  const worked = official.filter((d) => d.status === "PRESENT" || d.status === "WORKING");
  const halves = worked.filter((d) => d.halfDay && d.halfDay !== "EXTRA_WFH").length * 0.5;
  const wfhCut = worked.filter((d) => d.halfDay === "EXTRA_WFH").length * 0.5;
  const toGo = official.filter((d) => d.date > today || (d.date === today && !d.checkIn) || d.status === "UPCOMING").length;
  const extra = days.filter((d) => (d.extraDay || d.compensates) && d.checkIn && d.status !== "ABSENT").length;
  return { worked: worked.length - halves + extra, official: official.length, toGo, extra, wfhCut };
}

export const fmtDays = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

export function workedHint(w: ReturnType<typeof workedDays>) {
  return [
    "half days count as ½",
    w.extra > 0 && `incl. ${w.extra} extra`,
    w.toGo > 0 && `${w.toGo} to go`,
    w.wfhCut > 0 && `−${fmtDays(w.wfhCut)} for WFH over limit`,
  ]
    .filter(Boolean)
    .join(" · ");
}

type DeductionParts = { absent: number; latePenaltyDays: number; unpaidLeaves: number; emergencyPenalty?: number; halfDays: number; halfDaysPaid?: number; leavesPending: number; hoursCovered?: boolean; hoursTargetMin?: number };

export const deducted = (s: DeductionParts) =>
  Math.round((s.unpaidLeaves + (s.emergencyPenalty ?? 0) + s.latePenaltyDays + s.halfDays * 0.5 - (s.halfDaysPaid ?? 0) + s.leavesPending) * 100) / 100;

export const waivedNote = (s: DeductionParts) =>
  s.hoursCovered ? `6.5h × working days met (${fmtDays((s.hoursTargetMin ?? 0) / 60)}h)` : "";

export const sumDays = (...n: number[]) => Math.round(n.reduce((a, b) => a + b, 0) * 100) / 100;

export function deductionLines(summary: MonthSummary, days: DayRow[]) {
  const plain = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));
  const wfhOver = days.filter((d) => d.halfDay === "EXTRA_WFH").length;
  const otherHalves = summary.halfDays - wfhOver;
  const halfPaid = Math.min(otherHalves * 0.5, summary.halfDaysPaid ?? 0);
  const halfCut = otherHalves * 0.5 - halfPaid;
  const wfhPaid = (summary.halfDaysPaid ?? 0) - halfPaid;
  const wfhCut = wfhOver * 0.5 - wfhPaid;
  const today = todayIST();
  const leavesCut = days.filter((d) => d.status === "LEAVE" && !d.leave?.compensatedOn && d.date <= today);
  const emergency = leavesCut.filter((d) => d.leave?.emergency).length;
  const paid = Math.max(0, leavesCut.length + summary.absent - summary.unpaidLeaves);
  const leaveParts = [
    emergency && `${emergency} emergency`,
    leavesCut.length - emergency && `${leavesCut.length - emergency} other`,
    summary.absent && `${summary.absent} absent`,
  ].filter(Boolean).join(" + ");
  return [
    summary.latePenaltyDays > 0 &&
      `−${summary.latePenaltyDays} lates (${summary.lateCounted || summary.shortLeaves} ${summary.lateCounted ? "late days" : "short leaves"}, 3 = 1 day)`,
    halfCut > 0 && `−${plain(halfCut)} half days (${otherHalves} × ½${halfPaid ? `, ${plain(halfPaid)} paid from leave balance` : ""})`,
    wfhCut > 0 && `−${plain(wfhCut)} WFH over limit (${wfhOver} × ½${wfhPaid ? `, ${plain(wfhPaid)} paid from leave balance` : ""})`,
    summary.unpaidLeaves > 0 &&
      `−${plain(summary.unpaidLeaves)} unpaid leave (${leaveParts}${paid ? `, ${plain(paid)} paid from balance` : ""})`,
    summary.emergencyPenalty > 0 &&
      `−${summary.emergencyPenalty} emergency penalty (${summary.emergencyCount} emergency incl. absents, 1 a month allowed)`,
    summary.leavesPending > 0 && `−${summary.leavesPending} leave pending approval`,
  ].filter(Boolean) as string[];
}
