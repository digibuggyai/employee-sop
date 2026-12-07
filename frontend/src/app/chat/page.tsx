"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Files, Hash, MessageSquarePlus, Paperclip, PencilLine, Plus, Search, SendHorizontal, SmilePlus, Trash2 } from "@/components/icons";
import { AttachmentView, FilesDialog, PendingList, VoiceButton, useChatUploads, type ChatAttachment, type ChatConfig } from "@/components/ChatFiles";
import Avatar from "@/components/Avatar";
import { useAuth } from "@/components/AuthProvider";
import { useConfirm, useToast } from "@/components/Feedback";
import Modal from "@/components/Modal";
import { Button, ErrorBox, Field, IconButton, inputClass } from "@/components/form";
import { EmptyState, Skeleton } from "@/components/ui";
import { api, isAdmin } from "@/lib/api";
import { chatSocket, realtimeEnabled } from "@/lib/chatSocket";
import { fmtTime } from "@/lib/format";
import { usePreviewing } from "@/components/WorkNotes";

type Person = { id: string; name: string; photoUpdatedAt?: string | null; designation?: string | null };
type Channel = {
  id: string;
  kind: "CHANNEL" | "DM";
  name: string | null;
  topic: string | null;
  other: Person | null;
  joined: boolean;
  memberCount: number;
  unread: number;
  lastMessage: { body: string; createdAt: string; author: { id: string; name: string } } | null;
  lastMessageAt: string | null;
};
type Message = {
  id: string;
  channelId: string;
  body: string;
  createdAt: string;
  editedAt: string | null;
  deletedAt: string | null;
  author: Person;
  reactions: { userId: string; emoji: string }[];
  attachments: ChatAttachment[];
};

const REACTIONS = ["👍", "❤️", "😂", "🎉", "✅", "👀"];
const dayKey = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const dayTitle = (iso: string) => {
  const key = dayKey(iso);
  const today = dayKey(new Date().toISOString());
  const yesterday = dayKey(new Date(Date.now() - 864e5).toISOString());
  if (key === today) return "Today";
  if (key === yesterday) return "Yesterday";
  return new Date(iso).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" });
};
const bus = typeof window === "undefined" ? null : new EventTarget();
const busOn = (type: "new" | "update", fn: (m: Message) => void) => {
  const h = (e: Event) => fn((e as CustomEvent<Message>).detail);
  bus?.addEventListener(type, h);
  return () => bus?.removeEventListener(type, h);
};
const channelLabel = (c: Channel) => (c.kind === "DM" ? (c.other?.name ?? "Direct message") : `#${c.name}`);

