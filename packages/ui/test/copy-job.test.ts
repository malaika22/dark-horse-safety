import { copiedCrew, copiedForms, copiedJobTypes, copiedTimes } from "../../../apps/dashboard/lib/copy-job";

describe("a new work order made from another one", () => {
  const job = (scheduledStart: string | null, scheduledEnd: string | null, serviceDate: string | null = null) => ({ scheduledStart, scheduledEnd, serviceDate });

  it("keeps the hours and never starts in the past or on the day of the first job", () => {
    expect(copiedTimes(job("2027-01-06T07:30", "2027-01-06T16:00"), "2026-12-30")).toEqual({ start: "2027-01-07T07:30", end: "2027-01-07T16:00" });
    expect(copiedTimes(job("2026-11-02T07:30", "2026-11-02T16:00"), "2026-12-30")).toEqual({ start: "2026-12-30T07:30", end: "2026-12-30T16:00" });
    // Overnight, and over the end of the year.
    expect(copiedTimes(job("2026-12-30T20:00", "2026-12-31T04:00"), "2026-12-30")).toEqual({ start: "2027-01-01T20:00", end: "2027-01-02T04:00" });
    // Still going on today: after its last day.
    expect(copiedTimes(job("2026-12-28T08:00", "2027-01-02T17:00"), "2026-12-30")).toEqual({ start: "2027-01-03T08:00", end: "2027-01-08T17:00" });
  });

  it("starts at 8:00 when the job has no hours", () => {
    expect(copiedTimes(job(null, null, "2026-05-14T00:00:00.000Z"), "2026-12-30")).toEqual({ start: "2026-12-30T08:00", end: "" });
    expect(copiedTimes(job(null, null), "2026-12-30")).toEqual({ start: "2026-12-30T08:00", end: "" });
  });

  it("keeps the forms picked for the job, whose names are kept in capitals", () => {
    const known = [{ id: "f1", label: "Job safety  analysis (JSA)" }, { id: "f2", label: "Hot work permit" }];
    expect(copiedForms(["JOB SAFETY ANALYSIS (JSA)", "A FORM NO LONGER LIVE"], known)).toEqual({ f1: true });
    expect(copiedForms(undefined, known)).toEqual({});
  });

  it("takes the people still on it with their last truck, and the job types the form knows", () => {
    const on = (status: string, truck: string | null = null) => ({ date: "2027-01-06", start: null, end: null, status, truck });
    expect(
      copiedCrew([
        { id: "a", name: "A", hours: null, dispatches: [on("POSTED", "DHS-1"), on("POSTED", "DHS-2"), on("POSTED")] },
        { id: "b", name: "B", hours: null, dispatches: [on("REASSIGNED")] },
        { id: null, name: "Name text", hours: null, dispatches: [] },
        { id: "c", name: "C", hours: 5, dispatches: [] },
      ]),
    ).toEqual([{ id: "a", truck: "DHS-2" }, { id: "c", truck: "" }]);
    expect(copiedJobTypes("HOT WORK; SITE SAFETY / STANBY; GONE", ["HOT WORK", "OTHER", "SITE SAFETY / STANDBY"])).toEqual(["HOT WORK", "SITE SAFETY / STANDBY"]);
    expect(copiedJobTypes("—", ["OTHER"])).toEqual([]);
  });
});
