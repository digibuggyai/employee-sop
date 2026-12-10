"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { chatSocket } from "@/lib/chatSocket";
import { useAuth } from "./AuthProvider";
import { usePresence } from "./Presence";

type Incoming = { channelId: string; body: string; author: { id: string; name: string }; attachments?: unknown[] };

export const alertsSupported = () => typeof window !== "undefined" && "Notification" in window;

export default function ChatAlerts() {
  const { user } = useAuth();
  const router = useRouter();
  const me = user?.id;
  const { statuses } = usePresence();
  const busy = !!me && statuses[me]?.status === "busy";

  useEffect(() => {
    if (!me || busy || !alertsSupported()) return;
    let off = () => {};
    chatSocket().then((s) => {
      if (!s) return;
      const onNew = (m: Incoming) => {
        if (m.author.id === me || Notification.permission !== "granted") return;
        const params = new URLSearchParams(window.location.search);
        const looking = document.visibilityState === "visible" && window.location.pathname === "/chat" && params.get("c") === m.channelId;
        if (looking) return;
        const n = new Notification(m.author.name, {
          body: m.body || (m.attachments?.length ? "Sent a file" : "New message"),
          tag: m.channelId,
          icon: "/icon.png",
        });
        n.onclick = () => {
          window.focus();
          router.push(`/chat?c=${m.channelId}`);
          n.close();
        };
      };
      s.on("message:new", onNew);
      off = () => s.off("message:new", onNew);
    });
    return () => off();
  }, [me, busy, router]);

  return null;
}
