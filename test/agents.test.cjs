'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('fs'),os=require('os'),path=require('path'),{spawn,execFileSync}=require('child_process');
const {AgentStates,fromHook}=require('../agents.cjs');
const {aggregate}=require('../codex-watch.cjs');
const {event}=require('../agent-hook.cjs');
const {definition,merge,install}=require('../scripts/install-agent-hooks.cjs');
const root=path.resolve(__dirname,'..');
const hook=(name,extra={})=>({hook_event_name:name,session_id:'s1',prompt:'private prompt',tool_input:{command:'private command'},...extra});

test('Claude Code hook events map to display states; unrelated events are ignored',()=>{
  assert.equal(fromHook(hook('UserPromptSubmit')),'busy');
  assert.equal(fromHook(hook('PostToolUse')),'busy');
  assert.equal(fromHook(hook('PostToolUseFailure')),'busy');
  assert.equal(fromHook(hook('PermissionRequest')),'waiting');
  assert.equal(fromHook(hook('PreToolUse',{tool_name:'AskUserQuestion'})),'waiting');
  assert.equal(fromHook(hook('PreToolUse',{tool_name:'Bash'})),null);
  assert.equal(fromHook(hook('Notification',{notification_type:'permission_prompt'})),'waiting');
  assert.equal(fromHook(hook('Notification',{notification_type:'idle_prompt'})),null);
  assert.equal(fromHook(hook('Stop')),'done');
  assert.equal(fromHook(hook('StopFailure')),'error');
  assert.equal(fromHook(hook('SessionEnd')),'stopped');
  assert.equal(fromHook(hook('SubagentStop')),null);
  assert.equal(fromHook(hook('toString')),null);
  const e=event(['claude-code'],hook('UserPromptSubmit'));
  assert.deepEqual(e,{agent:'claude-code',session:'s1',state:'busy'});assert.ok(!JSON.stringify(e).includes('private'));
  assert.deepEqual(event(['cursor','--session','x','--state','done'],null),{agent:'cursor',session:'x',state:'done'});
  assert.equal(event(['claude-code'],hook('SubagentStop')),null);
});

test('agent states: validation, priority with Codex, new batch clears results, stop and stale expiry',()=>{
  let t=0;const a=new AgentStates({staleMs:1000,now:()=>t});
  assert.throws(()=>a.accept({agent:'x',session:'s',state:'nope'}));
  assert.throws(()=>a.accept({agent:'bad id',session:'s',state:'busy'}));
  a.accept({agent:'claude-code',session:'1',state:'busy'});a.accept({agent:'claude-code',session:'2',state:'busy'});
  assert.equal(aggregate([{state:'done'},...a.entries()]).state,'busy');
  a.accept({agent:'claude-code',session:'1',state:'waiting'});
  assert.equal(aggregate(a.entries()).state,'waiting');assert.equal(aggregate(a.entries()).waiting,1);
  a.accept({agent:'claude-code',session:'1',state:'done'});a.accept({agent:'claude-code',session:'2',state:'error'});
  assert.equal(aggregate(a.entries()).state,'error');
  a.accept({agent:'claude-code',session:'1',state:'busy'});
  assert.deepEqual(a.snapshot(),[{agent:'claude-code',state:'busy'}]); // previous results cleared
  a.accept({agent:'claude-code',session:'1',state:'stopped'});assert.equal(a.entries().length,0);
  a.accept({agent:'other',session:'9',state:'busy'});t=2000;
  assert.deepEqual(a.snapshot(),[{agent:'other',state:'busy'}]); // status reads don't consume expiration
  assert.equal(a.prune(),true);assert.equal(a.entries().length,0);
  a.accept({agent:'other',session:'9',state:'done'});t=99999;assert.equal(a.entries().length,1); // results do not expire
});

