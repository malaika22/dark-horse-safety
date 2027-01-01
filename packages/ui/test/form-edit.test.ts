import {
  addQuestion, conditionsFor, copyQuestion, fixPart, forSaving, groupsOf, isRequired, kindOf, kindPatch, moveQuestion, moveSection, questionText, removeChoice, removeQuestion, removeSection, renameChoice,
  sectionCondition, shownFields, updateQuestion, waitingFor,
} from "../../../apps/dashboard/lib/form-edit";

type Sections = Parameters<typeof removeQuestion>[0];
const when = (field: string, equals: unknown) => ({ visibleWhen: { field, equals } });
/** A job section, and a crew of three lines whose card is only asked when that person is new. */
const form = (): Sections => [
  {
    id: "job", title: "Job",
    fields: [
      { id: "hot", type: "SINGLE_CHOICE", label: "Hot work?", options: ["YES", "NO"] },
      { id: "watch", type: "TEXT", label: "Fire watch", ...when("hot", "YES") },
      { id: "ready", type: "CHECKBOX", label: "Ready" },
    ],
  },
  {
    id: "crew", title: "Crew",
    fields: [
      { id: "boss", type: "TEXT", label: "Boss" },
      ...[1, 2, 3].flatMap((n): Sections[number]["fields"] => [
        { id: `crew__${n}__name`, type: "TEXT", label: `${n}. Name`, required: n === 1, ...(n > 1 && { validation: { requiredInLine: true } }) },
        { id: `crew__${n}__new`, type: "SINGLE_CHOICE", label: `${n}. New here?`, options: ["YES", "NO"] },
        { id: `crew__${n}__card`, type: "PHOTO", label: `${n}. Card`, validation: { maxPhotos: 2 }, ...when(`crew__${n}__new`, "YES") },
      ]),
      { id: "end", type: "SIGNATURE", label: "Signature" },
    ],
  },
];
const ids = (sections: Sections | null, at = 1) => sections![at]!.fields.map(({ id }) => id).join(" ");
const one = (sections: Sections, id: string) => sections.flatMap(({ fields }) => fields).find((field) => field.id === id)!;

describe("the questions of a form", () => {
  it("shows a group once, without the number of its line", () => {
    expect(shownFields(form()[1]!).map(questionText)).toEqual(["Boss", "Name", "New here?", "Card", "Signature"]);
    expect(groupsOf(form()[1]!)).toEqual([{ group: "crew", count: 3 }]);
  });

  it("changes every line of a group together, and keeps the keys", () => {
    const next = updateQuestion(form(), "crew__1__name", { label: "Full name", placeholder: "First and last" });
    expect([1, 2, 3].map((n) => one(next, `crew__${n}__name`))).toMatchObject([1, 2, 3].map((n) => ({ label: `${n}. Full name`, placeholder: "First and last" })));
    expect(ids(next)).toBe(ids(form()));
    // Emptied and written again, the numbers come back.
    const again = updateQuestion(updateQuestion(next, "crew__1__name", { label: "" }), "crew__1__name", { label: "Who" });
    expect(one(again, "crew__2__name").label).toBe("2. Who");
    expect(updateQuestion(form(), "boss", { label: "1. Boss" })[1]!.fields[0]!.label).toBe("1. Boss");
  });

  it("asks a required question of a group on the first line, and on another once it is started", () => {
    const on = updateQuestion(form(), "crew__1__card", { required: true });
    expect([one(on, "crew__1__card"), one(on, "crew__2__card")]).toMatchObject([{ required: true, validation: { maxPhotos: 2 } }, { validation: { maxPhotos: 2, requiredInLine: true } }]);
    expect(one(on, "crew__2__card").required).toBeFalsy();
    const off = updateQuestion(form(), "crew__1__name", { required: false });
    expect(off[1]!.fields.filter((field) => field.id.endsWith("__name")).some(isRequired)).toBe(false);
  });

  it("keeps the choices when the type changes, and stores none that are not used", () => {
    const text = updateQuestion(form(), "hot", kindPatch(one(form(), "hot"), "TEXT"));
    expect([one(text, "hot").options, one(forSaving(text), "hot").options]).toEqual([["YES", "NO"], undefined]);
    expect(kindOf(one(form(), "hot"))).toBe("YES_NO");
    const open = updateQuestion(form(), "hot", kindPatch(one(form(), "hot"), "SINGLE_CHOICE"));
    expect([kindOf(one(open, "hot")), one(forSaving(open), "hot").options]).toEqual(["SINGLE_CHOICE", ["YES", "NO"]]);
    expect(fixPart(one(updateQuestion(form(), "ready", kindPatch(one(form(), "ready"), "DROPDOWN")), "ready"))).toBe("choices");
    expect(forSaving(form())).toEqual(form());
  });
});

