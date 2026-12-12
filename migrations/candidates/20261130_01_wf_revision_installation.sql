-- A2B-11: UNAPPROVED HOSTED INSTALLATION CANDIDATE. DO NOT RUN ON GENERAL_APPS.
-- Rehearsal only. Replace the UNQUALIFIED fingerprint in a separately
-- approved migration only after reviewing the live catalog and compatibility.
-- No enrollment, copied live checklist, or activation is performed here.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $gate$
DECLARE expected text:='UNQUALIFIED';
BEGIN
 IF expected='UNQUALIFIED' THEN RAISE EXCEPTION 'A2B-11 candidate is not approved for installation'; END IF;
 IF current_setting('server_version_num')::int<160000 THEN RAISE EXCEPTION 'Unqualified PostgreSQL version'; END IF;
 IF to_regnamespace('wf_revision_private') IS NOT NULL OR EXISTS(SELECT FROM pg_roles WHERE rolname='wf_revision_writer')
    OR EXISTS(SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND left(p.proname,7)='wf_rev_')
 THEN RAISE EXCEPTION 'Revision installation identity already exists'; END IF;
 IF to_regclass('public.weekly_focus_entries') IS NULL OR to_regclass('public.weekly_focus_inventory') IS NULL
   OR to_regclass('public.weekly_focus_groups') IS NULL OR to_regclass('public.weekly_focus_group_apps') IS NULL
   OR to_regclass('public.weekly_focus_history') IS NULL OR to_regclass('auth.users') IS NULL
   OR to_regprocedure('auth.uid()') IS NULL OR to_regprocedure('auth.jwt()') IS NULL
   OR to_regprocedure('public.wf_keep_history()') IS NULL THEN RAISE EXCEPTION 'Required target objects absent'; END IF;
END $gate$;
LOCK TABLE public.weekly_focus_entries,public.weekly_focus_inventory,
 public.weekly_focus_groups,public.weekly_focus_group_apps,public.weekly_focus_history IN SHARE ROW EXCLUSIVE MODE;
DO $catalog$
DECLARE expected text:='UNQUALIFIED'; actual text;
BEGIN
 actual:=(SELECT md5(jsonb_build_object(
 'schemas',(SELECT jsonb_agg(jsonb_build_array(n.nspname,pg_get_userbyid(n.nspowner),n.nspacl::text) ORDER BY n.nspname)
   FROM pg_namespace n WHERE n.nspname IN ('public','auth')),
 'default_acl',(SELECT jsonb_agg(jsonb_build_array(pg_get_userbyid(d.defaclrole),coalesce(n.nspname,''),d.defaclobjtype,d.defaclacl::text)
   ORDER BY pg_get_userbyid(d.defaclrole),coalesce(n.nspname,''),d.defaclobjtype)
   FROM pg_default_acl d LEFT JOIN pg_namespace n ON n.oid=d.defaclnamespace
   WHERE d.defaclnamespace=0 OR n.nspname IN ('public','auth')),
 'incoming_foreign_keys',(SELECT jsonb_agg(jsonb_build_array(sn.nspname,s.relname,t.relname,x.conname,pg_get_constraintdef(x.oid),x.convalidated)
   ORDER BY sn.nspname,s.relname,t.relname,x.conname)
   FROM pg_constraint x JOIN pg_class s ON s.oid=x.conrelid JOIN pg_namespace sn ON sn.oid=s.relnamespace
   JOIN pg_class t ON t.oid=x.confrelid JOIN pg_namespace tn ON tn.oid=t.relnamespace
   WHERE x.contype='f' AND tn.nspname='public' AND t.relname IN ('weekly_focus_entries','weekly_focus_inventory','weekly_focus_groups','weekly_focus_group_apps','weekly_focus_history','akatsuki_requests','command_centre_active_team')),
 'relations',(SELECT jsonb_agg(jsonb_build_array(c.relname,c.relkind,c.relrowsecurity,c.relforcerowsecurity,pg_get_userbyid(c.relowner),c.relacl::text) ORDER BY c.relname)
   FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public' AND c.relname IN ('weekly_focus_entries','weekly_focus_inventory','weekly_focus_groups','weekly_focus_group_apps','weekly_focus_history','akatsuki_requests','command_centre_active_team')),
 'columns',(SELECT jsonb_agg(jsonb_build_array(c.relname,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,pg_get_expr(d.adbin,d.adrelid),a.attacl::text) ORDER BY c.relname,a.attnum)
   FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
   LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
   WHERE n.nspname='public' AND c.relname IN ('weekly_focus_entries','weekly_focus_inventory','weekly_focus_groups','weekly_focus_group_apps','weekly_focus_history','akatsuki_requests','command_centre_active_team')),
 'constraints',(SELECT jsonb_agg(jsonb_build_array(c.relname,x.conname,pg_get_constraintdef(x.oid),x.convalidated) ORDER BY c.relname,x.conname)
   FROM pg_constraint x JOIN pg_class c ON c.oid=x.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public' AND c.relname IN ('weekly_focus_entries','weekly_focus_inventory','weekly_focus_groups','weekly_focus_group_apps','weekly_focus_history','akatsuki_requests','command_centre_active_team')),
 'policies',(SELECT jsonb_agg(to_jsonb(p) ORDER BY tablename,policyname) FROM pg_policies p WHERE schemaname='public'
   AND tablename IN ('weekly_focus_entries','weekly_focus_inventory','weekly_focus_groups','weekly_focus_group_apps','weekly_focus_history','akatsuki_requests','command_centre_active_team')),
 'triggers',(SELECT jsonb_agg(jsonb_build_array(c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid),pg_get_functiondef(t.tgfoid),pg_get_userbyid(p.proowner),p.proacl::text) ORDER BY c.relname,t.tgname)
   FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid
   WHERE NOT t.tgisinternal AND n.nspname='public' AND c.relname IN ('weekly_focus_entries','weekly_focus_inventory','weekly_focus_groups','weekly_focus_group_apps','weekly_focus_history','akatsuki_requests','command_centre_active_team')),
 'roles',(SELECT jsonb_agg(jsonb_build_array(rolname,rolsuper,rolinherit,rolcreaterole,rolcanlogin,rolbypassrls) ORDER BY rolname)
   FROM pg_roles WHERE rolname IN ('anon','authenticated','authenticator','service_role')),
 'membership',(SELECT jsonb_agg(jsonb_build_array(pg_get_userbyid(roleid),pg_get_userbyid(member),admin_option,inherit_option,set_option)
   ORDER BY pg_get_userbyid(roleid),pg_get_userbyid(member)) FROM pg_auth_members
   WHERE pg_get_userbyid(member) IN ('anon','authenticated','authenticator','service_role') OR pg_get_userbyid(roleid) IN ('anon','authenticated','authenticator','service_role')),
 'auth',(SELECT jsonb_agg(jsonb_build_array(p.proname,pg_get_functiondef(p.oid),pg_get_userbyid(p.proowner),p.proacl::text) ORDER BY p.proname)
   FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='auth' AND p.proname IN ('uid','jwt') AND p.pronargs=0)
 )::text));
 IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Target catalog fingerprint differs; stop and review'; END IF;
 IF EXISTS(SELECT FROM pg_class WHERE oid IN ('public.weekly_focus_entries'::regclass,'public.weekly_focus_inventory'::regclass,'public.weekly_focus_groups'::regclass,'public.weekly_focus_group_apps'::regclass) AND NOT relrowsecurity)
   OR (SELECT array_agg(a.attname::text ORDER BY x.ord) FROM pg_constraint c
      CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY x(num,ord)
      JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=x.num
      WHERE c.conrelid='public.weekly_focus_group_apps'::regclass AND c.contype='p')
       IS DISTINCT FROM ARRAY['user_id','board_id','item_key','group_id']
   OR (SELECT array_agg(a.attname::text ORDER BY x.ord) FROM pg_constraint c
      CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY x(num,ord)
      JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=x.num
      WHERE c.conrelid='public.weekly_focus_groups'::regclass AND c.contype='p')
       IS DISTINCT FROM ARRAY['user_id','board_id','id']
   OR EXISTS(SELECT FROM pg_attribute WHERE attrelid='public.weekly_focus_entries'::regclass AND attname IN ('revision','removed') AND NOT attisdropped)
   OR (SELECT array_agg(a.attname::text ORDER BY x.ord) FROM pg_constraint c
      CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY x(num,ord)
      JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=x.num
      WHERE c.conrelid='public.weekly_focus_entries'::regclass AND c.contype='p')
       IS DISTINCT FROM ARRAY['user_id','board_id','item_key']
   OR (SELECT array_agg(a.attname::text ORDER BY x.ord) FROM pg_constraint c
      CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY x(num,ord)
      JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=x.num
      WHERE c.conrelid='public.weekly_focus_inventory'::regclass AND c.contype='p')
       IS DISTINCT FROM ARRAY['user_id','board_id'] THEN RAISE EXCEPTION 'Target shape mismatch'; END IF;
END $catalog$;

-- A2C: RLS never mediates TRUNCATE. Remove only this privilege on the
-- five Weekly Focus tables (including inventory, already absent in the
-- observed catalog). Do not change other applications, role membership,
-- default privileges, service roles or ordinary DML. Inherited/PUBLIC
-- privilege is a qualification failure, not authority to revoke broadly.
REVOKE TRUNCATE ON public.weekly_focus_entries,public.weekly_focus_inventory,
 public.weekly_focus_groups,public.weekly_focus_group_apps,public.weekly_focus_history FROM authenticated;
DO $truncate_grants$
BEGIN
 IF EXISTS(SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public' AND c.relname IN ('weekly_focus_entries','weekly_focus_inventory',
     'weekly_focus_groups','weekly_focus_group_apps','weekly_focus_history')
   AND has_table_privilege('authenticated',c.oid,'TRUNCATE')) THEN
   RAISE EXCEPTION 'Weekly Focus effective authenticated TRUNCATE remains; review grant origin';
 END IF;
END $truncate_grants$;

CREATE SCHEMA wf_revision_private;
REVOKE ALL ON SCHEMA wf_revision_private FROM PUBLIC,anon,authenticated,service_role;
CREATE ROLE wf_revision_writer NOLOGIN NOINHERIT NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE;
GRANT USAGE ON SCHEMA wf_revision_private TO wf_revision_writer,authenticated,service_role;
GRANT USAGE ON SCHEMA public,auth TO wf_revision_writer;
GRANT CREATE ON SCHEMA public,wf_revision_private TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION auth.uid(),auth.jwt() TO wf_revision_writer;
CREATE FUNCTION wf_revision_private.subject() RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE claims jsonb; actor uuid;
BEGIN
 IF session_user<>'authenticator' OR current_setting('role',true) IS DISTINCT FROM 'authenticated' THEN RETURN NULL; END IF;
 claims:=auth.jwt();actor:=auth.uid();
 IF claims->>'role' IS DISTINCT FROM 'authenticated' OR
    coalesce(claims->>'is_anonymous','false')<>'false' OR actor IS NULL
    OR claims->>'sub' IS DISTINCT FROM actor::text THEN RETURN NULL; END IF;
 RETURN actor;
EXCEPTION WHEN invalid_text_representation THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.subject() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.subject() TO wf_revision_writer;

-- Use the original authoritative entry, not a second copy of its payload.
ALTER TABLE public.weekly_focus_entries
 ADD COLUMN revision bigint NOT NULL DEFAULT 1 CHECK(revision BETWEEN 1 AND 9007199254740991),
 ADD COLUMN removed boolean NOT NULL DEFAULT false;
CREATE TABLE wf_revision_private.enrollment (
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,board_id text NOT NULL,epoch uuid NOT NULL,
 PRIMARY KEY(user_id,board_id)
);
-- New ordinary-board lifecycle only. Retirement is logical, not deletion of
-- inventory/history or release of a previously used identity. No existing
-- board is enrolled or adopted into this registry during installation.
CREATE TABLE wf_revision_private.ordinary_boards (
 user_id uuid NOT NULL,board_id text NOT NULL,create_operation uuid NOT NULL,
 retire_operation uuid,PRIMARY KEY(user_id,board_id),
 CHECK(retire_operation IS NULL OR retire_operation<>create_operation)
);
ALTER TABLE wf_revision_private.ordinary_boards ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION wf_revision_private.ordinary_retired(p_owner uuid,p_board text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM wf_revision_private.ordinary_boards b
   WHERE b.user_id=p_owner AND b.board_id=p_board AND b.retire_operation IS NOT NULL)
$$;
REVOKE ALL ON FUNCTION wf_revision_private.ordinary_retired(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.ordinary_retired(uuid,text) TO authenticated,service_role,wf_revision_writer;

CREATE TABLE wf_revision_private.receipts (
 user_id uuid NOT NULL,board_id text NOT NULL,epoch uuid NOT NULL,
 item_key text NOT NULL,operation uuid NOT NULL,intent jsonb NOT NULL,
 applied_revision bigint NOT NULL,applied_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 retained jsonb, -- original association row/list for explicitly reviewed membership removal
 PRIMARY KEY(user_id,board_id,epoch,item_key,operation)
);
CREATE TABLE wf_revision_private.inventory (
 user_id uuid NOT NULL,board_id text NOT NULL,
 revision bigint NOT NULL DEFAULT 0 CHECK(revision BETWEEN 0 AND 9007199254740991),
 created boolean NOT NULL DEFAULT false,closed boolean NOT NULL DEFAULT false,
 projects jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(projects)='object'),
 PRIMARY KEY(user_id,board_id),CHECK(created=(revision>0)),CHECK(NOT closed OR created),
 FOREIGN KEY(user_id,board_id) REFERENCES wf_revision_private.enrollment(user_id,board_id)
);
ALTER TABLE wf_revision_private.enrollment ENABLE ROW LEVEL SECURITY;
ALTER TABLE wf_revision_private.receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE wf_revision_private.inventory ENABLE ROW LEVEL SECURITY;
CREATE POLICY writer_enrollment ON wf_revision_private.enrollment FOR SELECT TO wf_revision_writer USING(user_id=wf_revision_private.subject());
CREATE POLICY writer_receipts ON wf_revision_private.receipts TO wf_revision_writer
 USING(user_id=wf_revision_private.subject()) WITH CHECK(user_id=wf_revision_private.subject());
CREATE POLICY writer_inventory ON wf_revision_private.inventory TO wf_revision_writer
 USING(user_id=wf_revision_private.subject()) WITH CHECK(user_id=wf_revision_private.subject());
GRANT SELECT ON wf_revision_private.enrollment,wf_revision_private.inventory TO wf_revision_writer;
GRANT SELECT,INSERT ON wf_revision_private.receipts TO wf_revision_writer;
GRANT UPDATE(revision,created,closed,projects) ON wf_revision_private.inventory TO wf_revision_writer;
-- Guard lookup deliberately sees every enrollment, including for a
-- service/admin writer or cascade. It grants no payload or write authority.
CREATE FUNCTION wf_revision_private.enrolled(p_owner uuid,p_board text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM wf_revision_private.enrollment n WHERE n.user_id=p_owner AND n.board_id=p_board)
$$;
REVOKE ALL ON FUNCTION wf_revision_private.enrolled(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.enrolled(uuid,text) TO authenticated,service_role,wf_revision_writer;
CREATE FUNCTION wf_revision_private.lock_board(p_owner uuid,p_board text) RETURNS void
LANGUAGE sql SET search_path=pg_catalog AS $$
 SELECT pg_advisory_xact_lock(hashtextextended(jsonb_build_array(p_owner,p_board)::text,0))
$$;
REVOKE ALL ON FUNCTION wf_revision_private.lock_board(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.lock_board(uuid,text) TO wf_revision_writer;
CREATE POLICY wf_revision_writer_entries ON public.weekly_focus_entries TO wf_revision_writer
 USING(user_id=wf_revision_private.subject() AND wf_revision_private.enrolled(user_id,board_id))
 WITH CHECK(user_id=wf_revision_private.subject() AND wf_revision_private.enrolled(user_id,board_id));
CREATE POLICY wf_revision_writer_inventory ON public.weekly_focus_inventory TO wf_revision_writer
 USING(user_id=wf_revision_private.subject() AND wf_revision_private.enrolled(user_id,board_id))
 WITH CHECK(user_id=wf_revision_private.subject() AND wf_revision_private.enrolled(user_id,board_id));
CREATE POLICY wf_revision_writer_groups ON public.weekly_focus_groups TO wf_revision_writer
 USING(user_id=wf_revision_private.subject() AND wf_revision_private.enrolled(user_id,board_id))
 WITH CHECK(user_id=wf_revision_private.subject() AND wf_revision_private.enrolled(user_id,board_id));
CREATE POLICY wf_revision_writer_members ON public.weekly_focus_group_apps TO wf_revision_writer
 USING(user_id=wf_revision_private.subject() AND wf_revision_private.enrolled(user_id,board_id))
 WITH CHECK(user_id=wf_revision_private.subject() AND wf_revision_private.enrolled(user_id,board_id));
GRANT SELECT ON public.weekly_focus_entries,public.weekly_focus_inventory,public.weekly_focus_groups,public.weekly_focus_group_apps TO wf_revision_writer;
GRANT UPDATE(name,updated_at,archived_at) ON public.weekly_focus_groups TO wf_revision_writer;
GRANT INSERT(user_id,board_id,id,name,ord,created_at,updated_at) ON public.weekly_focus_groups TO wf_revision_writer;
GRANT INSERT(user_id,board_id,item_key,group_id,updated_at),DELETE ON public.weekly_focus_group_apps TO wf_revision_writer;
GRANT INSERT(user_id,board_id,item_key,payload,updated_at),UPDATE(payload,updated_at,removed) ON public.weekly_focus_entries TO wf_revision_writer;
GRANT INSERT(user_id,board_id,apps,study,office,updated_at),UPDATE(apps,study,office,updated_at) ON public.weekly_focus_inventory TO wf_revision_writer;
CREATE FUNCTION wf_revision_private.unsupported(p_owner uuid,p_board text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM public.weekly_focus_entries e WHERE e.user_id=p_owner AND e.board_id=p_board AND  (e.item_key !~ '^(app|study|office):.+$' OR e.item_key='app:cost-requests'))
 OR EXISTS(SELECT FROM public.weekly_focus_groups g WHERE g.user_id=p_owner AND g.board_id=p_board)
 OR EXISTS(SELECT FROM public.weekly_focus_group_apps g WHERE g.user_id=p_owner AND g.board_id=p_board)
$$;
REVOKE ALL ON FUNCTION wf_revision_private.unsupported(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.unsupported(uuid,text) TO wf_revision_writer;

-- Recognize only existing, intact routine/place state linked to exactly
-- one definition on the same board. State contents remain opaque during
-- scope admission; only the separate typed activity fence admits writes.
CREATE FUNCTION wf_revision_private.retained_definition_state_ok(p_key text,p_state jsonb,p_removed boolean,p_board jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE section text; def_id text; defs jsonb;
BEGIN
 IF p_removed IS DISTINCT FROM false OR jsonb_typeof(p_state) IS DISTINCT FROM 'object'
    OR p_key IS NULL OR p_key !~ '^(routine|place):.+$'
    OR jsonb_typeof(p_board->'meta') IS DISTINCT FROM 'object' THEN RETURN false; END IF;
 section:=CASE WHEN left(p_key,8)='routine:' THEN 'routines' ELSE 'places' END;
 def_id:=substr(p_key,strpos(p_key,':')+1);
 IF length(def_id) NOT BETWEEN 1 AND 256 OR def_id ~ '[[:cntrl:]]|^[[:space:]]|[[:space:]]$' THEN RETURN false; END IF;
 defs:=p_board#>ARRAY['meta',section];
 IF jsonb_typeof(defs) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(defs) d
     WHERE jsonb_typeof(d) IS DISTINCT FROM 'object'
        OR jsonb_typeof(d->'id') IS DISTINCT FROM 'string'
        OR length(d->>'id') NOT BETWEEN 1 AND 256
        OR d->>'id' ~ '[[:cntrl:]]|^[[:space:]]|[[:space:]]$')
    OR (SELECT count(DISTINCT d->>'id') FROM jsonb_array_elements(defs) d)<>jsonb_array_length(defs)
    THEN RETURN false; END IF;
 RETURN (SELECT count(*) FROM jsonb_array_elements(defs) d WHERE d->>'id'=def_id)=1;
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.retained_definition_state_ok(text,jsonb,boolean,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.retained_definition_state_ok(text,jsonb,boolean,jsonb) TO wf_revision_writer;

-- Calendar occurrences keep their original key and {done} payload. The
-- selected civil day is explicit; it is never shifted to the server day.
-- Match ECMAScript String.trim exactly, including NBSP and the BOM. POSIX
-- whitespace depends on the database locale and is not the original UI rule.
CREATE FUNCTION wf_revision_private.schedule_trim(p_text text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT btrim(p_text,U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
$$;
CREATE FUNCTION wf_revision_private.schedule_day_ok(p_day text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 IF p_day IS NULL OR p_day !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR left(p_day,4)='0000' THEN RETURN false; END IF;
 RETURN to_char(p_day::date,'YYYY-MM-DD')=p_day;
EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN RETURN false;
END $$;
CREATE FUNCTION wf_revision_private.schedule_id_ok(p_item text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(p_item ~ '^(app|study|office):.+$' AND p_item<>'app:cost-requests'
   AND length(p_item)<=256 AND p_item=wf_revision_private.schedule_trim(p_item)
   AND p_item !~ U&'[\0001-\001F\007F-\009F]',false)
$$;
CREATE FUNCTION wf_revision_private.schedule_item(p_key text)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 IF p_key IS NULL OR left(p_key,6)<>'sched:' OR substr(p_key,17,1)<>':'
    OR NOT wf_revision_private.schedule_day_ok(substr(p_key,7,10))
    OR NOT wf_revision_private.schedule_id_ok(substr(p_key,18)) THEN RETURN NULL; END IF;
 RETURN substr(p_key,18);
END $$;
-- Identity recognition deliberately does not depend on occurrence state,
-- active flags, Special classification or group visibility. Those can hold
-- an individual action without making unrelated mixed checklists disappear.
CREATE FUNCTION wf_revision_private.schedule_project(p_owner uuid,p_board text,p_item text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT b.projects->p_item
 FROM public.weekly_focus_inventory i JOIN wf_revision_private.inventory b USING(user_id,board_id)
 WHERE i.user_id=p_owner AND i.board_id=p_board AND b.created AND NOT b.closed
   AND wf_revision_private.schedule_id_ok(p_item)
   AND jsonb_typeof(i.apps)='array' AND jsonb_typeof(i.study)='array' AND jsonb_typeof(i.office)='array'
   AND (SELECT count(*) FROM (VALUES ('app',i.apps),('study',i.study),('office',i.office)) a(kind,items)
     CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(a.items)='array' THEN a.items ELSE '[]'::jsonb END) n(card)
     WHERE n.card->>'id'=p_item)=1
   AND EXISTS(SELECT FROM (VALUES ('app',i.apps),('study',i.study),('office',i.office)) a(kind,items)
     CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(a.items)='array' THEN a.items ELSE '[]'::jsonb END) n(card)
     WHERE a.kind=split_part(p_item,':',1) AND jsonb_typeof(n.card)='object' AND jsonb_typeof(n.card->'id')='string'
       AND n.card->>'id'=p_item AND n.card=b.projects->p_item)
$$;
CREATE FUNCTION wf_revision_private.retained_schedule_identity_ok(p_owner uuid,p_board text,p_key text)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT wf_revision_private.schedule_item(p_key) IS NOT NULL
   AND wf_revision_private.schedule_project(p_owner,p_board,wf_revision_private.schedule_item(p_key)) IS NOT NULL
$$;
CREATE FUNCTION wf_revision_private.schedule_available(p_owner uuid,p_board text,p_item text)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_typeof(p.card)='object' AND jsonb_typeof(p.card->'name')='string'
   AND nullif(wf_revision_private.schedule_trim(p.card->>'name'),'') IS NOT NULL
   AND (NOT (p.card ? 'group') OR p.card->'group'='null'::jsonb OR jsonb_typeof(p.card->'group')='string')
   AND lower(wf_revision_private.schedule_trim(coalesce(p.card->>'group','')))<>'special',false)
   AND NOT EXISTS(SELECT FROM public.weekly_focus_entries e WHERE e.user_id=p_owner AND e.board_id=p_board AND e.item_key=p_item AND e.removed)
   AND (NOT EXISTS(SELECT FROM public.weekly_focus_group_apps a WHERE a.user_id=p_owner AND a.board_id=p_board AND a.item_key=p_item)
     OR EXISTS(SELECT FROM public.weekly_focus_group_apps a JOIN public.weekly_focus_groups g
       ON (g.user_id,g.board_id,g.id)=(a.user_id,a.board_id,a.group_id)
       WHERE a.user_id=p_owner AND a.board_id=p_board AND a.item_key=p_item AND g.archived_at IS NULL))
 FROM (SELECT wf_revision_private.schedule_project(p_owner,p_board,p_item) card) p
$$;
CREATE FUNCTION wf_revision_private.schedule_state_ok(p_payload jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_typeof(p_payload)='object'
   AND (NOT (p_payload ? 'done') OR jsonb_typeof(p_payload->'done')='boolean'),false)
$$;
CREATE FUNCTION wf_revision_private.schedule_change_ok(p_old jsonb,p_old_removed boolean,p_new jsonb,p_new_removed boolean,p_insert boolean)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 IF p_insert IS TRUE THEN RETURN coalesce(p_new_removed IS FALSE AND p_new='{"done":false}'::jsonb,false); END IF;
 IF p_insert IS NOT FALSE OR p_old_removed IS NULL OR p_new_removed IS NULL
    OR NOT wf_revision_private.schedule_state_ok(p_old) OR NOT wf_revision_private.schedule_state_ok(p_new) THEN RETURN false; END IF;
 IF p_old_removed THEN
   RETURN NOT p_new_removed AND p_new=p_old||'{"done":false}'::jsonb;
 ELSIF p_new_removed THEN
   RETURN p_new=p_old;
 END IF;
 RETURN coalesce(jsonb_typeof(p_new->'done')='boolean'
   AND coalesce(p_old->'done','false'::jsonb) IS DISTINCT FROM p_new->'done'
   AND p_new=p_old||jsonb_build_object('done',p_new->'done'),false);
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.schedule_trim(text),wf_revision_private.schedule_day_ok(text),wf_revision_private.schedule_id_ok(text),
 wf_revision_private.schedule_item(text),wf_revision_private.schedule_project(uuid,text,text),
 wf_revision_private.retained_schedule_identity_ok(uuid,text,text),wf_revision_private.schedule_available(uuid,text,text),
 wf_revision_private.schedule_state_ok(jsonb),wf_revision_private.schedule_change_ok(jsonb,boolean,jsonb,boolean,boolean)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.schedule_trim(text),wf_revision_private.schedule_day_ok(text),wf_revision_private.schedule_id_ok(text),
 wf_revision_private.schedule_item(text),wf_revision_private.schedule_project(uuid,text,text),
 wf_revision_private.retained_schedule_identity_ok(uuid,text,text),wf_revision_private.schedule_available(uuid,text,text),
 wf_revision_private.schedule_state_ok(jsonb),wf_revision_private.schedule_change_ok(jsonb,boolean,jsonb,boolean,boolean)
 TO wf_revision_writer;

-- A2C: typed checklist edits of a single ordinary, mapped checklist need not rewrite
-- or convert co-resident board metadata, Vault/Code, reviews, Cost or groups.
-- This is deliberately NOT a mixed-board mount/admission decision. Unknown
-- row kinds, shared/occurrence tasks and missing/ambiguous inventory hold.
-- Full lifecycle and every legacy write fence remain unchanged.
CREATE FUNCTION wf_revision_private.mixed_completion_ready(p_owner uuid,p_board text,p_item text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT p_item ~ '^(app|study|office):.+$' AND p_item<>'app:cost-requests'
 AND NOT EXISTS(SELECT FROM public.weekly_focus_entries e
   WHERE e.user_id=p_owner AND e.board_id=p_board
     AND e.item_key !~ '^(app|study|office):.+$'
     AND e.item_key NOT IN ('__board','__timeline','__inbox')
     AND e.item_key !~ '^(__v|__c|__week_review):.+$'
     AND NOT wf_revision_private.retained_schedule_identity_ok(e.user_id,e.board_id,e.item_key)
     AND NOT EXISTS(SELECT FROM public.weekly_focus_entries b
       WHERE b.user_id=e.user_id AND b.board_id=e.board_id AND b.item_key='__board' AND NOT b.removed
         AND wf_revision_private.retained_definition_state_ok(e.item_key,e.payload,e.removed,b.payload)))
 AND NOT EXISTS(SELECT FROM public.weekly_focus_entries e
   CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(e.payload->'subtasks')='array'
     THEN e.payload->'subtasks' ELSE '[]'::jsonb END) t
   WHERE e.user_id=p_owner AND e.board_id=p_board
     AND (t->>'src' IS NOT NULL OR t->>'occurrenceId' IS NOT NULL))
 AND EXISTS(SELECT FROM public.weekly_focus_inventory i
   JOIN wf_revision_private.inventory b USING(user_id,board_id)
   WHERE i.user_id=p_owner AND i.board_id=p_board AND b.created AND NOT b.closed
     AND jsonb_typeof(i.apps)='array' AND jsonb_typeof(i.study)='array' AND jsonb_typeof(i.office)='array'
     AND (SELECT count(*) FROM (VALUES ('app',i.apps),('study',i.study),('office',i.office)) a(kind,items)
       CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(a.items)='array'
          THEN a.items ELSE '[]'::jsonb END) n(card)
       WHERE n.card->>'id'=p_item)=1
     AND EXISTS(SELECT FROM (VALUES ('app',i.apps),('study',i.study),('office',i.office)) a(kind,items)
       CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(a.items)='array'
          THEN a.items ELSE '[]'::jsonb END) n(card)
       WHERE a.kind=split_part(p_item,':',1) AND jsonb_typeof(n.card->'id')='string'
          AND n.card->>'id'=p_item AND n.card=b.projects->p_item))
 $$;
REVOKE ALL ON FUNCTION wf_revision_private.mixed_completion_ready(uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.mixed_completion_ready(uuid,text,text) TO wf_revision_writer;

CREATE FUNCTION wf_revision_private.fence() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE old_enrolled boolean:=false;new_enrolled boolean:=false; old_goals jsonb; new_goals jsonb; appended jsonb; record_board jsonb; record_order jsonb;
BEGIN
 IF TG_OP<>'INSERT' THEN
   IF wf_revision_private.ordinary_retired(OLD.user_id,OLD.board_id) THEN
     RAISE EXCEPTION 'Retired ordinary board; retain pending edits' USING ERRCODE='42501';
   END IF;
   old_enrolled:=wf_revision_private.enrolled(OLD.user_id,OLD.board_id);
 END IF;
 IF TG_OP<>'DELETE' THEN
   IF wf_revision_private.ordinary_retired(NEW.user_id,NEW.board_id) THEN
     RAISE EXCEPTION 'Retired ordinary board; retain pending edits' USING ERRCODE='42501';
   END IF;
   new_enrolled:=wf_revision_private.enrolled(NEW.user_id,NEW.board_id);
 END IF;
 IF old_enrolled OR new_enrolled THEN
   IF (TG_OP='DELETE' AND TG_TABLE_NAME<>'weekly_focus_group_apps')
      OR current_user<>'wf_revision_writer'
      OR TG_TABLE_NAME NOT IN ('weekly_focus_entries','weekly_focus_inventory','weekly_focus_groups','weekly_focus_group_apps') THEN
     RAISE EXCEPTION 'Revision writer required; retain pending edits' USING ERRCODE='42501';
   END IF;
   IF TG_OP='UPDATE' AND (NOT(old_enrolled AND new_enrolled) OR
      (OLD.user_id,OLD.board_id) IS DISTINCT FROM (NEW.user_id,NEW.board_id)) THEN
     RAISE EXCEPTION 'Protected board identity cannot change' USING ERRCODE='42501';
   END IF;
   IF TG_TABLE_NAME='weekly_focus_group_apps' THEN
     IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'Membership identity cannot change' USING ERRCODE='42501'; END IF;
     -- Only explicit, typed association insertion/removal by the isolated
     -- writer is allowed. It must be an existing mapped project/live group.
     IF TG_OP='INSERT' THEN
       IF NOT wf_revision_private.mixed_completion_ready(NEW.user_id,NEW.board_id,NEW.item_key)
          OR NOT EXISTS(SELECT FROM public.weekly_focus_groups g WHERE g.user_id=NEW.user_id AND g.board_id=NEW.board_id AND g.id=NEW.group_id AND g.archived_at IS NULL) THEN
         RAISE EXCEPTION 'Protected membership target not eligible' USING ERRCODE='42501';
       END IF;
     ELSE
       IF NOT wf_revision_private.mixed_completion_ready(OLD.user_id,OLD.board_id,OLD.item_key)
          OR NOT EXISTS(SELECT FROM public.weekly_focus_groups g WHERE g.user_id=OLD.user_id AND g.board_id=OLD.board_id AND g.id=OLD.group_id AND g.archived_at IS NULL) THEN
         RAISE EXCEPTION 'Protected membership target not eligible' USING ERRCODE='42501';
       END IF;
     END IF;
   ELSIF TG_TABLE_NAME='weekly_focus_groups' THEN
     IF TG_OP='INSERT' THEN
       IF NEW.id !~ '^g_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          OR NEW.note IS NOT NULL OR NEW.hue IS NOT NULL OR NEW.focus IS DISTINCT FROM false
          OR NEW.archived_at IS NOT NULL OR NEW.ord<=0 THEN
         RAISE EXCEPTION 'Only new empty group creation is admitted' USING ERRCODE='42501';
       END IF;
     ELSIF (to_jsonb(NEW)-ARRAY['name','updated_at','archived_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['name','updated_at','archived_at'])
       OR (NEW.name IS DISTINCT FROM OLD.name AND NEW.archived_at IS DISTINCT FROM OLD.archived_at)
       OR (NEW.archived_at IS DISTINCT FROM OLD.archived_at AND
           (NEW.archived_at IS NOT NULL AND OLD.archived_at IS NOT NULL)) THEN
       RAISE EXCEPTION 'Only a protected group rename or archive transition is admitted' USING ERRCODE='42501';
     END IF;
   ELSIF TG_TABLE_NAME='weekly_focus_entries' THEN
     IF TG_OP='UPDATE' AND OLD.item_key='__board' AND NEW.item_key='__board' THEN
       old_goals:=coalesce(OLD.payload#>'{meta,goals}','[]'::jsonb);
       new_goals:=NEW.payload#>'{meta,goals}';
       IF OLD.removed OR NEW.removed THEN
         RAISE EXCEPTION 'Protected board cannot be removed' USING ERRCODE='42501';
       END IF;
       IF (OLD.payload ? 'targetOrder') IS DISTINCT FROM (NEW.payload ? 'targetOrder')
          OR OLD.payload->'targetOrder' IS DISTINCT FROM NEW.payload->'targetOrder' THEN
         IF NOT wf_revision_private.sphere_write_ok(OLD.user_id,OLD.board_id,OLD.item_key,OLD.payload,OLD.revision,OLD.removed,NEW.payload,NEW.removed) THEN
           RAISE EXCEPTION 'Only an exact atomic Sphere board plan is admitted' USING ERRCODE='42501';
         END IF;
       ELSIF OLD.payload#>'{meta,seq}' IS DISTINCT FROM NEW.payload#>'{meta,seq}' THEN
         IF (OLD.payload #- '{meta,seq}') IS DISTINCT FROM (NEW.payload #- '{meta,seq}') OR NOT wf_revision_private.sphere_write_ok(OLD.user_id,OLD.board_id,OLD.item_key,OLD.payload,OLD.revision,OLD.removed,NEW.payload,NEW.removed) THEN
           RAISE EXCEPTION 'Flow sequence requires an exact retained plan' USING ERRCODE='42501';
         END IF;
       ELSIF wf_revision_private.record_order_append_ok(OLD.user_id,OLD.board_id,OLD.payload,NEW.payload) THEN
         -- The exact order append is paired with the new separated row.
         NULL;
       ELSIF wf_revision_private.record_layout_change_ok(OLD.user_id,OLD.board_id,OLD.payload,NEW.payload)
          OR wf_revision_private.record_folder_board_ok(OLD.user_id,OLD.board_id,OLD.payload,NEW.payload) THEN
         -- Exact folder metadata edit, lifecycle transition or adjacent active-record swap.
         NULL;
       ELSIF wf_revision_private.extra_change_ok(OLD.payload,NEW.payload) THEN
         -- Exact board definition operation; no routine/place state mutation.
         NULL;
       ELSIF wf_revision_private.wish_change_ok(OLD.payload,NEW.payload) THEN
         -- Exact board-owned Wishlist operation; Cost-forwarded actions are held.
         NULL;
       ELSIF wf_revision_private.goal_aux_change_ok(OLD.payload,NEW.payload)
          OR wf_revision_private.goal_chat_attachment_ok(OLD.user_id,OLD.board_id,OLD.payload,NEW.payload) THEN
         -- Exact one-link or one-lead transition; no unrelated field change.
         NULL;
       ELSE
       IF (NEW.payload #- '{meta,goals}') IS DISTINCT FROM (OLD.payload #- '{meta,goals}')
          OR jsonb_typeof(old_goals) IS DISTINCT FROM 'array'
          OR jsonb_typeof(new_goals) IS DISTINCT FROM 'array' THEN
         RAISE EXCEPTION 'Protected board metadata outside goal list' USING ERRCODE='42501';
       END IF;
       IF jsonb_array_length(new_goals)=jsonb_array_length(old_goals)+1 THEN
         appended:=new_goals->(jsonb_array_length(old_goals));
         IF new_goals-jsonb_array_length(old_goals) IS DISTINCT FROM old_goals
            OR jsonb_typeof(appended) IS DISTINCT FROM 'object'
            OR appended-ARRAY['id','name','ord']<>'{}'::jsonb
            OR coalesce(appended->>'id','') !~ '^go_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            OR jsonb_typeof(appended->'name') IS DISTINCT FROM 'string'
            OR jsonb_typeof(appended->'ord') IS DISTINCT FROM 'number' THEN
           RAISE EXCEPTION 'Goal creation must append one new definition' USING ERRCODE='42501';
         END IF;
       ELSIF (SELECT jsonb_agg(g-'name' ORDER BY ord) FROM jsonb_array_elements(old_goals) WITH ORDINALITY rows(g,ord))
          IS DISTINCT FROM
          (SELECT jsonb_agg(g-'name' ORDER BY ord) FROM jsonb_array_elements(new_goals) WITH ORDINALITY rows(g,ord))
          OR (SELECT count(*) FROM jsonb_array_elements(old_goals) WITH ORDINALITY a(g,ord)
                JOIN jsonb_array_elements(new_goals) WITH ORDINALITY b(g,ord) USING(ord)
              WHERE a.g IS DISTINCT FROM b.g)<>1 THEN
         RAISE EXCEPTION 'Goal identity, order and other fields must remain unchanged' USING ERRCODE='42501';
       END IF;
       END IF;
     ELSIF left(NEW.item_key,6)='sched:' THEN
       IF (TG_OP='UPDATE' AND OLD.item_key IS DISTINCT FROM NEW.item_key)
          OR NOT wf_revision_private.retained_schedule_identity_ok(NEW.user_id,NEW.board_id,NEW.item_key)
          OR NOT wf_revision_private.schedule_available(NEW.user_id,NEW.board_id,wf_revision_private.schedule_item(NEW.item_key))
          OR NOT wf_revision_private.schedule_change_ok(CASE WHEN TG_OP='INSERT' THEN NULL ELSE OLD.payload END,
            CASE WHEN TG_OP='INSERT' THEN false ELSE OLD.removed END,NEW.payload,NEW.removed,TG_OP='INSERT') THEN
         RAISE EXCEPTION 'Only exact Calendar occurrence changes are admitted' USING ERRCODE='42501';
       END IF;
     ELSIF TG_OP='INSERT' AND NEW.item_key IN ('__timeline','__inbox') THEN
       IF NEW.removed OR NOT wf_revision_private.timeline_inbox_insert_ok(NEW.item_key,NEW.payload) THEN
         RAISE EXCEPTION 'Only exact populated Timeline/Inbox creation is admitted' USING ERRCODE='42501';
       END IF;
     ELSIF TG_OP='UPDATE' AND OLD.item_key=NEW.item_key AND OLD.item_key IN ('__timeline','__inbox') THEN
       IF OLD.removed OR NEW.removed OR NOT wf_revision_private.timeline_inbox_change_ok(OLD.item_key,OLD.payload,NEW.payload) THEN
         RAISE EXCEPTION 'Only exact Timeline/Inbox record edits are admitted' USING ERRCODE='42501';
       END IF;
     ELSIF NEW.item_key ~ '^(routine|place):.+$' THEN
       SELECT b.payload INTO record_board FROM public.weekly_focus_entries b
         WHERE b.user_id=NEW.user_id AND b.board_id=NEW.board_id AND b.item_key='__board' AND NOT b.removed;
       IF NEW.removed OR (TG_OP='UPDATE' AND (OLD.removed OR OLD.item_key IS DISTINCT FROM NEW.item_key))
          OR NOT wf_revision_private.activity_change_ok(NEW.item_key,wf_revision_private.activity_definition(record_board,NEW.item_key),
            CASE WHEN TG_OP='INSERT' THEN '{}'::jsonb ELSE OLD.payload END,NEW.payload,
            CASE WHEN TG_OP='INSERT' THEN 0 ELSE OLD.revision END,statement_timestamp() AT TIME ZONE 'Asia/Tokyo') THEN
         RAISE EXCEPTION 'Only exact routine/place activity is admitted' USING ERRCODE='42501';
       END IF;
     ELSIF TG_OP='INSERT' AND NEW.item_key ~ '^(__v|__c):.+$' THEN
       SELECT b.payload INTO record_board FROM public.weekly_focus_entries b
         WHERE b.user_id=NEW.user_id AND b.board_id=NEW.board_id AND b.item_key='__board'
           AND NOT b.removed AND b.revision<9007199254740991;
       record_order:=wf_revision_private.record_create_order(NEW.user_id,NEW.board_id,left(NEW.item_key,4),record_board,NULL);
       IF NEW.removed OR record_order IS NULL OR record_order ? substr(NEW.item_key,5)
          OR NOT (wf_revision_private.record_new_ok(NEW.item_key,NEW.payload)
            OR wf_revision_private.private_new_ok(NEW.item_key,NEW.payload))
          OR (NEW.payload#>>'{r,src,app}'='tapal' AND wf_revision_private.tapal_source_conflict(NEW.user_id,NEW.board_id,NEW.payload#>'{r,src}',NULL)) THEN
         RAISE EXCEPTION 'Only exact new separated record creation is admitted' USING ERRCODE='42501';
       END IF;
     ELSIF TG_OP='UPDATE' AND OLD.item_key=NEW.item_key AND OLD.item_key ~ '^(__v|__c):.+$' THEN
       IF OLD.removed OR NEW.removed OR NOT (wf_revision_private.record_change_ok(OLD.item_key,OLD.payload,NEW.payload)
          OR wf_revision_private.record_folder_member_ok(OLD.user_id,OLD.board_id,OLD.item_key,OLD.payload,NEW.payload))
          OR (OLD.payload#>'{r,src}' IS DISTINCT FROM NEW.payload#>'{r,src}' AND wf_revision_private.tapal_source_conflict(NEW.user_id,NEW.board_id,NEW.payload#>'{r,src}',NEW.item_key)) THEN
         RAISE EXCEPTION 'Only typed retained record trash, restore, star or exact field edit is admitted' USING ERRCODE='42501';
       END IF;
     ELSIF TG_OP='UPDATE' AND OLD.item_key=NEW.item_key AND NEW.item_key ~ '^(app|study|office):.+'
       AND wf_revision_private.sphere_fields(OLD.payload) IS DISTINCT FROM wf_revision_private.sphere_fields(NEW.payload) THEN
       IF NOT wf_revision_private.sphere_write_ok(OLD.user_id,OLD.board_id,OLD.item_key,OLD.payload,OLD.revision,OLD.removed,NEW.payload,NEW.removed) THEN
         RAISE EXCEPTION 'Only an exact atomic Sphere project plan is admitted' USING ERRCODE='42501';
       END IF;
     ELSIF NEW.item_key !~ '^(app|study|office):.+' OR (TG_OP='UPDATE' AND OLD.item_key IS DISTINCT FROM NEW.item_key) THEN
       RAISE EXCEPTION 'Protected item identity cannot change' USING ERRCODE='42501';
     END IF;
     IF TG_OP='INSERT' THEN NEW.revision:=1;NEW.removed:=false;
     ELSE NEW.revision:=OLD.revision+1; END IF;
   END IF;
 ELSE
   IF TG_TABLE_NAME='weekly_focus_entries' AND TG_OP<>'DELETE' THEN
     IF TG_OP='INSERT' THEN NEW.revision:=1;NEW.removed:=false;
     ELSE NEW.revision:=OLD.revision;NEW.removed:=OLD.removed;END IF;
   END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.fence() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_wf_revision_fence BEFORE INSERT OR UPDATE OR DELETE ON public.weekly_focus_entries FOR EACH ROW EXECUTE FUNCTION wf_revision_private.fence();
CREATE TRIGGER zz_wf_revision_fence BEFORE INSERT OR UPDATE OR DELETE ON public.weekly_focus_inventory FOR EACH ROW EXECUTE FUNCTION wf_revision_private.fence();
CREATE TRIGGER zz_wf_revision_fence BEFORE INSERT OR UPDATE OR DELETE ON public.weekly_focus_groups FOR EACH ROW EXECUTE FUNCTION wf_revision_private.fence();
CREATE TRIGGER zz_wf_revision_fence BEFORE INSERT OR UPDATE OR DELETE ON public.weekly_focus_group_apps FOR EACH ROW EXECUTE FUNCTION wf_revision_private.fence();
-- TRUNCATE does not fire row triggers. Preserve existing grants, but refuse
-- a table-wide erase while any protected scope exists.
CREATE FUNCTION wf_revision_private.truncate_fence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF EXISTS(SELECT FROM wf_revision_private.enrollment)
    OR EXISTS(SELECT FROM wf_revision_private.ordinary_boards WHERE retire_operation IS NOT NULL) THEN
   RAISE EXCEPTION 'Protected rows cannot be truncated' USING ERRCODE='42501';
 END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.truncate_fence() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER wf_revision_truncate BEFORE TRUNCATE ON public.weekly_focus_entries FOR EACH STATEMENT EXECUTE FUNCTION wf_revision_private.truncate_fence();
CREATE TRIGGER wf_revision_truncate BEFORE TRUNCATE ON public.weekly_focus_inventory FOR EACH STATEMENT EXECUTE FUNCTION wf_revision_private.truncate_fence();
CREATE TRIGGER wf_revision_truncate BEFORE TRUNCATE ON public.weekly_focus_groups FOR EACH STATEMENT EXECUTE FUNCTION wf_revision_private.truncate_fence();
CREATE TRIGGER wf_revision_truncate BEFORE TRUNCATE ON public.weekly_focus_group_apps FOR EACH STATEMENT EXECUTE FUNCTION wf_revision_private.truncate_fence();
-- Mirror retained project definitions to the original inventory arrays;
-- existing order and unknown fields are preserved. Restored/new cards append.
CREATE FUNCTION wf_revision_private.project_array(p_owner uuid,p_board text,p_projects jsonb,p_kind text,p_previous jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_agg(m.value ORDER BY coalesce(pos.ord,9223372036854775807),m.key),'[]'::jsonb)
 FROM jsonb_each(p_projects) m
 JOIN public.weekly_focus_entries e ON e.user_id=p_owner AND e.board_id=p_board AND e.item_key=m.key
 LEFT JOIN LATERAL (SELECT min(ord) AS ord FROM jsonb_array_elements(coalesce(p_previous,'[]'::jsonb))
      WITH ORDINALITY a(node,ord) WHERE node->>'id'=m.key) pos ON true
 WHERE split_part(m.key,':',1)=p_kind AND NOT e.removed
$$;
REVOKE ALL ON FUNCTION wf_revision_private.project_array(uuid,text,jsonb,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.project_array(uuid,text,jsonb,text,jsonb) TO wf_revision_writer;
CREATE FUNCTION wf_revision_private.mirror_inventory() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE prev public.weekly_focus_inventory%ROWTYPE; a jsonb;s jsonb;o jsonb;
BEGIN
 IF NOT NEW.created THEN RETURN NEW; END IF;
 SELECT * INTO prev FROM public.weekly_focus_inventory i WHERE i.user_id=NEW.user_id AND i.board_id=NEW.board_id;
 a:=wf_revision_private.project_array(NEW.user_id,NEW.board_id,NEW.projects,'app',prev.apps);
 s:=wf_revision_private.project_array(NEW.user_id,NEW.board_id,NEW.projects,'study',prev.study);
 o:=wf_revision_private.project_array(NEW.user_id,NEW.board_id,NEW.projects,'office',prev.office);
 IF prev.user_id IS NULL OR (prev.apps,prev.study,prev.office) IS DISTINCT FROM (a,s,o) THEN
   INSERT INTO public.weekly_focus_inventory(user_id,board_id,apps,study,office,updated_at)
     VALUES(NEW.user_id,NEW.board_id,a,s,o,statement_timestamp())
   ON CONFLICT(user_id,board_id) DO UPDATE SET apps=excluded.apps,study=excluded.study,office=excluded.office,updated_at=excluded.updated_at;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.mirror_inventory() FROM PUBLIC,anon,authenticated,service_role;
-- Checklist writes advance only the revision. Do not regenerate or
-- timestamp the legacy inventory arrays for a completion. Lifecycle writes
-- explicitly update these columns, including remove/restore with the same
-- project map, so their existing transactional mirror still runs.
CREATE TRIGGER wf_revision_mirror AFTER UPDATE OF projects,created,closed ON wf_revision_private.inventory FOR EACH ROW EXECUTE FUNCTION wf_revision_private.mirror_inventory();
-- Existing owner and history trigger definitions are not replaced.

CREATE FUNCTION wf_revision_private.read_entry(p_board text,p_item text)
RETURNS TABLE(epoch uuid,revision bigint,payload jsonb)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT n.epoch,e.revision,e.payload FROM public.weekly_focus_entries e
  JOIN wf_revision_private.enrollment n USING(user_id,board_id)
  WHERE e.user_id=wf_revision_private.subject() AND e.board_id=p_board
    AND e.item_key=p_item AND e.item_key ~ '^(app|study|office):' AND NOT e.removed
    AND NOT EXISTS(SELECT FROM wf_revision_private.inventory i WHERE i.user_id=e.user_id
      AND i.board_id=e.board_id AND (NOT i.created OR i.closed))
$$;
REVOKE ALL ON FUNCTION wf_revision_private.read_entry(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wf_revision_private.read_entry(text,text) TO wf_revision_writer;


-- A2B-9: validated graph traversal adapted from the existing repeat
-- prototype. Include inactive nodes so wrappers never become new leaves.
-- Call only after strict shape/ID/clock validation.
CREATE FUNCTION wf_revision_private.task_nodes(tasks jsonb)
RETURNS TABLE(node jsonb,ord bigint,id text,path text[],active boolean,leaf boolean)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  WITH RECURSIVE nodes AS (
    SELECT n,position,n->>'id' AS key,n->>'parentId' AS parent,
      NOT (n @> '{"archived":true}' OR n @> '{"del":true}') AS visible
    FROM jsonb_array_elements(tasks) WITH ORDINALITY AS rows(n,position)
  ), walk AS (
    SELECT key,ARRAY[key] AS ancestors,visible FROM nodes WHERE parent IS NULL
    UNION ALL
    SELECT n.key,w.ancestors||n.key,w.visible AND n.visible
    FROM walk w JOIN nodes n ON n.parent=w.key
    WHERE NOT n.key=ANY(w.ancestors)
  )
  SELECT n.n,n.position,n.key,w.ancestors,w.visible,
    NOT EXISTS(SELECT FROM nodes c WHERE c.parent=n.key)
  FROM walk w JOIN nodes n USING(key)
  WHERE (SELECT count(*) FROM walk)=(SELECT count(*) FROM nodes)
$$;
REVOKE ALL ON FUNCTION wf_revision_private.task_nodes(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wf_revision_private.task_nodes(jsonb) TO wf_revision_writer;

-- Private shared transaction for flat and opt-in advanced checklist commands.
-- Only the explicitly granted wrappers enter as the dedicated writer.
CREATE FUNCTION wf_revision_private.apply_flat_change(p_board text,p_item text,p_epoch uuid,
  p_operation uuid,p_base bigint,p_sub text,p_change jsonb,p_request text DEFAULT NULL,p_advanced boolean DEFAULT false)
RETURNS TABLE(status text,version bigint)
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  actor uuid := wf_revision_private.subject();
  enrolled_epoch uuid;
  entry public.weekly_focus_entries%ROWTYPE;
  saved wf_revision_private.receipts%ROWTYPE;
  kind text := p_change->>'kind';
  -- Roadmap has a private request receipt namespace. Ordinary RPCs cannot
  -- select it even if a caller happens to know the operation UUID.
  receipt_key text := CASE WHEN p_request IS NULL THEN p_item ELSE '__rm:'||p_request END;
  -- Preserve the existing ordinary completion/edit receipt encoding.
  intent jsonb := CASE WHEN p_request IS NOT NULL THEN jsonb_build_array('roadmap-v1',p_item,p_base,p_sub,p_change)
    WHEN p_advanced THEN jsonb_build_array('advanced-v1',p_base,p_sub,p_change)
    WHEN kind='done' THEN jsonb_build_array(p_base,p_sub,p_change->'value')
    ELSE jsonb_build_array('flat-edit-v1',p_base,p_sub,p_change) END;
  tasks jsonb; target jsonb; idx integer; latest bigint; stamp bigint; next_version bigint;
  fields jsonb; changed jsonb; field_name text; val jsonb; v text; order_ids jsonb;
  parent text; history jsonb; finished jsonb; next_tasks jsonb;
  wall_clock bigint:=floor(extract(epoch FROM statement_timestamp())*1000)::bigint;
  next_monday bigint:=(extract(epoch FROM ((date_trunc('week',statement_timestamp() AT TIME ZONE 'Asia/Tokyo')
                    + interval '7 days') AT TIME ZONE 'Asia/Tokyo'))*1000)::bigint;
BEGIN
  IF actor IS NULL OR nullif(p_board,'') IS NULL OR p_item IS NULL
     OR p_item !~ '^(app|study|office):.+$' OR p_item='app:cost-requests' THEN
    RETURN QUERY SELECT 'refused'::text,NULL::bigint; RETURN;
  END IF;
  IF p_epoch IS NULL OR p_operation IS NULL OR p_base IS NULL
     OR p_base NOT BETWEEN 1 AND 9007199254740990
     OR p_change IS NULL OR kind IS NULL
     OR (kind NOT IN ('reorder','repeat','weeklySchedule','nextRun','scheduledRun') AND nullif(p_sub,'') IS NULL)
     OR (kind IN ('reorder','repeat','weeklySchedule','nextRun','scheduledRun') AND p_sub IS NOT NULL)
     OR (kind='done' AND (p_change->'value' IS NULL OR p_change->'value'='null'::jsonb)) THEN
    RETURN QUERY SELECT 'missing-precondition'::text,NULL::bigint; RETURN;
  END IF;
  IF jsonb_typeof(p_change) IS DISTINCT FROM 'object' OR
     p_advanced IS NULL OR (p_advanced AND p_request IS NOT NULL) OR
     (kind NOT IN ('done','add','edit','remove','park','unpark','reorder') AND
       (NOT p_advanced OR kind NOT IN ('addChild','reparent','archive','restore','repeat','weeklySchedule','nextRun','scheduledRun'))) THEN
    RETURN QUERY SELECT 'refused'::text,NULL::bigint; RETURN;
  END IF;
  IF (kind='done' AND ((p_change-ARRAY['kind','value'])<>'{}'::jsonb OR jsonb_typeof(p_change->'value') IS DISTINCT FROM 'boolean'))
     OR (kind='add' AND ((p_change-ARRAY['kind','title'])<>'{}'::jsonb OR jsonb_typeof(p_change->'title') IS DISTINCT FROM 'string' OR p_change->>'title' !~ '[^[:space:]]'))
     OR (kind='edit' AND ((p_change-ARRAY['kind','fields'])<>'{}'::jsonb OR jsonb_typeof(p_change->'fields') IS DISTINCT FROM 'object' OR p_change->'fields'='{}'::jsonb))
     OR (kind IN ('remove','park','unpark') AND (p_change-'kind')<>'{}'::jsonb)
     OR (kind='reorder' AND ((p_change-ARRAY['kind','ids'])<>'{}'::jsonb OR jsonb_typeof(p_change->'ids') IS DISTINCT FROM 'array'))
     OR (kind='addChild' AND (p_change-ARRAY['kind','title','parentId']<>'{}'::jsonb OR
         jsonb_typeof(p_change->'title') IS DISTINCT FROM 'string' OR p_change->>'title' !~ '[^[:space:]]' OR
         jsonb_typeof(p_change->'parentId') IS DISTINCT FROM 'string' OR nullif(p_change->>'parentId','') IS NULL))
     OR (kind='reparent' AND (p_change-ARRAY['kind','parentId']<>'{}'::jsonb OR
         coalesce(jsonb_typeof(p_change->'parentId'),'missing') NOT IN ('string','null') OR p_change->>'parentId'=''))
     OR (kind IN ('archive','restore','nextRun','scheduledRun') AND p_change-'kind'<>'{}'::jsonb)
     OR (kind IN ('repeat','weeklySchedule') AND (p_change-ARRAY['kind','value']<>'{}'::jsonb OR
          jsonb_typeof(p_change->'value') IS DISTINCT FROM 'boolean')) THEN
    RETURN QUERY SELECT 'refused'::text,NULL::bigint; RETURN;
  END IF;
  -- Serialize against maintenance. Enrollment changes in this fixture are
  -- admin-only and performed under an exclusive entry-table lock.
  -- A zero-row UPDATE takes the required table lock using only the
  -- granted timestamp column privilege (LOCK TABLE would require broader
  -- table-level privileges). It cannot touch any entry or fire row triggers.
  UPDATE public.weekly_focus_entries SET updated_at=updated_at WHERE false;
  SELECT n.epoch INTO enrolled_epoch FROM wf_revision_private.enrollment n
    WHERE n.user_id=actor AND n.board_id=p_board;
  IF NOT FOUND OR enrolled_epoch IS DISTINCT FROM p_epoch THEN
    RETURN QUERY SELECT 'refused'::text,NULL::bigint; RETURN;
  END IF;
  PERFORM wf_revision_private.lock_board(actor,p_board);
  SELECT * INTO entry FROM public.weekly_focus_entries e
    WHERE e.user_id=actor AND e.board_id=p_board AND e.item_key=p_item FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'missing'::text,NULL::bigint; RETURN; END IF;
  SELECT * INTO saved FROM wf_revision_private.receipts r WHERE r.user_id=actor
    AND r.board_id=p_board AND r.epoch=p_epoch AND r.item_key=receipt_key AND r.operation=p_operation;
  IF FOUND THEN
    IF saved.intent=intent THEN RETURN QUERY SELECT 'replayed'::text,saved.applied_revision;
    ELSE RETURN QUERY SELECT 'id-reused'::text,entry.revision; END IF;
    RETURN;
  END IF;
  IF entry.revision<>p_base THEN RETURN QUERY SELECT 'conflict'::text,entry.revision; RETURN; END IF;
  IF NOT EXISTS(SELECT FROM wf_revision_private.inventory i WHERE i.user_id=actor AND i.board_id=p_board)
     OR NOT EXISTS(SELECT FROM public.weekly_focus_inventory i WHERE i.user_id=actor AND i.board_id=p_board)
     OR (wf_revision_private.unsupported(actor,p_board) AND NOT
        (p_request IS NULL AND
         (kind IN ('done','add','edit','remove','park','unpark','reorder')
          OR (p_advanced AND kind IN ('addChild','reparent','archive','restore','repeat','weeklySchedule','nextRun','scheduledRun')))
         AND wf_revision_private.mixed_completion_ready(actor,p_board,p_item)))
      OR entry.removed OR EXISTS(SELECT FROM wf_revision_private.inventory i WHERE i.user_id=actor
      AND i.board_id=p_board AND (NOT i.created OR i.closed OR i.revision>=9007199254740991)) THEN
    RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
  END IF;
  tasks := entry.payload->'subtasks';
  IF kind='add' AND (tasks IS NULL OR tasks='null'::jsonb) THEN tasks:='[]'::jsonb; END IF;
  IF jsonb_typeof(entry.payload) IS DISTINCT FROM 'object'
     OR coalesce(entry.payload->'taskSchemaVersion','1'::jsonb) <> '1'::jsonb
     OR coalesce(entry.payload->'repeatChecklist','false'::jsonb) NOT IN ('true'::jsonb,'false'::jsonb)
     OR (NOT p_advanced AND (coalesce(entry.payload->'repeatChecklist','false'::jsonb)<>'false'::jsonb OR entry.payload->>'nextWeeklyRun' IS NOT NULL))
     OR (p_advanced AND entry.payload->>'nextWeeklyRun' IS NOT NULL AND
        (entry.payload->'repeatChecklist' IS DISTINCT FROM 'true'::jsonb OR
         jsonb_typeof(entry.payload->'nextWeeklyRun') IS DISTINCT FROM 'number' OR
         entry.payload->>'nextWeeklyRun' !~ '^[1-9][0-9]{0,15}$' OR
         entry.payload->'nextWeeklyRun' > '9007199254740991'::jsonb))
     OR (p_advanced AND entry.payload ? 'checklistRuns' AND jsonb_typeof(entry.payload->'checklistRuns') IS DISTINCT FROM 'array')
     OR jsonb_typeof(tasks) IS DISTINCT FROM 'array' THEN
    RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
  END IF;
  IF EXISTS(SELECT FROM jsonb_array_elements(tasks) n
    WHERE jsonb_typeof(n) IS DISTINCT FROM 'object'
       OR jsonb_typeof(n->'id') IS DISTINCT FROM 'string' OR nullif(n->>'id','') IS NULL
       OR jsonb_typeof(n->'done') IS DISTINCT FROM 'boolean'
       OR n->>'occurrenceId' IS NOT NULL
       OR (NOT p_advanced AND (n->>'parentId' IS NOT NULL OR
           coalesce(n->'archived','false'::jsonb) NOT IN ('false'::jsonb,'null'::jsonb)))
       OR (p_advanced AND (n->>'src' IS NOT NULL OR
           (n->>'parentId' IS NOT NULL AND (jsonb_typeof(n->'parentId')<>'string' OR n->>'parentId'='')) OR
           coalesce(n->'archived','false'::jsonb) NOT IN ('true'::jsonb,'false'::jsonb,'null'::jsonb)))
       OR coalesce(n->'del','false'::jsonb) NOT IN ('true'::jsonb,'false'::jsonb,'null'::jsonb)
       OR (n->>'u' IS NOT NULL AND (jsonb_typeof(n->'u') <> 'number' OR n->>'u' !~ '^[0-9]{1,16}$')))
     OR EXISTS(SELECT FROM jsonb_array_elements(tasks) n GROUP BY n->>'id' HAVING count(*)<>1) THEN
    RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
  END IF;
  IF p_advanced AND (SELECT count(*) FROM wf_revision_private.task_nodes(tasks))<>jsonb_array_length(tasks) THEN
    RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
  END IF;
  SELECT coalesce(max((n->>'u')::bigint),0) INTO latest FROM jsonb_array_elements(tasks) n;
  IF latest>=9007199254740991 THEN RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN; END IF;
  stamp := greatest(latest+1,wall_clock);
  IF p_advanced AND kind IN ('repeat','weeklySchedule','nextRun','scheduledRun') THEN
    IF kind='repeat' THEN
      IF p_change->'value'='true'::jsonb AND NOT EXISTS(SELECT FROM wf_revision_private.task_nodes(tasks) WHERE active AND leaf) THEN
        RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
      END IF;
      entry.payload:=entry.payload||jsonb_build_object('repeatChecklist',p_change->'value');
      IF p_change->'value'='false'::jsonb THEN entry.payload:=entry.payload-'nextWeeklyRun'; END IF;
    ELSIF entry.payload->'repeatChecklist' IS DISTINCT FROM 'true'::jsonb THEN
      RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
    ELSIF kind='weeklySchedule' THEN
      IF p_change->'value'='true'::jsonb THEN
        IF NOT EXISTS(SELECT FROM wf_revision_private.task_nodes(tasks) WHERE active AND leaf) THEN
          RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
        END IF;
        IF entry.payload->>'nextWeeklyRun' IS NULL THEN
          entry.payload:=entry.payload||jsonb_build_object('nextWeeklyRun',next_monday);
        END IF;
      ELSE entry.payload:=entry.payload-'nextWeeklyRun'; END IF;
    ELSE
      IF kind='scheduledRun' AND (entry.payload->>'nextWeeklyRun' IS NULL OR
         entry.payload->'nextWeeklyRun'>to_jsonb(wall_clock)) THEN
        RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
      END IF;
      history:=coalesce(entry.payload->'checklistRuns','[]'::jsonb);
      SELECT jsonb_agg(CASE WHEN active THEN node||jsonb_build_object('done',false,'u',stamp)
                            ELSE node END ORDER BY ord),
        jsonb_agg(jsonb_build_object('id',id,'text',node->>'t') ORDER BY ord) FILTER(WHERE active AND leaf)
      INTO next_tasks,finished FROM wf_revision_private.task_nodes(tasks)
      HAVING bool_and(node @> '{"done":true}') FILTER(WHERE active);
      IF finished IS NULL THEN RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN; END IF;
      tasks:=next_tasks;
      entry.payload:=entry.payload||jsonb_build_object('checklistRuns',history||jsonb_build_array(
        jsonb_build_object('id',p_operation::text,'closedAt',wall_clock,'revision',p_base,'completedTasks',finished)
        || CASE WHEN kind='scheduledRun' THEN jsonb_build_object('scheduledFor',entry.payload->'nextWeeklyRun')
                ELSE '{}'::jsonb END));
      IF entry.payload->>'nextWeeklyRun' IS NOT NULL THEN
        entry.payload:=entry.payload||jsonb_build_object('nextWeeklyRun',next_monday);
      END IF;
    END IF;
  ELSIF kind='reorder' THEN
    order_ids:=p_change->'ids';
    -- Require every identity, including tombstones; no shared-source reorder.
    IF jsonb_array_length(order_ids)<>jsonb_array_length(tasks)
       OR EXISTS(SELECT FROM jsonb_array_elements(order_ids) id WHERE jsonb_typeof(id)<>'string')
       OR EXISTS(SELECT FROM jsonb_array_elements(order_ids) id GROUP BY id HAVING count(*)<>1)
       OR EXISTS(SELECT FROM jsonb_array_elements(tasks) n WHERE n->>'src' IS NOT NULL
          OR NOT (order_ids ? (n->>'id'))) THEN
      RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
    END IF;
    SELECT coalesce(jsonb_agg(n ORDER BY i.ord),'[]'::jsonb) INTO tasks
      FROM jsonb_array_elements_text(order_ids) WITH ORDINALITY i(id,ord)
      JOIN jsonb_array_elements(tasks) n ON n->>'id'=i.id;
  ELSE
    SELECT n,(ord-1)::integer INTO target,idx FROM jsonb_array_elements(tasks)
      WITH ORDINALITY AS t(n,ord) WHERE n->>'id'=p_sub;
    IF kind IN ('add','addChild') THEN
      IF FOUND THEN RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN; END IF;
      parent:=p_change->>'parentId';
      IF kind='addChild' AND NOT EXISTS(SELECT FROM wf_revision_private.task_nodes(tasks) WHERE id=parent AND active) THEN
        RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
      END IF;
      tasks:=tasks || jsonb_build_array(jsonb_build_object('id',p_sub,'t',p_change->>'title','done',false,'u',stamp)
        || CASE WHEN kind='addChild' THEN jsonb_build_object('parentId',parent) ELSE '{}'::jsonb END);
    ELSE
      IF NOT FOUND OR target @> '{"del":true}' OR target->>'src' IS NOT NULL THEN
        RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
      END IF;
      IF p_advanced THEN
        IF kind='restore' THEN
          IF NOT target @> '{"archived":true}' OR (target->>'parentId' IS NOT NULL AND
            NOT EXISTS(SELECT FROM wf_revision_private.task_nodes(tasks) WHERE id=target->>'parentId' AND active)) THEN
            RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
          END IF;
        ELSIF NOT EXISTS(SELECT FROM wf_revision_private.task_nodes(tasks) WHERE id=p_sub AND active) THEN
          RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
        END IF;
        IF kind='done' AND p_change->'value'='true'::jsonb AND EXISTS(
          SELECT FROM wf_revision_private.task_nodes(tasks) WHERE active AND id<>p_sub AND p_sub=ANY(path)
            AND NOT node @> '{"done":true}') THEN
          RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
        END IF;
        IF kind='reparent' AND p_change->>'parentId' IS NOT NULL AND NOT EXISTS(
          SELECT FROM wf_revision_private.task_nodes(tasks) WHERE id=p_change->>'parentId' AND active AND NOT p_sub=ANY(path)) THEN
          RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
        END IF;
      END IF;
      changed:=target;
      CASE kind
        WHEN 'archive' THEN changed:=target||'{"archived":true}'::jsonb;
        WHEN 'restore' THEN changed:=target||'{"archived":false}'::jsonb;
        WHEN 'reparent' THEN changed:=target||jsonb_build_object('parentId',p_change->'parentId');
        WHEN 'done' THEN changed:=target || jsonb_build_object('done',p_change->'value');
        WHEN 'remove' THEN changed:=target || '{"del":true}'::jsonb;
        WHEN 'park' THEN
          IF NOT target @> '{"lat":true}' THEN changed:=target || jsonb_build_object('lat',true,'latAt',stamp); END IF;
        WHEN 'unpark' THEN changed:=target || '{"lat":false,"latAt":0,"rv":""}'::jsonb;
        WHEN 'edit' THEN
          fields:=p_change->'fields';
          FOR field_name,val IN SELECT key,value FROM jsonb_each(fields) LOOP
            v:=fields->>field_name;
            IF field_name IN ('t','when','md','loc','rv') THEN
              IF jsonb_typeof(val) IS DISTINCT FROM 'string' OR
                 (field_name='t' AND v !~ '[^[:space:]]') OR
                 (field_name='md' AND v NOT IN ('b','p','o')) THEN
                RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
              END IF;
              IF field_name IN ('when','rv') AND v<>'' THEN
                IF v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}(T([01][0-9]|2[0-3]):[0-5][0-9])?$'
                   OR (field_name='rv' AND length(v)<>10) THEN
                  RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
                END IF;
                BEGIN PERFORM v::timestamp;
                EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
                  RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
                END;
              END IF;
            ELSIF field_name IN ('urg','dl') THEN
              IF jsonb_typeof(val) IS DISTINCT FROM 'boolean' THEN
                RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
              END IF;
            ELSIF field_name='tag' THEN
              IF val<>'null'::jsonb AND (jsonb_typeof(val)<>'string' OR v NOT IN ('','ca','cd','cw','td')) THEN
                RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
              END IF;
            ELSIF field_name='ctx' THEN
              IF jsonb_typeof(val) IS DISTINCT FROM 'array' THEN
                RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
              END IF;
              IF EXISTS(SELECT FROM jsonb_array_elements(val) c
                   WHERE jsonb_typeof(c)<>'string' OR c#>>'{}' !~ '[^[:space:]]')
                 OR EXISTS(SELECT FROM jsonb_array_elements(val) c GROUP BY c HAVING count(*)<>1) THEN
                RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
              END IF;
            ELSE
              -- Identity, source, history, completion and clock are not editable fields.
              RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
            END IF;
          END LOOP;
          changed:=target || fields;
          IF ((fields ? 'when' OR fields ? 'dl') AND changed @> '{"dl":true}'
               AND coalesce(changed->>'when','')='')
             OR (fields ? 'rv' AND coalesce(changed->>'rv','')<>'' AND NOT changed @> '{"lat":true}') THEN
            RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
          END IF;
      END CASE;
      IF changed IS DISTINCT FROM target THEN
        tasks:=jsonb_set(tasks,ARRAY[idx::text],changed || jsonb_build_object('u',stamp));
      END IF;
    END IF;
  END IF;
  -- Reuse TaskEngine's invariant: any active unfinished descendant
  -- reopens its active ancestors; never automatically complete a wrapper.
  IF p_advanced THEN
    IF (SELECT count(*) FROM wf_revision_private.task_nodes(tasks))<>jsonb_array_length(tasks) THEN
      RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
    END IF;
    WITH nodes AS (SELECT * FROM wf_revision_private.task_nodes(tasks)),
    reopen AS (SELECT DISTINCT unnest(path) AS ancestor FROM nodes WHERE active AND NOT node @> '{"done":true}')
    SELECT coalesce(jsonb_agg(CASE WHEN n.active AND n.node @> '{"done":true}' AND r.ancestor IS NOT NULL
      THEN n.node||jsonb_build_object('done',false,'u',stamp) ELSE n.node END ORDER BY n.ord),'[]'::jsonb)
    INTO tasks FROM nodes n LEFT JOIN reopen r ON r.ancestor=n.id;
  END IF;
  UPDATE public.weekly_focus_entries e SET payload=jsonb_set(entry.payload,'{subtasks}',tasks),
    updated_at=statement_timestamp() WHERE e.user_id=actor AND e.board_id=p_board
    AND e.item_key=p_item RETURNING e.revision INTO next_version;
  IF next_version IS DISTINCT FROM p_base+1 THEN RAISE EXCEPTION 'Revision not confirmed'; END IF;
  -- A registered board revision covers every constituent checklist edit.
  -- This makes a reviewed closure stale after any competing task mutation.
  UPDATE wf_revision_private.inventory i SET revision=i.revision+1
    WHERE i.user_id=actor AND i.board_id=p_board;
  INSERT INTO wf_revision_private.receipts(user_id,board_id,epoch,item_key,operation,intent,applied_revision)
    VALUES(actor,p_board,p_epoch,receipt_key,p_operation,intent,next_version);
  RETURN QUERY SELECT 'applied'::text,next_version;
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.apply_flat_change(text,text,uuid,uuid,bigint,text,jsonb,text,boolean) FROM PUBLIC;
ALTER FUNCTION wf_revision_private.apply_flat_change(text,text,uuid,uuid,bigint,text,jsonb,text,boolean) OWNER TO wf_revision_writer;

-- The old completion signature and receipt representation are preserved.
CREATE FUNCTION wf_revision_private.complete(p_board text,p_item text,p_epoch uuid,
  p_operation uuid,p_base bigint,p_sub text,p_done boolean)
RETURNS TABLE(status text,version bigint)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT * FROM wf_revision_private.apply_flat_change(p_board,p_item,p_epoch,p_operation,
    p_base,p_sub,jsonb_build_object('kind','done','value',p_done))
$$;
CREATE FUNCTION wf_revision_private.edit_task(p_board text,p_item text,p_epoch uuid,
  p_operation uuid,p_base bigint,p_sub text,p_change jsonb)
RETURNS TABLE(status text,version bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_change->>'kind'='done' THEN
    RETURN QUERY SELECT 'refused'::text,NULL::bigint; RETURN;
  END IF;
  RETURN QUERY SELECT * FROM wf_revision_private.apply_flat_change(p_board,p_item,p_epoch,p_operation,
    p_base,p_sub,p_change);
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.complete(text,text,uuid,uuid,bigint,text,boolean),
  wf_revision_private.edit_task(text,text,uuid,uuid,bigint,text,jsonb) FROM PUBLIC;
ALTER FUNCTION wf_revision_private.complete(text,text,uuid,uuid,bigint,text,boolean) OWNER TO wf_revision_writer;
ALTER FUNCTION wf_revision_private.edit_task(text,text,uuid,uuid,bigint,text,jsonb) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION wf_revision_private.complete(text,text,uuid,uuid,bigint,text,boolean),
  wf_revision_private.edit_task(text,text,uuid,uuid,bigint,text,jsonb) TO wf_revision_writer;

-- Explicit opt-in. Roadmap and legacy flat endpoints cannot select this path.
CREATE FUNCTION wf_revision_private.edit_advanced(p_board text,p_item text,p_epoch uuid,
  p_operation uuid,p_base bigint,p_sub text,p_change jsonb)
RETURNS TABLE(status text,version bigint)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT * FROM wf_revision_private.apply_flat_change(p_board,p_item,p_epoch,p_operation,
    p_base,p_sub,p_change,NULL,true)
$$;
REVOKE ALL ON FUNCTION wf_revision_private.edit_advanced(text,text,uuid,uuid,bigint,text,jsonb) FROM PUBLIC;
ALTER FUNCTION wf_revision_private.edit_advanced(text,text,uuid,uuid,bigint,text,jsonb) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION wf_revision_private.edit_advanced(text,text,uuid,uuid,bigint,text,jsonb) TO wf_revision_writer;

-- A2B-7: install only in the disposable activation fixture.
-- Reuse the exact account, board, epoch and writer boundary. The board
-- revision covers both inventory and every entry mutation on this scope.
CREATE FUNCTION wf_revision_private.read_lifecycle(p_board text)
RETURNS TABLE(epoch uuid,revision bigint,payload jsonb)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT n.epoch,i.revision,jsonb_build_object('created',i.created,'closed',i.closed,
    'projects',i.projects,'entries',coalesce((SELECT jsonb_object_agg(e.item_key,
      jsonb_build_object('revision',e.revision,'removed',e.removed,'payload',e.payload))
      FROM public.weekly_focus_entries e WHERE e.user_id=i.user_id AND e.board_id=i.board_id
        AND e.item_key ~ '^(app|study|office):.+'),'{}'::jsonb),
    'unsupported',wf_revision_private.unsupported(i.user_id,i.board_id))
  FROM wf_revision_private.inventory i JOIN wf_revision_private.enrollment n USING(user_id,board_id)
  WHERE i.user_id=wf_revision_private.subject() AND i.board_id=p_board
$$;
REVOKE ALL ON FUNCTION wf_revision_private.read_lifecycle(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wf_revision_private.read_lifecycle(text) TO wf_revision_writer;

CREATE FUNCTION wf_revision_private.change_lifecycle(p_board text,p_epoch uuid,p_operation uuid,
  p_base bigint,p_change jsonb)
RETURNS TABLE(status text,version bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  actor uuid := wf_revision_private.subject();
  b wf_revision_private.inventory%ROWTYPE;
  e public.weekly_focus_entries%ROWTYPE;
  saved wf_revision_private.receipts%ROWTYPE;
  kind text := p_change->>'kind';
  item text := p_change->>'item';
  fields jsonb; k text; v jsonb; next_version bigint;
  intent jsonb := jsonb_build_array('lifecycle-v1',p_base,p_change);
BEGIN
  IF actor IS NULL OR nullif(p_board,'') IS NULL OR p_epoch IS NULL OR p_operation IS NULL
    OR p_base IS NULL OR p_base NOT BETWEEN 0 AND 9007199254740990
    OR jsonb_typeof(p_change) IS DISTINCT FROM 'object' OR kind IS NULL THEN
    RETURN QUERY SELECT 'refused'::text,NULL::bigint; RETURN;
  END IF;
  -- Coordinate with the same maintenance lock as the flat writer.
  UPDATE public.weekly_focus_entries SET updated_at=updated_at WHERE false;
  IF NOT EXISTS(SELECT FROM wf_revision_private.enrollment n WHERE n.user_id=actor
    AND n.board_id=p_board AND n.epoch=p_epoch) THEN
    RETURN QUERY SELECT 'refused'::text,NULL::bigint; RETURN;
  END IF;
  PERFORM wf_revision_private.lock_board(actor,p_board);
  SELECT * INTO b FROM wf_revision_private.inventory i WHERE i.user_id=actor AND i.board_id=p_board FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'refused'::text,NULL::bigint; RETURN; END IF;
  SELECT * INTO saved FROM wf_revision_private.receipts x WHERE x.user_id=actor AND x.board_id=p_board
    AND x.epoch=p_epoch AND x.item_key='__lifecycle' AND x.operation=p_operation;
  IF FOUND THEN
    IF saved.intent=intent THEN RETURN QUERY SELECT 'replayed'::text,saved.applied_revision;
    ELSE RETURN QUERY SELECT 'id-reused'::text,b.revision; END IF;
    RETURN;
  END IF;
  IF b.revision<>p_base THEN RETURN QUERY SELECT 'conflict'::text,b.revision; RETURN; END IF;
  IF b.closed OR wf_revision_private.unsupported(actor,p_board)
     OR (b.created AND NOT EXISTS(SELECT FROM public.weekly_focus_inventory i
         WHERE i.user_id=actor AND i.board_id=p_board)) THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
  -- Never accept a partial or ambiguous inventory. A closed board cannot
  -- be recreated and deleted identities cannot be recycled.
  IF EXISTS(SELECT FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board
      AND x.item_key ~ '^(app|study|office):.+' AND NOT (b.projects ? x.item_key))
     OR EXISTS(SELECT FROM jsonb_object_keys(b.projects) id
       WHERE NOT EXISTS(SELECT FROM public.weekly_focus_entries x WHERE x.user_id=actor
           AND x.board_id=p_board AND x.item_key=id)) THEN
    RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
  END IF;
  IF kind='create_board' THEN
    IF p_change-'kind'<>'{}'::jsonb OR b.created OR b.projects<>'{}'::jsonb OR
       EXISTS(SELECT FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board) OR
       EXISTS(SELECT FROM public.weekly_focus_inventory i WHERE i.user_id=actor AND i.board_id=p_board) THEN
      RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
    END IF;
    b.created:=true;
  ELSIF NOT b.created THEN
    RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
  ELSIF kind='close_board' THEN
    -- The non-project writers (Roadmap/CC, board meta, etc.) have not yet
    -- been integrated. Never pretend closure succeeded if they exist.
    IF p_change-'kind'<>'{}'::jsonb OR EXISTS(SELECT FROM public.weekly_focus_entries x
      WHERE x.user_id=actor AND x.board_id=p_board AND (x.item_key !~ '^(app|study|office):.+'
         OR x.revision>=9007199254740991)) THEN
      RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
    END IF;
    UPDATE public.weekly_focus_entries x SET removed=true,updated_at=statement_timestamp()
      WHERE x.user_id=actor AND x.board_id=p_board AND NOT x.removed;
    b.closed:=true;
  ELSE
    IF jsonb_typeof(p_change->'item') IS DISTINCT FROM 'string' OR item !~ '^(app|study|office):.+$' OR item='app:cost-requests' THEN
      RETURN QUERY SELECT 'refused'::text,NULL::bigint; RETURN;
    END IF;
    SELECT * INTO e FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board
      AND x.item_key=item FOR UPDATE;
    IF kind='create_project' THEN
      IF FOUND OR b.projects ? item OR p_change-ARRAY['kind','item','name','group']<>'{}'::jsonb OR
         jsonb_typeof(p_change->'name') IS DISTINCT FROM 'string' OR
         jsonb_typeof(p_change->'group') IS DISTINCT FROM 'string' OR
         p_change->>'name' !~ '[^[:space:]]' OR p_change->>'group' !~ '[^[:space:]]' THEN
        RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
      END IF;
      b.projects:=b.projects||jsonb_build_object(item,jsonb_build_object('id',item,
        'name',p_change->>'name','group',p_change->>'group'));
      INSERT INTO public.weekly_focus_entries(user_id,board_id,item_key,payload,updated_at)
        VALUES(actor,p_board,item,'{"active":true,"subtasks":[]}'::jsonb,statement_timestamp());
    ELSE
      IF NOT FOUND OR NOT (b.projects ? item) THEN
        RETURN QUERY SELECT 'missing'::text,NULL::bigint; RETURN;
      END IF;
      IF jsonb_typeof(p_change->'entryBase') IS DISTINCT FROM 'number' OR
         (p_change->>'entryBase') !~ '^[0-9]{1,16}$' OR
         (p_change->>'entryBase')::numeric<>e.revision OR e.revision>=9007199254740991 THEN
        RETURN QUERY SELECT 'conflict'::text,b.revision; RETURN;
      END IF;
      IF kind IN ('remove_project','restore_project') THEN
        IF p_change-ARRAY['kind','item','entryBase']<>'{}'::jsonb OR e.removed=(kind='remove_project') THEN
          RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
        END IF;
        UPDATE public.weekly_focus_entries x SET removed=(kind='remove_project'),updated_at=statement_timestamp()
          WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key=item;
      ELSIF kind IN ('edit_project','edit_entry') THEN
        fields:=p_change->'fields';
        IF e.removed OR p_change-ARRAY['kind','item','entryBase','fields']<>'{}'::jsonb OR
           jsonb_typeof(fields) IS DISTINCT FROM 'object' OR fields='{}'::jsonb THEN
          RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
        END IF;
        FOR k,v IN SELECT key,value FROM jsonb_each(fields) LOOP
          IF kind='edit_project' THEN
            IF k NOT IN ('name','group') OR jsonb_typeof(v)<>'string' OR v#>>'{}' !~ '[^[:space:]]' THEN
              RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
            END IF;
          ELSIF NOT ((k IN ('objective','notes') AND jsonb_typeof(v)='string') OR
              (k IN ('active','arch','upd') AND jsonb_typeof(v)='boolean') OR
              (k='pri' AND v IN ('"H"'::jsonb,'"M"'::jsonb,'"L"'::jsonb,'null'::jsonb))) THEN
            RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
          END IF;
        END LOOP;
        IF kind='edit_project' THEN
          b.projects:=jsonb_set(b.projects,ARRAY[item],(b.projects->item)||fields);
        END IF;
        -- Even a project-name change advances the matching entry revision;
        -- preserve every existing payload field, task, history and source.
        UPDATE public.weekly_focus_entries x SET payload=CASE WHEN kind='edit_entry' THEN e.payload||fields
          ELSE e.payload END,updated_at=statement_timestamp()
          WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key=item;
      ELSE
        RETURN QUERY SELECT 'refused'::text,NULL::bigint; RETURN;
      END IF;
    END IF;
  END IF;
  UPDATE wf_revision_private.inventory i SET revision=i.revision+1,projects=b.projects,created=b.created,closed=b.closed
    WHERE i.user_id=actor AND i.board_id=p_board RETURNING i.revision INTO next_version;
  IF next_version IS DISTINCT FROM p_base+1 THEN RAISE EXCEPTION 'Lifecycle revision not confirmed'; END IF;
  INSERT INTO wf_revision_private.receipts(user_id,board_id,epoch,item_key,operation,intent,applied_revision) VALUES(actor,p_board,p_epoch,'__lifecycle',p_operation,intent,next_version);
  RETURN QUERY SELECT 'applied'::text,next_version;
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.change_lifecycle(text,uuid,uuid,bigint,jsonb) FROM PUBLIC;
ALTER FUNCTION wf_revision_private.change_lifecycle(text,uuid,uuid,bigint,jsonb) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION wf_revision_private.change_lifecycle(text,uuid,uuid,bigint,jsonb) TO wf_revision_writer;

-- A2B-10 read-only mount admission. No enrollment RPC, grants to CC,
-- or caller-supplied owner. Only existing registered fixture boards qualify.
CREATE FUNCTION wf_revision_private.read_mount(p_board text)
RETURNS TABLE(owner_id uuid,board_id text,epoch uuid,protocol integer)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT n.user_id,n.board_id,n.epoch,1
 FROM wf_revision_private.enrollment n JOIN wf_revision_private.inventory i USING(user_id,board_id)
 WHERE n.user_id=wf_revision_private.subject() AND n.board_id=p_board
$$;
CREATE FUNCTION wf_revision_private.list_mount_boards()
RETURNS TABLE(board_id text)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT n.board_id FROM wf_revision_private.enrollment n
 JOIN wf_revision_private.inventory i USING(user_id,board_id)
 WHERE n.user_id=wf_revision_private.subject() ORDER BY n.board_id
$$;
REVOKE ALL ON FUNCTION wf_revision_private.read_mount(text),wf_revision_private.list_mount_boards() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wf_revision_private.read_mount(text),wf_revision_private.list_mount_boards() TO wf_revision_writer;

CREATE TABLE wf_revision_private.roadmap_requests (
  user_id uuid NOT NULL,board_id text NOT NULL,epoch uuid NOT NULL,seq text NOT NULL CHECK(seq ~ '^[1-9][0-9]{0,18}$'),
  item_key text NOT NULL CHECK(item_key ~ '^(app|study|office):.+'),sub_id text NOT NULL CHECK(sub_id<>''),
  base bigint NOT NULL CHECK(base BETWEEN 1 AND 9007199254740990),
  kind text NOT NULL CHECK(kind IN ('task.done','task.skipped')),
  operation uuid NOT NULL DEFAULT gen_random_uuid(),
  PRIMARY KEY(user_id,board_id,epoch,seq)
);
ALTER TABLE wf_revision_private.roadmap_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_roadmap_requests ON wf_revision_private.roadmap_requests FOR SELECT TO wf_revision_writer
  USING(user_id=wf_revision_private.subject());
GRANT SELECT ON wf_revision_private.roadmap_requests TO wf_revision_writer;

CREATE FUNCTION wf_revision_private.apply_roadmap(p_board text,p_epoch uuid,p_seq text,
  p_item text,p_sub text,p_base bigint,p_kind text)
RETURNS TABLE(status text,version bigint,at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  actor uuid:=wf_revision_private.subject();
  req wf_revision_private.roadmap_requests%ROWTYPE;
  outcome record;
  committed_at timestamptz;
BEGIN
  IF session_user<>'authenticator' OR actor IS NULL OR p_epoch IS NULL OR
     nullif(p_board,'') IS NULL OR p_seq IS NULL OR p_seq !~ '^[1-9][0-9]{0,18}$'
     OR p_base IS NULL OR p_base NOT BETWEEN 1 AND 9007199254740990 THEN
    RETURN QUERY SELECT 'refused'::text,NULL::bigint,NULL::timestamptz; RETURN;
  END IF;
  SELECT * INTO req FROM wf_revision_private.roadmap_requests r WHERE r.user_id=actor AND
    r.board_id=p_board AND r.epoch=p_epoch AND r.seq=p_seq;
  IF NOT FOUND OR (req.item_key,req.sub_id,req.base,req.kind) IS DISTINCT FROM
     (p_item,p_sub,p_base,p_kind) THEN
    RETURN QUERY SELECT 'refused'::text,NULL::bigint,NULL::timestamptz; RETURN;
  END IF;
  SELECT * INTO outcome FROM wf_revision_private.apply_flat_change(p_board,p_item,p_epoch,req.operation,p_base,p_sub,
    CASE p_kind WHEN 'task.done' THEN '{"kind":"done","value":true}'::jsonb
      ELSE '{"kind":"park"}'::jsonb END,p_seq);
  IF outcome.status IN ('applied','replayed') THEN
    SELECT r.applied_at INTO committed_at FROM wf_revision_private.receipts r WHERE r.user_id=actor
      AND r.board_id=p_board AND r.epoch=p_epoch AND r.item_key='__rm:'||p_seq AND r.operation=req.operation;
    IF committed_at IS NULL THEN RAISE EXCEPTION 'Roadmap receipt missing'; END IF;
  END IF;
  RETURN QUERY SELECT outcome.status,outcome.version,committed_at;
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.apply_roadmap(text,uuid,text,text,text,bigint,text) FROM PUBLIC;
ALTER FUNCTION wf_revision_private.apply_roadmap(text,uuid,text,text,text,bigint,text) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION wf_revision_private.apply_roadmap(text,uuid,text,text,text,bigint,text) TO wf_revision_writer;


-- A2C: absence of a read_mount row is not proof of a legacy board.
-- This explicit disposition is scoped to the authenticated subject, not
-- a caller-supplied owner. It never creates enrollment or qualifies a target.
CREATE FUNCTION wf_revision_private.read_scope(p_board text)
RETURNS TABLE(owner_id uuid,board_id text,epoch uuid,protocol integer,mode text)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT a.actor,p_board,n.epoch,1,
   CASE
     WHEN wf_revision_private.ordinary_retired(a.actor,p_board) THEN 'held'
     WHEN n.user_id IS NULL THEN CASE
       WHEN EXISTS(SELECT FROM wf_revision_private.receipts x WHERE x.user_id=a.actor AND x.board_id=p_board)
         OR EXISTS(SELECT FROM wf_revision_private.roadmap_requests x WHERE x.user_id=a.actor AND x.board_id=p_board)
       THEN 'held' ELSE 'legacy' END
     -- Mixed admission is only for an independent, mapped checklist.
     -- It never authorizes the full lifecycle or ancillary writers.
     WHEN i.created AND NOT i.closed AND wf_revision_private.unsupported(a.actor,p_board)
       AND EXISTS(SELECT FROM public.weekly_focus_entries e
          WHERE e.user_id=a.actor AND e.board_id=p_board AND NOT e.removed
            AND wf_revision_private.mixed_completion_ready(a.actor,p_board,e.item_key))
       THEN 'mixed'
     WHEN i.user_id IS NULL OR wf_revision_private.unsupported(a.actor,p_board)
       OR (i.created AND NOT EXISTS(SELECT FROM public.weekly_focus_inventory v
           WHERE v.user_id=a.actor AND v.board_id=p_board AND jsonb_typeof(v.apps)='array'
             AND jsonb_typeof(v.study)='array' AND jsonb_typeof(v.office)='array'))
       OR (NOT i.created AND (i.projects<>'{}'::jsonb
           OR EXISTS(SELECT FROM public.weekly_focus_inventory v WHERE v.user_id=a.actor AND v.board_id=p_board)
           OR EXISTS(SELECT FROM public.weekly_focus_entries e WHERE e.user_id=a.actor AND e.board_id=p_board)))
       THEN 'held'
     ELSE 'revision'
   END
 FROM (SELECT wf_revision_private.subject() AS actor) a
 LEFT JOIN wf_revision_private.enrollment n ON n.user_id=a.actor AND n.board_id=p_board
 LEFT JOIN wf_revision_private.inventory i ON i.user_id=n.user_id AND i.board_id=n.board_id
 WHERE a.actor IS NOT NULL AND nullif(btrim(p_board),'') IS NOT NULL
$$;
REVOKE ALL ON FUNCTION wf_revision_private.read_scope(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.read_scope(text) TO wf_revision_writer;

-- Candidate ordinary-board lifecycle. No broad grants or direct DELETE
-- endpoint: only new names and retirement of candidate-created, still-empty
-- boards. Preserve the original inventory row as well as all history.
-- The definer is limited to fixed statements, with no caller-supplied owner.
CREATE FUNCTION wf_revision_private.ordinary_lifecycle(p_board text,p_kind text,p_operation uuid)
RETURNS TABLE(owner_id uuid,board_id text,operation uuid,status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' AS $$
DECLARE actor uuid:=wf_revision_private.subject(); saved wf_revision_private.ordinary_boards%ROWTYPE;
BEGIN
 IF actor IS NULL OR p_board IS NULL OR p_board<>btrim(p_board)
    OR length(p_board) NOT BETWEEN 1 AND 100 OR p_board ~ '[[:cntrl:]]'
    OR lower(p_board) IN ('my-week','my_week') OR lower(p_board) LIKE 'wf-%'
    OR left(p_board,2)='__' OR p_operation IS NULL
    OR p_kind IS NULL OR p_kind NOT IN ('create','retire')
    OR current_setting('transaction_isolation')<>'read committed' THEN
   RETURN QUERY SELECT actor,p_board,p_operation,'refused'::text; RETURN;
 END IF;
 -- Same public-table order as installation/maintenance. Never wait behind
 -- concurrent edits, and never allow a partial create/retire to commit.
 LOCK TABLE public.weekly_focus_entries,public.weekly_focus_inventory,
   public.weekly_focus_groups,public.weekly_focus_group_apps,public.weekly_focus_history,
   wf_revision_private.enrollment,wf_revision_private.receipts,
   wf_revision_private.roadmap_requests,wf_revision_private.ordinary_boards
   IN SHARE ROW EXCLUSIVE MODE NOWAIT;
 IF EXISTS(SELECT FROM wf_revision_private.enrollment n WHERE n.user_id=actor AND n.board_id=p_board)
    OR EXISTS(SELECT FROM wf_revision_private.receipts r WHERE r.user_id=actor AND r.board_id=p_board)
    OR EXISTS(SELECT FROM wf_revision_private.roadmap_requests r WHERE r.user_id=actor AND r.board_id=p_board) THEN
   RETURN QUERY SELECT actor,p_board,p_operation,'held'::text; RETURN;
 END IF;
 SELECT * INTO saved FROM wf_revision_private.ordinary_boards b WHERE b.user_id=actor AND b.board_id=p_board;
 IF saved.retire_operation IS NOT NULL THEN
   RETURN QUERY SELECT actor,p_board,p_operation,
     CASE WHEN p_kind='retire' AND saved.retire_operation=p_operation THEN 'replayed' ELSE 'held' END;
   RETURN;
 END IF;
 IF p_kind='create' AND saved.create_operation=p_operation
    AND EXISTS(SELECT FROM public.weekly_focus_inventory i WHERE i.user_id=actor AND i.board_id=p_board) THEN
   RETURN QUERY SELECT actor,p_board,p_operation,'replayed'::text; RETURN;
 END IF;
 -- Any remaining entry, group, membership or history is a hold, even
 -- if the inventory is empty. Existing boards cannot be adopted/deleted.
 IF EXISTS(SELECT FROM public.weekly_focus_entries e WHERE e.user_id=actor AND e.board_id=p_board)
    OR EXISTS(SELECT FROM public.weekly_focus_groups g WHERE g.user_id=actor AND g.board_id=p_board)
    OR EXISTS(SELECT FROM public.weekly_focus_group_apps g WHERE g.user_id=actor AND g.board_id=p_board)
    OR EXISTS(SELECT FROM public.weekly_focus_history h WHERE h.user_id=actor AND h.board_id=p_board) THEN
   RETURN QUERY SELECT actor,p_board,p_operation,'held'::text; RETURN;
 END IF;
 IF p_kind='create' THEN
   IF saved.user_id IS NOT NULL OR EXISTS(SELECT FROM public.weekly_focus_inventory i
       WHERE i.user_id=actor AND i.board_id=p_board) THEN
     RETURN QUERY SELECT actor,p_board,p_operation,'exists'::text; RETURN;
   END IF;
   INSERT INTO public.weekly_focus_inventory(user_id,board_id,apps,study,office,updated_at)
     VALUES(actor,p_board,'[]'::jsonb,'[]'::jsonb,'[]'::jsonb,statement_timestamp());
   -- Check the actual insert, including existing owner triggers.
   IF NOT EXISTS(SELECT FROM public.weekly_focus_inventory i WHERE i.user_id=actor AND i.board_id=p_board
       AND i.apps='[]'::jsonb AND i.study='[]'::jsonb AND i.office='[]'::jsonb) THEN
     RAISE EXCEPTION 'Ordinary board creation was not confirmed';
   END IF;
   INSERT INTO wf_revision_private.ordinary_boards(user_id,board_id,create_operation)
     VALUES(actor,p_board,p_operation);
   RETURN QUERY SELECT actor,p_board,p_operation,'created'::text;
 ELSE
   IF saved.user_id IS NULL OR saved.create_operation=p_operation
     OR NOT EXISTS(SELECT FROM public.weekly_focus_inventory i WHERE i.user_id=actor AND i.board_id=p_board
       AND i.apps='[]'::jsonb AND i.study='[]'::jsonb AND i.office='[]'::jsonb) THEN
     RETURN QUERY SELECT actor,p_board,p_operation,'held'::text; RETURN;
   END IF;
   UPDATE wf_revision_private.ordinary_boards b SET retire_operation=p_operation
     WHERE b.user_id=actor AND b.board_id=p_board AND b.retire_operation IS NULL;
   IF NOT FOUND THEN RAISE EXCEPTION 'Ordinary board retirement was not confirmed'; END IF;
   RETURN QUERY SELECT actor,p_board,p_operation,'retired'::text;
 END IF;
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.ordinary_lifecycle(text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.ordinary_lifecycle(text,text,uuid) TO wf_revision_writer;

CREATE FUNCTION public.wf_rev_ordinary_lifecycle(p_board text,p_kind text,p_operation uuid)
RETURNS TABLE(owner_id uuid,board_id text,operation uuid,status text)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT * FROM wf_revision_private.ordinary_lifecycle(p_board,p_kind,p_operation)
$$;
REVOKE ALL ON FUNCTION public.wf_rev_ordinary_lifecycle(text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_ordinary_lifecycle(text,text,uuid) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_ordinary_lifecycle(text,text,uuid) TO authenticated;

-- Discovery of names only. Retired names stay in the physical inventory
-- for recovery but are not selectable via the new candidate board list.
CREATE FUNCTION wf_revision_private.list_inventory_boards()
RETURNS TABLE(board_id text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT i.board_id FROM public.weekly_focus_inventory i
 WHERE i.user_id=wf_revision_private.subject() AND NOT wf_revision_private.ordinary_retired(i.user_id,i.board_id)
 ORDER BY i.board_id
$$;
REVOKE ALL ON FUNCTION wf_revision_private.list_inventory_boards() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.list_inventory_boards() TO wf_revision_writer;
CREATE FUNCTION public.wf_rev_list_inventory_boards()
RETURNS TABLE(board_id text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT * FROM wf_revision_private.list_inventory_boards()
$$;
REVOKE ALL ON FUNCTION public.wf_rev_list_inventory_boards() FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_list_inventory_boards() OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_list_inventory_boards() TO authenticated;

-- Project only the eligible target cards, not the ordinary mixed-board
-- document, special Cost row, ancillary payloads, or group membership.
-- The existing typed checklist RPCs independently validate the task graph,
-- mapping, epoch and base revision in the transaction.
CREATE FUNCTION wf_revision_private.read_mixed(p_board text)
RETURNS TABLE(owner_id uuid,board_id text,epoch uuid,item_key text,name text,revision bigint,payload jsonb)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT s.owner_id,s.board_id,s.epoch,e.item_key,i.projects->e.item_key->>'name',e.revision,e.payload
 FROM wf_revision_private.read_scope(p_board) s
 JOIN wf_revision_private.inventory i ON (i.user_id,i.board_id)=(s.owner_id,s.board_id)
 JOIN public.weekly_focus_entries e ON (e.user_id,e.board_id)=(i.user_id,i.board_id)
 WHERE s.mode='mixed' AND NOT e.removed
   AND wf_revision_private.mixed_completion_ready(s.owner_id,s.board_id,e.item_key)
   AND jsonb_typeof(i.projects->e.item_key->'name')='string'
   AND nullif(btrim(i.projects->e.item_key->>'name'),'') IS NOT NULL
 ORDER BY e.item_key
$$;
REVOKE ALL ON FUNCTION wf_revision_private.read_mixed(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.read_mixed(text) TO wf_revision_writer;
CREATE FUNCTION public.wf_rev_read_mixed(p_board text)
RETURNS TABLE(owner_id uuid,board_id text,epoch uuid,item_key text,name text,revision bigint,payload jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT * FROM wf_revision_private.read_mixed(p_board)
$$;
REVOKE ALL ON FUNCTION public.wf_rev_read_mixed(text) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_read_mixed(text) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_read_mixed(text) TO authenticated;

-- A2C: narrow goal/group management projection. Board revision serializes
-- checklist and ancillary changes. Only names and association identities
-- are projected; links, notes and other metadata stay in original rows.
CREATE FUNCTION wf_revision_private.goal_names(p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE goals jsonb; result jsonb;
BEGIN
 IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_payload->'meta') IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;
 goals:=coalesce(p_payload#>'{meta,goals}','[]'::jsonb);
 IF jsonb_typeof(goals) IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(goals) g WHERE jsonb_typeof(g) IS DISTINCT FROM 'object'
       OR jsonb_typeof(g->'id') IS DISTINCT FROM 'string' OR nullif(btrim(g->>'id'),'') IS NULL
       OR jsonb_typeof(g->'name') IS DISTINCT FROM 'string' OR nullif(btrim(g->>'name'),'') IS NULL)
    OR EXISTS(SELECT FROM jsonb_array_elements(goals) g GROUP BY g->>'id' HAVING count(*)<>1) THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',g->>'id','name',g->>'name') ORDER BY ord),'[]'::jsonb)
 INTO result FROM jsonb_array_elements(goals) WITH ORDINALITY AS rows(g,ord);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.goal_names(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.goal_names(jsonb) TO wf_revision_writer;

-- Only well-formed, distinct string IDs can participate in an association
-- edit. A missing field is empty; malformed or ambiguous evidence is held.
CREATE FUNCTION wf_revision_private.association_ids(p_ids jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 IF p_ids IS NULL THEN RETURN '[]'::jsonb; END IF;
 IF jsonb_typeof(p_ids) IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(p_ids) x WHERE jsonb_typeof(x) IS DISTINCT FROM 'string' OR nullif(btrim(x#>>'{}'),'') IS NULL)
   OR EXISTS(SELECT FROM jsonb_array_elements(p_ids) x GROUP BY x HAVING count(*)<>1) THEN RETURN NULL; END IF;
 RETURN p_ids;
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.association_ids(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.association_ids(jsonb) TO wf_revision_writer;

-- Goal link changes never rewrite the source chat/Code record. Project
-- only safe HTTP(S) links with distinct IDs; keep malformed lists held.
CREATE FUNCTION wf_revision_private.safe_goal_url(p_url text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(length(p_url) BETWEEN 1 AND 2048 AND
   p_url ~ '^https?://[A-Za-z0-9][A-Za-z0-9.-]*(:[0-9]{1,5})?([/?#][^[:space:][:cntrl:]]*)?$'
   AND strpos(p_url,chr(92))=0,false)
$$;
CREATE FUNCTION wf_revision_private.goal_links(p_links jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 IF p_links IS NULL THEN RETURN '[]'::jsonb; END IF;
 IF jsonb_typeof(p_links) IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(p_links) l WHERE jsonb_typeof(l) IS DISTINCT FROM 'object'
   OR jsonb_typeof(l->'id') IS DISTINCT FROM 'string' OR nullif(btrim(l->>'id'),'') IS NULL
   OR jsonb_typeof(l->'url') IS DISTINCT FROM 'string' OR NOT wf_revision_private.safe_goal_url(l->>'url')
   OR (l ? 't' AND jsonb_typeof(l->'t') IS DISTINCT FROM 'string')
   OR (l ? 'kind' AND (jsonb_typeof(l->'kind') IS DISTINCT FROM 'string' OR l->>'kind' NOT IN ('web','chat','code')))
   OR (l ? 'off' AND jsonb_typeof(l->'off') IS DISTINCT FROM 'boolean'))
   OR EXISTS(SELECT FROM jsonb_array_elements(p_links) l GROUP BY l->>'id' HAVING count(*)<>1) THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',l->>'id','url',l->>'url',
   'title',coalesce(nullif(btrim(l->>'t'),''),l->>'url'),'kind',coalesce(l->>'kind','web'),
   'off',coalesce((l->>'off')::boolean,false),'linked',l ? 'cid') ORDER BY ord),'[]'::jsonb)
 INTO result FROM jsonb_array_elements(p_links) WITH ORDINALITY AS rows(l,ord);
 RETURN result;
END $$;
CREATE FUNCTION wf_revision_private.goal_leads(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE leads jsonb;
BEGIN
 IF jsonb_typeof(p_payload->'meta') IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;
 leads:=coalesce(p_payload#>'{meta,fgLead}','{}'::jsonb);
 IF jsonb_typeof(leads) IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;
 IF EXISTS(SELECT FROM jsonb_each(leads) l WHERE nullif(btrim(l.key),'') IS NULL OR
   jsonb_typeof(l.value) IS DISTINCT FROM 'string' OR nullif(btrim(l.value#>>'{}'),'') IS NULL) THEN RETURN NULL; END IF;
 RETURN leads;
END $$;
-- Exact standalone link edit. Attached source destinations stay immutable.
CREATE FUNCTION wf_revision_private.goal_link_title_ok(p_title jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_typeof(p_title)='string' AND length(p_title#>>'{}') BETWEEN 1 AND 120
   AND p_title#>>'{}' !~ '^[[:space:]]|[[:space:]]$|[[:cntrl:]]',false)
$$;
CREATE FUNCTION wf_revision_private.goal_link_edit(p_links jsonb,p_pos int,p_name jsonb,p_url jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE old_link jsonb;
BEGIN
 IF wf_revision_private.goal_links(p_links) IS NULL OR p_pos IS NULL OR p_pos<0
    OR p_pos>=jsonb_array_length(p_links) OR NOT wf_revision_private.goal_link_title_ok(p_name)
    OR jsonb_typeof(p_url) IS DISTINCT FROM 'string' OR NOT wf_revision_private.safe_goal_url(p_url#>>'{}') THEN RETURN NULL; END IF;
 old_link:=p_links->p_pos;
 IF coalesce(old_link->>'kind','web')<>'web' OR old_link?'cid'
    OR EXISTS(SELECT FROM jsonb_array_elements(p_links) WITH ORDINALITY q(l,ord)
         WHERE ord<>p_pos+1 AND l->'url'=p_url) THEN RETURN NULL; END IF;
 IF old_link->'t' IS NOT DISTINCT FROM p_name AND old_link->'url' IS NOT DISTINCT FROM p_url THEN RETURN NULL; END IF;
 RETURN jsonb_set(p_links,ARRAY[p_pos::text],old_link||jsonb_build_object('t',p_name,'url',p_url),false);
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.goal_link_title_ok(jsonb),wf_revision_private.goal_link_edit(jsonb,int,jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.goal_link_title_ok(jsonb),wf_revision_private.goal_link_edit(jsonb,int,jsonb,jsonb)
 TO wf_revision_writer;

-- Independent fence: exactly one lead key OR one goal's links may change.
-- Existing link identities/order/extension fields survive append or toggle.
CREATE FUNCTION wf_revision_private.goal_aux_change_ok(p_old jsonb,p_new jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE old_leads jsonb; new_leads jsonb; old_goals jsonb; new_goals jsonb; a jsonb; z jsonb;
 old_links jsonb; new_links jsonb; changed_count integer; pos integer; n integer; tail jsonb;
BEGIN
 IF p_old IS NOT DISTINCT FROM p_new THEN RETURN false; END IF;
 IF (p_old #- '{meta,fgLead}') IS NOT DISTINCT FROM (p_new #- '{meta,fgLead}') THEN
   old_leads:=wf_revision_private.goal_leads(p_old); new_leads:=wf_revision_private.goal_leads(p_new);
   IF old_leads IS NULL OR new_leads IS NULL THEN RETURN false; END IF;
   SELECT count(*) INTO changed_count FROM jsonb_each(old_leads) a FULL JOIN jsonb_each(new_leads) z USING(key)
     WHERE a.value IS DISTINCT FROM z.value;
   RETURN changed_count=1;
 END IF;
 IF (p_old #- '{meta,goals}') IS DISTINCT FROM (p_new #- '{meta,goals}') THEN RETURN false; END IF;
 old_goals:=p_old#>'{meta,goals}';new_goals:=p_new#>'{meta,goals}';
 IF jsonb_typeof(old_goals) IS DISTINCT FROM 'array' OR jsonb_typeof(new_goals) IS DISTINCT FROM 'array'
   OR jsonb_array_length(old_goals)<>jsonb_array_length(new_goals) THEN RETURN false; END IF;
 SELECT count(*),min((x.ord-1)::int) INTO changed_count,pos
   FROM jsonb_array_elements(old_goals) WITH ORDINALITY x(g,ord)
   JOIN jsonb_array_elements(new_goals) WITH ORDINALITY y(g,ord) USING(ord) WHERE x.g IS DISTINCT FROM y.g;
 IF changed_count<>1 THEN RETURN false; END IF;
 a:=old_goals->pos;z:=new_goals->pos;
 IF (a-'links') IS DISTINCT FROM (z-'links') THEN RETURN false; END IF;
 old_links:=coalesce(a->'links','[]'::jsonb);new_links:=z->'links';
 IF wf_revision_private.goal_links(old_links) IS NULL OR new_links IS NULL OR
    wf_revision_private.goal_links(new_links) IS NULL THEN RETURN false; END IF;
 n:=jsonb_array_length(old_links);
 IF jsonb_array_length(new_links)=n+1 THEN
   tail:=new_links->n;
   RETURN new_links-n=old_links AND tail-ARRAY['id','kind','t','url']='{}'::jsonb
     AND tail->>'kind'='web' AND tail->>'id' ~ '^gl_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     AND jsonb_typeof(tail->'t')='string';
 END IF;
 IF jsonb_array_length(new_links)=n-1 THEN
   RETURN EXISTS(SELECT FROM generate_series(0,n-1) i WHERE old_links-i=new_links);
 END IF;
 IF jsonb_array_length(new_links)<>n THEN RETURN false; END IF;
 SELECT count(*),min((x.ord-1)::int) INTO changed_count,pos FROM jsonb_array_elements(old_links) WITH ORDINALITY x(l,ord)
   JOIN jsonb_array_elements(new_links) WITH ORDINALITY y(l,ord) USING(ord) WHERE x.l IS DISTINCT FROM y.l;
 IF changed_count<>1 THEN RETURN false; END IF;
 a:=old_links->pos;z:=new_links->pos;
 IF (a-'off')=(z-'off') AND jsonb_typeof(z->'off')='boolean'
    AND coalesce(a->'off','false'::jsonb) IS DISTINCT FROM z->'off' THEN RETURN true; END IF;
 RETURN coalesce(wf_revision_private.goal_link_edit(old_links,pos,z->'t',z->'url')=new_links,false);
END $$;
-- Do not allow archive to hide any member or silently prune the target
-- order. Restore may reveal an existing project, but only mapped members.
CREATE FUNCTION wf_revision_private.group_transition_ready(p_owner uuid,p_board text,p_group text,p_archive boolean)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM public.weekly_focus_groups g WHERE g.user_id=p_owner AND g.board_id=p_board
   AND g.id=p_group AND (g.archived_at IS NULL)=p_archive)
 AND NOT EXISTS(SELECT FROM public.weekly_focus_group_apps m WHERE m.user_id=p_owner AND m.board_id=p_board AND m.group_id=p_group
   AND (NOT EXISTS(SELECT FROM public.weekly_focus_entries e WHERE e.user_id=p_owner AND e.board_id=p_board
     AND e.item_key=m.item_key AND NOT e.removed AND wf_revision_private.mixed_completion_ready(p_owner,p_board,m.item_key))
   OR (p_archive AND NOT EXISTS(SELECT FROM public.weekly_focus_group_apps o JOIN public.weekly_focus_groups g
       ON (g.user_id,g.board_id,g.id)=(o.user_id,o.board_id,o.group_id)
       WHERE o.user_id=p_owner AND o.board_id=p_board AND o.item_key=m.item_key
         AND o.group_id<>p_group AND g.archived_at IS NULL))))
$$;
REVOKE ALL ON FUNCTION wf_revision_private.safe_goal_url(text),wf_revision_private.goal_links(jsonb),
 wf_revision_private.goal_leads(jsonb),wf_revision_private.goal_aux_change_ok(jsonb,jsonb),
 wf_revision_private.group_transition_ready(uuid,text,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.safe_goal_url(text),wf_revision_private.goal_links(jsonb),
 wf_revision_private.goal_leads(jsonb),wf_revision_private.goal_aux_change_ok(jsonb,jsonb),
 wf_revision_private.group_transition_ready(uuid,text,text,boolean) TO wf_revision_writer;

-- A2C: existing separated Vault/Chats rows only. Never migrate a legacy
-- inline record, replace a record, expose a secret field, or purge trash.
CREATE FUNCTION wf_revision_private.record_ready(p_key text,p_payload jsonb,p_board jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE r jsonb; inline_rows jsonb; field text;
BEGIN
 IF p_key IS NULL OR p_key !~ '^(__v|__c):[^[:cntrl:]]+$' OR length(p_key)>256
    OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
 r:=p_payload->'r';
 IF jsonb_typeof(r) IS DISTINCT FROM 'object' OR jsonb_typeof(r->'id') IS DISTINCT FROM 'string'
    OR r->>'id' IS DISTINCT FROM substr(p_key,5)
    OR jsonb_typeof(p_payload->'u') IS DISTINCT FROM 'number'
    OR p_payload->>'u' !~ '^[0-9]{1,16}$'
    OR p_payload->'u'>='9007199254740991'::jsonb THEN RETURN false; END IF;
 IF p_payload->'del' IS NOT NULL AND p_payload->'del' NOT IN ('null'::jsonb,'false'::jsonb,'true'::jsonb) THEN
   IF jsonb_typeof(p_payload->'del') IS DISTINCT FROM 'number' OR
      p_payload->>'del' !~ '^[1-9][0-9]{0,15}$' OR p_payload->'del'>'9007199254740991'::jsonb THEN RETURN false; END IF;
 END IF;
 IF left(p_key,4)='__v:' THEN
   IF jsonb_typeof(r->'cat') IS DISTINCT FROM 'string' OR nullif(btrim(r->>'cat'),'') IS NULL OR
      jsonb_typeof(r->'f') IS DISTINCT FROM 'object' THEN RETURN false; END IF;
   field:='cvault';
 ELSE
   IF r ? 'star' AND jsonb_typeof(r->'star') IS DISTINCT FROM 'boolean' THEN RETURN false; END IF;
   field:='cchats';
 END IF;
 IF p_board IS NOT NULL THEN
   IF jsonb_typeof(p_board) IS DISTINCT FROM 'object' OR jsonb_typeof(p_board->'meta') IS DISTINCT FROM 'object' THEN RETURN false; END IF;
   inline_rows:=coalesce(p_board#>ARRAY['meta',field],'[]'::jsonb);
   IF jsonb_typeof(inline_rows) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
   IF EXISTS(SELECT FROM jsonb_array_elements(inline_rows) x WHERE jsonb_typeof(x) IS DISTINCT FROM 'object'
     OR nullif(btrim(x->>'id'),'') IS NULL OR x->>'id'=r->>'id') THEN RETURN false; END IF;
 END IF;
 RETURN true;
END $$;
CREATE FUNCTION wf_revision_private.record_trashed(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(p->'del' NOT IN ('null'::jsonb,'false'::jsonb),false)
$$;
-- Existing-record editor: explicitly allow individual fields. Credential,
-- account/card numbers, arbitrary extensions, shapes and source data are
-- never projected or replaced. A malformed old field or clock is held.

-- Structured address fields are edited only within the original shape.
-- Do not infer a new country or transform old address/reference data.
CREATE FUNCTION wf_revision_private.record_address_shape(p_payload jsonb)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE f jsonb:=p_payload#>'{r,f}'; country jsonb;
BEGIN
 IF p_payload#>>'{r,cat}' IS DISTINCT FROM 'addr' OR jsonb_typeof(f) IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;
 country:=f->'ctry';
 IF country='"JP"'::jsonb THEN RETURN 'JP'; END IF;
 IF country='"IN"'::jsonb THEN RETURN 'IN'; END IF;
 IF country='""'::jsonb THEN RETURN '_'; END IF;
 IF country IS NULL OR country='null'::jsonb THEN
   IF (f ? 'a1' AND jsonb_typeof(f->'a1') NOT IN ('string','null'))
      OR (f ? 'city' AND jsonb_typeof(f->'city') NOT IN ('string','null')) THEN RETURN NULL; END IF;
   IF coalesce(f->>'a1','')<>'' OR coalesce(f->>'city','')<>'' THEN RETURN '_'; END IF;
 END IF;
 RETURN NULL;
END $$;
CREATE FUNCTION wf_revision_private.record_address_keys(p_shape text)
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT CASE p_shape WHEN 'JP' THEN ARRAY['last','first','last_kana','first_kana','name','postal_code','prefecture','city','street','building','romaji','ph','note']
   WHEN 'IN' THEN ARRAY['name','house','street','city','district','state','pin','ph','note']
   WHEN '_' THEN ARRAY['name','a1','city','ph','note']
   ELSE ARRAY[]::text[] END
$$;
CREATE FUNCTION wf_revision_private.record_editor_fields()
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT ARRAY['title','folder','url','note','body','tool','tag','hue','addr_last','addr_first','addr_last_kana','addr_first_kana','addr_name','addr_postal_code','addr_prefecture','addr_city','addr_street','addr_building','addr_romaji','addr_ph','addr_note','addr_house','addr_district','addr_state','addr_pin','addr_a1']
$$;
-- Validate canonical new values; existing noncanonical text is retained
-- unchanged until the user explicitly edits that field.
CREATE FUNCTION wf_revision_private.record_address_value_ok(p_field text,p_value jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE v text:=p_value#>>'{}'; max_len int;
BEGIN
 IF p_field IS NULL OR left(p_field,5)<>'addr_' OR NOT (p_field=ANY(wf_revision_private.record_editor_fields()))
    OR jsonb_typeof(p_value) IS DISTINCT FROM 'string' THEN RETURN false; END IF;
 max_len:=CASE WHEN p_field='addr_note' THEN 16000 WHEN p_field IN ('addr_a1','addr_romaji') THEN 4000 ELSE 400 END;
 IF length(v)>max_len OR v<>normalize(v,NFKC) OR v ~ '^[[:space:]]|[[:space:]]$' THEN RETURN false; END IF;
 IF p_field IN ('addr_note','addr_a1','addr_romaji') THEN
   IF translate(v,E'\n\r\t','') ~ '[[:cntrl:]]' THEN RETURN false; END IF;
 ELSIF v ~ '[[:cntrl:]]' THEN RETURN false; END IF;
 IF p_field='addr_postal_code' THEN RETURN v='' OR v ~ '^[0-9]{3}-[0-9]{4}$'; END IF;
 IF p_field='addr_pin' THEN RETURN v='' OR v ~ '^[0-9]{6}$'; END IF;
 IF p_field IN ('addr_last_kana','addr_first_kana') THEN
   RETURN translate(v,'ぁあぃいぅうぇえぉおかがきぎくぐけげこごさざしじすずせぜそぞただちぢっつづてでとどなにぬねのはばぱひびぴふぶぷへべぺほぼぽまみむめもゃやゅゆょよらりるれろゎわゐゑをんゔゕゖ','ァアィイゥウェエォオカガキギクグケゲコゴサザシジスズセゼソゾタダチヂッツヅテデトドナニヌネノハバパヒビピフブプヘベペホボポマミムメモャヤュユョヨラリルレロヮワヰヱヲンヴヵヶ')=v;
 END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.record_address_shape(jsonb),
 wf_revision_private.record_address_keys(text),wf_revision_private.record_editor_fields(),
 wf_revision_private.record_address_value_ok(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.record_address_shape(jsonb),
 wf_revision_private.record_address_keys(text),wf_revision_private.record_editor_fields(),
 wf_revision_private.record_address_value_ok(text,jsonb) TO wf_revision_writer;

CREATE FUNCTION wf_revision_private.record_edit_path(p_key text,p_payload jsonb,p_field text)
RETURNS text[] LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE path text[]; cat text:=p_payload#>>'{r,cat}'; inner_clock jsonb:=p_payload#>'{r,u}';
 address_shape text; address_key text;
BEGIN
 IF NOT wf_revision_private.record_ready(p_key,p_payload,NULL) OR wf_revision_private.record_trashed(p_payload)
    OR (inner_clock IS NOT NULL AND (jsonb_typeof(inner_clock) IS DISTINCT FROM 'number'
      OR inner_clock#>>'{}' !~ '^[0-9]{1,16}$' OR inner_clock>='9007199254740991'::jsonb)) THEN RETURN NULL; END IF;
 IF p_field='title' THEN
   path:=CASE WHEN left(p_key,4)='__v:' THEN ARRAY['r','f','t'] ELSE ARRAY['r','t'] END;
 ELSIF p_field='folder' THEN path:=ARRAY['r','fold'];
 ELSIF left(p_key,4)='__v:' AND cat='addr' AND left(p_field,5)='addr_' THEN
   address_shape:=wf_revision_private.record_address_shape(p_payload);
   address_key:=substr(p_field,6);
   IF address_shape IS NULL OR NOT (address_key=ANY(wf_revision_private.record_address_keys(address_shape))) THEN RETURN NULL; END IF;
   -- The old one-box Japanese name is editable only when it already
   -- exists. Editing surname/given name never deletes that old value.
   IF address_shape='JP' AND address_key='name' AND
      (jsonb_typeof(p_payload#>'{r,f,name}') IS DISTINCT FROM 'string'
       OR coalesce(p_payload#>>'{r,f,name}','')='') THEN RETURN NULL; END IF;
   path:=ARRAY['r','f',address_key];
 ELSIF left(p_key,4)='__c:' AND p_field='tag' THEN
   IF p_payload#>'{r,tag}' IS NOT NULL AND p_payload#>'{r,tag}' NOT IN
     ('null'::jsonb,'""'::jsonb,'"ca"'::jsonb,'"cd"'::jsonb,'"cw"'::jsonb,'"td"'::jsonb) THEN RETURN NULL; END IF;
   RETURN ARRAY['r','tag'];
 ELSIF left(p_key,4)='__c:' AND p_field='hue' THEN
   IF p_payload#>'{r,hue}' IS NOT NULL AND p_payload#>'{r,hue}' NOT IN
     ('null'::jsonb,'20'::jsonb,'45'::jsonb,'85'::jsonb,'145'::jsonb,'175'::jsonb,'210'::jsonb,'255'::jsonb,'290'::jsonb,'320'::jsonb)
     THEN RETURN NULL; END IF;
   RETURN ARRAY['r','hue'];
 ELSIF p_field='url' THEN
   IF left(p_key,4)='__c:' THEN path:=ARRAY['r','url'];
   ELSIF cat IN ('vchat','link','implink') THEN path:=ARRAY['r','f','url']; END IF;
 ELSIF left(p_key,4)='__v:' AND p_field='note' AND cat IN ('vchat','link','implink','prompt') THEN path:=ARRAY['r','f','note'];
 ELSIF left(p_key,4)='__v:' AND cat='prompt' AND p_field='tool'
    AND p_payload#>>'{r,f,tool}' IN ('Claude Chat','Claude Code','Other') THEN path:=ARRAY['r','f','tool'];
 ELSIF left(p_key,4)='__v:' AND p_field='body' AND cat='prompt' THEN path:=ARRAY['r','f','body'];
 END IF;
 IF path IS NULL OR (p_payload#>path IS NOT NULL AND jsonb_typeof(p_payload#>path) NOT IN ('string','null')) THEN RETURN NULL; END IF;
 RETURN path;
END $$;
CREATE FUNCTION wf_revision_private.record_edit_value_ok(p_field text,p_value jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE v text:=p_value#>>'{}';
BEGIN
 IF p_field='hue' THEN
   RETURN coalesce(p_value IN ('null'::jsonb,'20'::jsonb,'45'::jsonb,'85'::jsonb,'145'::jsonb,'175'::jsonb,'210'::jsonb,'255'::jsonb,'290'::jsonb,'320'::jsonb),false);
 END IF;
 IF p_field='tag' THEN
   RETURN coalesce(p_value IN ('null'::jsonb,'"ca"'::jsonb,'"cd"'::jsonb,'"cw"'::jsonb,'"td"'::jsonb),false);
 END IF;
 IF p_field='folder' AND p_value='null'::jsonb THEN RETURN true; END IF;
 IF jsonb_typeof(p_value) IS DISTINCT FROM 'string' THEN RETURN false; END IF;
 IF left(p_field,5)='addr_' THEN RETURN wf_revision_private.record_address_value_ok(p_field,p_value); END IF;
 RETURN coalesce(CASE p_field
   WHEN 'title' THEN length(v) BETWEEN 1 AND 400 AND v=btrim(v) AND v !~ '[[:cntrl:]]'
   WHEN 'folder' THEN length(v) BETWEEN 1 AND 80 AND v=btrim(v) AND v !~ '[[:cntrl:]]'
   WHEN 'url' THEN v='' OR wf_revision_private.safe_goal_url(v)
   WHEN 'note' THEN length(v)<=16000 AND translate(v,E'\n\r\t','') !~ '[[:cntrl:]]'
   WHEN 'tool' THEN v IN ('Claude Chat','Claude Code','Other')
   WHEN 'body' THEN length(v)<=50000 AND translate(v,E'\n\r\t','') !~ '[[:cntrl:]]'
   ELSE false END,false);
END $$;
-- Convert only typed editor inputs, preserving the original tag/hue
-- representations (null tag; numeric or absent hue).
CREATE FUNCTION wf_revision_private.record_edit_value(p_field text,p_input jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT CASE WHEN jsonb_typeof(p_input) IS DISTINCT FROM 'string' THEN NULL
   WHEN p_field IN ('folder','tag','hue') AND p_input='""'::jsonb THEN 'null'::jsonb
   WHEN p_field='hue' AND p_input#>>'{}' IN ('20','45','85','145','175','210','255','290','320')
     THEN to_jsonb((p_input#>>'{}')::int)
   ELSE p_input END
$$;
REVOKE ALL ON FUNCTION wf_revision_private.record_edit_path(text,jsonb,text),
 wf_revision_private.record_edit_value_ok(text,jsonb),wf_revision_private.record_edit_value(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.record_edit_path(text,jsonb,text),
 wf_revision_private.record_edit_value_ok(text,jsonb),wf_revision_private.record_edit_value(text,jsonb) TO wf_revision_writer;

-- Tapal copies admit only typed address fields and stable source identity.
-- Source metadata is provenance, not authority to read or write Tapal.
CREATE FUNCTION wf_revision_private.tapal_ref(p_src jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE k text; i text; pref text;
BEGIN
 IF jsonb_typeof(p_src) IS DISTINCT FROM 'object' OR p_src->>'app' IS DISTINCT FROM 'tapal'
    OR jsonb_typeof(p_src->'id') NOT IN ('string','number') THEN RETURN NULL; END IF;
 i:=p_src->>'id'; k:=p_src->>'kind';
 IF k IS NULL OR k NOT IN ('tapal_address','tapal_sender') THEN k:=NULL; END IF;
 FOREACH pref IN ARRAY ARRAY['tapal_address','tapal_sender'] LOOP
   IF left(i,length(pref)+1)=pref||':' THEN
     IF k IS NOT NULL AND k<>pref THEN RETURN NULL; END IF;
     k:=pref;i:=substr(i,length(pref)+2);EXIT;
   END IF;
 END LOOP;
 IF i IS NULL OR length(i) NOT BETWEEN 1 AND 180 OR i~'^[[:space:]]|[[:space:]]$|[[:cntrl:]:]'
    OR (jsonb_typeof(p_src->'id')='number' AND (i !~ '^-?[0-9]{1,16}$' OR abs(i::numeric)>9007199254740991))
    THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('kind',k,'id',i);
END $$;

CREATE FUNCTION wf_revision_private.tapal_keys(p_country text)
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT CASE p_country WHEN 'JP' THEN ARRAY['t','first','last','postal_code','prefecture','city','street','building','ph']
 WHEN 'IN' THEN ARRAY['t','name','house','city','district','state','pin','ph'] ELSE NULL END
$$;

CREATE FUNCTION wf_revision_private.tapal_source_ok(p_source jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE f jsonb:=p_source->'base'; k text; keys text[]; i text:=p_source->>'id';
BEGIN
 IF jsonb_typeof(p_source) IS DISTINCT FROM 'object' OR p_source-ARRAY['kind','id','at','base']<>'{}'::jsonb
    OR jsonb_typeof(p_source->'kind') IS DISTINCT FROM 'string' OR p_source->>'kind' NOT IN ('tapal_address','tapal_sender')
    OR jsonb_typeof(p_source->'id') IS DISTINCT FROM 'string' OR length(i) NOT BETWEEN 1 AND 180
    OR i~'^[[:space:]]|[[:space:]]$|[[:cntrl:]:]'
    OR jsonb_typeof(p_source->'at') IS DISTINCT FROM 'number' OR p_source->>'at' !~ '^[0-9]{1,16}$'
    OR p_source->'at'>'9007199254740991'::jsonb OR jsonb_typeof(f) IS DISTINCT FROM 'object'
    OR jsonb_typeof(f->'ctry') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
 keys:=wf_revision_private.tapal_keys(f->>'ctry');
 IF keys IS NULL OR f-(keys||ARRAY['ctry'])<>'{}'::jsonb
    OR NOT wf_revision_private.record_edit_value_ok('title',f->'t')
    OR f->>'t'<>normalize(f->>'t',NFKC) OR f->>'t'~'^[[:space:]]|[[:space:]]$' THEN RETURN false; END IF;
 FOREACH k IN ARRAY keys LOOP
   IF k<>'t' AND f?k AND (NOT wf_revision_private.record_address_value_ok('addr_'||k,f->k)
      OR f->>k='') THEN RETURN false; END IF;
 END LOOP;
 RETURN true;
END $$;

CREATE FUNCTION wf_revision_private.tapal_saved_source(p_src jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 IF p_src->>'app' IS DISTINCT FROM 'tapal' OR jsonb_typeof(p_src->'base') IS DISTINCT FROM 'string'
    OR length(p_src->>'base')>32768 THEN RETURN NULL; END IF;
 result:=jsonb_build_object('kind',p_src->'kind','id',p_src->'id','at',p_src->'at','base',(p_src->>'base')::jsonb);
 IF wf_revision_private.tapal_source_ok(result) THEN RETURN result; END IF;
 RETURN NULL;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN NULL;
END $$;

CREATE FUNCTION wf_revision_private.tapal_source_conflict(p_owner uuid,p_board text,p_source jsonb,p_skip text)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM public.weekly_focus_entries e
   CROSS JOIN LATERAL (SELECT wf_revision_private.tapal_ref(e.payload#>'{r,src}') AS ref) q
   WHERE e.user_id=p_owner AND e.board_id=p_board AND left(e.item_key,4)='__v:'
     AND e.item_key IS DISTINCT FROM p_skip AND e.payload#>>'{r,src,app}'='tapal'
     AND (q.ref IS NULL OR (q.ref->>'id'=p_source->>'id'
       AND (q.ref->>'kind' IS NULL OR q.ref->>'kind'=p_source->>'kind'))))
$$;

CREATE FUNCTION wf_revision_private.tapal_refresh(p_key text,p_old jsonb,p_source jsonb,p_clock bigint)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE src jsonb:=p_old#>'{r,src}'; f jsonb:=p_old#>'{r,f}'; old_base jsonb;
 incoming jsonb:=p_source->'base'; k text; result jsonb:=p_old;
 previous jsonb; next_value jsonb; inner_clock jsonb:=p_old#>'{r,u}';
BEGIN
 IF NOT wf_revision_private.tapal_source_ok(p_source)
    OR NOT wf_revision_private.record_ready(p_key,p_old,NULL) OR wf_revision_private.record_trashed(p_old)
    OR left(p_key,4)<>'__v:' OR p_old#>>'{r,cat}' IS DISTINCT FROM 'addr'
    OR src->>'app' IS DISTINCT FROM 'tapal' OR src->'kind' IS DISTINCT FROM p_source->'kind'
    OR src->'id' IS DISTINCT FROM p_source->'id'
    OR f->'ctry' IS DISTINCT FROM incoming->'ctry'
    OR p_clock IS NULL OR p_clock NOT BETWEEN 1 AND 9007199254740990
    OR to_jsonb(p_clock)<=p_old->'u' OR (inner_clock IS NOT NULL AND
      (jsonb_typeof(inner_clock) IS DISTINCT FROM 'number' OR inner_clock#>>'{}' !~ '^[0-9]{1,16}$'
      OR to_jsonb(p_clock)<=inner_clock))
    OR (src?'at' AND (jsonb_typeof(src->'at') IS DISTINCT FROM 'number' OR src->>'at' !~ '^[0-9]{1,16}$'
      OR src->'at'>p_source->'at'))
    OR jsonb_typeof(src->'base') IS DISTINCT FROM 'string' OR length(src->>'base')>32768
    THEN RETURN NULL; END IF;
 old_base:=(src->>'base')::jsonb;
 IF jsonb_typeof(old_base) IS DISTINCT FROM 'object' OR old_base->'ctry' IS DISTINCT FROM incoming->'ctry' THEN RETURN NULL; END IF;
 FOREACH k IN ARRAY wf_revision_private.tapal_keys(incoming->>'ctry') LOOP
   previous:=coalesce(old_base->k,'""'::jsonb);next_value:=coalesce(incoming->k,'""'::jsonb);
   IF jsonb_typeof(previous) IS DISTINCT FROM 'string' THEN RETURN NULL; END IF;
   IF next_value<>previous AND next_value<>'""'::jsonb AND coalesce(f->k,'""'::jsonb)=previous THEN
     result:=jsonb_set(result,ARRAY['r','f',k],next_value,true);
   END IF;
 END LOOP;
 IF result=p_old THEN RETURN NULL; END IF;
 result:=jsonb_set(result,'{r,src}',src||jsonb_build_object('at',p_source->'at','imp',p_clock,'base',incoming::text),true);
 RETURN jsonb_set(jsonb_set(result,'{r,u}',to_jsonb(p_clock),true),'{u}',to_jsonb(p_clock),true);
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.tapal_ref(jsonb),wf_revision_private.tapal_keys(text),
 wf_revision_private.tapal_source_ok(jsonb),wf_revision_private.tapal_saved_source(jsonb),
 wf_revision_private.tapal_source_conflict(uuid,text,jsonb,text),wf_revision_private.tapal_refresh(text,jsonb,jsonb,bigint)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.tapal_ref(jsonb),wf_revision_private.tapal_keys(text),
 wf_revision_private.tapal_source_ok(jsonb),wf_revision_private.tapal_saved_source(jsonb),
 wf_revision_private.tapal_source_conflict(uuid,text,jsonb,text),wf_revision_private.tapal_refresh(text,jsonb,jsonb,bigint)
 TO wf_revision_writer;

-- Exact new-record grammar. The server supplies the clocks; clients can
-- submit only the ordinary non-credential templates, not raw records.
CREATE FUNCTION wf_revision_private.record_new_payload(p_change jsonb,p_clock bigint)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE kind text:=p_change->>'kind'; k text:=p_change->>'id'; cat text:=p_change->>'category';
 folder jsonb; fields jsonb; r jsonb; address jsonb; country text; address_keys text[]; address_key text;
 src jsonb:=p_change->'source';
BEGIN
 IF kind='import_tapal' THEN
   IF p_clock IS NULL OR p_clock NOT BETWEEN 1 AND 9007199254740990
      OR jsonb_typeof(p_change) IS DISTINCT FROM 'object' OR p_change-ARRAY['kind','id','source']<>'{}'::jsonb
      OR jsonb_typeof(p_change->'id') IS DISTINCT FROM 'string'
      OR k !~ '^__v:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      OR NOT wf_revision_private.tapal_source_ok(src) THEN RETURN NULL; END IF;
   RETURN jsonb_build_object('u',p_clock,'r',jsonb_build_object('id',substr(k,5),'cat','addr',
     'f',src->'base','fold',NULL,'u',p_clock,'src',jsonb_build_object('app','tapal','kind',src->'kind',
     'id',src->'id','at',src->'at','imp',p_clock,'base',(src->'base')::text)));
 END IF;
 IF p_clock IS NULL OR p_clock NOT BETWEEN 1 AND 9007199254740990
    OR jsonb_typeof(p_change) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_change->'id') IS DISTINCT FROM 'string'
    OR k !~ '^(__c|__v):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    OR NOT wf_revision_private.record_edit_value_ok('title',p_change->'title')
    OR jsonb_typeof(p_change->'folder') IS DISTINCT FROM 'string' THEN RETURN NULL; END IF;
 folder:=wf_revision_private.record_edit_value('folder',p_change->'folder');
 IF NOT wf_revision_private.record_edit_value_ok('folder',folder) THEN RETURN NULL; END IF;
 IF kind='create_chat' AND left(k,4)='__c:' THEN
   IF p_change-ARRAY['kind','id','title','folder','url']<>'{}'::jsonb
      OR NOT wf_revision_private.record_edit_value_ok('url',p_change->'url') THEN RETURN NULL; END IF;
   r:=jsonb_build_object('id',substr(k,5),'t',p_change->'title','url',p_change->'url','fold',folder,'u',p_clock);
 ELSIF kind='create_vault' AND left(k,4)='__v:' THEN
   IF jsonb_typeof(p_change->'category') IS DISTINCT FROM 'string' THEN RETURN NULL; END IF;
   IF cat='addr' THEN
     -- A new address has an explicit original-template country. The
     -- legacy one-box Japanese name, old reference and source metadata
     -- are not new-record inputs. Every permitted field is a string.
     IF p_change-ARRAY['kind','id','category','title','folder','country','address']<>'{}'::jsonb
        OR jsonb_typeof(p_change->'country') IS DISTINCT FROM 'string'
        OR p_change->>'country' NOT IN ('JP','IN')
        OR jsonb_typeof(p_change->'address') IS DISTINCT FROM 'object'
        OR p_change->>'title'<>normalize(p_change->>'title',NFKC)
        OR p_change->>'title' ~ '^[[:space:]]|[[:space:]]$' THEN RETURN NULL; END IF;
     country:=p_change->>'country'; address:=p_change->'address';
     address_keys:=wf_revision_private.record_address_keys(country);
     IF country='JP' THEN address_keys:=array_remove(address_keys,'name'); END IF;
     IF address-address_keys<>'{}'::jsonb THEN RETURN NULL; END IF;
     FOREACH address_key IN ARRAY address_keys LOOP
       IF NOT wf_revision_private.record_address_value_ok('addr_'||address_key,address->address_key)
         THEN RETURN NULL; END IF;
     END LOOP;
     fields:=address||jsonb_build_object('ctry',country,'t',p_change->'title');
   ELSIF cat IN ('vchat','link','implink') THEN
     IF p_change-ARRAY['kind','id','category','title','folder','url','note']<>'{}'::jsonb
        OR NOT wf_revision_private.record_edit_value_ok('note',p_change->'note')
        OR NOT wf_revision_private.record_edit_value_ok('url',p_change->'url') THEN RETURN NULL; END IF;
     fields:=jsonb_build_object('t',p_change->'title','url',p_change->'url','note',p_change->'note');
   ELSIF cat='prompt' THEN
     IF p_change-ARRAY['kind','id','category','title','folder','tool','body','note']<>'{}'::jsonb
        OR NOT wf_revision_private.record_edit_value_ok('note',p_change->'note')
        OR NOT wf_revision_private.record_edit_value_ok('tool',p_change->'tool')
        OR NOT wf_revision_private.record_edit_value_ok('body',p_change->'body') THEN RETURN NULL; END IF;
     fields:=jsonb_build_object('t',p_change->'title','tool',p_change->'tool','body',p_change->'body','note',p_change->'note');
   ELSE RETURN NULL; END IF;
   r:=jsonb_build_object('id',substr(k,5),'cat',cat,'f',fields,'fold',folder,'u',p_clock);
 ELSE RETURN NULL; END IF;
 RETURN jsonb_build_object('r',r,'u',p_clock);
END $$;

-- Independently reconstruct the exact admitted shape in the row fence.
-- Only the dedicated Tapal template may carry typed source metadata.
-- No credential, custom field, trash marker or arbitrary extension is admitted.
CREATE FUNCTION wf_revision_private.record_new_ok(p_key text,p_payload jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE r jsonb:=p_payload->'r'; fields jsonb:=r->'f'; change jsonb; expected jsonb;
BEGIN
 IF NOT wf_revision_private.record_ready(p_key,p_payload,NULL)
    OR p_payload->>'u' !~ '^[0-9]{1,16}$' THEN RETURN false; END IF;
 IF r#>>'{src,app}'='tapal' THEN
   change:=jsonb_build_object('kind','import_tapal','id',p_key,'source',wf_revision_private.tapal_saved_source(r->'src'));
 ELSIF left(p_key,4)='__c:' THEN
   change:=jsonb_build_object('kind','create_chat','id',p_key,'title',r->'t','url',r->'url',
      'folder',coalesce(r->>'fold',''));
 ELSE
   change:=jsonb_build_object('kind','create_vault','id',p_key,'category',r->'cat','title',fields->'t',
     'folder',coalesce(r->>'fold',''),'note',fields->'note');
   IF r->>'cat'='addr' THEN
     change:=(change-'note')||jsonb_build_object('country',fields->'ctry','address',fields-ARRAY['ctry','t']);
   ELSIF r->>'cat'='prompt' THEN change:=change||jsonb_build_object('tool',fields->'tool','body',fields->'body');
   ELSE change:=change||jsonb_build_object('url',fields->'url'); END IF;
 END IF;
 expected:=wf_revision_private.record_new_payload(change,(p_payload->>'u')::bigint);
 RETURN expected IS NOT NULL AND p_payload=expected;
END $$;

-- An absent order is safe only when there are no live rows of that
-- category. Preserve every valid existing order ID, including reserved
-- or stale IDs; never guess the order of an unmapped live record.
CREATE FUNCTION wf_revision_private.record_create_order(p_owner uuid,p_board text,p_prefix text,p_meta jsonb,p_skip text)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE order_field text; inline_field text; result jsonb; inline_rows jsonb;
BEGIN
 IF p_prefix NOT IN ('__c:','__v:') OR p_prefix IS NULL
    OR jsonb_typeof(p_meta) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_meta->'meta') IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;
 order_field:=CASE WHEN p_prefix='__c:' THEN 'cord' ELSE 'vord' END;
 inline_field:=CASE WHEN p_prefix='__c:' THEN 'cchats' ELSE 'cvault' END;
 inline_rows:=coalesce(p_meta#>ARRAY['meta',inline_field],'[]'::jsonb);
 IF inline_rows IS DISTINCT FROM '[]'::jsonb THEN RETURN NULL; END IF;
 result:=coalesce(p_meta#>ARRAY['meta',order_field],'[]'::jsonb);
 IF jsonb_typeof(result) IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(result) x
     WHERE jsonb_typeof(x) IS DISTINCT FROM 'string' OR nullif(btrim(x#>>'{}'),'') IS NULL
       OR length(x#>>'{}')>252 OR x#>>'{}' ~ '[[:cntrl:]]')
    OR (SELECT count(DISTINCT x) FROM jsonb_array_elements(result) x)<>jsonb_array_length(result)
    OR EXISTS(SELECT FROM public.weekly_focus_entries e
       WHERE e.user_id=p_owner AND e.board_id=p_board AND left(e.item_key,4)=p_prefix
         AND e.item_key IS DISTINCT FROM p_skip
         AND (e.removed OR NOT wf_revision_private.record_ready(e.item_key,e.payload,p_meta)
           OR (NOT wf_revision_private.record_trashed(e.payload) AND NOT (result ? substr(e.item_key,5)))))
    THEN RETURN NULL; END IF;
 RETURN result;
END $$;

-- The board fence allows only one exact order append for a newly
-- inserted valid record. The two writes run in the same transaction.
CREATE FUNCTION wf_revision_private.record_order_append_ok(p_owner uuid,p_board text,p_old jsonb,p_new jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE field text; prefix text; suffix text; k text; previous_order jsonb; next_order jsonb;
BEGIN
 FOREACH field IN ARRAY ARRAY['cord','vord'] LOOP
   IF (p_old#-ARRAY['meta',field]) IS DISTINCT FROM (p_new#-ARRAY['meta',field]) THEN CONTINUE; END IF;
   next_order:=p_new#>ARRAY['meta',field];
   IF jsonb_typeof(next_order) IS DISTINCT FROM 'array' THEN CONTINUE; END IF;
   IF jsonb_array_length(next_order)=0 THEN CONTINUE; END IF;
   suffix:=next_order->>(jsonb_array_length(next_order)-1);
   prefix:=CASE WHEN field='cord' THEN '__c:' ELSE '__v:' END;
   k:=prefix||suffix;
   previous_order:=wf_revision_private.record_create_order(p_owner,p_board,prefix,p_old,k);
   IF previous_order IS NULL OR previous_order ? suffix
      OR next_order IS DISTINCT FROM (previous_order||jsonb_build_array(suffix)) THEN CONTINUE; END IF;
   IF EXISTS(SELECT FROM public.weekly_focus_entries e WHERE e.user_id=p_owner AND e.board_id=p_board
       AND e.item_key=k AND e.revision=1 AND NOT e.removed
       AND (wf_revision_private.record_new_ok(k,e.payload) OR wf_revision_private.private_new_ok(k,e.payload)))
      THEN RETURN true; END IF;
 END LOOP;
 RETURN false;
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.record_new_payload(jsonb,bigint),
 wf_revision_private.record_new_ok(text,jsonb),wf_revision_private.record_create_order(uuid,text,text,jsonb,text),
 wf_revision_private.record_order_append_ok(uuid,text,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.record_new_payload(jsonb,bigint),
 wf_revision_private.record_new_ok(text,jsonb),wf_revision_private.record_create_order(uuid,text,text,jsonb,text),
 wf_revision_private.record_order_append_ok(uuid,text,jsonb,jsonb) TO wf_revision_writer;


-- Saved Chat attachments retain the original inner cid and derive every
-- displayed field from the authoritative source. Do not copy Chat notes,
-- private extensions or source metadata into the goal link or receipt.
CREATE FUNCTION wf_revision_private.goal_chat_link(p_key text,p_payload jsonb,p_link text)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE source_url text:=p_payload#>>'{r,url}'; source_title text:=p_payload#>>'{r,t}';
 source_host text; source_path text; link_kind text;
BEGIN
 IF left(p_key,4) IS DISTINCT FROM '__c:' OR NOT wf_revision_private.record_ready(p_key,p_payload,NULL)
    OR wf_revision_private.record_trashed(p_payload)
    OR wf_revision_private.record_edit_path(p_key,p_payload,'url') IS NULL
    OR wf_revision_private.record_edit_path(p_key,p_payload,'title') IS NULL
    OR p_link IS NULL OR p_link !~ '^gl_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    OR jsonb_typeof(p_payload#>'{r,url}') IS DISTINCT FROM 'string'
    OR NOT wf_revision_private.safe_goal_url(source_url)
    OR (p_payload#>'{r,t}' IS NOT NULL AND jsonb_typeof(p_payload#>'{r,t}') NOT IN ('string','null'))
    OR coalesce(source_title ~ '[[:cntrl:]]',false) THEN RETURN NULL; END IF;
 source_host:=lower(substring(source_url FROM '^https?://([A-Za-z0-9][A-Za-z0-9.-]*)'));
 source_host:=regexp_replace(source_host,'^www\.','');
 source_path:=regexp_replace(source_url,'^https?://[A-Za-z0-9][A-Za-z0-9.-]*(:[0-9]{1,5})?','');
 link_kind:=CASE WHEN source_host='code.claude.com' OR
   (source_host='claude.ai' AND source_path ~* '^/code($|[^[:alnum:]_])') THEN 'code'
   WHEN source_host='claude.ai' THEN 'chat' ELSE 'web' END;
 source_title:=coalesce(nullif(left(btrim(source_title),120),''),CASE link_kind
   WHEN 'code' THEN 'Claude Code session' WHEN 'chat' THEN 'Claude chat' ELSE source_host END);
 RETURN jsonb_build_object('id',p_link,'kind',link_kind,'t',source_title,'url',source_url,'cid',substr(p_key,5));
END $$;

-- Independent board fence. The pure standalone-link grammar is unchanged:
-- only a single append that matches a current active same-board Chat may
-- contain cid. A source link cannot be forged by bypassing the typed RPC.
CREATE FUNCTION wf_revision_private.goal_chat_attachment_ok(p_owner uuid,p_board text,p_old jsonb,p_new jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE old_goals jsonb:=p_old#>'{meta,goals}'; new_goals jsonb:=p_new#>'{meta,goals}';
 old_links jsonb; new_links jsonb; tail jsonb; source_key text; expected jsonb;
 changed_count integer; pos integer; n integer; source public.weekly_focus_entries%ROWTYPE;
BEGIN
 IF wf_revision_private.goal_names(p_old) IS NULL OR wf_revision_private.goal_names(p_new) IS NULL
    OR jsonb_typeof(old_goals) IS DISTINCT FROM 'array' OR jsonb_typeof(new_goals) IS DISTINCT FROM 'array'
    OR jsonb_array_length(old_goals)<>jsonb_array_length(new_goals)
    OR wf_revision_private.record_create_order(p_owner,p_board,'__c:',p_old,NULL) IS NULL THEN RETURN false; END IF;
 SELECT count(*),min((a.ord-1)::int) INTO changed_count,pos
   FROM jsonb_array_elements(old_goals) WITH ORDINALITY a(g,ord)
   JOIN jsonb_array_elements(new_goals) WITH ORDINALITY z(g,ord) USING(ord) WHERE a.g IS DISTINCT FROM z.g;
 IF changed_count<>1 THEN RETURN false; END IF;
 old_links:=coalesce(old_goals->pos->'links','[]'::jsonb); new_links:=new_goals->pos->'links';
 IF wf_revision_private.goal_links(old_links) IS NULL OR wf_revision_private.goal_links(new_links) IS NULL
    OR new_links IS NULL THEN RETURN false; END IF;
 n:=jsonb_array_length(old_links);
 IF jsonb_array_length(new_links)<>n+1 THEN RETURN false; END IF;
 tail:=new_links->n;
 IF jsonb_typeof(tail->'cid') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
 source_key:='__c:'||(tail->>'cid');
 SELECT * INTO source FROM public.weekly_focus_entries e WHERE e.user_id=p_owner AND e.board_id=p_board
   AND e.item_key=source_key AND NOT e.removed;
 IF NOT FOUND OR NOT wf_revision_private.record_ready(source_key,source.payload,p_old) THEN RETURN false; END IF;
 expected:=wf_revision_private.goal_chat_link(source_key,source.payload,tail->>'id');
 IF expected IS NULL OR tail IS DISTINCT FROM expected
    OR EXISTS(SELECT FROM jsonb_array_elements(old_links) l WHERE l ? 'cid' AND
      (jsonb_typeof(l->'cid') IS DISTINCT FROM 'string' OR nullif(btrim(l->>'cid'),'') IS NULL))
    OR EXISTS(SELECT FROM jsonb_array_elements(old_links) l WHERE l->'url'=tail->'url' OR l->'cid'=tail->'cid') THEN RETURN false; END IF;
 RETURN wf_revision_private.goal_aux_change_ok(p_old,
   jsonb_set(p_new,ARRAY['meta','goals',pos::text,'links',n::text],(tail-'cid')||'{"kind":"web"}'::jsonb,false));
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.goal_chat_link(text,jsonb,text),
 wf_revision_private.goal_chat_attachment_ok(uuid,text,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.goal_chat_link(text,jsonb,text),
 wf_revision_private.goal_chat_attachment_ok(uuid,text,jsonb,jsonb) TO wf_revision_writer;

-- Shared legacy folder definitions and order-only record movement.
-- Return only live, verified IDs; reserved IDs and Trash remain in the
-- complete stored array, never in the movement controls.
CREATE FUNCTION wf_revision_private.record_live_order(p_owner uuid,p_board text,p_prefix text,p_meta jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE original jsonb; result jsonb;
BEGIN
 original:=wf_revision_private.record_create_order(p_owner,p_board,p_prefix,p_meta,NULL);
 IF original IS NULL THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(e.item_key) ORDER BY a.ord),'[]'::jsonb) INTO result
 FROM jsonb_array_elements_text(original) WITH ORDINALITY a(id,ord)
 JOIN public.weekly_focus_entries e ON e.user_id=p_owner AND e.board_id=p_board AND e.item_key=p_prefix||a.id
 WHERE NOT e.removed AND NOT wf_revision_private.record_trashed(e.payload);
 RETURN result;
END $$;

CREATE FUNCTION wf_revision_private.record_folder_name_ok(p_name text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(length(p_name) BETWEEN 1 AND 80 AND p_name=btrim(p_name)
   AND p_name !~ '[[:cntrl:]]' AND left(p_name,1)<>'@'
   AND lower(p_name) NOT IN ('__proto__','constructor','prototype','__definegetter__','__definesetter__','__lookupgetter__','__lookupsetter__'),false)
$$;

-- A conservative read of the existing shared folder namespace. Include
-- folder names from inventory cards and all retained records, even trash.
-- Never expose record content or infer a repair for ambiguous metadata.
CREATE FUNCTION wf_revision_private.record_folder_layout(p_owner uuid,p_board text,p_meta jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE custom_folders jsonb; hues jsonb; cards jsonb; result jsonb;
BEGIN
 IF wf_revision_private.record_create_order(p_owner,p_board,'__c:',p_meta,NULL) IS NULL
    OR wf_revision_private.record_create_order(p_owner,p_board,'__v:',p_meta,NULL) IS NULL THEN RETURN NULL; END IF;
 custom_folders:=coalesce(p_meta#>'{meta,cfolders}','[]'::jsonb);
 hues:=coalesce(p_meta#>'{meta,cfoldHue}','{}'::jsonb);
 IF jsonb_typeof(custom_folders) IS DISTINCT FROM 'array' OR jsonb_typeof(hues) IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(custom_folders) x
      WHERE jsonb_typeof(x) IS DISTINCT FROM 'string' OR NOT wf_revision_private.record_folder_name_ok(x#>>'{}'))
    OR (SELECT count(DISTINCT lower(x)) FROM jsonb_array_elements_text(custom_folders) x)<>jsonb_array_length(custom_folders)
    OR EXISTS(SELECT FROM jsonb_each(hues) h WHERE NOT wf_revision_private.record_folder_name_ok(h.key)
      OR h.key<>lower(h.key) OR jsonb_typeof(h.value) IS DISTINCT FROM 'number'
      OR NOT wf_revision_private.record_edit_value_ok('hue',h.value))
    THEN RETURN NULL; END IF;
 SELECT i.apps||i.study||i.office INTO cards FROM public.weekly_focus_inventory i
 WHERE i.user_id=p_owner AND i.board_id=p_board AND jsonb_typeof(i.apps)='array'
   AND jsonb_typeof(i.study)='array' AND jsonb_typeof(i.office)='array';
 IF cards IS NULL OR EXISTS(SELECT FROM jsonb_array_elements(cards) c
   WHERE jsonb_typeof(c) IS DISTINCT FROM 'object' OR
     (c ? 'group' AND jsonb_typeof(c->'group') NOT IN ('string','null')) OR
     (coalesce(c->>'group','')<>'' AND NOT wf_revision_private.record_folder_name_ok(c->>'group')))
   THEN RETURN NULL; END IF;
 IF EXISTS(SELECT FROM public.weekly_focus_entries e WHERE e.user_id=p_owner AND e.board_id=p_board
   AND left(e.item_key,4) IN ('__c:','__v:')
   AND ((e.payload#>'{r,fold}' IS NOT NULL AND jsonb_typeof(e.payload#>'{r,fold}') NOT IN ('string','null'))
     OR (coalesce(e.payload#>>'{r,fold}','')<>'' AND NOT wf_revision_private.record_folder_name_ok(e.payload#>>'{r,fold}'))))
   THEN RETURN NULL; END IF;
 WITH names AS (
   SELECT 'Unsorted'::text AS name,0 AS priority
   UNION ALL SELECT x,1 FROM jsonb_array_elements_text(custom_folders) x
   UNION ALL SELECT c->>'group',2 FROM jsonb_array_elements(cards) c WHERE coalesce(c->>'group','')<>''
   UNION ALL SELECT e.payload#>>'{r,fold}',3 FROM public.weekly_focus_entries e
      WHERE e.user_id=p_owner AND e.board_id=p_board AND left(e.item_key,4) IN ('__c:','__v:')
        AND coalesce(e.payload#>>'{r,fold}','')<>''
 ), unique_names AS (
   SELECT DISTINCT ON (lower(name)) lower(name) AS id,name FROM names ORDER BY lower(name),priority,name
 ), member_counts AS (
   SELECT lower(coalesce(nullif(e.payload#>>'{r,fold}',''),'Unsorted')) AS id,
     count(*) FILTER(WHERE NOT wf_revision_private.record_trashed(e.payload)) AS active,
     count(*) FILTER(WHERE wf_revision_private.record_trashed(e.payload)) AS trash,
     bool_and(e.revision<9007199254740991 AND (e.payload->>'u')::bigint<9007199254740990) AS writable
   FROM public.weekly_focus_entries e
   WHERE e.user_id=p_owner AND e.board_id=p_board AND left(e.item_key,4) IN ('__c:','__v:')
   GROUP BY 1
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',n.id,'name',n.name,'custom',
    EXISTS(SELECT FROM jsonb_array_elements_text(custom_folders) x WHERE lower(x)=n.id),
    'hue',coalesce(hues->>n.id,''),
    'active',coalesce(m.active,0),'trash',coalesce(m.trash,0),
    'managed',n.id<>'unsorted' AND coalesce(m.writable,true)
       AND coalesce(m.active,0)+coalesce(m.trash,0)<=500
       AND NOT EXISTS(SELECT FROM jsonb_array_elements(cards) c WHERE lower(c->>'group')=n.id))
    ORDER BY n.id),'[]'::jsonb) INTO result
 FROM unique_names n LEFT JOIN member_counts m ON m.id=n.id;
 RETURN result;
END $$;

-- Folder lifecycle is a typed batch, not a record delete. The original
-- membership counts are confirmed on the exact board revision. A destination
-- cannot be an existing folder, a project group, a hue-only reserved name,
-- or a legacy route delimiter. No merging or case-only renames.
CREATE FUNCTION wf_revision_private.record_folder_intent_ok(p_change jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE k text:=p_change->>'kind'; id text:=p_change->>'id'; dest text:=p_change->>'name';
BEGIN
 IF jsonb_typeof(p_change) IS DISTINCT FROM 'object' OR k IS NULL
    OR k NOT IN ('rename_record_folder','remove_record_folder')
    OR jsonb_typeof(p_change->'id') IS DISTINCT FROM 'string'
    OR NOT wf_revision_private.record_folder_name_ok(id) OR id<>lower(id) OR id='unsorted'
    OR jsonb_typeof(p_change->'active') IS DISTINCT FROM 'number'
    OR jsonb_typeof(p_change->'trash') IS DISTINCT FROM 'number'
    OR p_change->>'active' !~ '^[0-9]{1,3}$' OR p_change->>'trash' !~ '^[0-9]{1,3}$'
    THEN RETURN false; END IF;
 IF (p_change->>'active')::integer+(p_change->>'trash')::integer>500 THEN RETURN false; END IF;
 IF k='remove_record_folder' THEN RETURN p_change-ARRAY['kind','id','active','trash']='{}'::jsonb; END IF;
 RETURN p_change-ARRAY['kind','id','name','active','trash']='{}'::jsonb
    AND jsonb_typeof(p_change->'name')='string' AND wf_revision_private.record_folder_name_ok(dest)
    AND strpos(dest,':')=0 AND lower(dest) NOT IN ('unsorted',id);
END $$;

-- Pure exact member update: preserve embedded activity time (and thus
-- recent ordering), Trash marker/age, all source fields and all private data.
CREATE FUNCTION wf_revision_private.record_folder_member_payload(p_key text,p_old jsonb,p_dest jsonb,p_clock bigint)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE src text:=p_old#>>'{r,fold}';
BEGIN
 IF NOT wf_revision_private.record_ready(p_key,p_old,NULL)
    OR jsonb_typeof(p_old#>'{r,fold}') IS DISTINCT FROM 'string'
    OR NOT wf_revision_private.record_folder_name_ok(src) OR lower(src)='unsorted'
    OR p_dest IS NULL OR jsonb_typeof(p_dest) NOT IN ('string','null')
    OR (jsonb_typeof(p_dest)='string' AND (NOT wf_revision_private.record_folder_name_ok(p_dest#>>'{}')
      OR strpos(p_dest#>>'{}',':')>0 OR lower(p_dest#>>'{}') IN ('unsorted',lower(src))))
    OR p_clock IS NULL OR p_clock NOT BETWEEN 1 AND 9007199254740990 OR to_jsonb(p_clock)<=p_old->'u'
    THEN RETURN NULL; END IF;
 RETURN jsonb_set(jsonb_set(p_old,'{r,fold}',p_dest,true),'{u}',to_jsonb(p_clock),true);
END $$;

-- Compute only the exact board metadata delta before touching any rows.
-- Renames replace the custom definition in place, or add one for a
-- record-derived folder. Remove clears that definition and its own hue.
CREATE FUNCTION wf_revision_private.record_folder_transition(p_owner uuid,p_board text,p_old jsonb,p_change jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE folders jsonb; source jsonb; id text:=p_change->>'id'; dest text:=p_change->>'name';
 kind text:=p_change->>'kind'; custom jsonb; hues jsonb; result jsonb:=p_old; next_custom jsonb;
BEGIN
 IF NOT wf_revision_private.record_folder_intent_ok(p_change) THEN RETURN NULL; END IF;
 folders:=wf_revision_private.record_folder_layout(p_owner,p_board,p_old);
 IF folders IS NULL THEN RETURN NULL; END IF;
 SELECT f INTO source FROM jsonb_array_elements(folders) f WHERE f->>'id'=id;
 IF source IS NULL OR source->'managed' IS DISTINCT FROM 'true'::jsonb
    OR source->'active' IS DISTINCT FROM p_change->'active'
    OR source->'trash' IS DISTINCT FROM p_change->'trash' THEN RETURN NULL; END IF;
 custom:=coalesce(p_old#>'{meta,cfolders}','[]'::jsonb);
 hues:=coalesce(p_old#>'{meta,cfoldHue}','{}'::jsonb);
 IF kind='rename_record_folder' THEN
   IF hues ? lower(dest) OR EXISTS(SELECT FROM jsonb_array_elements(folders) f WHERE f->>'id'=lower(dest))
      THEN RETURN NULL; END IF;
   IF source->'custom'='true'::jsonb THEN
     SELECT jsonb_agg(CASE WHEN lower(x)=id THEN to_jsonb(dest) ELSE to_jsonb(x) END ORDER BY ord)
       INTO next_custom FROM jsonb_array_elements_text(custom) WITH ORDINALITY q(x,ord);
   ELSE next_custom:=custom||jsonb_build_array(dest); END IF;
   result:=jsonb_set(result,'{meta,cfolders}',next_custom,true);
   IF hues ? id THEN result:=jsonb_set(result,'{meta,cfoldHue}',(hues-id)||jsonb_build_object(lower(dest),hues->id),true); END IF;
 ELSE
   IF source->'custom'='true'::jsonb THEN
     SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY ord),'[]'::jsonb) INTO next_custom
       FROM jsonb_array_elements_text(custom) WITH ORDINALITY q(x,ord) WHERE lower(x)<>id;
     result:=jsonb_set(result,'{meta,cfolders}',next_custom,true);
   END IF;
   IF hues ? id THEN result:=jsonb_set(result,'{meta,cfoldHue}',hues-id,true); END IF;
 END IF;
 RETURN result;
END $$;

-- Row fence verifies a folder lifecycle membership change independently
-- of the RPC. The definition must already have been removed/renamed,
-- and a non-null destination must be an admitted custom folder.
CREATE FUNCTION wf_revision_private.record_folder_member_ok(p_owner uuid,p_board text,p_key text,p_old jsonb,p_new jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE src text:=lower(p_old#>>'{r,fold}'); dest jsonb:=p_new#>'{r,fold}'; expected jsonb; board_meta jsonb; folders jsonb;
BEGIN
 IF NOT wf_revision_private.record_ready(p_key,p_new,NULL)
    OR p_old#>'{r,fold}' IS NOT DISTINCT FROM dest THEN RETURN false; END IF;
 expected:=wf_revision_private.record_folder_member_payload(p_key,p_old,dest,(p_new->>'u')::bigint);
 IF expected IS NULL OR expected IS DISTINCT FROM p_new THEN RETURN false; END IF;
 SELECT b.payload INTO board_meta FROM public.weekly_focus_entries b
 WHERE b.user_id=p_owner AND b.board_id=p_board AND b.item_key='__board' AND NOT b.removed;
 folders:=wf_revision_private.record_folder_layout(p_owner,p_board,board_meta);
 IF folders IS NULL OR NOT EXISTS(SELECT FROM jsonb_array_elements(folders) f
     WHERE f->>'id'=src AND f->'managed'='true'::jsonb AND f->'custom'='false'::jsonb) THEN RETURN false; END IF;
 RETURN dest='null'::jsonb OR EXISTS(SELECT FROM jsonb_array_elements(folders) f
     WHERE f->>'id'=lower(dest#>>'{}') AND f->>'name'=dest#>>'{}'
       AND f->'managed'='true'::jsonb AND f->'custom'='true'::jsonb);
END $$;

-- The board fence reconstructs a single lifecycle operation from the
-- old and new folder definitions. It admits no unrelated payload delta.
CREATE FUNCTION wf_revision_private.record_folder_board_ok(p_owner uuid,p_board text,p_old jsonb,p_new jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE f jsonb; new_name text; intent jsonb; expected jsonb; folders jsonb; old_custom jsonb; new_custom jsonb;
BEGIN
 IF (p_old#>'{meta,cfolders}') IS NOT DISTINCT FROM (p_new#>'{meta,cfolders}')
    AND (p_old#>'{meta,cfoldHue}') IS NOT DISTINCT FROM (p_new#>'{meta,cfoldHue}') THEN RETURN false; END IF;
 folders:=wf_revision_private.record_folder_layout(p_owner,p_board,p_old);
 old_custom:=coalesce(p_old#>'{meta,cfolders}','[]'::jsonb);
 new_custom:=coalesce(p_new#>'{meta,cfolders}','[]'::jsonb);
 IF folders IS NULL OR jsonb_typeof(new_custom) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
 FOR f IN SELECT x FROM jsonb_array_elements(folders) x WHERE x->'managed'='true'::jsonb LOOP
   intent:=jsonb_build_object('kind','remove_record_folder','id',f->'id','active',f->'active','trash',f->'trash');
   expected:=wf_revision_private.record_folder_transition(p_owner,p_board,p_old,intent);
   IF expected IS NOT NULL AND expected=p_new THEN RETURN true; END IF;
   FOR new_name IN SELECT x FROM jsonb_array_elements_text(new_custom) x
      WHERE NOT EXISTS(SELECT FROM jsonb_array_elements_text(old_custom) y WHERE lower(y)=lower(x)) LOOP
     expected:=wf_revision_private.record_folder_transition(p_owner,p_board,p_old,
       intent||jsonb_build_object('kind','rename_record_folder','name',new_name));
     IF expected IS NOT NULL AND expected=p_new THEN RETURN true; END IF;
   END LOOP;
 END LOOP;
 RETURN false;
END $$;

REVOKE ALL ON FUNCTION wf_revision_private.record_folder_intent_ok(jsonb),
 wf_revision_private.record_folder_member_payload(text,jsonb,jsonb,bigint),
 wf_revision_private.record_folder_transition(uuid,text,jsonb,jsonb),
 wf_revision_private.record_folder_member_ok(uuid,text,text,jsonb,jsonb),
 wf_revision_private.record_folder_board_ok(uuid,text,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.record_folder_intent_ok(jsonb),
 wf_revision_private.record_folder_member_payload(text,jsonb,jsonb,bigint),
 wf_revision_private.record_folder_transition(uuid,text,jsonb,jsonb),
 wf_revision_private.record_folder_member_ok(uuid,text,text,jsonb,jsonb),
 wf_revision_private.record_folder_board_ok(uuid,text,jsonb,jsonb) TO wf_revision_writer;

-- Both the typed writer and the independent row fence reconstruct only
-- a permitted exact transformation. No arbitrary order or metadata JSON.
CREATE FUNCTION wf_revision_private.record_layout_change(p_owner uuid,p_board text,p_old jsonb,p_change jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE kind text:=p_change->>'kind'; k text:=p_change->>'id'; peer text:=p_change->>'peer';
 prefix text; field text; original jsonb; live jsonb; first_pos int; second_pos int;
 first_live int; second_live int; folders jsonb; hues jsonb; hue jsonb; custom_folders jsonb;
BEGIN
 IF kind='swap_records' THEN
   prefix:=left(k,4);
   IF prefix NOT IN ('__c:','__v:') OR left(peer,4) IS DISTINCT FROM prefix OR k=peer THEN RETURN NULL; END IF;
   field:=CASE WHEN prefix='__c:' THEN 'cord' ELSE 'vord' END;
   original:=wf_revision_private.record_create_order(p_owner,p_board,prefix,p_old,NULL);
   live:=wf_revision_private.record_live_order(p_owner,p_board,prefix,p_old);
   IF original IS NULL OR live IS NULL THEN RETURN NULL; END IF;
   SELECT (ord-1)::int INTO first_live FROM jsonb_array_elements_text(live) WITH ORDINALITY a(id,ord) WHERE a.id=k;
   SELECT (ord-1)::int INTO second_live FROM jsonb_array_elements_text(live) WITH ORDINALITY a(id,ord) WHERE a.id=peer;
   IF first_live IS NULL OR second_live IS NULL OR abs(first_live-second_live)<>1 THEN RETURN NULL; END IF;
   SELECT (ord-1)::int INTO first_pos FROM jsonb_array_elements_text(original) WITH ORDINALITY a(id,ord) WHERE a.id=substr(k,5);
   SELECT (ord-1)::int INTO second_pos FROM jsonb_array_elements_text(original) WITH ORDINALITY a(id,ord) WHERE a.id=substr(peer,5);
   IF first_pos IS NULL OR second_pos IS NULL THEN RETURN NULL; END IF;
   original:=jsonb_set(jsonb_set(original,ARRAY[first_pos::text],to_jsonb(substr(peer,5)),false),
      ARRAY[second_pos::text],to_jsonb(substr(k,5)),false);
   RETURN jsonb_set(p_old,ARRAY['meta',field],original,false);
 END IF;
 folders:=wf_revision_private.record_folder_layout(p_owner,p_board,p_old);
 IF folders IS NULL OR NOT wf_revision_private.record_folder_name_ok(k) THEN RETURN NULL; END IF;
 hues:=coalesce(p_old#>'{meta,cfoldHue}','{}'::jsonb);
 IF kind='create_record_folder' THEN
   IF lower(k)='unsorted' OR hues ? lower(k) OR EXISTS(SELECT FROM jsonb_array_elements(folders) a WHERE a->>'id'=lower(k))
      THEN RETURN NULL; END IF;
   custom_folders:=coalesce(p_old#>'{meta,cfolders}','[]'::jsonb);
   RETURN jsonb_set(p_old,'{meta,cfolders}',custom_folders||jsonb_build_array(k),true);
 ELSIF kind='set_record_folder_hue' THEN
   IF k<>lower(k) OR NOT EXISTS(SELECT FROM jsonb_array_elements(folders) a WHERE a->>'id'=k)
     THEN RETURN NULL; END IF;
   hue:=wf_revision_private.record_edit_value('hue',p_change->'value');
   IF NOT wf_revision_private.record_edit_value_ok('hue',hue) THEN RETURN NULL; END IF;
   IF hue='null'::jsonb THEN
     IF NOT (hues ? k) THEN RETURN NULL; END IF;
     hues:=hues-k;
   ELSE
     IF hues->k IS NOT DISTINCT FROM hue THEN RETURN NULL; END IF;
     hues:=jsonb_set(hues,ARRAY[k],hue,true);
   END IF;
   RETURN jsonb_set(p_old,'{meta,cfoldHue}',hues,true);
 END IF;
 RETURN NULL;
END $$;

CREATE FUNCTION wf_revision_private.record_layout_change_ok(p_owner uuid,p_board text,p_old jsonb,p_new jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE field text; prefix text; a jsonb; z jsonb; keys text[]; expected jsonb; k text; v jsonb;
BEGIN
 FOREACH field IN ARRAY ARRAY['cord','vord'] LOOP
   a:=p_old#>ARRAY['meta',field]; z:=p_new#>ARRAY['meta',field];
   IF a IS NOT DISTINCT FROM z OR jsonb_typeof(a) IS DISTINCT FROM 'array' OR jsonb_typeof(z) IS DISTINCT FROM 'array' THEN CONTINUE; END IF;
   IF jsonb_array_length(a)<>jsonb_array_length(z) THEN CONTINUE; END IF;
   SELECT array_agg(x.id ORDER BY x.ord) INTO keys
   FROM jsonb_array_elements_text(a) WITH ORDINALITY x(id,ord)
   JOIN jsonb_array_elements_text(z) WITH ORDINALITY y(id,ord) USING(ord)
   WHERE x.id IS DISTINCT FROM y.id;
   IF coalesce(array_length(keys,1),0)<>2 THEN CONTINUE; END IF;
   prefix:=CASE WHEN field='cord' THEN '__c:' ELSE '__v:' END;
   expected:=wf_revision_private.record_layout_change(p_owner,p_board,p_old,
     jsonb_build_object('kind','swap_records','id',prefix||keys[1],'peer',prefix||keys[2]));
   IF expected IS NOT NULL AND p_new=expected THEN RETURN true; END IF;
 END LOOP;
 a:=p_old#>'{meta,cfolders}'; z:=p_new#>'{meta,cfolders}';
 IF a IS DISTINCT FROM z AND jsonb_typeof(z)='array' THEN
   IF jsonb_array_length(z)>0 THEN
     k:=z->>(jsonb_array_length(z)-1);
     expected:=wf_revision_private.record_layout_change(p_owner,p_board,p_old,jsonb_build_object('kind','create_record_folder','id',k));
     IF expected IS NOT NULL AND p_new=expected THEN RETURN true; END IF;
   END IF;
 END IF;
 a:=coalesce(p_old#>'{meta,cfoldHue}','{}'::jsonb); z:=p_new#>'{meta,cfoldHue}';
 IF a IS DISTINCT FROM z AND jsonb_typeof(a)='object' AND jsonb_typeof(z)='object' THEN
   SELECT array_agg(q.key) INTO keys FROM
     (SELECT key FROM jsonb_object_keys(a) key UNION SELECT key FROM jsonb_object_keys(z) key) q
     WHERE a->q.key IS DISTINCT FROM z->q.key;
   IF coalesce(array_length(keys,1),0)=1 THEN
     k:=keys[1];v:=z->k;
     expected:=wf_revision_private.record_layout_change(p_owner,p_board,p_old,
       jsonb_build_object('kind','set_record_folder_hue','id',k,'value',coalesce(v#>>'{}','')));
     IF expected IS NOT NULL AND p_new=expected THEN RETURN true; END IF;
   END IF;
 END IF;
 RETURN false;
END $$;

REVOKE ALL ON FUNCTION wf_revision_private.record_live_order(uuid,text,text,jsonb),
 wf_revision_private.record_folder_name_ok(text),wf_revision_private.record_folder_layout(uuid,text,jsonb),
 wf_revision_private.record_layout_change(uuid,text,jsonb,jsonb),wf_revision_private.record_layout_change_ok(uuid,text,jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.record_live_order(uuid,text,text,jsonb),
 wf_revision_private.record_folder_name_ok(text),wf_revision_private.record_folder_layout(uuid,text,jsonb),
 wf_revision_private.record_layout_change(uuid,text,jsonb,jsonb),wf_revision_private.record_layout_change_ok(uuid,text,jsonb,jsonb)
 TO wf_revision_writer;

CREATE FUNCTION wf_revision_private.read_record_layout(p_board text)
RETURNS TABLE(owner_id uuid,board_id text,epoch uuid,revision bigint,payload jsonb)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT s.owner_id,s.board_id,s.epoch,i.revision,jsonb_build_object(
   'chat',CASE WHEN b.revision<9007199254740991 THEN wf_revision_private.record_live_order(s.owner_id,s.board_id,'__c:',b.payload) END,
   'vault',CASE WHEN b.revision<9007199254740991 THEN wf_revision_private.record_live_order(s.owner_id,s.board_id,'__v:',b.payload) END,
   'folders',CASE WHEN b.revision<9007199254740991 THEN wf_revision_private.record_folder_layout(s.owner_id,s.board_id,b.payload) END)
 FROM wf_revision_private.read_scope(p_board) s
 JOIN wf_revision_private.inventory i ON (i.user_id,i.board_id)=(s.owner_id,s.board_id)
 LEFT JOIN public.weekly_focus_entries b ON b.user_id=s.owner_id AND b.board_id=s.board_id AND b.item_key='__board' AND NOT b.removed
 WHERE s.mode='mixed'
$$;
REVOKE ALL ON FUNCTION wf_revision_private.read_record_layout(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.read_record_layout(text) TO wf_revision_writer;
CREATE FUNCTION public.wf_rev_read_record_layout(p_board text)
RETURNS TABLE(owner_id uuid,board_id text,epoch uuid,revision bigint,payload jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT * FROM wf_revision_private.read_record_layout(p_board)
$$;
REVOKE ALL ON FUNCTION public.wf_rev_read_record_layout(text) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_read_record_layout(text) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_read_record_layout(text) TO authenticated;


-- Private values are write-only in the revision-aware mount. This
-- namespace is intentionally absent from the ordinary edit grammar.
CREATE FUNCTION wf_revision_private.private_record_slot_ok(p_slot text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(p_slot=ANY(ARRAY['cred_user','cred_pw','cred_url','cred_note','cred_val','cred_acct','cred_exp','cred_appid','cred_akey','cred_affid','cred_holder','cred_acc','cred_ifsc','cred_branch','cred_bank','cred_bcode','cred_brcode','cred_type']) OR p_slot ~ '^custom:(0|[1-9][0-9]?):(label|value)$',false)
$$;
CREATE FUNCTION wf_revision_private.private_record_path(p_key text,p_payload jsonb,p_slot text)
RETURNS text[] LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE fields jsonb:=p_payload#>'{r,f}'; cat text:=p_payload#>>'{r,cat}'; shape text;
 inner_clock jsonb:=p_payload#>'{r,u}'; key text; path text[]; x jsonb; i int;
BEGIN
 IF left(p_key,4)<>'__v:' OR NOT wf_revision_private.record_ready(p_key,p_payload,NULL)
   OR wf_revision_private.record_trashed(p_payload) OR cat='card'
   OR NOT wf_revision_private.private_record_slot_ok(p_slot)
   OR (inner_clock IS NOT NULL AND (jsonb_typeof(inner_clock) IS DISTINCT FROM 'number'
       OR inner_clock#>>'{}' !~ '^[0-9]{1,16}$' OR inner_clock>='9007199254740991'::jsonb))
   THEN RETURN NULL; END IF;
 IF left(p_slot,7)='custom:' THEN
   IF jsonb_typeof(fields->'x') IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
   i:=split_part(p_slot,':',2)::int;
   IF i>=jsonb_array_length(fields->'x') THEN RETURN NULL; END IF;
   x:=fields->'x'->i;
   IF jsonb_typeof(x) IS DISTINCT FROM 'object' OR jsonb_typeof(x->'l') IS DISTINCT FROM 'string'
     OR jsonb_typeof(x->'v') IS DISTINCT FROM 'string'
     OR coalesce(x->'s' NOT IN ('0'::jsonb,'1'::jsonb),true) THEN RETURN NULL; END IF;
   RETURN ARRAY['r','f','x',i::text,CASE WHEN split_part(p_slot,':',3)='label' THEN 'l' ELSE 'v' END];
 END IF;
 key:=substr(p_slot,6);
 IF cat='login' AND key IN ('user','pw','url','note') THEN NULL;
 ELSIF cat='keys' THEN
   IF fields ? 'kind' AND jsonb_typeof(fields->'kind') NOT IN ('string','null') THEN RETURN NULL; END IF;
   shape:=coalesce(fields->>'kind','');
   IF shape='API / integration (multi‑field)' THEN
     IF key NOT IN ('url','appid','akey','affid','acct','exp','note') THEN RETURN NULL; END IF;
   ELSIF shape IN ('','API key','License / product key','Recovery codes','SSH key','Wi‑Fi password','Access token','Other') THEN
     IF key NOT IN ('val','acct','exp','note') THEN RETURN NULL; END IF;
   ELSE RETURN NULL; END IF;
 ELSIF cat='bank' THEN
   IF fields ? 'ctry' AND jsonb_typeof(fields->'ctry') NOT IN ('string','null') THEN RETURN NULL; END IF;
   shape:=coalesce(fields->>'ctry','IN');
   IF shape='JP' THEN
     IF key NOT IN ('bank','bcode','branch','brcode','type','acc','holder','note') THEN RETURN NULL; END IF;
   ELSIF shape IN ('IN','') THEN
     IF key NOT IN ('holder','acc','ifsc','branch','note') THEN RETURN NULL; END IF;
   ELSE RETURN NULL; END IF;
 ELSE RETURN NULL; END IF;
 path:=ARRAY['r','f',key];
 IF p_payload#>path IS NOT NULL AND jsonb_typeof(p_payload#>path) NOT IN ('string','null') THEN RETURN NULL; END IF;
 RETURN path;
END $$;
CREATE FUNCTION wf_revision_private.private_record_value_ok(p_slot text,p_value jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE v text:=p_value#>>'{}'; max_len int;
BEGIN
 IF NOT wf_revision_private.private_record_slot_ok(p_slot) OR jsonb_typeof(p_value) IS DISTINCT FROM 'string'
   THEN RETURN false; END IF;
 IF p_slot ~ ':label$' THEN
   RETURN length(v) BETWEEN 1 AND 120 AND v=btrim(v) AND v !~ '[[:cntrl:]]';
 END IF;
 IF p_slot='cred_url' THEN RETURN v='' OR wf_revision_private.safe_goal_url(v); END IF;
 IF p_slot='cred_type' THEN RETURN v IN ('','普通 Futsu (ordinary)','当座 Toza (checking)','貯蓄 Chochiku (savings)'); END IF;
 max_len:=CASE WHEN p_slot IN ('cred_val','cred_akey','cred_note') OR p_slot ~ ':value$' THEN 32768
   WHEN p_slot='cred_pw' THEN 4096 ELSE 400 END;
 IF length(v)>max_len THEN RETURN false; END IF;
 IF p_slot IN ('cred_val','cred_akey','cred_note') OR p_slot ~ ':value$' THEN
   RETURN translate(v,E'\n\r\t','') !~ '[[:cntrl:]]';
 END IF;
 RETURN v !~ '[[:cntrl:]]';
END $$;
-- A bounded field list with presence flags, never existing values.
-- Custom labels are shown only on demand in memory, not retained.
CREATE FUNCTION wf_revision_private.private_record_slots(p_key text,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE slots text[]:=ARRAY['cred_user','cred_pw','cred_url','cred_note','cred_val','cred_acct','cred_exp','cred_appid','cred_akey','cred_affid','cred_holder','cred_acc','cred_ifsc','cred_branch','cred_bank','cred_bcode','cred_brcode','cred_type']; slot text; path text[]; i int; x jsonb;
 label text; result jsonb:='[]'::jsonb; values_array jsonb:=p_payload#>'{r,f,x}';
BEGIN
 IF jsonb_typeof(values_array)='array' THEN
   FOR i IN 0..least(jsonb_array_length(values_array)-1,99) LOOP
     slots:=slots||ARRAY['custom:'||i||':label','custom:'||i||':value'];
   END LOOP;
 END IF;
 FOREACH slot IN ARRAY slots LOOP
   path:=wf_revision_private.private_record_path(p_key,p_payload,slot);
   IF path IS NULL THEN CONTINUE; END IF;
   label:=NULL;
   IF left(slot,7)='custom:' THEN
     i:=split_part(slot,':',2)::int; x:=values_array->i;
     label:=left(x->>'l',120);
   END IF;
   result:=result||jsonb_build_array(jsonb_build_object('slot',slot,
      'label',label,'filled',coalesce(p_payload#>>path,'')<>''));
 END LOOP;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.private_record_slot_ok(text),
 wf_revision_private.private_record_path(text,jsonb,text),wf_revision_private.private_record_value_ok(text,jsonb),
 wf_revision_private.private_record_slots(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.private_record_slot_ok(text),
 wf_revision_private.private_record_path(text,jsonb,text),wf_revision_private.private_record_value_ok(text,jsonb),
 wf_revision_private.private_record_slots(text,jsonb) TO wf_revision_writer;


-- Private creation and custom management use the same one-time receipt
-- writer. Their values never participate in the ordinary queue grammar.
CREATE FUNCTION wf_revision_private.private_operation_slot_ok(p_slot text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT wf_revision_private.private_record_slot_ok(p_slot) OR
   coalesce(p_slot IN ('create:login','create:keys','create:bank','custom:add')
     OR p_slot ~ '^custom:(0|[1-9][0-9]?):(remove|protect)$',false)
$$;
CREATE FUNCTION wf_revision_private.private_parse(p_value text)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 IF p_value IS NULL OR length(p_value)>200000 THEN RETURN NULL; END IF;
 RETURN p_value::jsonb;
EXCEPTION WHEN data_exception THEN RETURN NULL;
END $$;
CREATE FUNCTION wf_revision_private.private_template_keys(p_slot text,p_fields jsonb)
RETURNS text[] LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE shape text;
BEGIN
 IF jsonb_typeof(p_fields) IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;
 IF p_slot='create:login' THEN RETURN ARRAY['user','pw','url','note']; END IF;
 IF p_slot='create:keys' THEN
   IF jsonb_typeof(p_fields->'kind') IS DISTINCT FROM 'string' THEN RETURN NULL; END IF;
   shape:=p_fields->>'kind';
   IF shape='API / integration (multi‑field)' THEN RETURN ARRAY['kind','url','appid','akey','affid','acct','exp','note']; END IF;
   IF shape IN ('API key','License / product key','Recovery codes','SSH key','Wi‑Fi password','Access token','Other')
     THEN RETURN ARRAY['kind','val','acct','exp','note']; END IF;
 END IF;
 IF p_slot='create:bank' THEN
   IF jsonb_typeof(p_fields->'ctry') IS DISTINCT FROM 'string' THEN RETURN NULL; END IF;
   IF p_fields->>'ctry'='JP' THEN RETURN ARRAY['ctry','bank','bcode','branch','brcode','type','acc','holder','note']; END IF;
   IF p_fields->>'ctry'='IN' THEN RETURN ARRAY['ctry','holder','acc','ifsc','branch','note']; END IF;
 END IF;
 RETURN NULL;
END $$;
CREATE FUNCTION wf_revision_private.private_new_payload(p_key text,p_slot text,p_value jsonb,p_clock bigint)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE fields jsonb:=p_value->'fields'; keys text[]; k text; folder jsonb;
BEGIN
 IF jsonb_typeof(p_value) IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;
 IF p_key IS NULL OR p_key !~ '^__v:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   OR p_clock IS NULL OR p_clock NOT BETWEEN 1 AND 9007199254740990
   OR p_value-ARRAY['title','folder','fields']<>'{}'::jsonb
   OR NOT wf_revision_private.record_edit_value_ok('title',p_value->'title')
   OR jsonb_typeof(p_value->'folder') IS DISTINCT FROM 'string'
   THEN RETURN NULL; END IF;
 folder:=wf_revision_private.record_edit_value('folder',p_value->'folder');
 IF NOT wf_revision_private.record_edit_value_ok('folder',folder) THEN RETURN NULL; END IF;
 keys:=wf_revision_private.private_template_keys(p_slot,fields);
 IF keys IS NULL THEN RETURN NULL; END IF;
 IF fields-keys<>'{}'::jsonb THEN RETURN NULL; END IF;
 FOREACH k IN ARRAY keys LOOP
   IF jsonb_typeof(fields->k) IS DISTINCT FROM 'string' THEN RETURN NULL; END IF;
   IF k NOT IN ('kind','ctry') AND NOT wf_revision_private.private_record_value_ok('cred_'||k,fields->k)
     THEN RETURN NULL; END IF;
 END LOOP;
 RETURN jsonb_build_object('r',jsonb_build_object('id',substr(p_key,5),'cat',substr(p_slot,8),
   'f',fields||jsonb_build_object('t',p_value->'title'),'fold',folder,'u',p_clock),'u',p_clock);
END $$;
CREATE FUNCTION wf_revision_private.private_new_ok(p_key text,p_payload jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE fields jsonb:=p_payload#>'{r,f}'; r jsonb:=p_payload->'r'; expected jsonb;
BEGIN
 IF NOT wf_revision_private.record_ready(p_key,p_payload,NULL) OR left(p_key,4)<>'__v:'
   OR p_payload->>'u' !~ '^[0-9]{1,16}$' OR r->>'cat' NOT IN ('login','keys','bank') THEN RETURN false; END IF;
 expected:=wf_revision_private.private_new_payload(p_key,'create:'||(r->>'cat'),
   jsonb_build_object('title',fields->'t','folder',coalesce(r->>'fold',''),'fields',fields-'t'),(p_payload->>'u')::bigint);
 RETURN expected IS NOT NULL AND expected=p_payload;
END $$;

-- Structural changes are restricted to a complete known custom array.
-- Preserve every unaffected row, including arbitrary existing extensions.
-- A removed field is retained by the original history trigger.
CREATE FUNCTION wf_revision_private.private_custom_array(p_key text,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE a jsonb:=p_payload#>'{r,f,x}'; clock jsonb:=p_payload#>'{r,u}';
BEGIN
 IF left(p_key,4)<>'__v:' OR NOT wf_revision_private.record_ready(p_key,p_payload,NULL)
   OR wf_revision_private.record_trashed(p_payload)
   OR p_payload#>>'{r,cat}' NOT IN ('addr','vchat','link','implink','prompt','login','keys','bank')
   OR (clock IS NOT NULL AND (jsonb_typeof(clock) IS DISTINCT FROM 'number'
     OR clock#>>'{}' !~ '^[0-9]{1,16}$' OR clock>='9007199254740991'::jsonb)) THEN RETURN NULL; END IF;
 IF a IS NULL THEN RETURN '[]'::jsonb; END IF;
 IF jsonb_typeof(a) IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
 IF jsonb_array_length(a)>100 OR EXISTS(SELECT FROM jsonb_array_elements(a) x
   WHERE jsonb_typeof(x) IS DISTINCT FROM 'object' OR jsonb_typeof(x->'l') IS DISTINCT FROM 'string'
     OR jsonb_typeof(x->'v') IS DISTINCT FROM 'string' OR coalesce(x->'s' NOT IN ('0'::jsonb,'1'::jsonb),true))
   THEN RETURN NULL; END IF;
 RETURN a;
END $$;
CREATE FUNCTION wf_revision_private.private_custom_new_ok(p_value jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT CASE WHEN jsonb_typeof(p_value)='object' THEN coalesce(p_value-ARRAY['l','v','s']='{}'::jsonb
   AND wf_revision_private.private_record_value_ok('custom:0:label',p_value->'l')
   AND wf_revision_private.private_record_value_ok('custom:0:value',p_value->'v')
   AND p_value->'s' IN ('0'::jsonb,'1'::jsonb),false) ELSE false END
$$;
CREATE FUNCTION wf_revision_private.private_custom_state(p_key text,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE a jsonb:=wf_revision_private.private_custom_array(p_key,p_payload);
BEGIN
 IF a IS NULL THEN RETURN jsonb_build_object('add',false,'remove','[]'::jsonb,'protect','[]'::jsonb); END IF;
 RETURN jsonb_build_object('add',jsonb_array_length(a)<100,
   'remove',coalesce((SELECT jsonb_agg(ord-1 ORDER BY ord) FROM jsonb_array_elements(a) WITH ORDINALITY x(v,ord)),'[]'::jsonb),
   'protect',coalesce((SELECT jsonb_agg(ord-1 ORDER BY ord) FROM jsonb_array_elements(a) WITH ORDINALITY x(v,ord)
      WHERE v->'s'='0'::jsonb),'[]'::jsonb));
END $$;
CREATE FUNCTION wf_revision_private.private_custom_change(p_key text,p_old jsonb,p_slot text,p_value text)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE a jsonb:=wf_revision_private.private_custom_array(p_key,p_old); v jsonb; i int;
BEGIN
 IF a IS NULL THEN RETURN NULL; END IF;
 IF p_slot='custom:add' THEN
   v:=wf_revision_private.private_parse(p_value);
   IF jsonb_array_length(a)>=100 OR NOT wf_revision_private.private_custom_new_ok(v) THEN RETURN NULL; END IF;
   a:=a||jsonb_build_array(v);
 ELSIF p_slot ~ '^custom:(0|[1-9][0-9]?):(remove|protect)$' THEN
   i:=split_part(p_slot,':',2)::int;
   IF i>=jsonb_array_length(a) THEN RETURN NULL; END IF;
   IF split_part(p_slot,':',3)='remove' AND p_value='remove' THEN a:=a-i;
   ELSIF split_part(p_slot,':',3)='protect' AND p_value='protect' AND a->i->'s'='0'::jsonb THEN
     a:=jsonb_set(a,ARRAY[i::text,'s'],'1'::jsonb,false);
   ELSE RETURN NULL; END IF;
 ELSE RETURN NULL; END IF;
 RETURN jsonb_set(p_old,'{r,f,x}',a,true);
END $$;
CREATE FUNCTION wf_revision_private.private_custom_change_ok(p_key text,p_old jsonb,p_new jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE a jsonb:=wf_revision_private.private_custom_array(p_key,p_old); z jsonb:=p_new#>'{r,f,x}';
 expected jsonb; i int; n int;
BEGIN
 IF a IS NULL OR jsonb_typeof(z) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
 n:=jsonb_array_length(a);
 IF jsonb_array_length(z)=n+1 THEN
   expected:=wf_revision_private.private_custom_change(p_key,p_old,'custom:add',(z->n)::text);
   IF expected IS NOT NULL AND p_new=jsonb_set(jsonb_set(expected,'{u}',p_new->'u',true),'{r,u}',p_new->'u',true)
     THEN RETURN true; END IF;
 END IF;
 IF n>0 AND jsonb_array_length(z) IN (n-1,n) THEN
   FOR i IN 0..n-1 LOOP
     expected:=CASE WHEN jsonb_array_length(z)=n-1
       THEN wf_revision_private.private_custom_change(p_key,p_old,'custom:'||i||':remove','remove')
       ELSE wf_revision_private.private_custom_change(p_key,p_old,'custom:'||i||':protect','protect') END;
     IF expected IS NOT NULL AND p_new=jsonb_set(jsonb_set(expected,'{u}',p_new->'u',true),'{r,u}',p_new->'u',true)
       THEN RETURN true; END IF;
   END LOOP;
 END IF;
 RETURN false;
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.private_operation_slot_ok(text),wf_revision_private.private_parse(text),
 wf_revision_private.private_template_keys(text,jsonb),wf_revision_private.private_new_payload(text,text,jsonb,bigint),
 wf_revision_private.private_new_ok(text,jsonb),wf_revision_private.private_custom_array(text,jsonb),
 wf_revision_private.private_custom_new_ok(jsonb),wf_revision_private.private_custom_state(text,jsonb),
 wf_revision_private.private_custom_change(text,jsonb,text,text),wf_revision_private.private_custom_change_ok(text,jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.private_operation_slot_ok(text),wf_revision_private.private_parse(text),
 wf_revision_private.private_template_keys(text,jsonb),wf_revision_private.private_new_payload(text,text,jsonb,bigint),
 wf_revision_private.private_new_ok(text,jsonb),wf_revision_private.private_custom_array(text,jsonb),
 wf_revision_private.private_custom_new_ok(jsonb),wf_revision_private.private_custom_state(text,jsonb),
 wf_revision_private.private_custom_change(text,jsonb,text,text),wf_revision_private.private_custom_change_ok(text,jsonb,jsonb)
 TO wf_revision_writer;

CREATE FUNCTION wf_revision_private.record_change_ok(p_key text,p_old jsonb,p_new jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE field text; path text[]; v jsonb; expected jsonb; private_slot jsonb;
BEGIN
 IF NOT wf_revision_private.record_ready(p_key,p_old,NULL) OR NOT wf_revision_private.record_ready(p_key,p_new,NULL)
    OR p_new->'u'<=p_old->'u' THEN RETURN false; END IF;
 IF wf_revision_private.record_trashed(p_old) THEN
   RETURN NOT (p_new ? 'del') AND (p_new-'u')=(p_old-ARRAY['u','del']);
 END IF;
 -- Trash is a reversible marker only. Neither embedded content nor
 -- any extension, source reference or ordering field may be changed.
 IF wf_revision_private.record_trashed(p_new) THEN
   RETURN coalesce(jsonb_typeof(p_new->'del')='number' AND p_new->'del'=p_new->'u'
     AND p_new->'del'>'0'::jsonb AND (p_new-ARRAY['u','del'])=(p_old-ARRAY['u','del']),false);
 END IF;
 IF left(p_key,4)='__c:' AND coalesce(jsonb_typeof(p_new#>'{r,star}')='boolean' AND
   coalesce(p_old#>'{r,star}','false'::jsonb) IS DISTINCT FROM p_new#>'{r,star}' AND
   ((p_old-'u') #- '{r,star}')=((p_new-'u') #- '{r,star}'),false) THEN RETURN true; END IF;
 -- An edit updates exactly one allowed field plus both edit clocks.
 IF p_new#>'{r,u}' IS DISTINCT FROM p_new->'u' OR
    (p_old#>'{r,u}' IS NOT NULL AND p_new->'u'<=p_old#>'{r,u}') THEN RETURN false; END IF;
 IF p_new#>>'{r,src,app}'='tapal' AND p_new=wf_revision_private.tapal_refresh(p_key,p_old,
    wf_revision_private.tapal_saved_source(p_new#>'{r,src}'),(p_new->>'u')::bigint) THEN RETURN true; END IF;
 FOREACH field IN ARRAY wf_revision_private.record_editor_fields() LOOP
   path:=wf_revision_private.record_edit_path(p_key,p_old,field);
   IF path IS NULL THEN CONTINUE; END IF;
   v:=p_new#>path;
   IF v IS NOT DISTINCT FROM p_old#>path THEN CONTINUE; END IF;
   IF field='hue' AND v IS NULL THEN
     expected:=p_old#-path;
   ELSE
     IF field='hue' AND v='null'::jsonb THEN CONTINUE; END IF;
     IF NOT wf_revision_private.record_edit_value_ok(field,v) THEN CONTINUE; END IF;
     expected:=jsonb_set(p_old,path,v,true);
   END IF;
   IF p_new=jsonb_set(jsonb_set(expected,'{u}',p_new->'u',true),'{r,u}',p_new->'u',true)
      THEN RETURN true; END IF;
 END LOOP;
 IF wf_revision_private.private_custom_change_ok(p_key,p_old,p_new) THEN RETURN true; END IF;
 -- Independent exact transition check for the separate one-time writer.
 FOR private_slot IN SELECT * FROM jsonb_array_elements(wf_revision_private.private_record_slots(p_key,p_old)) LOOP
   field:=private_slot->>'slot';
   path:=wf_revision_private.private_record_path(p_key,p_old,field);
   v:=p_new#>path;
   IF v IS NOT DISTINCT FROM p_old#>path OR NOT wf_revision_private.private_record_value_ok(field,v) THEN CONTINUE; END IF;
   expected:=jsonb_set(p_old,path,v,true);
   IF p_new=jsonb_set(jsonb_set(expected,'{u}',p_new->'u',true),'{r,u}',p_new->'u',true)
      THEN RETURN true; END IF;
 END LOOP;
 RETURN false;
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.record_ready(text,jsonb,jsonb),wf_revision_private.record_trashed(jsonb),
 wf_revision_private.record_change_ok(text,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.record_ready(text,jsonb,jsonb),wf_revision_private.record_trashed(jsonb),
 wf_revision_private.record_change_ok(text,jsonb,jsonb) TO wf_revision_writer;

-- The shared durable projection contains ONLY record identity, revision,
-- and two non-content flags. Labels are fetched separately, on demand.
CREATE FUNCTION wf_revision_private.read_record_states(p_board text)
RETURNS TABLE(owner_id uuid,board_id text,epoch uuid,revision bigint,payload jsonb)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT s.owner_id,s.board_id,s.epoch,i.revision,jsonb_build_object(
  'records',coalesce((SELECT jsonb_agg(jsonb_build_object('id',e.item_key,'revision',e.revision,
    'trashed',wf_revision_private.record_trashed(e.payload),
    'starred',CASE WHEN left(e.item_key,4)='__c:' THEN coalesce(e.payload#>'{r,star}','false'::jsonb) ELSE 'null'::jsonb END)
    ORDER BY e.item_key) FROM public.weekly_focus_entries e
   WHERE e.user_id=s.owner_id AND e.board_id=s.board_id AND NOT e.removed
    AND wf_revision_private.record_ready(e.item_key,e.payload,board.payload)),'[]'::jsonb),
  'held',(SELECT count(*) FROM public.weekly_focus_entries e
    WHERE e.user_id=s.owner_id AND e.board_id=s.board_id AND e.item_key ~ '^(__v|__c):'
    AND (e.removed OR NOT wf_revision_private.record_ready(e.item_key,e.payload,board.payload))))
 FROM wf_revision_private.read_scope(p_board) s JOIN wf_revision_private.inventory i ON (i.user_id,i.board_id)=(s.owner_id,s.board_id)
 LEFT JOIN public.weekly_focus_entries board ON board.user_id=s.owner_id AND board.board_id=s.board_id AND board.item_key='__board' AND NOT board.removed
 WHERE s.mode='mixed'
$$;
REVOKE ALL ON FUNCTION wf_revision_private.read_record_states(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.read_record_states(text) TO wf_revision_writer;

-- Explicit on-demand source identities only; no saved address fields or
-- credentials are projected into the durable ancillary snapshot.
CREATE FUNCTION public.wf_rev_read_tapal_refs(p_board text)
RETURNS TABLE(owner_id uuid,board_id text,epoch uuid,revision bigint,payload jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT s.owner_id,s.board_id,s.epoch,s.revision,jsonb_build_object(
  'ready',wf_revision_private.record_create_order(s.owner_id,s.board_id,'__v:',b.payload,NULL) IS NOT NULL
     AND NOT EXISTS(SELECT FROM public.weekly_focus_entries e WHERE e.user_id=s.owner_id AND e.board_id=s.board_id
       AND left(e.item_key,4)='__v:' AND e.payload#>>'{r,src,app}'='tapal'
       AND wf_revision_private.tapal_ref(e.payload#>'{r,src}') IS NULL),
  'refs',coalesce((SELECT jsonb_agg(jsonb_build_object('record',e.item_key,'ref',wf_revision_private.tapal_ref(e.payload#>'{r,src}'),
     'trashed',wf_revision_private.record_trashed(e.payload),'country',wf_revision_private.record_address_shape(e.payload),
     'compatible',jsonb_typeof(e.payload#>'{r,src,base}') IS NOT DISTINCT FROM 'string'
       AND e.payload#>>'{r,cat}'='addr' AND NOT e.removed) ORDER BY e.item_key)
   FROM public.weekly_focus_entries e WHERE e.user_id=s.owner_id AND e.board_id=s.board_id
     AND left(e.item_key,4)='__v:' AND e.payload#>>'{r,src,app}'='tapal'),'[]'::jsonb))
 FROM wf_revision_private.read_record_states(p_board) s
 LEFT JOIN public.weekly_focus_entries b ON b.user_id=s.owner_id AND b.board_id=s.board_id AND b.item_key='__board' AND NOT b.removed
$$;
REVOKE ALL ON FUNCTION public.wf_rev_read_tapal_refs(text) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_read_tapal_refs(text) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_read_tapal_refs(text) TO authenticated;

CREATE FUNCTION wf_revision_private.read_record_labels(p_board text)
RETURNS TABLE(owner_id uuid,board_id text,epoch uuid,revision bigint,payload jsonb)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT s.owner_id,s.board_id,s.epoch,s.revision,coalesce((SELECT jsonb_agg(jsonb_build_object(
    'id',e.item_key,'label',left(coalesce(nullif(btrim(CASE
      WHEN left(e.item_key,4)='__v:' AND jsonb_typeof(e.payload#>'{r,f,t}')='string' THEN e.payload#>>'{r,f,t}'
      WHEN left(e.item_key,4)='__c:' AND jsonb_typeof(e.payload#>'{r,t}')='string' THEN e.payload#>>'{r,t}'
      ELSE '' END),''),'Untitled'),120)) ORDER BY e.item_key)
  FROM jsonb_array_elements(s.payload->'records') a
  JOIN public.weekly_focus_entries e ON e.user_id=s.owner_id AND e.board_id=s.board_id AND e.item_key=a->>'id'),'[]'::jsonb)
 FROM wf_revision_private.read_record_states(p_board) s
$$;
REVOKE ALL ON FUNCTION wf_revision_private.read_record_labels(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.read_record_labels(text) TO wf_revision_writer;

CREATE FUNCTION public.wf_rev_read_record_labels(p_board text)
RETURNS TABLE(owner_id uuid,board_id text,epoch uuid,revision bigint,payload jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT * FROM wf_revision_private.read_record_labels(p_board)
$$;
REVOKE ALL ON FUNCTION public.wf_rev_read_record_labels(text) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_read_record_labels(text) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_read_record_labels(text) TO authenticated;

-- Explicitly selected record only; old values are an online display
-- projection, never part of the durable ancillary state or queue.
CREATE FUNCTION wf_revision_private.read_record_editor(p_board text,p_record text)
RETURNS TABLE(owner_id uuid,board_id text,epoch uuid,revision bigint,payload jsonb)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT s.owner_id,s.board_id,s.epoch,s.revision,jsonb_build_object('id',e.item_key,'revision',e.revision,
   'fields',coalesce((SELECT jsonb_object_agg(f.field,coalesce(e.payload#>>p.path,''))
     FROM unnest(wf_revision_private.record_editor_fields()) f(field)
     CROSS JOIN LATERAL (SELECT wf_revision_private.record_edit_path(e.item_key,e.payload,f.field) AS path) p
     WHERE p.path IS NOT NULL),'{}'::jsonb)) ||
   CASE WHEN left(e.item_key,4)='__v:' AND e.payload#>>'{r,cat}'='addr'
     THEN jsonb_build_object('addressShape',coalesce(wf_revision_private.record_address_shape(e.payload),'held'))
     ELSE '{}'::jsonb END
 FROM wf_revision_private.read_record_states(p_board) s
 JOIN public.weekly_focus_entries e ON e.user_id=s.owner_id AND e.board_id=s.board_id AND e.item_key=p_record
 WHERE EXISTS(SELECT FROM jsonb_array_elements(s.payload->'records') a
   WHERE a->>'id'=p_record AND a->>'trashed'='false')
$$;
REVOKE ALL ON FUNCTION wf_revision_private.read_record_editor(text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.read_record_editor(text,text) TO wf_revision_writer;
CREATE FUNCTION public.wf_rev_read_record_editor(p_board text,p_record text)
RETURNS TABLE(owner_id uuid,board_id text,epoch uuid,revision bigint,payload jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT * FROM wf_revision_private.read_record_editor(p_board,p_record)
$$;
REVOKE ALL ON FUNCTION public.wf_rev_read_record_editor(text,text) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_read_record_editor(text,text) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_read_record_editor(text,text) TO authenticated;

-- One selected active row, with only field references, custom labels
-- and filled flags. The response cannot contain old credential values.
CREATE FUNCTION public.wf_rev_read_private_fields(p_board text,p_record text)
RETURNS TABLE(owner_id uuid,board_id text,epoch uuid,revision bigint,payload jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT s.owner_id,s.board_id,s.epoch,s.revision,jsonb_build_object('id',e.item_key,'revision',e.revision,
   'slots',wf_revision_private.private_record_slots(e.item_key,e.payload),
   'custom',wf_revision_private.private_custom_state(e.item_key,e.payload))
 FROM wf_revision_private.read_record_states(p_board) s
 JOIN public.weekly_focus_entries e ON e.user_id=s.owner_id AND e.board_id=s.board_id AND e.item_key=p_record
 WHERE left(p_record,4)='__v:' AND EXISTS(SELECT FROM jsonb_array_elements(s.payload->'records') a
   WHERE a->>'id'=p_record AND a->>'trashed'='false')
$$;
REVOKE ALL ON FUNCTION public.wf_rev_read_private_fields(text,text) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_read_private_fields(text,text) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_read_private_fields(text,text) TO authenticated;

-- One-time application: no credential values or hashes in new receipts.
-- A NULL value resolves the operation under the same lock. If absent,
-- seal it as cancelled so a delayed request can never apply afterward.
-- Repeated writes (even with the same value) are refused, not replayed.
CREATE FUNCTION public.wf_rev_private_record(p_board text,p_epoch uuid,p_operation uuid,p_base bigint,p_record text,p_slot text,p_value text)
RETURNS TABLE(status text,version bigint) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid:=wf_revision_private.subject(); b wf_revision_private.inventory%ROWTYPE;
 saved wf_revision_private.receipts%ROWTYPE; e public.weekly_focus_entries%ROWTYPE;
 intent jsonb:=jsonb_build_array('private-record-v1',p_base,p_record,p_slot);
 cancelled jsonb:=jsonb_build_array('private-record-cancelled-v1',p_base,p_record,p_slot);
 board_payload jsonb; path text[]; changed jsonb; actual jsonb; next_version bigint; clock bigint;
 record_list jsonb; new_record jsonb; creating boolean:=p_slot IN ('create:login','create:keys','create:bank');
 structural boolean:=p_slot='custom:add' OR p_slot ~ '^custom:(0|[1-9][0-9]?):(remove|protect)$';
BEGIN
 IF actor IS NULL OR nullif(p_board,'') IS NULL OR p_epoch IS NULL OR p_operation IS NULL
   OR p_base IS NULL OR p_base NOT BETWEEN 1 AND 9007199254740990
   OR p_record IS NULL OR p_record !~ '^__v:[^[:cntrl:]]+$' OR length(p_record)>256
   OR NOT wf_revision_private.private_operation_slot_ok(p_slot)
   OR (creating AND p_record !~ '^__v:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
   OR (p_value IS NOT NULL AND NOT coalesce(CASE
       WHEN creating THEN wf_revision_private.private_new_payload(p_record,p_slot,wf_revision_private.private_parse(p_value),1) IS NOT NULL
       WHEN p_slot='custom:add' THEN wf_revision_private.private_custom_new_ok(wf_revision_private.private_parse(p_value))
       WHEN p_slot ~ ':remove$' THEN p_value='remove'
       WHEN p_slot ~ ':protect$' THEN p_value='protect'
       ELSE wf_revision_private.private_record_value_ok(p_slot,to_jsonb(p_value)) END,false))
   THEN RETURN QUERY SELECT 'refused'::text,NULL::bigint; RETURN; END IF;
 UPDATE public.weekly_focus_entries SET updated_at=updated_at WHERE false;
 IF NOT EXISTS(SELECT FROM wf_revision_private.enrollment n WHERE n.user_id=actor AND n.board_id=p_board AND n.epoch=p_epoch)
   THEN RETURN QUERY SELECT 'refused'::text,NULL::bigint; RETURN; END IF;
 PERFORM wf_revision_private.lock_board(actor,p_board);
 SELECT * INTO b FROM wf_revision_private.inventory i WHERE i.user_id=actor AND i.board_id=p_board FOR UPDATE;
 IF NOT FOUND THEN RETURN QUERY SELECT 'refused'::text,NULL::bigint; RETURN; END IF;
 SELECT * INTO saved FROM wf_revision_private.receipts x WHERE x.user_id=actor AND x.board_id=p_board
   AND x.epoch=p_epoch AND x.item_key='__ancillary' AND x.operation=p_operation;
 IF FOUND THEN
   IF p_value IS NULL AND saved.intent=intent THEN RETURN QUERY SELECT 'replayed'::text,saved.applied_revision;
   ELSIF p_value IS NULL AND saved.intent=cancelled THEN RETURN QUERY SELECT 'blocked'::text,b.revision;
   ELSE RETURN QUERY SELECT 'id-reused'::text,b.revision; END IF;
   RETURN;
 END IF;
 IF b.closed OR NOT EXISTS(SELECT FROM wf_revision_private.read_scope(p_board) sc WHERE sc.mode='mixed' AND sc.epoch=p_epoch)
   THEN RETURN QUERY SELECT 'refused'::text,NULL::bigint; RETURN; END IF;
 IF p_value IS NULL THEN
   -- This is an immutable cancellation receipt, not a record revision.
   -- Only the operation identifier and field reference are retained.
   INSERT INTO wf_revision_private.receipts(user_id,board_id,epoch,item_key,operation,intent,applied_revision)
     VALUES(actor,p_board,p_epoch,'__ancillary',p_operation,cancelled,b.revision);
   RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
 END IF;
 IF b.revision<>p_base THEN RETURN QUERY SELECT 'conflict'::text,b.revision; RETURN; END IF;
 IF creating THEN
   SELECT * INTO e FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board
     AND x.item_key='__board' AND NOT x.removed FOR UPDATE;
   IF NOT FOUND OR e.revision>=9007199254740991 THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   record_list:=wf_revision_private.record_create_order(actor,p_board,'__v:',e.payload,NULL);
   IF record_list IS NULL OR record_list ? substr(p_record,5)
     OR EXISTS(SELECT FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key=p_record)
     THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   clock:=floor(extract(epoch FROM statement_timestamp())*1000)::bigint;
   new_record:=wf_revision_private.private_new_payload(p_record,p_slot,wf_revision_private.private_parse(p_value),clock);
   IF new_record IS NULL THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   changed:=jsonb_set(e.payload,'{meta,vord}',record_list||jsonb_build_array(substr(p_record,5)),true);
   INSERT INTO public.weekly_focus_entries AS x(user_id,board_id,item_key,payload,updated_at)
     VALUES(actor,p_board,p_record,new_record,statement_timestamp()) RETURNING x.payload,x.revision INTO actual,next_version;
   IF actual IS DISTINCT FROM new_record OR next_version IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'Private creation not confirmed'; END IF;
   UPDATE public.weekly_focus_entries x SET payload=changed,updated_at=statement_timestamp()
     WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key='__board' RETURNING x.payload,x.revision INTO actual,next_version;
   IF actual IS DISTINCT FROM changed OR next_version IS DISTINCT FROM e.revision+1 THEN RAISE EXCEPTION 'Private order append not confirmed'; END IF;
 ELSE
 SELECT * INTO e FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board
   AND x.item_key=p_record AND NOT x.removed FOR UPDATE;
 IF NOT FOUND OR e.revision>=9007199254740991 THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
 SELECT x.payload INTO board_payload FROM public.weekly_focus_entries x
   WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key='__board' AND NOT x.removed;
 IF NOT wf_revision_private.record_ready(p_record,e.payload,board_payload)
   THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
 IF structural THEN
   changed:=wf_revision_private.private_custom_change(p_record,e.payload,p_slot,p_value);
   IF changed IS NULL OR changed=e.payload THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
 ELSE
   path:=wf_revision_private.private_record_path(p_record,e.payload,p_slot);
   IF path IS NULL OR coalesce(e.payload#>>path,'')=p_value THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   changed:=jsonb_set(e.payload,path,to_jsonb(p_value),true);
 END IF;
 clock:=greatest((e.payload->>'u')::bigint+1,coalesce((e.payload#>>'{r,u}')::bigint+1,1),
   floor(extract(epoch FROM statement_timestamp())*1000)::bigint);
 IF clock>=9007199254740991 THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
 changed:=jsonb_set(jsonb_set(changed,'{r,u}',to_jsonb(clock),true),'{u}',to_jsonb(clock),true);
 IF NOT wf_revision_private.record_change_ok(p_record,e.payload,changed)
   THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
 UPDATE public.weekly_focus_entries x SET payload=changed,updated_at=statement_timestamp()
   WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key=p_record RETURNING x.payload,x.revision INTO actual,next_version;
 IF actual IS DISTINCT FROM changed OR next_version IS DISTINCT FROM e.revision+1 THEN RAISE EXCEPTION 'Private record change not confirmed'; END IF;
 END IF;
 UPDATE wf_revision_private.inventory i SET revision=i.revision+1
   WHERE i.user_id=actor AND i.board_id=p_board RETURNING i.revision INTO next_version;
 IF next_version IS DISTINCT FROM p_base+1 THEN RAISE EXCEPTION 'Private record revision not confirmed'; END IF;
 INSERT INTO wf_revision_private.receipts(user_id,board_id,epoch,item_key,operation,intent,applied_revision)
   VALUES(actor,p_board,p_epoch,'__ancillary',p_operation,intent,next_version);
 RETURN QUERY SELECT 'applied'::text,next_version;
END $$;
REVOKE ALL ON FUNCTION public.wf_rev_private_record(text,uuid,uuid,bigint,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_private_record(text,uuid,uuid,bigint,text,text,text) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_private_record(text,uuid,uuid,bigint,text,text,text) TO authenticated;

-- Preserve the two existing blob addresses. Validate a complete identity
-- list before editing and never substitute an empty list for malformed data.
CREATE FUNCTION wf_revision_private.timeline_inbox_rows(p_key text,p jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE field text; items jsonb;
BEGIN
 IF p_key NOT IN ('__timeline','__inbox') OR jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;
 field:=CASE WHEN p_key='__timeline' THEN 'notes' ELSE 'items' END;
 items:=p->field;
 IF jsonb_typeof(items) IS DISTINCT FROM 'array'
   OR jsonb_typeof(p->'u') IS DISTINCT FROM 'number' OR p->>'u' !~ '^[0-9]{1,16}$'
   OR p->'u'>='9007199254740991'::jsonb THEN RETURN NULL; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(items) x WHERE jsonb_typeof(x) IS DISTINCT FROM 'object'
   OR jsonb_typeof(x->'id') IS DISTINCT FROM 'string' OR nullif(btrim(x->>'id'),'') IS NULL
   OR length(x->>'id')>256 OR x->>'id' ~ '[[:cntrl:]]'
   OR jsonb_typeof(x->'t') IS DISTINCT FROM 'string'
   OR (x ? 'loc' AND jsonb_typeof(x->'loc') IS DISTINCT FROM 'string')
   OR (p_key='__timeline' AND (jsonb_typeof(x->'ts') IS DISTINCT FROM 'string'
     OR (x ? 'done' AND jsonb_typeof(x->'done') IS DISTINCT FROM 'boolean')))
   OR (p_key='__inbox' AND x ? 'day' AND jsonb_typeof(x->'day') IS DISTINCT FROM 'string'))
   OR EXISTS(SELECT FROM jsonb_array_elements(items) x GROUP BY x->>'id' HAVING count(*)<>1)
 THEN RETURN NULL; END IF;
 RETURN items;
END $$;
CREATE FUNCTION wf_revision_private.valid_inbox_day(p_day text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 IF p_day='' THEN RETURN true; END IF;
 IF p_day IS NULL OR p_day !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RETURN false; END IF;
 RETURN to_char(p_day::date,'YYYY-MM-DD')=p_day;
EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN RETURN false;
END $$;
CREATE FUNCTION wf_revision_private.special_text_ok(p_text jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_typeof(p_text)='string' AND length(p_text#>>'{}') BETWEEN 1 AND 4000
   AND p_text#>>'{}' !~ '^[[:space:]]|[[:space:]]$'
   AND translate(p_text#>>'{}',E'\n\r\t','') !~ '[[:cntrl:]]',false)
$$;
CREATE FUNCTION wf_revision_private.special_loc_ok(p_loc jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_typeof(p_loc)='string' AND length(p_loc#>>'{}')<=120
   AND p_loc#>>'{}' !~ '^[[:space:]]|[[:space:]]$|[[:cntrl:]]',false)
$$;
CREATE FUNCTION wf_revision_private.inbox_batch_ok(p_items jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
 IF jsonb_array_length(p_items) NOT BETWEEN 2 AND 50 THEN RETURN false; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(p_items) x
    WHERE jsonb_typeof(x) IS DISTINCT FROM 'object' OR x-ARRAY['id','text']<>'{}'::jsonb
      OR jsonb_typeof(x->'id') IS DISTINCT FROM 'string'
      OR x->>'id' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      OR NOT wf_revision_private.special_text_ok(x->'text'))
    OR EXISTS(SELECT FROM jsonb_array_elements(p_items) x GROUP BY x->>'id' HAVING count(*)<>1)
    OR (SELECT sum(length(x->>'text')) FROM jsonb_array_elements(p_items) x)>32000 THEN RETURN false; END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.special_text_ok(jsonb),wf_revision_private.special_loc_ok(jsonb),
 wf_revision_private.inbox_batch_ok(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.special_text_ok(jsonb),wf_revision_private.special_loc_ok(jsonb),
 wf_revision_private.inbox_batch_ok(jsonb) TO wf_revision_writer;

-- Independent fence: exact field change, append-only batch or single removal.
CREATE FUNCTION wf_revision_private.timeline_inbox_change_ok(p_key text,p_old jsonb,p_new jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE a jsonb; z jsonb; field text; n integer; m integer; pos integer; changes integer; previous jsonb; next_row jsonb;
BEGIN
 a:=wf_revision_private.timeline_inbox_rows(p_key,p_old);
 z:=wf_revision_private.timeline_inbox_rows(p_key,p_new);
 IF a IS NULL OR z IS NULL OR p_new->'u'<=p_old->'u' THEN RETURN false; END IF;
 field:=CASE WHEN p_key='__timeline' THEN 'notes' ELSE 'items' END;
 IF (p_old-ARRAY[field,'u']) IS DISTINCT FROM (p_new-ARRAY[field,'u']) THEN RETURN false; END IF;
 n:=jsonb_array_length(a);m:=jsonb_array_length(z);
 IF m=n+1 THEN
   next_row:=z->n;
   RETURN z-n=a AND next_row->>'id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     AND (CASE WHEN p_key='__timeline' THEN next_row-ARRAY['id','t','ts','done','loc']='{}'::jsonb
       AND next_row->'done'='false'::jsonb ELSE next_row-ARRAY['id','t']='{}'::jsonb END);
 END IF;
 IF p_key='__inbox' AND m>n+1 AND m-n<=50 THEN
   IF EXISTS(SELECT FROM generate_series(0,n-1) i WHERE a->i IS DISTINCT FROM z->i)
      OR EXISTS(SELECT FROM jsonb_array_elements(z) WITH ORDINALITY q(x,ord)
       WHERE ord>n AND (x-ARRAY['id','t']<>'{}'::jsonb OR NOT wf_revision_private.special_text_ok(x->'t')
       OR x->>'id' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'))
      OR (SELECT sum(length(x->>'t')) FROM jsonb_array_elements(z) WITH ORDINALITY q(x,ord) WHERE ord>n)>32000
      THEN RETURN false; END IF;
   RETURN true;
 END IF;
 IF m=n-1 THEN
   RETURN EXISTS(SELECT FROM generate_series(0,n-1) i WHERE a-i=z);
 END IF;
 IF m<>n THEN RETURN false; END IF;
 SELECT count(*),min((x.ord-1)::int) INTO changes,pos FROM jsonb_array_elements(a) WITH ORDINALITY x(v,ord)
 JOIN jsonb_array_elements(z) WITH ORDINALITY y(v,ord) USING(ord) WHERE x.v IS DISTINCT FROM y.v;
 IF changes<>1 THEN RETURN false; END IF;
 previous:=a->pos;next_row:=z->pos;
 IF (previous-'t')=(next_row-'t') AND wf_revision_private.special_text_ok(next_row->'t')
    AND previous->'t' IS DISTINCT FROM next_row->'t' THEN RETURN true; END IF;
 IF (previous-'loc')=(next_row-'loc') AND wf_revision_private.special_loc_ok(next_row->'loc')
    AND coalesce(previous->>'loc','') IS DISTINCT FROM next_row->>'loc' THEN RETURN true; END IF;
 IF p_key='__timeline' THEN
   RETURN coalesce((previous-'done')=(next_row-'done') AND jsonb_typeof(next_row->'done')='boolean'
      AND coalesce(previous->'done','false'::jsonb) IS DISTINCT FROM next_row->'done',false);
 END IF;
 RETURN coalesce((previous-'day')=(next_row-'day') AND jsonb_typeof(next_row->'day')='string'
       AND wf_revision_private.valid_inbox_day(next_row->>'day')
       AND coalesce(previous->>'day','') IS DISTINCT FROM next_row->>'day',false);
END $$;
-- First use inserts a populated original document, never an empty repair.
-- Reuse the existing append grammar, including historical transfer text:
-- a Timeline move must preserve its source value without a new length cap.
CREATE FUNCTION wf_revision_private.timeline_inbox_insert_ok(p_key text,p_new jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE field text; new_rows jsonb;
BEGIN
 IF p_key IS NULL OR p_key NOT IN ('__timeline','__inbox')
    OR jsonb_typeof(p_new) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
 field:=CASE WHEN p_key='__timeline' THEN 'notes' ELSE 'items' END;
 new_rows:=wf_revision_private.timeline_inbox_rows(p_key,p_new);
 IF new_rows IS NULL OR p_new-ARRAY[field,'u']<>'{}'::jsonb OR p_new->'u'<='0'::jsonb THEN RETURN false; END IF;
 IF p_key='__timeline' AND (jsonb_array_length(new_rows)<>1 OR NOT (new_rows->0 ?& ARRAY['id','t','ts','done','loc'])) THEN RETURN false; END IF;
 RETURN wf_revision_private.timeline_inbox_change_ok(p_key,jsonb_build_object(field,'[]'::jsonb,'u',0),p_new);
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.timeline_inbox_rows(text,jsonb),wf_revision_private.valid_inbox_day(text),
 wf_revision_private.timeline_inbox_change_ok(text,jsonb,jsonb),wf_revision_private.timeline_inbox_insert_ok(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.timeline_inbox_rows(text,jsonb),wf_revision_private.valid_inbox_day(text),
 wf_revision_private.timeline_inbox_change_ok(text,jsonb,jsonb),wf_revision_private.timeline_inbox_insert_ok(text,jsonb) TO wf_revision_writer;

-- Project only IDs, revisions and completion flags to the durable queue.
-- The user's text, dates and places are loaded explicitly and held in memory.
CREATE FUNCTION wf_revision_private.read_special_state(p_board text)
RETURNS TABLE(owner_id uuid,board_id text,epoch uuid,revision bigint,payload jsonb)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT s.owner_id,s.board_id,s.epoch,i.revision,jsonb_build_object(
   'timeline',CASE WHEN t.item_key IS NULL THEN jsonb_build_object('revision',0,'items','[]'::jsonb)
      WHEN t.removed OR a.items IS NULL THEN NULL ELSE jsonb_build_object('revision',t.revision,'items',
      coalesce((SELECT jsonb_agg(jsonb_build_object('id',x->>'id','done',coalesce(x->'done','false'::jsonb)) ORDER BY ord)
       FROM jsonb_array_elements(a.items) WITH ORDINALITY q(x,ord)),'[]'::jsonb)) END,
   'inbox',CASE WHEN b.item_key IS NULL THEN jsonb_build_object('revision',0,'items','[]'::jsonb)
      WHEN b.removed OR z.items IS NULL THEN NULL ELSE jsonb_build_object('revision',b.revision,'items',
      coalesce((SELECT jsonb_agg(jsonb_build_object('id',x->>'id') ORDER BY ord)
       FROM jsonb_array_elements(z.items) WITH ORDINALITY q(x,ord)),'[]'::jsonb)) END)
 FROM wf_revision_private.read_scope(p_board) s
 JOIN wf_revision_private.inventory i ON (i.user_id,i.board_id)=(s.owner_id,s.board_id)
 LEFT JOIN public.weekly_focus_entries t ON t.user_id=s.owner_id AND t.board_id=s.board_id AND t.item_key='__timeline'
 LEFT JOIN public.weekly_focus_entries b ON b.user_id=s.owner_id AND b.board_id=s.board_id AND b.item_key='__inbox'
 CROSS JOIN LATERAL (SELECT wf_revision_private.timeline_inbox_rows('__timeline',t.payload) items) a
 CROSS JOIN LATERAL (SELECT wf_revision_private.timeline_inbox_rows('__inbox',b.payload) items) z
 WHERE s.mode='mixed'
$$;
REVOKE ALL ON FUNCTION wf_revision_private.read_special_state(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.read_special_state(text) TO wf_revision_writer;
CREATE FUNCTION wf_revision_private.read_special_details(p_board text)
RETURNS TABLE(owner_id uuid,board_id text,epoch uuid,revision bigint,payload jsonb)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT s.owner_id,s.board_id,s.epoch,s.revision,jsonb_build_object(
   'timeline',CASE WHEN s.payload->'timeline'='null'::jsonb THEN NULL ELSE coalesce(
      (SELECT jsonb_agg(jsonb_build_object('id',x->>'id','text',x->>'t','ts',x->>'ts','loc',coalesce(x->>'loc',''),
         'done',coalesce(x->'done','false'::jsonb)) ORDER BY ord) FROM jsonb_array_elements(t.payload->'notes') WITH ORDINALITY q(x,ord)),'[]'::jsonb) END,
   'inbox',CASE WHEN s.payload->'inbox'='null'::jsonb THEN NULL ELSE coalesce(
      (SELECT jsonb_agg(jsonb_build_object('id',x->>'id','text',x->>'t','day',coalesce(x->>'day',''),'loc',coalesce(x->>'loc','')) ORDER BY ord)
        FROM jsonb_array_elements(b.payload->'items') WITH ORDINALITY q(x,ord)),'[]'::jsonb) END)
 FROM wf_revision_private.read_special_state(p_board) s
 LEFT JOIN public.weekly_focus_entries t ON t.user_id=s.owner_id AND t.board_id=s.board_id AND t.item_key='__timeline'
 LEFT JOIN public.weekly_focus_entries b ON b.user_id=s.owner_id AND b.board_id=s.board_id AND b.item_key='__inbox'
$$;
REVOKE ALL ON FUNCTION wf_revision_private.read_special_details(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.read_special_details(text) TO wf_revision_writer;
CREATE FUNCTION public.wf_rev_read_special_details(p_board text)
RETURNS TABLE(owner_id uuid,board_id text,epoch uuid,revision bigint,payload jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT * FROM wf_revision_private.read_special_details(p_board)
$$;
REVOKE ALL ON FUNCTION public.wf_rev_read_special_details(text) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_read_special_details(text) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_read_special_details(text) TO authenticated;

-- Board definition operations are distinct from routine/place state
-- records. No name-based place retargeting or state deletion is admitted.
CREATE FUNCTION wf_revision_private.extra_string_ok(v jsonb,n int,empty_ok boolean)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_typeof(v)='string' AND length(v#>>'{}')<=n
   AND (empty_ok OR length(v#>>'{}')>0) AND v#>>'{}' !~ '[[:cntrl:]]|^[[:space:]]|[[:space:]]$',false)
$$;
CREATE FUNCTION wf_revision_private.extra_id_ok(v jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT wf_revision_private.extra_string_ok(v,256,false)
$$;
CREATE FUNCTION wf_revision_private.extra_uuid(v jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_typeof(v)='string' AND v#>>'{}' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',false)
$$;
CREATE FUNCTION wf_revision_private.extra_url_ok(v jsonb,local_ok boolean)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT wf_revision_private.extra_string_ok(v,2048,false) AND
   (wf_revision_private.safe_goal_url(v#>>'{}') OR
   (local_ok AND (v#>>'{}' ~ '^[A-Za-z]:' AND substr(v#>>'{}',3,1)=chr(92)
     OR left(v#>>'{}',2)=chr(92)||chr(92) AND length(v#>>'{}')>2)))
$$;
CREATE FUNCTION wf_revision_private.extra_days_ok(v jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 IF jsonb_typeof(v) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
 RETURN jsonb_array_length(v)<=7 AND
   NOT EXISTS(SELECT FROM jsonb_array_elements(v) x WHERE jsonb_typeof(x) IS DISTINCT FROM 'number' OR x#>>'{}' !~ '^[0-6]$')
   AND (SELECT count(DISTINCT x) FROM jsonb_array_elements(v) x)=jsonb_array_length(v);
END $$;
CREATE FUNCTION wf_revision_private.extra_coords_ok(v jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 IF v='null'::jsonb THEN RETURN true; END IF;
 IF jsonb_typeof(v) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
 IF jsonb_array_length(v)<>2 THEN RETURN false; END IF;
 IF jsonb_typeof(v->0) IS DISTINCT FROM 'number' OR jsonb_typeof(v->1) IS DISTINCT FROM 'number' THEN RETURN false; END IF;
 RETURN (v->>0)::numeric BETWEEN -90 AND 90 AND (v->>1)::numeric BETWEEN -180 AND 180;
END $$;
CREATE FUNCTION wf_revision_private.extra_ask_ok(v jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(v='null'::jsonb OR (jsonb_typeof(v)='object'
   AND jsonb_typeof(v->'d')='number' AND v->>'d' ~ '^[0-6]$'
   AND jsonb_typeof(v->'t')='string' AND v->>'t' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),false)
$$;
-- Old URLs/paths remain text, including old non-HTTP values. Only new
-- values must use the strict web/local-path grammar. Unknown extensions
-- are retained in storage and never sent by this projection.
CREATE FUNCTION wf_revision_private.extra_nested_ok(v jsonb,p_section text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 IF jsonb_typeof(v) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
 IF p_section='routines' THEN
   RETURN NOT EXISTS(SELECT FROM jsonb_array_elements(v) x WHERE jsonb_typeof(x) IS DISTINCT FROM 'object'
      OR NOT wf_revision_private.extra_string_ok(coalesce(x->'label','""'::jsonb),4096,true)
      OR NOT wf_revision_private.extra_string_ok(x->'url',4096,false));
 ELSIF p_section='places' THEN
   RETURN NOT EXISTS(SELECT FROM jsonb_array_elements(v) x WHERE jsonb_typeof(x) IS DISTINCT FROM 'object'
      OR NOT wf_revision_private.extra_id_ok(x->'id') OR NOT wf_revision_private.extra_string_ok(x->'t',4096,false))
      AND (SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(v) x)=jsonb_array_length(v);
 END IF;
 RETURN false;
END $$;
CREATE FUNCTION wf_revision_private.extra_rows(p_board jsonb,p_section text)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE result jsonb; x jsonb; coords jsonb;
BEGIN
 IF p_section NOT IN ('links','routines','places') OR jsonb_typeof(p_board->'meta') IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;
 result:=coalesce(p_board#>ARRAY['meta',p_section],'[]'::jsonb);
 IF jsonb_typeof(result) IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(result) a WHERE jsonb_typeof(a) IS DISTINCT FROM 'object'
     OR NOT wf_revision_private.extra_id_ok(a->'id'))
     OR (SELECT count(DISTINCT a->>'id') FROM jsonb_array_elements(result) a)<>jsonb_array_length(result) THEN RETURN NULL; END IF;
 FOR x IN SELECT a FROM jsonb_array_elements(result) a LOOP
   IF p_section='links' THEN
     IF NOT wf_revision_private.extra_string_ok(coalesce(x->'t','""'::jsonb),4096,true)
       OR NOT wf_revision_private.extra_string_ok(x->'url',4096,false) THEN RETURN NULL; END IF;
   ELSE
     IF NOT wf_revision_private.extra_string_ok(x->'name',4096,false) THEN RETURN NULL; END IF;
     IF p_section='routines' THEN
       IF NOT wf_revision_private.extra_days_ok(x->'days') OR coalesce(x->>'mode','personal') NOT IN ('personal','office')
          OR (x?'mode' AND jsonb_typeof(x->'mode') IS DISTINCT FROM 'string')
          OR NOT wf_revision_private.extra_string_ok(coalesce(x->'cat','""'::jsonb),4096,true)
          OR NOT wf_revision_private.extra_nested_ok(coalesce(x->'links','[]'::jsonb),'routines') THEN RETURN NULL; END IF;
     ELSE
       coords:=CASE WHEN coalesce(x->'lat','null'::jsonb)='null'::jsonb AND coalesce(x->'lng','null'::jsonb)='null'::jsonb
         THEN 'null'::jsonb ELSE jsonb_build_array(x->'lat',x->'lng') END;
       IF NOT wf_revision_private.extra_coords_ok(coords) OR NOT wf_revision_private.extra_ask_ok(coalesce(x->'ask','null'::jsonb))
          OR NOT wf_revision_private.extra_nested_ok(coalesce(x->'items','[]'::jsonb),'places') THEN RETURN NULL; END IF;
     END IF;
   END IF;
 END LOOP;
 RETURN result;
END $$;
CREATE FUNCTION wf_revision_private.extra_value_ok(p_section text,p_field text,v jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 IF p_section='links' THEN
   RETURN CASE p_field WHEN 't' THEN wf_revision_private.extra_string_ok(v,120,false)
      WHEN 'url' THEN wf_revision_private.extra_url_ok(v,true) ELSE false END;
 ELSIF p_section='routines' THEN
   RETURN CASE p_field WHEN 'name' THEN wf_revision_private.extra_string_ok(v,80,false)
      WHEN 'cat' THEN wf_revision_private.extra_string_ok(v,80,true)
      WHEN 'days' THEN wf_revision_private.extra_days_ok(v)
      WHEN 'mode' THEN coalesce(v IN ('"personal"'::jsonb,'"office"'::jsonb),false) ELSE false END;
 ELSIF p_section='places' THEN
   RETURN CASE p_field WHEN 'coords' THEN wf_revision_private.extra_coords_ok(v)
      WHEN 'ask' THEN wf_revision_private.extra_ask_ok(v) AND (v='null'::jsonb OR v-ARRAY['d','t']='{}'::jsonb)
      ELSE false END;
 END IF;
 RETURN false;
END $$;
CREATE FUNCTION wf_revision_private.extra_new_ok(p_section text,v jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 IF jsonb_typeof(v) IS DISTINCT FROM 'object' OR NOT wf_revision_private.extra_uuid(v->'id') THEN RETURN false; END IF;
 IF p_section='links' THEN
   RETURN v-ARRAY['id','t','url']='{}'::jsonb AND wf_revision_private.extra_value_ok(p_section,'t',v->'t')
     AND wf_revision_private.extra_value_ok(p_section,'url',v->'url');
 ELSIF p_section='routines' THEN
   RETURN v-ARRAY['id','name','cat','days','mode','links']='{}'::jsonb AND v->'links'='[]'::jsonb
     AND wf_revision_private.extra_value_ok(p_section,'name',v->'name') AND wf_revision_private.extra_value_ok(p_section,'cat',v->'cat')
     AND wf_revision_private.extra_value_ok(p_section,'days',v->'days') AND wf_revision_private.extra_value_ok(p_section,'mode',v->'mode');
 ELSIF p_section='places' THEN
   RETURN v-ARRAY['id','name','items']='{}'::jsonb AND v->'items'='[]'::jsonb
     AND wf_revision_private.extra_string_ok(v->'name',80,false);
 END IF;
 RETURN false;
END $$;
CREATE FUNCTION wf_revision_private.extra_intent_ok(c jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE k text:=c->>'kind'; s text:=c->>'section'; f text:=c->>'field'; v jsonb:=c->'value';
BEGIN
 IF jsonb_typeof(c) IS DISTINCT FROM 'object' OR s IS NULL OR s NOT IN ('links','routines','places')
     OR NOT wf_revision_private.extra_id_ok(c->'id') OR k IS NULL THEN RETURN false; END IF;
 IF k='create_board_extra' THEN
   RETURN c-ARRAY['kind','section','id','value']='{}'::jsonb AND v->'id'=c->'id' AND wf_revision_private.extra_new_ok(s,v);
 ELSIF k='edit_board_extra' THEN
   RETURN c-ARRAY['kind','section','id','field','value']='{}'::jsonb AND jsonb_typeof(c->'field')='string'
      AND wf_revision_private.extra_value_ok(s,f,v);
 ELSIF k='remove_board_link' THEN
   RETURN s='links' AND c-ARRAY['kind','section','id']='{}'::jsonb;
 ELSIF k IN ('append_routine_link','edit_routine_link','remove_routine_link') THEN
   IF s<>'routines' THEN RETURN false; END IF;
   IF k='append_routine_link' THEN
     IF c-ARRAY['kind','section','id','value']<>'{}'::jsonb THEN RETURN false; END IF;
   ELSE
     IF jsonb_typeof(c->'position') IS DISTINCT FROM 'number' OR c->>'position' !~ '^[0-9]{1,5}$' THEN RETURN false; END IF;
     IF k='remove_routine_link' THEN RETURN c-ARRAY['kind','section','id','position']='{}'::jsonb; END IF;
     IF c-ARRAY['kind','section','id','position','value']<>'{}'::jsonb THEN RETURN false; END IF;
   END IF;
   RETURN jsonb_typeof(v)='object' AND v-ARRAY['label','url']='{}'::jsonb
      AND wf_revision_private.extra_string_ok(v->'label',120,false) AND wf_revision_private.extra_url_ok(v->'url',false);
 ELSIF k IN ('append_place_item','edit_place_item') THEN
   RETURN s='places' AND c-ARRAY['kind','section','id','value']='{}'::jsonb
      AND jsonb_typeof(v)='object' AND v-ARRAY['id','t']='{}'::jsonb
      AND wf_revision_private.extra_id_ok(v->'id') AND (k='edit_place_item' OR wf_revision_private.extra_uuid(v->'id'))
      AND wf_revision_private.extra_string_ok(v->'t',4000,false);
 END IF;
 RETURN false;
END $$;
CREATE FUNCTION wf_revision_private.extra_apply(p_board jsonb,c jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE s text:=c->>'section'; k text:=c->>'kind'; id text:=c->>'id'; f text:=c->>'field'; v jsonb:=c->'value';
 a jsonb; pos int; x jsonb; next_row jsonb; nested jsonb; nested_pos int; nested_old jsonb;
BEGIN
 IF NOT coalesce(wf_revision_private.extra_intent_ok(c),false) THEN RETURN NULL; END IF;
 a:=wf_revision_private.extra_rows(p_board,s);
 IF a IS NULL THEN RETURN NULL; END IF;
 SELECT (ord-1)::int,q INTO pos,x FROM jsonb_array_elements(a) WITH ORDINALITY z(q,ord) WHERE q->>'id'=id;
 IF k='create_board_extra' THEN
   IF FOUND OR (s='places' AND EXISTS(SELECT FROM jsonb_array_elements(a) q WHERE lower(q->>'name')=lower(v->>'name')))
     THEN RETURN NULL; END IF;
   a:=a||jsonb_build_array(v);
 ELSE
   IF NOT FOUND THEN RETURN NULL; END IF;
   IF k='remove_board_link' THEN a:=a-pos;
   ELSE
     next_row:=x;
     IF k='edit_board_extra' THEN
       IF f='coords' THEN
         next_row:=CASE WHEN v='null'::jsonb THEN x-ARRAY['lat','lng']
          ELSE x||jsonb_build_object('lat',v->0,'lng',v->1) END;
       ELSIF f='ask' THEN
         IF v='null'::jsonb THEN
           IF jsonb_typeof(x->'ask')='object' AND (x->'ask')-ARRAY['d','t']<>'{}'::jsonb THEN RETURN NULL; END IF;
           next_row:=x-'ask';
         ELSE
           next_row:=jsonb_set(x,'{ask}',(CASE WHEN jsonb_typeof(x->'ask')='object' THEN x->'ask' ELSE '{}'::jsonb END)||v,true);
         END IF;
       ELSE next_row:=jsonb_set(x,ARRAY[f],v,true); END IF;
     ELSIF k IN ('append_routine_link','edit_routine_link','remove_routine_link') THEN
       nested:=coalesce(x->'links','[]'::jsonb);
       IF k='append_routine_link' THEN nested:=nested||jsonb_build_array(v);
       ELSE
         nested_pos:=(c->>'position')::int;
         IF nested_pos>=jsonb_array_length(nested) THEN RETURN NULL; END IF;
         IF k='remove_routine_link' THEN nested:=nested-nested_pos;
         ELSE nested:=jsonb_set(nested,ARRAY[nested_pos::text],(nested->nested_pos)||v,false); END IF;
       END IF;
       next_row:=jsonb_set(x,'{links}',nested,true);
     ELSE
       nested:=coalesce(x->'items','[]'::jsonb);
       SELECT (ord-1)::int,q INTO nested_pos,nested_old FROM jsonb_array_elements(nested) WITH ORDINALITY z(q,ord) WHERE q->>'id'=v->>'id';
       IF k='append_place_item' THEN
         IF FOUND THEN RETURN NULL; END IF;
         nested:=nested||jsonb_build_array(v);
       ELSE
         IF NOT FOUND THEN RETURN NULL; END IF;
         nested:=jsonb_set(nested,ARRAY[nested_pos::text,'t'],v->'t',false);
       END IF;
       next_row:=jsonb_set(x,'{items}',nested,true);
     END IF;
     IF next_row=x THEN RETURN NULL; END IF;
     a:=jsonb_set(a,ARRAY[pos::text],next_row,false);
   END IF;
 END IF;
 RETURN jsonb_set(p_board,ARRAY['meta',s],a,true);
END $$;
-- Reconstruct one exact typed transition from the row diff. The trigger
-- does not accept wholesale replacements, sibling edits or state changes.
CREATE FUNCTION wf_revision_private.extra_change_ok(p_old jsonb,p_new jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE s text; a jsonb; z jsonb; n int; m int; pos int; cnt int; x jsonb; y jsonb; c jsonb; f text; v jsonb;
 old_nested jsonb; new_nested jsonb; j int; old_n int; new_n int; candidate jsonb;
BEGIN
 FOREACH s IN ARRAY ARRAY['links','routines','places'] LOOP
   IF p_old#-ARRAY['meta',s] IS DISTINCT FROM p_new#-ARRAY['meta',s] THEN CONTINUE; END IF;
   a:=wf_revision_private.extra_rows(p_old,s);z:=wf_revision_private.extra_rows(p_new,s);
   IF a IS NULL OR z IS NULL OR a=z THEN CONTINUE; END IF;
   n:=jsonb_array_length(a);m:=jsonb_array_length(z);
   IF m=n+1 THEN
     y:=z->n;c:=jsonb_build_object('kind','create_board_extra','section',s,'id',y->'id','value',y);
     IF wf_revision_private.extra_apply(p_old,c)=p_new THEN RETURN true; END IF;
   ELSIF m=n-1 AND s='links' THEN
     FOR pos IN 0..n-1 LOOP
       c:=jsonb_build_object('kind','remove_board_link','section',s,'id',(a->pos)->'id');
       IF wf_revision_private.extra_apply(p_old,c)=p_new THEN RETURN true; END IF;
     END LOOP;
   ELSIF m=n THEN
     SELECT count(*),min((l.ord-1)::int) INTO cnt,pos
      FROM jsonb_array_elements(a) WITH ORDINALITY l(q,ord) JOIN jsonb_array_elements(z) WITH ORDINALITY r(q,ord) USING(ord)
      WHERE l.q IS DISTINCT FROM r.q;
     IF cnt<>1 THEN CONTINUE; END IF;
     x:=a->pos;y:=z->pos;
     IF x->'id' IS DISTINCT FROM y->'id' THEN CONTINUE; END IF;
     c:=jsonb_build_object('section',s,'id',x->'id');
     FOREACH f IN ARRAY CASE s WHEN 'links' THEN ARRAY['t','url'] WHEN 'routines' THEN ARRAY['name','cat','days','mode'] ELSE ARRAY['coords','ask'] END LOOP
       v:=CASE WHEN f='coords' THEN CASE WHEN NOT(y?'lat' OR y?'lng') THEN 'null'::jsonb ELSE jsonb_build_array(y->'lat',y->'lng') END
          WHEN f='ask' THEN CASE WHEN NOT(y?'ask') THEN 'null'::jsonb ELSE jsonb_build_object('d',y#>'{ask,d}','t',y#>'{ask,t}') END ELSE y->f END;
       candidate:=wf_revision_private.extra_apply(p_old,c||jsonb_build_object('kind','edit_board_extra','field',f,'value',v));
       IF candidate=p_new THEN RETURN true; END IF;
     END LOOP;
     IF s='links' THEN CONTINUE; END IF;
     f:=CASE s WHEN 'routines' THEN 'links' ELSE 'items' END;
     old_nested:=coalesce(x->f,'[]'::jsonb);new_nested:=coalesce(y->f,'[]'::jsonb);
     old_n:=jsonb_array_length(old_nested);new_n:=jsonb_array_length(new_nested);
     IF s='routines' THEN
       IF new_n=old_n+1 THEN
         v:=new_nested->old_n;
         candidate:=wf_revision_private.extra_apply(p_old,c||jsonb_build_object('kind','append_routine_link','value',v));
         IF candidate=p_new THEN RETURN true; END IF;
       ELSIF new_n=old_n-1 THEN
         FOR j IN 0..old_n-1 LOOP
           candidate:=wf_revision_private.extra_apply(p_old,c||jsonb_build_object('kind','remove_routine_link','position',j));
           IF candidate=p_new THEN RETURN true; END IF;
         END LOOP;
       ELSIF new_n=old_n THEN
         FOR j IN 0..old_n-1 LOOP
           IF old_nested->j IS NOT DISTINCT FROM new_nested->j THEN CONTINUE; END IF;
           v:=jsonb_build_object('label',new_nested->j->'label','url',new_nested->j->'url');
           candidate:=wf_revision_private.extra_apply(p_old,c||jsonb_build_object('kind','edit_routine_link','position',j,'value',v));
           IF candidate=p_new THEN RETURN true; END IF;
         END LOOP;
       END IF;
     ELSE
       IF new_n=old_n+1 THEN
         candidate:=wf_revision_private.extra_apply(p_old,c||jsonb_build_object('kind','append_place_item','value',new_nested->old_n));
         IF candidate=p_new THEN RETURN true; END IF;
       ELSIF new_n=old_n THEN
         FOR j IN 0..old_n-1 LOOP
           IF old_nested->j IS NOT DISTINCT FROM new_nested->j THEN CONTINUE; END IF;
           v:=jsonb_build_object('id',new_nested->j->'id','t',new_nested->j->'t');
           candidate:=wf_revision_private.extra_apply(p_old,c||jsonb_build_object('kind','edit_place_item','value',v));
           IF candidate=p_new THEN RETURN true; END IF;
         END LOOP;
       END IF;
     END IF;
   END IF;
 END LOOP;
 RETURN false;
END $$;
CREATE FUNCTION wf_revision_private.extra_projection(p_board jsonb,s text)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE a jsonb:=wf_revision_private.extra_rows(p_board,s); result jsonb;
BEGIN
 IF a IS NULL THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(CASE s
   WHEN 'links' THEN jsonb_build_object('id',x->'id','t',coalesce(x->'t','""'::jsonb),'url',x->'url')
   WHEN 'routines' THEN jsonb_build_object('id',x->'id','name',x->'name','days',x->'days',
     'cat',coalesce(x->'cat','""'::jsonb),'mode',coalesce(x->'mode','"personal"'::jsonb),
     'links',(SELECT coalesce(jsonb_agg(jsonb_build_object('label',coalesce(l->'label','""'::jsonb),'url',l->'url') ORDER BY p),'[]'::jsonb)
       FROM jsonb_array_elements(coalesce(x->'links','[]'::jsonb)) WITH ORDINALITY q(l,p)))
   ELSE jsonb_build_object('id',x->'id','name',x->'name',
     'coords',CASE WHEN coalesce(x->'lat','null'::jsonb)='null'::jsonb THEN 'null'::jsonb ELSE jsonb_build_array(x->'lat',x->'lng') END,
     'ask',CASE WHEN jsonb_typeof(x->'ask')='object' THEN jsonb_build_object('d',x#>'{ask,d}','t',x#>'{ask,t}') ELSE 'null'::jsonb END,
     'items',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',l->'id','t',l->'t') ORDER BY p),'[]'::jsonb)
       FROM jsonb_array_elements(coalesce(x->'items','[]'::jsonb)) WITH ORDINALITY q(l,p)))
   END ORDER BY ord),'[]'::jsonb) INTO result FROM jsonb_array_elements(a) WITH ORDINALITY q(x,ord);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.extra_string_ok(jsonb,int,boolean),wf_revision_private.extra_id_ok(jsonb),
 wf_revision_private.extra_uuid(jsonb),wf_revision_private.extra_url_ok(jsonb,boolean),wf_revision_private.extra_days_ok(jsonb),
 wf_revision_private.extra_coords_ok(jsonb),wf_revision_private.extra_ask_ok(jsonb),wf_revision_private.extra_nested_ok(jsonb,text),
 wf_revision_private.extra_rows(jsonb,text),wf_revision_private.extra_value_ok(text,text,jsonb),wf_revision_private.extra_new_ok(text,jsonb),
 wf_revision_private.extra_intent_ok(jsonb),wf_revision_private.extra_apply(jsonb,jsonb),wf_revision_private.extra_change_ok(jsonb,jsonb),
 wf_revision_private.extra_projection(jsonb,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.extra_string_ok(jsonb,int,boolean),wf_revision_private.extra_id_ok(jsonb),
 wf_revision_private.extra_uuid(jsonb),wf_revision_private.extra_url_ok(jsonb,boolean),wf_revision_private.extra_days_ok(jsonb),
 wf_revision_private.extra_coords_ok(jsonb),wf_revision_private.extra_ask_ok(jsonb),wf_revision_private.extra_nested_ok(jsonb,text),
 wf_revision_private.extra_rows(jsonb,text),wf_revision_private.extra_value_ok(text,text,jsonb),wf_revision_private.extra_new_ok(text,jsonb),
 wf_revision_private.extra_intent_ok(jsonb),wf_revision_private.extra_apply(jsonb,jsonb),wf_revision_private.extra_change_ok(jsonb,jsonb),
 wf_revision_private.extra_projection(jsonb,text) TO wf_revision_writer;
CREATE FUNCTION public.wf_rev_read_board_extras(p_board text)
RETURNS TABLE(owner_id uuid,board_id text,epoch uuid,revision bigint,payload jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT s.owner_id,s.board_id,s.epoch,i.revision,jsonb_build_object(
   'links',wf_revision_private.extra_projection(b.payload,'links'),
   'routines',wf_revision_private.extra_projection(b.payload,'routines'),
   'places',wf_revision_private.extra_projection(b.payload,'places'))
 FROM wf_revision_private.read_scope(p_board) s
 JOIN wf_revision_private.inventory i ON (i.user_id,i.board_id)=(s.owner_id,s.board_id)
 LEFT JOIN public.weekly_focus_entries b ON b.user_id=s.owner_id AND b.board_id=s.board_id AND b.item_key='__board' AND NOT b.removed
 WHERE s.mode='mixed'
$$;
REVOKE ALL ON FUNCTION public.wf_rev_read_board_extras(text) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_read_board_extras(text) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_read_board_extras(text) TO authenticated;

-- Wishlist ownership. meta.wish keeps the original item format. Only what the
-- original app keeps on this board is writable. Anything it forwards to Cost
-- (request replies, purchase publication/withdrawal, Cost shop plans) is held:
--   wf     no Cost link, or a withdrawn/unsent WF purchase request
--   cost   requested by Cost (ak.dir 'in'): shop, needed-by and notes only
--   sent   WF purchase request published to Cost: done, details and removal
--   review malformed item or link; nothing is writable
-- meta.wishFlow, purchase-board rows and app:cost-requests are untouched.
CREATE FUNCTION wf_revision_private.wish_text_ok(v jsonb,n int,empty_ok boolean)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_typeof(v)='string' AND length(v#>>'{}')<=n AND (empty_ok OR length(v#>>'{}')>0)
   AND translate(v#>>'{}',E'\n\r\t','') !~ '[[:cntrl:]]' AND v#>>'{}' !~ '^[[:space:]]|[[:space:]]$',false)
$$;
CREATE FUNCTION wf_revision_private.wish_need_ok(v jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 IF v='""'::jsonb THEN RETURN true; END IF;
 IF jsonb_typeof(v) IS DISTINCT FROM 'string' OR v#>>'{}' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RETURN false; END IF;
 RETURN to_char(to_date(v#>>'{}','YYYY-MM-DD'),'YYYY-MM-DD')=v#>>'{}';
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
CREATE FUNCTION wf_revision_private.wish_owner(x jsonb)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE a jsonb:=x->'ak';
BEGIN
 IF jsonb_typeof(x) IS DISTINCT FROM 'object' OR NOT wf_revision_private.extra_id_ok(x->'id')
    OR jsonb_typeof(x->'t') IS DISTINCT FROM 'string' OR length(x->>'t')>4096
    OR coalesce(jsonb_typeof(x->'shop'),'string') NOT IN ('string','null') OR length(coalesce(x->>'shop',''))>4096
    OR coalesce(jsonb_typeof(x->'done'),'boolean')<>'boolean'
    OR coalesce(jsonb_typeof(x->'doneAt'),'null') NOT IN ('number','null')
    OR coalesce(jsonb_typeof(x->'at'),'number')<>'number'
    OR coalesce(jsonb_typeof(x->'need'),'string')<>'string' OR coalesce(jsonb_typeof(x->'notes'),'string')<>'string' THEN
   RETURN 'review';
 END IF;
 IF a IS NULL THEN RETURN 'wf'; END IF;
 IF jsonb_typeof(a) IS DISTINCT FROM 'object' THEN RETURN 'review'; END IF;
 IF a->'dir'='"in"'::jsonb THEN RETURN 'cost'; END IF;
 IF a->'dir'='"out"'::jsonb AND coalesce(jsonb_typeof(a->'on'),'boolean')='boolean'
    AND coalesce(jsonb_typeof(a->'pub'),'boolean')='boolean' THEN
   RETURN CASE WHEN coalesce((a->>'on')::boolean,false) OR coalesce((a->>'pub')::boolean,false) THEN 'sent' ELSE 'wf' END;
 END IF;
 RETURN 'review';
END $$;
CREATE FUNCTION wf_revision_private.wish_rows(p_board jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 IF jsonb_typeof(p_board->'meta') IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;
 result:=coalesce(p_board#>'{meta,wish}','[]'::jsonb);
 IF jsonb_typeof(result) IS DISTINCT FROM 'array'
    OR EXISTS(SELECT FROM jsonb_array_elements(result) a WHERE jsonb_typeof(a) IS DISTINCT FROM 'object'
      OR NOT wf_revision_private.extra_id_ok(a->'id'))
    OR (SELECT count(DISTINCT a->>'id') FROM jsonb_array_elements(result) a)<>jsonb_array_length(result) THEN RETURN NULL; END IF;
 RETURN result;
END $$;
CREATE FUNCTION wf_revision_private.wish_intent_ok(c jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE k text:=c->>'kind';
BEGIN
 IF jsonb_typeof(c) IS DISTINCT FROM 'object' OR NOT wf_revision_private.extra_id_ok(c->'id') OR k IS NULL THEN RETURN false; END IF;
 RETURN CASE k
   WHEN 'create_wish' THEN c-ARRAY['kind','id','t','shop']='{}'::jsonb AND wf_revision_private.extra_uuid(c->'id')
     AND wf_revision_private.extra_string_ok(c->'t',500,false) AND wf_revision_private.extra_string_ok(c->'shop',80,true)
   WHEN 'set_wish_shop' THEN c-ARRAY['kind','id','shop']='{}'::jsonb AND wf_revision_private.extra_string_ok(c->'shop',80,true)
   WHEN 'edit_wish_detail' THEN c-ARRAY['kind','id','need','notes']='{}'::jsonb AND wf_revision_private.wish_need_ok(c->'need')
     AND wf_revision_private.wish_text_ok(c->'notes',4000,true)
   WHEN 'set_wish_done' THEN c-ARRAY['kind','id','on']='{}'::jsonb AND jsonb_typeof(c->'on')='boolean'
   WHEN 'remove_wish' THEN c-ARRAY['kind','id']='{}'::jsonb
   ELSE false END;
END $$;
-- p_clock is the statement's own millisecond clock; the fence recomputes it.
CREATE FUNCTION wf_revision_private.wish_apply(p_board jsonb,c jsonb,p_clock bigint)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE k text:=c->>'kind'; a jsonb; pos int; x jsonb; y jsonb; who text;
BEGIN
 IF NOT coalesce(wf_revision_private.wish_intent_ok(c),false) OR p_clock IS NULL
    OR p_clock NOT BETWEEN 1 AND 9007199254740991 THEN RETURN NULL; END IF;
 a:=wf_revision_private.wish_rows(p_board);
 IF a IS NULL THEN RETURN NULL; END IF;
 SELECT (ord-1)::int,q INTO pos,x FROM jsonb_array_elements(a) WITH ORDINALITY z(q,ord) WHERE q->>'id'=c->>'id';
 IF k='create_wish' THEN
   IF FOUND THEN RETURN NULL; END IF;
   a:=a||jsonb_build_array(jsonb_build_object('id',c->'id','shop',c->'shop','t',c->'t','at',p_clock,'done',false));
 ELSE
   IF NOT FOUND THEN RETURN NULL; END IF;
   who:=wf_revision_private.wish_owner(x);
   IF k='set_wish_shop' THEN
     IF who NOT IN ('wf','cost') OR coalesce(x->>'shop','')=c->>'shop' THEN RETURN NULL; END IF;
     y:=jsonb_set(x,'{shop}',c->'shop',true);
   ELSIF k='edit_wish_detail' THEN
     IF who NOT IN ('wf','cost','sent') THEN RETURN NULL; END IF;
     y:=x||jsonb_build_object('need',c->'need','notes',c->'notes');
     IF coalesce(x->>'need','')=c->>'need' AND coalesce(x->>'notes','')=c->>'notes' THEN RETURN NULL; END IF;
   ELSIF k='set_wish_done' THEN
     IF who NOT IN ('wf','sent') OR coalesce((x->>'done')::boolean,false)=(c->>'on')::boolean THEN RETURN NULL; END IF;
     y:=x||jsonb_build_object('done',c->'on','doneAt',CASE WHEN (c->>'on')::boolean THEN to_jsonb(p_clock) ELSE 'null'::jsonb END);
   ELSE
     IF who NOT IN ('wf','sent') THEN RETURN NULL; END IF;
     RETURN jsonb_set(p_board,'{meta,wish}',a-pos,true);
   END IF;
   a:=jsonb_set(a,ARRAY[pos::text],y,false);
 END IF;
 RETURN jsonb_set(p_board,'{meta,wish}',a,true);
END $$;
-- Reconstruct exactly one typed transition from the row diff, at this
-- statement's clock. No sibling, wishFlow or other metadata change passes.
CREATE FUNCTION wf_revision_private.wish_change_ok(p_old jsonb,p_new jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE a jsonb; z jsonb; n int; m int; pos int; cnt int; x jsonb; y jsonb; c jsonb;
 clock bigint:=floor(extract(epoch FROM statement_timestamp())*1000)::bigint;
BEGIN
 IF p_old#-'{meta,wish}' IS DISTINCT FROM p_new#-'{meta,wish}' THEN RETURN false; END IF;
 a:=wf_revision_private.wish_rows(p_old);z:=wf_revision_private.wish_rows(p_new);
 IF a IS NULL OR z IS NULL OR a=z THEN RETURN false; END IF;
 n:=jsonb_array_length(a);m:=jsonb_array_length(z);
 IF m=n+1 THEN
   y:=z->n;
   RETURN coalesce(wf_revision_private.wish_apply(p_old,jsonb_build_object('kind','create_wish','id',y->'id','t',y->'t','shop',y->'shop'),clock)=p_new,false);
 ELSIF m=n-1 THEN
   FOR pos IN 0..n-1 LOOP
     IF wf_revision_private.wish_apply(p_old,jsonb_build_object('kind','remove_wish','id',(a->pos)->'id'),clock)=p_new THEN RETURN true; END IF;
   END LOOP;
 ELSIF m=n THEN
   SELECT count(*),min((l.ord-1)::int) INTO cnt,pos
    FROM jsonb_array_elements(a) WITH ORDINALITY l(q,ord) JOIN jsonb_array_elements(z) WITH ORDINALITY r(q,ord) USING(ord)
    WHERE l.q IS DISTINCT FROM r.q;
   IF cnt<>1 THEN RETURN false; END IF;
   x:=a->pos;y:=z->pos;
   IF x->'id' IS DISTINCT FROM y->'id' THEN RETURN false; END IF;
   FOREACH c IN ARRAY ARRAY[
     jsonb_build_object('kind','set_wish_shop','id',y->'id','shop',y->'shop'),
     jsonb_build_object('kind','edit_wish_detail','id',y->'id','need',y->'need','notes',y->'notes'),
     jsonb_build_object('kind','set_wish_done','id',y->'id','on',y->'done')] LOOP
     IF wf_revision_private.wish_apply(p_old,c,clock)=p_new THEN RETURN true; END IF;
   END LOOP;
 END IF;
 RETURN false;
END $$;
CREATE FUNCTION wf_revision_private.wish_projection(p_board jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE a jsonb:=wf_revision_private.wish_rows(p_board); result jsonb;
BEGIN
 IF a IS NULL THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(CASE WHEN wf_revision_private.wish_owner(x)='review'
     THEN jsonb_build_object('id',x->'id','owner','review')
     ELSE jsonb_build_object('id',x->'id','owner',wf_revision_private.wish_owner(x),'t',x->'t',
       'shop',coalesce(x->>'shop',''),'done',coalesce((x->>'done')::boolean,false),
       'need',coalesce(x->'need','""'::jsonb),'notes',coalesce(x->'notes','""'::jsonb)) END ORDER BY ord),'[]'::jsonb)
   INTO result FROM jsonb_array_elements(a) WITH ORDINALITY q(x,ord);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.wish_text_ok(jsonb,int,boolean),wf_revision_private.wish_need_ok(jsonb),
 wf_revision_private.wish_owner(jsonb),wf_revision_private.wish_rows(jsonb),wf_revision_private.wish_intent_ok(jsonb),
 wf_revision_private.wish_apply(jsonb,jsonb,bigint),wf_revision_private.wish_change_ok(jsonb,jsonb),
 wf_revision_private.wish_projection(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.wish_text_ok(jsonb,int,boolean),wf_revision_private.wish_need_ok(jsonb),
 wf_revision_private.wish_owner(jsonb),wf_revision_private.wish_rows(jsonb),wf_revision_private.wish_intent_ok(jsonb),
 wf_revision_private.wish_apply(jsonb,jsonb,bigint),wf_revision_private.wish_change_ok(jsonb,jsonb),
 wf_revision_private.wish_projection(jsonb) TO wf_revision_writer;
CREATE FUNCTION public.wf_rev_read_wishlist(p_board text)
RETURNS TABLE(owner_id uuid,board_id text,epoch uuid,revision bigint,payload jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT s.owner_id,s.board_id,s.epoch,i.revision,jsonb_build_object('items',wf_revision_private.wish_projection(b.payload))
 FROM wf_revision_private.read_scope(p_board) s
 JOIN wf_revision_private.inventory i ON (i.user_id,i.board_id)=(s.owner_id,s.board_id)
 LEFT JOIN public.weekly_focus_entries b ON b.user_id=s.owner_id AND b.board_id=s.board_id AND b.item_key='__board' AND NOT b.removed
 WHERE s.mode='mixed'
$$;
REVOKE ALL ON FUNCTION public.wf_rev_read_wishlist(text) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_read_wishlist(text) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_read_wishlist(text) TO authenticated;

-- Routine and place state is separate from definitions. Require exact
-- reviewed board AND row revisions and today's server-local date. The
-- caller cannot replace whole state, alter streaks, or submit backdating.
CREATE FUNCTION wf_revision_private.activity_intent_ok(c jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE k text:=c->>'kind';
BEGIN
 IF jsonb_typeof(c) IS DISTINCT FROM 'object' OR k IS NULL
    OR k NOT IN ('set_routine_done','set_place_check','set_place_plan','reset_place_checks','answer_place_checkin')
    OR NOT wf_revision_private.extra_id_ok(c->'id')
    OR jsonb_typeof(c->'day') IS DISTINCT FROM 'string' OR c->>'day'=''
    OR NOT wf_revision_private.valid_inbox_day(c->>'day')
    OR jsonb_typeof(c->'base') IS DISTINCT FROM 'number' OR c->>'base' !~ '^[0-9]{1,16}$' THEN RETURN false; END IF;
 IF (c->>'base')::numeric NOT BETWEEN 0 AND 9007199254740990 THEN RETURN false; END IF;
 IF k='reset_place_checks' THEN RETURN c-ARRAY['kind','id','day','base']='{}'::jsonb; END IF;
 IF jsonb_typeof(c->'on') IS DISTINCT FROM 'boolean' THEN RETURN false; END IF;
 IF k='set_place_check' THEN
   RETURN c-ARRAY['kind','id','day','base','on','item']='{}'::jsonb AND wf_revision_private.extra_id_ok(c->'item');
 END IF;
 RETURN c-ARRAY['kind','id','day','base','on']='{}'::jsonb;
END $$;
CREATE FUNCTION wf_revision_private.activity_definition(p_board jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE s text; defs jsonb; d jsonb;
BEGIN
 IF p_key IS NULL OR p_key !~ '^(routine|place):.+$' THEN RETURN NULL; END IF;
 s:=CASE WHEN left(p_key,8)='routine:' THEN 'routines' ELSE 'places' END;
 defs:=wf_revision_private.extra_rows(p_board,s);
 IF defs IS NULL THEN RETURN NULL; END IF;
 SELECT x INTO d FROM jsonb_array_elements(defs) x WHERE x->>'id'=substr(p_key,strpos(p_key,':')+1);
 RETURN d;
END $$;
CREATE FUNCTION wf_revision_private.activity_date_ok(v jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT v IS NULL OR v='null'::jsonb OR coalesce(jsonb_typeof(v)='string' AND v#>>'{}'<>''
   AND wf_revision_private.valid_inbox_day(v#>>'{}'),false)
$$;
CREATE FUNCTION wf_revision_private.activity_streak_ok(v jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT v IS NULL OR coalesce(jsonb_typeof(v)='number' AND v#>>'{}' ~ '^[0-9]{1,16}$'
   AND v<='9007199254740990'::jsonb,false)
$$;
CREATE FUNCTION wf_revision_private.activity_state_ok(p_key text,p_old jsonb,p_day text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE hist jsonb; prev jsonb; checks jsonb;
BEGIN
 IF jsonb_typeof(p_old) IS DISTINCT FROM 'object' OR NOT wf_revision_private.valid_inbox_day(p_day)
   OR p_day='' OR p_key IS NULL THEN RETURN false; END IF;
 IF left(p_key,8)='routine:' THEN
   hist:=coalesce(p_old->'hist','[]'::jsonb);
   prev:=p_old->'prev';
   IF jsonb_typeof(hist) IS DISTINCT FROM 'array' OR NOT wf_revision_private.activity_streak_ok(p_old->'streak')
      OR NOT wf_revision_private.activity_date_ok(p_old->'doneDate') OR coalesce(p_old->>'doneDate','')>p_day THEN RETURN false; END IF;
   IF EXISTS(SELECT FROM jsonb_array_elements(hist) x WHERE jsonb_typeof(x) IS DISTINCT FROM 'string'
      OR NOT wf_revision_private.activity_date_ok(x) OR x#>>'{}'>p_day)
      OR (SELECT count(DISTINCT x) FROM jsonb_array_elements(hist) x)<>jsonb_array_length(hist) THEN RETURN false; END IF;
   IF prev IS NOT NULL AND prev<>'null'::jsonb THEN
     IF jsonb_typeof(prev) IS DISTINCT FROM 'object' OR prev-ARRAY['doneDate','streak']<>'{}'::jsonb
       OR NOT (prev?'doneDate' AND prev?'streak')
       OR NOT wf_revision_private.activity_date_ok(prev->'doneDate')
       OR NOT wf_revision_private.activity_streak_ok(prev->'streak')
       OR coalesce(prev->>'doneDate','')>=p_day THEN RETURN false; END IF;
   END IF;
   RETURN true;
 ELSIF left(p_key,6)='place:' THEN
   checks:=coalesce(p_old->'done','{}'::jsonb);
   IF checks='null'::jsonb THEN checks:='{}'::jsonb; END IF;
   IF jsonb_typeof(checks) IS DISTINCT FROM 'object' OR NOT wf_revision_private.activity_date_ok(p_old->'plan')
      OR NOT wf_revision_private.activity_date_ok(p_old->'askedDate') THEN RETURN false; END IF;
   RETURN NOT EXISTS(SELECT FROM jsonb_each(checks) x WHERE jsonb_typeof(x.value) IS DISTINCT FROM 'boolean');
 END IF;
 RETURN false;
END $$;
CREATE FUNCTION wf_revision_private.activity_previous_day(p_days jsonb,p_day date)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT to_char(p_day-i,'YYYY-MM-DD') FROM generate_series(1,7) i
 WHERE p_days @> jsonb_build_array(extract(dow FROM p_day-i)::int) ORDER BY i LIMIT 1
$$;
CREATE FUNCTION wf_revision_private.activity_apply(p_key text,p_def jsonb,p_old jsonb,c jsonb,p_now timestamp)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE day text:=to_char(p_now,'YYYY-MM-DD'); k text:=c->>'kind'; on_value boolean; hist jsonb; prev jsonb;
 streak bigint; last_day text; checks jsonb; item_id text:=c->>'item'; after_checks jsonb;
BEGIN
 IF NOT coalesce(wf_revision_private.activity_intent_ok(c),false)
    OR p_now IS NULL OR c->>'day' IS DISTINCT FROM day
    OR p_def IS NULL OR p_def->'id' IS DISTINCT FROM c->'id'
    OR p_key IS DISTINCT FROM ((CASE WHEN k='set_routine_done' THEN 'routine:' ELSE 'place:' END)||(c->>'id'))
    OR NOT wf_revision_private.activity_state_ok(p_key,p_old,day) THEN RETURN NULL; END IF;
 on_value:=(c->>'on')::boolean;
 IF k='set_routine_done' THEN
   IF NOT wf_revision_private.extra_days_ok(p_def->'days') THEN RETURN NULL; END IF;
   hist:=coalesce(p_old->'hist','[]'::jsonb);
   last_day:=p_old->>'doneDate';
   streak:=coalesce((p_old->>'streak')::bigint,0);
   IF on_value THEN
     IF last_day=day OR hist ? day THEN RETURN NULL; END IF;
     -- Existing history is append-only for completion. Do not repeat the
     -- legacy 120-day truncation; preserve even older retained dates.
     IF last_day=wf_revision_private.activity_previous_day(p_def->'days',p_now::date)
       THEN streak:=streak+1; ELSE streak:=1; END IF;
     IF streak>9007199254740990 THEN RETURN NULL; END IF;
     RETURN p_old||jsonb_build_object('prev',jsonb_build_object('doneDate',p_old->'doneDate','streak',coalesce(p_old->'streak','0'::jsonb)),
       'doneDate',day,'streak',streak,'hist',hist||jsonb_build_array(day));
   ELSE
     prev:=p_old->'prev';
     IF last_day IS DISTINCT FROM day OR NOT (hist ? day) OR jsonb_typeof(prev) IS DISTINCT FROM 'object'
        THEN RETURN NULL; END IF;
     -- Only today's confirmed mark is removed; exact previous streak
     -- and date are restored. Unknown previous-state shapes were held.
     RETURN p_old||jsonb_build_object('prev',NULL,'doneDate',prev->'doneDate','streak',prev->'streak','hist',hist-day);
   END IF;
 END IF;
 checks:=coalesce(p_old->'done','{}'::jsonb);
 IF checks='null'::jsonb THEN checks:='{}'::jsonb; END IF;
 IF k='set_place_check' THEN
   IF NOT EXISTS(SELECT FROM jsonb_array_elements(coalesce(p_def->'items','[]'::jsonb)) x WHERE x->>'id'=item_id)
     OR coalesce(checks->item_id,'false'::jsonb)=c->'on' THEN RETURN NULL; END IF;
   RETURN jsonb_set(p_old,'{done}',CASE WHEN on_value THEN checks||jsonb_build_object(item_id,true) ELSE checks-item_id END,true);
 ELSIF k='reset_place_checks' THEN
   -- Clear only currently defined true marks. Stale/retired checklist
   -- keys and false flags are retained, not silently erased.
   SELECT coalesce(jsonb_object_agg(x.key,x.value),'{}'::jsonb) INTO after_checks
   FROM jsonb_each(checks) x WHERE x.value<>'true'::jsonb OR NOT EXISTS(
     SELECT FROM jsonb_array_elements(coalesce(p_def->'items','[]'::jsonb)) i WHERE i->>'id'=x.key);
   IF after_checks=checks THEN RETURN NULL; END IF;
   RETURN jsonb_set(p_old,'{done}',after_checks,true);
 ELSIF k='set_place_plan' THEN
   IF on_value THEN
     IF coalesce(p_old->>'plan','')>=day THEN RETURN NULL; END IF;
     RETURN p_old||jsonb_build_object('plan',day);
   ELSE
     IF p_old->>'plan' IS DISTINCT FROM day THEN RETURN NULL; END IF;
     RETURN p_old||jsonb_build_object('plan',NULL);
   END IF;
 ELSIF k='answer_place_checkin' THEN
   IF jsonb_typeof(p_def->'ask') IS DISTINCT FROM 'object'
      OR (p_def#>>'{ask,d}')::int<>extract(dow FROM p_now)::int
      OR to_char(p_now,'HH24:MI')<p_def#>>'{ask,t}'
      OR coalesce(p_old->>'askedDate','')>=day OR coalesce(p_old->>'plan','')=day THEN RETURN NULL; END IF;
   IF on_value AND coalesce(p_old->>'plan','')>day THEN RETURN NULL; END IF;
   RETURN p_old||jsonb_build_object('askedDate',day)||CASE WHEN on_value THEN jsonb_build_object('plan',day) ELSE '{}'::jsonb END;
 END IF;
 RETURN NULL;
END $$;
-- Independent trigger fence reconstructs one permitted command using
-- the same exact definition. No arbitrary state or clock values enter.
CREATE FUNCTION wf_revision_private.activity_change_ok(p_key text,p_def jsonb,p_old jsonb,p_new jsonb,p_base bigint,p_now timestamp)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE c jsonb; k text; v boolean; x jsonb; result jsonb;
BEGIN
 IF p_def IS NULL OR p_old IS NOT DISTINCT FROM p_new THEN RETURN false; END IF;
 c:=jsonb_build_object('id',p_def->'id','base',p_base,'day',to_char(p_now,'YYYY-MM-DD'));
 IF left(p_key,8)='routine:' THEN
   FOREACH v IN ARRAY ARRAY[true,false] LOOP
     result:=wf_revision_private.activity_apply(p_key,p_def,p_old,c||jsonb_build_object('kind','set_routine_done','on',v),p_now);
     IF result=p_new THEN RETURN true; END IF;
   END LOOP;
 ELSE
   FOREACH k IN ARRAY ARRAY['set_place_plan','answer_place_checkin'] LOOP
     FOREACH v IN ARRAY ARRAY[true,false] LOOP
       result:=wf_revision_private.activity_apply(p_key,p_def,p_old,c||jsonb_build_object('kind',k,'on',v),p_now);
       IF result=p_new THEN RETURN true; END IF;
     END LOOP;
   END LOOP;
   IF wf_revision_private.activity_apply(p_key,p_def,p_old,c||jsonb_build_object('kind','reset_place_checks'),p_now)=p_new THEN RETURN true; END IF;
   FOR x IN SELECT i FROM jsonb_array_elements(coalesce(p_def->'items','[]'::jsonb)) i LOOP
     IF p_old#>ARRAY['done',x->>'id'] IS NOT DISTINCT FROM p_new#>ARRAY['done',x->>'id'] THEN CONTINUE; END IF;
     result:=wf_revision_private.activity_apply(p_key,p_def,p_old,c||jsonb_build_object('kind','set_place_check',
       'item',x->'id','on',coalesce(p_new#>ARRAY['done',x->>'id'],'false'::jsonb)),p_now);
     IF result=p_new THEN RETURN true; END IF;
   END LOOP;
 END IF;
 RETURN false;
END $$;
CREATE FUNCTION wf_revision_private.activity_detail(p_key text,p_def jsonb,p_old jsonb,p_base bigint,p_now timestamp)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE day text:=to_char(p_now,'YYYY-MM-DD'); c jsonb; result jsonb; items jsonb; hist jsonb; streak bigint:=0;
BEGIN
 IF p_base<0 OR p_base>=9007199254740991 OR NOT wf_revision_private.activity_state_ok(p_key,p_old,day) THEN RETURN NULL; END IF;
 c:=jsonb_build_object('id',p_def->'id','base',p_base,'day',day);
 IF left(p_key,8)='routine:' THEN
   SELECT coalesce(jsonb_agg(x ORDER BY x#>>'{}'),'[]'::jsonb) INTO hist
     FROM jsonb_array_elements(coalesce(p_old->'hist','[]'::jsonb)) x WHERE x#>>'{}'>=to_char(p_now::date-13,'YYYY-MM-DD');
   IF p_old->>'doneDate'=day OR p_old->>'doneDate'=wf_revision_private.activity_previous_day(p_def->'days',p_now::date)
      THEN streak:=coalesce((p_old->>'streak')::bigint,0); END IF;
   RETURN jsonb_build_object('done',coalesce(p_old->>'doneDate'=day,false),'streak',streak,'recent',hist,
      'scheduled',p_def->'days' @> jsonb_build_array(extract(dow FROM p_now)::int),
      'canComplete',wf_revision_private.activity_apply(p_key,p_def,p_old,c||'{"kind":"set_routine_done","on":true}'::jsonb,p_now) IS NOT NULL,
      'canReopen',wf_revision_private.activity_apply(p_key,p_def,p_old,c||'{"kind":"set_routine_done","on":false}'::jsonb,p_now) IS NOT NULL);
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x->'id','text',x->'t','done',coalesce(p_old#>ARRAY['done',x->>'id'],'false'::jsonb))
   ORDER BY ord),'[]'::jsonb) INTO items FROM jsonb_array_elements(coalesce(p_def->'items','[]'::jsonb)) WITH ORDINALITY q(x,ord);
 RETURN jsonb_build_object('plan',p_old->'plan','askedDate',p_old->'askedDate','items',items,
   'canPlan',wf_revision_private.activity_apply(p_key,p_def,p_old,c||'{"kind":"set_place_plan","on":true}'::jsonb,p_now) IS NOT NULL,
   'canUnplan',wf_revision_private.activity_apply(p_key,p_def,p_old,c||'{"kind":"set_place_plan","on":false}'::jsonb,p_now) IS NOT NULL,
   'canReset',wf_revision_private.activity_apply(p_key,p_def,p_old,c||'{"kind":"reset_place_checks"}'::jsonb,p_now) IS NOT NULL,
   'canYes',wf_revision_private.activity_apply(p_key,p_def,p_old,c||'{"kind":"answer_place_checkin","on":true}'::jsonb,p_now) IS NOT NULL,
   'canNo',wf_revision_private.activity_apply(p_key,p_def,p_old,c||'{"kind":"answer_place_checkin","on":false}'::jsonb,p_now) IS NOT NULL);
END $$;
CREATE FUNCTION wf_revision_private.activity_projection(p_owner uuid,p_board text,p_meta jsonb,p_section text,p_now timestamp)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE defs jsonb:=wf_revision_private.extra_rows(p_meta,p_section); result jsonb;
 prefix text:=CASE WHEN p_section='routines' THEN 'routine:' ELSE 'place:' END;
BEGIN
 IF defs IS NULL THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',d->'id','name',d->'name','revision',coalesce(e.revision,0),
   'state',CASE WHEN e.removed THEN NULL ELSE wf_revision_private.activity_detail(prefix||(d->>'id'),d,coalesce(e.payload,'{}'::jsonb),coalesce(e.revision,0),p_now) END)
   ORDER BY ord),'[]'::jsonb) INTO result
 FROM jsonb_array_elements(defs) WITH ORDINALITY q(d,ord)
 LEFT JOIN public.weekly_focus_entries e ON e.user_id=p_owner AND e.board_id=p_board AND e.item_key=prefix||(d->>'id');
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.activity_intent_ok(jsonb),wf_revision_private.activity_definition(jsonb,text),
 wf_revision_private.activity_date_ok(jsonb),wf_revision_private.activity_streak_ok(jsonb),wf_revision_private.activity_state_ok(text,jsonb,text),
 wf_revision_private.activity_previous_day(jsonb,date),wf_revision_private.activity_apply(text,jsonb,jsonb,jsonb,timestamp),
 wf_revision_private.activity_change_ok(text,jsonb,jsonb,jsonb,bigint,timestamp),wf_revision_private.activity_detail(text,jsonb,jsonb,bigint,timestamp),
 wf_revision_private.activity_projection(uuid,text,jsonb,text,timestamp) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.activity_intent_ok(jsonb),wf_revision_private.activity_definition(jsonb,text),
 wf_revision_private.activity_date_ok(jsonb),wf_revision_private.activity_streak_ok(jsonb),wf_revision_private.activity_state_ok(text,jsonb,text),
 wf_revision_private.activity_previous_day(jsonb,date),wf_revision_private.activity_apply(text,jsonb,jsonb,jsonb,timestamp),
 wf_revision_private.activity_change_ok(text,jsonb,jsonb,jsonb,bigint,timestamp),wf_revision_private.activity_detail(text,jsonb,jsonb,bigint,timestamp),
 wf_revision_private.activity_projection(uuid,text,jsonb,text,timestamp) TO wf_revision_writer;
CREATE FUNCTION public.wf_rev_read_board_activity(p_board text)
RETURNS TABLE(owner_id uuid,board_id text,epoch uuid,revision bigint,payload jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT s.owner_id,s.board_id,s.epoch,i.revision,jsonb_build_object(
   'day',to_char(statement_timestamp() AT TIME ZONE 'Asia/Tokyo','YYYY-MM-DD'),
   'routines',wf_revision_private.activity_projection(s.owner_id,s.board_id,b.payload,'routines',statement_timestamp() AT TIME ZONE 'Asia/Tokyo'),
   'places',wf_revision_private.activity_projection(s.owner_id,s.board_id,b.payload,'places',statement_timestamp() AT TIME ZONE 'Asia/Tokyo'))
 FROM wf_revision_private.read_scope(p_board) s
 JOIN wf_revision_private.inventory i ON (i.user_id,i.board_id)=(s.owner_id,s.board_id)
 LEFT JOIN public.weekly_focus_entries b ON b.user_id=s.owner_id AND b.board_id=s.board_id AND b.item_key='__board' AND NOT b.removed
 WHERE s.mode='mixed'
$$;
REVOKE ALL ON FUNCTION public.wf_rev_read_board_activity(text) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_read_board_activity(text) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_read_board_activity(text) TO authenticated;

CREATE FUNCTION wf_revision_private.schedule_intent_ok(c jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE k text:=c->>'kind'; row_base numeric;
BEGIN
 IF jsonb_typeof(c) IS DISTINCT FROM 'object' OR k IS NULL
    OR k NOT IN ('create_schedule','set_schedule_done','remove_schedule')
    OR jsonb_typeof(c->'id') IS DISTINCT FROM 'string' OR NOT wf_revision_private.schedule_id_ok(c->>'id')
    OR jsonb_typeof(c->'day') IS DISTINCT FROM 'string' OR NOT wf_revision_private.schedule_day_ok(c->>'day')
    OR jsonb_typeof(c->'base') IS DISTINCT FROM 'number' OR c->>'base' !~ '^[0-9]{1,16}$' THEN RETURN false; END IF;
 row_base:=(c->>'base')::numeric;
 IF row_base NOT BETWEEN 0 AND 9007199254740990 OR (k<>'create_schedule' AND row_base=0) THEN RETURN false; END IF;
 IF k='set_schedule_done' THEN
   RETURN coalesce(c-ARRAY['kind','id','day','base','on']='{}'::jsonb AND jsonb_typeof(c->'on')='boolean',false);
 END IF;
 RETURN c-ARRAY['kind','id','day','base']='{}'::jsonb;
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.schedule_intent_ok(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.schedule_intent_ok(jsonb) TO wf_revision_writer;

-- Selected-day details are fetched explicitly and never extend durable
-- ancillary snapshots with existing Calendar payloads or private fields.
-- Sphere actions retain the original inventory order. Browser locale sorting
-- is an explicit pinned fallback vector, never guessed by SQL collation.
CREATE FUNCTION wf_revision_private.sphere_truthy(v jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(v NOT IN ('null'::jsonb,'false'::jsonb,'0'::jsonb,'""'::jsonb),false)
$$;
CREATE FUNCTION wf_revision_private.sphere_fields(v jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_object_agg(x.key,x.value),'{}'::jsonb)
 FROM jsonb_each(CASE WHEN jsonb_typeof(v)='object' THEN v ELSE '{}'::jsonb END) x
 WHERE x.key IN ('sph','nom','targetDone','rank')
$$;
CREATE FUNCTION wf_revision_private.sphere_state(v jsonb,r bigint,removed boolean)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE f text; rank_value jsonb:='null'; ord_value jsonb:='null'; pri_value jsonb;
BEGIN
 IF removed IS DISTINCT FROM false OR r NOT BETWEEN 1 AND 9007199254740991 OR jsonb_typeof(v) IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;
 FOREACH f IN ARRAY ARRAY['sph','nom','targetDone'] LOOP
   IF v ? f AND v->f<>'null'::jsonb AND jsonb_typeof(v->f)<>'boolean' THEN RETURN NULL; END IF;
 END LOOP;
 FOREACH f IN ARRAY ARRAY['rank','ord'] LOOP
   IF jsonb_typeof(v->f)='number' THEN
     IF abs((v->>f)::numeric)>9007199254740991 THEN RETURN NULL; END IF;
     -- The original browser compares IEEE-754 Numbers. Keep the effective
     -- value here while retaining the raw JSONB payload unless it changes.
     IF f='rank' THEN rank_value:=to_jsonb((v->>f)::double precision);
     ELSE ord_value:=to_jsonb((v->>f)::double precision); END IF;
   END IF;
 END LOOP;
 pri_value:=CASE v->>'pri' WHEN 'H' THEN '0'::jsonb WHEN 'M' THEN '1'::jsonb WHEN 'L' THEN '2'::jsonb
   ELSE CASE WHEN wf_revision_private.sphere_truthy(v->'pri') THEN 'null'::jsonb ELSE '3'::jsonb END END;
 RETURN jsonb_build_object('revision',r,'sph',coalesce(v->'sph'='true'::jsonb,false),
   'nom',coalesce(v->'nom'='true'::jsonb,false),'targetDone',coalesce(v->'targetDone'='true'::jsonb,false),
   'rank',rank_value,'ord',ord_value,'upd',wf_revision_private.sphere_truthy(v->'upd'),'pri',pri_value);
EXCEPTION WHEN numeric_value_out_of_range THEN RETURN NULL;
END $$;
CREATE FUNCTION wf_revision_private.sphere_snapshot(p_owner uuid,p_board text)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE inv public.weekly_focus_inventory%ROWTYPE; board public.weekly_focus_entries%ROWTYPE;
 e public.weekly_focus_entries%ROWTYPE; private_board wf_revision_private.inventory%ROWTYPE;
 projects jsonb:='[]'; targets jsonb; card jsonb; state_value jsonb; core_id text; item text; kind text;
 ready boolean:=true; visible boolean; active boolean; special boolean; is_core boolean; rankable boolean; available boolean; count_items integer:=0;
BEGIN
 SELECT * INTO inv FROM public.weekly_focus_inventory i WHERE i.user_id=p_owner AND i.board_id=p_board;
 IF NOT FOUND OR jsonb_typeof(inv.apps) IS DISTINCT FROM 'array' OR jsonb_typeof(inv.study) IS DISTINCT FROM 'array'
    OR jsonb_typeof(inv.office) IS DISTINCT FROM 'array' THEN
   RETURN jsonb_build_object('base',0,'ready',false,'targetOrder',NULL,'projects',projects);
 END IF;
 SELECT * INTO private_board FROM wf_revision_private.inventory i WHERE i.user_id=p_owner AND i.board_id=p_board;
 IF NOT FOUND OR private_board.closed OR NOT private_board.created OR private_board.revision>=9007199254740991 THEN ready:=false; END IF;
 SELECT * INTO board FROM public.weekly_focus_entries x WHERE x.user_id=p_owner AND x.board_id=p_board AND x.item_key='__board';
 IF NOT FOUND OR board.removed OR board.revision>=9007199254740991 OR jsonb_typeof(board.payload) IS DISTINCT FROM 'object' THEN
   ready:=false; targets:=NULL;
 ELSE
   targets:=CASE WHEN board.payload ? 'targetOrder' THEN board.payload->'targetOrder' ELSE '[]'::jsonb END;
   IF jsonb_typeof(targets) IS DISTINCT FROM 'array' THEN targets:=NULL; ready:=false;
   ELSIF jsonb_array_length(targets)>5 OR EXISTS(SELECT FROM jsonb_array_elements(targets) x WHERE jsonb_typeof(x)<>'string'
       OR NOT wf_revision_private.schedule_id_ok(x#>>'{}'))
      OR (SELECT count(*)<>count(DISTINCT x) FROM jsonb_array_elements(targets) x) THEN targets:=NULL; ready:=false; END IF;
 END IF;
 SELECT x->>'id' INTO core_id FROM jsonb_array_elements(inv.apps) WITH ORDINALITY a(x,ord)
   WHERE jsonb_typeof(x->'name')='string' AND lower(wf_revision_private.schedule_trim(x->>'name'))='akatsuki' ORDER BY ord LIMIT 1;
 FOR kind,card IN SELECT a.kind,n.card FROM (VALUES ('app',inv.apps,1),('study',inv.study,2),('office',inv.office,3)) a(kind,items,kind_order)
     CROSS JOIN LATERAL jsonb_array_elements(a.items) WITH ORDINALITY n(card,ord) ORDER BY a.kind_order,n.ord LOOP
   count_items:=count_items+1; item:=card->>'id';
   SELECT * INTO e FROM public.weekly_focus_entries x WHERE x.user_id=p_owner AND x.board_id=p_board AND x.item_key=item;
   active:=coalesce(NOT e.removed AND e.payload->'active'='true'::jsonb,false);
   visible:=NOT EXISTS(SELECT FROM public.weekly_focus_group_apps a WHERE a.user_id=p_owner AND a.board_id=p_board AND a.item_key=item)
     OR EXISTS(SELECT FROM public.weekly_focus_group_apps a JOIN public.weekly_focus_groups g
       ON (g.user_id,g.board_id,g.id)=(a.user_id,a.board_id,a.group_id)
       WHERE a.user_id=p_owner AND a.board_id=p_board AND a.item_key=item AND g.archived_at IS NULL);
   IF item='app:cost-requests' THEN IF active AND visible THEN ready:=false; END IF; CONTINUE; END IF;
   IF jsonb_typeof(card) IS DISTINCT FROM 'object' OR jsonb_typeof(card->'id') IS DISTINCT FROM 'string'
      OR NOT wf_revision_private.schedule_id_ok(item) OR split_part(item,':',1)<>kind
      OR wf_revision_private.schedule_project(p_owner,p_board,item) IS DISTINCT FROM card
      OR jsonb_typeof(card->'name') IS DISTINCT FROM 'string' OR nullif(wf_revision_private.schedule_trim(card->>'name'),'') IS NULL THEN
     ready:=false; CONTINUE;
   END IF;
   IF card ? 'group' AND card->'group'<>'null'::jsonb AND jsonb_typeof(card->'group')<>'string' THEN ready:=false; END IF;
   special:=lower(wf_revision_private.schedule_trim(coalesce(card->>'group','')))='special';
   is_core:=coalesce(item=core_id,false);
   state_value:=wf_revision_private.sphere_state(e.payload,e.revision,e.removed);
   rankable:=active AND visible AND kind='app' AND NOT is_core;
   available:=active AND visible AND NOT special AND NOT is_core AND state_value IS NOT NULL;
   IF rankable AND (state_value IS NULL OR state_value->'pri'='null'::jsonb)
      OR state_value IS NOT NULL AND e.revision>=9007199254740991 THEN ready:=false; END IF;
   projects:=projects||jsonb_build_array(jsonb_build_object('id',item,'name',card->>'name','core',is_core,
     'available',available,'rankable',rankable,'state',state_value));
 END LOOP;
 IF count_items>500 THEN ready:=false; END IF;
 IF targets IS NOT NULL AND EXISTS(SELECT FROM jsonb_array_elements_text(targets) t(id)
   WHERE NOT EXISTS(SELECT FROM jsonb_array_elements(projects) p WHERE p->>'id'=t.id AND p->'available'='true'::jsonb)) THEN
   targets:=NULL; ready:=false;
 END IF;
 RETURN jsonb_build_object('base',coalesce(board.revision,0),'ready',ready,'targetOrder',targets,'projects',projects);
END $$;
CREATE FUNCTION wf_revision_private.sphere_intent_ok(c jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE kind text:=c->>'kind'; fields text[]:=ARRAY['kind','id','base','rows','order'];
BEGIN
 IF jsonb_typeof(c) IS DISTINCT FROM 'object' OR kind IS NULL OR kind NOT IN ('sphere_add','sphere_place','sphere_orbit','sphere_remove','set_sphere_nomination','set_target_done','set_app_rank')
    OR jsonb_typeof(c->'id') IS DISTINCT FROM 'string' OR NOT wf_revision_private.schedule_id_ok(c->>'id')
    OR jsonb_typeof(c->'base') IS DISTINCT FROM 'number' OR c->>'base' !~ '^[1-9][0-9]{0,15}$' OR c->'base'>='9007199254740991'::jsonb
    OR jsonb_typeof(c->'rows') IS DISTINCT FROM 'array' OR jsonb_typeof(c->'order') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
 IF jsonb_array_length(c->'rows') NOT BETWEEN 1 AND 500 OR jsonb_array_length(c->'order')>500 THEN RETURN false; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(c->'rows') r WHERE jsonb_typeof(r)<>'object') THEN RETURN false; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(c->'rows') r WHERE r-ARRAY['id','base']<>'{}'::jsonb
      OR jsonb_typeof(r->'id') IS DISTINCT FROM 'string' OR NOT wf_revision_private.schedule_id_ok(r->>'id')
      OR jsonb_typeof(r->'base') IS DISTINCT FROM 'number' OR r->>'base' !~ '^[1-9][0-9]{0,15}$' OR r->'base'>='9007199254740991'::jsonb)
    OR (SELECT count(*)<>count(DISTINCT r->>'id') FROM jsonb_array_elements(c->'rows') r)
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(c->'rows') r WHERE r->>'id'=c->>'id')
    OR EXISTS(SELECT FROM jsonb_array_elements(c->'order') r WHERE jsonb_typeof(r)<>'string' OR NOT wf_revision_private.schedule_id_ok(r#>>'{}')
      OR left(r#>>'{}',4)<>'app:' OR NOT EXISTS(SELECT FROM jsonb_array_elements(c->'rows') x WHERE x->'id'=r))
    OR (SELECT count(*)<>count(DISTINCT r) FROM jsonb_array_elements(c->'order') r) THEN RETURN false; END IF;
 IF kind='sphere_place' THEN
   fields:=array_append(fields,'at'); IF jsonb_typeof(c->'at') IS DISTINCT FROM 'number' OR c->>'at' !~ '^[0-4]$' THEN RETURN false; END IF;
 ELSIF kind IN ('set_sphere_nomination','set_target_done') THEN
   fields:=array_append(fields,'on'); IF jsonb_typeof(c->'on') IS DISTINCT FROM 'boolean' THEN RETURN false; END IF;
 ELSIF kind='set_app_rank' THEN
   fields:=array_append(fields,'rank'); IF left(c->>'id',4)<>'app:' OR jsonb_typeof(c->'rank') IS DISTINCT FROM 'number'
     OR c->>'rank' !~ '^[1-9][0-9]{0,6}$' OR c->'rank'>'1000000'::jsonb THEN RETURN false; END IF;
 END IF;
 RETURN c-fields='{}'::jsonb;
END $$;
CREATE FUNCTION wf_revision_private.sphere_ranked(five text[],fallback jsonb,states jsonb)
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT ARRAY(SELECT id FROM unnest(five) WITH ORDINALITY x(id,ord) WHERE left(id,4)='app:' ORDER BY ord)
   ||ARRAY(SELECT id FROM jsonb_array_elements_text(fallback) WITH ORDINALITY x(id,ord) WHERE NOT(id=ANY(five))
       ORDER BY CASE WHEN states#>ARRAY[id,'sph']='true'::jsonb THEN 0 ELSE 1 END,
         (states#>>ARRAY[id,'rank'])::numeric NULLS LAST,ord)
$$;
CREATE FUNCTION wf_revision_private.sphere_plan(p_owner uuid,p_board text,c jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE snap jsonb:=wf_revision_private.sphere_snapshot(p_owner,p_board); expected_rows jsonb; project jsonb;
 before_states jsonb; states jsonb; before_five text[]; five text[]; apps text[]; others text[]; rest text[]; ranked text[];
 id text:=c->>'id'; kind text:=c->>'kind'; key text; f text; position integer; i integer; n integer; r integer;
 force_done boolean:=false; normalize boolean:=true; changes jsonb:='[]'; fields jsonb; changed jsonb;
 e public.weekly_focus_entries%ROWTYPE;
BEGIN
 IF NOT wf_revision_private.sphere_intent_ok(c) OR snap->'ready'<>'true'::jsonb OR snap->'base'<>c->'base' THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',p->'id','base',p#>'{state,revision}') ORDER BY ord),'[]'::jsonb),
        coalesce(jsonb_object_agg(p->>'id',p->'state'),'{}'::jsonb)
   INTO expected_rows,before_states FROM jsonb_array_elements(snap->'projects') WITH ORDINALITY x(p,ord) WHERE p->'state'<>'null'::jsonb;
 IF expected_rows IS DISTINCT FROM c->'rows'
    OR (SELECT coalesce(jsonb_agg(p->'id' ORDER BY p->>'id'),'[]'::jsonb) FROM jsonb_array_elements(snap->'projects') p WHERE p->'rankable'='true'::jsonb)
       IS DISTINCT FROM (SELECT coalesce(jsonb_agg(x ORDER BY x#>>'{}'),'[]'::jsonb) FROM jsonb_array_elements(c->'order') x) THEN RETURN NULL; END IF;
 SELECT p INTO project FROM jsonb_array_elements(snap->'projects') p WHERE p->>'id'=id;
 IF project IS NULL OR project->'available'<>'true'::jsonb OR project#>'{state,revision}'>='9007199254740991'::jsonb THEN RETURN NULL; END IF;
 states:=before_states; before_five:=ARRAY(SELECT jsonb_array_elements_text(snap->'targetOrder')); five:=before_five;
 position:=array_position(five,id);
 IF kind='sphere_add' THEN
   IF position IS NOT NULL OR states#>ARRAY[id,'sph']='true'::jsonb THEN RETURN NULL; END IF;
   FOREACH key IN ARRAY five LOOP states:=jsonb_set(states,ARRAY[key,'sph'],'true'); END LOOP;
   states:=jsonb_set(states,ARRAY[id,'sph'],'true');
   IF cardinality(five)<5 THEN five:=array_append(five,id); END IF;
   IF id=ANY(five) AND states#>ARRAY[id,'nom']='true'::jsonb THEN states:=jsonb_set(states,ARRAY[id,'nom'],'false'); END IF;
 ELSIF kind='sphere_place' THEN
   IF position IS NOT NULL THEN
     IF position-1=(c->>'at')::int THEN RETURN NULL; END IF;
     five:=array_remove(five,id);
   ELSE
     FOREACH key IN ARRAY five LOOP states:=jsonb_set(states,ARRAY[key,'sph'],'true'); END LOOP;
     states:=jsonb_set(states,ARRAY[id,'sph'],'true');
     IF cardinality(five)>=5 THEN five:=five[1:cardinality(five)-1]; END IF;
     IF states#>ARRAY[id,'nom']='true'::jsonb THEN states:=jsonb_set(states,ARRAY[id,'nom'],'false'); END IF;
   END IF;
   n:=least((c->>'at')::int,cardinality(five)); five:=five[1:n]||ARRAY[id]||five[n+1:cardinality(five)];
 ELSIF kind='sphere_orbit' THEN
   IF position IS NULL AND states#>ARRAY[id,'sph']='true'::jsonb THEN RETURN NULL; END IF;
   IF position IS NULL THEN
     FOREACH key IN ARRAY five LOOP states:=jsonb_set(states,ARRAY[key,'sph'],'true'); END LOOP;
   ELSE
     five:=array_remove(five,id);
     IF states#>ARRAY[id,'targetDone']='true'::jsonb THEN states:=jsonb_set(states,ARRAY[id,'targetDone'],'false'); END IF;
     IF left(id,4)='app:' THEN states:=jsonb_set(states,ARRAY[id,'rank'],'9999'); END IF;
   END IF;
   states:=jsonb_set(states,ARRAY[id,'sph'],'true');
 ELSIF kind='sphere_remove' THEN
   IF position IS NULL AND states#>ARRAY[id,'sph']<>'true'::jsonb THEN RETURN NULL; END IF;
   IF position IS NOT NULL THEN five:=array_remove(five,id); states:=jsonb_set(states,ARRAY[id,'targetDone'],'false'); force_done:=true; END IF;
   IF states#>ARRAY[id,'sph']='true'::jsonb THEN states:=jsonb_set(states,ARRAY[id,'sph'],'false'); END IF;
 ELSIF kind='set_sphere_nomination' THEN
   IF states#>ARRAY[id,'nom']=c->'on' THEN RETURN NULL; END IF;
   states:=jsonb_set(states,ARRAY[id,'nom'],c->'on'); normalize:=false;
 ELSIF kind='set_target_done' THEN
   IF position IS NULL OR states#>ARRAY[id,'targetDone']=c->'on' THEN RETURN NULL; END IF;
   states:=jsonb_set(states,ARRAY[id,'targetDone'],c->'on'); normalize:=false;
 ELSIF kind='set_app_rank' THEN
   IF project->'rankable'<>'true'::jsonb THEN RETURN NULL; END IF;
   apps:=ARRAY(SELECT x FROM unnest(five) WITH ORDINALITY a(x,ord) WHERE left(x,4)='app:' AND x<>id ORDER BY ord);
   others:=ARRAY(SELECT x FROM unnest(five) WITH ORDINALITY a(x,ord) WHERE left(x,4)<>'app:' ORDER BY ord);
   rest:=ARRAY(SELECT x FROM unnest(wf_revision_private.sphere_ranked(five,c->'order',states)) WITH ORDINALITY a(x,ord)
      WHERE x<>id AND NOT(x=ANY(apps)) ORDER BY ord);
   FOREACH key IN ARRAY five LOOP states:=jsonb_set(states,ARRAY[key,'sph'],'true'); END LOOP;
   r:=(c->>'rank')::int;
   IF r<=5 THEN n:=least(r-1,cardinality(apps)); apps:=apps[1:n]||ARRAY[id]||apps[n+1:cardinality(apps)];
   ELSE n:=least(r-6,cardinality(rest)); rest:=rest[1:n]||ARRAY[id]||rest[n+1:cardinality(rest)]; END IF;
   WHILE cardinality(apps)+cardinality(others)>5 LOOP
     rest:=array_prepend(apps[cardinality(apps)],rest); apps:=apps[1:cardinality(apps)-1];
   END LOOP;
   five:=apps||others;
   FOR i IN 1..cardinality(apps) LOOP key:=apps[i]; states:=jsonb_set(states,ARRAY[key,'sph'],'true'); states:=jsonb_set(states,ARRAY[key,'rank'],to_jsonb(i)); END LOOP;
   FOR i IN 1..cardinality(rest) LOOP key:=rest[i]; states:=jsonb_set(states,ARRAY[key,'rank'],to_jsonb(i+5));
     IF states#>ARRAY[key,'targetDone']='true'::jsonb THEN states:=jsonb_set(states,ARRAY[key,'targetDone'],'false'); END IF;
   END LOOP;
   normalize:=false;
 END IF;
 IF normalize THEN
   ranked:=wf_revision_private.sphere_ranked(five,c->'order',states);
   n:=(SELECT count(*) FROM unnest(five) x WHERE left(x,4)='app:');
   FOR i IN 1..cardinality(ranked) LOOP
     states:=jsonb_set(states,ARRAY[ranked[i],'rank'],to_jsonb(CASE WHEN i<=n THEN i ELSE 5+i-n END));
   END LOOP;
 END IF;
 FOR key IN SELECT p->>'id' FROM jsonb_array_elements(snap->'projects') p WHERE p->'state'<>'null'::jsonb LOOP
   fields:='{}';
   FOREACH f IN ARRAY ARRAY['sph','rank','targetDone','nom'] LOOP
     IF states#>ARRAY[key,f] IS DISTINCT FROM before_states#>ARRAY[key,f] OR force_done AND key=id AND f='targetDone' THEN
       fields:=fields||jsonb_build_object(f,states#>ARRAY[key,f]);
     END IF;
   END LOOP;
   IF fields<>'{}'::jsonb THEN
     SELECT * INTO e FROM public.weekly_focus_entries x WHERE x.user_id=p_owner AND x.board_id=p_board AND x.item_key=key;
     changed:=e.payload||fields;
     IF changed IS DISTINCT FROM e.payload THEN
       IF e.revision>=9007199254740991 THEN RETURN NULL; END IF;
       changes:=changes||jsonb_build_array(jsonb_build_object('key',key,'before',to_jsonb(e),'after',changed));
     END IF;
   END IF;
 END LOOP;
 IF five IS DISTINCT FROM before_five THEN
   SELECT * INTO e FROM public.weekly_focus_entries x WHERE x.user_id=p_owner AND x.board_id=p_board AND x.item_key='__board';
   changes:=changes||jsonb_build_array(jsonb_build_object('key','__board','before',to_jsonb(e),'after',jsonb_set(e.payload,'{targetOrder}',to_jsonb(five),true)));
 END IF;
 IF changes='[]'::jsonb THEN RETURN NULL; END IF;
 RETURN changes;
END $$;
-- A receipt for the next board revision is a transaction-local exact plan.
-- Advancing the board revision retires its write authority permanently.
CREATE FUNCTION wf_revision_private.sphere_write_ok(p_owner uuid,p_board text,p_key text,p_old jsonb,p_revision bigint,p_old_removed boolean,p_new jsonb,p_new_removed boolean)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT p_old_removed IS FALSE AND p_new_removed IS FALSE AND EXISTS(
   SELECT FROM wf_revision_private.receipts r JOIN wf_revision_private.inventory i USING(user_id,board_id)
   JOIN wf_revision_private.enrollment n ON (n.user_id,n.board_id,n.epoch)=(r.user_id,r.board_id,r.epoch)
   CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(r.retained->'sphere')='array' THEN r.retained->'sphere' ELSE '[]'::jsonb END) p
   WHERE r.user_id=p_owner AND r.board_id=p_board AND r.item_key='__ancillary'
     AND r.applied_revision=i.revision+1 AND r.intent->0='"ancillary-v1"'::jsonb AND r.intent->1=to_jsonb(i.revision)
     AND r.intent#>>'{2,kind}' IN ('move_flow','sphere_add','sphere_place','sphere_orbit','sphere_remove','set_sphere_nomination','set_target_done','set_app_rank')
     AND p->>'key'=p_key AND p#>'{before,payload}'=p_old AND p#>'{before,revision}'=to_jsonb(p_revision)
     AND p#>'{before,removed}'='false'::jsonb AND p->'after'=p_new)
$$;
REVOKE ALL ON FUNCTION wf_revision_private.sphere_truthy(jsonb),wf_revision_private.sphere_fields(jsonb),
 wf_revision_private.sphere_state(jsonb,bigint,boolean),wf_revision_private.sphere_snapshot(uuid,text),wf_revision_private.sphere_intent_ok(jsonb),
 wf_revision_private.sphere_ranked(text[],jsonb,jsonb),wf_revision_private.sphere_plan(uuid,text,jsonb),
 wf_revision_private.sphere_write_ok(uuid,text,text,jsonb,bigint,boolean,jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.sphere_truthy(jsonb),wf_revision_private.sphere_fields(jsonb),
 wf_revision_private.sphere_state(jsonb,bigint,boolean),wf_revision_private.sphere_snapshot(uuid,text),wf_revision_private.sphere_intent_ok(jsonb),
 wf_revision_private.sphere_ranked(text[],jsonb,jsonb),wf_revision_private.sphere_plan(uuid,text,jsonb),
 wf_revision_private.sphere_write_ok(uuid,text,text,jsonb,bigint,boolean,jsonb,boolean) TO wf_revision_writer;
-- Read only the Special lists and task identities needed for a reorder.
CREATE FUNCTION wf_revision_private.flow_snapshot(p_owner uuid,p_board text)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE b public.weekly_focus_entries%ROWTYPE; r record; t jsonb; tasks jsonb;
 projects jsonb:='[]'; saved jsonb; seen text[]:='{}'; task_id text;
BEGIN
 SELECT * INTO b FROM public.weekly_focus_entries WHERE user_id=p_owner AND board_id=p_board AND item_key='__board' AND NOT removed;
 IF NOT FOUND OR jsonb_typeof(b.payload->'meta') IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;
 saved:=coalesce(b.payload#>'{meta,seq}','[]');
 IF jsonb_typeof(saved)<>'array' THEN RETURN NULL; END IF;
 IF jsonb_array_length(saved)>5000 OR EXISTS(SELECT FROM jsonb_array_elements(saved) a WHERE jsonb_typeof(a)<>'string' OR a='""')
 OR (SELECT count(*)<>count(DISTINCT a) FROM jsonb_array_elements(saved) a) THEN RETURN NULL; END IF;
 FOR r IN SELECT card,e.item_key,e.revision,e.payload FROM public.weekly_focus_inventory i
 CROSS JOIN LATERAL jsonb_array_elements(i.apps||i.study) WITH ORDINALITY cards(card,ord)
 JOIN public.weekly_focus_entries e ON e.user_id=p_owner AND e.board_id=p_board AND e.item_key=card->>'id'
 WHERE i.user_id=p_owner AND i.board_id=p_board AND NOT e.removed AND e.payload->'active'='true'
 AND lower(wf_revision_private.schedule_trim(card->>'group'))='special'
 AND NOT wf_revision_private.sphere_truthy(e.payload->'arch')
 AND (NOT EXISTS(SELECT FROM public.weekly_focus_group_apps a WHERE (a.user_id,a.board_id,a.item_key)=(p_owner,p_board,e.item_key))
 OR EXISTS(SELECT FROM public.weekly_focus_group_apps a JOIN public.weekly_focus_groups g ON (g.user_id,g.board_id,g.id)=(a.user_id,a.board_id,a.group_id)
 WHERE (a.user_id,a.board_id,a.item_key)=(p_owner,p_board,e.item_key) AND g.archived_at IS NULL))
 ORDER BY ord LOOP
   IF r.item_key='app:cost-requests' OR wf_revision_private.schedule_project(p_owner,p_board,r.item_key) IS DISTINCT FROM r.card
      OR jsonb_typeof(r.card->'name') IS DISTINCT FROM 'string'
      OR jsonb_typeof(coalesce(r.payload->'spord','null')) NOT IN ('number','null')
      OR jsonb_typeof(coalesce(r.payload->'subtasks','[]'))<>'array' THEN RETURN NULL; END IF;
   tasks:='[]';
   FOR t IN SELECT value FROM jsonb_array_elements(r.payload->'subtasks') LOOP
     task_id:=t->>'id';
     IF jsonb_typeof(t->'id') IS DISTINCT FROM 'string' OR task_id='' OR task_id=ANY(seen)
        OR t->>'parentId' IS NOT NULL THEN RETURN NULL; END IF;
     seen:=array_append(seen,task_id);
     IF cardinality(seen)>5000 THEN RETURN NULL; END IF;
     IF NOT (wf_revision_private.sphere_truthy(t->'archived') OR wf_revision_private.sphere_truthy(t->'del') OR wf_revision_private.sphere_truthy(t->'lat')) THEN
       tasks:=tasks||jsonb_build_array(jsonb_build_object('id',task_id,'label',coalesce(t->>'t',task_id)));
     END IF;
   END LOOP;
   projects:=projects||jsonb_build_array(jsonb_build_object('id',r.item_key,'base',r.revision,'name',r.card->>'name','ord',r.payload->'spord','tasks',tasks));
 END LOOP;
 RETURN jsonb_build_object('base',b.revision,'saved',saved,'projects',projects);
END $$;

CREATE FUNCTION wf_revision_private.flow_plan(p_owner uuid,p_board text,c jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE snap jsonb:=wf_revision_private.flow_snapshot(p_owner,p_board); rows jsonb; membership jsonb;
 visible jsonb:=c->'visible'; saved jsonb:=snap->'saved'; working jsonb; moved jsonb; final_seq jsonb:='[]';
 item jsonb; pos integer:=0; b public.weekly_focus_entries%ROWTYPE;
BEGIN
 IF snap IS NULL OR c->'base' IS DISTINCT FROM snap->'base' OR jsonb_typeof(visible) IS DISTINCT FROM 'array'
 OR (c-ARRAY['kind','from','to','rows','base','visible'])<>'{}' THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',p->'id','base',p->'base') ORDER BY n),'[]') INTO rows
 FROM jsonb_array_elements(snap->'projects') WITH ORDINALITY a(p,n);
 SELECT coalesce(jsonb_agg(t->'id'),'[]') INTO membership FROM jsonb_array_elements(snap->'projects') p CROSS JOIN LATERAL jsonb_array_elements(p->'tasks') t;
 IF rows IS DISTINCT FROM c->'rows' OR jsonb_array_length(membership)<>jsonb_array_length(visible)
 OR NOT membership <@ visible OR NOT visible <@ membership OR NOT visible ? (c->>'from') OR NOT visible ? (c->>'to')
 OR jsonb_typeof(c->'from') IS DISTINCT FROM 'string' OR jsonb_typeof(c->'to') IS DISTINCT FROM 'string' OR c->'from'=c->'to' THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(v ORDER BY source,n),'[]') INTO working FROM (
 SELECT v,n,1 source FROM jsonb_array_elements(saved) WITH ORDINALITY a(v,n) WHERE visible @> jsonb_build_array(v)
 UNION ALL SELECT v,n,2 FROM jsonb_array_elements(visible) WITH ORDINALITY a(v,n) WHERE NOT saved @> jsonb_build_array(v)) seq;
 moved:='[]';
 FOR item IN SELECT value FROM jsonb_array_elements(working) LOOP
   IF item=c->'to' THEN moved:=moved||jsonb_build_array(c->'from'); END IF;
   IF item<>c->'from' THEN moved:=moved||jsonb_build_array(item); END IF;
 END LOOP;
 IF moved=working THEN RETURN NULL; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(saved) LOOP
   IF visible @> jsonb_build_array(item) THEN item:=moved->pos; pos:=pos+1; END IF;
   final_seq:=final_seq||jsonb_build_array(item);
 END LOOP;
 SELECT final_seq||coalesce(jsonb_agg(v ORDER BY n),'[]') INTO final_seq FROM jsonb_array_elements(moved) WITH ORDINALITY a(v,n) WHERE n>pos;
 SELECT * INTO STRICT b FROM public.weekly_focus_entries WHERE user_id=p_owner AND board_id=p_board AND item_key='__board';
 RETURN jsonb_build_array(jsonb_build_object('key','__board','before',to_jsonb(b),'after',jsonb_set(b.payload,'{meta,seq}',final_seq,true)));
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.flow_snapshot(uuid,text),wf_revision_private.flow_plan(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.flow_snapshot(uuid,text),wf_revision_private.flow_plan(uuid,text,jsonb) TO wf_revision_writer;
CREATE FUNCTION public.wf_rev_read_flow(p_board text)
RETURNS TABLE(owner_id uuid,board_id text,epoch uuid,revision bigint,payload jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT s.owner_id,s.board_id,s.epoch,i.revision,wf_revision_private.flow_snapshot(s.owner_id,s.board_id)
 FROM wf_revision_private.read_scope(p_board) s JOIN wf_revision_private.inventory i ON (i.user_id,i.board_id)=(s.owner_id,s.board_id)
 WHERE s.mode='mixed'
$$;
REVOKE ALL ON FUNCTION public.wf_rev_read_flow(text) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_read_flow(text) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_read_flow(text) TO authenticated;
CREATE FUNCTION public.wf_rev_read_sphere(p_board text)
RETURNS TABLE(owner_id uuid,board_id text,epoch uuid,revision bigint,payload jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT s.owner_id,s.board_id,s.epoch,i.revision,wf_revision_private.sphere_snapshot(s.owner_id,s.board_id)
 FROM wf_revision_private.read_scope(p_board) s JOIN wf_revision_private.inventory i ON (i.user_id,i.board_id)=(s.owner_id,s.board_id)
 WHERE s.mode='mixed'
$$;
REVOKE ALL ON FUNCTION public.wf_rev_read_sphere(text) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_read_sphere(text) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_read_sphere(text) TO authenticated;

CREATE FUNCTION public.wf_rev_read_schedule(p_board text,p_day text)
RETURNS TABLE(owner_id uuid,board_id text,epoch uuid,revision bigint,payload jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT s.owner_id,s.board_id,s.epoch,i.revision,jsonb_build_object('day',p_day,'projects',
   coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.key,'name',p.value->>'name',
       'available',wf_revision_private.schedule_available(s.owner_id,s.board_id,p.key),
       'state',CASE WHEN e.item_key IS NULL THEN jsonb_build_object('revision',0,'removed',false,'done',false)
         WHEN NOT wf_revision_private.schedule_state_ok(e.payload) THEN NULL
         ELSE jsonb_build_object('revision',e.revision,'removed',e.removed,'done',coalesce(e.payload->'done','false'::jsonb)) END)
       ORDER BY p.key)
     FROM jsonb_each(i.projects) p
     LEFT JOIN public.weekly_focus_entries e ON e.user_id=s.owner_id AND e.board_id=s.board_id AND e.item_key='sched:'||p_day||':'||p.key
     WHERE wf_revision_private.schedule_project(s.owner_id,s.board_id,p.key) IS NOT NULL
       AND jsonb_typeof(p.value->'name')='string' AND nullif(wf_revision_private.schedule_trim(p.value->>'name'),'') IS NOT NULL),'[]'::jsonb))
 FROM wf_revision_private.read_scope(p_board) s
 JOIN wf_revision_private.inventory i ON (i.user_id,i.board_id)=(s.owner_id,s.board_id)
 WHERE s.mode='mixed' AND wf_revision_private.schedule_day_ok(p_day)
$$;
REVOKE ALL ON FUNCTION public.wf_rev_read_schedule(text,text) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_read_schedule(text,text) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_read_schedule(text,text) TO authenticated;

CREATE FUNCTION wf_revision_private.read_ancillary(p_board text)
RETURNS TABLE(owner_id uuid,board_id text,epoch uuid,revision bigint,payload jsonb)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT s.owner_id,s.board_id,s.epoch,i.revision,jsonb_build_object(
   'goals',wf_revision_private.goal_names((SELECT e.payload FROM public.weekly_focus_entries e
      WHERE e.user_id=s.owner_id AND e.board_id=s.board_id AND e.item_key='__board' AND NOT e.removed)),
   'groups',coalesce((SELECT jsonb_agg(jsonb_build_object('id',g.id,'name',g.name) ORDER BY g.id)
      FROM public.weekly_focus_groups g WHERE g.user_id=s.owner_id AND g.board_id=s.board_id),'[]'::jsonb),
   'liveGroups',coalesce((SELECT jsonb_agg(g.id ORDER BY g.id) FROM public.weekly_focus_groups g
      WHERE g.user_id=s.owner_id AND g.board_id=s.board_id AND g.archived_at IS NULL),'[]'::jsonb),
   'recordState',(SELECT rs.payload FROM wf_revision_private.read_record_states(p_board) rs),
   'recordCreate',jsonb_build_object(
      'chat',coalesce(board.revision<9007199254740991 AND wf_revision_private.record_create_order(s.owner_id,s.board_id,'__c:',board.payload,NULL) IS NOT NULL,false),
      'vault',coalesce(board.revision<9007199254740991 AND wf_revision_private.record_create_order(s.owner_id,s.board_id,'__v:',board.payload,NULL) IS NOT NULL,false)),
   'specialState',(SELECT ss.payload FROM wf_revision_private.read_special_state(p_board) ss),
   'goalDetails',coalesce((SELECT jsonb_agg(jsonb_build_object('id',g->>'id','links',wf_revision_private.goal_links(g->'links')) ORDER BY ord)
      FROM jsonb_array_elements(CASE WHEN wf_revision_private.goal_names(board.payload) IS NOT NULL
         THEN coalesce(board.payload#>'{meta,goals}','[]'::jsonb) ELSE '[]'::jsonb END) WITH ORDINALITY rows(g,ord)),'[]'::jsonb),
   'leads',wf_revision_private.goal_leads(board.payload),
   'archiveReady',coalesce((SELECT jsonb_agg(g.id ORDER BY g.id) FROM public.weekly_focus_groups g
      WHERE g.user_id=s.owner_id AND g.board_id=s.board_id AND wf_revision_private.group_transition_ready(s.owner_id,s.board_id,g.id,true)),'[]'::jsonb),
   'restoreReady',coalesce((SELECT jsonb_agg(g.id ORDER BY g.id) FROM public.weekly_focus_groups g
      WHERE g.user_id=s.owner_id AND g.board_id=s.board_id AND wf_revision_private.group_transition_ready(s.owner_id,s.board_id,g.id,false)),'[]'::jsonb),
   'assignments',coalesce((SELECT jsonb_agg(jsonb_build_object(
      'item',m.item_key,'goals',wf_revision_private.association_ids(m.payload->'goals'),
      'groups',coalesce((SELECT jsonb_agg(a.group_id ORDER BY a.group_id) FROM public.weekly_focus_group_apps a
        WHERE a.user_id=s.owner_id AND a.board_id=s.board_id AND a.item_key=m.item_key),'[]'::jsonb),
      'leadGoals',CASE WHEN jsonb_typeof(coalesce(board.payload#>'{meta,fgLead}','{}'::jsonb))='object'
        THEN coalesce((SELECT jsonb_agg(l.key ORDER BY l.key) FROM jsonb_each(coalesce(board.payload#>'{meta,fgLead}','{}'::jsonb)) l
            WHERE l.value=to_jsonb(m.item_key)),'[]'::jsonb) ELSE NULL END)
      ORDER BY m.item_key) FROM wf_revision_private.read_mixed(p_board) m),'[]'::jsonb))
 FROM wf_revision_private.read_scope(p_board) s
 JOIN wf_revision_private.inventory i ON (i.user_id,i.board_id)=(s.owner_id,s.board_id)
 LEFT JOIN public.weekly_focus_entries board ON board.user_id=s.owner_id AND board.board_id=s.board_id AND board.item_key='__board' AND NOT board.removed
 WHERE s.mode='mixed'
$$;
REVOKE ALL ON FUNCTION wf_revision_private.read_ancillary(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.read_ancillary(text) TO wf_revision_writer;

CREATE FUNCTION wf_revision_private.change_ancillary(p_board text,p_epoch uuid,p_operation uuid,p_base bigint,p_change jsonb)
RETURNS TABLE(status text,version bigint) LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE actor uuid:=wf_revision_private.subject(); b wf_revision_private.inventory%ROWTYPE;
 saved wf_revision_private.receipts%ROWTYPE; e public.weekly_focus_entries%ROWTYPE;
 g public.weekly_focus_groups%ROWTYPE; kind text:=p_change->>'kind'; target_id text:=p_change->>'id';
 new_name text:=p_change->>'name'; target_item text:=p_change->>'item'; on_value boolean;
 names jsonb; pos integer; changed jsonb; actual jsonb; next_version bigint; ord_next bigint;
 board_payload jsonb; ids jsonb; retained jsonb; member public.weekly_focus_group_apps%ROWTYPE;
 links jsonb; link_rows jsonb; leads jsonb; link_id text:=p_change->>'link'; link_pos integer; link_url text:=p_change->>'url'; archive_at timestamptz;
 source_key text:=p_change->>'source'; source_chat public.weekly_focus_entries%ROWTYPE; source_link jsonb;
 special_key text; special_field text; special_rows jsonb; special_note jsonb; special_pos integer;
 special_other public.weekly_focus_entries%ROWTYPE; other_rows jsonb; other_changed jsonb;
 special_new boolean:=false; special_other_new boolean:=false;
 note_text text:=p_change->>'text'; note_day text:=p_change->>'day'; note_loc text:=p_change->>'loc';
 edit_field text:=p_change->>'field'; edit_path text[]; edit_value jsonb; edit_clock bigint;
 record_list jsonb; new_record jsonb; order_field text; record_prefix text; record_clock bigint;
 folder_record public.weekly_focus_entries%ROWTYPE; folder_members jsonb:='[]'::jsonb;
 folder_destination jsonb; folder_plan jsonb; folder_next jsonb;
 activity_key text; activity_def jsonb; activity_old jsonb; activity_base bigint; activity_now timestamp;
 schedule_key text; schedule_base bigint; schedule_new boolean; schedule_removed boolean; actual_removed boolean;
 sphere_changes jsonb; sphere_row jsonb; sphere_receipt boolean:=false;
 intent jsonb:=jsonb_build_array('ancillary-v1',p_base,p_change);
BEGIN
 IF actor IS NULL OR nullif(p_board,'') IS NULL OR p_epoch IS NULL OR p_operation IS NULL
    OR p_base IS NULL OR p_base NOT BETWEEN 1 AND 9007199254740990
    OR jsonb_typeof(p_change) IS DISTINCT FROM 'object'
    OR kind IS NULL OR kind NOT IN ('move_flow','rename_goal','rename_group','create_goal','create_group','set_goal','set_group','set_lead','add_goal_link','attach_goal_chat','set_link_off','edit_goal_link','remove_goal_link','create_board_extra','edit_board_extra','remove_board_link','append_routine_link','edit_routine_link','remove_routine_link','append_place_item','edit_place_item','set_routine_done','set_place_check','set_place_plan','reset_place_checks','answer_place_checkin','create_schedule','set_schedule_done','remove_schedule','sphere_add','sphere_place','sphere_orbit','sphere_remove','set_sphere_nomination','set_target_done','set_app_rank','set_group_archived','restore_record','trash_record','set_chat_star','edit_record','create_record_folder','set_record_folder_hue','rename_record_folder','remove_record_folder','swap_records','create_chat','create_vault','import_tapal','refresh_tapal','append_timeline','append_inbox','append_inbox_batch','set_timeline_done','set_timeline_loc','edit_timeline_text','edit_inbox_text','delete_timeline','delete_inbox','set_inbox_day','set_inbox_loc','move_inbox_to_timeline','create_wish','set_wish_shop','edit_wish_detail','set_wish_done','remove_wish')
    OR (kind<>'move_flow' AND (jsonb_typeof(p_change->'id') IS DISTINCT FROM 'string' OR nullif(btrim(target_id),'') IS NULL))
    OR (kind='move_flow' AND jsonb_typeof(p_change->'rows') IS DISTINCT FROM 'array')
    OR (kind IN ('create_schedule','set_schedule_done','remove_schedule') AND NOT coalesce(wf_revision_private.schedule_intent_ok(p_change),false))
    OR (kind IN ('sphere_add','sphere_place','sphere_orbit','sphere_remove','set_sphere_nomination','set_target_done','set_app_rank') AND NOT coalesce(wf_revision_private.sphere_intent_ok(p_change),false))
    OR (kind IN ('set_routine_done','set_place_check','set_place_plan','reset_place_checks','answer_place_checkin') AND NOT coalesce(wf_revision_private.activity_intent_ok(p_change),false))
    OR (kind IN ('create_board_extra','edit_board_extra','remove_board_link','append_routine_link','edit_routine_link','remove_routine_link','append_place_item','edit_place_item') AND NOT coalesce(wf_revision_private.extra_intent_ok(p_change),false))
    OR (kind IN ('create_wish','set_wish_shop','edit_wish_detail','set_wish_done','remove_wish') AND NOT coalesce(wf_revision_private.wish_intent_ok(p_change),false))
    OR (kind IN ('rename_goal','rename_group','create_goal','create_group') AND
      ((p_change-ARRAY['kind','id','name'])<>'{}'::jsonb
       OR jsonb_typeof(p_change->'name') IS DISTINCT FROM 'string' OR new_name<>btrim(new_name)
       OR length(new_name) NOT BETWEEN 1 AND 80 OR new_name ~ '[[:cntrl:]]'))
    OR (kind='create_goal' AND target_id !~ '^go_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    OR (kind='create_group' AND target_id !~ '^g_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    OR (kind IN ('set_goal','set_group') AND ((p_change-ARRAY['kind','id','item','on'])<>'{}'::jsonb
       OR jsonb_typeof(p_change->'item') IS DISTINCT FROM 'string'
       OR target_item !~ '^(app|study|office):.+$' OR target_item='app:cost-requests'
       OR jsonb_typeof(p_change->'on') IS DISTINCT FROM 'boolean'))
    OR (kind='set_lead' AND ((p_change-ARRAY['kind','id','item'])<>'{}'::jsonb
       OR NOT (p_change ? 'item') OR (p_change->'item'<>'null'::jsonb AND
          (jsonb_typeof(p_change->'item') IS DISTINCT FROM 'string' OR target_item !~ '^(app|study|office):.+$' OR target_item='app:cost-requests'))))
    OR (kind='add_goal_link' AND ((p_change-ARRAY['kind','id','link','name','url'])<>'{}'::jsonb
       OR jsonb_typeof(p_change->'link') IS DISTINCT FROM 'string'
       OR link_id !~ '^gl_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR jsonb_typeof(p_change->'url') IS DISTINCT FROM 'string' OR NOT wf_revision_private.safe_goal_url(link_url)
       OR jsonb_typeof(p_change->'name') IS DISTINCT FROM 'string' OR new_name<>btrim(new_name)
       OR length(new_name) NOT BETWEEN 1 AND 120 OR new_name ~ '[[:cntrl:]]'))
    OR (kind='attach_goal_chat' AND ((p_change-ARRAY['kind','id','link','source','sourceRevision'])<>'{}'::jsonb
       OR jsonb_typeof(p_change->'link') IS DISTINCT FROM 'string'
       OR link_id !~ '^gl_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR jsonb_typeof(p_change->'source') IS DISTINCT FROM 'string'
       OR source_key !~ '^__c:[^[:cntrl:]]+$' OR length(source_key)>256
       OR jsonb_typeof(p_change->'sourceRevision') IS DISTINCT FROM 'number'
       OR p_change->>'sourceRevision' !~ '^[1-9][0-9]{0,15}$'
       OR p_change->'sourceRevision'>'9007199254740991'::jsonb))
    OR (kind IN ('edit_goal_link','remove_goal_link') AND (jsonb_typeof(p_change->'link') IS DISTINCT FROM 'string'
       OR nullif(btrim(link_id),'') IS NULL OR length(link_id)>256 OR link_id~'[[:cntrl:]]'))
    OR (kind='edit_goal_link' AND ((p_change-ARRAY['kind','id','link','name','url'])<>'{}'::jsonb
       OR NOT wf_revision_private.goal_link_title_ok(p_change->'name') OR jsonb_typeof(p_change->'url') IS DISTINCT FROM 'string'
       OR NOT wf_revision_private.safe_goal_url(link_url)))
    OR (kind='remove_goal_link' AND (p_change-ARRAY['kind','id','link'])<>'{}'::jsonb)
    OR (kind='set_link_off' AND ((p_change-ARRAY['kind','id','link','off'])<>'{}'::jsonb
       OR jsonb_typeof(p_change->'link') IS DISTINCT FROM 'string' OR nullif(btrim(link_id),'') IS NULL
       OR jsonb_typeof(p_change->'off') IS DISTINCT FROM 'boolean'))
    OR (kind='set_group_archived' AND ((p_change-ARRAY['kind','id','on'])<>'{}'::jsonb
       OR jsonb_typeof(p_change->'on') IS DISTINCT FROM 'boolean'))
    OR (kind IN ('create_chat','create_vault','import_tapal') AND wf_revision_private.record_new_payload(p_change,1) IS NULL)
    OR (kind='refresh_tapal' AND (p_change-ARRAY['kind','id','source']<>'{}'::jsonb OR target_id !~ '^__v:[^[:cntrl:]]+$'
      OR length(target_id)>256 OR NOT wf_revision_private.tapal_source_ok(p_change->'source')))
    OR (kind IN ('rename_record_folder','remove_record_folder') AND NOT wf_revision_private.record_folder_intent_ok(p_change))
    OR (kind='create_record_folder' AND ((p_change-ARRAY['kind','id'])<>'{}'::jsonb
      OR NOT wf_revision_private.record_folder_name_ok(target_id) OR lower(target_id)='unsorted'))
    OR (kind='set_record_folder_hue' AND ((p_change-ARRAY['kind','id','value'])<>'{}'::jsonb
      OR NOT wf_revision_private.record_folder_name_ok(target_id) OR target_id<>lower(target_id)
      OR jsonb_typeof(p_change->'value') IS DISTINCT FROM 'string'
      OR NOT wf_revision_private.record_edit_value_ok('hue',wf_revision_private.record_edit_value('hue',p_change->'value'))))
    OR (kind='swap_records' AND ((p_change-ARRAY['kind','id','peer'])<>'{}'::jsonb
      OR target_id !~ '^(__v|__c):[^[:cntrl:]]+$' OR length(target_id)>256
      OR jsonb_typeof(p_change->'peer') IS DISTINCT FROM 'string'
      OR p_change->>'peer' !~ '^(__v|__c):[^[:cntrl:]]+$' OR length(p_change->>'peer')>256
      OR left(target_id,4)<>left(p_change->>'peer',4) OR target_id=p_change->>'peer'))
    OR (kind IN ('restore_record','trash_record') AND ((p_change-ARRAY['kind','id'])<>'{}'::jsonb
       OR target_id !~ '^(__v|__c):[^[:cntrl:]]+$' OR length(target_id)>256))
    OR (kind='set_chat_star' AND ((p_change-ARRAY['kind','id','on'])<>'{}'::jsonb
       OR target_id !~ '^__c:[^[:cntrl:]]+$' OR length(target_id)>256
       OR jsonb_typeof(p_change->'on') IS DISTINCT FROM 'boolean'))
    OR (kind='edit_record' AND ((p_change-ARRAY['kind','id','field','value'])<>'{}'::jsonb
       OR target_id !~ '^(__v|__c):[^[:cntrl:]]+$' OR length(target_id)>256
       OR jsonb_typeof(p_change->'field') IS DISTINCT FROM 'string'
       OR jsonb_typeof(p_change->'value') IS DISTINCT FROM 'string'
       OR (left(target_id,4)='__c:' AND edit_field NOT IN ('title','folder','url','tag','hue'))
       OR (left(target_id,4)='__v:' AND edit_field IN ('tag','hue'))
       OR NOT wf_revision_private.record_edit_value_ok(edit_field,wf_revision_private.record_edit_value(edit_field,p_change->'value'))))
    OR (kind IN ('append_timeline','append_inbox','append_inbox_batch','set_timeline_done','set_timeline_loc','edit_timeline_text','edit_inbox_text','delete_timeline','delete_inbox','set_inbox_day','set_inbox_loc','move_inbox_to_timeline')
       AND (length(target_id)>256 OR target_id ~ '[[:cntrl:]]'))
    OR (kind IN ('append_timeline','append_inbox') AND
      ((p_change-ARRAY['kind','id','text'])<>'{}'::jsonb
       OR target_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR jsonb_typeof(p_change->'text') IS DISTINCT FROM 'string'
       OR note_text<>btrim(note_text) OR length(note_text) NOT BETWEEN 1 AND 4000))
    OR (kind='append_inbox_batch' AND ((p_change-ARRAY['kind','id','items'])<>'{}'::jsonb
       OR NOT wf_revision_private.inbox_batch_ok(p_change->'items') OR target_id IS DISTINCT FROM p_change#>>'{items,0,id}'))
    OR (kind IN ('edit_timeline_text','edit_inbox_text') AND ((p_change-ARRAY['kind','id','text'])<>'{}'::jsonb
       OR NOT wf_revision_private.special_text_ok(p_change->'text')))
    OR (kind IN ('delete_timeline','delete_inbox') AND (p_change-ARRAY['kind','id'])<>'{}'::jsonb)
    OR (kind='set_timeline_loc' AND ((p_change-ARRAY['kind','id','loc'])<>'{}'::jsonb
       OR NOT wf_revision_private.special_loc_ok(p_change->'loc')))
    OR (kind='set_timeline_done' AND ((p_change-ARRAY['kind','id','on'])<>'{}'::jsonb OR jsonb_typeof(p_change->'on') IS DISTINCT FROM 'boolean'))
    OR (kind='set_inbox_day' AND ((p_change-ARRAY['kind','id','day'])<>'{}'::jsonb OR jsonb_typeof(p_change->'day') IS DISTINCT FROM 'string' OR NOT wf_revision_private.valid_inbox_day(note_day)))
    OR (kind='set_inbox_loc' AND ((p_change-ARRAY['kind','id','loc'])<>'{}'::jsonb OR jsonb_typeof(p_change->'loc') IS DISTINCT FROM 'string'
        OR note_loc<>btrim(note_loc) OR length(note_loc)>120 OR note_loc ~ '[[:cntrl:]]'))
    OR (kind='move_inbox_to_timeline' AND (p_change-ARRAY['kind','id'])<>'{}'::jsonb) THEN
   RETURN QUERY SELECT 'refused'::text,NULL::bigint; RETURN;
 END IF;
 -- Same lock order as the typed checklist writer and maintenance.
 UPDATE public.weekly_focus_entries SET updated_at=updated_at WHERE false;
 IF NOT EXISTS(SELECT FROM wf_revision_private.enrollment n WHERE n.user_id=actor AND n.board_id=p_board AND n.epoch=p_epoch) THEN
   RETURN QUERY SELECT 'refused'::text,NULL::bigint; RETURN;
 END IF;
 PERFORM wf_revision_private.lock_board(actor,p_board);
 SELECT * INTO b FROM wf_revision_private.inventory i WHERE i.user_id=actor AND i.board_id=p_board FOR UPDATE;
 IF NOT FOUND THEN RETURN QUERY SELECT 'refused'::text,NULL::bigint; RETURN; END IF;
 SELECT * INTO saved FROM wf_revision_private.receipts x WHERE x.user_id=actor AND x.board_id=p_board
   AND x.epoch=p_epoch AND x.item_key='__ancillary' AND x.operation=p_operation;
 IF FOUND THEN
   RETURN QUERY SELECT CASE WHEN saved.intent=intent THEN 'replayed' ELSE 'id-reused' END,
     CASE WHEN saved.intent=intent THEN saved.applied_revision ELSE b.revision END; RETURN;
 END IF;
 IF b.revision<>p_base THEN RETURN QUERY SELECT 'conflict'::text,b.revision; RETURN; END IF;
 IF b.closed OR NOT EXISTS(SELECT FROM wf_revision_private.read_scope(p_board) sc WHERE sc.mode='mixed' AND sc.epoch=p_epoch) THEN
   RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
 END IF;
 IF kind IN ('move_flow','sphere_add','sphere_place','sphere_orbit','sphere_remove','set_sphere_nomination','set_target_done','set_app_rank') THEN
   -- Lock the original board and every pinned project in one deterministic
   -- order, then derive the exact plan from current original payloads.
   PERFORM 1 FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board
     AND (x.item_key='__board' OR EXISTS(SELECT FROM jsonb_array_elements(p_change->'rows') r WHERE r->>'id'=x.item_key))
     ORDER BY x.item_key FOR UPDATE;
   sphere_changes:=CASE WHEN kind='move_flow' THEN wf_revision_private.flow_plan(actor,p_board,p_change) ELSE wf_revision_private.sphere_plan(actor,p_board,p_change) END;
   IF sphere_changes IS NULL THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   retained:=jsonb_build_object('sphere',sphere_changes);
   INSERT INTO wf_revision_private.receipts(user_id,board_id,epoch,item_key,operation,intent,applied_revision,retained)
     VALUES(actor,p_board,p_epoch,'__ancillary',p_operation,intent,p_base+1,retained);
   sphere_receipt:=true;
   FOR sphere_row IN SELECT value FROM jsonb_array_elements(sphere_changes) WITH ORDINALITY x(value,ord) ORDER BY ord LOOP
     actual:=NULL; next_version:=NULL; actual_removed:=NULL;
     UPDATE public.weekly_focus_entries x SET payload=sphere_row->'after',updated_at=statement_timestamp()
       WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key=sphere_row->>'key'
         AND x.revision=(sphere_row#>>'{before,revision}')::bigint AND NOT x.removed
         AND x.payload=sphere_row#>'{before,payload}'
       RETURNING x.payload,x.revision,x.removed INTO actual,next_version,actual_removed;
     IF actual IS DISTINCT FROM sphere_row->'after' OR next_version IS DISTINCT FROM (sphere_row#>>'{before,revision}')::bigint+1
        OR actual_removed IS DISTINCT FROM false THEN RAISE EXCEPTION 'Sphere row change not confirmed'; END IF;
   END LOOP;
   IF EXISTS(SELECT FROM jsonb_array_elements(sphere_changes) p LEFT JOIN public.weekly_focus_entries x
       ON x.user_id=actor AND x.board_id=p_board AND x.item_key=p->>'key'
       WHERE x.payload IS DISTINCT FROM p->'after' OR x.revision IS DISTINCT FROM (p#>>'{before,revision}')::bigint+1
         OR x.removed IS DISTINCT FROM false) THEN RAISE EXCEPTION 'Sphere final rows not confirmed'; END IF;
 ELSIF kind IN ('create_schedule','set_schedule_done','remove_schedule') THEN
   -- The original receipt was checked above before current mapping,
   -- visibility, occurrence presence, removal and row-revision checks.
   IF NOT wf_revision_private.schedule_available(actor,p_board,target_id) THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   schedule_key:='sched:'||(p_change->>'day')||':'||target_id;
   SELECT * INTO e FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key=schedule_key FOR UPDATE;
   schedule_new:=NOT FOUND;
   schedule_base:=CASE WHEN schedule_new THEN 0 ELSE e.revision END;
   IF schedule_base<>(p_change->>'base')::bigint OR schedule_base>=9007199254740991
      OR (NOT schedule_new AND NOT wf_revision_private.schedule_state_ok(e.payload)) THEN
     RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
   END IF;
   IF kind='create_schedule' THEN
     IF NOT schedule_new AND NOT e.removed THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
     changed:=CASE WHEN schedule_new THEN '{"done":false}'::jsonb ELSE e.payload||'{"done":false}'::jsonb END;
     schedule_removed:=false;
   ELSE
     IF schedule_new OR e.removed THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
     schedule_removed:=kind='remove_schedule';
     changed:=CASE WHEN schedule_removed THEN e.payload ELSE e.payload||jsonb_build_object('done',p_change->'on') END;
   END IF;
   IF NOT wf_revision_private.schedule_change_ok(CASE WHEN schedule_new THEN NULL ELSE e.payload END,
     CASE WHEN schedule_new THEN false ELSE e.removed END,changed,schedule_removed,schedule_new) THEN
     RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
   END IF;
   retained:=jsonb_build_object('key',schedule_key,'previousPresent',NOT schedule_new,
     'record',CASE WHEN schedule_new THEN NULL ELSE to_jsonb(e) END);
   IF schedule_new THEN
     INSERT INTO public.weekly_focus_entries(user_id,board_id,item_key,payload,updated_at)
       VALUES(actor,p_board,schedule_key,changed,statement_timestamp()) RETURNING payload,revision,removed INTO actual,next_version,actual_removed;
   ELSE
     UPDATE public.weekly_focus_entries x SET payload=changed,removed=schedule_removed,updated_at=statement_timestamp()
       WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key=schedule_key RETURNING x.payload,x.revision,x.removed INTO actual,next_version,actual_removed;
   END IF;
   IF actual IS DISTINCT FROM changed OR next_version IS DISTINCT FROM schedule_base+1 OR actual_removed IS DISTINCT FROM schedule_removed THEN
     RAISE EXCEPTION 'Calendar occurrence change not confirmed';
   END IF;
 ELSIF kind IN ('append_timeline','append_inbox','append_inbox_batch','set_timeline_done','set_timeline_loc','edit_timeline_text','edit_inbox_text','delete_timeline','delete_inbox','set_inbox_day','set_inbox_loc','move_inbox_to_timeline') THEN
   special_key:=CASE WHEN kind IN ('append_timeline','set_timeline_done','set_timeline_loc','edit_timeline_text','delete_timeline') THEN '__timeline' ELSE '__inbox' END;
   special_field:=CASE WHEN special_key='__timeline' THEN 'notes' ELSE 'items' END;
   SELECT * INTO e FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board
     AND x.item_key=special_key FOR UPDATE;
   special_new:=NOT FOUND;
   IF special_new THEN
     IF kind NOT IN ('append_timeline','append_inbox','append_inbox_batch') THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
     -- This empty comparison base exists only in local variables. The
     -- one INSERT below contains the final populated original document.
     e.payload:=jsonb_build_object(special_field,'[]'::jsonb,'u',0); e.revision:=0;
   ELSIF e.removed OR e.revision>=9007199254740991 THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
   END IF;
   special_rows:=wf_revision_private.timeline_inbox_rows(special_key,e.payload);
   IF special_rows IS NULL THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   SELECT (ord-1)::int,x INTO special_pos,special_note FROM jsonb_array_elements(special_rows) WITH ORDINALITY q(x,ord) WHERE x->>'id'=target_id;
   IF kind='append_inbox_batch' THEN
     IF EXISTS(SELECT FROM jsonb_array_elements(p_change->'items') n JOIN jsonb_array_elements(special_rows) x
       ON n->>'id'=x->>'id') THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
     SELECT special_rows||jsonb_agg(jsonb_build_object('id',x->'id','t',x->'text') ORDER BY ord) INTO special_rows
       FROM jsonb_array_elements(p_change->'items') WITH ORDINALITY q(x,ord);
   ELSIF kind IN ('append_timeline','append_inbox') THEN
     IF FOUND THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
     special_note:=jsonb_build_object('id',target_id,'t',note_text);
     IF special_key='__timeline' THEN special_note:=special_note||jsonb_build_object('ts',to_char(statement_timestamp() AT TIME ZONE 'Asia/Tokyo','YYYY-MM-DD"T"HH24:MI'),'done',false,'loc',''); END IF;
     special_rows:=special_rows||jsonb_build_array(special_note);
   ELSE
     IF NOT FOUND THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
     retained:=jsonb_build_object('key',special_key,'record',special_note);
     IF kind IN ('delete_timeline','delete_inbox') THEN
       retained:=retained||jsonb_build_object('position',special_pos);
       special_rows:=special_rows-special_pos;
     ELSIF kind IN ('edit_timeline_text','edit_inbox_text') THEN
       IF special_note->'t'=p_change->'text' THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
       special_rows:=jsonb_set(special_rows,ARRAY[special_pos::text,'t'],p_change->'text',false);
     ELSIF kind='set_timeline_done' THEN
       IF coalesce(special_note->'done','false'::jsonb)=p_change->'on' THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
       special_rows:=jsonb_set(special_rows,ARRAY[special_pos::text,'done'],p_change->'on',true);
     ELSIF kind='set_inbox_day' THEN
       IF coalesce(special_note->>'day','')=note_day THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
       special_rows:=jsonb_set(special_rows,ARRAY[special_pos::text,'day'],p_change->'day',true);
     ELSIF kind IN ('set_inbox_loc','set_timeline_loc') THEN
       IF coalesce(special_note->>'loc','')=note_loc THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
       special_rows:=jsonb_set(special_rows,ARRAY[special_pos::text,'loc'],p_change->'loc',true);
     ELSE
       -- One transaction and one durable receipt, with a new destination
       -- identity derived from the original operation. Retain source record
       -- including unknown fields in the receipt, never discard it silently.
       SELECT * INTO special_other FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board
         AND x.item_key='__timeline' FOR UPDATE;
       special_other_new:=NOT FOUND;
       IF special_other_new THEN
         special_other.payload:='{"notes":[],"u":0}'::jsonb; special_other.revision:=0;
       ELSIF special_other.removed OR special_other.revision>=9007199254740991 THEN
         RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
       END IF;
       other_rows:=wf_revision_private.timeline_inbox_rows('__timeline',special_other.payload);
       IF other_rows IS NULL OR EXISTS(SELECT FROM jsonb_array_elements(other_rows) x WHERE x->>'id'=p_operation::text)
         OR NOT wf_revision_private.valid_inbox_day(coalesce(special_note->>'day','')) THEN
         RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
       END IF;
       special_note:=jsonb_build_object('id',p_operation::text,'t',special_note->>'t','ts',
          coalesce(nullif(special_note->>'day',''),to_char(statement_timestamp() AT TIME ZONE 'Asia/Tokyo','YYYY-MM-DD"T"HH24:MI')),
          'done',false,'loc',coalesce(special_note->>'loc',''));
       other_changed:=jsonb_set(jsonb_set(special_other.payload,'{notes}',other_rows||jsonb_build_array(special_note),false),'{u}',
         to_jsonb(greatest((special_other.payload->>'u')::bigint+1,floor(extract(epoch FROM statement_timestamp())*1000)::bigint)),true);
       special_rows:=special_rows-special_pos;
       retained:=retained||jsonb_build_object('destination',p_operation::text,'position',special_pos);
       IF NOT (CASE WHEN special_other_new THEN wf_revision_private.timeline_inbox_insert_ok('__timeline',other_changed)
         ELSE wf_revision_private.timeline_inbox_change_ok('__timeline',special_other.payload,other_changed) END)
         THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
     END IF;
   END IF;
   changed:=jsonb_set(jsonb_set(e.payload,ARRAY[special_field],special_rows,false),'{u}',
      to_jsonb(greatest((e.payload->>'u')::bigint+1,floor(extract(epoch FROM statement_timestamp())*1000)::bigint)),true);
   IF NOT (CASE WHEN special_new THEN wf_revision_private.timeline_inbox_insert_ok(special_key,changed)
     ELSE wf_revision_private.timeline_inbox_change_ok(special_key,e.payload,changed) END)
     THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   -- Both documents and clocks are now fully preflighted. Any failure
   -- after the first write raises so the whole transfer is rolled back.
   IF kind='move_inbox_to_timeline' THEN
     IF special_other_new THEN
       INSERT INTO public.weekly_focus_entries(user_id,board_id,item_key,payload,updated_at)
         VALUES(actor,p_board,'__timeline',other_changed,statement_timestamp()) RETURNING payload,revision INTO actual,next_version;
     ELSE
       UPDATE public.weekly_focus_entries x SET payload=other_changed,updated_at=statement_timestamp()
         WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key='__timeline' RETURNING x.payload,x.revision INTO actual,next_version;
     END IF;
     IF actual IS DISTINCT FROM other_changed OR next_version IS DISTINCT FROM special_other.revision+1 THEN RAISE EXCEPTION 'Timeline transfer not confirmed'; END IF;
   END IF;
   IF special_new THEN
     INSERT INTO public.weekly_focus_entries(user_id,board_id,item_key,payload,updated_at)
       VALUES(actor,p_board,special_key,changed,statement_timestamp()) RETURNING payload,revision INTO actual,next_version;
   ELSE
     UPDATE public.weekly_focus_entries x SET payload=changed,updated_at=statement_timestamp()
       WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key=special_key RETURNING x.payload,x.revision INTO actual,next_version;
   END IF;
   IF actual IS DISTINCT FROM changed OR next_version IS DISTINCT FROM e.revision+1 THEN RAISE EXCEPTION 'Timeline/Inbox record change not confirmed'; END IF;
 ELSIF kind IN ('set_routine_done','set_place_check','set_place_plan','reset_place_checks','answer_place_checkin') THEN
   activity_key:=(CASE WHEN kind='set_routine_done' THEN 'routine:' ELSE 'place:' END)||target_id;
   activity_now:=statement_timestamp() AT TIME ZONE 'Asia/Tokyo';
   SELECT x.payload INTO board_payload FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board
     AND x.item_key='__board' AND NOT x.removed FOR UPDATE;
   activity_def:=wf_revision_private.activity_definition(board_payload,activity_key);
   IF activity_def IS NULL THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   SELECT * INTO e FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key=activity_key FOR UPDATE;
   IF FOUND THEN
     IF e.removed OR e.revision>=9007199254740991 THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
     activity_base:=e.revision;activity_old:=e.payload;
   ELSE activity_base:=0;activity_old:='{}'::jsonb; END IF;
   IF activity_base<>(p_change->>'base')::bigint THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   changed:=wf_revision_private.activity_apply(activity_key,activity_def,activity_old,p_change,activity_now);
   IF changed IS NULL OR NOT wf_revision_private.activity_change_ok(activity_key,activity_def,activity_old,changed,activity_base,activity_now)
      THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   retained:=jsonb_build_object('key',activity_key,'previous',CASE WHEN activity_base=0 THEN NULL ELSE activity_old END,
     'previousPresent',activity_base<>0,'revision',activity_base);
   IF activity_base=0 THEN
     INSERT INTO public.weekly_focus_entries(user_id,board_id,item_key,payload,updated_at)
        VALUES(actor,p_board,activity_key,changed,statement_timestamp()) RETURNING payload,revision INTO actual,next_version;
   ELSE
     UPDATE public.weekly_focus_entries x SET payload=changed,updated_at=statement_timestamp()
        WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key=activity_key RETURNING x.payload,x.revision INTO actual,next_version;
   END IF;
   IF actual IS DISTINCT FROM changed OR next_version IS DISTINCT FROM activity_base+1 THEN RAISE EXCEPTION 'Routine/place activity not confirmed'; END IF;
 ELSIF kind IN ('create_board_extra','edit_board_extra','remove_board_link','append_routine_link','edit_routine_link','remove_routine_link','append_place_item','edit_place_item') THEN
   SELECT * INTO e FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board
     AND x.item_key='__board' AND NOT x.removed FOR UPDATE;
   IF NOT FOUND OR e.revision>=9007199254740991 THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   IF kind='create_board_extra' AND p_change->>'section' IN ('routines','places') AND EXISTS(
      SELECT FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board
      AND x.item_key=(CASE p_change->>'section' WHEN 'routines' THEN 'routine:' ELSE 'place:' END)||target_id)
     THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   changed:=wf_revision_private.extra_apply(e.payload,p_change);
   IF changed IS NULL OR NOT wf_revision_private.extra_change_ok(e.payload,changed)
      THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   SELECT x,(ord-1)::int INTO retained,pos FROM jsonb_array_elements(wf_revision_private.extra_rows(e.payload,p_change->>'section')) WITH ORDINALITY q(x,ord) WHERE x->>'id'=target_id;
   -- Preserve exact prior selected definition (including extensions), but
   -- do not copy any other section or routine/place state into the receipt.
   retained:=jsonb_build_object('section',p_change->>'section','id',target_id,'previous',retained,
      'previousPresent',(retained IS NOT NULL),'position',pos,'sectionPresent',(e.payload#>ARRAY['meta',p_change->>'section'] IS NOT NULL));
   UPDATE public.weekly_focus_entries x SET payload=changed,updated_at=statement_timestamp()
      WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key='__board' RETURNING x.payload,x.revision INTO actual,next_version;
   IF actual IS DISTINCT FROM changed OR next_version IS DISTINCT FROM e.revision+1 THEN RAISE EXCEPTION 'Board definition change not confirmed'; END IF;
 ELSIF kind IN ('create_wish','set_wish_shop','edit_wish_detail','set_wish_done','remove_wish') THEN
   SELECT * INTO e FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board
     AND x.item_key='__board' AND NOT x.removed FOR UPDATE;
   IF NOT FOUND OR e.revision>=9007199254740991 THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   changed:=wf_revision_private.wish_apply(e.payload,p_change,floor(extract(epoch FROM statement_timestamp())*1000)::bigint);
   IF changed IS NULL OR NOT wf_revision_private.wish_change_ok(e.payload,changed)
      THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   SELECT x,(ord-1)::int INTO retained,pos FROM jsonb_array_elements(wf_revision_private.wish_rows(e.payload)) WITH ORDINALITY q(x,ord) WHERE x->>'id'=target_id;
   -- The exact prior item, including its Cost link, stays in the private
   -- receipt; no other wish, wishFlow or board metadata is copied.
   retained:=jsonb_build_object('section','wish','id',target_id,'previous',retained,'previousPresent',(retained IS NOT NULL),
      'position',pos,'sectionPresent',(e.payload#>'{meta,wish}' IS NOT NULL));
   UPDATE public.weekly_focus_entries x SET payload=changed,updated_at=statement_timestamp()
      WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key='__board' RETURNING x.payload,x.revision INTO actual,next_version;
   IF actual IS DISTINCT FROM changed OR next_version IS DISTINCT FROM e.revision+1 THEN RAISE EXCEPTION 'Wishlist change not confirmed'; END IF;
 ELSIF kind IN ('rename_record_folder','remove_record_folder') THEN
   SELECT * INTO e FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board
     AND x.item_key='__board' AND NOT x.removed FOR UPDATE;
   IF NOT FOUND OR e.revision>=9007199254740991 THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   folder_plan:=wf_revision_private.record_folder_transition(actor,p_board,e.payload,p_change);
   IF folder_plan IS NULL THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   folder_destination:=CASE WHEN kind='rename_record_folder' THEN p_change->'name' ELSE 'null'::jsonb END;
   -- Preflight and lock every member before the first mutation. Capture
   -- only previous assignments and clocks, not old Vault/Chat contents.
   FOR folder_record IN SELECT x.* FROM public.weekly_focus_entries x
      WHERE x.user_id=actor AND x.board_id=p_board AND left(x.item_key,4) IN ('__v:','__c:')
        AND lower(x.payload#>>'{r,fold}')=target_id ORDER BY x.item_key FOR UPDATE LOOP
     record_clock:=greatest((folder_record.payload->>'u')::bigint+1,floor(extract(epoch FROM statement_timestamp())*1000)::bigint);
     folder_next:=wf_revision_private.record_folder_member_payload(folder_record.item_key,folder_record.payload,folder_destination,record_clock);
     IF folder_record.removed OR folder_record.revision>=9007199254740991 OR folder_next IS NULL
        THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
     folder_members:=folder_members||jsonb_build_array(jsonb_build_object('id',folder_record.item_key,
       'fold',folder_record.payload#>'{r,fold}','u',folder_record.payload->'u','revision',folder_record.revision));
   END LOOP;
   IF jsonb_array_length(folder_members)<>(p_change->>'active')::int+(p_change->>'trash')::int
      THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   retained:=jsonb_build_object('cfolders',e.payload#>'{meta,cfolders}','cfoldersPresent',(e.payload#>'{meta,cfolders}' IS NOT NULL),
     'cfoldHue',e.payload#>'{meta,cfoldHue}','cfoldHuePresent',(e.payload#>'{meta,cfoldHue}' IS NOT NULL),
     'members',folder_members);
   IF folder_plan IS DISTINCT FROM e.payload THEN
     UPDATE public.weekly_focus_entries x SET payload=folder_plan,updated_at=statement_timestamp()
       WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key='__board' RETURNING x.payload,x.revision INTO actual,next_version;
     IF actual IS DISTINCT FROM folder_plan OR next_version IS DISTINCT FROM e.revision+1
       THEN RAISE EXCEPTION 'Folder definition change not confirmed'; END IF;
   END IF;
   FOR folder_record IN SELECT x.* FROM public.weekly_focus_entries x
      WHERE x.user_id=actor AND x.board_id=p_board AND left(x.item_key,4) IN ('__v:','__c:')
        AND lower(x.payload#>>'{r,fold}')=target_id ORDER BY x.item_key FOR UPDATE LOOP
     record_clock:=greatest((folder_record.payload->>'u')::bigint+1,floor(extract(epoch FROM statement_timestamp())*1000)::bigint);
     folder_next:=wf_revision_private.record_folder_member_payload(folder_record.item_key,folder_record.payload,folder_destination,record_clock);
     IF folder_next IS NULL THEN RAISE EXCEPTION 'Folder member changed after preflight'; END IF;
     UPDATE public.weekly_focus_entries x SET payload=folder_next,updated_at=statement_timestamp()
       WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key=folder_record.item_key RETURNING x.payload,x.revision INTO actual,next_version;
     IF actual IS DISTINCT FROM folder_next OR next_version IS DISTINCT FROM folder_record.revision+1
       THEN RAISE EXCEPTION 'Folder member change not confirmed'; END IF;
   END LOOP;
   IF EXISTS(SELECT FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board
      AND left(x.item_key,4) IN ('__c:','__v:') AND lower(x.payload#>>'{r,fold}')=target_id)
      THEN RAISE EXCEPTION 'Folder member remained after transition'; END IF;
 ELSIF kind IN ('create_record_folder','set_record_folder_hue','swap_records') THEN
   SELECT * INTO e FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board
     AND x.item_key='__board' AND NOT x.removed FOR UPDATE;
   IF NOT FOUND OR e.revision>=9007199254740991 THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   changed:=wf_revision_private.record_layout_change(actor,p_board,e.payload,p_change);
   IF changed IS NULL OR changed=e.payload THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   order_field:=CASE WHEN kind='create_record_folder' THEN 'cfolders' WHEN kind='set_record_folder_hue' THEN 'cfoldHue'
     WHEN left(target_id,4)='__c:' THEN 'cord' ELSE 'vord' END;
   retained:=jsonb_build_object('field',order_field,'previous',e.payload#>ARRAY['meta',order_field],
     'previousPresent',(e.payload#>ARRAY['meta',order_field] IS NOT NULL));
   UPDATE public.weekly_focus_entries x SET payload=changed,updated_at=statement_timestamp()
     WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key='__board' RETURNING x.payload,x.revision INTO actual,next_version;
   IF actual IS DISTINCT FROM changed OR next_version IS DISTINCT FROM e.revision+1 THEN RAISE EXCEPTION 'Record layout change not confirmed'; END IF;
 ELSIF kind IN ('create_chat','create_vault','import_tapal') THEN
   record_prefix:=left(target_id,4);
   order_field:=CASE WHEN record_prefix='__c:' THEN 'cord' ELSE 'vord' END;
   SELECT * INTO e FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board
     AND x.item_key='__board' AND NOT x.removed FOR UPDATE;
   IF NOT FOUND OR e.revision>=9007199254740991 THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   record_list:=wf_revision_private.record_create_order(actor,p_board,record_prefix,e.payload,NULL);
   IF record_list IS NULL OR record_list ? substr(target_id,5)
      OR EXISTS(SELECT FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key=target_id)
      THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   IF kind='import_tapal' AND wf_revision_private.tapal_source_conflict(actor,p_board,p_change->'source',NULL)
     THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   record_clock:=floor(extract(epoch FROM statement_timestamp())*1000)::bigint;
   new_record:=wf_revision_private.record_new_payload(p_change,record_clock);
   IF new_record IS NULL THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   changed:=jsonb_set(e.payload,ARRAY['meta',order_field],record_list||jsonb_build_array(substr(target_id,5)),true);
   retained:=jsonb_build_object('id',target_id,'orderField',order_field,'previousOrder',record_list,
     'previousPresent',(e.payload#>ARRAY['meta',order_field] IS NOT NULL));
   INSERT INTO public.weekly_focus_entries AS x(user_id,board_id,item_key,payload,updated_at)
     VALUES(actor,p_board,target_id,new_record,statement_timestamp()) RETURNING x.payload,x.revision INTO actual,next_version;
   IF actual IS DISTINCT FROM new_record OR next_version IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'New record not confirmed'; END IF;
   UPDATE public.weekly_focus_entries x SET payload=changed,updated_at=statement_timestamp()
     WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key='__board' RETURNING x.payload,x.revision INTO actual,next_version;
   IF actual IS DISTINCT FROM changed OR next_version IS DISTINCT FROM e.revision+1 THEN RAISE EXCEPTION 'New record order not confirmed'; END IF;
 ELSIF kind='refresh_tapal' THEN
   SELECT x.payload INTO board_payload FROM public.weekly_focus_entries x
     WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key='__board' AND NOT x.removed FOR UPDATE;
   IF wf_revision_private.record_create_order(actor,p_board,'__v:',board_payload,NULL) IS NULL
      OR wf_revision_private.tapal_source_conflict(actor,p_board,p_change->'source',target_id)
      THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   SELECT * INTO e FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board
     AND x.item_key=target_id AND NOT x.removed FOR UPDATE;
   IF NOT FOUND OR e.revision>=9007199254740991 OR NOT wf_revision_private.record_ready(target_id,e.payload,board_payload)
      OR (e.payload#>'{r,u}' IS NOT NULL AND (jsonb_typeof(e.payload#>'{r,u}') IS DISTINCT FROM 'number'
        OR e.payload#>>'{r,u}' !~ '^[0-9]{1,16}$' OR e.payload#>'{r,u}'>='9007199254740991'::jsonb))
      THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   record_clock:=greatest((e.payload->>'u')::bigint+1,coalesce((e.payload#>>'{r,u}')::bigint+1,1),
      floor(extract(epoch FROM statement_timestamp())*1000)::bigint);
   changed:=wf_revision_private.tapal_refresh(target_id,e.payload,p_change->'source',record_clock);
   IF changed IS NULL OR NOT wf_revision_private.record_change_ok(target_id,e.payload,changed)
      THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   retained:=jsonb_build_object('id',target_id,'u',e.payload->'u','recordU',e.payload#>'{r,u}');
   UPDATE public.weekly_focus_entries x SET payload=changed,updated_at=statement_timestamp()
     WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key=target_id RETURNING x.payload,x.revision INTO actual,next_version;
   IF actual IS DISTINCT FROM changed OR next_version IS DISTINCT FROM e.revision+1 THEN RAISE EXCEPTION 'Tapal refresh not confirmed'; END IF;
 ELSIF kind IN ('restore_record','trash_record','set_chat_star','edit_record') THEN
   SELECT * INTO e FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board
     AND x.item_key=target_id AND NOT x.removed FOR UPDATE;
   IF NOT FOUND OR e.revision>=9007199254740991 THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   SELECT x.payload INTO board_payload FROM public.weekly_focus_entries x
     WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key='__board' AND NOT x.removed;
   IF NOT wf_revision_private.record_ready(target_id,e.payload,board_payload) THEN
     RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
   END IF;
   IF kind='restore_record' THEN
     IF NOT wf_revision_private.record_trashed(e.payload) THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
     retained:=jsonb_build_object('id',target_id,'del',e.payload->'del','u',e.payload->'u');
     changed:=e.payload-'del';
   ELSIF kind='trash_record' THEN
     IF wf_revision_private.record_trashed(e.payload) THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
     edit_clock:=greatest((e.payload->>'u')::bigint+1,floor(extract(epoch FROM statement_timestamp())*1000)::bigint);
     IF edit_clock>=9007199254740991 THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
     retained:=jsonb_build_object('id',target_id,'previousDel',e.payload->'del','previousPresent',(e.payload ? 'del'),'u',e.payload->'u');
     changed:=jsonb_set(e.payload,'{del}',to_jsonb(edit_clock),true);
   ELSIF kind='edit_record' THEN
     edit_path:=wf_revision_private.record_edit_path(target_id,e.payload,edit_field);
     IF edit_path IS NULL OR coalesce(e.payload#>>edit_path,'')=p_change->>'value' THEN
       RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
     END IF;
     edit_value:=wf_revision_private.record_edit_value(edit_field,p_change->'value');
     edit_clock:=greatest((e.payload->>'u')::bigint+1,coalesce((e.payload#>>'{r,u}')::bigint+1,1),
       floor(extract(epoch FROM statement_timestamp())*1000)::bigint);
     IF edit_clock>=9007199254740991 THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
     retained:=jsonb_build_object('id',target_id,'field',edit_field,'previous',e.payload#>edit_path,
       'previousPresent',(e.payload#>edit_path IS NOT NULL),'u',e.payload->'u','recordU',e.payload#>'{r,u}');
     changed:=CASE WHEN edit_field='hue' AND edit_value='null'::jsonb THEN e.payload#-edit_path
       ELSE jsonb_set(e.payload,edit_path,edit_value,true) END;
     changed:=jsonb_set(changed,'{r,u}',to_jsonb(edit_clock),true);
   ELSE
     IF wf_revision_private.record_trashed(e.payload) OR coalesce(e.payload#>'{r,star}','false'::jsonb)=p_change->'on' THEN
       RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
     END IF;
     retained:=jsonb_build_object('id',target_id,'star',e.payload#>'{r,star}','u',e.payload->'u');
     changed:=jsonb_set(e.payload,'{r,star}',p_change->'on',true);
   END IF;
   changed:=jsonb_set(changed,'{u}',to_jsonb(CASE WHEN kind IN ('edit_record','trash_record') THEN edit_clock ELSE greatest((e.payload->>'u')::bigint+1,
      floor(extract(epoch FROM statement_timestamp())*1000)::bigint) END),true);
   IF NOT wf_revision_private.record_change_ok(target_id,e.payload,changed) THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   UPDATE public.weekly_focus_entries x SET payload=changed,updated_at=statement_timestamp()
     WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key=target_id RETURNING x.payload,x.revision INTO actual,next_version;
   IF actual IS DISTINCT FROM changed OR next_version IS DISTINCT FROM e.revision+1 THEN RAISE EXCEPTION 'Record change not confirmed'; END IF;
 ELSIF kind IN ('set_lead','add_goal_link','attach_goal_chat','set_link_off','edit_goal_link','remove_goal_link') THEN
   SELECT * INTO e FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board
     AND x.item_key='__board' AND NOT x.removed FOR UPDATE;
   IF NOT FOUND OR e.revision>=9007199254740991 THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   names:=wf_revision_private.goal_names(e.payload);
   IF names IS NULL THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   SELECT (ord-1)::integer INTO pos FROM jsonb_array_elements(names) WITH ORDINALITY rows(x,ord) WHERE x->>'id'=target_id;
   IF NOT FOUND THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   IF kind='set_lead' THEN
     leads:=wf_revision_private.goal_leads(e.payload);
     IF leads IS NULL OR (target_item IS NULL AND NOT (leads ? target_id))
       OR (target_item IS NOT NULL AND (leads->>target_id=target_item OR NOT EXISTS(
         SELECT FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board
         AND x.item_key=target_item AND NOT x.removed AND wf_revision_private.mixed_completion_ready(actor,p_board,target_item)
         AND wf_revision_private.association_ids(x.payload->'goals') ? target_id))) THEN
       RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
     END IF;
     retained:=jsonb_build_object('goal',target_id,'previousLead',leads->target_id);
     changed:=jsonb_set(e.payload,'{meta,fgLead}',CASE WHEN target_item IS NULL THEN leads-target_id
       ELSE leads||jsonb_build_object(target_id,target_item) END,true);
   ELSE
     links:=coalesce(e.payload#>ARRAY['meta','goals',pos::text,'links'],'[]'::jsonb);
     link_rows:=wf_revision_private.goal_links(links);
     IF link_rows IS NULL THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
     IF kind='attach_goal_chat' THEN
       -- The committed receipt has already been checked above. A replay
       -- never depends on whether this source was later edited or trashed.
       IF wf_revision_private.record_create_order(actor,p_board,'__c:',e.payload,NULL) IS NULL THEN
         RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
       END IF;
       SELECT * INTO source_chat FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board
         AND x.item_key=source_key AND NOT x.removed FOR SHARE;
       IF NOT FOUND OR source_chat.revision IS DISTINCT FROM (p_change->>'sourceRevision')::bigint
          OR NOT wf_revision_private.record_ready(source_key,source_chat.payload,e.payload) THEN
         RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
       END IF;
       source_link:=wf_revision_private.goal_chat_link(source_key,source_chat.payload,link_id);
       IF source_link IS NULL OR EXISTS(SELECT FROM jsonb_array_elements(links) l
          WHERE l->>'id'=link_id OR l->'url'=source_link->'url' OR l->'cid'=source_link->'cid') THEN
         RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
       END IF;
       retained:=jsonb_build_object('goal',target_id,'source',source_key,'sourceRevision',source_chat.revision);
       links:=links||jsonb_build_array(source_link);
     ELSIF kind='add_goal_link' THEN
       IF EXISTS(SELECT FROM jsonb_array_elements(link_rows) l WHERE l->>'id'=link_id OR l->>'url'=link_url) THEN
         RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
       END IF;
       links:=links||jsonb_build_array(jsonb_build_object('id',link_id,'kind','web','t',new_name,'url',link_url));
     ELSE
       SELECT (ord-1)::integer INTO link_pos FROM jsonb_array_elements(link_rows) WITH ORDINALITY rows(l,ord)
         WHERE l->>'id'=link_id;
       IF NOT FOUND THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
       retained:=links->link_pos;
       IF kind='remove_goal_link' THEN
         retained:=jsonb_build_object('goal',target_id,'position',link_pos,'link',retained);
         links:=links-link_pos;
       ELSIF kind='edit_goal_link' THEN
         links:=wf_revision_private.goal_link_edit(links,link_pos,p_change->'name',p_change->'url');
         IF links IS NULL THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
       ELSE
         IF coalesce((links->link_pos)->'off','false'::jsonb) IS NOT DISTINCT FROM p_change->'off'
           THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
         links:=jsonb_set(links,ARRAY[link_pos::text,'off'],p_change->'off',true);
       END IF;
     END IF;
     changed:=jsonb_set(e.payload,ARRAY['meta','goals',pos::text,'links'],links,true);
   END IF;
   IF NOT (wf_revision_private.goal_aux_change_ok(e.payload,changed)
      OR wf_revision_private.goal_chat_attachment_ok(actor,p_board,e.payload,changed)) THEN
     RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
   END IF;
   UPDATE public.weekly_focus_entries x SET payload=changed,updated_at=statement_timestamp()
     WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key='__board' RETURNING x.payload,x.revision INTO actual,next_version;
   IF actual IS DISTINCT FROM changed OR next_version IS DISTINCT FROM e.revision+1 THEN RAISE EXCEPTION 'Goal detail change not confirmed'; END IF;
 ELSIF kind='set_group_archived' THEN
   on_value:=(p_change->>'on')::boolean;
   SELECT * INTO g FROM public.weekly_focus_groups x WHERE x.user_id=actor AND x.board_id=p_board AND x.id=target_id FOR UPDATE;
   IF NOT FOUND OR NOT wf_revision_private.group_transition_ready(actor,p_board,target_id,on_value) THEN
     RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
   END IF;
   archive_at:=CASE WHEN on_value THEN statement_timestamp() ELSE NULL END;
   retained:=to_jsonb(g);
   changed:=to_jsonb(g)||jsonb_build_object('archived_at',archive_at,'updated_at',statement_timestamp());
   UPDATE public.weekly_focus_groups x SET archived_at=archive_at,updated_at=statement_timestamp()
     WHERE x.user_id=actor AND x.board_id=p_board AND x.id=target_id RETURNING to_jsonb(x) INTO actual;
   IF actual IS DISTINCT FROM changed THEN RAISE EXCEPTION 'Group archive transition not confirmed'; END IF;
 ELSIF kind IN ('rename_goal','create_goal') THEN
   SELECT * INTO e FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board
     AND x.item_key='__board' AND NOT x.removed FOR UPDATE;
   IF NOT FOUND OR e.revision>=9007199254740991 THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   names:=wf_revision_private.goal_names(e.payload);
   IF names IS NULL OR EXISTS(SELECT FROM jsonb_array_elements(names) x
       WHERE x->>'id'<>target_id AND lower(x->>'name')=lower(new_name)) THEN
     RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
   END IF;
   IF kind='rename_goal' THEN
     SELECT (ord-1)::integer INTO pos FROM jsonb_array_elements(names) WITH ORDINALITY AS rows(x,ord)
       WHERE x->>'id'=target_id AND x->>'name'<>new_name;
     IF NOT FOUND THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
     changed:=jsonb_set(e.payload,ARRAY['meta','goals',pos::text,'name'],to_jsonb(new_name),false);
   ELSE
     -- No adoption of existing/dangling identities; append without altering
     -- legacy goal order, unknown fields or links.
     IF EXISTS(SELECT FROM jsonb_array_elements(names) x WHERE x->>'id'=target_id)
        OR EXISTS(SELECT FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board
          AND (x.payload->'goals') ? target_id)
        OR coalesce(e.payload#>'{meta,fgLead}','{}'::jsonb) ? target_id
        OR EXISTS(SELECT FROM jsonb_array_elements(coalesce(e.payload#>'{meta,goals}','[]'::jsonb)) x
          WHERE x->>'ord' IS NOT NULL AND (jsonb_typeof(x->'ord')<>'number' OR x->>'ord' !~ '^-?[0-9]{1,15}$')) THEN
       RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
     END IF;
     SELECT greatest(0,coalesce(max((x->>'ord')::bigint),0))+1 INTO ord_next
       FROM jsonb_array_elements(coalesce(e.payload#>'{meta,goals}','[]'::jsonb)) x;
     changed:=jsonb_set(e.payload,'{meta,goals}',coalesce(e.payload#>'{meta,goals}','[]'::jsonb)||
       jsonb_build_array(jsonb_build_object('id',target_id,'name',new_name,'ord',ord_next)),true);
   END IF;
   UPDATE public.weekly_focus_entries x SET payload=changed,updated_at=statement_timestamp()
     WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key='__board'
     RETURNING x.payload,x.revision INTO actual,next_version;
   IF actual IS DISTINCT FROM changed OR next_version IS DISTINCT FROM e.revision+1 THEN RAISE EXCEPTION 'Goal rename not confirmed'; END IF;
 ELSIF kind='rename_group' THEN
   SELECT * INTO g FROM public.weekly_focus_groups x WHERE x.user_id=actor AND x.board_id=p_board AND x.id=target_id FOR UPDATE;
   IF NOT FOUND OR g.name=new_name OR EXISTS(SELECT FROM public.weekly_focus_groups x WHERE x.user_id=actor
       AND x.board_id=p_board AND x.id<>target_id AND lower(x.name)=lower(new_name)) THEN
     RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
   END IF;
   changed:=to_jsonb(g)||jsonb_build_object('name',new_name,'updated_at',statement_timestamp());
   UPDATE public.weekly_focus_groups x SET name=new_name,updated_at=statement_timestamp()
     WHERE x.user_id=actor AND x.board_id=p_board AND x.id=target_id RETURNING to_jsonb(x) INTO actual;
   IF actual IS DISTINCT FROM changed THEN RAISE EXCEPTION 'Group rename not confirmed'; END IF;
 ELSIF kind='create_group' THEN
   IF EXISTS(SELECT FROM public.weekly_focus_groups x WHERE x.user_id=actor AND x.board_id=p_board
     AND (x.id=target_id OR lower(x.name)=lower(new_name)))
      OR EXISTS(SELECT FROM public.weekly_focus_group_apps x WHERE x.user_id=actor AND x.board_id=p_board AND x.group_id=target_id) THEN
     RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
   END IF;
   SELECT greatest(0,coalesce(max(x.ord),0))::bigint+1 INTO ord_next FROM public.weekly_focus_groups x
     WHERE x.user_id=actor AND x.board_id=p_board;
   IF ord_next>2147483647 THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
   INSERT INTO public.weekly_focus_groups(user_id,board_id,id,name,ord,created_at,updated_at)
     VALUES(actor,p_board,target_id,new_name,ord_next,statement_timestamp(),statement_timestamp()) RETURNING * INTO g;
   IF NOT FOUND OR (g.user_id,g.board_id,g.id,g.name,g.ord) IS DISTINCT FROM (actor,p_board,target_id,new_name,ord_next::int)
      OR g.focus IS DISTINCT FROM false OR g.note IS NOT NULL OR g.hue IS NOT NULL OR g.archived_at IS NOT NULL THEN
     RAISE EXCEPTION 'Group creation not confirmed';
   END IF;
 ELSE
   on_value:=(p_change->>'on')::boolean;
   SELECT * INTO e FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board
     AND x.item_key=target_item AND NOT x.removed FOR UPDATE;
   IF NOT FOUND OR NOT wf_revision_private.mixed_completion_ready(actor,p_board,target_item) THEN
     RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
   END IF;
   IF kind='set_goal' THEN
     SELECT x.payload INTO board_payload FROM public.weekly_focus_entries x WHERE x.user_id=actor AND x.board_id=p_board
       AND x.item_key='__board' AND NOT x.removed;
     names:=wf_revision_private.goal_names(board_payload);
     ids:=wf_revision_private.association_ids(e.payload->'goals');
     IF names IS NULL OR NOT EXISTS(SELECT FROM jsonb_array_elements(names) x WHERE x->>'id'=target_id)
        OR ids IS NULL OR jsonb_typeof(e.payload) IS DISTINCT FROM 'object'
        OR e.revision>=9007199254740991 OR (ids ? target_id)=on_value
        OR (NOT on_value AND (jsonb_typeof(coalesce(board_payload#>'{meta,fgLead}','{}'::jsonb)) IS DISTINCT FROM 'object'
            OR board_payload#>ARRAY['meta','fgLead',target_id]=to_jsonb(target_item))) THEN
       RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
     END IF;
     IF NOT on_value THEN retained:=jsonb_build_object('item',target_item,'goals',ids); END IF;
     changed:=jsonb_set(e.payload,'{goals}',CASE WHEN on_value THEN ids||jsonb_build_array(target_id) ELSE ids-target_id END,true);
     UPDATE public.weekly_focus_entries x SET payload=changed,updated_at=statement_timestamp()
       WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key=target_item RETURNING x.payload,x.revision INTO actual,next_version;
     IF actual IS DISTINCT FROM changed OR next_version IS DISTINCT FROM e.revision+1 THEN RAISE EXCEPTION 'Goal association not confirmed'; END IF;
   ELSE
     -- Never archive, delete a group, or hide a project by removing its
     -- final live group when archived associations would remain.
     IF NOT EXISTS(SELECT FROM public.weekly_focus_groups x WHERE x.user_id=actor AND x.board_id=p_board
         AND x.id=target_id AND x.archived_at IS NULL) THEN
       RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
     END IF;
     SELECT * INTO member FROM public.weekly_focus_group_apps x WHERE x.user_id=actor AND x.board_id=p_board
       AND x.item_key=target_item AND x.group_id=target_id;
     IF FOUND=on_value THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
     IF on_value THEN
       INSERT INTO public.weekly_focus_group_apps(user_id,board_id,item_key,group_id,updated_at)
         VALUES(actor,p_board,target_item,target_id,statement_timestamp()) RETURNING * INTO member;
       IF NOT FOUND OR (member.user_id,member.board_id,member.item_key,member.group_id) IS DISTINCT FROM (actor,p_board,target_item,target_id) THEN
         RAISE EXCEPTION 'Group association not confirmed';
       END IF;
     ELSE
       IF EXISTS(SELECT FROM public.weekly_focus_group_apps x WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key=target_item AND x.group_id<>target_id)
          AND NOT EXISTS(SELECT FROM public.weekly_focus_group_apps x JOIN public.weekly_focus_groups y ON (y.user_id,y.board_id,y.id)=(x.user_id,x.board_id,x.group_id)
            WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key=target_item AND x.group_id<>target_id AND y.archived_at IS NULL) THEN
         RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
       END IF;
       -- Never allow an unreviewed incoming foreign key to cascade an
       -- association removal into another table.
       IF EXISTS(SELECT FROM pg_constraint c WHERE c.contype='f'
          AND c.confrelid='public.weekly_focus_group_apps'::regclass) THEN
         RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
       END IF;
       retained:=to_jsonb(member);
       DELETE FROM public.weekly_focus_group_apps x WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key=target_item AND x.group_id=target_id
         RETURNING to_jsonb(x) INTO actual;
       IF actual IS DISTINCT FROM retained OR EXISTS(SELECT FROM public.weekly_focus_group_apps x WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key=target_item AND x.group_id=target_id) THEN
         RAISE EXCEPTION 'Group association removal not confirmed';
       END IF;
     END IF;
   END IF;
 END IF;
 UPDATE wf_revision_private.inventory i SET revision=i.revision+1
   WHERE i.user_id=actor AND i.board_id=p_board RETURNING i.revision INTO next_version;
 IF next_version IS DISTINCT FROM p_base+1 THEN RAISE EXCEPTION 'Ancillary revision not confirmed'; END IF;
 IF NOT sphere_receipt THEN
   INSERT INTO wf_revision_private.receipts(user_id,board_id,epoch,item_key,operation,intent,applied_revision,retained)
     VALUES(actor,p_board,p_epoch,'__ancillary',p_operation,intent,next_version,retained);
 END IF;
 RETURN QUERY SELECT 'applied'::text,next_version;
END $$;
REVOKE ALL ON FUNCTION wf_revision_private.change_ancillary(text,uuid,uuid,bigint,jsonb) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION wf_revision_private.change_ancillary(text,uuid,uuid,bigint,jsonb) OWNER TO wf_revision_writer;

CREATE FUNCTION public.wf_rev_read_ancillary(p_board text)
RETURNS TABLE(owner_id uuid,board_id text,epoch uuid,revision bigint,payload jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT * FROM wf_revision_private.read_ancillary(p_board)
$$;
REVOKE ALL ON FUNCTION public.wf_rev_read_ancillary(text) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_read_ancillary(text) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_read_ancillary(text) TO authenticated;

CREATE FUNCTION public.wf_rev_change_ancillary(p_board text,p_epoch uuid,p_operation uuid,p_base bigint,p_change jsonb)
RETURNS TABLE(status text,version bigint) LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT * FROM wf_revision_private.change_ancillary(p_board,p_epoch,p_operation,p_base,p_change)
$$;
REVOKE ALL ON FUNCTION public.wf_rev_change_ancillary(text,uuid,uuid,bigint,jsonb) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_change_ancillary(text,uuid,uuid,bigint,jsonb) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_change_ancillary(text,uuid,uuid,bigint,jsonb) TO authenticated;

CREATE FUNCTION public.wf_rev_read_scope(p_board text)
RETURNS TABLE(owner_id uuid,board_id text,epoch uuid,protocol integer,mode text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT * FROM wf_revision_private.read_scope(p_board)
$$;
REVOKE ALL ON FUNCTION public.wf_rev_read_scope(text) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_read_scope(text) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_read_scope(text) TO authenticated;

CREATE FUNCTION public.wf_rev_read_mount(p_board text)
RETURNS TABLE(owner_id uuid,board_id text,epoch uuid,protocol integer) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT * FROM wf_revision_private.read_mount(p_board)
$$;
REVOKE ALL ON FUNCTION public.wf_rev_read_mount(text) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_read_mount(text) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_read_mount(text) TO authenticated;
CREATE FUNCTION public.wf_rev_list_mount_boards()
RETURNS TABLE(board_id text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT * FROM wf_revision_private.list_mount_boards()
$$;
REVOKE ALL ON FUNCTION public.wf_rev_list_mount_boards() FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_list_mount_boards() OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_list_mount_boards() TO authenticated;
CREATE FUNCTION public.wf_rev_read_lifecycle(p_board text)
RETURNS TABLE(epoch uuid,revision bigint,payload jsonb) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT * FROM wf_revision_private.read_lifecycle(p_board)
$$;
REVOKE ALL ON FUNCTION public.wf_rev_read_lifecycle(text) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_read_lifecycle(text) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_read_lifecycle(text) TO authenticated;
CREATE FUNCTION public.wf_rev_read_entry(p_board text,p_item text)
RETURNS TABLE(epoch uuid,revision bigint,payload jsonb) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT * FROM wf_revision_private.read_entry(p_board,p_item)
$$;
REVOKE ALL ON FUNCTION public.wf_rev_read_entry(text,text) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_read_entry(text,text) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_read_entry(text,text) TO authenticated;
CREATE FUNCTION public.wf_rev_complete(p_board text,p_item text,p_epoch uuid,p_operation uuid,p_base bigint,p_sub text,p_done boolean)
RETURNS TABLE(status text,version bigint) LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT * FROM wf_revision_private.complete(p_board,p_item,p_epoch,p_operation,p_base,p_sub,p_done)
$$;
REVOKE ALL ON FUNCTION public.wf_rev_complete(text,text,uuid,uuid,bigint,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_complete(text,text,uuid,uuid,bigint,text,boolean) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_complete(text,text,uuid,uuid,bigint,text,boolean) TO authenticated;
CREATE FUNCTION public.wf_rev_edit_task(p_board text,p_item text,p_epoch uuid,p_operation uuid,p_base bigint,p_sub text,p_change jsonb)
RETURNS TABLE(status text,version bigint) LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT * FROM wf_revision_private.edit_task(p_board,p_item,p_epoch,p_operation,p_base,p_sub,p_change)
$$;
REVOKE ALL ON FUNCTION public.wf_rev_edit_task(text,text,uuid,uuid,bigint,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_edit_task(text,text,uuid,uuid,bigint,text,jsonb) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_edit_task(text,text,uuid,uuid,bigint,text,jsonb) TO authenticated;
CREATE FUNCTION public.wf_rev_edit_advanced(p_board text,p_item text,p_epoch uuid,p_operation uuid,p_base bigint,p_sub text,p_change jsonb)
RETURNS TABLE(status text,version bigint) LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT * FROM wf_revision_private.edit_advanced(p_board,p_item,p_epoch,p_operation,p_base,p_sub,p_change)
$$;
REVOKE ALL ON FUNCTION public.wf_rev_edit_advanced(text,text,uuid,uuid,bigint,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_edit_advanced(text,text,uuid,uuid,bigint,text,jsonb) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_edit_advanced(text,text,uuid,uuid,bigint,text,jsonb) TO authenticated;
CREATE FUNCTION public.wf_rev_change_lifecycle(p_board text,p_epoch uuid,p_operation uuid,p_base bigint,p_change jsonb)
RETURNS TABLE(status text,version bigint) LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT * FROM wf_revision_private.change_lifecycle(p_board,p_epoch,p_operation,p_base,p_change)
$$;
REVOKE ALL ON FUNCTION public.wf_rev_change_lifecycle(text,uuid,uuid,bigint,jsonb) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_change_lifecycle(text,uuid,uuid,bigint,jsonb) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_change_lifecycle(text,uuid,uuid,bigint,jsonb) TO authenticated;
CREATE FUNCTION public.wf_rev_apply_roadmap(p_board text,p_epoch uuid,p_seq text,p_item text,p_sub text,p_base bigint,p_kind text)
RETURNS TABLE(status text,version bigint,at timestamptz) LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT * FROM wf_revision_private.apply_roadmap(p_board,p_epoch,p_seq,p_item,p_sub,p_base,p_kind)
$$;
REVOKE ALL ON FUNCTION public.wf_rev_apply_roadmap(text,uuid,text,text,text,bigint,text) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.wf_rev_apply_roadmap(text,uuid,text,text,text,bigint,text) OWNER TO wf_revision_writer;
GRANT EXECUTE ON FUNCTION public.wf_rev_apply_roadmap(text,uuid,text,text,text,bigint,text) TO authenticated;

-- No trusted CC credential, live inbox population, or enrollment entrypoint.
-- Remove platform-added default API privileges before commit.
REVOKE ALL ON ALL TABLES IN SCHEMA wf_revision_private FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA wf_revision_private FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION wf_revision_private.enrolled(uuid,text),wf_revision_private.ordinary_retired(uuid,text) TO authenticated,service_role;
REVOKE CREATE ON SCHEMA public,wf_revision_private FROM wf_revision_writer;
DO $verify$
BEGIN
 IF EXISTS(SELECT FROM wf_revision_private.enrollment) OR EXISTS(SELECT FROM wf_revision_private.inventory)
    OR EXISTS(SELECT FROM wf_revision_private.receipts) OR EXISTS(SELECT FROM wf_revision_private.roadmap_requests)
    OR EXISTS(SELECT FROM wf_revision_private.ordinary_boards) THEN
   RAISE EXCEPTION 'Initial installation must be empty';
 END IF;
 IF pg_has_role('authenticated','wf_revision_writer','MEMBER') OR pg_has_role('anon','wf_revision_writer','MEMBER')
    OR pg_has_role('authenticator','wf_revision_writer','MEMBER') OR pg_has_role('service_role','wf_revision_writer','MEMBER') THEN
   RAISE EXCEPTION 'Writer role membership is unsafe';
 END IF;
END $verify$;
COMMIT;
