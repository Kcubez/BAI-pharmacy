type SnapshotReceivable = {
  importKey: string;
  companyName: string | null;
  customerName: string | null;
  region: string | null;
  invoiceNo: string;
  invoiceDate: Date | null;
  dueDate: Date | null;
  creditTerms: number | null;
  amount: number | null;
  netAmount: number | null;
  paidDate: Date | null;
  returnDate: Date | null;
  returnAmount: number | null;
  saleType: string | null;
  paymentStatus: string | null;
  bank: string | null;
  salesperson: string | null;
};

export function arSnapshotPeriod(asOf: string) {
  const next = new Date(asOf + "T00:00:00Z");
  next.setUTCDate(next.getUTCDate() + 1);
  return next.getUTCDate() === 1 ? asOf.slice(0, 7) : null;
}

export function arSnapshotRows(rows: SnapshotReceivable[], period: string, fileName: string, sheetName: string) {
  return rows.flatMap(row => {
    const invoiceDate = row.invoiceDate?.toISOString().slice(0, 10);
    if ((row.paymentStatus !== "pending" && row.paymentStatus !== "overdue") || !invoiceDate || invoiceDate.slice(0, 7) > period) return [];
    return [{
      id: row.importKey, company_name: row.companyName, customer_name: row.customerName,
      region: row.region, invoice_no: row.invoiceNo, invoice_date: invoiceDate,
      due_date: row.dueDate?.toISOString().slice(0, 10) ?? null, credit_terms: row.creditTerms,
      amount: row.amount, net_amount: row.netAmount, paid_date: row.paidDate?.toISOString().slice(0, 10) ?? null,
      return_date: row.returnDate?.toISOString().slice(0, 10) ?? null, return_amount: row.returnAmount,
      sale_type: row.saleType, payment_status: row.paymentStatus, source_file_name: fileName, source_sheet: sheetName,
    }];
  });
}

export function arSnapshotReturnRows(rows: Pick<SnapshotReceivable, "companyName" | "returnAmount">[]) {
  return rows.flatMap(({ companyName, returnAmount }) =>
    returnAmount != null && returnAmount !== 0 ? [{ company_name: companyName, return_amount: returnAmount }] : [],
  );
}

export function arSnapshotCollectionRows(
  rows: Pick<SnapshotReceivable, "companyName" | "bank" | "salesperson" | "paidDate" | "netAmount" | "amount">[],
) {
  return rows.flatMap(row => {
    if (!row.paidDate) return [];
    const amount = row.netAmount ?? row.amount;
    if (amount == null || !Number.isFinite(amount)) return [];
    return [{
      company_name: row.companyName,
      bank: row.bank,
      salesperson: row.salesperson,
      paid_date: row.paidDate.toISOString().slice(0, 10),
      amount,
    }];
  });
}
