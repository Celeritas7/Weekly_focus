"""Exercise the enrolled completion transport using real Chromium and PostgreSQL.

The page's RPC client is a fixture shim, not Supabase/PostgREST. The pinned
token maps to a synthetic gateway claim; no real credential or data is used.
"""
from pathlib import Path
import json
import re
from urllib.parse import urlsplit

from permissions import request

ROOT = Path(__file__).resolve().parents[2]
OWNER = "00000000-0000-4000-8000-000000000001"
BOARD = "transport-board"
ITEM = "app:transport"
EPOCH = "33333333-3333-4333-8333-333333333333"
OTHER = "44444444-4444-4444-8444-444444444444"
TOKEN = "fixture-pinned-owner-a"
LIFECYCLE_BOARD = "rendered-lifecycle-board"
WRITER_BOARD = "rendered-writer-board"
ADVANCED_BOARD = "rendered-advanced-board"
DUE_BOARD = "rendered-due-board"


def check_activation_browser(connect, browser):
    payload = {"notes":"retain", "ccActive":False, "extra":{"keep":True},
               "subtasks":[{"id":"leaf","done":False,"u":2,"rating":4}]}
    with connect("fixture_admin") as admin:
        admin.execute("""insert into wf_activation.entries(user_id,board_id,item_key,payload,updated_at)
            values(%s,%s,%s,%s::jsonb,now())""",(OWNER,BOARD,ITEM,json.dumps(payload)))
        with admin.transaction():
            admin.execute("lock table wf_activation.entries in share row exclusive mode")
            admin.execute("insert into wf_activation.enrollment values(%s,%s,%s)",(OWNER,BOARD,EPOCH))

    with connect("fixture_admin") as admin, admin.transaction():
        admin.execute("lock table wf_activation.entries in share row exclusive mode")
        admin.execute("insert into wf_activation.enrollment values(%s,%s,%s)",(OWNER,LIFECYCLE_BOARD,EPOCH))
        admin.execute("insert into wf_activation.inventory(user_id,board_id) values(%s,%s)",(OWNER,LIFECYCLE_BOARD))
    calls = []
    hub = {"pending": [], "acks": [], "defers": [], "lose_ack": False, "cc_hook": None}
    allowed = {"wf-revision-completion.mjs", "wf-revision-outbox.mjs", "wf-revision-lifecycle.mjs",
               "wf-revision-integrations.mjs", "wf-revision-writers.mjs"}

    def device(rendered=False, width=1280, edits=False, lifecycle=False, integrations=False, advanced=False, due=False):
        board = DUE_BOARD if due else ADVANCED_BOARD if advanced else WRITER_BOARD if integrations else LIFECYCLE_BOARD if lifecycle else BOARD
        context = browser.new_context(viewport={"width":width,"height":800})
        if edits:
            context.add_init_script("""localStorage.setItem("wf_ctx_vocab", JSON.stringify([["@train","Train","train",""]]));""")
        if rendered:
            shell = (ROOT/"index.html").read_text()
            app_scripts = {"wf-login.js","wf-task-data.js","wf-task-engine.js",
                           "weekly-focus-app.js","wf-detail-ui.js","wf-sphere-draft.js"}
            if integrations:
                app_scripts.add("akatsuki-client.js")
            shell = re.sub(r'<script\b[^>]*\bsrc="([^"]+)"[^>]*></script>',
                           lambda m:m[0] if Path(urlsplit(m[1]).path).name in app_scripts else "",shell)
            anchor = '<script defer src="js/weekly-focus-app' if advanced else '<script defer src="js/wf-detail-ui'
            shell = shell.replace(anchor,'<script type="module" src="/activation-view-fixture.mjs"></script>\n'+anchor)
            toolbar = """<aside id="activation-view" style="position:fixed;bottom:0;left:0;
                z-index:350;background:white;color:black;padding:.5rem;max-width:100%;
                border:1px solid #999;font:14px system-ui"></aside>"""
            shell = re.sub(r"<body\b([^>]*)>",lambda m:f'<body{m[1]} data-owner="{OWNER}" data-board="{board}" data-epoch="{EPOCH}" data-item="{ITEM}">'+toolbar,shell,count=1)
        def route(r):
            path = urlsplit(r.request.url).path
            name = Path(path).name
            if name in allowed or rendered and name in app_scripts | {"wf-revision-completion-view.mjs","wf-revision-lifecycle-view.mjs"} or integrations and name=="wf-cc-bridge-v2.js":
                return r.fulfill(content_type="text/javascript",body=(ROOT/"js"/name).read_bytes())
            if not rendered:
                return r.fulfill(content_type="text/html",body="<title>Enrolled transport fixture</title>")
            if path=="/activation-view-fixture.mjs":
                return r.fulfill(content_type="text/javascript",body=Path(__file__).with_name(name).read_bytes())
            if re.fullmatch(r"/css/[\w-]+\.css",path) and (ROOT/path[1:]).is_file():
                return r.fulfill(content_type="text/css",body=(ROOT/path[1:]).read_bytes())
            if path=="/":
                return r.fulfill(content_type="text/html",body=shell,headers={"Content-Security-Policy":
                    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; "
                    "img-src 'self' data:; connect-src 'self'; worker-src 'none'; frame-ancestors 'none'"})
            return r.fulfill(status=404,body="")
        context.route("http://localhost/**",route)
        page = context.new_page()
        def rpc(name,args,authorization):
            assert authorization == "Bearer "+TOKEN
            calls.append((name,args.copy()))
            if integrations and name in ("akatsuki_consume","akatsuki_ack","akatsuki_defer"):
                assert args["p_app"]=="wf"
                if name=="akatsuki_consume":
                    return {"data":hub["pending"],"error":None}
                if name=="akatsuki_defer":
                    hub["defers"].append(args.copy())
                else:
                    assert args["p_status"]=="delivered"
                    hub["acks"].append(args.copy())
                    if hub["lose_ack"]:
                        hub["lose_ack"]=False
                        return {"data":None,"error":{"message":"lost hub acknowledgment"}}
                    hub["pending"]=[row for row in hub["pending"] if row["seq"]!=args["p_seq"]]
                return {"data":None,"error":None}
            assert args["p_board"]==board
            with connect("wf_demo_gateway") as db, request(db,json.dumps({"sub":OWNER})):
                if integrations and name=="apply_roadmap":
                    assert set(args)=={"p_board","p_epoch","p_seq","p_item","p_sub","p_base","p_kind"}
                    status,version,at=db.execute("select * from wf_activation.apply_roadmap(%s,%s,%s,%s,%s,%s,%s)",
                        (board,args["p_epoch"],args["p_seq"],args["p_item"],args["p_sub"],args["p_base"],args["p_kind"])).fetchone()
                    return {"data":[dict(status=status,version=version,at=at.isoformat() if at else None)],"error":None}
                if lifecycle:
                    if name=="read_lifecycle":
                        assert set(args)=={"p_board"}
                        rows=db.execute("select * from wf_activation.read_lifecycle(%s)",(board,)).fetchall()
                        return {"data":[dict(epoch=str(e),revision=v,payload=p) for e,v,p in rows],"error":None}
                    assert name=="change_lifecycle" and set(args)=={"p_board","p_epoch","p_operation","p_base","p_change"}
                    status,ver=db.execute("select * from wf_activation.change_lifecycle(%s,%s,%s,%s,%s::jsonb)",
                        (board,args["p_epoch"],args["p_operation"],args["p_base"],json.dumps(args["p_change"]))).fetchone()
                    return {"data":[dict(status=status,version=ver)],"error":None}
                assert args["p_item"]==ITEM
                if name=="read_entry":
                    rows=db.execute("select * from wf_activation.read_entry(%s,%s)",(board,ITEM)).fetchall()
                    return {"data":[dict(epoch=str(e),revision=v,payload=p) for e,v,p in rows],"error":None}
                assert name in ("complete","edit_task","edit_advanced")
                if name=="edit_advanced":
                    assert advanced
                last="p_done" if name=="complete" else "p_change"
                assert set(args)=={"p_board","p_item","p_epoch","p_operation","p_base","p_sub",last}
                if name=="complete":
                    status,ver=db.execute("select * from wf_activation.complete(%s,%s,%s,%s,%s,%s,%s)",
                        (board,ITEM,args["p_epoch"],args["p_operation"],args["p_base"],args["p_sub"],args[last])).fetchone()
                else:
                    endpoint = "edit_advanced" if name=="edit_advanced" else "edit_task"
                    status,ver=db.execute(f"select * from wf_activation.{endpoint}(%s,%s,%s,%s,%s,%s,%s::jsonb)",
                        (board,ITEM,args["p_epoch"],args["p_operation"],args["p_base"],args["p_sub"],json.dumps(args[last]))).fetchone()
                return {"data":[dict(status=status,version=ver)],"error":None}
        page.expose_function("fixtureRpc",rpc)
        if integrations:
            def cc_rpc(name,args):
                assert args["p_board"]==board and args["p_epoch"]==EPOCH
                calls.append((name,args.copy()))
                if name=="reflect_cc" and hub["cc_hook"]:
                    hook=hub["cc_hook"]
                    hub["cc_hook"]=None
                    hook()
                # Trusted role is bound inside the test host, never in JS.
                with connect("wf_demo_cc") as db:
                    if name=="read_cc":
                        assert set(args)=={"p_board","p_epoch"}
                        rows=db.execute("select * from wf_activation.read_cc(%s,%s)",(board,EPOCH)).fetchall()
                        return {"data":[dict(epoch=str(e),item=i,revision=v,current_flag=c,desired=d,team_revision=t)
                            for e,i,v,c,d,t in rows],"error":None}
                    assert name=="reflect_cc" and set(args)=={"p_board","p_epoch","p_item","p_base","p_team_revision","p_desired"}
                    status,version=db.execute("select * from wf_activation.reflect_cc(%s,%s,%s,%s,%s,%s)",
                        (board,EPOCH,args["p_item"],args["p_base"],args["p_team_revision"],args["p_desired"])).fetchone()
                    return {"data":[dict(status=status,version=version)],"error":None}
            page.expose_function("fixtureCcRpc",cc_rpc)
        page.goto("http://localhost/?advanced=1" if advanced else "http://localhost/?integrations=1" if integrations else "http://localhost/?lifecycle=1" if lifecycle else "http://localhost/?edits=1" if edits else "http://localhost/")
        return context,page

    def boot(page, epoch=EPOCH, allow_edits=False):
        page.evaluate("""async ([owner,board,epoch,token,allowEdits])=>{
            const {openRevisionCompletion}=await import('/wf-revision-completion.mjs');
            window.active=true; window.drop=false; window.dropRead=false; window.failRead=false; window.switchAfter=false;
            const client={rpc(name,args){return {async setHeader(key,value){
                if(key!=='Authorization')throw Error('Missing pinned token');
                const reply=await fixtureRpc(name,args,value);
                if(name==='complete' && window.switchAfter)window.active=false;
                if(name==='complete' && window.drop)throw Error('lost commit reply');
                if(name==='complete' && window.dropRead)window.failRead=true;
                if(name==='read_entry' && window.failRead){window.failRead=false;throw Error('lost fresh read');}
                return reply;
            }}}};
            window.q=openRevisionCompletion({client,owner,board,epoch,token,allowEdits,current:()=>window.active});
        }""",[OWNER,BOARD,epoch,TOKEN,allow_edits])

    def expect_error(page, expression, needle):
        message=page.evaluate("""async expression=>{try{await eval(expression);return '';}catch(e){return e.message;}}""",expression)
        assert needle in message,(expression,message)

    def state(page):
        return page.evaluate("q.inspect()")

    def edit(page,base,done):
        return page.evaluate("([base,done])=>q.enqueue('app:transport',base,'leaf',done)",[base,done])

    ctx,pc=device()
    other_ctx,phone=device()
    try:
        for page in (pc,phone):
            boot(page)
            assert page.evaluate("q.pull('app:transport')")["revision"]==1
        # No network needed to retain an edit. Actual Chromium storage and
        # Web Locks preserve its identity and original base across reload.
        before=len(calls)
        stale=edit(pc,1,True)
        assert len(calls)==before
        expect_error(pc,"q.enqueue('app:transport',1,'leaf',true)","pending edit")
        pc.reload();boot(pc)
        assert state(pc)["operations"][0]["id"]==stale
        edit(phone,1,True)
        assert phone.evaluate("q.sync('app:transport')")["revision"]==2
        edit(phone,2,False)
        assert phone.evaluate("q.sync('app:transport')")["revision"]==3
        assert pc.evaluate("q.sync('app:transport')")["revision"]==3
        review=state(pc)["operations"][0]
        assert (review["id"],review["base"],review["reason"])==(stale,1,"conflict")
        expect_error(pc,"q.review("+json.dumps(stale)+",2,true)","Refresh")
        pc.evaluate("id=>q.review(id,3,true)",stale)
        revised=state(pc)["operations"][0]
        assert revised["base"]==3 and revised["id"]!=stale

        pc.evaluate("window.drop=true")
        expect_error(pc,"q.sync('app:transport')","lost commit reply")
        assert state(pc)["operations"][0]==revised
        pc.reload();boot(pc)
        assert pc.evaluate("q.sync('app:transport')")["revision"]==4
        assert state(pc)["operations"]==[]
        assert state(pc)["snapshots"][0]["payload"]["notes"]=="retain"
        edit(pc,4,False)
        pending=state(pc)["operations"][0]
        pc.evaluate("window.dropRead=true")
        expect_error(pc,"q.sync('app:transport')","lost fresh read")
        assert state(pc)["operations"][0]==pending
        pc.evaluate("window.dropRead=false")
        assert pc.evaluate("q.sync('app:transport')")["revision"]==5
        assert state(pc)["operations"]==[]

        edit(pc,5,True)
        pending=state(pc)["operations"][0]
        # Reopening under another enrollment cannot drain the previous queue.
        boot(pc,OTHER)
        assert state(pc)["operations"]==[]
        expect_error(pc,"q.sync('app:transport')","Enrollment")
        boot(pc)
        assert state(pc)["operations"][0]==pending
        # Account/scope change during the committed response: do not dequeue.
        pc.evaluate("window.switchAfter=true")
        expect_error(pc,"q.sync('app:transport')","account")
        boot(pc)
        assert state(pc)["operations"][0]==pending
        assert pc.evaluate("q.sync('app:transport')")["revision"]==6
        assert state(pc)["operations"]==[]
        assert state(pc)["snapshots"][0]["revision"]==6
        pc.evaluate("window.active=false")
        before=len(calls)
        expect_error(pc,"q.sync('app:transport')","account")
        assert len(calls)==before
        with connect("fixture_admin") as admin:
            revision,saved=admin.execute("""select revision,payload from wf_activation.entries
              where user_id=%s and board_id=%s and item_key=%s""",(OWNER,BOARD,ITEM)).fetchone()
            assert revision==6 and saved["subtasks"][0]["done"] is True
            assert saved["subtasks"][0]["rating"]==4 and saved["extra"]==payload["extra"]
            assert saved["notes"]==payload["notes"] and saved["ccActive"] is False
            assert admin.execute("select count(*) from wf_activation.receipts where user_id=%s and board_id=%s",
                                 (OWNER,BOARD)).fetchone()==(5,)
        for op in (revised,pending):
            sends=[args for name,args in calls if name=="complete" and args["p_operation"]==op["id"]]
            assert len(sends)==2 and sends[0]==sends[1]
        print("PASS enrolled Chromium transport: exact epoch, offline queue/reload, stale conflict/review, pinned token, lost commit/read, account-change replay")
    finally:
        ctx.close();other_ctx.close()
    check_rendered_completion(connect, device, calls)
    ctx,pc=device()
    remote,phone=device()
    try:
        for page in (pc,phone):
            boot(page,allow_edits=True)
            assert page.evaluate("q.pull('app:transport')")["revision"]==12
        pc.evaluate("""q.enqueueEdit('app:transport',12,'new-task',{kind:'add',title:'New checklist item'})""")
        assert pc.evaluate("q.sync('app:transport')")["revision"]==13
        expect_error(phone,"q.enqueueEdit('app:transport',12,'leaf',{kind:'edit',fields:{src:'forged'}})","not eligible")
        phone.evaluate("""q.enqueueEdit('app:transport',12,'leaf',{kind:'edit',fields:{t:'Reviewed title'}})""")
        assert phone.evaluate("q.sync('app:transport')")["revision"]==13
        draft=state(phone)["operations"][0]
        assert draft["reason"]=="conflict" and draft["base"]==12
        phone.evaluate("id=>q.review(id,13,true)",draft["id"])
        assert phone.evaluate("q.sync('app:transport')")["revision"]==14
        assert phone.evaluate("q.pull('app:transport')")["payload"]["subtasks"][0]["t"]=="Reviewed title"
        assert pc.evaluate("q.pull('app:transport')")["revision"]==14
        pc.evaluate("""q.enqueueEdit('app:transport',14,'new-task',{kind:'remove'})""")
        pc.reload();boot(pc)
        retained=state(pc)["operations"][0]
        expect_error(pc,"q.sync('app:transport')","edit-capable")
        assert state(pc)["operations"][0]==retained
        assert pc.evaluate("q.pull('app:transport')")["revision"]==14
        boot(pc,allow_edits=True)
        assert pc.evaluate("q.sync('app:transport')")["revision"]==15
        final=pc.evaluate("q.pull('app:transport')")["payload"]
        assert final["notes"]=="retain" and final["subtasks"][0]["rating"]==4
        assert final["subtasks"][1]["id"]=="new-task" and final["subtasks"][1]["del"] is True
        assert state(pc)["operations"]==[]
        print("PASS enrolled flat edits: browser add, stale rename review, reload, completion-only refusal and tombstone")
    finally:
        ctx.close();remote.close()
    check_rendered_edits(connect, device, calls)
    check_rendered_lifecycle(connect, device, calls)
    check_rendered_integrations(connect, device, calls, hub)
    check_rendered_advanced(connect, device, calls)


