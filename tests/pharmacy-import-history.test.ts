// @vitest-environment node
import {beforeEach,expect,it,vi} from "vitest";
import {NextRequest} from "next/server";
import {importHistorySchema,importValue,importFieldLabel} from "@/lib/pharmacy-import-history";
const mocks=vi.hoisted(()=>({session:vi.fn(),first:vi.fn(),batches:vi.fn(),batchCount:vi.fn(),changes:vi.fn(),changeCount:vi.fn()}));
vi.mock("@/lib/auth",()=>({auth:{api:{getSession:mocks.session}}}));
vi.mock("@/lib/prisma",()=>({prisma:{pharmacyImportBatch:{findFirst:mocks.first,findMany:mocks.batches,count:mocks.batchCount},pharmacyImportChange:{findMany:mocks.changes,count:mocks.changeCount}}}));
import {GET} from "@/app/api/pharmacy/import/history/route";
beforeEach(()=>{vi.clearAllMocks();mocks.session.mockResolvedValue({user:{id:"owner"}});mocks.batches.mockResolvedValue([]);mocks.batchCount.mockResolvedValue(0);mocks.changes.mockResolvedValue([]);mocks.changeCount.mockResolvedValue(0);mocks.first.mockResolvedValue(null);});
const request=(query="")=>new NextRequest(`http://localhost/api/pharmacy/import/history?${query}`);
it("does not read history without authentication",async()=>{mocks.session.mockResolvedValue(null);expect((await GET(request())).status).toBe(401);expect(mocks.batches).not.toHaveBeenCalled();});
it.each(["page=0","limit=101","kind=unsafe","q="+"x".repeat(201)])("validates history query %s",async query=>{expect((await GET(request(query))).status).toBe(400);expect(mocks.batches).not.toHaveBeenCalled();});
it("scopes filename search and pagination to the current owner",async()=>{expect((await GET(request("page=2&limit=25&q=August"))).status).toBe(200);expect(mocks.batches).toHaveBeenCalledWith(expect.objectContaining({where:{userId:"owner",fileName:{contains:"August",mode:"insensitive"}},skip:25,take:25}));expect(mocks.batchCount).toHaveBeenCalledWith({where:{userId:"owner",fileName:{contains:"August",mode:"insensitive"}}});});
it("returns 404 for another user's batch without loading its changes",async()=>{expect((await GET(request("batchId=foreign"))).status).toBe(404);expect(mocks.first).toHaveBeenCalledWith({where:{id:"foreign",userId:"owner"}});expect(mocks.changes).not.toHaveBeenCalled();});
it("scopes before/after snapshots and filtered count to the owner",async()=>{mocks.first.mockResolvedValue({id:"batch",userId:"owner"});const body=await(await GET(request("batchId=batch&kind=updated&page=2&limit=10"))).json();expect(body).toMatchObject({total:0,page:2,limit:10,changes:[]});expect(mocks.changes).toHaveBeenCalledWith(expect.objectContaining({where:{batchId:"batch",batch:{userId:"owner"},kind:"updated"},skip:10,take:10}));expect(mocks.changeCount).toHaveBeenCalledWith({where:{batchId:"batch",batch:{userId:"owner"},kind:"updated"}});});
it("preserves zero, null, Unicode and negative values for comparison",()=>{expect(importValue(0)).toBe("0");expect(importValue(null)).toBe("—");expect(importValue(-1200.5)).toBe("-1,200.5");expect(importValue("ဆေးဆိုင်")).toBe("ဆေးဆိုင်");expect(importFieldLabel("net_amount")).toBe("Net amount");expect(importHistorySchema.parse({}).limit).toBe(10);});
