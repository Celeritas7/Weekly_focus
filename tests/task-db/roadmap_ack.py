"""C6 rehearsal of existing table PK, owner RLS, JSONB CAS and journal evidence.
This creates only a disposable fixture; it does not exercise hosted PostgREST.
"""
import json
from copy import deepcopy
from psycopg.types.json import Jsonb
from psycopg.errors import InsufficientPrivilege
from permissions import request

OWNER = "00000000-0000-4000-8000-000000000001"
OTHER = "00000000-0000-4000-8000-000000000002"
BOARD = "roadmap-ack-fixture"
ITEM = "app:fixture"
STAMP = "2026-11-28T00:00:00Z"
NEXT = "2026-11-29T00:00:00Z"
CLAIM = "__rm_request:1:intent"
RECEIPT = "__rm_request:1:receipt"


def check_roadmap_ack(admin, connect, race):
    # Existing flat-entry table shape in a separate test schema/table. No changes
    # to the prototype's private tables or the production migration path.
    admin.execute("""
        create table wf_demo.roadmap_entries(
          user_id uuid not null, board_id text not null, item_key text not null,
          payload jsonb not null, updated_at timestamptz not null,
          primary key(user_id,board_id,item_key));
        alter table wf_demo.roadmap_entries enable row level security;
        create policy own on wf_demo.roadmap_entries to wf_demo_authenticated
          using (user_id=(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid)
          with check (user_id=(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid);
        grant select,insert,update,delete on wf_demo.roadmap_entries to wf_demo_authenticated;
    """)
    base = {"notes":"keep","subtasks":[{"id":"leaf","done":False,"history":[1]},{"id":"other","done":False}]}
    intent = {"seq":"1","kind":"task.done","board":BOARD,"item":ITEM,"sub":"leaf"}
    claim = {"format":1,"type":"intent","intent":intent,"baseAt":STAMP,"outcome":"apply"}
    reply = {"status":"applied","at":NEXT}
    marker = {"intent":intent,"reply":reply}
    committed = deepcopy(base)
    committed["subtasks"][0]["done"] = True
    committed["wfRoadmapCommits"] = {"1":marker}
    receipt = {"format":1,"type":"receipt","intent":intent,"reply":reply}
    insert = """insert into wf_demo.roadmap_entries(user_id,board_id,item_key,payload,updated_at)
        values (%s,%s,%s,%s,%s) on conflict(user_id,board_id,item_key) do nothing returning payload"""
    read = """select payload from wf_demo.roadmap_entries where user_id=%s and board_id=%s and item_key=%s"""
    cas = """update wf_demo.roadmap_entries set payload=%s,updated_at=%s
        where user_id=%s and board_id=%s and item_key=%s and updated_at=%s and payload=%s returning payload"""
    def add(conn, key, payload, owner=OWNER, board=BOARD):
        return conn.execute(insert,(owner,board,key,Jsonb(payload),STAMP)).fetchone()
    def get(conn,key,owner=OWNER,board=BOARD):
        return conn.execute(read,(owner,board,key)).fetchone()
    def apply(conn):
        return conn.execute(cas,(Jsonb(committed),NEXT,OWNER,BOARD,ITEM,STAMP,Jsonb(base))).fetchone()
    claims = json.dumps({"sub":OWNER})
    add(admin,ITEM,base)
    add(admin,ITEM,{"notes":"other owner"},OTHER)
    add(admin,ITEM,{"notes":"other board"},OWNER,"other-board")
    with connect("wf_demo_gateway") as first, connect("wf_demo_gateway") as second:
        with request(first,claims):
            assert add(first,CLAIM,claim)==(claim,)
            assert add(first,CLAIM,{**claim,"outcome":"unknown"}) is None
            assert get(first,CLAIM)==(claim,)
            assert not get(first,ITEM,OTHER)
        # A concurrent writer with the same timestamp but different JSON must
        # not pass the exact snapshot predicate. Rollback leaves no marker.
        with request(first,claims):
            first.execute("savepoint before_change")
            first.execute("""update wf_demo.roadmap_entries set payload=jsonb_set(payload,'{notes}','"new"'::jsonb)
                where user_id=%s and board_id=%s and item_key=%s""",(OWNER,BOARD,ITEM))
            assert apply(first) is None
            first.execute("rollback to savepoint before_change")
            assert get(first,ITEM)==(base,)
        # Two real database sessions contend for one conditional mutation.
        # The second statement rechecks its predicate after the first commits.
        first.autocommit=False
        first.execute("set local role wf_demo_authenticated")
        first.execute("select set_config('request.jwt.claims',%s,true)",(claims,))
        assert apply(first)==(committed,)
        def second_apply():
            with request(second,claims):
                return apply(second)
        assert race(admin,first,second,second_apply) is None
        first.autocommit=True
        with request(second,claims):
            assert get(second,ITEM)==(committed,)
            assert get(second,RECEIPT) is None
            # Recover a lost task response from the atomic marker, finalize
            # once, then simulate an ordinary later whole-row reopen.
            assert add(second,RECEIPT,receipt)==(receipt,)
            assert add(second,RECEIPT,{**receipt,"reply":{"status":"already","at":NEXT}}) is None
            later=deepcopy(base)
            later["notes"]="later reopen"
            second.execute("""update wf_demo.roadmap_entries set payload=%s,updated_at=%s
                where user_id=%s and board_id=%s and item_key=%s""",(Jsonb(later),NEXT,OWNER,BOARD,ITEM))
            assert get(second,RECEIPT)==(receipt,)
            assert apply(second) is None
            assert get(second,ITEM)==(later,)
        with request(first,json.dumps({"sub":OTHER})):
            assert get(first,CLAIM) is None and get(first,RECEIPT) is None
            assert apply(first) is None
            assert get(first,ITEM,OTHER)==({"notes":"other owner"},)
            try:
                with first.transaction():
                    add(first,"__rm_request:2:intent",claim)
            except InsufficientPrivilege:
                pass
            else:
                raise AssertionError("cross-owner journal insertion was allowed")
        with request(first,claims):
            assert get(first,ITEM,OWNER,"other-board")==({"notes":"other board"},)
    assert get(admin,RECEIPT)==(receipt,)
    print("PASS C6 real PostgreSQL owner/board scope, immutable insert replay, JSONB CAS, competing sessions and receipt after reopen")
