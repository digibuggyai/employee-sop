"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FileArrowDown, FileText, Microphone, StopCircle, X } from "./icons";
import { api } from "@/lib/api";
import { fmtDate } from "@/lib/format";
import Modal from "./Modal";
import { EmptyState, Skeleton } from "./ui";

export type ChatAttachment = { id: string; name: string; type: string; size: number; durationMs: number | null; url: string | null };
export type ChatConfig = { uploads: boolean; maxFileBytes: number; types: string[] };

export type PendingFile = { localId: string; name: string; type: string; size: number; progress: number; attachmentId?: string; error?: string; preview?: string };

export const fmtSize = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const fmtClock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;

function putWithProgress(url: string, file: Blob, type: string, onProgress: (p: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", type);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error("Upload failed")));
    xhr.onerror = () => reject(new Error("Upload failed. Check your connection."));
    xhr.send(file);
  });
}

export function useChatUploads(channelId: string, config: ChatConfig | null) {
  const [pending, setPending] = useState<PendingFile[]>([]);
  const patch = (localId: string, change: Partial<PendingFile>) => setPending((list) => list.map((p) => (p.localId === localId ? { ...p, ...change } : p)));

  const add = useCallback(
    async (file: Blob, name: string, durationMs?: number) => {
      const localId = Math.random().toString(36).slice(2);
      const type = (file.type || "application/octet-stream").split(";")[0];
      const preview = type.startsWith("image/") ? URL.createObjectURL(file) : undefined;
      setPending((list) => [...list, { localId, name, type, size: file.size, progress: 0, preview }]);
      if (config && file.size > config.maxFileBytes) return patch(localId, { error: "Larger than 25 MB" });
      try {
        const { id, uploadUrl } = await api<{ id: string; uploadUrl: string }>("/api/chat/uploads", {
          method: "POST",
          body: { channelId, name, type, size: file.size, ...(durationMs && { durationMs }) },
        });
        await putWithProgress(uploadUrl, file, type, (progress) => patch(localId, { progress }));
        patch(localId, { attachmentId: id, progress: 100 });
      } catch (err) {
        patch(localId, { error: err instanceof Error ? err.message : "Upload failed" });
      }
    },
    [channelId, config],
  );

  const remove = (localId: string) =>
    setPending((list) => {
      const gone = list.find((p) => p.localId === localId);
      if (gone?.preview) URL.revokeObjectURL(gone.preview);
      return list.filter((p) => p.localId !== localId);
    });
  const clear = () =>
    setPending((list) => {
      list.forEach((p) => p.preview && URL.revokeObjectURL(p.preview));
      return [];
    });

  const ready = pending.filter((p) => p.attachmentId && !p.error).map((p) => p.attachmentId!);
  const busy = pending.some((p) => !p.attachmentId && !p.error);
  return { pending, add, remove, clear, ready, busy };
}

export function PendingList({ pending, onRemove }: { pending: PendingFile[]; onRemove: (localId: string) => void }) {
  if (!pending.length) return null;
  return (
    <ul className="mb-2 flex gap-2 overflow-x-auto pb-1">
      {pending.map((p) => (
        <li key={p.localId} className="relative flex w-40 shrink-0 items-center gap-2 rounded-lg border border-zinc-200 p-1.5 pr-7">
          {p.preview ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={p.preview} alt="" className="size-9 shrink-0 rounded object-cover" />
          ) : (
            <span className="grid size-9 shrink-0 place-items-center rounded bg-zinc-100 text-zinc-500">
              {p.type.startsWith("audio/") ? <Microphone size={16} /> : <FileText size={16} />}
            </span>
          )}
          <span className="min-w-0">
            <span className="block truncate text-xs font-medium text-zinc-800">{p.name}</span>
            <span className={`block text-[11px] ${p.error ? "text-red-600" : "text-zinc-500"}`}>
              {p.error ?? (p.attachmentId ? fmtSize(p.size) : `Uploading ${p.progress}%`)}
            </span>
          </span>
          {!p.attachmentId && !p.error && (
            <span className="absolute inset-x-1.5 bottom-0.5 h-0.5 overflow-hidden rounded bg-zinc-100">
              <span className="block h-full bg-brand-600 transition-all" style={{ width: `${p.progress}%` }} />
            </span>
          )}
          <button type="button" onClick={() => onRemove(p.localId)} aria-label={`Remove ${p.name}`} className="absolute top-1 right-1 rounded p-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700">
            <X size={13} />
          </button>
        </li>
      ))}
    </ul>
  );
}

export function AttachmentView({ a }: { a: ChatAttachment }) {
  if (!a.url) return <p className="text-xs text-zinc-400">{a.name} (file storage is off)</p>;
  if (a.type.startsWith("image/")) {
    return (
      <a href={a.url} target="_blank" rel="noreferrer" className="block w-fit overflow-hidden rounded-lg border border-zinc-200">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={a.url} alt={a.name} loading="lazy" className="max-h-64 max-w-full object-contain sm:max-w-sm" />
      </a>
    );
  }
  if (a.type.startsWith("video/")) {
    return <video src={a.url} controls preload="metadata" className="max-h-72 w-full max-w-sm rounded-lg border border-zinc-200 bg-black" />;
  }
  if (a.type.startsWith("audio/")) {
    return (
      <div className="flex w-full max-w-xs items-center gap-2">
        <audio src={a.url} controls preload="metadata" className="h-10 w-full" />
        {a.durationMs ? <span className="shrink-0 text-[11px] text-zinc-500 tabular-nums">{fmtClock(a.durationMs)}</span> : null}
      </div>
    );
  }
  return (
    <a href={a.url} target="_blank" rel="noreferrer" className="flex w-full max-w-xs items-center gap-3 rounded-lg border border-zinc-200 p-2.5 hover:bg-zinc-50">
      <span className="grid size-9 shrink-0 place-items-center rounded bg-brand-50 text-brand-700">
        <FileText size={18} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-zinc-900">{a.name}</span>
        <span className="block text-xs text-zinc-500">{fmtSize(a.size)}</span>
      </span>
      <FileArrowDown size={18} className="shrink-0 text-zinc-400" />
    </a>
  );
}

