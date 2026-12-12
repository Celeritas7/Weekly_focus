"""A2B-11 installation candidate against hosted-shaped tables in existing CI.

The exact unapproved file must refuse. Only this disposable fixture substitutes
its own catalog fingerprint; this is NOT a hosted install or JWT test.
"""
from contextlib import contextmanager
from datetime import timedelta
from pathlib import Path
import json
import re
from uuid import UUID
from psycopg import sql
from psycopg.errors import InsufficientPrivilege, RaiseException, ForeignKeyViolation, LockNotAvailable

ROOT=Path(__file__).resolve().parents[2]
CANDIDATE=ROOT/"migrations/candidates/20261130_01_wf_revision_installation.sql"
FIRST="00000000-0000-4000-8000-000000000001"
SECOND="00000000-0000-4000-8000-000000000002"
EPOCH=UUID("11111111-1111-4111-8111-111111111111")
BOARD="qualified-fixture"
ITEM="app:one"
OTHER="study:two"


@contextmanager
def auth_request(db,owner=FIRST,role="authenticated",anonymous=False):
    with db.transaction():
        db.execute(sql.SQL("set local role {}").format(sql.Identifier(role)))
        db.execute("select set_config('request.jwt.claims',%s,true)",
                   (json.dumps(dict(sub=owner,role=role,is_anonymous=anonymous)),))
        yield db


def denied(db,statement,params=()):
    try:
        with db.transaction():
            db.execute(statement,params)
    except InsufficientPrivilege:
        return
    raise AssertionError("Unsafe writer did not receive permission refusal")


