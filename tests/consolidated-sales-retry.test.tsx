import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ConsolidatedSales } from "@/components/consolidated-sales";

const preview = {
  token: "preview-token",
  rows: [{ id: "MEGA:2026-11", month: "2026-11", sheet: "Mega", upgrade: true,
    status: "Monthly upgrade", before: 10, after: 30, difference: 20,
    previous: 1, count: 2, newLines: [], lastSale: "2026-11-13" }],
};

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function submit(failure: Response | Error) {
  const fetchMock = vi.fn().mockResolvedValueOnce(Response.json(preview));
  if (failure instanceof Error) fetchMock.mockRejectedValueOnce(failure);
  else fetchMock.mockResolvedValueOnce(failure);
  vi.stubGlobal("fetch", fetchMock);
  render(<QueryClientProvider client={new QueryClient()}>
    <ConsolidatedSales onHistory={vi.fn()} />
  </QueryClientProvider>);
  fireEvent.change(screen.getByLabelText("Sales by Details workbook"), {
    target: { files: [new File(["data"], "sales.xlsx")] },
  });
  fireEvent.click(screen.getByText("Preview sales"));
  expect(await screen.findByText("Monthly upgrade")).toHaveClass("bg-secondary");
  fireEvent.click(screen.getByLabelText("2026-11"));
  fireEvent.click(screen.getByLabelText(/Approve Mega/));
  fireEvent.click(screen.getByText("Confirm selected sales"));
  await screen.findByRole("alert");
  return fetchMock;
}

it.each([429, "network"])("keeps the preview and approvals after %s until retry succeeds", async failure => {
  const fetchMock = await submit(failure === 429 ? Response.json({ message: "Wait a minute" }, { status: 429 }) : new TypeError("Network unavailable"));
  expect(screen.getByLabelText("2026-11")).toBeChecked();
  expect(screen.getByLabelText(/Approve Mega/)).toBeChecked();
  fetchMock.mockResolvedValueOnce(Response.json({ batchId: "done", created: 1 }));
  fireEvent.click(screen.getByText("Retry import"));
  await screen.findByText(/sales lines added/);
  expect(screen.queryByLabelText("2026-11")).toBeNull();
  const body = fetchMock.mock.calls[2][1].body as FormData;
  expect(body.get("token")).toBe(preview.token);
  expect(body.getAll("upgrade")).toEqual(["MEGA:2026-11"]);
});

it("requires a new preview and fresh approval after a conflict", async () => {
  const fetchMock = await submit(new Response("Conflict", { status: 409 }));
  expect(screen.queryByText("Retry import")).toBeNull();
  expect(screen.queryByLabelText("2026-11")).toBeNull();
  fetchMock.mockResolvedValueOnce(Response.json(preview));
  fireEvent.click(screen.getByText("Preview sales"));
  const month = await screen.findByLabelText("2026-11");
  expect(month).not.toBeChecked();
  fireEvent.click(month);
  expect(screen.getByLabelText(/Approve Mega/)).not.toBeChecked();
});
