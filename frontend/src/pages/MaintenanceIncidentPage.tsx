import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { AlertTriangle, FileText, RefreshCw, Wrench } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { updateAsset } from "@/services/inventory";
import {
  addMaintenanceRecord, createEvidenceUrl, createIncident, createMaintenance, getIncident,
  getMaintenance, getMaintenanceTargets, listIncidents, listMaintenance, listMaintenanceEvidence,
  maintenanceIncidentError, updateIncident, updateMaintenance, uploadEvidence,
  type IncidentReport, type MaintenanceRequest, type Targets, type PageMeta,
} from "@/services/maintenance-incidents";

type Tab="maintenance"|"incidents";
type TargetType="facility"|"asset";
const dateText=(value?:string|null)=>value?new Date(value).toLocaleString():"—";
const badge=(status:string)=>"inline-flex rounded-full px-2.5 py-1 text-xs font-semibold "+(
  ["completed","resolved","closed"].includes(status)?"bg-emerald-50 text-emerald-800":
  ["cancelled","dismissed"].includes(status)?"bg-rose-50 text-destructive":
  ["in_progress","under_review","on_hold"].includes(status)?"bg-amber-50 text-amber-800":"bg-muted text-muted-foreground"
);
const emptyPage:PageMeta={current_page:1,per_page:20,total:0,last_page:1};

