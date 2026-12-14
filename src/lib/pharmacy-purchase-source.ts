import { ImportSourceError, snapshotPeriod } from "@/lib/pharmacy-source-policy";

export type PurchaseSheetRole = "main" | "weekly" | "prepaid" | "payable_summary" | "supporting" | null;
export function purchaseSheetRole(sheet: {sheetName:string;titleHint:string;rows:Array<Record<string,unknown>>}): PurchaseSheetRole {
  const name = sheet.sheetName.trim().toLowerCase();
  if(name==="invoice") return "main";
  const title=`${sheet.sheetName} ${sheet.titleHint}`.toLowerCase();
  if(/prepaid/.test(title)) return "prepaid";
  if(/purchase payable/.test(title)) return "payable_summary";
  if(/\bweek/.test(title)) return "weekly";
  if(/unpaid invoice detail/.test(title) || name==="wt") return "supporting";
  if (/^(?:sheet\d+|\d{1,2}\.\d{1,2}\.(?:\d{2}|\d{4}))$/.test(name)
    && Object.keys(sheet.rows[0] ?? {}).some(key => key.trim().toLowerCase() === "invoice number")) return "supporting";
  return null;
}
export function purchaseReferenceNote(role: PurchaseSheetRole): string | undefined {
  const labels={weekly:"Weekly invoice reference",prepaid:"Prepaid / expense reference",payable_summary:"Payable summary",supporting:"Supplementary invoice reference"};
  return role && role!=="main" ? `${labels[role]} only. Import the main Invoice sheet; this is not an additional payable.` : undefined;
}
export function purchaseSourcePeriod(file:string,dates:Array<Date|string|null>):string {
  const year=file.match(/(?:19|20)\d{2}/)?.[0];
  if(!year) throw new ImportSourceError("Purchase source filename must include its reporting month and year.");
  return snapshotPeriod(file,year,dates);
}
