// @vitest-environment node
import {expect,it,vi} from "vitest";
import {loadEnvConfig} from "@next/env";
import {Pool} from "pg";
import {PrismaPg} from "@prisma/adapter-pg";
import {PrismaClient,Prisma} from "@/generated/prisma/client";
import * as XLSX from "xlsx";
const state=vi.hoisted(()=>({current:null as unknown}));
vi.mock("@/lib/prisma",()=>({prisma:new Proxy({}, {get(_target,key){const current=state.current as Record<PropertyKey,unknown>;const value=current[key];return typeof value==="function"?value.bind(current):value;}})}));
import {importPharmacyWorkbookWithHistory} from "@/lib/pharmacy-import";
import {auditPharmacyImport,pharmacyImportDb,importWrite} from "@/lib/pharmacy-import-audit";

// A single outer transaction deliberately rolls back every fixture, including
// temporary users and audit batches. No client business records are modified.
it.skipIf(process.env.CHECK_IMPORT_AUDIT!=="1")("records exact committed changes, skips identical overwrites, preserves missing rows and rolls failures back",async()=>{
 loadEnvConfig(process.cwd());const pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});const client=new PrismaClient({adapter:new PrismaPg(pool)});
 const rollback=new Error("intentional fixture rollback");const userId=`audit-fixture-${Date.now()}`;
 function workbook(qty:number,code="AUDIT-P"){
  const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,XLSX.utils.json_to_sheet([{"Item Code":code,"Item Name":code,"Qty":qty,"Unit Price":2,"Amount":qty*2}]),"September Stock");
  return XLSX.write(book,{type:"buffer",bookType:"xlsx"}) as Buffer;
 }
 try{
  await client.$transaction(async tx=>{
   let sequence=0;
   state.current=new Proxy(tx,{get(target,key){if(key==="$transaction")return async(work:(db:Prisma.TransactionClient)=>Promise<unknown>)=>{
    const name=`audit_test_${++sequence}`;await tx.$executeRawUnsafe(`SAVEPOINT ${name}`);
    try{const value=await work(tx);await tx.$executeRawUnsafe("DROP TABLE IF EXISTS pg_temp.pharmacy_import_before");await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${name}`);return value;}catch(error){await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${name}`);await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${name}`);throw error;}
   };const value=Reflect.get(target,key);return typeof value==="function"?value.bind(target):value;}});
   await tx.user.create({data:{id:userId,name:"Audit fixture",email:`${userId}@example.test`,emailVerified:false,createdAt:new Date(),updatedAt:new Date()}});
   const options={stockYear:2026,stockMonth:9,uploadedByName:"Fixture uploader"};
   const first=await importPharmacyWorkbookWithHistory(userId,workbook(10),"fixture.xlsx",options);
   const firstBatch=await tx.pharmacyImportBatch.findUniqueOrThrow({where:{id:first.batchId}});
   expect(firstBatch).toMatchObject({status:"completed",uploadedByName:"Fixture uploader",source:"dashboard"});expect(firstBatch.createdCount).toBeGreaterThanOrEqual(2);
   const skipped=await importPharmacyWorkbookWithHistory(userId,workbook(20),"fixture.xlsx",options);
   expect((await tx.pharmacyImportBatch.findUniqueOrThrow({where:{id:skipped.batchId}})).updatedCount).toBe(0);
   expect((await tx.stockSnapshot.findFirstOrThrow({where:{userId,itemCode:"AUDIT-P"}})).qty).toBe(10);
   const update=await importPharmacyWorkbookWithHistory(userId,workbook(20),"fixture.xlsx",{...options,overwrite:true});
   const changed=await tx.pharmacyImportChange.findFirstOrThrow({where:{batchId:update.batchId,entity:"stock_snapshot"}});
   expect(changed.kind).toBe("updated");expect(changed.changedFields.sort()).toEqual(["amount","qty"]);expect(changed.before).toMatchObject({qty:10,amount:20});expect(changed.after).toMatchObject({qty:20,amount:40});
   const identical=await importPharmacyWorkbookWithHistory(userId,workbook(20),"renamed-corrected-file.xlsx",{...options,overwrite:true});
   expect(await tx.pharmacyImportChange.count({where:{batchId:identical.batchId}})).toBe(0);
   const snapshot=await tx.stockSnapshot.findFirstOrThrow({where:{userId,itemCode:"AUDIT-P"}});
   await tx.stockSnapshot.update({where:{id:snapshot.id},data:{deletedAt:new Date(),deletedByUserId:userId}});
   const restored=await auditPharmacyImport(userId,workbook(25),"fixture.xlsx",options,async()=>{await pharmacyImportDb().stockSnapshot.update({where:{id:snapshot.id},data:{qty:25,deletedAt:null,deletedByUserId:null}});return [];});
   expect((await tx.pharmacyImportChange.findFirstOrThrow({where:{batchId:restored.batchId,entity:"stock_snapshot"}})).kind).toBe("restored");
   const missing=await importPharmacyWorkbookWithHistory(userId,workbook(1,"AUDIT-OTHER"),"fixture.xlsx",{...options,overwrite:true});
   expect((await tx.pharmacyImportBatch.findUniqueOrThrow({where:{id:missing.batchId}})).removedCount).toBe(0);
   expect((await tx.stockSnapshot.findUniqueOrThrow({where:{id:snapshot.id}})).qty).toBe(25);
   await expect(auditPharmacyImport(userId,Buffer.from("x"),"failed.xlsx",{},async()=>{
    await pharmacyImportDb().stockSnapshot.update({where:{id:snapshot.id},data:{qty:999}});throw new Error("fixture failure");
   })).rejects.toThrow("fixture failure");
   expect((await tx.stockSnapshot.findUniqueOrThrow({where:{id:snapshot.id}})).qty).toBe(25);
   const failed=await tx.pharmacyImportBatch.findFirstOrThrow({where:{userId,fileName:"failed.xlsx"}});expect(failed.status).toBe("failed");expect(await tx.pharmacyImportChange.count({where:{batchId:failed.id}})).toBe(0);
   const recovered=await auditPharmacyImport(userId,Buffer.from("x"),"savepoint.xlsx",{},async()=>{
    await expect(importWrite(()=>pharmacyImportDb().stockSnapshot.create({data:{userId:"missing-user",year:2026,month:9,itemCode:"BAD"}}))).rejects.toThrow();
    await importWrite(()=>pharmacyImportDb().stockSnapshot.update({where:{id:snapshot.id},data:{qty:26}}));return [];
   });
   expect((await tx.pharmacyImportChange.findFirstOrThrow({where:{batchId:recovered.batchId}})).after).toMatchObject({qty:26});
   // Exercise new sales routing and legacy-key correction inside the rollback fixture.
   const salesBook=XLSX.utils.book_new();
   XLSX.utils.book_append_sheet(salesBook,XLSX.utils.json_to_sheet([
    {Date:46204,"Customer Name":"Fixture customer","Invoice No.":"I-1",Category:"RCP",Code:"SALES-P",Description:"Fixture medicine",Qty:2,"Sale Price":50,Amount:100},
   ]),"iStock");
   XLSX.utils.book_append_sheet(salesBook,XLSX.utils.json_to_sheet([
    {"Order No":"M-1","Order Date":46204,"Item Code":"MEGA-P","Item Name":"Mega medicine","Ordered Qty":0,"Confirmed Qty":1,"Bonus Qty":1,Amount:0},
    {"Order No":"M-1","Order Date":46204,"Item Code":"MEGA-P","Item Name":"Mega medicine","Ordered Qty":10,"Confirmed Qty":10,"Bonus Qty":0,Amount:913500},
   ]),"Mega");
   const salesBuffer=XLSX.write(salesBook,{type:"buffer",bookType:"xlsx"}) as Buffer;
   await tx.salesLine.create({data:{userId,importKey:`ph:sale-mega:${userId}:M-1:MEGA-P`,channel:"MEGA",amount:0,saleQty:1}});
   await importPharmacyWorkbookWithHistory(userId,salesBuffer,"sales-fixture.xlsx",{overwrite:true});
   const salesRows=await tx.salesLine.findMany({where:{userId},orderBy:{importKey:"asc"}});
   expect(salesRows).toHaveLength(3);
   expect(salesRows.find(row=>row.channel==="ISTOCK")).toMatchObject({principal:"RCP",amount:100,saleQty:2});
   expect(salesRows.find(row=>row.importKey===`ph:sale-mega:${userId}:M-1:MEGA-P`)).toMatchObject({amount:913500,saleQty:10});
   expect(salesRows.find(row=>row.importKey?.endsWith(":line:bonus:1"))).toMatchObject({amount:0,focQty:1});
   await importPharmacyWorkbookWithHistory(userId,salesBuffer,"sales-fixture.xlsx",{overwrite:true});
   expect(await tx.salesLine.count({where:{userId}})).toBe(3);
   throw rollback;
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:120000});
 }catch(error){if(error!==rollback)throw error;}finally{await client.$disconnect();await pool.end();}
},120000);
