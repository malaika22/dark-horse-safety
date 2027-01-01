import * as React from "react";
import Link from "next/link";
import { cn } from "@dark-horse-safety/ui";
import { KindIcon, KINDS, type Kind } from "./kinds";

const words = "uppercase readable:normal-case";
/** A colour says there is something: "0", "$0" and "—" stay neutral. */
const some = (value: string) => /[1-9]/.test(value);

export type Figure = {
  /** Left out for "All …", the whole list. */
  kind?: Kind;
  label: string;
  /** "" where nothing counts it. */
  value: string;
  /** A second value, always in sight: a share, an amount, hours. */
  note?: string | null;
  /** What the figure counts, where the label doesn't say it all. */
  about?: string | null;
  /** `act`: someone has to do something. `good`: worth pointing out. `bad`: broken or unsafe. */
  tone?: "act" | "good" | "bad";
  on?: boolean;
  /** Filters the list by this figure, or takes that filter off again. Without it the figure is only read. */
  onPick?: () => void;
};

const LOOKS = {
  chosen: { box: "border-[#FAFAFA] bg-[#FAFAFA] text-[#09090B]", hover: "", note: "text-[#52525B]" },
  act: { box: "border-[#633806] bg-[#412402] text-[#FAC775]", hover: "hover:bg-[#4d2c04]", note: "text-[#FAC775]" },
  good: { box: "border-[#27500A] bg-[#173404] text-[#C0DD97]", hover: "hover:bg-[#1e4206]", note: "text-[#C0DD97]" },
  bad: { box: "border-[#82181A] bg-[#460809] text-[#FFA2A2]", hover: "hover:bg-[#560b0c]", note: "text-[#FFA2A2]" },
  plain: { box: "border-[#27272A] bg-[#18181B] text-[#FAFAFA]", hover: "hover:bg-[#202024]", note: "text-[#A1A1AA]" },
};

/** The figures of a list, right above its filters: slim buttons that filter it. A figure without a filter is only text. */
export function FigureRow({ figures }: { figures: Array<Figure | null | false | undefined | "" | 0> }) {
  const shown = figures.filter((figure): figure is Figure => Boolean(figure));
  const chosen = shown.filter((figure) => figure.on && figure.about);
  if (!shown.length) return null;
  return (
    <div className="font-sans">
      <div className="flex flex-wrap gap-1.5">
        {shown.map(({ kind, label, value, note, about, tone, on, onPick }) => {
          const look = on && onPick ? "chosen" : tone && some(value) ? tone : "plain";
          const shape = "inline-flex min-h-8 max-w-full items-center gap-[7px] rounded-lg border px-2.5 py-1.5 text-left text-[13px] leading-5";
          const side = onPick ? note : [note, about].filter(Boolean).join(" · ");
          const inside = (
            <>
              {kind ? <KindIcon kind={kind} color={look === "plain" ? undefined : "currentColor"} /> : null}
              <span className={words}>{label}</span>{" "}
              {value ? <span className="whitespace-nowrap font-[500] tabular-nums">{value}</span> : null}{" "}
              {side ? <span className={cn("min-w-0 text-[12px] tabular-nums", words, LOOKS[look].note)}>{side}</span> : null}
            </>
          );
          return onPick ? (
            <button key={label} type="button" title={about ?? undefined} aria-pressed={Boolean(on)} onClick={onPick} className={cn(shape, "transition-colors", LOOKS[look].box, LOOKS[look].hover)}>
              {inside}
              {about ? <span className="sr-only">. {about}</span> : null}
            </button>
          ) : (
            <span key={label} className={cn(shape, look === "plain" ? "border-transparent bg-white/[0.03] text-[#FAFAFA]" : LOOKS[look].box)}>
              {inside}
            </span>
          );
        })}
      </div>
      {chosen.length ? <p className={cn("mt-1.5 text-[12px] leading-4 text-[#A1A1AA]", words)}>{chosen.map((figure) => figure.about).join(" · ")}</p> : null}
    </div>
  );
}

/**
 * For a page whose figures count the whole list: a figure replaces the search and every other filter, so the list shows exactly
 * its number. Pressed again it goes back to the whole list.
 */
export const onlyFilter =
  <T extends object>(none: T, now: NoInfer<T>, searched: string, set: (next: T) => void) =>
  (patch: Partial<T>) => {
    const wanted = { ...none, ...patch };
    const on = !searched && (Object.keys(none) as Array<keyof T>).every((key) => now[key] === wanted[key]);
    return { on, onPick: () => set(on ? none : wanted) };
  };

export type FigureTile = {
  kind: Kind;
  label: string;
  value: string;
  /** The list behind the number. The whole card opens it, so nothing inside a card is a link. */
  to?: string | null;
  /** The same figure for the time before, for the small "↓ 25%". */
  before?: { now: number | null; before: number | null };
  /** A small picture: a bar per month, cycle or day, oldest first. `on`: in the time the card is about. */
  bars?: Array<{ name: string; value: number | null | undefined; on?: boolean }>;
  /** A small picture: what the number is made of. One without a colour is the rest, which needs no words. */
  parts?: Array<{ words?: string; value: number; color?: string } | null | false | undefined | 0>;
  notes?: Array<string | null | false | undefined>;
  /** Someone has to do something. */
  act?: boolean;
};

