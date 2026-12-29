"use client";

import * as React from "react";
import { cn } from "../lib/cn";
import { Popover, PopoverContent, PopoverTrigger } from "../primitives";
import { ChevronDownIcon } from "./icons";

export interface SelectOption {
  value: string;
  label: string;
  disabled: boolean;
  /** Heading the option sits under, from an <optgroup>. */
  group?: string;
}

/** Lists this long get a search box. */
const SEARCH_FROM = 10;
/** Letters typed within this many milliseconds of each other make one word to jump to. */
const JUMP_PAUSE = 700;

const textOf = (node: React.ReactNode): string => {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) return textOf(node.props.children);
  return "";
};

/** Reads <option> and <optgroup> children the way the browser does: no `value` means the text is the value. */
export function readOptions(children: React.ReactNode, group?: string, groupDisabled = false): SelectOption[] {
  return React.Children.toArray(children).flatMap((child) => {
    if (!React.isValidElement<React.ComponentPropsWithoutRef<"option">>(child)) return [];
    const { value, label, disabled = false, children: inner } = child.props;
    if (child.type === React.Fragment) return readOptions(inner, group, groupDisabled);
    if (child.type === "optgroup") return readOptions(inner, label, disabled);
    if (child.type !== "option") return [];
    const text = label ?? textOf(inner).replace(/\s+/g, " ").trim();
    return [{ value: String(value ?? text), label: text, disabled: disabled || groupDisabled, group }];
  });
}

/** Options whose text has every word typed, in any order. */
export function searchOptions(options: SelectOption[], query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return words.length ? options.filter((o) => words.every((w) => o.label.toLowerCase().includes(w))) : options;
}

/** The next option that can be picked, going `step` places from `from`; stays put when there is none. */
export function stepOption(options: SelectOption[], from: number, step: number) {
  const direction = Math.sign(step);
  const target = Math.max(0, Math.min(options.length - 1, from + step));
  const usable = (at: number) => options[at]?.disabled === false;
  for (let at = target; options[at]; at += direction) if (usable(at)) return at;
  // Only disabled ones from there on: the last good one on the way.
  for (let at = target; options[at] && at !== from; at -= direction) if (usable(at)) return at;
  return from;
}

/** Type to jump: the option starting with `typed`; the same letter again goes to the next match. */
export function jumpToOption(options: SelectOption[], from: number, typed: string) {
  const text = typed.toLowerCase();
  const oneLetter = [...text].every((c) => c === text[0]);
  const needle = oneLetter ? text.slice(0, 1) : text;
  for (let i = 0; i < options.length; i += 1) {
    const at = (from + i + (oneLetter ? 1 : 0)) % options.length;
    const option = options[at];
    if (option && !option.disabled && option.label.toLowerCase().startsWith(needle)) return at;
  }
  return from;
}

export interface DashboardSelectProps
  extends Omit<React.ComponentPropsWithoutRef<"select">, "multiple" | "size"> {
  loading?: boolean;
  /** Shown in the open list when there is nothing to choose. */
  emptyMessage?: string;
  /** The caller looks up what is typed in the search box and gives the matches as options: nothing is filtered here. Called with "" when the list closes. */
  onSearch?: (query: string) => void;
}

/**
 * The app's dropdown. Takes the same props and <option> children as a <select>, so it drops in for one;
 * `className` styles the closed control, which brings its own arrow.
 */
