"use client";

import { useState } from "react";
import { useAuth } from "./AuthProvider";
import { useToast } from "./Feedback";
import Modal from "./Modal";
import { statusLook, usePresence, type StatusChoice, type StatusDuration } from "./Presence";
import { Button, inputClass } from "./form";

const choices: { value: StatusChoice; title: string; hint: string; dot: string }[] = [
  { value: "AUTO", title: "Available", hint: "Automatic: green while you're active, yellow (Idle) after 5 minutes away", dot: "bg-emerald-500" },
  { value: "BUSY", title: "Busy", hint: "Working, do not disturb. Message pop-ups are muted", dot: "bg-red-500" },
  { value: "AWAY", title: "Not available", hint: "On a break, out of office or on leave", dot: "bg-zinc-400" },
];

const durations: { value: StatusDuration; label: string }[] = [
  { value: "1h", label: "1 hour" },
  { value: "2h", label: "2 hours" },
  { value: "4h", label: "4 hours" },
  { value: "today", label: "Today" },
  { value: "forever", label: "Until I change it" },
];

const notes = ["In a meeting", "Focus time", "On a call", "Lunch break", "At a client site", "On leave"];

export function useMyStatus() {
  const { user } = useAuth();
  const { statuses } = usePresence();
  return user ? statuses[user.id] : undefined;
}

export function StatusDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Set your status" description="Your team sees this as a dot on your photo and in chat.">
      {open && <StatusForm onClose={onClose} />}
    </Modal>
  );
}

function StatusForm({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const { setMyStatus } = usePresence();
  const mine = useMyStatus();
  const current: StatusChoice = mine?.status === "busy" ? "BUSY" : mine?.status === "away" ? "AWAY" : "AUTO";
  const [choice, setChoice] = useState<StatusChoice>(current);
  const [text, setText] = useState(mine?.text ?? "");
  const [duration, setDuration] = useState<StatusDuration>("today");
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      await setMyStatus(choice, choice === "AUTO" ? null : text, duration);
      toast.success(choice === "AUTO" ? "Status: Available" : `Status: ${choice === "BUSY" ? "Busy" : "Not available"}`);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save");
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        {choices.map((c) => (
          <button
            key={c.value}
            type="button"
            onClick={() => setChoice(c.value)}
            className={`flex w-full items-start gap-3 rounded-xl border p-3 text-left transition ${choice === c.value ? "border-brand-600 bg-brand-50 ring-2 ring-brand-600/15" : "border-zinc-200 hover:bg-zinc-50"}`}
          >
            <span className={`mt-1 size-3 shrink-0 rounded-full ${c.dot}`} />
            <span>
              <span className="block text-sm font-semibold text-zinc-900">{c.title}</span>
              <span className="block text-[13px] text-zinc-500">{c.hint}</span>
            </span>
          </button>
        ))}
      </div>

      {choice !== "AUTO" && (
        <>
          <div>
            <p className="mb-1.5 text-[13px] font-medium text-zinc-800">Note (optional)</p>
            <input value={text} onChange={(e) => setText(e.target.value)} maxLength={80} placeholder="What are you up to?" className={inputClass} />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {notes.map((n) => (
                <button key={n} type="button" onClick={() => setText(n)} className={`rounded-full border px-2.5 py-1 text-xs ${text === n ? "border-brand-600 bg-brand-50 text-brand-700" : "border-zinc-200 text-zinc-600 hover:bg-zinc-50"}`}>
                  {n}
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-1.5 text-[13px] font-medium text-zinc-800">Clear after</p>
            <div className="flex flex-wrap gap-1.5">
              {durations.map((d) => (
                <button
                  key={d.value}
                  type="button"
                  onClick={() => setDuration(d.value)}
                  className={`rounded-lg border px-3 py-1.5 text-[13px] font-medium ${duration === d.value ? "border-brand-600 bg-brand-50 text-brand-700" : "border-zinc-200 text-zinc-600 hover:bg-zinc-50"}`}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      <div className="flex justify-end gap-2 border-t border-zinc-100 pt-4">
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="button" loading={saving} onClick={save}>
          Save status
        </Button>
      </div>
    </div>
  );
}

export function StatusPill({ onClick, className = "" }: { onClick: () => void; className?: string }) {
  const mine = useMyStatus();
  const kind = mine?.status && mine.status !== "offline" ? mine.status : "available";
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex max-w-full items-center gap-2 rounded-full border border-zinc-200 px-2.5 py-1 text-xs font-medium text-zinc-700 transition hover:bg-zinc-50 ${className}`}
      title="Set your status"
    >
      <span className={`size-2.5 shrink-0 rounded-full ${statusLook[kind].dot}`} />
      <span className="truncate">{mine?.text ? `${statusLook[kind].label} · ${mine.text}` : statusLook[kind].label}</span>
    </button>
  );
}

const nameTones: Record<string, string> = {
  available: "bg-emerald-100 text-emerald-900 ring-emerald-300/60",
  idle: "bg-amber-100 text-amber-900 ring-amber-300/60",
  busy: "bg-red-100 text-red-900 ring-red-300/60",
  away: "bg-zinc-200 text-zinc-800 ring-zinc-300/60",
};

export function StatusName({ id, name, className = "" }: { id: string; name: string; className?: string }) {
  const { statuses } = usePresence();
  const st = statuses[id];
  const tone = st && st.status !== "offline" ? nameTones[st.status] : "";
  if (!tone) return <span className={className}>{name}</span>;
  return (
    <span
      className={`rounded-md px-1.5 py-0.5 ring-1 ${tone} ${className}`}
      title={st!.text ? `${statusLook[st!.status].label}: ${st!.text}` : statusLook[st!.status].label}
    >
      {name}
    </span>
  );
}

export function StatusNavButton({ onClick }: { onClick: () => void }) {
  const mine = useMyStatus();
  const kind = mine?.status && mine.status !== "offline" ? mine.status : "available";
  const label = mine?.text ? `${statusLook[kind].label} · ${mine.text}` : statusLook[kind].label;
  return (
    <button
      type="button"
      onClick={onClick}
      title={`Your status: ${label}. Click to change`}
      aria-label={`Your status: ${label}`}
      className="inline-flex h-9 max-w-52 items-center gap-2 rounded-full border border-zinc-200 px-2.5 text-[13px] font-medium text-zinc-700 transition hover:bg-zinc-50 max-md:size-9 max-md:justify-center max-md:px-0"
    >
      <span className={`size-2.5 shrink-0 rounded-full ${statusLook[kind].dot}`} />
      <span className="truncate max-md:hidden">{label}</span>
    </button>
  );
}