def check_rendered_completion(connect, device, calls):
    """Use the shipped checklist controls, not direct calls to transport APIs."""
    from playwright.sync_api import expect
    desktop, pc = device(rendered=True, width=1280)
    mobile, phone = device(rendered=True, width=390)
    try:
        def status(page, message):
            expect(page.locator("#revision-view-status")).to_have_text(message)
        def open_card(page):
            page.get_by_role("button",name="Open sample task",exact=True).click()
        def leaf(page):
            return page.locator('#bsBody [data-sid="leaf"] [data-act="subtoggle"]')
        def checked(page, value):
            expect(leaf(page)).to_have_class(re.compile(r"\bon\b") if value else re.compile(r"^sub-check$"))
        def saved(page):
            return page.evaluate("""() => JSON.parse(localStorage.getItem(
                'wf_revision_outbox_v2:'+JSON.stringify([document.body.dataset.owner,
                 document.body.dataset.board,document.body.dataset.epoch])))""")
        for page in (pc,phone):
            status(page,"Synced · revision 6")
            open_card(page)
            checked(page,True)
            expect(leaf(page)).to_be_enabled()

        # Desktop queues a real checkbox edit while disconnected. Phone
        # reopens and completes the task at a newer revision.
        desktop.set_offline(True)
        before=len(calls)
        leaf(pc).click()
        status(pc,"Edit saved on this device.")
        checked(pc,False)
        expect(leaf(pc)).to_be_disabled()
        pending=saved(pc)["operations"][0]
        assert pending["base"]==6 and pending["intent"]==dict(field="done",sub="leaf",value=False)
        assert len(calls)==before
        leaf(phone).click()
        status(phone,"Synced · revision 7")
        expect(leaf(phone)).to_be_enabled()
        checked(phone,False)
        leaf(phone).click()
        status(phone,"Synced · revision 8")
        checked(phone,True)
        desktop.set_offline(False)
        status(pc,"Review needed. Saved task: complete. Your edit: open.")
        checked(pc,True)
        expect(leaf(pc)).to_be_disabled()
        review=saved(pc)["operations"][0]
        assert review["status"]=="review" and review["id"]==pending["id"] and review["base"]==6
        pc.get_by_role("button",name="Apply my edit",exact=True).click()
        status(pc,"Synced · revision 9")
        checked(pc,False)
        assert saved(pc)["operations"]==[]

        # A lost commit response retains the exact checkbox intent; the real
        # Sync now control retries it and shows the authoritative result.
        pc.evaluate("window.loseReply=true")
        leaf(pc).click()
        expect(pc.locator("#revision-view-status")).to_contain_text("lost commit reply")
        uncertain=saved(pc)["operations"][0]
        assert uncertain["base"]==9 and uncertain["intent"]["value"] is True
        expect(leaf(pc)).to_be_disabled()
        pc.evaluate("window.loseReply=false")
        pc.get_by_role("button",name="Sync now",exact=True).click()
        status(pc,"Synced · revision 10")
        checked(pc,True)
        assert saved(pc)["operations"]==[]
        sends=[args for name,args in calls if name=="complete" and args["p_operation"]==uncertain["id"]]
        assert len(sends)==2 and sends[0]==sends[1]

        # A second stale offline edit is explicitly discarded, not replayed.
        desktop.set_offline(True)
        leaf(pc).click()
        status(pc,"Edit saved on this device.")
        phone.get_by_role("button",name="Sync now",exact=True).click()
        status(phone,"Synced · revision 10")
        leaf(phone).click()
        status(phone,"Synced · revision 11")
        expect(leaf(phone)).to_be_enabled()
        leaf(phone).click()
        status(phone,"Synced · revision 12")
        desktop.set_offline(False)
        status(pc,"Review needed. Saved task: complete. Your edit: open.")
        pc.get_by_role("button",name="Keep saved task",exact=True).click()
        status(pc,"Synced · revision 12")
        checked(pc,True)
        assert saved(pc)["operations"]==[]

        # Losing the verified scope must hide the prior task and stop dispatch.
        before=len(calls)
        pc.evaluate("window.enrolledScope=false")
        pc.get_by_role("button",name="Sync now",exact=True).click()
        status(pc,"Account, board or enrollment changed.")
        expect(leaf(pc)).to_have_count(0)
        assert len(calls)==before
        with connect("fixture_admin") as admin:
            rev,payload=admin.execute("""select revision,payload from wf_activation.entries
              where user_id=%s and board_id=%s and item_key=%s""",(OWNER,BOARD,ITEM)).fetchone()
            assert rev==12 and payload["subtasks"][0]["done"] is True
            assert payload["notes"]=="retain" and payload["subtasks"][0]["rating"]==4
            assert admin.execute("select count(*) from wf_activation.receipts where user_id=%s and board_id=%s",
                                 (OWNER,BOARD)).fetchone()==(11,)
        print("PASS rendered enrolled completion: actual desktop/mobile-width checklist, offline intent, conflict choices, replay and scope loss")
    finally:
        desktop.close();mobile.close()


