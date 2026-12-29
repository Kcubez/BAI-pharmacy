// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  statement: vi.fn(),
  data: vi.fn(),
  updatePeriod: vi.fn(),
  deleteMutate: vi.fn(),
}));

vi.mock("@/hooks/use-date-filter", () => ({
  useDateFilter: () => ({
    period: "month",
    year: 2026,
    month: 12,
    day: 1,
    customFrom: "2026-12-01",
    customTo: "2026-12-31",
    dateFrom: "2026-12-01",
    dateTo: "2026-12-31",
    isReady: true,
    isPending: false,
    updatePeriod: mocks.updatePeriod,
  }),
}));

vi.mock("@/components/cash-bank-statement", () => ({
  CashBankStatementView: ({
    data,
    onDrillDown,
  }: {
    data?: { scope?: { label?: string } };
    onDrillDown?: (drill: { label: string; account?: string }) => void;
  }) => (
    <div>
      <div data-testid="statement-view">{data?.scope?.label ?? "loading"}</div>
      <button type="button" onClick={() => onDrillDown?.({ label: "Account — AYA", account: "AYA" })}>
        Drill AYA
      </button>
    </div>
  ),
}));

vi.mock("@/hooks/use-pharmacy", () => ({
  buildCashBankSearchQuery: (params: Record<string, unknown>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
    }
    return qs.toString();
  },
  useCashBankStatement: mocks.statement,
  useCashBankData: mocks.data,
  usePharmacyDeleteAll: () => ({ mutate: mocks.deleteMutate, isPending: false }),
}));

import { CashBankWorkspace } from "@/components/cash-bank-workspace";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.statement.mockImplementation((params: { range: string; period?: string }) => ({
    data: {
      periods: ["2026-12", "2026-11", "2026-08"],
      filters: { accounts: ["AYA", "KBZ"], companies: ["Mega", "Zifam"] },
      counts: { entries: 950, reconciliations: 20, issues: 0 },
      scope: {
        range: params.range,
        period: params.period ?? "2026-12",
        from: null,
        to: null,
        account: null,
        company: null,
        label: params.range === "all" ? "all" : (params.period ?? "2026-12"),
      },
    },
    isPending: false,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
  }));
  mocks.data.mockReturnValue({
    data: {
      tab: "transactions",
      page: 1,
      limit: 25,
      total: 0,
      periods: ["2026-12", "2026-11", "2026-08"],
      filters: { accounts: ["AYA", "KBZ"], companies: ["Mega", "Zifam"] },
      counts: { entries: 0, reconciliations: 20, issues: 0 },
      rows: [],
    },
    isPending: false,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
  });
});

afterEach(cleanup);

it("uses shared Reporting dates picker and updates Account filter cleanly", async () => {
  const user = userEvent.setup();
  render(<CashBankWorkspace />);

  const datePicker = screen.getByRole("button", { name: "Reporting dates" });
  const accountTrigger = screen.getByRole("combobox", { name: "Account (Raw)" });
  const companyTrigger = screen.getByRole("combobox", { name: "Company / Label (Raw)" });

  expect(datePicker).toHaveTextContent("1 – 31 Dec 2026");
  expect(accountTrigger).toHaveTextContent("All accounts");
  expect(companyTrigger).toHaveTextContent("All labels");
  expect(mocks.statement).toHaveBeenCalledWith(
    expect.objectContaining({ range: "month", period: "2026-12" }),
    true,
  );

  await user.click(datePicker);
  await user.click(await screen.findByRole("button", { name: "Overall" }));
  await user.click(screen.getByRole("button", { name: "Apply" }));
  expect(mocks.updatePeriod).toHaveBeenCalledWith({ period: "overall" });

  await user.click(accountTrigger);
  await user.click(await screen.findByRole("option", { name: "AYA" }));
  expect(accountTrigger).toHaveTextContent("AYA");
  expect(mocks.statement).toHaveBeenLastCalledWith(
    expect.objectContaining({ range: "month", period: "2026-12", account: "AYA" }),
    true,
  );

  expect(screen.queryByRole("link", { name: /Import Cash & Bank/i })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /Delete cash & bank data/i }));
  expect(await screen.findByText("Delete cash & bank data?")).toBeInTheDocument();
});

it("clears active drill-down when manually changing Account dropdown", async () => {
  const user = userEvent.setup();
  render(<CashBankWorkspace />);

  await user.click(screen.getByRole("button", { name: "Drill AYA" }));
  expect(await screen.findByText("Account — AYA")).toBeInTheDocument();
  expect(mocks.data).toHaveBeenLastCalledWith(
    expect.objectContaining({ tab: "transactions", account: "AYA" }),
    true,
  );

  const accountTrigger = screen.getByRole("combobox", { name: "Account (Raw)" });
  await user.click(accountTrigger);
  await user.click(await screen.findByRole("option", { name: "KBZ" }));

  expect(screen.queryByText("Account — AYA")).not.toBeInTheDocument();
  expect(mocks.data).toHaveBeenLastCalledWith(
    expect.objectContaining({ tab: "transactions", account: "KBZ" }),
    true,
  );
});

it("omits hidden search query from Export Excel link on the Cash Flow Statement tab", async () => {
  const user = userEvent.setup();
  render(<CashBankWorkspace />);

  await user.click(screen.getByRole("button", { name: /Transactions \(/i }));
  const searchInput = screen.getByPlaceholderText("Voucher, remark, customer…");
  await user.type(searchInput, "KBZ-123");

  const exportLink = screen.getByRole("link", { name: /Export Excel/i });
  await waitFor(() => {
    expect(exportLink).toHaveAttribute("href", expect.stringContaining("q=KBZ-123"));
  });

  await user.click(screen.getByRole("button", { name: "Cash Flow Statement" }));
  expect(exportLink.getAttribute("href")).not.toContain("q=");
});

it("supports selecting a weekly range via calendar week button and This week preset", async () => {
  const user = userEvent.setup();
  render(<CashBankWorkspace />);

  const datePicker = screen.getByRole("button", { name: "Reporting dates" });
  await user.click(datePicker);

  expect(await screen.findByRole("button", { name: "This week" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Last week" })).toBeInTheDocument();

  // Select Week 1 of December 2026 (Dec 1 Tue – Dec 5 Sat)
  const weekButtons = screen.getAllByRole("button", { name: /Select week 1 \(1 – 5 Dec 2026\)/i });
  await user.click(weekButtons[0]);
  await user.click(screen.getByRole("button", { name: "Apply" }));

  expect(mocks.updatePeriod).toHaveBeenCalledWith({
    period: "custom",
    customFrom: "2026-12-01",
    customTo: "2026-12-05",
  });
});