test('installer merges into Claude settings, keeps other hooks and settings, is idempotent and removable',()=>{
  const locations={exe:'C:\\Program Files\\Node\\node.exe',script:'C:\\App\\agent-hook.cjs',dataDir:"C:\\Users\\O'Neil\\YOGO Studio"};
  const defs=definition(locations),handler=defs.Stop[0].hooks[0];
  assert.equal(handler.command,locations.exe);
  assert.deepEqual(handler.args,[locations.script,'claude-code','--data',locations.dataDir]);
  assert.equal(handler.onFailure,'continue');
  assert.equal(defs.PreToolUse[0].matcher,'AskUserQuestion|ExitPlanMode');
  const other={type:'command',command:'node OtherTool/agent-hook.cjs',timeout:3};
  const user={model:'x',hooks:{Stop:[{hooks:[other,{type:'command',command:'notify-me'}]}],PreCompact:[{hooks:[{type:'command',command:'keep'}]}]}};
  const once=merge(user,defs),twice=merge(once,defs);
  assert.deepEqual(twice,once);assert.equal(once.model,'x');
  assert.equal(once.hooks.Stop.length,2);assert.deepEqual(once.hooks.Stop[0],user.hooks.Stop[0]);
  assert.deepEqual(merge(once,defs,true),user);
  const moved=definition({...locations,script:'C:\\New Location\\agent-hook.cjs'});
  assert.deepEqual(merge(once,moved),merge(user,moved));
  const legacy=structuredClone(user);
  legacy.hooks.Stop.push({hooks:[{type:'command',timeout:3,command:'"C:/Program Files/Node/node.exe" "C:/App/agent-hook.cjs" claude-code --data "C:/Users/O\'Neil/YOGO Studio"'}]});
  assert.deepEqual(merge(legacy,defs),once);
  assert.deepEqual(merge({},defs,true),{});
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'yogo-claude-settings-')),file=path.join(dir,'settings.json');
  try{
    assert.equal(install({file,remove:true}).changed,false);
    assert.equal(fs.existsSync(file),false);
    const bytes='\uFEFF'+JSON.stringify(user);
    fs.writeFileSync(file,bytes,{mode:0o600});
    assert.equal(install({file,remove:true}).changed,false);
    assert.equal(fs.readFileSync(file,'utf8'),bytes);
    assert.equal(install({file}).changed,true);assert.equal(install({file}).changed,false);
    const backups=fs.readdirSync(dir).filter(f=>f.includes('yogo-backup'));
    assert.equal(backups.length,1);assert.equal(fs.readFileSync(path.join(dir,backups[0]),'utf8'),bytes);
    if(process.platform!=='win32')assert.equal(fs.statSync(file).mode&0o777,0o600);
    install({file,remove:true});assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),user);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('agent hook reaches the running player and drives the combined follow state',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'yogo-agent-api-'));
  const sessions=path.join(dir,'sessions'),transcript=path.join(sessions,'rollout.jsonl');
  fs.writeFileSync(path.join(dir,'config.json'),JSON.stringify({port:0,voiceEnabled:false,codexDialEnabled:false,sessionsRoot:sessions}));
  const child=spawn(process.execPath,[path.join(root,'player.cjs')],{env:{...process.env,YOGO_DATA_DIR:dir},stdio:['ignore','pipe','pipe']});
  try{
    let output='';
    child.stderr.on('data',chunk=>{output+=chunk;});
    const url=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Server start timeout: '+output)),7000);
      child.stdout.on('data',d=>{output+=d;const m=output.match(/PLAYER (http:\/\/127\.0\.0\.1:\d+)/);if(m){clearTimeout(timer);resolve(m[1]);}});
      child.once('exit',c=>{clearTimeout(timer);reject(Error('Server exit '+c+': '+output));});
      child.once('error',e=>{clearTimeout(timer);reject(e);});
    });
    const token=(await(await fetch(url)).text()).match(/const token='([a-f0-9]+)'/)[1];
    const post=(route,data)=>fetch(url+route,{method:'POST',headers:{'X-Player-Token':token,'Content-Type':'application/json'},body:JSON.stringify(data)});
    await post('/stop',{}); // manual mode: compute follow without touching a real keyboard
    const installed=definition({dataDir:dir}).Stop[0].hooks[0];
    const run=input=>execFileSync(installed.command,installed.args,{input:JSON.stringify(input)});
    const status=()=>fetch(url+'/status').then(r=>r.json());
    assert.equal((await status()).follow.error,'');
    assert.equal(run(hook('UserPromptSubmit')).length,0); // hooks print nothing
    assert.equal((await status()).follow.state,'busy');
    run(hook('PermissionRequest'));assert.equal((await status()).follow.state,'waiting');
    run(hook('Stop'));const s=await status();assert.equal(s.follow.state,'done');assert.deepEqual(s.agents,[{agent:'claude-code',state:'done'}]);
    assert.equal((await post('/agent',{agent:'x',session:'y',state:'bogus'})).status,500);
    assert.equal((await fetch(url+'/agent',{method:'POST',body:'{}'})).status,403);
    execFileSync(process.execPath,[path.join(root,'agent-hook.cjs'),'my-agent','--session','a1','--state','busy','--data',dir]);
    assert.equal((await status()).follow.state,'busy');

    fs.mkdirSync(sessions);
    fs.writeFileSync(transcript,JSON.stringify({type:'session_meta',payload:{id:'codex-test'}})+'\n');
    const append=(type,turn_id)=>fs.appendFileSync(transcript,JSON.stringify({type:'event_msg',payload:{type,turn_id}})+'\n');
    const waitFor=async predicate=>{
      for(let i=0;i<100;i++){
        const current=(await status()).follow;
        if(predicate(current))return current;
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      assert.fail('Timed out waiting for combined follow state');
    };
    run(hook('SessionEnd'));
    assert.equal((await post('/agent',{agent:'my-agent',session:'a1',state:'stopped'})).status,200);
    await waitFor(s=>s.tracked===1);
    append('task_started','turn1');await waitFor(s=>s.state==='busy');
    run(hook('UserPromptSubmit'));
    append('error','turn1');await waitFor(s=>s.failed===1);
    run(hook('Stop'));assert.equal((await status()).follow.state,'error');
    run(hook('UserPromptSubmit'));
    run(hook('StopFailure'));assert.equal((await status()).follow.failed,1);
    append('task_started','turn2');await waitFor(s=>s.state==='busy'&&s.failed===0);
    append('task_complete','turn2');await waitFor(s=>s.state==='done');
  }finally{
    if(child.pid&&child.exitCode===null&&child.signalCode===null)await new Promise(r=>{child.once('exit',r);child.kill();});
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