def check_rendered_edits(connect, device, calls):
    """Exercise existing full-card editing controls through the opted-in view.

    The fixture serves the shell even on offline reopen; this is not a
    production service-worker or physical-device acceptance test.
    """
    from playwright.sync_api import expect
    desktop, pc = device(rendered=True, width=1280, edits=True)
    mobile, phone = device(rendered=True, width=390, edits=True)

    def status(page, value):
        expect(page.locator("#revision-view-status")).to_have_text(value)

    def sync(page, revision):
        page.get_by_role("button",name="Sync now",exact=True).click()
        status(page, f"Synced · revision {revision}")

    def card(page):
        page.get_by_role("button",name="Open sample task",exact=True).click()

    def saved():
        with connect("fixture_admin") as admin:
            return admin.execute("""select revision,payload from wf_activation.entries
                where user_id=%s and board_id=%s and item_key=%s""",(OWNER,BOARD,ITEM)).fetchone()

    def row(page, sid):
        return page.locator('#bsBody .subs .sub-row[data-sid="'+sid+'"]')

    def command(page, sid, act):
        row(page,sid).locator('[data-act="'+act+'"]').click()

    def queue(page):
        return page.evaluate("""() => JSON.parse(localStorage.getItem(
            'wf_revision_outbox_v2:'+JSON.stringify([document.body.dataset.owner,
             document.body.dataset.board,document.body.dataset.epoch])))""")

    def rename(page,sid,title):
        command(page,sid,"subedit-start")
        page.locator("dialog.wf-writer .wf-writer-input").fill(title)
        page.locator("dialog.wf-writer").get_by_role("button",name="Save",exact=True).click()
        expect(page.locator("dialog.wf-writer")).to_have_count(0)

    def add(page,title,revision):
        page.locator("#bsBody .sub-new").fill(title)
        page.locator("#bsBody .sub-addbtn").click()
        status(page, f"Synced · revision {revision}")
        rev,payload=saved()
        assert rev==revision
        return next(t["id"] for t in payload["subtasks"] if t.get("t")==title)

    try:
        for page in (pc,phone):
            status(page,"Synced · revision 15")
            card(page)
            expect(page.locator("#bsBody .sub-addbtn")).to_be_enabled()
        first=add(pc,"First preview task",16)
        second=add(pc,"Second preview task",17)
        rename(pc,first,"Renamed preview task")
        status(pc,"Synced · revision 18")

        command(pc,first,"ctxedit")
        expect(pc.locator("#taskModal")).to_have_class(re.compile(r"\bopen\b"))
        pc.locator("#tkDateInput").fill("2027-01-05")
        pc.locator('[data-tktime="09:00"]').click()
        pc.locator('[data-tkmd="o"]').click()
        pc.locator('[data-tkloc="Home"]').click()
        pc.locator('[data-tkctx="@train"]').click()
        pc.locator("#tkUrg").click()
        pc.locator("#tkDl").click()
        pc.locator("#tkSave").click()
        status(pc,"Synced · revision 19")
        expect(pc.locator("#taskModal")).not_to_have_class(re.compile(r"\bopen\b"))
        task=next(t for t in saved()[1]["subtasks"] if t["id"]==first)
        assert all(task[k]==v for k,v in dict(when="2027-01-05T09:00",md="o",
            loc="Home",ctx=["@train"],urg=True,dl=True).items()), task

        command(pc,first,"tagcycle")
        status(pc,"Synced · revision 20")
        assert next(t for t in saved()[1]["subtasks"] if t["id"]==first)["tag"]=="ca"
        command(pc,first,"latpark")
        status(pc,"Synced · revision 21")
        parked=pc.locator('#bsBody .lat-list [data-sid="'+first+'"]')
        expect(parked).to_have_count(1)
        assert next(t for t in saved()[1]["subtasks"] if t["id"]==first)["lat"] is True
        parked.locator("[data-latrv]").fill("2027-02-01")
        status(pc,"Synced · revision 22")
        assert next(t for t in saved()[1]["subtasks"] if t["id"]==first)["rv"]=="2027-02-01"
        parked.locator('[data-act="latback"]').click()
        status(pc,"Synced · revision 23")
        task=next(t for t in saved()[1]["subtasks"] if t["id"]==first)
        assert task["lat"] is False and task["rv"]==""

        command(pc,second,"subup")
        status(pc,"Synced · revision 24")
        assert [t["id"] for t in saved()[1]["subtasks"]]==["leaf","new-task",second,first]
        command(pc,second,"subdel")
        status(pc,"Synced · revision 25")
        assert next(t for t in saved()[1]["subtasks"] if t["id"]==second)["del"] is True
        expect(row(pc,second)).to_have_count(0)

        # A full card reopened offline must recover the typed intent, not
        # optimistically replace a newer snapshot or fall back to patch().
        sync(phone,25)
        desktop.set_offline(True)
        before=len(calls)
        rename(pc,first,"Offline title")
        expect(pc.locator("#revision-view-status")).to_contain_text("Pending:")
        expect(pc.locator("#revision-view-status")).to_contain_text("Offline title")
        pending=queue(pc)["operations"][0]
        assert pending["base"]==25 and pending["intent"]==dict(field="edit",sub=first,
            value=dict(kind="edit",fields=dict(t="Offline title")))
        assert len(calls)==before
        expect(pc.locator("#bsBody .sub-addbtn")).to_be_disabled()
        pc.reload()
        expect(pc.locator("#revision-view-status")).to_contain_text("Offline title")
        assert queue(pc)["operations"][0]==pending and len(calls)==before
        card(pc)
        expect(row(pc,first).locator('[data-act="subedit-start"]')).to_have_text("Renamed preview task")
        expect(row(pc,first).locator('[data-act="subedit-start"]')).to_be_disabled()

        rename(phone,first,"Competing mobile title")
        status(phone,"Synced · revision 26")
        desktop.set_offline(False)
        expect(pc.locator("#revision-view-status")).to_contain_text("Review needed.")
        expect(pc.locator("#revision-view-status")).to_contain_text("Competing mobile title")
        expect(pc.locator("#revision-view-status")).to_contain_text("Offline title")
        assert queue(pc)["operations"][0]["id"]==pending["id"]
        pc.get_by_role("button",name="Apply my edit",exact=True).click()
        status(pc,"Synced · revision 27")
        expect(row(pc,first).locator('[data-act="subedit-start"]')).to_have_text("Offline title")
        assert queue(pc)["operations"]==[]

        # Retry the exact operation after a committed response disappears.
        pc.evaluate("window.loseReply=true")
        command(pc,first,"tagcycle")
        expect(pc.locator("#revision-view-status")).to_contain_text("lost commit reply")
        uncertain=queue(pc)["operations"][0]
        assert uncertain["base"]==27
        pc.evaluate("window.loseReply=false")
        sync(pc,28)
        sends=[args for name,args in calls if name=="edit_task" and args["p_operation"]==uncertain["id"]]
        assert len(sends)==2 and sends[0]==sends[1]
        assert queue(pc)["operations"]==[]
        rev,payload=saved()
        assert rev==28 and payload["notes"]=="retain" and payload["ccActive"] is False
        assert payload["extra"]=={"keep":True} and payload["subtasks"][0]["rating"]==4
        assert payload["subtasks"][1]["id"]=="new-task" and payload["subtasks"][1]["del"] is True
        assert next(t for t in payload["subtasks"] if t["id"]==second)["del"] is True
        task=next(t for t in payload["subtasks"] if t["id"]==first)
        assert task["t"]=="Offline title" and task["tag"]=="cd" and task["ctx"]==["@train"]

        before=len(calls)
        pc.evaluate("window.enrolledScope=false")
        pc.get_by_role("button",name="Sync now",exact=True).click()
        status(pc,"Account, board or enrollment changed.")
        expect(row(pc,first)).to_have_count(0)
        expect(pc.locator("#bsBody .sub-addbtn")).to_be_disabled()
        assert len(calls)==before
        print("PASS rendered enrolled flat edits: full card add, rename, settings, tag, park/revisit/unpark, reorder, tombstone, offline reopen, conflict review, receipt replay and scope loss")
    finally:
        desktop.close();mobile.close()


