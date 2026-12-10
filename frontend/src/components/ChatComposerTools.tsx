"use client";

import { useEffect, useRef, useState } from "react";
import Avatar from "./Avatar";
import { Code, Link2, ListBullets, ListNumbers, Quotes, SmilePlus } from "./icons";

type Area = React.RefObject<HTMLTextAreaElement | null>;
export type MentionPerson = { id: string; name: string; photoUpdatedAt?: string | null; designation?: string | null };

function applyEdit(area: HTMLTextAreaElement, next: string, selStart: number, selEnd: number, onChange: (v: string) => void) {
  onChange(next);
  requestAnimationFrame(() => {
    area.focus();
    area.setSelectionRange(selStart, selEnd);
  });
}

function wrap(area: HTMLTextAreaElement, value: string, before: string, after: string, onChange: (v: string) => void, placeholder = "text") {
  const s = area.selectionStart;
  const e = area.selectionEnd;
  const chosen = value.slice(s, e) || placeholder;
  const next = value.slice(0, s) + before + chosen + after + value.slice(e);
  applyEdit(area, next, s + before.length, s + before.length + chosen.length, onChange);
}

function prefixLines(area: HTMLTextAreaElement, value: string, make: (i: number) => string, onChange: (v: string) => void) {
  const s = area.selectionStart;
  const e = area.selectionEnd;
  const lineStart = value.lastIndexOf("\n", s - 1) + 1;
  const lineEnd = value.indexOf("\n", e) === -1 ? value.length : value.indexOf("\n", e);
  const block = value.slice(lineStart, lineEnd);
  const changed = block
    .split("\n")
    .map((l, i) => make(i) + l)
    .join("\n");
  const next = value.slice(0, lineStart) + changed + value.slice(lineEnd);
  applyEdit(area, next, lineStart + changed.length, lineStart + changed.length, onChange);
}

