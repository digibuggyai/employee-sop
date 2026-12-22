"use client";

import { Fragment, useState } from "react";
import { Download, PencilLine } from "@/components/icons";
import { dayRequestLabels, requestTimeText, type DayRow, type MonthReport, type WeekRow } from "@/lib/api";
import { downloadCsv, fmtDate, fmtDuration, fmtTime, todayIST } from "@/lib/format";
import { fmtMinutes } from "@/lib/shift";
import { deducted, deductionLines, fmtDays, workedDays } from "@/lib/workdays";
import { currentWeek, weekProgress } from "@/lib/weeks";
import { DayStatusBadge, Tag } from "./Badges";
import Card from "./Card";
import { WorkNotesDialog } from "./WorkNotes";
import { Button, IconButton } from "./form";
import { Badge, Stat, table } from "./ui";

const placeLabel = { IN_OFFICE: "In-office", WFH: "WFH" } as const;

const halfDayLabel = { MARKED: "Half day", EXTRA_WFH: "Half day, extra WFH", OVER_2H: "Half day, over 2h" } as const;

const mins = (m: number) => (m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}`);

function lateTag(d: DayRow): { text: string; tone: "zinc" | "amber" | "green" } | null {
  if (!d.lateMin && !d.earlyMin && !d.shortMin) return null;
  const parts = [
    d.lateMin && `Late ${mins(d.lateMin)}${d.lateAfter !== undefined ? ` after ${fmtMinutes(d.lateAfter)}` : ""}`,
    d.earlyMin && `Left ${mins(d.earlyMin)} before ${d.earlyBefore !== undefined ? fmtMinutes(d.earlyBefore) : "the end"}`,
  ]
    .filter(Boolean)
    .join(", ");
  if (d.lateCounts && !d.shortLeave) return { text: `${parts} · counts`, tone: "amber" };
  if (d.madeUp) return { text: `${parts} · made up`, tone: "green" };
  const short = d.shortMin && (!parts || d.shortMin !== (d.lateMin ?? 0) + (d.earlyMin ?? 0)) ? `${mins(d.shortMin)} short` : "";
  const text = [parts, short].filter(Boolean).join(" · ");
  if (d.shortLeave) return { text: `${text} · ${d.shortLeave === "FREE" ? "free" : "counts"}`, tone: d.shortLeave === "FREE" ? "zinc" : "amber" };
  return { text, tone: d.halfDay ? "amber" : "zinc" };
}

function extraTag(d: DayRow): string | null {
  if (d.extraDay) return `Extra day${d.extraMin ? ` · +${mins(d.extraMin)}` : ""}`;
  return d.extraMin ? `+${mins(d.extraMin)} extra` : null;
}

function RequestTags({ d }: { d: DayRow }) {
  return d.requests?.map((q) => (
    <Tag key={q.kind} tone={q.status === "APPROVED" ? "green" : "amber"}>
      {dayRequestLabels[q.kind]}
      {requestTimeText(q.time)} {q.status === "APPROVED" ? "approved" : "requested"}
    </Tag>
  ));
}

function NoReport({ d, onSend }: { d: DayRow; onSend?: (d: DayRow) => void }) {
  if (!d.noReport) return null;
  const sent = d.requests?.some((q) => q.kind === "WFH_REPORT");
  return (
    <>
      <Tag tone="red">{d.absentReason ?? "No WFH report"}: absent</Tag>
      {sent ? (
        <Tag tone="amber">Report sent, waiting for admin</Tag>
      ) : (
        onSend && (
          <button onClick={() => onSend(d)} className="text-xs font-medium text-brand-700 hover:underline">
            Send report
          </button>
        )
      )}
    </>
  );
}

function dayNotes(d: DayRow): string[] {
  const notes: string[] = [];
  if (d.note) notes.push(d.note);
  if (d.holiday) notes.push(d.holiday);
  if (d.halfDay) notes.push(halfDayLabel[d.halfDay]);
  const late = lateTag(d);
  if (late) notes.push(late.text);
  const extra = extraTag(d);
  if (extra) notes.push(extra);
  if (d.noReport) notes.push(`${d.absentReason ?? "No WFH report"}: absent`);
  d.requests?.forEach((q) => notes.push(`${dayRequestLabels[q.kind]} ${q.status === "APPROVED" ? "approved" : "requested"}`));
  if (d.plan) notes.push(`Plan: ${d.plan}`);
  if (d.report) notes.push(`Report: ${d.report}`);
  d.dayNotes?.forEach((n) => notes.push(`Note from ${n.author}: ${n.text}`));
  if (d.compensates) notes.push(`Makes up leave of ${fmtDate(d.compensates, false)}`);
  if (d.leave) {
    if (d.leave.reason) notes.push(d.leave.reason);
    notes.push(d.leave.compensatedOn ? `Made up on ${fmtDate(d.leave.compensatedOn, false)}` : "Not made up");
  }
  return notes;
}

export default function MonthSheet({
  report,
  name,
  onEditDay,
  editLabel = "Edit day",
  canExport = false,
  onSendReport,
  canEditReports = false,
}: {
  report: MonthReport;
  name: string;
  onEditDay?: (day: DayRow) => void;
  editLabel?: string;
  canExport?: boolean;
  onSendReport?: (day: DayRow) => void;
  canEditReports?: boolean;
}) {
  const [notesFor, setNotesFor] = useState<DayRow | null>(null);
  const { days, summary, weeks } = report;
  const today = todayIST();
  const canEdit = (d: DayRow) => !!onEditDay && d.date <= today && d.status !== "NOT_JOINED" && d.status !== "LEFT";

  function exportCsv() {
    downloadCsv(`attendance-${name.replaceAll(" ", "-")}-${report.month}.csv`, [
      ["Date", "Day", "Status", "Place", "In", "Out", "Breaks", "Break time", "Worked", "Notes"],
      ...days.map((d) => [
        d.date,
        d.weekday,
        d.status,
        d.place ? placeLabel[d.place] : "",
        d.checkIn ? fmtTime(d.checkIn) : "",
        d.checkOut ? fmtTime(d.checkOut) : "",
        d.breaks ?? "",
        d.breakMs !== undefined ? fmtDuration(d.breakMs) : "",
        d.workedMs !== undefined ? fmtDuration(d.workedMs) : "",
        dayNotes(d).join("; "),
      ]),
      [],
      ["Total worked", fmtDuration(summary.workedMs), "Extra hours (beyond the shift and extra days)", fmtDuration(summary.extraMs), "Extra days", extraDays],
      ["Extra in-office", fmtDuration(extraOffice.ms), "Extra WFH", fmtDuration(extraHome.ms)],
      ["Days present", summary.present, "In-office", summary.inOffice, "WFH", summary.remote ? `${summary.wfh} (remote)` : `${summary.wfh} of ${summary.wfhAllowance}`],
      ["Half days", summary.halfDays, "Days worked (half days as 0.5)", summary.daysWorked],
      ["Leaves", summary.leaves, "Made up", summary.leavesCompensated, "Unauthorized absent", summary.absent],
      ["Late arrivals", summary.lateDays, "Lates counted (full-time)", summary.lateCounted, "Short leaves", summary.shortLeaves],
      ["Days deducted", deducted(summary), "Absent", summary.absent, "From lates", summary.latePenaltyDays, "Unpaid leave", summary.unpaidLeaves],
      ...(summary.leaveBalance !== null ? [["Leave balance", summary.leaveBalance]] : []),
      [],
      ["Week (Mon–Sun)", "Hours", "Target"],
      ...weeks.map((w) => [weekLabel(w), fmtDuration(w.workedMs), summary.weeklyHours ? `${summary.weeklyHours}h` : ""]),
    ]);
  }

  const notMadeUp = summary.leaves - summary.leavesCompensated;
  const overWfh = !summary.remote && summary.wfh > summary.wfhAllowance;
  const extraWfh = days.filter((d) => d.halfDay === "EXTRA_WFH").length;
  const extraDays = days.filter((d) => d.extraDay).length;
  const daysWorked = workedDays(days);
  const emergencyLeaves = days.filter((d) => d.status === "LEAVE" && d.leave?.emergency).length;
  const cutLines = deductionLines(summary, days);
  const working = days.filter(
    (d) => d.status !== "WEEKEND" && d.status !== "HOLIDAY" && d.status !== "NOT_JOINED" && d.status !== "LEFT" && !d.extraDay && !d.compensates,
  );
  const workedOn = (place: "IN_OFFICE" | "WFH") => working.filter((d) => (d.status === "PRESENT" || d.status === "WORKING") && d.place === place).length;
  const halfDayCount = working.filter((d) => d.halfDay && d.halfDay !== "EXTRA_WFH").length;
  const dayParts: [string, number, string][] = [
    ["In-office", workedOn("IN_OFFICE"), "bg-emerald-500"],
    ["WFH", workedOn("WFH"), "bg-sky-500"],
    ["Leave", working.filter((d) => d.status === "LEAVE" || d.status === "LEAVE_PENDING").length, "bg-amber-500"],
    ["Absent", working.filter((d) => d.status === "ABSENT").length, "bg-red-500"],
    ["Extra (off day worked)", days.filter((d) => (d.extraDay || d.compensates) && d.checkIn && d.status !== "ABSENT").length, "bg-violet-500"],
  ];
  const workingDays = working.length;
  const daysLeft = working.filter((d) => d.date > today || (d.date === today && !d.checkIn)).length;
  const extraBy = (place: "IN_OFFICE" | "WFH") => {
    const list = days.filter((d) => d.extraMin && d.place === place);
    const ms = list.reduce((sum, d) => sum + d.extraMin! * 60000, 0);
    const extra = list.filter((d) => d.extraDay).length;
    const beyond = list.length - extra;
    const detail = [beyond && `${beyond} day${beyond === 1 ? "" : "s"}`, extra && `${extra} extra day${extra === 1 ? "" : "s"}`]
      .filter(Boolean)
      .join(", ");
    return { ms, detail };
  };
  const extraOffice = extraBy("IN_OFFICE");
  const extraHome = extraBy("WFH");
  const extraRow = (label: string, e: { ms: number; detail: string }) => (
    <span className="block">
      <span className="flex items-baseline justify-between gap-2">
        <span>{label}</span>
        <span className={`font-medium tabular-nums ${e.ms ? "text-emerald-700" : "text-zinc-400"}`}>
          {e.ms ? `+${fmtDuration(e.ms)}` : "0m"}
        </span>
      </span>
      {e.detail && <span className="block text-[11px] text-zinc-400">{e.detail}</span>}
    </span>
  );

  const thisWeek = currentWeek(weeks, today);
  const weekMs = thisWeek ? thisWeek.workedMs : weeks.reduce((sum, w) => sum + w.workedMs, 0) / (weeks.length || 1);
  const weekHint = summary.weeklyHours
    ? thisWeek
      ? `of ${summary.weeklyHours}h · ${weekProgress(thisWeek, summary.weeklyHours, today)!.text.toLowerCase()}`
      : `target ${summary.weeklyHours}h a week`
    : "No weekly target set";
  const weekEndingOn = (d: DayRow): WeekRow | undefined =>
    weeks.find((w) => w.to === d.date || (d.date === days.at(-1)!.date && w.from <= d.date && d.date < w.to));
  const weekLabel = (w: WeekRow) => `${fmtDate(w.from, false)} – ${fmtDate(w.to, false)}`;

  return (
    <div className="space-y-4 md:space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4 xl:grid-cols-5">
        <section className="glass col-span-2 rounded-lg p-3.5 sm:p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-[13px] font-medium text-zinc-500">Days worked</p>
              <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">
                {fmtDays(daysWorked.worked)}
                <span className="text-base font-medium text-zinc-400"> of {workingDays} working days</span>
              </p>
            </div>
            {report.pay && (
              <div className="text-right">
                <p className="text-[13px] font-medium text-zinc-500">Pay</p>
                <p className="mt-1 text-2xl font-semibold tracking-tight text-brand-700 tabular-nums">
                  {Math.round((report.pay.payPercent + (report.pay.bonusPercent ?? 0)) * 100) / 100}%
                </p>
                <p className="text-xs text-zinc-500">
                  {report.pay.payableDays} of {report.pay.workingDays} days{report.pay.daysLeft ? " so far" : ""}
                </p>
                {!!report.pay.bonusPercent && (
                  <p className="text-xs text-emerald-700">
                    incl. +{report.pay.bonusPercent}%{report.pay.bonusNote ? ` ${report.pay.bonusNote}` : " bonus"}
                  </p>
                )}
              </div>
            )}
          </div>
          <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 border-t border-zinc-100 pt-3 text-xs text-zinc-500">
            {[...dayParts, ["Half days (count ½)", halfDayCount, "bg-orange-400"] as [string, number, string], ["WFH over limit (count ½)", extraWfh, "bg-sky-300"] as [string, number, string]]
              .filter(([, n]) => n > 0)
              .map(([label, n, dot]) => (
                <span key={label} className="inline-flex items-center gap-1.5">
                  <span className={`size-1.5 shrink-0 rounded-full ${dot}`} />
                  <span className="font-medium text-zinc-700 tabular-nums">{n}</span> {label}
                </span>
              ))}
            {daysLeft > 0 && (
              <span className="inline-flex items-center gap-1.5">
                <span className="size-1.5 shrink-0 rounded-full bg-zinc-300" />
                <span className="font-medium text-zinc-700 tabular-nums">{daysLeft}</span> to go
              </span>
            )}
          </div>
        </section>
        <Stat
          label={thisWeek ? "This week" : "Avg per week"}
          value={fmtDuration(weekMs)}
          hint={weekHint}
          emphasis={!thisWeek && summary.weeklyHours && weekMs < summary.weeklyHours * 3_600_000 ? "warning" : undefined}
        />
        <Stat
          label="WFH used"
          value={summary.remote ? summary.wfh : `${summary.wfh} / ${summary.wfhAllowance}`}
          hint={summary.remote ? "Remote intern: counts in full" : extraWfh ? `${extraWfh} counted as half day` : "Within allowance"}
          emphasis={overWfh ? "warning" : undefined}
        />
        <Stat
          label="Leaves"
          value={summary.leaves}
          hint={
            (summary.leaves
              ? notMadeUp
                ? `${notMadeUp} not made up`
                : "All made up"
              : summary.leavesPending
                ? `${summary.leavesPending} pending`
                : "None taken") +
            (summary.halfDaysPaid ? ` · ${summary.halfDaysPaid} used by half days` : "") +
            (summary.leaveBalance !== null ? ` · ${summary.leaveBalance} left` : "")
          }
        />
        <Stat
          label="Emergency leaves"
          value={emergencyLeaves}
          hint={summary.leaves ? `of ${summary.leaves} leave${summary.leaves === 1 ? "" : "s"}` : "None taken"}
          emphasis={emergencyLeaves ? "warning" : undefined}
        />
        <Stat
          label="Late"
          value={summary.lateDays}
          hint={
            <>
              <span className="block">
                {summary.lateCounted
                  ? `${summary.lateCounted} counted · 3 late = 1 day${Math.floor(summary.lateCounted / 3) ? ` · −${Math.floor(summary.lateCounted / 3)} day${Math.floor(summary.lateCounted / 3) === 1 ? "" : "s"}` : ""}`
                  : summary.lateDays
                    ? "More than 15 min after the start time"
                    : "On time all month"}
              </span>
              {summary.shortLeaves > 0 && (
                <span className="block">
                  {summary.shortLeaves} short leave{summary.shortLeaves === 1 ? "" : "s"} · {Math.min(summary.shortLeaves, 2)} free
                </span>
              )}
            </>
          }
          emphasis={summary.latePenaltyDays ? "warning" : undefined}
        />
        <Stat
          label="Extra hours"
          value={summary.extraMs ? `+${fmtDuration(summary.extraMs)}` : "0m"}
          hint={
            <span className="mt-1.5 block space-y-0.5">
              {extraRow("In-office", extraOffice)}
              {extraRow("WFH", extraHome)}
            </span>
          }
          emphasis={summary.extraMs ? "positive" : undefined}
        />
        <Stat
          label="Days deducted"
          value={deducted(summary)}
          hint={
            cutLines.length ? (
              <span className="mt-1 block space-y-0.5">
                {cutLines.map((l) => (
                  <span key={l} className="block">
                    {l}
                  </span>
                ))}
              </span>
            ) : (
              "Nothing deducted"
            )
          }
          emphasis={deducted(summary) ? "danger" : undefined}
        />
      </div>

      <Card
        title="Day by day"
        flush
        actions={
          canExport && (
            <Button variant="secondary" size="sm" onClick={exportCsv}>
              <Download size={14} /> Export CSV
            </Button>
          )
        }
      >
        <ul className="divide-y divide-zinc-100 md:hidden">
          {days.map((d) => {
            const quiet = d.status === "WEEKEND" || d.status === "UPCOMING" || d.status === "NOT_JOINED" || d.status === "LEFT";
            const week = weekEndingOn(d);
            return (
              <Fragment key={d.date}>
                <li className={`flex gap-3 px-4 ${quiet ? "bg-zinc-50/50 py-2" : "py-3"}`}>
                  <div className={`w-9 shrink-0 text-center ${quiet ? "text-zinc-400" : ""}`}>
                    <p className="text-sm leading-tight font-semibold tabular-nums">{d.date.slice(8)}</p>
                    <p className="text-[11px] text-zinc-500">{d.weekday.slice(0, 3)}</p>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <DayStatusBadge status={d.status} />
                      {d.workedMs !== undefined && (
                        <span className="text-sm font-medium text-zinc-900 tabular-nums">{fmtDuration(d.workedMs)}</span>
                      )}
                    </div>
                    {d.checkIn && (
                      <p className="mt-1 text-xs text-zinc-500 tabular-nums">
                        {fmtTime(d.checkIn)} – {fmtTime(d.checkOut)} · {d.place ? placeLabel[d.place] : ""}
                        {d.breaks ? ` · ${fmtDuration(d.breakMs)} break` : ""}
                      </p>
                    )}
                    {d.note && <p className="mt-1 text-xs text-zinc-600">{d.note}</p>}
                    {(d.plan || d.report) && (
                      <button type="button" onClick={() => setNotesFor(d)} className="mt-1 block w-full text-left">
                        {d.plan && <span className="line-clamp-2 text-xs text-zinc-600">Plan: {d.plan}</span>}
                        {d.report && <span className="mt-1 line-clamp-3 text-xs text-zinc-600">Report: {d.report}</span>}
                        <span className="mt-0.5 block text-xs font-medium text-brand-700">Open plan and report</span>
                      </button>
                    )}
                    {d.dayNotes?.map((n, i) => (
                      <p key={i} className="mt-1 rounded-md bg-brand-50/60 px-2 py-1 text-xs text-zinc-800">
                        <span className="font-medium">{n.author}:</span> {n.text}
                      </p>
                    ))}
                    {(d.holiday || d.halfDay || d.compensates || d.leave || d.pendingChange || lateTag(d) || extraTag(d) || d.requests || d.noReport) && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {d.pendingChange && <Tag tone="amber">Change requested</Tag>}
                        <RequestTags d={d} />
                        {d.holiday && <Tag tone="amber">{d.holiday}</Tag>}
                        {d.halfDay && <Tag tone="amber">{halfDayLabel[d.halfDay]}</Tag>}
                        <NoReport d={d} onSend={onSendReport} />
                        {lateTag(d) && <Tag tone={lateTag(d)!.tone}>{lateTag(d)!.text}</Tag>}
                        {extraTag(d) && <Tag tone="green">{extraTag(d)}</Tag>}
                        {d.leave?.emergency && <Tag tone="violet">Emergency</Tag>}
                        {d.compensates && <Tag tone="violet">Makes up {fmtDate(d.compensates, false)}</Tag>}
                        {d.leave && (
                          <Tag tone={d.leave.compensatedOn ? "violet" : "zinc"}>
                            {d.leave.compensatedOn ? `Made up ${fmtDate(d.leave.compensatedOn, false)}` : "Not made up"}
                          </Tag>
                        )}
                      </div>
                    )}
                  </div>
                  {canEdit(d) && (
                    <IconButton label={`${editLabel}: ${d.date}`} onClick={() => onEditDay!(d)} className="-mr-2 self-start">
                      <PencilLine size={15} />
                    </IconButton>
                  )}
                </li>
                {week && <WeekTotal week={week} label={weekLabel(week)} weeklyHours={summary.weeklyHours} today={today} />}
              </Fragment>
            );
          })}
        </ul>

        <div className={`${table.wrap} hidden md:block`}>
          <table className={table.table}>
            <thead className={table.thead}>
              <tr>
                {["Date", "Status", "Place", "In", "Out", "Breaks", "Worked", "Notes", ...(onEditDay ? [""] : [])].map((h) => (
                  <th key={h || "actions"} className={table.th}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className={table.tbody}>
              {days.map((d) => {
                const quiet = d.status === "WEEKEND" || d.status === "UPCOMING" || d.status === "NOT_JOINED" || d.status === "LEFT";
                const week = weekEndingOn(d);
                return (
                  <Fragment key={d.date}>
                    <tr className={quiet ? "bg-zinc-50/50 text-zinc-400" : table.tr}>
                      <td className={`${table.td} py-2.5`}>
                        <span className="inline-block w-6 font-medium tabular-nums">{d.date.slice(8)}</span>
                        <span className={quiet ? "" : "text-zinc-500"}>{d.weekday.slice(0, 3)}</span>
                      </td>
                      <td className={`${table.td} py-2.5`}>
                        <DayStatusBadge status={d.status} />
                      </td>
                      <td className={`${table.td} py-2.5 text-zinc-600`}>{d.place ? placeLabel[d.place] : ""}</td>
                      <td className={`${table.td} py-2.5 tabular-nums`}>{d.checkIn ? fmtTime(d.checkIn) : ""}</td>
                      <td className={`${table.td} py-2.5 tabular-nums`}>{d.checkIn ? fmtTime(d.checkOut) : ""}</td>
                      <td className={`${table.td} py-2.5 text-zinc-600 tabular-nums`}>
                        {d.breaks ? `${fmtDuration(d.breakMs)} (${d.breaks})` : ""}
                      </td>
                      <td className={`${table.td} py-2.5 font-medium text-zinc-900 tabular-nums`}>
                        {d.workedMs !== undefined ? fmtDuration(d.workedMs) : ""}
                      </td>
                      <td className={`${table.td} py-2.5`}>
                        <div className="flex items-center gap-1.5">
                          {d.pendingChange && <Tag tone="amber">Change requested</Tag>}
                        <RequestTags d={d} />
                          {d.note && (
                            <span className="max-w-56 truncate text-xs text-zinc-600" title={d.note}>
                              {d.note}
                            </span>
                          )}
                          {d.holiday && <Tag tone="amber">{d.holiday}</Tag>}
                          {d.halfDay && <Tag tone="amber">{halfDayLabel[d.halfDay]}</Tag>}
                          <NoReport d={d} onSend={onSendReport} />
                        {lateTag(d) && <Tag tone={lateTag(d)!.tone}>{lateTag(d)!.text}</Tag>}
                          {extraTag(d) && <Tag tone="green">{extraTag(d)}</Tag>}
                          {d.leave?.emergency && <Tag tone="violet">Emergency</Tag>}
                          {d.plan && (
                            <button type="button" onClick={() => setNotesFor(d)} title="Open plan and report" className="rounded hover:underline">
                              <Tag>Plan</Tag>
                            </button>
                          )}
                          {d.report && (
                            <button type="button" onClick={() => setNotesFor(d)} title="Open plan and report" className="rounded hover:underline">
                              <Tag>Report</Tag>
                            </button>
                          )}
                          {d.dayNotes?.map((n, i) => (
                            <span key={i} title={`${n.author}: ${n.text}`} className="cursor-help">
                              <Tag tone="violet">Note from {n.author.split(" ")[0]}</Tag>
                            </span>
                          ))}
                          {d.compensates && <Tag tone="violet">Makes up {fmtDate(d.compensates, false)}</Tag>}
                          {d.leave && (
                            <Tag tone={d.leave.compensatedOn ? "violet" : "zinc"}>
                              {d.leave.compensatedOn ? `Made up ${fmtDate(d.leave.compensatedOn, false)}` : "Not made up"}
                            </Tag>
                          )}
                          {d.leave?.reason && <span className="text-xs text-zinc-500">{d.leave.reason}</span>}
                        </div>
                      </td>
                      {onEditDay && (
                        <td className={`${table.td} py-1.5 text-right`}>
                          {canEdit(d) && (
                            <IconButton label={`${editLabel}: ${d.date}`} onClick={() => onEditDay(d)}>
                              <PencilLine size={15} />
                            </IconButton>
                          )}
                        </td>
                      )}
                    </tr>
                    {week && (
                      <WeekTotal week={week} label={weekLabel(week)} weeklyHours={summary.weeklyHours} today={today} asRow cols={onEditDay ? 9 : 8} />
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
      <WorkNotesDialog
        day={notesFor}
        editLabel={editLabel}
        onEdit={onEditDay && (canEditReports || editLabel === "Edit day") ? onEditDay : undefined}
        onClose={() => setNotesFor(null)}
      />
    </div>
  );
}

function WeekTotal({
  week,
  label,
  weeklyHours,
  today,
  asRow = false,
  cols = 8,
}: {
  week: WeekRow;
  label: string;
  weeklyHours: number | null;
  today: string;
  asRow?: boolean;
  cols?: number;
}) {
  const progress = weekProgress(week, weeklyHours, today);
  const target = weeklyHours ? <span className="font-normal text-zinc-500"> / {weeklyHours}h</span> : null;
  const tag = progress && <Badge tone={progress.tone}>{progress.text}</Badge>;
  if (asRow) {
    return (
      <tr className="border-y border-zinc-200 bg-zinc-50">
        <td colSpan={6} className={`${table.td} py-2 text-right text-xs font-medium text-zinc-500`}>
          Week {label}
        </td>
        <td className={`${table.td} py-2 font-semibold text-zinc-900 tabular-nums`}>
          {fmtDuration(week.workedMs)}
          {target}
        </td>
        <td colSpan={cols - 7} className={`${table.td} py-2`}>
          {tag}
        </td>
      </tr>
    );
  }
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 border-y border-zinc-200 bg-zinc-50 px-4 py-2">
      <span className="text-xs font-medium text-zinc-500">Week {label}</span>
      <span className="flex items-center gap-2 text-sm font-semibold text-zinc-900 tabular-nums">
        {tag}
        <span>
          {fmtDuration(week.workedMs)}
          {target}
        </span>
      </span>
    </li>
  );
}
