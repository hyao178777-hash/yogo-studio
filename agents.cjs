'use strict';
// Status from agents other than Codex (Claude Code hooks, or any tool posting plain states).
// Only agent id, session id and state are kept; prompts, tools and output are never stored.
const STATES=new Set(['busy','waiting','done','error','stopped']);
const ID=/^[A-Za-z0-9._:-]{1,128}$/;
const isActive=s=>s?.state==='busy'||s?.state==='waiting';
// Claude Code hook events. Other Claude-compatible CLIs use the same names.
function fromHook(input){
  const e=input?.hook_event_name;
  if(['UserPromptSubmit','PostToolUse','PostToolUseFailure'].includes(e))return 'busy';
  if(e==='PreToolUse')return /^(AskUserQuestion|ExitPlanMode)$/.test(input.tool_name||'')?'waiting':null;
  if(e==='PermissionRequest')return 'waiting';
  if(e==='Notification')return ['permission_prompt','elicitation_dialog'].includes(input.notification_type)?'waiting':null;
  if(e==='Stop')return 'done';
  if(e==='StopFailure')return 'error';
  if(e==='SessionEnd')return 'stopped';
  return null;
}
class AgentStates {
  // An interrupted turn can lack a Stop hook, so active states expire after staleMs of silence.
  constructor({staleMs=15*60*1000,now=Date.now}={}){this.staleMs=staleMs;this.now=now;this.map=new Map();this.lastEvent=null;}
  accept(e,startBatch=()=>true){
    if(!e||typeof e.agent!=='string'||!ID.test(e.agent)||typeof e.session!=='string'||!ID.test(e.session)||!STATES.has(e.state))throw new Error('Invalid agent event');
    this.prune();this.lastEvent={agent:e.agent,state:e.state};
    const key=e.agent+'/'+e.session;
    if(e.state==='stopped'){this.map.delete(key);return;}
    if(isActive(e)&&!this.hasActive()&&startBatch())this.clearResults();
    this.map.delete(key);this.map.set(key,{agent:e.agent,sessionId:key,state:e.state,at:this.now()});
    if(this.map.size>256)this.map.delete(this.map.keys().next().value);
  }
  prune(){
    let changed=false;
    const now=this.now();
    for(const [k,s] of this.map)if(isActive(s)&&now-s.at>=this.staleMs){this.map.delete(k);changed=true;}
    return changed;
  }
  // Reading status must not consume an expiration before the playback timer sees it.
  entries(){return [...this.map.values()];}
  hasActive(){return this.entries().some(isActive);}
  clearResults(){for(const [key,entry] of this.map)if(!isActive(entry))this.map.delete(key);}
  snapshot(){return this.entries().map(({agent,state})=>({agent,state}));}
}
module.exports={AgentStates,fromHook};
