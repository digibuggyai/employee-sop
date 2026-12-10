"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Bell, CaretDown, Check, Checks, Copy, TextAa, Files, Hash, MessageSquarePlus, PencilLine, Plus, Search, SendHorizontal, Trash2, Users, X } from "@/components/icons";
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
import { StatusDialog, StatusPill } from "@/components/StatusPicker";
import { statusLine, usePresence } from "@/components/Presence";
import { EmojiButton, FormatToolbar, useMentions, type MentionPerson } from "@/components/ChatComposerTools";
import { RichText, fromTokens, plainText, toTokens } from "@/lib/chatFormat";
import { ChannelInfoDialog, PeoplePicker, loadPeople, type ChatPerson } from "@/components/ChatChannelAdmin";
import { alertsSupported } from "@/components/ChatAlerts";

type Person = { id: string; name: string; photoUpdatedAt?: string | null; designation?: string | null };
type Channel = {
  id: string;
  kind: "CHANNEL" | "DM";
  name: string | null;
  topic: string | null;
  other: Person | null;
  otherReadAt: string | null;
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
  const [statusOpen, setStatusOpen] = useState(false);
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
      const onRead = ({ channelId, at }: { channelId: string; userId: string; at: string }) =>
        setChannels((list) => list?.map((c) => (c.id === channelId ? { ...c, otherReadAt: at } : c)) ?? list);
      s.on("channel:read", onRead);
      s.on("message:new", onNew);
      s.on("message:update", onUpdate);
      s.on("typing", onTyping);
      s.on("channels:changed", onChanged);
      off = () => {
        s.off("message:new", onNew);
        s.off("message:update", onUpdate);
        s.off("typing", onTyping);
        s.off("channels:changed", onChanged);
        s.off("channel:read", onRead);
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
        <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-2">
          <div className="min-w-0">
            <h1 className="text-xl font-semibold tracking-tight text-zinc-900">Chats</h1>
            {!previewing && <StatusPill onClick={() => setStatusOpen(true)} className="mt-1.5" />}
          </div>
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
        <div className="px-3 pb-2">
          <label className="flex items-center gap-2 rounded-full bg-zinc-100 px-3.5 ring-brand-600/30 focus-within:ring-2">
            <Search size={16} className="text-zinc-400" />
            <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search chats" className="h-10 w-full bg-transparent text-base outline-none sm:h-9 sm:text-sm" />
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
              <AlertsPrompt />
              <ListSection title="Channels">
                {groupChannels.length === 0 && <p className="px-4 py-1 text-[13px] text-zinc-400">{isAdmin(user) ? "Create the first channel with +" : "No channels yet"}</p>}
                {groupChannels.map((c) => (
                  <ChannelRow key={c.id} c={c} meId={user?.id ?? ""} active={c.id === activeId} onOpen={() => setActiveId(c.id)} />
                ))}
              </ListSection>
              <ListSection title="Direct messages">
                {dms.length === 0 && <p className="px-4 py-1 text-[13px] text-zinc-400">Start one with the message button</p>}
                {dms.map((c) => (
                  <ChannelRow key={c.id} c={c} meId={user?.id ?? ""} active={c.id === activeId} onOpen={() => setActiveId(c.id)} />
                ))}
              </ListSection>
            </>
          )}
        </div>
      </aside>

      <section className={`chat-wallpaper min-w-0 flex-1 flex-col md:flex ${activeId ? "flex" : "hidden"}`}>
        {activeId && channels ? (
          active ? (
            <Conversation
              key={active.id}
              channel={active}
              meId={user?.id ?? ""}
              canWrite={!previewing}
              canModerate={isAdmin(user) && !previewing}
              isAdminUser={isAdmin(user)}
              onDeleted={() => {
                setActiveId(null);
                loadChannels();
              }}
              typingIds={typingNames}
              onBack={() => setActiveId(null)}
              onRead={loadChannels}
            />
          ) : (
            <EmptyState icon={Hash} title="Conversation not found" />
          )
        ) : (
          <div className="grid flex-1 place-items-center p-6">
            <div className="max-w-xs rounded-2xl bg-[var(--surface)] px-6 py-8 text-center shadow-sm">
              <span className="mx-auto grid size-14 place-items-center rounded-full bg-brand-50 text-brand-700">
                <MessageSquarePlus size={28} />
              </span>
              <p className="mt-4 text-base font-semibold text-zinc-900">Digibuggy Chat</p>
              <p className="mt-1 text-[13px] text-zinc-500">Pick a conversation on the left, or start a new message with a teammate.</p>
            </div>
          </div>
        )}
      </section>

      <StatusDialog open={statusOpen} onClose={() => setStatusOpen(false)} />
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
      <p className="px-5 pt-1 pb-1.5 text-[11px] font-semibold tracking-wide text-zinc-400 uppercase">{title}</p>
      <ul>{children}</ul>
    </div>
  );
}

