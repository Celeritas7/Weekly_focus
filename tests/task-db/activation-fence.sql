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
  PRIMARY KEY(user_id,board_id,epoch,item_key,operation)
);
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
    old_enrolled := OLD.item_key ~ '^(app|study|office):' AND EXISTS(
      SELECT FROM wf_activation.enrollment e
      WHERE e.user_id=OLD.user_id AND e.board_id=OLD.board_id);
  END IF;
  IF TG_OP <> 'DELETE' THEN
    new_enrolled := NEW.item_key ~ '^(app|study|office):' AND EXISTS(
      SELECT FROM wf_activation.enrollment e
      WHERE e.user_id=NEW.user_id AND e.board_id=NEW.board_id);
  END IF;
  IF old_enrolled OR new_enrolled THEN
    IF current_user <> 'wf_activation_writer' OR TG_OP <> 'UPDATE' THEN
      RAISE EXCEPTION 'Revision writer required; retain pending edits' USING ERRCODE='42501';
    END IF;
    IF NOT (old_enrolled AND new_enrolled) OR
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
    AND e.item_key=p_item AND e.item_key ~ '^(app|study|office):'
$$;
REVOKE ALL ON FUNCTION wf_activation.read_entry(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wf_activation.read_entry(text,text) TO wf_demo_authenticated;

-- Narrow existing-flat-checklist completion only. No arbitrary payload or
-- owner/writer argument. No creation, deletion, archive, recurrence or CC
-- authority. Lock the existing row; commit its revision and receipt together.
CREATE FUNCTION wf_activation.complete(p_board text,p_item text,p_epoch uuid,
  p_operation uuid,p_base bigint,p_sub text,p_done boolean)
RETURNS TABLE(status text,version bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  actor uuid := wf_activation.subject();
  enrolled_epoch uuid;
  entry wf_activation.entries%ROWTYPE;
  saved wf_activation.receipts%ROWTYPE;
  intent jsonb := jsonb_build_array(p_base,p_sub,p_done);
  tasks jsonb; target jsonb; idx integer; latest bigint; stamp bigint; next_version bigint;
BEGIN
  IF actor IS NULL OR nullif(p_board,'') IS NULL OR p_item IS NULL
     OR p_item !~ '^(app|study|office):.+' THEN
    RETURN QUERY SELECT 'refused'::text,NULL::bigint; RETURN;
  END IF;
  IF p_epoch IS NULL OR p_operation IS NULL OR p_base IS NULL
     OR p_base NOT BETWEEN 1 AND 9007199254740990
     OR nullif(p_sub,'') IS NULL OR p_done IS NULL THEN
    RETURN QUERY SELECT 'missing-precondition'::text,NULL::bigint; RETURN;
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
  SELECT * INTO entry FROM wf_activation.entries e
    WHERE e.user_id=actor AND e.board_id=p_board AND e.item_key=p_item FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'missing'::text,NULL::bigint; RETURN; END IF;
  SELECT * INTO saved FROM wf_activation.receipts r WHERE r.user_id=actor
    AND r.board_id=p_board AND r.epoch=p_epoch AND r.item_key=p_item AND r.operation=p_operation;
  IF FOUND THEN
    IF saved.intent=intent THEN RETURN QUERY SELECT 'replayed'::text,saved.applied_revision;
    ELSE RETURN QUERY SELECT 'id-reused'::text,entry.revision; END IF;
    RETURN;
  END IF;
  IF entry.revision<>p_base THEN RETURN QUERY SELECT 'conflict'::text,entry.revision; RETURN; END IF;
  tasks := entry.payload->'subtasks';
  IF jsonb_typeof(entry.payload) IS DISTINCT FROM 'object'
     OR coalesce(entry.payload->'taskSchemaVersion','1'::jsonb) <> '1'::jsonb
     OR coalesce(entry.payload->'repeatChecklist','false'::jsonb) <> 'false'::jsonb
     OR entry.payload->>'nextWeeklyRun' IS NOT NULL
     OR jsonb_typeof(tasks) IS DISTINCT FROM 'array' THEN
    RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
  END IF;
  IF EXISTS(SELECT FROM jsonb_array_elements(tasks) n
    WHERE jsonb_typeof(n) IS DISTINCT FROM 'object'
       OR jsonb_typeof(n->'id') IS DISTINCT FROM 'string' OR nullif(n->>'id','') IS NULL
       OR jsonb_typeof(n->'done') IS DISTINCT FROM 'boolean'
       OR n->>'parentId' IS NOT NULL OR n->>'occurrenceId' IS NOT NULL
       OR coalesce(n->'archived','false'::jsonb) NOT IN ('false'::jsonb,'null'::jsonb)
       OR coalesce(n->'del','false'::jsonb) NOT IN ('true'::jsonb,'false'::jsonb,'null'::jsonb)
       OR (n->>'u' IS NOT NULL AND (jsonb_typeof(n->'u') <> 'number' OR n->>'u' !~ '^[0-9]{1,16}$')))
     OR EXISTS(SELECT FROM jsonb_array_elements(tasks) n GROUP BY n->>'id' HAVING count(*)<>1) THEN
    RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
  END IF;
  SELECT n,(ord-1)::integer INTO target,idx FROM jsonb_array_elements(tasks)
    WITH ORDINALITY AS t(n,ord) WHERE n->>'id'=p_sub;
  IF NOT FOUND OR target @> '{"del":true}' OR target->>'src' IS NOT NULL THEN
    RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
  END IF;
  SELECT coalesce(max((n->>'u')::bigint),0) INTO latest FROM jsonb_array_elements(tasks) n;
  IF latest>=9007199254740991 THEN RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN; END IF;
  stamp := greatest(latest+1,floor(extract(epoch FROM statement_timestamp())*1000)::bigint);
  IF (target->>'done')::boolean IS DISTINCT FROM p_done THEN
    tasks := jsonb_set(tasks,ARRAY[idx::text],target || jsonb_build_object('done',p_done,'u',stamp));
  END IF;
  UPDATE wf_activation.entries e SET payload=jsonb_set(entry.payload,'{subtasks}',tasks),
    updated_at=statement_timestamp() WHERE e.user_id=actor AND e.board_id=p_board
    AND e.item_key=p_item RETURNING e.revision INTO next_version;
  IF next_version IS DISTINCT FROM p_base+1 THEN RAISE EXCEPTION 'Revision not confirmed'; END IF;
  INSERT INTO wf_activation.receipts VALUES(actor,p_board,p_epoch,p_item,p_operation,intent,next_version);
  RETURN QUERY SELECT 'applied'::text,next_version;
END $$;
REVOKE ALL ON FUNCTION wf_activation.complete(text,text,uuid,uuid,bigint,text,boolean) FROM PUBLIC;
-- The fixture admin is a superuser. The dedicated function owner has only
-- the explicit table privileges and RLS policies above, not table ownership.
ALTER FUNCTION wf_activation.complete(text,text,uuid,uuid,bigint,text,boolean) OWNER TO wf_activation_writer;
GRANT EXECUTE ON FUNCTION wf_activation.complete(text,text,uuid,uuid,bigint,text,boolean) TO wf_demo_authenticated;
