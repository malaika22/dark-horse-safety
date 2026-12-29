import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DashboardDateInput, DashboardDateRange, DashboardInput, DashboardTimeInput } from "../src/dashboard/date-input";
import { DashboardTextField } from "../src/dashboard/form-field";
import { addDays, addMonths, firstTime, inRange, monthDays, parseDate, parseTime, parseValue, showValue, weekday, yardNow } from "../src/dashboard/date-text";

describe("typing a date", () => {
  it("reads the ways people write one", () => {
    for (const text of ["9/6/2026", "09/06/2026", "09-06-2026", "9.6.2026", "09062026", "2026-09-06", "Sep 6, 2026", "september 6 2026", " 9/6/26 "]) {
      expect([text, parseDate(text)]).toEqual([text, "2026-09-06"]);
    }
  });
  it("refuses what is not a real date", () => {
    for (const text of ["", "9/6", "2/30/2026", "13/1/2026", "0/1/2026", "2/29/2026", "Se 6 2026", "9/6/202", "hello"]) {
      expect([text, parseDate(text)]).toEqual([text, null]);
    }
    expect(parseDate("2/29/2028")).toBe("2028-02-29");
  });
  it("reads two-digit years as at most 20 years ahead", () => {
    const next = Number(yardNow().slice(0, 4)) + 1;
    expect(parseDate(`1/2/${String(next).slice(2)}`)).toBe(`${next}-01-02`);
    expect(parseDate("1/2/85")).toBe("1985-01-02");
  });
});

describe("typing a time", () => {
  it("reads 12 and 24 hour times", () => {
    const cases = { "2:30 pm": "14:30", "02:30PM": "14:30", "230p": "14:30", "14:30": "14:30", "1430": "14:30", "9am": "09:00", "12:00 AM": "00:00", "12 p.m.": "12:00", "0:05": "00:05" };
    for (const [text, time] of Object.entries(cases)) expect([text, parseTime(text)]).toEqual([text, time]);
    for (const text of ["", "9", "25:00", "13 pm", "0am", "9:60"]) expect([text, parseTime(text)]).toEqual([text, null]);
  });
  it("reads a day and time together, and keeps the time when only a day is typed", () => {
    expect(parseValue("datetime-local", "09/06/2026 02:30 PM")).toBe("2026-09-06T14:30");
    expect(parseValue("datetime-local", "9/6/2026, 14:30")).toBe("2026-09-06T14:30");
    expect(parseValue("datetime-local", "9/6/26 2:30p")).toBe("2026-09-06T14:30");
    expect(parseValue("datetime-local", "2026-09-06T14:30")).toBe("2026-09-06T14:30");
    expect(parseValue("datetime-local", "090620260230PM")).toBe("2026-09-06T14:30");
    expect(parseValue("datetime-local", "9/6/2026")).toBeNull();
    expect(parseValue("datetime-local", "9/6/2026", "08:15")).toBe("2026-09-06T08:15");
    expect(parseValue("month", "9/2026")).toBe("2026-09");
    expect(parseValue("month", "Sep 2026")).toBe("2026-09");
    expect(parseValue("month", "13/2026")).toBeNull();
  });
});

it("starts a day chosen without a time at 8:00, and today at the time it is", () => {
  expect(firstTime("2026-09-07", "2026-09-06T14:30")).toBe("08:00");
  expect(firstTime("2026-09-06", "2026-09-06T14:30")).toBe("14:30");
});

it("shows a stored value and reads the same value back", () => {
  const values = [["date", "2026-09-06"], ["date", "2024-02-29"], ["time", "00:00"], ["time", "12:05"], ["time", "23:59"], ["month", "2026-01"], ["datetime-local", "2026-03-08T02:30"]] as const;
  for (const [kind, value] of values) expect(parseValue(kind, showValue(kind, value))).toBe(value);
  expect(showValue("date", "2026-09-06")).toBe("09/06/2026");
  // Not a value of this kind: blank, like a native input.
  expect(showValue("date", "Sep 6")).toBe("");
  expect(showValue("date", "2026-02-31")).toBe("");
  expect(showValue("date", "2026-09-06T00:00:00.000Z")).toBe("");
  expect(showValue("datetime-local", "2026-09-06")).toBe("");
});

it("never moves a day, whatever zone the computer is in", () => {
  // 2020 (the oldest records) to 2030, over every clock change. CI runs in UTC; TZ=Pacific/Kiritimati passes too.
  let day = "2020-01-01";
  const seen: string[] = [];
  while (day < "2031-01-01") {
    if (parseDate(showValue("date", day)) !== day || addDays(addDays(day, 1), -1) !== day) seen.push(day);
    const at = `${day}T23:59`;
    if (parseValue("datetime-local", showValue("datetime-local", at)) !== at) seen.push(at);
    day = addDays(day, 1);
  }
  expect(seen).toEqual([]);
  expect(day).toBe("2031-01-01");
});

