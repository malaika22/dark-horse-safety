import { nameCase, personCase, sentenceCase } from "../src/lib/plain-case";

describe("plain case", () => {
  it("writes capitals as a sentence, and keeps codes and short forms", () => {
    expect(sentenceCase("TRUCK INVENTORY")).toBe("Truck inventory");
    expect(sentenceCase("CONFINED SPACE / H2S, SEE DHS-1018")).toBe("Confined space / H2S, see DHS-1018");
    expect(sentenceCase("RENTAL EQUIPMENT CHECK IN/OUT")).toBe("Rental equipment check in/out");
    expect(sentenceCase("JSA")).toBe("JSA");
  });

  it("leaves text that already has small letters, numbers and empty text alone", () => {
    for (const text of ["Work Unit Case (Scott)", "mPower", "46001074", "", "-"]) expect([sentenceCase(text), nameCase(text), personCase(text)]).toEqual([text, text, text]);
  });

  it("writes names with capitals where a name has them", () => {
    expect(personCase("TESTER, ANN")).toBe("Tester, Ann");
    expect(personCase("J. O'TESTER-PAIR")).toBe("J. O'Tester-Pair");
    expect(nameCase("TESTER'S OIL & GAS OF THE WEST, INC.")).toBe("Tester's Oil & Gas of the West, Inc.");
    expect(nameCase("XTO ENERGY LLC")).toBe("XTO Energy LLC");
  });
});
