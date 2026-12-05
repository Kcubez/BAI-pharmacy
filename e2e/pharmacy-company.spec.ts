import { test, expect } from "@playwright/test";
const kpi = { current: 0, target: null, expected: null, status: "Not Set", tone: "slate", progress: 0 };
test.beforeEach(async ({ page, context, baseURL }) => {
  const host = new URL(baseURL!).hostname;
  await context.addCookies([{ name: "better-auth.session_token", value: "company-ui-test", domain: host, path: "/" }]);
  await page.route("**/api/auth/get-session**", r => r.fulfill({ headers: {"Access-Control-Allow-Origin":new URL(baseURL!).origin,"Access-Control-Allow-Credentials":"true","Access-Control-Allow-Headers":r.request().headers()["access-control-request-headers"]??"content-type"}, json: { user: { id: "company-ui", name: "Test", email: "test@example.com", role: "user" }, session: { id: "test", expiresAt: "2099-01-01T00:00:00.000Z" } } }));
  await page.route("**/api/pharmacy/companies", r => r.fulfill({ json: { companies: [{ value: "zifam", label: "Zifam" }, { value: "other", label: "Other" }, { value: "unknown", label: "Unknown" }] } }));
  await page.route("**/api/pharmacy/recommendations?**", r => r.fulfill({ json: { recommendations: [], source: "heuristic" } }));
  await page.route("**/api/pharmacy/overview?**", r => {
    const company = new URL(r.request().url()).searchParams.get("company") || "";
    const amount = company === "zifam" ? 175 : company === "other" ? 200 : 1670459799;
    return r.fulfill({ json: {
      company, hasData: true, period: "month", anchor: { period: "month", year: 2026, month: 8, label: "2026-08" }, ratio: 1,
      targets: { sales: null, collection: null, expense: null, arLimit: null, apLimit: null },
      sales: { total: amount, lines: 3, target: null, kpi }, collection: { total: amount, invoices: 2, target: null, kpi }, purchases: { total: 70, invoices: 1, target: null, kpi },
      ar: { available: true, asOf: "2026-08-31", outstanding: amount, overdue: 0, openCount: 1, limit: null, kpi },
      ap: { available: true, asOf: "2026-08-31", outstanding: 70, overdue: 0, openCount: 1, limit: null, kpi },
      stock: { value: amount, skus: 1, period: "2026-08", asOf: "2026-08-31" }, cash: { net: amount - 70 },
      alerts: [], companyHealth: [{ company: company === "zifam" ? "Zifam" : "Other", sales: amount, prevSales: 100, momPct: 75, arOverdue: 0 }], collectionByBank: [], cashflow: [], salesTrend: [{ month: "2026-08", amount }],
    } });
  });
  await page.route("**/api/pharmacy/sales-analysis?**", r => {
    const company = new URL(r.request().url()).searchParams.get("company") || "";
    const selected = company === "zifam";
    const amount = selected ? 175 : 405;
    return r.fulfill({ json: { totals: { amount, qty: 17, lines: 3 }, byCompany: [{ key: selected ? "Zifam" : "Other", amount, qty: 17 }], byProduct: [{ key: "P1", name: selected ? "Zifam product" : "All products", amount, qty: 17, foc: 0, ret: 0 }], byCustomer: [{ key: selected ? "Zifam customer" : "All customers", amount }], byChannel: [{ key: "MAEI", amount }], trend: [{ month: "2026-08", amount }] } });
  });
});
test("shares company scope between Overview and Sales and preserves it when dates change", async ({ page }) => {
  await page.goto("/pharmacy?period=month&year=2026&month=8");
  await expect(page.getByRole("heading", { name: "CEO Overview" })).toBeVisible();
  await page.getByRole("combobox", { name: "Company", exact: true }).click();
  const scoped = page.waitForRequest(r => r.url().includes("/api/pharmacy/overview?") && new URL(r.url()).searchParams.get("company") === "zifam");
  await page.getByRole("option", { name: "Zifam", exact: true }).click();
  await scoped;
  await expect(page).toHaveURL(/company=zifam/);
  await expect(page.getByRole("button", { name: "Set Targets" })).toHaveCount(0);
  await expect(page.getByText(/Company targets and limits are not configured/)).toBeVisible();
  await page.goto("/pharmacy/sales?period=month&year=2026&month=8");
  await expect(page.getByRole("combobox", { name: "Company", exact: true })).toContainText("Zifam");
  await expect(page.getByText("Zifam product", { exact: true })).toBeVisible();
  await expect(page.getByText("Zifam customer", { exact: true })).toBeVisible();
  await page.getByRole("button", {name:"Reporting dates",exact:true}).click();
  await page.getByLabel("Start date",{exact:true}).fill("2026-07-01");
  await page.getByLabel("End date",{exact:true}).fill("2026-07-31");
  const next = page.waitForRequest(r => r.url().includes("/api/pharmacy/sales-analysis?") && new URL(r.url()).searchParams.get("month") === "7");
  await page.getByRole("button", {name:"Apply",exact:true}).click();
  expect(new URL((await next).url()).searchParams.get("company")).toBe("zifam");
  await page.getByRole("combobox", { name: "Company", exact: true }).click();
  await page.getByRole("option", { name: "All Companies", exact: true }).click();
  await expect(page.getByText("All products", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Company", exact: true })).toContainText("All Companies");
});
test("company controls fit mobile light/dark pages and accept a direct division URL", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ["/pharmacy", "/pharmacy/sales"]) {
    await page.goto(`${path}?period=month&year=2026&month=8&company=NOVA`);
    await expect(page.getByRole("combobox", { name: "Company", exact: true })).toContainText("Zifam");
    for (const dark of [false, true]) {
      await page.evaluate(dark => document.documentElement.classList.toggle("dark", dark), dark);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
  }
});

test("overview filters stay on one desktop row for all companies and a single company", async ({page}) => {
  await page.setViewportSize({width:1440,height:1000});
  for (const company of ["", "zifam"]) {
    await page.goto(`/pharmacy?period=month&year=2026&month=8&company=${company}`);
    const toolbar = page.getByLabel("Overview filters", {exact:true});
    await expect(toolbar.getByRole("combobox", {name:"Company",exact:true})).toBeVisible();
    const boxes = await toolbar.locator('[role="combobox"],button[aria-label="Reporting dates"]').evaluateAll(els=>els.map(el=>({top:el.getBoundingClientRect().top,right:el.getBoundingClientRect().right})));
    await page.screenshot({path:`/tmp/bai-overview-${company||"all"}.png`,fullPage:false});
    expect(Math.max(...boxes.map(b=>b.top))-Math.min(...boxes.map(b=>b.top))).toBeLessThanOrEqual(3);
    expect(boxes.every(b=>b.right<=1440)).toBe(true);
    if(!company) await expect(page.getByRole("button",{name:"Set Targets"})).toBeVisible();
    await page.screenshot({path:`/tmp/bai-overview-${company||"all"}.png`,fullPage:false});
  }
  await page.setViewportSize({width:390,height:844});
  await page.goto("/pharmacy?period=month&year=2026&month=8&company=");
  await expect(page.getByText("AR Outstanding", {exact:false}).first()).toBeVisible();
  for(const dark of [false,true]) {
    await page.evaluate(dark=>document.documentElement.classList.toggle("dark",dark),dark);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
    await page.screenshot({path:`/tmp/bai-overview-mobile-${dark?"dark":"light"}.png`,fullPage:true});
  }
});

test("date picker applies only valid ranges, preserves company, and cancels drafts", async ({page}) => {
  await page.goto("/pharmacy?period=month&year=2026&month=8&company=zifam");
  const trigger=page.getByRole("button",{name:"Reporting dates",exact:true});
  await expect(trigger).toContainText("1 – 31 Aug 2026");
  await trigger.click();
  await expect(page.getByText("August 2026",{exact:true})).toBeVisible();
  await expect(page.getByText("September 2026",{exact:true})).toBeVisible();
  await page.screenshot({path:"/tmp/bai-date-desktop.png"});
  await page.getByRole("button",{name:"Monday, 10 August 2026",exact:true}).click();
  await page.getByRole("button",{name:"Thursday, 3 September 2026",exact:true}).click();
  await expect(page.getByLabel("Start date",{exact:true})).toHaveValue("2026-08-10");
  await expect(page.getByLabel("End date",{exact:true})).toHaveValue("2026-09-03");
  await page.getByLabel("Start date",{exact:true}).fill("2026-09-10");
  await page.getByLabel("End date",{exact:true}).fill("2026-09-01");
  await expect(page.getByRole("button",{name:"Apply",exact:true})).toBeDisabled();
  await expect(page).toHaveURL(/month=8/);
  await page.getByRole("button",{name:"Cancel",exact:true}).click();
  await trigger.click();
  await expect(page.getByLabel("Start date",{exact:true})).toHaveValue("2026-08-01");
  await page.getByLabel("Start date",{exact:true}).fill("2026-08-10");
  await page.getByLabel("End date",{exact:true}).fill("2026-08-20");
  await page.getByRole("button",{name:"Apply",exact:true}).click();
  await expect(page).toHaveURL(/period=custom/);
  expect(new URL(page.url()).searchParams.get("company")).toBe("zifam");
  expect(new URL(page.url()).searchParams.get("from")).toBe("2026-08-10");
  expect(new URL(page.url()).searchParams.get("to")).toBe("2026-08-20");
  await page.reload();
  await expect(trigger).toContainText("10 – 20 Aug 2026");
  await trigger.click();
  await page.getByRole("button",{name:"Overall",exact:true}).click();
  await page.getByRole("button",{name:"Apply",exact:true}).click();
  await expect(page).toHaveURL(/period=overall/);
  expect(new URL(page.url()).searchParams.get("company")).toBe("zifam");
  expect(new URL(page.url()).searchParams.has("from")).toBe(false);
});

test("date presets use inclusive ranges and the popup fits mobile light and dark", async ({page}) => {
  await page.clock.setFixedTime(new Date("2026-12-05T12:00:00Z"));
  await page.goto("/pharmacy?period=month&year=2026&month=8&company=zifam");
  for(const [preset,expected] of [
    ["Today",{period:"day",year:"2026",month:"12",day:"5"}],
    ["Yesterday",{period:"day",day:"4"}],
    ["Last 7 days",{period:"custom",from:"2026-11-29",to:"2026-12-05"}],
    ["This month",{period:"month",month:"12"}],
    ["Last month",{period:"month",month:"11"}],
    ["This year",{period:"year",year:"2026"}],
  ] as const) {
    await page.getByRole("button",{name:"Reporting dates",exact:true}).click();
    await page.getByRole("button",{name:preset,exact:true}).click();
    await page.getByRole("button",{name:"Apply",exact:true}).click();
    await expect.poll(()=>Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject({...expected,company:"zifam"});
  }
  await page.setViewportSize({width:390,height:844});
  for(const dark of [false,true]) {
    await page.evaluate(dark=>document.documentElement.classList.toggle("dark",dark),dark);
    await page.getByRole("button",{name:"Reporting dates",exact:true}).click();
    const popup=page.getByRole("dialog",{name:"Choose reporting dates"});
    await expect(popup).toBeVisible();
    const bounds=await popup.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(390);
    await page.screenshot({path:`/tmp/bai-date-mobile-${dark?"dark":"light"}.png`});
    await page.getByRole("button",{name:"Cancel",exact:true}).click();
  }
});

test("overview and sales header controls have matching 40px heights", async ({page}) => {
  await page.setViewportSize({width:1440,height:1000});
  for(const [path,name,action] of [["/pharmacy","Overview filters","Set Targets"],["/pharmacy/sales","Sales filters","Delete sales data"]]) {
    await page.goto(`${path}?period=month&year=2026&month=8&company=`);
    const toolbar=page.getByLabel(name,{exact:true});
    const controls=[toolbar.getByRole("combobox",{name:"Company",exact:true}),toolbar.getByRole("button",{name:"Reporting dates",exact:true}),toolbar.getByRole("button",{name:action,exact:true})];
    const boxes=[];
    for(const control of controls){await expect(control).toBeVisible();boxes.push((await control.boundingBox())!);}
    expect(boxes.map(b=>Math.round(b.height))).toEqual([40,40,40]);
    expect(Math.max(...boxes.map(b=>b.y))-Math.min(...boxes.map(b=>b.y))).toBeLessThanOrEqual(1);
    await page.screenshot({path:`/tmp/bai-matched-header-${name.startsWith("Overview")?"overview":"sales"}.png`});
  }
});

test("company filter scopes AR, inventory, payables and team and resets pagination", async ({page}) => {
  await page.route("**/api/pharmacy/ar-aging?**",r=>r.fulfill({json:{buckets:[],current:{amount:0,count:0},total:{amount:0,count:0},priority:[],totalPriority:0,page:1,limit:10}}));
  await page.route("**/api/pharmacy/inventory?**",r=>r.fulfill({json:{totals:{skus:0,value:0,stockout:0,belowMin:0,overstock:0,slow:0,reorder:0,expired:0,expiring90:0},stockout:[],belowMin:[],overstock:[],slowMoving:[],reorder:[],expiring:[],page:1,limit:10,total:0}}));
  await page.route("**/api/pharmacy/payables?**",r=>r.fulfill({json:{totals:{outstanding:0,overdue:0,discountAtRisk:0,openCount:0},bySupplier:[],priority:[],totalPriority:0,page:1,limit:10}}));
  await page.route("**/api/pharmacy/team?**",r=>r.fulfill({json:{bySalesperson:[],byArea:[]}}));
  for(const [path,endpoint,pageKey] of [["ar","ar-aging","ar-page"],["inventory","inventory","inv-page"],["payables","payables","ap-page"],["team","team",""]]) {
    await page.goto(`/pharmacy/${path}?period=overall&company=&${pageKey||"unused"}=3`);
    const control=page.getByRole("combobox",{name:"Company",exact:true});
    if(path==="ar") {
      await page.setViewportSize({width:1440,height:1000});
      const toolbar=page.getByLabel("AR filters",{exact:true});
      const controls=[control,toolbar.getByLabel("As of Date",{exact:true}),toolbar.getByRole("button",{name:"Reporting dates",exact:true}),toolbar.getByRole("button",{name:"Delete receivables",exact:true})];
      const boxes=[];
      for(const item of controls){await expect(item).toBeVisible();boxes.push((await item.boundingBox())!);}
      expect(boxes.map(b=>Math.round(b.height))).toEqual([40,40,40,40]);
      expect(Math.max(...boxes.map(b=>b.y))-Math.min(...boxes.map(b=>b.y))).toBeLessThanOrEqual(1);
      const heading=(await page.getByRole("heading",{name:"AR Aging",exact:true}).boundingBox())!;
      expect((await toolbar.boundingBox())!.x).toBeGreaterThan(heading.x+heading.width);
      await page.screenshot({path:"/tmp/bai-ar-toolbar-desktop.png"});
      await page.setViewportSize({width:390,height:844});
      for(const dark of [false,true]) {
        await page.evaluate(dark=>document.documentElement.classList.toggle("dark",dark),dark);
        expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
        await page.screenshot({path:`/tmp/bai-ar-toolbar-mobile-${dark?"dark":"light"}.png`});
      }
      await page.evaluate(()=>document.documentElement.classList.remove("dark"));
      await page.setViewportSize({width:1440,height:1000});
    }
    await control.click();
    const scoped=page.waitForRequest(r=>r.url().includes(`/api/pharmacy/${endpoint}?`)&&new URL(r.url()).searchParams.get("company")==="zifam"&&(!pageKey||new URL(r.url()).searchParams.get("page")==="1"));
    await page.getByRole("option",{name:"Zifam",exact:true}).click();
    await scoped;
    await expect(control).toContainText("Zifam");
    if(path==="ar") {
      const deletion=page.getByRole("button",{name:"Delete receivables",exact:true});
      await expect(deletion).toBeVisible();
      const invoice=(await page.getByRole("button",{name:"Reporting dates",exact:true}).boundingBox())!;
      const remove=(await deletion.boundingBox())!;
      expect(Math.abs(invoice.y-remove.y)).toBeLessThanOrEqual(1);
      expect(remove.x).toBeGreaterThan(invoice.x);
      await deletion.click();
      await expect(page.getByRole("heading",{name:"Delete receivables for all companies?",exact:true})).toBeVisible();
      await page.getByRole("button",{name:"Cancel",exact:true}).click();
    }
    if(pageKey)expect(new URL(page.url()).searchParams.has(pageKey)).toBe(false);
    await page.getByRole("button",{name:"Reporting dates",exact:true}).click();
    await page.getByRole("button",{name:"Last month",exact:true}).click();
    const dated=page.waitForRequest(r=>r.url().includes(`/api/pharmacy/${endpoint}?`)&&new URL(r.url()).searchParams.get("company")==="zifam"&&new URL(r.url()).searchParams.get("period")==="month");
    await page.getByRole("button",{name:"Apply",exact:true}).click();await dated;
    await control.click();const all=page.waitForRequest(r=>r.url().includes(`/api/pharmacy/${endpoint}?`)&&new URL(r.url()).searchParams.get("company")==="");
    await page.getByRole("option",{name:"All Companies",exact:true}).click();await all;
    await expect(control).toContainText("All Companies");
  }
});

test("AR as-of date keeps company and invoice filters, exports, and marks unavailable history",async({page})=>{
 await page.clock.setFixedTime(new Date("2026-12-05T12:00:00Z"));
 await page.route("**/api/pharmacy/ar-aging?**",r=>{
  const asOf=new URL(r.request().url()).searchParams.get("asOf");
  const available=asOf!=="2026-08-30";
  return r.fulfill({json:{available,asOf,unavailableCount:available?0:1,reason:available?null:"Partial payment history missing.",buckets:[{bucket:"1-30",count:1,amount:100}],current:{amount:0,count:0},overdue:{amount:100,count:1},unaged:{amount:0,count:0},total:{amount:available?100:null,count:available?1:null},priority:[],totalPriority:0,page:1,limit:10}});
 });
 await page.route("**/api/pharmacy/ar-aging/export?**",r=>r.fulfill({headers:{"Content-Type":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"},body:Buffer.from("export-test")}));
 await page.goto("/pharmacy/ar?period=overall&company=zifam&ar-page=3");
 await page.getByLabel("As of Date",{exact:true}).fill("2026-08-31");
 await expect(page).toHaveURL(/asOf=2026-08-31/);
 expect(new URL(page.url()).searchParams.get("company")).toBe("zifam");
 const exportButton=page.getByRole("button",{name:"Export Excel",exact:true});await expect(exportButton).toBeEnabled();
 const download=page.waitForEvent("download");await exportButton.click();expect((await download).suggestedFilename()).toBe("ar-collection-priority-2026-08-31.xlsx");
 await page.getByRole("button",{name:"Reporting dates",exact:true}).click();
 await page.getByRole("button",{name:"Custom range",exact:true}).click();
 await page.getByLabel("Start date",{exact:true}).fill("2026-08-10");
 await page.getByLabel("End date",{exact:true}).fill("2026-08-20");
 await page.getByRole("button",{name:"Apply",exact:true}).click();
 await expect(page.getByLabel("As of Date",{exact:true})).toHaveValue("2026-08-31");
 expect(new URL(page.url()).searchParams.get("company")).toBe("zifam");
 await page.getByRole("button",{name:"Reporting dates",exact:true}).click();await page.getByRole("button",{name:"Last month",exact:true}).click();await page.getByRole("button",{name:"Apply",exact:true}).click();
 await expect(page.getByLabel("As of Date",{exact:true})).toHaveValue("2026-08-31");
 await page.getByLabel("As of Date",{exact:true}).fill("2026-08-30");
 await expect(page.getByText("Balance history unavailable for 2026-08-30",{exact:true})).toBeVisible();
 await expect(page.getByRole("button",{name:"Export Excel",exact:true})).toHaveCount(0);
 await expect(page.getByText("Total AR",{exact:true})).toHaveCount(0);
 await page.reload();await expect(page.getByLabel("As of Date",{exact:true})).toHaveValue("2026-08-30");
});
