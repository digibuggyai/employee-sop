"use client";

import { useEffect, useState } from "react";
import Avatar from "./Avatar";
import { useConfirm, useToast } from "./Feedback";
import Modal from "./Modal";
import { Button, inputClass } from "./form";
import { Plus, Trash2, X } from "./icons";
import { Skeleton } from "./ui";
import { api } from "@/lib/api";

export type ChatPerson = { id: string; name: string; photoUpdatedAt?: string | null; designation?: string | null };

let peopleCache: Promise<ChatPerson[]> | null = null;
export const loadPeople = () => (peopleCache ??= api<ChatPerson[]>("/api/directory").catch(() => ((peopleCache = null), [])));

export function PeoplePicker({ people, selected, onChange, exclude = [] }: { people: ChatPerson[]; selected: string[]; onChange: (ids: string[]) => void; exclude?: string[] }) {
  const [q, setQ] = useState("");
  const list = people.filter((p) => !exclude.includes(p.id) && (!q || p.name.toLowerCase().includes(q.toLowerCase())));
  const all = list.length > 0 && list.every((p) => selected.includes(p.id));
  return (
    <div>
      <div className="mb-2 flex items-center gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people" className={inputClass} />
        <button
          type="button"
          onClick={() => onChange(all ? selected.filter((id) => !list.some((p) => p.id === id)) : [...new Set([...selected, ...list.map((p) => p.id)])])}
          className="shrink-0 rounded-md px-2 py-1 text-[13px] font-medium text-brand-700 hover:bg-brand-50"
        >
          {all ? "Clear" : "Select all"}
        </button>
      </div>
      <ul className="max-h-64 divide-y divide-zinc-100 overflow-y-auto rounded-lg border border-zinc-200">
        {list.map((p) => (
          <li key={p.id}>
            <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-zinc-50">
              <input
                type="checkbox"
                checked={selected.includes(p.id)}
                onChange={(e) => onChange(e.target.checked ? [...selected, p.id] : selected.filter((id) => id !== p.id))}
                className="size-4 accent-brand-700"
              />
              <Avatar person={p} size="sm" profile={false} />
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-zinc-900">{p.name}</span>
                {p.designation && <span className="block truncate text-xs text-zinc-500">{p.designation}</span>}
              </span>
            </label>
          </li>
        ))}
        {list.length === 0 && <li className="px-3 py-4 text-center text-sm text-zinc-500">Nobody to add</li>}
      </ul>
    </div>
  );
}

export function ChannelInfoDialog({
  channel,
  open,
  isAdmin,
  meId,
  onClose,
  onDeleted,
}: {
  channel: { id: string; name: string | null; topic: string | null };
  open: boolean;
  isAdmin: boolean;
  meId: string;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const [members, setMembers] = useState<ChatPerson[] | null>(null);
  const [people, setPeople] = useState<ChatPerson[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!open) return;
    api<ChatPerson[]>(`/api/chat/channels/${channel.id}/members`)
      .then(setMembers)
      .catch(() => setMembers([]));
    if (isAdmin) loadPeople().then(setPeople);
  }, [open, channel.id, isAdmin, version]);

  async function add() {
    if (!picked.length) return;
    setBusy(true);
    try {
      const r = await api<{ added: number }>(`/api/chat/channels/${channel.id}/members`, { method: "POST", body: { userIds: picked } });
      toast.success(`${r.added} ${r.added === 1 ? "person" : "people"} added`);
      setPicked([]);
      setAdding(false);
      setVersion((v) => v + 1);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not add");
    } finally {
      setBusy(false);
    }
  }

  async function removeMember(p: ChatPerson) {
    const ok = await confirm({ title: `Remove ${p.name}?`, description: `They won't see #${channel.name} any more.`, confirmLabel: "Remove", danger: true });
    if (!ok) return;
    try {
      await api(`/api/chat/channels/${channel.id}/members/${p.id}`, { method: "DELETE" });
      setVersion((v) => v + 1);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not remove");
    }
  }

  async function deleteChannel() {
    const ok = await confirm({
      title: `Delete #${channel.name}?`,
      description: "The channel and all its messages and files are removed for everyone. This can't be undone.",
      confirmLabel: "Delete channel",
      danger: true,
    });
    if (!ok) return;
    try {
      await api(`/api/chat/channels/${channel.id}`, { method: "DELETE" });
      toast.success(`#${channel.name} deleted`);
      onClose();
      onDeleted();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not delete");
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={`#${channel.name}`} description={channel.topic ?? undefined}>
      {adding ? (
        <div className="space-y-4">
          {!people ? <Skeleton className="h-40" /> : <PeoplePicker people={people} selected={picked} onChange={setPicked} exclude={(members ?? []).map((m) => m.id)} />}
          <div className="flex justify-end gap-2 border-t border-zinc-100 pt-4">
            <Button type="button" variant="secondary" onClick={() => setAdding(false)}>
              Back
            </Button>
            <Button type="button" loading={busy} disabled={!picked.length} onClick={add}>
              Add {picked.length || ""}
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-[13px] font-semibold text-zinc-700">{members ? `${members.length} members` : "Members"}</p>
            {isAdmin && (
              <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>
                <Plus size={14} /> Add people
              </Button>
            )}
          </div>
          {!members ? (
            <Skeleton className="h-40" />
          ) : (
            <ul className="max-h-72 divide-y divide-zinc-100 overflow-y-auto rounded-lg border border-zinc-200">
              {members.map((p) => (
                <li key={p.id} className="flex items-center gap-3 px-3 py-2">
                  <Avatar person={p} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-zinc-900">
                      {p.name}
                      {p.id === meId && <span className="font-normal text-zinc-500"> (you)</span>}
                    </span>
                    {p.designation && <span className="block truncate text-xs text-zinc-500">{p.designation}</span>}
                  </span>
                  {isAdmin && p.id !== meId && (
                    <button type="button" onClick={() => removeMember(p)} aria-label={`Remove ${p.name}`} className="rounded p-1 text-zinc-400 hover:bg-red-50 hover:text-red-600">
                      <X size={15} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {isAdmin && (
            <div className="border-t border-zinc-100 pt-4">
              <Button type="button" variant="ghost" onClick={deleteChannel} className="text-red-600 hover:text-red-700">
                <Trash2 size={15} /> Delete channel
              </Button>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