export function DashboardSelect({
  children,
  className,
  value,
  defaultValue,
  onChange,
  name,
  form,
  required,
  disabled,
  loading = false,
  emptyMessage = "Nothing to choose from",
  onSearch,
  ...rest
}: DashboardSelectProps) {
  const listId = React.useId();
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const [open, setOpen] = React.useState(false);
  /** The key that opened the list, when it was a letter: the start of a search or a jump. */
  const [typed, setTyped] = React.useState("");
  const [own, setOwn] = React.useState(defaultValue);

  const options = readOptions(children);
  const current = value ?? own;
  // Like a native select: when nothing matches, the first option shows.
  const chosen =
    options.find((o) => o.value === String(current)) ?? options.find((o) => !o.disabled) ?? options[0];
  const waiting = loading && !options.some((o) => o.value);

  const show = (start: string) => {
    setTyped(start);
    setOpen(true);
    if (start) onSearch?.(start);
  };
  const close = () => {
    setOpen(false);
    onSearch?.("");
  };
  const pick = (next: string) => {
    close();
    if (current !== undefined && next === String(current)) return;
    setOwn(next);
    const target = { value: next, name: name ?? "" };
    onChange?.({ target, currentTarget: target } as React.ChangeEvent<HTMLSelectElement>);
  };

  return (
    <Popover
      // Modal: the list scrolls inside a dialog, and a click elsewhere only closes it, like the native one.
      modal
      open={open}
      onOpenChange={(next) => (next ? show("") : close())}
    >
      <PopoverTrigger asChild>
        <button
          {...(rest as React.ComponentPropsWithoutRef<"button">)}
          ref={triggerRef}
          type="button"
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-required={required || undefined}
          disabled={disabled}
          onKeyDown={(event) => {
            const letter = event.key.length === 1 && event.key !== " " && !event.metaKey && !event.ctrlKey && !event.altKey;
            if (!letter && ![" ", "Enter", "ArrowDown", "ArrowUp"].includes(event.key)) return;
            event.preventDefault();
            show(letter ? event.key : "");
          }}
          className={cn(
            "inline-flex min-w-0 items-center justify-between gap-2 text-left outline-none disabled:cursor-not-allowed disabled:opacity-50",
            className,
          )}
        >
          <span className={cn("min-w-0 flex-1 truncate leading-4", !chosen?.value && "text-[#71717B] readable:text-[#A1A1AA]")}>
            {(waiting ? "Loading…" : chosen?.label) || "\u00a0"}
          </span>
          <ChevronDownIcon className={cn("shrink-0 opacity-70 transition-transform", open && "rotate-180")} />
        </button>
      </PopoverTrigger>
      {name || required ? (
        // Keeps native form submit and "required" checks working. Fixed, so it never makes a page scroll.
        <select
          aria-hidden
          tabIndex={-1}
          name={name}
          form={form}
          required={required}
          disabled={disabled}
          value={chosen?.value ?? ""}
          onChange={() => undefined}
          onFocus={() => triggerRef.current?.focus()}
          className="pointer-events-none fixed h-px w-px opacity-0"
        >
          <option value={chosen?.value ?? ""} />
        </select>
      ) : null}
      <PopoverContent
        role="presentation"
        align="start"
        sideOffset={4}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          const start = (event.currentTarget as HTMLElement).querySelector<HTMLElement>("[data-start]");
          start?.focus({ preventScroll: true });
          if (start instanceof HTMLInputElement) start.setSelectionRange(start.value.length, start.value.length);
        }}
        // Portaled React events still bubble to the caller (e.g. a clickable table row).
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
        // Gone at once when closed: while a modal list fades out, the next click would be lost.
        className="flex w-max min-w-[max(var(--radix-popover-trigger-width),160px)] max-w-[min(420px,calc(100vw-16px))] flex-col overflow-hidden data-[state=closed]:![animation:none]"
      >
        <OptionList
          id={listId}
          label={rest["aria-label"] ?? "Options"}
          options={options}
          chosen={chosen}
          typed={typed}
          message={waiting ? "Loading…" : onSearch && loading ? "Searching…" : options.some((o) => o.value || o.disabled) ? undefined : emptyMessage}
          onSearch={onSearch}
          searching={Boolean(onSearch) && loading}
          onPick={pick}
          onClose={close}
        />
      </PopoverContent>
    </Popover>
  );
}

