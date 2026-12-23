import { Suspense } from "react";
import { CashBankWorkspace } from "@/components/cash-bank-workspace";
import { PageLoadingState } from "@/components/page-loading-state";

export default function PharmacyCashBankPage() {
  return (
    <Suspense fallback={<PageLoadingState label="Loading Cash & Bank Flow..." />}>
      <CashBankWorkspace />
    </Suspense>
  );
}
