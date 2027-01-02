import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DashboardDataTable } from "../src/dashboard/data-table";

// ES modules only, which jest does not read here.
jest.mock("@formkit/auto-animate/react", () => ({ useAutoAnimate: () => [null] }));

const table = (rows: { id: string }[], loading?: string | false) =>
  renderToStaticMarkup(
    <DashboardDataTable columns={[{ id: "name", header: "Name", cell: (row) => `Row ${row.id}` }]} rows={rows} getRowId={(row) => row.id} emptyMessage="No results" loading={loading} />,
  );

describe("DashboardDataTable while it loads", () => {
  it("shows bones, not the empty message, and says what is loading", () => {
    const html = table([], "employees");
    expect(html).toContain("animate-pulse");
    expect(html).toContain("Loading employees");
    expect(html).not.toContain("No results");
  });

  it("keeps the rows it already has on a refresh", () => {
    const html = table([{ id: "7" }], "employees");
    expect(html).toContain("Row 7");
    expect(html).not.toContain("animate-pulse");
  });

  it("shows the empty message once it is loaded", () => {
    expect(table([], false)).toContain("No results");
  });
});
