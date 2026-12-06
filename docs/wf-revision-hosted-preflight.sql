-- A2B-11 REVIEW ONLY. Catalog and aggregate coverage, not a migration.
-- Run only in a separately authorized readiness session. No user names,
-- board names, task titles, tokens or payloads are returned.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY;
SET LOCAL search_path=pg_catalog;
SET LOCAL statement_timeout='30s';
SET LOCAL lock_timeout='3s';
SELECT md5(jsonb_build_object(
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
 )::text) AS catalog_fingerprint;
SELECT c.relname,c.relrowsecurity,c.relforcerowsecurity,pg_get_userbyid(c.relowner) AS owner_role,
 has_table_privilege('authenticated',c.oid,'TRUNCATE') AS authenticated_truncate
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname IN ('weekly_focus_entries','weekly_focus_inventory','weekly_focus_groups','weekly_focus_group_apps','weekly_focus_history')
ORDER BY c.relname;
SELECT c.relname,t.tgname,t.tgenabled,pg_get_userbyid(p.proowner) AS function_owner,p.prosecdef,
 md5(pg_get_functiondef(p.oid)) AS definition_md5,pg_get_triggerdef(t.oid) AS trigger_definition
FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
JOIN pg_proc p ON p.oid=t.tgfoid WHERE n.nspname='public' AND NOT t.tgisinternal
 AND c.relname IN ('weekly_focus_entries','weekly_focus_inventory','weekly_focus_groups','weekly_focus_group_apps')
