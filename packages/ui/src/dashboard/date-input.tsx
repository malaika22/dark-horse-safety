"use client";

import * as React from "react";
import { cn } from "../lib/cn";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "../primitives";
import {
  MONTHS,
  addDays,
  addMonths,
  firstTime,
  inRange,
  monthDays,
  parseDate,
  parseValue,
  showDate,
  showTime,
  showValue,
  splitDay,
  weekday,
  yardNow,
  type DateKind,
} from "./date-text";
import { ChevronRightIcon } from "./icons";
import { DashboardSelect, OptionList, type SelectOption } from "./select";

export interface DashboardDateInputProps
  extends Omit<React.ComponentPropsWithoutRef<"input">, "type" | "value" | "min" | "max"> {
  /** What the field holds; values are stored exactly as the native input of this type stores them. */
  type?: DateKind;
  value?: string;
  min?: string;
  max?: string;
  /** Tints these days in the calendar (DashboardDateRange). */
  range?: { from: string; to: string };
}

const PLACEHOLDER: Record<DateKind, string> = {
  date: "MM/DD/YYYY",
  time: "HH:MM AM",
  month: "MM/YYYY",
  "datetime-local": "MM/DD/YYYY HH:MM AM",
};

/** Characters the field makes room for when the caller sets no width. */
const SIZE: Record<DateKind, number> = { date: 10, time: 8, month: 7, "datetime-local": 18 };

