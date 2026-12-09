/* eslint-disable @typescript-eslint/no-require-imports -- Standalone reviewed maintenance tool. */
// Default is read-only. --apply fills NULL metadata only, under the import lock,
// and records committed before/after values in the existing Import History.
const fs=require('fs'),path=require('path'),ts=require('typescript'),Module=require('module'),crypto=require('crypto');
require('@next/env').loadEnvConfig(process.cwd());
const resolve=Module._resolveFilename,load=Module._load;
Module._resolveFilename=function(request,...args){return resolve.call(this,request.startsWith('@/')?path.join(process.cwd(),'src',request.slice(2)):request,...args);};
Module._load=function(request,...args){if(request==='@/generated/prisma/client')return {Prisma:{}};if(request==='@/lib/pharmacy-import-audit')return {pharmacyImportDb:()=>{throw Error('Only pure parsers may be used');}};return load.call(this,request,...args);};
require.extensions['.ts']=(mod,file)=>mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file);
const parser=require('../src/lib/pharmacy-import.ts'),{Pool,types}=require('pg');
// Business timestamps are stored as UTC without timezone, as in Prisma's adapter.
types.setTypeParser(1114,value=>new Date(value.replace(' ','T')+'Z'));
const owner=process.argv.find(a=>a.startsWith('--owner='))?.slice(8),apply=process.argv.includes('--apply');
if(!owner)throw Error('Explicit --owner is required');
const specs={receivable:{fields:['return_date','sale_type'],map:r=>({return_date:r.returnDate?.toISOString()??null,sale_type:r.saleType})},purchase_invoice:{fields:['paid_date'],map:r=>({paid_date:r.paidDate?.toISOString()??null})},purchase_order:{fields:['source_status','deliver_date','arrival_date'],map:r=>({source_status:r.sourceStatus,deliver_date:r.deliverDate?.toISOString()??null,arrival_date:r.arrivalDate?.toISOString()??null})}};
function sources(){return ['data-files/03-receivable/jun july aug receivable.xlsx',...['June','July','August'].map(m=>`data-files/01-purchase/${m} Purchase Order And Invoice2026.xlsx`)];}
const equal=(a,b)=>a===b||(a&&b&&!Number.isNaN(Date.parse(a))&&!Number.isNaN(Date.parse(b))&&new Date(a).getTime()===new Date(b).getTime());
(async()=>{
 const pool=new Pool({connectionString:process.env.DATABASE_URL,max:1,connectionTimeoutMillis:10000}),db=await pool.connect();
 const report={mode:apply?'applied':'dry-run',owner,checkedAt:new Date().toISOString(),sources:[],tables:{},conflicts:[],unmatched:{}};
 try {
  await db.query(apply?'BEGIN ISOLATION LEVEL SERIALIZABLE':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  if(apply){const lock=await db.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS locked',[`pharmacy-import:${owner}`]);if(!lock.rows[0].locked)throw Error('Another import is running');}
  const evidence=new Map();
  for(const file of sources()){
   const bytes=fs.readFileSync(file),fileName=path.basename(file);report.sources.push({file,sha256:crypto.createHash('sha256').update(bytes).digest('hex')});
   for(const sheet of parser.readPharmacyWorkbook(bytes)){
    let table,rows;
    if(file.includes('03-receivable')){table='receivable';rows=parser.parseReceivableSheet(sheet,owner);}
    else if(sheet.sheetName==='Invoice'){table='purchase_invoice';rows=parser.parseInvoiceSheet(sheet,owner);}
    else if(/PO$/i.test(sheet.sheetName)){table='purchase_order';rows=parser.parsePOSheet(sheet,owner);}
    else continue;
    for(const row of rows){const key=JSON.stringify([table,fileName,sheet.sheetName,row.importKey]);const metadata=specs[table].map(row),old=evidence.get(key);
     evidence.set(key,old&&JSON.stringify(old)!==JSON.stringify(metadata)?{conflict:true}:metadata);}
   }
  }
  const patches={};
  for(const [table,spec]of Object.entries(specs)){
   const rows=(await db.query(`SELECT id,import_key,source_file_name,source_sheet,${spec.fields.join(',')} FROM ${table} WHERE user_id=$1 AND deleted_at IS NULL`,[owner])).rows;
   patches[table]=[];report.unmatched[table]=0;
   for(const row of rows){const metadata=evidence.get(JSON.stringify([table,path.basename(row.source_file_name??''),row.source_sheet,row.import_key]));
    if(!metadata){report.unmatched[table]++;continue;}if(metadata.conflict){report.conflicts.push({table,id:row.id,importKey:row.import_key,sourceFile:row.source_file_name,sourceSheet:row.source_sheet,reason:'Conflicting source rows'});continue;}
    const differing=spec.fields.filter(f=>row[f]!=null&&metadata[f]!=null&&!equal(row[f],metadata[f]));
    if(differing.length){report.conflicts.push({table,id:row.id,fields:differing,reason:'Existing metadata differs; not overwritten'});continue;}
    const fill=Object.fromEntries(spec.fields.filter(f=>row[f]==null&&metadata[f]!=null).map(f=>[f,metadata[f]]));
    if(Object.keys(fill).length)patches[table].push({id:row.id,source_file_name:row.source_file_name,source_sheet:row.source_sheet,...fill});
   }
   report.tables[table]={active:rows.length,rowsToFill:patches[table].length,fields:Object.fromEntries(spec.fields.map(f=>[f,patches[table].filter(p=>p[f]!=null).length]))};
  }
  const total=Object.values(patches).reduce((s,rows)=>s+rows.length,0);
  if(apply&&total){
   const batchId=`metadata-${crypto.randomUUID()}`;report.batchId=batchId;
   await db.query(`INSERT INTO pharmacy_import_batch(id,user_id,file_name,file_hash,source,uploaded_by_name,overwrite,status,started_at) VALUES($1,$2,$3,$4,'dashboard','Source metadata backfill',true,'processing',now())`,[batchId,owner,'Source metadata backfill (existing workbooks)',crypto.createHash('sha256').update(JSON.stringify(report.sources)).digest('hex')]);
   for(const [table,spec]of Object.entries(specs)){
    const rows=patches[table];if(!rows.length)continue;
    await db.query(`CREATE TEMP TABLE metadata_before ON COMMIT DROP AS SELECT t.id,to_jsonb(t) AS data FROM ${table} t JOIN jsonb_populate_recordset(NULL::${table},$1::jsonb) x USING(id) WHERE t.user_id=$2 AND t.deleted_at IS NULL AND t.source_file_name IS NOT DISTINCT FROM x.source_file_name AND t.source_sheet IS NOT DISTINCT FROM x.source_sheet`,[JSON.stringify(rows),owner]);
    const updated=await db.query(`UPDATE ${table} t SET ${spec.fields.map(f=>`${f}=COALESCE(t.${f},x.${f})`).join(',')},updated_at=now() FROM jsonb_populate_recordset(NULL::${table},$1::jsonb) x WHERE t.id=x.id AND t.id IN (SELECT id FROM metadata_before) AND t.user_id=$2`,[JSON.stringify(rows),owner]);
    if(updated.rowCount!==rows.length)throw Error(`Source changed while preparing ${table}; rollback`);
    await db.query(`INSERT INTO pharmacy_import_change(id,batch_id,entity,record_id,record_label,kind,source_sheet,before_data,after_data,changed_fields)
     SELECT $1||':'||$3||':'||t.id,$1,$3,t.id,COALESCE(to_jsonb(t)->>'invoice_no',to_jsonb(t)->>'invoice_number',to_jsonb(t)->>'po_number',t.id),'updated',t.source_sheet,b.data,to_jsonb(t),
       ARRAY(SELECT f FROM unnest($4::text[]) f WHERE b.data->f IS DISTINCT FROM to_jsonb(t)->f)
     FROM ${table} t JOIN metadata_before b USING(id) WHERE t.user_id=$2`,[batchId,owner,table,spec.fields]);
    await db.query('DROP TABLE metadata_before');
   }
   await db.query(`UPDATE pharmacy_import_batch SET status='completed',completed_at=now(),updated_count=$2 WHERE id=$1`,[batchId,total]);
  }
  await db.query('COMMIT');
  fs.mkdirSync('reports/source-metadata-backfill',{recursive:true});
  fs.writeFileSync(`reports/source-metadata-backfill/${apply?'applied':'preview'}.json`,JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
 }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();await pool.end();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