const REST = "#52525B";

/** "↓ 25%". Nothing without an earlier figure, and nothing when it stayed the same. */
function ChangePill({ now, before }: { now: number | null; before: number | null }) {
  if (now === null || !before) return null;
  const pct = Math.round(((now - before) / before) * 100);
  // "84,500% more" says nothing.
  if (!pct || pct >= 1000) return null;
  const words = `${Math.abs(pct)}% ${pct > 0 ? "more" : "less"} than before`;
  return (
    <span title={words} className={cn("shrink-0 whitespace-nowrap rounded-md px-1.5 text-[11px] leading-[18px] tabular-nums", pct > 0 ? "bg-[#173404] text-[#C0DD97]" : "bg-[#3a1517] text-[#F7C1C1]")}>
      <span aria-hidden>{`${pct > 0 ? "↑" : "↓"} ${Math.abs(pct)}%`}</span>
      <span className="sr-only">{words}</span>
    </span>
  );
}

/** The number says the same in words, so a screen reader skips the bars. */
function MiniBars({ bars, color }: { bars: NonNullable<FigureTile["bars"]>; color: string }) {
  const most = Math.max(...bars.map((bar) => bar.value ?? 0));
  // One bar shows no trend.
  if (most <= 0 || bars.filter((bar) => bar.value).length < 2) return null;
  return (
    <div aria-hidden className="flex h-7 items-end gap-0.5">
      {bars.map((bar) => (
        <span key={bar.name} title={bar.name} className="flex h-full max-w-6 flex-1 items-end">
          <span className="w-full rounded-t-[2px]" style={{ height: `max(2px, ${(Math.max(0, bar.value ?? 0) / most) * 100}%)`, background: bar.on && bar.value ? color : bar.value ? `${color}59` : "#27272A" }} />
        </span>
      ))}
    </div>
  );
}

function MiniParts({ parts }: { parts: Array<{ words?: string; value: number; color?: string }> }) {
  return (
    <>
      {/* One part is the whole number: nothing to compare. */}
      <div aria-hidden className={cn("flex h-1.5 gap-0.5", parts.length < 2 && "hidden")}>
        {parts.map((part, at) => <span key={at} className="min-w-[3px] rounded-[3px]" style={{ flexGrow: part.value, flexBasis: 0, background: part.color ?? REST }} />)}
      </div>
      <p className={cn("mt-2 flex flex-wrap gap-x-3 text-[12px] leading-[18px] text-[#A1A1AA]", words)}>
        {parts.map((part) => part.words && (
          <span key={part.words} className="inline-flex items-center gap-1.5">
            <span aria-hidden className={cn("size-2 shrink-0 rounded-[2px]", parts.length < 2 && "hidden")} style={{ background: part.color ?? REST }} />
            {part.words}
          </span>
        ))}
      </p>
    </>
  );
}

const CARD = "flex min-w-0 flex-col rounded-xl border px-3.5 py-3";

/** The figures of a dashboard: cards with the number, a small picture of it and a line about it. One card is one click. */
export function FigureTiles({ tiles }: { tiles: Array<FigureTile | null | false | undefined | 0> }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,130px),1fr))] gap-2.5 max-sm:grid-cols-2 max-sm:[&>:last-child:nth-child(odd)]:col-span-2 font-sans">
      {tiles.map((tile) => {
        if (!tile) return null;
        const { kind, label, value, to, before, bars, notes = [] } = tile;
        const act = tile.act && some(value);
        const parts = (tile.parts ?? []).filter((part): part is { words?: string; value: number; color?: string } => Boolean(part && part.value > 0));
        const box = act ? "border-[#633806] bg-[#241a08]" : "border-[#27272A] bg-[#18181B]";
        const inside = (
          <>
            <div className="flex items-start justify-between gap-2">
              <h3 className={cn("flex min-w-0 items-center gap-1.5 text-[13px] leading-[18px] text-[#A1A1AA]", words)}>
                <KindIcon kind={kind} color={act ? "#FAC775" : undefined} />
                {label}
              </h3>
              {before ? <ChangePill {...before} /> : null}
            </div>
            <p className={cn("mb-2 mt-1.5 text-[20px] font-[500] leading-7 tabular-nums", words, act ? "text-[#FAC775]" : "text-[#FAFAFA]")}>{value}</p>
            {/* At the bottom, so the pictures of a row stand on one line. */}
            <div className="mt-auto">
              {bars ? <MiniBars bars={bars} color={KINDS[kind][1]} /> : null}
              {parts.length ? <MiniParts parts={parts} /> : null}
              {notes.map((note) => (note ? <p key={note} className={cn("text-[12px] leading-[18px] text-[#A1A1AA]", bars && "first-of-type:mt-1.5", words)}>{note}</p> : null))}
            </div>
          </>
        );
        return to ? (
          <Link key={label} href={to} className={cn(CARD, box, "outline-none transition-colors hover:border-[#378ADD] focus-visible:border-[#378ADD] focus-visible:ring-1 focus-visible:ring-[#378ADD]")}>
            {inside}
          </Link>
        ) : (
          <div key={label} className={cn(CARD, box)}>{inside}</div>
        );
      })}
    </div>
  );
}
