"""A2B-8: real PostgreSQL integration writers in the disposable cluster."""
from pathlib import Path
import json
from uuid import UUID
from permissions import request
from activation_fence import FIRST, SECOND, EPOCH, OTHER, complete, deny, op

BOARD="writer-board"
ITEM="app:writer"
BRIDGE="wf_demo_cc"


def check_activation_writers(admin, connect, race):
    admin.execute(Path(__file__).with_name("activation-writers.sql").read_text())
    payload={"notes":"keep","ccActive":False,"extra":{"keep":True},
             "subtasks":[{"id":"leaf","t":"Read","done":False,"u":2,"rating":4},
                         {"id":"other","t":"Other","done":False,"u":3}]}
    with admin.transaction():
        admin.execute("lock table wf_activation.entries in share row exclusive mode")
        for owner,epoch in [(FIRST,EPOCH),(SECOND,OTHER)]:
            admin.execute("""insert into wf_activation.entries(user_id,board_id,item_key,payload,updated_at)
                values(%s,%s,%s,%s::jsonb,now())""",(owner,BOARD,ITEM,json.dumps(payload)))
            admin.execute("insert into wf_activation.enrollment values(%s,%s,%s)",(owner,BOARD,epoch))
            admin.execute("""insert into wf_activation.inventory(user_id,board_id,revision,created,projects)
                values(%s,%s,1,true,jsonb_build_object(%s::text,jsonb_build_object('id',%s::text,'name','Project','group','General')))""",
                (owner,BOARD,ITEM,ITEM))
        admin.execute("""insert into wf_activation.cc_scope values(%s,%s,%s,%s,'coding',1)""",(BRIDGE,FIRST,BOARD,EPOCH))
        for seq,base,kind in [("1",1,"task.done"),("2",1,"task.skipped"),("3",3,"task.skipped")]:
            admin.execute("""insert into wf_activation.roadmap_requests(user_id,board_id,epoch,seq,item_key,sub_id,base,kind)
              values(%s,%s,%s,%s,%s,'leaf',%s,%s)""",(FIRST,BOARD,EPOCH,seq,ITEM,base,kind))
    def rm(db,seq,base,kind="task.done",epoch=EPOCH,item=ITEM,sub="leaf"):
        return db.execute("select * from wf_activation.apply_roadmap(%s,%s,%s,%s,%s,%s,%s)",
                          (BOARD,epoch,seq,item,sub,base,kind)).fetchone()
    def cc(db,base,team_revision,desired,board=BOARD,epoch=EPOCH):
        return db.execute("select * from wf_activation.reflect_cc(%s,%s,%s,%s,%s,%s)",
                          (board,epoch,ITEM,base,team_revision,desired)).fetchone()
    def snapshot(owner=FIRST):
        return admin.execute("""select e.revision,e.payload,i.revision from wf_activation.entries e
          join wf_activation.inventory i using(user_id,board_id) where e.user_id=%s and e.board_id=%s and e.item_key=%s""",
          (owner,BOARD,ITEM)).fetchone()
    def change_team(team,rev):
        with admin.transaction():
            admin.execute("lock table wf_activation.entries in share row exclusive mode")
            admin.execute("update wf_activation.cc_scope set team=%s,team_revision=%s where login=%s",(team,rev,BRIDGE))
    with connect("wf_demo_gateway") as wf, connect(BRIDGE) as bridge:
        with request(wf,json.dumps({"sub":FIRST})) as db:
            deny(db,"select * from wf_activation.roadmap_requests")
            deny(db,"insert into wf_activation.roadmap_requests(user_id,board_id,epoch,seq,item_key,sub_id,base,kind) values(%s,%s,%s,'99',%s,'leaf',1,'task.done')",(FIRST,BOARD,EPOCH,ITEM))
            deny(db,"select * from wf_activation.reflect_cc(%s,%s,%s,1,1,true)",(BOARD,EPOCH,ITEM))
            assert rm(db,"99",1)==("refused",None,None)
            assert rm(db,"1",1,sub="other")==("refused",None,None)
            assert rm(db,"1",2)==("refused",None,None)
            assert rm(db,"1",1,epoch=OTHER)==("refused",None,None)
            first=rm(db,"1",1)
            assert first[:2]==("applied",2) and first[2] is not None
            assert rm(db,"2",1,"task.skipped")==("conflict",2,None)
            # A later reopen must not be reversed by a redelivery.
            assert complete(db,71,2,False,item=ITEM,board=BOARD)==("applied",3)
            assert rm(db,"1",1)==("replayed",2,first[2])
            assert rm(db,"3",3,"task.skipped")[:2]==("applied",4)
        rev,p,b= snapshot()
        assert (rev,b)==(4,4) and p["subtasks"][0]["done"] is False
        assert p["subtasks"][0]["lat"] is True and p["subtasks"][0]["rating"]==4
        assert p["notes"]=="keep" and p["extra"]==payload["extra"] and p["subtasks"][1]==payload["subtasks"][1]
        with request(wf,json.dumps({"sub":SECOND})) as db:
            assert rm(db,"1",1)==("refused",None,None)
        assert snapshot(SECOND)==(1,payload,1)
        assert bridge.execute("select * from wf_activation.read_cc(%s,%s)",(BOARD,EPOCH)).fetchall()==[(EPOCH,ITEM,4,False,True,1)]
        assert not bridge.execute("select * from wf_activation.read_cc(%s,%s)",(BOARD,OTHER)).fetchall()
        deny(bridge,"select * from wf_activation.entries")
        deny(bridge,"select * from wf_activation.cc_scope")
        deny(bridge,"select * from wf_activation.apply_roadmap(%s,%s,'1',%s,'leaf',1,'task.done')",(BOARD,EPOCH,ITEM))
        deny(bridge,"select * from wf_activation.complete(%s,%s,%s,%s,4,'leaf',true)",(BOARD,ITEM,EPOCH,op(72)))
        assert cc(bridge,4,1,True,epoch=OTHER)==("refused",None)
        assert cc(bridge,4,1,False)==("conflict",4)
        # The active team changed after the trusted bridge read.
        change_team("work",2)
        assert cc(bridge,4,1,True)==("conflict",4)
        assert bridge.execute("select * from wf_activation.read_cc(%s,%s)",(BOARD,EPOCH)).fetchall()==[(EPOCH,ITEM,4,False,False,2)]
        assert cc(bridge,4,2,False)==("current",4)
        change_team("coding",3)
        wf.autocommit=False
        bridge.autocommit=False
        try:
            wf.execute("set local role wf_demo_authenticated")
            wf.execute("select set_config('request.jwt.claims',%s,true)",(json.dumps({"sub":FIRST}),))
            assert complete(wf,73,4,True,item=ITEM,board=BOARD)==("applied",5)
            assert race(admin,wf,bridge,lambda:cc(bridge,4,3,True))==("conflict",5)
            bridge.commit()
        finally:
            wf.rollback();bridge.rollback();wf.autocommit=True;bridge.autocommit=True
        assert bridge.execute("select * from wf_activation.read_cc(%s,%s)",(BOARD,EPOCH)).fetchall()==[(EPOCH,ITEM,5,False,True,3)]
        assert cc(bridge,5,3,True)==("applied",6)
        assert cc(bridge,5,3,True)==("replayed",6)
        rev,p,b=snapshot()
        assert (rev,b)==(6,6) and p["ccActive"] is True
        assert p["subtasks"][0]["done"] is True and p["subtasks"][0]["lat"] is True
        assert p["notes"]=="keep" and p["subtasks"][1]==payload["subtasks"][1]
        # A protected close invalidates the old bridge observation. Receipt
        # replay is still evidence, not a new write or a resurrection.
        with request(wf,json.dumps({"sub":FIRST})) as db:
            assert db.execute("select * from wf_activation.change_lifecycle(%s,%s,%s,5,'{\"kind\":\"close_board\"}')",
                              (BOARD,EPOCH,op(74))).fetchone()==("conflict",6)
            assert db.execute("select * from wf_activation.change_lifecycle(%s,%s,%s,6,'{\"kind\":\"close_board\"}')",
                              (BOARD,EPOCH,op(75))).fetchone()==("applied",7)
            assert rm(db,"1",1)==("replayed",2,first[2])
        assert cc(bridge,5,3,True)==("replayed",6)
        assert cc(bridge,7,3,True)==("blocked",7)
        assert not bridge.execute("select * from wf_activation.read_cc(%s,%s)",(BOARD,EPOCH)).fetchall()
        assert snapshot(SECOND)==(1,payload,1)
    assert admin.execute("""select count(*) from wf_activation.receipts where user_id=%s and board_id=%s
      and item_key like '__rm:%%'""",(FIRST,BOARD)).fetchone()==(2,)
    assert admin.execute("""select count(*) from wf_activation.receipts where user_id=%s and board_id=%s
      and item_key like '__cc:%%'""",(FIRST,BOARD)).fetchone()==(1,)
    print("PASS enrolled shared writers: exact Roadmap receipt/replay, forged request refusal, trusted CC role, team-revision and entry race, board-close fence")
