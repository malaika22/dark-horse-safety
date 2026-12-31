import { clientFormName, filedFormsHref } from "../../../apps/dashboard/features/safety/filed-form-words";

// The screen code reads the whole package; only its wording is needed here.
jest.mock("@dark-horse-safety/ui", () => jest.requireActual("../src/lib/plain-case"));

describe("the client's old form names", () => {
  it.each([
    ["RIG_INSPECTION___AXIS__P_A_", "Rig inspection - Axis - P&A"],
    ["EQUIPMENT_INSPECTION__CUSTOMER_OWNED_", "Equipment inspection - Customer owned"],
    ["IADC - BASIN UNITED ROSTER", "IADC - Basin united roster"],
    ["CALIBATION REPORT", "Calibation report"],
  ])("%s", (name, words) => expect(clientFormName(name)).toBe(words));

  it("open their filed forms", () => {
    expect(filedFormsHref("rig-inspection", "A & B")).toBe("/safety/forms?tab=filed&kind=rig-inspection&form=A+%26+B");
  });
});
