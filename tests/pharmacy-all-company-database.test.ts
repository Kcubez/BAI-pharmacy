// @vitest-environment node
import {afterAll,beforeAll,expect,it,vi} from "vitest";
import {loadEnvConfig} from "@next/env";
import {Pool} from "pg";
import {NextRequest} from "next/server";
const mocks=vi.hoisted(()=>({raw:vi.fn(),typed:vi.fn()}));
vi.mock("@/lib/auth",()=>({auth:{api:{getSession:async()=>({user:{id:"fixture"}})}}}));
vi.mock("@/lib/prisma",()=>({prisma:{$queryRaw:mocks.raw,$queryRawTyped:mocks.typed}}));
vi.mock("@/lib/upstash",()=>({cached:async(_s:unknown,_u:unknown,_k:unknown,_t:unknown,work:()=>Promise<unknown>)=>({data:await work(),hit:false})}));
import {GET as ar} from "@/app/api/pharmacy/ar-aging/route";
import {GET as ap} from "@/app/api/pharmacy/payables/route";
import {GET as inventory} from "@/app/api/pharmacy/inventory/route";
import {GET as team} from "@/app/api/pharmacy/team/route";
let pool:Pool;
const owner={user_id:"fixture",deleted_at:null};
const fixtures={
  pharma_product:[{...owner,id:"z",item_code:"Z",item_name:"Z product",principal:"ZIFAM-ALARIS"},{...owner,id:"m",item_code:"M",item_name:"M product",principal:"Mega"},{...owner,id:"n",item_code:"N",item_name:"N product",principal:"Hetero"}],
  sales_line:[{...owner,id:"sz",channel:"MAEI",product_id:"z",item_code:"Z",item_name:"Z product",sale_date:"2026-08-10",sale_qty:10,amount:100,tsp_area:"Z area"},{...owner,id:"sm",channel:"MEGA",product_id:"m",item_code:"M",item_name:"M product",sale_date:"2026-08-10",sale_qty:20,amount:200,tsp_area:"M area"}],
  stock_snapshot:[{...owner,id:"z",year:2026,month:8,product_id:"z",item_code:"Z",item_name:"Z product",qty:3,unit_price:10,amount:30},{...owner,id:"m",year:2026,month:8,product_id:"m",item_code:"M",item_name:"M product",qty:4,unit_price:10,amount:40}],
  receivable:[...[["ZIFAM-GRACE",150],["Mega",250],["Hetero",100]].map(([company_name,net_amount],i)=>({...owner,id:`ar${i}`,company_name,net_amount,invoice_no:`ar${i}`,invoice_date:"2026-08-10",due_date:"2026-08-15",payment_status:"pending",salesperson:"Person"})),{...owner,id:"paid",company_name:"NOVA",net_amount:60,invoice_date:"2026-08-10",paid_date:"2026-08-20",payment_status:"paid",salesperson:"Person"},{...owner,user_id:"other",id:"foreign",company_name:"Zifam",net_amount:999,payment_status:"pending"},{...owner,id:"deleted",deleted_at:"2026-08-01",company_name:"Zifam",net_amount:888,payment_status:"pending"}],
  purchase_invoice:[...[["Zifam",30],["Mega",40],["NNMM",50]].map(([company_name,net_amount],i)=>({...owner,id:`ap${i}`,company_name,supplier_name:company_name,net_amount,status:"unpaid",invoice_number:`ap${i}`,invoice_date:"2026-08-10",due_date:"2026-08-15"}))],
  expiry_lot:[{...owner,id:"ez",item_code:"Z",item_name:"Z product",exp_date:"2026-09-10",balance:2},{...owner,id:"em",item_code:"M",item_name:"M product",exp_date:"2026-09-10",balance:3}],
  store_in_lot:[{...owner,id:"storez",item_name:"Z product",exp_date:"2026-09-10",qty_on_hand:1,batch_no:"Z1"},{...owner,id:"storem",item_name:"M product",supplier_name:"Mega",exp_date:"2026-09-10",qty_on_hand:1,batch_no:"M1"}],
};
beforeAll(()=>{
 if(process.env.CHECK_ALL_COMPANY_SQL!=="1")return;
 loadEnvConfig(process.cwd());pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});
 const run=async(q:{text?:string;sql:string;values:unknown[]})=>{
  const values=[...q.values];const ctes=Object.entries(fixtures).map(([table,rows])=>{values.push(JSON.stringify(rows));return `${table} AS (SELECT * FROM jsonb_populate_recordset(NULL::public.${table},$${values.length}::jsonb))`;});
  const result = await pool.query(`WITH ${ctes.join(',')}, result AS (${q.text??q.sql}) SELECT * FROM result`,values);
  return result.rows;
 };
 mocks.raw.mockImplementation(run);mocks.typed.mockImplementation(run);
});
afterAll(async()=>{if(pool)await pool.end();});
it.skipIf(process.env.CHECK_ALL_COMPANY_SQL!=="1")("filters every API and inventory tab with read-only PostgreSQL fixture data",async()=>{
 const request=(company:string,tab="reorder")=>new NextRequest(`http://localhost/api/pharmacy?period=month&year=2026&month=8&company=${company}&tab=${tab}`);
 for(const [company,arAmount,apAmount,stock] of [["zifam",150,30,30],["mega",250,40,40],["nnmm",100,50,0],["",500,120,70],["absent",0,0,0]] as const){
  const a=await(await ar(request(company))).json();expect(a.total.amount).toBe(arAmount);expect(a.priority.reduce((s:number,r:{amount:number})=>s+r.amount,0)).toBe(arAmount);
  const p=await(await ap(request(company))).json();expect(p.totals.outstanding).toBe(apAmount);expect(p.priority.reduce((s:number,r:{amount:number})=>s+r.amount,0)).toBe(apAmount);
  for(const tab of ["reorder","belowMin","stockout","overstock","slowMoving","expiring"]){const i=await(await inventory(request(company,tab))).json();expect(i.totals.value).toBe(stock);if(company==="zifam")expect(i[tab].every((r:{itemName:string})=>r.itemName==="Z product")).toBe(true);if(company==="mega")expect(i[tab].every((r:{itemName:string})=>r.itemName==="M product")).toBe(true);if(company==="absent")expect(i.total).toBe(0);if(tab==="expiring"&&company==="zifam"){expect(i.expiring).toHaveLength(2);expect(i.totals.expiring90).toBe(2);}}
 }
 const t=await(await team(request("zifam"))).json();expect(t.bySalesperson).toHaveLength(1);expect(t.bySalesperson[0]).toMatchObject({collected:60,outstanding:150});expect(t.byArea).toEqual([{area:"Z area",amount:100,lines:1}]);
},60000);
