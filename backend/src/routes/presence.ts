import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { requireAdmin, requireAuth } from "../lib/auth.js";
import { emitAll } from "../lib/realtime.js";
import { todayString } from "../lib/dates.js";

const router = Router();
router.use(requireAuth);

const ONLINE_MS = 90_000;

type Row = { id: string; idle: boolean; onlineUntil: Date | null; presence: string | null; presenceText: string | null; presenceUntil: Date | null; lastSeenAt: Date | null };

export function statusOf(u: Row, now = Date.now()) {
  const manual = u.presence && (!u.presenceUntil || u.presenceUntil.getTime() > now) ? u.presence : null;
  const online = !!u.onlineUntil && u.onlineUntil.getTime() > now;
  const status = manual === "BUSY" ? "busy" : manual === "AWAY" ? "away" : online ? (u.idle ? "idle" : "available") : "offline";
  return { id: u.id, status, text: manual ? u.presenceText : null, until: manual ? u.presenceUntil : null, online, lastSeenAt: u.lastSeenAt };
}

const statusSelect = { id: true, idle: true, onlineUntil: true, presence: true, presenceText: true, presenceUntil: true, lastSeenAt: true } as const;

async function broadcast(userId: string) {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: statusSelect });
  if (u) emitAll("presence:changed", statusOf(u));
}

router.post("/", async (req, res) => {
  if (req.get("x-view-as")) return res.json({ ok: true });
  const idle = req.body?.idle === true;
  const now = new Date();
  const before = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { idle: true, onlineUntil: true } });
  await prisma.user.update({ where: { id: req.user!.id }, data: { lastSeenAt: now, onlineUntil: new Date(now.getTime() + ONLINE_MS), idle } });
  const wasOnline = !!before?.onlineUntil && before.onlineUntil.getTime() > now.getTime();
  if (!wasOnline || before?.idle !== idle) await broadcast(req.user!.id);
  res.json({ ok: true });
});

router.post("/away", async (req, res) => {
  await prisma.user.update({ where: { id: req.user!.id }, data: { onlineUntil: new Date() } });
  await broadcast(req.user!.id);
  res.json({ ok: true });
});

router.get("/statuses", async (_req, res) => {
  const users = await prisma.user.findMany({ where: { active: true }, select: statusSelect });
  const now = Date.now();
  res.json(users.map((u) => statusOf(u, now)));
});

router.put("/me", async (req, res) => {
  const parsed = z
    .object({
      status: z.enum(["AUTO", "BUSY", "AWAY"]),
      text: z.string().trim().max(80).optional().nullable(),
      duration: z.enum(["1h", "2h", "4h", "today", "forever"]).default("forever"),
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Pick a status" });
  const { status, text, duration } = parsed.data;
  const now = Date.now();
  const until =
    status === "AUTO" || duration === "forever"
      ? null
      : duration === "today"
        ? new Date(`${todayString()}T23:59:59+05:30`)
        : new Date(now + Number(duration.replace("h", "")) * 3600_000);
  await prisma.user.update({
    where: { id: req.user!.id },
    data: status === "AUTO" ? { presence: null, presenceText: null, presenceUntil: null } : { presence: status, presenceText: text || null, presenceUntil: until },
  });
  await broadcast(req.user!.id);
  const u = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id }, select: statusSelect });
  res.json(statusOf(u));
});

router.get("/", requireAdmin, async (_req, res) => {
  const users = await prisma.user.findMany({
    where: { active: true, lastSeenAt: { not: null } },
    select: { id: true, name: true, designation: true, photoUpdatedAt: true, lastSeenAt: true, onlineUntil: true },
    orderBy: { lastSeenAt: "desc" },
  });
  const now = Date.now();
  res.json({
    people: users.map(({ onlineUntil, ...u }) => ({ ...u, online: !!onlineUntil && onlineUntil.getTime() > now })),
  });
});

export default router;