describe("moving and copying", () => {
  it("moves a question within its group on every line, and the group as one", () => {
    expect(ids(moveQuestion(form(), "crew__1__new", -1))).toBe("boss crew__1__new crew__1__name crew__1__card crew__2__new crew__2__name crew__2__card crew__3__new crew__3__name crew__3__card end");
    expect(ids(moveQuestion(form(), "crew__1__name", -1))).toMatch(/^crew__1__name .*crew__3__card boss end$/);
    expect(ids(moveQuestion(form(), "end", -1))).toMatch(/^boss end crew__1__name/);
    expect([moveQuestion(form(), "boss", -1), moveQuestion(form(), "end", 1), moveSection(form(), "job", -1)]).toEqual([null, null, null]);
    expect(moveSection(form(), "job", 1)!.map(({ id }) => id)).toEqual(["crew", "job"]);
  });

  it("copies a question with keys of its own", () => {
    const { id, sections } = copyQuestion(form(), "crew__1__card", "f-1");
    expect(id).toBe("crew__1__f-1");
    expect(one(sections, "crew__2__f-1")).toEqual({ ...one(form(), "crew__2__card"), id: "crew__2__f-1" });
    const all = sections.flatMap(({ fields }) => fields.map((field) => field.id));
    expect(new Set(all).size).toBe(all.length);
    expect(ids(copyQuestion(form(), "hot", "f-2").sections, 0)).toBe("hot f-2 watch ready");
  });
});

describe("questions that wait for an answer", () => {
  it("are always asked once the question, the choice or the section they wait for is gone", () => {
    expect(waitingFor(form(), ["hot"]).map(({ id }) => id)).toEqual(["watch"]);
    expect(waitingFor(form(), ["hot"], "NO")).toEqual([]);
    expect(waitingFor(form(), ["crew__1__new", "crew__2__new", "crew__3__new"]).map(({ id }) => id)).toEqual(["crew__1__card"]);
    expect(one(removeQuestion(form(), "hot"), "watch").visibleWhen).toBeUndefined();
    const crew = removeQuestion(form(), "crew__1__new");
    expect(ids(crew)).not.toMatch(/__new/);
    expect(one(crew, "crew__3__card").visibleWhen).toBeUndefined();
    expect(one(removeChoice(form(), "hot", 0), "watch").visibleWhen).toBeUndefined();
    expect(one(removeChoice(form(), "hot", 1), "watch").visibleWhen).toBeDefined();
    const across = updateQuestion(form(), "boss", when("ready", true));
    expect(one(removeSection(across, "job"), "boss").visibleWhen).toBeUndefined();
  });

  it("follow a choice that is written in another way", () => {
    expect(one(renameChoice(form(), "hot", 0, "YES, TODAY"), "watch").visibleWhen!.equals).toBe("YES, TODAY");
    expect(one(renameChoice(form(), "crew__1__new", 0, "NEW"), "crew__3__card").visibleWhen!.equals).toBe("NEW");
    expect(one(renameChoice(form(), "hot", 1, "NOT TODAY"), "watch").visibleWhen!.equals).toBe("YES");
  });

  it("can wait for an earlier question with one fixed answer, or a tick box", () => {
    expect(conditionsFor(form(), "hot")).toEqual([]);
    expect(conditionsFor(form(), "boss").map(({ field, answers }) => [field.id, answers])).toEqual([["hot", ["YES", "NO"]], ["ready", [true]]]);
    // Another question of its own line too, never one on the lines of a group from outside.
    expect(conditionsFor(form(), "crew__1__card").map(({ field }) => field.id)).toEqual(["hot", "ready", "crew__1__new"]);
    expect(conditionsFor(form(), "end").map(({ field }) => field.id)).toEqual(["hot", "ready"]);
    const any = updateQuestion(form(), "hot", kindPatch(one(form(), "hot"), "MULTIPLE_CHOICES"));
    expect(conditionsFor(any, "watch")).toEqual([]);
  });

  it("wait for the same line of their group", () => {
    const next = updateQuestion(form(), "crew__1__name", when("crew__1__new", "NO"));
    expect(one(next, "crew__3__name").visibleWhen).toEqual({ field: "crew__3__new", equals: "NO" });
    expect(one(updateQuestion(next, "crew__1__name", { visibleWhen: null }), "crew__3__name").visibleWhen).toBeUndefined();
  });

  it("a new question joins the answer its whole section waits for", () => {
    const hot: Sections = [form()[0]!, { id: "h", title: "Hot", fields: [{ id: "a", type: "TEXT", label: "A", ...when("hot", "YES") }, { id: "b", type: "TEXT", label: "B", ...when("hot", "YES") }] }];
    expect(sectionCondition(hot[1]!)).toEqual({ field: "hot", equals: "YES" });
    expect(addQuestion(hot, "h", "YES_NO", "f-3")[1]!.fields[2]).toEqual({ id: "f-3", type: "SINGLE_CHOICE", label: "", options: ["YES", "NO"], ...when("hot", "YES") });
    expect(addQuestion(form(), "job", "TEXT", "f-4")[0]!.fields[3]!.visibleWhen).toBeUndefined();
  });
});
