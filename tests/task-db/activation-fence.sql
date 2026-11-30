-- ISOLATED A2B candidate, NOT a production migration.
-- Install only in check.py's disposable cluster after permissions.sql.
-- The base entry identity, payload, timestamp and owner policy match the
-- observed General_apps catalog. auth subject and history are synthetic.
CREATE SCHEMA wf_activation;
REVOKE ALL ON SCHEMA wf_activation FROM PUBLIC;
CREATE ROLE wf_activation_writer NOLOGIN NOINHERIT NOBYPASSRLS;
GRANT USAGE ON SCHEMA wf_activation TO wf_demo_authenticated,wf_activation_writer;

CREATE FUNCTION wf_activation.subject() RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
BEGIN
  IF session_user <> 'wf_demo_gateway' THEN RETURN NULL; END IF;
  RETURN (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid;
EXCEPTION WHEN invalid_text_representation THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION wf_activation.subject() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wf_activation.subject() TO wf_demo_authenticated,wf_activation_writer;

CREATE TABLE wf_activation.entries (
  user_id uuid NOT NULL, board_id text NOT NULL, item_key text NOT NULL,
  payload jsonb NOT NULL, updated_at timestamptz NOT NULL,
  revision bigint NOT NULL DEFAULT 1 CHECK (revision BETWEEN 1 AND 9007199254740991),
  removed boolean NOT NULL DEFAULT false,
  PRIMARY KEY(user_id,board_id,item_key)
);
-- A fresh epoch is required for any separately approved future enrollment.
-- No enrollment is seeded or exposed to clients by this candidate.
CREATE TABLE wf_activation.enrollment (
  user_id uuid NOT NULL, board_id text NOT NULL, epoch uuid NOT NULL,
  PRIMARY KEY(user_id,board_id)
);
CREATE TABLE wf_activation.receipts (
  user_id uuid NOT NULL, board_id text NOT NULL, epoch uuid NOT NULL,
  item_key text NOT NULL, operation uuid NOT NULL, intent jsonb NOT NULL,
  applied_revision bigint NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY(user_id,board_id,epoch,item_key,operation)
);
-- A2B-7: synthetic inventory/board identity, pre-provisioned only by the
-- fixture administrator. Revision zero is a reserved, not-yet-created board.
-- This models the inventory boundary, not a hosted installation schema.
CREATE TABLE wf_activation.inventory (
  user_id uuid NOT NULL, board_id text NOT NULL,
  revision bigint NOT NULL DEFAULT 0 CHECK (revision BETWEEN 0 AND 9007199254740991),
  created boolean NOT NULL DEFAULT false, closed boolean NOT NULL DEFAULT false,
  projects jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(projects)='object'),
  PRIMARY KEY(user_id,board_id),
  CHECK (created=(revision>0)), CHECK (NOT closed OR created)
);
ALTER TABLE wf_activation.inventory ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_inventory ON wf_activation.inventory
  TO wf_demo_authenticated,wf_activation_writer
  USING (user_id=wf_activation.subject()) WITH CHECK (user_id=wf_activation.subject());
GRANT SELECT ON wf_activation.inventory TO wf_demo_authenticated,wf_activation_writer;
GRANT UPDATE(revision,created,closed,projects) ON wf_activation.inventory TO wf_activation_writer;
GRANT INSERT(user_id,board_id,item_key,payload,updated_at),UPDATE(removed) ON wf_activation.entries TO wf_activation_writer;
-- Same board lock for every enrolled task and lifecycle mutation. A hash
-- collision can only serialize unrelated boards, never grant access.
CREATE FUNCTION wf_activation.lock_board(p_owner uuid,p_board text) RETURNS void
LANGUAGE sql SET search_path=pg_catalog AS $$
  SELECT pg_advisory_xact_lock(hashtextextended(jsonb_build_array(p_owner,p_board)::text,0))
