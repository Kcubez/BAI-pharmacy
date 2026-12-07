// @vitest-environment node
import {beforeEach,expect,it,vi} from "vitest";
import {NextRequest} from "next/server";
const mocks=vi.hoisted(()=>({session:vi.fn(),raw:vi.fn()}));
vi.mock("@/lib/auth",()=>({auth:{api:{getSession:mocks.session}}}));
vi.mock("@/lib/prisma",()=>({prisma:{$queryRaw:mocks.raw}}));
import {GET} from "@/app/api/pharmacy/order-planning/route";
const req=(query="itemCode=Z1&company=NOVA")=>new NextRequest(`http://localhost/api/pharmacy/order-planning?${query}`);
beforeEach(()=>{mocks.session.mockResolvedValue({user:{id:"owner"}});mocks.raw.mockResolvedValue([]);});
it("requires authentication",async()=>{mocks.session.mockResolvedValue(null);expect((await GET(req())).status).toBe(401);expect(mocks.raw).not.toHaveBeenCalled();});
it("rejects missing item codes and invalid companies",async()=>{expect((await GET(req("company=zifam"))).status).toBe(400);expect((await GET(req(`itemCode=Z1&company=${"x".repeat(201)}`))).status).toBe(400);expect(mocks.raw).not.toHaveBeenCalled();});
it("binds owner, normalized item code and canonical company, retaining unknown delivery quantities",async()=>{
 mocks.raw.mockResolvedValue([{poNumber:"P1",poDate:"2026-08-01",ordered:10,delivered:null,sourceFile:"PO.xlsx",sourceSheet:"August PO"}]);
 const data=await(await GET(req())).json();const q=mocks.raw.mock.calls[0][0];expect(q.values).toContain("owner");expect(q.values).toContain("Z1");expect(q.values).toContain("zifam");expect(q.text).toContain("o.deleted_at IS NULL");expect(data.rows[0].delivered).toBeNull();expect(data).not.toHaveProperty("pendingQty");
});