export default function ChatPage() {
  const { user } = useAuth();
  const previewing = usePreviewing();
  const [channels, setChannels] = useState<Channel[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(() =>
    typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("c"),
  );
  const [newDm, setNewDm] = useState(false);
  const [newChannel, setNewChannel] = useState(false);
  const [filter, setFilter] = useState("");
  const [typing, setTyping] = useState<Record<string, string[]>>({});

  const loadChannels = useCallback(() => {
    api<Channel[]>("/api/chat/channels")
      .then(setChannels)
      .catch(() => setChannels((c) => c ?? []));
  }, []);

  useEffect(() => {
    loadChannels();
  }, [loadChannels]);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (activeId) url.searchParams.set("c", activeId);
    else url.searchParams.delete("c");
    window.history.replaceState(null, "", url);
  }, [activeId]);

  useEffect(() => {
    if (realtimeEnabled) return;
    const t = setInterval(() => document.visibilityState === "visible" && loadChannels(), 15_000);
    return () => clearInterval(t);
  }, [loadChannels]);

  useEffect(() => {
    let off = () => {};
    chatSocket().then((s) => {
      if (!s) return;
      const onNew = (m: Message) => {
        bus?.dispatchEvent(new CustomEvent("new", { detail: m }));
        loadChannels();
      };
      const onUpdate = (m: Message) => bus?.dispatchEvent(new CustomEvent("update", { detail: m }));
      const onTyping = ({ channelId, userId }: { channelId: string; userId: string }) => {
        setTyping((prev) => ({ ...prev, [channelId]: [...(prev[channelId] ?? []).filter((x) => x !== userId), userId] }));
        setTimeout(() => setTyping((prev) => ({ ...prev, [channelId]: (prev[channelId] ?? []).filter((x) => x !== userId) })), 4000);
      };
      const onChanged = () => loadChannels();
      s.on("message:new", onNew);
      s.on("message:update", onUpdate);
      s.on("typing", onTyping);
      s.on("channels:changed", onChanged);
      off = () => {
        s.off("message:new", onNew);
        s.off("message:update", onUpdate);
        s.off("typing", onTyping);
        s.off("channels:changed", onChanged);
      };
    });
    return () => off();
  }, [loadChannels]);

  const active = channels?.find((c) => c.id === activeId) ?? null;
  const shown = (channels ?? []).filter((c) => !filter || channelLabel(c).toLowerCase().includes(filter.toLowerCase()));
  const groupChannels = shown.filter((c) => c.kind === "CHANNEL");
  const dms = shown.filter((c) => c.kind === "DM");
  const typingNames = useMemo(() => (activeId ? (typing[activeId] ?? []) : []), [activeId, typing]);

  async function openDm(userId: string) {
    const { id } = await api<{ id: string }>("/api/chat/dm", { method: "POST", body: { userId } });
    setNewDm(false);
    loadChannels();
    setActiveId(id);
  }

  return (
    <div className="-mx-4 -mt-4 flex h-[calc(100dvh-12rem)] overflow-hidden border-zinc-200 sm:mx-0 sm:mt-0 sm:rounded-lg sm:border md:h-[calc(100dvh-8rem)]">
      <aside className={`glass w-full shrink-0 flex-col border-0 border-r md:flex md:w-72 ${activeId ? "hidden" : "flex"}`}>
        <div className="flex items-center justify-between gap-2 border-b border-zinc-100 px-4 py-3">
          <h1 className="text-base font-semibold text-zinc-900">Chat</h1>
          <div className="flex gap-1">
            {isAdmin(user) && !previewing && (
              <IconButton label="New channel" onClick={() => setNewChannel(true)}>
                <Plus size={17} />
              </IconButton>
            )}
            {!previewing && (
              <IconButton label="New message" onClick={() => setNewDm(true)}>
                <MessageSquarePlus size={17} />
              </IconButton>
            )}
          </div>
        </div>
        <div className="border-b border-zinc-100 px-3 py-2">
          <label className="flex items-center gap-2 rounded-md bg-zinc-100 px-2.5">
            <Search size={14} className="text-zinc-400" />
            <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find a chat" className="h-9 w-full bg-transparent text-base outline-none sm:h-8 sm:text-sm" />
          </label>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto py-2">
          {!channels ? (
            <div className="space-y-2 p-3">
              <Skeleton className="h-10" />
              <Skeleton className="h-10" />
            </div>
          ) : (
            <>
              <ListSection title="Channels">
                {groupChannels.length === 0 && <p className="px-4 py-1 text-[13px] text-zinc-400">{isAdmin(user) ? "Create the first channel with +" : "No channels yet"}</p>}
                {groupChannels.map((c) => (
                  <ChannelRow key={c.id} c={c} active={c.id === activeId} onOpen={() => setActiveId(c.id)} />
                ))}
              </ListSection>
              <ListSection title="Direct messages">
                {dms.length === 0 && <p className="px-4 py-1 text-[13px] text-zinc-400">Start one with the message button</p>}
                {dms.map((c) => (
                  <ChannelRow key={c.id} c={c} active={c.id === activeId} onOpen={() => setActiveId(c.id)} />
                ))}
              </ListSection>
            </>
          )}
        </div>
      </aside>

      <section className={`min-w-0 flex-1 flex-col bg-[var(--surface)] md:flex ${activeId ? "flex" : "hidden"}`}>
        {activeId && channels ? (
          active ? (
            <Conversation
              key={active.id}
              channel={active}
              meId={user?.id ?? ""}
              canWrite={!previewing}
              canModerate={isAdmin(user) && !previewing}
              typingIds={typingNames}
              onBack={() => setActiveId(null)}
              onRead={loadChannels}
            />
          ) : (
            <EmptyState icon={Hash} title="Conversation not found" />
          )
        ) : (
          <div className="grid flex-1 place-items-center">
            <EmptyState icon={MessageSquarePlus} title="Pick a chat" description="Choose a channel or a person on the left, or start a new message." />
          </div>
        )}
      </section>

      <NewDmDialog open={newDm} meId={user?.id ?? ""} onClose={() => setNewDm(false)} onPick={openDm} />
      <NewChannelDialog
        open={newChannel}
        onClose={() => setNewChannel(false)}
        onCreated={(id) => {
          setNewChannel(false);
          loadChannels();
          setActiveId(id);
        }}
      />
    </div>
  );
}

function ListSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-3">
      <p className="px-4 pb-1 text-[11px] font-semibold tracking-wide text-zinc-500 uppercase">{title}</p>
      <ul>{children}</ul>
    </div>
  );
}

function ChannelRow({ c, active, onOpen }: { c: Channel; active: boolean; onOpen: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className={`flex w-full items-center gap-2.5 px-4 py-2 text-left transition ${active ? "bg-brand-50" : "hover:bg-zinc-50"}`}
      >
        {c.kind === "DM" && c.other ? (
          <Avatar person={c.other} size="sm" profile={false} />
        ) : (
          <span className="grid size-8 shrink-0 place-items-center rounded-md bg-zinc-100 text-zinc-500">
            <Hash size={15} />
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-sm ${c.unread ? "font-semibold text-zinc-900" : "text-zinc-800"}`}>{channelLabel(c)}</span>
          {c.lastMessage && (
            <span className="block truncate text-xs text-zinc-500">
              {c.kind === "CHANNEL" ? `${c.lastMessage.author.name.split(" ")[0]}: ` : ""}
              {c.lastMessage.body || "Sent a file"}
            </span>
          )}
        </span>
        {c.unread > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-brand-700 px-1.5 text-[11px] font-semibold text-white">{c.unread}</span>}
      </button>
    </li>
  );
}

function Conversation({
  channel,
  meId,
  canWrite,
  canModerate,
  typingIds,
  onBack,
  onRead,
}: {
  channel: Channel;
  meId: string;
  canWrite: boolean;
  canModerate: boolean;
  typingIds: string[];
  onBack: () => void;
  onRead: () => void;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [editing, setEditing] = useState<Message | null>(null);
  const [picker, setPicker] = useState<string | null>(null);
  const [config, setConfig] = useState<ChatConfig | null>(null);
  const [filesOpen, setFilesOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const uploads = useChatUploads(channel.id, config);
  const scroller = useRef<HTMLDivElement>(null);
  const lastTyping = useRef(0);
  const nearBottom = useRef(true);

  const markRead = useCallback(() => {
    api(`/api/chat/channels/${channel.id}/read`, { method: "POST" })
      .then(onRead)
      .catch(() => {});
  }, [channel.id, onRead]);

  const scrollDown = () => requestAnimationFrame(() => scroller.current?.scrollTo({ top: scroller.current.scrollHeight }));

  const loadLatest = useCallback(
    (first: boolean) =>
      api<{ messages: Message[]; hasMore: boolean }>(`/api/chat/channels/${channel.id}/messages`).then((r) => {
        setMessages((prev) => {
          if (first || !prev) return r.messages;
          const ids = new Set(prev.map((m) => m.id));
          const added = r.messages.filter((m) => !ids.has(m.id));
          const updated = prev.map((m) => r.messages.find((x) => x.id === m.id) ?? m);
          if (added.length && nearBottom.current) scrollDown();
          return [...updated, ...added];
        });
        if (first) {
          setHasMore(r.hasMore);
          scrollDown();
        }
      }),
    [channel.id],
  );

  useEffect(() => {
    api<ChatConfig>("/api/chat/config")
      .then(setConfig)
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadLatest(true).catch(() => setMessages([]));
    markRead();
  }, [loadLatest, markRead]);

  useEffect(() => {
    if (realtimeEnabled) return;
    const t = setInterval(() => document.visibilityState === "visible" && loadLatest(false).catch(() => {}), 4000);
    return () => clearInterval(t);
  }, [loadLatest]);

  useEffect(() => {
    const offNew = busOn("new", (m) => {
      if (m.channelId !== channel.id) return;
      setMessages((prev) => (prev && !prev.some((x) => x.id === m.id) ? [...prev, m] : prev));
      if (nearBottom.current || m.author.id === meId) scrollDown();
      if (m.author.id !== meId) markRead();
    });
    const offUpdate = busOn("update", (m) => {
      if (m.channelId !== channel.id) return;
      setMessages((prev) => prev?.map((x) => (x.id === m.id ? m : x)) ?? prev);
    });
    return () => {
      offNew();
      offUpdate();
    };
  }, [channel.id, markRead, meId]);

  async function loadOlder() {
    if (!messages?.length) return;
    const el = scroller.current;
    const before = el?.scrollHeight ?? 0;
    const r = await api<{ messages: Message[]; hasMore: boolean }>(
      `/api/chat/channels/${channel.id}/messages?before=${encodeURIComponent(messages[0].createdAt)}`,
    );
    setMessages((prev) => [...r.messages, ...(prev ?? [])]);
    setHasMore(r.hasMore);
    requestAnimationFrame(() => el && el.scrollTo({ top: el.scrollHeight - before }));
  }

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    const body = text.trim();
    if (sending || uploads.busy) return;
    if (!body && (editing || !uploads.ready.length)) return;
    setSending(true);
    try {
      if (editing) {
        const m = await api<Message>(`/api/chat/messages/${editing.id}`, { method: "PATCH", body: { body } });
        setMessages((prev) => prev?.map((x) => (x.id === m.id ? m : x)) ?? prev);
        setEditing(null);
      } else {
        const m = await api<Message>(`/api/chat/channels/${channel.id}/messages`, { method: "POST", body: { body, attachmentIds: uploads.ready } });
        uploads.clear();
        setMessages((prev) => (prev && !prev.some((x) => x.id === m.id) ? [...prev, m] : prev));
        scrollDown();
        onRead();
      }
      setText("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not send");
    } finally {
      setSending(false);
    }
  }

  async function react(m: Message, emoji: string) {
    setPicker(null);
    try {
      const updated = await api<Message>(`/api/chat/messages/${m.id}/reactions`, { method: "POST", body: { emoji } });
      setMessages((prev) => prev?.map((x) => (x.id === updated.id ? updated : x)) ?? prev);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not react");
    }
  }

  async function remove(m: Message) {
    const ok = await confirm({ title: "Delete this message?", description: "Everyone will see that a message was deleted.", confirmLabel: "Delete", danger: true });
    if (!ok) return;
    try {
      const updated = await api<Message>(`/api/chat/messages/${m.id}`, { method: "DELETE" });
      setMessages((prev) => prev?.map((x) => (x.id === updated.id ? updated : x)) ?? prev);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not delete");
    }
  }

  function onType(value: string) {
    setText(value);
    if (Date.now() - lastTyping.current > 2500) {
      lastTyping.current = Date.now();
      chatSocket().then((s) => s?.emit("typing", channel.id));
    }
  }

  const typingLabel = typingIds.length ? (typingIds.length === 1 ? "Someone is typing…" : `${typingIds.length} people are typing…`) : "";

  return (
    <>
      <header className="flex items-center gap-2 border-b border-zinc-100 px-3 py-2.5 sm:px-4">
        <IconButton label="Back to chats" onClick={onBack} className="md:hidden">
          <ArrowLeft size={18} />
        </IconButton>
        {channel.kind === "DM" && channel.other ? (
          <Avatar person={channel.other} size="sm" />
        ) : (
          <span className="grid size-8 place-items-center rounded-md bg-zinc-100 text-zinc-500">
            <Hash size={15} />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-zinc-900">{channelLabel(channel)}</p>
          <p className="truncate text-xs text-zinc-500">
            {channel.kind === "DM" ? (channel.other?.designation ?? "Direct message") : (channel.topic ?? `${channel.memberCount} member${channel.memberCount === 1 ? "" : "s"}`)}
          </p>
        </div>
        {config?.uploads && (
          <IconButton label="Shared files" onClick={() => setFilesOpen(true)}>
            <Files size={18} />
          </IconButton>
        )}
      </header>
      <FilesDialog channelId={channel.id} open={filesOpen} onClose={() => setFilesOpen(false)} />

      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
        }}
        className="min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-4"
      >
        {!messages ? (
          <Skeleton className="h-40" />
        ) : messages.length === 0 ? (
          <div className="grid h-full place-items-center">
            <EmptyState compact icon={MessageSquarePlus} title="No messages yet" description="Say hello to start the conversation." />
          </div>
        ) : (
          <>
            {hasMore && (
              <div className="mb-3 text-center">
                <Button size="sm" variant="secondary" onClick={loadOlder}>
                  Load older messages
                </Button>
              </div>
            )}
            {messages.map((m, i) => {
              const prev = messages[i - 1];
              const newDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt);
              const grouped = !newDay && prev && prev.author.id === m.author.id && Date.parse(m.createdAt) - Date.parse(prev.createdAt) < 5 * 60_000;
              const mine = m.author.id === meId;
              const counts = REACTIONS.map((e) => ({ e, users: m.reactions.filter((r) => r.emoji === e).map((r) => r.userId) })).filter((x) => x.users.length);
              return (
                <Fragment key={m.id}>
                  {newDay && (
                    <div className="my-3 flex items-center gap-3 text-[11px] font-medium text-zinc-500">
                      <span className="h-px flex-1 bg-zinc-200" />
                      {dayTitle(m.createdAt)}
                      <span className="h-px flex-1 bg-zinc-200" />
                    </div>
                  )}
                  <div className={`group relative flex gap-2.5 rounded-md px-1.5 py-0.5 hover:bg-zinc-50 ${grouped ? "" : "mt-2"}`}>
                    <div className="w-8 shrink-0">{!grouped && <Avatar person={m.author} size="sm" />}</div>
                    <div className="min-w-0 flex-1">
                      {!grouped && (
                        <p className="flex items-baseline gap-2">
                          <span className="text-sm font-semibold text-zinc-900">{m.author.name}</span>
                          <span className="text-[11px] text-zinc-400">{fmtTime(m.createdAt)}</span>
                        </p>
                      )}
                      {m.deletedAt ? (
                        <p className="text-sm text-zinc-400 italic">Message deleted</p>
                      ) : (
                        <>
                          {m.body && (
                            <p className="text-sm break-words whitespace-pre-wrap text-zinc-800">
                              {m.body}
                              {m.editedAt && <span className="ml-1 text-[11px] text-zinc-400">(edited)</span>}
                            </p>
                          )}
                          {m.attachments?.length > 0 && (
                            <div className="mt-1 flex flex-col gap-1.5">
                              {m.attachments.map((a) => (
                                <AttachmentView key={a.id} a={a} />
                              ))}
                            </div>
                          )}
                        </>
                      )}
                      {counts.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {counts.map(({ e, users }) => (
                            <button
                              key={e}
                              type="button"
                              disabled={!canWrite}
                              onClick={() => react(m, e)}
                              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${users.includes(meId) ? "border-brand-600/40 bg-brand-50 text-brand-700" : "border-zinc-200 text-zinc-600"}`}
                            >
                              <span>{e}</span>
                              <span className="tabular-nums">{users.length}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    {canWrite && !m.deletedAt && (
                      <div className="absolute -top-3 right-2 hidden gap-0.5 rounded-md border border-zinc-200 bg-[var(--surface-raised)] p-0.5 shadow-sm group-hover:flex focus-within:flex">
                        <IconButton label="React" onClick={() => setPicker(picker === m.id ? null : m.id)} className="size-7 sm:size-7">
                          <SmilePlus size={14} />
                        </IconButton>
                        {mine && m.body && (
                          <IconButton
                            label="Edit"
                            onClick={() => {
                              setEditing(m);
                              setText(m.body);
                            }}
                            className="size-7 sm:size-7"
                          >
                            <PencilLine size={14} />
                          </IconButton>
                        )}
                        {(mine || canModerate) && (
                          <IconButton label="Delete" tone="danger" onClick={() => remove(m)} className="size-7 sm:size-7">
                            <Trash2 size={14} />
                          </IconButton>
                        )}
                      </div>
                    )}
                    {picker === m.id && (
                      <div className="absolute -top-11 right-2 z-10 flex gap-1 rounded-full border border-zinc-200 bg-[var(--surface-raised)] px-2 py-1 shadow-md">
                        {REACTIONS.map((e) => (
                          <button key={e} type="button" onClick={() => react(m, e)} className="rounded-full px-1 text-lg hover:bg-zinc-100">
                            {e}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </Fragment>
              );
            })}
          </>
        )}
      </div>

      {canWrite ? (
        <form onSubmit={send} className="border-t border-zinc-100 px-3 pt-2 pb-3 sm:px-4">
          <p className="h-4 text-[11px] text-zinc-500">{typingLabel}</p>
          {editing && (
            <p className="mb-1 flex items-center justify-between text-xs text-amber-700">
              Editing your message
              <button
                type="button"
                className="font-medium underline"
                onClick={() => {
                  setEditing(null);
                  setText("");
                }}
              >
                Cancel
              </button>
            </p>
          )}
          {!editing && <PendingList pending={uploads.pending} onRemove={uploads.remove} />}
          <div className="flex items-end gap-1.5 sm:gap-2">
            {config?.uploads && !editing && (
              <>
                <input
                  ref={fileInput}
                  type="file"
                  multiple
                  hidden
                  accept={config.types.join(",")}
                  onChange={(e) => {
                    Array.from(e.target.files ?? []).forEach((f) => uploads.add(f, f.name));
                    e.target.value = "";
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInput.current?.click()}
                  aria-label="Attach files"
                  title="Attach photos, videos or files"
                  className="grid size-10 shrink-0 place-items-center rounded-lg text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900"
                >
                  <Paperclip size={19} />
                </button>
              </>
            )}
            <textarea
              rows={1}
              value={text}
              onChange={(e) => onType(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send();
                }
              }}
              placeholder={`Message ${channelLabel(channel)}`}
              maxLength={4000}
              className={`${inputClass} max-h-40 min-h-10 resize-none`}
            />
            {config?.uploads && !editing && !text.trim() && !uploads.ready.length ? (
              <VoiceButton onDone={(blob, name, ms) => uploads.add(blob, name, ms)} />
            ) : (
              <Button type="submit" loading={sending} disabled={uploads.busy || (!text.trim() && !uploads.ready.length)} aria-label="Send" className="h-10 sm:h-10">
                <SendHorizontal size={16} />
              </Button>
            )}
          </div>
        </form>
      ) : (
        <p className="border-t border-zinc-100 px-4 py-3 text-center text-xs text-zinc-500">Previewing: read-only</p>
      )}
    </>
  );
}