/** The open list, with its search box when long. Also used by the time and month pickers. */
export function OptionList({
  id,
  label,
  options,
  chosen,
  startAt,
  typed,
  message,
  onSearch,
  searching = false,
  onPick,
  onClose,
}: {
  id: string;
  label: string;
  options: SelectOption[];
  chosen?: SelectOption;
  /** The option to open on when none is chosen. */
  startAt?: SelectOption;
  typed: string;
  /** Shown under the options: still loading, or nothing to choose. */
  message?: string;
  /** See DashboardSelectProps. While `searching`, the options still answer what was typed before. */
  onSearch?: (query: string) => void;
  searching?: boolean;
  onPick: (value: string) => void;
  onClose: () => void;
}) {
  const searchable = Boolean(onSearch) || options.length >= SEARCH_FROM;
  // Searched by the caller: only the empty choice ("Select…") goes while something is typed.
  const matches = (typedNow: string) => (!onSearch ? searchOptions(options, typedNow) : typedNow.trim() ? options.filter((o) => o.value) : options);
  const [query, setQuery] = React.useState(searchable ? typed : "");
  const shown = matches(query);
  const [active, setActive] = React.useState(() => {
    if (query) return firstUsable(shown);
    const start = Math.max(0, options.findIndex((o) => o === (chosen ?? startAt)));
    return typed ? jumpToOption(options, start, typed) : start;
  });
  const at = Math.min(active, shown.length - 1);

  const listRef = React.useRef<HTMLDivElement>(null);
  const pointed = React.useRef(false);
  const buffer = React.useRef({ text: typed, until: 0 });

  /** Scrolls the list only, never the page behind it. */
  const reveal = React.useCallback((centre: boolean) => {
    const list = listRef.current;
    const item = list?.querySelector<HTMLElement>("[data-active]");
    if (!list || !item) return;
    const top = item.offsetTop;
    const bottom = top + item.offsetHeight;
    if (centre) list.scrollTop = top - (list.clientHeight - item.offsetHeight) / 2;
    else if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }, []);

  // Open on the chosen option. Again on the next frame, once the popover knows how much room it has.
  React.useLayoutEffect(() => {
    reveal(true);
    if (typed) buffer.current.until = performance.now() + JUMP_PAUSE;
    const frame = requestAnimationFrame(() => reveal(true));
    return () => cancelAnimationFrame(frame);
  }, [reveal, typed]);
  React.useLayoutEffect(() => {
    if (!pointed.current) reveal(false);
  }, [at, query, reveal]);

  const point = React.useCallback((index: number) => {
    pointed.current = true;
    setActive(index);
  }, []);
  const pickLatest = React.useRef(onPick);
  React.useLayoutEffect(() => {
    pickLatest.current = onPick;
  });
  const pickRow = React.useCallback((value: string) => pickLatest.current(value), []);
  const go = (index: number) => {
    pointed.current = false;
    setActive(index);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    event.stopPropagation();
    const { key } = event;
    const typing = key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey;
    const jumping = buffer.current.until > event.timeStamp;
    if (key === "ArrowDown") go(stepOption(shown, at, 1));
    else if (key === "ArrowUp") go(stepOption(shown, at, -1));
    else if (key === "PageDown") go(stepOption(shown, at, 8));
    else if (key === "PageUp") go(stepOption(shown, at, -8));
    else if (key === "Tab") onClose();
    else if (key === "Enter" || (key === " " && !searchable && !jumping)) {
      if (shown[at] && !shown[at].disabled && !searching) onPick(shown[at].value);
    } else if (searchable) return; // The search box has the rest: letters, Home, End.
    else if (key === "Home") go(firstUsable(shown));
    else if (key === "End") go(stepOption(shown, shown.length, -1));
    else if (typing) {
      buffer.current = { text: (jumping ? buffer.current.text : "") + key, until: event.timeStamp + JUMP_PAUSE };
      go(jumpToOption(shown, at, buffer.current.text));
    } else return;
    event.preventDefault();
  };

  const optionId = (index: number) => `${id}-${index}`;
  const activeId = shown[at] ? optionId(at) : undefined;
  const rows = shown.map((option, index) => ({ option, index }));
  // Options under one heading, in the order given.
  const groups: Array<{ name?: string; start: number; rows: typeof rows }> = [];
  for (const row of rows) {
    const last = groups[groups.length - 1];
    if (last && last.name === row.option.group) last.rows.push(row);
    else groups.push({ name: row.option.group, start: row.index, rows: [row] });
  }

  return (
    // Keys come from the search box, or from the list when there is no box.
    <div className="flex min-h-0 flex-col" onKeyDown={onKeyDown}>
      {searchable ? (
        <input
          data-start
          role="combobox"
          aria-label="Search the list"
          aria-expanded
          aria-controls={id}
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          autoComplete="off"
          spellCheck={false}
          placeholder="Search…"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            onSearch?.(event.target.value);
            go(firstUsable(matches(event.target.value)));
          }}
          className="h-10 w-full shrink-0 border-b-[0.5px] border-[#27272A] bg-transparent px-4 font-sans text-[13px] text-[#E4E4E7] outline-none placeholder:uppercase placeholder:text-[#71717B] focus:border-[#3F3F46]"
        />
      ) : null}
      <div
        ref={listRef}
        id={id}
        role="listbox"
        aria-label={label}
        {...(searchable ? {} : { "data-start": true, tabIndex: -1, "aria-activedescendant": activeId })}
        className="relative max-h-[300px] min-h-0 overflow-y-auto overscroll-contain p-2 outline-none [scrollbar-width:thin]"
      >
        {groups.map((group) => {
          const items = group.rows.map(({ option, index }) => (
            <OptionRow
              key={`${index}-${option.value}`}
              id={optionId(index)}
              index={index}
              value={option.value}
              label={option.label}
              active={index === at}
              chosen={option.value === chosen?.value}
              disabled={option.disabled}
              onPoint={point}
              onPick={pickRow}
            />
          ));
          if (!group.name) return items;
          return (
            <div key={`${group.name}-${group.start}`} role="group" aria-label={group.name}>
              <div aria-hidden className="px-2 pb-1 pt-2 font-sans text-[12px] uppercase leading-4 text-[#71717B] readable:text-[#A1A1AA]">
                {group.name}
              </div>
              {items}
            </div>
          );
        })}
      </div>
      {message || !shown.length ? (
        <p role="status" className="px-4 pb-3 pt-1 font-sans text-[13px] uppercase readable:normal-case leading-4 text-[#71717B] readable:text-[#A1A1AA]">
          {message ?? "Nothing matches"}
        </p>
      ) : null}
    </div>
  );
}

