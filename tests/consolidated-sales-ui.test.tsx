import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ConsolidatedSales } from "@/components/consolidated-sales";

const mutation = vi.hoisted(() => ({ isPending: false, mutate: vi.fn(), reset: vi.fn() }));
vi.mock("@/hooks/use-pharmacy", () => ({ useConsolidatedSales: () => mutation }));

it("requires approval before submitting and keeps the sticky loading button visible", () => {
  const id = "MEGA:2026-11";
  const file = new File(["sales"], "sales.xlsx");
  mutation.mutate.mockImplementationOnce((_, callbacks) => callbacks.onSuccess({
    token: "token", rows: [{
      id, month: "2026-11", sheet: "Mega", upgrade: true, eligible: false, previous: 1, count: 2,
      before: 100, after: 150, difference: 50, lastSale: "2026-11-13", status: "Monthly upgrade",
      newLines: [{ date: "2026-11-14", invoice: "123", item: "Test", qty: 1, amount: 50 }],
    }],
  }));
  const view = <ConsolidatedSales onHistory={vi.fn()} />;
  const { rerender } = render(view);
  fireEvent.change(screen.getByLabelText("Sales by Details workbook"), { target: { files: [file] } });
  fireEvent.click(screen.getByText("Preview sales"));
  fireEvent.click(screen.getByLabelText("2026-11"));
  expect(screen.getByText("Confirm selected sales")).toBeDisabled();
  fireEvent.click(screen.getByLabelText(/Approve Mega/));
  fireEvent.click(screen.getByText("Confirm selected sales"));
  expect(mutation.mutate).toHaveBeenLastCalledWith({ file, token: "token", ids: [id], upgrades: [id] }, expect.anything());
  mutation.isPending = true;
  rerender(<ConsolidatedSales onHistory={vi.fn()} />);
  expect(screen.getByText("Importing…")).toBeDisabled();
});