const listTime = (iso: string) => {
  const key = dayKey(iso);
  if (key === dayKey(new Date().toISOString())) return fmtTime(iso);
  if (key === dayKey(new Date(Date.now() - 864e5).toISOString())) return "Yesterday";
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
};

function ChannelRow({ c, meId, active, onOpen }: { c: Channel; meId: string; active: boolean; onOpen: () => void }) {
  const last = c.lastMessage;
  const who = last ? (last.author.id === meId ? "You: " : c.kind === "CHANNEL" ? `${last.author.name.split(" ")[0]}: ` : "") : "";
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className={`mx-2 flex w-[calc(100%-1rem)] items-center gap-3 rounded-xl px-2.5 py-2.5 text-left transition ${active ? "bg-brand-50" : "hover:bg-zinc-50"}`}
      >
        {c.kind === "DM" && c.other ? (
          <Avatar person={c.other} size="md" profile={false} />
        ) : (
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-50 text-brand-700">
            <Hash size={17} weight="bold" />
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className={`truncate text-[14.5px] ${c.unread ? "font-semibold text-zinc-900" : "font-medium text-zinc-800"}`}>{channelLabel(c)}</span>
            {last && <span className={`shrink-0 text-[11px] tabular-nums ${c.unread ? "font-semibold text-brand-700" : "text-zinc-400"}`}>{listTime(last.createdAt)}</span>}
          </span>
          <span className="mt-0.5 flex items-center justify-between gap-2">
            <span className={`truncate text-[13px] ${c.unread ? "text-zinc-700" : "text-zinc-500"}`}>
              {last ? `${who}${plainText(last.body) || "Sent a file"}` : c.kind === "CHANNEL" ? (c.topic ?? "No messages yet") : "Say hello"}
            </span>
            {c.unread > 0 && (
              <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-brand-700 px-1.5 text-[11px] font-semibold text-white tabular-nums">{c.unread > 99 ? "99+" : c.unread}</span>
            )}
          </span>
        </span>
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
  isAdminUser,
  onDeleted,
  onBack,
  onRead,
}: {
  channel: Channel;
  meId: string;
  canWrite: boolean;
  canModerate: boolean;
  typingIds: string[];
  isAdminUser: boolean;
  onDeleted: () => void;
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
  const [menuFor, setMenuFor] = useState<Message | null>(null);
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openMenu = (m: Message) => {
    if (!canWrite || m.deletedAt) return;
    navigator.vibrate?.(15);
    setMenuFor(m);
  };
  const cancelPress = () => {
    if (pressTimer.current) clearTimeout(pressTimer.current);
    pressTimer.current = null;
  };
  const [config, setConfig] = useState<ChatConfig | null>(null);
  const [filesOpen, setFilesOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const [showFormat, setShowFormat] = useState(false);
  const [mentionMap, setMentionMap] = useState<Record<string, string>>({});
  const [memberList, setMemberList] = useState<MentionPerson[]>([]);
  const people = useMemo(() => (channel.kind === "DM" ? (channel.other ? [channel.other] : []) : memberList), [channel.kind, channel.other, memberList]);
  const mentions = useMentions(area, text, (v) => setText(v), people, (p) => setMentionMap((m) => ({ ...m, [p.name]: p.id })));

  useEffect(() => {
    if (channel.kind === "DM") return;
    api<MentionPerson[]>(`/api/chat/channels/${channel.id}/members`)
      .then((list) => setMemberList(list.filter((p) => p.id !== meId)))
      .catch(() => setMemberList([]));
  }, [channel.id, channel.kind, meId]);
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
    const body = toTokens(text.trim(), mentionMap);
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
      setMentionMap({});
      if (area.current) area.current.style.height = "auto";
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not send");
    } finally {
      setSending(false);
    }
  }

  async function react(m: Message, emoji: string) {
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

  const isDm = channel.kind === "DM";
  const { statuses } = usePresence();
  const otherStatus = isDm && channel.other ? statusLine(statuses[channel.other.id]) : "";
  const readAt = channel.otherReadAt ? Date.parse(channel.otherReadAt) : 0;
  const subtitle = typingIds.length
    ? isDm
      ? "typing…"
      : typingLabel
    : isDm
      ? otherStatus || (channel.other?.designation ?? "Direct message")
      : (channel.topic ?? `${channel.memberCount} member${channel.memberCount === 1 ? "" : "s"}`);

  return (
    <>
      <header className="flex items-center gap-2.5 border-b border-zinc-200/70 bg-[var(--surface)] px-2 py-2 sm:px-4 sm:py-2.5">
        <IconButton label="Back to chats" onClick={onBack} className="md:hidden">
          <ArrowLeft size={20} />
        </IconButton>
        {isDm && channel.other ? (
          <Avatar person={channel.other} size="md" />
        ) : (
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-50 text-brand-700">
            <Hash size={17} weight="bold" />
          </span>
        )}
        <div
          className={`min-w-0 flex-1 ${isDm ? "" : "cursor-pointer"}`}
          onClick={() => !isDm && setInfoOpen(true)}
          role={isDm ? undefined : "button"}
          title={isDm ? undefined : "Channel info"}
        >
          <p className="truncate text-[15px] font-semibold text-zinc-900">{channelLabel(channel)}</p>
          <p className={`truncate text-xs ${typingIds.length ? "font-medium text-emerald-600" : "text-zinc-500"}`}>{subtitle}</p>
        </div>
        {config?.uploads && (
          <IconButton label="Shared files" onClick={() => setFilesOpen(true)}>
            <Files size={19} />
          </IconButton>
        )}
        {!isDm && (
          <IconButton label="Channel info" onClick={() => setInfoOpen(true)}>
            <Users size={19} />
          </IconButton>
        )}
      </header>
      {!isDm && (
        <ChannelInfoDialog channel={channel} open={infoOpen} isAdmin={isAdminUser && canWrite} meId={meId} onClose={() => setInfoOpen(false)} onDeleted={onDeleted} />
      )}
      <FilesDialog channelId={channel.id} open={filesOpen} onClose={() => setFilesOpen(false)} />

      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
        }}
        className="chat-wallpaper min-h-0 flex-1 overflow-y-auto px-2.5 py-3 sm:px-6"
      >
        {!messages ? (
          <div className="space-y-3 p-2">
            <Skeleton className="h-10 w-2/3" />
            <Skeleton className="ml-auto h-10 w-1/2" />
          </div>
        ) : messages.length === 0 ? (
          <div className="grid h-full place-items-center">
            <div className="rounded-xl bg-[var(--surface)] px-6 py-5 text-center shadow-sm">
              <p className="text-sm font-medium text-zinc-900">No messages yet</p>
              <p className="mt-1 text-[13px] text-zinc-500">Say hello to start the conversation.</p>
            </div>
          </div>
        ) : (
          <>
            {hasMore && (
              <div className="mb-3 text-center">
                <button type="button" onClick={loadOlder} className="rounded-full bg-[var(--surface)] px-3 py-1 text-xs font-medium text-zinc-600 shadow-sm hover:text-zinc-900">
                  Load older messages
                </button>
              </div>
            )}
            {messages.map((m, i) => {
              const prev = messages[i - 1];
              const newDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt);
              const grouped = !newDay && !!prev && prev.author.id === m.author.id && Date.parse(m.createdAt) - Date.parse(prev.createdAt) < 5 * 60_000;
              const mine = m.author.id === meId;
              const showAuthor = !isDm && !mine && !grouped;
              const counts = REACTIONS.map((e) => ({ e, users: m.reactions.filter((r) => r.emoji === e).map((r) => r.userId) })).filter((x) => x.users.length);
              const read = mine && isDm && readAt >= Date.parse(m.createdAt);
              const onlyMedia = !m.body && m.attachments?.length > 0 && m.attachments.every((a) => /^(image|video)\//.test(a.type));
              return (
                <Fragment key={m.id}>
                  {newDay && (
                    <div className="sticky top-0 z-[1] my-3 flex justify-center">
                      <span className="rounded-full bg-[var(--surface)] px-3 py-1 text-[11px] font-medium text-zinc-600 shadow-sm">{dayTitle(m.createdAt)}</span>
                    </div>
                  )}
                  <div className={`flex items-end gap-1.5 ${mine ? "justify-end" : "justify-start"} ${grouped ? "mt-0.5" : "mt-2.5"}`}>
                    {!isDm && !mine && <div className="w-8 shrink-0 self-start">{!grouped && <Avatar person={m.author} size="sm" />}</div>}
                    <div
                      className={`group relative max-w-[82%] [-webkit-touch-callout:none] sm:max-w-[68%] ${counts.length ? "mb-3" : ""}`}
                      onContextMenu={(e) => {
                        if (!canWrite || m.deletedAt) return;
                        e.preventDefault();
                        openMenu(m);
                      }}
                      onTouchStart={() => {
                        cancelPress();
                        pressTimer.current = setTimeout(() => openMenu(m), 450);
                      }}
                      onTouchEnd={cancelPress}
                      onTouchMove={cancelPress}
                      onTouchCancel={cancelPress}
                    >
                      <div
                        className={`relative rounded-2xl shadow-[0_1px_0.5px_rgb(0_0_0/0.08)] ${onlyMedia ? "p-1" : "px-3 py-1.5"} ${
                          mine ? "bg-[var(--bubble-mine)]" : "bg-[var(--bubble-other)]"
                        } ${!grouped ? (mine ? "rounded-tr-sm" : "rounded-tl-sm") : ""}`}
                      >
                        {!grouped && (
                          <span
                            aria-hidden
                            className={`absolute top-0 size-2.5 ${mine ? "-right-1.5 bg-[var(--bubble-mine)] [clip-path:polygon(0_0,100%_0,0_100%)]" : "-left-1.5 bg-[var(--bubble-other)] [clip-path:polygon(0_0,100%_0,100%_100%)]"}`}
                          />
                        )}
                        {showAuthor && <p className={`text-xs font-semibold text-brand-700 ${onlyMedia ? "px-2 pt-1" : ""}`}>{m.author.name}</p>}
                        {m.deletedAt ? (
                          <p className="pr-12 text-sm text-zinc-400 italic">This message was deleted</p>
                        ) : (
                          <>
                            {m.attachments?.length > 0 && (
                              <div className={`flex flex-col gap-1 ${m.body ? "mb-1 pt-1" : ""}`}>
                                {m.attachments.map((a) => (
                                  <AttachmentView key={a.id} a={a} />
                                ))}
                              </div>
                            )}
                            {m.body && (
                              <div className="text-[14.5px] leading-snug break-words whitespace-pre-wrap text-zinc-900 [&>*:last-child]:after:inline-block [&>*:last-child]:after:w-16 [&>*:last-child]:after:content-['']">
                                <RichText body={m.body} meId={meId} />
                              </div>
                            )}
                          </>
                        )}
                        <span
                          className={`flex items-center justify-end gap-1 text-[10.5px] tabular-nums ${
                            onlyMedia ? "absolute right-2.5 bottom-2 rounded-full bg-black/45 px-1.5 py-0.5 text-white" : "-mt-3.5 float-right ml-2 translate-y-1 text-zinc-500"
                          }`}
                        >
                          {m.editedAt && !m.deletedAt && <span>edited</span>}
                          {fmtTime(m.createdAt)}
                          {mine && isDm && !m.deletedAt && (read ? <Checks size={15} weight="bold" className="text-[var(--tick-read)]" /> : <Check size={14} weight="bold" />)}
                        </span>
                        <span className="clear-both block" />
                      </div>
                      {counts.length > 0 && (
                        <div className={`absolute -bottom-3 flex gap-0.5 ${mine ? "right-2" : "left-2"}`}>
                          {counts.map(({ e, users }) => (
                            <button
                              key={e}
                              type="button"
                              disabled={!canWrite}
                              onClick={() => react(m, e)}
                              className={`inline-flex items-center gap-0.5 rounded-full border px-1.5 py-px text-xs shadow-sm ${
                                users.includes(meId) ? "border-brand-600/40 bg-brand-50 text-brand-700" : "border-zinc-200 bg-[var(--surface)] text-zinc-600"
                              }`}
                            >
                              <span>{e}</span>
                              {users.length > 1 && <span className="tabular-nums">{users.length}</span>}
                            </button>
                          ))}
                        </div>
                      )}
                      {canWrite && !m.deletedAt && (
                        <button
                          type="button"
                          onClick={() => openMenu(m)}
                          aria-label="Message options"
                          className={`absolute top-1 right-1 hidden size-6 place-items-center rounded-full text-zinc-500 group-hover:grid hover:bg-black/5 focus-visible:grid ${
                            mine ? "bg-[var(--bubble-mine)]" : "bg-[var(--bubble-other)]"
                          }`}
                        >
                          <CaretDown size={14} weight="bold" />
                        </button>
                      )}
                    </div>
                  </div>
                </Fragment>
              );
            })}
            {typingIds.length > 0 && (
              <div className="mt-2.5 flex">
                <span className="flex items-center gap-1 rounded-2xl rounded-tl-sm bg-[var(--bubble-other)] px-3.5 py-3 shadow-[0_1px_0.5px_rgb(0_0_0/0.08)]">
                  {[0, 1, 2].map((d) => (
                    <span key={d} className="typing-dot size-1.5 rounded-full bg-zinc-500" style={{ animationDelay: `${d * 0.15}s` }} />
                  ))}
                </span>
              </div>
            )}
          </>
        )}
      </div>

      <MessageMenu
        message={menuFor}
        mine={menuFor?.author.id === meId}
        canEdit={!!menuFor && menuFor.author.id === meId && !!menuFor.body && !isDm}
        canDelete={!!menuFor && (menuFor.author.id === meId || (canModerate && !isDm))}
        myReactions={menuFor ? menuFor.reactions.filter((r) => r.userId === meId).map((r) => r.emoji) : []}
        onClose={() => setMenuFor(null)}
        onReact={(e) => menuFor && react(menuFor, e)}
        onCopy={() => {
          if (menuFor?.body) navigator.clipboard?.writeText(plainText(menuFor.body)).then(() => toast.success("Copied"));
        }}
        onEdit={() => {
          if (!menuFor) return;
          setEditing(menuFor);
          const { text: t, map } = fromTokens(menuFor.body);
          setText(t);
          setMentionMap(map);
        }}
        onDelete={() => menuFor && remove(menuFor)}
      />

      {canWrite ? (
        <form onSubmit={send} className="chat-wallpaper px-2 pt-1 pb-2 sm:px-4 sm:pb-3">
          {editing && (
            <div className="mb-1.5 flex items-center justify-between gap-2 rounded-xl border-l-4 border-amber-500 bg-[var(--surface)] px-3 py-1.5 shadow-sm">
              <span className="min-w-0">
                <span className="block text-xs font-semibold text-amber-700">Editing message</span>
                <span className="block truncate text-xs text-zinc-500">{plainText(editing.body)}</span>
              </span>
              <IconButton
                label="Cancel editing"
                onClick={() => {
                  setEditing(null);
                  setText("");
                }}
                className="size-7 sm:size-7"
              >
                <X size={15} />
              </IconButton>
            </div>
          )}
          {!editing && uploads.pending.length > 0 && (
            <div className="mb-1.5 rounded-xl bg-[var(--surface)] p-2 pb-0 shadow-sm">
              <PendingList pending={uploads.pending} onRemove={uploads.remove} />
            </div>
          )}
          <div className="flex items-end gap-1.5 sm:gap-2">
            <div className="relative min-w-0 flex-1 rounded-2xl bg-[var(--surface)] shadow-sm ring-1 ring-zinc-200/70 focus-within:ring-brand-600/40">
              {mentions.popup}
              {showFormat && <FormatToolbar area={area} value={text} onChange={setText} />}
              <textarea
                ref={area}
                rows={1}
                value={text}
                onChange={(e) => {
                  onType(e.target.value);
                  mentions.update(e.target.value, e.target.selectionStart);
                  e.target.style.height = "auto";
                  e.target.style.height = `${Math.min(e.target.scrollHeight, 200)}px`;
                }}
                onKeyDown={(e) => {
                  if (mentions.onKeyDown(e)) return;
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    send();
                  }
                }}
                onClick={(e) => mentions.update(e.currentTarget.value, e.currentTarget.selectionStart)}
                placeholder={editing ? "Edit your message" : `Message ${channelLabel(channel)}`}
                maxLength={4000}
                className="block max-h-52 min-h-11 w-full resize-none bg-transparent px-3.5 pt-3 pb-1 text-base leading-snug text-ink outline-none placeholder:text-zinc-400 sm:text-[14.5px]"
              />
              <div className="flex items-center gap-0.5 px-1.5 pb-1.5">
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
                      className="grid size-9 place-items-center rounded-full bg-zinc-100 text-zinc-600 transition hover:bg-zinc-200 hover:text-zinc-900"
                    >
                      <Plus size={18} weight="bold" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setShowFormat(!showFormat)}
                  aria-label="Formatting"
                  title="Show formatting"
                  className={`grid size-9 place-items-center rounded-full transition ${showFormat ? "bg-brand-50 text-brand-700" : "text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"}`}
                >
                  <TextAa size={19} />
                </button>
                <EmojiButton area={area} value={text} onChange={setText} />
                {people.length > 0 && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      const a = area.current;
                      const pos = a?.selectionStart ?? text.length;
                      const before = text.slice(0, pos);
                      const insert = before && !/\s$/.test(before) ? " @" : "@";
                      const next = before + insert + text.slice(pos);
                      setText(next);
                      requestAnimationFrame(() => {
                        a?.focus();
                        a?.setSelectionRange(pos + insert.length, pos + insert.length);
                        mentions.update(next, pos + insert.length);
                      });
                    }}
                    aria-label="Mention someone"
                    title="Mention someone"
                    className="grid size-9 place-items-center rounded-full text-[17px] font-semibold text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900"
                  >
                    @
                  </button>
                )}
                <span className="ml-auto hidden text-[11px] text-zinc-400 sm:block">Shift + Enter for a new line</span>
              </div>
            </div>
            {config?.uploads && !editing && !text.trim() && !uploads.ready.length && !uploads.busy ? (
              <VoiceButton onDone={(blob, name, ms) => uploads.add(blob, name, ms)} />
            ) : (
              <button
                type="submit"
                disabled={sending || uploads.busy || (!text.trim() && !uploads.ready.length)}
                aria-label={editing ? "Save" : "Send"}
                className="grid size-11 shrink-0 place-items-center rounded-full bg-brand-700 text-white shadow-sm transition hover:bg-brand-800 disabled:opacity-50"
              >
                {editing ? <Check size={20} weight="bold" /> : <SendHorizontal size={19} weight="fill" />}
              </button>
            )}
          </div>
        </form>
      ) : (
        <p className="border-t border-zinc-100 px-4 py-3 text-center text-xs text-zinc-500">Previewing: read-only</p>
      )}
    </>
  );
}

