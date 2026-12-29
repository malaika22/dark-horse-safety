import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DashboardSelectField } from "../src/dashboard/form-field";
import { DashboardSelect, jumpToOption, readOptions, searchOptions, stepOption } from "../src/dashboard/select";

const list = (...labels: string[]) =>
  labels.map((l) => ({ value: l, label: l.replace("!", ""), disabled: l.endsWith("!") }));
/** Text and attributes of the closed control. */
const button = (html: string) => /<button.*?<\/button>/.exec(html)?.[0] ?? "";
const shows = (html: string) => button(html).replace(/<[^>]+>/g, "");

describe("readOptions: options are read as the browser reads them", () => {
  it("uses the text as the value when there is none, and tidies spaces", () => {
    const options = readOptions(
      <>
        <option value="">Any role</option>
        {["PASS", "FAIL"].map((o) => (
          <option key={o}>{o}</option>
        ))}
        {null}
        {false}
        <option value={7}>
          {" "}
          Unit {7} · {"North"}{" "}
        </option>
      </>,
    );
    expect(options.map((o) => [o.value, o.label])).toEqual([
      ["", "Any role"],
      ["PASS", "PASS"],
      ["FAIL", "FAIL"],
      ["7", "Unit 7 · North"],
    ]);
  });

  it("keeps groups and disabled options", () => {
    const options = readOptions(
      <>
        <optgroup label="Trucks" disabled>
          <option value="a">A</option>
        </optgroup>
        <option value="b" disabled>
          B
        </option>
        <option value="c">C</option>
      </>,
    );
    expect(options).toEqual([
      { value: "a", label: "A", disabled: true, group: "Trucks" },
      { value: "b", label: "B", disabled: true, group: undefined },
      { value: "c", label: "C", disabled: false, group: undefined },
    ]);
  });
});

describe("keyboard", () => {
  const options = list("Apple!", "Banana", "Blueberry", "Cherry!", "Damson", "Elder!");

  it("skips disabled options and stops at the ends", () => {
    expect(stepOption(options, 1, 1)).toBe(2);
    expect(stepOption(options, 2, 1)).toBe(4);
    expect(stepOption(options, 4, 1)).toBe(4);
    expect(stepOption(options, 1, -1)).toBe(1);
    expect(stepOption(options, 4, -8)).toBe(1);
    expect(stepOption(options, 1, 8)).toBe(4);
    expect(stepOption(options, options.length, -1)).toBe(4);
    expect(stepOption([], 0, 1)).toBe(0);
    expect(stepOption(list("Only!"), 0, 1)).toBe(0);
  });

  it("jumps to what is typed; the same letter again goes on to the next", () => {
    expect(jumpToOption(options, 0, "b")).toBe(1);
    expect(jumpToOption(options, 1, "b")).toBe(2);
    expect(jumpToOption(options, 1, "bb")).toBe(2);
    expect(jumpToOption(options, 2, "b")).toBe(1);
    expect(jumpToOption(options, 1, "blu")).toBe(2);
    expect(jumpToOption(options, 1, "z")).toBe(1);
    expect(jumpToOption(options, 1, "c")).toBe(1);
  });

  it("finds every word, in any order", () => {
    const names = list("Sam North", "Alex Northway", "Kit South");
    expect(searchOptions(names, " north ALEX").map((o) => o.label)).toEqual(["Alex Northway"]);
    expect(searchOptions(names, "  ")).toHaveLength(3);
    expect(searchOptions(names, "west")).toHaveLength(0);
  });
});

describe("the closed control", () => {
  const roles = (
    <>
      <option value="">Any role</option>
      <option value="TECH">Technician</option>
      <option value="MGR">Manager</option>
    </>
  );

  it("shows the chosen option, the placeholder, or the first option like a native select", () => {
    const html = (value: string) => renderToStaticMarkup(<DashboardSelect value={value}>{roles}</DashboardSelect>);
    expect(shows(html("MGR"))).toBe("Manager");
    expect(shows(html(""))).toBe("Any role");
    expect(shows(html("GONE"))).toBe("Any role");
    expect(shows(renderToStaticMarkup(<DashboardSelect defaultValue="TECH">{roles}</DashboardSelect>))).toBe("Technician");
  });

  it("is a named combobox button that keeps the caller's id, class and state", () => {
    const html = button(
      renderToStaticMarkup(
        <DashboardSelect id="role" aria-label="Role" className="h-10 w-full" disabled value="">
          {roles}
        </DashboardSelect>,
      ),
    );
    for (const part of ['type="button"', 'role="combobox"', 'aria-haspopup="listbox"', 'aria-expanded="false"', 'id="role"', 'aria-label="Role"', "h-10", 'disabled=""']) {
      expect(html).toContain(part);
    }
  });

  it("renders a native control only for form submit and required checks", () => {
    expect(renderToStaticMarkup(<DashboardSelect value="MGR">{roles}</DashboardSelect>)).not.toContain("<select");
    const html = renderToStaticMarkup(<DashboardSelect name="role" required value="MGR">{roles}</DashboardSelect>);
    expect(html).toMatch(/<select[^>]*name="role"[^>]*required=""/);
    expect(html).toMatch(/<option value="MGR" selected="">/);
  });

  it("the shared form field keeps its loading, empty and error states", () => {
    const field = (props: object) =>
      renderToStaticMarkup(<DashboardSelectField label="Rep" value="" options={[]} {...props} />);
    expect(shows(field({ loading: true }))).toBe("Loading…");
    expect(shows(field({}))).toBe("No record found");
    expect(shows(field({ placeholder: "Any rep", options: [{ value: "1", label: "Sam" }] }))).toBe("Any rep");
    const broken = field({ error: "Pick a rep" });
    expect(broken).toContain('aria-invalid="true"');
    expect(broken).toContain("Pick a rep");
    // The label belongs to the button, so a click on it and a screen reader both reach the control.
    expect(broken).toMatch(/<label for="([^"]+)".*<button[^>]*id="\1"/);
  });
});
