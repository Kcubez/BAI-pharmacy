// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks=vi.hoisted(()=>({session:vi.fn(),raw:vi.fn(),typed:vi.fn(),cached:vi.fn()}));
vi.mock("@/lib/auth",()=>({auth:{api:{getSession:mocks.session}}}));
vi.mock("@/lib/prisma",()=>({prisma:{$queryRaw:mocks.raw,$queryRawTyped:mocks.typed,purchasePayableSnapshot:{findFirst:async()=>null}}}));
vi.mock("@/lib/upstash",()=>({cached:mocks.cached}));
import {GET as ar} from "@/app/api/pharmacy/ar-aging/route";
import {GET as ap} from "@/app/api/pharmacy/payables/route";
import {GET as inventory} from "@/app/api/pharmacy/inventory/route";
import {GET as team} from "@/app/api/pharmacy/team/route";
const req=(company="NOVA")=>new NextRequest(`http://localhost/api/pharmacy?period=overall&company=${encodeURIComponent(company)}`);
beforeEach(()=>{
  mocks.session.mockResolvedValue({user:{id:"owner"}});
  mocks.raw.mockResolvedValue([]);
  mocks.typed.mockResolvedValue([]);
  mocks.cached.mockImplementation(async (_scope,_owner,_key,_ttl,work)=>({data:await work(),hit:false}));
});
it.each([ar,ap,inventory,team])("rejects invalid company filters before database access",async handler=>{
  expect((await handler(req("x".repeat(201)))).status).toBe(400);
  expect(mocks.raw).not.toHaveBeenCalled();expect(mocks.typed).not.toHaveBeenCalled();
});
it.each([ar,ap,inventory,team])("requires a session before reading filtered data",async handler=>{
  mocks.session.mockResolvedValue(null);
  expect((await handler(req())).status).toBe(401);
  expect(mocks.raw).not.toHaveBeenCalled();expect(mocks.typed).not.toHaveBeenCalled();
});
it.each([ar,ap])("scopes every summary, count and priority query to the same canonical company",async handler=>{
  expect((await handler(req())).status).toBe(200);
  expect(mocks.raw).toHaveBeenCalledTimes(handler===ar?5:3);
  for(const [query] of mocks.raw.mock.calls){expect(query.values).toContain("zifam");expect(query.values).toContain("owner");expect(query.text).toContain("jsonb");}
  const keys=mocks.cached.mock.calls.map(c=>c[2]);
  await handler(req("Mega"));
  const changed=mocks.cached.mock.calls.slice(keys.length).map(c=>c[2]);
  expect(changed.every(key=>!keys.includes(key))).toBe(true);
});
it("scopes all three team aggregations",async()=>{
  expect((await team(req())).status).toBe(200);
  expect(mocks.typed).toHaveBeenCalledTimes(3);
  for(const [query] of mocks.typed.mock.calls){expect(query.values.at(-1)).toBe("zifam");expect(query.values).toContain("owner");}
});
it("keeps untrusted company text in bound parameters",async()=>{
  const value="x' OR 1=1 --";
  await ar(req(value));
  for(const [query] of mocks.raw.mock.calls){expect(query.text).not.toContain(value);expect(query.values).toContain(value.toLowerCase());}
});
