"""A2B-7: enrolled lifecycle, in the disposable cluster only."""
from pathlib import Path
import json
from uuid import UUID
from activation_fence import FIRST, SECOND, EPOCH, OTHER, complete, deny, op
from permissions import request


def check_activation_lifecycle(admin, connect, race):
    admin.execute(Path(__file__).with_name("activation-lifecycle.sql").read_text())
    board = "enrolled-lifecycle"
    blocked_board = "enrolled-lifecycle-special"
    def reserve(owner, name, epoch):
        with admin.transaction():
            admin.execute("lock table wf_activation.entries in share row exclusive mode")
            admin.execute("insert into wf_activation.enrollment values(%s,%s,%s)",(owner,name,epoch))
            admin.execute("insert into wf_activation.inventory(user_id,board_id) values(%s,%s)",(owner,name))
    reserve(FIRST,board,EPOCH)
    reserve(SECOND,board,OTHER)
    # Existing special records require separate integration; do not silently
    # erase them or report successful board closure.
    admin.execute("""insert into wf_activation.entries(user_id,board_id,item_key,payload,updated_at)
        values(%s,%s,'__board','{"meta":{"keep":true}}',now())""",(FIRST,blocked_board))
    with admin.transaction():
        admin.execute("lock table wf_activation.entries in share row exclusive mode")
        admin.execute("insert into wf_activation.enrollment values(%s,%s,%s)",(FIRST,blocked_board,EPOCH))
        admin.execute("""insert into wf_activation.inventory(user_id,board_id,revision,created)
            values(%s,%s,1,true)""",(FIRST,blocked_board))
    def change(db, n, base, body, name=board, epoch=EPOCH):
        return db.execute("select * from wf_activation.change_lifecycle(%s,%s,%s,%s,%s::jsonb)",
            (name,epoch,op(n),base,json.dumps(body))).fetchone()
    def read(db, name=board):
        return db.execute("select * from wf_activation.read_lifecycle(%s)",(name,)).fetchone()
    def project(kind, item="app:project", **extra):
        return dict(kind=kind,item=item,**extra)
    create = project("create_project",name="Project",group="General")
    with connect("wf_demo_gateway") as phone, connect("wf_demo_gateway") as pc:
        with request(phone,json.dumps({"sub":FIRST})) as db:
            assert read(db)==(EPOCH,0,dict(created=False,closed=False,projects={},entries={},unsupported=False))
            assert db.execute("select * from wf_activation.read_mount(%s)",(board,)).fetchone()==(UUID(FIRST),board,EPOCH,1)
            assert db.execute("select * from wf_activation.read_mount(%s)",("unadmitted",)).fetchall()==[]
            assert {r[0] for r in db.execute("select * from wf_activation.list_mount_boards()")}=={board,blocked_board}
            assert change(db,1,0,create)==("blocked",0)
            assert change(db,2,0,dict(kind="create_board"),epoch=OTHER)==("refused",None)
            assert change(db,2,0,dict(kind="create_board"))==("applied",1)
            assert change(db,2,0,dict(kind="create_board"))==("replayed",1)
            deny(db,"update wf_activation.inventory set closed=true where board_id=%s",(board,))
            deny(db,"delete from wf_activation.inventory where board_id=%s",(board,))
            deny(db,"insert into wf_activation.entries(user_id,board_id,item_key,payload,updated_at) values(%s,%s,'__board','{}',now())",(FIRST,board))
            assert change(db,3,1,create)==("applied",2)
            assert change(db,3,1,create)==("replayed",2)
            assert change(db,3,1,dict(create,name="Forged"))==("id-reused",2)
            assert change(db,4,2,create)==("blocked",2)
            assert change(db,5,2,project("edit_project",entryBase=1,fields={"name":"Renamed","group":"Study"}))==("applied",3)
            assert change(db,6,3,project("edit_entry",entryBase=2,fields={"notes":"preserve","objective":"Read","pri":"H","active":False}))==("applied",4)
            before=read(db)
            assert before[2]["projects"]["app:project"]["name"]=="Renamed"
            assert before[2]["entries"]["app:project"]["payload"]==dict(active=False,subtasks=[],notes="preserve",objective="Read",pri="H")
            assert change(db,7,4,project("edit_entry",entryBase=3,fields={"subtasks":[]}))==("blocked",4)
            assert change(db,8,4,project("edit_entry",entryBase=3,fields={"ccActive":True}))==("blocked",4)
            assert read(db)==before
            assert change(db,9,4,project("remove_project",entryBase=3))==("applied",5)
            assert db.execute("select * from wf_activation.read_entry(%s,'app:project')",(board,)).fetchone() is None
            assert change(db,10,5,create)==("blocked",5)
            assert change(db,11,5,project("restore_project",entryBase=4))==("applied",6)
            assert read(db)[2]["entries"]["app:project"]["payload"]==before[2]["entries"]["app:project"]["payload"]
            assert change(db,12,6,dict(kind="close_board"),name=blocked_board)==("conflict",1)
            assert change(db,13,1,dict(kind="close_board"),name=blocked_board)==("blocked",1)
            deny(db,"delete from wf_activation.entries where board_id=%s and item_key='__board'",(blocked_board,))
            # Add a task through the previous phase's exact endpoint.
            result=db.execute("""select * from wf_activation.edit_task(%s,'app:project',%s,%s,5,'leaf',
               '{"kind":"add","title":"Read"}')""",(board,EPOCH,op(14))).fetchone()
            assert result==("applied",6)
            assert read(db)[1]==7
        with request(pc,json.dumps({"sub":SECOND})) as db:
            assert read(db)[1]==0
            assert change(db,15,7,dict(kind="close_board"))==("refused",None)
            assert read(db)[2]["entries"]=={}
        # A board close that overlaps a checklist completion must conflict,
        # including when inventory membership itself has not changed.
        phone.autocommit=False
        pc.autocommit=False
        try:
            for db in (phone,pc):
                db.execute("set local role wf_demo_authenticated")
                db.execute("select set_config('request.jwt.claims',%s,true)",(json.dumps({"sub":FIRST}),))
            assert complete(phone,16,6,True,item="app:project",board=board)==("applied",7)
            assert race(admin,phone,pc,lambda:change(pc,17,7,dict(kind="close_board")))==("conflict",8)
            pc.commit()
        finally:
            phone.rollback();pc.rollback()
            phone.autocommit=True;pc.autocommit=True
        # Rollback must retain every member and the receipt boundary.
        try:
            with request(phone,json.dumps({"sub":FIRST})) as db:
                assert change(db,18,8,dict(kind="close_board"))==("applied",9)
                raise RuntimeError("rollback closure")
        except RuntimeError as error:
            assert str(error)=="rollback closure"
        with request(phone,json.dumps({"sub":FIRST})) as db:
            assert read(db)[1]==8
            assert change(db,18,8,dict(kind="close_board"))==("applied",9)
            assert change(db,18,8,dict(kind="close_board"))==("replayed",9)
            rev,data=read(db)[1:]
            assert rev==9 and data["closed"] and data["entries"]["app:project"]["removed"]
            assert data["entries"]["app:project"]["payload"]["subtasks"][0]["done"] is True
            assert change(db,19,9,dict(kind="create_board"))==("blocked",9)
            assert complete(db,20,8,False,item="app:project",board=board)==("blocked",8)
            assert db.execute("select * from wf_activation.read_entry(%s,'app:project')",(board,)).fetchone() is None
    assert admin.execute("select revision from wf_activation.inventory where user_id=%s and board_id=%s",(SECOND,board)).fetchone()==(0,)
    assert admin.execute("select count(*) from wf_activation.receipts where user_id=%s and board_id=%s and item_key='__lifecycle'",(FIRST,board)).fetchone()==(7,)
    print("PASS enrolled lifecycle: board and entry CAS, atomic inventory and entry, typed fields, removal/restore, closure vs checklist race, rollback, replay and owner fence")