def check_rendered_lifecycle(connect, device, calls):
    """Real add dialog and project card, with a reserved synthetic board."""
    from playwright.sync_api import expect
    desktop, pc = device(rendered=True,lifecycle=True)
    mobile, phone = device(rendered=True,width=390,lifecycle=True)
    def status(page,value):
        expect(page.locator("#lifecycle-view-status")).to_have_text(value)
    def saved():
        with connect("fixture_admin") as admin:
            return admin.execute("select revision,closed,projects from wf_activation.inventory where user_id=%s and board_id=%s",
                (OWNER,LIFECYCLE_BOARD)).fetchone()
    def payload(item):
        with connect("fixture_admin") as admin:
            return admin.execute("select revision,removed,payload from wf_activation.entries where user_id=%s and board_id=%s and item_key=%s",
                (OWNER,LIFECYCLE_BOARD,item)).fetchone()
    def queue(page):
        return page.evaluate("""() => JSON.parse(localStorage.getItem(
            'wf_revision_outbox_v2:'+JSON.stringify([document.body.dataset.owner,
            document.body.dataset.board,document.body.dataset.epoch])))""")
    def click(page,label):
        page.locator("#activation-view").get_by_role("button",name=label,exact=True).click()
    def add(page,name,rev):
        click(page,"Add project")
        page.locator("#addName").fill(name)
        page.locator("#addGroup").fill("General")
        page.locator("#addSave").click()
        status(page,f"Synced · revision {rev}")
        expect(page.locator("#addModal")).not_to_have_class(re.compile(r"\bopen\b"))
    def field(page,act,value):
        field=page.locator('#bsBody [data-act="'+act+'"]')
        field.fill(value)
        field.press("Tab")
    def confirm(page,selector):
        page.once("dialog",lambda d:d.accept())
        page.locator(selector).click()
    try:
        status(pc,"Reserved board · revision 0")
        status(phone,"Reserved board · revision 0")
        click(pc,"Create reserved board")
        status(pc,"Synced · revision 1")
        add(pc,"Lifecycle project",2)
        _,_,projects=saved()
        item=next(iter(projects))
        assert projects[item]["name"]=="Lifecycle project"
        click(pc,"Open Lifecycle project")
        field(pc,"rename","Renamed project")
        status(pc,"Synced · revision 3")
        assert saved()[2][item]["name"]=="Renamed project"
        field(pc,"group","Research")
        status(pc,"Synced · revision 4")
        assert saved()[2][item]["group"]=="Research"
        field(pc,"obj","Retain the original entry")
        status(pc,"Synced · revision 5")
        pc.locator('#bsBody [data-act="notesexpand"]').click()
        pc.locator("dialog.wf-writer .wf-writer-input").fill("Keep these notes")
        pc.locator("dialog.wf-writer").get_by_role("button",name="Save",exact=True).click()
        expect(pc.locator("dialog.wf-writer")).to_have_count(0)
        status(pc,"Synced · revision 6")
        pc.locator('#bsBody [data-pri="H"]').click()
        status(pc,"Synced · revision 7")
        original=payload(item)[2]
        assert original==dict(active=True,subtasks=[],objective="Retain the original entry",notes="Keep these notes",pri="H"),original
        confirm(pc,'#bsBody [data-act="del"]')
        status(pc,"Synced · revision 8")
        assert payload(item)[1:]==(True,original)
        expect(pc.locator("#buildSheet")).not_to_have_class(re.compile(r"\bopen\b"))
        click(pc,"Restore Renamed project")
        status(pc,"Synced · revision 9")
        assert payload(item)[1:]==(False,original)

        click(phone,"Sync board")
        status(phone,"Synced · revision 9")
        desktop.set_offline(True)
        # Wait for the intentional transition lock to clear before opening
        # a new editor. Still prove the edit requires no network and is durable.
        status(pc,"Offline · saved revision 9")
        click(pc,"Open Renamed project")
        expect(pc.locator('#bsBody [data-act="rename"]')).to_be_enabled()
        before=len(calls)
        field(pc,"rename","Offline project")
        expect(pc.locator("#lifecycle-view-status")).to_contain_text("Offline project")
        pending=queue(pc)["operations"][0]
        assert pending["base"]==9 and pending["intent"]["change"]["fields"]=={"name":"Offline project"}
        assert len(calls)==before
        pc.reload()
        expect(pc.locator("#lifecycle-view-status")).to_contain_text("Offline project")
        assert queue(pc)["operations"][0]==pending
        click(phone,"Open Renamed project")
        field(phone,"rename","Mobile project")
        status(phone,"Synced · revision 10")
        desktop.set_offline(False)
        expect(pc.locator("#lifecycle-view-status")).to_contain_text("Review needed.")
        expect(pc.locator("#lifecycle-view-status")).to_contain_text("Offline project")
        expect(pc.locator("#activation-view")).to_contain_text("Open Mobile project")
        assert queue(pc)["operations"][0]["id"]==pending["id"]
        click(pc,"Keep saved board")
        status(pc,"Synced · revision 10")
        assert queue(pc)["operations"]==[]
        assert saved()[2][item]["name"]=="Mobile project"

        # Lost response: re-send exactly the original typed operation.
        click(pc,"Open Mobile project")
        pc.evaluate("window.loseReply=true")
        field(pc,"obj","Changed once")
        expect(pc.locator("#lifecycle-view-status")).to_contain_text("lost commit reply")
        uncertain=queue(pc)["operations"][0]
        assert uncertain["base"]==10
        pc.evaluate("window.loseReply=false")
        click(pc,"Sync board")
        status(pc,"Synced · revision 11")
        sends=[args for name,args in calls if name=="change_lifecycle" and args["p_operation"]==uncertain["id"]]
        assert len(sends)==2 and sends[0]==sends[1]
        assert payload(item)[2]["notes"]=="Keep these notes"
        assert payload(item)[2]["objective"]=="Changed once"
        # A real close action is atomic and leaves retained evidence.
        confirm(pc,'#activation-view button:text-is("Close board")')
        status(pc,"Board closed · revision 12")
        assert saved()[:2]==(12,True)
        assert payload(item)[1] is True
        expect(pc.locator("#activation-view").get_by_role("button",name="Create reserved board")).to_be_disabled()
        expect(pc.locator("#activation-view").get_by_role("button",name="Add project")).to_be_disabled()
        before=len(calls)
        pc.evaluate("window.enrolledScope=false")
        click(pc,"Sync board")
        status(pc,"Account, board or enrollment changed.")
        assert len(calls)==before
        print("PASS rendered enrolled lifecycle: real project controls, retained restore, offline reload, competing rename, explicit review, exact replay and closure")
    finally:
        desktop.close();mobile.close()