def check_hosted_candidate(admin,connect,pwd):
    # Hosted-shaped schema, separate from all existing wf_demo fixtures.
    # Existing history trigger body is taken from the repository, not
    # represented as a new candidate history implementation.
    admin.execute("""
      CREATE ROLE anon NOLOGIN;
      CREATE ROLE authenticated NOLOGIN;
      CREATE ROLE service_role NOLOGIN BYPASSRLS;
      CREATE ROLE authenticator LOGIN NOINHERIT;
      GRANT anon,authenticated,service_role TO authenticator;
      CREATE SCHEMA auth;
      CREATE TABLE auth.users(id uuid PRIMARY KEY);
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS
        $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb) $$;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE SET search_path=pg_catalog AS
        $$ SELECT (auth.jwt()->>'sub')::uuid $$;
      GRANT USAGE ON SCHEMA auth TO anon,authenticated,service_role;
      GRANT EXECUTE ON FUNCTION auth.jwt(),auth.uid() TO anon,authenticated,service_role;
      CREATE TABLE public.weekly_focus_entries(
        user_id uuid NOT NULL REFERENCES auth.users ON DELETE CASCADE,
        board_id text NOT NULL,item_key text NOT NULL,payload jsonb NOT NULL DEFAULT '{}',
        updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(user_id,board_id,item_key));
      CREATE TABLE public.weekly_focus_inventory(
        user_id uuid NOT NULL REFERENCES auth.users ON DELETE CASCADE,
        board_id text NOT NULL,apps jsonb NOT NULL DEFAULT '[]',study jsonb NOT NULL DEFAULT '[]',
        office jsonb NOT NULL DEFAULT '[]',updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY(user_id,board_id));
      CREATE TABLE public.weekly_focus_groups(
        user_id uuid NOT NULL REFERENCES auth.users ON DELETE CASCADE,board_id text NOT NULL,
        id text NOT NULL,name text NOT NULL,note text,hue int CHECK(hue BETWEEN 0 AND 359),
        ord int NOT NULL DEFAULT 0,focus boolean NOT NULL DEFAULT false,archived_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY(user_id,board_id,id));
      CREATE TABLE public.weekly_focus_group_apps(
        user_id uuid NOT NULL,board_id text NOT NULL,item_key text NOT NULL,group_id text NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY(user_id,board_id,item_key,group_id),
        FOREIGN KEY(user_id,board_id,group_id) REFERENCES public.weekly_focus_groups ON DELETE CASCADE);
      CREATE TABLE public.weekly_focus_history(
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,saved_at timestamptz NOT NULL DEFAULT now(),
        tbl text NOT NULL,user_id uuid,board_id text,item_key text,old_payload jsonb);
      CREATE TABLE public.akatsuki_requests(seq bigint PRIMARY KEY);
      CREATE TABLE public.command_centre_active_team(id text PRIMARY KEY);
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon,authenticated,service_role;
    """)
    admin.execute(sql.SQL("alter role authenticator password {}").format(sql.Literal(pwd)))
    for name in ("entries","inventory","groups","group_apps"):
        admin.execute(f"alter table public.weekly_focus_{name} enable row level security")
        admin.execute(f"""create policy own_{name} on public.weekly_focus_{name} to authenticated
          using(user_id=auth.uid()) with check(user_id=auth.uid())""")
        admin.execute(f"grant select,insert,update,delete,truncate on public.weekly_focus_{name} to authenticated,service_role")
    admin.execute("alter table public.weekly_focus_history enable row level security")
    admin.execute("grant truncate on public.weekly_focus_history to authenticated,service_role")
    admin.execute("grant truncate on public.akatsuki_requests to authenticated")
    history=(ROOT/"migrations/20261015_01_wf_keep_history_records_always.sql").read_text()
    history=history[history.index("create or replace function public.wf_keep_history()"):history.index("-- 2) VERIFY")]
    admin.execute(history)
    admin.execute("""
      CREATE FUNCTION public.fixture_owner_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
      BEGIN
        IF session_user='authenticator' AND current_setting('role',true)='authenticated'
          AND (auth.uid() IS NULL OR NEW.user_id<>auth.uid()) THEN
          RAISE EXCEPTION 'wrong owner' USING ERRCODE='42501';
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER a_owner_guard BEFORE INSERT OR UPDATE ON public.weekly_focus_entries
        FOR EACH ROW EXECUTE FUNCTION public.fixture_owner_guard();
      CREATE TRIGGER a_owner_guard BEFORE INSERT OR UPDATE ON public.weekly_focus_inventory
        FOR EACH ROW EXECUTE FUNCTION public.fixture_owner_guard();
      CREATE TRIGGER z_history AFTER UPDATE OR DELETE ON public.weekly_focus_entries
        FOR EACH ROW EXECUTE FUNCTION public.wf_keep_history();
      CREATE TRIGGER z_history AFTER UPDATE OR DELETE ON public.weekly_focus_inventory
        FOR EACH ROW EXECUTE FUNCTION public.wf_keep_history();
    """)
    for owner in (FIRST,SECOND):
        admin.execute("insert into auth.users values(%s)",(owner,))
    card={"id":ITEM,"name":"Original card","group":"A","unknown":{"keep":True}}
    second={"id":OTHER,"name":"Second card","group":"Study"}
    original={"notes":"keep","subtasks":[{"id":"leaf","t":"Read","done":False,"u":5}],"extension":{"keep":True}}
    for owner,board in ((FIRST,BOARD),(FIRST,"legacy"),(SECOND,BOARD),(FIRST,"unsupported")):
        admin.execute("insert into public.weekly_focus_inventory(user_id,board_id,apps,study) values(%s,%s,%s::jsonb,%s::jsonb)",
                      (owner,board,json.dumps([card]),json.dumps([second])))
        for key in (ITEM,OTHER):
            admin.execute("insert into public.weekly_focus_entries(user_id,board_id,item_key,payload) values(%s,%s,%s,%s::jsonb)",
                          (owner,board,key,json.dumps(original)))
    goal={"id":"go_first","name":"Original goal","ord":3,"links":[{"id":"keep-link","url":"https://example.invalid/goal"}],"extension":{"keep":True}}
    second_goal={"id":"go_second","name":"Other goal","ord":5}
    inline_vault={"id":"inline","cat":"note","f":{"t":"Inline title","body":"SYNTHETIC_INLINE_ONLY"}}
    original_meta={"targetOrder":[ITEM,OTHER],"meta":{"goals":[goal,second_goal],"fgLead":{"go_first":ITEM},"wish":[{"id":"keep","done":False}],"cvault":[inline_vault]},"u":7,"b":"fixture"}
    old_personal={"id":"personal-old","t":"SYNTHETIC private link","url":"C:\\Synthetic\\Project folder","extension":{"keep":True}}
    old_routine={"id":"routine-old","name":"Original routine","days":[1,3,5],"cat":"Study","mode":"personal",
        "links":[{"label":"Original link","url":"https://example.invalid/routine","extension":{"keep":True}}],"extension":{"keep":True}}
    old_place={"id":"place-old","name":"Original place","lat":12.5,"lng":34.5,"rad":650,
        "ask":{"d":4,"t":"18:00","extension":"keep"},"items":[{"id":"pi-old","t":"Original checklist","extension":{"keep":True}}]}
    original_meta["meta"].update(links=[old_personal],routines=[old_routine],places=[old_place])
    admin.execute("insert into public.weekly_focus_entries(user_id,board_id,item_key,payload) values(%s,'unsupported','__board',%s::jsonb)",(FIRST,json.dumps(original_meta)))
    activity_today=admin.execute("select (statement_timestamp() at time zone 'Asia/Tokyo')::date").fetchone()[0]
    # Match the schedule after the existing routine-definition test edits it.
    prior_day=next(activity_today-timedelta(days=i) for i in range(1,8)
        if ((activity_today-timedelta(days=i)).weekday()+1)%7 in (1,2,6))
    retained_hist=[(prior_day-timedelta(days=i)).isoformat() for i in range(120,-1,-1)]
    old_routine_state={"streak":4,"doneDate":prior_day.isoformat(),"hist":retained_hist,"u":22,"extension":{"keep":True}}
    old_place_state={"plan":(activity_today-timedelta(days=1)).isoformat(),"done":{"pi-old":True,"retired-item":True,"old-false":False},
        "askedDate":(activity_today-timedelta(days=1)).isoformat(),"u":23,"extension":{"keep":True}}
    for key,payload in (("routine:routine-old",old_routine_state),("place:place-old",old_place_state)):
        admin.execute("insert into public.weekly_focus_entries(user_id,board_id,item_key,payload) values(%s,'unsupported',%s,%s::jsonb)",(FIRST,key,json.dumps(payload)))
    admin.execute("insert into public.weekly_focus_groups(user_id,board_id,id,name,note,hue,ord,focus) values(%s,'unsupported','g','Original group','Retain note',90,2,true),(%s,'unsupported','g2','Other group','Keep other',30,4,false)",(FIRST,FIRST))
    admin.execute("insert into public.weekly_focus_groups(user_id,board_id,id,name,ord,archived_at) values(%s,'unsupported','g3','Archived group',7,now())",(FIRST,))
    admin.execute("insert into public.weekly_focus_group_apps(user_id,board_id,item_key,group_id) values(%s,'unsupported',%s,'g'),(%s,'unsupported',%s,'g2'),(%s,'unsupported',%s,'g2'),(%s,'unsupported',%s,'g3')",(FIRST,ITEM,FIRST,ITEM,FIRST,OTHER,FIRST,OTHER))
    for key in ("__v:one","__c:one","__week_review:2026-12-07"):
        admin.execute("insert into public.weekly_focus_entries(user_id,board_id,item_key,payload) values(%s,'unsupported',%s,%s::jsonb)",
                      (FIRST,key,json.dumps({"retain":key})))
    timeline_note={"id":"note-old","t":"SYNTHETIC_TIMELINE_TEXT","ts":"2026-12-01T10:00","done":False,"loc":"Home","extension":{"keep":True}}
    inbox_note={"id":"inbox-old","t":"SYNTHETIC_INBOX_TEXT","day":"","loc":"","extension":{"keep":True}}
    inbox_sibling={"id":"inbox-sibling","t":"Retained sibling"}
    initial_timeline={"notes":[timeline_note],"u":18,"extension":{"retain":True}}
    initial_inbox={"items":[inbox_note,inbox_sibling],"u":19,"extension":{"retain":True}}
    for key,value in (("__timeline",initial_timeline),("__inbox",initial_inbox)):
        admin.execute("insert into public.weekly_focus_entries(user_id,board_id,item_key,payload) values(%s,'unsupported',%s,%s::jsonb)",(FIRST,key,json.dumps(value)))
    initial_special={"timeline":{"revision":1,"items":[{"id":"note-old","done":False}]},
                     "inbox":{"revision":1,"items":[{"id":"inbox-old"},{"id":"inbox-sibling"}]}}
    vault_trash={"r":{"id":"restore","cat":"prompt","f":{"t":"Vault recovery","body":"SYNTHETIC_VAULT_PRIVATE","pw":"SYNTHETIC_HIDDEN_EXTENSION","x":[{"l":"extra","v":"SYNTHETIC_EXTRA","s":1}]},"src":{"app":"tapal","id":"source"},"extension":{"keep":True}},"del":14,"u":15,"extension":{"retain":True}}
    chat_trash={"r":{"id":"restore","t":"Chat recovery","url":"https://example.invalid/private-chat","fold":"Keep","u":10,"extension":{"keep":True}},"del":True,"u":15}
    chat_star={"r":{"id":"star","t":"Chat favourite","url":"https://example.invalid/private-star","star":False,"u":11,"fold":"Keep","extension":{"keep":True}},"u":16}
    for key,value in (("__v:restore",vault_trash),("__c:restore",chat_trash),("__c:star",chat_star),
                      ("__v:inline",{"r":inline_vault,"u":17,"del":True})):
        admin.execute("insert into public.weekly_focus_entries(user_id,board_id,item_key,payload) values(%s,'unsupported',%s,%s::jsonb)",(FIRST,key,json.dumps(value)))
    initial_record_state={"records":[
        {"id":"__c:restore","revision":1,"trashed":True,"starred":False},
        {"id":"__c:star","revision":1,"trashed":False,"starred":False},
        {"id":"__v:restore","revision":1,"trashed":True,"starred":None}],"held":3}
    cost_card={"id":"app:cost-requests","name":"Cost requests","group":"Cost"}
    admin.execute("update public.weekly_focus_inventory set apps=%s::jsonb where user_id=%s and board_id='unsupported'",
                  (json.dumps([card,cost_card]),FIRST))
    admin.execute("insert into public.weekly_focus_entries(user_id,board_id,item_key,payload) values(%s,'unsupported','app:cost-requests',%s::jsonb)",
                  (FIRST,json.dumps({"subtasks":[],"special":"cost"})))
    def legacy_snapshot():
        return (
          admin.execute("select user_id,board_id,item_key,payload,updated_at from public.weekly_focus_entries order by user_id,board_id,item_key").fetchall(),
          admin.execute("select * from public.weekly_focus_inventory order by user_id,board_id").fetchall(),
          admin.execute("select count(*) from public.weekly_focus_history").fetchone(),
          admin.execute("select pg_get_functiondef('public.wf_keep_history()'::regprocedure)").fetchone())
    before=legacy_snapshot()
    candidate=CANDIDATE.read_text()
    assert candidate.count("expected text:='UNQUALIFIED'")==2
    def refused_install(source,reason):
        try:
            admin.execute(source)
        except RaiseException as exc:
            assert reason in str(exc),str(exc)
        else:
            raise AssertionError("unqualified candidate installed")
        finally:
            admin.execute("rollback")
        assert admin.execute("select to_regnamespace('wf_revision_private')").fetchone()[0] is None
        assert legacy_snapshot()==before
    refused_install(candidate,"not approved")
    refused_install(candidate.replace("expected text:='UNQUALIFIED'","expected text:='incorrect'"),"fingerprint differs")
    pre=(ROOT/"docs/wf-revision-hosted-preflight.sql").read_text()
    fingerprint=pre[pre.index("SELECT md5("):pre.index(" AS catalog_fingerprint;")]
    def catalog_digest():
        with admin.transaction():
            admin.execute("set local search_path=pg_catalog")
            return admin.execute(fingerprint).fetchone()[0]
    digest=catalog_digest()
    assert re.fullmatch(r"[0-9a-f]{32}",digest)
    # Also execute the exact read-only coverage report. Its upper bound
    # deliberately does not assert that a real board is enrollment-ready.
    # Exercise the actual complete report as well as its aggregate result.
    # A generated SQL file must not introduce internal transaction endings.
    assert pre.splitlines().count("ROLLBACK;")==1
    admin.execute(pre)
    coverage=pre[pre.index("WITH RECURSIVE boards AS ("):pre.rindex("ROLLBACK;")].strip()
    def coverage_report():
        cursor=admin.execute(coverage)
        return dict(zip((c.name for c in cursor.description),cursor.fetchone()))
    baseline=coverage_report()
    assert list(baseline.values())==[4,0,1,1,0,3,0,0,0,0,0,0,0,0,0,3],baseline
    # Exercise the exact read-only report. Only synthetic records are changed,
    # inside rolled-back transactions; FIRST and SECOND share board/item IDs.
    def change_inventory(value):
        admin.execute("update public.weekly_focus_inventory set apps=%s::jsonb where user_id=%s and board_id=%s",
                      (json.dumps(value),FIRST,BOARD))
    def change_payload(value):
        admin.execute("update public.weekly_focus_entries set payload=%s::jsonb where user_id=%s and board_id=%s and item_key=%s",
                      (json.dumps(value),FIRST,BOARD,ITEM))
    leaf=original["subtasks"][0]
    cases=[
      ("missing_inventory",lambda:admin.execute("delete from public.weekly_focus_inventory where user_id=%s and board_id=%s",(FIRST,BOARD))),
      ("malformed_inventory_boards",lambda:change_inventory({})),
      ("malformed_card_boards",lambda:change_inventory([{**card,"group":""}])),
      ("malformed_card_boards",lambda:change_inventory([{**card,"id":OTHER}])),
      ("duplicate_card_boards",lambda:change_inventory([card,card])),
      ("missing_entry_boards",lambda:change_inventory([card,{**card,"id":"app:missing"}])),
      ("unmatched_entry_boards",lambda:change_inventory([])),
      ("malformed_payload_boards",lambda:change_payload([])),
      ("malformed_payload_boards",lambda:change_payload({**original,"subtasks":{}})),
      ("malformed_task_boards",lambda:change_payload({**original,"subtasks":[{**leaf,"done":"false"}]})),
      ("malformed_task_boards",lambda:change_payload({**original,"subtasks":[{**leaf,"u":9007199254740991}]})),
      ("duplicate_task_boards",lambda:change_payload({**original,"subtasks":[leaf,leaf]})),
      ("unreachable_task_boards",lambda:change_payload({**original,"subtasks":[{**leaf,"parentId":"missing"}]})),
      ("unreachable_task_boards",lambda:change_payload({**original,"subtasks":[{**leaf,"parentId":"child"},{**leaf,"id":"child","parentId":"leaf"}]})),
      ("shared_or_occurrence_boards",lambda:change_payload({**original,"subtasks":[{**leaf,"src":"shared"}]})),
    ]
    for flag,mutate in cases:
        with admin.transaction(force_rollback=True):
            mutate()
            result=coverage_report()
            assert result[flag]==baseline[flag]+1,(flag,result)
            assert result["structural_screen_upper_bound"]==2,(flag,result)
        assert coverage_report()==baseline and legacy_snapshot()==before
    # A supported nested graph, identical IDs in a different entry and
    # an untouched empty checklist are not reasons to exclude a board.
    with admin.transaction(force_rollback=True):
        change_payload({**original,"subtasks":[leaf,{**leaf,"id":"child","parentId":"leaf"}]})
        assert coverage_report()==baseline
        change_payload({**original,"subtasks":None})
        assert coverage_report()==baseline
    assert legacy_snapshot()==before
    print("PASS A2C aggregate structural screen: scoped inventory mapping, raw task shape, duplicate IDs and graph reachability")
    qualified=candidate.replace("expected text:='UNQUALIFIED'","expected text:='"+digest+"'")
    # A2C: bind the exact candidate guard to the same preflight evidence.
    # Exercise each formerly omitted catalog dependency in its own disposable
    # transaction, roll the change back, and prove the original digest returns.
    guard=qualified[qualified.index("DO $catalog$"):qualified.index("END $catalog$;")+len("END $catalog$;")]
    assert "actual:=("+fingerprint+");" in guard
    for label,mutation in (
        ("default grants", "alter default privileges in schema public grant execute on functions to authenticator"),
        ("schema ACL", "grant create on schema auth to authenticated"),
        ("incoming foreign key", """create table public.fixture_wf_reference(
            user_id uuid,board_id text,item_key text,
            foreign key(user_id,board_id,item_key) references public.weekly_focus_entries(user_id,board_id,item_key))"""),
    ):
        with admin.transaction(force_rollback=True):
            admin.execute(mutation)
            assert catalog_digest()!=digest, label+" was not fingerprinted"
            try:
                with admin.transaction():
                    admin.execute("set local search_path=pg_catalog")
                    admin.execute(guard)
            except RaiseException as exc:
                assert "fingerprint differs" in str(exc), (label,str(exc))
            else:
                raise AssertionError(label+" drift was accepted")
        assert catalog_digest()==digest, label+" rollback changed the fingerprint"
        assert legacy_snapshot()==before
    print("PASS A2C catalog drift: default grants, schema ACL and incoming foreign keys; unchanged legacy evidence")
    # Even a freshly fingerprinted candidate must refuse an effective grant
    # through PUBLIC; do not broaden revocations or silently accept it.
    admin.execute("grant truncate on public.weekly_focus_history to public")
    try:
        inherited=candidate.replace("expected text:='UNQUALIFIED'","expected text:='"+catalog_digest()+"'")
        refused_install(inherited,"effective authenticated TRUNCATE remains")
    finally:
        admin.execute("revoke truncate on public.weekly_focus_history from public")
    assert catalog_digest()==digest
    admin.execute(qualified)
    assert legacy_snapshot()==before
    for name in ("entries","inventory","groups","group_apps","history"):
        table="public.weekly_focus_"+name
        assert admin.execute("select has_table_privilege('authenticated',%s,'TRUNCATE'),has_table_privilege('service_role',%s,'TRUNCATE')",
                             (table,table)).fetchone()==(False,True)
    assert admin.execute("select has_table_privilege('authenticated','public.akatsuki_requests','TRUNCATE')").fetchone()==(True,)
    for name in ("entries","inventory","groups","group_apps"):
        assert admin.execute("select has_table_privilege('authenticated',%s,'UPDATE')",("public.weekly_focus_"+name,)).fetchone()==(True,)
    print("PASS A2C targeted authenticated TRUNCATE correction; inherited grant hold; unrelated grants retained")
    assert admin.execute("select count(*) from wf_revision_private.enrollment").fetchone()==(0,)
    assert admin.execute("select count(*) from wf_revision_private.receipts").fetchone()==(0,)
    assert admin.execute("select count(*) from wf_revision_private.ordinary_boards").fetchone()==(0,)
    endpoints=admin.execute("""select p.proname,pg_get_userbyid(p.proowner),p.prosecdef,p.proconfig,
      has_function_privilege('authenticated',p.oid,'EXECUTE'),
      has_function_privilege('anon',p.oid,'EXECUTE'),has_function_privilege('service_role',p.oid,'EXECUTE')
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and left(p.proname,7)='wf_rev_' order by p.proname""").fetchall()
    assert len(endpoints)==28
    assert all(row[1:]==("wf_revision_writer",True,["search_path=pg_catalog"],True,False,False) for row in endpoints),endpoints
    assert not admin.execute("""select has_table_privilege('authenticated','wf_revision_private.receipts','SELECT'),
          has_table_privilege('authenticated','wf_revision_private.enrollment','INSERT'),
          has_function_privilege('authenticated','wf_revision_private.apply_flat_change(text,text,uuid,uuid,bigint,text,jsonb,text,boolean)','EXECUTE')""").fetchone()[0]
    assert admin.execute("""select has_table_privilege('authenticated','wf_revision_private.enrollment','INSERT'),
          has_function_privilege('authenticated','wf_revision_private.apply_flat_change(text,text,uuid,uuid,bigint,text,jsonb,text,boolean)','EXECUTE')""").fetchone()==(False,False)
    with connect("authenticator") as db:
        with auth_request(db):
            assert not db.execute("select * from public.wf_rev_read_mount(%s)",(BOARD,)).fetchall()
            assert db.execute("select * from public.wf_rev_read_scope(%s)",(BOARD,)).fetchone()==(UUID(FIRST),BOARD,None,1,"legacy")
            assert db.execute("select * from public.wf_rev_read_scope('legacy')").fetchone()==(UUID(FIRST),"legacy",None,1,"legacy")
            assert db.execute("select * from public.wf_rev_read_scope('  ')").fetchall()==[]
            assert db.execute("select * from public.wf_rev_complete(%s,%s,%s,%s,1,'leaf',true)",(BOARD,ITEM,EPOCH,UUID(int=1))).fetchone()==("refused",None)
            denied(db,"truncate public.weekly_focus_history")
            denied(db,"truncate public.weekly_focus_entries")
            # Ordinary legacy DML remains usable before enrollment, and
            # caller-supplied metadata cannot choose a revision or tombstone.
            assert db.execute("""update public.weekly_focus_entries set payload=payload||'{"legacy":true}',
              revision=99,removed=true where board_id='legacy' and item_key=%s returning revision,removed""",(ITEM,)).fetchone()==(1,False)
        with auth_request(db,role="anon"):
            denied(db,"select * from public.wf_rev_list_mount_boards()")
            denied(db,"select * from public.wf_rev_read_scope(%s)",(BOARD,))
            denied(db,"select * from public.wf_rev_read_mixed('unsupported')")
        with auth_request(db,role="service_role"):
            denied(db,"select * from public.wf_rev_list_mount_boards()")
            denied(db,"select * from public.wf_rev_read_scope(%s)",(BOARD,))
            denied(db,"select * from public.wf_rev_read_mixed('unsupported')")
        # Test-only seed, no enrollment procedure is installed. Populate
        # sidecar definitions from existing public card definitions, not a
        # second copy of task payloads.
        with admin.transaction():
            admin.execute("lock table public.weekly_focus_entries,public.weekly_focus_inventory,public.weekly_focus_groups,public.weekly_focus_group_apps in share row exclusive mode")
            # Test-only incomplete enrollment and evidence without active registration.
            admin.execute("insert into wf_revision_private.enrollment values(%s,'incomplete',%s)",(FIRST,EPOCH))
            admin.execute("""insert into wf_revision_private.receipts(user_id,board_id,epoch,item_key,operation,intent,applied_revision)
                             values(%s,'retired-evidence',%s,%s,%s,'{}',1)""",(FIRST,EPOCH,ITEM,UUID(int=100)))
            admin.execute("""insert into wf_revision_private.roadmap_requests(user_id,board_id,epoch,seq,item_key,sub_id,base,kind)
                             values(%s,'pending-inbox',%s,'1',%s,'leaf',1,'task.done')""",(FIRST,EPOCH,ITEM))
            for board in ("unknown","mismatch","no-inventory","project-no-inventory","shared","state-orphan","state-ambiguous","state-malformed"):
                if board not in ("no-inventory","project-no-inventory"):
                    admin.execute("insert into public.weekly_focus_inventory(user_id,board_id,apps) values(%s,%s,%s::jsonb)",
                                  (FIRST,board,json.dumps([card])))
                payload=original if board!="shared" else {**original,"subtasks":[{**original["subtasks"][0],"src":"shared"}]}
                records=[(ITEM,payload)]
                if board!="project-no-inventory":
                    records.append(("__unknown" if board=="unknown" else "__board",{"retain":True}))
                if board=="state-orphan":
                    # A same-named definition on another board is not authority.
                    records.append(("routine:routine-old",{"streak":1}))
                elif board=="state-ambiguous":
                    records[1]=("__board",{"meta":{"places":[{"id":"p"},{"id":"p"}]}})
                    records.append(("place:p",{"done":{}}))
                elif board=="state-malformed":
                    records[1]=("__board",{"meta":{"routines":[{"id":"r"}]}})
                    records.append(("routine:r",[]))
                for key,value in records:
                    admin.execute("insert into public.weekly_focus_entries(user_id,board_id,item_key,payload) values(%s,%s,%s,%s::jsonb)",
                                  (FIRST,board,key,json.dumps(value)))
                admin.execute("insert into wf_revision_private.enrollment values(%s,%s,%s)",(FIRST,board,EPOCH))
                mapped={ITEM:card if board!="mismatch" else {**card,"name":"Different mapping"}}
                admin.execute("insert into wf_revision_private.inventory(user_id,board_id,revision,created,projects) values(%s,%s,1,true,%s::jsonb)",
                              (FIRST,board,json.dumps(mapped)))
            # A separately seeded due recurring mixed checklist exercises the
            # real clock predicate without changing any enrolled fixture row.
            due_history=[{"id":"previous-run","extension":{"retain":True}}]
            due_payload={**original,"subtasks":[{**original["subtasks"][0],"done":True}],
                         "repeatChecklist":True,"nextWeeklyRun":1,"checklistRuns":due_history}
            admin.execute("insert into public.weekly_focus_inventory(user_id,board_id,apps) values(%s,'mixed-due',%s::jsonb)",(FIRST,json.dumps([card])))
            reserved_order_id="00000000-0000-4000-8000-000000000250"
            due_chat={"r":{"id":"old-chat","t":"Existing chat","url":"","fold":None,"u":12,"extension":{"keep":True}},"u":12}
            due_vault={"r":{"id":"old-vault","cat":"link","f":{"t":"Existing link","url":"","note":"","x":[{"l":"private","v":"SYNTHETIC_RETAINED"}]},"fold":None,"u":13},"u":13}
            due_board={"meta":{"retain":"due","cord":["old-chat",reserved_order_id],"vord":["old-vault"],"cfolders":["Private existing folder"],"cfoldHue":{"private existing folder":45,"reserved folder":85}},"u":9,"extension":{"keep":True}}
            for key,value in ((ITEM,due_payload),("__board",due_board),("__c:old-chat",due_chat),("__v:old-vault",due_vault)):
                admin.execute("insert into public.weekly_focus_entries(user_id,board_id,item_key,payload) values(%s,'mixed-due',%s,%s::jsonb)",
                              (FIRST,key,json.dumps(value)))
            # Isolated structured-address fixtures: no actual user data.
            address_rows={
                "__v:jp":{"r":{"id":"jp","cat":"addr","fold":None,"u":20,
                    "f":{"ctry":"JP","t":"Japan fixture","last":"SYNTHETIC_ORIGINAL_SURNAME","first":"Fixture",
                         "name":"SYNTHETIC_OLD_ONE_BOX","postal_code":"100-0000","ph":"090-0000-0000",
                         "building":123,"old":{"a1":"SYNTHETIC_OLD_REFERENCE"},"x":[{"l":"extra","v":"SYNTHETIC_ADDRESS_SECRET","s":1}]},
                    "src":{"app":"tapal","kind":"tapal_address","id":"synthetic-source","base":"SYNTHETIC_SOURCE_BASE"},
                    "extension":{"retain":True}},"u":20,"extension":{"keep":True}},
                "__v:in":{"r":{"id":"in","cat":"addr","f":{"ctry":"IN","t":"India fixture","name":"Fixture",
                    "pin":"111111","street":"Old street","house":"Original house","note":"Preserve note"},"fold":None,"u":21},"u":21},
                "__v:legacy":{"r":{"id":"legacy","cat":"addr","f":{"t":"Legacy fixture","a1":"Old street and building",
                    "city":"Original city and PIN","name":"Fixture","x":[{"l":"extra","v":"keep","s":0}]},"u":22},"u":22},
                "__v:unknown":{"r":{"id":"unknown","cat":"addr","f":{"ctry":"US","t":"Unverified fixture","street":"Keep"},"u":23},"u":23},
                "__v:trash":{"r":{"id":"trash","cat":"addr","f":{"ctry":"JP","t":"Trashed fixture","postal_code":"100-0000"},"u":24},"u":25,"del":25},
                "__v:credential":{"r":{"id":"credential","cat":"login","f":{"t":"Credential fixture",
                     "pw":"SYNTHETIC_LOGIN_SECRET","postal_code":"100-0000","user":"SYNTHETIC_LOGIN_USER",
                    "x":[{"l":"Custom credential","v":"SYNTHETIC_OLD_CUSTOM","s":1,"extension":{"keep":True}}]},"u":26},"u":26},
                "__v:key":{"r":{"id":"key","cat":"keys","f":{"t":"Key fixture","kind":"API / integration (multi‑field)",
                    "akey":"SYNTHETIC_OLD_KEY","appid":"SYNTHETIC_APP_ID","val":"SYNTHETIC_LEGACY_KEY"},"u":27},"u":27},
                "__v:bank":{"r":{"id":"bank","cat":"bank","f":{"t":"Bank fixture","ctry":"JP","acc":"SYNTHETIC_OLD_ACCOUNT",
                    "holder":"SYNTHETIC_ACCOUNT_HOLDER","type":"普通 Futsu (ordinary)"},"u":28},"u":28},
                "__v:card":{"r":{"id":"card","cat":"card","f":{"t":"Card fixture","num":"SYNTHETIC_CARD","cvv":"SYNTHETIC_CVV",
                    "x":[{"l":"card extra","v":"SYNTHETIC_CARD_EXTRA","s":1}]},"u":29},"u":29}}
            address_board={"meta":{"cord":[],"vord":[k[4:] for k in address_rows],"retain":"address fixture"},"u":10}
            admin.execute("insert into public.weekly_focus_inventory(user_id,board_id,apps) values(%s,'mixed-address',%s::jsonb)",(FIRST,json.dumps([card])))
            for key,value in [(ITEM,original),("__board",address_board),*address_rows.items()]:
                admin.execute("insert into public.weekly_focus_entries(user_id,board_id,item_key,payload) values(%s,'mixed-address',%s,%s::jsonb)",
                              (FIRST,key,json.dumps(value)))
            for board in (BOARD,"unsupported","mixed-due","mixed-address"):
                admin.execute("insert into wf_revision_private.enrollment values(%s,%s,%s)",(FIRST,board,EPOCH))
                admin.execute("""insert into wf_revision_private.inventory(user_id,board_id,revision,created,projects)
                   select i.user_id,i.board_id,1,true,(select jsonb_object_agg(n->>'id',n)
                   from jsonb_array_elements(i.apps||i.study||i.office) n)
                   from public.weekly_focus_inventory i where i.user_id=%s and i.board_id=%s""",(FIRST,board))
        with auth_request(db):
            assert db.execute("select * from public.wf_rev_read_mount(%s)",(BOARD,)).fetchone()==(UUID(FIRST),BOARD,EPOCH,1)
            assert db.execute("select * from public.wf_rev_read_scope(%s)",(BOARD,)).fetchone()==(UUID(FIRST),BOARD,EPOCH,1,"revision")
            assert db.execute("select * from public.wf_rev_read_scope('legacy')").fetchone()==(UUID(FIRST),"legacy",None,1,"legacy")
            assert db.execute("select * from public.wf_rev_read_scope('unsupported')").fetchone()==(UUID(FIRST),"unsupported",EPOCH,1,"mixed")
            for board in ("unknown","mismatch","no-inventory","project-no-inventory","shared","incomplete","state-orphan","state-ambiguous","state-malformed"):
                assert db.execute("select * from public.wf_rev_read_scope(%s)",(board,)).fetchone()==(UUID(FIRST),board,EPOCH,1,"held"),board
                assert not db.execute("select * from public.wf_rev_read_mixed(%s)",(board,)).fetchall()
            assert not db.execute("select * from public.wf_rev_read_mixed(%s)",(BOARD,)).fetchall()
            assert not db.execute("select * from public.wf_rev_read_mixed('legacy')").fetchall()
            denied(db,"select * from wf_revision_private.read_mixed('unsupported')")
            projection=db.execute("select * from public.wf_rev_read_mixed('unsupported')").fetchall()
            # Both seeded ordinary project cards have exact inventory mappings.
            # Assert the complete ordered projection; special Cost and ancillary
            # rows must still be excluded, and no unexpected row may appear.
            unchanged_second=(UUID(FIRST),"unsupported",EPOCH,OTHER,second["name"],1,original)
            assert projection==[(UUID(FIRST),"unsupported",EPOCH,ITEM,card["name"],1,original),
                                unchanged_second],projection
            for board in ("state-orphan","state-ambiguous","state-malformed"):
                assert not db.execute("select * from public.wf_rev_read_board_extras(%s)",(board,)).fetchall()
            denied(db,"select wf_revision_private.retained_definition_state_ok('routine:r','{}',false,'{}')")
            for key in ("routine:routine-old","place:place-old"):
                denied(db,"update public.weekly_focus_entries set payload='{}' where board_id='unsupported' and item_key=%s",(key,))
                denied(db,"delete from public.weekly_focus_entries where board_id='unsupported' and item_key=%s",(key,))
            denied(db,"insert into public.weekly_focus_entries(user_id,board_id,item_key,payload) values(%s,'unsupported','routine:foreign','{}')",(FIRST,))
            print("PASS A2C linked state admission: exact definition-linked rows coexist read-only; orphan, duplicate and malformed state held")
            assert db.execute("select * from public.wf_rev_read_mount('incomplete')").fetchall()==[]
            for board in ("retired-evidence","pending-inbox"):
                assert db.execute("select * from public.wf_rev_read_scope(%s)",(board,)).fetchone()==(UUID(FIRST),board,None,1,"held")
            denied(db,"select * from wf_revision_private.read_scope(%s)",(BOARD,))
            assert set(x[0] for x in db.execute("select * from public.wf_rev_list_mount_boards()"))=={BOARD,"unsupported","unknown","mismatch","no-inventory","project-no-inventory","shared","mixed-due","mixed-address","state-orphan","state-ambiguous","state-malformed"}
            # The mixed projection does not include Cost, unmatched cards,
            # group membership or board metadata. Full lifecycle stays held.
            assert db.execute("select payload->'unsupported' from public.wf_rev_read_lifecycle('unsupported')").fetchone()==(True,)
            def retained():
                return (
                  db.execute("select * from public.weekly_focus_entries where board_id='unsupported' and item_key<>%s order by item_key",(ITEM,)).fetchall(),
                  db.execute("select * from public.weekly_focus_inventory where board_id='unsupported'").fetchall(),
                  db.execute("select * from public.weekly_focus_groups where board_id='unsupported'").fetchall(),
                  db.execute("select * from public.weekly_focus_group_apps where board_id='unsupported'").fetchall())
            mixed_before=retained()
            denied(db,"update public.weekly_focus_entries set payload='{}' where board_id='unsupported' and item_key='__board'")
            assert db.execute("select * from public.wf_rev_complete('unsupported',%s,%s,%s,1,'leaf',true)",(ITEM,EPOCH,UUID(int=2))).fetchone()==("applied",2)
            assert db.execute("select * from public.wf_rev_complete('unsupported',%s,%s,%s,1,'leaf',true)",(ITEM,EPOCH,UUID(int=2))).fetchone()==("replayed",2)
            assert db.execute("select * from public.wf_rev_complete('unsupported',%s,%s,%s,1,'leaf',false)",(ITEM,EPOCH,UUID(int=20))).fetchone()==("conflict",2)
            rev,payload=db.execute("select revision,payload from public.wf_rev_read_entry('unsupported',%s)",(ITEM,)).fetchone()
            assert rev==2 and payload["notes"]=="keep" and payload["extension"]==original["extension"] and payload["subtasks"][0]["done"] is True
            assert db.execute("select * from public.wf_rev_read_mixed('unsupported')").fetchall()==[
                (UUID(FIRST),"unsupported",EPOCH,ITEM,card["name"],2,payload),unchanged_second]
            assert db.execute("select * from public.wf_rev_edit_task('unsupported',%s,%s,%s,2,'leaf',%s::jsonb)",
                              (ITEM,EPOCH,UUID(int=47),json.dumps({"kind":"edit","fields":{"id":"not allowed"}}))).fetchone()==("blocked",2)
            assert db.execute("select revision from public.wf_rev_read_lifecycle('unsupported')").fetchone()==(2,)
            assert db.execute("select * from public.wf_rev_change_lifecycle('unsupported',%s,%s,2,%s::jsonb)",
                              (EPOCH,UUID(int=21),json.dumps({"kind":"close_board"}))).fetchone()==("blocked",2)
            assert db.execute("select * from public.wf_rev_complete('unsupported','app:cost-requests',%s,%s,1,'leaf',true)",
                              (EPOCH,UUID(int=22))).fetchone()==("refused",None)
            for n,board in enumerate(("unknown","mismatch","no-inventory","project-no-inventory","shared"),30):
                assert db.execute("select * from public.wf_rev_complete(%s,%s,%s,%s,1,'leaf',true)",
                                  (board,ITEM,EPOCH,UUID(int=n))).fetchone()==("blocked",1),board
                assert db.execute("select * from public.wf_rev_edit_task(%s,%s,%s,%s,1,'leaf',%s::jsonb)",
                                  (board,ITEM,EPOCH,UUID(int=1000+n),json.dumps({"kind":"edit","fields":{"t":"held"}}))).fetchone()==("blocked",1),board
                assert db.execute("select * from public.wf_rev_edit_advanced(%s,%s,%s,%s,1,'leaf',%s::jsonb)",
                                  (board,ITEM,EPOCH,UUID(int=1100+n),json.dumps({"kind":"archive"}))).fetchone()==("blocked",1),board
                assert db.execute("select revision from public.wf_rev_read_lifecycle(%s)",(board,)).fetchone()==(1,)
            assert db.execute("select * from public.wf_rev_change_lifecycle('project-no-inventory',%s,%s,1,%s::jsonb)",
                              (EPOCH,UUID(int=40),json.dumps({"kind":"close_board"}))).fetchone()==("blocked",1)
            assert retained()==mixed_before
            # All flat edits keep the same exact mapping/epoch and only
            # replace the target's subtasks. Full lifecycle stays held.
            def mixed_edit(n,base,sub,command):
                return db.execute("select * from public.wf_rev_edit_task('unsupported',%s,%s,%s,%s,%s,%s::jsonb)",
                                  (ITEM,EPOCH,UUID(int=n),base,sub,json.dumps(command))).fetchone()
            rename={"kind":"edit","fields":{"t":"Renamed checklist"}}
            addition={"kind":"add","title":"New task"}
            assert mixed_edit(51,2,"leaf",rename)==("applied",3)
            assert mixed_edit(52,3,"new",addition)==("applied",4)
            # A lost response after add must replay, not duplicate the ID.
            assert mixed_edit(52,3,"new",addition)==("replayed",4)
            assert mixed_edit(52,3,"new",{"kind":"add","title":"Different"})==("id-reused",4)
            assert mixed_edit(57,3,"leaf",rename)==("conflict",4)
            assert mixed_edit(53,4,"new",{"kind":"park"})==("applied",5)
            p=db.execute("select payload from public.weekly_focus_entries where board_id='unsupported' and item_key=%s",(ITEM,)).fetchone()[0]
            assert p["subtasks"][1]["lat"] is True
            assert mixed_edit(54,5,"new",{"kind":"unpark"})==("applied",6)
            assert mixed_edit(55,6,None,{"kind":"reorder","ids":["new","leaf"]})==("applied",7)
            assert mixed_edit(56,7,"new",{"kind":"remove"})==("applied",8)
            assert mixed_edit(56,7,"new",{"kind":"remove"})==("replayed",8)
            rev,updated=db.execute("select revision,payload from public.wf_rev_read_entry('unsupported',%s)",(ITEM,)).fetchone()
            assert rev==8
            assert {k:v for k,v in updated.items() if k!="subtasks"}=={k:v for k,v in payload.items() if k!="subtasks"}
            new,leaf=updated["subtasks"]
            assert new["id"]=="new" and new["t"]=="New task" and new["del"] is True and new["done"] is False and new["lat"] is False
            assert leaf["id"]=="leaf" and leaf["t"]=="Renamed checklist" and leaf["done"] is True
            assert db.execute("select * from public.wf_rev_read_mixed('unsupported')").fetchall()==[
                (UUID(FIRST),"unsupported",EPOCH,ITEM,card["name"],8,updated),unchanged_second]
            assert db.execute("select revision from public.wf_rev_read_lifecycle('unsupported')").fetchone()==(8,)
            assert db.execute("select * from public.wf_rev_edit_advanced('unsupported',%s,%s,%s,8,'leaf',%s::jsonb)",
                              (ITEM,EPOCH,UUID(int=58),json.dumps({"kind":"reparent","parentId":"leaf"}))).fetchone()==("blocked",8)
            assert db.execute("select * from public.wf_rev_change_lifecycle('unsupported',%s,%s,8,%s::jsonb)",
                              (EPOCH,UUID(int=59),json.dumps({"kind":"close_board"}))).fetchone()==("blocked",8)
            assert db.execute("select * from public.wf_rev_edit_task('unsupported','app:cost-requests',%s,%s,1,'leaf',%s::jsonb)",
                              (EPOCH,UUID(int=60),json.dumps(rename))).fetchone()==("refused",None)
            assert retained()==mixed_before
            print("PASS A2C mixed-board flat edits and receipt replay: metadata, Vault/Code, Cost, groups, membership, sibling rows and inventory unchanged; lifecycle holds")
            # Reuse the existing nested/recurrence transaction under the
            # same mixed mapping and actor checks. No whole-board rewrite.
            def advanced(n,base,sub,command,board="unsupported",epoch=EPOCH):
                return db.execute("select * from public.wf_rev_edit_advanced(%s,%s,%s,%s,%s,%s,%s::jsonb)",
                                  (board,ITEM,epoch,UUID(int=n),base,sub,json.dumps(command))).fetchone()
            def mixed_payload(board="unsupported"):
                return db.execute("select revision,payload from public.wf_rev_read_entry(%s,%s)",(board,ITEM)).fetchone()
            child={"kind":"addChild","title":"Nested work","parentId":"leaf"}
            assert advanced(70,8,"child",child)==("applied",9)
            assert advanced(70,8,"child",child)==("replayed",9)
            rev,p=mixed_payload()
            assert rev==9 and p["subtasks"][1]["done"] is False and p["subtasks"][2]["parentId"]=="leaf"
            assert advanced(81,9,"leaf",{"kind":"done","value":True})==("blocked",9)
            assert advanced(71,9,"child",{"kind":"reparent","parentId":None})==("applied",10)
            assert advanced(72,10,"child",{"kind":"reparent","parentId":"leaf"})==("applied",11)
            assert advanced(82,11,"leaf",{"kind":"reparent","parentId":"child"})==("blocked",11)
            assert advanced(73,11,"child",{"kind":"archive"})==("applied",12)
            assert mixed_payload()[1]["subtasks"][2]["archived"] is True
            assert advanced(74,12,"child",{"kind":"restore"})==("applied",13)
            assert mixed_payload()[1]["subtasks"][2]["archived"] is False
            assert advanced(75,13,"child",{"kind":"done","value":True})==("applied",14)
            assert advanced(76,14,"leaf",{"kind":"done","value":True})==("applied",15)
            assert advanced(77,15,None,{"kind":"repeat","value":True})==("applied",16)
            assert advanced(78,16,None,{"kind":"weeklySchedule","value":True})==("applied",17)
            assert advanced(83,17,None,{"kind":"scheduledRun"})==("blocked",17)
            assert advanced(84,17,None,{"kind":"nextRun"},epoch=UUID(int=999))==("refused",None)
            assert advanced(79,17,None,{"kind":"nextRun"})==("applied",18)
            assert advanced(79,17,None,{"kind":"nextRun"})==("replayed",18)
            assert advanced(85,17,None,{"kind":"nextRun"})==("conflict",18)
            rev,repeated=mixed_payload()
            assert rev==18 and repeated["subtasks"][0]==new
            assert all(not t["done"] for t in repeated["subtasks"][1:])
            assert repeated["checklistRuns"][0]["completedTasks"]==[{"id":"child","text":"Nested work"}]
            assert repeated["checklistRuns"][0]["revision"]==17
            assert repeated["notes"]=="keep" and repeated["extension"]==original["extension"]
            assert advanced(80,18,None,{"kind":"repeat","value":False})==("applied",19)
            rev,final=mixed_payload()
            assert rev==19 and "nextWeeklyRun" not in final and final["repeatChecklist"] is False
            assert final["checklistRuns"]==repeated["checklistRuns"]
            assert final["subtasks"]==repeated["subtasks"]
            assert db.execute("select * from public.wf_rev_read_mixed('unsupported')").fetchall()==[
                (UUID(FIRST),"unsupported",EPOCH,ITEM,card["name"],19,final),unchanged_second]
            assert db.execute("select revision from public.wf_rev_read_lifecycle('unsupported')").fetchone()==(19,)
            assert db.execute("select * from public.wf_rev_change_lifecycle('unsupported',%s,%s,19,%s::jsonb)",
                              (EPOCH,UUID(int=86),json.dumps({"kind":"close_board"}))).fetchone()==("blocked",19)
            assert retained()==mixed_before
            # Due weekly run: exact original scheduled identity, history
            # retained, next JST boundary advanced, no repeated rollover.
            assert db.execute("select * from public.wf_rev_read_scope('mixed-due')").fetchone()==(UUID(FIRST),"mixed-due",EPOCH,1,"mixed")
            due_inv=db.execute("select * from public.weekly_focus_inventory where board_id='mixed-due'").fetchall()
            due_meta=db.execute("select * from public.weekly_focus_entries where board_id='mixed-due' and item_key='__board'").fetchall()
            assert advanced(90,1,None,{"kind":"scheduledRun"},board="mixed-due")==("applied",2)
            assert advanced(90,1,None,{"kind":"scheduledRun"},board="mixed-due")==("replayed",2)
            assert advanced(91,1,None,{"kind":"scheduledRun"},board="mixed-due")==("conflict",2)
            rev,due=mixed_payload("mixed-due")
            assert rev==2 and due["checklistRuns"][:1]==due_history and len(due["checklistRuns"])==2
            assert due["checklistRuns"][1]["scheduledFor"]==1 and due["checklistRuns"][1]["completedTasks"]==[{"id":"leaf","text":"Read"}]
            assert due["nextWeeklyRun"]>due["checklistRuns"][1]["closedAt"]
            assert due["subtasks"][0]["done"] is False
            assert db.execute("select * from public.weekly_focus_inventory where board_id='mixed-due'").fetchall()==due_inv
            assert db.execute("select * from public.weekly_focus_entries where board_id='mixed-due' and item_key='__board'").fetchall()==due_meta
            print("PASS A2C mixed advanced: nested completion guard, archive/restore, cycle refusal, recurring run history, due weekly replay, unchanged sibling and ancillary rows")
            # Renames advance the same board revision, but retain all identities,
            # membership, links, rank/order and unrelated fields.
            def ancillary(board="unsupported"):
                return db.execute("select * from public.wf_rev_read_ancillary(%s)",(board,)).fetchone()
            def rename_meta(n,base,change,board="unsupported",epoch=EPOCH):
                return db.execute("select * from public.wf_rev_change_ancillary(%s,%s,%s,%s,%s::jsonb)",
                                  (board,epoch,UUID(int=n),base,json.dumps(change))).fetchone()
            before_names={"goals":[{"id":"go_first","name":"Original goal"},{"id":"go_second","name":"Other goal"}],
                          "groups":[{"id":"g","name":"Original group"},{"id":"g2","name":"Other group"},{"id":"g3","name":"Archived group"}],
                          "liveGroups":["g","g2"],"archiveReady":["g"],"restoreReady":["g3"],"recordState":initial_record_state,"recordCreate":{"chat":False,"vault":False},"specialState":initial_special,
                          "leads":{"go_first":ITEM},"goalDetails":[
                            {"id":"go_first","links":[{"id":"keep-link","url":"https://example.invalid/goal","title":"https://example.invalid/goal","kind":"web","off":False,"linked":False}]},
                            {"id":"go_second","links":[]}],"assignments":[
                            {"item":ITEM,"goals":[],"groups":["g","g2"],"leadGoals":["go_first"]},
                            {"item":OTHER,"goals":[],"groups":["g2","g3"],"leadGoals":[]}]}
            assert ancillary()==(UUID(FIRST),"unsupported",EPOCH,19,before_names)
            assert ancillary(BOARD) is None and ancillary("unknown") is None
            goal_rename={"kind":"rename_goal","id":"go_first","name":"Renamed goal"}
            group_rename={"kind":"rename_group","id":"g","name":"Renamed group"}
            denied(db,"update public.weekly_focus_groups set name='Direct' where board_id='unsupported'")
            denied(db,"delete from public.weekly_focus_group_apps where board_id='unsupported'")
            denied(db,"select * from wf_revision_private.read_ancillary('unsupported')")
            assert rename_meta(93,19,{**goal_rename,"name":"Other goal"})==("blocked",19)
            assert rename_meta(94,19,{**group_rename,"name":"Other group"})==("blocked",19)
            assert rename_meta(95,19,{**goal_rename,"id":"missing"})==("blocked",19)
            assert rename_meta(96,19,{**group_rename,"focus":False})==("refused",None)
            assert rename_meta(97,19,goal_rename,epoch=UUID(int=999))==("refused",None)
            assert rename_meta(98,1,goal_rename,board=BOARD)==("blocked",1)
            old_records=db.execute("select * from public.weekly_focus_entries where board_id='unsupported' and item_key<>'__board' order by item_key").fetchall()
            old_inventory=db.execute("select * from public.weekly_focus_inventory where board_id='unsupported'").fetchall()
            old_members=db.execute("select * from public.weekly_focus_group_apps where board_id='unsupported' order by item_key,group_id").fetchall()
            old_groups=db.execute("select to_jsonb(g) from public.weekly_focus_groups g where board_id='unsupported' order by id").fetchall()
            assert rename_meta(110,19,goal_rename)==("applied",20)
            assert rename_meta(110,19,goal_rename)==("replayed",20)
            assert rename_meta(110,19,{**goal_rename,"name":"Reused ID"})==("id-reused",20)
            assert rename_meta(111,19,group_rename)==("conflict",20)
            assert rename_meta(112,20,group_rename)==("applied",21)
            assert rename_meta(112,20,group_rename)==("replayed",21)
            expected_meta=json.loads(json.dumps(original_meta))
            expected_meta["meta"]["goals"][0]["name"]="Renamed goal"
            assert db.execute("select payload,revision from public.weekly_focus_entries where board_id='unsupported' and item_key='__board'").fetchone()==(expected_meta,2)
            after_groups=db.execute("select to_jsonb(g) from public.weekly_focus_groups g where board_id='unsupported' order by id").fetchall()
            assert after_groups[1:]==old_groups[1:]
            assert {k:v for k,v in after_groups[0][0].items() if k not in ("name","updated_at")}=={k:v for k,v in old_groups[0][0].items() if k not in ("name","updated_at")}
            assert after_groups[0][0]["name"]=="Renamed group"
            assert db.execute("select * from public.weekly_focus_entries where board_id='unsupported' and item_key<>'__board' order by item_key").fetchall()==old_records
            assert db.execute("select * from public.weekly_focus_inventory where board_id='unsupported'").fetchall()==old_inventory
            assert db.execute("select * from public.weekly_focus_group_apps where board_id='unsupported' order by item_key,group_id").fetchall()==old_members
            assert ancillary()==(UUID(FIRST),"unsupported",EPOCH,21,{**before_names,"goals":[{"id":"go_first","name":"Renamed goal"},before_names["goals"][1]],
                "groups":[{"id":"g","name":"Renamed group"},*before_names["groups"][1:]]})
            assert rename_meta(113,21,goal_rename)==("blocked",21)
            assert db.execute("select * from public.wf_rev_change_lifecycle('unsupported',%s,%s,21,%s::jsonb)",
                              (EPOCH,UUID(int=114),json.dumps({"kind":"close_board"}))).fetchone()==("blocked",21)
            print("PASS A2C mixed goal/group rename: exact CAS, replay, no raw writes, links, fields, order, members and other entries retained")
            # New definitions append, never replace old records. Membership
            # edits affect only one exact mapped project. Removing a lead or
            # last live group with archived memberships must be held.
            goal_id="go_00000000-0000-4000-8000-000000000123"
            group_id="g_00000000-0000-4000-8000-000000000124"
            create_goal={"kind":"create_goal","id":goal_id,"name":"New goal"}
            create_group={"kind":"create_group","id":group_id,"name":"New group"}
            assert rename_meta(120,21,{**create_goal,"name":"Other goal"})==("blocked",21)
            assert rename_meta(121,21,create_goal)==("applied",22)
            assert rename_meta(121,21,create_goal)==("replayed",22)
            assert rename_meta(122,22,create_group)==("applied",23)
            assert rename_meta(122,22,create_group)==("replayed",23)
            expected_meta["meta"]["goals"].append({"id":goal_id,"name":"New goal","ord":6})
            assert db.execute("select payload,revision from public.weekly_focus_entries where board_id='unsupported' and item_key='__board'").fetchone()==(expected_meta,3)
            assert db.execute("select name,ord,note,hue,focus,archived_at from public.weekly_focus_groups where board_id='unsupported' and id=%s",(group_id,)).fetchone()==("New group",8,None,None,False,None)
            assign_goal={"kind":"set_goal","id":goal_id,"item":OTHER,"on":True}
            assign_group={"kind":"set_group","id":group_id,"item":OTHER,"on":True}
            assert rename_meta(123,23,assign_goal)==("applied",24)
            assert db.execute("select payload from public.weekly_focus_entries where board_id='unsupported' and item_key=%s",(OTHER,)).fetchone()==({**original,"goals":[goal_id]},)
            assert rename_meta(124,24,{**assign_goal,"on":False})==("applied",25)
            assert rename_meta(124,24,{**assign_goal,"on":False})==("replayed",25)
            assert db.execute("select payload from public.weekly_focus_entries where board_id='unsupported' and item_key=%s",(OTHER,)).fetchone()==({**original,"goals":[]},)
            assert rename_meta(125,25,assign_group)==("applied",26)
            member_before=db.execute("select to_jsonb(m) from public.weekly_focus_group_apps m where board_id='unsupported' and item_key=%s and group_id=%s",(OTHER,group_id)).fetchone()[0]
            assert rename_meta(126,26,{**assign_group,"on":False})==("applied",27)
            assert rename_meta(126,26,{**assign_group,"on":False})==("replayed",27)
            lead={"kind":"set_goal","id":"go_first","item":ITEM,"on":True}
            assert rename_meta(127,27,lead)==("applied",28)
            for n,bad in enumerate((
                {**lead,"on":False},
                {"kind":"set_group","id":"g2","item":OTHER,"on":False},
                {"kind":"set_group","id":"g3","item":OTHER,"on":False},
                {**assign_group,"item":"app:missing"},
                {**assign_goal,"id":"missing"}
            ),130):
                assert rename_meta(n,28,bad)==("blocked",28),bad
            assert rename_meta(135,28,{**assign_group,"item":"app:cost-requests"})==("refused",None)
            assert rename_meta(136,28,{"kind":"delete_group","id":group_id})==("refused",None)
            assert rename_meta(137,27,assign_group)==("conflict",28)
            assert db.execute("select * from public.weekly_focus_group_apps where board_id='unsupported' order by item_key,group_id").fetchall()==old_members
            assert db.execute("select * from public.weekly_focus_inventory where board_id='unsupported'").fetchall()==old_inventory
            assert db.execute("select payload from public.weekly_focus_entries where board_id='unsupported' and item_key='__board'").fetchone()==(expected_meta,)
            rev,entry=db.execute("select revision,payload from public.wf_rev_read_entry('unsupported',%s)",(ITEM,)).fetchone()
            assert rev==20 and entry=={**final,"goals":["go_first"]}
            assert ancillary()[3]==28
            current_assignments=ancillary()[4]["assignments"]
            assert current_assignments==[
                {"item":ITEM,"goals":["go_first"],"groups":["g","g2"],"leadGoals":["go_first"]},
                {"item":OTHER,"goals":[],"groups":["g2","g3"],"leadGoals":[]}]
            assert db.execute("select * from public.wf_rev_change_lifecycle('unsupported',%s,%s,28,%s::jsonb)",
                              (EPOCH,UUID(int=138),json.dumps({"kind":"close_board"}))).fetchone()==("blocked",28)
            denied(db,"insert into public.weekly_focus_group_apps(user_id,board_id,item_key,group_id) values(%s,'unsupported',%s,%s)",(FIRST,ITEM,group_id))
            denied(db,"delete from public.weekly_focus_groups where board_id='unsupported'")
            print("PASS A2C append-only goal/group creation and typed associations: stable identities, lead/visibility holds, receipt replay and unchanged original group membership")
            # Reversible metadata commands must retain the goal, membership,
            # linked records and all unrelated fields in the original rows.
            records_before_details=db.execute("select * from public.weekly_focus_entries where board_id='unsupported' and item_key<>'__board' order by item_key").fetchall()
            assert ancillary()[4]["leads"]=={"go_first":ITEM}
            assert ancillary()[4]["archiveReady"]==["g",group_id]
            assert ancillary()[4]["restoreReady"]==["g3"]
            assert rename_meta(140,28,{"kind":"set_lead","id":"go_first","item":OTHER})==("blocked",28)
            clear_lead={"kind":"set_lead","id":"go_first","item":None}
            assert rename_meta(141,28,clear_lead)==("applied",29)
            assert rename_meta(141,28,clear_lead)==("replayed",29)
            assert ancillary()[4]["leads"]=={}
            assert rename_meta(142,29,{"kind":"set_lead","id":"go_first","item":ITEM})==("applied",30)
            assert ancillary()[4]["leads"]=={"go_first":ITEM}
            link_id="gl_00000000-0000-4000-8000-000000000143"
            add_link={"kind":"add_goal_link","id":"go_first","link":link_id,"name":"Reference","url":"https://example.invalid/new"}
            for n,url in enumerate(("javascript:alert(1)","https://user@example.invalid","https://example.invalid/a b"),150):
                assert rename_meta(n,30,{**add_link,"url":url})==("refused",None)
            assert rename_meta(153,30,{**add_link,"url":"https://example.invalid/goal"})==("blocked",30)
            assert rename_meta(143,30,add_link)==("applied",31)
            assert rename_meta(143,30,add_link)==("replayed",31)
            off={"kind":"set_link_off","id":"go_first","link":link_id,"off":True}
            assert rename_meta(144,31,off)==("applied",32)
            assert rename_meta(145,32,{**off,"off":False})==("applied",33)
            expected_meta["meta"]["goals"][0]["links"].append({"id":link_id,"kind":"web","t":"Reference","url":"https://example.invalid/new","off":False})
            assert db.execute("select payload from public.weekly_focus_entries where board_id='unsupported' and item_key='__board'").fetchone()==(expected_meta,)
            detail=ancillary()[4]["goalDetails"][0]
            assert detail["links"][0]==before_names["goalDetails"][0]["links"][0]
            assert detail["links"][1]=={"id":link_id,"url":add_link["url"],"title":"Reference","kind":"web","off":False,"linked":False}
            archive={"kind":"set_group_archived","id":"g","on":True}
            assert rename_meta(154,33,{**archive,"id":"g2"})==("blocked",33)
            assert rename_meta(146,33,archive)==("applied",34)
            assert rename_meta(146,33,archive)==("replayed",34)
            assert "g" not in ancillary()[4]["liveGroups"]
            assert "g" in ancillary()[4]["restoreReady"]
            assert rename_meta(147,34,{**archive,"on":False})==("applied",35)
            assert ancillary()[4]["liveGroups"]==["g","g2",group_id]
            assert db.execute("select * from public.weekly_focus_group_apps where board_id='unsupported' order by item_key,group_id").fetchall()==old_members
            assert db.execute("select * from public.weekly_focus_inventory where board_id='unsupported'").fetchall()==old_inventory
            assert db.execute("select * from public.weekly_focus_entries where board_id='unsupported' and item_key<>'__board' order by item_key").fetchall()==records_before_details
            restored_group=db.execute("select to_jsonb(g) from public.weekly_focus_groups g where board_id='unsupported' and id='g'").fetchone()[0]
            assert {k:v for k,v in restored_group.items() if k!="updated_at"}=={k:v for k,v in after_groups[0][0].items() if k!="updated_at"}
            print("PASS A2C goal links, lead clear/set and reversible archive: exact scope, no visibility loss, history and memberships retained")
            # Existing separated Vault/Chats records only. Labels are a
            # distinct on-demand endpoint; no contents in the queue projection.
            assert ancillary()[4]["recordState"]==initial_record_state
            assert "SYNTHETIC_VAULT_PRIVATE" not in json.dumps(ancillary()[4])
            assert "Vault recovery" not in json.dumps(ancillary()[4])
            assert "private-chat" not in json.dumps(ancillary()[4])
            def labels():
                return db.execute("select * from public.wf_rev_read_record_labels('unsupported')").fetchone()
            assert labels()==(UUID(FIRST),"unsupported",EPOCH,35,[
                {"id":"__c:restore","label":"Chat recovery"},
                {"id":"__c:star","label":"Chat favourite"},
                {"id":"__v:restore","label":"Vault recovery"}])
            assert db.execute("select * from public.wf_rev_read_record_labels('legacy')").fetchall()==[]
            denied(db,"select * from wf_revision_private.read_record_labels('unsupported')")
            denied(db,"update public.weekly_focus_entries set payload='{}' where board_id='unsupported' and item_key='__v:restore'")
            restore={"kind":"restore_record","id":"__v:restore"}
            assert rename_meta(155,35,{**restore,"id":"__v:inline"})==("blocked",35)
            assert rename_meta(156,35,{**restore,"id":"__v:one"})==("blocked",35)
            assert rename_meta(157,35,{**restore,"id":"__c:star"})==("blocked",35)
            assert rename_meta(158,35,{"kind":"set_chat_star","id":"__v:restore","on":True})==("refused",None)
            assert rename_meta(159,35,{**restore,"payload":{}})==("refused",None)
            assert rename_meta(160,35,restore)==("applied",36)
            assert rename_meta(160,35,restore)==("replayed",36)
            assert rename_meta(161,35,{"kind":"restore_record","id":"__c:restore"})==("conflict",36)
            assert rename_meta(162,36,{"kind":"restore_record","id":"__c:restore"})==("applied",37)
            star={"kind":"set_chat_star","id":"__c:star","on":True}
            assert rename_meta(163,37,star)==("applied",38)
            assert rename_meta(163,37,star)==("replayed",38)
            assert rename_meta(164,38,{**star,"on":False})==("applied",39)
            def saved_record(key):
                return db.execute("select revision,payload from public.weekly_focus_entries where board_id='unsupported' and item_key=%s",(key,)).fetchone()
            for key,original_record,revision in (("__v:restore",vault_trash,2),("__c:restore",chat_trash,2)):
                rev,payload=saved_record(key)
                assert rev==revision and payload["u"]>original_record["u"]
                assert {k:v for k,v in payload.items() if k!="u"}=={k:v for k,v in original_record.items() if k not in ("u","del")}
            rev,payload=saved_record("__c:star")
            assert rev==3 and payload["u"]>chat_star["u"] and {k:v for k,v in payload.items() if k!="u"}=={k:v for k,v in chat_star.items() if k!="u"}
            assert saved_record("__v:inline")== (1,{"r":inline_vault,"u":17,"del":True})
            assert db.execute("select payload from public.weekly_focus_entries where board_id='unsupported' and item_key='__board'").fetchone()==(expected_meta,)
            assert db.execute("select * from public.weekly_focus_inventory where board_id='unsupported'").fetchall()==old_inventory
            assert db.execute("select * from public.weekly_focus_group_apps where board_id='unsupported' order by item_key,group_id").fetchall()==old_members
            final_record_state={"records":[{"id":"__c:restore","revision":2,"trashed":False,"starred":False},
                {"id":"__c:star","revision":3,"trashed":False,"starred":False},
                {"id":"__v:restore","revision":2,"trashed":False,"starred":None}],"held":3}
            assert ancillary()[3]==39 and ancillary()[4]["recordState"]==final_record_state
            assert labels()[3]==39
            print("PASS A2C Vault/Chats: retained tombstone recovery, exact star changes, no content projection, inline duplicate and malformed row holds")
            # Timeline and Inbox preserve the original documents. A transfer
            # removes one source and appends one destination in the same SQL
            # transaction, with its original identity/content in the receipt.
            assert ancillary()[4]["specialState"]==initial_special
            assert "SYNTHETIC_TIMELINE_TEXT" not in json.dumps(ancillary()[4])
            assert "SYNTHETIC_INBOX_TEXT" not in json.dumps(ancillary()[4])
            def special_details(board="unsupported"):
                return db.execute("select * from public.wf_rev_read_special_details(%s)",(board,)).fetchone()
            assert special_details()==(UUID(FIRST),"unsupported",EPOCH,39,{
                "timeline":[{"id":"note-old","text":timeline_note["t"],"ts":timeline_note["ts"],"loc":"Home","done":False}],
                "inbox":[{"id":"inbox-old","text":inbox_note["t"],"day":"","loc":""},
                         {"id":"inbox-sibling","text":inbox_sibling["t"],"day":"","loc":""}]})
            assert special_details("legacy") is None
            assert special_details("mixed-due")[4]=={"timeline":[],"inbox":[]}
            denied(db,"select * from wf_revision_private.read_special_details('unsupported')")
            denied(db,"update public.weekly_focus_entries set payload='{}' where board_id='unsupported' and item_key='__timeline'")
            blocked_move={"kind":"move_inbox_to_timeline","id":"inbox-old"}
            assert rename_meta(170,2,blocked_move,board="mixed-due")==("blocked",2)
            assert rename_meta(171,39,{"kind":"set_inbox_day","id":"inbox-old","day":"2026-02-30"})==("refused",None)
            assert rename_meta(172,39,{"kind":"set_inbox_loc","id":"inbox-old","loc":"Place","items":[]})==("refused",None)
            assert rename_meta(173,39,{"kind":"set_timeline_done","id":"missing","on":True})==("blocked",39)
            before_special=db.execute("select * from public.weekly_focus_entries where board_id='unsupported' and item_key not in ('__timeline','__inbox') order by item_key").fetchall()
            tl_id="00000000-0000-4000-8000-000000000174"
            ib_id="00000000-0000-4000-8000-000000000175"
            add_note={"kind":"append_timeline","id":tl_id,"text":"New timeline note"}
            add_inbox={"kind":"append_inbox","id":ib_id,"text":"New inbox item"}
            assert rename_meta(174,39,add_note)==("applied",40)
            assert rename_meta(174,39,add_note)==("replayed",40)
            assert rename_meta(175,40,add_inbox)==("applied",41)
            assert rename_meta(176,41,{"kind":"set_timeline_done","id":"note-old","on":True})==("applied",42)
            assert rename_meta(177,42,{"kind":"set_timeline_done","id":"note-old","on":False})==("applied",43)
            assert rename_meta(178,43,{"kind":"set_inbox_day","id":"inbox-old","day":"2026-12-09"})==("applied",44)
            assert rename_meta(179,44,{"kind":"set_inbox_loc","id":"inbox-old","loc":"Office"})==("applied",45)
            assert rename_meta(180,44,blocked_move)==("conflict",45)
            move={"kind":"move_inbox_to_timeline","id":"inbox-old"}
            assert rename_meta(181,45,move)==("applied",46)
            assert rename_meta(181,45,move)==("replayed",46)
            assert rename_meta(182,46,move)==("blocked",46)
            tl_rev,tl=saved_record("__timeline")
            ib_rev,ib=saved_record("__inbox")
            moved_id=str(UUID(int=181))
            assert tl_rev==5 and ib_rev==5
            assert tl["notes"][0]==timeline_note
            assert tl["notes"][1]["id"]==tl_id and tl["notes"][1]["t"]==add_note["text"]
            assert tl["notes"][1]["done"] is False and tl["notes"][1]["loc"]==""
            assert tl["notes"][2]=={"id":moved_id,"t":inbox_note["t"],"ts":"2026-12-09","done":False,"loc":"Office"}
            assert ib["items"]==[inbox_sibling,{"id":ib_id,"t":add_inbox["text"]}]
            assert tl["extension"]==initial_timeline["extension"] and ib["extension"]==initial_inbox["extension"]
            assert tl["u"]>initial_timeline["u"] and ib["u"]>initial_inbox["u"]
            assert ancillary()[4]["specialState"]=={
                "timeline":{"revision":5,"items":[{"id":"note-old","done":False},{"id":tl_id,"done":False},{"id":moved_id,"done":False}]},
                "inbox":{"revision":5,"items":[{"id":"inbox-sibling"},{"id":ib_id}]}}
            assert special_details()[3]==46
            assert db.execute("select * from public.weekly_focus_entries where board_id='unsupported' and item_key not in ('__timeline','__inbox') order by item_key").fetchall()==before_special
            print("PASS A2C Timeline/Inbox exact appends, status/day/place changes and atomic transfer: sibling rows and original source retained, replay idempotent")

            # Selected record editor: original text and URL only on demand,
            # no secret/extension/source fields in the projection.
            def editor(key,board="unsupported"):
                return db.execute("select * from public.wf_rev_read_record_editor(%s,%s)",(board,key)).fetchone()
            assert editor("__v:restore")== (UUID(FIRST),"unsupported",EPOCH,46,{"id":"__v:restore","revision":2,
                "fields":{"title":"Vault recovery","folder":"","note":"","body":"SYNTHETIC_VAULT_PRIVATE"}})
            assert editor("__c:star")[4]=={"id":"__c:star","revision":3,"fields":{"title":"Chat favourite","folder":"Keep","url":"https://example.invalid/private-star","tag":"","hue":""}}
            assert editor("__v:inline") is None and editor("__v:one") is None and editor("__v:restore","legacy") is None
            denied(db,"select * from wf_revision_private.read_record_editor('unsupported','__v:restore')")
            edit={"kind":"edit_record","id":"__v:restore","field":"body","value":"New prompt body"}
            assert rename_meta(184,46,{**edit,"field":"pw"})==("refused",None)
            assert rename_meta(185,46,{**edit,"field":"url","value":"https://example.invalid/not-applicable"})==("blocked",46)
            assert rename_meta(186,46,{**edit,"id":"__v:inline"})==("blocked",46)
            assert rename_meta(187,46,{**edit,"old":"do not admit"})==("refused",None)
            assert rename_meta(188,46,{**edit,"id":"__c:star","field":"url","value":"javascript:alert(1)"})==("refused",None)
            assert rename_meta(189,46,{**edit,"value":"SYNTHETIC_VAULT_PRIVATE"})==("blocked",46)
            vault_before=saved_record("__v:restore")[1]
            chat_before=saved_record("__c:star")[1]
            before_others=db.execute("select * from public.weekly_focus_entries where board_id='unsupported' and item_key not in ('__v:restore','__c:star') order by item_key").fetchall()
            assert rename_meta(190,46,edit)==("applied",47)
            assert rename_meta(190,46,edit)==("replayed",47)
            assert rename_meta(190,46,{**edit,"value":"different"})==("id-reused",47)
            assert rename_meta(191,46,{**edit,"field":"title","value":"Renamed vault"})==("conflict",47)
            assert rename_meta(192,47,{**edit,"field":"title","value":"Renamed vault"})==("applied",48)
            chat_edit={"kind":"edit_record","id":"__c:star","field":"url","value":"https://example.invalid/updated"}
            assert rename_meta(193,48,chat_edit)==("applied",49)
            assert rename_meta(194,49,{**chat_edit,"field":"folder","value":""})==("applied",50)
            assert rename_meta(195,50,{**edit,"field":"note","value":"New note"})==("applied",51)
            rev,vault_after=saved_record("__v:restore")
            expected_vault=json.loads(json.dumps(vault_before))
            expected_vault["u"]=vault_after["u"]
            expected_vault["r"].update(u=vault_after["u"])
            expected_vault["r"]["f"].update(t="Renamed vault",body="New prompt body",note="New note")
            assert rev==5 and vault_after==expected_vault and vault_after["u"]>vault_before["u"]
            rev,chat_after=saved_record("__c:star")
            expected_chat=json.loads(json.dumps(chat_before))
            expected_chat["u"]=chat_after["u"]
            expected_chat["r"].update(u=chat_after["u"],url=chat_edit["value"],fold=None)
            assert rev==5 and chat_after==expected_chat and chat_after["u"]>chat_before["r"]["u"]
            assert editor("__c:star")[4]["fields"]["folder"]==""
            assert editor("__v:restore")[4]["fields"]["body"]==edit["value"]
            assert "SYNTHETIC_HIDDEN_EXTENSION" not in json.dumps(editor("__v:restore")[4])
            assert "New prompt body" not in json.dumps(ancillary()[4])
            assert db.execute("select * from public.weekly_focus_entries where board_id='unsupported' and item_key not in ('__v:restore','__c:star') order by item_key").fetchall()==before_others
            print("PASS A2C selected Vault/Chats edits: field and clock fences, isolated projection, exact old values, no-op, replay, stale and identity holds")

            # Single-record soft deletion, exact tag/hue semantics and
            # independent row fence preservation. No purge or physical removal.
            tag={"kind":"edit_record","id":"__c:star","field":"tag","value":"ca"}
            hue={**tag,"field":"hue","value":"290"}
            trash={"kind":"trash_record","id":"__v:restore"}
            assert rename_meta(210,51,{**tag,"value":"other"})==("refused",None)
            assert rename_meta(211,51,{**hue,"value":"360"})==("refused",None)
            assert rename_meta(212,51,{**hue,"value":290})==("refused",None)
            assert rename_meta(213,51,{**tag,"id":"__v:restore"})==("refused",None)
            assert rename_meta(214,51,{**trash,"del":1})==("refused",None)
            assert rename_meta(215,51,{**trash,"kind":"purge_record"})==("refused",None)
            assert rename_meta(216,51,{**trash,"id":"__v:inline"})==("blocked",51)
            assert rename_meta(217,51,tag)==("applied",52)
            assert rename_meta(217,51,tag)==("replayed",52)
            assert rename_meta(218,51,hue)==("conflict",52)
            assert rename_meta(219,52,hue)==("applied",53)
            rev,decorated=saved_record("__c:star")
            expected=json.loads(json.dumps(chat_after))
            expected["u"]=decorated["u"]
            expected["r"].update(u=decorated["u"],tag="ca",hue=290)
            assert rev==7 and decorated==expected
            assert editor("__c:star")[4]["fields"]["tag"]=="ca" and editor("__c:star")[4]["fields"]["hue"]=="290"
            assert rename_meta(220,53,{**tag,"value":""})==("applied",54)
            assert rename_meta(221,54,{**hue,"value":""})==("applied",55)
            rev,cleared=saved_record("__c:star")
            expected=json.loads(json.dumps(chat_after))
            expected["u"]=cleared["u"]
            expected["r"].update(u=cleared["u"],tag=None)
            assert rev==9 and cleared==expected and "hue" not in cleared["r"]
            assert editor("__c:star")[4]["fields"]["tag"]=="" and editor("__c:star")[4]["fields"]["hue"]==""
            assert rename_meta(222,55,trash)==("applied",56)
            assert rename_meta(222,55,trash)==("replayed",56)
            assert rename_meta(223,56,trash)==("blocked",56)
            assert rename_meta(224,56,edit)==("blocked",56)
            assert editor("__v:restore") is None
            rev,tombstone=saved_record("__v:restore")
            assert rev==6 and tombstone["u"]>vault_after["u"] and tombstone["del"]==tombstone["u"]
            assert {k:v for k,v in tombstone.items() if k not in ("u","del")}=={k:v for k,v in vault_after.items() if k!="u"}
            assert next(x for x in ancillary()[4]["recordState"]["records"] if x["id"]=="__v:restore")["trashed"] is True
            assert rename_meta(225,56,{"kind":"restore_record","id":"__v:restore"})==("applied",57)
            rev,restored=saved_record("__v:restore")
            assert rev==7 and restored["u"]>tombstone["u"] and {k:v for k,v in restored.items() if k!="u"}=={k:v for k,v in vault_after.items() if k!="u"}
            assert rename_meta(226,57,{**trash,"id":"__c:star"})==("applied",58)
            rev,chat_trash_now=saved_record("__c:star")
            assert rev==10 and chat_trash_now["del"]==chat_trash_now["u"] and chat_trash_now["r"]==cleared["r"]
            assert rename_meta(227,58,{**tag,"value":"td"})==("blocked",58)
            assert rename_meta(228,58,{"kind":"restore_record","id":"__c:star"})==("applied",59)
            rev,chat_restored=saved_record("__c:star")
            assert rev==11 and chat_restored["u"]>chat_trash_now["u"] and {k:v for k,v in chat_restored.items() if k!="u"}=={k:v for k,v in cleared.items() if k!="u"}
            assert db.execute("select * from public.weekly_focus_entries where board_id='unsupported' and item_key not in ('__v:restore','__c:star') order by item_key").fetchall()==before_others
            denied(db,"delete from public.weekly_focus_entries where board_id='unsupported' and item_key='__c:star'")
            print("PASS A2C record management: exact tag/colour, reversible trash, no physical removal, replay and stale/foreign/held guards")

            # Real transactional creation: a separate mixed board with
            # verified order, existing private extensions and a reserved ID.
            assert ancillary("mixed-due")[3]==2 and ancillary("mixed-due")[4]["recordCreate"]=={"chat":True,"vault":True}
            assert ancillary()[4]["recordCreate"]=={"chat":False,"vault":False}
            chat_id="00000000-0000-4000-8000-000000000251"
            vault_ids=["00000000-0000-4000-8000-00000000025"+str(i) for i in range(2,6)]
            new_chat={"kind":"create_chat","id":"__c:"+chat_id,"title":"New discussion","folder":"","url":"https://example.invalid/new-chat"}
            new_link={"kind":"create_vault","id":"__v:"+vault_ids[0],"category":"link","title":"New link","folder":"References","url":"https://example.invalid/new-link","note":"Ordinary notes"}
            new_prompt={"kind":"create_vault","id":"__v:"+vault_ids[3],"category":"prompt","title":"New prompt","folder":"","tool":"Claude Code","body":"SYNTHETIC_NEW_PROMPT","note":""}
            def create(n,base,change,board="mixed-due"):
                return rename_meta(n,base,change,board=board)
            before_create=db.execute("select * from public.weekly_focus_entries where board_id='mixed-due' and item_key<>'__board' order by item_key").fetchall()
            assert create(230,2,{**new_chat,"url":"javascript:alert(1)"})==("refused",None)
            assert create(231,2,{**new_link,"category":"login"})==("refused",None)
            assert create(232,2,{**new_link,"src":{"app":"tapal"}})==("refused",None)
            assert create(233,2,{**new_chat,"id":"__c:"+reserved_order_id})==("blocked",2)
            assert create(234,59,new_chat,"unsupported")==("blocked",59)
            assert create(235,59,new_link,"unsupported")==("blocked",59)
            assert create(236,2,new_chat)==("applied",3)
            assert create(236,2,new_chat)==("replayed",3)
            assert create(236,2,{**new_chat,"title":"Changed"})==("id-reused",3)
            assert create(237,3,new_chat)==("blocked",3)
            assert create(238,2,new_link)==("conflict",3)
            assert create(239,3,new_link)==("applied",4)
            assert create(240,4,{**new_link,"id":"__v:"+vault_ids[1],"category":"implink"})==("applied",5)
            assert create(241,5,{**new_link,"id":"__v:"+vault_ids[2],"category":"vchat"})==("applied",6)
            assert create(242,6,new_prompt)==("applied",7)
            expected_board=json.loads(json.dumps(due_board))
            expected_board["meta"]["cord"].append(chat_id)
            expected_board["meta"]["vord"].extend(vault_ids)
            assert db.execute("select revision,payload from public.weekly_focus_entries where board_id='mixed-due' and item_key='__board'").fetchone()==(6,expected_board)
            new_keys=[new_chat["id"]]+["__v:"+v for v in vault_ids]
            assert db.execute("select * from public.weekly_focus_entries where board_id='mixed-due' and item_key<>'__board' and not (item_key=any(%s)) order by item_key",(new_keys,)).fetchall()==before_create
            for key in new_keys:
                rev,payload=db.execute("select revision,payload from public.weekly_focus_entries where board_id='mixed-due' and item_key=%s",(key,)).fetchone()
                assert rev==1 and payload["r"]["id"]==key[4:] and payload["r"]["u"]==payload["u"] and set(payload)=={"r","u"}
                assert payload["u"]>0 and "src" not in payload["r"]
                if key==new_chat["id"]:
                    assert payload["r"]=={"id":chat_id,"t":new_chat["title"],"url":new_chat["url"],"fold":None,"u":payload["u"]}
                elif key==new_prompt["id"]:
                    assert payload["r"]=={"id":vault_ids[3],"cat":"prompt","fold":None,"u":payload["u"],
                         "f":{"t":new_prompt["title"],"tool":"Claude Code","body":new_prompt["body"],"note":""}}
            projection=ancillary("mixed-due")
            assert projection[3]==7 and projection[4]["recordCreate"]=={"chat":True,"vault":True}
            assert len(projection[4]["recordState"]["records"])==7
            assert "SYNTHETIC_NEW_PROMPT" not in json.dumps(projection[4]) and "SYNTHETIC_RETAINED" not in json.dumps(projection[4])
            assert editor(new_prompt["id"],"mixed-due")[4]["fields"]["body"]==new_prompt["body"]
            with db.transaction(force_rollback=True):
                change=dict(kind="edit_record",id=new_prompt["id"],field="tool",value="Other")
                prompt_fields_before=editor(new_prompt["id"],"mixed-due")[4]["fields"]
                assert prompt_fields_before["tool"]=="Claude Code"
                assert create(51001,7,{**change,"value":"Unknown"})==("refused",None)
                assert create(51002,7,change)==("applied",8)
                assert create(51002,7,change)==("replayed",8)
                assert editor(new_prompt["id"],"mixed-due")[4]["fields"]=={**prompt_fields_before,"tool":"Other"}
                assert "tool" not in editor(new_link["id"],"mixed-due")[4]["fields"]
            denied(db,"insert into public.weekly_focus_entries(user_id,board_id,item_key,payload) values(%s,'mixed-due','__c:direct','{}')",(FIRST,))
            denied(db,"update public.weekly_focus_entries set payload='{}' where board_id='mixed-due' and item_key='__board'")
            assert db.execute("select * from public.weekly_focus_inventory where board_id='mixed-due'").fetchall()==due_inv
            print("PASS A2C new record creation: exact templates, reserved and duplicate ID guards, atomic append, original data and replay preserved")

            # Folder names and active order are scoped and loaded on demand.
            # Reserved order slots remain fixed, even across a live swap.
            def layout(board="mixed-due"):
                return db.execute("select * from public.wf_rev_read_record_layout(%s)",(board,)).fetchone()
            layout_before=layout()
            assert layout_before[:4]==(UUID(FIRST),"mixed-due",EPOCH,7)
            assert layout_before[4]["chat"]==["__c:old-chat",new_chat["id"]]
            assert layout_before[4]["vault"]==["__v:old-vault"]+["__v:"+v for v in vault_ids]
            assert {"id":"private existing folder","name":"Private existing folder","custom":True,"hue":"45","active":0,"trash":0,"managed":True} in layout_before[4]["folders"]
            assert "Private existing folder" not in json.dumps(projection[4])
            assert layout("unsupported")[4]=={"chat":None,"vault":None,"folders":None}
            assert layout("legacy") is None
            denied(db,"select * from wf_revision_private.read_record_layout('mixed-due')")
            before_layout_rows=db.execute("select * from public.weekly_focus_entries where board_id='mixed-due' and item_key<>'__board' order by item_key").fetchall()
            folder={"kind":"create_record_folder","id":"New custom folder"}
            hue={"kind":"set_record_folder_hue","id":"new custom folder","value":"255"}
            swap={"kind":"swap_records","id":new_chat["id"],"peer":"__c:old-chat"}
            assert create(260,7,{**folder,"id":"Unsorted"})==("refused",None)
            assert create(261,7,{**folder,"id":"@vault"})==("refused",None)
            assert create(262,7,{**folder,"id":"PRIVATE EXISTING FOLDER"})==("blocked",7)
            assert create(263,7,{**folder,"id":"Reserved folder"})==("blocked",7)
            assert create(264,7,{**folder,"id":"A"})==("blocked",7)
            assert create(265,7,folder,"unsupported")==("conflict",59)
            assert create(266,59,folder,"unsupported")==("blocked",59)
            assert create(267,7,{**hue,"value":"360"})==("refused",None)
            assert create(268,7,hue)==("blocked",7)
            assert create(269,7,{**swap,"peer":"__c:"+reserved_order_id})==("blocked",7)
            assert create(270,7,{**swap,"peer":"__v:old-vault"})==("refused",None)
            assert create(271,7,folder)==("applied",8)
            assert create(271,7,folder)==("replayed",8)
            assert create(272,7,hue)==("conflict",8)
            assert create(273,8,hue)==("applied",9)
            assert create(274,9,hue)==("blocked",9)
            assert create(275,9,{**hue,"value":""})==("applied",10)
            assert create(276,10,swap)==("applied",11)
            assert create(276,10,swap)==("replayed",11)
            assert create(277,11,{"kind":"swap_records","id":"__v:old-vault","peer":new_prompt["id"]})==("blocked",11)
            vault_swap={"kind":"swap_records","id":"__v:old-vault","peer":new_link["id"]}
            assert create(278,11,vault_swap)==("applied",12)
            expected_board["meta"]["cfolders"].append(folder["id"])
            expected_board["meta"]["cord"]=[chat_id,reserved_order_id,"old-chat"]
            expected_board["meta"]["vord"]=[vault_ids[0],"old-vault"]+vault_ids[1:]
            assert db.execute("select revision,payload from public.weekly_focus_entries where board_id='mixed-due' and item_key='__board'").fetchone()==(11,expected_board)
            assert db.execute("select * from public.weekly_focus_entries where board_id='mixed-due' and item_key<>'__board' order by item_key").fetchall()==before_layout_rows
            assert layout()[4]["chat"]==[new_chat["id"],"__c:old-chat"]
            assert layout()[4]["vault"]==[new_link["id"],"__v:old-vault"]+["__v:"+v for v in vault_ids[1:]]
            assert {"id":"new custom folder","name":"New custom folder","custom":True,"hue":"","active":0,"trash":0,"managed":True} in layout()[4]["folders"]
            assert "New custom folder" not in json.dumps(ancillary("mixed-due")[4])
            # A trashed record stays at its existing stored position.
            middle="__v:"+vault_ids[1]
            assert create(279,12,{"kind":"trash_record","id":middle})==("applied",13)
            assert create(280,13,{"kind":"swap_records","id":middle,"peer":new_prompt["id"]})==("blocked",13)
            assert create(281,13,{"kind":"swap_records","id":"__v:old-vault","peer":"__v:"+vault_ids[2]})==("applied",14)
            expected_board["meta"]["vord"]=[vault_ids[0],vault_ids[2],vault_ids[1],"old-vault",vault_ids[3]]
            assert db.execute("select payload from public.weekly_focus_entries where board_id='mixed-due' and item_key='__board'").fetchone()==(expected_board,)
            assert create(282,14,{"kind":"restore_record","id":middle})==("applied",15)
            assert layout()[4]["vault"]==["__v:"+v for v in expected_board["meta"]["vord"]]
            denied(db,"update public.weekly_focus_entries set payload=jsonb_set(payload,'{meta,cord}','[]') where board_id='mixed-due' and item_key='__board'")
            print("PASS A2C folder definitions and record order: exact append and hue, reserved/trash positions, adjacent swaps, receipts and privacy")

            # Structured address field edits use the selected original shape,
            # exact field paths and the existing receipt and revision fences.
            address_scope="mixed-address"
            assert db.execute("select * from public.wf_rev_read_scope(%s)",(address_scope,)).fetchone()==(UUID(FIRST),address_scope,EPOCH,1,"mixed")
            def address_detail(key):
                return editor(key,address_scope)
            def address_edit(n,base,key,field,value,**extra):
                return rename_meta(n,base,dict(kind="edit_record",id=key,field=field,value=value,**extra),board=address_scope)
            def address_saved(key):
                return db.execute("select revision,payload from public.weekly_focus_entries where board_id=%s and item_key=%s",(address_scope,key)).fetchone()
            jp_detail=address_detail("__v:jp")
            assert jp_detail[:4]==(UUID(FIRST),address_scope,EPOCH,1)
            assert jp_detail[4]["addressShape"]=="JP"
            assert jp_detail[4]["fields"]["addr_name"]=="SYNTHETIC_OLD_ONE_BOX"
            assert jp_detail[4]["fields"]["addr_postal_code"]=="100-0000"
            assert "addr_building" not in jp_detail[4]["fields"] and "addr_pin" not in jp_detail[4]["fields"]
            assert address_detail("__v:in")[4]["addressShape"]=="IN"
            assert address_detail("__v:legacy")[4]["addressShape"]=="_"
            assert address_detail("__v:unknown")[4]=={"id":"__v:unknown","revision":1,"addressShape":"held","fields":{"title":"Unverified fixture","folder":""}}
            assert address_detail("__v:trash") is None
            credential_detail=address_detail("__v:credential")[4]
            assert credential_detail=={"id":"__v:credential","revision":1,"fields":{"title":"Credential fixture","folder":""}}
            for private in ("SYNTHETIC_ADDRESS_SECRET","SYNTHETIC_OLD_REFERENCE","SYNTHETIC_SOURCE_BASE","SYNTHETIC_LOGIN_SECRET"):
                assert private not in json.dumps(jp_detail[4]) and private not in json.dumps(ancillary(address_scope)[4])
            assert "SYNTHETIC_ORIGINAL_SURNAME" not in json.dumps(ancillary(address_scope)[4])
            denied(db,"update public.weekly_focus_entries set payload='{}' where board_id='mixed-address' and item_key='__v:jp'")
            for op,key,field,value,want in (
                (4800,"__v:jp","addr_ctry","IN",("refused",None)),
                (4801,"__v:jp","addr_old","replace",("refused",None)),
                (4802,"__v:jp","addr_x","replace",("refused",None)),
                (4803,"__v:jp","addr_pin","123456",("blocked",1)),
                (4804,"__v:in","addr_postal_code","123-4567",("blocked",1)),
                (4805,"__v:jp","addr_building","replace malformed",("blocked",1)),
                (4806,"__v:credential","addr_postal_code","123-4567",("blocked",1)),
                (4807,"__v:unknown","addr_street","replace",("blocked",1)),
                (4808,"__v:trash","addr_postal_code","123-4567",("blocked",1)),
                (4809,"__v:jp","addr_postal_code","１２３４５６７",("refused",None)),
                (4810,"__v:jp","addr_postal_code","1234567",("refused",None)),
                (4811,"__v:jp","addr_last_kana","やまだ",("refused",None)),
                (4812,"__v:in","addr_pin","12345",("refused",None)),
                (4813,"__v:jp","addr_street","ＡＢＣ",("refused",None)),
                (4814,"__v:jp","addr_postal_code",1234567,("refused",None)),
                (4815,"__v:jp","addr_postal_code","100-0000",("blocked",1))):
                assert address_edit(op,1,key,field,value)==want,(op,key,field)
            assert address_edit(4816,1,"__v:jp","addr_postal_code","123-4567",old="not admitted")==("refused",None)
            assert address_edit(4820,1,"__v:jp","addr_postal_code","123-4567")==("applied",2)
            assert address_edit(4820,1,"__v:jp","addr_postal_code","123-4567")==("replayed",2)
            assert address_edit(4820,1,"__v:jp","addr_postal_code","123-4568")==("id-reused",2)
            assert address_edit(4821,1,"__v:jp","addr_last_kana","ヤマダ")==("conflict",2)
            assert address_edit(4822,2,"__v:jp","addr_last_kana","ヤマダ")==("applied",3)
            assert address_edit(4823,3,"__v:jp","addr_last","Revised surname")==("applied",4)
            assert address_edit(4824,4,"__v:in","addr_pin","123456")==("applied",5)
            assert address_edit(4825,5,"__v:in","addr_street","Revised street")==("applied",6)
            assert address_edit(4826,6,"__v:legacy","addr_a1","Revised legacy address\nLine 2")==("applied",7)
            assert address_edit(4827,7,"__v:jp","addr_ph","")==("applied",8)
            changes={"__v:jp":(5,{"postal_code":"123-4567","last_kana":"ヤマダ","last":"Revised surname","ph":""}),
                     "__v:in":(3,{"pin":"123456","street":"Revised street"}),
                     "__v:legacy":(2,{"a1":"Revised legacy address\nLine 2"})}
            for key,original_row in address_rows.items():
                rev,stored=address_saved(key)
                expected=json.loads(json.dumps(original_row))
                if key in changes:
                    wanted_rev,fields=changes[key]
                    assert rev==wanted_rev and stored["u"]>original_row["u"] and stored["r"]["u"]==stored["u"]
                    expected["u"]=stored["u"]
                    expected["r"]["u"]=stored["u"]
                    expected["r"]["f"].update(fields)
                else:
                    assert rev==1
                assert stored==expected,key
            assert address_saved("__board")== (1,address_board)
            assert address_detail("__v:jp")[4]["fields"]["addr_postal_code"]=="123-4567"
            assert address_detail("__v:jp")[4]["fields"]["addr_name"]=="SYNTHETIC_OLD_ONE_BOX"
            assert address_detail("__v:legacy")[4]["addressShape"]=="_"
            assert ancillary(address_scope)[3]==8
            assert "Revised surname" not in json.dumps(ancillary(address_scope)[4])
            assert "SYNTHETIC_ADDRESS_SECRET" not in json.dumps(address_detail("__v:jp")[4])
            print("PASS A2C structured addresses: shape-bound fields, normalized input, old references and source extensions retained, scoped projection and exact replay")

            # New structured addresses use the same exact atomic order
            # append, with no legacy name, imported source or secret data.
            new_jp_id="00000000-0000-4000-8000-000000004840"
            new_in_id="00000000-0000-4000-8000-000000004841"
            jp_new={"kind":"create_vault","id":"__v:"+new_jp_id,"category":"addr","title":"New Japan fixture",
                "folder":"References","country":"JP","address":{"last":"SYNTHETIC_NEW_SURNAME","first":"Fixture",
                "last_kana":"ヤマダ","first_kana":"","postal_code":"123-4567","prefecture":"東京都","city":"",
                "street":"Example street","building":"","romaji":"Example\nAddress","ph":"","note":""}}
            in_new={"kind":"create_vault","id":"__v:"+new_in_id,"category":"addr","title":"New India fixture",
                "folder":"","country":"IN","address":{"name":"Fixture","house":"SYNTHETIC_NEW_HOUSE","street":"",
                "city":"","district":"","state":"","pin":"123456","ph":"","note":""}}
            def create_address(n,base,change,board=address_scope):
                return rename_meta(n,base,change,board=board)
            before_new=db.execute("select * from public.weekly_focus_entries where board_id=%s and item_key<>'__board' order by item_key",(address_scope,)).fetchall()
            assert ancillary(address_scope)[4]["recordCreate"]=={"chat":True,"vault":True}
            missing={k:v for k,v in jp_new["address"].items() if k!="city"}
            for op,change in (
                (4842,{**jp_new,"country":"_"}),(4843,{**jp_new,"country":"IN"}),
                (4844,{**jp_new,"country":"US"}),(4845,{**jp_new,"address":missing}),
                (4846,{**jp_new,"address":{**jp_new["address"],"name":"Legacy name"}}),
                (4847,{**jp_new,"address":{**jp_new["address"],"pin":"123456"}}),
                (4848,{**jp_new,"address":{**jp_new["address"],"ctry":"JP"}}),
                (4849,{**jp_new,"address":{**jp_new["address"],"postal_code":"1234567"}}),
                (4850,{**jp_new,"address":{**jp_new["address"],"last_kana":"やまだ"}}),
                (4851,{**in_new,"address":{**in_new["address"],"pin":"１２３４５６"}}),
                (4852,{**in_new,"address":{**in_new["address"],"pin":"12345"}}),
                (4853,{**jp_new,"address":{**jp_new["address"],"x":[]}}),
                (4854,{**jp_new,"address":{**jp_new["address"],"old":{"a1":"old"}}}),
                (4855,{**jp_new,"src":{"app":"tapal"}}),(4856,{**jp_new,"title":"Ｆｉｘｔｕｒｅ"}),
                (4857,{**jp_new,"address":{**jp_new["address"],"last":123}}),
                (4858,{**jp_new,"note":"extra"})):
                assert create_address(op,8,change)==("refused",None),op
            assert create_address(4859,59,jp_new,"unsupported")==("blocked",59)
            assert create_address(4860,8,jp_new)==("applied",9)
            assert create_address(4860,8,jp_new)==("replayed",9)
            assert create_address(4860,8,{**jp_new,"title":"Changed"})==("id-reused",9)
            assert create_address(4861,9,jp_new)==("blocked",9)
            assert create_address(4862,8,in_new)==("conflict",9)
            assert create_address(4863,9,in_new)==("applied",10)
            board_after=json.loads(json.dumps(address_board))
            board_after["meta"]["vord"].extend([new_jp_id,new_in_id])
            assert address_saved("__board")==(3,board_after)
            assert db.execute("select * from public.weekly_focus_entries where board_id=%s and item_key<>'__board' and not (item_key=any(%s)) order by item_key",
                (address_scope,[jp_new["id"],in_new["id"]])).fetchall()==before_new
            for change in (jp_new,in_new):
                rev,stored=address_saved(change["id"])
                assert rev==1 and stored["u"]>0
                assert stored=={"r":{"id":change["id"][4:],"cat":"addr","f":{**change["address"],"ctry":change["country"],"t":change["title"]},
                    "fold":change["folder"] or None,"u":stored["u"]},"u":stored["u"]}
                selected=address_detail(change["id"])[4]
                assert selected["addressShape"]==change["country"] and selected["revision"]==1
                assert selected["fields"]=={"title":change["title"],"folder":change["folder"],
                    **{"addr_"+k:v for k,v in change["address"].items()}}
            projection=ancillary(address_scope)
            assert projection[3]==10
            assert len(projection[4]["recordState"]["records"])==len(address_rows)+2
            for private in ("SYNTHETIC_NEW_SURNAME","SYNTHETIC_NEW_HOUSE","New Japan fixture","New India fixture"):
                assert private not in json.dumps(projection[4])
            assert address_edit(4864,10,jp_new["id"],"addr_postal_code","987-6543")==("applied",11)
            assert address_detail(jp_new["id"])[4]["fields"]["addr_postal_code"]=="987-6543"
            assert address_saved("__board")==(3,board_after)
            print("PASS A2C structured address creation: exact original JP/IN templates, atomic append, replay and validation, existing private records preserved")

            # Value-free private receipts, one-time application and sealed
            # cancellation. Existing record values never enter the selected
            # private metadata response or the new receipt.
            def private_fields(key,board=address_scope):
                return db.execute("select * from public.wf_rev_read_private_fields(%s,%s)",(board,key)).fetchone()
            def private_change(n,base,key,slot,value,board=address_scope,epoch=EPOCH):
                return db.execute("select * from public.wf_rev_private_record(%s,%s,%s,%s,%s,%s,%s)",
                                  (board,epoch,UUID(int=n),base,key,slot,value)).fetchone()
            private_before=private_fields("__v:credential")
            assert private_before[:4]==(UUID(FIRST),address_scope,EPOCH,11)
            assert private_before[4]["id"]=="__v:credential"
            slots={r["slot"]:r for r in private_before[4]["slots"]}
            assert set(slots)=={"cred_user","cred_pw","cred_url","cred_note","custom:0:label","custom:0:value"}
            assert slots["cred_pw"]=={"slot":"cred_pw","label":None,"filled":True}
            assert slots["custom:0:value"]=={"slot":"custom:0:value","label":"Custom credential","filled":True}
            for value in ("SYNTHETIC_LOGIN_SECRET","SYNTHETIC_LOGIN_USER","SYNTHETIC_OLD_CUSTOM"):
                assert value not in json.dumps(private_before[4]) and value not in json.dumps(ancillary(address_scope)[4])
            key_slots={r["slot"] for r in private_fields("__v:key")[4]["slots"]}
            assert "cred_akey" in key_slots and "cred_val" not in key_slots
            bank_slots={r["slot"] for r in private_fields("__v:bank")[4]["slots"]}
            assert "cred_acc" in bank_slots and "cred_ifsc" not in bank_slots
            assert private_fields("__v:card")[4]["slots"]==[]
            assert private_fields("__v:trash") is None
            assert private_fields("__c:restore","unsupported") is None
            denied(db,"select * from wf_revision_private.private_record_slots('__v:credential','{}')")
            assert address_edit(4900,11,"__v:credential","cred_pw","SYNTHETIC_NEW_PASSWORD")==("refused",None)
            assert private_change(4901,11,"__v:card","cred_pw","SYNTHETIC")==("blocked",11)
            assert private_change(4902,11,"__v:key","cred_val","SYNTHETIC")==("blocked",11)
            assert private_change(4903,11,"__v:bank","cred_ifsc","SYNTHETIC")==("blocked",11)
            assert private_change(4904,11,"__v:credential","custom:1:value","SYNTHETIC")==("blocked",11)
            assert private_change(4905,11,"__v:credential","cred_cvv","SYNTHETIC")==("refused",None)
            assert private_change(4906,11,"__v:credential","cred_url","javascript:alert(1)")==("refused",None)
            assert private_change(4907,11,"__v:credential","cred_pw","SYNTHETIC_LOGIN_SECRET")==("blocked",11)
            assert private_change(4908,11,"__v:credential","cred_pw","SYNTHETIC_NEW_PASSWORD",epoch=UUID(int=999))==("refused",None)
            before_private_rows=db.execute("select * from public.weekly_focus_entries where board_id=%s and item_key not in ('__v:credential','__v:key','__v:bank') order by item_key",(address_scope,)).fetchall()
            assert private_change(4910,11,"__v:credential","cred_pw","SYNTHETIC_NEW_PASSWORD")==("applied",12)
            assert private_change(4910,11,"__v:credential","cred_pw","SYNTHETIC_DIFFERENT_PASSWORD")==("id-reused",12)
            assert private_change(4910,11,"__v:credential","cred_pw",None)==("replayed",12)
            assert private_change(4910,11,"__v:credential","cred_user",None)==("id-reused",12)
            assert private_change(4911,11,"__v:credential","cred_user","SYNTHETIC_STALE")==("conflict",12)
            # A value-free resolver seals an absent operation even if the
            # original request is delayed until after the resolution.
            assert private_change(4912,12,"__v:credential","cred_user",None)==("blocked",12)
            assert private_change(4912,12,"__v:credential","cred_user","SYNTHETIC_DELAYED")==("id-reused",12)
            assert private_change(4912,12,"__v:credential","cred_user",None)==("blocked",12)
            assert private_change(4913,12,"__v:credential","custom:0:value","SYNTHETIC_NEW_CUSTOM")==("applied",13)
            assert private_change(4914,13,"__v:credential","custom:0:label","Renamed custom")==("applied",14)
            assert private_change(4915,14,"__v:key","cred_akey","SYNTHETIC_NEW_KEY\nline two")==("applied",15)
            assert private_change(4916,15,"__v:bank","cred_acc","SYNTHETIC_NEW_ACCOUNT")==("applied",16)
            assert private_change(4917,16,"__v:credential","cred_pw","")==("applied",17)
            for key,expected_fields,rev in (
                ("__v:credential",{"pw":"","x":[{"l":"Renamed custom","v":"SYNTHETIC_NEW_CUSTOM","s":1,"extension":{"keep":True}}]},5),
                ("__v:key",{"akey":"SYNTHETIC_NEW_KEY\nline two"},2),
                ("__v:bank",{"acc":"SYNTHETIC_NEW_ACCOUNT"},2)):
                actual_rev,actual_row=address_saved(key)
                expected=json.loads(json.dumps(address_rows[key]))
                expected["r"]["f"].update(expected_fields)
                expected["u"]=actual_row["u"]
                expected["r"]["u"]=actual_row["u"]
                assert actual_rev==rev and actual_row==expected
            assert db.execute("select * from public.weekly_focus_entries where board_id=%s and item_key not in ('__v:credential','__v:key','__v:bank') order by item_key",(address_scope,)).fetchall()==before_private_rows
            assert private_fields("__v:credential")[4]["revision"]==5
            assert "SYNTHETIC_NEW_CUSTOM" not in json.dumps(private_fields("__v:credential")[4])
            print("PASS A2C private fields: one-time replacement, sealed cancellation, no value in projection or receipt, exact private/custom preservation")

            # Online-only private creation and custom-array management.
            login_new={"title":"New login fixture","folder":"","fields":{"user":"SYNTHETIC_CREATED_USER","pw":"SYNTHETIC_CREATED_PASSWORD","url":"https://example.invalid/login","note":""}}
            key_new={"title":"New key fixture","folder":"References","fields":{"kind":"API key","val":"SYNTHETIC_CREATED_KEY","acct":"","exp":"","note":""}}
            bank_new={"title":"New bank fixture","folder":"","fields":{"ctry":"JP","bank":"Example","bcode":"","branch":"","brcode":"","type":"","acc":"SYNTHETIC_CREATED_ACCOUNT","holder":"","note":""}}
            new_private=[("__v:00000000-0000-4000-8000-000000004940","create:login",login_new),
                         ("__v:00000000-0000-4000-8000-000000004941","create:keys",key_new),
                         ("__v:00000000-0000-4000-8000-000000004942","create:bank",bank_new)]
            login_id,login_slot,_=new_private[0]
            assert private_fields("__v:card")[4]["custom"]=={"add":False,"remove":[],"protect":[]}
            assert private_fields("__v:credential")[4]["custom"]=={"add":True,"remove":[0],"protect":[]}
            saved_before=db.execute("select * from public.weekly_focus_entries where board_id=%s and item_key<>'__board' order by item_key",(address_scope,)).fetchall()
            prior_board_rev,prior_board=address_saved("__board")
            def new_private_change(n,base,key,slot,value,board=address_scope):
                return private_change(n,base,key,slot,json.dumps(value) if value is not None else None,board=board)
            for op,slot,value in (
                (4943,"create:card",login_new),
                (4944,"create:login",{**login_new,"fields":{**login_new["fields"],"pw":1}}),
                (4945,"create:login",{**login_new,"fields":{**login_new["fields"],"x":[]}}),
                (4946,"create:login",{**login_new,"source":"not allowed"}),
                (4947,"create:keys",{**key_new,"fields":{**key_new["fields"],"kind":"API / integration (multi‑field)"}}),
                (4948,"create:bank",{**bank_new,"fields":{**bank_new["fields"],"ctry":"IN"}})):
                assert new_private_change(op,17,login_id,slot,value)==("refused",None),op
            assert new_private_change(4949,17,"__v:credential",login_slot,login_new)==("refused",None)
            for op,malformed in ((4971,"{bad"),(4972,"null"),(4973,"123"),(4974,'"scalar"'),(4975,"[]")):
                assert private_change(op,17,login_id,login_slot,malformed)==("refused",None)
                assert private_change(op+10,17,"__v:credential","custom:add",malformed)==("refused",None)
            assert new_private_change(4950,59,login_id,login_slot,login_new,"unsupported")==("blocked",59)
            assert new_private_change(4951,17,login_id,login_slot,None)==("blocked",17)
            assert new_private_change(4951,17,login_id,login_slot,login_new)==("id-reused",17)
            for i,(key,slot,value) in enumerate(new_private):
                assert new_private_change(4952+i,17+i,key,slot,value)==("applied",18+i)
                assert new_private_change(4952+i,17+i,key,slot,None)==("replayed",18+i)
                rev,stored=address_saved(key)
                assert rev==1 and stored=={"r":{"id":key[4:],"cat":slot[7:],"f":{**value["fields"],"t":value["title"]},
                    "fold":value["folder"] or None,"u":stored["u"]},"u":stored["u"]}
            assert new_private_change(4955,20,login_id,login_slot,login_new)==("blocked",20)
            assert db.execute("select * from public.weekly_focus_entries where board_id=%s and item_key<>'__board' and not (item_key=any(%s)) order by item_key",
                (address_scope,[x[0] for x in new_private])).fetchall()==saved_before
            expected_board=json.loads(json.dumps(prior_board))
            expected_board["meta"]["vord"].extend(x[0][4:] for x in new_private)
            assert address_saved("__board")== (prior_board_rev+3,expected_board)
            assert "SYNTHETIC_CREATED_PASSWORD" not in json.dumps(private_fields(login_id)[4])
            assert "SYNTHETIC_CREATED_PASSWORD" not in json.dumps(ancillary(address_scope)[4])
            old_rev,old_custom_record=address_saved("__v:credential")
            added={"l":"Extra fixture","v":"SYNTHETIC_ADDED_VALUE","s":0}
            assert private_change(4956,20,"__v:credential","custom:add",json.dumps({**added,"s":2}))==("refused",None)
            assert private_change(4957,20,"__v:card","custom:add",json.dumps(added))==("blocked",20)
            assert private_change(4958,20,"__v:credential","custom:0:protect","protect")==("blocked",20)
            assert private_change(4959,20,"__v:credential","custom:add",json.dumps(added))==("applied",21)
            assert private_change(4959,20,"__v:credential","custom:add",None)==("replayed",21)
            assert private_change(4960,20,"__v:credential","custom:1:remove","remove")==("conflict",21)
            assert private_fields("__v:credential")[4]["custom"]=={"add":True,"remove":[0,1],"protect":[1]}
            assert private_change(4961,21,"__v:credential","custom:1:protect","protect")==("applied",22)
            assert private_change(4962,22,"__v:credential","custom:1:unprotect","unprotect")==("refused",None)
            assert private_change(4963,22,"__v:credential","custom:1:remove","remove")==("applied",23)
            rev,restored_custom_record=address_saved("__v:credential")
            expected=json.loads(json.dumps(old_custom_record))
            expected["u"]=restored_custom_record["u"]
            expected["r"]["u"]=restored_custom_record["u"]
            assert rev==old_rev+3 and restored_custom_record==expected
            assert private_fields("__v:credential")[4]["custom"]=={"add":True,"remove":[0],"protect":[]}
            assert address_saved("__board")== (prior_board_rev+3,expected_board)
            assert "SYNTHETIC_ADDED_VALUE" not in json.dumps(private_fields("__v:credential")[4])
            # Verify the other original template variants with real
            # transactions, not only client-side form validation.
            multi_new={"title":"New integration fixture","folder":"","fields":{"kind":"API / integration (multi‑field)",
                "url":"https://example.invalid/integration","appid":"SYNTHETIC_APP","akey":"SYNTHETIC_CREATED_MULTI",
                "affid":"","acct":"","exp":"","note":""}}
            bank_in={"title":"New India bank fixture","folder":"","fields":{"ctry":"IN","holder":"Fixture","acc":"SYNTHETIC_CREATED_IN",
                "ifsc":"","branch":"","note":""}}
            for i,(slot,value) in enumerate((("create:keys",multi_new),("create:bank",bank_in))):
                key="__v:00000000-0000-4000-8000-00000000498"+str(i)
                assert new_private_change(4990+i,23+i,key,slot,value)==("applied",24+i)
                rev,stored=address_saved(key)
                assert rev==1 and stored["r"]["f"]=={**value["fields"],"t":value["title"]}
                expected_board["meta"]["vord"].append(key[4:])
            assert address_saved("__board")== (prior_board_rev+5,expected_board)
            print("PASS A2C private management: exact private templates, atomic order append, cancellation, custom append/protect/remove, original rows preserved")

            # Synthetic Tapal sources: identity namespace, atomic creation,
            # lost reply, stale revision, manual edits, Trash and source guards.
            base=ancillary(address_scope)[3]
            assert base==25
            tap_id="__v:00000000-0000-4000-8000-000000005000"
            tap_id2="__v:00000000-0000-4000-8000-000000005001"
            tap_id3="__v:00000000-0000-4000-8000-000000005002"
            source={"kind":"tapal_address","id":"synthetic-tapal-1","at":100,
                "base":{"ctry":"JP","t":"Tapal fixture","last":"Fixture","postal_code":"123-4567",
                        "street":"Original street","building":"Original building","ph":"000"}}
            create_tap={"kind":"import_tapal","id":tap_id,"source":source}
            def tap(n,b,c):
                return rename_meta(n,b,c,board=address_scope)
            def refs():
                return db.execute("select * from public.wf_rev_read_tapal_refs(%s)",(address_scope,)).fetchone()
            refs_before=refs()
            assert refs_before[:4]==(UUID(FIRST),address_scope,EPOCH,base)
            assert refs_before[4]["ready"]
            assert "SYNTHETIC_SOURCE_BASE" not in json.dumps(refs_before[4])
            assert any(x["ref"]["id"]=="synthetic-source" for x in refs_before[4]["refs"])
            for i,bad in enumerate((
                {**source,"id":"tapal_address:already-prefixed"},
                {**source,"kind":"unknown"},
                {**source,"at":-1},
                {**source,"base":{**source["base"],"x":[]}},
                {**source,"base":{**source["base"],"ctry":"IN"}},
                {**source,"base":{**source["base"],"postal_code":"1234567"}},
                {**source,"base":{**source["base"],"t":""}},
                {**source,"base":{**source["base"],"ph":""}},
                {**source,"base":{**source["base"],"pw":"not-address"}}
            )):
                assert tap(5100+i,base,{**create_tap,"source":bad})==("refused",None)
            assert tap(5110,base,{**create_tap,"source":{**source,"id":"synthetic-source"}})==("blocked",base)
            assert tap(5111,base,create_tap)==("applied",base+1)
            assert tap(5111,base,create_tap)==("replayed",base+1)
            assert tap(5111,base,{**create_tap,"id":tap_id2})==("id-reused",base+1)
            assert tap(5112,base,{**create_tap,"id":tap_id2})==("conflict",base+1)
            assert tap(5113,base+1,{**create_tap,"id":tap_id2})==("blocked",base+1)
            rev,copy1=address_saved(tap_id)
            assert rev==1 and copy1["r"]["f"]==source["base"]
            assert copy1["r"]["src"]["id"]==source["id"] and json.loads(copy1["r"]["src"]["base"])==source["base"]
            assert address_edit(5114,base+1,tap_id,"addr_street","Manual street")==("applied",base+2)
            changed_source={**source,"at":101,"base":{**source["base"],"t":"Tapal changed","street":"Source changed",
                "postal_code":"765-4321"}}
            del changed_source["base"]["building"]
            refresh={"kind":"refresh_tapal","id":tap_id,"source":changed_source}
            assert tap(5115,base+2,{**refresh,"source":{**changed_source,"at":99}})==("blocked",base+2)
            assert tap(5116,base+2,{**refresh,"source":{**changed_source,"id":"wrong-source"}})==("blocked",base+2)
            assert tap(5117,base+2,refresh)==("applied",base+3)
            assert tap(5117,base+2,refresh)==("replayed",base+3)
            rev,copy2=address_saved(tap_id)
            assert rev==3 and copy2["r"]["f"]=={**source["base"],"t":"Tapal changed","street":"Manual street","postal_code":"765-4321"}
            assert copy2["r"]["src"]["at"]==101 and json.loads(copy2["r"]["src"]["base"])==changed_source["base"]
            assert tap(5118,base+3,refresh)==("blocked",base+3)
            sender={"kind":"tapal_sender","id":source["id"],"at":100,"base":{"ctry":"IN","t":"Sender fixture","pin":"123456","house":"Fixture house"}}
            assert tap(5119,base+3,{"kind":"import_tapal","id":tap_id2,"source":sender})==("applied",base+4)
            assert tap(5120,base+4,{"kind":"trash_record","id":tap_id})==("applied",base+5)
            assert tap(5121,base+5,{**create_tap,"id":tap_id3})==("blocked",base+5)
            assert tap(5122,base+5,{**refresh,"source":{**changed_source,"at":102}})==("blocked",base+5)
            state=refs()[4]
            assert any(x["record"]==tap_id and x["trashed"] for x in state["refs"])
            assert "Manual street" not in json.dumps(state) and "Tapal changed" not in json.dumps(state)
            expected_board["meta"]["vord"].extend([tap_id[4:],tap_id2[4:]])
            assert address_saved("__board")== (prior_board_rev+7,expected_board)
            print("PASS A2C Tapal: exact source mapping, scoped refs, receipt replay, duplicate and Trash holds, non-destructive refresh")

            # Exact atomic folder lifecycle across Chats, Vault and retained Trash.
            # The existing board has reserved order positions and private extensions.
            def due_saved():
                return {k:(v,p) for k,v,p in db.execute("select item_key,revision,payload from public.weekly_focus_entries where board_id='mixed-due' order by item_key").fetchall()}
            folder_base=ancillary("mixed-due")[3]
            assert folder_base==15
            affected=["__c:old-chat","__v:old-vault",middle]
            for i,key in enumerate(affected):
                edit=dict(kind="edit_record",id=key,field="folder",value="PRIVATE EXISTING FOLDER" if i==1 else "Private existing folder")
                assert create(5200+i,folder_base+i,edit)==("applied",folder_base+i+1)
            assert create(5203,18,dict(kind="trash_record",id=middle))==("applied",19)
            old=due_saved()
            meta_before=old["__board"][1]["meta"]
            folders={x["id"]:x for x in layout()[4]["folders"]}
            assert folders["private existing folder"]==dict(id="private existing folder",name="Private existing folder",
                custom=True,hue="45",active=2,trash=1,managed=True)
            assert folders["a"]["managed"] is False and folders["unsorted"]["managed"] is False
            rename=dict(kind="rename_record_folder",id="private existing folder",name="Renamed shared folder",active=2,trash=1)
            remove=dict(kind="remove_record_folder",id="renamed shared folder",active=2,trash=1)
            for i,bad in enumerate((
                {**rename,"name":"Unsorted"},{**rename,"name":"PRIVATE EXISTING FOLDER"},{**rename,"name":"@vault"},
                {**rename,"name":"New:folder"},{**rename,"active":True},{**rename,"trash":-1},
                {**rename,"active":500},{**rename,"id":"Private existing folder"},{**rename,"replace":{}},
                {**remove,"name":"other"})):
                assert create(5210+i,19,bad)==("refused",None),bad
            for i,bad in enumerate((
                {**rename,"name":"A"},{**rename,"name":"New custom folder"},{**rename,"name":"Reserved folder"},
                {**rename,"active":1},{**rename,"id":"a","active":0,"trash":0},
                {**rename,"id":"missing","active":0,"trash":0})):
                assert create(5220+i,19,bad)==("blocked",19),bad
            assert due_saved()==old
            assert create(5230,18,rename)==("conflict",19)
            assert create(5231,19,rename)==("applied",20)
            assert create(5231,19,rename)==("replayed",20)
            assert create(5231,19,{**rename,"name":"Other name"})==("id-reused",20)
            renamed=due_saved()
            def same_members(before,after,dest,keys):
                assert set(before)==set(after)
                for k,(revision,payload) in before.items():
                    if k=="__board": continue
                    if k not in keys:
                        assert after[k]==(revision,payload),k
                        continue
                    new_revision,new_payload=after[k]
                    expected=json.loads(json.dumps(payload))
                    expected["r"]["fold"]=dest
                    expected["u"]=new_payload["u"]
                    assert new_revision==revision+1 and new_payload["u"]>payload["u"] and new_payload==expected,k
            same_members(old,renamed,"Renamed shared folder",affected)
            expected_meta=json.loads(json.dumps(meta_before))
            expected_meta["cfolders"][0]="Renamed shared folder"
            expected_meta["cfoldHue"]["renamed shared folder"]=expected_meta["cfoldHue"].pop("private existing folder")
            assert renamed["__board"]==(old["__board"][0]+1,{**old["__board"][1],"meta":expected_meta})
            assert layout()[4]["chat"]==[new_chat["id"],"__c:old-chat"]
            assert middle not in layout()[4]["vault"]
            assert "SYNTHETIC_RETAINED" not in json.dumps(layout()[4])
            assert "Renamed shared folder" not in json.dumps(ancillary("mixed-due")[4])
            assert create(5232,20,remove)==("applied",21)
            assert create(5232,20,remove)==("replayed",21)
            removed=due_saved()
            same_members(renamed,removed,None,affected)
            expected_meta["cfolders"].remove("Renamed shared folder")
            expected_meta["cfoldHue"].pop("renamed shared folder")
            assert removed["__board"]==(renamed["__board"][0]+1,{**renamed["__board"][1],"meta":expected_meta})
            assert removed[middle][1]["del"]==old[middle][1]["del"]
            assert create(5233,21,dict(kind="restore_record",id=middle))==("applied",22)
            assert due_saved()[middle][1]["r"]["fold"] is None
            # A record-only folder can become an explicit definition, and
            # an empty custom folder can be removed. No project-group rename.
            refs_folder=next(f for f in layout()[4]["folders"] if f["id"]=="references")
            assert refs_folder["custom"] is False and refs_folder["active"]==2 and refs_folder["trash"]==0
            derived=dict(kind="rename_record_folder",id="references",name="Derived renamed",active=2,trash=0)
            assert create(5234,22,derived)==("applied",23)
            assert next(f for f in layout()[4]["folders"] if f["id"]=="derived renamed")["custom"] is True
            assert create(5235,23,dict(kind="remove_record_folder",id="derived renamed",active=2,trash=0))==("applied",24)
            assert create(5236,24,dict(kind="remove_record_folder",id="new custom folder",active=0,trash=0))==("applied",25)
            # Credentials and source-tagged records keep all private/legacy
            # fields, without copying those fields into the new receipt.
            ab=ancillary(address_scope)[3]
            assert ab==30
            for i,key in enumerate(("__v:jp","__v:credential")):
                assert address_edit(5240+i,ab+i,key,"folder","Source records")==("applied",ab+i+1)
            source_records={k:address_saved(k) for k in ("__v:jp","__v:credential")}
            src_rename=dict(kind="rename_record_folder",id="source records",name="Source records renamed",active=2,trash=0)
            assert tap(5242,ab+2,src_rename)==("applied",ab+3)
            src_after={k:address_saved(k) for k in source_records}
            same_members(source_records,src_after,"Source records renamed",list(source_records))
            assert tap(5243,ab+3,dict(kind="remove_record_folder",id="source records renamed",active=2,trash=0))==("applied",ab+4)
            same_members(src_after,{k:address_saved(k) for k in source_records},None,list(source_records))
            print("PASS A2C shared folder lifecycle: atomic cross-record rename/remove, colour, source and Trash retention, exact receipts and no implicit merges")

            # Finish the existing ancillary fixture without changing its
            # earlier revision/receipt checkpoints.
            base=ancillary()[3]
            assert base==59
            before_tl=saved_record("__timeline")
            before_ib=saved_record("__inbox")
            before_board=saved_record("__board")
            other_rows=db.execute("select * from public.weekly_focus_entries where board_id='unsupported' and item_key not in ('__timeline','__inbox','__board') order by item_key").fetchall()
            paste_ids=[str(UUID(int=5300)),str(UUID(int=5301))]
            batch={"kind":"append_inbox_batch","id":paste_ids[0],"items":[
                {"id":paste_ids[0],"text":"SYNTHETIC pasted first"},{"id":paste_ids[1],"text":"SYNTHETIC pasted second"}]}
            invalid=[{**batch,"id":paste_ids[1]},{**batch,"items":[batch["items"][0]]},
                {**batch,"items":[batch["items"][0],batch["items"][0]]},
                {**batch,"items":[batch["items"][0],{"id":paste_ids[1],"text":""}]},
                {**batch,"items":[batch["items"][0],{"id":paste_ids[1],"text":"Second","day":"2026-12-08"}]},
                {"kind":"edit_timeline_text","id":"note-old","text":""},
                {"kind":"delete_timeline","id":"note-old","force":True},
                {"kind":"set_timeline_loc","id":"note-old","loc":"x"*121}]
            for i,bad in enumerate(invalid):
                assert rename_meta(5310+i,base,bad)==("refused",None),bad
            assert rename_meta(5318,base-1,batch)==("conflict",base)
            assert rename_meta(5319,base,batch,board="mixed-due")==("conflict",25)
            assert rename_meta(5320,base,batch)==("applied",base+1)
            assert rename_meta(5320,base,batch)==("replayed",base+1)
            assert rename_meta(5321,base+1,batch)==("blocked",base+1)
            rev,ib=saved_record("__inbox")
            assert rev==before_ib[0]+1 and ib["items"]==before_ib[1]["items"]+[{"id":x["id"],"t":x["text"]} for x in batch["items"]]
            assert ib["extension"]==before_ib[1]["extension"]
            assert rename_meta(5322,base+1,{"kind":"edit_timeline_text","id":"note-old","text":"Revised note"})==("applied",base+2)
            assert rename_meta(5323,base+2,{"kind":"set_timeline_loc","id":"note-old","loc":"Library"})==("applied",base+3)
            rev,tl=saved_record("__timeline")
            assert rev==before_tl[0]+2
            assert tl["notes"][0]=={**before_tl[1]["notes"][0],"t":"Revised note","loc":"Library"}
            assert tl["notes"][1:]==before_tl[1]["notes"][1:] and tl["extension"]==before_tl[1]["extension"]
            assert rename_meta(5324,base+3,{"kind":"edit_inbox_text","id":paste_ids[0],"text":"Edited pasted item"})==("applied",base+4)
            delete_note={"kind":"delete_timeline","id":"note-old"}
            assert rename_meta(5325,base+4,delete_note)==("applied",base+5)
            assert rename_meta(5325,base+4,delete_note)==("replayed",base+5)
            assert saved_record("__timeline")[1]["notes"]==before_tl[1]["notes"][1:]
            delete_item={"kind":"delete_inbox","id":paste_ids[0]}
            assert rename_meta(5326,base+5,delete_item)==("applied",base+6)
            assert rename_meta(5327,base+6,delete_item)==("blocked",base+6)
            assert saved_record("__inbox")[1]["items"]==before_ib[1]["items"]+[{"id":paste_ids[1],"t":"SYNTHETIC pasted second"}]
            assert "SYNTHETIC pasted second" not in json.dumps(ancillary()[4])
            assert saved_record("__board")==before_board
            old_links=before_board[1]["meta"]["goals"][0]["links"]
            edit_link={"kind":"edit_goal_link","id":"go_first","link":link_id,"name":"Revised reference","url":"https://example.invalid/revised"}
            assert rename_meta(5330,base+6,{**edit_link,"url":"javascript:alert(1)"})==("refused",None)
            assert rename_meta(5331,base+6,{**edit_link,"url":old_links[0]["url"]})==("blocked",base+6)
            if old_links[0].get("kind","web")!="web" or "cid" in old_links[0]:
                assert rename_meta(5332,base+6,{**edit_link,"link":old_links[0]["id"]})==("blocked",base+6)
            assert rename_meta(5333,base+6,edit_link)==("applied",base+7)
            assert rename_meta(5333,base+6,edit_link)==("replayed",base+7)
            changed_board=saved_record("__board")
            new_links=changed_board[1]["meta"]["goals"][0]["links"]
            assert new_links==[old_links[0],{**old_links[1],"t":"Revised reference","url":"https://example.invalid/revised"}]
            detach={"kind":"remove_goal_link","id":"go_first","link":old_links[0]["id"]}
            assert rename_meta(5334,base+7,detach)==("applied",base+8)
            assert rename_meta(5334,base+7,detach)==("replayed",base+8)
            expected=json.loads(json.dumps(before_board[1]))
            expected["meta"]["goals"][0]["links"]=[new_links[1]]
            assert saved_record("__board")==(before_board[0]+2,expected)
            assert db.execute("select * from public.weekly_focus_entries where board_id='unsupported' and item_key not in ('__timeline','__inbox','__board') order by item_key").fetchall()==other_rows
            print("PASS A2C ancillary: atomic Inbox paste, exact note edit/place/removal, goal edit and detach, replay and source preservation")

            # Board definitions, not separate streak or place state writers.
            def extras(board="unsupported"):
                return db.execute("select * from public.wf_rev_read_board_extras(%s)",(board,)).fetchone()
            base=ancillary()[3]
            assert base==67
            initial_extra=extras()
            assert initial_extra[:4]==(UUID(FIRST),"unsupported",EPOCH,base)
            assert initial_extra[4]["links"]==[{k:old_personal[k] for k in ("id","t","url")}]
            assert initial_extra[4]["routines"][0]["links"]==[{"label":"Original link","url":"https://example.invalid/routine"}]
            assert initial_extra[4]["places"][0]["coords"]==[12.5,34.5] and initial_extra[4]["places"][0]["ask"]=={"d":4,"t":"18:00"}
            assert "extension" not in json.dumps(initial_extra[4])
            assert "SYNTHETIC private link" not in json.dumps(ancillary()[4])
            assert extras("legacy") is None
            assert extras("mixed-due")[4]=={"links":[],"routines":[],"places":[]}
            denied(db,"select wf_revision_private.extra_rows('{}','links')")
            before_defs=saved_record("__board")
            before_states=db.execute("select * from public.weekly_focus_entries where board_id='unsupported' and item_key<>'__board' order by item_key").fetchall()
            def extra_change(n,base,kind,section,id,**kw):
                return rename_meta(n,base,dict(kind=kind,section=section,id=id,**kw))
            link_new_id=str(UUID(int=5400));routine_new_id=str(UUID(int=5401));place_new_id=str(UUID(int=5402));item_new_id=str(UUID(int=5403))
            link_new={"id":link_new_id,"t":"New link","url":"https://example.invalid/personal"}
            routine_new={"id":routine_new_id,"name":"New routine","cat":"","days":[0,6],"mode":"office","links":[]}
            place_new={"id":place_new_id,"name":"New place","items":[]}
            bad_cases=[
              dict(kind="edit_board_extra",section="places",id="place-old",field="coords",value=[91,0]),
              dict(kind="edit_board_extra",section="places",id="place-old",field="coords",value={"lat":1}),
              dict(kind="edit_board_extra",section="places",id="place-old",field="name",value="Other"),
              dict(kind="edit_board_extra",section="routines",id="routine-old",field="days",value=[1,1]),
              dict(kind="edit_board_extra",section="routines",id="routine-old",field="days",value=[7]),
              dict(kind="edit_board_extra",section="links",id="personal-old",field="url",value="javascript:alert(1)"),
              dict(kind="create_board_extra",section="routines",id=routine_new_id,value={**routine_new,"streak":0}),
              dict(kind="create_board_extra",section="places",id=place_new_id,value={**place_new,"items":[{"id":"new","t":"x"}]}),
              dict(kind="remove_board_link",section="places",id="place-old"),
              dict(kind="append_place_item",section="places",id="place-old",value={"id":item_new_id,"t":"x","done":True})]
            for i,bad in enumerate(bad_cases):
                assert rename_meta(5410+i,base,bad)==("refused",None),bad
            assert extra_change(5420,base,"edit_board_extra","places","place-old",field="ask",value=None)==("blocked",base)
            assert extra_change(5421,base,"create_board_extra","places",place_new_id,value={**place_new,"name":"ORIGINAL PLACE"})==("blocked",base)
            assert saved_record("__board")==before_defs
            assert extra_change(5422,base-1,"create_board_extra","links",link_new_id,value=link_new)==("conflict",base)
            commands=[
              ("create_board_extra","links",link_new_id,{"value":link_new}),
              ("edit_board_extra","links","personal-old",{"field":"t","value":"Revised PC link"}),
              ("edit_board_extra","links","personal-old",{"field":"url","value":"D:\\Synthetic\\New folder"}),
              ("remove_board_link","links",link_new_id,{}),
              ("create_board_extra","routines",routine_new_id,{"value":routine_new}),
              ("edit_board_extra","routines","routine-old",{"field":"name","value":"Revised routine"}),
              ("edit_board_extra","routines","routine-old",{"field":"days","value":[1,2,6]}),
              ("edit_board_extra","routines","routine-old",{"field":"cat","value":"Revised study"}),
              ("edit_board_extra","routines","routine-old",{"field":"mode","value":"office"}),
              ("append_routine_link","routines","routine-old",{"value":{"label":"Second","url":"https://example.invalid/second"}}),
              ("edit_routine_link","routines","routine-old",{"position":0,"value":{"label":"Revised","url":"https://example.invalid/revised-routine"}}),
              ("remove_routine_link","routines","routine-old",{"position":1}),
              ("create_board_extra","places",place_new_id,{"value":place_new}),
              ("edit_board_extra","places","place-old",{"field":"coords","value":[20.1,-30.2]}),
              ("edit_board_extra","places","place-old",{"field":"ask","value":{"d":5,"t":"20:00"}}),
              ("append_place_item","places","place-old",{"value":{"id":item_new_id,"t":"New checklist"}}),
              ("edit_place_item","places","place-old",{"value":{"id":"pi-old","t":"Revised checklist"}}),
              ("edit_board_extra","places",place_new_id,{"field":"coords","value":[10,20]}),
              ("edit_board_extra","places",place_new_id,{"field":"coords","value":None}),
              ("edit_board_extra","places",place_new_id,{"field":"ask","value":{"d":0,"t":"09:00"}}),
              ("edit_board_extra","places",place_new_id,{"field":"ask","value":None})]
            for i,(kind,section,id,kw) in enumerate(commands):
                assert extra_change(5430+i,base+i,kind,section,id,**kw)==("applied",base+i+1),(kind,section,id,kw)
            assert extra_change(5430,base,"create_board_extra","links",link_new_id,value=link_new)==("replayed",base+1)
            assert extra_change(5430,base,"create_board_extra","links",link_new_id,value={**link_new,"t":"Changed"})==("id-reused",base+len(commands))
            expected_defs=json.loads(json.dumps(before_defs[1]))
            expected_defs["meta"]["links"]=[{**old_personal,"t":"Revised PC link","url":"D:\\Synthetic\\New folder"}]
            expected_defs["meta"]["routines"]=[{**old_routine,"name":"Revised routine","days":[1,2,6],"cat":"Revised study","mode":"office",
                "links":[{**old_routine["links"][0],"label":"Revised","url":"https://example.invalid/revised-routine"}]},routine_new]
            expected_defs["meta"]["places"]=[{**old_place,"lat":20.1,"lng":-30.2,"ask":{**old_place["ask"],"d":5,"t":"20:00"},
                "items":[{**old_place["items"][0],"t":"Revised checklist"},{"id":item_new_id,"t":"New checklist"}]},place_new]
            assert saved_record("__board")==(before_defs[0]+len(commands),expected_defs)
            assert db.execute("select * from public.weekly_focus_entries where board_id='unsupported' and item_key<>'__board' order by item_key").fetchall()==before_states
            denied(db,"update public.weekly_focus_entries set payload='{}' where board_id='unsupported' and item_key='routine:routine-old'")
            assert "extension" not in json.dumps(extras()[4])
            print("PASS A2C personal links, routine and place definitions: exact typed transitions, original state/history references and scoped projection")

            # Both board and original state revisions are required.
            def activity(board="unsupported"):
                return db.execute("select * from public.wf_rev_read_board_activity(%s)",(board,)).fetchone()
            def act(n,board_base,kind,id,state_base,**kw):
                return rename_meta(n,board_base,dict(kind=kind,id=id,base=state_base,day=day,**kw))
            day=activity_today.isoformat()
            activity_before=activity()
            assert activity_before[:4]==(UUID(FIRST),"unsupported",EPOCH,88)
            assert activity_before[4]["day"]==day
            assert "extension" not in json.dumps(activity_before[4])
            assert "retired-item" not in json.dumps(activity_before[4])
            assert activity("legacy") is None
            assert not db.execute("select * from public.wf_rev_read_board_activity('state-orphan')").fetchall()
            denied(db,"select wf_revision_private.activity_state_ok('routine:r','{}','2026-12-08')")
            def read_act(section,id):
                return next(x for x in activity()[4][section] if x["id"]==id)
            assert read_act("routines","routine-old")["state"]["streak"]==4
            assert read_act("routines","routine-old")["state"]["canComplete"] is True
            assert read_act("places","place-old")["state"]["items"][0]["done"] is True
            assert read_act("routines",routine_new_id)["revision"]==0
            assert read_act("places",place_new_id)["revision"]==0
            routine_before=saved_record("routine:routine-old")
            place_before=saved_record("place:place-old")
            untouched_before=db.execute("""select * from public.weekly_focus_entries where board_id='unsupported'
              and item_key !~ '^(routine|place):' and item_key<>'__board' order by item_key""").fetchall()
            board_before=saved_record("__board")
            base=88
            bad={"kind":"set_routine_done","id":"routine-old","base":1,"day":day,"on":True}
            for i,c in enumerate(({**bad,"streak":100},{**bad,"day":"2026-02-30"},{**bad,"on":"true"},
                {**bad,"base":-1},{**bad,"base":1.5},{**bad,"kind":"set_place_check","item":123})):
                assert rename_meta(5500+i,base,c)==("refused",None),c
            assert rename_meta(5507,base-1,bad)==("conflict",base)
            assert rename_meta(5508,base,{**bad,"base":0})==("blocked",base)
            assert rename_meta(5509,base,{**bad,"day":(activity_today-timedelta(days=1)).isoformat()})==("blocked",base)
            assert act(5510,base,"set_routine_done","missing",0,on=True)==("blocked",base)
            assert act(5511,base,"set_place_check","place-old",1,item="missing-item",on=True)==("blocked",base)
            assert act(5512,base,"set_routine_done","routine-old",1,on=True)==("applied",89)
            assert act(5512,base,"set_routine_done","routine-old",1,on=True)==("replayed",89)
            assert act(5512,base,"set_routine_done","routine-old",1,on=False)==("id-reused",89)
            rev,marked=saved_record("routine:routine-old")
            assert rev==2 and marked=={**old_routine_state,"doneDate":day,"streak":5,
                "prev":{"doneDate":old_routine_state["doneDate"],"streak":4},"hist":retained_hist+[day]}
            assert len(marked["hist"])==122
            assert read_act("routines","routine-old")["state"]["canReopen"] is True
            assert act(5513,89,"set_routine_done","routine-old",2,on=True)==("blocked",89)
            assert act(5514,89,"set_routine_done","routine-old",2,on=False)==("applied",90)
            assert saved_record("routine:routine-old")== (3,{**old_routine_state,"prev":None})
            assert act(5515,90,"set_routine_done",routine_new_id,0,on=True)==("applied",91)
            assert saved_record("routine:"+routine_new_id)==(1,{"doneDate":day,"streak":1,"hist":[day],"prev":{"doneDate":None,"streak":0}})
            assert act(5516,91,"set_routine_done",routine_new_id,1,on=False)==("applied",92)
            assert saved_record("routine:"+routine_new_id)==(2,{"doneDate":None,"streak":0,"hist":[],"prev":None})
            assert act(5517,92,"set_place_check","place-old",1,item="pi-old",on=False)==("applied",93)
            assert act(5518,93,"set_place_check","place-old",2,item=item_new_id,on=True)==("applied",94)
            assert act(5519,94,"reset_place_checks","place-old",3)==("applied",95)
            assert saved_record("place:place-old")== (4,{**old_place_state,"done":{"retired-item":True,"old-false":False}})
            assert act(5520,95,"reset_place_checks","place-old",4)==("blocked",95)
            assert act(5521,95,"set_place_plan","place-old",4,on=True)==("applied",96)
            assert act(5522,96,"set_place_plan","place-old",5,on=False)==("applied",97)
            assert act(5523,97,"set_place_plan",place_new_id,0,on=True)==("applied",98)
            assert act(5524,98,"set_place_plan",place_new_id,1,on=False)==("applied",99)
            assert saved_record("place:"+place_new_id)==(2,{"plan":None})
            # Use the actual server day of week and an already due check-in.
            dow=(activity_today.weekday()+1)%7
            assert extra_change(5525,99,"edit_board_extra","places","place-old",field="ask",value={"d":dow,"t":"00:00"})==("applied",100)
            assert extra_change(5526,100,"edit_board_extra","places",place_new_id,field="ask",value={"d":dow,"t":"00:00"})==("applied",101)
            assert read_act("places","place-old")["state"]["canYes"] is True
            assert act(5527,101,"answer_place_checkin","place-old",6,on=True)==("applied",102)
            assert act(5528,102,"answer_place_checkin",place_new_id,2,on=False)==("applied",103)
            assert act(5529,103,"answer_place_checkin",place_new_id,3,on=False)==("blocked",103)
            assert saved_record("place:place-old")== (7,{**old_place_state,"plan":day,"askedDate":day,"done":{"retired-item":True,"old-false":False}})
            assert saved_record("place:"+place_new_id)==(3,{"plan":None,"askedDate":day})
            assert read_act("places","place-old")["state"]["canNo"] is False
            assert "retired-item" not in json.dumps(activity()[4])
            assert db.execute("""select * from public.weekly_focus_entries where board_id='unsupported'
              and item_key !~ '^(routine|place):' and item_key<>'__board' order by item_key""").fetchall()==untouched_before
            after_board=saved_record("__board")
            expected_board=json.loads(json.dumps(board_before[1]))
            expected_board["meta"]["places"][0]["ask"].update(d=dow,t="00:00")
            expected_board["meta"]["places"][1]["ask"]={"d":dow,"t":"00:00"}
            assert after_board==(board_before[0]+2,expected_board)
            for key in ("routine:routine-old","place:place-old"):
                denied(db,"update public.weekly_focus_entries set payload='{}' where board_id='unsupported' and item_key=%s",(key,))
                denied(db,"delete from public.weekly_focus_entries where board_id='unsupported' and item_key=%s",(key,))
            print("PASS A2C routine/place activity: exact JST date, state revisions, untrimmed history, reversible completion, stable checklist marks, check-ins and receipt replay")







            denied(db,"update public.weekly_focus_entries set payload='{}' where board_id=%s",(BOARD,))
            denied(db,"delete from public.weekly_focus_inventory where board_id=%s",(BOARD,))
            denied(db,"insert into public.weekly_focus_groups(user_id,board_id,id,name) values(%s,%s,'new','New')",(FIRST,BOARD))
            denied(db,"truncate public.weekly_focus_entries")
            denied(db,"select * from wf_revision_private.receipts")
            assert db.execute("select * from public.wf_rev_complete(%s,%s,%s,%s,1,'leaf',true)",(BOARD,ITEM,EPOCH,UUID(int=3))).fetchone()==("applied",2)
            assert db.execute("select * from public.wf_rev_complete(%s,%s,%s,%s,1,'leaf',true)",(BOARD,ITEM,EPOCH,UUID(int=3))).fetchone()==("replayed",2)
            assert db.execute("select * from public.wf_rev_complete(%s,%s,%s,%s,1,'leaf',false)",(BOARD,ITEM,EPOCH,UUID(int=4))).fetchone()==("conflict",2)
            assert db.execute("select revision,payload from public.wf_rev_read_entry(%s,%s)",(BOARD,ITEM)).fetchone()[0]==2
            assert db.execute("select * from public.wf_rev_apply_roadmap(%s,%s,'8',%s,'leaf',2,'task.done')",(BOARD,EPOCH,ITEM)).fetchone()==("refused",None,None)
            def change(n,base,intent):
                return db.execute("select * from public.wf_rev_change_lifecycle(%s,%s,%s,%s,%s::jsonb)",
                                 (BOARD,EPOCH,UUID(int=n),base,json.dumps(intent))).fetchone()
            assert change(5,2,dict(kind="edit_project",item=ITEM,entryBase=2,fields={"name":"Renamed card"}))==("applied",3)
            assert db.execute("select apps from public.weekly_focus_inventory where user_id=%s and board_id=%s",(FIRST,BOARD)).fetchone()==([{**card,"name":"Renamed card"}],)
            assert change(6,3,dict(kind="remove_project",item=ITEM,entryBase=3))==("applied",4)
            assert db.execute("select apps from public.weekly_focus_inventory where user_id=%s and board_id=%s",(FIRST,BOARD)).fetchone()==([],)
            assert not db.execute("select * from public.wf_rev_read_entry(%s,%s)",(BOARD,ITEM)).fetchall()
            assert change(7,4,dict(kind="restore_project",item=ITEM,entryBase=4))==("applied",5)
            assert db.execute("select apps,study from public.weekly_focus_inventory where user_id=%s and board_id=%s",(FIRST,BOARD)).fetchone()==([{**card,"name":"Renamed card"}],[second])
            rev,payload=db.execute("select revision,payload from public.wf_rev_read_entry(%s,%s)",(BOARD,ITEM)).fetchone()
            assert rev==5 and payload["notes"]=="keep" and payload["extension"]==original["extension"] and payload["subtasks"][0]["done"] is True
        with auth_request(db,SECOND):
            assert not db.execute("select * from public.wf_rev_read_board_activity('unsupported')").fetchall()
            assert act(5599,103,"set_place_plan","place-old",7,on=False)==("refused",None)
            assert not db.execute("select * from public.wf_rev_read_board_extras('unsupported')").fetchall()
            assert extra_change(5499,88,"remove_board_link","links","personal-old")==("refused",None)
            assert create(5249,25,dict(kind="remove_record_folder",id="new custom folder",active=0,trash=0))==("refused",None)
            assert not db.execute("select * from public.wf_rev_read_tapal_refs('mixed-address')").fetchall()
            assert not db.execute("select * from public.wf_rev_read_record_editor('unsupported','__v:restore')").fetchall()
            assert not db.execute("select * from public.wf_rev_read_record_layout('mixed-due')").fetchall()
            assert not db.execute("select * from public.wf_rev_read_record_editor('mixed-address','__v:jp')").fetchall()
            assert not db.execute("select * from public.wf_rev_read_private_fields('mixed-address','__v:credential')").fetchall()
            assert db.execute("select * from public.wf_rev_private_record('mixed-address',%s,%s,23,%s,'create:login',%s)",
                (EPOCH,UUID(int=4970),login_id,json.dumps(login_new))).fetchone()==("refused",None)
            assert db.execute("select * from public.wf_rev_private_record('mixed-address',%s,%s,17,'__v:credential','cred_pw',%s)",
                (EPOCH,UUID(int=4920),"SYNTHETIC_FOREIGN")).fetchone()==("refused",None)
            assert db.execute("select * from public.wf_rev_change_ancillary('mixed-address',%s,%s,11,%s::jsonb)",
                (EPOCH,UUID(int=4865),json.dumps(jp_new))).fetchone()==("refused",None)
            assert db.execute("select * from public.wf_rev_change_ancillary('mixed-address',%s,%s,8,%s::jsonb)",
                (EPOCH,UUID(int=4830),json.dumps(dict(kind="edit_record",id="__v:jp",field="addr_postal_code",value="123-4567")))).fetchone()==("refused",None)
            assert db.execute("select * from public.wf_rev_change_ancillary('mixed-due',%s,%s,15,%s::jsonb)",(EPOCH,UUID(int=283),json.dumps(folder))).fetchone()==("refused",None)
            assert db.execute("select * from public.wf_rev_change_ancillary('mixed-due',%s,%s,7,%s::jsonb)",(EPOCH,UUID(int=243),json.dumps(new_chat))).fetchone()==("refused",None)
            assert db.execute("select * from public.wf_rev_change_ancillary('unsupported',%s,%s,59,%s::jsonb)",(EPOCH,UUID(int=229),json.dumps({"kind":"trash_record","id":"__v:restore"}))).fetchone()==("refused",None)
            assert db.execute("select * from public.wf_rev_change_ancillary('unsupported',%s,%s,51,%s::jsonb)",(EPOCH,UUID(int=196),json.dumps({"kind":"edit_record","id":"__v:restore","field":"title","value":"Foreign"}))).fetchone()==("refused",None)
            assert not db.execute("select * from public.wf_rev_read_special_details('unsupported')").fetchall()
            assert db.execute("select * from public.wf_rev_change_ancillary('unsupported',%s,%s,46,%s::jsonb)",
                (EPOCH,UUID(int=183),json.dumps({"kind":"move_inbox_to_timeline","id":"inbox-sibling"}))).fetchone()==("refused",None)
            assert not db.execute("select * from public.wf_rev_read_record_labels('unsupported')").fetchall()
            assert db.execute("select * from public.wf_rev_change_ancillary('unsupported',%s,%s,39,%s::jsonb)",
                              (EPOCH,UUID(int=165),json.dumps({"kind":"restore_record","id":"__v:restore"}))).fetchone()==("refused",None)
            assert not db.execute("select * from public.wf_rev_read_ancillary('unsupported')").fetchall()
            assert db.execute("select * from public.wf_rev_change_ancillary('unsupported',%s,%s,21,%s::jsonb)",
                              (EPOCH,UUID(int=115),json.dumps({"kind":"rename_group","id":"g","name":"Foreign"}))).fetchone()==("refused",None)
            assert db.execute("select * from public.wf_rev_edit_advanced('unsupported',%s,%s,%s,19,'leaf',%s::jsonb)",
                              (ITEM,EPOCH,UUID(int=92),json.dumps({"kind":"archive"}))).fetchone()==("refused",None)
            assert db.execute("select * from public.wf_rev_edit_task('unsupported',%s,%s,%s,8,'leaf',%s::jsonb)",
                              (ITEM,EPOCH,UUID(int=61),json.dumps({"kind":"edit","fields":{"t":"foreign"}}))).fetchone()==("refused",None)
            assert not db.execute("select * from public.wf_rev_read_mixed('unsupported')").fetchall()
            assert db.execute("select * from public.wf_rev_read_scope(%s)",(BOARD,)).fetchone()==(UUID(SECOND),BOARD,None,1,"legacy")
            assert db.execute("select * from public.wf_rev_read_scope('retired-evidence')").fetchone()==(UUID(SECOND),"retired-evidence",None,1,"legacy")
            assert not db.execute("select * from public.wf_rev_read_entry(%s,%s)",(BOARD,ITEM)).fetchall()
            assert db.execute("select * from public.wf_rev_complete(%s,%s,%s,%s,5,'leaf',false)",(BOARD,ITEM,EPOCH,UUID(int=8))).fetchone()==("refused",None)
            assert db.execute("select payload from public.weekly_focus_entries where board_id=%s and item_key=%s",(BOARD,ITEM)).fetchone()==(original,)
        with auth_request(db,anonymous=True):
            assert not db.execute("select * from public.wf_rev_read_mixed('unsupported')").fetchall()
            assert not db.execute("select * from public.wf_rev_read_scope(%s)",(BOARD,)).fetchall()
            assert not db.execute("select * from public.wf_rev_read_mount(%s)",(BOARD,)).fetchall()
            assert db.execute("select * from public.wf_rev_complete(%s,%s,%s,%s,5,'leaf',false)",(BOARD,ITEM,EPOCH,UUID(int=9))).fetchone()==("refused",None)
        with auth_request(db,role="service_role"):
            denied(db,"update public.weekly_focus_entries set payload='{}' where user_id=%s and board_id=%s",(FIRST,BOARD))
            denied(db,"delete from public.weekly_focus_inventory where user_id=%s and board_id=%s",(FIRST,BOARD))
    assert admin.execute("select count(*) from public.weekly_focus_history where user_id=%s and board_id=%s and item_key=%s",(FIRST,BOARD,ITEM)).fetchone()[0]>=1
    assert admin.execute("select pg_get_functiondef('public.wf_keep_history()'::regprocedure)").fetchone()==before[3]
    assert admin.execute("select count(*) from wf_revision_private.receipts").fetchone()==(166,)
    assert admin.execute("select retained from wf_revision_private.receipts where operation=%s",(UUID(int=5512),)).fetchone()==(
      {"key":"routine:routine-old","previous":old_routine_state,"previousPresent":True,"revision":1},)
    assert admin.execute("select retained from wf_revision_private.receipts where operation=%s",(UUID(int=5515),)).fetchone()==(
      {"key":"routine:"+routine_new_id,"previous":None,"previousPresent":False,"revision":0},)
    # Fixed-clock pure fence checks are independent of the runner's clock.
    def apply_activity(key,definition,old,change,clock):
        return admin.execute("select wf_revision_private.activity_apply(%s,%s::jsonb,%s::jsonb,%s::jsonb,%s::timestamp)",
          (key,json.dumps(definition),json.dumps(old),json.dumps(change),clock)).fetchone()[0]
    def fence_activity(key,definition,old,new,base,clock):
        return admin.execute("select wf_revision_private.activity_change_ok(%s,%s::jsonb,%s::jsonb,%s::jsonb,%s,%s::timestamp)",
          (key,json.dumps(definition),json.dumps(old),json.dumps(new),base,clock)).fetchone()[0]
    fixed={"kind":"set_routine_done","id":"r","base":1,"day":"2026-12-08","on":True}
    fixed_def={"id":"r","days":[1,2,6]}
    fixed_state={"doneDate":"2026-12-07","hist":["2026-12-07"],"streak":2,"extension":"keep"}
    fixed_new=apply_activity("routine:r",fixed_def,fixed_state,fixed,"2026-12-08 00:01")
    assert fixed_new["streak"]==3 and fixed_new["hist"]==["2026-12-07","2026-12-08"]
    assert apply_activity("routine:r",fixed_def,fixed_state,fixed,"2026-12-09 00:01") is None
    assert fence_activity("routine:r",fixed_def,fixed_state,fixed_new,1,"2026-12-08 00:01")
    assert not fence_activity("routine:r",fixed_def,fixed_state,{**fixed_new,"extension":"changed"},1,"2026-12-08 00:01")
    assert apply_activity("routine:r",fixed_def,{**fixed_new,"prev":None},{**fixed,"on":False},"2026-12-08 12:00") is None
    fixed_place={"id":"p","ask":{"d":2,"t":"18:00"},"items":[{"id":"i","t":"Item"}]}
    answer={"kind":"answer_place_checkin","id":"p","base":0,"day":"2026-12-08","on":True}
    assert apply_activity("place:p",fixed_place,{},answer,"2026-12-08 17:59") is None
    assert apply_activity("place:p",fixed_place,{},answer,"2026-12-08 18:00")=={"plan":"2026-12-08","askedDate":"2026-12-08"}
    assert apply_activity("place:p",fixed_place,{"plan":"2026-12-09"},answer,"2026-12-08 18:00") is None
    assert not fence_activity("place:p",fixed_place,{},{"done":{"unknown":True}},0,"2026-12-08 18:00")
    assert admin.execute("select retained from wf_revision_private.receipts where operation=%s",(UUID(int=5433),)).fetchone()==(
        {"section":"links","id":link_new_id,"previous":link_new,"previousPresent":True,"position":1,"sectionPresent":True},)
    assert admin.execute("select retained from wf_revision_private.receipts where operation=%s",(UUID(int=5440),)).fetchone()[0]["previous"]["links"][0]==old_routine["links"][0]
    assert admin.execute("select retained from wf_revision_private.receipts where operation=%s",(UUID(int=5325),)).fetchone()==(
        {"key":"__timeline","record":{**before_tl[1]["notes"][0],"t":"Revised note","loc":"Library"},"position":0},)
    assert admin.execute("select retained from wf_revision_private.receipts where operation=%s",(UUID(int=5326),)).fetchone()==(
        {"key":"__inbox","record":{"id":paste_ids[0],"t":"Edited pasted item"},"position":len(before_ib[1]["items"])},)
    assert admin.execute("select retained from wf_revision_private.receipts where operation=%s",(UUID(int=5334),)).fetchone()==(
        {"goal":"go_first","position":0,"link":old_links[0]},)
    folder_receipt=admin.execute("select retained from wf_revision_private.receipts where operation=%s",(UUID(int=5231),)).fetchone()[0]
    assert folder_receipt["cfolders"]==meta_before["cfolders"] and folder_receipt["cfoldHue"]==meta_before["cfoldHue"]
    assert {x["id"] for x in folder_receipt["members"]}==set(affected)
    assert all(set(x)=={"id","fold","u","revision"} for x in folder_receipt["members"])
    assert "SYNTHETIC_RETAINED" not in json.dumps(folder_receipt)
    private_folder_receipt=admin.execute("select retained from wf_revision_private.receipts where operation=%s",(UUID(int=5242),)).fetchone()[0]
    assert not any(secret in json.dumps(private_folder_receipt) for secret in ("SYNTHETIC_NEW_PASSWORD","SYNTHETIC_SOURCE_BASE","SYNTHETIC_ADDRESS_SECRET","SYNTHETIC_OLD_CUSTOM"))
    assert admin.execute("""select exists(select 1 from public.weekly_focus_history where user_id=%s and board_id='mixed-address'
        and item_key='__v:credential' and old_payload#>>'{r,f,x,1,v}'='SYNTHETIC_ADDED_VALUE'
        and old_payload#>'{r,f,x,1,s}'='1'::jsonb)""",(FIRST,)).fetchone()==(True,)
    assert admin.execute("select intent,retained,applied_revision from wf_revision_private.receipts where item_key='__ancillary' and operation=%s",(UUID(int=4952),)).fetchone()==(
      ["private-record-v1",17,login_id,"create:login"],None,18)
    assert admin.execute("select intent,retained from wf_revision_private.receipts where item_key='__ancillary' and operation=%s",(UUID(int=4959),)).fetchone()==(
      ["private-record-v1",20,"__v:credential","custom:add"],None)
    assert all(not any(secret in json.dumps(row) for secret in ("SYNTHETIC_CREATED_","SYNTHETIC_ADDED_VALUE"))
      for row in admin.execute("select intent,retained from wf_revision_private.receipts").fetchall())
    assert admin.execute("select intent,retained,applied_revision from wf_revision_private.receipts where item_key='__ancillary' and operation=%s",(UUID(int=4910),)).fetchone()==(
      ["private-record-v1",11,"__v:credential","cred_pw"],None,12)
    assert admin.execute("select intent,retained,applied_revision from wf_revision_private.receipts where item_key='__ancillary' and operation=%s",(UUID(int=4912),)).fetchone()==(
      ["private-record-cancelled-v1",12,"__v:credential","cred_user"],None,12)
    assert all("SYNTHETIC_NEW_" not in json.dumps(row) for row in admin.execute(
      "select intent,retained from wf_revision_private.receipts where intent->>0 in ('private-record-v1','private-record-cancelled-v1')").fetchall())
    assert admin.execute("select retained from wf_revision_private.receipts where item_key='__ancillary' and operation=%s",(UUID(int=4860),)).fetchone()==(
      {"id":jp_new["id"],"orderField":"vord","previousOrder":address_board["meta"]["vord"],"previousPresent":True},)
    assert admin.execute("select retained->>'previous' from wf_revision_private.receipts where item_key='__ancillary' and operation=%s",(UUID(int=4820),)).fetchone()==("100-0000",)
    assert admin.execute("select retained from wf_revision_private.receipts where item_key='__ancillary' and operation=%s",(UUID(int=276),)).fetchone()==({"field":"cord","previous":["old-chat",reserved_order_id,chat_id],"previousPresent":True},)
    assert admin.execute("select retained from wf_revision_private.receipts where item_key='__ancillary' and operation=%s",(UUID(int=236),)).fetchone()==({"id":new_chat["id"],"orderField":"cord","previousOrder":["old-chat",reserved_order_id],"previousPresent":True},)
    assert admin.execute("select retained->>'previousPresent' from wf_revision_private.receipts where item_key='__ancillary' and operation=%s",(UUID(int=222),)).fetchone()==("false",)
    assert admin.execute("select retained->>'previous' from wf_revision_private.receipts where item_key='__ancillary' and operation=%s",(UUID(int=221),)).fetchone()==("290",)
    assert admin.execute("select retained->>'previous' from wf_revision_private.receipts where item_key='__ancillary' and operation=%s",(UUID(int=190),)).fetchone()==("SYNTHETIC_VAULT_PRIVATE",)
    assert admin.execute("select retained from wf_revision_private.receipts where item_key='__ancillary' and operation=%s",(UUID(int=181),)).fetchone()==(
      {"key":"__inbox","record":{**inbox_note,"day":"2026-12-09","loc":"Office"},"destination":str(UUID(int=181)),"position":0},)
    assert admin.execute("select retained from wf_revision_private.receipts where item_key='__ancillary' and operation=%s",(UUID(int=160),)).fetchone()==({"id":"__v:restore","del":14,"u":15},)
    assert admin.execute("select retained from wf_revision_private.receipts where item_key='__ancillary' and operation=%s",(UUID(int=163),)).fetchone()==({"id":"__c:star","star":False,"u":16},)
    assert admin.execute("select retained from wf_revision_private.receipts where item_key='__ancillary' and operation=%s",(UUID(int=124),)).fetchone()==({"item":OTHER,"goals":[goal_id]},)
    assert admin.execute("select retained from wf_revision_private.receipts where item_key='__ancillary' and operation=%s",(UUID(int=126),)).fetchone()==(member_before,)
    assert admin.execute("select retained from wf_revision_private.receipts where item_key='__ancillary' and operation=%s",(UUID(int=141),)).fetchone()==({"goal":"go_first","previousLead":ITEM},)
    assert admin.execute("select retained->>'id' from wf_revision_private.receipts where item_key='__ancillary' and operation=%s",(UUID(int=146),)).fetchone()==("g",)
    print("PASS A2C authoritative scope disposition: owner-isolated legacy/revision/held, incomplete enrollment and retained private evidence holds")
    check_ordinary_lifecycle(admin,connect)
    check_goal_chat_attachments(admin,connect)
    check_wishlist_ownership(admin,connect)
    check_special_first_use(admin,connect)
    check_calendar_schedule(admin,connect)
    check_sphere_order(admin,connect)
    try:
        with admin.transaction():
            admin.execute("delete from auth.users where id=%s",(FIRST,))
    except (InsufficientPrivilege,ForeignKeyViolation):
        pass
    else:
        raise AssertionError("enrolled owner deletion bypassed retention fence")
    print("PASS hosted-shaped install: unqualified/drift refusal, unchanged legacy rows/history, scoped RPC grants, original-table writes, inventory mirror, mixed completion boundary, lifecycle hold, owner/service/truncate fences")


