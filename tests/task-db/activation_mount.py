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
        insert(admin,SECOND,BOARD,OTHER,"Owner B private project")
    calls=[]; pending=[]; acks=[]; defers=[]; held_scopes=set()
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
          let listeners=[],owner=a,tokenVersion=1;
          let session=()=>owner?{user:{id:owner,email:"mount-fixture@example.invalid"},access_token:"token:"+owner+":"+tokenVersion,
            refresh_token:"fixture",expires_at:Math.floor(Date.now()/1000)+3600}:null;
          window.fixtureAuth=(next,event="SIGNED_IN")=>{
            owner=next;tokenVersion++;
            for(const f of [...listeners])f(event,session());
          };
          window.fixtureLegacyCalls=0;
          const client={auth:{
            onAuthStateChange(fn){listeners.push(fn);queueMicrotask(()=>fn("INITIAL_SESSION",session()));return {data:{subscription:{unsubscribe(){listeners=listeners.filter(x=>x!==fn);}}}};},
            async getSession(){return {data:{session:session()}};},
            async refreshSession(){return {data:{session:session()}};},
            async signOut(){window.fixtureAuth(null,"SIGNED_OUT");return {error:null};}
          },from(){window.fixtureLegacyCalls++;throw Error("Legacy table access prohibited");},
          rpc(name,args){return {setHeader(k,v){if(k!=="Authorization")throw Error("Missing pinned token");
            return window.fixtureMountRpc(name,args,v);}};}};
          window.supabase={createClient:()=>client};
        })();""".replace("ARGS",json.dumps([FIRST,SECOND,BOARD,legacy_key,original,prior_key,prior,other_key,with_legacy])))
        def route(r):
            path=urlsplit(r.request.url).path; name=Path(path).name
            if path=="/":return r.fulfill(content_type="text/html",body=shell,headers={"Content-Security-Policy":
                "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; worker-src 'none'"})
            if name=="weekly-focus-app.js":return r.fulfill(content_type="text/javascript",body=enabled)
            if name in scripts or re.fullmatch(r"wf-revision-[\w-]+\.mjs",name):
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
            with connect("wf_demo_gateway") as db,request(db,json.dumps({"sub":owner})):
                if name=="list_mount_boards":
                    return {"data":[{"board_id":x[0]} for x in db.execute("select * from wf_activation.list_mount_boards()")],"error":None}
                board=args["p_board"]
                if name=="read_scope":
                    # Existing mount fixture serves only explicit registered
                    # bindings. The actual hosted candidate's legacy/held
                    # branches are exercised in hosted_candidate.py.
                    rows=db.execute("select * from wf_activation.read_mount(%s)",(board,)).fetchall()
                    return {"data":[dict(owner_id=str(o),board_id=b,epoch=str(e),protocol=p,
                                         mode="held" if (str(o),b) in held_scopes else "revision") for o,b,e,p in rows],"error":None}
                if name=="read_mount":
                    raise AssertionError("Mount must use explicit scope disposition")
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
        pc.evaluate("fixtureAuth(null,'SIGNED_OUT')")
        expect(pc.locator("#revisionMountHost")).to_have_count(0)
        assert read_key(pc,legacy_key)==changed and read_key(pc,prior_key)==prior
        assert read_key(pc,other_key)=='{"private":"Owner B evidence"}'
        print("PASS actual mounted Auth: legacy evidence retention, scoped admission, combined flat/nested/lifecycle/run and hub dispatch, offline conflict/reload, board switch, token/account retirement, disabled browser CC")
    finally:
        desktop.close();mobile.close()
