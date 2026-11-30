/* akatsuki-client.js — the whole contract an app implements.
 *
 *   const hub = Akatsuki(supabase, 'travel');
 *   await hub.publish({ to: 'cal', kind: 'trip.segment', addr: { trip_id, segment_id }, payload, clock: updated_at });
 *   await hub.consume({ 'trip.segment': async (r) => { const id = upsertEvent(r.payload); return { addr: { event_id: id } }; } });
 *
 * Two functions. Everything hard lives in the hub.
 * localStorage-first: publishes queue in an outbox when offline and flush on
 * reconnect, so the app never requires the cloud (ecosystem rule).
 * Load as a classic script; exposes window.Akatsuki.
 *
 * R017: errors carry error.code (AK1xx contract · AK2xx outcome · AK3xx client).
 * publish → { seq, status: pending|skipped|closed|queued, code, delivery, reply }.
 *   queued = will retry (AK301 offline · AK302 transient, retry:true).  Anything the hub REFUSED throws:
 *   e.contract (AK1xx — fix the call) or e.refused (auth/RLS — sign in, then publish again).  Never treat queued as sent.
 * A consume handler may return { defer: 'reason' } — the row stays pending, retried with back-off.
 * Works against pre-R017 SQL too (old messages still match; defer needs R017).
 * Sep 26: doc() merges a path held by two owners (calapp_sukkiri.cycles) instead of
 * keeping only the last; returns rows for per-owner reads. keys() lists my live rows.
 */
