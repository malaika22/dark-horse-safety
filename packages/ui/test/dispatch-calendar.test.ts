import { dateForJob, otherDayNote, shownWeek } from "../../../apps/dashboard/lib/dispatch-calendar";

const oneDay = { serviceDate: "2026-09-24", serviceEndDate: null };
const other = { serviceDate: "2026-10-02", serviceEndDate: null };

describe("the date of the Assign Job dialog", () => {
  it("is the chosen job's own date, and follows when another job is chosen", () => {
    const first = dateForJob({ date: "", fromJob: false }, oneDay);
    expect(first).toEqual({ date: "2026-09-24", fromJob: true });
    expect(dateForJob(first, other)).toEqual({ date: "2026-10-02", fromJob: true });
    // A job without a date does not keep the other job's.
    expect(dateForJob(first, { serviceDate: null })).toEqual({ date: "", fromJob: false });
    expect(dateForJob(first, null)).toEqual({ date: "", fromJob: false });
  });

  it("stays when it was typed, or came from the day that was clicked", () => {
    const typed = { date: "2026-09-30", fromJob: false };
    expect(dateForJob(typed, oneDay)).toBe(typed);
  });

  it("says when it is not a day of the job", () => {
    expect(otherDayNote("2026-09-25", oneDay)).toBe("The job is planned for Sep 24, 2026.");
    expect(otherDayNote("2026-09-24", oneDay)).toBeNull();
    const several = { serviceDate: "2026-09-24", serviceEndDate: "2026-09-26" };
    expect(otherDayNote("2026-09-26", several)).toBeNull();
    expect(otherDayNote("2026-09-27", several)).toBe("The job is planned from Sep 24, 2026 to Sep 26, 2026.");
    expect([otherDayNote("", oneDay), otherDayNote("2026-09-24", null), otherDayNote("2026-09-24", { serviceDate: null })]).toEqual([null, null, null]);
  });
});

it("opens the calendar on the Monday of the day a link names", () => {
  expect(shownWeek("2026-09-24", "2026-12-30")).toBe("2026-09-21");
  expect(shownWeek("2026-09-21", "2026-12-30")).toBe("2026-09-21");
  expect([shownWeek("", "2026-12-30"), shownWeek("soon", "2026-12-30"), shownWeek("2026-13-45", "2026-12-30")]).toEqual(["2026-12-28", "2026-12-28", "2026-12-28"]);
});
