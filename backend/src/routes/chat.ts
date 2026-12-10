import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { isAdmin, requireAuth } from "../lib/auth.js";
import { channelMemberIds, emitTo, socketToken } from "../lib/realtime.js";
import { notify } from "../lib/notify.js";
import { storageReady, uploadUrl, viewUrl } from "../lib/storage.js";

const router = Router();
router.use(requireAuth);

const REACTIONS = ["👍", "❤️", "😂", "🎉", "✅", "👀"];
const personSelect = { id: true, name: true, photoUpdatedAt: true, designation: true } as const;
const attachmentSelect = { id: true, key: true, name: true, type: true, size: true, durationMs: true, createdAt: true } as const;
const messageInclude = {
  author: { select: personSelect },
  reactions: { select: { userId: true, emoji: true } },
  attachments: { select: attachmentSelect, orderBy: { createdAt: "asc" as const } },
} as const;

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MENTION = /@\[([^\]\n]{1,80})\]\(([a-z0-9]{8,40})\)/g;
const FILE_TYPES = [
  "image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif",
  "video/mp4", "video/quicktime", "video/webm",
  "audio/webm", "audio/mp4", "audio/mpeg", "audio/ogg", "audio/wav", "audio/aac",
  "application/pdf", "text/plain", "text/csv",
  "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint", "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/zip",
];
const viewable = (type: string) => /^(image|video|audio)\//.test(type) || type === "application/pdf";

type AttachmentRow = { id: string; key: string; name: string; type: string; size: number; durationMs: number | null; createdAt: Date };
const withUrl = async (a: AttachmentRow) => {
  const { key, ...rest } = a;
  return { ...rest, url: storageReady() ? await viewUrl(key, a.name, viewable(a.type)) : null };
};

type MessageRow = Awaited<ReturnType<typeof loadMessage>>;
const loadMessage = (id: string) => prisma.message.findUniqueOrThrow({ where: { id }, include: messageInclude });

const present = async (m: MessageRow) =>
  m.deletedAt ? { ...m, body: "", reactions: [], attachments: [] } : { ...m, attachments: await Promise.all(m.attachments.map(withUrl)) };

type Viewer = { id: string; role: string };

async function canSee(viewer: Viewer, channelId: string) {
  const channel = await prisma.channel.findUnique({ where: { id: channelId }, select: { id: true, kind: true, archived: true, name: true } });
  if (!channel) return null;
  if (channel.kind === "CHANNEL" && isAdmin(viewer)) return channel;
  const member = await prisma.channelMember.findUnique({ where: { channelId_userId: { channelId, userId: viewer.id } } });
  return member ? channel : null;
}

const audience = (channelId: string) => channelMemberIds(channelId);

