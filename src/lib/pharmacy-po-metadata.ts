/** One stored PO identity can refer to repeated source rows. Never choose a
 * status/date arbitrarily when those rows disagree. Quantities are unaffected. */
export function conflictingPoMetadata(rows:Array<{importKey:string;sourceStatus:string|null;deliverDate:Date|null;arrivalDate:Date|null}>) {
 const first=new Map<string,string>(),conflicts=new Set<string>();
 for(const row of rows){const value=JSON.stringify([row.sourceStatus,row.deliverDate?.toISOString()??null,row.arrivalDate?.toISOString()??null]);
  if(first.has(row.importKey)&&first.get(row.importKey)!==value)conflicts.add(row.importKey);
  else first.set(row.importKey,value);
 }
 return conflicts;
}
