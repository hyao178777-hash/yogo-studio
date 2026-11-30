'use strict';
// Merge display-only YOGO hooks into Claude Code user settings (~/.claude/settings.json).
// Usage: node scripts/install-agent-hooks.cjs [--remove]
const fs=require('fs'),path=require('path'),os=require('os');
const {randomUUID}=require('node:crypto');
const root=path.resolve(__dirname,'..');
const statusMessage='YOGO Studio: display agent status';
function definition({exe=process.execPath,script=path.join(root,'agent-hook.cjs'),dataDir=process.env.YOGO_DATA_DIR||root}={}){
  // Exec form preserves paths with spaces on both platforms and never invokes a shell.
  const handler={type:'command',command:exe,args:[script,'claude-code','--data',dataDir],timeout:3,onFailure:'continue',statusMessage};
  const matchers={PreToolUse:'AskUserQuestion|ExitPlanMode',Notification:'permission_prompt|elicitation_dialog'};
  return Object.fromEntries(['UserPromptSubmit','PreToolUse','PostToolUse','PostToolUseFailure','PermissionRequest','Notification','Stop','StopFailure','SessionEnd']
    .map(event=>[event,[{...(matchers[event]?{matcher:matchers[event]}:{}),hooks:[{...handler}]}]]));
}
function merge(config,defs,remove=false){
  const result=structuredClone(config);
  const hooks=result.hooks??{};
  for(const [event,groups] of Object.entries(defs)){
    const handler=groups[0].hooks[0];
    const quoteLegacy=value=>'"'+value.replaceAll('\\','/')+'"';
    const [script,agent,flag,dataDir]=handler.args;
    const legacy=[quoteLegacy(handler.command),quoteLegacy(script),agent,flag,quoteLegacy(dataDir)].join(' ');
    const marked=h=>h.statusMessage===statusMessage&&Array.isArray(h.args)&&
      /(?:^|[\\/])agent-hook\.cjs$/.test(h.args[0])&&h.args[1]===agent&&h.args[2]===flag;
    const ours=h=>h.type==='command'&&(marked(h)||
      (!h.statusMessage&&!h.args&&h.timeout===3&&h.command===legacy));
    const kept=(hooks[event]??[]).flatMap(group=>{
      const remaining=group.hooks.filter(h=>!ours(h));
      if(remaining.length===group.hooks.length)return [group];
      return remaining.length?[{...group,hooks:remaining}]:[];
    });
    if(!remove)kept.push(...groups);
    if(kept.length)hooks[event]=kept;
    else delete hooks[event];
  }
  if(Object.keys(hooks).length)result.hooks=hooks;
  else if(Object.keys(config.hooks??{}).length)delete result.hooks;
  return result;
}
function install({remove=false,file=path.join(process.env.CLAUDE_CONFIG_DIR||path.join(os.homedir(),'.claude'),'settings.json'),...options}={}){
  const read=()=>{
    try{return fs.readFileSync(file,'utf8');}
    catch(error){if(error.code==='ENOENT')return null;throw error;}
  };
  const old=read();
  const config=old===null?{}:JSON.parse(old.replace(/^\uFEFF/,''));
  if(!config||typeof config!=='object'||Array.isArray(config)){
    throw new Error('Claude Code settings must be a JSON object');
  }
  if(config.hooks!=null&&(typeof config.hooks!=='object'||Array.isArray(config.hooks))){
    throw new Error('Claude Code hooks settings must be a JSON object');
  }
  const next=merge(config,definition(options),remove);
  if(JSON.stringify(next)===JSON.stringify(config))return {file,changed:false};

  fs.mkdirSync(path.dirname(file),{recursive:true});
  const suffix=randomUUID();
  const temp=file+'.yogo-tmp-'+suffix;
  const mode=old===null?0o600:fs.statSync(file).mode&0o777;
  try{
    fs.writeFileSync(temp,JSON.stringify(next,null,2)+'\n',{flag:'wx',mode});
    if(read()!==old)throw new Error('Claude Code settings changed during installation. Please run the installer again.');
    if(old!==null)fs.copyFileSync(file,file+'.yogo-backup-'+Date.now()+'-'+suffix,fs.constants.COPYFILE_EXCL);
    fs.renameSync(temp,file);
  }finally{
    fs.rmSync(temp,{force:true});
  }
  return {file,changed:true};
}
if(require.main===module){
  const remove=process.argv.includes('--remove'),{file,changed}=install({remove});
  console.log((remove?'YOGO Claude Code hooks removed':'YOGO Claude Code hooks installed')+(changed?'':' (no change)')+': '+file+'\nNew Claude Code sessions pick them up; restart running sessions. No permission settings were changed.');
}
module.exports={definition,merge,install};