def check_rendered_integrations(connect, device, calls, hub):
    """Real hub consumption and bridge entry point with the enrolled UI.

    Hub delivery/ack and trusted CC binding are synthetic gateway adapters.
    The revision transaction, receipts, queue and rendered card are real.
    """
    from playwright.sync_api import expect
    from copy import deepcopy
    original={"active":True,"notes":"retain","ccActive":False,"extra":{"keep":True},
              "subtasks":[{"id":"leaf","t":"Read","done":False,"u":2,"rating":4},
                          {"id":"other","t":"Other","done":False,"u":3}]}
    def team(value,revision):
        with connect("fixture_admin") as admin, admin.transaction():
            admin.execute("lock table wf_activation.entries in share row exclusive mode")
            admin.execute("update wf_activation.cc_scope set team=%s,team_revision=%s where login='wf_demo_cc'",
                          (value,revision))
    with connect("fixture_admin") as admin, admin.transaction():
        admin.execute("lock table wf_activation.entries in share row exclusive mode")
        admin.execute("""insert into wf_activation.entries(user_id,board_id,item_key,payload,updated_at)
            values(%s,%s,%s,%s::jsonb,now())""",(OWNER,WRITER_BOARD,ITEM,json.dumps(original)))
        admin.execute("insert into wf_activation.enrollment values(%s,%s,%s)",(OWNER,WRITER_BOARD,EPOCH))
        admin.execute("""insert into wf_activation.inventory(user_id,board_id,revision,created,projects)
            values(%s,%s,1,true,jsonb_build_object(%s::text,jsonb_build_object('id',%s::text,'name','Writer','group','General')))""",
            (OWNER,WRITER_BOARD,ITEM,ITEM))
        admin.execute("""update wf_activation.cc_scope set board_id=%s,epoch=%s,team='coding',team_revision=1
            where login='wf_demo_cc'""",(WRITER_BOARD,EPOCH))
    def saved():
        with connect("fixture_admin") as admin:
            return admin.execute("""select e.revision,e.payload,i.revision from wf_activation.entries e
                join wf_activation.inventory i using(user_id,board_id)
                where e.user_id=%s and e.board_id=%s and e.item_key=%s""",(OWNER,WRITER_BOARD,ITEM)).fetchone()
    def deliver(seq,kind,observation,registered=True):
        at="2026-11-30T00:00:00Z"
        fields={"at":at,"reason":"private request detail"}
        if observation:
            fields.update(observed_revision=observation["observed_revision"],enrollment_epoch=observation["enrollment_epoch"])
        row=dict(seq=seq,from_app="rm",to_app="wf",kind=kind,created_at=at,
            src_addr=dict(board_id=WRITER_BOARD,item_key=ITEM,sub_id="leaf"),payload=fields)
        if registered:
            with connect("fixture_admin") as admin:
                admin.execute("""insert into wf_activation.roadmap_requests(user_id,board_id,epoch,seq,item_key,sub_id,base,kind)
                    values(%s,%s,%s,%s,%s,'leaf',%s,%s)""",(OWNER,WRITER_BOARD,EPOCH,seq,ITEM,fields["observed_revision"],kind))
        hub["pending"]=[row]
    desktop,pc=device(rendered=True,integrations=True)
    def status(value):
        expect(pc.locator("#revision-view-status")).to_have_text(value)
    def observe():
        return pc.evaluate("observeRoadmap('app:transport','leaf')")
    def consume():
        return pc.evaluate("consumeRoadmap()")
    def count(name):
        return sum(n==name for n,_ in calls)
    def click(label):
        pc.get_by_role("button",name=label,exact=True).click()
    try:
        status("Synced · revision 1")
        pc.wait_for_function("typeof window.consumeRoadmap==='function'")
        observed=observe()
        assert observed==dict(board_id=WRITER_BOARD,item_key=ITEM,sub_id="leaf",observed_revision=1,enrollment_epoch=EPOCH)
        before=count("apply_roadmap")
        deliver("100","task.done",None,False)
        assert consume()==0 and hub["defers"][-1]["p_seq"]=="100"
        assert count("apply_roadmap")==before and not hub["acks"]
        deliver("101","task.done",observed)
        pc.evaluate("window.loseReply=true")
        assert consume()==0
        assert saved()[0]==2 and saved()[1]["subtasks"][0]["done"]
        assert not hub["acks"] and hub["pending"][0]["seq"]=="101"
        pc.reload()
        status("Synced · revision 2")
        hub["lose_ack"]=True
        failure=pc.evaluate("async()=>{try{await consumeRoadmap();return ''}catch(e){return e.message}}")
        assert "lost hub acknowledgment" in failure and hub["pending"]
        reply=deepcopy(hub["acks"][-1]["p_reply"])
        assert reply["status"]=="applied" and reply["at"]
        click("Open sample task")
        leaf=pc.locator('#bsBody [data-sid="leaf"] [data-act="subtoggle"]')
        leaf.click()
        status("Synced · revision 3")
        assert saved()[1]["subtasks"][0]["done"] is False
        assert consume()==1 and hub["acks"][-1]["p_reply"]==reply and not hub["pending"]
        assert saved()[0]==3 and saved()[1]["subtasks"][0]["done"] is False
        deliver("102","task.skipped",observed)
        assert consume()==0 and hub["defers"][-1]["p_seq"]=="102" and saved()[0]==3
        deliver("103","task.skipped",observe())
        assert consume()==1 and saved()[0]==4
        status("Synced · revision 4")
        assert saved()[1]["subtasks"][0]["lat"] is True
        deliver("104","task.done",observe())
        desktop.set_offline(True)
        status("Offline · saved revision 4")
        other=pc.locator('#bsBody [data-sid="other"] [data-act="subtoggle"]')
        other.click()
        status("Edit saved on this device.")
        before=count("apply_roadmap")
        assert consume()==0 and count("apply_roadmap")==before
        assert hub["pending"][0]["seq"]=="104"
        desktop.set_offline(False)
        status("Synced · revision 5")
        assert saved()[1]["subtasks"][1]["done"] is True
        assert consume()==0 and saved()[0]==5

        pc.add_script_tag(url="http://localhost/js/wf-cc-bridge-v2.js")
        # Change the authoritative team between read and reflection. The
        # adapter must reread the team, not merely retry the previous flag.
        hub["cc_hook"]=lambda:team("work",2)
        result=pc.evaluate("WF_CC_SYNC.now()")
        assert result["status"]=="confirmed" and saved()[0]==5
        assert saved()[1]["ccActive"] is False
        team("coding",3)
        result=pc.evaluate("WF_CC_SYNC.now()")
        assert result["status"]=="confirmed" and saved()[0]==6 and saved()[1]["ccActive"] is True
        team("work",4)
        pc.evaluate("window.loseCcReply=true")
        assert pc.evaluate("WF_CC_SYNC.now()")["status"]=="review"
        assert saved()[0]==7 and saved()[1]["ccActive"] is False
        pc.evaluate("window.loseCcReply=false")
        assert pc.evaluate("WF_CC_SYNC.now()")["status"]=="confirmed" and saved()[0]==7
        click("Sync now")
        status("Synced · revision 7")
        rev,payload,b=saved()
        assert (rev,b)==(7,7) and payload["notes"]==original["notes"] and payload["extra"]==original["extra"]
        assert payload["subtasks"][0]["rating"]==4 and payload["subtasks"][0]["done"] is False
        assert payload["subtasks"][1]["done"] is True and payload["subtasks"][0]["lat"] is True
        assert "private request detail" not in json.dumps(payload)
        before=len(calls)
        pc.evaluate("window.enrolledScope=false")
        assert consume()==0 and pc.evaluate("WF_CC_SYNC.now()")["status"]=="review"
        assert len(calls)==before
        print("PASS rendered enrolled integrations: actual hub consume/ack, revision observation, lost commit and hub replies, reopen, skip, retained queue, trusted CC team refresh and scope")
    finally:
        desktop.close()


