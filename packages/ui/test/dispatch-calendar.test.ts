import { answerLine, askedWeek, cardHours, dateForJob, hoursForJob, jobDateQuestion, otherDayNote, plainNotes, shownView, stateWords } from "../../../apps/dashboard/lib/dispatch-calendar";

jest.mock("@dark-horse-safety/ui", () => jest.requireActual("../src/lib/plain-case"));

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
  expect(["2026-09-24", "2026-09-21", "2026-09-27"].map(askedWeek)).toEqual(["2026-09-21", "2026-09-21", "2026-09-21"]);
  // No day, or not a day: the API picks the week.
  expect(["", "soon", "2026-13-45"].map(askedWeek)).toEqual([null, null, null]);
});

it("opens the list for links to the old Table view and the old Tech Acceptance tab", () => {
  const view = (view: string, tab = "") => shownView({ view, tab });
  expect([view("BOARD"), view("CALENDAR"), view("LIST"), view("TABLE"), view("BOARD", "ACCEPTANCE"), view("MAP")]).toEqual(["BOARD", "BOARD", "LIST", "LIST", "LIST", "MAP"]);
});

describe("what a card says", () => {
  it("names every state in words, and only the hours it has", () => {
    expect(["NO_TECHNICIAN", "NO_RESPONSE", "COMPLETED"].map(stateWords)).toEqual(["No technician", "Not answered in time", "Finished"]);
    expect([cardHours({ startTime: "07:00", endTime: "15:00" }), cardHours({ startTime: "07:00" }), cardHours({ endTime: "15:00" }), cardHours({})]).toEqual(["7:00 AM to 3:00 PM", "From 7:00 AM", "Until 3:00 PM", null]);
  });

  it("adds when and why to the answer, and nothing to the client's records", () => {
    const acceptedAt = "2026-09-24T15:00:00.000Z";
    expect(answerLine({ state: "ACCEPTED", acceptedAt, responseMinutes: 125 })).toMatch(/^Accepted Sep 24, 2026.*, after 2 h 5 min$/);
    expect(answerLine({ state: "ACCEPTED", acceptedAt, clientRecord: true })).toBeNull();
    expect(answerLine({ state: "POSTED", respondBy: acceptedAt })).toMatch(/^Answer due by Sep 24, 2026/);
    expect(answerLine({ state: "NO_RESPONSE", respondBy: acceptedAt })).toMatch(/^Was due by/);
    expect([answerLine({ state: "DECLINED", declineReason: "On another job" }), answerLine({ state: "DECLINED" }), answerLine({ state: "TO_DISPATCH" })]).toEqual(["On another job", "No reason given", null]);
  });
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

it("fills in the hours of the chosen job until others are typed", () => {
  const first = hoursForJob({ startTime: "", endTime: "", typed: false }, { startTime: "07:00", endTime: "15:00" });
  expect(first).toEqual({ startTime: "07:00", endTime: "15:00", typed: false });
  expect(hoursForJob(first, { startTime: null, endTime: null })).toEqual({ startTime: "", endTime: "", typed: false });
  const typed = { startTime: "09:00", endTime: "", typed: true };
  expect(hoursForJob(typed, { startTime: "07:00" })).toBe(typed);
});

it("says the lines the app adds to the notes in plain words, and leaves the rest", () => {
  const notes = "Bring the long hose [blue]\n[RESCHEDULED 2026-09-14 → 2026-09-15 · 2026-09-13 · R. SMITH] rig is late\n[CANCELLED · 2026-09-14 · R. SMITH] rain\n[CHANGED 2026-09-15 · 2026-09-14 · R. SMITH] starts early";
  expect(plainNotes(notes).split("\n")).toEqual([
    "Bring the long hose [blue]",
    "Moved from Sep 14, 2026 to Sep 15, 2026 by R. Smith on Sep 13, 2026: rig is late",
    "Cancelled by R. Smith on Sep 14, 2026: rain",
    "Changed by R. Smith on Sep 14, 2026: starts early",
  ]);
});
