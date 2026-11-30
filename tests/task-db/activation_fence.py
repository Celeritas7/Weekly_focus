"""A2B: real PostgreSQL checks against synthetic production-shaped rows only."""
from pathlib import Path
import json
from uuid import UUID
from psycopg.errors import InsufficientPrivilege
from permissions import request

FIRST = "00000000-0000-4000-8000-000000000001"
SECOND = "00000000-0000-4000-8000-000000000002"
EPOCH = UUID("11111111-1111-4111-8111-111111111111")
OTHER = UUID("22222222-2222-4222-8222-222222222222")


def op(n):
    return UUID(int=n)


def complete(conn, n, base, done, item="app:sample", epoch=EPOCH, board="board"):
    return conn.execute("""select * from wf_activation.complete(%s,%s,%s,%s,%s,'leaf',%s)""",
                        (board,item,epoch,op(n),base,done)).fetchone()


def deny(conn, statement, params=()):
    try:
        # Nested transaction rolls back the expected statement failure only.
        with conn.transaction():
            conn.execute(statement, params)
    except InsufficientPrivilege:
        return
    raise AssertionError("legacy/unauthorized statement was not explicitly rejected")


def check_activation_fence(admin, connect, race):
    admin.execute(Path(__file__).with_name("activation-fence.sql").read_text())
    sample = {"notes":"keep", "ccActive":False, "extra":{"preserve":True},
              "subtasks":[{"id":"leaf","t":"Test","done":False,"u":2,"rating":4}]}
    payload = json.dumps(sample)
    for owner in (FIRST,SECOND):
        for board,item in (("board","app:sample"),("board","__board"),("other","study:sample")):
            admin.execute("""insert into wf_activation.entries(user_id,board_id,item_key,payload,updated_at,revision)
                values(%s,%s,%s,%s::jsonb,now(),999)""",(owner,board,item,payload))
    admin.execute("""insert into wf_activation.entries(user_id,board_id,item_key,payload,updated_at)
        values(%s,'board','office:bad','{"subtasks":[{"id":"leaf","done":false},{"id":"leaf","done":false}]}'::jsonb,now())""",(FIRST,))
    assert admin.execute("select count(*) from wf_activation.enrollment").fetchone()==(0,)
    assert admin.execute("select distinct revision from wf_activation.entries").fetchall()==[(1,)]
    select = "select epoch,revision,payload from wf_activation.read_entry('board','app:sample')"
    update = "update wf_activation.entries set payload=payload||'{\"legacy\":true}'::jsonb,revision=800 where board_id='board' and item_key='app:sample'"
    with connect("wf_demo_gateway") as phone, connect("wf_demo_gateway") as pc:
        with request(phone,json.dumps({"sub":FIRST})) as c:
            assert not c.execute(select).fetchall()
            assert complete(c,1,1,True)==("refused",None)
            assert c.execute(update).rowcount==1
            assert c.execute("select revision from wf_activation.entries where board_id='board' and item_key='app:sample'").fetchone()==(2,)
        # Fixture-only owner enrollment; table lock serializes against writes.
        # No function/role permits the application to enroll itself.
        with admin.transaction():
            admin.execute("lock table wf_activation.entries in share row exclusive mode")
            admin.execute("insert into wf_activation.enrollment values(%s,'board',%s)",(FIRST,EPOCH))
        with request(phone,json.dumps({"sub":FIRST})) as c:
            assert c.execute(select).fetchone()[:2]==(EPOCH,2)
            deny(c,update)
            deny(c,"delete from wf_activation.entries where board_id='board'")
            deny(c,"""insert into wf_activation.entries(user_id,board_id,item_key,payload,updated_at)
                      values(%s,'board','app:new','{}',now())""",(FIRST,))
            deny(c,"update wf_activation.entries set item_key='app:moved' where board_id='board' and item_key='__board'")
            deny(c,"update wf_activation.entries set board_id='other' where board_id='board' and item_key='app:sample'")
            deny(c,"insert into wf_activation.enrollment values(%s,'other',%s)",(FIRST,OTHER))
            deny(c,"select * from wf_activation.receipts")
            deny(c,"set local role wf_activation_writer")
            c.execute("select set_config('wf.activation.writer','wf_activation_writer',true)")
            deny(c,update)
            assert c.execute("update wf_activation.entries set payload='{}' where board_id='board' and item_key='__board'").rowcount==1
            assert c.execute("update wf_activation.entries set payload='{}' where board_id='other' and item_key='study:sample'").rowcount==1
            assert complete(c,2,2,True,epoch=OTHER)==("refused",None)
            assert complete(c,3,1,True,item="office:bad")==("blocked",1)
            assert complete(c,4,2,True)==("applied",3)
            assert complete(c,4,2,True)==("replayed",3)
            assert complete(c,4,2,False)==("id-reused",3)
            assert complete(c,5,2,False)==("conflict",3)
            epoch,rev,after=c.execute(select).fetchone()
            assert (epoch,rev)==(EPOCH,3)
            assert after["notes"]=="keep" and after["extra"]==sample["extra"] and after["legacy"]
            assert after["subtasks"][0]["done"] is True and after["subtasks"][0]["rating"]==4
            assert after["subtasks"][0]["u"]>2 and after["ccActive"] is False
        with request(pc,json.dumps({"sub":SECOND})) as c:
            assert not c.execute(select).fetchall()
            assert complete(c,6,3,False)==("refused",None)
            assert c.execute(update).rowcount==1
        for claims in (None,"{}","invalid-json",'{"sub":"invalid"}'):
            with request(pc,claims) as c:
                assert not c.execute(select).fetchall()
                assert complete(c,7,3,False)==("refused",None)
        # A lost response must replay the original receipt after a newer edit.
        with request(phone,json.dumps({"sub":FIRST})) as c:
            assert complete(c,8,3,False)==("applied",4)
            assert complete(c,4,2,True)==("replayed",3)
            assert c.execute(select).fetchone()[2]["subtasks"][0]["done"] is False
        # Rollback removes both the revision and receipt.
        try:
            with request(phone,json.dumps({"sub":FIRST})) as c:
                assert complete(c,9,4,True)==("applied",5)
                raise RuntimeError("abort fixture operation")
        except RuntimeError as exc:
            assert str(exc)=="abort fixture operation"
        with request(phone,json.dumps({"sub":FIRST})) as c:
            assert c.execute(select).fetchone()[1]==4
            assert complete(c,9,4,True)==("applied",5)
        # Two real sessions contend for the protected row; loser retains base.
        phone.autocommit=False
        pc.autocommit=False
        try:
            for conn in (phone,pc):
                conn.execute("set local role wf_demo_authenticated")
                conn.execute("select set_config('request.jwt.claims',%s,true)",(json.dumps({"sub":FIRST}),))
            assert complete(phone,10,5,False)==("applied",6)
            assert race(admin,phone,pc,lambda:complete(pc,11,5,True))==("conflict",6)
            pc.commit()
        finally:
            phone.rollback();pc.rollback()
            phone.autocommit=True;pc.autocommit=True
        with request(pc,json.dumps({"sub":FIRST})) as c:
            assert c.execute(select).fetchone()[1]==6
            assert c.execute(select).fetchone()[2]["subtasks"][0]["done"] is False
            assert complete(c,10,5,False)==("replayed",6)
    assert admin.execute("select count(*) from wf_activation.receipts").fetchone()==(4,)
    assert admin.execute("""select count(*) from wf_activation.history
      where user_id=%s and board_id='board' and item_key='app:sample'""",(FIRST,)).fetchone()==(5,)
    assert admin.execute("""select payload->'subtasks'->0->'done' from wf_activation.entries
      where user_id=%s and board_id='board' and item_key='app:sample'""",(SECOND,)).fetchone()==(False,)
    assert admin.execute("""select rolcanlogin,rolbypassrls from pg_roles
      where rolname='wf_activation_writer'""").fetchone()==(False,False)
    for role in ("wf_demo_authenticated","wf_demo_anon","wf_demo_gateway","wf_demo_cc"):
        assert admin.execute("select pg_has_role(%s,'wf_activation_writer','MEMBER')",(role,)).fetchone()==(False,)
        assert not admin.execute("select has_table_privilege(%s,'wf_activation.receipts','SELECT,INSERT,UPDATE,DELETE')",(role,)).fetchone()[0]
        assert not admin.execute("select has_table_privilege(%s,'wf_activation.enrollment','INSERT,UPDATE,DELETE')",(role,)).fetchone()[0]
    print("PASS activation fence: disabled default, owner/board isolation, explicit legacy refusal and identity guards")
    print("PASS narrow protected completion: epoch, receipts, stale conflict, rollback, real row contention and history sentinel")
