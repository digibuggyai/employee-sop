import { Fragment, type ReactNode } from "react";

const MENTION = /@\[([^\]\n]{1,80})\]\(([a-z0-9]{8,40})\)/g;

export const plainText = (body: string) => body.replace(MENTION, "@$1");

export const mentionedIds = (body: string) => [...body.matchAll(MENTION)].map((m) => m[2]);

export function toTokens(text: string, map: Record<string, string>) {
  let out = text;
  for (const [name, id] of Object.entries(map).sort((a, b) => b[0].length - a[0].length)) {
    out = out.split(`@${name}`).join(`@[${name}](${id})`);
  }
  return out;
}

export function fromTokens(body: string) {
  const map: Record<string, string> = {};
  const text = body.replace(MENTION, (_, name: string, id: string) => {
    map[name] = id;
    return `@${name}`;
  });
  return { text, map };
}

const INLINE =
  /(`[^`\n]+`)|(@\[[^\]\n]{1,80}\]\([a-z0-9]{8,40}\))|(\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))|(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])|(\*\*[^*\n]+\*\*)|(__[^_\n]+__)|(~~[^~\n]+~~)|(\*[^*\n]+\*)|(_[^_\n]+_)/;

function inline(text: string, meId: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  let rest = text;
  let i = 0;
  while (rest) {
    const m = INLINE.exec(rest);
    if (!m) {
      out.push(rest);
      break;
    }
    if (m.index) out.push(rest.slice(0, m.index));
    const t = m[0];
    const k = `${key}-${i++}`;
    if (m[1]) out.push(<code key={k} className="rounded bg-zinc-900/[0.07] px-1 py-px font-mono text-[0.85em] text-rose-700">{t.slice(1, -1)}</code>);
    else if (m[2]) {
      const [, name, id] = /@\[([^\]]+)\]\(([^)]+)\)/.exec(t)!;
      out.push(
        <span key={k} className={`rounded px-0.5 font-medium ${id === meId ? "bg-amber-300/60 text-amber-950" : "bg-brand-100 text-brand-800"}`}>
          @{name}
        </span>,
      );
    } else if (m[3]) {
      const [, label, href] = /\[([^\]]+)\]\(([^)]+)\)/.exec(t)!;
      out.push(<a key={k} href={href} target="_blank" rel="noreferrer noopener" className="text-brand-700 underline underline-offset-2">{label}</a>);
    } else if (m[4]) out.push(<a key={k} href={t} target="_blank" rel="noreferrer noopener" className="break-all text-brand-700 underline underline-offset-2">{t}</a>);
    else if (m[5]) out.push(<strong key={k} className="font-semibold">{inline(t.slice(2, -2), meId, k)}</strong>);
    else if (m[6]) out.push(<u key={k}>{inline(t.slice(2, -2), meId, k)}</u>);
    else if (m[7]) out.push(<s key={k}>{inline(t.slice(2, -2), meId, k)}</s>);
    else out.push(<em key={k}>{inline(t.slice(1, -1), meId, k)}</em>);
    rest = rest.slice(m.index + t.length);
  }
  return out;
}

export function RichText({ body, meId }: { body: string; meId: string }) {
  const blocks: ReactNode[] = [];
  const parts = body.split(/```/);
  parts.forEach((part, pi) => {
    if (pi % 2 === 1) {
      blocks.push(
        <pre key={`pre-${pi}`} className="my-1 overflow-x-auto rounded-md bg-zinc-900/[0.06] px-2.5 py-2 font-mono text-[12.5px] leading-relaxed whitespace-pre text-zinc-800">
          {part.replace(/^\n|\n$/g, "")}
        </pre>,
      );
      return;
    }
    const lines = part.split("\n");
    let list: { ordered: boolean; items: string[] } | null = null;
    const flush = (k: string) => {
      if (!list) return;
      const items = list.items.map((it, n) => <li key={n}>{inline(it, meId, `${k}-${n}`)}</li>);
      blocks.push(
        list.ordered ? (
          <ol key={k} className="my-0.5 list-decimal pl-5">{items}</ol>
        ) : (
          <ul key={k} className="my-0.5 list-disc pl-5">{items}</ul>
        ),
      );
      list = null;
    };
    lines.forEach((line, li) => {
      const k = `${pi}-${li}`;
      const bullet = /^\s*[-•*]\s+(.*)$/.exec(line);
      const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
      if (bullet || numbered) {
        const ordered = !!numbered;
        if (list && list.ordered !== ordered) flush(`l-${k}`);
        list ??= { ordered, items: [] };
        list.items.push((bullet ?? numbered)![1]);
        return;
      }
      flush(`l-${k}`);
      const quote = /^>\s?(.*)$/.exec(line);
      if (quote) {
        blocks.push(
          <blockquote key={k} className="my-0.5 border-l-[3px] border-zinc-400/60 pl-2 text-zinc-700">
            {inline(quote[1], meId, k)}
          </blockquote>,
        );
        return;
      }
      if (line === "" && (li === 0 || li === lines.length - 1)) return;
      blocks.push(<Fragment key={k}>{line ? <span className="block">{inline(line, meId, k)}</span> : <span className="block h-3" />}</Fragment>);
    });
    flush(`l-end-${pi}`);
  });
  return <>{blocks}</>;
}
