import { NEW_JOB, editBody, endError, jobFields, newBody, withFirstDay } from "../../../apps/dashboard/lib/edit-job";
import { cancelledWords, editedWords, movedWords } from "../../../apps/dashboard/lib/job-history";

const job = {
  id: "w1", code: "WO-1", updatedAt: "2027-03-01T00:00:00.000Z", customer: { value: "c1", label: "QA" }, location: { value: "l1", label: "PAD" }, contact: null,
  firstDay: "2027-03-05", startTime: "06:00", lastDay: "2027-03-07", endTime: "", title: "QA", category: "HOT WORK; OLD TYPE", scope: "", poRequired: false, poNumber: "", poDate: "",
  forms: [{ formName: "JSA", formId: null }], highPriority: false, quoteNumber: null, customerFixed: null, dateFixed: null,
};

describe("Edit work order", () => {
  const was = jobFields(job);

  it("sends only what changed, and clears what was emptied", () => {
    expect(editBody(was, was)).toEqual({});
    expect(editBody(was, { ...was, locationId: "", title: "", jobTypes: ["HOT WORK"], forms: [] })).toEqual({ locationId: null, title: "", category: "HOT WORK", requiredForms: [] });
  });

  it("sends the days and hours together, and a job of several days keeps its length", () => {
    expect(editBody(was, withFirstDay(was, "2027-03-30"))).toEqual({ serviceDate: "2027-03-30", serviceEndDate: "2027-04-01", scheduledStart: "2027-03-30T06:00", scheduledEnd: "" });
    expect(editBody(was, { ...was, lastDay: "", endTime: "14:00" })).toMatchObject({ serviceEndDate: null, scheduledEnd: "2027-03-05T14:00" });
  });

  it("makes a new job from what is filled in, and leaves the PO answer to the customer's setting", () => {
    const now = { ...NEW_JOB, customerId: "c1", firstDay: "2027-03-05", poRequired: true };
    expect(newBody(now, true)).toEqual({ customerId: "c1", serviceDate: "2027-03-05" });
    expect(newBody({ ...now, startTime: "20:00", lastDay: "2027-03-06", endTime: "04:00", highPriority: true }, false)).toEqual({
      customerId: "c1", serviceDate: "2027-03-05", serviceEndDate: "2027-03-06", scheduledStart: "2027-03-05T20:00", scheduledEnd: "2027-03-06T04:00", poRequired: true, highPriority: true,
    });
  });

  it("says when the end is before the start", () => {
    const day = { ...NEW_JOB, firstDay: "2027-03-05", startTime: "20:00", endTime: "04:00" };
    expect(endError(day)).toBeTruthy();
    expect(endError({ ...day, lastDay: "2027-03-06" })).toBeNull();
    expect(endError({ ...day, lastDay: "2027-03-04", startTime: "", endTime: "" })).toBeTruthy();
    expect(endError(NEW_JOB)).toBeNull();
  });
});

describe("the history of a job", () => {
  it("says old and new", () => {
    expect(movedWords({ start: "2027-03-05", end: "2027-03-05", startTime: "06:00" }, { start: "2027-03-07", end: "2027-03-07", startTime: "13:30" })).toBe("Job moved from Mar 5, 2027 to Mar 7, 2027, start time from 6:00 AM to 1:30 PM");
    expect(movedWords({ endTime: null }, { endTime: "00:15" })).toBe("Hours of the job changed, end time from none to 12:15 AM");
    expect(movedWords({ end: "2027-03-07" }, { end: "2027-03-06" })).toBe("Last day of the job changed from Mar 7, 2027 to Mar 6, 2027");
    expect(movedWords(null, { start: "2027-03-05", end: "2027-03-05" })).toBe("Job planned for Mar 5, 2027");
    expect(editedWords({ site: "PAD ONE", poNumber: "7" }, { site: "PAD TWO", poNumber: null })).toEqual(["Site: from PAD ONE to PAD TWO", "PO number: from 7 to none"]);
    // Of a recurring series.
    expect(editedWords({ countedFrom: "2027-03-05", startTime: null, endsAfter: "12" }, { countedFrom: "2027-03-08", startTime: "06:00", endsAfter: "6" })).toEqual([
      "Counted from: from Mar 5, 2027 to Mar 8, 2027", "Work orders in all: from 12 to 6", "Start time: from none to 6:00 AM",
    ]);
    expect(cancelledWords({ status: "ARCHIVED", hours: 2, hoursMarked: "not billable", posCancelled: "PO-1", quoteOpen: "Q-1" })).toEqual(["2 h marked not billable", "Cancelled with it: PO PO-1", "Quote Q-1 can be used again"]);
  });
});
