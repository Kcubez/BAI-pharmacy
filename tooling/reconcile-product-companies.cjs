/* eslint-disable @typescript-eslint/no-require-imports -- Standalone Node CJS maintenance script. */
/* Audit all local client workbooks; --apply fills blank companies only.
 * Does not import transactions. Before-images are saved before any database write.
 */
const fs = require('fs'), path = require('path'), ts = require('typescript'), Module = require('module');
const root = process.cwd();
const original = Module._resolveFilename;
Module._resolveFilename = function(request, ...args) { return original.call(this, request.startsWith('@/') ? path.join(root,'src',request.slice(2)) : request, ...args); };
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file);
const { companyEvidenceFromSheets, createCompanyMatcher, isStockArtifact } = require('../src/lib/pharmacy-product-company.ts');
const { normalizeHeaderKey } = require('../src/lib/text-normalize.ts');
const X = require('xlsx'), {Pool} = require('pg');
require('@next/env').loadEnvConfig(root);
function walk(dir) { return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(dir,e.name)):[path.join(dir,e.name)]); }
(async()=>{
 const files=walk(path.join(root,'data-files')).filter(f=>/\.xlsx$/i.test(f)&&!path.basename(f).startsWith('~$'));
 const evidence=[], inventory=[];
 for(const file of files) {
  const w=X.readFile(file); for(const sheetName of w.SheetNames) {
   const grid=X.utils.sheet_to_json(w.Sheets[sheetName],{header:1,defval:null});
   const idx=grid.findIndex(r=>r.some(v=>['item name','item description','description'].includes(normalizeHeaderKey(v))));
   let count=0;
   if(idx>=0) { const headers=grid[idx].map(v=>String(v??'')); const rows=grid.slice(idx+1).map(r=>Object.fromEntries(headers.map((h,i)=>[h,r[i]]))); const found=companyEvidenceFromSheets([{sheetName,rows}],path.relative(root,file));evidence.push(...found);count=found.length; }
   inventory.push({file:path.relative(root,file),sheet:sheetName,evidenceRows:count});
  }
 }
 const pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});const db=await pool.connect();
 try {
  await db.query(process.argv.includes('--apply')?'BEGIN':'BEGIN READ ONLY');
  const products=(await db.query('SELECT * FROM pharma_product WHERE deleted_at IS NULL ORDER BY user_id,item_code')).rows;
  const changes=[], unresolved=[], artifacts=[];
  const matchers=new Map();
  for(const user of new Set(products.map(p=>p.user_id))) matchers.set(user,createCompanyMatcher([...evidence,...products.filter(p=>p.user_id===user&&p.principal?.trim()).map(p=>({code:p.item_code,name:p.item_name,company:p.principal,source:'existing product master'}))]));
  for(const p of products) {
   if(isStockArtifact(p.item_code,p.item_name)){artifacts.push(p);continue;}
   if(p.principal?.trim())continue;
   const r=matchers.get(p.user_id)({itemCode:p.item_code,itemName:p.item_name});
   const entry={id:p.id,userId:p.user_id,itemCode:p.item_code,itemName:p.item_name,company:r.company,status:r.status,method:r.method,evidence:r.evidence};
   (r.company?changes:unresolved).push(entry);
  }
  const stockArtifacts=(await db.query(`SELECT s.* FROM stock_snapshot s JOIN pharma_product p ON p.id=s.product_id AND p.user_id=s.user_id WHERE s.deleted_at IS NULL AND ((upper(trim(p.item_code))='CODE' AND lower(trim(p.item_name))='description') OR (upper(trim(p.item_code))='TOTAL' AND lower(trim(p.item_name))='total'))`)).rows;
  const stamp=new Date().toISOString().replace(/[:.]/g,'-');fs.mkdirSync('reports',{recursive:true});
  const report={files:files.length,sheets:inventory.length,inventory,changes,unresolved,artifacts:artifacts.map(p=>({id:p.id,itemCode:p.item_code,itemName:p.item_name})),stockArtifacts:stockArtifacts.map(s=>({id:s.id,itemCode:s.item_code,year:s.year,month:s.month,qty:s.qty,amount:s.amount}))};
  fs.writeFileSync(`reports/product-company-audit-${stamp}.json`,JSON.stringify(report,null,2));
  const wb=X.utils.book_new();for(const [name,rows] of [['Resolved',changes],['Needs confirmation',unresolved],['Files scanned',inventory],['Excluded artifacts',report.stockArtifacts]]) {const data=rows.map(row=>{const {evidence,...r}=row;delete r.id;delete r.userId;return ({...r,...(evidence?{evidence:evidence.map(e=>`${e.company}: ${e.source}`).filter((x,i,a)=>a.indexOf(x)===i).join('\n')}:{})});});X.utils.book_append_sheet(wb,X.utils.json_to_sheet(data),name)}X.writeFile(wb,'reports/product-company-full-audit.xlsx');
  if(process.argv.includes('--apply')) {
   fs.writeFileSync(`reports/product-company-before-${stamp}.json`,JSON.stringify({products:products.filter(p=>changes.some(c=>c.id===p.id)||artifacts.some(a=>a.id===p.id)),stockSnapshots:stockArtifacts},null,2));
   for(const c of changes) {const r=await db.query(`UPDATE pharma_product SET principal=$1,updated_at=NOW() WHERE id=$2 AND user_id=$3 AND deleted_at IS NULL AND nullif(trim(principal),'') IS NULL`,[c.company,c.id,c.userId]);if(r.rowCount!==1)throw Error('Concurrent product change; rolling back');}
   for(const s of stockArtifacts)await db.query(`UPDATE stock_snapshot SET deleted_at=NOW(),deleted_reason='Import artifact: repeated header or total row' WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL`,[s.id,s.user_id]);
   for(const p of artifacts)await db.query(`UPDATE pharma_product SET deleted_at=NOW(),deleted_reason='Import artifact: repeated header or total row',updated_at=NOW() WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL`,[p.id,p.user_id]);
   await db.query('COMMIT');
  } else await db.query('ROLLBACK');
  console.log(JSON.stringify({applied:process.argv.includes('--apply'),files:files.length,sheets:inventory.length,resolved:changes.length,unresolved:unresolved.map(p=>({code:p.itemCode,name:p.itemName,status:p.status})),artifactProducts:artifacts.length,artifactStockRows:stockArtifacts.length},null,2));
 } catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();await pool.end();}
})().catch(e=>{console.error(e.code||e.message);process.exitCode=1});
