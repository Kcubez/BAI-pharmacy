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
 if(!code||code.length>200||!company.success)return NextResponse.json({message:"Invalid product or company"},{status:400});
 const rows=await prisma.$queryRaw<Array<{poNumber:string;poDate:string|null;ordered:number|null;delivered:number|null;sourceFile:string|null;sourceSheet:string|null}>>(Prisma.sql`
 SELECT po_number AS "poNumber",to_char(po_date,'YYYY-MM-DD') AS "poDate",qty_ordered AS ordered,qty_delivered AS delivered,
   source_file_name AS "sourceFile",source_sheet AS "sourceSheet"
 FROM purchase_order o WHERE o.user_id=${session.user.id} AND o.deleted_at IS NULL
   AND (upper(regexp_replace(trim(o.item_code),'[[:space:]]','','g'))=${code}
     OR o.product_id IN (SELECT p.id FROM pharma_product p WHERE p.user_id=${session.user.id} AND p.deleted_at IS NULL AND upper(regexp_replace(trim(p.item_code),'[[:space:]]','','g'))=${code}))
   ${companyWhere(Prisma.sql`COALESCE(NULLIF(trim(o.company_name),''),o.supplier_name)`,company.data)}
 ORDER BY po_date DESC NULLS LAST,o.id LIMIT 51`);
 return NextResponse.json({rows:rows.slice(0,50),hasMore:rows.length>50,
  note:"Imported PO references are historical. Delivery status and arrival dates are not stored, so these quantities do not establish current pending orders. Confirm today's incoming quantity separately."},
  {headers:{"Cache-Control":"private, no-store"}});
}