def check_sphere_order(admin,connect):
    """Atomic original Five/Sphere flags, rank order, receipt and row fences."""
    from concurrent.futures import ThreadPoolExecutor
    import time
    prefix="mixed-sphere-"
    core="app:core"
    second_core="app:second-core-name"
    a,b,c,d,e,f=[f"app:{x}" for x in "abcdef"]
    a="app:a:full"
    special="app:special"
    study="study:topic"
    office="office:work"
    inactive="app:inactive"
    archived="app:archived"
    removed="app:removed"
    missing="study:missing"
    malformed="study:malformed"
    cost="app:cost-requests"
    app_ids=[core,a,b,c,d,e,f,special,second_core,inactive,archived,removed,cost]
    all_ids=app_ids+[study,missing,malformed,office]
    cards=[dict(id=k,name="\u00a0 AkAtSuKi \ufeff" if k==core else "akatsuki" if k==second_core else
                "  Raw exact name  " if k==a else k,
                group="\u00a0 SpEcIaL \ufeff" if k==special else "Ordinary",extension={"keep":True}) for k in all_ids]
    targets=[a,study,b,office,c]
    app_fallback=[f,b,special,d,a,e,c,second_core]
    template={"active":True,"subtasks":[{"id":"leaf","t":"Retain task","done":False,"extension":{"keep":True}}],
              "notes":"SYNTHETIC_SPHERE_PRIVATE_NOTES","u":"retain original clock","extension":{"keep":True},
              "sph":False,"nom":False,"targetDone":False}
    def seed(name,variant=None,owner=FIRST):
        board=prefix+name
        apps=[dict(x) for x in cards if x["id"].startswith("app:")]
        studies=[dict(x) for x in cards if x["id"].startswith("study:")]
        offices=[dict(x) for x in cards if x["id"].startswith("office:")]
        if variant=="ambiguous": apps=apps+[dict(apps[1])]
        if variant=="wrong-kind": studies=studies+[apps.pop(1)]
        if variant=="bad-name": apps[1]["name"]=None
        admin.execute("insert into public.weekly_focus_inventory(user_id,board_id,apps,study,office) values(%s,%s,%s::jsonb,%s::jsonb,%s::jsonb)",
                      (owner,board,json.dumps(apps),json.dumps(studies),json.dumps(offices)))
        board_payload={"meta":{"goals":[],"keep":{"private":"SYNTHETIC_BOARD_PRIVATE"},"seq":["historical-flow-reference"]},
                       "targetOrder":targets,"u":"retain board clock","b":"original-build","extension":{"keep":True}}
        if variant=="absent-order": board_payload.pop("targetOrder")
        if variant=="empty": board_payload["targetOrder"]=[]
        if variant=="precision": board_payload["targetOrder"]=[a]
        if variant=="null-order": board_payload["targetOrder"]=None
        if variant=="duplicate": board_payload["targetOrder"]=[a,a]
        if variant=="orphan": board_payload["targetOrder"]=[a,"app:orphan"]
        if variant=="core-target": board_payload["targetOrder"]=[core]
        if variant=="special-target": board_payload["targetOrder"]=[special]
        if variant=="inactive-target": board_payload["targetOrder"]=[inactive]
        if variant=="malformed-board": board_payload=[]
        if variant!="absent-board":
            admin.execute("insert into public.weekly_focus_entries(user_id,board_id,item_key,payload) values(%s,%s,'__board',%s::jsonb)",
                          (owner,board,json.dumps(board_payload)))
        for key in all_ids:
            if key==missing: continue
            value=json.loads(json.dumps(template))
            value["active"]=key not in (inactive,cost,malformed)
            if key in (d,e): value["nom"]=True
            if key==c: value["targetDone"]=True
            if key in (a,b,c,d,e,f,special,second_core):
                value["rank"]={a:1,b:2,c:3,d:6,e:7,f:8,special:9,second_core:10}[key]
            if variant=="flow" and key==special: value["subtasks"].append({"id":"second","t":"Other task"})
            if key==malformed: value["sph"]="historical invalid flag"
            if key==inactive: value.update(sph=None,nom=None,targetDone=None,rank="old nonnumeric rank",ord=None,pri="",upd=[])
            if variant=="invalid-priority" and key==special: value["pri"]="unknown"
            if variant=="unsafe-rank" and key==b: value["rank"]=9007199254740992
            if variant=="bad-flag" and key==d: value["nom"]="true"
            if variant=="active-cost" and key==cost: value["active"]=True
            if variant=="missing-done" and key==a: value.pop("targetDone")
            admin.execute("insert into public.weekly_focus_entries(user_id,board_id,item_key,payload) values(%s,%s,%s,%s::jsonb)",
                          (owner,board,key,json.dumps(value)))
        admin.execute("insert into public.weekly_focus_groups(user_id,board_id,id,name,archived_at) values(%s,%s,'archive','Archive',now()),(%s,%s,'live','Live',null)",
                      (owner,board,owner,board))
        for item,group in ((archived,"archive"),(d,"archive"),(d,"live")):
            admin.execute("insert into public.weekly_focus_group_apps(user_id,board_id,item_key,group_id) values(%s,%s,%s,%s)",
                          (owner,board,item,group))
        admin.execute("alter table public.weekly_focus_entries disable trigger zz_wf_revision_fence")
        admin.execute("update public.weekly_focus_entries set removed=true where user_id=%s and board_id=%s and item_key=%s",
                      (owner,board,removed))
        if variant=="removed-board":
            admin.execute("update public.weekly_focus_entries set removed=true where user_id=%s and board_id=%s and item_key='__board'",(owner,board))
        if variant in ("board-max","row-max"):
            admin.execute("update public.weekly_focus_entries set revision=9007199254740991 where user_id=%s and board_id=%s and item_key=%s",
                          (owner,board,"__board" if variant=="board-max" else b))
        if variant=="precision":
            for key,number in ((a,"1.0000000000000001"),(b,"1.0000000000000001"),(c,"1")):
                admin.execute("update public.weekly_focus_entries set payload=jsonb_set(payload,'{rank}',%s::jsonb) where user_id=%s and board_id=%s and item_key=%s",
                              (number,owner,board,key))
        if variant=="underflow":
            admin.execute("update public.weekly_focus_entries set payload=jsonb_set(payload,'{rank}','1e-1000'::jsonb) where user_id=%s and board_id=%s and item_key=%s",(owner,board,b))
        admin.execute("alter table public.weekly_focus_entries enable trigger zz_wf_revision_fence")
        admin.execute("insert into wf_revision_private.enrollment values(%s,%s,%s)",(owner,board,EPOCH))
        admin.execute("insert into wf_revision_private.inventory(user_id,board_id,revision,created,projects) values(%s,%s,1,true,%s::jsonb)",
                      (owner,board,json.dumps({x["id"]:x for x in apps+studies+offices})))
    held=["null-order","duplicate","orphan","core-target","special-target","inactive-target","malformed-board","absent-board",
          "removed-board","ambiguous","wrong-kind","bad-name","invalid-priority","unsafe-rank","underflow","bad-flag","active-cost","board-max","row-max"]
    with admin.transaction():
        seed("flow",variant="flow")
        for name in ("normal","concurrent","rollback-row","rollback-board","fence"): seed(name)
        for name in held+["absent-order","empty","missing-done","precision"]: seed(name,variant=name)
        seed("owner",owner=SECOND)
    def read(db,name): return db.execute("select * from public.wf_rev_read_sphere(%s)",(prefix+name,)).fetchone()
    def record(db,name,key):
        return db.execute("select to_jsonb(x) from public.weekly_focus_entries x where user_id=%s and board_id=%s and item_key=%s",
                          (FIRST,prefix+name,key)).fetchone()[0]
    def command(db,name,kind="sphere_place",item=d,**fields):
        p=read(db,name)[4]
        result=dict(kind=kind,id=item,base=p["base"],rows=[dict(id=x["id"],base=x["state"]["revision"]) for x in p["projects"] if x["state"] is not None],
                    order=app_fallback,**({"at":1} if kind=="sphere_place" else {}))
        result.update(fields)
        return result
    def request(db,name,n,base,change):
        return db.execute("select * from public.wf_rev_change_ancillary(%s,%s,%s,%s,%s::jsonb)",
                          (prefix+name,EPOCH,UUID(int=n),base,json.dumps(change))).fetchone()
    def snapshot(name):
        board=prefix+name
        return tuple(admin.execute(query,(FIRST,board)).fetchall() for query in (
            "select to_jsonb(e) from public.weekly_focus_entries e where user_id=%s and board_id=%s order by item_key",
            "select to_jsonb(i) from wf_revision_private.inventory i where user_id=%s and board_id=%s",
            "select to_jsonb(r) from wf_revision_private.receipts r where user_id=%s and board_id=%s order by operation",
            "select to_jsonb(h) from public.weekly_focus_history h where user_id=%s and board_id=%s order by id"))
    def payload(db,name,key): return record(db,name,key)["payload"]
    def five(db,name): return payload(db,name,"__board").get("targetOrder",[])
    original_inventory=admin.execute("select to_jsonb(i) from public.weekly_focus_inventory i where board_id like %s order by user_id,board_id",(prefix+"%",)).fetchall()
    with connect("authenticator") as db:
        with auth_request(db):
            found=db.execute("select * from public.wf_rev_read_flow(%s)",(prefix+"flow",)).fetchone()
            assert found[:4]==(UUID(FIRST),prefix+"flow",EPOCH,1)
            detail=found[4]
            assert [x["id"] for x in detail["projects"]]==[special]
            change=dict(kind="move_flow",base=detail["base"],rows=[dict(id=special,base=detail["projects"][0]["base"])],
                        visible=["leaf","second"],**{"from":"second","to":"leaf"})
            original_board=payload(db,"flow","__board")
            original_project=payload(db,"flow",special)
            assert request(db,"flow",70001,1,{**change,"rows":[]})==("blocked",1)
            assert request(db,"flow",70002,1,change)==("applied",2)
            assert request(db,"flow",70002,1,change)==("replayed",2)
            assert request(db,"flow",70003,1,change)==("conflict",2)
            expected=json.loads(json.dumps(original_board))
            expected["meta"]["seq"]=["historical-flow-reference","second","leaf"]
            assert payload(db,"flow","__board")==expected and payload(db,"flow",special)==original_project
        original=snapshot("normal")
        with auth_request(db):
            found=read(db,"normal")
            assert found[:4]==(UUID(FIRST),prefix+"normal",EPOCH,1)
            p=found[4]
            assert set(p)=={"base","ready","targetOrder","projects"} and p["base"]==1 and p["ready"] and p["targetOrder"]==targets
            assert [x["id"] for x in p["projects"]]==[k for k in all_ids if k!=cost]
            projects={x["id"]:x for x in p["projects"]}
            assert projects[core]["core"] and not projects[core]["available"] and not projects[core]["rankable"]
            assert not projects[second_core]["core"] and projects[second_core]["available"]
            assert projects[special]["rankable"] and not projects[special]["available"]
            assert projects[a]["name"]=="  Raw exact name  "
            assert projects[inactive]["state"]==dict(revision=1,sph=False,nom=False,targetDone=False,rank=None,ord=None,upd=True,pri=3)
            assert not projects[inactive]["available"] and not projects[archived]["available"]
            assert projects[missing]["state"] is None and projects[removed]["state"] is None and projects[malformed]["state"] is None
            assert "SYNTHETIC_" not in json.dumps(p)
        assert snapshot("normal")==original
        with auth_request(db):
            base=1
            def apply(kind,item,n,**fields):
                nonlocal base
                change=command(db,"normal",kind,item,**fields)
                assert request(db,"normal",n,base,change)==("applied",base+1)
                assert request(db,"normal",n,base,change)==("replayed",base+1)
                base+=1
                return change
            board_original=record(db,"normal","__board")
            first=apply("set_sphere_nomination",b,9000,on=True)
            apply("set_target_done",a,9001,on=True)
            assert record(db,"normal","__board")==board_original
            assert payload(db,"normal",b)["rank"]==2 and payload(db,"normal",a)["targetDone"]
            apply("sphere_place",b,9002,at=0)
            assert five(db,"normal")==[b,a,study,office,c] and payload(db,"normal",b)["nom"] is True
            assert [payload(db,"normal",k)["rank"] for k in (b,a,c)]==[1,2,3]
            apply("sphere_place",d,9003,at=1)
            assert five(db,"normal")==[b,d,a,study,office]
            assert payload(db,"normal",d)["nom"] is False
            assert payload(db,"normal",c)["sph"] and payload(db,"normal",c)["targetDone"]
            assert [payload(db,"normal",k)["rank"] for k in (b,d,a,c)]==[1,2,3,6]
            apply("set_target_done",d,9004,on=True)
            apply("sphere_orbit",d,9005)
            assert five(db,"normal")==[b,a,study,office] and payload(db,"normal",d)["sph"] and not payload(db,"normal",d)["targetDone"]
            apply("sphere_remove",a,9006)
            assert five(db,"normal")==[b,study,office] and not payload(db,"normal",a)["sph"] and not payload(db,"normal",a)["targetDone"]
            apply("sphere_orbit",f,9007)
            assert five(db,"normal")==[b,study,office] and payload(db,"normal",f)["sph"]
            apply("sphere_add",e,9008)
            assert five(db,"normal")==[b,study,office,e] and not payload(db,"normal",e)["nom"]
            apply("set_target_done",e,9009,on=True)
            apply("set_target_done",e,9010,on=False)
            apply("set_sphere_nomination",a,9011,on=True)
            apply("set_app_rank",a,9012,rank=2)
            assert five(db,"normal")==[b,a,e,study,office] and payload(db,"normal",a)["nom"]
            assert [payload(db,"normal",k)["rank"] for k in (b,a,e)]==[1,2,3]
            assert not payload(db,"normal",c)["targetDone"]
            apply("set_app_rank",b,9013,rank=6)
            assert five(db,"normal")==[a,e,study,office] and payload(db,"normal",b)["sph"] and payload(db,"normal",b)["rank"]==6
            assert payload(db,"normal",study).get("rank") is None and payload(db,"normal",office).get("rank") is None
        latest=snapshot("normal")
        with auth_request(db):
            assert request(db,"normal",9000,1,first)==("replayed",2)
            assert request(db,"normal",9000,1,{**first,"on":False})==("id-reused",base)
            assert request(db,"normal",9014,base,command(db,"normal","set_sphere_nomination",a,on=True))==("blocked",base)
            assert request(db,"normal",9015,base-1,command(db,"normal","sphere_remove",a))==("conflict",base)
            stale=command(db,"normal","sphere_remove",a); stale["rows"][1]["base"]-=1
            assert request(db,"normal",9016,base,stale)==("blocked",base)
            bad_board=command(db,"normal","sphere_remove",a); bad_board["base"]=1
            assert request(db,"normal",9017,base,bad_board)==("blocked",base)
            incomplete=command(db,"normal","sphere_remove",a); incomplete["rows"]=[x for x in incomplete["rows"] if x["id"]!=inactive]
            assert request(db,"normal",9018,base,incomplete)==("blocked",base)
            # Owned field changes never rewrite tasks, notes, clocks or board metadata.
            old={x[0]["item_key"]:x[0] for x in original[0]}
            for key in all_ids:
                if key==missing: continue
                before=old[key]["payload"]; after=payload(db,"normal",key)
                assert {k:v for k,v in before.items() if k not in ("sph","rank","targetDone","nom")}=={k:v for k,v in after.items() if k not in ("sph","rank","targetDone","nom")}
            assert {k:v for k,v in payload(db,"normal","__board").items() if k!="targetOrder"}=={k:v for k,v in board_original["payload"].items() if k!="targetOrder"}
            assert payload(db,"normal",core)==old[core]["payload"]
            assert payload(db,"normal",archived)==old[archived]["payload"] and payload(db,"normal",cost)==old[cost]["payload"]
        assert snapshot("normal")==latest
        retained=admin.execute("select retained from wf_revision_private.receipts where board_id=%s and operation=%s",(prefix+"normal",UUID(int=9003))).fetchone()[0]["sphere"]
        assert {x["key"] for x in retained}>={a,b,c,d,study,office,"__board"}
        assert all(set(x)=={"key","before","after"} and "updated_at" in x["before"] for x in retained)
        for name in held:
            before=snapshot(name)
            with auth_request(db):
                found=read(db,name)
                # An invalid mapping may also hold the entire enclosing scope.
                if found is not None: assert found[4]["ready"] is False,name
                normal=command(db,"fence")
                assert request(db,name,9100,1,normal)==("blocked",1),name
            assert snapshot(name)==before,name
        with auth_request(db):
            precision=read(db,"precision")[4]
            precision_rows={x["id"]:x for x in precision["projects"]}
            assert precision_rows[a]["state"]["rank"]==precision_rows[b]["state"]["rank"]==precision_rows[c]["state"]["rank"]==1
            assert request(db,"precision",9109,1,command(db,"precision","sphere_orbit",office))==("applied",2)
            assert payload(db,"precision",b)["rank"]==6 and payload(db,"precision",c)["rank"]==7
            assert db.execute("select payload->'rank'='1.0000000000000001'::jsonb from public.weekly_focus_entries where board_id=%s and item_key=%s",
                              (prefix+"precision",a)).fetchone()==(True,)
            for name in ("absent-order","empty"):
                assert read(db,name)[4]["ready"] and read(db,name)[4]["targetOrder"]==[]
                orbit=command(db,name,"sphere_orbit",d)
                assert request(db,name,9110,1,orbit)==("applied",2)
                assert five(db,name)==[]
                assert ("targetOrder" in payload(db,name,"__board"))==(name=="empty")
                assert request(db,name,9111,2,command(db,name,"sphere_add",e))==("applied",3)
                assert five(db,name)==[e]
            assert "targetDone" not in payload(db,"missing-done",a)
            assert request(db,"missing-done",9112,1,command(db,"missing-done","sphere_remove",a))==("applied",2)
            assert payload(db,"missing-done",a)["targetDone"] is False
            valid=command(db,"fence")
            invalid=[{**valid,"at":5},{**valid,"extra":True},{**valid,"base":0},{**valid,"base":9007199254740991},
                     {**valid,"rows":valid["rows"]+[valid["rows"][0]]},{**valid,"order":valid["order"]+[valid["order"][0]]},
                     {**valid,"id":core,"rows":[]},{**valid,"kind":"set_app_rank","rank":1000001},
                     {**valid,"kind":"set_sphere_nomination","on":"true"}]
            before=snapshot("fence")
            for change in invalid: assert request(db,"fence",9120,1,change)==("refused",None)
            missing_order={**valid,"order":valid["order"][:-1]}
            assert request(db,"fence",9121,1,missing_order)==("blocked",1)
            for item in (core,special,inactive,archived):
                assert request(db,"fence",9122,1,{**valid,"id":item})==("blocked",1)
        assert snapshot("fence")==before
        with auth_request(db,SECOND):
            assert read(db,"normal") is None
            assert request(db,"normal",9123,1,valid)==("refused",None)
        for role in ("anon","service_role"):
            with auth_request(db,role=role): denied(db,"select * from public.wf_rev_read_sphere(%s)",(prefix+"normal",))
        # The actual writer-role trigger refuses even locally valid field
        # changes without the exact current pending multi-row receipt plan.
        admin.execute("""
          CREATE FUNCTION public.fixture_sphere_write(p_board text,p_key text,p_payload jsonb)
          RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
          DECLARE actor uuid:=wf_revision_private.subject(); n integer;
          BEGIN
            IF actor IS NULL OR NOT EXISTS(SELECT FROM public.weekly_focus_entries WHERE user_id=actor AND board_id=p_board AND item_key=p_key) THEN RAISE EXCEPTION 'Fixture target missing'; END IF;
            UPDATE public.weekly_focus_entries SET payload=p_payload WHERE user_id=actor AND board_id=p_board AND item_key=p_key;
            GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
          END $$;
          REVOKE ALL ON FUNCTION public.fixture_sphere_write(text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
          ALTER FUNCTION public.fixture_sphere_write(text,text,jsonb) OWNER TO wf_revision_writer;
          GRANT EXECUTE ON FUNCTION public.fixture_sphere_write(text,text,jsonb) TO authenticated;
        """)
        before=snapshot("fence")
        retired_before=snapshot("normal")
        try:
            with auth_request(db):
                for key,changes in ((a,{"sph":True}),(a,{"rank":9}),(a,{"targetDone":True}),(a,{"nom":True}),("__board",{"targetOrder":[d]})):
                    desired={**payload(db,"fence",key),**changes}
                    try:
                        with db.transaction(): db.execute("select public.fixture_sphere_write(%s,%s,%s::jsonb)",(prefix+"fence",key,json.dumps(desired)))
                    except InsufficientPrivilege as exc: assert "exact atomic Sphere" in str(exc),str(exc)
                    else: raise AssertionError("Sphere direct row write passed without a pending plan")
                # Completed receipts remain available for replay but their
                # write permits expire when the board revision advances.
                desired={**payload(db,"normal",a),"nom":False}
                try:
                    with db.transaction(): db.execute("select public.fixture_sphere_write(%s,%s,%s::jsonb)",(prefix+"normal",a,json.dumps(desired)))
                except InsufficientPrivilege as exc: assert "exact atomic Sphere" in str(exc),str(exc)
                else: raise AssertionError("A retired Sphere receipt authorized a new direct write")
        finally: admin.execute("drop function public.fixture_sphere_write(text,text,jsonb)")
        assert snapshot("fence")==before
        assert snapshot("normal")==retired_before
        # First failure follows project mutation but suppresses the board
        # row; second follows both mutations and suppresses private revision.
        admin.execute("""
          CREATE FUNCTION public.fixture_sphere_rollback() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
          BEGIN
            IF TG_TABLE_NAME='weekly_focus_entries' THEN
              IF NEW.board_id='mixed-sphere-rollback-row' AND NEW.item_key='__board' THEN
                IF NOT EXISTS(SELECT FROM public.weekly_focus_entries WHERE user_id=NEW.user_id AND board_id=NEW.board_id AND item_key='app:d' AND payload->'sph'='true')
                  OR NOT EXISTS(SELECT FROM wf_revision_private.receipts WHERE user_id=NEW.user_id AND board_id=NEW.board_id AND retained ? 'sphere') THEN RAISE EXCEPTION 'Fixture did not observe project and receipt'; END IF;
                RETURN NULL;
              END IF;
            ELSIF TG_TABLE_NAME='inventory' THEN
              IF NEW.board_id='mixed-sphere-rollback-board' THEN
                IF NOT EXISTS(SELECT FROM public.weekly_focus_entries WHERE user_id=NEW.user_id AND board_id=NEW.board_id AND item_key='__board' AND payload->'targetOrder' ? 'app:d') THEN RAISE EXCEPTION 'Fixture did not observe board write'; END IF;
                RETURN NULL;
              END IF;
            END IF;
            RETURN NEW;
          END $$;
          CREATE TRIGGER fixture_sphere_rollback BEFORE UPDATE ON public.weekly_focus_entries FOR EACH ROW EXECUTE FUNCTION public.fixture_sphere_rollback();
          CREATE TRIGGER fixture_sphere_rollback BEFORE UPDATE ON wf_revision_private.inventory FOR EACH ROW EXECUTE FUNCTION public.fixture_sphere_rollback();
        """)
        try:
            for name,message in (("rollback-row","Sphere row change not confirmed"),("rollback-board","Ancillary revision not confirmed")):
                before=snapshot(name)
                with auth_request(db):
                    intent=command(db,name)
                    try:
                        with db.transaction(): request(db,name,9200,1,intent)
                    except RaiseException as exc: assert message in str(exc),str(exc)
                    else: raise AssertionError("Sphere partial write failed to roll back")
                assert snapshot(name)==before
        finally:
            admin.execute("drop trigger fixture_sphere_rollback on public.weekly_focus_entries")
            admin.execute("drop trigger fixture_sphere_rollback on wf_revision_private.inventory")
            admin.execute("drop function public.fixture_sphere_rollback()")
        with connect("authenticator") as competitor,ThreadPoolExecutor(max_workers=1) as pool:
            with auth_request(db):
                left=command(db,"concurrent")
                right=command(db,"concurrent","sphere_remove",a)
                assert request(db,"concurrent",9300,1,left)==("applied",2)
                def compete():
                    with auth_request(competitor): return request(competitor,"concurrent",9301,1,right)
                pending=pool.submit(compete); limit=time.monotonic()+4
                while db.info.backend_pid not in admin.execute("select pg_blocking_pids(%s)",(competitor.info.backend_pid,)).fetchone()[0]:
                    if pending.done() or time.monotonic()>limit: raise AssertionError("Sphere competitor did not wait for the board lock")
                    time.sleep(0.02)
            assert pending.result(timeout=5)==("conflict",2)
            with auth_request(db):
                assert five(db,"concurrent")==[a,d,study,b,office]
                assert request(db,"concurrent",9300,1,left)==("replayed",2)
            assert len(admin.execute("select 1 from wf_revision_private.receipts where board_id=%s",(prefix+"concurrent",)).fetchall())==1
    assert admin.execute("select to_jsonb(i) from public.weekly_focus_inventory i where board_id like %s order by user_id,board_id",(prefix+"%",)).fetchall()==original_inventory
    print("PASS A2C Sphere ordering: original mixed-kind Five, core and Special rules, exact flags/ranks, retained source fields, typed pins, no-op/held states, independent plan fences, replay, concurrent conflict and complete multi-row rollback")


