-- A2B-11 REVIEW ONLY. Catalog and aggregate coverage, not a migration.
-- Run only in a separately authorized readiness session. No user names,
-- board names, task titles, tokens or payloads are returned.
BEGIN TRANSACTION READ ONLY;
SET LOCAL search_path=pg_catalog;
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
WITH boards AS (
 SELECT user_id,board_id FROM public.weekly_focus_inventory
 UNION SELECT user_id,board_id FROM public.weekly_focus_entries
 UNION SELECT user_id,board_id FROM public.weekly_focus_groups
 UNION SELECT user_id,board_id FROM public.weekly_focus_group_apps
), coverage AS (
 SELECT b.*,
  EXISTS(SELECT FROM public.weekly_focus_inventory i WHERE (i.user_id,i.board_id)=(b.user_id,b.board_id)) AS has_inventory,
  EXISTS(SELECT FROM public.weekly_focus_entries e WHERE (e.user_id,e.board_id)=(b.user_id,b.board_id)
     AND e.item_key !~ '^(app|study|office):.+') AS non_project,
  EXISTS(SELECT FROM public.weekly_focus_groups g WHERE (g.user_id,g.board_id)=(b.user_id,b.board_id))
   OR EXISTS(SELECT FROM public.weekly_focus_group_apps g WHERE (g.user_id,g.board_id)=(b.user_id,b.board_id)) AS groups,
  EXISTS(SELECT FROM public.weekly_focus_entries e CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(e.payload->'subtasks')='array' THEN e.payload->'subtasks' ELSE '[]'::jsonb END) t
    WHERE (e.user_id,e.board_id)=(b.user_id,b.board_id) AND (t->>'src' IS NOT NULL OR t->>'occurrenceId' IS NOT NULL)) AS shared_or_occurrence
 FROM boards b
)
SELECT count(*) AS board_count,count(*) FILTER(WHERE NOT has_inventory) AS missing_inventory,
 count(*) FILTER(WHERE non_project) AS non_project_boards,count(*) FILTER(WHERE groups) AS group_boards,
 count(*) FILTER(WHERE shared_or_occurrence) AS shared_or_occurrence_boards,
 count(*) FILTER(WHERE has_inventory AND NOT(non_project OR groups OR shared_or_occurrence)) AS project_only_upper_bound
FROM coverage;
ROLLBACK;
