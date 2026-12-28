export const GRACE_MIN = 15;
export const SHORT_LEAVE_MAX_MIN = 120;
export const FREE_SHORT_LEAVES = 2;
export const LATES_PER_ABSENCE = 3;

export const LEAVE_PER_MONTH = 1.5;
export const FREE_EMERGENCY_PER_MONTH = 1;
export const LEAVE_POLICY_START = "2026-10";
export const LEAVE_MONTHLY_FROM = "2026-12";

export const EARLY_CLOSE: Record<string, number> = { "2026-12-25": 18 * 60 };

export const AUTO_CHECKOUT_AT = "23:00";
export const AUTO_CHECKOUT_AFTER = "20:00";
export const AUTO_CHECKOUT_TIME = "18:00";

export const SIX_DAY_WEEK_FROM = "2026-11-01";
export const EXTRA_HOURS_PER_DAY = 6;

export const INTERN_DAY_MIN = 390;
export const INTERN_HOURS_RULE_FROM = "2026-11-01";

export const SHORT_LEAVE_RULE_FROM = "2026-11-01";
export const LATE_SHORT_LEAVE_MIN = 60;
export const EARLY_SHORT_LEAVE_MIN = 15;
export const WFH_REPORT_FROM = "2026-11-07";
export const FORGOT_CHECKOUT_NOTE = "Forgot to check out";

export type WorkType = string | null | undefined | { employmentType: string; fullTimeFrom?: Date | null; sixDayWeek?: boolean };

export function typeOn(who: WorkType, date: string) {
  if (!who || typeof who === "string") return who ?? null;
  const from = who.fullTimeFrom?.toISOString().slice(0, 10);
  if (who.employmentType === "FULL_TIME" && from && date < from) return "INTERN";
  return who.employmentType;
}

export const worksSaturdays = (who: WorkType, date: string) => {
  const type = typeOn(who, date);
  const extra = !!who && typeof who !== "string" && !!who.sixDayWeek;
  return (type === "FULL_TIME" || extra) && date >= SIX_DAY_WEEK_FROM;
};

export const PLAN_MIN_WORDS = 50;
export const PLAN_MIN_POINTS = 2;
export const REPORT_MIN_WORDS = 80;

export const pointCount = (text: string) => text.split("\n").filter((l) => /^\s*([-•*]|\d+[.)])\s+\S/.test(l)).length;

export function planProblem(text: string) {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  if (pointCount(text) < PLAN_MIN_POINTS) return `Write your plan as points (start each line with "-" or "1."), at least ${PLAN_MIN_POINTS} points`;
  if (words < PLAN_MIN_WORDS) return `Your plan needs at least ${PLAN_MIN_WORDS} words (now ${words})`;
  return null;
}

export function reportProblem(text: string) {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return words < REPORT_MIN_WORDS ? `Your work report needs at least ${REPORT_MIN_WORDS} words (now ${words})` : null;
}

export const noTimingRules = (employmentType: string | null | undefined) => employmentType === "PART_TIME";

export const isIntern = (employmentType: string) => employmentType === "INTERN" || employmentType === "REMOTE_INTERN";

export function parseTimings(text: string | null | undefined): { start: number; end: number } | null {
  if (!text) return null;
  const m = text
    .trim()
    .toLowerCase()
    .match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?\s*(?:to|-|–)\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?$/);
  if (!m) return null;
  const [, sh, sm = "0", sap, eh, em = "0", eap] = m;
  let start = toMinutes(Number(sh), Number(sm), sap);
  let end = toMinutes(Number(eh), Number(em), eap);
  if (start === null || end === null) return null;
  if (!sap && start < 9 * 60) start += 12 * 60;
  if (!eap && (end < 12 * 60 || end <= start)) end += 12 * 60;
  if (end <= start || end > 24 * 60) return null;
  return { start, end };
}

function toMinutes(h: number, m: number, ampm?: string): number | null {
  if (h > 23 || m > 59) return null;
  if (ampm === "pm" && h < 12) h += 12;
  if (ampm === "am" && h === 12) h = 0;
  return h * 60 + m;
}

export const TASK_NOTE_MIN_WORDS = 50;

export const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;