def check_calendar_schedule(admin,connect):
    """Original civil-day occurrences, with retained removal and explicit re-add."""
    from concurrent.futures import ThreadPoolExecutor
    import time
    prefix="mixed-calendar-"
    day="2028-02-29"
    other_day="2028-03-01"
    inactive="app:inactive:detail"
    no_entry="study:no-entry"
    office="office:meeting"
    special="app:special"
    special_unicode="app:special-unicode"
    archived="study:archived"
    multi="app:multi"
    removed_source="app:removed-source"
    malformed="app:malformed-state"
    tombstone="app:removed-schedule"
    exhausted="app:exhausted"
    cards=[{"id":key,"name":"  Inactive : exact name  " if key==inactive else key,
        "group":" SpEcIaL \t" if key==special else "\u00a0 SpEcIaL \ufeff" if key==special_unicode else "Ordinary","extension":{"keep":True}}
        for key in (ITEM,inactive,no_entry,office,special,special_unicode,archived,multi,removed_source,malformed,tombstone,exhausted,"app:cost-requests")]
    project={"subtasks":[{"id":"leaf","t":"Keep checklist","done":False,"extension":{"keep":True}}],
        "active":False,"targetDone":True,"notes":"Keep project notes","extension":{"keep":True}}
    legacy={"extension":{"private":"SYNTHETIC_CALENDAR_EXTENSION"},"u":"keep historical field"}
    removed_payload={"done":True,"extension":{"keep":"removed occurrence"}}
    def key(item=ITEM,date=day): return "sched:"+date+":"+item
    def seed(name,owner=FIRST,variant=None):
        board=prefix+name
        app=[x for x in cards if x["id"].startswith("app:")]
        study=[x for x in cards if x["id"].startswith("study:")]
        office_cards=[x for x in cards if x["id"].startswith("office:")]
        if variant=="ambiguous": app=app+[app[0]]
        if variant=="mismatch": study=study+[app.pop(1)]
        admin.execute("insert into public.weekly_focus_inventory(user_id,board_id,apps,study,office) values(%s,%s,%s::jsonb,%s::jsonb,%s::jsonb)",
            (owner,board,json.dumps(app),json.dumps(study),json.dumps(office_cards)))
        records=[(x["id"],project) for x in cards if x["id"]!=no_entry]
        records.append(("__board",{"meta":{"keep":True},"targetOrder":[ITEM],"u":7}))
        if variant=="legacy":
            records.extend([(key(),legacy),(key(office,other_day),{"done":True,"otherDay":"keep"}),
                (key(special),{"done":False,"special":"keep"}),(key(special_unicode),{"done":False,"special":"unicode keep"}),
                (key(archived),{"done":True,"archive":"keep"}),
                (key(malformed),{"done":"true","extension":"hold"}),(key(tombstone),removed_payload),
                (key(exhausted),{"done":False})])
        if variant in ("fence","rollback-update"): records.append((key(),legacy))
        bad={"orphan":key("app:orphan"),"ambiguous":key(),"mismatch":key(inactive),
            "invalid-date":key(date="2026-02-30"),"invalid-key":"sched:2026-2-03:"+ITEM,
            "cost":key("app:cost-requests")}
        if variant in bad: records.append((bad[variant],{"done":False,"keep":"held identity"}))
        for item,payload in records:
            admin.execute("insert into public.weekly_focus_entries(user_id,board_id,item_key,payload) values(%s,%s,%s,%s::jsonb)",
                (owner,board,item,json.dumps(payload)))
        admin.execute("insert into public.weekly_focus_groups(user_id,board_id,id,name,archived_at) values(%s,%s,'archived','Archived',now()),(%s,%s,'live','Live',null)",
            (owner,board,owner,board))
        for item,group in ((archived,"archived"),(multi,"archived"),(multi,"live")):
            admin.execute("insert into public.weekly_focus_group_apps(user_id,board_id,item_key,group_id) values(%s,%s,%s,%s)",(owner,board,item,group))
        # Only disposable pre-enrollment fixtures alter protected flags.
        assert not admin.execute("select 1 from wf_revision_private.enrollment where user_id=%s and board_id=%s",(owner,board)).fetchall()
        admin.execute("alter table public.weekly_focus_entries disable trigger zz_wf_revision_fence")
        admin.execute("update public.weekly_focus_entries set removed=true where user_id=%s and board_id=%s and item_key=%s",(owner,board,removed_source))
        if variant=="legacy":
            admin.execute("update public.weekly_focus_entries set removed=true where user_id=%s and board_id=%s and item_key=%s",(owner,board,key(tombstone)))
            admin.execute("update public.weekly_focus_entries set revision=9007199254740991 where user_id=%s and board_id=%s and item_key=%s",(owner,board,key(exhausted)))
        admin.execute("alter table public.weekly_focus_entries enable trigger zz_wf_revision_fence")
        admin.execute("insert into wf_revision_private.enrollment values(%s,%s,%s)",(owner,board,EPOCH))
        admin.execute("insert into wf_revision_private.inventory(user_id,board_id,revision,created,projects) values(%s,%s,1,true,%s::jsonb)",
            (owner,board,json.dumps({x["id"]:x for x in cards})))
    with admin.transaction():
        for name in ("first","concurrent","rollback-insert"): seed(name)
        for variant in ("legacy","fence","rollback-update","orphan","ambiguous","mismatch","invalid-date","invalid-key","cost"):
            seed(variant,variant=variant)
        seed("separate-owner",owner=SECOND)
    for codepoint in (9,10,11,12,13,32,160,5760,*range(8192,8203),8232,8233,8239,8287,12288,65279):
        assert admin.execute("select wf_revision_private.schedule_trim(%s)",(chr(codepoint)+"Special"+chr(codepoint),)).fetchone()==("Special",)
    assert admin.execute("select wf_revision_private.schedule_trim(%s)",("\u0085Special\u0085",)).fetchone()==("\u0085Special\u0085",)
    def request(db,name,n,base,change,epoch=EPOCH):
        return db.execute("select * from public.wf_rev_change_ancillary(%s,%s,%s,%s,%s::jsonb)",
            (prefix+name,epoch,UUID(int=n),base,json.dumps(change))).fetchone()
    def command(kind="create_schedule",item=ITEM,date=day,row_base=0,**extra):
        return dict(kind=kind,id=item,day=date,base=row_base,**extra)
    def read(db,name,date=day):
        return db.execute("select * from public.wf_rev_read_schedule(%s,%s)",(prefix+name,date)).fetchone()
    def row(db,name,item=ITEM,date=day):
        return db.execute("select to_jsonb(e) from public.weekly_focus_entries e where user_id=%s and board_id=%s and item_key=%s",
            (FIRST,prefix+name,key(item,date))).fetchone()
    def snapshot(name):
        board=prefix+name
        return (admin.execute("select to_jsonb(e) from public.weekly_focus_entries e where user_id=%s and board_id=%s order by item_key",(FIRST,board)).fetchall(),
            admin.execute("select to_jsonb(i) from wf_revision_private.inventory i where user_id=%s and board_id=%s",(FIRST,board)).fetchall(),
            admin.execute("select to_jsonb(r) from wf_revision_private.receipts r where user_id=%s and board_id=%s order by operation",(FIRST,board)).fetchall(),
            admin.execute("select to_jsonb(h) from public.weekly_focus_history h where user_id=%s and board_id=%s order by id",(FIRST,board)).fetchall())
    with connect("authenticator") as db:
        initial=snapshot("first")
        with auth_request(db):
            observed=read(db,"first")
            assert observed[:4]==(UUID(FIRST),prefix+"first",EPOCH,1)
            assert set(observed[4])=={"day","projects"} and observed[4]["day"]==day
            projects={x["id"]:x for x in observed[4]["projects"]}
            assert set(projects)=={x["id"] for x in cards if x["id"]!="app:cost-requests"}
            assert all(set(x)=={"id","name","available","state"} and x["state"]=={"revision":0,"removed":False,"done":False} for x in projects.values())
            assert projects[inactive]["available"] and projects[inactive]["name"]=="  Inactive : exact name  "
            assert projects[no_entry]["available"] and projects[office]["available"] and projects[multi]["available"]
            assert not projects[special]["available"] and not projects[special_unicode]["available"]
            assert not projects[archived]["available"] and not projects[removed_source]["available"]
            assert "Keep project notes" not in json.dumps(observed[4]) and "extension" not in json.dumps(observed[4])
            denied(db,"select wf_revision_private.schedule_project(%s,%s,%s)",(FIRST,prefix+"first",ITEM))
            for date in ("","0000-01-01","2026-02-29","2028-02-30","2028-2-29","2028-02-29T10:00","2028-12-32"):
                assert read(db,"first",date) is None
                assert request(db,"first",8000,1,command(date=date))==("refused",None)
            for bad in (command(item="app:cost-requests"),command(item="app:orphan "),command(item="app:x\n"),
                command(item="app:orphan\u00a0"),command(item="\ufeffapp:orphan"),command(item="app:x\u0085"),
                command(item="app:"+"x"*253),command(row_base=-1),command(row_base=9007199254740991),
                {**command(),"payload":{"done":False}},command("set_schedule_done",on=True),command("remove_schedule")):
                assert request(db,"first",8000,1,bad)==("refused",None)
            assert request(db,"first",8000,1,command(),epoch=UUID(int=1))==("refused",None)
        assert snapshot("first")==initial
        with auth_request(db):
            original=db.execute("select to_jsonb(e) from public.weekly_focus_entries e where board_id=%s order by item_key",(prefix+"first",)).fetchall()
            original_inventory=db.execute("select to_jsonb(i) from public.weekly_focus_inventory i where board_id=%s",(prefix+"first",)).fetchone()
            add=command(item=inactive)
            assert request(db,"first",8001,1,add)==("applied",2)
            assert row(db,"first",inactive)[0]["payload"]=={"done":False}
            assert row(db,"first",inactive)[0]["revision"]==1 and not row(db,"first",inactive)[0]["removed"]
            assert request(db,"first",8001,1,add)==("replayed",2)
            assert request(db,"first",8001,1,{**add,"day":other_day})==("id-reused",2)
            assert request(db,"first",8002,2,add)==("blocked",2)
            assert request(db,"first",8002,2,{**add,"base":1})==("blocked",2)
            complete=command("set_schedule_done",inactive,row_base=1,on=True)
            assert request(db,"first",8002,2,{**complete,"base":2})==("blocked",2)
            assert request(db,"first",8002,2,complete)==("applied",3)
            assert row(db,"first",inactive)[0]["payload"]=={"done":True}
            assert request(db,"first",8001,1,add)==("replayed",2)
            remove=command("remove_schedule",inactive,row_base=2)
            before_remove=row(db,"first",inactive)[0]
            assert request(db,"first",8003,3,remove)==("applied",4)
            removed=row(db,"first",inactive)[0]
            assert removed["revision"]==3 and removed["removed"] and removed["payload"]==before_remove["payload"]
            assert db.execute("select mode from public.wf_rev_read_scope(%s)",(prefix+"first",)).fetchone()==("mixed",)
            assert request(db,"first",8004,4,command("set_schedule_done",inactive,row_base=3,on=False))==("blocked",4)
            assert request(db,"first",8004,4,add)==("blocked",4)
            again={**add,"base":3}
            assert request(db,"first",8004,4,again)==("applied",5)
            restored=row(db,"first",inactive)[0]
            assert restored["revision"]==4 and not restored["removed"] and restored["payload"]=={"done":False}
            assert request(db,"first",8003,3,remove)==("replayed",4)
            assert row(db,"first",inactive)[0]==restored
            assert request(db,"first",8005,5,command("set_schedule_done",inactive,row_base=4,on=False))==("blocked",5)
            assert request(db,"first",8005,5,command("set_schedule_done",inactive,row_base=4,on=True))==("applied",6)
            assert request(db,"first",8006,6,command("set_schedule_done",inactive,row_base=5,on=False))==("applied",7)
            assert request(db,"first",8007,1,command(item=office))==("conflict",7)
            assert row(db,"first",office) is None
            assert request(db,"first",8007,7,command(item=office,date=other_day))==("applied",8)
            assert request(db,"first",8008,8,command(item=no_entry))==("applied",9)
            assert row(db,"first",office) is None and row(db,"first",office,other_day)[0]["payload"]=={"done":False}
            assert db.execute("select to_jsonb(e) from public.weekly_focus_entries e where board_id=%s and left(item_key,6)<>'sched:' order by item_key",(prefix+"first",)).fetchall()==original
            assert db.execute("select to_jsonb(i) from public.weekly_focus_inventory i where board_id=%s",(prefix+"first",)).fetchone()==original_inventory
            denied(db,"delete from public.weekly_focus_entries where board_id=%s and item_key=%s",(prefix+"first",key(inactive)))
        assert admin.execute("select retained from wf_revision_private.receipts where user_id=%s and board_id=%s and operation=%s",(FIRST,prefix+"first",UUID(int=8003))).fetchone()==({"key":key(inactive),"previousPresent":True,"record":before_remove},)
        with auth_request(db):
            observed=read(db,"legacy")
            projects={x["id"]:x for x in observed[4]["projects"]}
            assert projects[ITEM]["state"]=={"revision":1,"removed":False,"done":False}
            assert projects[malformed]["state"] is None
            assert projects[tombstone]["state"]=={"revision":1,"removed":True,"done":True}
            assert db.execute("select mode from public.wf_rev_read_scope(%s)",(prefix+"legacy",)).fetchone()==("mixed",)
            assert db.execute("select 1 from public.wf_rev_read_mixed(%s) where item_key=%s",(prefix+"legacy",ITEM)).fetchone()==(1,)
            other_before=row(db,"legacy",office,other_day)
            assert request(db,"legacy",8101,1,command("set_schedule_done",row_base=1,on=True))==("applied",2)
            assert row(db,"legacy")[0]["payload"]=={**legacy,"done":True}
            original_row=row(db,"legacy")[0]
            assert request(db,"legacy",8102,2,command("remove_schedule",row_base=2))==("applied",3)
            assert row(db,"legacy")[0]["payload"]==original_row["payload"]
            assert request(db,"legacy",8103,3,command(row_base=3))==("applied",4)
            assert row(db,"legacy")[0]["payload"]=={**legacy,"done":False}
            assert request(db,"legacy",8104,4,command(item=tombstone,row_base=1))==("applied",5)
            assert row(db,"legacy",tombstone)[0]["payload"]=={**removed_payload,"done":False}
            assert row(db,"legacy",office,other_day)==other_before
        before=snapshot("legacy")
        with auth_request(db):
            for target in (special,special_unicode,archived,removed_source,malformed,exhausted):
                assert request(db,"legacy",8110,5,command("set_schedule_done",target,row_base=1,on=True))==("blocked",5)
                assert request(db,"legacy",8111,5,command(item=target))==("blocked",5)
            assert "SYNTHETIC_CALENDAR_EXTENSION" not in json.dumps(read(db,"legacy")[4])
        assert snapshot("legacy")==before
        for name in ("orphan","ambiguous","mismatch","invalid-date","invalid-key","cost"):
            before=snapshot(name)
            with auth_request(db):
                assert db.execute("select mode from public.wf_rev_read_scope(%s)",(prefix+name,)).fetchone()==("held",),name
                assert read(db,name) is None
                assert request(db,name,8200,1,command())==("blocked",1)
            assert snapshot(name)==before
        with auth_request(db,SECOND):
            assert read(db,"first") is None
            assert request(db,"first",8201,9,command())==("refused",None)
        with auth_request(db):
            assert read(db,"separate-owner") is None
            assert request(db,"separate-owner",8202,1,command())==("refused",None)
        for role in ("anon","service_role"):
            with auth_request(db,role=role):
                denied(db,"select * from public.wf_rev_read_schedule(%s,%s)",(prefix+"first",day))
                denied(db,"select * from public.wf_rev_change_ancillary(%s,%s,%s,1,%s::jsonb)",(prefix+"first",EPOCH,UUID(int=8203),json.dumps(command())))
        # Invoke the real row fence with writer authority AND a verified
        # subject. Invalid INSERT and UPDATE shapes must not pass as RLS no-ops.
        admin.execute("""
          CREATE FUNCTION public.fixture_schedule_write(p_board text,p_key text,p_payload jsonb,p_removed boolean,p_insert boolean)
          RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
          DECLARE actor uuid:=wf_revision_private.subject(); n integer;
          BEGIN
            IF actor IS NULL OR NOT EXISTS(SELECT FROM public.weekly_focus_entries e WHERE e.user_id=actor AND e.board_id=p_board AND e.item_key='__board') THEN
              RAISE EXCEPTION 'Fixture subject unavailable';
            END IF;
            IF p_insert THEN
              INSERT INTO public.weekly_focus_entries(user_id,board_id,item_key,payload) VALUES(actor,p_board,p_key,p_payload);
            ELSE
              IF NOT EXISTS(SELECT FROM public.weekly_focus_entries e WHERE e.user_id=actor AND e.board_id=p_board AND e.item_key=p_key) THEN
                RAISE EXCEPTION 'Fixture target unavailable';
              END IF;
              UPDATE public.weekly_focus_entries SET payload=p_payload,removed=p_removed WHERE user_id=actor AND board_id=p_board AND item_key=p_key;
            END IF;
            GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
          END $$;
          REVOKE ALL ON FUNCTION public.fixture_schedule_write(text,text,jsonb,boolean,boolean) FROM PUBLIC,anon,authenticated,service_role;
          ALTER FUNCTION public.fixture_schedule_write(text,text,jsonb,boolean,boolean) OWNER TO wf_revision_writer;
          GRANT EXECUTE ON FUNCTION public.fixture_schedule_write(text,text,jsonb,boolean,boolean) TO authenticated;
        """)
        before=snapshot("fence")
        try:
            with auth_request(db):
                invalid=[(key(office),{},False,True),(key(office),{"done":True},False,True),
                    (key(office),{"done":False,"u":1},False,True),(key(special),{"done":False},False,True),
                    (key(special_unicode),{"done":False},False,True),
                    (key(archived),{"done":False},False,True),(key(date="2026-02-30"),{"done":False},False,True),
                    (key("app:orphan"),{"done":False},False,True),(key(),{**legacy,"done":True,"extra":"forged"},False,False),
                    (key(),{"done":False},True,False),(key(),legacy,False,False),(key(),{**legacy,"done":"yes"},False,False)]
                for item,payload,removed,insert in invalid:
                    try:
                        with db.transaction(): db.execute("select public.fixture_schedule_write(%s,%s,%s::jsonb,%s,%s)",
                            (prefix+"fence",item,json.dumps(payload),removed,insert))
                    except InsufficientPrivilege as exc:
                        assert "Only exact Calendar occurrence changes are admitted" in str(exc),str(exc)
                    else: raise AssertionError("Invalid Calendar write passed the row fence")
        finally:
            admin.execute("drop function public.fixture_schedule_write(text,text,jsonb,boolean,boolean)")
        assert snapshot("fence")==before
        # Fail the board revision AFTER confirming the occurrence write is
        # visible. Rows, history and receipts must all roll back together.
        admin.execute("""
          CREATE FUNCTION public.fixture_skip_calendar_revision() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
          DECLARE value jsonb;
          BEGIN
            IF NEW.board_id IN ('mixed-calendar-rollback-insert','mixed-calendar-rollback-update') THEN
              SELECT e.payload INTO value FROM public.weekly_focus_entries e WHERE e.user_id=NEW.user_id AND e.board_id=NEW.board_id AND e.item_key='sched:2028-02-29:app:one';
              IF value IS NULL OR value->'done' IS DISTINCT FROM to_jsonb(NEW.board_id='mixed-calendar-rollback-update') THEN
                RAISE EXCEPTION 'Fixture board revision preceded occurrence write';
              END IF;
              RETURN NULL;
            END IF; RETURN NEW;
          END $$;
          CREATE TRIGGER fixture_skip_calendar_revision BEFORE UPDATE ON wf_revision_private.inventory
            FOR EACH ROW EXECUTE FUNCTION public.fixture_skip_calendar_revision();
        """)
        try:
            for n,name in enumerate(("rollback-insert","rollback-update"),8300):
                before=snapshot(name)
                intent=command() if name.endswith("insert") else command("set_schedule_done",row_base=1,on=True)
                with auth_request(db):
                    try:
                        with db.transaction(): request(db,name,n,1,intent)
                    except RaiseException as exc:
                        assert "Ancillary revision not confirmed" in str(exc),str(exc)
                    else: raise AssertionError("Failed Calendar revision did not roll back")
                assert snapshot(name)==before
        finally:
            admin.execute("drop trigger fixture_skip_calendar_revision on wf_revision_private.inventory")
            admin.execute("drop function public.fixture_skip_calendar_revision()")
        with auth_request(db):
            assert request(db,"rollback-insert",8300,1,command())==("applied",2)
            assert request(db,"rollback-insert",8300,1,command())==("replayed",2)
        with connect("authenticator") as competitor, ThreadPoolExecutor(max_workers=1) as pool:
            def compete(n,base,intent):
                with auth_request(competitor): return request(competitor,"concurrent",n,base,intent)
            def wait_blocked(pending):
                limit=time.monotonic()+4
                while db.info.backend_pid not in admin.execute("select pg_blocking_pids(%s)",(competitor.info.backend_pid,)).fetchone()[0]:
                    if pending.done() or time.monotonic()>limit: raise AssertionError("Concurrent Calendar operation did not wait on the board lock")
                    time.sleep(0.02)
            with auth_request(db):
                assert request(db,"concurrent",8400,1,command())==("applied",2)
                pending=pool.submit(compete,8401,1,command())
                wait_blocked(pending)
            assert pending.result(timeout=5)==("conflict",2)
            with auth_request(db):
                assert row(db,"concurrent")[0]["revision"]==1 and row(db,"concurrent")[0]["payload"]=={"done":False}
                assert request(db,"concurrent",8402,2,command("set_schedule_done",row_base=1,on=True))==("applied",3)
                pending=pool.submit(compete,8403,2,command("remove_schedule",row_base=1))
                wait_blocked(pending)
            assert pending.result(timeout=5)==("conflict",3)
            with auth_request(db):
                current=row(db,"concurrent")[0]
                assert current["revision"]==2 and not current["removed"] and current["payload"]=={"done":True}
                assert request(db,"concurrent",8400,1,command())==("replayed",2)
                assert row(db,"concurrent")[0]==current
    print("PASS A2C Calendar scheduling: exact civil-day creation, complete/reopen, retained removal/re-add, original extensions and project data, scoped projection, invalid identity holds, real row fences, replay, concurrent conflicts and full rollback")


