import type { Server as HttpServer } from "node:http";
import jwt from "jsonwebtoken";
import { Server } from "socket.io";
import { prisma } from "./prisma.js";

let io: Server | null = null;
const SOCKET_TOKEN_SECRET = `${process.env.JWT_SECRET}:socket`;

export const socketToken = (userId: string) => jwt.sign({ sub: userId }, SOCKET_TOKEN_SECRET, { expiresIn: "10m", algorithm: "HS256" });

export async function channelMemberIds(channelId: string) {
  const rows = await prisma.channelMember.findMany({ where: { channelId }, select: { userId: true } });
  return rows.map((r) => r.userId);
}

export async function removeFromChannels(userId: string) {
  const rows = await prisma.channelMember.findMany({ where: { userId, channel: { kind: "CHANNEL" } }, select: { channelId: true } });
  if (!rows.length) return 0;
  const channelIds = rows.map((r) => r.channelId);
  await prisma.channelMember.deleteMany({ where: { userId, channelId: { in: channelIds } } });
  const others = await prisma.channelMember.findMany({ where: { channelId: { in: channelIds } }, select: { userId: true } });
  emitTo([...new Set([userId, ...others.map((o) => o.userId)])], "channels:changed", {});
  return rows.length;
}

export function emitAll(event: string, payload: unknown) {
  io?.emit(event, payload);
}

export function emitTo(userIds: string[], event: string, payload: unknown) {
  if (!io || !userIds.length) return;
  io.to(userIds.map((id) => `user:${id}`)).emit(event, payload);
}

export function startRealtime(server: HttpServer) {
  io = new Server(server, {
    path: "/socket.io",
    cors: { origin: process.env.FRONTEND_URL || false, credentials: true },
  });

  io.use((socket, next) => {
    try {
      const token = String(socket.handshake.auth?.token ?? "");
      const payload = jwt.verify(token, SOCKET_TOKEN_SECRET, { algorithms: ["HS256"] }) as jwt.JwtPayload;
      socket.data.userId = payload.sub;
      next();
    } catch {
      next(new Error("unauthorized"));
    }
  });

  io.on("connection", (socket) => {
    const userId = socket.data.userId as string;
    socket.join(`user:${userId}`);

    socket.on("typing", async (channelId: unknown) => {
      if (typeof channelId !== "string") return;
      const members = await channelMemberIds(channelId);
      if (!members.includes(userId)) return;
      emitTo(
        members.filter((id) => id !== userId),
        "typing",
        { channelId, userId },
      );
    });
  });
}
