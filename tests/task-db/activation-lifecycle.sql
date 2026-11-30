-- A2B-7: install only in the disposable activation fixture.
-- Reuse the exact account, board, epoch and writer boundary. The board
-- revision covers both inventory and every entry mutation on this scope.
CREATE FUNCTION wf_activation.read_lifecycle(p_board text)
RETURNS TABLE(epoch uuid,revision bigint,payload jsonb)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT n.epoch,i.revision,jsonb_build_object('created',i.created,'closed',i.closed,
    'projects',i.projects,'entries',coalesce((SELECT jsonb_object_agg(e.item_key,
      jsonb_build_object('revision',e.revision,'removed',e.removed,'payload',e.payload))
      FROM wf_activation.entries e WHERE e.user_id=i.user_id AND e.board_id=i.board_id
        AND e.item_key ~ '^(app|study|office):.+'),'{}'::jsonb),
    'unsupported',EXISTS(SELECT FROM wf_activation.entries e WHERE e.user_id=i.user_id
       AND e.board_id=i.board_id AND e.item_key !~ '^(app|study|office):.+'))
  FROM wf_activation.inventory i JOIN wf_activation.enrollment n USING(user_id,board_id)
  WHERE i.user_id=wf_activation.subject() AND i.board_id=p_board
$$;
REVOKE ALL ON FUNCTION wf_activation.read_lifecycle(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wf_activation.read_lifecycle(text) TO wf_demo_authenticated,wf_activation_writer;

CREATE FUNCTION wf_activation.change_lifecycle(p_board text,p_epoch uuid,p_operation uuid,
  p_base bigint,p_change jsonb)
RETURNS TABLE(status text,version bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  actor uuid := wf_activation.subject();
  b wf_activation.inventory%ROWTYPE;
  e wf_activation.entries%ROWTYPE;
  saved wf_activation.receipts%ROWTYPE;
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
  UPDATE wf_activation.entries SET updated_at=updated_at WHERE false;
  IF NOT EXISTS(SELECT FROM wf_activation.enrollment n WHERE n.user_id=actor
    AND n.board_id=p_board AND n.epoch=p_epoch) THEN
    RETURN QUERY SELECT 'refused'::text,NULL::bigint; RETURN;
  END IF;
  PERFORM wf_activation.lock_board(actor,p_board);
  SELECT * INTO b FROM wf_activation.inventory i WHERE i.user_id=actor AND i.board_id=p_board FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'refused'::text,NULL::bigint; RETURN; END IF;
  SELECT * INTO saved FROM wf_activation.receipts x WHERE x.user_id=actor AND x.board_id=p_board
    AND x.epoch=p_epoch AND x.item_key='__lifecycle' AND x.operation=p_operation;
  IF FOUND THEN
    IF saved.intent=intent THEN RETURN QUERY SELECT 'replayed'::text,saved.applied_revision;
    ELSE RETURN QUERY SELECT 'id-reused'::text,b.revision; END IF;
    RETURN;
  END IF;
  IF b.revision<>p_base THEN RETURN QUERY SELECT 'conflict'::text,b.revision; RETURN; END IF;
  IF b.closed THEN RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN; END IF;
  -- Never accept a partial or ambiguous inventory. A closed board cannot
  -- be recreated and deleted identities cannot be recycled.
  IF EXISTS(SELECT FROM wf_activation.entries x WHERE x.user_id=actor AND x.board_id=p_board
      AND x.item_key ~ '^(app|study|office):.+' AND NOT (b.projects ? x.item_key))
     OR EXISTS(SELECT FROM jsonb_object_keys(b.projects) id
       WHERE NOT EXISTS(SELECT FROM wf_activation.entries x WHERE x.user_id=actor
           AND x.board_id=p_board AND x.item_key=id)) THEN
    RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
  END IF;
  IF kind='create_board' THEN
    IF p_change-'kind'<>'{}'::jsonb OR b.created OR b.projects<>'{}'::jsonb OR
       EXISTS(SELECT FROM wf_activation.entries x WHERE x.user_id=actor AND x.board_id=p_board) THEN
      RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
    END IF;
    b.created:=true;
  ELSIF NOT b.created THEN
    RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
  ELSIF kind='close_board' THEN
    -- The non-project writers (Roadmap/CC, board meta, etc.) have not yet
    -- been integrated. Never pretend closure succeeded if they exist.
    IF p_change-'kind'<>'{}'::jsonb OR EXISTS(SELECT FROM wf_activation.entries x
      WHERE x.user_id=actor AND x.board_id=p_board AND (x.item_key !~ '^(app|study|office):.+'
         OR x.revision>=9007199254740991)) THEN
      RETURN QUERY SELECT 'blocked'::text,b.revision; RETURN;
    END IF;
    UPDATE wf_activation.entries x SET removed=true,updated_at=statement_timestamp()
      WHERE x.user_id=actor AND x.board_id=p_board AND NOT x.removed;
    b.closed:=true;
  ELSE
    IF jsonb_typeof(p_change->'item') IS DISTINCT FROM 'string' OR item !~ '^(app|study|office):.+' THEN
      RETURN QUERY SELECT 'refused'::text,NULL::bigint; RETURN;
    END IF;
    SELECT * INTO e FROM wf_activation.entries x WHERE x.user_id=actor AND x.board_id=p_board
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
      INSERT INTO wf_activation.entries(user_id,board_id,item_key,payload,updated_at)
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
        UPDATE wf_activation.entries x SET removed=(kind='remove_project'),updated_at=statement_timestamp()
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
        UPDATE wf_activation.entries x SET payload=CASE WHEN kind='edit_entry' THEN e.payload||fields
          ELSE e.payload END,updated_at=statement_timestamp()
          WHERE x.user_id=actor AND x.board_id=p_board AND x.item_key=item;
      ELSE
        RETURN QUERY SELECT 'refused'::text,NULL::bigint; RETURN;
      END IF;
    END IF;
  END IF;
  UPDATE wf_activation.inventory i SET revision=i.revision+1,projects=b.projects,created=b.created,closed=b.closed
    WHERE i.user_id=actor AND i.board_id=p_board RETURNING i.revision INTO next_version;
  IF next_version IS DISTINCT FROM p_base+1 THEN RAISE EXCEPTION 'Lifecycle revision not confirmed'; END IF;
  INSERT INTO wf_activation.receipts VALUES(actor,p_board,p_epoch,'__lifecycle',p_operation,intent,next_version);
  RETURN QUERY SELECT 'applied'::text,next_version;
END $$;
REVOKE ALL ON FUNCTION wf_activation.change_lifecycle(text,uuid,uuid,bigint,jsonb) FROM PUBLIC;
ALTER FUNCTION wf_activation.change_lifecycle(text,uuid,uuid,bigint,jsonb) OWNER TO wf_activation_writer;
GRANT EXECUTE ON FUNCTION wf_activation.change_lifecycle(text,uuid,uuid,bigint,jsonb) TO wf_demo_authenticated;

-- A2B-10 read-only mount admission. No enrollment RPC, grants to CC,
-- or caller-supplied owner. Only existing registered fixture boards qualify.
CREATE FUNCTION wf_activation.read_mount(p_board text)
RETURNS TABLE(owner_id uuid,board_id text,epoch uuid,protocol integer)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT n.user_id,n.board_id,n.epoch,1
 FROM wf_activation.enrollment n JOIN wf_activation.inventory i USING(user_id,board_id)
 WHERE n.user_id=wf_activation.subject() AND n.board_id=p_board
$$;
CREATE FUNCTION wf_activation.list_mount_boards()
RETURNS TABLE(board_id text)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT n.board_id FROM wf_activation.enrollment n
 JOIN wf_activation.inventory i USING(user_id,board_id)
 WHERE n.user_id=wf_activation.subject() ORDER BY n.board_id
$$;
REVOKE ALL ON FUNCTION wf_activation.read_mount(text),wf_activation.list_mount_boards() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wf_activation.read_mount(text),wf_activation.list_mount_boards() TO wf_demo_authenticated;
