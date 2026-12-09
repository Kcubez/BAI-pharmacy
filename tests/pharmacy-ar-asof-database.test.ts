// @vitest-environment node
import {afterAll,beforeAll,expect,it,vi} from "vitest";
import {loadEnvConfig} from "@next/env";
import {Pool} from "pg";
const mocks=vi.hoisted(()=>({raw:vi.fn()}));
vi.mock("@/lib/prisma",()=>({prisma:{$queryRaw:mocks.raw}}));
import {parseArParams,readArReport} from "@/lib/pharmacy-ar";
import {pharmacyOpenArSummary} from "@/generated/prisma/sql";
let pool:Pool;
const base={user_id:"fixture",deleted_at:null,company_name:"Zifam",invoice_date:"2026-08-01",payment_status:"pending"};
const rows:Array<Record<string,unknown>>=[
 {...base,id:"old",net_amount:100,invoice_date:"2026-06-01",due_date:"2026-07-31"},
 {...base,id:"paid-later",net_amount:200,invoice_date:"2026-08-05",due_date:"2026-08-15",payment_status:"paid",paid_date:"2026-09-05"},
 {...base,id:"paid-on-date",net_amount:300,due_date:"2026-08-15",payment_status:"paid",paid_date:"2026-08-31"},
 {...base,id:"current",net_amount:400,due_date:"2026-09-01"},
 {...base,id:"term",net_amount:50,credit_terms:30},
 {...base,id:"due-today",net_amount:60,due_date:"2026-08-31"},
 {...base,id:"ninety",net_amount:70,invoice_date:"2026-05-01",due_date:"2026-06-01"},
 {...base,id:"future",net_amount:999,invoice_date:"2026-09-01",due_date:"2026-09-02"},
 {...base,id:"unknown-due",net_amount:80},
 {...base,id:"foreign",net_amount:999,user_id:"another"},
 {...base,id:"deleted",net_amount:888,deleted_at:"2026-08-15"},
 {...base,id:"partial",company_name:"Mega",payment_status:"partial",net_amount:150},
 {...base,id:"missing-invoice",company_name:"Hetero",invoice_date:null,net_amount:100},
 {...base,id:"return",company_name:"ABC",net_amount:100,return_amount:20},
 {...base,id:"missing-payment",company_name:"Hero",payment_status:"paid",paid_date:null,net_amount:500},
];
async function execute(q:{text?:string;sql:string;values:unknown[]|readonly unknown[]}){
 // Match Prisma adapter's UTC serialization when running the SQL through pg directly.
 const values=[...q.values.map(v=>v instanceof Date?v.toISOString():v),JSON.stringify(rows)];
 return (await pool.query(`WITH receivable AS (SELECT * FROM jsonb_populate_recordset(NULL::public.receivable,$${values.length}::jsonb)), result AS (${q.text??q.sql}) SELECT * FROM result`,values)).rows;
}
beforeAll(()=>{if(process.env.CHECK_AR_ASOF_SQL!=="1")return;loadEnvConfig(process.cwd());pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});mocks.raw.mockImplementation(execute);});
afterAll(async()=>{if(pool)await pool.end();});
const input=(extra="")=>parseArParams(new URLSearchParams(`period=overall&asOf=2026-08-31&company=zifam&${extra}`),new Date("2026-12-05T12:00:00Z"));
it.skipIf(process.env.CHECK_AR_ASOF_SQL!=="1")("reconstructs settlements, inclusive boundaries, aging and export order without database writes",async()=>{
 const d=await readArReport("fixture",input());
 expect(d.available).toBe(true);expect(d.total).toEqual({count:7,amount:960});expect(d.overdue).toEqual({count:3,amount:370});expect(d.current).toEqual({count:3,amount:510});expect(d.unaged).toEqual({count:1,amount:80});
 expect(d.priority.slice(0,3).map(r=>r.id)).toEqual(["ninety","old","paid-later"]);
 expect(d.priority.find(r=>r.id==="term")).toMatchObject({dueDate:"2026-08-31",overdueDays:0,bucket:"current"});
 expect(d.priority.map(r=>r.id)).not.toContain("paid-on-date");expect(d.priority.map(r=>r.id)).not.toContain("future");
 expect(d.buckets).toEqual([{bucket:"1-30",count:1,amount:200},{bucket:"31-60",count:1,amount:100},{bucket:"61-90",count:0,amount:0},{bucket:"90+",count:1,amount:70}]);
 const paged=await readArReport("fixture",input("sort=amount&page=2&limit=2"));expect(paged.priority.map(r=>r.id)).toEqual(["old","unknown-due"]);
 const exported=await readArReport("fixture",input("sort=amount&page=2&limit=2"),true);expect(exported.priority).toHaveLength(7);expect(exported.priority[0].id).toBe("current");
 const summary=await execute(pharmacyOpenArSummary(new Date("2026-09-01"),"fixture",["pending","overdue"],true,"zifam"));expect(summary[0]).toMatchObject({outstanding:960,overdue:370,unavailable:"0"});
 for(const company of ["mega","nnmm","hero","abc"]){const p=await readArReport("fixture",{...input(),company});expect(p.available).toBe(false);expect(p.total.amount).toBeNull();}
 const mixed=await readArReport("fixture",{...input(),company:""});
 expect(mixed.available).toBe(false);expect(mixed.total.amount).toBeNull();expect(mixed.verified.total).toEqual({amount:960,count:7});expect(mixed.totalReview).toBe(4);
 expect(mixed.review.map(row=>row.id).sort()).toEqual(["missing-invoice","missing-payment","partial","return"]);
 expect(mixed.review.find(row=>row.id==="return")?.reasons).toContain("missing_return_date");
 const reviewPage=await readArReport("fixture",{...input(),company:"",reviewPage:2,limit:2});expect(reviewPage.review).toHaveLength(2);
 const reviewSearch=await readArReport("fixture",{...input(),company:"",search:"ABC"});expect(reviewSearch.review.map(row=>row.id)).toEqual(["return"]);expect(reviewSearch.verified.total.amount).toBe(960);
 const monthly=await readArReport("fixture",{...input(),period:"month",from:"2026-08-01",to:"2026-09-01"});expect(monthly.total.amount).toBe(790);
 const missingMonthly=await readArReport("fixture",{...input(),company:"nnmm",period:"month",from:"2026-08-01",to:"2026-09-01"});expect(missingMonthly.available).toBe(false);
 const settled=await readArReport("fixture",{...input(),asOf:"2026-09-05"});expect(settled.priority.map(r=>r.id)).not.toContain("paid-later");
 const empty=await readArReport("fixture",{...input(),company:"absent"});expect(empty).toMatchObject({available:true,total:{count:0,amount:0}});
},60000);

