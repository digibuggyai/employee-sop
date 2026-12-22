"use client";

import { useState } from "react";
import { Building2, Flag, House, Trash2 } from "@/components/icons";
import { api, type DayRow, type Place } from "@/lib/api";
import { fmtDate, toTimeInput, todayIST } from "@/lib/format";
import { useConfirm, useToast } from "./Feedback";
import Modal from "./Modal";
import { Button, ErrorBox, Field, Segmented, inputClass } from "./form";

export default function DayEditDialog({
  day,
  mode,
  userId,
  onClose,
  onSaved,
  onMark,
}: {
  day: DayRow | null;
  mode: "admin" | "request";
  userId?: string;
  onClose: () => void;
  onSaved: () => void;
  onMark?: (date: string) => void;
}) {
  const title = day
    ? `${mode === "admin" ? "Edit" : "Request a change for"} ${new Date(day.date).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}`
    : "";
  return (
    <Modal
      open={!!day}
      onClose={onClose}
      title={title}
      description={
        mode === "request"
          ? "Your admin will review this. Nothing changes until it's approved."
          : "Changes apply immediately."
      }
    >
      {day && mode === "admin" && onMark && (
        <button
          type="button"
          onClick={() => onMark(day.date)}
          className="mb-4 flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-brand-600/30 bg-brand-50 text-sm font-medium text-brand-700 hover:bg-brand-100 sm:h-9"
        >
          <Flag size={15} /> Mark absent, half day, leave, short leave or late
        </button>
      )}
      {day && <DayForm key={day.date} day={day} mode={mode} userId={userId} onClose={onClose} onSaved={onSaved} />}
    </Modal>
  );
}

function DayForm({
  day,
  mode,
  userId,
  onClose,
  onSaved,
}: {
  day: DayRow;
  mode: "admin" | "request";
  userId?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const original = {
    place: (day.place ?? "IN_OFFICE") as Place,
    checkIn: toTimeInput(day.checkIn),
    checkOut: toTimeInput(day.checkOut),
    note: day.note ?? "",
    halfDay: day.halfDay === "MARKED",
    wfhFullDay: !!day.wfhFullDay,
    plan: day.plan ?? "",
    report: day.report ?? "",
  };
  const [form, setForm] = useState({ ...original, reason: "" });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const hasRecord = !!day.checkIn;

  const set = (field: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm({ ...form, [field]: e.target.value });

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    const changed = (k: "place" | "checkIn" | "checkOut" | "note" | "halfDay" | "wfhFullDay" | "plan" | "report") => !hasRecord || form[k] !== original[k];
    const body: Record<string, string | boolean | null> = { date: day.date };
    if (changed("place")) body.place = form.place;
    if (changed("checkIn") && form.checkIn) body.checkIn = form.checkIn;
    if (changed("checkOut") && (form.checkOut || hasRecord)) body.checkOut = form.checkOut || null;
    if (changed("note")) body.note = form.note || null;
    if (changed("halfDay")) body.halfDay = form.halfDay;
    if (form.plan.trim() !== original.plan.trim() && (hasRecord || form.plan.trim())) body.plan = form.plan.trim() || null;
    if (form.report.trim() !== original.report.trim() && (hasRecord || form.report.trim())) body.report = form.report.trim() || null;
    if (mode === "admin" && form.place === "WFH" && changed("wfhFullDay")) body.wfhFullDay = form.wfhFullDay;
    if (Object.keys(body).length === 1) return setError("Nothing has changed yet");

    setLoading(true);
    try {
      if (mode === "admin") {
        await api(`/api/admin/attendance/${userId}/day`, { method: "PUT", body });
        toast.success("Attendance updated");
      } else {
        await api("/api/attendance/corrections", { method: "POST", body: { ...body, reason: form.reason } });
        toast.success("Request sent. You'll see the result here once an admin reviews it.");
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
      setLoading(false);
    }
  }

  async function deleteDay() {
    const ok = await confirm({
      title: "Delete this day's attendance?",
      description: `The check-in, check-out and breaks for ${fmtDate(day.date)} will be removed.`,
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    try {
      await api(`/api/admin/attendance/${userId}/${day.date}`, { method: "DELETE" });
      toast.success("Attendance deleted");
      onSaved();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not delete");
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <p className="mb-1.5 text-[13px] font-medium text-zinc-800">Place</p>
        <div>
          <Segmented
            value={form.place}
            onChange={(place) => setForm({ ...form, place })}
            options={[
              { value: "IN_OFFICE", label: "In-office", icon: <Building2 size={14} /> },
              { value: "WFH", label: "WFH", icon: <House size={14} /> },
            ]}
          />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="In">
          <input type="time" required={!hasRecord} value={form.checkIn} onChange={set("checkIn")} className={inputClass} />
        </Field>
        <Field label="Out" hint={form.checkIn && form.checkOut && form.checkOut <= form.checkIn ? "Next morning (overnight)" : undefined}>
          <input type="time" required={day.date < todayIST()} value={form.checkOut} onChange={set("checkOut")} className={inputClass} />
        </Field>
      </div>
      <Field label="Note" hint="Optional, e.g. 'Client visit'">
        <input value={form.note} onChange={set("note")} maxLength={300} className={inputClass} />
      </Field>
      {form.place === "WFH" && (
        <div className="space-y-3">
          <Field label="Plan" hint="What was planned for the day">
            <textarea rows={4} value={form.plan} onChange={set("plan")} maxLength={5000} className={inputClass} placeholder="1. ...  2. ..." />
          </Field>
          <Field label="Report" hint="What got done">
            <textarea rows={4} value={form.report} onChange={set("report")} maxLength={5000} className={inputClass} placeholder="Tasks finished, progress, blockers" />
          </Field>
        </div>
      )}
      <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-zinc-200 p-3">
        <input
          type="checkbox"
          checked={form.halfDay}
          onChange={(e) => setForm({ ...form, halfDay: e.target.checked })}
          className="mt-0.5 size-4 accent-brand-700"
        />
        <span>
          <span className="block text-sm font-medium text-zinc-900">Half day</span>
          <span className="block text-[13px] text-zinc-500">Came late or left early. Counts as half a working day.</span>
        </span>
      </label>
      {mode === "admin" && form.place === "WFH" && (
        <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-zinc-200 p-3">
          <input
            type="checkbox"
            checked={form.wfhFullDay}
            onChange={(e) => setForm({ ...form, wfhFullDay: e.target.checked })}
            className="mt-0.5 size-4 accent-brand-700"
          />
          <span>
            <span className="block text-sm font-medium text-zinc-900">Count as full day</span>
            <span className="block text-[13px] text-zinc-500">WFH over the monthly allowance normally counts as half a day.</span>
          </span>
        </label>
      )}
      {mode === "request" && (
        <Field label="Reason for the change">
          <textarea
            required
            rows={2}
            value={form.reason}
            onChange={set("reason")}
            className={inputClass}
            placeholder="e.g. Forgot to check out, left at 7 pm"
          />
        </Field>
      )}
      {day.breaks ? <p className="text-xs text-zinc-500">Breaks on this day stay as they are.</p> : null}

      <ErrorBox message={error} />
      <div className="flex items-center gap-2 border-t border-zinc-100 pt-4">
        {mode === "admin" && hasRecord && (
          <Button type="button" variant="ghost" onClick={deleteDay} className="text-red-600 hover:text-red-700">
            <Trash2 size={15} /> Delete day
          </Button>
        )}
        <div className="ml-auto flex gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={loading}>
            {mode === "admin" ? "Save" : "Send request"}
          </Button>
        </div>
      </div>
    </form>
  );
}
