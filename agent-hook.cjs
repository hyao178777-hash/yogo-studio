'use strict';
// Display-only status bridge for agents other than Codex. Never approves, blocks or prints.
//   Claude-style hook (JSON on stdin):  node agent-hook.cjs <agent-id> [--data <dir>]
//   Any other agent or script:          node agent-hook.cjs <agent-id> --session <id> --state <busy|waiting|done|error|stopped> [--data <dir>]
const {post}=require('./hook.cjs');
const {fromHook}=require('./agents.cjs');
function event(argv,input){
  const agent=argv[0],opt=name=>{const i=argv.indexOf(name);return i>0?argv[i+1]:undefined;};
  const state=opt('--state')??fromHook(input),session=opt('--session')??input?.session_id;
  return state&&session?{agent,session:String(session),state}:null;
}
if(require.main===module){
  const argv=process.argv.slice(2),data=(()=>{const i=argv.indexOf('--data');return i>0?argv[i+1]:undefined;})();
  const deadline=setTimeout(()=>process.exit(0),2200);
  const deliver=raw=>Promise.resolve().then(()=>{const e=event(argv,raw===null?null:JSON.parse(raw||'{}'));if(e)return post('/agent',e,data);}).catch(()=>{}).finally(()=>clearTimeout(deadline));
  if(argv.includes('--state'))deliver(null);
  else{
    let raw='';process.stdin.setEncoding('utf8');
    process.stdin.on('data',c=>{raw+=c;if(raw.length>1024*1024)process.exit(0);});
    process.stdin.on('end',()=>deliver(raw));
    process.stdin.on('error',()=>process.exit(0));
  }
}
module.exports={event};
