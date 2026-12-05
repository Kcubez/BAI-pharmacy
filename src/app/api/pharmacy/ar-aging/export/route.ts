import {auth} from "@/lib/auth";
import {parseArParams,readArReport} from "@/lib/pharmacy-ar";
import {companyLabel} from "@/lib/pharmacy-company";
import {NextRequest,NextResponse} from "next/server";
import * as XLSX from "xlsx";

export async function GET(req:NextRequest){
 const session=await auth.api.getSession({headers:req.headers});
 if(!session)return NextResponse.json({message:"Unauthorized"},{status:401});
 let input;
 try{input=parseArParams(req.nextUrl.searchParams);}catch(error){return NextResponse.json({message:(error as Error).message},{status:400});}
 const data=await readArReport(session.user.id,input,true);
 if(!data.available)return NextResponse.json({message:data.reason},{status:409});
 if(data.priority.length>50000)return NextResponse.json({message:"More than 50,000 invoices. Narrow the company or invoice-period filter before exporting."},{status:413});
 const rows=data.priority.map(r=>({"As of Date":input.asOf,"Company":companyLabel(r.companyName??"unknown"),"Source Company":r.companyName??"",
  "Customer":r.customerName??"","Invoice":r.invoiceNo,"Invoice Date":r.invoiceDate??"","Region":r.region??"","Credit Term (days)":r.creditTerms??"",
  "Due Date":r.dueDate??"","Outstanding (MMK)":r.amount,"Overdue Days":r.overdueDays??"","Aging":r.bucket,"Payment Status":r.paymentStatus??""}));
 const workbook=XLSX.utils.book_new();const sheet=XLSX.utils.json_to_sheet(rows,{header:["As of Date","Company","Source Company","Customer","Invoice","Invoice Date","Region","Credit Term (days)","Due Date","Outstanding (MMK)","Overdue Days","Aging","Payment Status"]});
 sheet["!cols"]=[{wch:14},{wch:22},{wch:22},{wch:32},{wch:22},{wch:14},{wch:20},{wch:20},{wch:14},{wch:22},{wch:15},{wch:14},{wch:18}];
 if(sheet["!ref"])sheet["!autofilter"]={ref:sheet["!ref"]};
 XLSX.utils.book_append_sheet(workbook,sheet,"Collection Priority");
 const bytes=XLSX.write(workbook,{type:"buffer",bookType:"xlsx"});
 return new NextResponse(bytes,{headers:{"Content-Type":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet","Content-Disposition":`attachment; filename="ar-collection-priority-${input.asOf}.xlsx"`,"Cache-Control":"private, no-store"}});
}
