"""Exercise the enrolled completion transport using real Chromium and PostgreSQL.

The page's RPC client is a fixture shim, not Supabase/PostgREST. The pinned
token maps to a synthetic gateway claim; no real credential or data is used.
"""
from pathlib import Path
import json
from uuid import UUID

from permissions import request

ROOT = Path(__file__).resolve().parents[2]
OWNER = "00000000-0000-4000-8000-000000000001"
BOARD = "transport-board"
ITEM = "app:transport"
EPOCH = "33333333-3333-4333-8333-333333333333"
OTHER = "44444444-4444-4444-8444-444444444444"
TOKEN = "fixture-pinned-owner-a"


def check_activation_browser(connect, browser):
    payload = {"notes":"retain", "ccActive":False, "extra":{"keep":True},
               "subtasks":[{"id":"leaf","done":False,"u":2,"rating":4}]}
    with connect("fixture_admin") as admin:
        admin.execute("""insert into wf_activation.entries(user_id,board_id,item_key,payload,updated_at)
            values(%s,%s,%s,%s::jsonb,now())""",(OWNER,BOARD,ITEM,json.dumps(payload)))
        with admin.transaction():
            admin.execute("lock table wf_activation.entries in share row exclusive mode")
            admin.execute("insert into wf_activation.enrollment values(%s,%s,%s)",(OWNER,BOARD,EPOCH))

    calls = []
    allowed = {"wf-revision-completion.mjs", "wf-revision-outbox.mjs"}

    def device():
        context = browser.new_context()
        def route(r):
            name = r.request.url.rsplit("/",1)[-1]
            if name in allowed:
                return r.fulfill(content_type="text/javascript",body=(ROOT/"js"/name).read_bytes())
            r.fulfill(content_type="text/html",body="<title>Enrolled transport fixture</title>")
        context.route("http://localhost/**",route)
        page = context.new_page()
        def rpc(name,args,authorization):
            assert authorization == "Bearer "+TOKEN
            assert args["p_board"]==BOARD and args["p_item"]==ITEM
            calls.append((name,args.copy()))
            with connect("wf_demo_gateway") as db, request(db,json.dumps({"sub":OWNER})):
                if name=="read_entry":
                    rows=db.execute("select * from wf_activation.read_entry(%s,%s)",(BOARD,ITEM)).fetchall()
                    return {"data":[dict(epoch=str(e),revision=v,payload=p) for e,v,p in rows],"error":None}
                assert name=="complete"
                assert set(args)=={"p_board","p_item","p_epoch","p_operation","p_base","p_sub","p_done"}
                status,ver=db.execute("select * from wf_activation.complete(%s,%s,%s,%s,%s,%s,%s)",
                    (BOARD,ITEM,args["p_epoch"],args["p_operation"],args["p_base"],args["p_sub"],args["p_done"])).fetchone()
                return {"data":[dict(status=status,version=ver)],"error":None}
        page.expose_function("fixtureRpc",rpc)
        page.goto("http://localhost/")
        return context,page

    def boot(page, epoch=EPOCH):
        page.evaluate("""async ([owner,board,epoch,token])=>{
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
            window.q=openRevisionCompletion({client,owner,board,epoch,token,current:()=>window.active});
        }""",[OWNER,BOARD,epoch,TOKEN])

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