def check_special_first_use(admin,connect):
    """First-use original documents and atomic transfer, on isolated boards."""
    from concurrent.futures import ThreadPoolExecutor
    import time
    prefix="mixed-special-first-"
    absent=object()
    card={"id":ITEM,"name":"First-use fixture","extension":{"keep":True}}
    source_note={"id":"historical-source","t":"  "+"Historical text\n"*400+"  ","day":"2026-12-31",
                 "loc":"  Historical place "+"x"*160,"extension":{"private":"SYNTHETIC_RETAINED_SOURCE"}}
    sibling={"id":"sibling","t":"Keep sibling","extension":{"keep":True}}
    inbox_original={"items":[sibling,source_note],"u":7,"extension":{"keep":True}}
    timeline_original={"notes":[],"u":8,"extension":{"keep":True}}
    def seed(name,timeline=absent,inbox=absent,removed=None,owner=FIRST):
        board=prefix+name
        admin.execute("insert into public.weekly_focus_inventory(user_id,board_id,apps) values(%s,%s,%s::jsonb)",(owner,board,json.dumps([card])))
        records=[(ITEM,{"subtasks":[],"notes":"Keep original project"}),("__board",{"meta":{"keep":True},"u":5})]
        if timeline is not absent: records.append(("__timeline",timeline))
        if inbox is not absent: records.append(("__inbox",inbox))
        for key,payload in records:
            admin.execute("insert into public.weekly_focus_entries(user_id,board_id,item_key,payload) values(%s,%s,%s,%s::jsonb)",(owner,board,key,json.dumps(payload)))
        if removed:
            # Disposable retained-row fixture only, before enrollment. The
            # ordinary-write fence intentionally resets this column.
            assert not admin.execute("select 1 from wf_revision_private.enrollment where user_id=%s and board_id=%s",(owner,board)).fetchall()
            admin.execute("alter table public.weekly_focus_entries disable trigger zz_wf_revision_fence")
            admin.execute("update public.weekly_focus_entries set removed=true where user_id=%s and board_id=%s and item_key=%s",(owner,board,removed))
            admin.execute("alter table public.weekly_focus_entries enable trigger zz_wf_revision_fence")
        admin.execute("insert into wf_revision_private.enrollment values(%s,%s,%s)",(owner,board,EPOCH))
        admin.execute("insert into wf_revision_private.inventory(user_id,board_id,revision,created,projects) values(%s,%s,1,true,%s::jsonb)",(owner,board,json.dumps({ITEM:card})))
    with admin.transaction():
        for name in ("empty","batch","absent-source","fence","concurrent"): seed(name)
        seed("absent-source",inbox=inbox_original,owner=SECOND)
        for name in ("move","rollback"): seed(name,inbox=inbox_original)
        seed("malformed-timeline",timeline={"notes":{},"u":8},inbox=inbox_original)
        seed("malformed-inbox",inbox={"items":{},"u":7})
        seed("removed-timeline",timeline=timeline_original,inbox=inbox_original,removed="__timeline")
        seed("removed-inbox",inbox=inbox_original,removed="__inbox")
        seed("source-clock",inbox={**inbox_original,"u":9007199254740990})
        seed("target-clock",timeline={**timeline_original,"u":9007199254740990},inbox=inbox_original)
        seed("collision",timeline={"notes":[{"id":str(UUID(int=7100)),"t":"Keep destination","ts":"2026-12-08","done":False,"loc":""}],"u":8},inbox=inbox_original)
    def change(db,name,n,base,intent,epoch=EPOCH):
        return db.execute("select * from public.wf_rev_change_ancillary(%s,%s,%s,%s,%s::jsonb)",(prefix+name,epoch,UUID(int=n),base,json.dumps(intent))).fetchone()
    def state(db,name):
        return db.execute("select payload->'specialState' from public.wf_rev_read_ancillary(%s)",(prefix+name,)).fetchone()[0]
    def saved(db,name,key):
        return db.execute("select revision,payload,removed from public.weekly_focus_entries where user_id=%s and board_id=%s and item_key=%s",(FIRST,prefix+name,key)).fetchone()
    def snapshot(name):
        board=prefix+name
        return (admin.execute("select to_jsonb(e) from public.weekly_focus_entries e where user_id=%s and board_id=%s order by item_key",(FIRST,board)).fetchall(),
                admin.execute("select to_jsonb(i) from wf_revision_private.inventory i where user_id=%s and board_id=%s",(FIRST,board)).fetchall(),
                admin.execute("select to_jsonb(r) from wf_revision_private.receipts r where user_id=%s and board_id=%s order by operation",(FIRST,board)).fetchall(),
                admin.execute("select to_jsonb(h) from public.weekly_focus_history h where user_id=%s and board_id=%s order by id",(FIRST,board)).fetchall())
    note={"kind":"append_timeline","id":str(UUID(int=7001)),"text":"First timeline note"}
    item={"kind":"append_inbox","id":str(UUID(int=7002)),"text":"First inbox item"}
    batch={"kind":"append_inbox_batch","id":str(UUID(int=7003)),"items":[
        {"id":str(UUID(int=7003)),"text":"Batch first"},{"id":str(UUID(int=7004)),"text":"Batch second"}]}
    move={"kind":"move_inbox_to_timeline","id":source_note["id"]}
    empty_state={"timeline":{"revision":0,"items":[]},"inbox":{"revision":0,"items":[]}}
    with connect("authenticator") as db:
        with auth_request(db):
            assert state(db,"empty")==empty_state
            assert db.execute("select payload from public.wf_rev_read_special_details(%s)",(prefix+"empty",)).fetchone()==({"timeline":[],"inbox":[]},)
            assert saved(db,"empty","__timeline") is None and saved(db,"empty","__inbox") is None
            denied(db,"select wf_revision_private.timeline_inbox_insert_ok('__timeline','{}')")
            assert change(db,"empty",7000,1,{**note,"items":[]})==("refused",None)
            assert change(db,"empty",7000,1,note,epoch=UUID(int=1))==("refused",None)
            assert saved(db,"empty","__timeline") is None
            unchanged=db.execute("select to_jsonb(e) from public.weekly_focus_entries e where board_id=%s order by item_key",(prefix+"empty",)).fetchall()
            before_minute=db.execute("select to_char(statement_timestamp() at time zone 'Asia/Tokyo','YYYY-MM-DD\"T\"HH24:MI')").fetchone()[0]
            assert change(db,"empty",7001,1,note)==("applied",2)
            assert change(db,"empty",7001,1,note)==("replayed",2)
            timeline=saved(db,"empty","__timeline")
            assert timeline[0]==1 and timeline[2] is False and set(timeline[1])=={"notes","u"} and timeline[1]["u"]>0
            after_minute=db.execute("select to_char(statement_timestamp() at time zone 'Asia/Tokyo','YYYY-MM-DD\"T\"HH24:MI')").fetchone()[0]
            assert timeline[1]["notes"][0]["ts"] in (before_minute,after_minute)
            assert timeline[1]["notes"]==[{"id":note["id"],"t":note["text"],"ts":timeline[1]["notes"][0]["ts"],"done":False,"loc":""}]
            assert change(db,"empty",7002,1,item)==("conflict",2)
            assert saved(db,"empty","__inbox") is None
            assert change(db,"empty",7002,2,item)==("applied",3)
            assert change(db,"empty",7002,2,item)==("replayed",3)
            inbox=saved(db,"empty","__inbox")
            assert inbox[0]==1 and inbox[2] is False and set(inbox[1])=={"items","u"}
            assert inbox[1]["items"]==[{"id":item["id"],"t":item["text"]}]
            assert state(db,"empty")=={"timeline":{"revision":1,"items":[{"id":note["id"],"done":False}]},"inbox":{"revision":1,"items":[{"id":item["id"]}]}}
            assert db.execute("select to_jsonb(e) from public.weekly_focus_entries e where board_id=%s and item_key not in ('__timeline','__inbox') order by item_key",(prefix+"empty",)).fetchall()==unchanged
            assert change(db,"batch",7003,1,batch)==("applied",2)
            assert change(db,"batch",7003,1,batch)==("replayed",2)
            batch_row=saved(db,"batch","__inbox")
            assert batch_row[0]==1 and batch_row[1]["items"]==[{"id":x["id"],"t":x["text"]} for x in batch["items"]]
            assert saved(db,"batch","__timeline") is None
            assert change(db,"move",7010,1,move)==("applied",2)
            assert change(db,"move",7010,1,move)==("replayed",2)
            moved=saved(db,"move","__timeline")
            assert moved[0]==1 and set(moved[1])=={"notes","u"}
            assert moved[1]["notes"]==[{"id":str(UUID(int=7010)),"t":source_note["t"],"ts":source_note["day"],"done":False,"loc":source_note["loc"]}]
            remaining=saved(db,"move","__inbox")
            assert remaining[0]==2 and remaining[1]["items"]==[sibling] and remaining[1]["extension"]==inbox_original["extension"]
            assert remaining[1]["u"]>inbox_original["u"]
            assert change(db,"move",7011,2,move)==("blocked",2)
            assert change(db,"absent-source",7012,1,move)==("blocked",1)
            assert saved(db,"absent-source","__timeline") is None and saved(db,"absent-source","__inbox") is None
            for name,key in (("malformed-timeline","timeline"),("malformed-inbox","inbox"),("removed-timeline","timeline"),("removed-inbox","inbox")):
                assert state(db,name)[key] is None
                assert db.execute("select payload from public.wf_rev_read_special_details(%s)",(prefix+name,)).fetchone()[0][key] is None
        for n,name in enumerate(("malformed-timeline","malformed-inbox","removed-timeline","removed-inbox","source-clock","target-clock","collision"),7100):
            before=snapshot(name)
            with auth_request(db):
                operation=7100 if name=="collision" else n
                assert change(db,name,operation,1,move)==("blocked",1),name
                if name in ("malformed-timeline","removed-timeline"):
                    assert change(db,name,n+30,1,note)==("blocked",1)
                if name in ("malformed-inbox","removed-inbox"):
                    assert change(db,name,n+30,1,item)==("blocked",1)
            assert snapshot(name)==before,name
        assert admin.execute("select retained from wf_revision_private.receipts where user_id=%s and board_id=%s and operation=%s",(FIRST,prefix+"move",UUID(int=7010))).fetchone()==({"key":"__inbox","record":source_note,"position":1,"destination":str(UUID(int=7010))},)
        # Actual INSERT fence, with a real authenticated subject and writer
        # authority. A zero-row RLS no-op cannot stand in for this assertion.
        admin.execute("""
          CREATE FUNCTION public.fixture_special_insert(p_board text,p_key text,p_payload jsonb)
          RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
          DECLARE actor uuid:=wf_revision_private.subject(); n integer;
          BEGIN
            IF actor IS NULL OR NOT EXISTS(SELECT FROM public.weekly_focus_entries e
              WHERE e.user_id=actor AND e.board_id=p_board AND e.item_key='__board') THEN RAISE EXCEPTION 'Fixture subject unavailable'; END IF;
            INSERT INTO public.weekly_focus_entries(user_id,board_id,item_key,payload) VALUES(actor,p_board,p_key,p_payload);
            GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
          END $$;
          REVOKE ALL ON FUNCTION public.fixture_special_insert(text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
          ALTER FUNCTION public.fixture_special_insert(text,text,jsonb) OWNER TO wf_revision_writer;
          GRANT EXECUTE ON FUNCTION public.fixture_special_insert(text,text,jsonb) TO authenticated;
        """)
        before=snapshot("fence")
        forged_note={"id":str(UUID(int=7150)),"t":"Fixture","ts":"2026-12-08","done":False,"loc":""}
        try:
            with auth_request(db):
                for key,payload in (("__timeline",{"notes":[],"u":1}),
                    ("__timeline",{"notes":[forged_note],"u":1,"extra":"not allowed"}),
                    ("__timeline",{"notes":[{**forged_note,"done":True}],"u":1}),
                    ("__timeline",{"notes":[{k:v for k,v in forged_note.items() if k!="loc"}],"u":1}),
                    ("__timeline",{"notes":[forged_note,forged_note],"u":1}),
                    ("__inbox",{"items":[],"u":1}),
                    ("__inbox",{"items":[{"id":str(UUID(int=7150)),"t":"Fixture","day":"2026-12-08"}],"u":1}),
                    ("__inbox",{"items":[{"id":str(UUID(int=7150)),"t":"Fixture"}],"u":0})):
                    try:
                        with db.transaction(): db.execute("select public.fixture_special_insert(%s,%s,%s::jsonb)",(prefix+"fence",key,json.dumps(payload)))
                    except InsufficientPrivilege as exc:
                        assert "Only exact populated Timeline/Inbox creation is admitted" in str(exc),str(exc)
                    else: raise AssertionError("Invalid first-use document passed the INSERT fence")
        finally:
            admin.execute("drop function public.fixture_special_insert(text,text,jsonb)")
        assert snapshot("fence")==before
        # Suppress the second write only after proving the new Timeline is
        # visible in this transaction. The writer must raise and undo both.
        admin.execute("""
          CREATE FUNCTION public.fixture_skip_first_use_inbox() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
          BEGIN
            IF NEW.board_id='mixed-special-first-rollback' AND NEW.item_key='__inbox' THEN
              IF NOT EXISTS(SELECT FROM public.weekly_focus_entries e WHERE e.user_id=NEW.user_id AND e.board_id=NEW.board_id AND e.item_key='__timeline') THEN
                RAISE EXCEPTION 'Fixture source update preceded destination insert';
              END IF;
              RETURN NULL;
            END IF; RETURN NEW;
          END $$;
          CREATE TRIGGER zzzz_fixture_skip_first_use_inbox BEFORE UPDATE ON public.weekly_focus_entries
            FOR EACH ROW EXECUTE FUNCTION public.fixture_skip_first_use_inbox();
        """)
        before=snapshot("rollback")
        try:
            with auth_request(db):
                try:
                    with db.transaction(): change(db,"rollback",7160,1,move)
                except RaiseException as exc:
                    assert "Timeline/Inbox record change not confirmed" in str(exc),str(exc)
                else: raise AssertionError("Interrupted transfer did not roll back")
        finally:
            admin.execute("drop trigger zzzz_fixture_skip_first_use_inbox on public.weekly_focus_entries")
            admin.execute("drop function public.fixture_skip_first_use_inbox()")
        assert snapshot("rollback")==before
        with auth_request(db):
            assert change(db,"rollback",7160,1,move)==("applied",2)
            assert change(db,"rollback",7160,1,move)==("replayed",2)
        # Two first-use attempts at the same board revision serialize. The
        # loser is an ordinary conflict and cannot overwrite the first row.
        with connect("authenticator") as competitor, ThreadPoolExecutor(max_workers=1) as pool:
            second_note={**note,"id":str(UUID(int=7171)),"text":"Competing first note"}
            def compete():
                with auth_request(competitor): return change(competitor,"concurrent",7171,1,second_note)
            with auth_request(db):
                assert change(db,"concurrent",7170,1,note)==("applied",2)
                pending=pool.submit(compete)
                limit=time.monotonic()+4
                while db.info.backend_pid not in admin.execute("select pg_blocking_pids(%s)",(competitor.info.backend_pid,)).fetchone()[0]:
                    if pending.done() or time.monotonic()>limit: raise AssertionError("Concurrent first-use did not wait on the board lock")
                    time.sleep(0.02)
            assert pending.result(timeout=5)==("conflict",2)
            with auth_request(db):
                assert saved(db,"concurrent","__timeline")[0]==1
                assert len(saved(db,"concurrent","__timeline")[1]["notes"])==1
                assert change(db,"concurrent",7170,1,note)==("replayed",2)
                assert change(db,"concurrent",7171,2,second_note)==("applied",3)
                assert saved(db,"concurrent","__timeline")[0]==2
        with auth_request(db,SECOND):
            assert not db.execute("select * from public.wf_rev_read_special_details(%s)",(prefix+"empty",)).fetchall()
            assert change(db,"empty",7180,1,note)==("refused",None)
        for role in ("anon","service_role"):
            with auth_request(db,role=role):
                denied(db,"select * from public.wf_rev_change_ancillary(%s,%s,%s,1,%s::jsonb)",(prefix+"fence",EPOCH,UUID(int=7181),json.dumps(note)))
    print("PASS A2C Timeline/Inbox first use: exact absent-row creation, missing/removed distinction, historical transfer preservation, receipt replay, concurrent conflict, INSERT fence and complete rollback")


