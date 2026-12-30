import { dateForJob, jobDateQuestion, otherDayNote, shownWeek } from "../../../apps/dashboard/lib/dispatch-calendar";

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

describe("the question when a card leaves its job's date", () => {
  const job = { start: "2027-03-05", end: "2027-03-05", next: { start: "2027-03-08", end: "2027-03-08" }, ask: true, why: null, suggested: null, others: [] };

  it("says where the job goes, and who goes with it", () => {
    expect(jobDateQuestion(job)).toEqual({
      planned: "The job itself is planned for Mar 5, 2027. What moves?",
      whole: "The job moves to Mar 8, 2027 and keeps its hours.",
      alone: "The job stays on Mar 5, 2027.",
    });
    const several = { ...job, end: "2027-03-06", next: { start: "2027-03-08", end: "2027-03-09" }, others: [{ name: "Ann B.", date: "2027-03-06", next: "2027-03-09" }] };
    expect(jobDateQuestion(several)).toEqual({
      planned: "The job itself is planned for Mar 5, 2027 to Mar 6, 2027. What moves?",
      whole: "The job moves to Mar 8, 2027 to Mar 9, 2027 and keeps its hours. Also moved: Ann B. (Mar 6, 2027 to Mar 9, 2027).",
      alone: "The job stays on Mar 5, 2027 to Mar 6, 2027. So do the others on it.",
    });
  });

  it("is not asked when the date still fits or the job can't move", () => {
    expect([jobDateQuestion(null), jobDateQuestion(undefined), jobDateQuestion({ ...job, ask: false, why: "Work has started." })]).toEqual([null, null, null]);
  });
});
