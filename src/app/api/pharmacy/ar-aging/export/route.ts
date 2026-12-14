import {auth} from "@/lib/auth";
import {parseArParams,readArReport} from "@/lib/pharmacy-ar";
import {companyLabel} from "@/lib/pharmacy-company";
import {arReviewReason} from "@/lib/pharmacy-ar-review";
import {NextRequest,NextResponse} from "next/server";
import * as XLSX from "xlsx";

export async function GET(req:NextRequest){
 const session=await auth.api.getSession({headers:req.headers});
 if(!session)return NextResponse.json({message:"Unauthorized"},{status:401});
 let input;
 try{input=parseArParams(req.nextUrl.searchParams);}catch(error){return NextResponse.json({message:(error as Error).message},{status:400});}
 const data=await readArReport(session.user.id,input,true);
 const review=data.review??[],priority=data.priority??[];
 if(priority.length+review.length>50000)return NextResponse.json({message:"More than 50,000 invoices. Narrow the company or invoice-period filter before exporting."},{status:413});
 const partial=!data.available;
 const status=partial?"Partial — verified invoices only; full AR total unavailable":"Complete";
 const rows=priority.map(r=>({"Report status":status,"As of Date":input.asOf,"Company":companyLabel(r.companyName??"unknown"),"Source Company":r.companyName??"",
  "Customer":r.customerName??"","Invoice":r.invoiceNo,"Invoice Date":r.invoiceDate??"","Region":r.region??"","Credit Term (days)":r.creditTerms??"",
  "Due Date":r.dueDate??"","Verified outstanding (MMK)":r.amount,"Overdue Days":r.overdueDays??"","Aging":r.bucket,"Payment Status":r.paymentStatus??"","Source file":r.sourceFileName??"","Source sheet":r.sourceSheet??"","Return Date":r.returnDate??"","Supplied sale type":r.saleType??""}));
 const reviewRows=review.map(r=>({"Report status":status,"As of Date":input.asOf,"Company":companyLabel(r.companyName??"unknown"),"Customer":r.customerName??"","Invoice":r.invoiceNo,
  "Invoice Date":r.invoiceDate??"","Paid Date":r.paidDate??"","Imported original (not historical balance)":r.amount??"","Imported return (not historical balance)":r.returnAmount??"","Imported net (not historical balance)":r.netAmount??"",
  "Excluded from verified subtotal":"Yes","Reason":r.reasons.map(arReviewReason).join("; "),"Source file":r.sourceFileName??"","Source sheet":r.sourceSheet??""}));
 const verified=data.verified?.total??data.total;
 const summary=[
  {Field:"Report status",Value:status},{Field:"As of Date",Value:input.asOf},{Field:"Company",Value:companyLabel(input.company)},
  {Field:"Invoice-date filter",Value:input.period==="overall"?"Overall":`${input.from} through ${input.to} (exclusive end)`},
  ...(data.snapshot ? [{Field:"Monthly snapshot",Value:`${data.snapshot.sourceFile} · ${data.snapshot.sheetName}`}] : []),
  {Field:"Search",Value:input.search||"None"},
  {Field:"Full AR total",Value:partial?"Unavailable — unresolved invoices excluded":data.total.amount??"Unavailable"},
  {Field:"Verified subtotal (entire company/date scope; search does not change it)",Value:verified.amount??0},
  {Field:"Verified invoices in scope",Value:verified.count??0},
  {Field:"Unresolved invoices in scope",Value:data.unavailableCount??0},
  {Field:"Exported verified amount (matching search)",Value:priority.reduce((sum,row)=>sum+row.amount,0)},
  {Field:"Exported verified records",Value:priority.length},{Field:"Exported review records",Value:review.length},
  {Field:"Review amounts",Value:"Imported references only. Do not add these to the verified subtotal to infer a historical total."},
 ];
 const workbook=XLSX.utils.book_new();
 const append=(name:string,values:object[],header?:string[])=>{const sheet=XLSX.utils.json_to_sheet(values,{header});if(sheet["!ref"])sheet["!autofilter"]={ref:sheet["!ref"]};sheet["!cols"]=(header??Object.keys(values[0]??{})).map(()=>({wch:26}));XLSX.utils.book_append_sheet(workbook,sheet,name);};
 append("Report Summary",summary);
 append("Collection Priority",rows,["Report status","As of Date","Company","Source Company","Customer","Invoice","Invoice Date","Region","Credit Term (days)","Due Date","Verified outstanding (MMK)","Overdue Days","Aging","Payment Status","Source file","Source sheet","Return Date","Supplied sale type"]);
 append("Needs review",reviewRows,["Report status","As of Date","Company","Customer","Invoice","Invoice Date","Paid Date","Imported original (not historical balance)","Imported return (not historical balance)","Imported net (not historical balance)","Excluded from verified subtotal","Reason","Source file","Source sheet"]);
 const bytes=XLSX.write(workbook,{type:"buffer",bookType:"xlsx"});
 return new NextResponse(bytes,{headers:{"Content-Type":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet","Content-Disposition":`attachment; filename="ar-collection-priority-${input.asOf}.xlsx"`,"Cache-Control":"private, no-store"}});
}
