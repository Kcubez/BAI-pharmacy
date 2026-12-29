// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { CashBankStatementView } from "@/components/cash-bank-statement";
import type { CashBankStatementResponse } from "@/lib/pharmacy-cash-bank-statement";

beforeAll(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
});

function makeSampleStatementData(): CashBankStatementResponse {
  return {
    periods: ["2026-12"],
    filters: { accounts: ["AYA"], companies: ["Mega"] },
    counts: { entries: 950, reconciliations: 20, issues: 0 },
    coverage: { from: "2026-12-01", to: "2026-12-12" },
    scope: {
      range: "month",
      period: "2026-12",
      from: null,
      to: null,
      account: null,
      company: null,
      label: "2026-12",
    },
    statement: {
      openingBalance: 785582674.02,
      closingBalance: 1288630716.0,
      totalInflow: 2198236252.0,
      totalOutflow: 1695188210.0,
      netCashFlow: 503048042.0,
      reconciliationDiff: 0,
      isBalanced: true,
      isMultiPeriod: false,
      periodsInRange: ["2026-12"],
      rolloverRebase: 0,
      hasAccountFilter: false,
      hasCompanyFilter: false,
      accountBalanceScope: "full_account",
      inflowTxCount: 732,
      outflowTxCount: 242,
      pettyCashVolume: 0,
      unclassifiedLabels: [],
      accounts: [],
      companyAccountFlows: [],
      inflow: {
        customerReceipts: {
          total: 684473099.0,
          count: 647,
          byCompany: [],
          byCustomer: [],
        },
        internalTransfer: { total: 189807323, count: 10, byAccount: [] },
        otherReceipts: { total: 0, count: 0, bySubcategory: [] },
        ownersReceipts: { total: 1323955830, count: 75, bySubcategory: [] },
      },
      outflow: {
        supplierPayments: { total: 1000000000, count: 50, byCompany: [] },
        internalTransfer: { total: 179482442, count: 8, byAccount: [] },
        expenses: {
          total: 10000000,
          count: 20,
          operatingTotal: 9500000,
          prepaidTotal: 0,
          bankCharges: { total: 500000, count: 5, byCompany: [] },
          items: [],
        },
        ownersPayments: { total: 505705768, count: 164, bySubcategory: [] },
      },
      unclassified: { inTotal: 0, outTotal: 0, count: 0, items: [] },
      internalTransferCheck: {
        inTotal: 189807323,
        outTotal: 179482442,
        diff: 10324881,
        isTally: false,
        coaRemarks: [],
      },
      trend: [],
    },
    tally: {
      arCollections: {
        available: true,
        source: "snapshot",
        total: 747187470.59,
        count: 500,
        diff: -62714371.59,
        coverage: { from: "2026-12-01", to: "2026-12-14" },
      },
      apPayments: {
        available: true,
        total: 1000000000,
        count: 50,
        diff: 0,
        coverage: { from: "2026-12-01", to: "2026-12-12" },
      },
    },
  };
}

afterEach(cleanup);

it("shows Cash & Bank data coverage, mismatched AR coverage dates, and View Internal Transfers label", async () => {
  const user = userEvent.setup();
  const onDrillDown = vi.fn();

  render(
    <CashBankStatementView
      data={makeSampleStatementData()}
      isLoading={false}
      error={null}
      onRetry={vi.fn()}
      onDrillDown={onDrillDown}
      onOpenReconciliation={vi.fn()}
    />,
  );

  // Header shows Cash & Bank coverage date range + Partial month badge
  expect(screen.getByText(/Data coverage:/i)).toBeInTheDocument();
  expect(screen.getByText("1 – 12 Dec 2026")).toBeInTheDocument();
  expect(screen.getByText("Partial month")).toBeInTheDocument();

  // AR badge shows both AR coverage (1–14 Dec) and C&B coverage (1–12 Dec)
  const arLink = screen.getByRole("link", { name: /AR \(1–14 Dec\):/i });
  expect(arLink).toHaveTextContent("C&B: 1–12 Dec");
  expect(arLink).toHaveTextContent("747,187,470.59");

  // AP badge matches coverage (1–12 Dec) so stays compact with title tooltip
  const apLink = screen.getByRole("link", { name: /AP Paid: 1,000,000,000/i });
  expect(apLink).not.toHaveTextContent("C&B:");
  expect(apLink).toHaveAttribute("title", "AP Paid: 1–12 Dec | Cash & Bank: 1–12 Dec");

  // Transfer alert uses clear "View Internal Transfers" label and drills down to "All Internal Transfers"
  const transferBtn = screen.getByRole("button", { name: /View Internal Transfers/i });
  await user.click(transferBtn);
  expect(onDrillDown).toHaveBeenCalledWith({
    label: "All Internal Transfers",
    flowCategory: "internal_transfer",
  });
});
