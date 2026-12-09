// @vitest-environment node
import {expect,it,vi} from "vitest";
import {loadEnvConfig} from "@next/env";
import {Pool} from "pg";
vi.mock("@/lib/prisma",()=>({prisma:{}}));
import {kpiSourcesQuery,parseKpiSourceParams} from "@/lib/pharmacy-kpi-sources";
import {pharmacyOverviewTotals,pharmacyOpenArSummary,pharmacyOpenApSummary} from "@/generated/prisma/sql";
import {OPEN_AR_STATUSES,OPEN_AP_STATUSES} from "@/lib/constants";
import {kpiSourceMetrics} from "@/lib/pharmacy-kpi-source-types";

// All fixtures shadow real tables through CTEs. This test is read-only.
it.skipIf(process.env.CHECK_KPI_SOURCES!=="1")("reconciles every source metric with CEO SQL across companies, old debt and snapshot periods",async()=>{
 loadEnvConfig(process.cwd());const pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});
 const owner={user_id:"fixture",deleted_at:null};
 const fixtures={
  pharma_product:[{...owner,id:"Z",item_code:"Z",principal:"ZIFAM-ALARIS"},{...owner,id:"M",item_code:"M",principal:"Mega"}],
  sales_line:[{...owner,id:"z1",channel:"MAEI",sale_date:"2026-08-01",amount:100,item_code:"Z",source_file_name:"sales.xlsx",source_sheet:"August"},{...owner,id:"z2",channel:"MAEI",sale_date:"2026-08-31",amount:50,item_code:"Z",source_file_name:null,source_sheet:null},{...owner,id:"m",channel:"MEGA",sale_date:"2026-08-15",amount:200,item_code:"M",source_file_name:"mega.xlsx",source_sheet:"Sales"},{...owner,id:"before",channel:"MAEI",sale_date:"2026-07-31",amount:999},{...owner,id:"after",channel:"MAEI",sale_date:"2026-09-01",amount:888},{...owner,id:"deleted",channel:"MAEI",sale_date:"2026-08-10",amount:777,deleted_at:"2026-08-20"},{...owner,id:"foreign",user_id:"foreign",channel:"MAEI",sale_date:"2026-08-10",amount:666}],
  receivable:[
   {...owner,id:"old",company_name:"Zifam",invoice_no:"OLD",invoice_date:"2026-07-10",due_date:"2026-07-20",net_amount:100,payment_status:"pending",source_file_name:"old-debts.xlsx",source_sheet:"July"},
   {...owner,id:"later",company_name:"NOVA",invoice_no:"LATER",invoice_date:"2026-08-10",net_amount:50,payment_status:"paid",paid_date:"2026-09-05",source_file_name:"ar.xlsx",source_sheet:"August"},
   {...owner,id:"paid",company_name:"Zifam",invoice_date:"2026-07-10",net_amount:30,payment_status:"paid",paid_date:"2026-08-01",source_file_name:"collection.xlsx",source_sheet:"Paid"},
   {...owner,id:"mega",company_name:"Mega",invoice_date:"2026-08-05",net_amount:20,payment_status:"paid",paid_date:"2026-08-31",source_file_name:"collection.xlsx",source_sheet:"Paid"},
   {...owner,id:"partial",company_name:"Mega",invoice_date:"2026-08-05",net_amount:40,payment_status:"partial",paid_date:"2026-08-10",source_file_name:"ar.xlsx",source_sheet:"August"},
  ],
  purchase_invoice:[{...owner,id:"unpaid",company_name:"Zifam",invoice_number:"P1",invoice_date:"2026-08-02",net_amount:80,status:"unpaid",source_file_name:"invoices.xlsx",source_sheet:"August"},{...owner,id:"paid",company_name:"NOVA",invoice_date:"2026-08-03",net_amount:30,status:"paid",source_file_name:"paid-purchases.xlsx",source_sheet:"August"},{...owner,id:"mega",company_name:"Mega",invoice_date:"2026-08-05",net_amount:60,status:"partial",source_file_name:"invoices.xlsx",source_sheet:"August"},{...owner,id:"old",company_name:"Zifam",invoice_date:"2026-07-10",net_amount:10,status:"unpaid",source_file_name:"old-invoices.xlsx"}],
  stock_snapshot:[{...owner,id:"augz",year:2026,month:8,item_code:"Z",amount:200,source_file_name:"stock.xlsx"},{...owner,id:"augm",year:2026,month:8,item_code:"M",amount:300,source_file_name:"stock.xlsx"},{...owner,id:"july",year:2026,month:7,item_code:"Z",amount:150,source_file_name:"old-stock.xlsx"},{...owner,id:"sep",year:2026,month:9,item_code:"Z",amount:999,source_file_name:"future-stock.xlsx"},{...owner,id:"foreign",year:2026,month:12,item_code:"Z",amount:666,user_id:"foreign"}],
  expiry_lot:[],
 };
 async function run(query:{text?:string;sql:string;values:readonly unknown[]}){
  const values=query.values.map(v=>v instanceof Date?v.toISOString():v);const ctes=Object.entries(fixtures).map(([name,rows])=>{values.push(JSON.stringify(rows));return `${name} AS (SELECT * FROM jsonb_populate_recordset(NULL::public.${name},$${values.length}::jsonb))`;});
  const sql=query.text??query.sql;return (await pool.query(`WITH ${ctes.join(",")}, source_result AS (${sql}) SELECT * FROM source_result`,values)).rows;
 }
 try{
  await pool.query("SET TIME ZONE 'UTC'");
  const start=new Date("2026-08-01Z"),end=new Date("2026-09-01Z"),asOf=new Date("2026-08-31T23:59:59Z"),reportAt=new Date("2026-09-07T12:00:00Z");
  for(const company of ["zifam","mega",""]){
   const [totals]=await run(pharmacyOverviewTotals("fixture",start,end,asOf,new Date("2026-12-01Z"),company));
   const [ap]=await run(pharmacyOpenApSummary(reportAt,"fixture",OPEN_AP_STATUSES,start,end,false,company));
   const ar=await run(pharmacyOpenArSummary(end,"fixture",OPEN_AR_STATUSES,true,company));
   const arAvailable=!ar.some(r=>Number(r.unavailable)>0);
   const expected={sales:totals.sales,collection:totals.collected,purchases:totals.purchased,stock:totals.stockValue,ap:ap.outstanding,ar:arAvailable?ar.reduce((s,r)=>s+Number(r.outstanding),0):null,comparison:totals.collected-totals.purchased};
   for(const metric of kpiSourceMetrics){
    const params=parseKpiSourceParams(new URLSearchParams({metric,company,period:"month",year:"2026",month:"8",reportAt:reportAt.toISOString()}),new Date("2026-12-07"));
    const [source]=await run(kpiSourcesQuery("fixture",params));expect(source.amount,`${company}/${metric}`).toBe(expected[metric]);
    expect(source.rows.reduce((s:number,r:{records:number})=>s+r.records,0)).toBe(source.totalRecords);
    if(source.amount!=null)expect(source.rows.reduce((s:number,r:{amount:number})=>s+r.amount,0)).toBe(source.amount);
    if(metric==="stock")expect(source.rows.every((r:{fileName:string})=>r.fileName==="stock.xlsx")).toBe(true);
    if(metric==="ar"&&!arAvailable)expect(source.rows.every((r:{amount:unknown})=>r.amount===null)).toBe(true);
   }
  }
  const params=parseKpiSourceParams(new URLSearchParams("metric=sales&company=NOVA&period=month&year=2026&month=8&reportAt=2026-09-07T12:00:00.000Z&page=2&limit=1"),new Date("2026-12-07"));
  const [page]=await run(kpiSourcesQuery("fixture",params));expect(page).toMatchObject({totalSources:2,totalRecords:2,amount:150});expect(page.rows).toHaveLength(1);expect(page.rows[0].fileName).toBeNull();
  const [oldDebt]=await run(kpiSourcesQuery("fixture",{...params,metric:"ar",page:1,limit:25}));expect(oldDebt.amount).toBe(150);expect(oldDebt.rows.some((r:{fileName:string})=>r.fileName==="old-debts.xlsx")).toBe(true);
  const [noSources]=await run(kpiSourcesQuery("fixture",{...params,company:"absent",page:1}));expect(noSources).toMatchObject({totalSources:0,totalRecords:0,amount:0,rows:[]});
 }finally{await pool.end();}
},60000);