def check_goal_chat_attachments(admin,connect):
    """Source-bound goal references; all records are disposable synthetic data."""
    board="mixed-goal-chat"
    other=board+"-other"
    card={"id":ITEM,"name":"Chat attachment fixture","extension":{"retain":True}}
    def chat(id,url,title="Saved source",**outer):
        return {"r":{"id":id,"t":title,"url":url,"u":7,"fold":"Keep folder",
                     "note":"SYNTHETIC_SOURCE_NOTE","extension":{"retain":True}},"u":9,**outer}
    sources={
        "web":chat("web","https://example.invalid/chat-source","  Original saved title  "),
        "chat":chat("chat","https://claude.ai/chat/synthetic","Claude conversation"),
        "code":chat("code","https://www.claude.ai/code/synthetic","Code session"),
        "code-host":chat("code-host","https://code.claude.com/synthetic",""),
        "code-lookalike":chat("code-lookalike","https://code.claude.com.evil.invalid/synthetic","Lookalike remains web"),
        "chat-lookalike":chat("chat-lookalike","https://claude.ai.evil.invalid/synthetic","Lookalike also web"),
        "long-title":chat("long-title","https://example.invalid/long-title","Long title "*30),
        "max-revision":chat("max-revision","https://example.invalid/max-revision","Read-only source at maximum revision"),
        "duplicate-url":chat("duplicate-url","https://example.invalid/chat-source","Another source with same destination"),
        "trash":chat("trash","https://example.invalid/trash"),
        "unsafe":chat("unsafe","javascript:alert(1)"),
        "missing-url":chat("missing-url",""),
        "bad-title":chat("bad-title","https://example.invalid/bad-title",{"invalid":True}),
        "control-title":chat("control-title","https://example.invalid/control-title","Bad\nTitle"),
    }
    sources["trash"]["del"]=True
    old_link={"id":"old-reference","kind":"web","t":"Keep original","url":"https://example.invalid/old","off":True,"extension":{"retain":True}}
    original={"meta":{"goals":[{"id":"go_source","name":"Source goal","ord":8,"links":[old_link],"extension":{"retain":True}},
                {"id":"go_other","name":"Other goal","ord":11}],"cord":list(sources),"cchats":[],"retain":{"unknown":True}},
              "targetOrder":[ITEM],"u":5,"extension":{"retain":True}}
    def seed(owner,name,document,records,removed=None):
        admin.execute("insert into public.weekly_focus_inventory(user_id,board_id,apps) values(%s,%s,%s::jsonb)",
                      (owner,name,json.dumps([card])))
        for key,payload in [(ITEM,{"subtasks":[],"notes":"Keep project"}),("__board",document),*records]:
            admin.execute("insert into public.weekly_focus_entries(user_id,board_id,item_key,payload) values(%s,%s,%s,%s::jsonb)",
                          (owner,name,key,json.dumps(payload)))
        # The ordinary-write fence resets these columns. Seed retained
        # boundary evidence only in this disposable, not-yet-enrolled
        # fixture, then restore the real trigger before every tested action.
        if removed or any(key=="__c:max-revision" for key,_ in records):
            assert not admin.execute("select 1 from wf_revision_private.enrollment where user_id=%s and board_id=%s",(owner,name)).fetchall()
            admin.execute("alter table public.weekly_focus_entries disable trigger zz_wf_revision_fence")
            if removed:
                admin.execute("update public.weekly_focus_entries set removed=true where user_id=%s and board_id=%s and item_key=%s",(owner,name,removed))
            admin.execute("update public.weekly_focus_entries set revision=9007199254740991 where user_id=%s and board_id=%s and item_key='__c:max-revision'",(owner,name))
            admin.execute("alter table public.weekly_focus_entries enable trigger zz_wf_revision_fence")
        admin.execute("insert into wf_revision_private.enrollment values(%s,%s,%s)",(owner,name,EPOCH))
        admin.execute("insert into wf_revision_private.inventory(user_id,board_id,revision,created,projects) values(%s,%s,1,true,%s::jsonb)",
                      (owner,name,json.dumps({ITEM:card})))
    with admin.transaction():
        seed(FIRST,board,original,[("__c:"+id,payload) for id,payload in sources.items()])
        foreign=chat("foreign","https://example.invalid/foreign")
        seed(SECOND,board,{"meta":{"goals":[],"cord":["foreign"]}},[("__c:foreign",foreign)])
        seed(FIRST,other,{"meta":{"goals":[],"cord":["elsewhere"]}},[("__c:elsewhere",chat("elsewhere","https://example.invalid/elsewhere"))])
        for suffix,document,payload,removed in (
            ("inline",{"meta":{"goals":original["meta"]["goals"],"cord":["source"],"cchats":[{"id":"source","t":"Ambiguous inline"}]}},
             chat("source","https://example.invalid/inline"),None),
            ("malformed",{"meta":{"goals":original["meta"]["goals"],"cord":["source"]}},
             chat("wrong-id","https://example.invalid/malformed"),None),
            ("removed",{"meta":{"goals":original["meta"]["goals"],"cord":["source"]}},
             chat("source","https://example.invalid/removed"),"__c:source"),
        ):
            seed(FIRST,board+"-"+suffix,document,[("__c:source",payload)],removed)
    def snapshot():
        return admin.execute("select to_jsonb(e) from public.weekly_focus_entries e where board_id like 'mixed-goal-chat%' and item_key<>'__board' order by user_id,board_id,item_key").fetchall()
    sources_before=snapshot()
    def saved(db,key="__board",name=board):
        return db.execute("select revision,payload from public.weekly_focus_entries where user_id=%s and board_id=%s and item_key=%s",(FIRST,name,key)).fetchone()
    def intent(id="web",n=6000,revision=1):
        return {"kind":"attach_goal_chat","id":"go_source","link":"gl_"+str(UUID(int=n)),"source":"__c:"+id,"sourceRevision":revision}
    def apply(db,n,base,change,name=board,epoch=EPOCH):
        return db.execute("select * from public.wf_rev_change_ancillary(%s,%s,%s,%s,%s::jsonb)",
                          (name,epoch,UUID(int=n),base,json.dumps(change))).fetchone()
    expected=json.loads(json.dumps(original))
    first=intent()
    with connect("authenticator") as db:
        with auth_request(db):
            assert db.execute("select mode from public.wf_rev_read_scope(%s)",(board,)).fetchone()==("mixed",)
            denied(db,"select wf_revision_private.goal_chat_link('__c:web','{}','x')")
            denied(db,"select wf_revision_private.goal_chat_attachment_ok(%s,%s,'{}','{}')",(FIRST,board))
            for n,bad in enumerate((
                {**first,"source":"__v:web"},{**first,"source":"__c:"},{**first,"source":"__c:web\n"},
                {**first,"sourceRevision":0},{**first,"sourceRevision":-1},{**first,"sourceRevision":1.5},
                {**first,"sourceRevision":"1"},{**first,"sourceRevision":9007199254740992},
                {**first,"url":"https://example.invalid/forged"},{**first,"name":"Forged title"},{**first,"cid":"forged"},
                {k:v for k,v in first.items() if k!="sourceRevision"},
            ),6100):
                assert apply(db,n,1,bad)==("refused",None),bad
            for n,id in enumerate(("foreign","elsewhere","missing","trash","unsafe","missing-url","bad-title","control-title"),6120):
                assert apply(db,n,1,intent(id,n))==("blocked",1),id
            assert apply(db,6130,1,{**first,"sourceRevision":2})==("blocked",1)
            assert apply(db,6131,1,first,epoch=UUID(int=1))==("refused",None)
            for n,suffix in enumerate(("inline","malformed","removed"),6132):
                assert apply(db,n,1,intent("source",n),name=board+"-"+suffix)==("blocked",1),suffix
            assert saved(db)==(1,original)
            base=1
            for n,id,kind,title in (
                (6000,"web","web","Original saved title"),
                (6001,"chat","chat","Claude conversation"),
                (6002,"code","code","Code session"),
                (6003,"code-host","code","Claude Code session"),
                (6004,"code-lookalike","web","Lookalike remains web"),
                (6005,"chat-lookalike","web","Lookalike also web"),
                (6006,"long-title","web",sources["long-title"]["r"]["t"].strip()[:120]),
                (6007,"max-revision","web","Read-only source at maximum revision"),
            ):
                command=intent(id,n,9007199254740991 if id=="max-revision" else 1)
                assert apply(db,n,base,command)==("applied",base+1)
                assert apply(db,n,base,command)==("replayed",base+1)
                expected["meta"]["goals"][0]["links"].append({"id":command["link"],"kind":kind,"t":title,"url":sources[id]["r"]["url"],"cid":id})
                base+=1
                assert saved(db)==(base,expected)
            assert apply(db,6140,base,intent("duplicate-url",6140))==("blocked",base)
            assert apply(db,6141,base,intent("web",6141))==("blocked",base)
            assert apply(db,6142,base-1,intent("web",6142))==("conflict",base)
            assert apply(db,6000,1,{**first,"sourceRevision":2})==("id-reused",base)
            # Linked destinations remain held in the ordinary link editor.
            assert apply(db,6143,base,{"kind":"edit_goal_link","id":"go_source","link":first["link"],
              "name":"Forged rewrite","url":"https://example.invalid/rewritten"})==("blocked",base)
        assert snapshot()==sources_before
        # The source-bound independent fence refuses fabricated identity,
        # title, destination, kind, extra fields, duplicate source and sibling edits.
        def fence(old,new,owner=FIRST,name=board):
            return admin.execute("select wf_revision_private.goal_chat_attachment_ok(%s,%s,%s::jsonb,%s::jsonb)",
                                 (owner,name,json.dumps(old),json.dumps(new))).fetchone()[0]
        just_first=json.loads(json.dumps(original))
        just_first["meta"]["goals"][0]["links"].append(expected["meta"]["goals"][0]["links"][1])
        assert fence(original,just_first)
        assert not admin.execute("select wf_revision_private.goal_aux_change_ok(%s::jsonb,%s::jsonb)",(json.dumps(original),json.dumps(just_first))).fetchone()[0]
        for field,value in (("cid","foreign"),("t","Forged title"),("url","https://example.invalid/forged"),("kind","code"),("extra","not permitted")):
            forged=json.loads(json.dumps(just_first));forged["meta"]["goals"][0]["links"][-1][field]=value
            assert not fence(original,forged),(field,value)
        forged=json.loads(json.dumps(just_first));forged["meta"]["goals"][1]["name"]="Unexpected rewrite"
        assert not fence(original,forged)
        forged=json.loads(json.dumps(just_first));forged["meta"]["goals"][0]["links"][0]["extension"]={}
        assert not fence(original,forged)
        assert not fence(original,just_first,SECOND)
        assert not fence(original,just_first,name=other)
        duplicate=json.loads(json.dumps(expected));duplicate["meta"]["goals"][0]["links"].append({**just_first["meta"]["goals"][0]["links"][-1],"id":"gl_"+str(UUID(int=6144))})
        assert not fence(expected,duplicate)
        # Exercise the actual protected table trigger as the isolated writer,
        # while preserving the real authenticator/authenticated request scope.
        # Direct SET ROLE from fixture_admin makes subject() NULL and would
        # update zero rows under RLS without ever reaching the row fence.
        forged=json.loads(json.dumps(expected));forged["meta"]["goals"][0]["links"].append({"id":"gl_"+str(UUID(int=6145)),"kind":"web","t":"Forged","url":"https://example.invalid/forged","cid":"foreign"})
        protected_before=admin.execute("select to_jsonb(e) from public.weekly_focus_entries e where user_id=%s and board_id=%s and item_key='__board'",(FIRST,board)).fetchone()
        admin.execute("""
          CREATE FUNCTION public.fixture_goal_attachment_forge(p_board text,p_payload jsonb)
          RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
          DECLARE actor uuid:=wf_revision_private.subject(); visible integer; changed integer;
          BEGIN
            SELECT count(*) INTO visible FROM public.weekly_focus_entries e
              WHERE e.user_id=actor AND e.board_id=p_board AND e.item_key='__board';
            IF actor IS NULL OR visible<>1 THEN
              RAISE EXCEPTION 'Fixture did not reach the protected board row';
            END IF;
            UPDATE public.weekly_focus_entries SET payload=p_payload
              WHERE user_id=actor AND board_id=p_board AND item_key='__board';
            GET DIAGNOSTICS changed=ROW_COUNT;
            RETURN changed;
          END $$;
          REVOKE ALL ON FUNCTION public.fixture_goal_attachment_forge(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
          ALTER FUNCTION public.fixture_goal_attachment_forge(text,jsonb) OWNER TO wf_revision_writer;
          GRANT EXECUTE ON FUNCTION public.fixture_goal_attachment_forge(text,jsonb) TO authenticated;
        """)
        try:
            with auth_request(db):
                try:
                    with db.transaction():
                        db.execute("select public.fixture_goal_attachment_forge(%s,%s::jsonb)",(board,json.dumps(forged)))
                except InsufficientPrivilege as exc:
                    assert "Goal identity, order and other fields must remain unchanged" in str(exc),str(exc)
                else:
                    raise AssertionError("Forged source attachment bypassed the protected board fence")
        finally:
            admin.execute("drop function public.fixture_goal_attachment_forge(text,jsonb)")
        assert admin.execute("select to_jsonb(e) from public.weekly_focus_entries e where user_id=%s and board_id=%s and item_key='__board'",(FIRST,board)).fetchone()==protected_before
        with auth_request(db):
            # A newer source cannot be substituted into a retained selection.
            edit={"kind":"edit_record","id":"__c:web","field":"url","value":"https://example.invalid/changed-source"}
            assert apply(db,6150,base,edit)==("applied",base+1);base+=1
            assert apply(db,6151,base,intent("web",6151,1))==("blocked",base)
            assert apply(db,6152,base,intent("web",6152,2))==("blocked",base)  # duplicate cid despite new URL
            assert apply(db,6000,1,first)==("replayed",2)
            assert apply(db,6153,base,{"kind":"trash_record","id":"__c:web"})==("applied",base+1);base+=1
            assert apply(db,6000,1,first)==("replayed",2)
            original_source=saved(db,"__c:web")
            before_detach=saved(db)[1]
            remove={"kind":"remove_goal_link","id":"go_source","link":first["link"]}
            assert apply(db,6154,base,remove)==("applied",base+1);base+=1
            assert saved(db,"__c:web")==original_source
            detached=saved(db)[1]
            assert detached["meta"]["goals"][0]["links"]==[l for l in before_detach["meta"]["goals"][0]["links"] if l["id"]!=first["link"]]
            assert detached["meta"]["goals"][1:]==before_detach["meta"]["goals"][1:]
            assert apply(db,6000,1,first)==("replayed",2)
            assert saved(db)[1]==detached
            denied(db,"update public.weekly_focus_entries set payload='{}' where board_id=%s",(board,))
        with auth_request(db,SECOND):
            assert apply(db,6160,1,first)==("blocked",1)
            assert not db.execute("select * from public.wf_rev_read_record_editor(%s,'__c:web')",(board,)).fetchall()
        for role in ("anon","service_role"):
            with auth_request(db,role=role):
                denied(db,"select * from public.wf_rev_change_ancillary(%s,%s,%s,1,%s::jsonb)",(board,EPOCH,UUID(int=6161),json.dumps(first)))
    receipt=admin.execute("select intent,retained from wf_revision_private.receipts where user_id=%s and board_id=%s and operation=%s",(FIRST,board,UUID(int=6000))).fetchone()
    assert receipt==(["ancillary-v1",1,first],{"goal":"go_source","source":"__c:web","sourceRevision":1})
    assert "SYNTHETIC_SOURCE_NOTE" not in json.dumps(receipt)
    assert admin.execute("select retained->'link' from wf_revision_private.receipts where user_id=%s and board_id=%s and operation=%s",(FIRST,board,UUID(int=6154))).fetchone()==(just_first["meta"]["goals"][0]["links"][-1],)
    print("PASS A2C saved Chat goal attachment: authoritative source, exact revisions/host kinds, independent row fence, duplicate holds, source preservation and replay after edit/Trash/detach")


