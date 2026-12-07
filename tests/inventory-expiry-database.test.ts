// @vitest-environment node
import {expect,it} from "vitest";
import {loadEnvConfig} from "@next/env";
import {Pool} from "pg";
import {inventoryQueries} from "@/lib/inventory-query";

// CTEs shadow application tables. No application records are written.
it.skipIf(process.env.CHECK_INVENTORY_EXPIRY!=="1")("keeps expiry boundaries, provenance, scope and pagination consistent with summary",async()=>{
  loadEnvConfig(process.cwd());
  const pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});
  const owner={user_id:"fixture",deleted_at:null};
  const asOf=new Date("2026-10-01T12:00:00Z");
  const date=(days:number)=>new Date(Date.UTC(2026,9,1+days)).toISOString().slice(0,10);
  const fixtures={
    pharma_product:[{...owner,id:"p",item_code:"P",item_name:"Product",principal:"Mega",min_qty:20}],
    stock_snapshot:[{...owner,id:"s",item_code:"P",item_name:"Product",qty:10,amount:100,year:2026,month:9,source_file_name:"stock.xlsx"}],
    sales_line:[],
    expiry_lot:[...[-1,0,90,91,180,181].map(n=>({...owner,id:`e${n}`,item_code:"P",item_name:"Product",exp_date:date(n),balance:5,source_file_name:"expiry.xlsx"})),{...owner,id:"foreign",user_id:"foreign",item_code:"P",exp_date:date(0),balance:500},{...owner,id:"deleted",deleted_at:date(-1),item_code:"P",exp_date:date(0),balance:500}],
    store_in_lot:[{...owner,id:"store",item_name:"Product",exp_date:date(91),qty_on_hand:2,batch_no:"B",supplier_name:"Mega",source_file_name:"batches.xlsx"}],
  };
  async function run(query:{text?:string;sql:string;values:readonly unknown[]}){
    const values=[...query.values];
    const ctes=Object.entries(fixtures).map(([name,rows])=>{values.push(JSON.stringify(rows));return `${name} AS (SELECT * FROM jsonb_populate_recordset(NULL::public.${name},$${values.length}::jsonb))`;});
    const sql=(query.text??query.sql).replace(/^WITH /,"");
    return (await pool.query(`WITH ${ctes.join(",")}, ${sql}`,values)).rows[0];
  }
  const input={userId:"fixture",company:"mega",asOf,since:new Date("2026-07-01"),until:asOf,page:1,limit:10,search:"",sort:"cover" as const,tab:"expiring" as const};
  try{
    // Use UTC so fixture dates are evaluated exactly as reporting dates.
    await pool.query("SET TIME ZONE 'UTC'");
    for(const [expiryBucket,days] of [["all",[-1,0,90,91,91,180]],["expired",[-1]],["90d",[0,90]],["180d",[91,91,180]]] as const){
      const result=await run(inventoryQueries({...input,expiryBucket}).selected);
      expect(result.total).toBe(days.length);
      expect(result.rows.map((r:{daysToExpiry:number})=>r.daysToExpiry)).toEqual(days);
      expect(result.rows.every((r:{sourceFileName:string})=>["expiry.xlsx","batches.xlsx"].includes(r.sourceFileName))).toBe(true);
      expect(new Set(result.rows.map((r:{id:string})=>r.id)).size).toBe(days.length);
    }
    const summary=await run(inventoryQueries(input).summary);
    expect(summary).toMatchObject({expired:1,expiring90:2,expiring180:3,slow:1});
    const slow=await run(inventoryQueries({...input,tab:"slowMoving"}).selected);
    expect(slow.rows[0]).toMatchObject({itemCode:"P",flag:"low",slowMoving:true,sourceFileName:"stock.xlsx"});
    const page=await run(inventoryQueries({...input,expiryBucket:"180d",page:2,limit:1}).selected);
    expect(page.total).toBe(3);expect(page.rows).toHaveLength(1);
    const empty=await run(inventoryQueries({...input,company:"zifam"}).selected);
    expect(empty).toEqual({total:0,rows:[]});
    const searched=await run(inventoryQueries({...input,expiryBucket:"180d",search:"B"}).selected);
    expect(searched.total).toBe(1);expect(searched.rows[0].batchNo).toBe("B");
  }finally{await pool.end();}
},60000);