const B = ({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) => (
  <button
    type="button"
    title={label}
    aria-label={label}
    onMouseDown={(e) => e.preventDefault()}
    onClick={onClick}
    className="grid h-8 min-w-8 place-items-center rounded-md px-1.5 text-[13px] text-zinc-600 transition hover:bg-zinc-100 hover:text-zinc-900"
  >
    {children}
  </button>
);

export function FormatToolbar({ area, value, onChange }: { area: Area; value: string; onChange: (v: string) => void }) {
  const run = (fn: (a: HTMLTextAreaElement) => void) => () => area.current && fn(area.current);
  return (
    <div className="flex items-center gap-0.5 overflow-x-auto border-b border-zinc-100 px-2 py-1">
      <B label="Bold" onClick={run((a) => wrap(a, value, "**", "**", onChange))}>
        <b>B</b>
      </B>
      <B label="Italic" onClick={run((a) => wrap(a, value, "*", "*", onChange))}>
        <i className="font-serif">I</i>
      </B>
      <B label="Underline" onClick={run((a) => wrap(a, value, "__", "__", onChange))}>
        <u>U</u>
      </B>
      <B label="Strikethrough" onClick={run((a) => wrap(a, value, "~~", "~~", onChange))}>
        <s>S</s>
      </B>
      <span className="mx-1 h-5 w-px shrink-0 bg-zinc-200" />
      <B
        label="Link"
        onClick={run((a) => {
          const url = window.prompt("Link address", "https://");
          if (url && /^https?:\/\/\S+$/.test(url)) wrap(a, value, "[", `](${url})`, onChange, "link text");
        })}
      >
        <Link2 size={17} />
      </B>
      <B label="Bulleted list" onClick={run((a) => prefixLines(a, value, () => "- ", onChange))}>
        <ListBullets size={17} />
      </B>
      <B label="Numbered list" onClick={run((a) => prefixLines(a, value, (i) => `${i + 1}. `, onChange))}>
        <ListNumbers size={17} />
      </B>
      <span className="mx-1 h-5 w-px shrink-0 bg-zinc-200" />
      <B label="Quote" onClick={run((a) => prefixLines(a, value, () => "> ", onChange))}>
        <Quotes size={17} />
      </B>
      <B label="Code" onClick={run((a) => (a.selectionStart !== a.selectionEnd && value.slice(a.selectionStart, a.selectionEnd).includes("\n") ? wrap(a, value, "```\n", "\n```", onChange) : wrap(a, value, "`", "`", onChange, "code")))}>
        <Code size={17} />
      </B>
    </div>
  );
}

const EMOJIS = "😀 😂 🤣 😊 😍 😎 🤔 😅 😭 😡 👍 👎 👏 🙏 💪 🔥 🎉 ✅ ❌ ⚠️ 👀 💯 ❤️ 💙 ⭐ 🚀 💡 📌 📎 📅 ⏰ ☕ 🍕 🎂 🖥️ 💻 🛠️ 📦 💰 🤝".split(" ");

export function EmojiButton({ area, value, onChange }: { area: Area; value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  function insert(emoji: string) {
    const a = area.current;
    const s = a?.selectionStart ?? value.length;
    const e = a?.selectionEnd ?? value.length;
    const next = value.slice(0, s) + emoji + value.slice(e);
    if (a) applyEdit(a, next, s + emoji.length, s + emoji.length, onChange);
    else onChange(next);
  }
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-label="Emoji"
        title="Emoji"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen(!open)}
        className="grid size-9 place-items-center rounded-full text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900"
      >
        <SmilePlus size={20} />
      </button>
      {open && (
        <div className="absolute bottom-11 left-0 z-20 grid w-72 grid-cols-8 gap-0.5 rounded-xl border border-zinc-200 bg-[var(--surface-raised)] p-2 shadow-xl">
          {EMOJIS.map((e) => (
            <button key={e} type="button" onMouseDown={(ev) => ev.preventDefault()} onClick={() => insert(e)} className="grid size-8 place-items-center rounded-md text-xl hover:bg-zinc-100">
              {e}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function useMentions(area: Area, value: string, onChange: (v: string) => void, people: MentionPerson[], onPicked: (p: MentionPerson) => void) {
  const [query, setQuery] = useState<{ start: number; text: string } | null>(null);
  const [index, setIndex] = useState(0);

  function update(next: string, caret: number) {
    const upto = next.slice(0, caret);
    const m = /(^|\s)@([\w.]{0,30})$/.exec(upto);
    if (m) {
      setQuery({ start: caret - m[2].length - 1, text: m[2].toLowerCase() });
      setIndex(0);
    } else setQuery(null);
  }

  const list = query ? people.filter((p) => p.name.toLowerCase().includes(query.text)).slice(0, 6) : [];

  function pick(p: MentionPerson) {
    const a = area.current;
    if (!query || !a) return;
    const caret = a.selectionStart;
    const insertText = `@${p.name} `;
    const next = value.slice(0, query.start) + insertText + value.slice(caret);
    onPicked(p);
    setQuery(null);
    applyEdit(a, next, query.start + insertText.length, query.start + insertText.length, onChange);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (!list.length) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setIndex((i) => (i + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length);
      return true;
    }
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      pick(list[index]);
      return true;
    }
    if (e.key === "Escape") {
      setQuery(null);
      return true;
    }
    return false;
  }

  const popup = list.length ? (
    <ul className="absolute bottom-full left-2 z-20 mb-2 w-64 overflow-hidden rounded-xl border border-zinc-200 bg-[var(--surface-raised)] py-1 shadow-xl">
      <li className="px-3 py-1 text-[11px] font-semibold tracking-wide text-zinc-400 uppercase">Mention someone</li>
      {list.map((p, i) => (
        <li key={p.id}>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(p)}
            className={`flex w-full items-center gap-2.5 px-3 py-1.5 text-left ${i === index ? "bg-brand-50" : "hover:bg-zinc-50"}`}
          >
            <Avatar person={p} size="xs" profile={false} />
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-zinc-900">{p.name}</span>
              {p.designation && <span className="block truncate text-[11px] text-zinc-500">{p.designation}</span>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  ) : null;

  return { update, onKeyDown, popup };
}
