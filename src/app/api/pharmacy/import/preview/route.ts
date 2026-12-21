import { purchaseSheetRole, purchaseReferenceNote, purchaseSourcePeriod } from "@/lib/pharmacy-purchase-source";
import { snapshotPeriod, salesCoverage } from "@/lib/pharmacy-source-policy";
import { auth } from "@/lib/auth";
import { isFileTooLarge, isSpreadsheetFile } from "@/lib/demand-parser";
import {
  detectPharmaSheetKind,
  detectStockPeriod,
  parseExpirySheet,
  parseInvoiceSheet,
  parseMaEiSheet,
  parseMegaSheet,
  parseIStockSalesSheet,
  parseMinMaxSheet,
  parseMovementSheet,
  parsePOSheet,
  parsePriceListSheet,
  parseReceivableSheet,
  parseReturnsSheet,
  parseStockSheet,
  parseStoreInSheet,
  readPharmacyWorkbook,
  reviewStockRows,
} from "@/lib/pharmacy-import";
import { pharmacyImportSchema } from "@/lib/validations";
import { NextRequest, NextResponse } from "next/server";

// POST /api/pharmacy/import/preview — parse a distributor workbook WITHOUT
// writing to the DB. Returns a per-sheet summary (kind + row count) so the
// import page can show a Data-Import-style preview step before confirm.
// Body (multipart): file, stockYear?, stockMonth?
export async function POST(req: NextRequest) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json({ message: "Invalid upload" }, { status: 400 });
  }
  const file = formData.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ message: "Upload a spreadsheet file" }, { status: 400 });
  }
  if (!isSpreadsheetFile(file.type, file.name)) {
    return NextResponse.json({ message: "Only .xlsx/.xls/.xlsm/.csv files are supported" }, { status: 422 });
  }
  if (isFileTooLarge(file.size)) {
    return NextResponse.json({ message: "File is too large (max 10MB)" }, { status: 413 });
  }
  const parsed = pharmacyImportSchema.safeParse({
    stockYear: formData.get("stockYear") ?? undefined,
    stockMonth: formData.get("stockMonth") ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json({ message: parsed.error.issues[0]?.message ?? "Invalid import options" }, { status: 400 });
  }
  const { stockYear, stockMonth } = parsed.data;
  // Omit stockYear/stockMonth (zero-input upload) → auto-detect from names.

  const buffer = Buffer.from(await file.arrayBuffer());
  try {
    const workbookSheets = readPharmacyWorkbook(buffer);
    const sheets = workbookSheets.map((sheet) => {
      const kind = detectPharmaSheetKind(sheet);
      try {
        switch (kind) {
          case "po":
            return { sheetName: sheet.sheetName, kind, rows: parsePOSheet(sheet, session.user.id).length };
          case "invoice":
            return { sheetName: sheet.sheetName, kind, rows: parseInvoiceSheet(sheet, session.user.id).length };
          case "price_list":
            return { sheetName: sheet.sheetName, kind, rows: parsePriceListSheet(sheet, session.user.id).length };
          case "stock": {
            const period = detectStockPeriod(sheet.sheetName, file.name, { stockYear, stockMonth });
            if (!period) {
              return { sheetName: sheet.sheetName, kind: "unknown" as const, rows: 0, note: "Stock year/month မသိ — preview အထက်မှာ ဖြည့်ပါ" };
            }
            return { sheetName: sheet.sheetName, kind, rows: parseStockSheet(sheet, session.user.id, period.year, period.month).length, note: `${period.year}-${String(period.month).padStart(2, "0")}` };
          }
          case "movement": {
            const period = detectStockPeriod(sheet.sheetName, file.name, { stockYear, stockMonth });
            if (!period) {
              return { sheetName: sheet.sheetName, kind: "unknown" as const, rows: 0, note: "Period မသိ — ဖိုင်နာမည်မှာ လ/နှစ်ပါရမယ်" };
            }
            return { sheetName: sheet.sheetName, kind, rows: parseMovementSheet(sheet, session.user.id, period.year, period.month).length, note: `${period.year}-${String(period.month).padStart(2, "0")}` };
          }
          case "minmax":
          case "storein": {
            const { rows, conflicts, skipped } = kind === "minmax"
              ? reviewStockRows(parseMinMaxSheet(sheet, session.user.id))
              : reviewStockRows(parseStoreInSheet(sheet, session.user.id));
            const label = kind === "minmax" ? "Product Min/Max levels" : "Store-in lots (name + batch)";
            return { sheetName: sheet.sheetName, kind, rows: rows.length, conflicts,
              note: skipped ? `${label}. Skipping ${skipped} rows (duplicates, conflicts or non-product entries).` : label };
          }
          case "expiry":
            return { sheetName: sheet.sheetName, kind, rows: parseExpirySheet(sheet, session.user.id).length, note: "Expiry lots" };
          case "returns":
            return { sheetName: sheet.sheetName, kind, rows: parseReturnsSheet(sheet, session.user.id).length, note: "Return-in lines" };
          case "receivable": {
            const rows = parseReceivableSheet(sheet,session.user.id);
            const period = snapshotPeriod(sheet.sheetName,file.name,rows.map(row=>row.invoiceDate));
            return {sheetName:sheet.sheetName,kind,rows:rows.length,note:`Snapshot ${period}; ${rows.filter(row=>row.invoiceNo==="Not supplied").length} missing invoice numbers. This month is saved for month-end AR reports.`};
          }
          case "sales_maei": {
            const rows=parseMaEiSheet(sheet,session.user.id),coverage=salesCoverage("MAEI",rows.map(row=>row.saleDate));
            const missingAmounts = rows.filter(row => row.amount == null).length;
            return {sheetName:sheet.sheetName,kind,rows:rows.length,note:`Reporting dates ${coverage.from} to ${coverage.to}.${missingAmounts ? ` Review ${missingAmounts} lines with no Amount.` : ""}`};
          }
          case "sales_mega":
            return { sheetName: sheet.sheetName, kind, rows: parseMegaSheet(sheet, session.user.id).length };
          case "sales_istock":
            return { sheetName: sheet.sheetName, kind, rows: parseIStockSalesSheet(sheet, session.user.id).length, note: "Sales History by customer / Category company mapping" };
          default:
            return { sheetName: sheet.sheetName, kind: "unknown" as const, rows: sheet.rows.length, note: purchaseReferenceNote(purchaseSheetRole(sheet)) ?? "Unrecognized layout; no records imported." };
        }
      } catch {
        return { sheetName: sheet.sheetName, kind: "unknown" as const, rows: 0, note: "Parse မရပါ — skip မယ်" };
      }
    });
    const receivableVersions = workbookSheets.filter(sheet=>detectPharmaSheetKind(sheet)==="receivable").map(sheet=>{
      const rows=parseReceivableSheet(sheet,session.user.id);
      return {sheetName:sheet.sheetName,period:snapshotPeriod(sheet.sheetName,file.name,rows.map(row=>row.invoiceDate)),rows:rows.length,missingInvoiceCount:rows.filter(row=>row.invoiceNo==="Not supplied").length};
    }).sort((a,b)=>b.period.localeCompare(a.period));
    const salesWarnings = workbookSheets.flatMap(sheet=>{
      const kind=detectPharmaSheetKind(sheet);
      if(!["sales_maei","sales_mega","sales_istock"].includes(kind)) return [];
      const rows=kind==="sales_maei"?parseMaEiSheet(sheet,session.user.id):kind==="sales_mega"?parseMegaSheet(sheet,session.user.id):parseIStockSalesSheet(sheet,session.user.id);
      try {salesCoverage(rows[0]?.channel ?? "",rows.map(row=>row.saleDate));return [];} catch(error) {return [`${sheet.sheetName}: ${(error as Error).message}`];}
    });
    const importable = sheets.filter((s) => s.kind !== "unknown");
    return NextResponse.json({
      fileName: file.name,
      purchaseSource: (()=>{const main=workbookSheets.find(sheet=>purchaseSheetRole(sheet)==="main");if(!main)return null;const rows=parseInvoiceSheet(main,session.user.id);return {period:purchaseSourcePeriod(file.name,rows.map(row=>row.invoiceDate)),sheetName:main.sheetName,rows:rows.length,missingInvoiceCount:rows.filter(row=>row.invoiceNumber==="Not supplied").length};})(),
      receivableSnapshot: receivableVersions[0] ?? null,
      sourceWarnings: salesWarnings,
      salesCoverage: workbookSheets.flatMap(sheet=>{
        const kind=detectPharmaSheetKind(sheet);
        const parser=kind==="sales_maei"?parseMaEiSheet:kind==="sales_mega"?parseMegaSheet:kind==="sales_istock"?parseIStockSalesSheet:null;
        if(!parser)return [];
        const rows=parser(sheet,session.user.id);
        try{const range=salesCoverage(rows[0]?.channel ?? "",rows.map(row=>row.saleDate));return [{kind,sheetName:sheet.sheetName,from:range.from,to:range.to}];}catch{return [];}
      }),
      sheets,
      sheetCount: sheets.length,
      importableSheets: importable.length,
      importableRows: importable.reduce((sum, s) => sum + s.rows, 0),
    });
  } catch (e) {
    return NextResponse.json(
      { message: `Preview failed: ${(e as Error).message}` },
      { status: 500 },
    );
  }
}
