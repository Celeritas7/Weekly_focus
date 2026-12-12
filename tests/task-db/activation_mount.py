"""A2B-10: actual Auth startup/mount, with a synthetic enrolled gateway.

The fixture serves the reviewed production source with ONLY the dormant
compile-time switch enabled. No seed hook, production token, or hosted RPC.
"""
from pathlib import Path
import json
import re
from urllib.parse import urlsplit
from uuid import UUID
from permissions import request
from activation_fence import FIRST, SECOND, EPOCH, OTHER

ROOT=Path(__file__).resolve().parents[2]
BOARD="mount-board"
RESERVED="mount-reserved"
MIXED="mount-mixed"
FIRST_EMPTY="mount-first-empty"
FIRST_PASTE="mount-first-paste"
FIRST_BATCH="mount-first-batch"
FIRST_TRANSFER="mount-first-transfer"
FIRST_HELD="mount-first-held"
FIRST_BOARDS=(FIRST_EMPTY,FIRST_PASTE,FIRST_BATCH,FIRST_TRANSFER,FIRST_HELD)
CALENDAR="mount-calendar"
CALENDAR_ROW="mount-calendar-row-conflict"
CALENDAR_BOARD="mount-calendar-board-conflict"
CALENDAR_BOARDS=(CALENDAR,CALENDAR_ROW,CALENDAR_BOARD)
CALENDAR_DAY="2028-02-29"
CALENDAR_APP="app:inactive:with:colon"
CALENDAR_STUDY="study:Japanese/Practice"
CALENDAR_OFFICE="office:Supplier:review"
CALENDAR_RETAINED="app:calendar-retained"
SPHERE="mount-sphere"
SPHERE_ROW="mount-sphere-row-conflict"
SPHERE_BOARD="mount-sphere-board-conflict"
SPHERE_HELD="mount-sphere-held"
SPHERE_BOARDS=(SPHERE,SPHERE_ROW,SPHERE_BOARD,SPHERE_HELD)
SPHERE_ALPHA="app:sphere:alpha"
SPHERE_BETA="app:sphere-beta"
SPHERE_GAMMA="app:sphere-gamma"
SPHERE_DELTA="app:sphere-delta"
SPHERE_ORBIT="app:sphere-orbit"
SPHERE_STUDY="study:sphere:Japanese"
SPHERE_OFFICE="office:sphere:Supplier"
ITEM="app:mount"
PREVIOUS="11111111-aaaa-4111-8111-111111111111"


