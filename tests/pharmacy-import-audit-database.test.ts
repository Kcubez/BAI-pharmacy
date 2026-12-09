// @vitest-environment node
import {readFileSync} from "node:fs";
import {expect,it,vi} from "vitest";
import {loadEnvConfig} from "@next/env";
import {Pool} from "pg";
import {PrismaPg} from "@prisma/adapter-pg";
import {PrismaClient,Prisma} from "@/generated/prisma/client";
import * as XLSX from "xlsx";
const state=vi.hoisted(()=>({current:null as unknown}));
vi.mock("@/lib/prisma",()=>({prisma:new Proxy({}, {get(_target,key){const current=state.current as Record<PropertyKey,unknown>;const value=current[key];return typeof value==="function"?value.bind(current):value;}})}));
import {importPharmacyWorkbookWithHistory,readPharmacyWorkbook,parseInvoiceSheet} from "@/lib/pharmacy-import";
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
   // Another file version cannot be merged even with ordinary overwrite.
   await expect(importPharmacyWorkbookWithHistory(userId,salesBuffer,"other-version.xlsx",{onlyKind:"sales_istock",overwrite:true})).rejects.toThrow(/Another ISTOCK source/);
   await tx.salesLine.create({data:{userId,importKey:"obsolete-sales",channel:"ISTOCK",saleDate:new Date("2026-07-15"),amount:999}});
   await importPharmacyWorkbookWithHistory(userId,salesBuffer,"other-version.xlsx",{onlyKind:"sales_istock",replaceSales:true});
   expect(await tx.salesLine.count({where:{userId,channel:"ISTOCK",deletedAt:null}})).toBe(1);
   expect(await tx.salesLine.count({where:{userId,channel:"MEGA",deletedAt:null}})).toBe(2);
   const arBuffer=readFileSync("data-files/03-receivable/jun july aug receivable.xlsx");
   await tx.receivable.create({data:{userId,invoiceNo:"legacy-old",invoiceDate:new Date("2026-06-01"),companyName:"RCP",customerName:"Old-only debt",netAmount:999,sourceSheet:"June",sourceFileName:"AR 2026.xlsx",paymentStatus:"pending",importKey:"old-ar-key"}});
   const arOptions={onlyKind:"receivable" as const,replaceReceivables:true};
   await expect(importPharmacyWorkbookWithHistory(userId,arBuffer,"AR 2026.xlsx",{onlyKind:"receivable"})).rejects.toThrow(/confirm Replace/);
   const arImport=await importPharmacyWorkbookWithHistory(userId,arBuffer,"AR 2026.xlsx",arOptions);
   expect(arImport.summaries.filter(row=>row.created>0).map(row=>row.sheetName)).toEqual(["August"]);
   const debts=await tx.receivable.findMany({where:{userId,deletedAt:null}});
   expect(debts.length).toBe(2654);
   expect(debts.filter(row=>row.returnDate)).toHaveLength(8);
   expect(debts.filter(row=>row.saleType==="Consignment")).toHaveLength(46);
   expect(debts.find(row=>row.invoiceNo==="8952")?.returnDate).toBeNull();
   expect(debts.some(row=>row.invoiceNo==="legacy-old")).toBe(false);
   for(const [month,total] of [[6,2900500],[7,78935529.7],[8,484517800.85]]) {
    expect(debts.filter(row=>row.invoiceDate!.getUTCMonth()+1===month && ["pending","overdue"].includes(row.paymentStatus!)).reduce((sum,row)=>sum+(row.netAmount??row.amount??0),0)).toBeCloseTo(total,2);
   }
   const keys=debts.map(row=>row.id).sort();
   await tx.receivable.updateMany({where:{userId,deletedAt:null},data:{deletedAt:new Date(),deletedByUserId:userId}});
   const restoredAr=await importPharmacyWorkbookWithHistory(userId,arBuffer,"AR 2026.xlsx",arOptions);
   expect((await tx.receivable.findMany({where:{userId,deletedAt:null},select:{id:true}})).map(row=>row.id).sort()).toEqual(keys);
   expect((await tx.pharmacyImportBatch.findUniqueOrThrow({where:{id:restoredAr.batchId}})).restoredCount).toBe(2654);
   const identicalAr=await importPharmacyWorkbookWithHistory(userId,arBuffer,"AR 2026.xlsx",arOptions);
   expect(await tx.pharmacyImportChange.count({where:{batchId:identicalAr.batchId}})).toBe(0);
   // A truncated older snapshot is rejected without changing the active data.
   const olderBook=XLSX.read(arBuffer,{type:"buffer"});delete olderBook.Sheets.August;olderBook.SheetNames=olderBook.SheetNames.filter(name=>name!=="August");
   await expect(importPharmacyWorkbookWithHistory(userId,XLSX.write(olderBook,{type:"buffer",bookType:"xlsx"}),"AR 2026.xlsx",arOptions)).rejects.toThrow(/newer/);
   expect(await tx.receivable.count({where:{userId,deletedAt:null}})).toBe(2654);
   // Actual MA EI monthly files cross calendar boundaries; replacing July
   // must retain the June and August reporting periods.
   for(const month of ["june","july","August"]) await importPharmacyWorkbookWithHistory(userId,readFileSync(`data-files/02-sales/${month} sales by items detail.xlsx`),`${month} sales by items detail.xlsx`,{onlyKind:"sales_maei",replaceSales:true});
   const maeiBefore=await tx.salesLine.findMany({where:{userId,channel:"MAEI",deletedAt:null},select:{id:true,amount:true,saleDate:true}});
   expect(maeiBefore).toHaveLength(2458);
   for(const [month,total] of [[6,434273577],[7,431056060],[8,357585391]]) expect(maeiBefore.filter(row=>row.saleDate!.getUTCMonth()+1===month).reduce((sum,row)=>sum+(row.amount??0),0)).toBeCloseTo(total,2);
   await importPharmacyWorkbookWithHistory(userId,readFileSync("data-files/02-sales/july sales by items detail.xlsx"),"july sales by items detail.xlsx",{onlyKind:"sales_maei",replaceSales:true});
   expect((await tx.salesLine.findMany({where:{userId,channel:"MAEI",deletedAt:null},select:{id:true}})).map(row=>row.id).sort()).toEqual(maeiBefore.map(row=>row.id).sort());
   // Purchase source reconciliation uses primary sheets, preserves repeated
   // invoice numbers, and never lets older files revert newer payment status.
   await tx.purchaseInvoice.createMany({data:[
    {userId,invoiceNumber:"13193",supplierName:"Zizawa",companyName:"Zizawa",amount:63783000,netAmount:61869510,status:"overdue",sourceFileName:"August Purchase Order And Invoice2026.xlsx",sourceSheet:"Purchase first week",importKey:"legacy-weekly"},
    {userId,invoiceNumber:"56008",supplierName:"Zizawa",companyName:"Zizawa",amount:63783000,netAmount:61869510,status:"overdue",sourceFileName:"August Purchase Order And Invoice2026.xlsx",sourceSheet:"Invoice",importKey:"legacy-main"},
   ]});
   const purchaseOptions={onlyKind:"invoice" as const,reconcilePurchases:true};
   const expectedPurchases=new Map();
   for(const month of ["June","July","August"]) {
    const file=`${month} Purchase Order And Invoice2026.xlsx`,buffer=readFileSync(`data-files/01-purchase/${file}`);
    for(const row of parseInvoiceSheet(readPharmacyWorkbook(buffer).find(sheet=>sheet.sheetName==="Invoice")!,userId))expectedPurchases.set(row.importKey,row);
   }
   for(const month of ["August","July","June"])await importPharmacyWorkbookWithHistory(userId,readFileSync(`data-files/01-purchase/${month} Purchase Order And Invoice2026.xlsx`),`${month} Purchase Order And Invoice2026.xlsx`,purchaseOptions);
   const purchaseRows=await tx.purchaseInvoice.findMany({where:{userId,deletedAt:null}});
   expect(purchaseRows).toHaveLength(expectedPurchases.size);
   for(const row of purchaseRows) {
    const expected=expectedPurchases.get(row.importKey)!;
    expect(expected).toBeDefined();expect(row.netAmount).toBeCloseTo(expected.netAmount,2);
    expect(row.status==="paid").toBe(expected.status==="paid");
    expect(row.sourceSheet).toBe("Invoice");
   }
   expect(purchaseRows.filter(row=>row.companyName==="Zizawa"&&row.amount===63783000)).toHaveLength(1);
   expect(purchaseRows.find(row=>row.companyName==="Alvor"&&row.amount===5254500)).toMatchObject({invoiceNumber:"Not supplied",netAmount:5254500});
   await tx.purchaseInvoice.updateMany({where:{userId,sourceFileName:"August Purchase Order And Invoice2026.xlsx"},data:{deletedAt:new Date(),deletedByUserId:userId}});
   const augustPurchase=readFileSync("data-files/01-purchase/August Purchase Order And Invoice2026.xlsx");
   await importPharmacyWorkbookWithHistory(userId,augustPurchase,"August Purchase Order And Invoice2026.xlsx",purchaseOptions);
   const afterRestore=await tx.purchaseInvoice.findMany({where:{userId,deletedAt:null}});
   expect(afterRestore.map(row=>row.id).sort()).toEqual(purchaseRows.map(row=>row.id).sort());
   const samePurchase=await importPharmacyWorkbookWithHistory(userId,augustPurchase,"August Purchase Order And Invoice2026.xlsx",purchaseOptions);
   expect(await tx.pharmacyImportChange.count({where:{batchId:samePurchase.batchId}})).toBe(0);
   const versionBook=(amounts:number[])=>{
    const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,XLSX.utils.json_to_sheet(amounts.map(amount=>({"Invoice Number":"VERSION-I","Company Name":"Version fixture","Invoice Date":46204,"Amount":amount,"Credit Term":14,"Status":"Paid"}))),"Invoice");return XLSX.write(book,{type:"buffer",bookType:"xlsx"}) as Buffer;
   };
   await importPharmacyWorkbookWithHistory(userId,versionBook([100,200]),"June Purchase Order And Invoice2026.xlsx",purchaseOptions);
   await importPharmacyWorkbookWithHistory(userId,versionBook([300]),"August Purchase Order And Invoice2026.xlsx",purchaseOptions);
   await importPharmacyWorkbookWithHistory(userId,versionBook([100,200]),"June Purchase Order And Invoice2026.xlsx",purchaseOptions);
   const versionRows=await tx.purchaseInvoice.findMany({where:{userId,companyName:"Version fixture",deletedAt:null}});
   expect(versionRows).toHaveLength(1);expect(versionRows[0].amount).toBe(300);
   throw rollback;
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:240000});
 }catch(error){if(error!==rollback)throw error;}finally{await client.$disconnect();await pool.end();}
},240000);
