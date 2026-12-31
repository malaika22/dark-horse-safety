import { calendarDays, calendarStart, repsIn, shiftDate, tasksFit, toggleRep, viewOf } from "../../../apps/dashboard/features/crm/sales-views";

describe("the calendar view of Sales", () => {
  it("shows a day, a week from Monday to Sunday, or a whole month", () => {
    expect(calendarDays("day", "2026-05-27")).toEqual(["2026-05-27"]);
    const week = calendarDays("week", "2026-05-31");
    expect([week.length, week[0], week[6]]).toEqual([7, "2026-05-25", "2026-05-31"]);
    const leap = calendarDays("month", "2024-02-15");
    expect([leap.length, leap[0], leap[28]]).toEqual([29, "2024-02-01", "2024-02-29"]);
    expect(viewOf("nonsense")).toBe("week");
  });

  it("moves one view at a time and never skips a short month", () => {
    expect(shiftDate("day", "2026-03-01", -1)).toBe("2026-02-28");
    expect(shiftDate("week", "2026-12-30", 1)).toBe("2027-01-06");
    expect(shiftDate("month", "2026-01-31", 1)).toBe("2026-02-01");
    expect(shiftDate("month", "2026-01-31", -1)).toBe("2025-12-01");
  });

  it("opens on the last day of the list, never on one still to come, and stays where it was left", () => {
    expect(calendarStart("", "2026-05-27", "2026-12-30")).toBe("2026-05-27");
    expect(calendarStart("", "2026-12-31", "2026-12-30")).toBe("2026-12-30");
    expect(calendarStart("2025-01-02", "2026-05-27", "2026-12-30")).toBe("2025-01-02");
  });

  it("shows tasks unless a filter is on that tasks do not have", () => {
    expect(tasksFit({})).toBe(true);
    expect(tasksFit({ q: "x", customerId: "1", repId: "A" })).toBe(true);
    expect(tasksFit({ repId: "A", way: "CALL" })).toBe(false);
  });
});

describe("the rep filter of both views", () => {
  it("adds and takes off reps, in any case", () => {
    expect(toggleRep("", "ANN LEE")).toBe("ANN LEE");
    expect(toggleRep("ann lee", "BO RAY")).toBe("ann lee,BO RAY");
    expect(toggleRep("ann lee,BO RAY", "ANN LEE")).toBe("BO RAY");
    expect(repsIn("ann lee, BO RAY,")).toEqual(["ANN LEE", "BO RAY"]);
    expect(repsIn()).toEqual([]);
  });
});
