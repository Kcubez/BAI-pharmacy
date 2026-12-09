import {cleanup,fireEvent,render,screen} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
const mocks=vi.hoisted(()=>({sources:vi.fn(),batch:"batch"}));
vi.mock("nuqs",()=>({
 useQueryState:(key:string)=>[key==="import-batch"?mocks.batch:key==="change-kind"?"all":1,vi.fn()],
 parseAsString:{withDefault:vi.fn()},parseAsInteger:{withDefault:vi.fn()},parseAsStringEnum:()=>({withDefault:vi.fn()}),
}));
vi.mock("@/components/table-pager",()=>({TablePager:()=>null}));
vi.mock("@/hooks/use-pharmacy",()=>({
 usePharmacyKpiSources:mocks.sources,
 usePharmacyImportHistory:()=>({}),
 usePharmacyImportChanges:()=>({data:{batch:{fileName:"corrected.xlsx",status:"completed",uploadedByName:"June",startedAt:"2026-12-08T03:00:00Z"},total:1,page:1,limit:10,changes:[{id:"c",entity:"receivable",recordLabel:"8952",kind:"updated",sourceSheet:"August",before:{amount:130500,source_file_name:"original.xlsx",source_sheet:"June"},after:{amount:84000,source_file_name:"corrected.xlsx",source_sheet:"August"},changedFields:["amount"]}]}}),
}));
import {PharmacyWorkspaceSources} from "@/components/pharmacy-kpi-sources";
import {PharmacyImportHistory} from "@/components/pharmacy-import-history";
afterEach(cleanup);
it("opens page provenance within the selected company and dates without inventing folder paths",()=>{
 mocks.sources.mockReturnValue({data:{period:"month",from:"2026-08-01",to:"2026-08-31",description:"Selected sales",totalRecords:2,totalSources:1,amount:150,unavailableRecords:0,rows:[{component:"sales",fileName:"sales.xlsx",sheetName:null,records:2,amount:150}],page:1,limit:25}});
 render(<PharmacyWorkspaceSources metric="sales" period="2026-08" company="Mega" note="Selected records" expectedAmount={150}/>);
 fireEvent.click(screen.getByRole("button",{name:"View source for Sales"}));
 expect(mocks.sources).toHaveBeenCalledWith("sales","2026-08","Mega",undefined,1,25);
 expect(screen.getByText("sales.xlsx")).toBeInTheDocument();
 expect(screen.getByText("Sheet not recorded")).toBeInTheDocument();
 expect(screen.getByText(/Folder paths are not recorded/)).toBeInTheDocument();
 expect(screen.queryByText(/Source data differs/)).not.toBeInTheDocument();
});
it("shows before/after provenance alongside committed values and explains replacement removals",()=>{
 render(<PharmacyImportHistory/>);
 expect(screen.getByText(/Ordinary overwrite keeps omitted rows/)).toBeInTheDocument();
 expect(screen.getByText("original.xlsx · June")).toBeInTheDocument();
 expect(screen.getByText("corrected.xlsx · August")).toBeInTheDocument();
 expect(screen.getByText("130,500")).toBeInTheDocument();
 expect(screen.getByText("84,000")).toBeInTheDocument();
 expect(screen.getByText(/Renaming a source file or sheet alone/)).toBeInTheDocument();
});
