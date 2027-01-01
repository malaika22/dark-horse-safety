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
  /** The list behind the number. */
  to?: string | null;
  notes?: React.ReactNode[];
  /** Someone has to do something. */
  act?: boolean;
};

/** The figures of a dashboard: one panel, divided by lines. `main`: the group everything starts with. */
export function FigureTiles({ tiles, main }: { tiles: Array<FigureTile | null | false | undefined | 0>; main?: boolean }) {
  return (
    <div className="flex flex-wrap gap-px overflow-hidden rounded-lg border border-[#27272A] bg-[#27272A] font-sans">
      {tiles.map((tile) => {
        if (!tile) return null;
        const { kind, label, value, to, notes = [] } = tile;
        const act = tile.act && some(value);
        const number = cn("min-w-0 text-[18px] font-[500] leading-6 tabular-nums", words, act ? "text-[#FAC775]" : "text-[#FAFAFA]");
        const icon = <KindIcon kind={kind} color={act ? "#FAC775" : undefined} />;
        return (
          <div key={label} className={cn("relative min-w-0 grow basis-[150px] px-3 py-2.5 lg:basis-0", act ? "bg-[#241a08] shadow-[inset_0_0_0_1px_#633806]" : "bg-[#18181B]", to && !act && "hover:bg-[#202024]")}>
            <div className="flex items-center gap-2">
              {main ? (
                // The tint is the kind's own colour at 15%.
                <span className="flex size-[26px] shrink-0 items-center justify-center rounded-lg" style={{ background: act ? "#412402" : `${KINDS[kind][1]}26` }}>
                  {icon}
                </span>
              ) : (
                icon
              )}
              {to ? (
                // The whole tile opens the list; links in the notes lie on top of it.
                <Link href={to} aria-label={`${label}: ${value}`} className={cn(number, "after:absolute after:inset-0 underline-offset-4 hover:underline focus-visible:underline")}>
                  {value}
                </Link>
              ) : (
                <p className={number}>{value}</p>
              )}
            </div>
            <h3 className={cn("mt-1 text-[13px] leading-[18px] text-[#FAFAFA]", words)}>{label}</h3>
            <div className={cn("text-[12px] leading-4 text-[#A1A1AA] [&_a]:relative [&_button]:relative", words)}>
              {notes.map((note, index) => (note ? <p key={index} className="mt-0.5">{note}</p> : null))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
