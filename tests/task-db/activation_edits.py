"""Ordinary flat checklist commands against the isolated activation fence."""
import json
from uuid import UUID
from permissions import request
from activation_fence import FIRST, SECOND, OTHER, deny

BOARD="edit-board"
ITEM="app:edit"
EPOCH=UUID("55555555-5555-4555-8555-555555555555")


def check_activation_edits(admin, connect):
    payload={"notes":"unchanged","ccActive":False,"subtasks":[
        {"id":"leaf","t":"Original","done":False,"u":20,"rating":4,"extra":{"keep":True}},
        {"id":"hidden","t":"Removed earlier","done":False,"del":True,"u":22},
        {"id":"other","t":"Other","done":False,"u":23}]}
    with admin.transaction():
        admin.execute("lock table wf_activation.entries in share row exclusive mode")
        admin.execute("""insert into wf_activation.entries(user_id,board_id,item_key,payload,updated_at)
            values(%s,%s,%s,%s::jsonb,now())""",(FIRST,BOARD,ITEM,json.dumps(payload)))
        admin.execute("""insert into wf_activation.entries(user_id,board_id,item_key,payload,updated_at)
            values(%s,%s,'study:empty','{"notes":"empty"}',now()),
            (%s,%s,'office:shared','{"subtasks":[{"id":"leaf","done":false,"src":{"app":"other"}}]}',now())""",
            (FIRST,BOARD,FIRST,BOARD))
        admin.execute("insert into wf_activation.enrollment values(%s,%s,%s)",(FIRST,BOARD,EPOCH))
    def edit(c,n,base,sub,change,item=ITEM,epoch=EPOCH):
        return c.execute("select * from wf_activation.edit_task(%s,%s,%s,%s,%s,%s,%s::jsonb)",
            (BOARD,item,epoch,UUID(int=n),base,sub,json.dumps(change))).fetchone()
    def read(c,item=ITEM):
        return c.execute("select revision,payload from wf_activation.read_entry(%s,%s)",(BOARD,item)).fetchone()
    with connect("wf_demo_gateway") as gateway:
        with request(gateway,json.dumps({"sub":FIRST})) as c:
            assert edit(c,1,1,"new",{"kind":"add","title":"Added"})==("applied",2)
            assert edit(c,1,1,"new",{"kind":"add","title":"Added"})==("replayed",2)
            assert edit(c,1,2,"new",{"kind":"remove"})==("id-reused",2)
            assert edit(c,2,2,"hidden",{"kind":"add","title":"Reuse"})==("blocked",2)
            fields={"t":"Renamed","when":"2026-12-01T09:30","md":"o","urg":True,"dl":True,
                    "loc":"Office","ctx":["@office"],"tag":"ca"}
            assert edit(c,3,2,"leaf",{"kind":"edit","fields":fields})==("applied",3)
            assert edit(c,4,2,"leaf",{"kind":"remove"})==("conflict",3)
            for invalid in ({"id":"new"},{"src":{"app":"forged"}},{"history":[]},{"u":1},
                            {"done":True},{"del":True},{"parentId":"other"},{"when":"2026-02-30"},
                            {"ctx":["@a","@a"]},{"md":"x"},{"t":" "},{"when":""}):
                assert edit(c,5,3,"leaf",{"kind":"edit","fields":invalid})==("blocked",3),invalid
            assert edit(c,6,3,"leaf",{"kind":"park"})==("applied",4)
            _,after=read(c)
            assert after["subtasks"][0]["lat"] is True and after["subtasks"][0]["latAt"]>23
            assert edit(c,7,4,"leaf",{"kind":"edit","fields":{"rv":"2026-12-05"}})==("applied",5)
            assert edit(c,8,5,"leaf",{"kind":"unpark"})==("applied",6)
            _,after=read(c)
            task=after["subtasks"][0]
            assert task["lat"] is False and task["latAt"]==0 and task["rv"]==""
            assert all(task[k]==v for k,v in fields.items())
            assert task["extra"]=={"keep":True} and task["rating"]==4
            assert task["u"]>23 and after["notes"]=="unchanged" and after["ccActive"] is False
            assert edit(c,9,6,"new",{"kind":"remove"})==("applied",7)
            for ids in (["leaf","other","new"],["leaf","hidden","other","other"],
                        ["leaf","hidden","other","missing"]):
                assert edit(c,10,7,None,{"kind":"reorder","ids":ids})==("blocked",7)
            order=["other","leaf","new","hidden"]
            assert edit(c,11,7,None,{"kind":"reorder","ids":order})==("applied",8)
            _,after=read(c)
            assert [t["id"] for t in after["subtasks"]]==order
            assert after["subtasks"][-1]==payload["subtasks"][1]
            assert after["subtasks"][2]["del"] is True
            assert edit(c,12,8,"new",{"kind":"edit","fields":{"t":"Revived"}})==("blocked",8)
            assert edit(c,13,1,"first",{"kind":"add","title":"First"},item="study:empty")==("applied",2)
            assert edit(c,14,1,"leaf",{"kind":"remove"},item="office:shared")==("blocked",1)
            assert edit(c,15,8,"leaf",{"kind":"remove"},epoch=OTHER)==("refused",None)
            assert edit(c,16,8,"leaf",{"kind":"done","value":True})==("refused",None)
            complete="select * from wf_activation.complete(%s,%s,%s,%s,%s,'leaf',true)"
            assert c.execute(complete,(BOARD,ITEM,EPOCH,UUID(int=11),8)).fetchone()==("id-reused",8)
            assert c.execute(complete,(BOARD,ITEM,EPOCH,UUID(int=17),8)).fetchone()==("applied",9)
            assert edit(c,17,9,"leaf",{"kind":"remove"})==("id-reused",9)
            deny(c,"select * from wf_activation.apply_flat_change(%s,%s,%s,%s,%s,%s,%s::jsonb)",
                 (BOARD,ITEM,EPOCH,UUID(int=18),9,"leaf",'{"kind":"remove"}'))
        with request(gateway,json.dumps({"sub":SECOND})) as c:
            assert edit(c,19,9,"leaf",{"kind":"remove"})==("refused",None)
        try:
            with request(gateway,json.dumps({"sub":FIRST})) as c:
                assert edit(c,20,9,"leaf",{"kind":"remove"})==("applied",10)
                raise RuntimeError("abort edit")
        except RuntimeError as exc:
            assert str(exc)=="abort edit"
        with request(gateway,json.dumps({"sub":FIRST})) as c:
            assert read(c)[0]==9
            assert edit(c,20,9,"leaf",{"kind":"remove"})==("applied",10)
            assert edit(c,20,9,"leaf",{"kind":"remove"})==("replayed",10)
    assert admin.execute("""select count(*) from wf_activation.receipts
        where user_id=%s and board_id=%s and item_key=%s""",(FIRST,BOARD,ITEM)).fetchone()==(9,)
    print("PASS flat checklist edits: add, settings, park, reorder, tombstone, shared refusal, conflict, rollback and cross-command receipts")
