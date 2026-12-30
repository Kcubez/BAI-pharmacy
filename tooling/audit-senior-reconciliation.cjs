/* eslint-disable @typescript-eslint/no-require-imports -- Standalone read-only reconciliation. */
const fs=require('fs'),path=require('path'),ts=require('typescript'),Module=require('module');
const root=process.cwd(),resolve=Module._resolveFilename,load=Module._load;
Module._resolveFilename=function(request,...args){return resolve.call(this,request.startsWith('@/')?path.join(root,'src',request.slice(2)):request,...args);};
Module._load=function(request,...args){
 if(request==='@/generated/prisma/client')return {Prisma:{}};
 if(request==='@/lib/pharmacy-import-audit')return {pharmacyImportDb:()=>{throw Error('Parser audit must not write data');}};
 return load.call(this,request,...args);
};
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file);
const parser=require('../src/lib/pharmacy-import.ts'),X=require('xlsx');
const {makeRowAccessor,toNumber}=require('../src/lib/text-normalize.ts');
const sum=rows=>rows.reduce((s,r)=>s+(r.netAmount??r.amount??0),0);
const report={sales:[],receivable:[],combinedSales:[]};
for(const month of ['june','july','August']){
 const file=`data-files/02-sales/${month} sales by items detail.xlsx`;
 for(const sheet of parser.readPharmacyWorkbook(fs.readFileSync(file))){
  const kind=parser.detectPharmaSheetKind(sheet);
  if(kind==='sales_mega'||kind==='sales_maei'){
   const rows=(kind==='sales_mega'?parser.parseMegaSheet:parser.parseMaEiSheet)(sheet,'audit');const groups=new Map();
   for(const row of rows){if(!groups.has(row.importKey))groups.set(row.importKey,[]);groups.get(row.importKey).push(row);}
   report.sales.push({file,sheet:sheet.sheetName,kind,rows:rows.length,rawAmount:sum(rows),firstWinsAmount:sum([...groups.values()].map(g=>g[0])),duplicateGroups:[...groups].filter(([,v])=>v.length>1).map(([key,rows])=>({key,rows}))});
  }else if(/istock/i.test(sheet.sheetName)){
   const rows=sheet.rows.filter(r=>{const get=makeRowAccessor(r);return typeof get('date')==='number'||get('date') instanceof Date;});
   const footer=sheet.rows.filter(r=>{const get=makeRowAccessor(r);return /^(Total|Amount|Item Discount|Vou Discount|Net Amount)$/i.test(String(get('date')));});
   report.sales.push({file,sheet:sheet.sheetName,kind,rows:rows.length,rawAmount:rows.reduce((s,r)=>s+(toNumber(makeRowAccessor(r)('amount'))??0),0),footer});
  }
 }
}
for(const sheet of parser.readPharmacyWorkbook(fs.readFileSync('data-files/03-receivable/jun july aug receivable.xlsx'))){
 const rows=parser.parseReceivableSheet(sheet,'audit');const groups=new Map();for(const row of rows){if(!groups.has(row.importKey))groups.set(row.importKey,[]);groups.get(row.importKey).push(row);}
 const byStatus={};for(const row of rows){const key=row.paymentStatus;byStatus[key]??={count:0,amount:0};byStatus[key].count++;byStatus[key].amount+=row.netAmount??row.amount??0;}
 const month={June:6,July:7,August:8}[sheet.sheetName];
 const open=rows.filter(r=>['pending','overdue'].includes(r.paymentStatus));
 const sameMonth=open.filter(r=>r.invoiceDate?.getUTCMonth()+1===month);
 report.receivable.push({sheet:sheet.sheetName,rows:rows.length,byStatus,openAmount:sum(open),invoiceMonthOpenAmount:sum(sameMonth),firstWinsMonthOpenAmount:sum([...groups.values()].map(g=>g[0]).filter(r=>['pending','overdue'].includes(r.paymentStatus)&&r.invoiceDate?.getUTCMonth()+1===month)),duplicateGroups:[...groups].filter(([,v])=>v.length>1).map(([key,rows])=>({key,rows})),parsed:rows});
}
const combined=X.readFile('data-files/99-do-not-upload/Sale By Details 2026(I Stock,Mega,Zifam).xlsx');
for(const sheet of combined.SheetNames){const byMonth={};for(const r of X.utils.sheet_to_json(combined.Sheets[sheet])){const get=makeRowAccessor(r),d=X.SSF.parse_date_code(get('date','order date'));if(!d||d.y!==2026)continue;const m=String(d.m).padStart(2,'0');byMonth[m]=(byMonth[m]??0)+(toNumber(get('amount'))??0);}report.combinedSales.push({sheet,byMonth});}
const rawAr=X.readFile('data-files/03-receivable/jun july aug receivable.xlsx');
report.rawAugust=[];
const rawGrid=X.utils.sheet_to_json(rawAr.Sheets.August,{header:1,defval:null});
const headers=rawGrid[0];
for(let i=1;i<rawGrid.length;i++){
 const row=Object.fromEntries(headers.map((header,j)=>[String(header??`__col${j}`),rawGrid[i][j]]));const get=makeRowAccessor(row);
 const status=String(get('payment status')??'').trim().toLowerCase();if(!['unpaid','overdue'].includes(status))continue;
 const value=get('invoice date'),date=typeof value==='number'?X.SSF.parse_date_code(value):null;
 report.rawAugust.push({row:i+1,company:String(get('company name')??''),customer:String(get('customer name')??''),invoice:get('invoice no.'),
   invoiceDate:date?`${date.y}-${String(date.m).padStart(2,'0')}-${String(date.d).padStart(2,'0')}`:null,
   netAmount:toNumber(get('net amount','amount'))??0,status});
}
fs.mkdirSync('reports',{recursive:true});fs.writeFileSync('reports/senior-parser-audit.json',JSON.stringify(report,null,2));
console.log(JSON.stringify({sales:report.sales.map(({duplicateGroups,footer,...r})=>({...r,duplicates:duplicateGroups?.map(g=>({key:g.key,amounts:g.rows.map(r=>r.amount)}))})),receivable:report.receivable.map(({parsed,duplicateGroups,...r})=>({...r,duplicateGroups:duplicateGroups.map(g=>({key:g.key,rows:g.rows.map(r=>({company:r.companyName,customer:r.customerName,invoice:r.invoiceNo,amount:r.netAmount,status:r.paymentStatus,invoiceDate:r.invoiceDate,paidDate:r.paidDate}))}))})),combinedSales:report.combinedSales,rawAugustSummary:[6,7,8].map(month=>{const rows=report.rawAugust.filter(r=>r.invoiceDate?.startsWith(`2026-${String(month).padStart(2,'0')}`));return {month,amount:sum(rows),missingInvoiceAmount:sum(rows.filter(r=>r.invoice==null||String(r.invoice).trim()===''))};})},null,2));
