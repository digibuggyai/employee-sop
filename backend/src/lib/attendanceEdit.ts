import { z } from "zod";
import { prisma } from "./prisma.js";
import { istDateTime, toDbDate, todayString } from "./dates.js";
import { syncMakeUps } from "./makeups.js";

export const dayChangeSchema = z.object({
  date: z.iso.date(),
  place: z.enum(["IN_OFFICE", "WFH"]).optional(),
  checkIn: z.string().regex(/^\d{2}:\d{2}$/, "Use HH:MM for the in time").optional(),
  checkOut: z.string().regex(/^\d{2}:\d{2}$/, "Use HH:MM for the out time").nullable().optional(),
  note: z.string().trim().max(300).nullable().optional(),
  halfDay: z.boolean().optional(),
  plan: z.string().trim().max(5000).nullable().optional(),
  report: z.string().trim().max(5000).nullable().optional(),
});
export const adminDayChangeSchema = dayChangeSchema.extend({ wfhFullDay: z.boolean().optional() });
export type DayChangeInput = z.infer<typeof dayChangeSchema> & { wfhFullDay?: boolean };

export type DayChange = {
  place?: "IN_OFFICE" | "WFH";
  checkIn?: Date;
  checkOut?: Date | null;
  note?: string | null;
  halfDay?: boolean;
  wfhFullDay?: boolean;
  plan?: string | null;
  report?: string | null;
};

export function toDayChange(input: DayChangeInput): DayChange {
  return {
    place: input.place,
    checkIn: input.checkIn ? istDateTime(input.date, input.checkIn) : undefined,
    checkOut: input.checkOut === undefined ? undefined : input.checkOut ? istDateTime(input.date, input.checkOut) : null,
    note: input.note === undefined ? undefined : input.note || null,
    halfDay: input.halfDay,
    wfhFullDay: input.wfhFullDay,
    plan: input.plan === undefined ? undefined : input.plan || null,
    report: input.report === undefined ? undefined : input.report || null,
  };
}

const MAX_SESSION_MS = 20 * 3600_000;

export async function checkDayChange(userId: string, date: string, change: DayChange): Promise<string | null> {
  if (date > todayString()) return "You can't change a day in the future";
  const current = await prisma.attendance.findUnique({ where: { userId_date: { userId, date: toDbDate(date) } } });

  if (!current && (!change.place || !change.checkIn)) return "Add the place and the in time for this day";

  const startAt = change.checkIn ?? current?.checkIn;
  if (startAt && change.checkOut && change.checkOut <= startAt) change.checkOut = new Date(change.checkOut.getTime() + 864e5);
  const checkIn = change.checkIn ?? current?.checkIn;
  const checkOut = change.checkOut === undefined ? current?.checkOut : change.checkOut;
  if (checkIn && checkOut && checkOut.getTime() - checkIn.getTime() > MAX_SESSION_MS) return "A work session can be at most 20 hours";
  if (checkIn && checkOut && checkOut <= checkIn) return "The out time must be after the in time";
  if ((change.checkIn && change.checkIn.getTime() > Date.now()) || (change.checkOut && change.checkOut.getTime() > Date.now())) {
    return "Times can't be later than now";
  }
  if (!checkOut && date < todayString()) return "Add the out time for a past day";
  return null;
}

export async function applyDayChange(userId: string, date: string, change: DayChange) {
  const key = { userId_date: { userId, date: toDbDate(date) } };
  const data = Object.fromEntries(Object.entries(change).filter(([, v]) => v !== undefined));
  const saved = (await prisma.attendance.findUnique({ where: key }))
    ? await prisma.attendance.update({ where: key, data })
    : await prisma.attendance.create({
        data: { userId, date: toDbDate(date), place: change.place!, checkIn: change.checkIn!, checkOut: change.checkOut ?? null, note: change.note ?? null, halfDay: change.halfDay ?? false, wfhFullDay: change.wfhFullDay ?? false, plan: change.plan ?? null, report: change.report ?? null },
      });
  await syncMakeUps(userId);
  return saved;
}