$$;
REVOKE ALL ON FUNCTION wf_activation.lock_board(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wf_activation.lock_board(uuid,text) TO wf_activation_writer;
ALTER TABLE wf_activation.entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE wf_activation.enrollment ENABLE ROW LEVEL SECURITY;
ALTER TABLE wf_activation.receipts ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_entries ON wf_activation.entries
  TO wf_demo_authenticated,wf_activation_writer
  USING (user_id=wf_activation.subject()) WITH CHECK (user_id=wf_activation.subject());
CREATE POLICY own_enrollment ON wf_activation.enrollment FOR SELECT
  TO wf_demo_authenticated,wf_activation_writer USING (user_id=wf_activation.subject());
CREATE POLICY own_receipts ON wf_activation.receipts TO wf_activation_writer
  USING (user_id=wf_activation.subject()) WITH CHECK (user_id=wf_activation.subject());
GRANT SELECT,INSERT,UPDATE,DELETE ON wf_activation.entries TO wf_demo_authenticated;
GRANT SELECT ON wf_activation.entries,wf_activation.enrollment TO wf_activation_writer;
GRANT SELECT ON wf_activation.enrollment TO wf_demo_authenticated;
GRANT UPDATE(payload,updated_at) ON wf_activation.entries TO wf_activation_writer;
GRANT SELECT,INSERT ON wf_activation.receipts TO wf_activation_writer;

-- SECURITY INVOKER is essential: a user-settable GUC, request header, or
-- claimed writer name cannot bypass this check. The trusted function's
-- effective role is a dedicated non-login role, never granted to clients.
CREATE FUNCTION wf_activation.fence() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE old_enrolled boolean := false; new_enrolled boolean := false;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    old_enrolled := EXISTS(
      SELECT FROM wf_activation.enrollment e
      WHERE e.user_id=OLD.user_id AND e.board_id=OLD.board_id AND
        (OLD.item_key ~ '^(app|study|office):' OR EXISTS(SELECT FROM wf_activation.inventory i
          WHERE i.user_id=e.user_id AND i.board_id=e.board_id)));
  END IF;
  IF TG_OP <> 'DELETE' THEN
    new_enrolled := EXISTS(
      SELECT FROM wf_activation.enrollment e
      WHERE e.user_id=NEW.user_id AND e.board_id=NEW.board_id AND
        (NEW.item_key ~ '^(app|study|office):' OR EXISTS(SELECT FROM wf_activation.inventory i
          WHERE i.user_id=e.user_id AND i.board_id=e.board_id)));
  END IF;
  IF old_enrolled OR new_enrolled THEN
    IF current_user <> 'wf_activation_writer' OR TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'Revision writer required; retain pending edits' USING ERRCODE='42501';
    END IF;
    IF TG_OP='INSERT' THEN
      IF NOT new_enrolled OR NEW.item_key !~ '^(app|study|office):.+' OR NOT EXISTS(
        SELECT FROM wf_activation.inventory i WHERE i.user_id=NEW.user_id AND
          i.board_id=NEW.board_id AND i.created AND NOT i.closed) THEN
        RAISE EXCEPTION 'Protected entry requires a registered open board' USING ERRCODE='42501';
      END IF;
    ELSIF NOT (old_enrolled AND new_enrolled) OR NEW.item_key !~ '^(app|study|office):.+' OR
       (OLD.user_id,OLD.board_id,OLD.item_key) IS DISTINCT FROM
       (NEW.user_id,NEW.board_id,NEW.item_key) THEN
      RAISE EXCEPTION 'Protected entry identity cannot change' USING ERRCODE='42501';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  -- Never accept a caller-chosen revision, even on the legacy path.
  IF TG_OP='INSERT' THEN NEW.revision := 1;
  ELSE NEW.revision := OLD.revision+1; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION wf_activation.fence() FROM PUBLIC;
CREATE TRIGGER a_activation_fence BEFORE INSERT OR UPDATE OR DELETE
  ON wf_activation.entries FOR EACH ROW EXECUTE FUNCTION wf_activation.fence();

-- Synthetic history sentinel: proves the same entry update runs normal
-- table triggers; it is NOT the production wf_keep_history implementation.
CREATE TABLE wf_activation.history (user_id uuid,board_id text,item_key text,payload jsonb);
CREATE FUNCTION wf_activation.keep_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  INSERT INTO wf_activation.history VALUES(OLD.user_id,OLD.board_id,OLD.item_key,OLD.payload);
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION wf_activation.keep_history() FROM PUBLIC;
CREATE TRIGGER z_fixture_history BEFORE UPDATE OR DELETE ON wf_activation.entries
  FOR EACH ROW EXECUTE FUNCTION wf_activation.keep_history();

-- Read with ordinary caller rights and RLS. Unenrolled boards have no
-- revision transport, so an old client continues its ordinary path.
CREATE FUNCTION wf_activation.read_entry(p_board text,p_item text)
RETURNS TABLE(epoch uuid,revision bigint,payload jsonb)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT n.epoch,e.revision,e.payload FROM wf_activation.entries e
  JOIN wf_activation.enrollment n USING(user_id,board_id)
  WHERE e.user_id=wf_activation.subject() AND e.board_id=p_board
    AND e.item_key=p_item AND e.item_key ~ '^(app|study|office):' AND NOT e.removed
    AND NOT EXISTS(SELECT FROM wf_activation.inventory i WHERE i.user_id=e.user_id
      AND i.board_id=e.board_id AND (NOT i.created OR i.closed))
$$;
REVOKE ALL ON FUNCTION wf_activation.read_entry(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wf_activation.read_entry(text,text) TO wf_demo_authenticated;

-- A2B-9: validated graph traversal adapted from the existing repeat
-- prototype. Include inactive nodes so wrappers never become new leaves.
-- Call only after strict shape/ID/clock validation.
CREATE FUNCTION wf_activation.task_nodes(tasks jsonb)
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
REVOKE ALL ON FUNCTION wf_activation.task_nodes(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wf_activation.task_nodes(jsonb) TO wf_activation_writer;

-- Private shared transaction for flat and opt-in advanced checklist commands.
-- Only the explicitly granted wrappers enter as the dedicated writer.
CREATE FUNCTION wf_activation.apply_flat_change(p_board text,p_item text,p_epoch uuid,
  p_operation uuid,p_base bigint,p_sub text,p_change jsonb,p_request text DEFAULT NULL,p_advanced boolean DEFAULT false)
RETURNS TABLE(status text,version bigint)
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  actor uuid := wf_activation.subject();
  enrolled_epoch uuid;
  entry wf_activation.entries%ROWTYPE;
  saved wf_activation.receipts%ROWTYPE;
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
     OR p_item !~ '^(app|study|office):.+' THEN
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
  UPDATE wf_activation.entries SET updated_at=updated_at WHERE false;
  SELECT n.epoch INTO enrolled_epoch FROM wf_activation.enrollment n
    WHERE n.user_id=actor AND n.board_id=p_board;
  IF NOT FOUND OR enrolled_epoch IS DISTINCT FROM p_epoch THEN
    RETURN QUERY SELECT 'refused'::text,NULL::bigint; RETURN;
  END IF;
  PERFORM wf_activation.lock_board(actor,p_board);
  SELECT * INTO entry FROM wf_activation.entries e
    WHERE e.user_id=actor AND e.board_id=p_board AND e.item_key=p_item FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'missing'::text,NULL::bigint; RETURN; END IF;
  SELECT * INTO saved FROM wf_activation.receipts r WHERE r.user_id=actor
    AND r.board_id=p_board AND r.epoch=p_epoch AND r.item_key=receipt_key AND r.operation=p_operation;
  IF FOUND THEN
    IF saved.intent=intent THEN RETURN QUERY SELECT 'replayed'::text,saved.applied_revision;
    ELSE RETURN QUERY SELECT 'id-reused'::text,entry.revision; END IF;
    RETURN;
  END IF;
  IF entry.revision<>p_base THEN RETURN QUERY SELECT 'conflict'::text,entry.revision; RETURN; END IF;
  IF entry.removed OR EXISTS(SELECT FROM wf_activation.inventory i WHERE i.user_id=actor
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
  IF p_advanced AND (SELECT count(*) FROM wf_activation.task_nodes(tasks))<>jsonb_array_length(tasks) THEN
    RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
  END IF;
  SELECT coalesce(max((n->>'u')::bigint),0) INTO latest FROM jsonb_array_elements(tasks) n;
  IF latest>=9007199254740991 THEN RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN; END IF;
  stamp := greatest(latest+1,wall_clock);
  IF p_advanced AND kind IN ('repeat','weeklySchedule','nextRun','scheduledRun') THEN
    IF kind='repeat' THEN
      IF p_change->'value'='true'::jsonb AND NOT EXISTS(SELECT FROM wf_activation.task_nodes(tasks) WHERE active AND leaf) THEN
        RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
      END IF;
      entry.payload:=entry.payload||jsonb_build_object('repeatChecklist',p_change->'value');
      IF p_change->'value'='false'::jsonb THEN entry.payload:=entry.payload-'nextWeeklyRun'; END IF;
    ELSIF entry.payload->'repeatChecklist' IS DISTINCT FROM 'true'::jsonb THEN
      RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
    ELSIF kind='weeklySchedule' THEN
      IF p_change->'value'='true'::jsonb THEN
        IF NOT EXISTS(SELECT FROM wf_activation.task_nodes(tasks) WHERE active AND leaf) THEN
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
      INTO next_tasks,finished FROM wf_activation.task_nodes(tasks)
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
      IF kind='addChild' AND NOT EXISTS(SELECT FROM wf_activation.task_nodes(tasks) WHERE id=parent AND active) THEN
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
            NOT EXISTS(SELECT FROM wf_activation.task_nodes(tasks) WHERE id=target->>'parentId' AND active)) THEN
            RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
          END IF;
        ELSIF NOT EXISTS(SELECT FROM wf_activation.task_nodes(tasks) WHERE id=p_sub AND active) THEN
          RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
        END IF;
        IF kind='done' AND p_change->'value'='true'::jsonb AND EXISTS(
          SELECT FROM wf_activation.task_nodes(tasks) WHERE active AND id<>p_sub AND p_sub=ANY(path)
            AND NOT node @> '{"done":true}') THEN
          RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
        END IF;
        IF kind='reparent' AND p_change->>'parentId' IS NOT NULL AND NOT EXISTS(
          SELECT FROM wf_activation.task_nodes(tasks) WHERE id=p_change->>'parentId' AND active AND NOT p_sub=ANY(path)) THEN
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
    IF (SELECT count(*) FROM wf_activation.task_nodes(tasks))<>jsonb_array_length(tasks) THEN
      RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
    END IF;
    WITH nodes AS (SELECT * FROM wf_activation.task_nodes(tasks)),
    reopen AS (SELECT DISTINCT unnest(path) AS ancestor FROM nodes WHERE active AND NOT node @> '{"done":true}')
    SELECT coalesce(jsonb_agg(CASE WHEN n.active AND n.node @> '{"done":true}' AND r.ancestor IS NOT NULL
      THEN n.node||jsonb_build_object('done',false,'u',stamp) ELSE n.node END ORDER BY n.ord),'[]'::jsonb)
    INTO tasks FROM nodes n LEFT JOIN reopen r ON r.ancestor=n.id;
  END IF;
  UPDATE wf_activation.entries e SET payload=jsonb_set(entry.payload,'{subtasks}',tasks),
    updated_at=statement_timestamp() WHERE e.user_id=actor AND e.board_id=p_board
    AND e.item_key=p_item RETURNING e.revision INTO next_version;
  IF next_version IS DISTINCT FROM p_base+1 THEN RAISE EXCEPTION 'Revision not confirmed'; END IF;
  -- A registered board revision covers every constituent checklist edit.
  -- This makes a reviewed closure stale after any competing task mutation.
  UPDATE wf_activation.inventory i SET revision=i.revision+1
    WHERE i.user_id=actor AND i.board_id=p_board;
  INSERT INTO wf_activation.receipts(user_id,board_id,epoch,item_key,operation,intent,applied_revision)
    VALUES(actor,p_board,p_epoch,receipt_key,p_operation,intent,next_version);
  RETURN QUERY SELECT 'applied'::text,next_version;
END $$;
REVOKE ALL ON FUNCTION wf_activation.apply_flat_change(text,text,uuid,uuid,bigint,text,jsonb,text,boolean) FROM PUBLIC;
ALTER FUNCTION wf_activation.apply_flat_change(text,text,uuid,uuid,bigint,text,jsonb,text,boolean) OWNER TO wf_activation_writer;

-- The old completion signature and receipt representation are preserved.
CREATE FUNCTION wf_activation.complete(p_board text,p_item text,p_epoch uuid,
  p_operation uuid,p_base bigint,p_sub text,p_done boolean)
RETURNS TABLE(status text,version bigint)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT * FROM wf_activation.apply_flat_change(p_board,p_item,p_epoch,p_operation,
    p_base,p_sub,jsonb_build_object('kind','done','value',p_done))
$$;
CREATE FUNCTION wf_activation.edit_task(p_board text,p_item text,p_epoch uuid,
  p_operation uuid,p_base bigint,p_sub text,p_change jsonb)
RETURNS TABLE(status text,version bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_change->>'kind'='done' THEN
    RETURN QUERY SELECT 'refused'::text,NULL::bigint; RETURN;
  END IF;
  RETURN QUERY SELECT * FROM wf_activation.apply_flat_change(p_board,p_item,p_epoch,p_operation,
    p_base,p_sub,p_change);
END $$;
REVOKE ALL ON FUNCTION wf_activation.complete(text,text,uuid,uuid,bigint,text,boolean),
  wf_activation.edit_task(text,text,uuid,uuid,bigint,text,jsonb) FROM PUBLIC;
ALTER FUNCTION wf_activation.complete(text,text,uuid,uuid,bigint,text,boolean) OWNER TO wf_activation_writer;
ALTER FUNCTION wf_activation.edit_task(text,text,uuid,uuid,bigint,text,jsonb) OWNER TO wf_activation_writer;
GRANT EXECUTE ON FUNCTION wf_activation.complete(text,text,uuid,uuid,bigint,text,boolean),
  wf_activation.edit_task(text,text,uuid,uuid,bigint,text,jsonb) TO wf_demo_authenticated;

-- Explicit opt-in. Roadmap and legacy flat endpoints cannot select this path.
CREATE FUNCTION wf_activation.edit_advanced(p_board text,p_item text,p_epoch uuid,
  p_operation uuid,p_base bigint,p_sub text,p_change jsonb)
RETURNS TABLE(status text,version bigint)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT * FROM wf_activation.apply_flat_change(p_board,p_item,p_epoch,p_operation,
    p_base,p_sub,p_change,NULL,true)
$$;
REVOKE ALL ON FUNCTION wf_activation.edit_advanced(text,text,uuid,uuid,bigint,text,jsonb) FROM PUBLIC;
ALTER FUNCTION wf_activation.edit_advanced(text,text,uuid,uuid,bigint,text,jsonb) OWNER TO wf_activation_writer;
GRANT EXECUTE ON FUNCTION wf_activation.edit_advanced(text,text,uuid,uuid,bigint,text,jsonb) TO wf_demo_authenticated;