def check_mounted_revision(connect,browser):
    from playwright.sync_api import expect
    def insert(admin,owner,board,epoch,name=None):
        projects={}
        if name:
            projects[ITEM]={"id":ITEM,"name":name,"group":"General"}
            p={"active":True,"notes":"Retain notes: "+name,"ccActive":False,
                "subtasks":[{"id":"root","t":"Root task","done":False,"u":1,"rating":4}]}
            admin.execute("""insert into wf_activation.entries(user_id,board_id,item_key,payload,updated_at)
                values(%s,%s,%s,%s::jsonb,now())""",(owner,board,ITEM,json.dumps(p)))
        admin.execute("insert into wf_activation.enrollment values(%s,%s,%s)",(owner,board,epoch))
        admin.execute("""insert into wf_activation.inventory(user_id,board_id,revision,created,projects)
            values(%s,%s,%s,%s,%s::jsonb)""",(owner,board,int(bool(name)),bool(name),json.dumps(projects)))
    with connect("fixture_admin") as admin,admin.transaction():
        admin.execute("lock table wf_activation.entries in share row exclusive mode")
        insert(admin,FIRST,BOARD,EPOCH,"Owner A project")
        insert(admin,FIRST,RESERVED,EPOCH)
        insert(admin,FIRST,MIXED,EPOCH,"Mixed project")
        for board in FIRST_BOARDS:
            insert(admin,FIRST,board,EPOCH,"First-use project")
        for board in CALENDAR_BOARDS:
            insert(admin,FIRST,board,EPOCH,"Calendar project")
        for board in SPHERE_BOARDS:
            insert(admin,FIRST,board,EPOCH,"Sphere project")
        insert(admin,SECOND,BOARD,OTHER,"Owner B private project")
    calls=[]; pending=[]; acks=[]; defers=[]; held_scopes=set()
    ordinary_created=set(); ordinary_retired=set()
    mixed_drop_reply=set()
    # Synthetic ancillary endpoint only. The exact installation candidate
    # and preservation of its real rows are checked in hosted_candidate.py.
    ancillary_records={"goals":[{"id":"go_test","name":"Mixed goal"}],
                       "groups":[{"id":"g_test","name":"Mixed group"}],
                       "liveGroups":["g_test"],"archiveReady":["g_test"],"restoreReady":[],
                       "leads":{},"goalDetails":[{"id":"go_test","links":[]}],
                       "recordCreate":{"chat":True,"vault":True},
                       "recordState":{"held":0,"records":[
                         {"id":"__c:star","revision":1,"trashed":False,"starred":False},
                         {"id":"__v:address","revision":1,"trashed":False,"starred":None},
                         {"id":"__v:credential","revision":1,"trashed":False,"starred":None},
                         {"id":"__v:restore","revision":1,"trashed":True,"starred":None}]},
                       "assignments":[{"item":ITEM,"goals":[],"groups":[],"leadGoals":[]}],
                       "specialState":{"timeline":{"revision":1,"items":[{"id":"note-old","done":False}]},
                                       "inbox":{"revision":1,"items":[{"id":"inbox-old"}]}}}
    special_details={"timeline":[{"id":"note-old","text":"SYNTHETIC Timeline note","ts":"2026-12-07T10:00","loc":"Home","done":False}],
                     "inbox":[{"id":"inbox-old","text":"SYNTHETIC Inbox item","day":"","loc":""}]}
    record_editors={"__c:star":{"title":"SYNTHETIC Chat label","folder":"Original folder","url":"https://example.invalid/private-original","tag":"","hue":""},
                    "__v:restore":{"title":"SYNTHETIC Vault label","folder":"","body":"SYNTHETIC Private original prompt","note":""},
                    "__v:address":{"title":"SYNTHETIC Japan address","folder":"","addr_last":"SYNTHETIC Original surname",
                                   "addr_postal_code":"100-0000","addr_last_kana":"","addr_name":"SYNTHETIC Old name"},
                    "__v:credential":{"title":"SYNTHETIC Login fixture","folder":""}}
    board_extras={"links":[{"id":"old-personal","t":"SYNTHETIC Personal link","url":"C:\\Synthetic\\Project"}],
        "routines":[{"id":"old-routine","name":"SYNTHETIC Routine","cat":"","mode":"personal","days":[1,3],"links":[{"label":"Original","url":"https://example.invalid/routine"}]}],
        "places":[{"id":"old-place","name":"SYNTHETIC Place","coords":[10,20],"ask":None,"items":[{"id":"old-item","t":"Original item"}]}]}
    wishlist=[{"id":"own","owner":"wf","t":"SYNTHETIC Batteries","shop":"Daiso","done":False,"need":"","notes":""},
        {"id":"cost_9","owner":"cost","t":"SYNTHETIC Cost milk","shop":"","done":False,"need":"","notes":""},
        {"id":"sent","owner":"sent","t":"SYNTHETIC Sent pens","shop":"Muji","done":False,"need":"","notes":""},
        {"id":"broken","owner":"review"}]
    activity_day="2026-12-08"
    activity_state={"old-routine":{"revision":1,"done":False,"streak":2,"recent":["2026-12-07"]},
        "old-place":{"revision":1,"plan":None,"askedDate":None,"done":{"old-item":True,"retired-item":True}}}
    record_order={"chat":["star"],"vault":["credential","address","restore"]}
    address_shapes={"__v:address":"JP"}
    # Synthetic private fields attached to the existing Vault fixture;
    # no values in the ordinary editor or ancillary read response.
    private_values={"__v:credential":{"cred_pw":"SYNTHETIC_ORIGINAL_PASSWORD","custom:0:value":"SYNTHETIC_ORIGINAL_CUSTOM",
                                    "custom:0:label":"Synthetic extra"}}
    custom_flags={"__v:credential":[1]}
    private_receipts={}
    private_drop_before=set()
    private_drop_after=set()
    custom_folders=["SYNTHETIC Existing folder"]
    folder_hues={"synthetic existing folder":"45"}
    ancillary_receipts={}
    ancillary_drop_reply=set()
    # The real source payload and cid stay server-side. The ancillary
    # projection exposes only the existing linked flag and safe link fields.
    goal_chat_sources={}
    chat_source_private={"__c:star":{"note":"SYNTHETIC_CHAT_ATTACHMENT_NOTE","custom":{"preserve":True}}}
    # Independent first-use fixtures leave the earlier mixed-board rows
    # and receipt counts intact. Absence is distinct from a retained row
    # that is removed or malformed. Payloads use the original blob shapes.
    first_rows={FIRST_EMPTY:{},FIRST_PASTE:{},FIRST_BATCH:{},
        FIRST_TRANSFER:{"inbox":{"revision":4,"removed":False,"payload":{"u":10,"extension":"keep",
            "items":[{"id":"first-transfer","t":"First-use transfer","day":"2026-12-09","loc":"Library","custom":{"keep":True}},
                     {"id":"first-sibling","t":"Keep sibling","custom":{"value":7}}]}}},
        FIRST_HELD:{"timeline":{"revision":3,"removed":True,"payload":{"u":7,"notes":[{"id":"held-note","t":"Retained removed note","ts":"2026-12-07T12:00"}]}},
                    "inbox":{"revision":2,"removed":False,"payload":{"u":8,"items":"malformed retained value","extension":"keep"}}}}
    first_receipts={b:{} for b in FIRST_BOARDS}
    first_drop_before=set();first_drop_after=set()
    def first_special(board):
        result={}
        for kind,field in (("timeline","notes"),("inbox","items")):
            row=first_rows[board].get(kind)
            if row is None:
                result[kind]={"revision":0,"items":[]}
            elif row["removed"] or not isinstance(row["payload"].get(field),list):
                result[kind]=None
            else:
                result[kind]={"revision":row["revision"],"items":[dict(id=x["id"],done=x.get("done",False)) if kind=="timeline" else dict(id=x["id"]) for x in row["payload"][field]]}
        return result
    def first_projection(board):
        return dict(goals=[],groups=[],liveGroups=[],archiveReady=[],restoreReady=[],leads={},goalDetails=[],assignments=[],
            recordState={"held":0,"records":[]},recordCreate={"chat":True,"vault":True},specialState=first_special(board))
    # Schedule reads/writes are synthetic here; the hosted fixture exercises
    # their exact SQL, mapped inventory checks and independent row fence.
    calendar_projects=[dict(id=CALENDAR_APP,name="Calendar inactive app",available=True),
        dict(id=CALENDAR_STUDY,name="Calendar study",available=True),
        dict(id=CALENDAR_OFFICE,name="Calendar office",available=True),
        dict(id=CALENDAR_RETAINED,name="Calendar retained project",available=True),
        dict(id="app:calendar-special",name="Calendar special project",available=False),
        dict(id="app:calendar-archived",name="Calendar archived project",available=False),
        dict(id="app:calendar-malformed",name="Calendar malformed project",available=True)]
    calendar_rows={board:{
        "sched:"+CALENDAR_DAY+":"+CALENDAR_RETAINED:{"revision":3,"removed":False,
            "payload":{"custom":{"keep":[1,"two"]},"u":19}},
        "sched:"+CALENDAR_DAY+":app:calendar-special":{"revision":2,"removed":False,"payload":{"done":False,"keep":"special"}},
        "sched:"+CALENDAR_DAY+":app:calendar-archived":{"revision":4,"removed":False,"payload":{"done":True,"keep":"archived"}},
        "sched:"+CALENDAR_DAY+":app:calendar-malformed":{"revision":2,"removed":False,"payload":{"done":"ambiguous","keep":"malformed"}}
    } for board in CALENDAR_BOARDS}
    calendar_receipts={board:{} for board in CALENDAR_BOARDS}
    calendar_external={board:0 for board in CALENDAR_BOARDS}
    calendar_drop_before=set();calendar_drop_after=set();calendar_races=set()
    def calendar_state(board,day,item):
        row=calendar_rows[board].get("sched:"+day+":"+item)
        if row is None:return dict(revision=0,removed=False,done=False)
        payload=row["payload"]
        if not isinstance(payload,dict) or "done" in payload and not isinstance(payload["done"],bool):return None
        return dict(revision=row["revision"],removed=row["removed"],done=payload.get("done",False))
    def calendar_projection(board,day):
        return dict(day=day,projects=[dict(project,state=calendar_state(board,day,project["id"])) for project in calendar_projects])
    def calendar_ancillary():
        return dict(goals=[],groups=[],liveGroups=[],archiveReady=[],restoreReady=[],leads={},goalDetails=[],assignments=[],
            recordState={"held":0,"records":[]},recordCreate={"chat":True,"vault":True},
            specialState={"timeline":{"revision":0,"items":[]},"inbox":{"revision":0,"items":[]}})
    # The mounted UI gets only a scoped projection. The disposable hosted
    # fixture separately proves the SQL transition and its independent fences.
    sphere_projects=[
        dict(id="app:sphere-core",name="Akatsuki",core=True,available=False,rankable=False),
        dict(id=SPHERE_ALPHA,name="Sphere alpha",core=False,available=True,rankable=True),
        dict(id=SPHERE_BETA,name="Sphere beta",core=False,available=True,rankable=True),
        dict(id=SPHERE_GAMMA,name="Sphere gamma",core=False,available=True,rankable=True),
        dict(id=SPHERE_DELTA,name="Sphere delta",core=False,available=True,rankable=True),
        dict(id=SPHERE_ORBIT,name="Sphere orbit",core=False,available=True,rankable=True),
        dict(id="app:sphere-special",name="Sphere special",core=False,available=False,rankable=True),
        dict(id="app:sphere-inactive",name="Sphere inactive",core=False,available=False,rankable=False),
        dict(id="app:sphere-archived",name="Sphere archived",core=False,available=False,rankable=False),
        dict(id="app:sphere-removed",name="Sphere removed",core=False,available=False,rankable=False),
        dict(id="app:sphere-malformed",name="Sphere malformed",core=False,available=False,rankable=False),
        dict(id=SPHERE_STUDY,name="Sphere study",core=False,available=True,rankable=False),
        dict(id=SPHERE_OFFICE,name="Sphere office",core=False,available=True,rankable=False)]
    sphere_initial_five=[SPHERE_ALPHA,SPHERE_BETA,SPHERE_STUDY,SPHERE_OFFICE,SPHERE_DELTA]
    sphere_initial={p["id"]:dict(revision=i+2,removed=False,payload={
        "active":p["id"]!="app:sphere-inactive","notes":"Retained sphere note: "+p["id"],
        "subtasks":[{"id":"sphere-root","t":"Keep original checklist","done":False,"u":17}],
        "custom":{"keep":[p["id"],True]},"u":"original clock","sph":p["id"] in sphere_initial_five[1:]+[SPHERE_ORBIT],
        "nom":p["id"]==SPHERE_ALPHA,"targetDone":p["id"] in (SPHERE_ALPHA,SPHERE_DELTA),
        "rank":{SPHERE_ALPHA:1,SPHERE_BETA:2,SPHERE_DELTA:3,SPHERE_ORBIT:6,SPHERE_GAMMA:8,
            SPHERE_STUDY:123,SPHERE_OFFICE:77}.get(p["id"],7),
        "upd":p["id"]==SPHERE_ALPHA,"pri":{SPHERE_ALPHA:"H",SPHERE_BETA:"M",SPHERE_DELTA:"M",SPHERE_ORBIT:"L"}.get(p["id"],""),
        "ord":i}) for i,p in enumerate(sphere_projects)}
    sphere_initial["app:sphere-removed"]["removed"]=True
    sphere_initial["app:sphere-malformed"]["payload"]["nom"]="ambiguous"
    sphere_rows={board:json.loads(json.dumps(sphere_initial)) for board in SPHERE_BOARDS}
    sphere_boards={board:dict(revision=3,removed=False,payload={"targetOrder":sphere_initial_five[:],
        "meta":{"seq":["historical-reference"],"custom":{"keep":True}},"u":"board original clock","extension":[1,2]})
        for board in SPHERE_BOARDS if board!=SPHERE_HELD}
    sphere_receipts={board:{} for board in SPHERE_BOARDS}
    flow_sequence=["archived","first","second"]
    sphere_external={board:0 for board in SPHERE_BOARDS}
    sphere_drop_after=set();sphere_races=set()
    def sphere_state(board,item):
        row=sphere_rows[board][item];payload=row["payload"]
        if row["removed"] or any(k in payload and payload[k] is not None and not isinstance(payload[k],bool)
            for k in ("sph","nom","targetDone")):return None
        return dict(revision=row["revision"],sph=payload.get("sph") is True,nom=payload.get("nom") is True,
            targetDone=payload.get("targetDone") is True,rank=payload.get("rank"),upd=bool(payload.get("upd")),
            pri={"H":0,"M":1,"L":2}.get(payload.get("pri"),3),ord=payload.get("ord"))
    def sphere_projection(board):
        row=sphere_boards.get(board)
        return dict(base=row["revision"] if row else 0,ready=row is not None,
            targetOrder=row["payload"]["targetOrder"][:] if row else None,
            projects=[dict(p,state=sphere_state(board,p["id"])) for p in sphere_projects])
    def sphere_transition(board,change):
        # Accept only the exact observed bases and an explicit fallback order.
        # Names in this isolated fixture are ASCII with unique ordering keys.
        projection=sphere_projection(board);item=change["id"];kind=change["kind"]
        project=next((p for p in projection["projects"] if p["id"]==item),None)
        pins=[dict(id=p["id"],base=p["state"]["revision"]) for p in projection["projects"] if p["state"] is not None]
        fallback=[p["id"] for p in sorted((p for p in projection["projects"] if p["rankable"]),
            key=lambda p:(not p["state"]["upd"],p["state"]["pri"],p["name"].lower(),p["state"]["ord"]))]
        if not projection["ready"] or change["base"]!=projection["base"] or change["rows"]!=pins or change["order"]!=fallback:
            return None
        if not project or not project["available"] or project["state"] is None:return None
        old=json.loads(json.dumps(sphere_rows[board]));changed=json.loads(json.dumps(old))
        five=projection["targetOrder"][:];was_five=five[:]
        def field(key,name,value):changed[key]["payload"][name]=value
        def flag(key):
            if changed[key]["payload"].get("sph") is not True:field(key,"sph",True)
        def ranked():
            apps=[k for k in five if k.startswith("app:")]
            rest=[k for k in fallback if k not in apps]
            rest.sort(key=lambda k:(changed[k]["payload"].get("sph") is not True,
                changed[k]["payload"].get("rank") is None,changed[k]["payload"].get("rank") or 0))
            return apps,rest
        def sync():
            apps,rest=ranked()
            for i,key in enumerate(apps):field(key,"rank",i+1)
            for i,key in enumerate(rest):field(key,"rank",i+6)
        inside=item in five or changed[item]["payload"].get("sph") is True
        if kind=="set_sphere_nomination":
            if project["state"]["nom"]==change["on"]:return None
            field(item,"nom",change["on"])
        elif kind=="set_target_done":
            if item not in five or project["state"]["targetDone"]==change["on"]:return None
            field(item,"targetDone",change["on"])
        elif kind in ("sphere_add","sphere_place"):
            if kind=="sphere_add" and inside:return None
            if kind=="sphere_place" and item in five:
                if five.index(item)==change["at"]:return None
                five.remove(item);five.insert(min(change["at"],len(five)),item)
            else:
                for key in five:flag(key)
                flag(item)
                if kind=="sphere_place":
                    if len(five)==5:five.pop()
                    five.insert(min(change["at"],len(five)),item)
                elif len(five)<5:five.append(item)
                if item in five and changed[item]["payload"].get("nom") is True:field(item,"nom",False)
            sync()
        elif kind=="sphere_orbit":
            if inside and item not in five:return None
            if not inside:
                for key in five:flag(key)
                flag(item)
            else:
                five.remove(item);flag(item)
                if changed[item]["payload"].get("targetDone"):field(item,"targetDone",False)
                if item.startswith("app:"):field(item,"rank",9999)
            sync()
        elif kind=="sphere_remove":
            if not inside:return None
            if item in five:five.remove(item);field(item,"targetDone",False)
            if changed[item]["payload"].get("sph"):field(item,"sph",False)
            sync()
        elif kind=="set_app_rank":
            if not project["rankable"]:return None
            apps,rest=ranked();apps=[k for k in apps if k!=item];rest=[k for k in rest if k!=item]
            other=[k for k in five if not k.startswith("app:")]
            for key in five:flag(key)
            if change["rank"]<=5:apps.insert(min(change["rank"]-1,len(apps)),item)
            else:rest.insert(min(change["rank"]-6,len(rest)),item)
            while len(apps)+len(other)>5:rest.insert(0,apps.pop())
            five=apps+other
            for i,key in enumerate(apps):flag(key);field(key,"rank",i+1)
            for i,key in enumerate(rest):
                field(key,"rank",i+6)
                if changed[key]["payload"].get("targetDone"):field(key,"targetDone",False)
        else:raise AssertionError(kind)
        if changed==old and five==was_five:return None
        for key,row in changed.items():
            if row["payload"]!=old[key]["payload"]:row["revision"]+=1
        board_row=json.loads(json.dumps(sphere_boards[board]))
        if five!=was_five:board_row["payload"]["targetOrder"]=five;board_row["revision"]+=1
        return changed,board_row
    original=json.dumps({"entry:"+ITEM:{"table":"weekly_focus_entries",
        "row":{"board_id":BOARD,"item_key":ITEM,"payload":{"notes":"Original offline draft"}}}})
    prior=json.dumps({"snapshots":[],"operations":[{"id":"older","item":ITEM,"status":"pending","intent":{"field":"done","value":True}}]})
    legacy_key="wf_outbox:"+FIRST+":"+BOARD
    prior_key="wf_revision_outbox_v2:"+json.dumps([FIRST,BOARD,PREVIOUS],separators=(",",":"))
    other_key="wf_outbox:"+SECOND+":"+BOARD
    qkey="wf_revision_outbox_v2:"+json.dumps([FIRST,BOARD,str(EPOCH)],separators=(",",":"))
    shell=(ROOT/"index.html").read_text()
    scripts={"weekly-focus-app.js","wf-task-engine.js","wf-task-data.js","wf-detail-ui.js",
        "akatsuki-client.js","wf-cc-bridge-v2.js","wf-sphere-draft.js","wf-login.js"}
    shell=re.sub(r'<script\b[^>]*\bsrc="([^"]+)"[^>]*></script>',
        lambda m:m[0] if Path(urlsplit(m[1]).path).name in scripts else "",shell)
    source=(ROOT/"js/weekly-focus-app.js").read_text()
    assert source.count("var REVISION_MOUNT_ENABLED = false;")==1
    enabled=source.replace("var REVISION_MOUNT_ENABLED = false;","var REVISION_MOUNT_ENABLED = true;")
    def device(with_legacy=False):
        context=browser.new_context(viewport={"width":1280,"height":800})
        context.add_init_script("""(() => {
          const [a,b,board,legacyKey,raw,priorKey,prior,otherKey,withLegacy]=ARGS;
          if(withLegacy){
            if(localStorage.getItem(legacyKey)===null)localStorage.setItem(legacyKey,raw);
            if(localStorage.getItem(priorKey)===null)localStorage.setItem(priorKey,prior);
            if(localStorage.getItem(otherKey)===null)localStorage.setItem(otherKey,'{"private":"Owner B evidence"}');
          }
          window.WF_CONFIG={url:"https://fixture.supabase.co",key:"fixture",board};
          let listeners=[],owner=localStorage.getItem("fixture-expired-offline")==="1"&&!navigator.onLine?null:a,tokenVersion=1;
          let session=()=>owner?{user:{id:owner,email:"mount-fixture@example.invalid"},access_token:"token:"+owner+":"+tokenVersion,
            refresh_token:"fixture",expires_at:Math.floor(Date.now()/1000)+3600}:null;
          window.fixtureAuth=(next,event="SIGNED_IN")=>{
            owner=next;tokenVersion++;
            for(const f of [...listeners])f(event,session());
          };
          window.fixtureLegacyCalls=0;
          window.fixtureLegacyWrites=0;
          window.fixtureCodeReads=0;
          // Synthetic ordinary board served through the existing PostgREST
          // query interface; revision RPCs still use disposable PostgreSQL.
          function legacyQuery(table){
            let fields="",filters={},auth="",method="select",single=false;
            const q={
              select(v){fields=v;return q;},eq(k,v){filters[k]=v;return q;},
              match(v){Object.assign(filters,v);return q;},order(){return q;},range(){return q;},
              limit(){return q;},maybeSingle(){single=true;return q;},
              setHeader(k,v){if(k==="Authorization")auth=v;return q;},
              upsert(){method="write";return q;},update(){method="write";return q;},delete(){method="write";return q;},
              then(resolve,reject){return Promise.resolve().then(()=>{
                if(table==="weekly_focus_inventory"&&fields==="board_id")
                  throw Error("Raw board listing bypassed lifecycle discovery");
                if(filters.board_id==="wf-code"){
                  if(table!=="weekly_focus_entries"||auth!=="Bearer "+session()?.access_token||
                     filters.user_id!==owner||method!=="select"||filters.item_key!=="code:fixture")
                    throw Error("Unexpected Code fixture access");
                  window.fixtureCodeReads++;
                  return {data:{payload:{kind:"file",code:"owner-local"},updated_at:"2026-12-07T00:00:00Z"},error:null};
                }
                window.fixtureLegacyCalls++;
                if(method!=="select"){window.fixtureLegacyWrites++;return {data:null,error:{message:"Synthetic legacy write held"}};}
                if(table==="akatsuki_vocab")return {data:[],count:0,error:null};
                if(auth!=="Bearer "+session()?.access_token||filters.user_id!==owner||!["ordinary-board","ordinary-new"].includes(filters.board_id)||owner!==a)
                  throw Error("Legacy query outside verified fixture scope");
                const stamp="2026-11-30T00:00:00Z",key="app:ordinary";
                let rows=[];
                if(table==="weekly_focus_inventory")rows=[{apps:filters.board_id==="ordinary-board"?[{id:key,name:"Ordinary project",group:"General"}]:[],study:[],office:[],updated_at:stamp}];
                if(table==="weekly_focus_entries"&&filters.board_id==="ordinary-board")rows=[{user_id:owner,board_id:"ordinary-board",item_key:key,
                  payload:{active:true,notes:"Ordinary retained notes",subtasks:[{id:"ordinary-root",t:"Ordinary task",done:false,u:1}]},updated_at:stamp}];
                if(filters.item_key)rows=rows.filter(x=>x.item_key===filters.item_key);
                return {data:single?(rows[0]||null):rows,count:rows.length,error:null};
              }).then(resolve,reject);}
            };return q;
          }
          const client={auth:{
            onAuthStateChange(fn){listeners.push(fn);queueMicrotask(()=>fn("INITIAL_SESSION",session()));return {data:{subscription:{unsubscribe(){listeners=listeners.filter(x=>x!==fn);}}}};},
            async getSession(){return {data:{session:session()}};},
            async refreshSession(){return {data:{session:session()}};},
            async signOut(){window.fixtureAuth(null,"SIGNED_OUT");return {error:null};}
          },from(table){return legacyQuery(table);},
          rpc(name,args){return {setHeader(k,v){if(k!=="Authorization")throw Error("Missing pinned token");
            return window.fixtureMountRpc(name,args,v);}};}};
          window.supabase={createClient:()=>client};
        })();""".replace("ARGS",json.dumps([FIRST,SECOND,BOARD,legacy_key,original,prior_key,prior,other_key,with_legacy])))
        def route(r):
            path=urlsplit(r.request.url).path; name=Path(path).name
            if path=="/":return r.fulfill(content_type="text/html",body=shell,headers={"Content-Security-Policy":
                "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; worker-src 'none'"})
            if name=="weekly-focus-app.js":return r.fulfill(content_type="text/javascript",body=enabled)
            if name in scripts or name=="wf-tapal-address.mjs" or re.fullmatch(r"wf-revision-[\w-]+\.mjs",name):
                return r.fulfill(content_type="text/javascript",body=(ROOT/"js"/name).read_bytes())
            if re.fullmatch(r"/css/[\w-]+\.css",path) and (ROOT/path[1:]).is_file():
                return r.fulfill(content_type="text/css",body=(ROOT/path[1:]).read_bytes())
            return r.fulfill(status=404,body="")
        context.route("http://localhost/**",route)
        page=context.new_page()
        def rpc(name,args,auth):
            match=re.fullmatch(r"Bearer token:([0-9a-f-]+):[0-9]+",auth)
            assert match and match[1] in (FIRST,SECOND)
            owner=match[1];calls.append((owner,name.removeprefix("wf_rev_"),args.copy()))
            if name=="akatsuki_consume":
                assert owner==FIRST
                return {"data":pending[:],"error":None}
            if name=="akatsuki_defer":
                defers.append(args.copy());return {"data":None,"error":None}
            if name=="akatsuki_ack":
                assert args["p_status"]=="delivered";acks.append(args.copy())
                pending[:]=[x for x in pending if x["seq"]!=args["p_seq"]]
                return {"data":None,"error":None}
            assert name.startswith("wf_rev_"),name
            name=name.removeprefix("wf_rev_")
            # The ordinary table transport is synthetic in this browser
            # fixture; hosted_candidate.py executes the exact new SQL.
            if name=="list_inventory_boards":
                names={"ordinary-board",BOARD} if owner==FIRST else set()
                names.update(b for o,b in ordinary_created if o==owner and (o,b) not in ordinary_retired)
                return {"data":[dict(board_id=b) for b in sorted(names)],"error":None}
            if name=="ordinary_lifecycle":
                b=args["p_board"]; scope=(owner,b); kind=args["p_kind"]; op=args["p_operation"]
                assert owner==FIRST and b=="ordinary-new"
                if kind=="create" and scope not in ordinary_created:
                    ordinary_created.add(scope); result="created"
                elif kind=="retire" and scope in ordinary_created and scope not in ordinary_retired:
                    ordinary_retired.add(scope); result="retired"
                else:
                    result="held"
                return {"data":[dict(owner_id=owner,board_id=b,operation=op,status=result)],"error":None}
            with connect("wf_demo_gateway") as db,request(db,json.dumps({"sub":owner})):
                if name=="list_mount_boards":
                    return {"data":[{"board_id":x[0]} for x in db.execute("select * from wf_activation.list_mount_boards()")],"error":None}
                board=args["p_board"]
                if name=="read_scope":
                    if board=="wf-code":
                        return {"data":[dict(owner_id=owner,board_id=board,epoch=None,protocol=1,
                                             mode="held" if (owner,board) in held_scopes else "legacy")],"error":None}
                    if owner==FIRST and board in ("ordinary-board","ordinary-new"):
                        return {"data":[dict(owner_id=owner,board_id=board,epoch=None,protocol=1,
                                             mode="held" if (owner,board) in held_scopes or (owner,board) in ordinary_retired else "legacy")],"error":None}
                    rows=db.execute("select * from wf_activation.read_mount(%s)",(board,)).fetchall()
                    return {"data":[dict(owner_id=str(o),board_id=b,epoch=str(e),protocol=p,
                                         mode="held" if (str(o),b) in held_scopes else "mixed" if b==MIXED or b in FIRST_BOARDS or b in CALENDAR_BOARDS or b in SPHERE_BOARDS else "revision") for o,b,e,p in rows],"error":None}
                if name=="read_mount":
                    raise AssertionError("Mount must use explicit scope disposition")
                if name=="read_mixed":
                    # This browser fixture uses the isolated activation writer;
                    # hosted_candidate.py exercises the actual mixed SQL projection.
                    assert owner==FIRST and (board==MIXED or board in FIRST_BOARDS or board in CALENDAR_BOARDS or board in SPHERE_BOARDS) and (owner,board) not in held_scopes
                    rows=db.execute("select * from wf_activation.read_entry(%s,%s)",(board,ITEM)).fetchall()
                    return {"data":[dict(owner_id=owner,board_id=board,epoch=str(e),item_key=ITEM,name="Mixed project",
                                         revision=v,payload=p) for e,v,p in rows],"error":None}
                if board in SPHERE_BOARDS and name in ("read_ancillary","read_sphere","read_flow","change_ancillary"):
                    assert owner==FIRST and (owner,board) not in held_scopes
                    e,v,_=db.execute("select * from wf_activation.read_lifecycle(%s)",(board,)).fetchone()
                    receipts=sphere_receipts[board];current=v+len(receipts)+sphere_external[board]
                    if name=="read_flow":
                        assert args=={"p_board":board}
                        payload=dict(base=1,saved=flow_sequence[:],projects=[dict(id="app:special",base=1,name="Special",ord=None,
                            tasks=[dict(id="first",label="First task"),dict(id="second",label="Second task")])])
                        return {"data":[dict(owner_id=owner,board_id=board,epoch=str(e),revision=current,payload=payload)],"error":None}
                    if name in ("read_ancillary","read_sphere"):
                        assert set(args)=={"p_board"}
                        payload=calendar_ancillary() if name=="read_ancillary" else sphere_projection(board)
                        return {"data":[dict(owner_id=owner,board_id=board,epoch=str(e),revision=current,payload=payload)],"error":None}
                    assert args["p_epoch"]==str(e)
                    op=args["p_operation"];change=args["p_change"]
                    if op in receipts:
                        retained=receipts[op]
                        assert retained["request"]==args
                        return {"data":[dict(status="replayed",version=retained["version"])],"error":None}
                    if change["kind"]=="move_flow":
                        assert args["p_base"]==current
                        assert change==dict(kind="move_flow",base=1,rows=[dict(id="app:special",base=1)],
                            visible=["first","second"],**{"from":"second","to":"first"})
                        flow_sequence[:]=["archived","second","first"]
                        receipts[op]={"request":json.loads(json.dumps(args)),"version":current+1}
                        return {"data":None,"error":{"message":"Synthetic Flow acknowledgment lost"}}
                    assert change["kind"] in ("sphere_add","sphere_place","sphere_orbit","sphere_remove",
                        "set_sphere_nomination","set_target_done","set_app_rank")
                    extra={"at"} if change["kind"]=="sphere_place" else {"on"} if change["kind"] in ("set_sphere_nomination","set_target_done") else {"rank"} if change["kind"]=="set_app_rank" else set()
                    assert set(change)=={"kind","id","base","rows","order"}|extra
                    if board in sphere_races:
                        sphere_races.remove(board)
                        if board==SPHERE_BOARD:sphere_external[board]+=1;current+=1
                        else:
                            # A different pinned project changes after the
                            # fresh read: the original command must stay held.
                            sphere_rows[board][SPHERE_ALPHA]["revision"]+=1
                            sphere_rows[board][SPHERE_ALPHA]["payload"]["concurrent"]="retain other-row edit"
                    if args["p_base"]!=current:return {"data":[dict(status="conflict",version=current)],"error":None}
                    result=sphere_transition(board,change)
                    if result is None:return {"data":[dict(status="blocked",version=current)],"error":None}
                    prior_rows=json.loads(json.dumps(sphere_rows[board]));prior_board=json.loads(json.dumps(sphere_boards[board]))
                    sphere_rows[board],sphere_boards[board]=result
                    receipts[op]={"request":json.loads(json.dumps(args)),"version":current+1,"retained":{"board":prior_board,"rows":prior_rows}}
                    dropped=(board,change["kind"])
                    if dropped in sphere_drop_after:
                        sphere_drop_after.remove(dropped)
                        return {"data":None,"error":{"message":"Synthetic Sphere acknowledgment lost"}}
                    return {"data":[dict(status="applied",version=current+1)],"error":None}
                if board in CALENDAR_BOARDS and name in ("read_ancillary","read_schedule","change_ancillary"):
                    assert owner==FIRST and (owner,board) not in held_scopes
                    e,v,_=db.execute("select * from wf_activation.read_lifecycle(%s)",(board,)).fetchone()
                    receipts=calendar_receipts[board]
                    current=v+len(receipts)+calendar_external[board]
                    if name in ("read_ancillary","read_schedule"):
                        if name=="read_schedule":
                            from datetime import date
                            assert set(args)=={"p_board","p_day"} and date.fromisoformat(args["p_day"]).isoformat()==args["p_day"]
                        payload=calendar_ancillary() if name=="read_ancillary" else calendar_projection(board,args["p_day"])
                        return {"data":[dict(owner_id=owner,board_id=board,epoch=str(e),revision=current,payload=payload)],"error":None}
                    assert args["p_epoch"]==str(e)
                    op=args["p_operation"];c=args["p_change"]
                    if op in receipts:
                        retained=receipts[op]
                        assert retained["request"]==args
                        return {"data":[dict(status="replayed",version=retained["version"])],"error":None}
                    assert c["kind"] in ("create_schedule","set_schedule_done","remove_schedule")
                    assert set(c)==({"kind","id","day","base","on"} if c["kind"]=="set_schedule_done" else {"kind","id","day","base"})
                    key="sched:"+c["day"]+":"+c["id"]
                    if board in calendar_races:
                        calendar_races.remove(board)
                        if board==CALENDAR_BOARD:calendar_external[board]+=1;current+=1
                        else:
                            calendar_rows[board][key]["revision"]+=1
                            calendar_rows[board][key]["payload"]["concurrent"]="retain concurrent value"
                    if args["p_base"]!=current:return {"data":[dict(status="conflict",version=current)],"error":None}
                    dropped=(board,c["kind"])
                    if dropped in calendar_drop_before:
                        calendar_drop_before.remove(dropped)
                        return {"data":None,"error":{"message":"Synthetic schedule request not committed"}}
                    project=next((p for p in calendar_projects if p["id"]==c["id"]),None)
                    state=calendar_state(board,c["day"],c["id"])
                    if not project or not project["available"] or state is None or state["revision"]!=c["base"]:
                        return {"data":[dict(status="blocked",version=current)],"error":None}
                    old=calendar_rows[board].get(key)
                    if c["kind"]=="create_schedule":
                        if old is not None and not old["removed"]:return {"data":[dict(status="blocked",version=current)],"error":None}
                        changed=json.loads(json.dumps(old)) if old is not None else dict(revision=0,removed=False,payload={})
                        changed["removed"]=False;changed["payload"]["done"]=False
                    else:
                        if old is None or old["removed"] or c["kind"]=="set_schedule_done" and state["done"]==c["on"]:
                            return {"data":[dict(status="blocked",version=current)],"error":None}
                        changed=json.loads(json.dumps(old))
                        if c["kind"]=="remove_schedule":changed["removed"]=True
                        else:changed["payload"]["done"]=c["on"]
                    changed["revision"]+=1
                    calendar_rows[board][key]=changed
                    receipts[op]={"request":json.loads(json.dumps(args)),"version":current+1,
                        "retained":json.loads(json.dumps(old)) if old is not None else None}
                    if dropped in calendar_drop_after:
                        calendar_drop_after.remove(dropped)
                        return {"data":None,"error":{"message":"Synthetic schedule acknowledgment lost"}}
                    return {"data":[dict(status="applied",version=current+1)],"error":None}
                if board in FIRST_BOARDS and name in ("read_ancillary","read_special_details","change_ancillary"):
                    assert owner==FIRST and (owner,board) not in held_scopes
                    e,v,_=db.execute("select * from wf_activation.read_lifecycle(%s)",(board,)).fetchone()
                    receipts=first_receipts[board]
                    current=v+len(receipts)
                    if name=="read_ancillary":
                        return {"data":[dict(owner_id=owner,board_id=board,epoch=str(e),revision=current,payload=first_projection(board))],"error":None}
                    if name=="read_special_details":
                        state=first_special(board);details={}
                        for kind,field in (("timeline","notes"),("inbox","items")):
                            row=first_rows[board].get(kind)
                            details[kind]=None if state[kind] is None else [dict(id=x["id"],text=x["t"],loc=x.get("loc",""),
                                **(dict(ts=x["ts"],done=x.get("done",False)) if kind=="timeline" else dict(day=x.get("day","")))) for x in row["payload"][field]] if row else []
                        return {"data":[dict(owner_id=owner,board_id=board,epoch=str(e),revision=current,payload=details)],"error":None}
                    assert args["p_epoch"]==str(e)
                    op=args["p_operation"];c=args["p_change"]
                    if op in receipts:
                        saved=receipts[op]
                        assert saved["request"]==args
                        return {"data":[dict(status="replayed",version=saved["version"])],"error":None}
                    if args["p_base"]!=current:
                        return {"data":[dict(status="conflict",version=current)],"error":None}
                    dropped=(board,c["kind"])
                    if dropped in first_drop_before:
                        first_drop_before.remove(dropped)
                        return {"data":None,"error":{"message":"Synthetic first-use request not committed"}}
                    assert c["kind"] in ("append_timeline","append_inbox","append_inbox_batch","move_inbox_to_timeline")
                    kind="timeline" if c["kind"]=="append_timeline" else "inbox"
                    field="notes" if kind=="timeline" else "items"
                    state=first_special(board)
                    if state[kind] is None or c["kind"]=="move_inbox_to_timeline" and state["timeline"] is None:
                        return {"data":[dict(status="blocked",version=current)],"error":None}
                    # Build the complete transaction before publishing either
                    # row. The actual SQL atomicity is separately exercised.
                    changed=json.loads(json.dumps(first_rows[board]))
                    row=changed.setdefault(kind,{"revision":0,"removed":False,"payload":{field:[],"u":0}})
                    retained=None
                    if c["kind"]=="move_inbox_to_timeline":
                        assert set(c)=={"kind","id"} and row["revision"]>0
                        item=next(x for x in row["payload"]["items"] if x["id"]==c["id"])
                        retained=json.loads(json.dumps(item))
                        row["payload"]["items"].remove(item)
                        destination=changed.setdefault("timeline",{"revision":0,"removed":False,"payload":{"notes":[],"u":0}})
                        destination["payload"]["notes"].append(dict(id=op,t=item["t"],ts=item.get("day") or "2026-12-08T12:00",done=False,loc=item.get("loc","")))
                        destination["revision"]+=1;destination["payload"]["u"]=max(destination["payload"]["u"]+1,10000)
                    else:
                        if c["kind"]=="append_inbox_batch":
                            assert set(c)=={"kind","id","items"} and c["id"]==c["items"][0]["id"]
                            added=[dict(id=x["id"],t=x["text"]) for x in c["items"]]
                        else:
                            assert set(c)=={"kind","id","text"}
                            item=dict(id=c["id"],t=c["text"])
                            if kind=="timeline":item.update(ts="2026-12-08T12:00",done=False,loc="")
                            added=[item]
                        assert not ({x["id"] for x in added}&{x["id"] for x in row["payload"][field]})
                        row["payload"][field].extend(added)
                    row["revision"]+=1;row["payload"]["u"]=max(row["payload"]["u"]+1,10000)
                    first_rows[board]=changed
                    receipts[op]={"request":json.loads(json.dumps(args)),"version":current+1,"retained":retained}
                    if dropped in first_drop_after:
                        first_drop_after.remove(dropped)
                        return {"data":None,"error":{"message":"Synthetic first-use acknowledgment lost"}}
                    return {"data":[dict(status="applied",version=current+1)],"error":None}
                if name in ("read_ancillary","change_ancillary","read_record_labels","read_special_details","read_record_editor","read_record_layout","read_private_fields","private_record","read_board_extras","read_wishlist","read_board_activity"):
                    assert owner==FIRST and board==MIXED and (owner,board) not in held_scopes
                    e,v,_=db.execute("select * from wf_activation.read_lifecycle(%s)",(board,)).fetchone()
                    current=v+len(ancillary_receipts)+sum(1 for x in private_receipts.values() if x["applied"])
                    if name=="read_private_fields":
                        key=args["p_record"]
                        record=next(x for x in ancillary_records["recordState"]["records"] if x["id"]==key)
                        assert not record["trashed"]
                        values=private_values.get(key,{})
                        slots=[dict(slot=k,label=values.get("custom:"+k.split(":")[1]+":label") if k.startswith("custom:") else None,filled=bool(value)) for k,value in values.items()]
                        flags=custom_flags.get(key,[])
                        custom=dict(add=key in private_values and len(flags)<100,remove=list(range(len(flags))),
                            protect=[i for i,v in enumerate(flags) if v==0])
                        return {"data":[dict(owner_id=owner,board_id=board,epoch=str(e),revision=current,
                          payload=dict(id=key,revision=record["revision"],slots=slots,custom=custom))],"error":None}
                    if name=="private_record":
                        assert args["p_epoch"]==str(e)
                        op=args["p_operation"]
                        value=args["p_value"]
                        binding={k:args[k] for k in ("p_base","p_record","p_slot")}
                        if op in private_receipts:
                            old=private_receipts[op]
                            assert old["binding"]==binding and value is None
                            return {"data":[dict(status="replayed" if old["applied"] else "blocked",
                                version=old["version"] if old["applied"] else current)],"error":None}
                        if value is None:
                            private_receipts[op]=dict(binding=binding,applied=False,version=current)
                            return {"data":[dict(status="blocked",version=current)],"error":None}
                        if args["p_slot"] in private_drop_before:
                            private_drop_before.remove(args["p_slot"])
                            return {"data":None,"error":{"message":"Synthetic uncommitted private request"}}
                        assert args["p_base"]==current
                        key,slot=args["p_record"],args["p_slot"]
                        if slot.startswith("create:"):
                            assert key not in record_editors and key[4:] not in record_order["vault"]
                            entry=json.loads(value)
                            record_editors[key]={"title":entry["title"],"folder":entry["folder"]}
                            private_values[key]={"cred_"+k:v for k,v in entry["fields"].items() if k not in ("kind","ctry")}
                            custom_flags[key]=[]
                            record_order["vault"].append(key[4:])
                            ancillary_records["recordState"]["records"].append(dict(id=key,revision=1,trashed=False,starred=None))
                            ancillary_records["recordState"]["records"].sort(key=lambda r:r["id"])
                        else:
                            values=private_values[key]
                            flags=custom_flags[key]
                            if slot=="custom:add":
                                entry=json.loads(value)
                                i=len(flags)
                                values[f"custom:{i}:label"]=entry["l"]
                                values[f"custom:{i}:value"]=entry["v"]
                                flags.append(entry["s"])
                            elif slot.endswith(":protect"):
                                i=int(slot.split(":")[1])
                                assert value=="protect" and flags[i]==0
                                flags[i]=1
                            elif slot.endswith(":remove"):
                                i=int(slot.split(":")[1])
                                assert value=="remove"
                                fields=[(values.pop(f"custom:{k}:label"),values.pop(f"custom:{k}:value")) for k in range(len(flags))]
                                fields.pop(i)
                                flags.pop(i)
                                for k,(label,content) in enumerate(fields):
                                    values[f"custom:{k}:label"]=label
                                    values[f"custom:{k}:value"]=content
                            else:
                                assert slot in values
                                values[slot]=value
                            record=next(x for x in ancillary_records["recordState"]["records"] if x["id"]==key)
                            record["revision"]+=1
                        private_receipts[op]=dict(binding=binding,applied=True,version=current+1)
                        if args["p_slot"] in private_drop_after:
                            private_drop_after.remove(args["p_slot"])
                            return {"data":None,"error":{"message":"Synthetic lost private acknowledgement"}}
                        return {"data":[dict(status="applied",version=current+1)],"error":None}
                    if name=="read_board_activity":
                        routines=[]
                        places=[]
                        for d in board_extras["routines"]:
                            a=activity_state.get(d["id"],{"revision":0,"done":False,"streak":0,"recent":[]})
                            routines.append(dict(id=d["id"],name=d["name"],revision=a["revision"],state=dict(
                                done=a["done"],streak=a["streak"],recent=a["recent"],scheduled=True,
                                canComplete=not a["done"],canReopen=a["done"])))
                        for d in board_extras["places"]:
                            a=activity_state.get(d["id"],{"revision":0,"plan":None,"askedDate":None,"done":{}})
                            items=[dict(id=i["id"],text=i["t"],done=a["done"].get(i["id"],False)) for i in d["items"]]
                            due=d.get("ask") is not None and a["askedDate"]!=activity_day and a["plan"]!=activity_day
                            places.append(dict(id=d["id"],name=d["name"],revision=a["revision"],state=dict(
                                plan=a["plan"],askedDate=a["askedDate"],items=items,canPlan=a["plan"] is None,
                                canUnplan=a["plan"]==activity_day,canReset=any(i["done"] for i in items),canYes=due,canNo=due)))
                        return {"data":[dict(owner_id=owner,board_id=board,epoch=str(e),revision=current,
                            payload=dict(day=activity_day,routines=routines,places=places))],"error":None}
                    if name=="read_wishlist":
                        return {"data":[dict(owner_id=owner,board_id=board,epoch=str(e),revision=current,payload={"items":json.loads(json.dumps(wishlist))})],"error":None}
                    if name=="read_board_extras":
                        return {"data":[dict(owner_id=owner,board_id=board,epoch=str(e),revision=current,payload=json.loads(json.dumps(board_extras)))],"error":None}
                    if name=="read_special_details":
                        return {"data":[dict(owner_id=owner,board_id=board,epoch=str(e),revision=current,
                                             payload=json.loads(json.dumps(special_details)))],"error":None}
                    if name=="read_record_layout":
                        active={r["id"] for r in ancillary_records["recordState"]["records"] if not r["trashed"]}
                        names={n.lower():n for n in ["Unsorted"]+custom_folders}
                        members=ancillary_records["recordState"]["records"]
                        for member in members:
                            name=record_editors[member["id"]].get("folder") or "Unsorted"
                            names.setdefault(name.lower(),name)
                        folders=[]
                        for key,n in names.items():
                            subset=[m for m in members if (record_editors[m["id"]].get("folder") or "Unsorted").lower()==key]
                            folders.append(dict(id=key,name=n,custom=n in custom_folders,hue=folder_hues.get(key,""),
                                active=sum(not m["trashed"] for m in subset),trash=sum(m["trashed"] for m in subset),
                                managed=key!="unsorted"))
                        layout={k:[prefix+v for v in record_order[k] if prefix+v in active] for k,prefix in (("chat","__c:"),("vault","__v:"))}
                        layout["folders"]=folders
                        return {"data":[dict(owner_id=owner,board_id=board,epoch=str(e),revision=current,payload=layout)],"error":None}
                    if name=="read_record_editor":
                        key=args["p_record"]
                        record=next(x for x in ancillary_records["recordState"]["records"] if x["id"]==key)
                        assert not record["trashed"]
                        detail=dict(id=key,revision=record["revision"],fields=dict(record_editors[key]))
                        if key in address_shapes: detail["addressShape"]=address_shapes[key]
                        return {"data":[dict(owner_id=owner,board_id=board,epoch=str(e),revision=current,payload=detail)],"error":None}
                    if name=="read_record_labels":
                        return {"data":[dict(owner_id=owner,board_id=board,epoch=str(e),revision=current,
                          payload=[{"id":key,"label":record_editors[key]["title"]} for key in sorted(record_editors)])],"error":None}
                    if name=="read_ancillary":
                        live=ancillary_records["liveGroups"]
                        memberships=ancillary_records["assignments"][0]["groups"]
                        ancillary_records["archiveReady"]=[g for g in live if g not in memberships or any(x!=g and x in live for x in memberships)]
                        ancillary_records["restoreReady"]=[g["id"] for g in ancillary_records["groups"] if g["id"] not in live]
                        return {"data":[dict(owner_id=owner,board_id=board,epoch=str(e),revision=current,
                                             payload=json.loads(json.dumps(ancillary_records)))],"error":None}
                    assert args["p_epoch"]==str(e)
                    op=args["p_operation"]
                    if op in ancillary_receipts:
                        old=ancillary_receipts[op]
                        assert old["request"]==args
                        return {"data":[dict(status="replayed",version=old["version"])],"error":None}
                    if args["p_base"]!=current:
                        return {"data":[dict(status="conflict",version=current)],"error":None}
                    c=args["p_change"]
                    category="goals" if c["kind"].endswith("_goal") else "groups"
                    records=ancillary_records[category]
                    if c["kind"] in ("set_routine_done","set_place_check","set_place_plan","reset_place_checks","answer_place_checkin"):
                        kind=c["kind"]
                        assert c["day"]==activity_day
                        if kind=="set_routine_done":
                            a=activity_state.setdefault(c["id"],{"revision":0,"done":False,"streak":0,"recent":[]})
                            assert a["revision"]==c["base"] and a["done"]!=c["on"]
                            if c["on"]:
                                a["prev"]=a["streak"]
                                a["streak"]+=1
                                a["recent"].append(activity_day)
                            else:
                                a["streak"]=a.pop("prev")
                                a["recent"].remove(activity_day)
                            a["done"]=c["on"]
                        else:
                            d=next(x for x in board_extras["places"] if x["id"]==c["id"])
                            a=activity_state.setdefault(c["id"],{"revision":0,"plan":None,"askedDate":None,"done":{}})
                            assert a["revision"]==c["base"]
                            if kind=="set_place_check":
                                assert any(i["id"]==c["item"] for i in d["items"])
                                if c["on"]: a["done"][c["item"]]=True
                                else: a["done"].pop(c["item"])
                            elif kind=="reset_place_checks":
                                for i in d["items"]:
                                    if a["done"].get(i["id"]): a["done"].pop(i["id"])
                            elif kind=="set_place_plan": a["plan"]=activity_day if c["on"] else None
                            else:
                                a["askedDate"]=activity_day
                                if c["on"]: a["plan"]=activity_day
                        a["revision"]+=1
                    elif c["kind"] in ("create_wish","set_wish_shop","edit_wish_detail","set_wish_done","remove_wish"):
                        if c["kind"]=="create_wish":
                            assert not any(x["id"]==c["id"] for x in wishlist)
                            wishlist.append(dict(id=c["id"],owner="wf",t=c["t"],shop=c["shop"],done=False,need="",notes=""))
                        else:
                            item=next(x for x in wishlist if x["id"]==c["id"])
                            allowed={"wf":{"set_wish_shop","edit_wish_detail","set_wish_done","remove_wish"},
                                     "cost":{"set_wish_shop","edit_wish_detail"},"sent":{"edit_wish_detail","set_wish_done","remove_wish"}}
                            assert c["kind"] in allowed.get(item["owner"],set()),c
                            if c["kind"]=="set_wish_shop": item["shop"]=c["shop"]
                            elif c["kind"]=="edit_wish_detail": item.update(need=c["need"],notes=c["notes"])
                            elif c["kind"]=="set_wish_done": item["done"]=c["on"]
                            else: wishlist.remove(item)
                    elif c["kind"] in ("create_board_extra","edit_board_extra","remove_board_link","append_routine_link","edit_routine_link","remove_routine_link","append_place_item","edit_place_item"):
                        section=c["section"]
                        a=board_extras[section]
                        if c["kind"]=="create_board_extra":
                            assert not any(x["id"]==c["id"] for x in a)
                            item=json.loads(json.dumps(c["value"]))
                            if section=="places": item.update(coords=None,ask=None)
                            a.append(item)
                        else:
                            item=next(x for x in a if x["id"]==c["id"])
                            if c["kind"]=="edit_board_extra": item[c["field"]]=c["value"]
                            elif c["kind"]=="remove_board_link": a.remove(item)
                            elif c["kind"]=="append_routine_link": item["links"].append(c["value"])
                            elif c["kind"]=="edit_routine_link": item["links"][c["position"]]=c["value"]
                            elif c["kind"]=="remove_routine_link": item["links"].pop(c["position"])
                            elif c["kind"]=="append_place_item": item["items"].append(c["value"])
                            else: next(x for x in item["items"] if x["id"]==c["value"]["id"])["t"]=c["value"]["t"]
                    elif c["kind"] in ("append_timeline","append_inbox","append_inbox_batch","set_timeline_done","set_timeline_loc","edit_timeline_text","edit_inbox_text","delete_timeline","delete_inbox","set_inbox_day","set_inbox_loc","move_inbox_to_timeline"):
                        k="timeline" if c["kind"] in ("append_timeline","set_timeline_done","set_timeline_loc","edit_timeline_text","delete_timeline") else "inbox"
                        state=ancillary_records["specialState"][k]
                        details=special_details[k]
                        if c["kind"]=="append_inbox_batch":
                            assert set(c)=={"kind","id","items"} and c["id"]==c["items"][0]["id"]
                            assert len(c["items"])>=2 and not ({x["id"] for x in c["items"]}&{x["id"] for x in details})
                            details.extend(dict(id=x["id"],text=x["text"],loc="",day="") for x in c["items"])
                        elif c["kind"].startswith("append_"):
                            assert set(c)=={"kind","id","text"} and not any(x["id"]==c["id"] for x in details)
                            item={"id":c["id"],"text":c["text"],"loc":""}
                            if k=="timeline": item.update(ts="2026-12-07T12:00",done=False)
                            else: item["day"]=""
                            details.append(item)
                        else:
                            item=next(x for x in details if x["id"]==c["id"])
                            if c["kind"]=="set_timeline_done": item["done"]=c["on"]
                            elif c["kind"]=="set_inbox_day": item["day"]=c["day"]
                            elif c["kind"] in ("set_inbox_loc","set_timeline_loc"): item["loc"]=c["loc"]
                            elif c["kind"] in ("edit_timeline_text","edit_inbox_text"): item["text"]=c["text"]
                            elif c["kind"] in ("delete_timeline","delete_inbox"): details.remove(item)
                            else:
                                assert c["kind"]=="move_inbox_to_timeline" and set(c)=={"kind","id"}
                                details.remove(item)
                                special_details["timeline"].append({"id":op,"text":item["text"],"ts":item["day"] or "2026-12-07T12:00","loc":item["loc"],"done":False})
                                t=ancillary_records["specialState"]["timeline"]
                                t["revision"]+=1
                                t["items"]=[dict(id=x["id"],done=x["done"]) for x in special_details["timeline"]]
                        state["revision"]+=1
                        state["items"]=[dict(id=x["id"],done=x["done"]) if k=="timeline" else dict(id=x["id"]) for x in details]
                    elif c["kind"] in ("rename_record_folder","remove_record_folder"):
                        renaming=c["kind"]=="rename_record_folder"
                        assert set(c)==({"kind","id","name","active","trash"} if renaming else {"kind","id","active","trash"})
                        dest=c.get("name","")
                        members=[m for m in ancillary_records["recordState"]["records"]
                            if record_editors[m["id"]].get("folder","").lower()==c["id"]]
                        assert sum(not m["trashed"] for m in members)==c["active"]
                        assert sum(m["trashed"] for m in members)==c["trash"]
                        old=next((i for i,n in enumerate(custom_folders) if n.lower()==c["id"]),None)
                        if old is not None:
                            if renaming: custom_folders[old]=dest
                            else: custom_folders.pop(old)
                        elif renaming: custom_folders.append(dest)
                        old_hue=folder_hues.pop(c["id"],None)
                        if old_hue is not None and renaming: folder_hues[dest.lower()]=old_hue
                        for member in members:
                            record_editors[member["id"]]["folder"]=dest
                            member["revision"]+=1
                    elif c["kind"] in ("create_record_folder","set_record_folder_hue","swap_records"):
                        if c["kind"]=="create_record_folder":
                            assert set(c)=={"kind","id"} and c["id"].lower() not in {n.lower() for n in custom_folders+["Unsorted"]}
                            custom_folders.append(c["id"])
                        elif c["kind"]=="set_record_folder_hue":
                            assert set(c)=={"kind","id","value"} and c["id"] in {n.lower() for n in custom_folders+["Unsorted"]}
                            if c["value"]: folder_hues[c["id"]]=c["value"]
                            else: folder_hues.pop(c["id"],None)
                        else:
                            assert set(c)=={"kind","id","peer"}
                            kind="chat" if c["id"].startswith("__c:") else "vault"
                            order=record_order[kind]
                            first=order.index(c["id"][4:])
                            second=order.index(c["peer"][4:])
                            assert abs(first-second)==1
                            order[first],order[second]=order[second],order[first]
                    elif c["kind"] in ("create_chat","create_vault"):
                        kind="chat" if c["kind"]=="create_chat" else "vault"
                        assert ancillary_records["recordCreate"][kind] and c["id"] not in record_editors
                        assert c["id"].startswith("__c:" if kind=="chat" else "__v:")
                        UUID(c["id"][4:])
                        assert c["id"][4:] not in record_order[kind]
                        record_order[kind].append(c["id"][4:])
                        entry={"title":c["title"],"folder":c["folder"]}
                        if kind=="chat":
                            assert set(c)=={"kind","id","title","folder","url"}
                            entry.update(url=c["url"],tag="",hue="")
                        elif c["category"]=="prompt":
                            assert set(c)=={"kind","id","category","title","folder","note","tool","body"}
                            entry.update(note=c["note"],body=c["body"])
                        elif c["category"]=="addr":
                            assert set(c)=={"kind","id","category","title","folder","country","address"}
                            expected={"JP":{"last","first","last_kana","first_kana","postal_code","prefecture","city","street","building","romaji","ph","note"},
                                      "IN":{"name","house","street","city","district","state","pin","ph","note"}}
                            assert c["country"] in expected and set(c["address"])==expected[c["country"]]
                            assert all(isinstance(v,str) for v in c["address"].values())
                            entry.update({"addr_"+k:v for k,v in c["address"].items()})
                            address_shapes[c["id"]]=c["country"]
                        else:
                            assert set(c)=={"kind","id","category","title","folder","note","url"}
                            entry.update(note=c["note"],url=c["url"])
                        record_editors[c["id"]]=entry
                        ancillary_records["recordState"]["records"].append(dict(id=c["id"],revision=1,trashed=False,starred=False if kind=="chat" else None))
                        ancillary_records["recordState"]["records"].sort(key=lambda r:r["id"])
                    elif c["kind"] in ("restore_record","trash_record","set_chat_star","edit_record"):
                        record=next(x for x in ancillary_records["recordState"]["records"] if x["id"]==c["id"])
                        if c["kind"]=="restore_record":
                            assert set(c)=={"kind","id"} and record["trashed"]
                            record["trashed"]=False
                        elif c["kind"]=="trash_record":
                            assert set(c)=={"kind","id"} and not record["trashed"]
                            record["trashed"]=True
                        elif c["kind"]=="edit_record":
                            assert set(c)=={"kind","id","field","value"} and not record["trashed"]
                            assert c["field"] in record_editors[c["id"]]
                            record_editors[c["id"]][c["field"]]=c["value"]
                        else:
                            assert set(c)=={"kind","id","on"} and not record["trashed"] and record["starred"]!=c["on"]
                            record["starred"]=c["on"]
                        record["revision"]+=1
                    elif c["kind"]=="set_lead":
                        assert set(c)=={"id","kind","item"}
                        leads=ancillary_records["leads"]
                        assert c["item"] in (ITEM,None)
                        if c["item"] is None:
                            del leads[c["id"]]
                        else:
                            assert c["id"] in ancillary_records["assignments"][0]["goals"]
                            leads[c["id"]]=ITEM
                        ancillary_records["assignments"][0]["leadGoals"]=sorted(k for k,v in leads.items() if v==ITEM)
                    elif c["kind"] in ("add_goal_link","attach_goal_chat","set_link_off","edit_goal_link","remove_goal_link"):
                        links=next(g["links"] for g in ancillary_records["goalDetails"] if g["id"]==c["id"])
                        if c["kind"]=="add_goal_link":
                            assert set(c)=={"id","kind","link","name","url"}
                            links.append(dict(id=c["link"],title=c["name"],url=c["url"],kind="web",off=False,linked=False))
                        elif c["kind"]=="attach_goal_chat":
                            assert set(c)=={"id","kind","link","source","sourceRevision"}
                            UUID(c["link"].removeprefix("gl_"))
                            source=next((x for x in ancillary_records["recordState"]["records"] if x["id"]==c["source"]),None)
                            if not source or not c["source"].startswith("__c:") or source["trashed"] or source["revision"]!=c["sourceRevision"]:
                                return {"data":[dict(status="blocked",version=current)],"error":None}
                            fields=record_editors[c["source"]]
                            url=fields["url"]
                            parsed=urlsplit(url)
                            if parsed.scheme not in ("http","https") or not parsed.hostname or any(
                                l["id"]==c["link"] or l["url"]==url or goal_chat_sources.get((c["id"],l["id"]))==c["source"] for l in links):
                                return {"data":[dict(status="blocked",version=current)],"error":None}
                            host=parsed.hostname.lower()
                            kind="code" if host=="code.claude.com" or host=="claude.ai" and (parsed.path=="/code" or parsed.path.startswith("/code/")) else "chat" if host=="claude.ai" else "web"
                            links.append(dict(id=c["link"],title=fields["title"],url=url,kind=kind,off=False,linked=True))
                            goal_chat_sources[(c["id"],c["link"])]=c["source"]
                        elif c["kind"]=="edit_goal_link":
                            assert set(c)=={"id","kind","link","name","url"}
                            item=next(l for l in links if l["id"]==c["link"])
                            assert item["kind"]=="web" and not item["linked"]
                            item.update(title=c["name"],url=c["url"])
                        elif c["kind"]=="remove_goal_link":
                            assert set(c)=={"id","kind","link"}
                            links.remove(next(l for l in links if l["id"]==c["link"]))
                            goal_chat_sources.pop((c["id"],c["link"]),None)
                        else:
                            assert set(c)=={"id","kind","link","off"}
                            next(l for l in links if l["id"]==c["link"])["off"]=c["off"]
                    elif c["kind"]=="set_group_archived":
                        assert set(c)=={"id","kind","on"}
                        live=ancillary_records["liveGroups"]
                        if c["on"]:
                            assert c["id"] in ancillary_records["archiveReady"]
                            live.remove(c["id"])
                        else:
                            assert c["id"] in ancillary_records["restoreReady"]
                            live.append(c["id"])
                    elif c["kind"].startswith("rename_"):
                        target=next(x for x in records if x["id"]==c["id"])
                        assert set(c)=={"id","kind","name"} and target["name"]!=c["name"]
                        target["name"]=c["name"]
                    elif c["kind"].startswith("create_"):
                        assert set(c)=={"id","kind","name"} and not any(x["id"]==c["id"] for x in records)
                        records.append({"id":c["id"],"name":c["name"]})
                        if category=="groups": ancillary_records["liveGroups"].append(c["id"])
                        else: ancillary_records["goalDetails"].append({"id":c["id"],"links":[]})
                    else:
                        assert c["kind"] in ("set_goal","set_group") and set(c)=={"id","kind","item","on"}
                        assert c["item"]==ITEM and any(x["id"]==c["id"] for x in records)
                        values=ancillary_records["assignments"][0][category]
                        assert (c["id"] in values)!=c["on"]
                        if c["on"]: values.append(c["id"])
                        else: values.remove(c["id"])
                    ancillary_receipts[op]={"request":args.copy(),"version":current+1}
                    if c["kind"] in ancillary_drop_reply:
                        ancillary_drop_reply.remove(c["kind"])
                        return {"data":None,"error":{"message":"Synthetic lost ancillary acknowledgment"}}
                    return {"data":[dict(status="applied",version=current+1)],"error":None}
                if name in ("read_entry","read_lifecycle"):
                    stmt="select * from wf_activation.read_entry(%s,%s)" if name=="read_entry" else "select * from wf_activation.read_lifecycle(%s)"
                    values=(board,args["p_item"]) if name=="read_entry" else (board,)
                    return {"data":[dict(epoch=str(e),revision=v,payload=p) for e,v,p in db.execute(stmt,values)],"error":None}
                if name=="change_lifecycle":
                    status,version=db.execute("select * from wf_activation.change_lifecycle(%s,%s,%s,%s,%s::jsonb)",
                        (board,args["p_epoch"],args["p_operation"],args["p_base"],json.dumps(args["p_change"]))).fetchone()
                elif name=="apply_roadmap":
                    status,version,at=db.execute("select * from wf_activation.apply_roadmap(%s,%s,%s,%s,%s,%s,%s)",
                        (board,args["p_epoch"],args["p_seq"],args["p_item"],args["p_sub"],args["p_base"],args["p_kind"])).fetchone()
                    return {"data":[dict(status=status,version=version,at=at.isoformat() if at else None)],"error":None}
                else:
                    assert name in ("complete","edit_task","edit_advanced"),name
                    tail=args["p_done"] if name=="complete" else json.dumps(args["p_change"])
                    cast="" if name=="complete" else "::jsonb"
                    status,version=db.execute(f"select * from wf_activation.{name}(%s,%s,%s,%s,%s,%s,%s{cast})",
                        (board,args["p_item"],args["p_epoch"],args["p_operation"],args["p_base"],args["p_sub"],tail)).fetchone()
                if board==MIXED and name in ("edit_task","edit_advanced") and args["p_change"]["kind"] in mixed_drop_reply:
                    assert status=="applied"
                    mixed_drop_reply.remove(args["p_change"]["kind"])
                    # Return normally to commit the transaction while losing
                    # the acknowledgment at the synthetic network boundary.
                    return {"data":None,"error":{"message":"Synthetic lost edit acknowledgment"}}
                return {"data":[dict(status=status,version=version)],"error":None}
        page.expose_function("fixtureMountRpc",rpc);page.goto("http://localhost/")
        return context,page
    def saved(owner=FIRST,board=BOARD):
        with connect("fixture_admin") as db:
            return db.execute("""select e.revision,e.payload,i.revision from wf_activation.entries e
                join wf_activation.inventory i using(user_id,board_id)
                where e.user_id=%s and e.board_id=%s and e.item_key=%s""",(owner,board,ITEM)).fetchone()
    def status(page,value):
        expect(page.locator("#revision-mount-status")).to_have_text(value)
    def click(page,label):
        page.locator("#revisionMountHost").get_by_role("button",name=label,exact=True).click()
    def read_key(page,key):
        return page.evaluate("k=>localStorage.getItem(k)",key)
    def root(page):
        return page.locator('#bsBody [data-sid="root"] [data-act="subtoggle"]')
    def select_board(page,board):
        page.locator("#boardBtn").click()
        page.locator('#boardMenu [data-board="'+board+'"]').click()
    def writes():
        return [c for c in calls if c[1] in ("complete","edit_task","edit_advanced","change_lifecycle","apply_roadmap")]
    desktop,pc=device(True);mobile,phone=device()
    try:
        status(pc,"Review retained legacy evidence before editing. Original queues remain unchanged.")
        status(phone,"Synced · board revision 1")
        assert not writes() and read_key(pc,legacy_key)==original and read_key(pc,prior_key)==prior
        evidence=pc.locator("#revision-handoff-evidence textarea").input_value()
        assert "Original offline draft" in evidence and "older" in evidence and "Owner B evidence" not in evidence
        expect(pc.locator("#revisionMountHost").get_by_role("button",name="Add project",exact=True)).to_be_disabled()
        click(pc,"Keep saved board; retain legacy evidence")
        status(pc,"Synced · board revision 1")
        assert read_key(pc,legacy_key)==original and read_key(pc,prior_key)==prior
        # A legacy tab writing after review invalidates admission before dispatch.
        changed=original.replace("Original offline draft","Later legacy draft")
        pc.evaluate("([k,v])=>localStorage.setItem(k,v)",[legacy_key,changed])
        click(pc,"Sync board")
        status(pc,"Review retained legacy evidence before editing. Original queues remain unchanged.")
        click(pc,"Keep saved board; retain legacy evidence")
        status(pc,"Synced · board revision 1")
        assert not writes() and read_key(pc,legacy_key)==changed
        # Actual Roadmap handler through the mounted hub; no unsupported ack.
        stamp="2026-11-30T00:00:00Z"
        with connect("fixture_admin") as db:
            db.execute("""insert into wf_activation.roadmap_requests(user_id,board_id,epoch,seq,item_key,sub_id,base,kind)
                values(%s,%s,%s,'901',%s,'root',1,'task.done')""",(FIRST,BOARD,EPOCH,ITEM))
        pending.extend([dict(seq="900",kind="request.created"),dict(seq="901",kind="task.done",from_app="rm",to_app="wf",
            created_at=stamp,src_addr=dict(board_id=BOARD,item_key=ITEM,sub_id="root"),
            payload=dict(at=stamp,observed_revision=1,enrollment_epoch=str(EPOCH)))])
        click(pc,"Review Roadmap deliveries")
        expect(pc.locator("#revisionMountHost").get_by_role("button",name="Review Roadmap deliveries")).to_be_enabled()
        status(pc,"Synced · board revision 2")
        assert acks[-1]["p_seq"]=="901" and defers[-1]["p_seq"]=="900" and saved()[1]["subtasks"][0]["done"]
        pending.clear()
        click(pc,"Open Owner A project")
        root(pc).click();status(pc,"Synced · board revision 3")
        assert saved()[1]["subtasks"][0]["done"] is False
        pc.locator('#bsBody [data-sid="root"] [data-act="subchild"]').click()
        pc.locator("dialog.wf-writer .wf-writer-input").fill("Nested child")
        pc.locator("dialog.wf-writer").get_by_role("button",name="Save",exact=True).click()
        expect(pc.locator("dialog.wf-writer")).to_have_count(0)
        status(pc,"Synced · board revision 4")
        child=saved()[1]["subtasks"][-1]["id"]
        assert saved()[1]["subtasks"][-1]["parentId"]=="root"
        pc.locator('#bsBody [data-act="rename"]').fill("Renamed A project")
        pc.locator('#bsBody [data-act="rename"]').press("Tab")
        status(pc,"Synced · board revision 5")
        click(phone,"Sync board");status(phone,"Synced · board revision 5")
        click(phone,"Open Renamed A project")
        # Same mounted board coordinates lifecycle and advanced task intents.
        desktop.set_offline(True);status(pc,"Offline · saved board revision 5")
        before=len(writes())
        pc.locator('#bsBody [data-sid="'+child+'"] [data-act="subtoggle"]').click()
        expect(pc.locator("#revision-mount-status")).to_contain_text("Pending")
        op=json.loads(read_key(pc,qkey))["operations"][0]
        assert op["intent"]["field"]=="advanced" and op["intent"]["sub"]==child
        assert len(writes())==before
        pc.reload();expect(pc.locator("#revision-mount-status")).to_contain_text("Pending")
        assert json.loads(read_key(pc,qkey))["operations"][0]==op
        expect(pc.locator("#revisionMountHost").get_by_role("button",name="Add project")).to_be_disabled()
        phone.locator('#bsBody [data-act="obj"]').fill("New objective")
        phone.locator('#bsBody [data-act="obj"]').press("Tab")
        status(phone,"Synced · board revision 6")
        desktop.set_offline(False)
        expect(pc.locator("#revision-mount-status")).to_contain_text("Review needed.")
        assert json.loads(read_key(pc,qkey))["operations"][0]["id"]==op["id"]
        click(pc,"Keep saved board");status(pc,"Synced · board revision 6")
        click(pc,"Open Renamed A project")
        pc.locator('#bsBody [data-sid="'+child+'"] [data-act="subtoggle"]').click()
        status(pc,"Synced · board revision 7")
        root(pc).click();status(pc,"Synced · board revision 8")
        pc.locator('#bsBody [data-run-kind="repeat"]').click();status(pc,"Synced · board revision 9")
        pc.locator('#bsBody [data-run-kind="nextRun"]').click();status(pc,"Synced · board revision 10")
        rev,p,b=saved()
        assert b==10 and len(p["checklistRuns"])==1 and p["notes"]=="Retain notes: Owner A project"
        assert p["subtasks"][0]["rating"]==4 and p["objective"]=="New objective"
        # No trusted CC credential is present in the production-shaped browser.
        before=len(calls);assert pc.evaluate("WF_CC_SYNC.now()")["status"]=="review";assert len(calls)==before
        pc.locator('#bsHead [data-hact="bclose"]').click()
        select_board(pc,RESERVED);status(pc,"Reserved board · revision 0")
        click(pc,"Create reserved board");status(pc,"Synced · board revision 1")
        click(pc,"Add project")
        pc.locator("#addName").fill("Reserved project")
        pc.locator("#addSave").click();status(pc,"Synced · board revision 2")
        select_board(pc,BOARD);status(pc,"Synced · board revision 10")
        # Same-owner token refresh retains queues; account switch clears old view.
        pc.evaluate("owner=>fixtureAuth(owner,'TOKEN_REFRESHED')",FIRST)
        status(pc,"Synced · board revision 10")
        pc.evaluate("owner=>fixtureAuth(owner)",SECOND)
        status(pc,"Review retained legacy evidence before editing. Original queues remain unchanged.")
        expect(pc.locator("#revisionMountHost")).not_to_contain_text("Renamed A project")
        assert "Owner B evidence" in pc.locator("#revision-handoff-evidence textarea").input_value()
        assert "Later legacy draft" not in pc.locator("#revision-handoff-evidence textarea").input_value()
        assert saved(SECOND)[0]==1 and read_key(pc,legacy_key)==changed
        pc.evaluate("owner=>fixtureAuth(owner)",FIRST)
        status(pc,"Synced · board revision 10")
        assert saved()[1]==p and read_key(pc,prior_key)==prior
        # A newly held disposition must never start a legacy writer or
        # re-enable edits from the already-mounted offline snapshot.
        held_scopes.add((FIRST,BOARD))
        before=len(writes());queue_before=read_key(pc,qkey)
        click(pc,"Sync board")
        expect(pc.locator("#revision-mount-status")).to_contain_text("Revision sync held")
        expect(pc.locator("#revisionMountHost").get_by_role("button",name="Add project")).to_be_disabled()
        desktop.set_offline(True)
        expect(pc.locator("#revisionMountHost").get_by_role("button",name="Add project")).to_be_disabled()
        assert len(writes())==before and read_key(pc,qkey)==queue_before
        held_scopes.clear();desktop.set_offline(False)
        status(pc,"Synced · board revision 10")
        assert len(writes())==before and read_key(pc,legacy_key)==changed
        assert pc.evaluate("window.fixtureLegacyCalls")==0
        assert pc.evaluate("typeof window.__wfSb.from")== "undefined"
        # The board picker combines enrolled and ordinary names. Only an
        # explicit ordinary-board admission opens the existing legacy view.
        select_board(pc,"ordinary-board")
        expect(pc.locator("#revisionMountHost")).to_have_count(0)
        expect(pc.locator("#appsActive")).to_contain_text("Ordinary project")
        assert pc.evaluate("window.fixtureLegacyCalls")>0
        assert pc.evaluate("typeof window.__wfSb.from")=="undefined"
        # A freshly admitted ordinary board can be reopened from the
        # original cache without any network permit. Exercise the real
        # checklist handler and inspect its original scoped outbox.
        ordinary_cache="wf_cache:"+FIRST+":ordinary-board"
        ordinary_queue="wf_outbox:"+FIRST+":ordinary-board"
        ordinary_hint="wf_ordinary_draft_v1:"+json.dumps([FIRST,"ordinary-board"],separators=(",",":"))
        pc.wait_for_function("k=>!!localStorage.getItem(k)",arg=ordinary_cache)
        assert json.loads(read_key(pc,ordinary_hint))["owner"]==FIRST
        # The actual board menu creates a new empty ordinary board only
        # after the target's fresh disposition and confirmed RPC.
        pc.locator("#boardBtn").click()
        expect(pc.locator("#bmNew")).to_be_enabled()
        pc.once("dialog",lambda d:d.accept("ordinary-new"))
        pc.locator("#bmNew").click()
        expect(pc.locator("#boardName")).to_have_text("ordinary-new")
        expect(pc.locator("#cloudPill")).to_contain_text("Synced")
        new_cache="wf_cache:"+FIRST+":ordinary-new"
        pc.wait_for_function("k=>!!localStorage.getItem(k)",arg=new_cache)
        assert (FIRST,"ordinary-new") in ordinary_created
        new_before=read_key(pc,new_cache)
        # Pending local evidence prevents a retirement dispatch.
        # A retained week draft selection is not an active outbox item,
        # but still constitutes evidence that must not be discarded.
        confirm_key="wf_week_draft_selection:"+json.dumps([FIRST,"ordinary-new"],separators=(",",":"))
        retained_selection='[[null,"@blank"]]'
        pc.evaluate("([k,v])=>localStorage.setItem(k,v)",[confirm_key,retained_selection])
        before_lifecycle=len([c for c in calls if c[1]=="ordinary_lifecycle"])
        pc.locator("#boardBtn").click()
        expect(pc.locator('[data-delboard="ordinary-new"]')).to_be_enabled()
        pc.once("dialog",lambda d:d.accept())
        pc.locator('[data-delboard="ordinary-new"]').click()
        expect(pc.locator("#toast")).to_have_text("Board change held: local recovery evidence retained.")
        expect(pc.locator("#revisionMountHost")).to_have_count(0)
        expect(pc.locator("#cloudPill")).to_contain_text("Synced")
        assert (FIRST,"ordinary-new") not in ordinary_retired
        assert len([c for c in calls if c[1]=="ordinary_lifecycle"])==before_lifecycle
        assert read_key(pc,confirm_key)==retained_selection
        pc.evaluate("k=>localStorage.removeItem(k)",confirm_key)
        # Empty candidate-created board: logical retirement, no raw delete,
        # retained cache, and filtered board selection after confirmation.
        pc.locator("#boardBtn").click()
        expect(pc.locator('[data-delboard="ordinary-new"]')).to_be_enabled()
        pc.once("dialog",lambda d:d.accept())
        pc.locator('[data-delboard="ordinary-new"]').click()
        expect(pc.locator("#boardName")).to_have_text(BOARD)
        status(pc,"Synced · board revision 10")
        assert (FIRST,"ordinary-new") in ordinary_retired
        # Retaining the local snapshot can refresh its timestamp.
        retained_cache=json.loads(read_key(pc,new_cache))
        original_cache=json.loads(new_before)
        assert {k:v for k,v in retained_cache.items() if k!="at"}=={k:v for k,v in original_cache.items() if k!="at"}
        pc.locator("#boardBtn").click()
        expect(pc.locator('[data-board="ordinary-board"]')).to_be_visible()
        expect(pc.locator('[data-board="ordinary-new"]')).to_have_count(0)
        pc.locator('[data-board="ordinary-board"]').click()
        expect(pc.locator("#appsActive")).to_contain_text("Ordinary project")
        expect(pc.locator("#cloudPill")).to_contain_text("Synced")
        def ordinary_reads():
            return [c for c in calls if c[1]=="read_scope" and c[2].get("p_board")=="ordinary-board"]
        before_reads=len(ordinary_reads())
        desktop.set_offline(True)
        pc.reload()
        expect(pc.locator("#appsActive")).to_contain_text("Ordinary project")
        expect(pc.locator("#revisionMountHost")).to_have_count(0)
        assert not pc.evaluate("document.querySelector('main.app').inert")
        assert pc.evaluate("window.fixtureLegacyCalls")==0 and len(ordinary_reads())==before_reads
        ordinary_task=pc.locator('#appsActive [data-key="app:ordinary"] [data-sid="ordinary-root"] [data-act="subtoggle"]')
        # The Week columns may be behind a different tab; dispatch the real
        # delegated control rather than adding a fixture-only mutation hook.
        ordinary_task.evaluate("(el)=>el.click()")
        pc.wait_for_function("k=>!!JSON.parse(localStorage.getItem(k)||'{}')['entry:app:ordinary']",arg=ordinary_queue)
        ordinary_pending=read_key(pc,ordinary_queue)
        ordinary_operation=json.loads(ordinary_pending)["entry:app:ordinary"]
        assert ordinary_operation["row"]["board_id"]=="ordinary-board"
        assert ordinary_operation["taskOwner"]==FIRST
        assert ordinary_operation["row"]["payload"]["subtasks"][0]["done"] is True
        assert pc.evaluate("window.fixtureLegacyWrites")==0
        # Simulate the SDK returning no access session while the existing
        # owner has a stored refresh session (the actual login gate's policy).
        pc.evaluate("owner=>{localStorage.setItem('fixture-expired-offline','1');localStorage.setItem('wf2_sb_auth',JSON.stringify({user:{id:owner},refresh_token:'synthetic'}));}",FIRST)
        pc.reload()
        expect(pc.locator("#appsActive")).to_contain_text("Ordinary project")
        expect(pc.locator("#revisionMountHost")).to_have_count(0)
        assert not pc.evaluate("document.querySelector('main.app').inert")
        assert read_key(pc,ordinary_queue)==ordinary_pending
        assert pc.evaluate("window.fixtureLegacyCalls")==0 and len(ordinary_reads())==before_reads
        # Fresh ordinary admission failed after reconnect: keep the local
        # view inert and never start the protected writer or flush drafts.
        held_scopes.add((FIRST,"ordinary-board"))
        before_writes=pc.evaluate("window.fixtureLegacyWrites")
        before_revision=len(writes())
        desktop.set_offline(False)
        pc.evaluate("owner=>fixtureAuth(owner,'TOKEN_REFRESHED')",FIRST)
        expect(pc.locator("#revisionMountHost")).to_contain_text("held")
        assert pc.evaluate("document.querySelector('main.app').inert")
        assert pc.evaluate("window.fixtureLegacyWrites")==before_writes and len(writes())==before_revision
        assert len(ordinary_reads())>before_reads and read_key(pc,ordinary_queue)==ordinary_pending
        # Even another cold offline open cannot bypass newly retained protection.
        desktop.set_offline(True)
        pc.reload()
        expect(pc.locator("#revisionMountHost")).to_contain_text("held")
        assert pc.evaluate("document.querySelector('main.app').inert")
        expect(pc.locator("#appsActive")).not_to_contain_text("Ordinary project")
        assert pc.evaluate("window.fixtureLegacyCalls")==0 and read_key(pc,ordinary_queue)==ordinary_pending
        desktop.set_offline(False)
        pc.evaluate("owner=>{localStorage.removeItem('fixture-expired-offline');fixtureAuth(owner,'TOKEN_REFRESHED');}",FIRST)
        expect(pc.locator("#revisionMountHost")).to_contain_text("held")
        held_scopes.clear()
        # A held response leaves protection evidence: no automatic legacy
        # recovery even if a subsequent response says ordinary again.
        click(pc,"Retry enrollment")
        expect(pc.locator("#revisionMountHost")).to_contain_text("held")
        select_board(pc,BOARD);status(pc,"Synced · board revision 10")
        assert read_key(pc,legacy_key)==changed and read_key(pc,prior_key)==prior
        # Actual Auth facade and independent ancillary scope binding.
        before_cc=len(calls)
        cc=pc.evaluate("WF_CC_SYNC.reviewScope()")
        assert cc==dict(status="review",board=BOARD,scopeMode="revision",reason="trusted-revision-reflector-required")
        assert any(c[1]=="read_scope" and c[2].get("p_board")==BOARD for c in calls[before_cc:])
        assert pc.evaluate("""async owner=>{
          const {data:{session}}=await window.__wfSb.auth.getSession();
          if(await window.__wfAncillary.openCode("00000000-0000-4000-8000-000000000099",session.access_token))return false;
          const t=await window.__wfAncillary.openCode(owner,session.access_token);
          window.fixtureOldCode=t;
          return (await t.read("code:fixture")).data.payload.code==="owner-local"&&
            typeof t.from==="undefined"&&typeof window.__wfSb.from==="undefined";
        }""",FIRST)
        assert pc.evaluate("window.fixtureCodeReads")==1
        held_scopes.add((FIRST,"wf-code"))
        assert pc.evaluate("""async()=>{try{await window.fixtureOldCode.read("code:fixture");return false;}catch(e){return true;}}""")
        assert pc.evaluate("window.fixtureCodeReads")==1
        held_scopes.discard((FIRST,"wf-code"))
        # Mixed admission mounts the restricted pane, never the full board.
        old_revision=saved()
        select_board(pc,MIXED)
        status(pc,"Mixed checklist ready · other records retained")
        assert pc.evaluate("document.querySelector('main.app').inert")
        expect(pc.locator("#mixed-completion-projects")).to_contain_text("Mixed project")
        before_mixed=len(writes())
        click(pc,"Complete: Root task")
        expect(pc.locator("#mixed-completion-projects").get_by_role("button",name="Reopen: Root task")).to_be_enabled()
        assert saved(board=MIXED)[1]["subtasks"][0]["done"] is True
        assert saved(board=MIXED)[1]["notes"]=="Retain notes: Mixed project"
        assert saved()==old_revision
        assert len(writes())==before_mixed+1 and writes()[-1][1]=="complete" and writes()[-1][2]["p_board"]==MIXED
        desktop.set_offline(True)
        expect(pc.locator("#revision-mount-status")).to_contain_text("Offline")
        expect(pc.locator("#mixed-completion-projects").get_by_role("button",name="Reopen: Root task")).to_be_disabled()
        expect(pc.locator("#mixed-completion-projects").get_by_role("button",name="Add task: Mixed project")).to_be_disabled()
        desktop.set_offline(False)
        status(pc,"Mixed checklist ready · other records retained")
        click(pc,"Reopen: Root task")
        expect(pc.locator("#mixed-completion-projects").get_by_role("button",name="Complete: Root task")).to_be_enabled()
        assert saved(board=MIXED)[1]["subtasks"][0]["done"] is False
        assert len(writes())==before_mixed+2
        # Add and remove are particularly important lost-reply cases:
        # current eligibility changes when an ID is added or tombstoned.
        mixed_key="wf_revision_outbox_v2:"+json.dumps([FIRST,MIXED,str(EPOCH)],separators=(",",":"))
        mixed_drop_reply.add("add")
        pc.once("dialog",lambda d:d.accept("Mixed new task"))
        click(pc,"Add task: Mixed project")
        expect(pc.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
        added=saved(board=MIXED)
        assert len(added[1]["subtasks"])==2
        new_id=added[1]["subtasks"][1]["id"]
        add_op=json.loads(read_key(pc,mixed_key))["operations"]
        assert len(add_op)==1 and add_op[0]["intent"]==dict(field="edit",sub=new_id,value=dict(kind="add",title="Mixed new task"))
        original_add=next(c for c in reversed(writes()) if c[2]["p_board"]==MIXED)
        click(pc,"Sync checklists")
        status(pc,"Mixed checklist ready · other records retained")
        assert writes()[-1]==original_add and saved(board=MIXED)==added
        assert json.loads(read_key(pc,mixed_key))["operations"]==[]
        pc.once("dialog",lambda d:d.accept("Renamed mixed task"))
        click(pc,"Rename: Mixed new task")
        status(pc,"Mixed checklist ready · other records retained")
        click(pc,"Park: Renamed mixed task")
        status(pc,"Mixed checklist ready · other records retained")
        assert saved(board=MIXED)[1]["subtasks"][1]["lat"] is True
        click(pc,"Return: Renamed mixed task")
        status(pc,"Mixed checklist ready · other records retained")
        click(pc,"Move up: Renamed mixed task")
        status(pc,"Mixed checklist ready · other records retained")
        assert [t["id"] for t in saved(board=MIXED)[1]["subtasks"]]==[new_id,"root"]
        mixed_drop_reply.add("remove")
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Remove: Renamed mixed task")
        expect(pc.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
        removed=saved(board=MIXED)
        assert removed[1]["subtasks"][0]["id"]==new_id and removed[1]["subtasks"][0]["del"] is True
        assert removed[1]["subtasks"][0]["t"]=="Renamed mixed task"
        assert removed[1]["subtasks"][1]["id"]=="root"
        original_remove=writes()[-1]
        remove_op=json.loads(read_key(pc,mixed_key))["operations"]
        assert len(remove_op)==1 and remove_op[0]["intent"]==dict(field="edit",sub=new_id,value=dict(kind="remove"))
        click(pc,"Sync checklists")
        status(pc,"Mixed checklist ready · other records retained")
        assert writes()[-1]==original_remove and saved(board=MIXED)==removed
        assert json.loads(read_key(pc,mixed_key))["operations"]==[]
        expect(pc.locator("#mixed-completion-projects").get_by_role("button",name="Remove: Renamed mixed task")).to_have_count(0)
        assert saved()==old_revision and removed[1]["notes"]=="Retain notes: Mixed project"
        assert len(writes())==before_mixed+10
        assert all(c[1] in ("complete","edit_task") and c[2]["p_board"]==MIXED for c in writes()[before_mixed:])
        # The same real mixed pane now supports typed advanced commands,
        # not an ordinary board/lifecycle writer. Exercise lost receipts
        # after a structural edit and after a completed recurring run.
        before_advanced=len(writes())
        mixed_drop_reply.add("addChild")
        pc.once("dialog",lambda d:d.accept("Nested mixed task"))
        click(pc,"Add subtask: Root task")
        expect(pc.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
        nested=saved(board=MIXED)
        child_id=nested[1]["subtasks"][-1]["id"]
        assert nested[1]["subtasks"][-1]["parentId"]=="root"
        assert nested[1]["subtasks"][0]==removed[1]["subtasks"][0]
        child_op=writes()[-1]
        assert child_op[1]=="edit_advanced" and child_op[2]["p_change"]["kind"]=="addChild"
        assert len(json.loads(read_key(pc,mixed_key))["operations"])==1
        click(pc,"Sync checklists")
        status(pc,"Mixed checklist ready · other records retained")
        assert writes()[-1]==child_op and saved(board=MIXED)==nested
        pane=pc.locator("#mixed-completion-projects")
        expect(pane.get_by_role("button",name="Complete: Root task",exact=True)).to_be_disabled()
        expect(pane.get_by_role("button",name="Remove: Root task",exact=True)).to_be_disabled()
        # Move to top level and back via the eligible-parent picker.
        pane.get_by_label("New parent for Nested mixed task",exact=True).select_option(value="")
        click(pc,"Move under: Nested mixed task")
        status(pc,"Mixed checklist ready · other records retained")
        assert saved(board=MIXED)[1]["subtasks"][-1].get("parentId") is None
        pane.get_by_label("New parent for Nested mixed task",exact=True).select_option(value="root")
        click(pc,"Move under: Nested mixed task")
        status(pc,"Mixed checklist ready · other records retained")
        assert saved(board=MIXED)[1]["subtasks"][-1]["parentId"]=="root"
        expect(pane.get_by_role("button",name="Complete: Root task",exact=True)).to_be_disabled()
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Archive: Nested mixed task")
        status(pc,"Mixed checklist ready · other records retained")
        assert saved(board=MIXED)[1]["subtasks"][-1]["archived"] is True
        click(pc,"Restore: Nested mixed task")
        status(pc,"Mixed checklist ready · other records retained")
        assert saved(board=MIXED)[1]["subtasks"][-1]["archived"] is False
        click(pc,"Complete: Nested mixed task")
        status(pc,"Mixed checklist ready · other records retained")
        click(pc,"Complete: Root task")
        status(pc,"Mixed checklist ready · other records retained")
        click(pc,"Enable repeat: Mixed project")
        status(pc,"Mixed checklist ready · other records retained")
        click(pc,"Enable weekly schedule: Mixed project")
        status(pc,"Mixed checklist ready · other records retained")
        expect(pane.get_by_role("button",name="Run due weekly checklist: Mixed project",exact=True)).to_be_disabled()
        mixed_drop_reply.add("nextRun")
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Start next run: Mixed project")
        expect(pc.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
        run=saved(board=MIXED)
        assert len(run[1]["checklistRuns"])==1
        assert run[1]["checklistRuns"][0]["completedTasks"]==[dict(id=child_id,text="Nested mixed task")]
        assert run[1]["subtasks"][0]==removed[1]["subtasks"][0]
        assert all(not t["done"] for t in run[1]["subtasks"][1:])
        run_op=writes()[-1]
        assert run_op[1]=="edit_advanced" and run_op[2]["p_change"]["kind"]=="nextRun"
        click(pc,"Sync checklists")
        status(pc,"Mixed checklist ready · other records retained")
        assert writes()[-1]==run_op and saved(board=MIXED)==run
        assert json.loads(read_key(pc,mixed_key))["operations"]==[]
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Disable repeat: Mixed project")
        status(pc,"Mixed checklist ready · other records retained")
        final=saved(board=MIXED)
        assert final[1]["checklistRuns"]==run[1]["checklistRuns"] and "nextWeeklyRun" not in final[1]
        assert final[1]["notes"]=="Retain notes: Mixed project" and saved()==old_revision
        assert len(writes())==before_advanced+13
        assert all(c[1]=="edit_advanced" and c[2]["p_board"]==MIXED for c in writes()[before_advanced:])
        # Rename-only ancillary commands share the existing durable queue,
        # do not rewrite checklists, and preserve the same receipt on retry.
        metadata=pc.locator("#mixed-ancillary")
        expect(metadata.get_by_role("button",name="Rename goal: Mixed goal",exact=True)).to_be_enabled()
        pc.once("dialog",lambda d:d.accept("Renamed mixed goal"))
        click(pc,"Rename goal: Mixed goal")
        status(pc,"Mixed checklist ready · other records retained")
        expect(metadata.get_by_role("button",name="Rename goal: Renamed mixed goal",exact=True)).to_be_enabled()
        ancillary_drop_reply.add("rename_group")
        pc.once("dialog",lambda d:d.accept("Renamed mixed group"))
        click(pc,"Rename group: Mixed group")
        expect(pc.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
        saved_meta=json.loads(read_key(pc,mixed_key))["operations"]
        assert len(saved_meta)==1 and saved_meta[0]["item"]=="__ancillary"
        assert saved_meta[0]["intent"]==dict(field="ancillary",change=dict(kind="rename_group",id="g_test",name="Renamed mixed group"))
        original_rename=[c for c in calls if c[1]=="change_ancillary"][-1]
        click(pc,"Sync checklists")
        status(pc,"Mixed checklist ready · other records retained")
        expect(metadata.get_by_role("button",name="Rename group: Renamed mixed group",exact=True)).to_be_enabled()
        assert [c for c in calls if c[1]=="change_ancillary"][-1]==original_rename
        assert len(ancillary_receipts)==2 and len([c for c in calls if c[1]=="change_ancillary"])==3
        assert json.loads(read_key(pc,mixed_key))["operations"]==[]
        assert saved(board=MIXED)==final and saved()==old_revision
        # Creation and assignment controls use the same durable queue.
        # Synthetic transport here; exact SQL retention is tested separately.
        ancillary_drop_reply.add("create_goal")
        pc.once("dialog",lambda d:d.accept("Browser goal"))
        click(pc,"New goal")
        expect(pc.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
        create_call=[c for c in calls if c[1]=="change_ancillary"][-1]
        assert create_call[2]["p_change"]["kind"]=="create_goal"
        click(pc,"Sync checklists")
        status(pc,"Mixed checklist ready · other records retained")
        assert [c for c in calls if c[1]=="change_ancillary"][-1]==create_call
        expect(metadata.get_by_role("button",name="Rename goal: Browser goal",exact=True)).to_be_enabled()
        pc.once("dialog",lambda d:d.accept("Browser group"))
        click(pc,"New group")
        status(pc,"Mixed checklist ready · other records retained")
        expect(metadata.get_by_role("button",name="Rename group: Browser group",exact=True)).to_be_enabled()
        def association(label,remove=False):
            pc.get_by_text("Goals and groups for Mixed project",exact=True).click()
            if remove: pc.once("dialog",lambda d:d.accept())
            click(pc,label)
            status(pc,"Mixed checklist ready · other records retained")
        association("Assign goal: Browser goal · Mixed project")
        def goal_detail():
            pc.get_by_text("Links and lead for Browser goal",exact=True).click()
        goal_detail()
        click(pc,"Set lead: Browser goal · Mixed project")
        status(pc,"Mixed checklist ready · other records retained")
        goal_detail()
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Clear lead: Browser goal")
        status(pc,"Mixed checklist ready · other records retained")
        assert ancillary_records["leads"]=={}
        # The browser link is appended; a lost acknowledgement recovers
        # the same operation instead of creating a duplicate link.
        goal_detail()
        ancillary_drop_reply.add("add_goal_link")
        answers=iter(["https://example.invalid/browser","Browser reference"])
        def link_prompt(dialog):
            dialog.accept(next(answers))
        pc.on("dialog",link_prompt)
        try:
            click(pc,"Add link: Browser goal")
        finally:
            pc.remove_listener("dialog",link_prompt)
        expect(pc.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
        original_link=[c for c in calls if c[1]=="change_ancillary"][-1]
        click(pc,"Sync checklists")
        status(pc,"Mixed checklist ready · other records retained")
        assert [c for c in calls if c[1]=="change_ancillary"][-1]==original_link
        goal_detail()
        click(pc,"Deactivate link: Browser reference")
        status(pc,"Mixed checklist ready · other records retained")
        goal_detail()
        click(pc,"Activate link: Browser reference")
        status(pc,"Mixed checklist ready · other records retained")
        browser_goal=next(g for g in ancillary_records["goals"] if g["name"]=="Browser goal")
        browser_links=next(g["links"] for g in ancillary_records["goalDetails"] if g["id"]==browser_goal["id"])
        assert len(browser_links)==1 and browser_links[0]["off"] is False
        association("Unassign goal: Browser goal · Mixed project",True)
        association("Assign group: Browser group · Mixed project")
        expect(metadata.get_by_role("button",name="Archive group: Browser group",exact=True)).to_be_disabled()
        association("Unassign group: Browser group · Mixed project",True)
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Archive group: Browser group")
        status(pc,"Mixed checklist ready · other records retained")
        click(pc,"Restore group: Browser group")
        status(pc,"Mixed checklist ready · other records retained")
        assert ancillary_records["assignments"]==[{"item":ITEM,"goals":[],"groups":[],"leadGoals":[]}]
        assert len(ancillary_receipts)==15 and len([c for c in calls if c[1]=="change_ancillary"])==18
        assert json.loads(read_key(pc,mixed_key))["operations"]==[]
        assert saved(board=MIXED)==final and saved()==old_revision
        # The browser never persists the separately fetched record labels.
        records_panel=pc.locator("#mixed-records")
        expect(records_panel.get_by_text("4 verified records · 0 held for review.",exact=False)).to_be_visible()
        assert not any(c[1]=="read_record_labels" for c in calls)
        click(pc,"Load record labels")
        status(pc,"Mixed checklist ready · other records retained")
        expect(records_panel.get_by_role("button",name="Restore record: SYNTHETIC Vault label",exact=True)).to_be_enabled()
        assert "SYNTHETIC Vault label" not in pc.evaluate("JSON.stringify(localStorage)")
        assert "SYNTHETIC Chat label" not in pc.evaluate("JSON.stringify(localStorage)")
        ancillary_drop_reply.add("restore_record")
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Restore record: SYNTHETIC Vault label")
        expect(pc.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
        pending_record=json.loads(read_key(pc,mixed_key))["operations"]
        assert len(pending_record)==1 and pending_record[0]["intent"]==dict(field="ancillary",change=dict(kind="restore_record",id="__v:restore"))
        original_record=[c for c in calls if c[1]=="change_ancillary"][-1]
        click(pc,"Sync checklists")
        status(pc,"Mixed checklist ready · other records retained")
        assert [c for c in calls if c[1]=="change_ancillary"][-1]==original_record
        click(pc,"Load record labels")
        status(pc,"Mixed checklist ready · other records retained")
        expect(records_panel.get_by_role("button",name="Restore record: SYNTHETIC Vault label",exact=True)).to_have_count(0)
        click(pc,"Star chat: SYNTHETIC Chat label")
        status(pc,"Mixed checklist ready · other records retained")
        click(pc,"Load record labels")
        status(pc,"Mixed checklist ready · other records retained")
        click(pc,"Unstar chat: SYNTHETIC Chat label")
        status(pc,"Mixed checklist ready · other records retained")
        assert len(ancillary_receipts)==18 and len([c for c in calls if c[1]=="change_ancillary"])==22
        assert json.loads(read_key(pc,mixed_key))["operations"]==[]
        assert saved(board=MIXED)==final and saved()==old_revision
        special_panel=pc.locator("#mixed-special")
        def load_special():
            click(pc,"Load Timeline and Inbox")
            status(pc,"Mixed checklist ready · other records retained")
        assert not any(c[1]=="read_special_details" for c in calls)
        load_special()
        expect(special_panel.get_by_role("button",name="Complete note: SYNTHETIC Timeline note",exact=True)).to_be_enabled()
        assert "SYNTHETIC Timeline note" not in pc.evaluate("JSON.stringify(localStorage)")
        assert "SYNTHETIC Inbox item" not in pc.evaluate("JSON.stringify(localStorage)")
        click(pc,"Complete note: SYNTHETIC Timeline note")
        status(pc,"Mixed checklist ready · other records retained")
        load_special()
        click(pc,"Reopen note: SYNTHETIC Timeline note")
        status(pc,"Mixed checklist ready · other records retained")
        pc.once("dialog",lambda d:d.accept("New browser timeline note"))
        click(pc,"Add Timeline note")
        status(pc,"Mixed checklist ready · other records retained")
        pc.once("dialog",lambda d:d.accept("New browser inbox item"))
        click(pc,"Add Inbox item")
        status(pc,"Mixed checklist ready · other records retained")
        load_special()
        pc.once("dialog",lambda d:d.accept("2026-12-09"))
        click(pc,"Set day: SYNTHETIC Inbox item")
        status(pc,"Mixed checklist ready · other records retained")
        load_special()
        pc.once("dialog",lambda d:d.accept("Office"))
        click(pc,"Set place: SYNTHETIC Inbox item")
        status(pc,"Mixed checklist ready · other records retained")
        load_special()
        ancillary_drop_reply.add("move_inbox_to_timeline")
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Move to Timeline: SYNTHETIC Inbox item")
        expect(pc.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
        pending_move=json.loads(read_key(pc,mixed_key))["operations"]
        assert len(pending_move)==1 and pending_move[0]["intent"]==dict(field="ancillary",change=dict(kind="move_inbox_to_timeline",id="inbox-old"))
        original_move=[c for c in calls if c[1]=="change_ancillary"][-1]
        click(pc,"Sync checklists")
        status(pc,"Mixed checklist ready · other records retained")
        assert [c for c in calls if c[1]=="change_ancillary"][-1]==original_move
        assert special_details["timeline"][-1]==dict(id=original_move[2]["p_operation"],text="SYNTHETIC Inbox item",ts="2026-12-09",loc="Office",done=False)
        assert len(special_details["timeline"])==3 and len(special_details["inbox"])==1
        assert len(ancillary_receipts)==25 and len([c for c in calls if c[1]=="change_ancillary"])==30
        assert json.loads(read_key(pc,mixed_key))["operations"]==[]
        assert saved(board=MIXED)==final and saved()==old_revision
        load_special()
        expect(special_panel.get_by_role("button",name="Complete note: SYNTHETIC Inbox item",exact=True)).to_be_enabled()
        assert "SYNTHETIC Inbox item" not in pc.evaluate("JSON.stringify(localStorage)")
        desktop.set_offline(True)
        expect(special_panel.get_by_text("SYNTHETIC Inbox item",exact=False)).to_have_count(0)
        expect(special_panel.get_by_role("button",name="Load Timeline and Inbox",exact=True)).to_be_disabled()
        desktop.set_offline(False)
        status(pc,"Mixed checklist ready · other records retained")
        click(pc,"Load record labels")
        status(pc,"Mixed checklist ready · other records retained")
        expect(records_panel.get_by_role("button",name="Star chat: SYNTHETIC Chat label",exact=True)).to_be_enabled()
        desktop.set_offline(True)
        expect(records_panel.get_by_text("SYNTHETIC Vault label",exact=False)).to_have_count(0)
        expect(records_panel.get_by_role("button",name="Load record labels",exact=True)).to_be_disabled()
        assert "SYNTHETIC Vault label" not in pc.evaluate("JSON.stringify(localStorage)")
        assert "SYNTHETIC Chat label" not in pc.evaluate("JSON.stringify(localStorage)")
        expect(pc.locator("#revision-mount-status")).to_contain_text("Offline")
        expect(metadata.get_by_role("button",name="Rename goal: Renamed mixed goal",exact=True)).to_be_disabled()
        desktop.set_offline(False)
        status(pc,"Mixed checklist ready · other records retained")
        # The selected editor never copies old field values into the
        # queue, and lost response replays the exact submitted edit.
        assert not any(c[1]=="read_record_editor" for c in calls)
        click(pc,"Load record labels")
        status(pc,"Mixed checklist ready · other records retained")
        click(pc,"Edit record: SYNTHETIC Chat label")
        status(pc,"Mixed checklist ready · other records retained")
        expect(records_panel.get_by_label("Record link",exact=True)).to_have_value("https://example.invalid/private-original")
        assert "private-original" not in pc.evaluate("JSON.stringify(localStorage)")
        records_panel.get_by_label("Record folder",exact=True).fill("Updated folder")
        ancillary_drop_reply.add("edit_record")
        click(pc,"Save folder")
        expect(pc.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
        pending_edit=json.loads(read_key(pc,mixed_key))["operations"]
        assert len(pending_edit)==1 and pending_edit[0]["intent"]==dict(field="ancillary",change=dict(kind="edit_record",id="__c:star",field="folder",value="Updated folder"))
        original_edit=[c for c in calls if c[1]=="change_ancillary"][-1]
        click(pc,"Sync checklists")
        status(pc,"Mixed checklist ready · other records retained")
        assert [c for c in calls if c[1]=="change_ancillary"][-1]==original_edit
        assert record_editors["__c:star"]["folder"]=="Updated folder"
        assert json.loads(read_key(pc,mixed_key))["operations"]==[]
        click(pc,"Load record labels")
        status(pc,"Mixed checklist ready · other records retained")
        click(pc,"Edit record: SYNTHETIC Vault label")
        status(pc,"Mixed checklist ready · other records retained")
        expect(records_panel.get_by_label("Record prompt",exact=True)).to_have_value("SYNTHETIC Private original prompt")
        assert "SYNTHETIC Private original prompt" not in pc.evaluate("JSON.stringify(localStorage)")
        desktop.set_offline(True)
        expect(records_panel.get_by_label("Record prompt",exact=True)).to_have_count(0)
        desktop.set_offline(False)
        status(pc,"Mixed checklist ready · other records retained")
        # Original tag and colour choices, typed metadata only; interrupted
        # Trash response reuses the exact operation and preserves the record.
        click(pc,"Load record labels")
        status(pc,"Mixed checklist ready · other records retained")
        click(pc,"Edit record: SYNTHETIC Chat label")
        status(pc,"Mixed checklist ready · other records retained")
        records_panel.get_by_label("Record tag",exact=True).select_option("cw")
        click(pc,"Save tag")
        status(pc,"Mixed checklist ready · other records retained")
        click(pc,"Load record labels")
        status(pc,"Mixed checklist ready · other records retained")
        click(pc,"Edit record: SYNTHETIC Chat label")
        status(pc,"Mixed checklist ready · other records retained")
        records_panel.get_by_label("Record colour",exact=True).select_option("255")
        click(pc,"Save colour")
        status(pc,"Mixed checklist ready · other records retained")
        assert record_editors["__c:star"]["tag"]=="cw" and record_editors["__c:star"]["hue"]=="255"
        before_trash=dict(record_editors["__v:restore"])
        click(pc,"Load record labels")
        status(pc,"Mixed checklist ready · other records retained")
        # Cancelling the confirmation sends no operation.
        pc.once("dialog",lambda d:d.dismiss())
        count_before=len(ancillary_receipts)
        click(pc,"Move to Trash: SYNTHETIC Vault label")
        assert len(ancillary_receipts)==count_before
        ancillary_drop_reply.add("trash_record")
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Move to Trash: SYNTHETIC Vault label")
        expect(pc.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
        pending=json.loads(read_key(pc,mixed_key))["operations"]
        assert len(pending)==1 and pending[0]["intent"]==dict(field="ancillary",change=dict(kind="trash_record",id="__v:restore"))
        original_trash=[c for c in calls if c[1]=="change_ancillary"][-1]
        click(pc,"Sync checklists")
        status(pc,"Mixed checklist ready · other records retained")
        assert [c for c in calls if c[1]=="change_ancillary"][-1]==original_trash
        click(pc,"Load record labels")
        status(pc,"Mixed checklist ready · other records retained")
        expect(records_panel.get_by_role("button",name="Edit record: SYNTHETIC Vault label",exact=True)).to_have_count(0)
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Restore record: SYNTHETIC Vault label")
        status(pc,"Mixed checklist ready · other records retained")
        assert record_editors["__v:restore"]==before_trash
        assert json.loads(read_key(pc,mixed_key))["operations"]==[]
        # Create from the actual mounted editor, retaining the ID and
        # intent when the acknowledgement is lost. Labels stay on demand.
        original_order=json.loads(json.dumps(record_order))
        click(pc,"New Chat")
        pc.get_by_label("New record title",exact=True).fill("SYNTHETIC Browser new chat")
        pc.get_by_label("New record URL",exact=True).fill("https://example.invalid/browser-new")
        ancillary_drop_reply.add("create_chat")
        click(pc,"Create record")
        expect(pc.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
        pending=json.loads(read_key(pc,mixed_key))["operations"]
        assert len(pending)==1
        new_chat=pending[0]["intent"]["change"]
        assert new_chat["kind"]=="create_chat" and new_chat["title"]=="SYNTHETIC Browser new chat"
        old_request=[c for c in calls if c[1]=="change_ancillary"][-1]
        click(pc,"Sync checklists")
        status(pc,"Mixed checklist ready · other records retained")
        assert [c for c in calls if c[1]=="change_ancillary"][-1]==old_request
        assert record_order["chat"]==original_order["chat"]+[new_chat["id"][4:]]
        assert json.loads(read_key(pc,mixed_key))["operations"]==[]
        assert "SYNTHETIC Browser new chat" not in pc.evaluate("JSON.stringify(localStorage)")
        click(pc,"New Vault record")
        pc.get_by_label("New record category",exact=True).select_option("prompt")
        pc.get_by_label("New record title",exact=True).fill("Browser prompt")
        pc.get_by_label("New record prompt",exact=True).fill("SYNTHETIC_NEW_BODY")
        pc.get_by_label("New record tool",exact=True).select_option("Other")
        # Deliberately hold the same Web Lock used by the durable outbox.
        # The UI must leave its old ready state synchronously, before the
        # local write or any RPC can finish. This reproduces the race.
        before_create_calls=len([c for c in calls if c[1]=="change_ancillary"])
        pc.evaluate("""async key=>{
          await new Promise((entered,reject)=>{
            navigator.locks.request(key,()=>new Promise(release=>{
              window.fixtureReleaseNewRecord=release;
              entered();
            })).catch(reject);
          });
        }""",mixed_key)
        try:
            click(pc,"Create record")
            status(pc,"Retaining new record draft…")
            expect(records_panel.get_by_role("button",name="Create record",exact=True)).to_be_disabled()
            expect(pc.get_by_label("New record prompt",exact=True)).to_have_value("SYNTHETIC_NEW_BODY")
            assert len([c for c in calls if c[1]=="change_ancillary"])==before_create_calls
            assert json.loads(read_key(pc,mixed_key))["operations"]==[]
        finally:
            pc.evaluate("""()=>{const release=window.fixtureReleaseNewRecord;delete window.fixtureReleaseNewRecord;release();}""")
        status(pc,"Mixed checklist ready · other records retained")
        assert len([c for c in calls if c[1]=="change_ancillary"])==before_create_calls+1
        assert json.loads(read_key(pc,mixed_key))["operations"]==[]
        new_vault=[c for c in calls if c[1]=="change_ancillary"][-1][2]["p_change"]
        assert new_vault["kind"]=="create_vault" and new_vault["category"]=="prompt"
        assert record_order["vault"]==original_order["vault"]+[new_vault["id"][4:]]
        assert record_editors[new_vault["id"]]["body"]=="SYNTHETIC_NEW_BODY"
        assert "SYNTHETIC_NEW_BODY" not in pc.evaluate("JSON.stringify(localStorage)")
        click(pc,"Load record labels")
        status(pc,"Mixed checklist ready · other records retained")
        expect(pc.get_by_role("button",name="Edit record: Browser prompt",exact=True)).to_be_enabled()
        # Layout is loaded explicitly and folder names stay off the durable snapshot.
        assert not any(c[1]=="read_record_layout" for c in calls)
        click(pc,"Load folders and ordering")
        status(pc,"Mixed checklist ready · other records retained")
        assert "SYNTHETIC Existing folder" not in pc.evaluate("JSON.stringify(localStorage)")
        pc.get_by_label("New folder name",exact=True).fill("SYNTHETIC New folder")
        click(pc,"Create custom folder")
        status(pc,"Mixed checklist ready · other records retained")
        assert custom_folders==["SYNTHETIC Existing folder","SYNTHETIC New folder"]
        click(pc,"Load folders and ordering")
        status(pc,"Mixed checklist ready · other records retained")
        pc.get_by_label("Folder colour: SYNTHETIC New folder",exact=True).select_option("255")
        click(pc,"Save folder colour: SYNTHETIC New folder")
        status(pc,"Mixed checklist ready · other records retained")
        assert folder_hues["synthetic new folder"]=="255"
        click(pc,"Load folders and ordering")
        status(pc,"Mixed checklist ready · other records retained")
        pc.get_by_label("Folder colour: SYNTHETIC New folder",exact=True).select_option("")
        click(pc,"Save folder colour: SYNTHETIC New folder")
        status(pc,"Mixed checklist ready · other records retained")
        assert "synthetic new folder" not in folder_hues and folder_hues["synthetic existing folder"]=="45"
        click(pc,"Load folders and ordering")
        status(pc,"Mixed checklist ready · other records retained")
        before_swap=record_order["chat"][:]
        ancillary_drop_reply.add("swap_records")
        click(pc,"Move Chat up: SYNTHETIC Browser new chat")
        expect(pc.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
        pending=json.loads(read_key(pc,mixed_key))["operations"]
        assert len(pending)==1 and pending[0]["intent"]==dict(field="ancillary",change=dict(kind="swap_records",id=new_chat["id"],peer="__c:star"))
        original_swap=[c for c in calls if c[1]=="change_ancillary"][-1]
        click(pc,"Sync checklists")
        status(pc,"Mixed checklist ready · other records retained")
        assert [c for c in calls if c[1]=="change_ancillary"][-1]==original_swap
        assert record_order["chat"]==before_swap[::-1]
        click(pc,"Load folders and ordering")
        status(pc,"Mixed checklist ready · other records retained")
        click(pc,"Move Vault up: Browser prompt")
        status(pc,"Mixed checklist ready · other records retained")
        assert record_order["vault"]==["credential","address",new_vault["id"][4:],"restore"]
        assert json.loads(read_key(pc,mixed_key))["operations"]==[]
        assert "SYNTHETIC New folder" not in pc.evaluate("JSON.stringify(localStorage)")
        # Explicit confirmation, durable original intent, lost acknowledgement
        # replay and member-only reassignment on the same mixed board.
        click(pc,"Load folders and ordering")
        status(pc,"Mixed checklist ready · other records retained")
        before_folder_order=json.loads(json.dumps(record_order))
        before_chat=dict(record_editors["__c:star"])
        pc.get_by_label("Rename folder: Updated folder",exact=True).fill("SYNTHETIC Renamed folder")
        pc.once("dialog",lambda d:d.dismiss())
        click(pc,"Rename folder: Updated folder")
        assert record_editors["__c:star"]==before_chat
        ancillary_drop_reply.add("rename_record_folder")
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Rename folder: Updated folder")
        expect(pc.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
        pending=json.loads(read_key(pc,mixed_key))["operations"]
        assert len(pending)==1 and pending[0]["intent"]["change"]==dict(kind="rename_record_folder",
            id="updated folder",name="SYNTHETIC Renamed folder",active=1,trash=0)
        original_folder=[c for c in calls if c[1]=="change_ancillary"][-1]
        click(pc,"Sync checklists")
        status(pc,"Mixed checklist ready · other records retained")
        assert [c for c in calls if c[1]=="change_ancillary"][-1]==original_folder
        assert record_editors["__c:star"]=={**before_chat,"folder":"SYNTHETIC Renamed folder"}
        assert record_order==before_folder_order
        click(pc,"Load folders and ordering")
        status(pc,"Mixed checklist ready · other records retained")
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Remove folder: SYNTHETIC Renamed folder")
        status(pc,"Mixed checklist ready · other records retained")
        assert record_editors["__c:star"]=={**before_chat,"folder":""}
        assert record_order==before_folder_order
        assert json.loads(read_key(pc,mixed_key))["operations"]==[]
        assert "SYNTHETIC Renamed folder" not in pc.evaluate("JSON.stringify(localStorage)")
        click(pc,"Load folders and ordering")
        status(pc,"Mixed checklist ready · other records retained")
        desktop.set_offline(True)
        expect(pc.get_by_label("New folder name",exact=True)).to_have_count(0)
        desktop.set_offline(False)
        status(pc,"Mixed checklist ready · other records retained")
        # Selected structured address editor: canonical Japanese input,
        # exactly one submitted value and original-operation replay.
        click(pc,"Load record labels")
        status(pc,"Mixed checklist ready · other records retained")
        click(pc,"Edit record: SYNTHETIC Japan address")
        status(pc,"Mixed checklist ready · other records retained")
        expect(pc.get_by_text("Address format: Japan (日本).",exact=False)).to_be_visible()
        expect(pc.get_by_label("Record surname (姓)",exact=True)).to_have_value("SYNTHETIC Original surname")
        expect(pc.get_by_label("Record name (one box)",exact=True)).to_have_value("SYNTHETIC Old name")
        expect(pc.get_by_label("Record PIN code",exact=True)).to_have_count(0)
        assert "SYNTHETIC Original surname" not in pc.evaluate("JSON.stringify(localStorage)")
        assert "SYNTHETIC Old name" not in pc.evaluate("JSON.stringify(localStorage)")
        postal=pc.get_by_label("Record postal code (郵便番号)",exact=True)
        postal.fill("123")
        before_address_calls=len([c for c in calls if c[1]=="change_ancillary"])
        click(pc,"Save postal code (郵便番号)")
        expect(pc.get_by_text("Check the address field format and length.",exact=False)).to_be_visible()
        assert len([c for c in calls if c[1]=="change_ancillary"])==before_address_calls
        postal.fill("〒１２３４５６７")
        ancillary_drop_reply.add("edit_record")
        click(pc,"Save postal code (郵便番号)")
        expect(pc.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
        pending=json.loads(read_key(pc,mixed_key))["operations"]
        assert len(pending)==1 and pending[0]["intent"]==dict(field="ancillary",change=dict(kind="edit_record",
            id="__v:address",field="addr_postal_code",value="123-4567"))
        original_address=[c for c in calls if c[1]=="change_ancillary"][-1]
        click(pc,"Sync checklists")
        status(pc,"Mixed checklist ready · other records retained")
        assert [c for c in calls if c[1]=="change_ancillary"][-1]==original_address
        assert record_editors["__v:address"]["addr_postal_code"]=="123-4567"
        assert record_editors["__v:address"]["addr_name"]=="SYNTHETIC Old name"
        assert json.loads(read_key(pc,mixed_key))["operations"]==[]
        assert "123-4567" not in pc.evaluate("JSON.stringify(localStorage)")
        click(pc,"Load record labels")
        status(pc,"Mixed checklist ready · other records retained")
        click(pc,"Edit record: SYNTHETIC Japan address")
        status(pc,"Mixed checklist ready · other records retained")
        pc.get_by_label("Record surname kana (セイ)",exact=True).fill("やまだ")
        click(pc,"Save surname kana (セイ)")
        status(pc,"Mixed checklist ready · other records retained")
        assert record_editors["__v:address"]["addr_last_kana"]=="ヤマダ"
        click(pc,"Load record labels")
        status(pc,"Mixed checklist ready · other records retained")
        click(pc,"Edit record: SYNTHETIC Japan address")
        status(pc,"Mixed checklist ready · other records retained")
        desktop.set_offline(True)
        expect(pc.get_by_label("Record postal code (郵便番号)",exact=True)).to_have_count(0)
        desktop.set_offline(False)
        status(pc,"Mixed checklist ready · other records retained")
        # Create both original structured address templates through the
        # mounted editor. Reject missing country and malformed postal code.
        old_order=record_order["vault"][:]
        old_editors=json.loads(json.dumps(record_editors))
        click(pc,"New Vault record")
        pc.get_by_label("New record category",exact=True).select_option("addr")
        pc.get_by_label("New record title",exact=True).fill("ＳＹＮＴＨＥＴＩＣ New Japan address")
        count_before=len([c for c in calls if c[1]=="change_ancillary"])
        click(pc,"Create record")
        expect(pc.get_by_text("Choose Japan or India, enter a title",exact=False)).to_be_visible()
        assert len([c for c in calls if c[1]=="change_ancillary"])==count_before
        pc.get_by_label("New record country",exact=True).select_option("JP")
        expect(pc.get_by_label("New record PIN code",exact=True)).to_be_hidden()
        expect(pc.get_by_label("New record name (one box)",exact=True)).to_be_hidden()
        pc.get_by_label("New record surname (姓)",exact=True).fill("ＳＹＮＴＨＥＴＩＣ SURNAME")
        pc.get_by_label("New record surname kana (セイ)",exact=True).fill("やまだ")
        pc.get_by_label("New record postal code (郵便番号)",exact=True).fill("123")
        click(pc,"Create record")
        expect(pc.get_by_text("Choose Japan or India, enter a title",exact=False)).to_be_visible()
        assert len([c for c in calls if c[1]=="change_ancillary"])==count_before
        pc.get_by_label("New record postal code (郵便番号)",exact=True).fill("〒１２３４５６７")
        ancillary_drop_reply.add("create_vault")
        click(pc,"Create record")
        expect(pc.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
        pending=json.loads(read_key(pc,mixed_key))["operations"]
        assert len(pending)==1
        jp_new=pending[0]["intent"]["change"]
        assert jp_new["country"]=="JP" and jp_new["category"]=="addr" and jp_new["title"]=="SYNTHETIC New Japan address"
        assert jp_new["address"]["last"]=="SYNTHETIC SURNAME" and jp_new["address"]["last_kana"]=="ヤマダ"
        assert jp_new["address"]["postal_code"]=="123-4567" and "name" not in jp_new["address"] and "pin" not in jp_new["address"]
        original_request=[c for c in calls if c[1]=="change_ancillary"][-1]
        click(pc,"Sync checklists")
        status(pc,"Mixed checklist ready · other records retained")
        assert [c for c in calls if c[1]=="change_ancillary"][-1]==original_request
        assert record_order["vault"]==old_order+[jp_new["id"][4:]]
        assert json.loads(read_key(pc,mixed_key))["operations"]==[]
        assert "SYNTHETIC SURNAME" not in pc.evaluate("JSON.stringify(localStorage)")
        click(pc,"New Vault record")
        pc.get_by_label("New record category",exact=True).select_option("addr")
        pc.get_by_label("New record country",exact=True).select_option("JP")
        pc.get_by_label("New record surname (姓)",exact=True).fill("Hidden Japan field")
        pc.get_by_label("New record country",exact=True).select_option("IN")
        expect(pc.get_by_label("New record postal code (郵便番号)",exact=True)).to_be_hidden()
        pc.get_by_label("New record title",exact=True).fill("SYNTHETIC New India address")
        pc.get_by_label("New record name (one box)",exact=True).fill("Fixture")
        pc.get_by_label("New record house / flat / building",exact=True).fill("ＳＹＮＴＨＥＴＩＣ HOUSE")
        pc.get_by_label("New record PIN code",exact=True).fill("１２３４５６")
        click(pc,"Create record")
        status(pc,"Mixed checklist ready · other records retained")
        in_new=[c for c in calls if c[1]=="change_ancillary"][-1][2]["p_change"]
        assert in_new["country"]=="IN" and in_new["address"]["pin"]=="123456" and in_new["address"]["house"]=="SYNTHETIC HOUSE"
        assert "last" not in in_new["address"] and "postal_code" not in in_new["address"]
        assert record_order["vault"]==old_order+[jp_new["id"][4:],in_new["id"][4:]]
        assert {k:record_editors[k] for k in old_editors}==old_editors
        assert "SYNTHETIC HOUSE" not in pc.evaluate("JSON.stringify(localStorage)")
        assert json.loads(read_key(pc,mixed_key))["operations"]==[]
        click(pc,"Load record labels")
        status(pc,"Mixed checklist ready · other records retained")
        click(pc,"Edit record: SYNTHETIC New India address")
        status(pc,"Mixed checklist ready · other records retained")
        expect(pc.get_by_text("Address format: India.",exact=False)).to_be_visible()
        expect(pc.get_by_label("Record PIN code",exact=True)).to_have_value("123456")
        expect(pc.get_by_label("Record postal code (郵便番号)",exact=True)).to_have_count(0)
        # Write-only private replacement: old values never enter the
        # browser. Lost acknowledgements retain only a field reference.
        click(pc,"Load record labels")
        status(pc,"Mixed checklist ready · other records retained")
        click(pc,"Replace private fields: SYNTHETIC Login fixture")
        status(pc,"Mixed checklist ready · other records retained")
        password=pc.get_by_label("New Password",exact=True)
        expect(password).to_have_value("")
        expect(password).to_have_attribute("type","password")
        assert "SYNTHETIC_ORIGINAL_PASSWORD" not in pc.locator("body").inner_text()
        assert "SYNTHETIC_ORIGINAL_PASSWORD" not in pc.evaluate("JSON.stringify(localStorage)")
        password.fill("SYNTHETIC_REPLACEMENT_PASSWORD")
        private_drop_after.add("cred_pw")
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Replace Password")
        expect(pc.locator("#revision-mount-status")).to_contain_text("Private replacement not confirmed")
        marker=json.loads(read_key(pc,mixed_key))["operations"]
        assert len(marker)==1 and marker[0]["intent"]==dict(field="private_receipt",record="__v:credential",slot="cred_pw")
        assert "SYNTHETIC_REPLACEMENT_PASSWORD" not in pc.evaluate("JSON.stringify(localStorage)")
        assert pc.get_by_label("New Password",exact=True).count()==0
        click(pc,"Sync checklists")
        status(pc,"Mixed checklist ready · other records retained")
        resolution=[c for c in calls if c[1]=="private_record"][-1][2]
        assert resolution["p_value"] is None and resolution["p_operation"]==marker[0]["id"]
        assert private_values["__v:credential"]["cred_pw"]=="SYNTHETIC_REPLACEMENT_PASSWORD"
        assert json.loads(read_key(pc,mixed_key))["operations"]==[]
        click(pc,"Load record labels")
        status(pc,"Mixed checklist ready · other records retained")
        click(pc,"Replace private fields: SYNTHETIC Login fixture")
        status(pc,"Mixed checklist ready · other records retained")
        pc.get_by_label("New Custom 1 value (Synthetic extra)",exact=True).fill("SYNTHETIC_UNCOMMITTED_CUSTOM")
        private_drop_before.add("custom:0:value")
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Replace Custom 1 value (Synthetic extra)")
        expect(pc.locator("#revision-mount-status")).to_contain_text("Private replacement not confirmed")
        assert "SYNTHETIC_UNCOMMITTED_CUSTOM" not in pc.evaluate("JSON.stringify(localStorage)")
        click(pc,"Sync checklists")
        status(pc,"Private replacement not saved · acknowledge and re-enter if needed")
        assert private_values["__v:credential"]["custom:0:value"]=="SYNTHETIC_ORIGINAL_CUSTOM"
        assert json.loads(read_key(pc,mixed_key))["operations"][0]["status"]=="review"
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Keep saved task")
        status(pc,"Mixed checklist ready · other records retained")
        assert json.loads(read_key(pc,mixed_key))["operations"]==[]
        click(pc,"Load record labels")
        status(pc,"Mixed checklist ready · other records retained")
        click(pc,"Replace private fields: SYNTHETIC Login fixture")
        status(pc,"Mixed checklist ready · other records retained")
        pc.get_by_label("New Custom 1 value (Synthetic extra)",exact=True).fill("SYNTHETIC_REPLACEMENT_CUSTOM")
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Replace Custom 1 value (Synthetic extra)")
        status(pc,"Mixed checklist ready · other records retained")
        assert private_values["__v:credential"]["custom:0:value"]=="SYNTHETIC_REPLACEMENT_CUSTOM"
        assert "SYNTHETIC_REPLACEMENT_CUSTOM" not in pc.evaluate("JSON.stringify(localStorage)")
        click(pc,"Load record labels")
        status(pc,"Mixed checklist ready · other records retained")
        click(pc,"Replace private fields: SYNTHETIC Login fixture")
        status(pc,"Mixed checklist ready · other records retained")
        pc.get_by_label("New Password",exact=True).fill("SYNTHETIC_UNSUBMITTED")
        desktop.set_offline(True)
        expect(pc.get_by_label("New Password",exact=True)).to_have_count(0)
        assert "SYNTHETIC_UNSUBMITTED" not in pc.evaluate("JSON.stringify(localStorage)")
        desktop.set_offline(False)
        status(pc,"Mixed checklist ready · other records retained")
        # Create a private record through the actual mounted controls,
        # then recover the lost acknowledgement without resending values.
        before_order=record_order["vault"][:]
        click(pc,"New private Vault record")
        pc.get_by_label("Private record title",exact=True).fill("SYNTHETIC New login")
        pc.get_by_label("Private new Username / email",exact=True).fill("SYNTHETIC_CREATED_USER")
        pc.get_by_label("Private new Password",exact=True).fill("SYNTHETIC_CREATED_PASSWORD")
        private_drop_after.add("create:login")
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Create private record")
        expect(pc.locator("#revision-mount-status")).to_contain_text("Private replacement not confirmed")
        marker=json.loads(read_key(pc,mixed_key))["operations"]
        assert len(marker)==1 and marker[0]["intent"]["slot"]=="create:login"
        key=marker[0]["intent"]["record"]
        assert marker[0]["intent"]==dict(field="private_receipt",record=key,slot="create:login")
        assert "SYNTHETIC_CREATED_PASSWORD" not in pc.evaluate("JSON.stringify(localStorage)")
        assert "SYNTHETIC_CREATED_USER" not in pc.evaluate("JSON.stringify(localStorage)")
        click(pc,"Sync checklists")
        status(pc,"Mixed checklist ready · other records retained")
        resolved=[c for c in calls if c[1]=="private_record"][-1][2]
        assert resolved["p_operation"]==marker[0]["id"] and resolved["p_value"] is None
        assert record_order["vault"]==before_order+[key[4:]]
        assert private_values[key]["cred_pw"]=="SYNTHETIC_CREATED_PASSWORD"
        assert json.loads(read_key(pc,mixed_key))["operations"]==[]
        click(pc,"Load record labels")
        status(pc,"Mixed checklist ready · other records retained")
        click(pc,"Replace private fields: SYNTHETIC New login")
        status(pc,"Mixed checklist ready · other records retained")
        expect(pc.get_by_label("New Password",exact=True)).to_have_value("")
        pc.get_by_label("Custom field label",exact=True).fill("New extra")
        pc.get_by_label("Custom field value",exact=True).fill("SYNTHETIC_ADDED_CUSTOM")
        expect(pc.get_by_label("Custom field is secret",exact=True)).to_be_checked()
        pc.get_by_label("Custom field is secret",exact=True).uncheck()
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Add private custom field")
        status(pc,"Mixed checklist ready · other records retained")
        assert private_values[key]["custom:0:value"]=="SYNTHETIC_ADDED_CUSTOM" and custom_flags[key]==[0]
        assert "SYNTHETIC_ADDED_CUSTOM" not in pc.evaluate("JSON.stringify(localStorage)")
        click(pc,"Load record labels")
        status(pc,"Mixed checklist ready · other records retained")
        click(pc,"Replace private fields: SYNTHETIC New login")
        status(pc,"Mixed checklist ready · other records retained")
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Mark secret: Custom 1 (New extra)")
        status(pc,"Mixed checklist ready · other records retained")
        assert custom_flags[key]==[1] and private_values[key]["custom:0:value"]=="SYNTHETIC_ADDED_CUSTOM"
        click(pc,"Load record labels")
        status(pc,"Mixed checklist ready · other records retained")
        click(pc,"Replace private fields: SYNTHETIC New login")
        status(pc,"Mixed checklist ready · other records retained")
        expect(pc.get_by_role("button",name="Mark secret: Custom 1 (New extra)",exact=True)).to_have_count(0)
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Remove Custom 1 (New extra)")
        status(pc,"Mixed checklist ready · other records retained")
        assert custom_flags[key]==[] and "custom:0:value" not in private_values[key]
        assert private_values[key]["cred_pw"]=="SYNTHETIC_CREATED_PASSWORD"
        assert record_order["vault"]==before_order+[key[4:]]
        assert json.loads(read_key(pc,mixed_key))["operations"]==[]
        # Original operation identity survives a lost bulk append response.
        load_special()
        pc.get_by_label("Paste Inbox items",exact=True).fill("SYNTHETIC Paste first\n\nSYNTHETIC Paste second")
        ancillary_drop_reply.add("append_inbox_batch")
        click(pc,"Add pasted Inbox items")
        expect(pc.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
        pending=json.loads(read_key(pc,mixed_key))["operations"]
        assert len(pending)==1 and pending[0]["intent"]["change"]["kind"]=="append_inbox_batch"
        original_batch=[c for c in calls if c[1]=="change_ancillary"][-1]
        click(pc,"Sync checklists")
        status(pc,"Mixed checklist ready · other records retained")
        assert [c for c in calls if c[1]=="change_ancillary"][-1]==original_batch
        assert [x["text"] for x in special_details["inbox"]].count("SYNTHETIC Paste first")==1
        assert "SYNTHETIC Paste first" not in pc.evaluate("JSON.stringify(localStorage)")
        load_special()
        pc.once("dialog",lambda d:d.accept("Edited note"))
        click(pc,"Edit text: SYNTHETIC Timeline note")
        status(pc,"Mixed checklist ready · other records retained")
        load_special()
        pc.once("dialog",lambda d:d.accept("Library"))
        click(pc,"Set Timeline place: Edited note")
        status(pc,"Mixed checklist ready · other records retained")
        load_special()
        pc.once("dialog",lambda d:d.dismiss())
        click(pc,"Delete note: Edited note")
        assert next(x for x in special_details["timeline"] if x["id"]=="note-old")["loc"]=="Library"
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Delete note: Edited note")
        status(pc,"Mixed checklist ready · other records retained")
        assert not any(x["id"]=="note-old" for x in special_details["timeline"])
        load_special()
        pc.once("dialog",lambda d:d.accept("Revised pasted item"))
        click(pc,"Edit text: SYNTHETIC Paste first")
        status(pc,"Mixed checklist ready · other records retained")
        load_special()
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Delete Inbox item: Revised pasted item")
        status(pc,"Mixed checklist ready · other records retained")
        assert not any(x["text"]=="Revised pasted item" for x in special_details["inbox"])
        goal_detail()
        answers=iter(["Revised browser link","https://example.invalid/revised-browser"])
        pc.on("dialog",link_prompt)
        try:
            click(pc,"Edit link: Browser reference")
        finally:
            pc.remove_listener("dialog",link_prompt)
        status(pc,"Mixed checklist ready · other records retained")
        assert browser_links[0]["title"]=="Revised browser link"
        goal_detail()
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Remove link: Revised browser link")
        status(pc,"Mixed checklist ready · other records retained")
        assert browser_links==[]
        assert json.loads(read_key(pc,mixed_key))["operations"]==[]
        # Saved Chat selection is loaded on demand. The queued command
        # contains only stable identities and the exact observed source
        # revision; title/URL/private source fields are never copied into it.
        source_key="__c:star"
        source_row=next(r for r in ancillary_records["recordState"]["records"] if r["id"]==source_key)
        source_before=json.loads(json.dumps({"state":source_row,"fields":record_editors[source_key],"private":chat_source_private[source_key]}))
        order_before=json.loads(json.dumps(record_order))
        def open_chat_attachment():
            goal_detail()
            click(pc,"Attach saved Chat: Browser goal")
            status(pc,"Mixed checklist ready · other records retained")
            select=metadata.get_by_label("Saved Chat for Browser goal",exact=True)
            expect(select).to_be_visible()
            select.select_option(source_key)
            return select
        labels_before=len([c for c in calls if c[1]=="read_record_labels"])
        editor_reads_before=len([c for c in calls if c[1]=="read_record_editor"])
        selected=open_chat_attachment()
        assert len([c for c in calls if c[1]=="read_record_labels"])==labels_before+1
        option_keys=selected.locator("option").evaluate_all("nodes=>nodes.map(n=>n.value).filter(Boolean)")
        assert set(option_keys)=={r["id"] for r in ancillary_records["recordState"]["records"] if r["id"].startswith("__c:") and not r["trashed"]}
        assert "SYNTHETIC_CHAT_ATTACHMENT_NOTE" not in pc.evaluate("JSON.stringify(localStorage)")
        assert "SYNTHETIC Chat label" not in pc.evaluate("JSON.stringify(localStorage)")
        writes_before=len([c for c in calls if c[1]=="change_ancillary"])
        pc.once("dialog",lambda d:d.dismiss())
        click(pc,"Attach selected Chat: Browser goal")
        assert len([c for c in calls if c[1]=="change_ancillary"])==writes_before
        assert json.loads(read_key(pc,mixed_key))["operations"]==[] and browser_links==[]
        ancillary_drop_reply.add("attach_goal_chat")
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Attach selected Chat: Browser goal")
        expect(pc.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
        pending=json.loads(read_key(pc,mixed_key))["operations"]
        assert len(pending)==1
        attachment=[c for c in calls if c[1]=="change_ancillary"][-1]
        change=attachment[2]["p_change"]
        assert change==dict(kind="attach_goal_chat",id=browser_goal["id"],link=change["link"],source=source_key,sourceRevision=source_before["state"]["revision"])
        assert pending[0]["intent"]==dict(field="ancillary",change=change)
        assert not any(text in json.dumps(pending) for text in ("SYNTHETIC Chat label","private-original","SYNTHETIC_CHAT_ATTACHMENT_NOTE"))
        expect(metadata.get_by_label("Saved Chat for Browser goal",exact=True)).to_have_count(0)
        click(pc,"Sync checklists")
        status(pc,"Mixed checklist ready · other records retained")
        assert [c for c in calls if c[1]=="change_ancillary"][-1]==attachment
        assert len(browser_links)==1 and browser_links[0]["linked"] is True
        assert browser_links[0]["title"]==source_before["fields"]["title"] and browser_links[0]["url"]==source_before["fields"]["url"]
        assert goal_chat_sources[(browser_goal["id"],change["link"])]==source_key
        assert {"state":source_row,"fields":record_editors[source_key],"private":chat_source_private[source_key]}==source_before
        assert record_order==order_before and saved(board=MIXED)==final
        assert len([c for c in calls if c[1]=="read_record_editor"])==editor_reads_before
        assert json.loads(read_key(pc,mixed_key))["operations"]==[]
        goal_detail()
        expect(metadata.get_by_role("button",name="Edit link: SYNTHETIC Chat label",exact=True)).to_have_count(0)
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Remove link: SYNTHETIC Chat label")
        status(pc,"Mixed checklist ready · other records retained")
        assert browser_links==[] and not goal_chat_sources
        assert {"state":source_row,"fields":record_editors[source_key],"private":chat_source_private[source_key]}==source_before
        open_chat_attachment()
        desktop.set_offline(True)
        expect(metadata.get_by_label("Saved Chat for Browser goal",exact=True)).to_have_count(0)
        # Offline repaint closes details after clearing the picker. Open
        # the summary explicitly to inspect the visible disabled action.
        goal_detail()
        expect(metadata.get_by_role("button",name="Attach saved Chat: Browser goal",exact=True)).to_be_disabled()
        assert "SYNTHETIC Chat label" not in pc.evaluate("JSON.stringify(localStorage)")
        desktop.set_offline(False)
        status(pc,"Mixed checklist ready · other records retained")
        expect(metadata.get_by_label("Saved Chat for Browser goal",exact=True)).to_have_count(0)
        assert json.loads(read_key(pc,mixed_key))["operations"]==[]
        # Board definitions are on-demand only and retained by the same
        # exact original-operation recovery path.
        assert not any(c[1]=="read_board_extras" for c in calls)
        def load_extras():
            click(pc,"Load board definitions")
            status(pc,"Mixed checklist ready · other records retained")
        load_extras()
        assert "SYNTHETIC Personal link" not in pc.evaluate("JSON.stringify(localStorage)")
        pc.get_by_label("New personal link title",exact=True).fill("New browser reference")
        pc.get_by_label("New personal link URL or PC path",exact=True).fill("C:\\Synthetic\\New folder")
        ancillary_drop_reply.add("create_board_extra")
        click(pc,"Add personal link")
        expect(pc.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
        original_extra=[c for c in calls if c[1]=="change_ancillary"][-1]
        assert json.loads(read_key(pc,mixed_key))["operations"][0]["intent"]["change"]["kind"]=="create_board_extra"
        click(pc,"Sync checklists")
        status(pc,"Mixed checklist ready · other records retained")
        assert [c for c in calls if c[1]=="change_ancillary"][-1]==original_extra
        assert len(board_extras["links"])==2
        load_extras()
        pc.get_by_label("link title: New browser reference",exact=True).fill("Revised browser reference")
        click(pc,"Save link title: New browser reference")
        status(pc,"Mixed checklist ready · other records retained")
        load_extras()
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Remove personal link: Revised browser reference")
        status(pc,"Mixed checklist ready · other records retained")
        assert len(board_extras["links"])==1
        load_extras()
        pc.get_by_label("New routine name",exact=True).fill("New browser routine")
        click(pc,"Add routine definition")
        status(pc,"Mixed checklist ready · other records retained")
        load_extras()
        pc.get_by_label("routine days (0–6): SYNTHETIC Routine",exact=True).fill("0,6")
        click(pc,"Save routine days (0–6): SYNTHETIC Routine")
        status(pc,"Mixed checklist ready · other records retained")
        assert board_extras["routines"][0]["days"]==[0,6]
        load_extras()
        pc.get_by_label("New link label: SYNTHETIC Routine",exact=True).fill("Second link")
        pc.get_by_label("New link URL: SYNTHETIC Routine",exact=True).fill("https://example.invalid/second")
        click(pc,"Add routine link: SYNTHETIC Routine")
        status(pc,"Mixed checklist ready · other records retained")
        assert len(board_extras["routines"][0]["links"])==2
        load_extras()
        pc.get_by_label("New place name",exact=True).fill("New browser place")
        click(pc,"Add place definition")
        status(pc,"Mixed checklist ready · other records retained")
        load_extras()
        pc.get_by_label("place coordinates (lat, lng): SYNTHETIC Place",exact=True).fill("11, 21")
        click(pc,"Save place coordinates (lat, lng): SYNTHETIC Place")
        status(pc,"Mixed checklist ready · other records retained")
        load_extras()
        pc.get_by_label("Checklist text: SYNTHETIC Place #1",exact=True).fill("Revised existing item")
        click(pc,"Save place checklist item: SYNTHETIC Place #1")
        status(pc,"Mixed checklist ready · other records retained")
        assert board_extras["places"][0]["items"]==[{"id":"old-item","t":"Revised existing item"}]
        assert board_extras["places"][0]["coords"]==[11,21]
        load_extras()
        desktop.set_offline(True)
        expect(pc.get_by_label("New place name",exact=True)).to_have_count(0)
        desktop.set_offline(False)
        status(pc,"Mixed checklist ready · other records retained")
        assert json.loads(read_key(pc,mixed_key))["operations"]==[]
        assert "Revised existing item" not in pc.evaluate("JSON.stringify(localStorage)")
        # Wishlist: on demand; Cost-forwarded actions have no control at all.
        assert not any(c[1]=="read_wishlist" for c in calls)
        def load_wishlist():
            click(pc,"Load Wishlist")
            status(pc,"Mixed checklist ready · other records retained")
        load_wishlist()
        assert "SYNTHETIC Batteries" not in pc.evaluate("JSON.stringify(localStorage)")
        for label in ("Mark bought: SYNTHETIC Cost milk","Remove: SYNTHETIC Cost milk","Save shop: SYNTHETIC Sent pens",
                      "Mark bought: broken","Remove: broken","Save details: broken"):
            expect(pc.get_by_role("button",name=label,exact=True)).to_have_count(0)
        expect(pc.get_by_role("button",name="Save shop: SYNTHETIC Cost milk",exact=True)).to_have_count(1)
        pc.get_by_label("New Wishlist item",exact=True).fill("Browser tape")
        pc.get_by_label("Shop (blank for Unsorted)",exact=True).fill("Daiso")
        ancillary_drop_reply.add("create_wish")
        click(pc,"Add Wishlist item")
        expect(pc.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
        original_wish=[c for c in calls if c[1]=="change_ancillary"][-1]
        assert json.loads(read_key(pc,mixed_key))["operations"][0]["intent"]["change"]["kind"]=="create_wish"
        click(pc,"Sync checklists")
        status(pc,"Mixed checklist ready · other records retained")
        assert [c for c in calls if c[1]=="change_ancillary"][-1]==original_wish
        assert [x.get("t") for x in wishlist][-1]=="Browser tape" and wishlist[-1]["shop"]=="Daiso"
        load_wishlist()
        click(pc,"Mark bought: SYNTHETIC Sent pens")
        status(pc,"Mixed checklist ready · other records retained")
        assert next(x for x in wishlist if x["id"]=="sent")["done"] is True
        load_wishlist()
        pc.get_by_label("Shop: SYNTHETIC Cost milk",exact=True).fill("Supermarket")
        click(pc,"Save shop: SYNTHETIC Cost milk")
        status(pc,"Mixed checklist ready · other records retained")
        load_wishlist()
        pc.get_by_label("Needed by (YYYY-MM-DD): SYNTHETIC Batteries",exact=True).fill("2026-02-30")
        click(pc,"Save details: SYNTHETIC Batteries")
        expect(pc.get_by_text("Invalid input; the Wishlist has not changed.")).to_have_count(1)
        pc.get_by_label("Needed by (YYYY-MM-DD): SYNTHETIC Batteries",exact=True).fill("2026-12-31")
        pc.get_by_label("Notes: SYNTHETIC Batteries",exact=True).fill("AA size")
        click(pc,"Save details: SYNTHETIC Batteries")
        status(pc,"Mixed checklist ready · other records retained")
        load_wishlist()
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Remove: SYNTHETIC Batteries")
        status(pc,"Mixed checklist ready · other records retained")
        assert [x["id"] for x in wishlist][:3]==["cost_9","sent","broken"]
        assert next(x for x in wishlist if x["id"]=="cost_9")=={"id":"cost_9","owner":"cost","t":"SYNTHETIC Cost milk","shop":"Supermarket","done":False,"need":"","notes":""}
        assert json.loads(read_key(pc,mixed_key))["operations"]==[]
        print("PASS mounted Wishlist ownership: on-demand load, no controls for Cost replies/plans or review items, lost-acknowledgment replay, done/shop/details/remove")
        # State details are explicitly loaded; replay the original intent
        # after a lost acknowledgement, and never duplicate today's mark.
        assert not any(c[1]=="read_board_activity" for c in calls)
        def load_activity():
            click(pc,"Load routine and place activity")
            status(pc,"Mixed checklist ready · other records retained")
        load_activity()
        assert "2026-12-07" not in json.dumps(json.loads(read_key(pc,mixed_key))["snapshots"][-1]["payload"].get("activity",{}))
        ancillary_drop_reply.add("set_routine_done")
        click(pc,"Complete routine: SYNTHETIC Routine")
        expect(pc.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
        original_activity=[c for c in calls if c[1]=="change_ancillary"][-1]
        pending=json.loads(read_key(pc,mixed_key))["operations"]
        assert pending[0]["intent"]["change"]==dict(kind="set_routine_done",id="old-routine",base=1,day=activity_day,on=True)
        click(pc,"Sync checklists")
        status(pc,"Mixed checklist ready · other records retained")
        assert [c for c in calls if c[1]=="change_ancillary"][-1]==original_activity
        assert activity_state["old-routine"]["streak"]==3 and activity_state["old-routine"]["recent"].count(activity_day)==1
        load_activity()
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Reopen routine: SYNTHETIC Routine")
        status(pc,"Mixed checklist ready · other records retained")
        assert activity_state["old-routine"]["streak"]==2 and activity_state["old-routine"]["recent"]==["2026-12-07"]
        load_activity()
        click(pc,"Uncheck place item: SYNTHETIC Place · Revised existing item")
        status(pc,"Mixed checklist ready · other records retained")
        load_activity()
        click(pc,"Check place item: SYNTHETIC Place · Revised existing item")
        status(pc,"Mixed checklist ready · other records retained")
        load_activity()
        pc.once("dialog",lambda d:d.accept())
        click(pc,"Uncheck all current items: SYNTHETIC Place")
        status(pc,"Mixed checklist ready · other records retained")
        assert activity_state["old-place"]["done"]=={"retired-item":True}
        load_activity()
        click(pc,"Plan today: SYNTHETIC Place")
        status(pc,"Mixed checklist ready · other records retained")
        load_activity()
        click(pc,"Cancel today's visit: SYNTHETIC Place")
        status(pc,"Mixed checklist ready · other records retained")
        assert activity_state["old-place"]["plan"] is None
        load_activity()
        desktop.set_offline(True)
        expect(pc.get_by_role("button",name="Complete routine: SYNTHETIC Routine",exact=True)).to_have_count(0)
        desktop.set_offline(False)
        status(pc,"Mixed checklist ready · other records retained")
        assert json.loads(read_key(pc,mixed_key))["operations"]==[]
        open_chat_attachment()
        held_scopes.add((FIRST,MIXED))
        click(pc,"Sync checklists")
        expect(pc.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
        expect(metadata.get_by_label("Saved Chat for Browser goal",exact=True)).to_have_count(0)
        expect(pc.locator("#mixed-completion-projects").get_by_role("button",name="Complete: Root task")).to_be_disabled()
        assert len(writes())==before_advanced+13
        held_scopes.discard((FIRST,MIXED))
        click(pc,"Sync checklists")
        status(pc,"Mixed checklist ready · other records retained")
        open_chat_attachment()
        select_board(pc,BOARD);status(pc,"Synced · board revision 10")
        expect(pc.get_by_label("Saved Chat for Browser goal",exact=True)).to_have_count(0)
        assert saved()==old_revision
        pc.evaluate("fixtureAuth(null,'SIGNED_OUT')")
        expect(pc.locator("#revisionMountHost")).to_have_count(0)
        assert pc.evaluate("""async()=>{try{await window.fixtureOldCode.read("code:fixture");return false;}catch(e){return true;}}""")
        assert pc.evaluate("window.fixtureCodeReads")==1
        assert read_key(pc,legacy_key)==changed and read_key(pc,prior_key)==prior
        assert read_key(pc,other_key)=='{"private":"Owner B evidence"}'
        # Fresh boards exercise first-use writes without changing any of
        # the existing mixed-board data or earlier acceptance checkpoints.
        first_device,first_page=device()
        try:
            status(first_page,"Synced · board revision 10")
            def first_key(board):
                return "wf_revision_outbox_v2:"+json.dumps([FIRST,board,str(EPOCH)],separators=(",",":"))
            def first_calls(board):
                return [c for c in calls if c[1]=="change_ancillary" and c[2]["p_board"]==board]
            def seed_old_special_snapshot(board,operations=None):
                revision,payload,board_revision=saved(board=board)
                old_projection=first_projection(board)
                old_projection["specialState"]={"timeline":None,"inbox":None}
                retained={"snapshots":[dict(item=ITEM,revision=revision,payload=payload),
                    dict(item="__ancillary",revision=board_revision,payload=old_projection)],"operations":operations or []}
                raw=json.dumps(retained,separators=(",",":"))
                first_page.evaluate("([key,raw])=>localStorage.setItem(key,raw)",[first_key(board),raw])
                return raw
            original_empty=seed_old_special_snapshot(FIRST_EMPTY)
            select_board(first_page,FIRST_EMPTY)
            status(first_page,"Mixed checklist ready · other records retained")
            first_panel=first_page.locator("#mixed-special")
            expect(first_panel.get_by_text("Timeline: No notes yet",exact=True)).to_be_visible()
            expect(first_panel.get_by_text("Inbox: No items yet",exact=True)).to_be_visible()
            expect(first_panel.get_by_role("button",name="Add Timeline note",exact=True)).to_be_enabled()
            expect(first_panel.get_by_role("button",name="Add Inbox item",exact=True)).to_be_enabled()
            assert first_rows[FIRST_EMPTY]=={} and first_calls(FIRST_EMPTY)==[]
            assert read_key(first_page,first_key(FIRST_EMPTY))==original_empty
            click(first_page,"Load Timeline and Inbox")
            status(first_page,"Mixed checklist ready · other records retained")
            click(first_page,"Sync checklists")
            status(first_page,"Mixed checklist ready · other records retained")
            assert first_rows[FIRST_EMPTY]=={} and first_receipts[FIRST_EMPTY]=={}
            assert read_key(first_page,first_key(FIRST_EMPTY))==original_empty
            first_page.once("dialog",lambda d:d.dismiss())
            click(first_page,"Add Timeline note")
            assert first_calls(FIRST_EMPTY)==[] and first_rows[FIRST_EMPTY]=={}
            first_drop_after.add((FIRST_EMPTY,"append_timeline"))
            first_page.once("dialog",lambda d:d.accept("First note on new board"))
            click(first_page,"Add Timeline note")
            expect(first_page.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
            note_request=first_calls(FIRST_EMPTY)[-1]
            note_change=note_request[2]["p_change"]
            pending=json.loads(read_key(first_page,first_key(FIRST_EMPTY)))["operations"]
            assert len(pending)==1 and pending[0]["id"]==note_request[2]["p_operation"]
            assert pending[0]["intent"]==dict(field="ancillary",change=note_change)
            assert first_rows[FIRST_EMPTY]["timeline"]["revision"]==1 and "inbox" not in first_rows[FIRST_EMPTY]
            assert set(first_rows[FIRST_EMPTY]["timeline"]["payload"])=={"notes","u"}
            assert first_rows[FIRST_EMPTY]["timeline"]["payload"]["notes"]==[dict(id=note_change["id"],t="First note on new board",ts="2026-12-08T12:00",done=False,loc="")]
            click(first_page,"Sync checklists")
            status(first_page,"Mixed checklist ready · other records retained")
            assert first_calls(FIRST_EMPTY)[-1]==note_request and len(first_receipts[FIRST_EMPTY])==1
            saved_timeline=json.loads(json.dumps(first_rows[FIRST_EMPTY]["timeline"]))
            first_page.once("dialog",lambda d:d.accept("First Inbox item on new board"))
            click(first_page,"Add Inbox item")
            status(first_page,"Mixed checklist ready · other records retained")
            inbox_request=first_calls(FIRST_EMPTY)[-1]
            assert first_rows[FIRST_EMPTY]["inbox"]["revision"]==1 and len(first_receipts[FIRST_EMPTY])==2
            assert first_rows[FIRST_EMPTY]["inbox"]["payload"]==dict(items=[dict(id=inbox_request[2]["p_change"]["id"],t="First Inbox item on new board")],u=10000)
            assert first_rows[FIRST_EMPTY]["timeline"]==saved_timeline
            assert json.loads(read_key(first_page,first_key(FIRST_EMPTY)))["operations"]==[]

            select_board(first_page,FIRST_PASTE)
            status(first_page,"Mixed checklist ready · other records retained")
            expect(first_panel.get_by_text("Inbox: No items yet",exact=True)).to_be_visible()
            first_panel.get_by_label("Paste Inbox items",exact=True).fill("First UI pasted item\n\nSecond UI pasted item")
            assert first_rows[FIRST_PASTE]=={} and first_calls(FIRST_PASTE)==[]
            first_drop_after.add((FIRST_PASTE,"append_inbox_batch"))
            click(first_page,"Add pasted Inbox items")
            expect(first_page.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
            paste_request=first_calls(FIRST_PASTE)[-1]
            paste_change=paste_request[2]["p_change"]
            assert paste_change["kind"]=="append_inbox_batch" and [x["text"] for x in paste_change["items"]]==["First UI pasted item","Second UI pasted item"]
            assert first_rows[FIRST_PASTE]["inbox"]["revision"]==1 and "timeline" not in first_rows[FIRST_PASTE]
            assert first_rows[FIRST_PASTE]["inbox"]["payload"]==dict(items=[dict(id=x["id"],t=x["text"]) for x in paste_change["items"]],u=10000)
            click(first_page,"Sync checklists")
            status(first_page,"Mixed checklist ready · other records retained")
            assert first_calls(FIRST_PASTE)[-1]==paste_request and len(first_receipts[FIRST_PASTE])==1
            assert first_rows[FIRST_PASTE]["inbox"]["revision"]==1
            assert json.loads(read_key(first_page,first_key(FIRST_PASTE)))["operations"]==[]

            # A previous candidate's same-revision null projection and
            # pending paste remain byte-for-byte intact when the first
            # request fails before commit. Reconnect and reload recover
            # the same operation even when its committed reply is lost.
            batch_id="c0000000-0000-4000-8000-000000000001"
            batch_items=[dict(id="c0000000-0000-4000-8000-000000000002",text="First pasted item"),
                         dict(id="c0000000-0000-4000-8000-000000000003",text="Second pasted item")]
            batch_change=dict(kind="append_inbox_batch",id=batch_items[0]["id"],items=batch_items)
            batch_op=dict(id=batch_id,item="__ancillary",base=1,intent=dict(field="ancillary",change=batch_change),status="pending")
            old_batch=seed_old_special_snapshot(FIRST_BATCH,[batch_op])
            first_drop_before.add((FIRST_BATCH,"append_inbox_batch"))
            select_board(first_page,FIRST_BATCH)
            expect(first_page.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
            batch_request=first_calls(FIRST_BATCH)[-1]
            assert batch_request[2]==dict(p_board=FIRST_BATCH,p_epoch=str(EPOCH),p_operation=batch_id,p_base=1,p_change=batch_change)
            assert read_key(first_page,first_key(FIRST_BATCH))==old_batch
            assert first_rows[FIRST_BATCH]=={} and first_receipts[FIRST_BATCH]=={}
            first_device.set_offline(True)
            expect(first_page.locator("#revision-mount-status")).to_contain_text("Offline")
            assert read_key(first_page,first_key(FIRST_BATCH))==old_batch
            first_drop_after.add((FIRST_BATCH,"append_inbox_batch"))
            first_device.set_offline(False)
            expect(first_page.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
            assert first_calls(FIRST_BATCH)[-1]==batch_request and len(first_receipts[FIRST_BATCH])==1
            assert first_rows[FIRST_BATCH]["inbox"]["revision"]==1 and "timeline" not in first_rows[FIRST_BATCH]
            assert json.loads(read_key(first_page,first_key(FIRST_BATCH)))["operations"]==[batch_op]
            first_page.reload()
            status(first_page,"Mixed checklist ready · other records retained")
            assert first_calls(FIRST_BATCH)[-1]==batch_request and len(first_calls(FIRST_BATCH))==3
            assert first_rows[FIRST_BATCH]["inbox"]["payload"]==dict(items=[dict(id=x["id"],t=x["text"]) for x in batch_items],u=10000)
            assert first_rows[FIRST_BATCH]["inbox"]["revision"]==1 and len(first_receipts[FIRST_BATCH])==1
            assert json.loads(read_key(first_page,first_key(FIRST_BATCH)))["operations"]==[]
            assert "First pasted item" not in first_page.evaluate("JSON.stringify(localStorage)")

            # Moving an existing Inbox item creates the missing Timeline
            # atomically and preserves the untouched source sibling and
            # document extensions. Cancellation and replay cannot remove it twice.
            transfer_before=json.loads(json.dumps(first_rows[FIRST_TRANSFER]))
            select_board(first_page,FIRST_TRANSFER)
            status(first_page,"Mixed checklist ready · other records retained")
            click(first_page,"Load Timeline and Inbox")
            status(first_page,"Mixed checklist ready · other records retained")
            expect(first_panel.get_by_role("button",name="Move to Timeline: First-use transfer",exact=True)).to_be_enabled()
            first_page.once("dialog",lambda d:d.dismiss())
            click(first_page,"Move to Timeline: First-use transfer")
            assert first_rows[FIRST_TRANSFER]==transfer_before and first_calls(FIRST_TRANSFER)==[]
            first_drop_after.add((FIRST_TRANSFER,"move_inbox_to_timeline"))
            first_page.once("dialog",lambda d:d.accept())
            click(first_page,"Move to Timeline: First-use transfer")
            expect(first_page.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
            move_request=first_calls(FIRST_TRANSFER)[-1]
            moved=json.loads(json.dumps(first_rows[FIRST_TRANSFER]))
            assert moved["timeline"]["revision"]==1 and moved["inbox"]["revision"]==5
            assert moved["timeline"]["payload"]==dict(notes=[dict(id=move_request[2]["p_operation"],t="First-use transfer",ts="2026-12-09",loc="Library",done=False)],u=10000)
            assert moved["inbox"]["payload"]["items"]==transfer_before["inbox"]["payload"]["items"][1:]
            assert moved["inbox"]["payload"]["extension"]=="keep"
            assert first_receipts[FIRST_TRANSFER][move_request[2]["p_operation"]]["retained"]==transfer_before["inbox"]["payload"]["items"][0]
            click(first_page,"Sync checklists")
            status(first_page,"Mixed checklist ready · other records retained")
            assert first_calls(FIRST_TRANSFER)[-1]==move_request and len(first_receipts[FIRST_TRANSFER])==1
            assert first_rows[FIRST_TRANSFER]==moved
            assert json.loads(read_key(first_page,first_key(FIRST_TRANSFER)))["operations"]==[]
            assert "First-use transfer" not in first_page.evaluate("JSON.stringify(localStorage)")

            held_before=json.loads(json.dumps(first_rows[FIRST_HELD]))
            select_board(first_page,FIRST_HELD)
            status(first_page,"Mixed checklist ready · other records retained")
            expect(first_panel.get_by_text("Timeline: needs review before editing",exact=True)).to_be_visible()
            expect(first_panel.get_by_text("Inbox: needs review before editing",exact=True)).to_be_visible()
            expect(first_panel.get_by_role("button",name="Add Timeline note",exact=True)).to_have_count(0)
            expect(first_panel.get_by_role("button",name="Add Inbox item",exact=True)).to_have_count(0)
            expect(first_panel.get_by_role("button",name="Load Timeline and Inbox",exact=True)).to_be_disabled()
            expect(first_panel.get_by_label("Paste Inbox items",exact=True)).to_have_count(0)
            click(first_page,"Sync checklists")
            status(first_page,"Mixed checklist ready · other records retained")
            assert first_rows[FIRST_HELD]==held_before and first_calls(FIRST_HELD)==[] and first_receipts[FIRST_HELD]=={}
            print("PASS first-use mounted Timeline/Inbox: no unsolicited rows, cancelled creation/transfer, exact populated shapes, atomic transfer, old-null projection refinement, unchanged pending draft, offline/reload receipt recovery, removed/malformed rows held")
        finally:
            first_device.close()
        calendar_device,calendar_page=device()
        try:
            status(calendar_page,"Synced · board revision 10")
            originals={board:saved(board=board) for board in CALENDAR_BOARDS}
            def calendar_key(board):
                return "wf_revision_outbox_v2:"+json.dumps([FIRST,board,str(EPOCH)],separators=(",",":"))
            def schedule_calls(board):
                return [c for c in calls if c[1]=="change_ancillary" and c[2]["p_board"]==board]
            def schedule_queue(board):
                return json.loads(read_key(calendar_page,calendar_key(board)))["operations"]
            panel=calendar_page.locator("#mixed-calendar")
            def load_calendar(day=CALENDAR_DAY):
                panel.get_by_label("Calendar date",exact=True).fill(day)
                click(calendar_page,"Load calendar schedule")
                status(calendar_page,"Mixed checklist ready · other records retained")
                expect(panel.get_by_label("Calendar date",exact=True)).to_have_value(day)
            def schedule_project(item):
                panel.get_by_label("Project to schedule",exact=True).select_option(item)
                click(calendar_page,"Schedule project")
            select_board(calendar_page,CALENDAR)
            status(calendar_page,"Mixed checklist ready · other records retained")
            initial=json.loads(json.dumps(calendar_rows[CALENDAR]))
            assert not any(c[1]=="read_schedule" for c in calls)
            assert schedule_calls(CALENDAR)==[]
            load_calendar()
            assert calendar_rows[CALENDAR]==initial and schedule_calls(CALENDAR)==[]
            options=panel.get_by_label("Project to schedule",exact=True).locator("option").evaluate_all("xs=>xs.map(x=>x.value)")
            assert all(x in options for x in (CALENDAR_APP,CALENDAR_STUDY,CALENDAR_OFFICE))
            assert all(x not in options for x in (CALENDAR_RETAINED,"app:calendar-special","app:calendar-archived","app:calendar-malformed","app:cost-requests"))
            for name in ("Calendar special project","Calendar archived project","Calendar malformed project"):
                for action in ("Complete scheduled project: ","Reopen scheduled project: ","Remove scheduled project: ","Schedule again: "):
                    controls=panel.get_by_role("button",name=action+name,exact=True)
                    for i in range(controls.count()):expect(controls.nth(i)).to_be_disabled()
            assert "Calendar retained project" not in calendar_page.evaluate("JSON.stringify(localStorage)")

            # A calendar read is bound to the exact day selected when it
            # started. Changing the local view must discard its late reply.
            calendar_page.evaluate("""() => {
              window.fixtureCalendarOriginal=window.fixtureMountRpc;
              window.fixtureCalendarHeld=null;
              document.documentElement.removeAttribute('data-fixture-calendar-held');
              window.fixtureMountRpc=(name,args,auth)=>{
                const reply=window.fixtureCalendarOriginal(name,args,auth);
                if(name==='wf_rev_read_schedule'&&args.p_board==='mount-calendar'&&args.p_day==='2029-01-01')
                  return Promise.resolve(reply).then(value=>new Promise(resolve=>{
                    window.fixtureCalendarHeld=()=>resolve(value);
                    document.documentElement.setAttribute('data-fixture-calendar-held','ready');
                  }));
                return reply;
              };
            }""")
            panel.get_by_label("Calendar date",exact=True).fill("2029-01-01")
            click(calendar_page,"Load calendar schedule")
            # Locator polling observes fixture readiness without compiling
            # a function in the page, preserving the production CSP.
            expect(calendar_page.locator("html")).to_have_attribute("data-fixture-calendar-held","ready",timeout=5000)
            expect(panel.get_by_label("Calendar date",exact=True)).to_be_enabled()
            panel.get_by_label("Calendar date",exact=True).fill("2029-01-02")
            calendar_page.evaluate("fixtureCalendarHeld()")
            status(calendar_page,"Mixed checklist ready · other records retained")
            expect(panel.get_by_label("Calendar date",exact=True)).to_have_value("2029-01-02")
            expect(panel.get_by_label("Project to schedule",exact=True)).to_have_count(0)
            assert schedule_calls(CALENDAR)==[] and calendar_rows[CALENDAR]==initial
            calendar_page.evaluate("window.fixtureMountRpc=window.fixtureCalendarOriginal; document.documentElement.removeAttribute('data-fixture-calendar-held')")

            # Exact civil day and full colon-containing identity survive a
            # committed reply loss and a fresh mount, without a second row.
            load_calendar()
            calendar_drop_after.add((CALENDAR,"create_schedule"))
            schedule_project(CALENDAR_APP)
            expect(calendar_page.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
            first_request=schedule_calls(CALENDAR)[-1]
            assert first_request[2]["p_change"]==dict(kind="create_schedule",id=CALENDAR_APP,day=CALENDAR_DAY,base=0)
            original_operation=schedule_queue(CALENDAR)[0]
            assert original_operation["id"]==first_request[2]["p_operation"] and original_operation["base"]==1
            assert original_operation["intent"]==dict(field="ancillary",change=first_request[2]["p_change"])
            app_key="sched:"+CALENDAR_DAY+":"+CALENDAR_APP
            assert calendar_rows[CALENDAR][app_key]==dict(revision=1,removed=False,payload={"done":False})
            calendar_page.reload()
            status(calendar_page,"Mixed checklist ready · other records retained")
            assert schedule_calls(CALENDAR)[-1]==first_request and len(calendar_receipts[CALENDAR])==1
            assert calendar_rows[CALENDAR][app_key]==dict(revision=1,removed=False,payload={"done":False})
            assert schedule_queue(CALENDAR)==[]
            load_calendar()
            assert CALENDAR_APP not in panel.get_by_label("Project to schedule",exact=True).locator("option").evaluate_all("xs=>xs.map(x=>x.value)")
            click(calendar_page,"Complete scheduled project: Calendar inactive app")
            status(calendar_page,"Mixed checklist ready · other records retained")
            assert calendar_rows[CALENDAR][app_key]==dict(revision=2,removed=False,payload={"done":True})
            load_calendar()
            click(calendar_page,"Reopen scheduled project: Calendar inactive app")
            status(calendar_page,"Mixed checklist ready · other records retained")
            assert calendar_rows[CALENDAR][app_key]==dict(revision=3,removed=False,payload={"done":False})
            for item in (CALENDAR_STUDY,CALENDAR_OFFICE):
                load_calendar()
                schedule_project(item)
                status(calendar_page,"Mixed checklist ready · other records retained")
                assert schedule_calls(CALENDAR)[-1][2]["p_change"]==dict(kind="create_schedule",id=item,day=CALENDAR_DAY,base=0)
                assert calendar_rows[CALENDAR]["sched:"+CALENDAR_DAY+":"+item]==dict(revision=1,removed=False,payload={"done":False})

            # Legacy missing done means false. Complete/remove/re-add change
            # only owned state, retaining every custom value and old clock.
            retained_key="sched:"+CALENDAR_DAY+":"+CALENDAR_RETAINED
            retained_original=json.loads(json.dumps(calendar_rows[CALENDAR][retained_key]))
            load_calendar()
            click(calendar_page,"Complete scheduled project: Calendar retained project")
            status(calendar_page,"Mixed checklist ready · other records retained")
            completed=json.loads(json.dumps(calendar_rows[CALENDAR][retained_key]))
            assert completed==dict(revision=4,removed=False,payload={**retained_original["payload"],"done":True})
            load_calendar()
            before=len(schedule_calls(CALENDAR))
            calendar_page.once("dialog",lambda d:d.dismiss())
            click(calendar_page,"Remove scheduled project: Calendar retained project")
            assert len(schedule_calls(CALENDAR))==before and calendar_rows[CALENDAR][retained_key]==completed
            calendar_drop_after.add((CALENDAR,"remove_schedule"))
            calendar_page.once("dialog",lambda d:d.accept())
            click(calendar_page,"Remove scheduled project: Calendar retained project")
            expect(calendar_page.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
            remove_request=schedule_calls(CALENDAR)[-1]
            assert remove_request[2]["p_change"]==dict(kind="remove_schedule",id=CALENDAR_RETAINED,day=CALENDAR_DAY,base=4)
            removed=json.loads(json.dumps(calendar_rows[CALENDAR][retained_key]))
            assert removed==dict(revision=5,removed=True,payload=completed["payload"])
            assert calendar_receipts[CALENDAR][remove_request[2]["p_operation"]]["retained"]==completed
            raw_pending=read_key(calendar_page,calendar_key(CALENDAR))
            calendar_device.set_offline(True)
            expect(calendar_page.locator("#revision-mount-status")).to_contain_text("Offline")
            expect(panel.get_by_label("Calendar date",exact=True)).to_be_disabled()
            expect(panel.get_by_label("Project to schedule",exact=True)).to_have_count(0)
            expect(panel.get_by_role("button",name="Schedule again: Calendar retained project",exact=True)).to_have_count(0)
            assert read_key(calendar_page,calendar_key(CALENDAR))==raw_pending
            calendar_device.set_offline(False)
            status(calendar_page,"Mixed checklist ready · other records retained")
            assert schedule_calls(CALENDAR)[-1]==remove_request and calendar_rows[CALENDAR][retained_key]==removed
            assert schedule_queue(CALENDAR)==[]
            load_calendar()
            before=len(schedule_calls(CALENDAR))
            calendar_page.once("dialog",lambda d:d.dismiss())
            click(calendar_page,"Schedule again: Calendar retained project")
            assert len(schedule_calls(CALENDAR))==before and calendar_rows[CALENDAR][retained_key]==removed
            calendar_drop_after.add((CALENDAR,"create_schedule"))
            calendar_page.once("dialog",lambda d:d.accept())
            click(calendar_page,"Schedule again: Calendar retained project")
            expect(calendar_page.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
            restore_request=schedule_calls(CALENDAR)[-1]
            assert restore_request[2]["p_change"]==dict(kind="create_schedule",id=CALENDAR_RETAINED,day=CALENDAR_DAY,base=5)
            restored=dict(revision=6,removed=False,payload={**retained_original["payload"],"done":False})
            assert calendar_rows[CALENDAR][retained_key]==restored
            click(calendar_page,"Sync checklists")
            status(calendar_page,"Mixed checklist ready · other records retained")
            assert schedule_calls(CALENDAR)[-1]==restore_request and calendar_rows[CALENDAR][retained_key]==restored
            assert calendar_receipts[CALENDAR][restore_request[2]["p_operation"]]["retained"]==removed
            assert schedule_queue(CALENDAR)==[]
            before_other_day=json.loads(json.dumps(calendar_rows[CALENDAR]))
            load_calendar("2028-03-01")
            schedule_project(CALENDAR_APP)
            status(calendar_page,"Mixed checklist ready · other records retained")
            assert schedule_calls(CALENDAR)[-1][2]["p_change"]["day"]=="2028-03-01"
            assert calendar_rows[CALENDAR]["sched:2028-03-01:"+CALENDAR_APP]==dict(revision=1,removed=False,payload={"done":False})
            assert all(calendar_rows[CALENDAR][key]==row for key,row in before_other_day.items())
            assert "Calendar retained project" not in calendar_page.evaluate("JSON.stringify(localStorage)")
            assert CALENDAR_DAY not in calendar_page.evaluate("JSON.stringify(localStorage)")

            # A race after the displayed observation cannot silently rebind
            # either the row base or the shared board base of a typed intent.
            for board,reason in ((CALENDAR_ROW,"blocked"),(CALENDAR_BOARD,"conflict")):
                select_board(calendar_page,board)
                status(calendar_page,"Mixed checklist ready · other records retained")
                load_calendar()
                calendar_races.add(board)
                if board==CALENDAR_ROW:
                    click(calendar_page,"Complete scheduled project: Calendar retained project")
                    expected=dict(kind="set_schedule_done",id=CALENDAR_RETAINED,day=CALENDAR_DAY,base=3,on=True)
                else:
                    schedule_project(CALENDAR_APP)
                    expected=dict(kind="create_schedule",id=CALENDAR_APP,day=CALENDAR_DAY,base=0)
                expect(calendar_page.locator("#revision-mount-status")).to_contain_text("Review needed")
                rejected=schedule_calls(board)[-1]
                queued=schedule_queue(board)[0]
                assert rejected[2]["p_change"]==expected and rejected[2]["p_base"]==1
                assert queued["id"]==rejected[2]["p_operation"] and queued["base"]==1
                assert queued["status"]=="review" and queued["reason"]==reason
                assert queued["intent"]==dict(field="ancillary",change=expected)
                assert calendar_receipts[board]=={}
                if board==CALENDAR_ROW:
                    assert calendar_rows[board][retained_key]["revision"]==4
                    assert calendar_rows[board][retained_key]["payload"]=={**retained_original["payload"],"concurrent":"retain concurrent value"}
                else:assert app_key not in calendar_rows[board]
                calendar_page.reload()
                expect(calendar_page.locator("#revision-mount-status")).to_contain_text("Review needed")
                assert schedule_queue(board)[0]==queued and len(schedule_calls(board))==1
                calendar_page.once("dialog",lambda d:d.accept())
                click(calendar_page,"Keep saved task")
                status(calendar_page,"Mixed checklist ready · other records retained")
                assert schedule_queue(board)==[] and calendar_receipts[board]=={}

            select_board(calendar_page,CALENDAR)
            status(calendar_page,"Mixed checklist ready · other records retained")
            load_calendar()
            expect(panel.get_by_role("button",name="Complete scheduled project: Calendar retained project",exact=True)).to_be_enabled()
            before_scope=len(schedule_calls(CALENDAR))
            select_board(calendar_page,FIRST_EMPTY)
            status(calendar_page,"Mixed checklist ready · other records retained")
            expect(panel.get_by_role("button",name="Complete scheduled project: Calendar retained project",exact=True)).to_have_count(0)
            calendar_page.evaluate("fixtureAuth(null,'SIGNED_OUT')")
            expect(calendar_page.locator("#revisionMountHost")).to_have_count(0)
            assert len(schedule_calls(CALENDAR))==before_scope
            for board in CALENDAR_BOARDS:
                assert saved(board=board)==originals[board]
                assert not [c for c in writes() if c[2].get("p_board")==board]
            print("PASS mounted calendar scheduling: original day/project keys, inactive/app/study/office creation, complete/reopen, retained remove/re-add, held targets, cancelled actions, stale row/board review, late day reply discard, offline/reload receipt recovery and scope cleanup")
        finally:
            calendar_device.close()
        sphere_device,sphere_page=device()
        try:
            status(sphere_page,"Synced · board revision 10")
            originals={board:saved(board=board) for board in SPHERE_BOARDS}
            initial_board=json.loads(json.dumps(sphere_boards[SPHERE]))
            def sphere_key(board):
                return "wf_revision_outbox_v2:"+json.dumps([FIRST,board,str(EPOCH)],separators=(",",":"))
            def sphere_calls(board):
                return [c for c in calls if c[1]=="change_ancillary" and c[2]["p_board"]==board]
            def sphere_queue(board):
                return json.loads(read_key(sphere_page,sphere_key(board)))["operations"]
            panel=sphere_page.locator("#mixed-sphere")
            def load_sphere():
                click(sphere_page,"Load Sphere controls")
                status(sphere_page,"Mixed checklist ready · other records retained")
            def sphere_action(label):
                load_sphere();click(sphere_page,label)
                status(sphere_page,"Mixed checklist ready · other records retained")
            def sphere_place(name,at):
                load_sphere();slot=panel.get_by_label("Target slot: "+name,exact=True)
                # Python's value keyword also matches option labels. Slots
                # have values 0..4 but labels 1..5, so select by strict index.
                slot.select_option(index=at)
                expect(slot).to_have_value(str(at))
                click(sphere_page,"Place in the Five: "+name)
                status(sphere_page,"Mixed checklist ready · other records retained")
                assert sphere_calls(SPHERE)[-1][2]["p_change"]["at"]==at
            def sphere_rank(name,value):
                load_sphere();panel.get_by_label("App rank: "+name,exact=True).fill(str(value))
                click(sphere_page,"Set app rank: "+name)
                status(sphere_page,"Mixed checklist ready · other records retained")
            def five(board=SPHERE):return sphere_boards[board]["payload"]["targetOrder"]
            def payload(item,board=SPHERE):return sphere_rows[board][item]["payload"]
            select_board(sphere_page,SPHERE)
            status(sphere_page,"Mixed checklist ready · other records retained")
            assert not any(c[1]=="read_sphere" for c in calls)
            assert sphere_calls(SPHERE)==[] and sphere_rows[SPHERE]==sphere_initial
            load_sphere()
            assert sphere_calls(SPHERE)==[] and sphere_rows[SPHERE]==sphere_initial
            for label in ("Akatsuki","Sphere special","Sphere inactive","Sphere archived","Sphere removed","Sphere malformed"):
                for action in ("Add to Sphere: ","Move to orbit: ","Return to table: ","Nominate for the Five: ",
                    "Place in the Five: ","Complete target: ","Set app rank: "):
                    controls=panel.get_by_role("button",name=action+label,exact=True)
                    for i in range(controls.count()):expect(controls.nth(i)).to_be_disabled()

            # Observe the durable typed intent at the very first RPC after
            # the click, before admission refresh or the write can start.
            sphere_page.evaluate("""([board,key])=>{
              window.fixtureSphereOriginal=window.fixtureMountRpc;
              window.fixtureSphereCaptured=null;
              window.fixtureMountRpc=(name,args,auth)=>{
                if(args.p_board===board&&window.fixtureSphereCaptured===null)
                  window.fixtureSphereCaptured={name,operations:JSON.parse(localStorage.getItem(key)||'{}').operations};
                return window.fixtureSphereOriginal(name,args,auth);
              };
            }""",[SPHERE,sphere_key(SPHERE)])
            sphere_drop_after.add((SPHERE,"set_sphere_nomination"))
            click(sphere_page,"Nominate for the Five: Sphere gamma")
            expect(sphere_page.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
            first_request=sphere_calls(SPHERE)[-1]
            first_change=first_request[2]["p_change"]
            assert first_change["kind"]=="set_sphere_nomination" and first_change["id"]==SPHERE_GAMMA and first_change["on"] is True
            assert first_change["base"]==3 and first_request[2]["p_base"]==1
            assert first_change["rows"]==[dict(id=p["id"],base=sphere_initial[p["id"]]["revision"])
                for p in sphere_projects if p["id"] not in ("app:sphere-removed","app:sphere-malformed")]
            assert first_change["order"]==[SPHERE_ALPHA,SPHERE_BETA,SPHERE_DELTA,SPHERE_ORBIT,SPHERE_GAMMA,"app:sphere-special"]
            captured=sphere_page.evaluate("fixtureSphereCaptured")
            assert captured["name"]!="wf_rev_change_ancillary" and len(captured["operations"])==1
            original_operation=captured["operations"][0]
            assert original_operation["id"]==first_request[2]["p_operation"] and original_operation["base"]==1
            assert original_operation["intent"]==dict(field="ancillary",change=first_change)
            assert sphere_queue(SPHERE)==[original_operation]
            assert payload(SPHERE_GAMMA)["nom"] is True and payload(SPHERE_GAMMA)["sph"] is False
            assert sphere_boards[SPHERE]==initial_board
            committed=json.loads(json.dumps(sphere_rows[SPHERE]))
            sphere_page.reload()
            status(sphere_page,"Mixed checklist ready · other records retained")
            assert sphere_calls(SPHERE)[-1]==first_request and len(sphere_receipts[SPHERE])==1
            assert sphere_rows[SPHERE]==committed and sphere_queue(SPHERE)==[]

            # Full Five: add leaves the nominee in orbit; explicit placement
            # displaces the last target without erasing its membership or done.
            sphere_action("Add to Sphere: Sphere gamma")
            assert five()==sphere_initial_five and payload(SPHERE_GAMMA)["sph"] is True and payload(SPHERE_GAMMA)["nom"] is True
            assert payload(SPHERE_ALPHA)["sph"] is True
            sphere_place("Sphere gamma",1)
            assert five()==[SPHERE_ALPHA,SPHERE_GAMMA,SPHERE_BETA,SPHERE_STUDY,SPHERE_OFFICE]
            assert payload(SPHERE_GAMMA)["nom"] is False
            assert payload(SPHERE_DELTA)["sph"] is True and payload(SPHERE_DELTA)["targetDone"] is True
            sphere_place("Sphere alpha",2)
            assert five()==[SPHERE_GAMMA,SPHERE_BETA,SPHERE_ALPHA,SPHERE_STUDY,SPHERE_OFFICE]
            assert payload(SPHERE_ALPHA)["nom"] is True
            load_sphere()
            panel.get_by_label("Target slot: Sphere alpha",exact=True).select_option(index=2)
            expect(panel.get_by_label("Target slot: Sphere alpha",exact=True)).to_have_value("2")
            expect(panel.get_by_role("button",name="Place in the Five: Sphere alpha",exact=True)).to_be_disabled()
            no_op_count=len(sphere_calls(SPHERE))
            before_completion=json.loads(json.dumps(sphere_boards[SPHERE]))
            click(sphere_page,"Complete target: Sphere gamma")
            status(sphere_page,"Mixed checklist ready · other records retained")
            assert len(sphere_calls(SPHERE))==no_op_count+1 and payload(SPHERE_GAMMA)["targetDone"] is True
            sphere_action("Reopen target: Sphere gamma")
            assert payload(SPHERE_GAMMA)["targetDone"] is False and sphere_boards[SPHERE]==before_completion
            sphere_action("Move to orbit: Sphere alpha")
            assert five()==[SPHERE_GAMMA,SPHERE_BETA,SPHERE_STUDY,SPHERE_OFFICE]
            assert payload(SPHERE_ALPHA)["sph"] is True and payload(SPHERE_ALPHA)["targetDone"] is False and payload(SPHERE_ALPHA)["nom"] is True
            assert payload(SPHERE_ALPHA)["rank"]>=6

            # Confirmed removal keeps original records. Cancellation sends
            # nothing; lost acknowledgment and offline recovery replay exactly.
            load_sphere();before=len(sphere_calls(SPHERE))
            before_remove=json.loads(json.dumps({"board":sphere_boards[SPHERE],"rows":sphere_rows[SPHERE]}))
            sphere_page.once("dialog",lambda d:d.dismiss())
            click(sphere_page,"Return to table: Sphere gamma")
            assert len(sphere_calls(SPHERE))==before and sphere_rows[SPHERE]==before_remove["rows"]
            sphere_drop_after.add((SPHERE,"sphere_remove"))
            sphere_page.once("dialog",lambda d:d.accept())
            click(sphere_page,"Return to table: Sphere gamma")
            expect(sphere_page.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
            remove_request=sphere_calls(SPHERE)[-1]
            assert remove_request[2]["p_change"]["kind"]=="sphere_remove" and remove_request[2]["p_change"]["id"]==SPHERE_GAMMA
            assert sphere_receipts[SPHERE][remove_request[2]["p_operation"]]["retained"]==before_remove
            assert five()==[SPHERE_BETA,SPHERE_STUDY,SPHERE_OFFICE] and payload(SPHERE_GAMMA)["sph"] is False
            retained_queue=read_key(sphere_page,sphere_key(SPHERE))
            removed=json.loads(json.dumps({"board":sphere_boards[SPHERE],"rows":sphere_rows[SPHERE]}))
            sphere_device.set_offline(True)
            expect(sphere_page.locator("#revision-mount-status")).to_contain_text("Offline")
            expect(panel.get_by_role("button",name="Load Sphere controls",exact=True)).to_be_disabled()
            assert read_key(sphere_page,sphere_key(SPHERE))==retained_queue
            sphere_device.set_offline(False)
            status(sphere_page,"Mixed checklist ready · other records retained")
            assert sphere_calls(SPHERE)[-1]==remove_request and sphere_queue(SPHERE)==[]
            assert {"board":sphere_boards[SPHERE],"rows":sphere_rows[SPHERE]}==removed
            sphere_page.reload();status(sphere_page,"Mixed checklist ready · other records retained")
            assert {"board":sphere_boards[SPHERE],"rows":sphere_rows[SPHERE]}==removed

            # Explicit orbit preserves a vacancy; add fills it. A rank change
            # can promote/demote and has its own completion/nomination rules.
            sphere_action("Move to orbit: Sphere gamma")
            assert five()==[SPHERE_BETA,SPHERE_STUDY,SPHERE_OFFICE] and payload(SPHERE_GAMMA)["sph"] is True
            load_sphere();sphere_page.once("dialog",lambda d:d.accept())
            click(sphere_page,"Return to table: Sphere gamma")
            status(sphere_page,"Mixed checklist ready · other records retained")
            sphere_action("Add to Sphere: Sphere gamma")
            assert five()==[SPHERE_BETA,SPHERE_STUDY,SPHERE_OFFICE,SPHERE_GAMMA]
            sphere_action("Complete target: Sphere gamma")
            sphere_rank("Sphere gamma",6)
            assert five()==[SPHERE_BETA,SPHERE_STUDY,SPHERE_OFFICE] and payload(SPHERE_GAMMA)["rank"]==6
            assert payload(SPHERE_GAMMA)["targetDone"] is False and payload(SPHERE_DELTA)["targetDone"] is False
            sphere_action("Nominate for the Five: Sphere gamma")
            sphere_rank("Sphere gamma",1)
            assert five()==[SPHERE_GAMMA,SPHERE_BETA,SPHERE_STUDY,SPHERE_OFFICE]
            assert payload(SPHERE_GAMMA)["rank"]==1 and payload(SPHERE_GAMMA)["nom"] is True
            assert payload(SPHERE_STUDY)["rank"]==123 and payload(SPHERE_OFFICE)["rank"]==77
            for item,row in sphere_rows[SPHERE].items():
                owned={"sph","rank","nom","targetDone"}
                assert {k:v for k,v in row["payload"].items() if k not in owned}=={k:v for k,v in sphere_initial[item]["payload"].items() if k not in owned}
                assert row["removed"]==sphere_initial[item]["removed"]
            assert {k:v for k,v in sphere_boards[SPHERE]["payload"].items() if k!="targetOrder"}=={k:v for k,v in initial_board["payload"].items() if k!="targetOrder"}
            assert sphere_queue(SPHERE)==[]
            assert "Sphere alpha" not in sphere_page.evaluate("JSON.stringify(localStorage)")
            assert "Retained sphere note" not in sphere_page.evaluate("JSON.stringify(localStorage)")

            # Either another pinned project or the board changes after the
            # fresh read. Review retains the exact original rows/order/base.
            for board,reason in ((SPHERE_ROW,"blocked"),(SPHERE_BOARD,"conflict")):
                select_board(sphere_page,board)
                status(sphere_page,"Mixed checklist ready · other records retained")
                load_sphere();sphere_races.add(board)
                click(sphere_page,"Nominate for the Five: Sphere gamma")
                expect(sphere_page.locator("#revision-mount-status")).to_contain_text("Review needed")
                rejected_request=sphere_calls(board)[-1];operation=sphere_queue(board)[0]
                assert operation["status"]=="review" and operation["reason"]==reason
                assert operation["base"]==1 and operation["id"]==rejected_request[2]["p_operation"]
                assert operation["intent"]==dict(field="ancillary",change=rejected_request[2]["p_change"])
                assert rejected_request[2]["p_change"]["base"]==3 and rejected_request[2]["p_change"]["id"]==SPHERE_GAMMA
                assert sphere_receipts[board]=={} and payload(SPHERE_GAMMA,board)["nom"] is False
                assert five(board)==sphere_initial_five
                if board==SPHERE_ROW:
                    assert payload(SPHERE_ALPHA,board)["concurrent"]=="retain other-row edit"
                    assert next(x for x in operation["intent"]["change"]["rows"] if x["id"]==SPHERE_ALPHA)["base"]==sphere_initial[SPHERE_ALPHA]["revision"]
                sphere_page.reload()
                expect(sphere_page.locator("#revision-mount-status")).to_contain_text("Review needed")
                assert sphere_queue(board)==[operation]
                sphere_page.once("dialog",lambda d:d.accept())
                click(sphere_page,"Keep saved task")
                status(sphere_page,"Mixed checklist ready · other records retained")
                assert sphere_queue(board)==[] and sphere_receipts[board]=={}

            select_board(sphere_page,SPHERE_HELD)
            status(sphere_page,"Mixed checklist ready · other records retained")
            load_sphere()
            assert sphere_calls(SPHERE_HELD)==[] and sphere_rows[SPHERE_HELD]==sphere_initial
            for name in ("Sphere alpha","Sphere gamma","Sphere study","Sphere office"):
                for action in ("Add to Sphere: ","Move to orbit: ","Place in the Five: ","Nominate for the Five: ","Complete target: "):
                    controls=panel.get_by_role("button",name=action+name,exact=True)
                    for i in range(controls.count()):expect(controls.nth(i)).to_be_disabled()
            select_board(sphere_page,SPHERE)
            status(sphere_page,"Mixed checklist ready · other records retained")
            load_sphere()
            expect(panel.get_by_label("Target slot: Sphere gamma",exact=True)).to_be_visible()
            click(sphere_page,"Load Special Flow")
            flow_panel=sphere_page.locator("#mixed-flow")
            flow_panel.get_by_label("Move task").select_option(value="second")
            flow_panel.get_by_label("Before task").select_option(value="first")
            click(sphere_page,"Move before")
            expect(sphere_page.locator("#revision-mount-status")).to_contain_text("Mixed checklist held")
            pending=sphere_queue(SPHERE)
            assert len(pending)==1 and pending[0]["intent"]["change"]["kind"]=="move_flow"
            sphere_page.reload()
            status(sphere_page,"Mixed checklist ready · other records retained")
            assert sphere_queue(SPHERE)==[] and flow_sequence==["archived","second","first"]
            before_scope=len(sphere_calls(SPHERE))
            select_board(sphere_page,FIRST_EMPTY)
            status(sphere_page,"Mixed checklist ready · other records retained")
            expect(panel.get_by_label("Target slot: Sphere gamma",exact=True)).to_have_count(0)
            sphere_page.evaluate("fixtureAuth(null,'SIGNED_OUT')")
            expect(sphere_page.locator("#revisionMountHost")).to_have_count(0)
            assert len(sphere_calls(SPHERE))==before_scope
            for board in SPHERE_BOARDS:
                assert saved(board=board)==originals[board]
                assert not [c for c in writes() if c[2].get("p_board")==board]
            print("PASS mounted Target/Sphere: original mixed-kind Five, add/place/orbit/remove, displacement, vacancy, nomination/completion/rank rules, cancellation, queue before first refresh, lost acknowledgment/reload, offline recovery, exact stale row/board review, held targets, source preservation and scope cleanup")
        finally:
            sphere_device.close()
        print("PASS actual mounted Auth: protected/ordinary scope routing, ordinary cold offline reload/expired-session draft retention, flat/nested/lifecycle/run and hub dispatch, offline conflict/reload, board switch, token/account retirement, held reconnect, disabled browser CC")
    finally:
        desktop.close();mobile.close()