(function () {
  const hash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
  const stable = (o) => JSON.stringify(o, o && typeof o === 'object' && !Array.isArray(o) ? Object.keys(o).sort() : undefined);
  const isContract = (e) => /^AK1\d\d$/.test(e.code || '') || /unknown kind|does not declare|no route|missing required/.test(e.message || '');
  // R022 (WF v98 ask): refusals a retry can't fix — not signed in, RLS, expired JWT.  Thrown, never queued.
  const isRefused = (e) => /^(42501|PGRST301|PGRST302|401|403)$/.test(String(e.code || '')) || /permission denied|JWT|not authenticated|row-level security/i.test(e.message || '');
  // One address lane per page, including a hub recreated after a scope change.
  // Different payload hashes must not let an older task overtake a newer one.
  const roadmapFlight = new Set();
  const roadmapAccepted = r => !!(r && ['pending','skipped','closed'].includes(r.status) &&
    (typeof r.seq === 'number' ? Number.isSafeInteger(r.seq) && r.seq > 0 : typeof r.seq === 'string' && /^[1-9]\d{0,18}$/.test(r.seq)));

  function Akatsuki(supabase, app, opts = {}) {
    if (!supabase || !app) throw new Error('Akatsuki(supabase, appId) — both required');
    const OUTBOX = 'akatsuki_outbox_' + app;
    const readBox = () => { try { return JSON.parse(localStorage.getItem(OUTBOX) || '[]'); } catch { return []; } };
    const writeBox = (rows) => localStorage.setItem(OUTBOX, JSON.stringify(rows));
    const log = opts.log || (() => {});
    // WF must never consume the old ownerless queue. Other applications retain
    // the original contract unless they explicitly opt into scoped transport.
    const scoped = app === 'wf' || !!opts.outboundContext;
    const capture = () => opts.outboundContext && opts.outboundContext();
    const valid = ctx => !!(ctx && ctx.owner && ctx.board && ctx.token && opts.outboundCurrent && opts.outboundCurrent(ctx));
    const scopeError = () => Object.assign(new Error('Outbound account or board changed'), { code:'AK304', refused:true });
    const keyFor = ctx => OUTBOX + ':scope:' + JSON.stringify([ctx.owner,ctx.board]);
    const ownedBox = ctx => {
      const raw = localStorage.getItem(keyFor(ctx));
      const rows = raw == null ? [] : JSON.parse(raw);
      if (!Array.isArray(rows)) throw new Error('Invalid owned Akatsuki queue; preserved for recovery');
      return rows;
    };
    const writeOwned = (ctx, rows) => localStorage.setItem(keyFor(ctx), JSON.stringify(rows));
    const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
    function enqueue(ctx,p) {
      if (!valid(ctx)) throw scopeError();
      const row = { owner:ctx.owner,board:ctx.board,p };
      const rows = ownedBox(ctx).filter(x => !(x && x.owner===ctx.owner && x.board===ctx.board && x.p && x.p.idempotency_key===p.idempotency_key));
      writeOwned(ctx,[...rows,row]); return row;
    }
    function removeOwned(ctx,row) {
      // Read the originating queue again; do not replace a newer enqueue or
      // write into the account which happens to be signed in at completion.
      if (!valid(ctx)) return;
      writeOwned(ctx,ownedBox(ctx).filter(x=>!same(x,row)));
    }
    const inFlight = new Set();
    async function ownedSend(ctx,row) {
      if (!valid(ctx)) throw scopeError();
      const roadmap = app==='wf' && row.p.to_app==='rm' && row.p.kind==='task.upsert';
      const a = row.p.src_addr || {};
      const address = keyFor(ctx)+':'+(roadmap ? JSON.stringify([row.p.to_app,row.p.kind,a.board_id,a.item_key,String(a.sub_id)]) : row.p.idempotency_key);
      const lanes = roadmap ? roadmapFlight : inFlight;
      if (lanes.has(address)) return {status:'queued',code:'AK302'};
      lanes.add(address);
      try {
        if (roadmap) {
          // Mandatory for WF Roadmap traffic, including old scoped queue rows.
          // A mixed cached bundle must hold work instead of bypassing this gate.
          if (typeof opts.outboundValidate!=='function' || typeof opts.outboundAccepted!=='function') return {status:'queued',code:'AK302'};
          const ready = await opts.outboundValidate(ctx,row.p);
          if (!valid(ctx)) throw scopeError();
          if (!ownedBox(ctx).some(x=>same(x,row)) || typeof ready!=='function' || ready()!==true) return {status:'queued',code:'AK302'};
        }
        const rows = await rpc('akatsuki_publish',{p:row.p},ctx);
        const result = Array.isArray(rows) ? rows[0] : rows;
        if (!result || result.status==='queued') return {status:'queued',code:'AK302'};
        if (roadmap && (!roadmapAccepted(result) || opts.outboundAccepted(ctx,row.p,result)!==true)) return {status:'queued',code:'AK302'};
        removeOwned(ctx,row);
        return result;
      } finally { lanes.delete(address); }
    }

    async function rpc(fn, args, origin) {
      const ctx = scoped ? (origin || capture()) : null;
      if (scoped && !valid(ctx)) throw scopeError();
      let q = supabase.rpc(fn,args);
      if (ctx) q = q.setHeader('Authorization','Bearer '+ctx.token);
      const { data, error } = await q;
      if (ctx && !valid(ctx)) throw scopeError();
      if (error) throw Object.assign(new Error(error.message), { code: error.code, hint: error.hint, fn, contract: isContract(error) });
      return data;
    }
    async function scopedQuery(make) {
      const ctx = scoped ? capture() : null;
      if (scoped && !valid(ctx)) throw scopeError();
      let q=make(ctx);
      if (ctx) q=q.setHeader('Authorization','Bearer '+ctx.token);
      const result=await q;
      if (ctx && !valid(ctx)) throw scopeError();
      return result;
    }

    const hub = {
      app,

      /** Publish one change. Idempotent: same addr + same payload = same key = one row. */
      async publish({ to, kind, addr, payload, clock, key }) {
        const p = { from_app: app, to_app: to, kind, src_addr: addr, src_clock: clock == null ? null : String(clock), payload,
                    idempotency_key: key || `${app}:${hash(stable(addr))}:${hash(stable(payload))}` };
        if (scoped) {
          const ctx=capture();
          if (!valid(ctx)) throw scopeError();
          if (p.src_addr && p.src_addr.board_id != null && p.src_addr.board_id !== ctx.board) throw scopeError();
          const row=enqueue(ctx,p); // durable before attempting transport
          if (!navigator.onLine) return {status:'queued',code:'AK301'};
          try { return await ownedSend(ctx,row); }
          catch(e) {
            if (isContract(e)) {
              // Definitive refusal; preserve the original caller's contract
              // handling. Never clear an unconfirmed request after a switch.
              removeOwned(ctx,row);
              throw Object.assign(e,{contract:true});
            }
            if (e.refused || isRefused(e)) throw Object.assign(e,{refused:true});
            return {status:'queued',code:'AK302',error:e.message,retry:true};
          }
        }
        if (!navigator.onLine) { writeBox([...readBox(), p]); log('queued', p.idempotency_key); return { status: 'queued', code: 'AK301' }; }
        try {
          const rows = await rpc('akatsuki_publish', { p });
          const r = Array.isArray(rows) ? rows[0] : rows;
          log(r.status, r.seq); return r;
        } catch (e) {
          if (isContract(e)) { log('contract', e.code, e.message); throw Object.assign(e, { code: e.code || 'AK100', contract: true }); }   // hub refused the call (kind, route, payload): fix it, never queue
          if (isRefused(e)) { log('refused', e.code, e.message); throw Object.assign(e, { code: e.code || 'AK303', refused: true }); }   // hub said no: sign in, then re-publish
          writeBox([...readBox(), p]); log('queued after error', e.message); return { status: 'queued', code: 'AK302', error: e.message, retry: true };
        }
      },

      /** Flush the offline outbox. Called automatically on 'online'. */
      async flush() {
        if (scoped) {
          const ctx=capture(); if (!valid(ctx) || !navigator.onLine) return 0;
          let sent=0;
          for (const row of ownedBox(ctx)) {
            if (!valid(ctx)) break;
            if (!row || row.owner!==ctx.owner || row.board!==ctx.board || !row.p ||
                (row.p.src_addr && row.p.src_addr.board_id != null && row.p.src_addr.board_id!==ctx.board)) continue;
            try { const result=await ownedSend(ctx,row); if (result.status!=='queued') sent++; }
            catch(e) { if (!valid(ctx)) break; log('owned publish held',e.code,e.message); }
          }
          return sent;
        }
        const box = readBox(); if (!box.length) return 0;
        const left = [];
        for (const p of box) { try { await rpc('akatsuki_publish', { p }); } catch (e) { if (!isContract(e) && !isRefused(e)) left.push(p); else console.warn('[ak] dropped', e.code, e.message); } }
        writeBox(left); return box.length - left.length;
      },

      /** Read everything addressed to me past my cursor and hand each row to a handler by kind.
       *  Handler may return { addr } (the id it created, to record the pair) and/or { reply }. */
      async consume(handlers, limit = 100) {
        // WF supplies a generation and credential for this consumption cycle.
        // Never acknowledge a response fetched under a different owner/board,
        // even if an async handler or token refresh has completed meanwhile.
        const ctx = opts.consumeContext ? opts.consumeContext() : null;
        const current = () => !opts.consumeContext || (!!ctx && opts.consumeCurrent(ctx));
        if (!current()) return 0;
        async function consumeRpc(fn,args) {
          if (!current()) throw new Error('Consume scope changed');
          if (!ctx) return rpc(fn,args);
          const {data,error} = await supabase.rpc(fn,args).setHeader('Authorization','Bearer '+ctx.token);
          if (!current()) throw new Error('Consume scope changed');
          if (error) throw Object.assign(new Error(error.message),{code:error.code});
          return data;
        }
        const ack = (seq,{addr,reply,status='delivered'}={}) => consumeRpc('akatsuki_ack',{
          p_app:app,p_seq:seq,p_b_addr:addr ?? null,p_reply:reply ?? null,p_status:status
        });
        const rows = await consumeRpc('akatsuki_consume', { p_app: app, p_limit: limit });
        let n = 0;
        for (const r of rows || []) {
          if (!current()) break;
          const h = handlers[r.kind];
          if (!h) {
            if (opts.deferUnknown===true) {
              try { await consumeRpc('akatsuki_defer',{p_app:app,p_seq:r.seq,p_reason:'This request is outside the mounted writer contract'}); }
              catch(e) { log('defer failed',r.seq,e.message); }
            } else await ack(r.seq, { status: 'skipped' });
            continue;
          }
          let res;
          try { res = (await h(r)) || {}; }
          catch (e) {
            if (!current()) break;
            if(opts.deferUnknown===true) {
              try { await consumeRpc('akatsuki_defer',{p_app:app,p_seq:r.seq,p_reason:'Mounted writer confirmation pending'}); }
              catch(err) { log('defer failed',r.seq,err.message); }
            } else {await ack(r.seq, { status: 'rejected' }); log('rejected', r.seq, e.message);}
            continue;
          }
          if (!current()) break;
          if (res.defer) {   // row stays pending; a failed defer call must not reject it
            try { await consumeRpc('akatsuki_defer', { p_app: app, p_seq: r.seq, p_reason: String(res.defer) }); log('deferred', r.seq, res.defer); }
            catch (e) { log('defer failed (pre-R017?)', r.seq, e.message); }
            continue;
          }
          await ack(r.seq, { addr: res.addr, reply: res.reply }); n++;
        }
        return n;
      },

      async ack(seq, { addr, reply, status = 'delivered' } = {}) {
        return rpc('akatsuki_ack', { p_app: app, p_seq: seq, p_b_addr: addr ?? null, p_reply: reply ?? null, p_status: status });
      },

      /** Reply later by the origin's address (R010) — e.g. WF tick: hub.reply('cost','request.created',{id},{status:'done',at}). */
      async reply(fromApp, kind, addr, reply) {
        return rpc('akatsuki_reply', { p_app: app, p_from_app: fromApp, p_kind: kind, p_src_addr: addr, p_reply: reply });
      },

      /** The origin's thing is gone or parked. Keep the link, mark it. */
      async orphan(addr) { return rpc('akatsuki_orphan', { p_a_app: app, p_a_addr: addr }); },

      /** Request / reply — read replies to things I published.
       *  Pages on reply_seq (R010), not seq: a late reply or an un-tick moves reply_seq only.
       *  Keep the max reply_seq you've seen and pass it back as sinceSeq. */
      async replies(kind, sinceSeq = 0) {
        // R017: same shape as consume. Needs R017 on the hub.
        return (await rpc('akatsuki_replies', { p_app: app, p_kind: kind || null, p_since: sinceSeq || 0 })) || [];
      },

      /** Document pattern — write only paths this app owns. The trigger rejects anything else. */
      async put(doc, path, itemKey, value) {
        const row = { doc, path, item_key: itemKey ?? '', owner_app: app, updated_by: app, value, deleted_at: null };
        const { error } = await scopedQuery(ctx => supabase.from('akatsuki_state').upsert(ctx ? {...row,user_id:ctx.owner} : row, { onConflict: 'user_id,doc,path,item_key' }));
        if (error) throw new Error(error.message);
      },
      async remove(doc, path, itemKey) {
        const { error } = await scopedQuery(ctx => supabase.from('akatsuki_state').update({ deleted_at: new Date().toISOString(), updated_by: app }).match({ ...(ctx?{user_id:ctx.owner}:{}),doc, path, item_key: itemKey ?? '' }));
        if (error) throw new Error(error.message);
      },
      /* ── Places (R023).  The hub owns the list; every app reads it and writes only through these. ── */
      /** Live places, in display order: [{ id, label, class, aliases, ord, lat, lng, radius_m }] */
      async places({ withRetired = false } = {}) {
        let q = supabase.from('akatsuki_places').select('id,label,class,aliases,ord,lat,lng,radius_m,retired_at,seq').order('ord').order('label');
        if (!withRetired) q = q.is('retired_at', null);
        const { data, error } = await q;
        if (error) throw Object.assign(new Error(error.message), { code: error.code });
        return data;
      },
      /** Find by id, label or alias (any spelling: 'Shin-Ōkubo', 'shin-okubo', '@home'). */
      matchPlace(list, word) {
        if (!word) return null;
        const slug = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
        const w = slug(word);
        return list.find(p => p.id === word) || list.find(p => p.id === w || slug(p.label) === w || (p.aliases || []).some(a => slug(a) === w)) || null;
      },
      /** Add (or get the existing one).  → { id, label, class, status: 'created' | 'exists' } */
      async addPlace(label, cls = 'out') { const r = await rpc('akatsuki_place_add', { p_label: label, p_class: cls, p_app: app }); return r && r[0]; },
      /** Edit label / class / ord / aliases.  The id never changes. */
      editPlace(id, patch) { return rpc('akatsuki_place_edit', { p_id: id, p: patch, p_app: app }); },
      /** Retire (never deleted; old tasks still resolve). */
      retirePlace(id) { return rpc('akatsuki_place_retire', { p_id: id, p_app: app }); },

      /** Read a whole doc re-grouped by path: { cycles: [...], away: [...], show: true } */
      async doc(doc) {
        const { data, error } = await scopedQuery(() => supabase.from('akatsuki_docs').select('path,owner_app,items,scalar,seq').eq('doc', doc));
        if (error) throw new Error(error.message);
        const out = {}, owners = {};
        for (const r of data) {
          const v = r.items ?? r.scalar;
          if (owners[r.path] && Array.isArray(out[r.path]) && Array.isArray(v)) {
            out[r.path] = out[r.path].concat(v); owners[r.path] += ',' + r.owner_app;
          } else { out[r.path] = v; owners[r.path] = r.owner_app; }
        }
        return { value: out, owners, rows: data };
      },
      /** Live item keys this app owns in a doc, as 'path/item_key' — seeds a diff cache. */
      async keys(doc) {
        const { data, error } = await supabase.from('akatsuki_state').select('path,item_key')
          .match({ doc, owner_app: app }).is('deleted_at', null);
        if (error) throw new Error(error.message);
        return data.map(r => r.path + '/' + r.item_key);
      },

      /** Cached source data (one fetch, many consumers). */
      async cached(source, key) {
        const { data } = await supabase.from('akatsuki_cache').select('payload,fetched_at,expires_at').match({ source, key }).maybeSingle();
        return data && (!data.expires_at || new Date(data.expires_at) > new Date()) ? data.payload : null;
      },

      /** Poll helper: consume on an interval, on focus, and on reconnect. Returns stop(). */
      listen(handlers, ms = 15000) {
        let t = null; const run = () => hub.consume(handlers).catch(e => log('consume failed', e.message));
        const onl = () => { hub.flush().then(run); };
        const vis = () => { if (document.visibilityState === 'visible') run(); };
        window.addEventListener('online', onl); document.addEventListener('visibilitychange', vis);
        t = setInterval(run, ms); run();
        return () => { clearInterval(t); window.removeEventListener('online', onl); document.removeEventListener('visibilitychange', vis); };
      }
    };

    if (!scoped) window.addEventListener('online', () => hub.flush().catch(() => {})); // scoped listener is removed by listen().stop()
    return hub;
  }

  window.Akatsuki = Akatsuki;
})();
