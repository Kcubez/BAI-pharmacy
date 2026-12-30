/* eslint-disable @typescript-eslint/no-require-imports -- Read-only local workbook review. */
const fs=require('fs'),path=require('path'),ts=require('typescript'),Module=require('module');
const root=process.cwd(),resolve=Module._resolveFilename,load=Module._load;
Module._resolveFilename=function(request,...args){return resolve.call(this,request.startsWith('@/')?path.join(root,'src',request.slice(2)):request,...args);};
Module._load=function(request,...args){if(request==='@/generated/prisma/client')return {Prisma:{}};if(request==='@/lib/pharmacy-import-audit')return {pharmacyImportDb:()=>{throw Error('Local review cannot access DB');}};return load.call(this,request,...args);};
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file);
const p=require('../src/lib/pharmacy-import.ts'),policy=require('../src/lib/pharmacy-source-policy.ts'),X=require('xlsx');
const {makeRowAccessor,toNumber}=require('../src/lib/text-normalize.ts');
const sales=[],allKeys=new Set();
for(const name of ['june','july','August']) {
 const file=`data-files/02-sales/${name} sales by items detail.xlsx`;
 for(const sheet of p.readPharmacyWorkbook(fs.readFileSync(file))) {
  const kind=p.detectPharmaSheetKind(sheet),parse={sales_maei:p.parseMaEiSheet,sales_mega:p.parseMegaSheet,sales_istock:p.parseIStockSalesSheet}[kind];
  if(!parse)continue;
  const rows=parse(sheet,'review'),coverage=policy.salesCoverage(rows[0].channel,rows.map(row=>row.saleDate));
  for(const row of rows){if(allKeys.has(row.importKey))throw Error('Cross-month duplicate key');allKeys.add(row.importKey);}
  const grouped=new Map();for(const row of rows){const month=row.saleDate.toISOString().slice(0,7);const group=grouped.get(month)??{file,sheet:sheet.sheetName,channel:row.channel,month,from:coverage.from,to:coverage.to,records:0,amount:0};group.records++;group.amount+=row.amount??0;grouped.set(month,group);}sales.push(...grouped.values());
 }
}
const arFile='data-files/03-receivable/jun july aug receivable.xlsx';
const versions=p.readPharmacyWorkbook(fs.readFileSync(arFile)).map(sheet=>{const rows=p.parseReceivableSheet(sheet,'review');return {sheet,rows,period:policy.snapshotPeriod(sheet.sheetName,arFile,rows.map(row=>row.invoiceDate))};}).sort((a,b)=>b.period.localeCompare(a.period));
const latest=versions[0],ar=[];
for(const row of latest.rows){if(!['pending','overdue'].includes(row.paymentStatus))continue;const month=row.invoiceDate.toISOString().slice(0,7);let group=ar.find(g=>g.invoiceMonth===month);if(!group){group={snapshot:latest.period,sheet:latest.sheet.sheetName,invoiceMonth:month,records:0,amount:0,missingInvoiceNumbers:0};ar.push(group);}group.records++;group.amount+=row.netAmount??row.amount??0;group.missingInvoiceNumbers+=row.invoiceNo==='Not supplied'?1:0;}
const consolidatedFile='data-files/99-do-not-upload/Sale By Details 2026(I Stock,Mega,Zifam).xlsx',book=X.readFile(consolidatedFile),differences=[];
for(const name of book.SheetNames){const channel=/stock/i.test(name)?'ISTOCK':/mega/i.test(name)?'MEGA':'MAEI';const totals=new Map();for(const raw of X.utils.sheet_to_json(book.Sheets[name])){const get=makeRowAccessor(raw),date=X.SSF.parse_date_code(get('date','order date'));if(!date||date.y!==2026||![6,7,8].includes(date.m))continue;const month=`2026-${String(date.m).padStart(2,'0')}`;totals.set(month,(totals.get(month)??0)+(toNumber(get('amount'))??0));}for(const [month,total] of totals){const matching=sales.filter(row=>row.month===month&&row.channel===channel);const amount=matching.reduce((sum,row)=>sum+row.amount,0);differences.push({channel,month,monthlyFileAmount:matching.length?amount:null,consolidatedAmount:total,difference:matching.length?total-amount:null,decision:'Keep separate; explicit monthly source replacement required. Consolidated multi-month imports are blocked.'});}}
const dir='reports/source-version-review';fs.mkdirSync(dir,{recursive:true});
const report={mode:'Local source preview only; no database changes',sales,ar:ar.sort((a,b)=>a.invoiceMonth.localeCompare(b.invoiceMonth)),arSnapshot:{period:latest.period,sheet:latest.sheet.sheetName,records:latest.rows.length,missingInvoiceNumbers:latest.rows.filter(row=>row.invoiceNo==='Not supplied').length},differences};
fs.writeFileSync(path.join(dir,'summary.json'),JSON.stringify(report,null,2));const wb=X.utils.book_new();for(const [name,rows] of [['Monthly sales',sales],['AR snapshot',report.ar],['Source differences',differences]])X.utils.book_append_sheet(wb,X.utils.json_to_sheet(rows),name);X.writeFile(wb,path.join(dir,'source-comparison.xlsx'));console.log(JSON.stringify(report,null,2));
