"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { FileText, PencilLine } from "lucide-react";
import { api, type DayRow, type MonthReport } from "@/lib/api";
import { fmtDate, fmtTime, thisMonthIST } from "@/lib/format";
import { viewAsSnapshot } from "@/lib/viewAs";
import Card from "./Card";
import { useToast } from "./Feedback";
import Modal from "./Modal";
import { Button, ErrorBox, Field, inputClass } from "./form";
import { Badge, EmptyState, Skeleton } from "./ui";

const noop = () => () => {};
export const usePreviewing = () => useSyncExternalStore(noop, () => !!viewAsSnapshot(), () => false);

const placeName = (d: DayRow) => (d.place === "WFH" ? "WFH" : "In-office");

export function WorkNotesDialog({
  day,
  canRequestEdit,
  onClose,
  onSaved,
}: {
  day: DayRow | null;
  canRequestEdit: boolean;
  onClose: () => void;
  onSaved?: () => void;
}) {
  return (
    <Modal
      open={!!day}
      onClose={onClose}
      title={day ? `Plan and report · ${fmtDate(day.date)}` : ""}
      description={day?.checkIn ? `${placeName(day)} · ${fmtTime(day.checkIn)} – ${day.checkOut ? fmtTime(day.checkOut) : "now"}` : undefined}
    >
      {day && <NotesBody key={day.date} day={day} canRequestEdit={canRequestEdit} onClose={onClose} onSaved={onSaved} />}
    </Modal>
  );
}

function NotesBody({ day, canRequestEdit, onClose, onSaved }: { day: DayRow; canRequestEdit: boolean; onClose: () => void; onSaved?: () => void }) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(day.report ?? "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const pending = day.requests?.some((q) => q.kind === "WFH_REPORT" && q.status === "PENDING");

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSaving(true);
    try {
      await api("/api/day-requests", { method: "POST", body: { kind: "WFH_REPORT", date: day.date, reason: text.trim() } });
      toast.success("Sent to your admin. The report changes once they approve it.");
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send");
      setSaving(false);
    }
  }

  if (editing) {
    return (
      <form onSubmit={send} className="space-y-4">
        <Field label="Corrected report" hint="Your admin reviews this. The saved report changes only after they approve it.">
          <textarea required minLength={20} rows={7} value={text} onChange={(e) => setText(e.target.value)} className={inputClass} />
        </Field>
        <ErrorBox message={error} />
        <div className="flex justify-end gap-2 border-t border-zinc-100 pt-4">
          <Button type="button" variant="secondary" onClick={() => setEditing(false)}>
            Back
          </Button>
          <Button type="submit" loading={saving}>
            Send to admin
          </Button>
        </div>
      </form>
    );
  }

  return (
    <div className="space-y-4">
      <section>
        <p className="mb-1 text-[11px] font-semibold tracking-wide text-zinc-500 uppercase">Plan</p>
        <p className="text-sm whitespace-pre-line text-zinc-800">{day.plan?.trim() || <span className="text-zinc-400">No plan written</span>}</p>
      </section>
      <section>
        <p className="mb-1 text-[11px] font-semibold tracking-wide text-zinc-500 uppercase">Report</p>
        <p className="text-sm whitespace-pre-line text-zinc-800">{day.report?.trim() || <span className="text-zinc-400">No report written</span>}</p>
      </section>
      {pending && <Badge tone="amber">A change to this report is waiting for admin</Badge>}
      <div className="flex justify-end gap-2 border-t border-zinc-100 pt-4">
        <Button type="button" variant="secondary" onClick={onClose}>
          Close
        </Button>
        {canRequestEdit && day.checkIn && (
          <Button type="button" onClick={() => setEditing(true)}>
            <PencilLine size={15} /> {day.report?.trim() ? "Request a change" : "Add report"}
          </Button>
        )}
      </div>
    </div>
  );
}

export function MyReports() {
  const previewing = usePreviewing();
  const [days, setDays] = useState<DayRow[] | null>(null);
  const [open, setOpen] = useState<DayRow | null>(null);
  const [all, setAll] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    api<MonthReport>(`/api/attendance/month?month=${thisMonthIST()}`)
      .then((r) => setDays(r.days))
      .catch(() => setDays([]));
  }, [version]);

  const list = (days ?? []).filter((d) => d.checkIn && (d.plan?.trim() || d.report?.trim())).reverse();
  const shown = all ? list : list.slice(0, 5);

  return (
    <Card title="My plans and reports" description="This month, newest first. Tap a day to read or correct it." flush>
      {!days ? (
        <div className="p-5">
          <Skeleton className="h-32" />
        </div>
      ) : list.length === 0 ? (
        <EmptyState compact icon={FileText} title="No plans or reports yet this month" />
      ) : (
        <>
          <ul className="divide-y divide-zinc-100">
            {shown.map((d) => (
              <li key={d.date}>
                <button type="button" onClick={() => setOpen(d)} className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-zinc-50 sm:px-5">
                  <div className="w-12 shrink-0">
                    <p className="text-sm font-semibold text-zinc-900 tabular-nums">{d.date.slice(8)}</p>
                    <p className="text-xs text-zinc-500">{d.weekday.slice(0, 3)}</p>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 text-[13px] text-zinc-700">{d.report?.trim() || d.plan?.trim()}</p>
                    <p className="mt-0.5 text-xs text-zinc-500">
                      {placeName(d)} · {d.report?.trim() ? "Report" : "Plan only"}
                      {d.requests?.some((q) => q.kind === "WFH_REPORT" && q.status === "PENDING") ? " · change waiting for admin" : ""}
                    </p>
                  </div>
                </button>
              </li>
            ))}
          </ul>
          {list.length > 5 && (
            <button
              type="button"
              onClick={() => setAll(!all)}
              className="w-full border-t border-zinc-100 px-5 py-2.5 text-[13px] font-medium text-brand-700 hover:bg-zinc-50"
            >
              {all ? "Show less" : `Show all ${list.length} days`}
            </button>
          )}
        </>
      )}
      <WorkNotesDialog day={open} canRequestEdit={!previewing} onClose={() => setOpen(null)} onSaved={() => setVersion((v) => v + 1)} />
    </Card>
  );
}