/** The app's date, time or month field. Type a value, or pick one. Takes the same props as the native input. */
export function DashboardDateInput({
  type = "date",
  value = "",
  onChange,
  min,
  max,
  name,
  form,
  required,
  disabled,
  readOnly,
  className,
  placeholder,
  onBlur,
  "aria-invalid": invalid,
  range,
  ...rest
}: DashboardDateInputProps) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [open, setOpen] = React.useState(false);
  /** What is being typed; null shows the stored value. */
  const [draft, setDraft] = React.useState<string | null>(null);
  const locked = disabled || readOnly;
  const shown = draft ?? showValue(type, value);
  const outside = Boolean(value) && !inRange(value, min, max);

  const problem = outside
    ? `Must be ${[min && `${showValue(type, min)} or later`, max && `${showValue(type, max)} or earlier`].filter(Boolean).join(", ")}`
    : "";
  React.useEffect(() => {
    inputRef.current?.setCustomValidity(problem);
  }, [problem]);

  const emit = (next: string) => {
    if (next === value) return;
    const target = { value: next, name: name ?? "" };
    onChange?.({ target, currentTarget: target } as React.ChangeEvent<HTMLInputElement>);
  };
  const pick = (next: string, close = true) => {
    setDraft(null);
    if (close) setOpen(false);
    emit(next);
  };
  /** Leaving the field: take a short form such as "9/6/26", or go back to the stored value. */
  const settle = () => {
    if (draft === null) return;
    const typed = parseValue(type, draft, value.slice(11, 16) || firstTime(parseDate(draft)));
    setDraft(null);
    if (typed) emit(typed);
  };

  return (
    <Popover modal open={open} onOpenChange={(next) => setOpen(next && !locked)}>
      <PopoverAnchor asChild>
        <span
          className={cn(
            "min-w-0 items-center gap-2 focus-within:border-[#8A8A8E]",
            className,
            // After the caller's classes: a "block" meant for an input would stack the icon under the text.
            "inline-flex",
            (outside || invalid === true || invalid === "true") && "border-[#E5484D]",
            disabled && "opacity-50",
          )}
        >
          <input
            {...rest}
            ref={inputRef}
            type="text"
            size={SIZE[type]}
            autoComplete="off"
            required={required}
            disabled={disabled}
            readOnly={readOnly}
            aria-invalid={outside || invalid || undefined}
            title={problem || rest.title}
            placeholder={placeholder ?? PLACEHOLDER[type]}
            value={shown}
            onChange={(event) => {
              const text = event.target.value;
              setDraft(text);
              if (!text.trim()) return emit("");
              // Only a finished value counts while typing: "9/6/20" may be on its way to 2026.
              const typed = type === "time" || /\d{4}/.test(text) ? parseValue(type, text) : null;
              if (typed) emit(typed);
            }}
            onBlur={(event) => {
              settle();
              onBlur?.(event);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") settle();
              if (event.key !== "ArrowDown" || locked) return;
              event.preventDefault();
              setOpen(true);
            }}
            // On a phone the picker is easier than the keyboard.
            onClick={(event) => {
              if ((event.nativeEvent as PointerEvent).pointerType === "touch" && !locked) setOpen(true);
            }}
            className="w-full min-w-0 flex-1 truncate bg-transparent leading-[inherit] text-inherit [font-size:inherit] [text-transform:inherit] outline-none placeholder:text-[#71717B] disabled:cursor-not-allowed"
          />
          {name ? <input type="hidden" name={name} form={form} value={value} disabled={disabled} /> : null}
          <PopoverTrigger asChild>
            <button
              type="button"
              disabled={locked}
              aria-label={type === "time" ? "Choose a time" : type === "month" ? "Choose a month" : "Choose a date"}
              className="inline-flex shrink-0 items-center justify-center rounded text-[#A1A1AA] transition-colors hover:text-[#E4E4E7] disabled:hidden"
            >
              {type === "time" ? <ClockIcon /> : <CalendarIcon />}
            </button>
          </PopoverTrigger>
        </span>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        sideOffset={4}
        aria-label={type === "time" ? "Choose a time" : type === "month" ? "Choose a month" : "Choose a date"}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement).querySelector<HTMLElement>("[data-start]")?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus({ preventScroll: true });
        }}
        // Portaled React events still bubble to the caller (e.g. a clickable table row).
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
        className="flex max-w-[calc(100vw-16px)] flex-col data-[state=closed]:![animation:none]"
      >
        {type === "time" || type === "month" ? (
          <ValueList
            options={type === "time" ? timeOptions(value, min, max) : monthOptions(value, min, max)}
            value={value}
            fallback={yardNow().slice(...(type === "time" ? [11, 13] : [0, 7]))}
            onPick={pick}
            onClose={() => setOpen(false)}
          />
        ) : (
          <Calendar
            day={showValue(type, value) ? value.slice(0, 10) : ""}
            min={min}
            max={max}
            range={range}
            onPick={(day) =>
              type === "date" ? pick(day) : pick(`${day}T${value.slice(11, 16) || firstTime(day)}`, false)
            }
          />
        )}
        {type === "datetime-local" ? (
          <div className="flex items-center gap-3 border-t-[0.5px] border-[#27272A] px-3 py-2">
            <span className="font-sans text-[12px] uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA]">Time</span>
            <DashboardSelect
              aria-label="Time"
              value={value.slice(11, 16)}
              onChange={(event) =>
                event.target.value && pick(`${value.slice(0, 10) || yardNow().slice(0, 10)}T${event.target.value}`, false)
              }
              className="h-8 flex-1 rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-2.5 font-sans text-[13px] text-[#E4E4E7]"
            >
              <option value="">Choose</option>
              {timeOptions(value.slice(11, 16)).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </DashboardSelect>
          </div>
        ) : null}
        {type === "time" || type === "month" ? (
          value && !required ? (
            <div className="border-t-[0.5px] border-[#27272A] p-2">
              <FooterButton onClick={() => pick("")}>Clear</FooterButton>
            </div>
          ) : null
        ) : (
          <div className="flex items-center justify-between gap-2 border-t-[0.5px] border-[#27272A] p-2">
            <FooterButton
              disabled={!inRange(yardNow().slice(0, 10), min, max)}
              onClick={() => pick(type === "date" ? yardNow().slice(0, 10) : yardNow())}
            >
              {type === "date" ? "Today" : "Now"}
            </FooterButton>
            {value && !required ? <FooterButton onClick={() => pick("")}>Clear</FooterButton> : null}
            {type === "datetime-local" ? <FooterButton onClick={() => setOpen(false)}>Done</FooterButton> : null}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** The app's time field: "HH:MM" in, "HH:MM" out. */
export const DashboardTimeInput = (props: Omit<DashboardDateInputProps, "type" | "range">) => (
  <DashboardDateInput {...props} type="time" />
);

export interface DashboardDateRangeProps {
  /** What the two dates limit, for screen readers: "Created" gives "Created from" and "Created to". */
  label: string;
  from: string;
  to: string;
  /** Both dates, "YYYY-MM-DD" or "" for no limit on that side. */
  onChange: (range: { from: string; to: string }) => void;
  min?: string;
  max?: string;
  disabled?: boolean;
  className?: string;
}

/** Two dates in one field. Either side can stay empty; the calendar of one side stops at the other. */
export function DashboardDateRange({ label, from, to, onChange, min, max, disabled, className }: DashboardDateRangeProps) {
  // Typing can still put the dates the wrong way round. Red text: a caller may have turned the border off.
  const reversed = Boolean(from && to && from > to);
  const part = cn("flex-1 [font-size:inherit]", reversed && "text-[#FF6467]");
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "flex h-9 min-w-[232px] items-center gap-2 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-2.5 font-sans text-[13px] text-[#E4E4E7] focus-within:border-[#8A8A8E]",
        className,
        reversed && "border-[#E5484D]",
      )}
    >
      <DashboardDateInput
        aria-label={`${label} from`}
        placeholder="From"
        value={from}
        min={min}
        max={to || max}
        range={{ from, to }}
        disabled={disabled}
        onChange={(event) => onChange({ from: event.target.value, to })}
        className={part}
      />
      <span aria-hidden className="shrink-0 text-[#A1A1AA]">
        –
      </span>
      <DashboardDateInput
        aria-label={`${label} to`}
        placeholder="To"
        value={to}
        min={from || min}
        max={max}
        range={{ from, to }}
        disabled={disabled}
        onChange={(event) => onChange({ from, to: event.target.value })}
        className={part}
      />
    </div>
  );
}