it.skipIf(process.env.CHECK_AR_ASOF_SQL!=="1")("uses supplied return dates inclusively without subtracting returns twice",async()=>{
 const start=rows.length;
 rows.push(
  {...base,id:"dated",company_name:"Ashro",net_amount:80,amount:100,return_amount:20,return_date:"2026-08-12"},
  {...base,id:"gross-only",company_name:"Ashro",net_amount:null,amount:100,return_amount:20,return_date:"2026-08-12"},
  {...base,id:"full-return",company_name:"Ashro",net_amount:0,amount:100,return_amount:100,return_date:"2026-08-12",payment_status:"return"},
  {...base,id:"paid-after-return",company_name:"Ashro",net_amount:80,amount:100,return_amount:20,return_date:"2026-08-12",payment_status:"paid",paid_date:"2026-08-20"},
  {...base,id:"undated",company_name:"Ashro",net_amount:80,amount:100,return_amount:20},
 );
 try {
  for(const [asOf,amount,count]of [["2026-08-11",400,4],["2026-08-12",240,3],["2026-08-20",160,2]] as const){
   const data=await readArReport("fixture",{...input(),company:"ashro",asOf});
   expect(data.verified.total).toEqual({amount,count});expect(data.review.map(r=>r.id)).toEqual(["undated"]);
   const cutoff=new Date(`${asOf}T00:00:00Z`);cutoff.setUTCDate(cutoff.getUTCDate()+1);
   const summary=await execute(pharmacyOpenArSummary(cutoff,"fixture",["pending","overdue"],true,"ashro"));
   expect(summary[0].outstanding).toBe(amount);expect(Number(summary[0].invoices)).toBe(count);
  }
 }finally{rows.splice(start);}
},60000);

it.skipIf(process.env.CHECK_AR_LIVE!=="1")("checks the actual June 30 return exception read-only",async()=>{
 mocks.raw.mockImplementation(async(q:{text:string;values:unknown[]})=>(await pool.query(q.text,q.values)).rows);
 try {
  const data=await readArReport("f65gNBze08FouWrKvgjXMMuE4Zb4I5r8",parseArParams(new URLSearchParams("period=overall&asOf=2026-06-30"),new Date()));
  expect(data.available).toBe(false);expect(data.total.amount).toBeNull();expect(data.verified.total.amount).toBeGreaterThan(0);expect(data.priority.length).toBeGreaterThan(0);
  expect(data.review.find(row=>row.invoiceNo==="8952")).toMatchObject({amount:130500,returnAmount:46500,netAmount:84000,reasons:["missing_return_date"]});
  console.log(JSON.stringify({asOf:data.asOf,verified:data.verified.total,reviewCount:data.unavailableCount,invoice:data.review.find(row=>row.invoiceNo==="8952")}));
 } finally {mocks.raw.mockImplementation(execute);}
},60000);
