"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, isAdmin as hasAdminAccess } from "@/lib/api";
import { useAuth } from "./AuthProvider";
import { chatSocket } from "@/lib/chatSocket";

export type StatusKind = "available" | "idle" | "busy" | "away" | "offline";
export type PersonStatus = { id: string; status: StatusKind; text: string | null; until: string | null; online: boolean; lastSeenAt: string | null };
export type StatusChoice = "AUTO" | "BUSY" | "AWAY";
export type StatusDuration = "1h" | "2h" | "4h" | "today" | "forever";

const IDLE_AFTER_MS = 5 * 60_000;

export type PresencePerson = {
  id: string;
  name: string;
  designation: string | null;
  photoUpdatedAt: string | null;
  lastSeenAt: string;
  online: boolean;
};

type Ctx = {
  people: PresencePerson[];
  online: Set<string>;
  statuses: Record<string, PersonStatus>;
  setMyStatus: (status: StatusChoice, text?: string | null, duration?: StatusDuration) => Promise<void>;
};
const PresenceContext = createContext<Ctx>({ people: [], online: new Set(), statuses: {}, setMyStatus: async () => {} });

export function PresenceProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const userId = user && !user.mustChangePassword ? user.id : null;
  const admin = hasAdminAccess(user);
  const [people, setPeople] = useState<PresencePerson[]>([]);
  const [statuses, setStatuses] = useState<Record<string, PersonStatus>>({});

  const loadStatuses = useCallback(() => {
    api<PersonStatus[]>("/api/presence/statuses")
      .then((list) => setStatuses(Object.fromEntries(list.map((x) => [x.id, x]))))
      .catch(() => {});
  }, []);

  const setMyStatus = useCallback(async (status: StatusChoice, text?: string | null, duration: StatusDuration = "forever") => {
    const me = await api<PersonStatus>("/api/presence/me", { method: "PUT", body: { status, text: text || null, duration } });
    setStatuses((all) => ({ ...all, [me.id]: me }));
  }, []);

  useEffect(() => {
    if (!userId) return;
    const first = setTimeout(loadStatuses, 0);
    const timer = setInterval(() => document.visibilityState === "visible" && loadStatuses(), 60_000);
    let off = () => {};
    chatSocket().then((sock) => {
      if (!sock) return;
      const onChange = (x: PersonStatus) => setStatuses((all) => ({ ...all, [x.id]: x }));
      sock.on("presence:changed", onChange);
      off = () => sock.off("presence:changed", onChange);
    });
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      off();
    };
  }, [userId, loadStatuses]);

  const loadPeople = useCallback(() => {
    api<{ people: PresencePerson[] }>("/api/presence")
      .then((r) => setPeople(r.people))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!userId) return;
    let lastActive = Date.now();
    let sentIdle = false;
    const beat = () => {
      sentIdle = document.visibilityState !== "visible" || Date.now() - lastActive > IDLE_AFTER_MS;
      api("/api/presence", { method: "POST", body: { idle: sentIdle } })
        .then(() => admin && loadPeople())
        .catch(() => {});
    };
    const away = () => navigator.sendBeacon?.("/api/presence/away");
    const onVisibility = () => {
      if (document.visibilityState === "visible") lastActive = Date.now();
      beat();
    };
    const onActivity = () => {
      lastActive = Date.now();
      if (sentIdle) beat();
    };
    const activityEvents = ["pointerdown", "pointermove", "keydown", "touchstart", "wheel"] as const;
    activityEvents.forEach((ev) => window.addEventListener(ev, onActivity, { passive: true }));
    const first = setTimeout(beat, 0);
    const heartbeat = setInterval(beat, 45_000);
    const refresh = admin ? setInterval(() => document.visibilityState === "visible" && loadPeople(), 30_000) : undefined;
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", away);
    return () => {
      clearTimeout(first);
      clearInterval(heartbeat);
      clearInterval(refresh);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", away);
      activityEvents.forEach((ev) => window.removeEventListener(ev, onActivity));
      setPeople([]);
    };
  }, [userId, admin, loadPeople]);

  const online = new Set([...people.filter((p) => p.online).map((p) => p.id), ...Object.values(statuses).filter((x) => x.online).map((x) => x.id)]);
  return <PresenceContext.Provider value={{ people, online, statuses, setMyStatus }}>{children}</PresenceContext.Provider>;
}

export const usePresence = () => useContext(PresenceContext);

export function lastSeenText(iso: string) {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
}

export const statusLook: Record<StatusKind, { label: string; dot: string }> = {
  available: { label: "Available", dot: "bg-emerald-500" },
  idle: { label: "Idle", dot: "bg-amber-400" },
  busy: { label: "Busy", dot: "bg-red-500" },
  away: { label: "Not available", dot: "bg-zinc-400" },
  offline: { label: "Offline", dot: "" },
};

export function statusLine(st: PersonStatus | undefined) {
  if (!st) return "";
  if (st.status === "offline") return st.lastSeenAt ? `Last seen ${lastSeenText(st.lastSeenAt).toLowerCase()}` : "Offline";
  return st.text ? `${statusLook[st.status].label} · ${st.text}` : statusLook[st.status].label;
}
