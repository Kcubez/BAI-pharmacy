import { validDateOnly } from "@/lib/date-only";

export class ImportSourceError extends Error {}

const months = ["january","february","march","april","may","june","july","august","september","october","november","december"];
const abbreviatedMonthSheet = /^([a-z]{3}|sept)(?:\s+(?:19|20)\d{2})?$/i;
/** A snapshot's reporting month comes from its sheet, never today's year. */
export function snapshotPeriod(sheet: string, file: string, dates: Array<Date | string | null>): string {
  const abbreviation = sheet.trim().match(abbreviatedMonthSheet)?.[1].toLowerCase().slice(0, 3);
  const month = months.findIndex(name => new RegExp(`\\b${name}\\b`,"i").test(sheet) || name.slice(0, 3) === abbreviation);
  const explicit = `${sheet} ${file}`.match(/\b(20\d{2}|19\d{2})\b/);
  const years = dates.flatMap(value => {
    const date = value instanceof Date ? value : value ? new Date(value) : null;
    return date && Number.isFinite(date.getTime()) ? [date.getUTCFullYear()] : [];
  });
  const year = explicit ? Number(explicit[1]) : years.length ? Math.max(...years) : null;
  if(month < 0 || !year) throw new ImportSourceError("AR snapshot needs a month-named sheet and an explicit year or dated invoices.");
  const period = `${year}-${String(month+1).padStart(2,"0")}`;
  if(!validDateOnly(`${period}-01`)) throw new ImportSourceError("Invalid snapshot period.");
  return period;
}

export function singleSalesMonth(dates: Array<Date | null>): string {
  if(!dates.length || dates.some(date => !date || !Number.isFinite(date.getTime()))) throw new ImportSourceError("Sales rows need valid dates before import.");
  const periods = [...new Set(dates.map(date => date!.toISOString().slice(0,7)))];
  if(periods.length !== 1) throw new ImportSourceError("This sales sheet spans multiple months. Use the monthly source files; consolidated and monthly versions must not be mixed.");
  return periods[0];
}

/** MA EI's supplied monthly reports cross calendar boundaries. Keep actual
 * reporting dates; other channels use complete calendar-month source scopes. */
export function salesCoverage(channel: string, dates: Array<Date | null>) {
  if(channel !== "MAEI") {
    const month=singleSalesMonth(dates);
    const start=new Date(`${month}-01T00:00:00Z`),end=new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+1,1));
    return {label:month,start,end,from:month+"-01",to:new Date(end.getTime()-86400000).toISOString().slice(0,10)};
  }
  if(!dates.length || dates.some(date=>!date || !Number.isFinite(date.getTime()))) throw new ImportSourceError("Sales rows need valid dates before import.");
  const days=dates.map(date=>date!.toISOString().slice(0,10)).sort();
  const from=days[0],to=days[days.length-1],start=new Date(`${from}T00:00:00Z`),end=new Date(`${to}T00:00:00Z`);
  const months=new Set(days.map(day=>day.slice(0,7)));
  if(months.size>2 || end.getTime()-start.getTime()>31*86400000) throw new ImportSourceError("This MA EI sheet spans multiple reporting periods. Use the monthly source files rather than the consolidated workbook.");
  end.setUTCDate(end.getUTCDate()+1);
  return {label:`${from} to ${to}`,start,end,from,to};
}
