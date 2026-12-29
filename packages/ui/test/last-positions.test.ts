import { agoWords, awayWords, sentWords } from "../../../apps/dashboard/lib/last-positions";

describe("the words of a last known position", () => {
  // 07:04 in Texas.
  const at = "2031-03-04T13:04:00.000Z";
  const ago = (now: string) => agoWords(at, new Date(now));

  it("say what sent it and when, on the Texas clock", () => {
    expect(sentWords({ source: "CLOCK_IN", at })).toBe("Clocked in 07:04");
    expect(sentWords({ source: "PHOTO", at: "2031-03-05T00:00:00.000Z" })).toBe("Took a photo 18:00");
    expect(sentWords({ source: "FORM", at: "2031-03-04T06:05:00.000Z" })).toBe("Sent a form 00:05");
  });

  it("say how old it is, but only today", () => {
    expect(ago("2031-03-04T13:04:59.000Z")).toBe("just now");
    expect(ago("2031-03-04T13:05:00.000Z")).toBe("1 minute ago");
    expect(ago("2031-03-04T14:03:00.000Z")).toBe("59 minutes ago");
    expect(ago("2031-03-04T14:10:00.000Z")).toBe("1 hour ago");
    expect(ago("2031-03-04T16:03:00.000Z")).toBe("2 hours ago");
    // A minute before and after midnight in Texas.
    expect(ago("2031-03-05T05:59:00.000Z")).toBe("16 hours ago");
    expect(ago("2031-03-05T06:01:00.000Z")).toBeNull();
    // The computer's clock is behind.
    expect(ago("2031-03-04T13:00:00.000Z")).toBe("just now");
  });

  it("say how far it is from the site", () => {
    expect([null, 0, 0.09, 0.1, 1, 9.94, 42.4, 1200].map(awayWords)).toEqual([
      null, "less than 0.1 miles from the site", "less than 0.1 miles from the site", "0.1 miles from the site", "1.0 miles from the site", "9.9 miles from the site", "42 miles from the site", "1,200 miles from the site",
    ]);
  });
});