const firstUsable = (options: SelectOption[]) => Math.max(0, options.findIndex((o) => !o.disabled));

/** Redrawn only when it changes, so moving through a list of thousands stays quick. */
const OptionRow = React.memo(function OptionRow({
  id,
  index,
  value,
  label,
  active,
  chosen,
  disabled,
  onPoint,
  onPick,
}: {
  id: string;
  index: number;
  value: string;
  label: string;
  active: boolean;
  chosen: boolean;
  disabled: boolean;
  onPoint: (index: number) => void;
  onPick: (value: string) => void;
}) {
  return (
    <div
      id={id}
      role="option"
      aria-selected={chosen}
      aria-disabled={disabled || undefined}
      data-active={active || undefined}
      onPointerMove={active || disabled ? undefined : () => onPoint(index)}
      onClick={disabled ? undefined : () => onPick(value)}
      className={cn(
        "flex w-full items-center justify-between gap-3 rounded-md px-2 py-2 font-sans text-[13px] uppercase readable:normal-case leading-4 text-[#E4E4E7] [content-visibility:auto] [contain-intrinsic-size:auto_16px]",
        !value && "text-[#A1A1AA]",
        active && !disabled && "bg-white/5",
        disabled && "cursor-not-allowed text-[#71717B] readable:text-[#A1A1AA]",
      )}
    >
      <span className="min-w-0 break-words">{label || "—"}</span>
      {chosen && !disabled ? <TickIcon /> : null}
    </div>
  );
});

function TickIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden className="shrink-0">
      <path d="M5 12.5l5 5L19 7" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