async function notifyChat(recipients: string[], channel: { id: string; kind: string; name: string | null }, author: string, preview: string) {
  const link = `/chat?c=${channel.id}`;
  const first = author.split(" ")[0];
  await Promise.all(
    recipients.map(async (userId) => {
      const open = await prisma.notification.findFirst({ where: { userId, link, readAt: null }, orderBy: { createdAt: "desc" } });
      const count = open ? Number(/\((\d+) new/.exec(open.title)?.[1] ?? 1) + 1 : 1;
      const where = channel.kind === "DM" ? first : `#${channel.name}`;
      const title = count > 1 ? `${where} (${count} new messages)` : channel.kind === "DM" ? `Message from ${author}` : `New message in #${channel.name}`;
      const body = channel.kind === "DM" ? preview : `${first}: ${preview}`;
      if (open) await prisma.notification.update({ where: { id: open.id }, data: { title, body: body.slice(0, 300), createdAt: new Date() } });
      else await prisma.notification.create({ data: { userId, title, body: body.slice(0, 300), link } });
    }),
  ).catch((err) => console.error("chat notify failed", err));
  emitTo(recipients, "notifications:changed", {});
}

router.get("/config", (_req, res) => {
  res.json({ uploads: storageReady(), maxFileBytes: MAX_FILE_BYTES, types: FILE_TYPES });
});

router.post("/uploads", async (req, res) => {
  if (!storageReady()) return res.status(503).json({ error: "File sharing isn't set up yet" });
  const parsed = z
    .object({
      channelId: z.string().min(1),
      name: z.string().trim().min(1).max(200),
      type: z.string().max(120),
      size: z.number().int().positive(),
      durationMs: z.number().int().positive().max(3_600_000).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "That file can't be sent" });
  const { channelId, name, size, durationMs } = parsed.data;
  const type = parsed.data.type.split(";")[0].trim().toLowerCase();
  if (!FILE_TYPES.includes(type)) return res.status(400).json({ error: "That file type can't be shared. Send photos, videos, voice notes, PDFs or Office files." });
  if (size > MAX_FILE_BYTES) return res.status(400).json({ error: "Files can be at most 25 MB" });
  const channel = await canSee(req.user!, channelId);
  if (!channel || channel.archived) return res.status(404).json({ error: "Conversation not found" });
  const safe = name.replace(/[^\w.\- ]/g, "_").slice(-120);
  const key = `chat/${channelId}/${Date.now()}-${Math.random().toString(36).slice(2, 10)}-${safe}`;
  const row = await prisma.messageAttachment.create({ data: { channelId, uploaderId: req.user!.id, key, name, type, size, durationMs: durationMs ?? null } });
  res.status(201).json({ id: row.id, uploadUrl: await uploadUrl(key, type, size), type });
});

router.get("/channels/:id/files", async (req, res) => {
  const channelId = String(req.params.id);
  if (!(await canSee(req.user!, channelId))) return res.status(404).json({ error: "Conversation not found" });
  const files = await prisma.messageAttachment.findMany({
    where: { channelId, message: { deletedAt: null } },
    select: { ...attachmentSelect, uploader: { select: { id: true, name: true } } },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  res.json(await Promise.all(files.map(async ({ uploader, ...a }) => ({ ...(await withUrl(a)), uploader }))));
});

router.get("/socket-token", (req, res) => {
  res.json({ token: socketToken(req.user!.id) });
});

router.get("/channels", async (req, res) => {
  const me = req.user!.id;
  const channels = await prisma.channel.findMany({
    where: isAdmin(req.user!)
      ? { OR: [{ kind: "CHANNEL", archived: false }, { kind: "DM", members: { some: { userId: me } } }] }
      : { members: { some: { userId: me } }, archived: false },
    include: {
      members: { select: { userId: true, lastReadAt: true, user: { select: personSelect } } },
      messages: { where: { deletedAt: null }, orderBy: { createdAt: "desc" }, take: 1, select: { body: true, createdAt: true, author: { select: { id: true, name: true } } } },
    },
    orderBy: [{ lastMessageAt: { sort: "desc", nulls: "last" } }, { createdAt: "asc" }],
  });

  const rows = await Promise.all(
    channels.map(async (c) => {
      const mine = c.members.find((m) => m.userId === me);
      const unread = mine
        ? await prisma.message.count({ where: { channelId: c.id, deletedAt: null, authorId: { not: me }, createdAt: { gt: mine.lastReadAt } } })
        : 0;
      const otherMember = c.kind === "DM" ? (c.members.find((m) => m.userId !== me) ?? c.members[0]) : null;
      const other = otherMember?.user ?? null;
      return {
        id: c.id,
        kind: c.kind,
        name: c.kind === "DM" ? (other?.name ?? "Direct message") : c.name,
        topic: c.topic,
        other,
        otherReadAt: otherMember && otherMember.userId !== me ? otherMember.lastReadAt : null,
        joined: !!mine,
        memberCount: c.members.length,
        unread,
        lastMessage: c.messages[0] ?? null,
        lastMessageAt: c.lastMessageAt,
      };
    }),
  );
  res.json(rows);
});

router.get("/unread", async (req, res) => {
  const me = req.user!.id;
  const memberships = await prisma.channelMember.findMany({ where: { userId: me, channel: { archived: false } }, select: { channelId: true, lastReadAt: true } });
  let total = 0;
  for (const m of memberships) {
    total += await prisma.message.count({ where: { channelId: m.channelId, deletedAt: null, authorId: { not: me }, createdAt: { gt: m.lastReadAt } } });
  }
  res.json({ unread: total });
});

const channelSchema = z.object({
  name: z
    .string({ error: "Give the channel a name" })
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9-]{1,29}$/, "Use 2–30 letters, numbers or dashes, like sales-team"),
  topic: z.string().trim().max(200).optional().nullable(),
  memberIds: z.array(z.string()).max(500).optional(),
});

router.post("/channels", async (req, res) => {
  if (!isAdmin(req.user!)) return res.status(403).json({ error: "Only admins can create channels" });
  const parsed = channelSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const exists = await prisma.channel.findFirst({ where: { kind: "CHANNEL", name: parsed.data.name } });
  if (exists) return res.status(409).json({ error: "A channel with that name already exists" });
  const people = await prisma.user.findMany({
    where: { active: true, ...(parsed.data.memberIds && { id: { in: parsed.data.memberIds } }) },
    select: { id: true },
  });
  const ids = [...new Set([req.user!.id, ...people.map((p) => p.id)])];
  const channel = await prisma.channel.create({
    data: { kind: "CHANNEL", name: parsed.data.name, topic: parsed.data.topic || null, createdById: req.user!.id, members: { create: ids.map((userId) => ({ userId })) } },
  });
  emitTo(ids, "channels:changed", {});
  await notify(
    ids.filter((id) => id !== req.user!.id),
    { title: `${req.user!.name} added you to #${channel.name}`, body: channel.topic, link: `/chat?c=${channel.id}` },
  );
  res.status(201).json(channel);
});

router.patch("/channels/:id", async (req, res) => {
  if (!isAdmin(req.user!)) return res.status(403).json({ error: "Only admins can change channels" });
  const parsed = channelSchema.omit({ memberIds: true }).partial().extend({ archived: z.boolean().optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const channel = await prisma.channel.findUnique({ where: { id: String(req.params.id) } });
  if (!channel || channel.kind !== "CHANNEL") return res.status(404).json({ error: "Channel not found" });
  const updated = await prisma.channel.update({ where: { id: channel.id }, data: { ...parsed.data, topic: parsed.data.topic === undefined ? undefined : parsed.data.topic || null } });
  emitTo(await audience(channel.id), "channels:changed", {});
  res.json(updated);
});

router.get("/channels/:id/members", async (req, res) => {
  const channel = await canSee(req.user!, String(req.params.id));
  if (!channel) return res.status(404).json({ error: "Conversation not found" });
  const members = await prisma.channelMember.findMany({
    where: { channelId: channel.id },
    select: { user: { select: personSelect } },
    orderBy: { joinedAt: "asc" },
  });
  res.json(members.map((m) => m.user));
});

router.post("/channels/:id/members", async (req, res) => {
  if (!isAdmin(req.user!)) return res.status(403).json({ error: "Only admins can add people" });
  const parsed = z.object({ userIds: z.array(z.string()).min(1).max(500) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Pick at least one person" });
  const channel = await prisma.channel.findUnique({ where: { id: String(req.params.id) } });
  if (!channel || channel.kind !== "CHANNEL") return res.status(404).json({ error: "Channel not found" });
  const people = await prisma.user.findMany({ where: { active: true, id: { in: parsed.data.userIds } }, select: { id: true } });
  const existing = new Set(await channelMemberIds(channel.id));
  const added = people.map((p) => p.id).filter((id) => !existing.has(id));
  if (added.length) {
    await prisma.channelMember.createMany({ data: added.map((userId) => ({ channelId: channel.id, userId })), skipDuplicates: true });
    await notify(added, { title: `${req.user!.name} added you to #${channel.name}`, body: channel.topic, link: `/chat?c=${channel.id}` });
  }
  emitTo([...existing, ...added], "channels:changed", {});
  res.json({ added: added.length });
});

router.delete("/channels/:id/members/:userId", async (req, res) => {
  if (!isAdmin(req.user!)) return res.status(403).json({ error: "Only admins can remove people" });
  const channel = await prisma.channel.findUnique({ where: { id: String(req.params.id) } });
  if (!channel || channel.kind !== "CHANNEL") return res.status(404).json({ error: "Channel not found" });
  const members = await channelMemberIds(channel.id);
  await prisma.channelMember.deleteMany({ where: { channelId: channel.id, userId: String(req.params.userId) } });
  emitTo(members, "channels:changed", {});
  res.json({ ok: true });
});

router.delete("/channels/:id", async (req, res) => {
  if (!isAdmin(req.user!)) return res.status(403).json({ error: "Only admins can delete channels" });
  const channel = await prisma.channel.findUnique({ where: { id: String(req.params.id) } });
  if (!channel || channel.kind !== "CHANNEL") return res.status(404).json({ error: "Channel not found" });
  const members = await channelMemberIds(channel.id);
  await prisma.channel.delete({ where: { id: channel.id } });
  emitTo(members, "channels:changed", { deleted: channel.id });
  res.json({ ok: true });
});

router.post("/dm", async (req, res) => {
  const parsed = z.object({ userId: z.string().min(1) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Pick a person" });
  const me = req.user!.id;
  const other = await prisma.user.findFirst({ where: { id: parsed.data.userId, active: true }, select: { id: true } });
  if (!other) return res.status(404).json({ error: "Person not found" });
  const dmKey = [me, other.id].sort().join(":");
  const channel =
    (await prisma.channel.findUnique({ where: { dmKey } })) ??
    (await prisma.channel.create({
      data: { kind: "DM", dmKey, createdById: me, members: { create: [...new Set([me, other.id])].map((userId) => ({ userId })) } },
    }));
  res.json({ id: channel.id });
});

router.get("/channels/:id/messages", async (req, res) => {
  const channelId = String(req.params.id);
  const channel = await canSee(req.user!, channelId);
  if (!channel) return res.status(404).json({ error: "Conversation not found" });
  const before = z.iso.datetime().optional().safeParse(req.query.before);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const messages = await prisma.message.findMany({
    where: { channelId, ...(before.success && before.data && { createdAt: { lt: new Date(before.data) } }) },
    include: messageInclude,
    orderBy: { createdAt: "desc" },
    take: limit,
  });
  res.json({ messages: await Promise.all(messages.reverse().map(present)), hasMore: messages.length === limit });
});

router.post("/channels/:id/read", async (req, res) => {
  const channelId = String(req.params.id);
  const me = req.user!.id;
  if (!(await canSee(req.user!, channelId))) return res.status(404).json({ error: "Conversation not found" });
  if (req.get("x-view-as")) return res.json({ ok: true });
  const at = new Date();
  await prisma.channelMember.updateMany({ where: { channelId, userId: me }, data: { lastReadAt: at } });
  await prisma.notification.updateMany({ where: { userId: me, link: `/chat?c=${channelId}`, readAt: null }, data: { readAt: at } });
  const channel = await prisma.channel.findUnique({ where: { id: channelId }, select: { kind: true } });
  if (channel?.kind === "DM") emitTo((await channelMemberIds(channelId)).filter((id) => id !== me), "channel:read", { channelId, userId: me, at });
  res.json({ ok: true });
});

router.post("/channels/:id/messages", async (req, res) => {
  const channelId = String(req.params.id);
  const me = req.user!.id;
  const channel = await canSee(req.user!, channelId);
  if (!channel) return res.status(404).json({ error: "Conversation not found" });
  if (channel.archived) return res.status(400).json({ error: "This channel is archived" });
  const parsed = z
    .object({
      body: z.string().trim().max(4000, "That message is too long").default(""),
      attachmentIds: z.array(z.string()).max(10, "Send at most 10 files at once").default([]),
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { body, attachmentIds } = parsed.data;
  if (!body && !attachmentIds.length) return res.status(400).json({ error: "Write a message" });
  if (attachmentIds.length) {
    const mine = await prisma.messageAttachment.count({ where: { id: { in: attachmentIds }, uploaderId: me, channelId, messageId: null } });
    if (mine !== attachmentIds.length) return res.status(400).json({ error: "Some files didn't finish uploading. Try again." });
  }

  const now = new Date();
  const created = await prisma.message.create({ data: { channelId, authorId: me, body, createdAt: now } });
  if (attachmentIds.length) await prisma.messageAttachment.updateMany({ where: { id: { in: attachmentIds } }, data: { messageId: created.id } });
  await prisma.$transaction([
    prisma.channel.update({ where: { id: channelId }, data: { lastMessageAt: now } }),
    prisma.channelMember.upsert({
      where: { channelId_userId: { channelId, userId: me } },
      create: { channelId, userId: me, lastReadAt: now },
      update: { lastReadAt: now },
    }),
  ]);
  const message = await present(await loadMessage(created.id));
  const members = await audience(channelId);
  emitTo(members, "message:new", message);
  res.status(201).json(message);
  const plain = body.replace(MENTION, "@$1").replace(/(\*\*|__|~~|```|`)/g, "");
  const preview = plain || (attachmentIds.length === 1 ? "Sent a file" : `Sent ${attachmentIds.length} files`);
  const mentioned = [...new Set([...body.matchAll(MENTION)].map((m) => m[2]))].filter((id) => id !== me && members.includes(id));
  if (mentioned.length) {
    const where = channel.kind === "DM" ? "a message" : `#${channel.name}`;
    await notify(mentioned, { title: `${req.user!.name} mentioned you in ${where}`, body: preview.slice(0, 300), link: `/chat?c=${channelId}` });
    emitTo(mentioned, "notifications:changed", {});
  }
  void notifyChat(members.filter((id) => id !== me && !mentioned.includes(id)), channel, req.user!.name, preview.slice(0, 160));
});

async function broadcastUpdate(messageId: string) {
  const message = await present(await loadMessage(messageId));
  emitTo(await audience(message.channelId), "message:update", message);
  return message;
}

router.patch("/messages/:id", async (req, res) => {
  const parsed = z.object({ body: z.string().trim().min(1, "Write a message").max(4000) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const m = await prisma.message.findUnique({ where: { id: String(req.params.id) }, include: { channel: { select: { kind: true } } } });
  if (!m || m.deletedAt || m.authorId !== req.user!.id) return res.status(404).json({ error: "Message not found" });
  if (m.channel.kind === "DM") return res.status(400).json({ error: "Messages in personal chats can't be edited, only deleted" });
  await prisma.message.update({ where: { id: m.id }, data: { body: parsed.data.body, editedAt: new Date() } });
  res.json(await broadcastUpdate(m.id));
});

router.delete("/messages/:id", async (req, res) => {
  const m = await prisma.message.findUnique({ where: { id: String(req.params.id) }, include: { channel: { select: { kind: true } } } });
  const allowed = m && (m.authorId === req.user!.id || (m.channel.kind === "CHANNEL" && isAdmin(req.user!)));
  if (!m || m.deletedAt || !allowed) return res.status(404).json({ error: "Message not found" });
  await prisma.message.update({ where: { id: m.id }, data: { deletedAt: new Date() } });
  res.json(await broadcastUpdate(m.id));
});

router.post("/messages/:id/reactions", async (req, res) => {
  const parsed = z.object({ emoji: z.enum(REACTIONS) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Pick a reaction" });
  const me = req.user!.id;
  const m = await prisma.message.findUnique({ where: { id: String(req.params.id) } });
  if (!m || m.deletedAt || !(await canSee(req.user!, m.channelId))) return res.status(404).json({ error: "Message not found" });
  const key = { messageId_userId_emoji: { messageId: m.id, userId: me, emoji: parsed.data.emoji } };
  const existing = await prisma.messageReaction.findUnique({ where: key });
  if (existing) await prisma.messageReaction.delete({ where: key });
  else await prisma.messageReaction.create({ data: { messageId: m.id, userId: me, emoji: parsed.data.emoji } });
  res.json(await broadcastUpdate(m.id));
});

export default router;
