import { truckHref, trucksText } from "../../../apps/dashboard/lib/job-trucks";

describe("the trucks of a job, in words", () => {
  it("says which numbers are not on the vehicle list, and links those to their asset record", () => {
    const [current, old] = [{ name: "DHS-9001", old: false }, { name: "DHS-9009", old: true }];
    expect(trucksText([current, old])).toBe("DHS-9001, DHS-9009 (not on the vehicle list)");
    expect(trucksText()).toBe("");
    expect([current, old].map(truckHref)).toEqual(["/fleet/trucks/DHS-9001", "/fleet/assets/DHS-9009"]);
  });
});
