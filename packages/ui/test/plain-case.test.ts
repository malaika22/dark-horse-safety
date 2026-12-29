import { nameCase, personCase, plainText, sentenceCase } from "../src/lib/plain-case";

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

  it("writes long text in sentences", () => {
    expect(plainText("I HAVE READ THIS AND I AGREE. ASK DARK HORSE SAFETY, ETC. IF NOT SURE?\nCALL ANN TESTER", ["Dark Horse Safety", "Ann Tester"])).toBe(
      "I have read this and I agree. Ask Dark Horse Safety, etc. if not sure?\nCall Ann Tester",
    );
    expect(plainText("PLEASE CHECK: 1. THE ATTENDANT WAITS. 2. NOBODY ENTERS.\n3. CALL FOR HELP")).toBe("Please check: 1. The attendant waits. 2. Nobody enters.\n3. Call for help");
    expect(plainText("THE SUPERVISOR MAKES SURE THAT THE PLAN FOR THE SPACE IS COMPLETE AND THAT\nALL EQUIPMENT IS THERE.\nHOT\nSUNNY")).toBe(
      "The supervisor makes sure that the plan for the space is complete and that\nall equipment is there.\nHot\nSunny",
    );
    expect(plainText("CONFINED SPACE PERMIT; HOT WORK PERMIT")).toBe("Confined space permit; hot work permit");
  });

  it("keeps what is read letter by letter in long text", () => {
    expect(plainText("CO (35PPM - 200PPM)")).toBe("CO (35PPM - 200PPM)");
    expect(plainText("BENZENE (0PPM - 1PPM / 1PPM TWA)")).toBe("Benzene (0PPM - 1PPM / 1PPM TWA)");
    expect(plainText('I AM HERE FROM 07:00 AM, S/N IS N/A, WITH "D" RING WITHIN 2.5FT')).toBe('I am here from 07:00 AM, S/N is N/A, with "D" ring within 2.5ft');
    expect(plainText("GFCI TESTED, SEE DHS-2433 AND THE JSA")).toBe("GFCI tested, see DHS-2433 and the JSA");
    expect(plainText("Ask the PIC. Stop work")).toBe("Ask the PIC. Stop work");
    expect(plainText("")).toBe("");
  });
});
