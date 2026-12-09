import { auth } from "@/lib/auth";
import { cached } from "@/lib/upstash";
import { parseArParams, readArReport } from "@/lib/pharmacy-ar";
import { NextRequest, NextResponse } from "next/server";

export async function GET(req:NextRequest) {
 const session=await auth.api.getSession({headers:req.headers});
 if(!session)return NextResponse.json({message:"Unauthorized"},{status:401});
 let input;
 try{input=parseArParams(req.nextUrl.searchParams);}catch(error){return NextResponse.json({message:(error as Error).message},{status:400});}
 const {data,hit}=await cached("pharmacy",session.user.id,`ar-asof-v4:${JSON.stringify(input)}`,60,()=>readArReport(session.user.id,input));
 return NextResponse.json(data,{headers:{"X-Cache":hit?"HIT":"MISS"}});
}
