import aliases from "./pharmacy-sales-customer-aliases.json";

// The reviewed workbook belongs to this pharmacy dataset. Other owners
// continue to see their own source names.
const reviewedOwnerId = "f65gNBze08FouWrKvgjXMMuE4Zb4I5r8";
const reviewedAliases = JSON.stringify({
  ...aliases,
  "MAEI|2026-08-19|26-27/MYK-001588|Ko Soe Naing": "Ko Soe Naing 1",
});

export function salesCustomerAliases(ownerId: string): string {
  return ownerId === reviewedOwnerId ? reviewedAliases : "{}";
}
