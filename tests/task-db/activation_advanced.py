"""A2B-9: graph and repeat commands against the enrolled fixture only."""
import json
from datetime import datetime, timezone, timedelta
from permissions import request
from activation_fence import FIRST, SECOND, EPOCH, OTHER, complete, deny, op

BOARD="advanced-board"
ITEM="app:advanced"
DUE="app:due"


def check_activation_advanced(admin, connect, race):
    nodes=[{"id":"root","t":"Parent","done":True,"u":10},
           {"id":"leaf","t":"Child","parentId":"root","done":True,"u":11,"rating":4},
           {"id":"hidden","t":"Hidden","parentId":"root","done":False,"archived":True,"u":12},
           {"id":"tomb","t":"Deleted","parentId":"root","done":False,"del":True,"u":13}]
    original={"notes":"retain","ccActive":True,"extra":{"keep":True},"subtasks":nodes}
    due={"repeatChecklist":True,"nextWeeklyRun":1000,"subtasks":[{"id":"a","t":"Read","done":True,"u":5}]}
    with admin.transaction():
        admin.execute("lock table wf_activation.entries in share row exclusive mode")
        for item,p in [(ITEM,original),(DUE,due),("app:cycle",{"subtasks":[{"id":"a","parentId":"b","done":False},{"id":"b","parentId":"a","done":False}]}),
            ("app:shared",{"subtasks":[{"id":"a","done":False,"src":"external"}]})]:
            admin.execute("""insert into wf_activation.entries(user_id,board_id,item_key,payload,updated_at)
                values(%s,%s,%s,%s::jsonb,now())""",(FIRST,BOARD,item,json.dumps(p)))
        admin.execute("insert into wf_activation.enrollment values(%s,%s,%s)",(FIRST,BOARD,EPOCH))
    def edit(db,n,base,sub,change,item=ITEM,epoch=EPOCH):
        return db.execute("select * from wf_activation.edit_advanced(%s,%s,%s,%s,%s,%s,%s::jsonb)",
            (BOARD,item,epoch,op(n),base,sub,json.dumps(change))).fetchone()
    def read(db,item=ITEM):
        return db.execute("select revision,payload from wf_activation.read_entry(%s,%s)",(BOARD,item)).fetchone()
    with connect("wf_demo_gateway") as a, connect("wf_demo_gateway") as b:
        with request(a,json.dumps({"sub":FIRST})) as db:
            assert complete(db,1,1,False,item=ITEM,board=BOARD)==("blocked",1)
            assert edit(db,2,1,"root",{"kind":"reparent","parentId":"leaf"})==("blocked",1)
            assert edit(db,3,1,"leaf",{"kind":"done","value":False},epoch=OTHER)==("refused",None)
            for item in ["app:cycle","app:shared"]:
                assert edit(db,4,1,"a",{"kind":"done","value":True},item)==("blocked",1)
            assert edit(db,5,1,"leaf",{"kind":"done","value":False})==("applied",2)
            assert edit(db,5,1,"leaf",{"kind":"done","value":False})==("replayed",2)
            assert edit(db,5,2,"root",{"kind":"done","value":True})==("id-reused",2)
            after=read(db)[1]["subtasks"]
            assert not after[0]["done"] and not after[1]["done"]
            assert after[0]["u"]==after[1]["u"] and after[0]["u"]>13
            assert edit(db,6,2,"root",{"kind":"done","value":True})==("blocked",2)
            assert edit(db,7,2,"leaf",{"kind":"done","value":True})==("applied",3)
            assert edit(db,8,3,"root",{"kind":"done","value":True})==("applied",4)
            assert edit(db,9,4,"new",{"kind":"addChild","parentId":"root","title":"New"})==("applied",5)
            assert not read(db)[1]["subtasks"][0]["done"]
            assert edit(db,10,5,"new",{"kind":"reparent","parentId":"leaf"})==("applied",6)
            assert not read(db)[1]["subtasks"][1]["done"]
            assert edit(db,11,6,"leaf",{"kind":"archive"})==("applied",7)
            assert edit(db,12,7,"new",{"kind":"done","value":True})==("blocked",7)
            assert edit(db,13,7,"leaf",{"kind":"restore"})==("applied",8)
            assert edit(db,14,8,"new",{"kind":"done","value":True})==("applied",9)
            assert edit(db,15,9,"leaf",{"kind":"done","value":True})==("applied",10)
            assert edit(db,16,10,"root",{"kind":"done","value":True})==("applied",11)
            assert edit(db,17,11,None,{"kind":"repeat","value":True})==("applied",12)
            assert edit(db,18,12,None,{"kind":"weeklySchedule","value":True})==("applied",13)
            assert edit(db,19,13,None,{"kind":"scheduledRun"})==("blocked",13)
            assert edit(db,20,13,None,{"kind":"nextRun"})==("applied",14)
            assert edit(db,20,13,None,{"kind":"nextRun"})==("replayed",14)
            p=read(db)[1]
            assert [x["done"] for x in p["subtasks"]]==[False,False,False,False,False]
            assert p["subtasks"][2:4]==nodes[2:4] and p["subtasks"][1]["rating"]==4
            assert p["notes"]=="retain" and p["ccActive"] and p["extra"]==original["extra"]
            assert p["checklistRuns"][0]["completedTasks"]==[{"id":"new","text":"New"}]
            assert edit(db,21,14,None,{"kind":"nextRun"})==("blocked",14)
            assert edit(db,22,14,None,{"kind":"weeklySchedule","value":False})==("applied",15)
            assert "nextWeeklyRun" not in read(db)[1]
            assert read(db)[1]["checklistRuns"]==p["checklistRuns"]
        with request(b,json.dumps({"sub":SECOND})) as db:
            assert edit(db,23,15,None,{"kind":"repeat","value":False})==("refused",None)
        a.autocommit=False;b.autocommit=False
        try:
            for conn in (a,b):
                conn.execute("set local role wf_demo_authenticated")
                conn.execute("select set_config('request.jwt.claims',%s,true)",(json.dumps({"sub":FIRST}),))
            assert edit(a,24,1,None,{"kind":"scheduledRun"},DUE)==("applied",2)
            assert race(admin,a,b,lambda:edit(b,24,1,None,{"kind":"scheduledRun"},DUE))==("replayed",2)
            b.commit()
        finally:
            a.rollback();b.rollback();a.autocommit=True;b.autocommit=True
        with request(a,json.dumps({"sub":FIRST})) as db:
            rev,p=read(db,DUE)
            assert rev==2 and len(p["checklistRuns"])==1 and p["checklistRuns"][0]["scheduledFor"]==1000
            assert p["subtasks"][0]["done"] is False
            jst=timezone(timedelta(hours=9))
            boundary=datetime.fromtimestamp(p["nextWeeklyRun"]/1000,jst)
            closed=datetime.fromtimestamp(p["checklistRuns"][0]["closedAt"]/1000,jst)
            assert boundary.weekday()==0 and boundary.hour==boundary.minute==boundary.second==0
            assert closed<boundary<=closed+timedelta(days=7)
            assert edit(db,25,1,None,{"kind":"scheduledRun"},DUE)==("conflict",2)
    print("PASS enrolled advanced: graph validation, monotonic ancestor reopen, archive/restore, recurrence history, JST boundary, concurrent replay and owner/epoch fence")
