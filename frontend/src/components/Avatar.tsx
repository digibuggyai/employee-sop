"use client";

import { useState } from "react";
import type { Person } from "@/lib/api";
import { photoUrl } from "@/lib/image";
import { useOpenProfile } from "./profileContext";

const palettes = [
  "bg-brand-100 text-brand-800",
  "bg-brand-700 text-white",
  "bg-sky-100 text-sky-800",
  "bg-zinc-200 text-zinc-800",
  "bg-indigo-100 text-indigo-800",
  "bg-zinc-800 text-zinc-50",
];

const sizes = { xs: "size-6 text-[10px]", sm: "size-8 text-xs", md: "size-9 text-[13px]", lg: "size-14 text-lg", xl: "size-24 text-3xl" };

export default function Avatar({ person, size = "md", profile = true }: { person: Person; size?: keyof typeof sizes; profile?: boolean }) {
  const openProfile = useOpenProfile();
  const shown = <Face person={person} size={size} />;
  if (!profile || !person.id) return shown;
  const open = (e: React.SyntheticEvent) => {
    e.preventDefault();
    e.stopPropagation();
    openProfile(person.id!);
  };
  return (
    <span
      role="button"
      tabIndex={0}
      aria-label={`Open ${person.name}'s profile`}
      onClick={open}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && open(e)}
      className="inline-flex h-fit shrink-0 cursor-pointer rounded-full transition hover:opacity-85"
    >
      {shown}
    </span>
  );
}

function Face({ person, size }: { person: Person; size: keyof typeof sizes }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const src = person.id && person.photoUpdatedAt ? photoUrl(person.id, person.photoUpdatedAt) : null;

  if (src && failedSrc !== src) {
    return (
      <img
        src={src}
        alt=""
        aria-hidden
        loading="lazy"
        onError={() => setFailedSrc(src)}
        className={`shrink-0 rounded-full bg-zinc-100 object-cover ${sizes[size]}`}
      />
    );
  }

  const initials = person.name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("");
  const hash = [...person.name].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 0);

  return (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center rounded-full font-semibold ${palettes[hash % palettes.length]} ${sizes[size]}`}
    >
      {initials}
    </span>
  );
}