describe("the calendar", () => {
  it("moves over month ends, leap days and clock changes", () => {
    expect(addDays("2026-03-08", 1)).toBe("2026-03-09");
    expect(addDays("2026-11-01", -1)).toBe("2026-10-31");
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2026-01-15", -1)).toBe("2025-12-15");
    expect(addMonths("2024-02-29", 12)).toBe("2025-02-28");
    expect(weekday("2026-09-06")).toBe(0);
  });
  it("lays a month out in weeks from Sunday", () => {
    const weeks = monthDays(2026, 9);
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    expect(weeks[0]).toEqual([null, null, "2026-09-01", "2026-09-02", "2026-09-03", "2026-09-04", "2026-09-05"]);
    expect(weeks.flat().filter(Boolean)).toHaveLength(30);
  });
  it("keeps to the limits, both ends included", () => {
    expect(inRange("2026-09-06", "2026-09-06", "2026-09-06")).toBe(true);
    expect(inRange("2026-09-05", "2026-09-06")).toBe(false);
    expect(inRange("2026-09-07", undefined, "2026-09-06T14:00")).toBe(false);
    expect(inRange("2026-09-06T15:00", undefined, "2026-09-06T14:00")).toBe(false);
  });
  it("takes today from the office's clock", () => {
    expect(yardNow(new Date("2026-09-06T03:30:00Z"))).toBe("2026-09-05T22:30");
    expect(yardNow(new Date("2026-01-06T06:00:00Z"))).toBe("2026-01-06T00:00");
  });
});

describe("the closed field", () => {
  it("shows the value, submits the stored form, and marks a date outside the limits", () => {
    const html = renderToStaticMarkup(<DashboardDateInput id="due" name="due" value="2026-09-06" min="2026-09-10" required />);
    expect(html).toMatch(/<input[^>]*id="due"[^>]*required=""[^>]*value="09\/06\/2026"/);
    expect(html).toContain('<input type="hidden" name="due" value="2026-09-06"/>');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain("Must be 09/10/2026 or later");
  });
});

describe("one field for every place", () => {
  it("gives every date and time type the app's own field, and leaves the rest alone", () => {
    for (const [type, value, shown] of [["date", "2020-03-04", "03/04/2020"], ["time", "14:30", "02:30 PM"], ["month", "2020-03", "March 2020"], ["datetime-local", "2020-03-04T14:30", "03/04/2020 02:30 PM"]]) {
      const html = renderToStaticMarkup(<DashboardTextField label="When" type={type} value={value} onChange={() => {}} />);
      expect(html).toContain(`value="${shown}"`);
      expect(html).not.toContain(`type="${type}"`);
    }
    expect(renderToStaticMarkup(<DashboardInput type="number" min={0} value={4} onChange={() => {}} />)).toBe('<input type="number" min="0" value="4"/>');
    expect(renderToStaticMarkup(<DashboardTimeInput value="09:05" />)).toMatch(/value="09:05 AM".*aria-label="Choose a time"/);
  });
  it("keeps the label, the error and the limits of a labelled field", () => {
    const html = renderToStaticMarkup(<DashboardTextField id="due" label="Due" type="date" value="2026-09-06" max="2026-09-01" error="Pick a day" onChange={() => {}} />);
    expect(html).toContain('for="due"');
    expect(html).toMatch(/<input[^>]*id="due"[^>]*aria-invalid="true"[^>]*title="Must be 09\/01\/2026 or earlier"/);
    expect(html).toContain("Pick a day");
  });
});

describe("a range of dates", () => {
  const range = (from: string, to: string) => renderToStaticMarkup(<DashboardDateRange label="Created" from={from} to={to} onChange={() => {}} />);
  it("names both ends and allows either to stay empty", () => {
    const html = range("2020-03-04", "");
    expect(html).toContain('role="group" aria-label="Created"');
    expect(html).toMatch(/aria-label="Created from"[^>]*value="03\/04\/2020"/);
    expect(html).toMatch(/aria-label="Created to"[^>]*placeholder="To"[^>]*value=""/);
    expect(html).not.toContain("aria-invalid");
  });
  it("accepts one day, and marks dates the wrong way round", () => {
    expect(range("2020-03-04", "2020-03-04")).not.toContain("aria-invalid");
    const html = range("2020-03-05", "2020-03-04");
    expect(html).toContain("Must be 03/04/2020 or earlier");
    expect(html).toContain("Must be 03/05/2020 or later");
    expect(html).toContain("text-[#FF6467]");
  });
});