const recorderType = () => {
  if (typeof MediaRecorder === "undefined") return null;
  return ["audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
};

export function VoiceButton({ onDone, disabled }: { onDone: (blob: Blob, name: string, durationMs: number) => void; disabled?: boolean }) {
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const rec = useRef<MediaRecorder | null>(null);
  const started = useRef(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearInterval(timer.current);
      rec.current?.stream.getTracks().forEach((t) => t.stop());
    },
    [],
  );

  async function start() {
    const type = recorderType();
    if (type === null || !navigator.mediaDevices?.getUserMedia) return alert("Voice notes aren't supported in this browser.");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks: Blob[] = [];
      const r = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const duration = Date.now() - started.current;
        const mime = (r.mimeType || type || "audio/webm").split(";")[0];
        if (duration > 800 && chunks.length) {
          const ext = mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : "webm";
          onDone(new Blob(chunks, { type: mime }), `Voice note ${new Date().toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}.${ext}`, duration);
        }
      };
      rec.current = r;
      started.current = Date.now();
      setElapsed(0);
      r.start();
      setRecording(true);
      timer.current = setInterval(() => {
        const ms = Date.now() - started.current;
        setElapsed(ms);
        if (ms > 5 * 60_000) stop();
      }, 250);
    } catch {
      alert("Allow microphone access to record a voice note.");
    }
  }

  function stop() {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    if (rec.current?.state === "recording") rec.current.stop();
    setRecording(false);
  }

  return recording ? (
    <button type="button" onClick={stop} className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-red-600 px-4 text-sm font-medium text-white shadow-sm">
      <StopCircle size={18} /> <span className="tabular-nums">{fmtClock(elapsed)}</span>
    </button>
  ) : (
    <button
      type="button"
      onClick={start}
      disabled={disabled}
      aria-label="Record a voice note"
      title="Record a voice note"
      className="grid size-11 shrink-0 place-items-center rounded-full bg-brand-700 text-white shadow-sm transition hover:bg-brand-800 disabled:opacity-40"
    >
      <Microphone size={20} weight="fill" />
    </button>
  );
}

type SharedFile = ChatAttachment & { createdAt: string; uploader: { id: string; name: string } };

export function FilesDialog({ channelId, open, onClose }: { channelId: string; open: boolean; onClose: () => void }) {
  const [files, setFiles] = useState<SharedFile[] | null>(null);
  const [tab, setTab] = useState<"media" | "docs">("media");

  useEffect(() => {
    if (!open) return;
    api<SharedFile[]>(`/api/chat/channels/${channelId}/files`)
      .then(setFiles)
      .catch(() => setFiles([]));
  }, [channelId, open]);

  const media = (files ?? []).filter((f) => /^(image|video)\//.test(f.type));
  const docs = (files ?? []).filter((f) => !/^(image|video)\//.test(f.type));
  const list = tab === "media" ? media : docs;

  return (
    <Modal open={open} onClose={onClose} title="Shared files" description="Everything shared in this conversation, newest first.">
      <div className="mb-3 inline-flex rounded-lg bg-zinc-100 p-0.5">
        {(["media", "docs"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`h-8 rounded-md px-3 text-[13px] font-medium ${tab === t ? "bg-white text-zinc-900 shadow-xs" : "text-zinc-500"}`}
          >
            {t === "media" ? `Photos & videos (${media.length})` : `Files & voice (${docs.length})`}
          </button>
        ))}
      </div>
      {!files ? (
        <Skeleton className="h-40" />
      ) : list.length === 0 ? (
        <EmptyState compact icon={FileText} title={tab === "media" ? "No photos or videos yet" : "No files yet"} />
      ) : tab === "media" ? (
        <ul className="grid max-h-96 grid-cols-3 gap-1.5 overflow-y-auto">
          {list.map((f) => (
            <li key={f.id}>
              <a href={f.url ?? "#"} target="_blank" rel="noreferrer" className="block aspect-square overflow-hidden rounded-md bg-zinc-100">
                {f.type.startsWith("image/") ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={f.url ?? ""} alt={f.name} loading="lazy" className="size-full object-cover" />
                ) : (
                  <video src={f.url ?? ""} preload="metadata" className="size-full object-cover" />
                )}
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="max-h-96 space-y-2 overflow-y-auto">
          {list.map((f) => (
            <li key={f.id}>
              <AttachmentView a={f} />
              <p className="mt-0.5 text-[11px] text-zinc-500">
                {f.uploader.name.split(" ")[0]} · {fmtDate(f.createdAt, false)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
