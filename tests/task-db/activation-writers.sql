-- A2B-8: disposable fixture only. The request and CC binding tables stand
-- in for a verified hub inbox and a trusted bridge gateway. No client can
-- create a request, select a writer identity or edit the authoritative team.
CREATE TABLE wf_activation.roadmap_requests (
  user_id uuid NOT NULL,board_id text NOT NULL,epoch uuid NOT NULL,seq text NOT NULL CHECK(seq ~ '^[1-9][0-9]{0,18}$'),
  item_key text NOT NULL CHECK(item_key ~ '^(app|study|office):.+'),sub_id text NOT NULL CHECK(sub_id<>''),
  base bigint NOT NULL CHECK(base BETWEEN 1 AND 9007199254740990),
  kind text NOT NULL CHECK(kind IN ('task.done','task.skipped')),
  operation uuid NOT NULL DEFAULT gen_random_uuid(),
  PRIMARY KEY(user_id,board_id,epoch,seq)
);
ALTER TABLE wf_activation.roadmap_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_roadmap_requests ON wf_activation.roadmap_requests FOR SELECT TO wf_activation_writer
  USING(user_id=wf_activation.subject());
GRANT SELECT ON wf_activation.roadmap_requests TO wf_activation_writer;

CREATE FUNCTION wf_activation.apply_roadmap(p_board text,p_epoch uuid,p_seq text,
  p_item text,p_sub text,p_base bigint,p_kind text)