def check_ordinary_lifecycle(admin,connect):
    """Exact candidate RPCs, real PostgreSQL transactions, no hosted writes."""
    new="ordinary-new"
    created=UUID(int=301)
    retired=UUID(int=302)
    def change(db,board,kind,op,owner=FIRST):
        return db.execute("select * from public.wf_rev_ordinary_lifecycle(%s,%s,%s)",
                          (board,kind,op)).fetchone()
    def result(db,board,kind,op,status,owner=FIRST):
        assert change(db,board,kind,op,owner)==(UUID(owner),board,op,status)
    def names(db):
        return {x[0] for x in db.execute("select * from public.wf_rev_list_inventory_boards()")}
    history=admin.execute("select to_jsonb(h) from public.weekly_focus_history h order by id").fetchall()
    existing=admin.execute("select to_jsonb(i) from public.weekly_focus_inventory i order by user_id,board_id").fetchall()
    with connect("authenticator") as db:
        with auth_request(db,role="anon"):
            denied(db,"select * from public.wf_rev_ordinary_lifecycle(%s,'create',%s)",(new,created))
            denied(db,"select * from public.wf_rev_list_inventory_boards()")
        with auth_request(db,role="service_role"):
            denied(db,"select * from public.wf_rev_ordinary_lifecycle(%s,'create',%s)",(new,created))
            denied(db,"select * from public.wf_rev_list_inventory_boards()")
        with auth_request(db,anonymous=True):
            assert change(db,new,"create",created)==(None,new,created,"refused")
            assert not names(db)
        with auth_request(db):
            denied(db,"select * from wf_revision_private.ordinary_boards")
            denied(db,"select * from wf_revision_private.ordinary_lifecycle(%s,'create',%s)",(new,created))
            for board in ("wf-code","my-week","my_week","__reserved"," invalid",""):
                result(db,board,"create",created,"refused")
            for board in (BOARD,"unsupported","incomplete","retired-evidence","pending-inbox","legacy"):
                result(db,board,"create",created,"held")
                result(db,board,"retire",retired,"held")
        # Lock contention must refuse the whole operation, not partially
        # create an inventory or registry record.
        with admin.transaction():
            admin.execute("lock table public.weekly_focus_inventory in row exclusive mode")
            with auth_request(db):
                try:
                    with db.transaction():
                        change(db,"ordinary-busy","create",UUID(int=303))
                except LockNotAvailable:
                    pass
                else:
                    raise AssertionError("ordinary lifecycle ignored concurrent table writer")
        assert not admin.execute("select 1 from public.weekly_focus_inventory where board_id='ordinary-busy'").fetchall()
        assert not admin.execute("select 1 from wf_revision_private.ordinary_boards where board_id='ordinary-busy'").fetchall()
        with auth_request(db):
            result(db,new,"create",created,"created")
            result(db,new,"create",created,"replayed")
            result(db,new,"create",UUID(int=304),"exists")
            assert new in names(db)
            assert db.execute("select * from public.wf_rev_read_scope(%s)",(new,)).fetchone()==(UUID(FIRST),new,None,1,"legacy")
            assert db.execute("select apps,study,office from public.weekly_focus_inventory where board_id=%s",(new,)).fetchone()==([],[],[])
        # A same-name board belonging to another account remains independent.
        with auth_request(db,SECOND):
            assert new not in names(db)
            result(db,new,"create",UUID(int=305),"created",SECOND)
        retained=admin.execute("select to_jsonb(i) from public.weekly_focus_inventory i where board_id=%s order by user_id",(new,)).fetchall()
        with auth_request(db):
            result(db,new,"retire",retired,"retired")
            result(db,new,"retire",retired,"replayed")
            result(db,new,"create",created,"held")
            result(db,new,"retire",UUID(int=306),"held")
            assert new not in names(db)
            assert db.execute("select * from public.wf_rev_read_scope(%s)",(new,)).fetchone()==(UUID(FIRST),new,None,1,"held")
            # Stale ordinary clients cannot resurrect or modify the retired
            # board through the existing public relations.
            denied(db,"insert into public.weekly_focus_entries(user_id,board_id,item_key) values(%s,%s,'app:stale')",(FIRST,new))
            denied(db,"update public.weekly_focus_inventory set apps='[]' where board_id=%s",(new,))
            denied(db,"delete from public.weekly_focus_inventory where board_id=%s",(new,))
            denied(db,"insert into public.weekly_focus_groups(user_id,board_id,id,name) values(%s,%s,'g','Group')",(FIRST,new))
        with auth_request(db,SECOND):
            assert new in names(db)
            assert db.execute("select * from public.wf_rev_read_scope(%s)",(new,)).fetchone()==(UUID(SECOND),new,None,1,"legacy")
        with auth_request(db,role="service_role"):
            denied(db,"insert into public.weekly_focus_entries(user_id,board_id,item_key) values(%s,%s,'app:service')",(FIRST,new))
        assert admin.execute("select to_jsonb(i) from public.weekly_focus_inventory i where board_id=%s order by user_id",(new,)).fetchall()==retained
        assert admin.execute("select to_jsonb(h) from public.weekly_focus_history h order by id").fetchall()==history
        assert admin.execute("select to_jsonb(i) from public.weekly_focus_inventory i where board_id<>%s order by user_id,board_id",(new,)).fetchall()==existing
        # No adoption of an old empty board or retirement after the new
        # board acquired real rows, groups, or retained history.
        admin.execute("insert into public.weekly_focus_inventory(user_id,board_id) values(%s,'ordinary-old-empty')",(FIRST,))
        with auth_request(db):
            result(db,"ordinary-old-empty","create",UUID(int=307),"exists")
            result(db,"ordinary-old-empty","retire",UUID(int=308),"held")
            for n,label in enumerate(("entry","group","history","inventory"),start=310):
                result(db,"ordinary-"+label,"create",UUID(int=n),"created")
        admin.execute("insert into public.weekly_focus_entries(user_id,board_id,item_key) values(%s,'ordinary-entry','app:keep')",(FIRST,))
        admin.execute("insert into public.weekly_focus_groups(user_id,board_id,id,name) values(%s,'ordinary-group','keep','Keep group')",(FIRST,))
        admin.execute("insert into public.weekly_focus_history(tbl,user_id,board_id,item_key,old_payload) values('weekly_focus_entries',%s,'ordinary-history','app:keep','{}')",(FIRST,))
        admin.execute("update public.weekly_focus_inventory set apps='[{\"id\":\"app:keep\"}]' where user_id=%s and board_id='ordinary-inventory'",(FIRST,))
        with auth_request(db):
            for n,label in enumerate(("entry","group","history","inventory"),start=320):
                result(db,"ordinary-"+label,"retire",UUID(int=n),"held")
                assert "ordinary-"+label in names(db)
    assert admin.execute("select count(*) from wf_revision_private.ordinary_boards where retire_operation is not null").fetchone()==(1,)
    print("PASS A2C ordinary lifecycle: explicit owner-scoped creation, atomic busy refusal, empty new-board retirement, no physical deletion, retained evidence, stale-writer fence and cross-owner isolation")


