import {auth} from "@/lib/auth";
import {prisma} from "@/lib/prisma";
import {Prisma} from "@/generated/prisma/client";
import {pharmacyCompanySchema} from "@/lib/pharmacy-company";
import {companyWhere} from "@/lib/pharmacy-company-sql";
import {normalizeCode} from "@/lib/text-normalize";
import {NextRequest,NextResponse} from "next/server";

export async function GET(req:NextRequest){
 const session=await auth.api.getSession({headers:req.headers});
 if(!session)return NextResponse.json({message:"Unauthorized"},{status:401});
 const code=normalizeCode(req.nextUrl.searchParams.get("itemCode"));
 const company=pharmacyCompanySchema.safeParse(req.nextUrl.searchParams.get("company")??"");
 if(!code||code==="0"||code.length>200||!company.success)return NextResponse.json({message:"Invalid product or company"},{status:400});
 const rows=await prisma.$queryRaw<Array<{poNumber:string;poDate:string|null;ordered:number|null;delivered:number|null;sourceStatus:string|null;deliverDate:string|null;arrivalDate:string|null;sourceFile:string|null;sourceSheet:string|null}>>(Prisma.sql`
 SELECT po_number AS "poNumber",to_char(po_date,'YYYY-MM-DD') AS "poDate",qty_ordered AS ordered,qty_delivered AS delivered,
   source_file_name AS "sourceFile",source_sheet AS "sourceSheet"
   ,source_status AS "sourceStatus",to_char(deliver_date,'YYYY-MM-DD') AS "deliverDate",to_char(arrival_date,'YYYY-MM-DD') AS "arrivalDate"
 FROM purchase_order o WHERE o.user_id=${session.user.id} AND o.deleted_at IS NULL
   AND (upper(regexp_replace(trim(o.item_code),'[[:space:]]','','g'))=${code}
     OR EXISTS (
       SELECT 1 FROM pharma_product p
       WHERE p.user_id=o.user_id AND p.deleted_at IS NULL AND p.item_code_normalized=${code}
         AND (p.id=o.product_id OR (
           o.item_code='0'
           AND NULLIF(trim(o.item_name),'') IS NOT NULL
           AND lower(trim(regexp_replace(o.item_name,'[[:space:]]+',' ','g')))
             =lower(trim(regexp_replace(p.item_name,'[[:space:]]+',' ','g')))
         ))
     ))
   ${companyWhere(Prisma.sql`COALESCE(NULLIF(trim(o.company_name),''),o.supplier_name)`,company.data)}
 ORDER BY po_date DESC NULLS LAST,o.id LIMIT 51`);
 return NextResponse.json({rows:rows.slice(0,50),hasMore:rows.length>50,
  note:"Status and delivery/arrival dates are shown as supplied, not an expected-arrival forecast. Blank delivered quantity means unknown, not zero. Historical references do not establish today's pending orders; confirm incoming quantity separately."},
  {headers:{"Cache-Control":"private, no-store"}});
}
