import { missingPartsOf, whole } from "../../../apps/dashboard/lib/whole-answer";

type Ticket = { code: string; total: number; lines: string[]; site: { name: string | null; pins: number[] }; quote: { id: string } | null };
const guard = whole<Ticket>({ lines: [], site: { pins: [] } });
const full: Ticket = { code: "QA-1", total: 5, lines: ["a"], site: { name: "Pad", pins: [1] }, quote: null };

describe("an answer without a part the page expects", () => {
  beforeEach(() => jest.spyOn(console, "warn").mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  it("leaves a complete answer as it is", () => {
    const { data } = guard({ data: full });
    expect(data).toEqual(full);
    expect(missingPartsOf(data)).toEqual([]);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("puts an empty list or block in its place and remembers which", () => {
    const { data } = guard({ data: { code: "QA-1", total: 5, lines: null, quote: null } as never });
    expect(data).toEqual({ code: "QA-1", total: 5, lines: [], site: { pins: [] }, quote: null });
    expect(missingPartsOf(data)).toEqual(["lines", "site"]);
    const deeper = guard({ data: { ...full, site: { name: "Pad" } } as never });
    expect(missingPartsOf(deeper.data)).toEqual(["site.pins"]);
  });

  it("never makes up a name or a number", () => {
    const { data } = guard({ data: { lines: [], site: { pins: [] } } as never });
    expect("total" in data || "code" in data).toBe(false);
  });

  it("still fails when there is no answer at all", () => {
    expect(() => guard({ data: null as never })).toThrow("empty answer");
    expect(missingPartsOf(null)).toEqual([]);
  });
});