def check_wishlist_ownership(admin,connect):
    """Wishlist ownership on the original meta.wish; disposable synthetic data."""
    import time
    board="mixed-wishlist"
    card={"id":ITEM,"name":"Wishlist fixture"}
    cost_link={"dir":"in","id":"9","addr":None,"t0":"Milk x2","s0":"","v":"c1",
               "meta":{"source":"cost","budget_cap":300,"currency":"JPY","expense_id":None}}
    sent_link={"dir":"out","on":True,"pub":True,"st":"sent","owner":FIRST,"board":board}
    wishes=[
        {"id":"own","shop":"Daiso","t":"Batteries","at":5,"done":False,"extension":{"retain":True}},
        {"id":"cost_9","shop":"","t":"Milk x2","at":6,"done":False,"need":"","notes":"From Cost","ak":cost_link},
        {"id":"sent","shop":"Muji","t":"Pens","at":7,"done":False,"ak":sent_link},
        {"id":"withdrawn","shop":"","t":"Glue","at":8,"done":False,"ak":{"dir":"out","on":False,"pub":False,"st":"rejected"}},
        {"id":"migrated","t":"Old Life request","done":True,"doneAt":4,"need":"2026-11-01","notes":""},
        {"id":"broken","t":{"not":"text"}},
        {"id":"odd-link","shop":"","t":"Odd","at":9,"done":False,"ak":"in"},
    ]
    original={"meta":{"goals":[],"wish":wishes,"wishFlow":{"name":"Next run","stops":["Daiso"]},
                      "places":[{"id":"p1","name":"Daiso"}],"retain":{"unknown":True}},"targetOrder":[ITEM],"u":5}
    def seed(owner,name,document):
        admin.execute("insert into public.weekly_focus_inventory(user_id,board_id,apps) values(%s,%s,%s::jsonb)",
                      (owner,name,json.dumps([card])))
        for key,payload in [(ITEM,{"subtasks":[],"notes":"Keep project"}),("__board",document)]:
            admin.execute("insert into public.weekly_focus_entries(user_id,board_id,item_key,payload) values(%s,%s,%s,%s::jsonb)",
                          (owner,name,key,json.dumps(payload)))
        admin.execute("insert into wf_revision_private.enrollment values(%s,%s,%s)",(owner,name,EPOCH))
        admin.execute("insert into wf_revision_private.inventory(user_id,board_id,revision,created,projects) values(%s,%s,1,true,%s::jsonb)",
                      (owner,name,json.dumps({ITEM:card})))
    with admin.transaction():
        seed(FIRST,board,original)
        seed(SECOND,board,{"meta":{"wish":[{"id":"foreign","shop":"","t":"Foreign","at":1,"done":False}]}})
        seed(FIRST,board+"-dup",{"meta":{"wish":[wishes[0],wishes[0]]}})
        seed(FIRST,board+"-absent",{"meta":{"goals":[],"links":[]},"u":2})
        seed(FIRST,board+"-scalar",{"meta":{"wish":{"id":"own"}}})
    def saved(db,name=board,owner=FIRST):
        return db.execute("select revision,payload from public.weekly_focus_entries where user_id=%s and board_id=%s and item_key='__board'",(owner,name)).fetchone()
    def apply(db,n,base,change,name=board,epoch=EPOCH):
        return db.execute("select * from public.wf_rev_change_ancillary(%s,%s,%s,%s,%s::jsonb)",
                          (name,epoch,UUID(int=n),base,json.dumps(change))).fetchone()
    def read(db,name=board):
        return db.execute("select * from public.wf_rev_read_wishlist(%s)",(name,)).fetchone()
    with connect("authenticator") as db:
        with auth_request(db):
            assert db.execute("select mode from public.wf_rev_read_scope(%s)",(board,)).fetchone()==("mixed",)
            denied(db,"select wf_revision_private.wish_owner('{}')")
            denied(db,"select wf_revision_private.wish_apply('{}','{}',1)")
            row=read(db)
            assert row[:4]==(UUID(FIRST),board,EPOCH,1)
            view=lambda id,owner,t,shop="",done=False,need="",notes="":dict(id=id,owner=owner,t=t,shop=shop,done=done,need=need,notes=notes)
            assert row[4]=={"items":[view("own","wf","Batteries","Daiso"),view("cost_9","cost","Milk x2",notes="From Cost"),
                view("sent","sent","Pens","Muji"),view("withdrawn","wf","Glue"),
                view("migrated","wf","Old Life request",done=True,need="2026-11-01"),
                {"id":"broken","owner":"review"},{"id":"odd-link","owner":"review"}]},row[4]
            text=json.dumps(row[4])
            assert "retain" not in text and "budget_cap" not in text and "Next run" not in text and "not" not in text.replace("notes","")
            assert read(db,board+"-dup")[4]=={"items":None}
            assert read(db,board+"-scalar")[4]=={"items":None}
            assert read(db,board+"-absent")[4]=={"items":[]}
            assert read(db,"legacy") is None
            new_id=str(UUID(int=7001))
            for n,bad in enumerate((
                {"kind":"create_wish","id":"own-2","t":"x","shop":""},
                {"kind":"create_wish","id":new_id,"t":"","shop":""},
                {"kind":"create_wish","id":new_id,"t":" padded","shop":""},
                {"kind":"create_wish","id":new_id,"t":"x"*501,"shop":""},
                {"kind":"create_wish","id":new_id,"t":"x","shop":"s"*81},
                {"kind":"create_wish","id":new_id,"t":"x","shop":"","at":1},
                {"kind":"create_wish","id":new_id,"t":"x","shop":"","ak":{"dir":"out","on":True}},
                {"kind":"set_wish_shop","id":"own","shop":"a\nb"},
                {"kind":"set_wish_shop","id":"own","shop":None},
                {"kind":"edit_wish_detail","id":"own","need":"2026-02-30","notes":""},
                {"kind":"edit_wish_detail","id":"own","need":"soon","notes":""},
                {"kind":"edit_wish_detail","id":"own","need":"","notes":"bad\u0001"},
                {"kind":"edit_wish_detail","id":"own","need":""},
                {"kind":"set_wish_done","id":"own","on":"true"},
                {"kind":"set_wish_done","id":"own","on":True,"doneAt":1},
                {"kind":"remove_wish","id":"own","hide":True},
                {"kind":"set_wish_plan","id":"sent","shop":"Daiso"},
            ),7100):
                assert apply(db,n,1,bad)==("refused",None),bad
            for n,(id,change) in enumerate((
                ("cost_9",{"kind":"set_wish_done","on":True}),          # replies to Cost
                ("cost_9",{"kind":"remove_wish"}),                       # cancels at Cost
                ("sent",{"kind":"set_wish_shop","shop":"Daiso"}),        # Cost plan owns the shop
                ("broken",{"kind":"edit_wish_detail","need":"","notes":"x"}),
                ("odd-link",{"kind":"remove_wish"}),
                ("own",{"kind":"set_wish_shop","shop":"Daiso"}),         # no-op
                ("own",{"kind":"set_wish_done","on":False}),             # no-op
                ("migrated",{"kind":"edit_wish_detail","need":"2026-11-01","notes":""}),  # no-op
                ("missing",{"kind":"remove_wish"}),
            ),7130):
                assert apply(db,n,1,{**change,"id":id})==("blocked",1),(id,change)
            assert apply(db,7140,1,{"kind":"create_wish","id":new_id,"t":"x","shop":""},name=board+"-dup")==("blocked",1)
            assert apply(db,7141,1,{"kind":"remove_wish","id":"own"},name=board+"-scalar")==("blocked",1)
            assert apply(db,7142,1,{"kind":"remove_wish","id":"foreign"})==("blocked",1)
            assert apply(db,7143,1,{"kind":"remove_wish","id":"own"},epoch=UUID(int=1))==("refused",None)
            assert apply(db,7144,0,{"kind":"remove_wish","id":"own"})==("refused",None)
            assert saved(db)==(1,original)
            for key in ("own","cost_9"):
                denied(db,"""update public.weekly_focus_entries set payload=jsonb_set(payload,'{meta,wish,1,done}','true')
                  where user_id=%s and board_id=%s and item_key='__board'""",(FIRST,board))
            expected=json.loads(json.dumps(original))
            w={x["id"]:x for x in expected["meta"]["wish"]}
            before_ms=int(time.time()*1000)-5000
            commands=[
              ({"kind":"create_wish","id":new_id,"t":"Tape","shop":"Daiso"},None),
              ({"kind":"set_wish_shop","id":"own","shop":""},lambda: w["own"].update(shop="")),
              ({"kind":"edit_wish_detail","id":"own","need":"2026-12-31","notes":"Two\nlines"},lambda: w["own"].update(need="2026-12-31",notes="Two\nlines")),
              ({"kind":"set_wish_shop","id":"cost_9","shop":"Supermarket"},lambda: w["cost_9"].update(shop="Supermarket")),
              ({"kind":"edit_wish_detail","id":"cost_9","need":"2026-12-20","notes":""},lambda: w["cost_9"].update(need="2026-12-20",notes="")),
              ({"kind":"edit_wish_detail","id":"sent","need":"","notes":"Blue ink"},lambda: w["sent"].update(need="",notes="Blue ink")),
              ({"kind":"set_wish_done","id":"sent","on":True},"sent-done"),
              ({"kind":"set_wish_done","id":"withdrawn","on":True},"withdrawn-done"),
              ({"kind":"set_wish_done","id":"withdrawn","on":False},lambda: w["withdrawn"].update(done=False,doneAt=None)),
              ({"kind":"set_wish_done","id":"migrated","on":False},lambda: w["migrated"].update(done=False,doneAt=None)),
              ({"kind":"set_wish_shop","id":"withdrawn","shop":"Daiso"},lambda: w["withdrawn"].update(shop="Daiso")),
              ({"kind":"remove_wish","id":"own"},"own-removed"),
            ]
            for i,(change,_) in enumerate(commands):
                assert apply(db,7200+i,1+i,change)==("applied",2+i),change
            after_ms=int(time.time()*1000)+5000
            base=1+len(commands)
            assert apply(db,7200,1,commands[0][0])==("replayed",2)
            assert apply(db,7200,1,{**commands[0][0],"t":"Other"})==("id-reused",base)
            rev,actual=saved(db)
            assert rev==1+len(commands)
            got={x["id"]:x for x in actual["meta"]["wish"]}
            created=got[new_id]
            assert set(created)=={"id","shop","t","at","done"} and created["t"]=="Tape" and created["shop"]=="Daiso" and created["done"] is False
            assert before_ms<=created["at"]<=after_ms
            for _,effect in commands[1:]:
                if callable(effect): effect()
            assert got["sent"]["done"] is True and before_ms<=got["sent"]["doneAt"]<=after_ms
            w["sent"].update(done=True,doneAt=got["sent"]["doneAt"])
            removed=w.pop("own")
            expected["meta"]["wish"]=[w[x["id"]] for x in wishes if x["id"] in w]+[created]
            assert actual==expected,(actual,expected)
            assert got["cost_9"]["ak"]==cost_link and got["sent"]["ak"]==sent_link
            assert actual["meta"]["wishFlow"]==original["meta"]["wishFlow"] and actual["meta"]["retain"]=={"unknown":True}
            assert apply(db,7298,base-1,{"kind":"remove_wish","id":"sent"})==("conflict",base)
            assert apply(db,7299,base,{"kind":"create_wish","id":new_id,"t":"Again","shop":""})==("blocked",base)
            # A Cost request stays held for ticks/removal even after local edits.
            assert apply(db,7300,base,{"kind":"set_wish_done","id":"cost_9","on":True})==("blocked",base)
            assert apply(db,7301,1,{"kind":"create_wish","id":str(UUID(int=7002)),"t":"First","shop":""},name=board+"-absent")==("applied",2)
            absent=saved(db,board+"-absent")
            assert absent[1]["meta"]["links"]==[] and [x["t"] for x in absent[1]["meta"]["wish"]]==["First"]
            assert saved(db,owner=SECOND) is None
    assert saved(admin,owner=SECOND)[0]==1
    receipt=admin.execute("select retained from wf_revision_private.receipts where operation=%s",(UUID(int=7200+len(commands)-1),)).fetchone()[0]
    assert receipt=={"section":"wish","id":"own","previous":{**removed},"previousPresent":True,"position":0,"sectionPresent":True},receipt
    created_receipt=admin.execute("select retained from wf_revision_private.receipts where operation=%s",(UUID(int=7301),)).fetchone()[0]
    assert created_receipt["previousPresent"] is False and created_receipt["sectionPresent"] is False
    print("PASS A2C Wishlist ownership: board-owned add/shop/details/done/remove, Cost replies and Cost shop plans held, links and shop runs retained, exact clock fence, receipts and replay")