const KINDS: DateKind[] = ["date", "time", "month", "datetime-local"];

/** An input of any type: the date and time types get the app's own field, the rest the browser's. */
export function DashboardInput({ type, value, min, max, ...props }: React.ComponentPropsWithoutRef<"input">) {
  const kind = KINDS.find((k) => k === type);
  const text = (v?: string | number | readonly string[]) => (v === undefined ? undefined : String(v));
  return kind ? (
    <DashboardDateInput type={kind} value={text(value)} min={text(min)} max={text(max)} {...props} />
  ) : (
    <input type={type} value={value} min={min} max={max} {...props} />
  );
}

const option = (value: string, label: string): SelectOption => ({ value, label, disabled: false });

/** Every quarter of an hour, plus the time already stored when it falls between two. */
function timeOptions(value: string, min?: string, max?: string) {
  const times = Array.from({ length: 96 }, (_, i) =>
    `${String(Math.floor(i / 4)).padStart(2, "0")}:${String((i % 4) * 15).padStart(2, "0")}`);
  const stored = value.slice(0, 5);
  if (/^\d{2}:\d{2}$/.test(stored) && !times.includes(stored)) times.push(stored);
  return times.sort().filter((t) => t === stored || inRange(t, min, max)).map((t) => option(t, showTime(t)));
}

/** Months, newest first: ten years back and two ahead unless the limits say otherwise. */
function monthOptions(value: string, min?: string, max?: string) {
  const now = `${yardNow().slice(0, 7)}-01`;
  const last = max ? `${max.slice(0, 7)}-01` : addMonths(now, 24);
  const first = min ? `${min.slice(0, 7)}-01` : addMonths(now, -120);
  const months: string[] = [];
  for (let m = last; m >= first; m = addMonths(m, -1)) months.push(m.slice(0, 7));
  if (showValue("month", value) && !months.includes(value)) months.push(value);
  return months.sort().reverse().map((m) => option(m, showValue("month", m)));
}

function ValueList({
  options,
  value,
  fallback,
  onPick,
  onClose,
}: {
  options: SelectOption[];
  value: string;
  /** Start of the option to open on when nothing is stored yet. */
  fallback: string;
  onPick: (value: string) => void;
  onClose: () => void;
}) {
  const id = React.useId();
  const chosen = options.find((o) => o.value === value.slice(0, o.value.length));
  return (
    <OptionList
      id={id}
      label="Options"
      options={options}
      chosen={value ? chosen : undefined}
      startAt={options.find((o) => o.value.startsWith(fallback))}
      typed=""
      message={options.length ? undefined : "Nothing to choose from"}
      onPick={onPick}
      onClose={onClose}
    />
  );
}

