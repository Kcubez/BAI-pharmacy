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
      company, sourceContext:{reportAt:"2026-09-07T12:00:00.000Z"}, hasData: true, period: "month", anchor: { period: "month", year: 2026, month: 8, label: "2026-08" }, ratio: 1,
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
test("supplier settlement dates are separate from open balances and fit mobile",async({page})=>{
 await page.route("**/api/pharmacy/payables?**",r=>{
  const p=new URL(r.request().url()).searchParams;
  return r.fulfill({json:p.get("view")==="settled"?{rows:[{id:"paid",supplierName:"Zifam",invoiceNumber:"PAID-1",invoiceDate:"2026-08-01",paidDate:"2026-08-20",amount:100,sourceFileName:"purchase.xlsx",sourceSheet:"Invoice"}],page:1,limit:10,total:1}:{asOf:"2026-12-09",totals:{outstanding:70,overdue:70,discountAtRisk:0,openCount:1},bySupplier:[],priority:[],totalPriority:0,page:1,limit:10}});
 });
 await page.setViewportSize({width:390,height:844});
 await page.goto("/pharmacy/payables?period=month&year=2026&month=8&company=zifam");
 const request=page.waitForRequest(r=>r.url().includes("/api/pharmacy/payables?")&&new URL(r.url()).searchParams.get("view")==="settled");
 await page.getByRole("button",{name:"View supplier settlement dates",exact:true}).click();
 expect(new URL((await request).url()).searchParams.get("company")).toBe("zifam");
 await expect(page.getByRole("cell",{name:"2026-08-20",exact:true})).toBeVisible();
 await expect(page.getByRole("cell",{name:/purchase.xlsx/})).toBeAttached();
 for(const dark of [false,true]){await page.evaluate(dark=>document.documentElement.classList.toggle("dark",dark),dark);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);}
});
test("workspace provenance uses company/date scope and fits mobile",async({page})=>{
 await page.route("**/api/pharmacy/payables?**",r=>r.fulfill({json:{asOf:"2026-12-08",totals:{outstanding:70,overdue:70,discountAtRisk:0,openCount:1},bySupplier:[],priority:[],totalPriority:0,page:1,limit:10}}));
 await page.route("**/api/pharmacy/inventory?**",r=>r.fulfill({json:{asOf:"2026-08-31",totals:{skus:1,value:100,stockPeriod:"2026-08",reorder:0,belowMin:0,stockout:0,overstock:0,slow:0,expired:0,expiring90:0},reorder:[],expiring:[],page:1,limit:10,total:0}}));
 const requests:URL[]=[];
 await page.route("**/api/pharmacy/kpi-sources?**",r=>{
  const url=new URL(r.request().url());requests.push(url);
  const metric=url.searchParams.get("metric")!;
  return r.fulfill({json:{metric,company:"zifam",period:"month",from:"2026-08-01",to:"2026-08-31",amount:metric==="sales"?175:metric==="stock"?100:70,totalSources:1,totalRecords:1,unavailableRecords:0,rows:[{component:metric,fileName:"client.xlsx",sheetName:"August",records:1,amount:metric==="sales"?175:metric==="stock"?100:70}],page:1,limit:25}});
 });
 await page.setViewportSize({width:390,height:844});
 for(const [path,label,metric] of [["sales","Sales","sales"],["inventory","Stock Value","stock"],["payables","AP Outstanding","ap"]]){
  await page.goto(`/pharmacy/${path}?period=month&year=2026&month=8&company=zifam`);
  await page.getByRole("button",{name:`View source for ${label}`,exact:true}).click();
  await expect(page.getByRole("dialog")).toContainText("client.xlsx");
  const request=requests.at(-1)!;
  expect(request.searchParams.get("company")).toBe("zifam");expect(request.searchParams.get("month")).toBe("8");expect(request.searchParams.get("metric")).toBe(metric);
  for(const dark of [false,true]){
   await page.evaluate(dark=>document.documentElement.classList.toggle("dark",dark),dark);
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  }
 }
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
  return r.fulfill({json:{available,asOf,unavailableCount:available?0:1,reason:available?null:"Return date missing.",buckets:[{bucket:"1-30",count:1,amount:100}],current:{amount:0,count:0},overdue:{amount:100,count:1},unaged:{amount:0,count:0},total:{amount:available?100:null,count:available?1:null},verified:{total:{amount:100,count:1},current:{amount:0,count:0},overdue:{amount:100,count:1},unaged:{amount:0,count:0},buckets:[{bucket:"1-30",count:1,amount:100}]},priority:[{id:"confirmed",customerName:"Verified customer",companyName:"Zifam",invoiceNo:"CONFIRMED",amount:100,overdueDays:10}],totalPriority:1,review:available?[]:[{id:"review",customerName:"Golden Crown Hospital",companyName:"LuckyDay",invoiceNo:"8952",invoiceDate:"2026-06-27",paidDate:"2026-08-05",amount:130500,returnAmount:46500,netAmount:84000,reasons:["missing_return_date"],sourceFileName:"jun july aug receivable.xlsx",sourceSheet:"August"}],reviewPage:1,totalReview:available?0:1,page:1,limit:10}});
 });
 await page.route("**/api/pharmacy/ar-aging/export?**",r=>r.fulfill({headers:{"Content-Type":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"},body:Buffer.from("export-test")}));
 await page.goto("/pharmacy/ar?period=overall&company=zifam&ar-page=3");
 await page.getByLabel("As of Date",{exact:true}).evaluate(input=>{
  const element=input as HTMLInputElement;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(element,"2026-08-31");
  element.dispatchEvent(new Event("input",{bubbles:true}));
 });
 await expect(page).toHaveURL(/asOf=2026-08-31/);
 await expect(page.getByText("As of 2026-08-31",{exact:true})).toBeVisible();
 expect(new URL(page.url()).searchParams.get("company")).toBe("zifam");
 const exportButton=page.getByRole("button",{name:"Export Excel",exact:true});await expect(exportButton).toBeEnabled();
 const download=page.waitForEvent("download");await exportButton.click();expect((await download).suggestedFilename()).toBe("ar-collection-priority-2026-08-31.xlsx");
 await page.getByRole("button",{name:"Reporting dates",exact:true}).click();
 await page.getByRole("button",{name:"Custom range",exact:true}).click();
 await page.getByLabel("Start date",{exact:true}).fill("2026-08-10");
 await page.getByLabel("End date",{exact:true}).fill("2026-08-20");
 await page.getByRole("button",{name:"Apply",exact:true}).click();
 await expect(page).toHaveURL(/period=custom/);
 await expect(page.getByLabel("As of Date",{exact:true})).toHaveValue("2026-08-31");
 expect(new URL(page.url()).searchParams.get("company")).toBe("zifam");
 await page.getByRole("button",{name:"Reporting dates",exact:true}).click();await page.getByRole("button",{name:"Last month",exact:true}).click();await page.getByRole("button",{name:"Apply",exact:true}).click();
 await expect(page).toHaveURL(/period=month/);
 expect(new URL(page.url()).searchParams.get("month")).toBe("11");
 await expect(page.getByLabel("As of Date",{exact:true})).toHaveValue("2026-08-31");
 await page.getByLabel("As of Date",{exact:true}).fill("2026-08-30");
 await expect(page.getByText("Partial AR report for 2026-08-30",{exact:true})).toBeVisible();
 await expect(page.getByText("Verified AR subtotal",{exact:true})).toBeVisible();
 await expect(page.getByText("Return date not supplied; historical balance cannot be confirmed",{exact:true})).toBeVisible();
 await expect(page.getByText("Verified customer",{exact:true})).toBeVisible();
 await expect(page.getByRole("button",{name:"Export Excel",exact:true})).toBeEnabled();
 await expect(page.getByText("Total AR",{exact:true})).toHaveCount(0);
 await page.reload();await expect(page.getByLabel("As of Date",{exact:true})).toHaveValue("2026-08-30");
 for(const dark of [false,true]){await page.setViewportSize({width:390,height:844});await page.evaluate(dark=>document.documentElement.classList.toggle("dark",dark),dark);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);await page.screenshot({path:`/tmp/bai-partial-ar-${dark?"dark":"light"}.png`,fullPage:true});}
});

test("inventory order planning combines only explicitly confirmed quantities",async({page})=>{
 await page.route("**/api/pharmacy/inventory?**",r=>r.fulfill({json:{totals:{stockPeriod:"2026-08",skus:1,value:1000,stockout:0,belowMin:0,overstock:0,slow:0,reorder:1,expired:0,expiring90:0},stockout:[],belowMin:[],overstock:[],slowMoving:[],expiring:[],reorder:[{itemCode:"A",itemName:"Planning product",qty:100,unitPrice:10,amount:1000,avgDailySales:10,planningDailySales:10,coverDays:10,lastSale:"2026-08-31",flag:"ok",suggestedQty:200,principal:"Zifam"}],page:1,limit:10,total:1}}));
 await page.route("**/api/pharmacy/order-planning?**",r=>r.fulfill({json:{rows:[{poNumber:"P1",poDate:"2026-08-01",ordered:500,delivered:null,sourceFile:"PO.xlsx",sourceSheet:"August PO"}],hasMore:false,note:"Historical reference; delivery status unknown."}}));
 await page.goto("/pharmacy/inventory?period=month&year=2026&month=8&company=zifam");
 await page.getByRole("button",{name:"Plan order",exact:true}).click();
 const dialog=page.getByRole("dialog");await expect(dialog).toContainText("Scenario only");
 await expect(page.getByLabel("Order planning result",{exact:true})).toHaveCount(0);
 await page.getByLabel("Proposed new order quantity",{exact:true}).fill("150");
 await expect(page.getByLabel("Order planning result",{exact:true})).toHaveCount(0);
 await page.getByLabel("Confirmed incoming quantity",{exact:true}).fill("50");
 await page.getByLabel("Target cover days",{exact:true}).fill("30");
 await page.getByLabel("Delivery lead time days",{exact:true}).fill("14");
 const result=page.getByLabel("Order planning result",{exact:true});
 await expect(result).toContainText("300 units");await expect(result).toContainText("30 days");await expect(result).toContainText("150 units");await expect(result).toContainText("4 days short");
 await page.getByText("Imported PO references (review required)",{exact:true}).click();
 await expect(dialog).toContainText("P1");await expect(dialog).toContainText("Unknown");
 await expect(page.getByLabel("Confirmed incoming quantity",{exact:true})).toHaveValue("50");
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test("inventory expiry groups and suggestions retain company scope on desktop and mobile",async({page})=>{
 await page.route("**/api/pharmacy/inventory?**",r=>{
  const params=new URL(r.request().url()).searchParams;
  const tab=params.get("tab")??"reorder",bucket=params.get("expiryBucket")??"all";
  const days=bucket==="expired"?-1:bucket==="180d"?180:90;
  const isExpiry=tab==="expiring";
  return r.fulfill({json:{asOf:"2026-08-31",totals:{stockPeriod:"2026-08",skus:1,value:1000,stockout:0,belowMin:0,overstock:1,slow:1,reorder:1,expired:1,expiring90:2,expiring180:3},stockout:[],belowMin:[],overstock:[],slowMoving:[],expiring:[],reorder:[],page:Number(params.get("page")??1),limit:10,total:1,[tab]:isExpiry?[{id:"lot:E",itemCode:"E",itemName:"Expiry product",daysToExpiry:days,expDate:"2026-11-29T00:00:00",balance:5,source:"lot",sourceFileName:"expiry-client.xlsx",bucket}]:[{itemCode:"A",itemName:"Inventory product",qty:100,amount:1000,avgDailySales:tab==="slowMoving"?0:10,coverDays:10,lastSale:"2026-08-31",flag:tab==="slowMoving"?"overstock":"ok",slowMoving:tab==="slowMoving",sourceFileName:"stock-client.xlsx"}]}});
 });
 await page.goto("/pharmacy/inventory?period=month&year=2026&month=8&company=zifam");
 await expect(page.getByText("Review restock",{exact:true})).toBeVisible();
 await expect(page.getByText("stock-client.xlsx",{exact:true})).toBeVisible();
 await page.getByRole("button",{name:"Slow-moving",exact:true}).click();
 await expect(page.getByText("Review marketing / transfer",{exact:true})).toBeVisible();
 await expect(page.getByText(/No recorded sales in this period/)).toBeVisible();
 await page.getByRole("button",{name:"Near-expiry",exact:true}).click();
 const groups=page.getByLabel("Expiry groups",{exact:true});
 for(const [name,bucket] of [["Expired (1)","expired"],["0–3 months (0–90 days) (2)","90d"],["3–6 months (91–180 days) (3)","180d"]]){
  const request=page.waitForRequest(r=>r.url().includes("/api/pharmacy/inventory?")&&new URL(r.url()).searchParams.get("expiryBucket")===bucket&&new URL(r.url()).searchParams.get("company")==="zifam");
  await groups.getByRole("button",{name,exact:true}).click();await request;
  await expect(groups.getByRole("button",{name,exact:true})).toHaveAttribute("aria-pressed","true");
  await expect(page.getByText("expiry-client.xlsx",{exact:true})).toBeVisible();
  if(bucket==="expired")await expect(page.getByText(/Do not sell/)).toBeVisible();
 }
 await expect(page.getByText("2026-11-29",{exact:true})).toBeVisible();
 await page.waitForTimeout(450);
 await page.screenshot({path:"/tmp/bai-inventory-expiry-desktop.png",fullPage:true});
 await page.setViewportSize({width:390,height:844});
 for(const dark of [false,true]){
  await page.evaluate(dark=>document.documentElement.classList.toggle("dark",dark),dark);
  await expect(groups.getByRole("button",{name:"3–6 months (91–180 days) (3)",exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.waitForTimeout(250);
  await page.screenshot({path:`/tmp/bai-inventory-expiry-mobile-${dark?"dark":"light"}.png`,fullPage:true});
 }
});

test("import history shows recorded overwrite values and keeps approvals separate",async({page})=>{
 const batch={id:"history-one",fileName:"Client corrected sales.xlsx",source:"dashboard",uploadedByName:"Client uploader",overwrite:true,status:"completed",startedAt:"2026-12-07T03:00:00Z",completedAt:"2026-12-07T03:01:00Z",createdCount:0,updatedCount:11,removedCount:0,restoredCount:0,errorMessage:null};
 await page.route("**/api/pharmacy/import/history?**",r=>{
  const params=new URL(r.request().url()).searchParams;
  const batchId=params.get("batchId");const pageNumber=Number(params.get("page")??1);
  return r.fulfill({json:batchId?{batch,changes:[{id:`change-${pageNumber}`,entity:"sales_line",recordLabel:pageNumber===1?"INV-100":"INV-200",kind:"updated",sourceSheet:"August Sales",before:{amount:100,qty:0},after:{amount:150,qty:5},changedFields:["amount","qty"]}],total:11,page:pageNumber,limit:10}:{batches:[batch],total:1,page:1,limit:10}});
 });
 await page.goto("/pharmacy/import");
 await page.getByRole("button",{name:"Import history",exact:true}).click();
 await expect(page).toHaveURL(/import-tab=history/);
 await expect(page.getByText("Client corrected sales.xlsx",{exact:true})).toBeVisible();
 await expect(page.getByText("Not recorded",{exact:true})).toBeVisible();
 await expect(page.getByText(/Earlier uploads have no saved before\/after history/)).toBeVisible();
 await page.getByRole("button",{name:"View changes",exact:true}).click();
 await expect(page.getByRole("heading",{name:"Sales line: INV-100",exact:true})).toBeVisible();
 await expect(page.getByRole("cell",{name:"100",exact:true})).toBeVisible();
 await expect(page.getByRole("cell",{name:"150",exact:true})).toBeVisible();
 await expect(page.getByRole("cell",{name:"0",exact:true})).toBeVisible();
 await expect(page.getByText("Sheet: August Sales",{exact:true})).toBeVisible();
 const filtered=page.waitForRequest(r=>r.url().includes("/import/history?")&&new URL(r.url()).searchParams.get("kind")==="updated");
 await page.getByLabel("Change type",{exact:true}).getByRole("button",{name:"Changed",exact:true}).click();await filtered;
 await page.getByRole("button",{name:"Next page",exact:true}).click();
 await expect(page.getByRole("heading",{name:"Sales line: INV-200",exact:true})).toBeVisible();
 await page.setViewportSize({width:390,height:844});
 for(const dark of [false,true]){
  await page.evaluate(dark=>document.documentElement.classList.toggle("dark",dark),dark);
  await page.waitForTimeout(200);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:`/tmp/bai-import-history-mobile-${dark?"dark":"light"}.png`,fullPage:true});
 }
});

test("KPI source dialogs load lazily with the selected company and period",async({page})=>{
 const requests:string[]=[];
 await page.route("**/api/pharmacy/kpi-sources?**",r=>{
  const params=new URL(r.request().url()).searchParams;requests.push(r.request().url());
  const metric=params.get("metric")!;const pageNumber=Number(params.get("page")??1);
  const unknown=pageNumber===2;
  return r.fulfill({json:{metric,company:params.get("company"),period:"month",from:"2026-08-01",to:"2026-08-31",asOf:"2026-08-31",description:metric==="ar"?"Open receivables as of 2026-08-31. Older invoice dates included.":"Sales lines dated within the selected period.",stockPeriod:metric==="stock"?"2026-08":null,totalSources:26,totalRecords:30,amount:metric==="sales"?175:metric==="stock"?175:70,unavailableRecords:0,page:pageNumber,limit:25,rows:[{component:metric,fileName:unknown?null:"Client August.xlsx",sheetName:unknown?null:"August Sales",records:3,amount:175,unavailableRecords:0}]}});
 });
 await page.goto("/pharmacy?period=month&year=2026&month=8&company=zifam");
 await expect(page.getByRole("button",{name:"View source for Sales",exact:true})).toBeVisible();expect(requests).toHaveLength(0);
 await page.getByRole("button",{name:"View source for Sales",exact:true}).click();
 const dialog=page.getByRole("dialog");await expect(dialog).toContainText("Sales sources");await expect(dialog).toContainText("Client August.xlsx");await expect(dialog).toContainText("August Sales");await expect(dialog).toContainText("Source total: 175 MMK");
 expect(new URL(requests[0]).searchParams.get("reportAt")).toBe("2026-09-07T12:00:00.000Z");expect(new URL(requests[0]).searchParams.get("company")).toBe("zifam");expect(new URL(requests[0]).searchParams.get("month")).toBe("8");
 await dialog.getByRole("button",{name:"Next page",exact:true}).click();await expect(dialog).toContainText("Source not recorded");await expect(dialog).toContainText("Sheet not recorded");await expect(dialog).toContainText("Source total: 175 MMK");
 await page.keyboard.press("Escape");
 await page.getByRole("button",{name:"View source for Stock Value",exact:true}).click();await expect(dialog).toContainText("Stock snapshot: 2026-08");
 await page.setViewportSize({width:390,height:844});
 for(const dark of [false,true]){
  await page.evaluate(dark=>document.documentElement.classList.toggle("dark",dark),dark);await page.waitForTimeout(200);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  await expect(dialog.getByText("Source total: 175 MMK",{exact:true})).toBeInViewport({ratio:1});
  await page.screenshot({path:`/tmp/bai-kpi-source-mobile-${dark?"dark":"light"}.png`,fullPage:false});
 }
 await page.keyboard.press("Escape");await page.setViewportSize({width:1440,height:1000});
 await page.getByRole("button",{name:"View source for AP Outstanding",exact:true}).click();await expect(dialog).toContainText("AP Outstanding sources");await expect(dialog).toContainText("70 MMK");
 await page.keyboard.press("Escape");
 await page.getByRole("combobox",{name:"Company",exact:true}).click();await page.getByRole("option",{name:"Other",exact:true}).click();
 await page.getByRole("button",{name:"View source for Sales",exact:true}).click();
 await expect(dialog).toContainText("differs from the displayed total");
 expect(new URL(requests.at(-1)!).searchParams.get("company")).toBe("other");
});

test("AR import requires explicit snapshot replacement and shows the chosen source",async({page})=>{
 await page.route("**/api/pharmacy/import/preview",r=>r.fulfill({json:{fileName:"AR 2026.xlsx",sheetCount:3,importableSheets:3,importableRows:7700,receivableSnapshot:{sheetName:"August",period:"2026-08",rows:2654,missingInvoiceCount:60},sourceWarnings:[],sheets:[{sheetName:"June",kind:"receivable",rows:2400},{sheetName:"July",kind:"receivable",rows:2646},{sheetName:"August",kind:"receivable",rows:2654}]}}));
 let payload="";
 await page.route("**/api/pharmacy/import",r=>{payload=r.request().postData()??"";return r.fulfill({json:{fileName:"AR 2026.xlsx",batchId:"fixture",created:2654,updated:0,sheets:[{sheetName:"August",kind:"receivable",total:2654,created:2654,updated:0,skipped:0,errors:[]}]}});});
 await page.goto("/pharmacy/import");
 await page.locator('input[type="file"]').setInputFiles({name:"AR 2026.xlsx",mimeType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",buffer:Buffer.from("mocked workbook")});
 const confirm=page.getByRole("button",{name:/Confirm import/});
 await expect(confirm).toBeDisabled();
 await page.getByRole("combobox").first().click();await page.getByRole("option",{name:"Receivable",exact:true}).click();
 await expect(confirm).toBeDisabled();
 await expect(page.getByText(/August 2026-08/)).toBeVisible();
 await page.getByRole("checkbox",{name:/Replace complete AR snapshot/}).check();
 await expect(confirm).toBeEnabled();await confirm.click();
 await expect.poll(()=>payload).toContain('name="replaceReceivables"');
 expect(payload).toContain('name="onlyKind"');expect(payload).toContain("receivable");
 for(const dark of [false,true]){await page.setViewportSize({width:390,height:844});await page.evaluate(dark=>document.documentElement.classList.toggle("dark",dark),dark);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);}
});

test("purchase reconciliation requires confirmation and explains reference sheets",async({page})=>{
 await page.route("**/api/pharmacy/import/preview",r=>r.fulfill({json:{fileName:"August Purchase Order And Invoice2026.xlsx",sheetCount:3,importableSheets:1,importableRows:426,purchaseSource:{period:"2026-08",sheetName:"Invoice",rows:426,missingInvoiceCount:5},sheets:[{sheetName:"Invoice",kind:"invoice",rows:426},{sheetName:"Purchase first week",kind:"unknown",rows:178,note:"Weekly invoice reference only. Import the main Invoice sheet; this is not an additional payable."},{sheetName:"Sheet1",kind:"unknown",rows:212,note:"Payable summary only. Import the main Invoice sheet; this is not an additional payable."}]}}));
 let payload="";
 await page.route("**/api/pharmacy/import",r=>{payload=r.request().postData()??"";return r.fulfill({json:{fileName:"August Purchase Order And Invoice2026.xlsx",batchId:"purchase-fixture",created:426,updated:0,sheets:[{sheetName:"Invoice",kind:"invoice",total:426,created:426,updated:0,skipped:0,errors:[]}]}});});
 await page.goto("/pharmacy/import");
 await page.locator('input[type="file"]').setInputFiles({name:"August Purchase Order And Invoice2026.xlsx",mimeType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",buffer:Buffer.from("mocked workbook")});
 const confirm=page.getByRole("button",{name:/Confirm import/});await expect(confirm).toBeDisabled();
 await page.getByRole("combobox").first().click();await page.getByRole("option",{name:"Purchase Invoice",exact:true}).click();
 await expect(page.getByText(/5 invoice numbers not supplied/)).toBeVisible();await expect(confirm).toBeDisabled();
 await page.getByRole("checkbox",{name:/Reconcile purchase source/}).check();await confirm.click();
 await expect.poll(()=>payload).toContain('name="reconcilePurchases"');
 for(const dark of [false,true]){await page.setViewportSize({width:390,height:844});await page.evaluate(dark=>document.documentElement.classList.toggle("dark",dark),dark);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);}
});

test("carries the CEO reporting range to every pharmacy report", async ({ page }) => {
  await page.goto("/pharmacy?period=month&year=2026&month=8");
  await page.getByRole("button", { name: "Reporting dates", exact: true }).click();
  await page.getByLabel("Start date", { exact: true }).fill("2026-08-10");
  await page.getByLabel("End date", { exact: true }).fill("2026-08-20");
  await page.getByRole("button", { name: "Apply", exact: true }).click();

  const sharedRange = /period=custom.*from=2026-08-10.*to=2026-08-20/;
  await expect(page).toHaveURL(sharedRange);
  const nav = page.getByRole("navigation", { name: "Primary", exact: true });
  for (const [label, path] of [
    ["Sales Analysis", "/pharmacy/sales"],
    ["AR & Collection", "/pharmacy/ar"],
    ["Inventory & Reorder", "/pharmacy/inventory"],
    ["Supplier Payables", "/pharmacy/payables"],
    ["Team KPI", "/pharmacy/team"],
    ["CEO Overview", "/pharmacy"],
  ]) {
    await nav.getByRole("link", { name: label, exact: true }).click();
    await expect(page).toHaveURL(url => url.pathname === path && sharedRange.test(url.search));
    await expect(page.getByRole("button", { name: "Reporting dates", exact: true })).toContainText("10 – 20 Aug 2026");
  }
});

test("opens the report from the KPI card and keeps the current filters", async ({ page }) => {
  await page.goto("/pharmacy?period=month&year=2026&month=8&company=zifam");
  const report = page.getByRole("link", { name: "View Sales Analysis", exact: true });
  await expect(report).toHaveAttribute("href", "/pharmacy/sales?period=month&year=2026&month=8&company=zifam");
  await expect(page.getByRole("link", { name: "View AR Aging", exact: true })).toHaveAttribute("href", "/pharmacy/ar?period=overall&asOf=2026-08-31&company=zifam");
  await expect(page.getByRole("link", { name: "View AR & Collection", exact: true })).toHaveAttribute("href", "/pharmacy/ar?period=overall&asOf=2026-08-31&company=zifam");
  await expect(page.getByRole("link", { name: "View comparison", exact: true })).toHaveAttribute("href", /#collections-vs-purchases$/);
  await report.click();
  await expect(page.getByRole("heading", { name: "Sales Analysis", exact: true })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Company", exact: true })).toContainText("Zifam");
  await expect(page.getByRole("button", { name: "Reporting dates", exact: true })).toContainText("1 – 31 Aug 2026");
});