function NewDmDialog({ open, meId, onClose, onPick }: { open: boolean; meId: string; onClose: () => void; onPick: (id: string) => void }) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [q, setQ] = useState("");

  useEffect(() => {
    if (!open || people) return;
    api<Person[]>("/api/directory")
      .then(setPeople)
      .catch(() => setPeople([]));
  }, [open, people]);

  const list = (people ?? []).filter((p) => p.id !== meId && (!q || p.name.toLowerCase().includes(q.toLowerCase())));

  return (
    <Modal open={open} onClose={onClose} title="New message" description="Pick someone to message.">
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people" className={`${inputClass} mb-3`} />
      {!people ? (
        <Skeleton className="h-40" />
      ) : (
        <ul className="max-h-80 divide-y divide-zinc-100 overflow-y-auto rounded-lg border border-zinc-200">
          {list.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => onPick(p.id)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-zinc-50">
                <Avatar person={p} size="sm" profile={false} />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-zinc-900">{p.name}</span>
                  {p.designation && <span className="block truncate text-xs text-zinc-500">{p.designation}</span>}
                </span>
              </button>
            </li>
          ))}
          {list.length === 0 && <li className="px-3 py-4 text-center text-sm text-zinc-500">Nobody found</li>}
        </ul>
      )}
    </Modal>
  );
}

function NewChannelDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSaving(true);
    try {
      const c = await api<{ id: string }>("/api/chat/channels", { method: "POST", body: { name, topic: topic || null } });
      setName("");
      setTopic("");
      onCreated(c.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="New channel" description="Everyone in the team can see and join channels.">
      <form onSubmit={create} className="space-y-4">
        <Field label="Name" hint="Lowercase, like general, sales or content-team">
          <input required value={name} onChange={(e) => setName(e.target.value.replace(/\s+/g, "-"))} maxLength={30} className={inputClass} placeholder="general" />
        </Field>
        <Field label="Topic" hint="Optional: what the channel is for">
          <input value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={200} className={inputClass} placeholder="Company-wide announcements and chat" />
        </Field>
        <ErrorBox message={error} />
        <div className="flex justify-end gap-2 border-t border-zinc-100 pt-4">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            Create channel
          </Button>
        </div>
      </form>
    </Modal>
  );
}
