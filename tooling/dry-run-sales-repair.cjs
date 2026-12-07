/* eslint-disable @typescript-eslint/no-require-imports -- Read-only maintenance tool. */
// Explicit owner required. No apply mode: this tool never executes business writes.
const fs=require('fs'),path=require('path'),ts=require('typescript'),Module=require('module');
const root=process.cwd(),resolve=Module._resolveFilename,load=Module._load;
Module._resolveFilename=function(request,...args){return resolve.call(this,request.startsWith('@/')?path.join(root,'src',request.slice(2)):request,...args);};
Module._load=function(request,...args){
 if(request==='@/generated/prisma/client')return {Prisma:{}};
 if(request==='@/lib/pharmacy-import-audit')return {pharmacyImportDb:()=>{throw Error('Dry run must not write');}};
 return load.call(this,request,...args);
};
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file);
const parser=require('../src/lib/pharmacy-import.ts'),X=require('xlsx');
require('@next/env').loadEnvConfig(root);const {Pool}=require('pg');
const owner=process.argv.find(arg=>arg.startsWith('--owner='))?.slice(8);
if(!owner)throw Error('Provide --owner=<confirmed user id>');
const tables=['supplier','pharma_product','purchase_order','purchase_invoice','stock_snapshot','receivable','sales_line','stock_movement','expiry_lot','stock_return','store_in_lot'];
const fields=['channel','customerName','refNo','itemCode','itemName','saleQty','focQty','returnQty','unitPrice','amount','discountRate','principal','tspArea'];
const snake=value=>value.replace(/[A-Z]/g,c=>'_'+c.toLowerCase());
(async()=>{
 const pool=new Pool({connectionString:process.env.DATABASE_URL,max:1,connectionTimeoutMillis:10000});let db;
 try{
  db=await pool.connect();await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  if(!(await db.query('SELECT id FROM "user" WHERE id=$1',[owner])).rowCount)throw Error('Owner not found');
  const backup={createdAt:new Date().toISOString(),owner,scope:'All owner pharmacy business rows including soft-deleted records; excludes auth, settings and unrelated domains.',tables:{}};
  for(const table of tables)backup.tables[table]=(await db.query(`SELECT to_jsonb(t) AS row FROM ${table} t WHERE user_id=$1 ORDER BY id`,[owner])).rows.map(r=>r.row);
  backup.tables.pharmacy_import_batch=(await db.query('SELECT to_jsonb(t) AS row FROM pharmacy_import_batch t WHERE user_id=$1 ORDER BY id',[owner])).rows.map(r=>r.row);
  backup.tables.pharmacy_import_change=(await db.query('SELECT to_jsonb(t) AS row FROM pharmacy_import_change t JOIN pharmacy_import_batch b ON b.id=t.batch_id WHERE b.user_id=$1 ORDER BY t.id',[owner])).rows.map(r=>r.row);
  await db.query('ROLLBACK');db.release();db=null;
  const dir=path.join(root,'reports/sales-repair-dry-run',backup.createdAt.replace(/[:.]/g,'-'));
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const write=(name,value)=>fs.writeFileSync(path.join(dir,name),value,{mode:0o600});
  write('backup.json',JSON.stringify(backup,null,2));
  const before=backup.tables.sales_line.filter(r=>!r.deleted_at),existing=new Map(before.map(r=>[r.import_key,r]));
  const proposed=[],changes=[],reference=[];
  for(const month of ['june','july','August']){
   const file=`data-files/02-sales/${month} sales by items detail.xlsx`;
   for(const sheet of parser.readPharmacyWorkbook(fs.readFileSync(file))){
    const kind=parser.detectPharmaSheetKind(sheet);
    if(!['sales_istock','sales_mega'].includes(kind))continue;
    const rows=(kind==='sales_istock'?parser.parseIStockSalesSheet:parser.parseMegaSheet)(sheet,owner);
    reference.push({file,sheet:sheet.sheetName,channel:rows[0].channel,month:rows[0].saleDate.toISOString().slice(0,7),rows:rows.length,amount:rows.reduce((sum,r)=>sum+(r.amount??0),0)});
    for(const row of rows){
     proposed.push(row);const prev=existing.get(row.importKey);
     const changed=prev?fields.filter(field=>(prev[snake(field)]??null)!==(row[field]??null)):fields;
     if(prev&&String(prev.sale_date).slice(0,10)!==row.saleDate?.toISOString().slice(0,10))changed.push('saleDate');
     if(!prev||changed.length)changes.push({kind:prev?'update':'insert',file,sheet:sheet.sheetName,key:row.importKey,changed,before:prev??null,after:row});
    }
   }
  }
  if(new Set(proposed.map(r=>r.importKey)).size!==proposed.length)throw Error('Duplicate proposed keys');
  const final=new Map(before.map(r=>[r.import_key,{month:String(r.sale_date).slice(0,7),channel:r.channel,amount:r.amount??0}]));
  for(const row of proposed)final.set(row.importKey,{month:row.saleDate?.toISOString().slice(0,7),channel:row.channel,amount:row.amount??0});
  const summarize=rows=>{const map=new Map();for(const row of rows){if(!/^2026-0[678]$/.test(row.month))continue;const key=row.month+':'+row.channel;const group=map.get(key)??{month:row.month,channel:row.channel,rows:0,amount:0};group.rows++;group.amount+=row.amount;map.set(key,group);}return [...map.values()].sort((a,b)=>(a.month+a.channel).localeCompare(b.month+b.channel));};
  const old=summarize(before.map(r=>({month:String(r.sale_date).slice(0,7),channel:r.channel,amount:r.amount??0}))),planned=summarize([...final.values()]);
  const comparison=planned.map(row=>{const prev=old.find(p=>p.month===row.month&&p.channel===row.channel),ref=reference.find(p=>p.month===row.month&&p.channel===row.channel);return {...row,beforeAmount:prev?.amount??0,change:row.amount-(prev?.amount??0),monthlyExcel:ref?.amount??null,difference:ref?row.amount-ref.amount:null};});
  for(const row of comparison)if(row.difference!==null&&Math.abs(row.difference)>0.01)throw Error('Monthly reconciliation mismatch '+JSON.stringify(row));
  const summary={mode:'READ ONLY — no import executed',owner,directory:dir,backupCounts:Object.fromEntries(Object.entries(backup.tables).map(([k,v])=>[k,v.length])),inserts:changes.filter(r=>r.kind==='insert').length,updates:changes.filter(r=>r.kind==='update').length,comparison,limitations:['AR exceptions unchanged.','MAEI unchanged: consolidated workbook differs from monthly files.','Product enrichment is not applied; proposed product candidates are listed separately.','No deployment, commit or push.']};
  const products=new Map(backup.tables.pharma_product.filter(r=>!r.deleted_at).map(r=>[r.item_code,r]));
  const productCandidates=[...new Map(proposed.filter(r=>r.itemCode).map(r=>[r.itemCode,{code:r.itemCode,name:r.itemName,principal:r.principal,existingProductId:products.get(r.itemCode)?.id??null}])).values()];
  write('plan.json',JSON.stringify({summary,changes,productCandidates},null,2));
  const wb=X.utils.book_new();
  X.utils.book_append_sheet(wb,X.utils.json_to_sheet(comparison),'Monthly comparison');
  X.utils.book_append_sheet(wb,X.utils.json_to_sheet(changes.map(r=>({kind:r.kind,file:r.file,sheet:r.sheet,key:r.key,changed:r.changed.join(', '),beforeAmount:r.before?.amount??null,afterAmount:r.after.amount,invoice:r.after.refNo,item:r.after.itemCode,date:r.after.saleDate?.toISOString().slice(0,10)}))),'Proposed changes');
  X.utils.book_append_sheet(wb,X.utils.json_to_sheet(productCandidates),'Product candidates');
  write('comparison.xlsx',X.write(wb,{type:'buffer',bookType:'xlsx'}));
  write('summary.json',JSON.stringify(summary,null,2));console.log(JSON.stringify(summary,null,2));
 }finally{if(db){await db.query('ROLLBACK').catch(()=>{});db.release();}await pool.end();}
})().catch(error=>{console.error(error.message);process.exitCode=1;});
