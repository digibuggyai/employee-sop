"use client";

import { io, type Socket } from "socket.io-client";
import { api } from "./api";

let socket: Socket | null = null;
let starting: Promise<Socket | null> | null = null;

const url = process.env.NEXT_PUBLIC_SOCKET_URL;

export function chatSocket(): Promise<Socket | null> {
  if (!url) return Promise.resolve(null);
  if (socket) return Promise.resolve(socket);
  if (starting) return starting;
  starting = api<{ token: string }>("/api/chat/socket-token")
    .then(({ token }) => {
      socket = io(url, {
        path: "/socket.io",
        transports: ["websocket", "polling"],
        auth: (cb) => {
          api<{ token: string }>("/api/chat/socket-token")
            .then((r) => cb({ token: r.token }))
            .catch(() => cb({ token }));
        },
      });
      return socket;
    })
    .catch(() => null)
    .finally(() => {
      starting = null;
    });
  return starting;
}

export const realtimeEnabled = !!url;
