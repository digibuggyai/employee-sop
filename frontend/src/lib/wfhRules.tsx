export const PLAN_MIN_WORDS = 50;
export const PLAN_MIN_POINTS = 2;
export const REPORT_MIN_WORDS = 80;

export const countWords = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;
export const countPoints = (text: string) => text.split("\n").filter((l) => /^\s*([-•*]|\d+[.)])\s+\S/.test(l)).length;

export const planReady = (text: string) => countWords(text) >= PLAN_MIN_WORDS && countPoints(text) >= PLAN_MIN_POINTS;
export const reportReady = (text: string) => countWords(text) >= REPORT_MIN_WORDS;

export function Meter({ text, minWords, minPoints }: { text: string; minWords: number; minPoints?: number }) {
  const words = countWords(text);
  const points = countPoints(text);
  const wordsOk = words >= minWords;
  const pointsOk = minPoints === undefined || points >= minPoints;
  return (
    <span className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs tabular-nums">
      <span className={wordsOk ? "text-emerald-700" : "text-zinc-500"}>
        {words}/{minWords} words{wordsOk ? " ✓" : ""}
      </span>
      {minPoints !== undefined && (
        <span className={pointsOk ? "text-emerald-700" : "text-zinc-500"}>
          {points} point{points === 1 ? "" : "s"}
          {pointsOk ? " ✓" : ` (at least ${minPoints})`}
        </span>
      )}
    </span>
  );
}

export function continueList(e: React.KeyboardEvent<HTMLTextAreaElement>, onChange: (v: string) => void) {
  if (e.key !== "Enter" || e.shiftKey) return;
  const area = e.currentTarget;
  const { value, selectionStart } = area;
  const lineStart = value.lastIndexOf("\n", selectionStart - 1) + 1;
  const line = value.slice(lineStart, selectionStart);
  const num = /^(\s*)(\d+)([.)])\s+\S/.exec(line);
  const dash = /^(\s*)([-•*])\s+\S/.exec(line);
  if (!num && !dash) return;
  e.preventDefault();
  const prefix = num ? `${num[1]}${Number(num[2]) + 1}${num[3]} ` : `${dash![1]}${dash![2]} `;
  const next = value.slice(0, selectionStart) + "\n" + prefix + value.slice(area.selectionEnd);
  onChange(next);
  const pos = selectionStart + 1 + prefix.length;
  requestAnimationFrame(() => area.setSelectionRange(pos, pos));
}
