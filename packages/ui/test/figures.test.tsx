import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

// The dashboard's icons are not installed for this package.
jest.mock("@hugeicons/react", () => ({ HugeiconsIcon: ({ color }: { color: string }) => <i data-colour={color} /> }), { virtual: true });
jest.mock("@hugeicons/core-free-icons", () => ({}), { virtual: true });
jest.mock("next/link", () => ({ __esModule: true, default: (props: Record<string, unknown>) => <a {...props} /> }), { virtual: true });

// Not needed to draw the figures; it is an ES module, which jest can't load.
jest.mock("@formkit/auto-animate/react", () => ({ useAutoAnimate: () => [null] }), { virtual: true });

import { FigureRow, FigureTiles, onlyFilter, type Figure } from "../../../apps/dashboard/features/records/figures";

const html = (figures: Figure[]) => renderToStaticMarkup(<FigureRow figures={figures} />);
const AMBER = "bg-[#412402]";
const WHITE = "bg-[#FAFAFA]";

test("a figure with a filter is a button that says if it is chosen", () => {
  expect(html([{ label: "All quotes", value: "12", on: true, onPick: () => {} }])).toMatch(/<button[^>]*aria-pressed="true"[^>]*bg-\[#FAFAFA\]/);
  expect(html([{ kind: "quote", label: "To follow up", value: "3", tone: "act", onPick: () => {} }])).toMatch(/<button[^>]*aria-pressed="false"[^>]*bg-\[#412402\]/);
});

test("the chosen one can be pressed again", () => {
  const onPick = jest.fn();
  const buttons: Array<{ props: { onClick: () => void } }> = [];
  const find = (node: React.ReactNode): void =>
    React.Children.forEach(node, (child) => {
      if (!React.isValidElement<{ children?: React.ReactNode; onClick: () => void }>(child)) return;
      if (child.type === "button") buttons.push(child);
      find(child.props.children);
    });
  find(FigureRow({ figures: [{ kind: "quote", label: "To follow up", value: "3", on: true, onPick }] }));
  buttons[0]!.props.onClick();
  expect(onPick).toHaveBeenCalledTimes(1);
});

test("a figure of the whole list replaces the other filters, and pressed again takes itself off", () => {
  const none = { status: "", customer: "" };
  const set = jest.fn();
  onlyFilter(none, { status: "", customer: "7" }, "", set)({ status: "OPEN" }).onPick();
  expect(set).toHaveBeenLastCalledWith({ status: "OPEN", customer: "" });
  const chosen = onlyFilter(none, { status: "OPEN", customer: "" }, "", set)({ status: "OPEN" });
  expect(chosen.on).toBe(true);
  chosen.onPick();
  expect(set).toHaveBeenLastCalledWith(none);
  expect(onlyFilter(none, { status: "OPEN", customer: "" }, "word", set)({ status: "OPEN" }).on).toBe(false);
});

test("a figure without a filter is text, with its note in sight", () => {
  const out = html([{ kind: "job", label: "Open jobs", value: "7", note: "42%", about: "Not finished yet" }]);
  expect(out).not.toMatch(/<button|tabindex|role=/);
  expect(out).toContain("42% · Not finished yet");
});

test("the note of a filter can be read: tooltip, name, and a line once chosen", () => {
  const figure: Figure = { kind: "quote", label: "To follow up", value: "3", note: "$1K", about: "No answer yet", onPick: () => {} };
  expect(html([figure])).toContain('title="No answer yet"');
  expect(html([figure])).toContain('<span class="sr-only">. No answer yet</span>');
  expect(html([figure])).not.toContain("<p");
  expect(html([{ ...figure, on: true }])).toMatch(/<p[^>]*>No answer yet<\/p>/);
});

test("nothing to do is never amber", () => {
  for (const value of ["0", "$0", "—"]) expect(html([{ kind: "quote", label: "Overdue", value, tone: "act", onPick: () => {} }])).not.toContain(AMBER);
  expect(html([{ kind: "quote", label: "Overdue", value: "10", tone: "act", on: true, onPick: () => {} }])).toContain(WHITE);
  const tile = (value: string) => renderToStaticMarkup(<FigureTiles tiles={[{ kind: "money", label: "Overdue", value, act: true, notes: ["1 customer"] }]} />);
  expect(tile("$0")).not.toContain("#633806");
  expect(tile("$20")).toContain("#633806");
  expect(tile("$20")).toContain("1 customer");
});