ORDER BY c.relname,t.tgname;
WITH RECURSIVE boards AS (
 SELECT user_id,board_id FROM public.weekly_focus_inventory
 UNION SELECT user_id,board_id FROM public.weekly_focus_entries
 UNION SELECT user_id,board_id FROM public.weekly_focus_groups
 UNION SELECT user_id,board_id FROM public.weekly_focus_group_apps
), inventory_arrays AS (
 SELECT i.user_id,i.board_id,a.kind,a.items FROM public.weekly_focus_inventory i
 CROSS JOIN LATERAL (VALUES ('app',i.apps),('study',i.study),('office',i.office)) a(kind,items)
), cards AS (
 SELECT a.user_id,a.board_id,a.kind,n.card,n.card->>'id' AS id
 FROM inventory_arrays a CROSS JOIN LATERAL jsonb_array_elements(
   CASE WHEN jsonb_typeof(a.items)='array' THEN a.items ELSE '[]'::jsonb END) n(card)
), valid_cards AS (
 SELECT * FROM cards c WHERE jsonb_typeof(c.card)='object'
   AND jsonb_typeof(c.card->'id')='string' AND c.id ~ ('^'||c.kind||':.+
ROLLBACK;
)
   AND jsonb_typeof(c.card->'name')='string' AND c.card->>'name' ~ '[^[:space:]]'
   AND jsonb_typeof(c.card->'group')='string' AND c.card->>'group' ~ '[^[:space:]]'
), project_entries AS (
 SELECT user_id,board_id,item_key,payload FROM public.weekly_focus_entries
 WHERE item_key ~ '^(app|study|office):.+
ROLLBACK;

), task_rows AS (
 SELECT e.user_id,e.board_id,e.item_key,n.task,n.task->>'id' AS id,n.task->>'parentId' AS parent
 FROM project_entries e CROSS JOIN LATERAL jsonb_array_elements(
   CASE WHEN jsonb_typeof(e.payload->'subtasks')='array' THEN e.payload->'subtasks' ELSE '[]'::jsonb END) n(task)
), graph_nodes AS (
 SELECT DISTINCT user_id,board_id,item_key,id,parent FROM task_rows
 WHERE jsonb_typeof(task->'id')='string' AND id<>''
   AND (parent IS NULL OR (jsonb_typeof(task->'parentId')='string' AND parent<>''))
), reachable(user_id,board_id,item_key,id) AS (
 SELECT user_id,board_id,item_key,id FROM graph_nodes WHERE parent IS NULL
 UNION
 SELECT n.user_id,n.board_id,n.item_key,n.id FROM graph_nodes n JOIN reachable r
 ON (n.user_id,n.board_id,n.item_key,n.parent)=(r.user_id,r.board_id,r.item_key,r.id)
), coverage AS (
 SELECT b.*,
  EXISTS(SELECT FROM public.weekly_focus_inventory i WHERE (i.user_id,i.board_id)=(b.user_id,b.board_id)) AS has_inventory,
  EXISTS(SELECT FROM public.weekly_focus_entries e WHERE (e.user_id,e.board_id)=(b.user_id,b.board_id)
     AND e.item_key !~ '^(app|study|office):.+
ROLLBACK;
) AS non_project,
  EXISTS(SELECT FROM public.weekly_focus_groups g WHERE (g.user_id,g.board_id)=(b.user_id,b.board_id))
   OR EXISTS(SELECT FROM public.weekly_focus_group_apps g WHERE (g.user_id,g.board_id)=(b.user_id,b.board_id)) AS groups,
  EXISTS(SELECT FROM public.weekly_focus_entries e CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(e.payload->'subtasks')='array' THEN e.payload->'subtasks' ELSE '[]'::jsonb END) t
    WHERE (e.user_id,e.board_id)=(b.user_id,b.board_id) AND (t->>'src' IS NOT NULL OR t->>'occurrenceId' IS NOT NULL)) AS shared_or_occurrence,
  EXISTS(SELECT FROM inventory_arrays a WHERE (a.user_id,a.board_id)=(b.user_id,b.board_id)
     AND jsonb_typeof(a.items) IS DISTINCT FROM 'array') AS malformed_inventory,
  (SELECT count(*) FROM cards c WHERE (c.user_id,c.board_id)=(b.user_id,b.board_id))
    <> (SELECT count(*) FROM valid_cards c WHERE (c.user_id,c.board_id)=(b.user_id,b.board_id)) AS malformed_card,
  EXISTS(SELECT FROM cards c WHERE (c.user_id,c.board_id)=(b.user_id,b.board_id)
     GROUP BY c.id HAVING count(*)>1) AS duplicate_card,
  EXISTS(SELECT FROM valid_cards c WHERE (c.user_id,c.board_id)=(b.user_id,b.board_id)
     AND NOT EXISTS(SELECT FROM project_entries e WHERE (e.user_id,e.board_id,e.item_key)=(c.user_id,c.board_id,c.id))) AS missing_entry,
  EXISTS(SELECT FROM project_entries e WHERE (e.user_id,e.board_id)=(b.user_id,b.board_id)
     AND NOT EXISTS(SELECT FROM valid_cards c WHERE (c.user_id,c.board_id,c.id)=(e.user_id,e.board_id,e.item_key))) AS unmatched_entry,
  EXISTS(SELECT FROM project_entries e WHERE (e.user_id,e.board_id)=(b.user_id,b.board_id)
     AND (jsonb_typeof(e.payload) IS DISTINCT FROM 'object'
       OR coalesce(e.payload->'taskSchemaVersion','1'::jsonb)<>'1'::jsonb
       OR coalesce(e.payload->'repeatChecklist','false'::jsonb) NOT IN ('true'::jsonb,'false'::jsonb)
       OR (e.payload->>'nextWeeklyRun' IS NOT NULL AND
           (e.payload->'repeatChecklist' IS DISTINCT FROM 'true'::jsonb
            OR jsonb_typeof(e.payload->'nextWeeklyRun') IS DISTINCT FROM 'number'
            OR e.payload->>'nextWeeklyRun' !~ '^[1-9][0-9]{0,15}
ROLLBACK;

            OR e.payload->'nextWeeklyRun' > '9007199254740991'::jsonb))
       OR (e.payload ? 'checklistRuns' AND jsonb_typeof(e.payload->'checklistRuns') IS DISTINCT FROM 'array')
       OR coalesce(jsonb_typeof(e.payload->'subtasks'),'null') NOT IN ('array','null'))) AS malformed_payload,
  EXISTS(SELECT FROM task_rows n WHERE (n.user_id,n.board_id)=(b.user_id,b.board_id)
     AND (jsonb_typeof(n.task) IS DISTINCT FROM 'object'
       OR jsonb_typeof(n.task->'id') IS DISTINCT FROM 'string' OR nullif(n.id,'') IS NULL
       OR jsonb_typeof(n.task->'done') IS DISTINCT FROM 'boolean'
       OR (n.parent IS NOT NULL AND (jsonb_typeof(n.task->'parentId') IS DISTINCT FROM 'string' OR n.parent=''))
       OR coalesce(n.task->'archived','false'::jsonb) NOT IN ('true'::jsonb,'false'::jsonb,'null'::jsonb)
       OR coalesce(n.task->'del','false'::jsonb) NOT IN ('true'::jsonb,'false'::jsonb,'null'::jsonb)
       OR (n.task->>'u' IS NOT NULL AND (jsonb_typeof(n.task->'u') IS DISTINCT FROM 'number'
           OR n.task->>'u' !~ '^[0-9]{1,16}
ROLLBACK;
 OR n.task->'u'>='9007199254740991'::jsonb)))) AS malformed_task,
  EXISTS(SELECT FROM task_rows n WHERE (n.user_id,n.board_id)=(b.user_id,b.board_id)
     GROUP BY n.item_key,n.id HAVING count(*)>1) AS duplicate_task,
  EXISTS(SELECT FROM graph_nodes n WHERE (n.user_id,n.board_id)=(b.user_id,b.board_id)
     AND NOT EXISTS(SELECT FROM reachable r WHERE (r.user_id,r.board_id,r.item_key,r.id)=(n.user_id,n.board_id,n.item_key,n.id))) AS unreachable_task
 FROM boards b
)
SELECT count(*) AS board_count,count(*) FILTER(WHERE NOT has_inventory) AS missing_inventory,
 count(*) FILTER(WHERE non_project) AS non_project_boards,count(*) FILTER(WHERE groups) AS group_boards,
 count(*) FILTER(WHERE shared_or_occurrence) AS shared_or_occurrence_boards,
 count(*) FILTER(WHERE has_inventory AND NOT(non_project OR groups OR shared_or_occurrence)) AS project_only_upper_bound,
 count(*) FILTER(WHERE malformed_inventory) AS malformed_inventory_boards,
 count(*) FILTER(WHERE malformed_card) AS malformed_card_boards,
 count(*) FILTER(WHERE duplicate_card) AS duplicate_card_boards,
 count(*) FILTER(WHERE missing_entry) AS missing_entry_boards,
 count(*) FILTER(WHERE unmatched_entry) AS unmatched_entry_boards,
 count(*) FILTER(WHERE malformed_payload) AS malformed_payload_boards,
 count(*) FILTER(WHERE malformed_task) AS malformed_task_boards,
 count(*) FILTER(WHERE duplicate_task) AS duplicate_task_boards,
 count(*) FILTER(WHERE unreachable_task) AS unreachable_task_boards,
 count(*) FILTER(WHERE has_inventory AND NOT(non_project OR groups OR shared_or_occurrence OR malformed_inventory
   OR malformed_card OR duplicate_card OR missing_entry OR unmatched_entry OR malformed_payload OR malformed_task
   OR duplicate_task OR unreachable_task)) AS structural_screen_upper_bound
FROM coverage;
ROLLBACK;