function MessageMenu({
  message,
  mine,
  canEdit,
  canDelete,
  myReactions,
  onClose,
  onReact,
  onCopy,
  onEdit,
  onDelete,
}: {
  message: Message | null;
  mine: boolean;
  canEdit: boolean;
  canDelete: boolean;
  myReactions: string[];
  onClose: () => void;
  onReact: (emoji: string) => void;
  onCopy: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  useEffect(() => {
    if (!message) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [message, onClose]);
  if (!message) return null;
  const run = (fn: () => void) => () => {
    onClose();
    fn();
  };
  const item = "flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] hover:bg-zinc-50 sm:py-2.5 sm:text-sm";
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 sm:items-center" onClick={onClose}>
      <div
        role="menu"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md overflow-hidden rounded-t-2xl bg-[var(--surface-raised)] pb-[env(safe-area-inset-bottom)] shadow-xl sm:w-72 sm:rounded-2xl sm:pb-0"
      >
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-zinc-300 sm:hidden" />
        {message.body && <p className="line-clamp-2 border-b border-zinc-100 px-4 pt-3 pb-2.5 text-[13px] text-zinc-500">{plainText(message.body)}</p>}
        <div className="flex justify-around border-b border-zinc-100 px-2 py-2">
          {REACTIONS.map((e) => (
            <button
              key={e}
              type="button"
              onClick={run(() => onReact(e))}
              className={`grid size-11 place-items-center rounded-full text-2xl transition hover:scale-110 ${myReactions.includes(e) ? "bg-brand-50" : "hover:bg-zinc-100"}`}
            >
              {e}
            </button>
          ))}
        </div>
        {message.body && (
          <button type="button" className={`${item} text-zinc-800`} onClick={run(onCopy)}>
            <Copy size={18} className="text-zinc-500" /> Copy
          </button>
        )}
        {canEdit && (
          <button type="button" className={`${item} text-zinc-800`} onClick={run(onEdit)}>
            <PencilLine size={18} className="text-zinc-500" /> Edit
          </button>
        )}
        {canDelete && (
          <button type="button" className={`${item} text-red-600`} onClick={run(onDelete)}>
            <Trash2 size={18} /> {mine ? "Delete for everyone" : "Delete message"}
          </button>
        )}
        <button type="button" className={`${item} justify-center border-t border-zinc-100 font-medium text-zinc-500 sm:hidden`} onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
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

function AlertsPrompt() {
  const [state, setState] = useState<NotificationPermission | "unsupported">(() =>
    alertsSupported() ? Notification.permission : "unsupported",
  );
  if (state !== "default") return null;
  return (
    <div className="mx-3 mb-3 flex items-center gap-3 rounded-xl bg-brand-50 px-3 py-2.5">
      <Bell size={18} className="shrink-0 text-brand-700" />
      <p className="min-w-0 flex-1 text-[13px] text-zinc-700">Get a pop-up when a message arrives</p>
      <button
        type="button"
        onClick={() => Notification.requestPermission().then(setState)}
        className="shrink-0 rounded-full bg-brand-700 px-3 py-1 text-xs font-semibold text-white hover:bg-brand-800"
      >
        Turn on
      </button>
    </div>
  );
}

function NewChannelDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [people, setPeople] = useState<ChatPerson[] | null>(null);
  const [members, setMembers] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || people) return;
    loadPeople().then((list) => {
      setPeople(list);
      setMembers((m) => m ?? list.map((p) => p.id));
    });
  }, [open, people]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSaving(true);
    try {
      const c = await api<{ id: string }>("/api/chat/channels", { method: "POST", body: { name, topic: topic || null, memberIds: members ?? [] } });
      setName("");
      setTopic("");
      setMembers(people?.map((p) => p.id) ?? null);
      onCreated(c.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="New channel" description="Only the people you add can see and post in it. You can add or remove people later.">
      <form onSubmit={create} className="space-y-4">
        <Field label="Name" hint="Lowercase, like general, sales or content-team">
          <input required value={name} onChange={(e) => setName(e.target.value.replace(/\s+/g, "-"))} maxLength={30} className={inputClass} placeholder="general" />
        </Field>
        <Field label="Topic" hint="Optional: what the channel is for">
          <input value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={200} className={inputClass} placeholder="Company-wide announcements and chat" />
        </Field>
        <div>
          <p className="mb-1.5 text-[13px] font-medium text-zinc-800">Members {members ? `(${members.length})` : ""}</p>
          {!people || !members ? <Skeleton className="h-40" /> : <PeoplePicker people={people} selected={members} onChange={setMembers} />}
        </div>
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
