// A2B-8: opt-in adapters for the enrolled writer boundary. The legacy
// hub and bridge remain mounted in production until coordinated activation.
import {applyRoadmap,reflectCC} from "./wf-revision-writers.mjs";
import {eligible} from "./wf-revision-completion.mjs";
import {openTaskOutbox} from "./wf-revision-outbox.mjs";

const uuid=x=>typeof x==="string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const text=x=>typeof x==="string"&&!!x.trim();
const item=x=>typeof x==="string"&&/^(app|study|office):.+$/.test(x);
const object=x=>!!x&&typeof x==="object"&&!Array.isArray(x);
const version=x=>Number.isSafeInteger(x)&&x>=1;
const writable=x=>version(x)&&x<Number.MAX_SAFE_INTEGER;
const seq=x=>typeof x==="string"&&/^[1-9][0-9]{0,18}$/.test(x);
const iso=x=>typeof x==="string"&&Number.isFinite(Date.parse(x));
const defer=message=>({defer:message});

export function openRevisionRoadmap({client,owner,board,epoch,token,current,refresh=async()=>{}}) {
  if(!client||!uuid(owner)||!uuid(epoch)||!text(board)||!text(token)||typeof current!=="function")
    throw Error("Verified Roadmap owner, board and enrollment required");
  const scope=Object.freeze({owner,board,epoch,token});
  const guard=()=>{if(!current(scope))throw Error("Roadmap scope changed");};
  const queue=openTaskOutbox(owner,board,async()=>{throw Error("Roadmap cannot drain the task queue");},epoch);
  async function rpc(name,args) {
    guard();
    const reply=await client.rpc(name,args).setHeader("Authorization","Bearer "+token);
    guard();
    if(!reply||reply.error||!Array.isArray(reply.data)||reply.data.length!==1||!object(reply.data[0]))
      throw Error("Roadmap endpoint not confirmed");
    return reply.data[0];
  }
  async function noPending(key) {
    const state=await queue.inspect();
    guard();
    if(!Array.isArray(state.operations)||state.operations.some(op=>!object(op)||op.item===key||op.item==="__lifecycle"||op.batch))
      throw Error("Task or board has retained local work");
  }
  // The publication/consumer contract must carry this exact observation.
  // A new read is never substituted for a missing incoming revision.
  async function observe(key,sub) {
    if(!item(key)||!text(sub))throw Error("Invalid Roadmap source");
    await noPending(key);
    const row=await rpc("read_entry",{p_board:board,p_item:key});
    if(row.epoch!==epoch||!writable(row.revision)||!eligible({payload:row.payload},sub,true))
      throw Error("Roadmap source is not an eligible enrolled task");
    await noPending(key);
    return Object.freeze({board_id:board,item_key:key,sub_id:sub,observed_revision:row.revision,enrollment_epoch:epoch});
  }
  async function handle(intent) {
    try {
      guard();
      if(!object(intent)||intent.board!==board||intent.epoch!==epoch||!seq(intent.seq)||
         !item(intent.item)||!text(intent.sub)||!writable(intent.base)||
         !["task.done","task.skipped"].includes(intent.kind)||!iso(intent.createdAt)||!iso(intent.requestedAt))
        return defer("Original Roadmap revision, enrollment or request identity missing");
      await noPending(intent.item);
      let receipt,answer;
      const result=await applyRoadmap({id:intent.seq,board,item:intent.item,sub:intent.sub,base:intent.base,kind:intent.kind},
        async op=>{
          guard();
          receipt=await rpc("apply_roadmap",{p_board:board,p_epoch:epoch,p_seq:intent.seq,
            p_item:op.item,p_sub:op.intent.sub,p_base:op.base,p_kind:intent.kind});
          if(["applied","replayed"].includes(receipt.status)&&!iso(receipt.at))
            throw Error("Roadmap receipt timestamp missing");
          return receipt;
        },async()=>{
          guard();
          // Confirm the current preview snapshot; never paint the original
          // commit over a later reopen. The hub itself sends the reply.
          await refresh(intent.item);
          guard();
          answer={reply:{status:"applied",at:new Date(receipt.at).toISOString()}};
        });
      return result==="confirmed"&&answer?answer:defer("Roadmap request needs revision review");
    } catch(e) {
      return defer("Roadmap confirmation pending; retain original request");
    }
  }
  return Object.freeze({observe,handle});
}

// A trusted bridge calls this adapter with its narrow, pre-bound RPC client.
// The real bridge credential must never be embedded in a browser bundle.
// The isolated browser fixture supplies a server-side role-bound shim only.
export function openRevisionCC({client,board,epoch,current}) {
  if(!client||!text(board)||!uuid(epoch)||typeof current!=="function")
    throw Error("Verified trusted CC scope required");
  const scope=Object.freeze({board,epoch});
  const guard=()=>{if(!current(scope))throw Error("CC scope changed");};
  async function rpc(name,args) {
    guard();
    const result=await client.rpc(name,args);
    guard();
    if(!result||result.error||!Array.isArray(result.data))throw Error("CC endpoint not confirmed");
    return result.data;
  }
  async function readBoard() {
    const rows=await rpc("read_cc",{p_board:board,p_epoch:epoch});
    const seen=new Set();
    for(const row of rows) {
      if(!object(row)||row.epoch!==epoch||!item(row.item)||seen.has(row.item)||
         !version(row.revision)||!version(row.team_revision)||typeof row.current_flag!=="boolean"||typeof row.desired!=="boolean")
        throw Error("Incomplete trusted CC observation");
      seen.add(row.item);
    }
    return rows;
  }
  async function reflectBoard() {
    const first=await readBoard();
    if(!first.length)return {status:"empty",items:[]};
    const results=[];
    for(const initial of first) {
      let observed;
      const status=await reflectCC(async()=>{
        observed=(await readBoard()).find(row=>row.item===initial.item);
        if(!observed)throw Error("CC entry no longer available");
        return {board,item:observed.item,revision:observed.revision,current:observed.current_flag,desired:observed.desired};
      },async op=>{
        guard();
        if(!observed||op.board!==board||op.item!==observed.item||op.base!==observed.revision||
           op.intent.field!=="ccActive"||op.intent.value!==observed.desired||!writable(op.base))
          throw Error("CC intent does not match its observation");
        const rows=await rpc("reflect_cc",{p_board:board,p_epoch:epoch,p_item:op.item,p_base:op.base,
          p_team_revision:observed.team_revision,p_desired:op.intent.value});
        if(rows.length!==1||!object(rows[0]))throw Error("CC acknowledgment missing");
        return rows[0];
      });
      results.push({item:initial.item,status});
    }
    // A replay proves an earlier commit, not today's desired flag. A fresh
    // read verifies the current scope and team; an unsettled pass is not success.
    const final=await readBoard();
    const complete=final.length===first.length&&final.every(row=>row.current_flag===row.desired&&first.some(f=>f.item===row.item));
    guard();
    return {status:complete&&results.every(row=>["current","confirmed"].includes(row.status))?"confirmed":"review",items:results};
  }
  return Object.freeze({reflectBoard});
}
