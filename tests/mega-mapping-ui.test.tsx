import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MegaCustomers } from "@/components/mega-mapping";

const query = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-pharmacy", () => ({ useMegaCustomers: query }));

afterEach(() => vi.useRealTimers());

it("keeps the current page until the search settles, then searches from page one", () => {
  vi.useFakeTimers();
  query.mockReturnValue({ data: { total: 12, rows: [] } });
  render(<MegaCustomers period="2026-06" />);
  fireEvent.click(screen.getByText("Next"));
  const input = screen.getByLabelText("Search Mega customers");
  fireEvent.change(input, { target: { value: "Cl" } });
  act(() => { vi.advanceTimersByTime(200); });
  fireEvent.change(input, { target: { value: "Clinic" } });
  act(() => { vi.advanceTimersByTime(299); });
  expect(query).toHaveBeenLastCalledWith("2026-06", "", 2);
  expect(query).not.toHaveBeenCalledWith("2026-06", "Cl", 1);
  act(() => { vi.advanceTimersByTime(1); });
  expect(query).toHaveBeenLastCalledWith("2026-06", "Clinic", 1);
});