RETURNS TABLE(status text,version bigint,at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  actor uuid:=wf_activation.subject();
  req wf_activation.roadmap_requests%ROWTYPE;
  outcome record;
  committed_at timestamptz;
BEGIN
  IF session_user<>'wf_demo_gateway' OR actor IS NULL OR p_epoch IS NULL OR
     nullif(p_board,'') IS NULL OR p_seq IS NULL OR p_seq !~ '^[1-9][0-9]{0,18}$'
     OR p_base IS NULL OR p_base NOT BETWEEN 1 AND 9007199254740990 THEN
    RETURN QUERY SELECT 'refused'::text,NULL::bigint,NULL::timestamptz; RETURN;
  END IF;
  SELECT * INTO req FROM wf_activation.roadmap_requests r WHERE r.user_id=actor AND
    r.board_id=p_board AND r.epoch=p_epoch AND r.seq=p_seq;
  IF NOT FOUND OR (req.item_key,req.sub_id,req.base,req.kind) IS DISTINCT FROM
     (p_item,p_sub,p_base,p_kind) THEN
    RETURN QUERY SELECT 'refused'::text,NULL::bigint,NULL::timestamptz; RETURN;
  END IF;
  SELECT * INTO outcome FROM wf_activation.apply_flat_change(p_board,p_item,p_epoch,req.operation,p_base,p_sub,
    CASE p_kind WHEN 'task.done' THEN '{"kind":"done","value":true}'::jsonb
      ELSE '{"kind":"park"}'::jsonb END,p_seq);
  IF outcome.status IN ('applied','replayed') THEN
    SELECT r.applied_at INTO committed_at FROM wf_activation.receipts r WHERE r.user_id=actor
      AND r.board_id=p_board AND r.epoch=p_epoch AND r.item_key='__rm:'||p_seq AND r.operation=req.operation;
    IF committed_at IS NULL THEN RAISE EXCEPTION 'Roadmap receipt missing'; END IF;
  END IF;
  RETURN QUERY SELECT outcome.status,outcome.version,committed_at;
END $$;
REVOKE ALL ON FUNCTION wf_activation.apply_roadmap(text,uuid,text,text,text,bigint,text) FROM PUBLIC;
ALTER FUNCTION wf_activation.apply_roadmap(text,uuid,text,text,text,bigint,text) OWNER TO wf_activation_writer;
GRANT EXECUTE ON FUNCTION wf_activation.apply_roadmap(text,uuid,text,text,text,bigint,text) TO wf_demo_authenticated;

-- A trusted login is bound to one owner, board and enrollment. No caller
-- GUC/header can choose this binding. Team changes are fixture-admin only
-- and take the same maintenance table lock as enrollment changes.
CREATE TABLE wf_activation.cc_scope (
  login name PRIMARY KEY,user_id uuid NOT NULL,board_id text NOT NULL,epoch uuid NOT NULL,
  team text,team_revision bigint NOT NULL CHECK(team_revision BETWEEN 1 AND 9007199254740991)
);
GRANT SELECT ON wf_activation.cc_scope TO wf_activation_writer;
GRANT USAGE ON SCHEMA wf_activation TO wf_demo_cc;
CREATE OR REPLACE FUNCTION wf_activation.subject() RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE bound uuid;
BEGIN
  IF session_user='wf_demo_cc' THEN
    SELECT s.user_id INTO bound FROM wf_activation.cc_scope s WHERE s.login=session_user;
    RETURN bound;
  END IF;
  IF session_user <> 'wf_demo_gateway' THEN RETURN NULL; END IF;
  RETURN (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid;
EXCEPTION WHEN invalid_text_representation THEN RETURN NULL;
END $$;

CREATE FUNCTION wf_activation.cc_squad(p_item text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
  SELECT CASE split_part(p_item,':',1) WHEN 'app' THEN 'coding'
    WHEN 'study' THEN 'language_study' WHEN 'office' THEN 'work' END
$$;
REVOKE ALL ON FUNCTION wf_activation.cc_squad(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wf_activation.cc_squad(text) TO wf_activation_writer;

-- Narrow read: no checklist contents or arbitrary owner are exposed to CC.
CREATE FUNCTION wf_activation.read_cc(p_board text,p_epoch uuid)
RETURNS TABLE(epoch uuid,item text,revision bigint,current_flag boolean,desired boolean,team_revision bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT s.epoch,e.item_key,e.revision,coalesce(e.payload @> '{"ccActive":true}',false),
    coalesce(wf_activation.cc_squad(e.item_key)=s.team,false),s.team_revision
  FROM wf_activation.cc_scope s
  JOIN wf_activation.enrollment n ON (n.user_id,n.board_id,n.epoch)=(s.user_id,s.board_id,s.epoch)
  JOIN wf_activation.entries e ON (e.user_id,e.board_id)=(s.user_id,s.board_id)
  WHERE session_user='wf_demo_cc' AND s.login=session_user AND s.board_id=p_board AND s.epoch=p_epoch
    AND e.item_key ~ '^(app|study|office):.+' AND NOT e.removed
    AND NOT EXISTS(SELECT FROM wf_activation.inventory i WHERE i.user_id=e.user_id
      AND i.board_id=e.board_id AND (NOT i.created OR i.closed))
$$;
REVOKE ALL ON FUNCTION wf_activation.read_cc(text,uuid) FROM PUBLIC;
ALTER FUNCTION wf_activation.read_cc(text,uuid) OWNER TO wf_activation_writer;
GRANT EXECUTE ON FUNCTION wf_activation.read_cc(text,uuid) TO wf_demo_cc;

CREATE FUNCTION wf_activation.reflect_cc(p_board text,p_epoch uuid,p_item text,p_base bigint,
  p_team_revision bigint,p_desired boolean)
RETURNS TABLE(status text,version bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  actor uuid:=wf_activation.subject();
  ctx wf_activation.cc_scope%ROWTYPE;
  entry wf_activation.entries%ROWTYPE;
  saved wf_activation.receipts%ROWTYPE;
  receipt_key text:='__cc:'||p_item;
  intent jsonb:=jsonb_build_array('cc-reflect-v1',p_item,p_base,p_team_revision,p_desired);
  operation_id uuid:=md5(intent::text)::uuid;
  next_version bigint;
BEGIN
  IF session_user<>'wf_demo_cc' OR actor IS NULL OR p_epoch IS NULL OR nullif(p_board,'') IS NULL
    OR p_item IS NULL OR p_item !~ '^(app|study|office):.+'
    OR p_base IS NULL OR p_base NOT BETWEEN 1 AND 9007199254740990 OR
    p_team_revision IS NULL OR p_team_revision<1 OR p_desired IS NULL THEN
    RETURN QUERY SELECT 'refused'::text,NULL::bigint; RETURN;
  END IF;
  UPDATE wf_activation.entries SET updated_at=updated_at WHERE false;
  SELECT * INTO ctx FROM wf_activation.cc_scope s WHERE s.login=session_user AND s.user_id=actor
    AND s.board_id=p_board AND s.epoch=p_epoch;
  IF NOT FOUND OR NOT EXISTS(SELECT FROM wf_activation.enrollment n WHERE n.user_id=actor
    AND n.board_id=p_board AND n.epoch=p_epoch) THEN
    RETURN QUERY SELECT 'refused'::text,NULL::bigint; RETURN;
  END IF;
  PERFORM wf_activation.lock_board(actor,p_board);
  SELECT * INTO entry FROM wf_activation.entries e WHERE e.user_id=actor AND e.board_id=p_board
    AND e.item_key=p_item FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'missing'::text,NULL::bigint; RETURN; END IF;
  SELECT * INTO saved FROM wf_activation.receipts r WHERE r.user_id=actor AND r.board_id=p_board AND
    r.epoch=p_epoch AND r.item_key=receipt_key AND r.operation=operation_id;
  IF FOUND THEN
    IF saved.intent=intent THEN RETURN QUERY SELECT 'replayed'::text,saved.applied_revision;
    ELSE RETURN QUERY SELECT 'id-reused'::text,entry.revision; END IF;
    RETURN;
  END IF;
  IF entry.revision<>p_base OR ctx.team_revision<>p_team_revision OR
     coalesce(wf_activation.cc_squad(p_item)=ctx.team,false) IS DISTINCT FROM p_desired THEN
    RETURN QUERY SELECT 'conflict'::text,entry.revision; RETURN;
  END IF;
  IF entry.removed OR jsonb_typeof(entry.payload) IS DISTINCT FROM 'object' OR
    EXISTS(SELECT FROM wf_activation.inventory i WHERE i.user_id=actor AND i.board_id=p_board
      AND (NOT i.created OR i.closed OR i.revision>=9007199254740991)) THEN
    RETURN QUERY SELECT 'blocked'::text,entry.revision; RETURN;
  END IF;
  IF coalesce(entry.payload @> '{"ccActive":true}',false)=p_desired THEN
    RETURN QUERY SELECT 'current'::text,entry.revision; RETURN;
  END IF;
  UPDATE wf_activation.entries e SET payload=jsonb_set(entry.payload,'{ccActive}',to_jsonb(p_desired)),
    updated_at=statement_timestamp() WHERE e.user_id=actor AND e.board_id=p_board
    AND e.item_key=p_item RETURNING e.revision INTO next_version;
  IF next_version IS DISTINCT FROM p_base+1 THEN RAISE EXCEPTION 'CC revision not confirmed'; END IF;
  UPDATE wf_activation.inventory i SET revision=i.revision+1 WHERE i.user_id=actor AND i.board_id=p_board;
  INSERT INTO wf_activation.receipts(user_id,board_id,epoch,item_key,operation,intent,applied_revision)
    VALUES(actor,p_board,p_epoch,receipt_key,operation_id,intent,next_version);
  RETURN QUERY SELECT 'applied'::text,next_version;
END $$;
REVOKE ALL ON FUNCTION wf_activation.reflect_cc(text,uuid,text,bigint,bigint,boolean) FROM PUBLIC;
ALTER FUNCTION wf_activation.reflect_cc(text,uuid,text,bigint,bigint,boolean) OWNER TO wf_activation_writer;
GRANT EXECUTE ON FUNCTION wf_activation.reflect_cc(text,uuid,text,bigint,bigint,boolean) TO wf_demo_cc;