function Calendar({
  day,
  min,
  max,
  range,
  onPick,
}: {
  day: string;
  min?: string;
  max?: string;
  range?: { from: string; to: string };
  onPick: (day: string) => void;
}) {
  const today = yardNow().slice(0, 10);
  const minDay = min?.slice(0, 10);
  const maxDay = max?.slice(0, 10);
  /** The day the keyboard is on; its month is the one shown. */
  const [at, setAt] = React.useState(() => {
    // An empty end of a range opens next to the other end.
    const near = day || range?.from || range?.to;
    if (near) return near;
    if (minDay && today < minDay) return minDay;
    return maxDay && today > maxDay ? maxDay : today;
  });
  const gridRef = React.useRef<HTMLDivElement>(null);
  const [year, month] = splitDay(at);

  const thisYear = Number(today.slice(0, 4));
  const from = Math.min(year, minDay ? Number(minDay.slice(0, 4)) : thisYear - 100);
  const to = Math.max(year, maxDay ? Number(maxDay.slice(0, 4)) : thisYear + 20);
  const show = (y: number, m: number) => setAt(addMonths(at, (y - year) * 12 + (m - month)));

  const byKey = React.useRef(false);
  // Focus follows the keyboard, once the new month is drawn. The page buttons and lists keep their own focus.
  React.useLayoutEffect(() => {
    if (byKey.current) gridRef.current?.querySelector<HTMLElement>("[data-start]")?.focus();
    byKey.current = false;
  }, [at]);
  const onKeyDown = (event: React.KeyboardEvent) => {
    const moves: Record<string, () => string> = {
      ArrowLeft: () => addDays(at, -1),
      ArrowRight: () => addDays(at, 1),
      ArrowUp: () => addDays(at, -7),
      ArrowDown: () => addDays(at, 7),
      Home: () => addDays(at, -weekday(at)),
      End: () => addDays(at, 6 - weekday(at)),
      PageUp: () => addMonths(at, event.shiftKey ? -12 : -1),
      PageDown: () => addMonths(at, event.shiftKey ? 12 : 1),
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    byKey.current = true;
    setAt(move());
  };

  const headSelect =
    "h-8 rounded-md px-2 font-sans text-[13px] uppercase readable:normal-case text-[#E4E4E7] transition-colors hover:bg-white/5";
  return (
    <div className="p-3">
      <div className="mb-2 flex items-center gap-1">
        <DashboardSelect aria-label="Month" value={String(month)} onChange={(e) => show(year, Number(e.target.value))} className={cn(headSelect, "flex-1")}>
          {MONTHS.map((label, i) => (
            <option key={label} value={i + 1}>
              {label}
            </option>
          ))}
        </DashboardSelect>
        <DashboardSelect aria-label="Year" value={String(year)} onChange={(e) => show(Number(e.target.value), month)} className={headSelect}>
          {Array.from({ length: to - from + 1 }, (_, i) => to - i).map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </DashboardSelect>
        <PageButton label="Previous month" back onClick={() => setAt(addMonths(at, -1))} />
        <PageButton label="Next month" onClick={() => setAt(addMonths(at, 1))} />
      </div>
      <div ref={gridRef} role="grid" aria-label={`${MONTHS[month - 1]} ${year}`} onKeyDown={onKeyDown}>
        <div role="row" className="grid grid-cols-7">
          {["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((name) => (
            <span key={name} role="columnheader" aria-label={name} className="flex h-8 w-9 items-center justify-center font-sans text-[12px] uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA]">
              {name.slice(0, 2)}
            </span>
          ))}
        </div>
        {monthDays(year, month).map((week, i) => (
          <div key={i} role="row" className="grid grid-cols-7">
            {week.map((date, j) =>
              date ? (
                <button
                  key={date}
                  type="button"
                  role="gridcell"
                  data-start={date === at || undefined}
                  tabIndex={date === at ? 0 : -1}
                  aria-label={`${MONTHS[month - 1]} ${Number(date.slice(8))}, ${year}`}
                  aria-selected={date === day}
                  aria-current={date === today ? "date" : undefined}
                  aria-disabled={!inRange(date, minDay, maxDay) || undefined}
                  title={date === today ? `Today, ${showDate(date)}` : undefined}
                  onClick={() => inRange(date, minDay, maxDay) && onPick(date)}
                  className={cn(
                    "flex h-9 w-9 items-center justify-center rounded-md font-sans text-[13px] leading-none text-[#E4E4E7] transition-colors hover:bg-white/5",
                    date === today && "border-[0.5px] border-[#71717B]",
                    range?.from && range.to && date >= range.from && date <= range.to && "bg-white/10",
                    date === day && "bg-white text-[#09090B] hover:bg-white",
                    !inRange(date, minDay, maxDay) && "cursor-not-allowed text-[#3F3F46] hover:bg-transparent",
                  )}
                >
                  {Number(date.slice(8))}
                </button>
              ) : (
                <span key={`blank-${j}`} role="gridcell" className="h-9 w-9" />
              ),
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function PageButton({ label, back, onClick }: { label: string; back?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#A1A1AA] transition-colors hover:bg-white/5 hover:text-[#E4E4E7]"
    >
      <ChevronRightIcon className={back ? "rotate-180" : undefined} />
    </button>
  );
}

function FooterButton({ children, disabled, onClick }: { children: React.ReactNode; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="rounded-md px-2 py-1.5 font-sans text-[13px] uppercase readable:normal-case leading-none text-[#A1A1AA] transition-colors hover:bg-white/5 hover:text-[#E4E4E7] disabled:cursor-not-allowed disabled:opacity-40"
    >
      {children}
    </button>
  );
}

function CalendarIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M4 9h16M8 3v4M16 3v4M5 5h14a1 1 0 011 1v13a1 1 0 01-1 1H5a1 1 0 01-1-1V6a1 1 0 011-1z" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M12 7v5l3 2M12 21a9 9 0 100-18 9 9 0 000 18z" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