export default function MaintenanceIncidentPage(){
  const [searchParams,setSearchParams]=useSearchParams();
  const {can}=useAuth();
  const maintenanceAdmin=can("maintenance.manage");
  const [tab,setTab]=useState<Tab>("maintenance");
  const [targets,setTargets]=useState<Targets>({facilities:[],assets:[]});
  const [maintenance,setMaintenance]=useState<MaintenanceRequest[]>([]);
  const [incidents,setIncidents]=useState<IncidentReport[]>([]);
  const [maintenancePage,setMaintenancePage]=useState<PageMeta>(emptyPage);
  const [incidentPage,setIncidentPage]=useState<PageMeta>(emptyPage);
  const [search,setSearch]=useState("");
  const debouncedSearch=useDebouncedValue(search);
  const openedDetail=useRef<string|null>(null);
  const [status,setStatus]=useState("");
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<string|null>(null);
  const [notice,setNotice]=useState<string|null>(null);
  const [targetType,setTargetType]=useState<TargetType>("facility");
  const [targetId,setTargetId]=useState("");
  const [description,setDescription]=useState("");
  const [priority,setPriority]=useState("medium");
  const [incidentType,setIncidentType]=useState("damage");
  const [files,setFiles]=useState<File[]>([]);
  const [selectedMaintenance,setSelectedMaintenance]=useState<MaintenanceRequest|null>(null);
  const [selectedIncident,setSelectedIncident]=useState<IncidentReport|null>(null);
  const [maintenanceEvidence,setMaintenanceEvidence]=useState<{name:string;path:string}[]>([]);
  const [relatedMaintenanceCount,setRelatedMaintenanceCount]=useState(0);
  const [resolution,setResolution]=useState("");
  const [recordRemarks,setRecordRemarks]=useState("");
  const [assignedTo,setAssignedTo]=useState("");
  const [recordCost,setRecordCost]=useState("0");

  const load=useCallback(async()=>{
    setLoading(true);setError(null);
    try{
      if(tab==="maintenance"){
        const [t,m]=await Promise.all([
          getMaintenanceTargets(),
          listMaintenance({page:maintenancePage.current_page,per_page:maintenancePage.per_page,search:debouncedSearch||undefined,status:["pending","approved","in_progress","on_hold","completed","cancelled"].includes(status)?status:undefined}),
        ]);
        setTargets(t);setMaintenance(m.requests);setMaintenancePage(m.pagination??emptyPage);
      }else{
        const [t,i]=await Promise.all([
          getMaintenanceTargets(),
          listIncidents({page:incidentPage.current_page,per_page:incidentPage.per_page,search:debouncedSearch||undefined,status:["open","under_review","resolved","closed","dismissed"].includes(status)?status:undefined}),
        ]);
        setTargets(t);setIncidents(i.incidents);setIncidentPage(i.pagination??emptyPage);
      }
    }catch(e){setError(maintenanceIncidentError(e));}
    finally{setLoading(false);}
  },[tab,maintenancePage.current_page,maintenancePage.per_page,incidentPage.current_page,incidentPage.per_page,debouncedSearch,status]);

  useEffect(()=>{void load();},[load]);

  const submit=async(e:FormEvent)=>{
    e.preventDefault();if(!targetId)return;
    setBusy(true);setError(null);setNotice(null);
    try{
      const target=targetType==="facility"?{facility_id:targetId}:{asset_id:targetId};
      if(tab==="maintenance"){
        const created=await createMaintenance({...target,description:description.trim(),priority});
        for(const file of files)await uploadEvidence("maintenance",created.id,file);
        setNotice("Maintenance request submitted.");
      }else{
        const created=await createIncident({...target,incident_type:incidentType,description:description.trim()});
        for(const file of files)await uploadEvidence("incidents",created.id,file);
        setNotice("Incident report submitted.");
      }
      setDescription("");setFiles([]);setTargetId("");await load();
    }catch(e){setError(maintenanceIncidentError(e));}
    finally{setBusy(false);}
  };

  const openMaintenance=useCallback(async(id:string)=>{
    openedDetail.current=id;
    setError(null);
    try{
      const [record,evidence]=await Promise.all([getMaintenance(id),listMaintenanceEvidence(id)]);
      const related=await listMaintenance({per_page:100,asset_id:record.asset_id??undefined,facility_id:record.facility_id??undefined});
      setRelatedMaintenanceCount(related.pagination?.total??related.requests.length);
      setSelectedMaintenance(record);setSelectedIncident(null);setMaintenanceEvidence(evidence);setRecordRemarks("");setAssignedTo("");setRecordCost("0");
    }catch(e){openedDetail.current=null;setError(maintenanceIncidentError(e));}
  },[]);
  const openIncident=useCallback(async(id:string)=>{
    openedDetail.current=id;
    setError(null);
    try{const record=await getIncident(id);setSelectedIncident(record);setSelectedMaintenance(null);setResolution(record.resolution??"");}
    catch(e){openedDetail.current=null;setError(maintenanceIncidentError(e));}
  },[]);

  useEffect(()=>{
    const maintenanceId=searchParams.get("maintenanceId");
    const incidentId=searchParams.get("incidentId");
    const id=maintenanceId??incidentId;
    // Row clicks open the record directly and set this ref, so the URL effect
    // only handles genuine deep links instead of fetching the same detail twice.
    if(!id||openedDetail.current===id)return;
    if(maintenanceId)void openMaintenance(maintenanceId);
    else if(incidentId)void openIncident(incidentId);
  },[searchParams,openMaintenance,openIncident]);

  const closeMaintenance=()=>{
    setSelectedMaintenance(null);setMaintenanceEvidence([]);setRelatedMaintenanceCount(0);
    openedDetail.current=null;
    if(searchParams.get("maintenanceId"))setSearchParams({});
  };
  const closeIncident=()=>{
    setSelectedIncident(null);openedDetail.current=null;
    if(searchParams.get("incidentId"))setSearchParams({});
  };

  const saveMaintenanceStatus=async(next:string)=>{
    if(!selectedMaintenance)return;setBusy(true);setError(null);
    try{
      if(next==="in_progress"&&selectedMaintenance.asset_id){
        const asset=targets.assets.find(x=>x.id===selectedMaintenance.asset_id);
        if(asset?.inventory_items?.id)await updateAsset(asset.inventory_items.id,asset.id,{status:"under_repair"});
      }
      const updated=await updateMaintenance(selectedMaintenance.id,next);
      setSelectedMaintenance(updated);
      setNotice("Maintenance status updated.");await load();
    }catch(e){setError(maintenanceIncidentError(e));}
    finally{setBusy(false);}
  };

  const saveMaintenanceRecord=async(e:FormEvent)=>{
    e.preventDefault();if(!selectedMaintenance)return;setBusy(true);setError(null);
    try{
      const now=new Date().toISOString();
      await addMaintenanceRecord(selectedMaintenance.id,{
        assigned_to:assignedTo.trim()||null,
        started_at:selectedMaintenance.status==="in_progress"?now:null,
        completed_at:selectedMaintenance.status==="completed"?now:null,
        cost:Number(recordCost||0),remarks:recordRemarks.trim()||null,
      });
      setNotice("Maintenance activity recorded.");setSelectedMaintenance(await getMaintenance(selectedMaintenance.id));setRecordRemarks("");await load();
    }catch(e){setError(maintenanceIncidentError(e));}
    finally{setBusy(false);}
  };

  const saveIncident=async(nextStatus:string)=>{
    if(!selectedIncident)return;setBusy(true);setError(null);
    try{
      if(selectedIncident.asset_id&&(selectedIncident.incident_type==="damage"||selectedIncident.incident_type==="missing")){
        const asset=targets.assets.find(x=>x.id===selectedIncident.asset_id);
        if(asset?.inventory_items?.id)await updateAsset(asset.inventory_items.id,asset.id,{
          status:selectedIncident.incident_type==="missing"?"missing":"damaged",
          ...(selectedIncident.incident_type==="damage"?{condition:"damaged"}:{}),
        });
      }
      const updated=await updateIncident(selectedIncident.id,{status:nextStatus,resolution:resolution.trim()||null});
      setSelectedIncident(updated);
      setNotice("Incident investigation updated.");await load();
    }catch(e){setError(maintenanceIncidentError(e));}
    finally{setBusy(false);}
  };

  const openEvidence=async(path:string)=>{
    try{const url=await createEvidenceUrl(path);window.open(url,"_blank","noopener,noreferrer");}
    catch(e){setError(maintenanceIncidentError(e));}
  };

  const page=tab==="maintenance"?maintenancePage:incidentPage;
  const setPage=tab==="maintenance"?setMaintenancePage:setIncidentPage;
  const activeList=tab==="maintenance"?maintenance:incidents;

  return <main className="min-h-full bg-transparent">
    <section className="mx-auto w-full max-w-none px-0 py-0">
      <div className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-sm font-semibold text-primary">Facility care and safety</p><h1 className="mt-1 text-3xl font-semibold text-foreground">Maintenance & incident reporting</h1><p className="mt-2 text-sm text-muted-foreground">Report issues, follow progress, and keep equipment status accurate.</p></div><button onClick={()=>void load()} className="inline-flex items-center gap-2 rounded-xl border bg-card px-4 py-2.5 text-sm font-semibold"><RefreshCw size={15}/> Refresh</button></div>
      {error&&<p role="alert" className="mt-5 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-destructive">{error}</p>}
      {notice&&<p role="status" className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
      <nav className="mt-7 flex gap-2"><button onClick={()=>{setTab("maintenance");setStatus("");setSelectedIncident(null);}} className={"rounded-xl px-4 py-2.5 text-sm font-semibold "+(tab==="maintenance"?"bg-primary text-primary-foreground":"border bg-card text-muted-foreground")}><Wrench className="mr-2 inline h-4 w-4"/>Maintenance</button><button onClick={()=>{setTab("incidents");setStatus("");setSelectedMaintenance(null);}} className={"rounded-xl px-4 py-2.5 text-sm font-semibold "+(tab==="incidents"?"bg-primary text-primary-foreground":"border bg-card text-muted-foreground")}><AlertTriangle className="mr-2 inline h-4 w-4"/>Incidents</button></nav>
      <div className="mt-5 grid gap-5 lg:grid-cols-[1.6fr_1fr]">
        <div className="rounded-2xl border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold text-foreground">{tab==="maintenance"?"Maintenance requests":"Incident reports"}</h2><div className="flex flex-wrap gap-2"><input value={search} onChange={e=>{setSearch(e.target.value);setPage(p=>({...p,current_page:1}));}} placeholder="Search description" className="w-48 rounded-lg border px-3 py-2 text-sm"/><select value={status} onChange={e=>{setStatus(e.target.value);setPage(p=>({...p,current_page:1}));}} className="rounded-lg border bg-card px-3 py-2 text-sm"><option value="">All statuses</option>{(tab==="maintenance"?["pending","approved","in_progress","on_hold","completed","cancelled"]:["open","under_review","resolved","closed","dismissed"]).map(x=><option key={x} value={x}>{x.replaceAll("_"," ")}</option>)}</select></div></div>
          {loading?<p className="py-10 text-center text-sm text-muted-foreground">Loading records…</p>:activeList.length===0?<p className="py-10 text-center text-sm text-muted-foreground">No records found.</p>:<div className="mt-4 space-y-3">{tab==="maintenance"?maintenance.map(r=><article key={r.id} className="rounded-xl border p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-semibold text-foreground">{r.facilities?.name??r.equipment_assets?.inventory_items?.name??"Maintenance request"}</p><p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{r.description}</p><p className="mt-2 text-xs text-muted-foreground">{r.profiles?.full_name??"Requester"} · {dateText(r.created_at)} · {r.priority} priority</p></div><span className={badge(r.status)}>{r.status.replaceAll("_"," ")}</span></div><button onClick={()=>void openMaintenance(r.id)} className="mt-3 rounded-lg border px-3 py-2 text-sm font-semibold">View details</button></article>):incidents.map(r=><article key={r.id} className="rounded-xl border p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-semibold text-foreground">{r.facilities?.name??r.equipment_assets?.inventory_items?.name??"Incident report"}</p><p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{r.description}</p><p className="mt-2 text-xs text-muted-foreground">{r.profiles?.full_name??"Reporter"} · {dateText(r.created_at)} · {r.incident_type}</p></div><span className={badge(r.status)}>{r.status.replaceAll("_"," ")}</span></div><button onClick={()=>void openIncident(r.id)} className="mt-3 rounded-lg border px-3 py-2 text-sm font-semibold">Investigate / details</button></article>)}</div>}
          <div className="mt-4 flex items-center justify-between border-t pt-4 text-xs text-muted-foreground"><span>{page.total} total · Page {page.current_page} of {page.last_page}</span><div className="flex gap-2"><button disabled={page.current_page<=1} onClick={()=>setPage(p=>({...p,current_page:p.current_page-1}))} className="rounded-lg border px-3 py-2 disabled:opacity-40">Previous</button><button disabled={page.current_page>=page.last_page} onClick={()=>setPage(p=>({...p,current_page:p.current_page+1}))} className="rounded-lg border px-3 py-2 disabled:opacity-40">Next</button></div></div>
        </div>
        <form onSubmit={submit} className="h-fit rounded-2xl border bg-card p-5">
          <h2 className="font-semibold text-foreground">{tab==="maintenance"?"Submit maintenance request":"Submit incident report"}</h2>
          <label className="mt-4 block text-xs text-muted-foreground">Affected target type<select value={targetType} onChange={e=>{setTargetType(e.target.value as TargetType);setTargetId("");}} className="mt-1 w-full rounded-lg border bg-card p-2.5 text-sm"><option value="facility">Facility / laboratory</option><option value="asset">Equipment asset</option></select></label>
          <label className="mt-3 block text-xs text-muted-foreground">Affected {targetType==="facility"?"facility":"equipment"}<select required value={targetId} onChange={e=>setTargetId(e.target.value)} className="mt-1 w-full rounded-lg border bg-card p-2.5 text-sm"><option value="">Select a target</option>{(targetType==="facility"?targets.facilities:targets.assets).map(x=><option key={x.id} value={x.id}>{targetType==="facility"?(x as Targets["facilities"][number]).name:(x as Targets["assets"][number]).asset_tag+" · "+((x as Targets["assets"][number]).inventory_items?.name??"Equipment")}</option>)}</select></label>
          {tab==="maintenance"?<label className="mt-3 block text-xs text-muted-foreground">Priority<select value={priority} onChange={e=>setPriority(e.target.value)} className="mt-1 w-full rounded-lg border bg-card p-2.5 text-sm">{["low","medium","high","critical"].map(x=><option key={x}>{x}</option>)}</select></label>:<label className="mt-3 block text-xs text-muted-foreground">Incident category<select value={incidentType} onChange={e=>setIncidentType(e.target.value)} className="mt-1 w-full rounded-lg border bg-card p-2.5 text-sm">{["damage","missing","safety","facility","other"].map(x=><option key={x}>{x}</option>)}</select></label>}
          <label className="mt-3 block text-xs text-muted-foreground">Description<textarea required minLength={5} maxLength={5000} rows={5} value={description} onChange={e=>setDescription(e.target.value)} className="mt-1 w-full rounded-lg border p-2.5 text-sm" placeholder="Describe the issue, when it occurred, and relevant details."/></label>
          <label className="mt-3 block text-xs text-muted-foreground">Evidence (JPG, PNG, WEBP, PDF, TXT · max 10 MB each)<input type="file" multiple accept=".jpg,.jpeg,.png,.webp,.pdf,.txt,image/jpeg,image/png,image/webp,application/pdf,text/plain" onChange={e=>setFiles(Array.from(e.target.files??[]))} className="mt-1 block w-full text-xs"/></label>
          {files.length>0&&<p className="mt-2 text-xs text-muted-foreground">{files.length} file(s) selected</p>}
          <button disabled={busy||!targetId||description.trim().length<5} className="mt-4 w-full rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground disabled:opacity-50">{busy?"Submitting…":"Submit report"}</button>
        </form>
      </div>

      {selectedMaintenance&&<section className="mt-6 rounded-2xl border bg-card p-5">
        <div className="flex flex-wrap justify-between gap-3"><div><h2 className="text-lg font-semibold">Maintenance details</h2><p className="mt-1 text-xs text-muted-foreground">{selectedMaintenance.id} · {dateText(selectedMaintenance.created_at)}</p></div><button onClick={closeMaintenance} className="text-sm text-muted-foreground">Close</button></div>
        <p className="mt-3 text-sm text-muted-foreground">{selectedMaintenance.description}</p><p className="mt-2 text-xs text-muted-foreground">Target: {selectedMaintenance.facilities?.name??selectedMaintenance.equipment_assets?.asset_tag??"—"} · Status: {selectedMaintenance.status} · Related maintenance requests: {relatedMaintenanceCount}{relatedMaintenanceCount>1?" (recurring issue)":" "}</p>
        {maintenanceAdmin&&<div className="mt-4 flex flex-wrap gap-2">{(selectedMaintenance.status==="pending"?["approved","cancelled"]:selectedMaintenance.status==="approved"?["in_progress","on_hold","cancelled"]:selectedMaintenance.status==="in_progress"?["on_hold","completed"]:selectedMaintenance.status==="on_hold"?["in_progress","completed","cancelled"]:[]).map(s=><button key={s} disabled={busy} onClick={()=>void saveMaintenanceStatus(s)} className="rounded-lg border px-3 py-2 text-sm font-semibold">{s.replaceAll("_"," ")}</button>)}</div>}
        <div className="mt-5 border-t pt-4"><h3 className="font-semibold">Maintenance activity history</h3>{selectedMaintenance.maintenance_records?.map(r=><div key={r.id} className="mt-2 rounded-lg bg-muted/40 p-3 text-sm"><p className="font-medium">{r.profiles?.full_name??r.assigned_to??"Unassigned"} · {dateText(r.started_at)} – {dateText(r.completed_at)}</p><p className="mt-1 text-muted-foreground">{r.remarks||"No remarks"} · Cost: {r.cost}</p></div>)}{!selectedMaintenance.maintenance_records?.length&&<p className="mt-2 text-sm text-muted-foreground">No maintenance activity recorded yet.</p>}</div>
        <div className="mt-5 border-t pt-4"><h3 className="font-semibold">Supporting evidence</h3>{maintenanceEvidence.map(x=><button key={x.path} onClick={()=>void openEvidence(x.path)} className="mt-2 mr-2 inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm"><FileText size={15}/>{x.name}</button>)}{!maintenanceEvidence.length&&<p className="mt-2 text-sm text-muted-foreground">No evidence uploaded.</p>}</div>
        {maintenanceAdmin&&<form onSubmit={saveMaintenanceRecord} className="mt-5 grid gap-3 border-t pt-4 sm:grid-cols-2"><h3 className="font-semibold sm:col-span-2">Record maintenance action / assignment</h3><label className="text-xs text-muted-foreground">Assigned profile UUID (optional)<input value={assignedTo} onChange={e=>setAssignedTo(e.target.value)} className="mt-1 w-full rounded-lg border p-2.5 text-sm" placeholder="Profile UUID"/></label><label className="text-xs text-muted-foreground">Cost<input type="number" min="0" step="0.01" value={recordCost} onChange={e=>setRecordCost(e.target.value)} className="mt-1 w-full rounded-lg border p-2.5 text-sm"/></label><label className="text-xs text-muted-foreground sm:col-span-2">Inspection findings / actions / remarks<textarea rows={3} value={recordRemarks} onChange={e=>setRecordRemarks(e.target.value)} className="mt-1 w-full rounded-lg border p-2.5 text-sm"/></label><button disabled={busy} className="rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground sm:col-span-2">Save maintenance record</button></form>}
      </section>}

      {selectedIncident&&<section className="mt-6 rounded-2xl border bg-card p-5">
        <div className="flex flex-wrap justify-between gap-3"><div><h2 className="text-lg font-semibold">Incident investigation</h2><p className="mt-1 text-xs text-muted-foreground">{selectedIncident.id} · Reported {dateText(selectedIncident.created_at)}</p></div><button onClick={closeIncident} className="text-sm text-muted-foreground">Close</button></div>
        <p className="mt-3 text-sm text-muted-foreground">{selectedIncident.description}</p><p className="mt-2 text-xs text-muted-foreground">Category: {selectedIncident.incident_type} · Target: {selectedIncident.facilities?.name??selectedIncident.equipment_assets?.asset_tag??"—"} · Status: {selectedIncident.status}</p>
        {selectedIncident.asset_id&&<p className="mt-2 text-xs text-muted-foreground">Related reports for this equipment in current list: {incidents.filter(x=>x.asset_id===selectedIncident.asset_id).length}</p>}
        <div className="mt-4"><h3 className="font-semibold">Evidence</h3>{selectedIncident.incident_attachments?.map(x=><button key={x.id} onClick={()=>void openEvidence(x.file_path)} className="mt-2 mr-2 inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm"><FileText size={15}/>{x.file_name}</button>)}{!selectedIncident.incident_attachments?.length&&<p className="mt-2 text-sm text-muted-foreground">No evidence uploaded.</p>}</div>
        {can("incidents.manage")&&<div className="mt-5 border-t pt-4"><label className="block text-xs text-muted-foreground">Investigation findings, corrective action, and resolution<textarea rows={4} value={resolution} onChange={e=>setResolution(e.target.value)} className="mt-1 w-full rounded-lg border p-2.5 text-sm"/></label><div className="mt-3 flex flex-wrap gap-2">{(selectedIncident.status==="open"?["under_review","dismissed"]:selectedIncident.status==="under_review"?["open","resolved","dismissed"]:selectedIncident.status==="resolved"?["open","closed"]:[]).map(s=><button key={s} disabled={busy} onClick={()=>void saveIncident(s)} className="rounded-lg border px-3 py-2 text-sm font-semibold">{s.replaceAll("_"," ")}</button>)}</div>{can("inventory.manage")&&selectedIncident.asset_id&&(selectedIncident.incident_type==="damage"||selectedIncident.incident_type==="missing")&&<p className="mt-3 text-xs text-muted-foreground">When you save the investigation status, this asset is also marked {selectedIncident.incident_type==="damage"?"damaged":"missing"} so it cannot be borrowed.</p>}</div>}
      </section>}
    </section>
  </main>;
}