def check_rendered_advanced(connect, device, calls):
    """Real checklist controls, durable branch edits, and automatic due rollover."""
    from playwright.sync_api import expect
    from datetime import datetime, timezone, timedelta
    original={"active":True,"notes":"retain","ccActive":True,
              "subtasks":[{"id":"root","t":"Parent","done":True,"u":2},
                          {"id":"leaf","t":"Child","done":True,"parentId":"root","u":3,"rating":4},
                          {"id":"hidden","t":"Hidden","done":False,"parentId":"root","archived":True,"u":4}]}
    due={"active":True,"repeatChecklist":True,"nextWeeklyRun":1000,
         "subtasks":[{"id":"root","t":"Parent","done":True,"u":2},
                     {"id":"leaf","t":"Child","done":True,"parentId":"root","u":3}]}
    with connect("fixture_admin") as admin, admin.transaction():
        admin.execute("lock table wf_activation.entries in share row exclusive mode")
        for board,p in [(ADVANCED_BOARD,original),(DUE_BOARD,due)]:
            admin.execute("""insert into wf_activation.entries(user_id,board_id,item_key,payload,updated_at)
                values(%s,%s,%s,%s::jsonb,now())""",(OWNER,board,ITEM,json.dumps(p)))
            admin.execute("insert into wf_activation.enrollment values(%s,%s,%s)",(OWNER,board,EPOCH))
    def saved(board=ADVANCED_BOARD):
        with connect("fixture_admin") as admin:
            return admin.execute("select revision,payload from wf_activation.entries where user_id=%s and board_id=%s and item_key=%s",
                (OWNER,board,ITEM)).fetchone()
    def status(page,value):
        expect(page.locator("#revision-view-status")).to_have_text(value)
    def row(page,sid):
        return page.locator('#bsBody .sub-row[data-sid="'+sid+'"]')
    def action(page,sid,act):
        row(page,sid).locator('[data-act="'+act+'"]').click()
    def checked(page,sid,value):
        expect(row(page,sid).locator('[data-act="subtoggle"]')).to_have_class(re.compile(r"\bon\b") if value else re.compile(r"^sub-check$"))
    def open_card(page):
        page.get_by_role("button",name="Open sample task",exact=True).click()
    def sync(page,rev):
        page.get_by_role("button",name="Sync now",exact=True).click()
        status(page,f"Synced · revision {rev}")
    def archive(page,sid,value):
        panel=page.locator('#bsBody details').filter(has=page.locator('summary',has_text="Archive / restore tasks"))
        # Open only the direct archive/restore disclosure, not the task tree.
        summary=page.locator('#bsBody summary',has_text="Archive / restore tasks")
        details=summary.locator("..")
        if not details.evaluate("e=>e.open"):
            summary.click()
        details.locator('[data-archive-id="'+sid+'"][data-archive-value="'+str(value).lower()+'"]').click()
    desktop,pc=device(rendered=True,advanced=True)
    mobile,phone=device(rendered=True,width=390,advanced=True)
    try:
        for page in (pc,phone):
            status(page,"Synced · revision 1")
            open_card(page)
        action(pc,"leaf","subtoggle")
        status(pc,"Synced · revision 2")
        checked(pc,"root",False)
        checked(pc,"leaf",False)
        expect(row(pc,"root").locator('[data-act="subtoggle"]')).to_be_disabled()
        action(pc,"leaf","subtoggle")
        status(pc,"Synced · revision 3")
        action(pc,"root","subtoggle")
        status(pc,"Synced · revision 4")
        action(pc,"root","subchild")
        pc.locator("dialog.wf-writer .wf-writer-input").fill("New child")
        pc.locator("dialog.wf-writer").get_by_role("button",name="Save",exact=True).click()
        expect(pc.locator("dialog.wf-writer")).to_have_count(0)
        status(pc,"Synced · revision 5")
        p=saved()[1]
        new=next(t["id"] for t in p["subtasks"] if t.get("t")=="New child")
        assert not p["subtasks"][0]["done"] and p["subtasks"][-1]["parentId"]=="root"
        row(pc,new).locator("[data-advanced-parent]").select_option("leaf")
        status(pc,"Synced · revision 6")
        assert saved()[1]["subtasks"][-1]["parentId"]=="leaf"
        checked(pc,"leaf",False)
        assert row(pc,"root").locator("[data-advanced-parent] option[value=leaf]").count()==0
        archive(pc,"leaf",True)
        status(pc,"Synced · revision 7")
        expect(row(pc,new)).to_have_count(0)
        archive(pc,"leaf",False)
        status(pc,"Synced · revision 8")
        expect(row(pc,new)).to_have_count(1)
        sync(phone,8)
        desktop.set_offline(True)
        status(pc,"Offline · saved revision 8")
        before=len(calls)
        action(pc,new,"subtoggle")
        expect(pc.locator("#revision-view-status")).to_contain_text("Pending:")
        assert len(calls)==before
        pending=pc.evaluate("""() => JSON.parse(localStorage.getItem(
            'wf_revision_outbox_v2:'+JSON.stringify([document.body.dataset.owner,
            document.body.dataset.board,document.body.dataset.epoch]))).operations[0]""")
        assert pending["base"]==8 and pending["intent"]==dict(field="advanced",sub=new,value=dict(kind="done",value=True))
        pc.reload()
        expect(pc.locator("#revision-view-status")).to_contain_text("Pending:")
        assert pc.evaluate("""() => JSON.parse(localStorage.getItem(
            'wf_revision_outbox_v2:'+JSON.stringify([document.body.dataset.owner,
            document.body.dataset.board,document.body.dataset.epoch]))).operations[0]""")==pending
        action(phone,new,"subtoggle")
        status(phone,"Synced · revision 9")
        desktop.set_offline(False)
        expect(pc.locator("#revision-view-status")).to_contain_text("Review needed.")
        pc.get_by_role("button",name="Keep saved task",exact=True).click()
        status(pc,"Synced · revision 9")
        open_card(pc)
        checked(pc,new,True)
        action(pc,"leaf","subtoggle")
        status(pc,"Synced · revision 10")
        action(pc,"root","subtoggle")
        status(pc,"Synced · revision 11")
        pc.locator("#revision-repeat").click()
        status(pc,"Synced · revision 12")
        pc.locator("#revision-weekly").click()
        status(pc,"Synced · revision 13")
        pc.evaluate("window.loseReply=true")
        pc.locator("#revision-next-run").click()
        expect(pc.locator("#revision-view-status")).to_contain_text("lost commit reply")
        assert saved()[0]==14 and len(saved()[1]["checklistRuns"])==1
        pc.evaluate("window.loseReply=false")
        sync(pc,14)
        p=saved()[1]
        assert p["notes"]=="retain" and p["ccActive"] and p["subtasks"][1]["rating"]==4
        assert p["subtasks"][2]==original["subtasks"][2]
        assert all(not n["done"] for n in p["subtasks"])
        assert p["checklistRuns"][0]["completedTasks"]==[{"id":new,"text":"New child"}]
        expect(pc.locator("#revision-run-history")).to_contain_text("Completed runs: 1")
        expect(pc.locator("#revision-next-run")).to_be_disabled()
        pc.locator("#revision-weekly").click()
        status(pc,"Synced · revision 15")
        assert "nextWeeklyRun" not in saved()[1] and saved()[1]["checklistRuns"]==p["checklistRuns"]
    finally:
        desktop.close();mobile.close()
    ctx,p=device(rendered=True,advanced=True,due=True)
    try:
        status(p,"Synced · revision 2")
        rev,payload=saved(DUE_BOARD)
        assert rev==2 and len(payload["checklistRuns"])==1
        run=payload["checklistRuns"][0]
        assert run["scheduledFor"]==1000 and not any(n["done"] for n in payload["subtasks"])
        boundary=datetime.fromtimestamp(payload["nextWeeklyRun"]/1000,timezone(timedelta(hours=9)))
        assert boundary.weekday()==0 and boundary.hour==boundary.minute==boundary.second==0
        p.reload()
        status(p,"Synced · revision 2")
        assert saved(DUE_BOARD)==(rev,payload)
    finally:
        ctx.close()
    print("PASS rendered enrolled advanced: real parent/child edits, branch archive/restore, offline conflict, recurring receipt replay, weekly automatic rollover and reload")
