'use strict';
// Merge display-only YOGO hooks into Claude Code user settings (~/.claude/settings.json).
// Usage: node scripts/install-agent-hooks.cjs [--remove]
const fs=require('fs'),path=require('path'),os=require('os');
const root=path.resolve(__dirname,'..');
const ours=h=>typeof h?.command==='string'&&h.command.includes('agent-hook.cjs');
const quote=s=>{if(/["$`]/.test(s))throw new Error('路径包含不支持的字符：'+s);return '"'+s.replaceAll('\\','/')+'"';};
// Claude Code runs hook commands in Git Bash on Windows, so use forward slashes and double quotes.
function definition({exe=process.execPath,script=path.join(root,'agent-hook.cjs'),dataDir=process.env.YOGO_DATA_DIR||root,agent='claude-code'}={}){
  const handler={type:'command',command:`${quote(exe)} ${quote(script)} ${agent} --data ${quote(dataDir)}`,timeout:3};
  const matchers={PreToolUse:'AskUserQuestion|ExitPlanMode',Notification:'permission_prompt|elicitation_dialog'};
  return Object.fromEntries(['UserPromptSubmit','PreToolUse','PostToolUse','PostToolUseFailure','PermissionRequest','Notification','Stop','StopFailure','SessionEnd']
    .map(event=>[event,[{...(matchers[event]?{matcher:matchers[event]}:{}),hooks:[{...handler}]}]]));
}
function merge(config,defs,remove=false){
  const result=structuredClone(config||{});result.hooks??={};
  for(const event of new Set([...Object.keys(defs),...Object.keys(result.hooks)])){
    const old=(result.hooks[event]||[]).map(g=>({...g,hooks:(g.hooks||[]).filter(h=>!ours(h))})).filter(g=>g.hooks.length);
    result.hooks[event]=remove?old:[...old,...(defs[event]||[])];
    if(!result.hooks[event].length)delete result.hooks[event];
  }
  if(!Object.keys(result.hooks).length)delete result.hooks;
  return result;
}
function install({remove=false,file=path.join(process.env.CLAUDE_CONFIG_DIR||path.join(os.homedir(),'.claude'),'settings.json'),...options}={}){
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const old=fs.existsSync(file)?fs.readFileSync(file,'utf8'):null;
  const updated=JSON.stringify(merge(old?JSON.parse(old):{},definition(options),remove),null,2)+'\n';
  if(updated!==old){
    if(old!==null)fs.copyFileSync(file,file+'.yogo-backup-'+Date.now());
    fs.writeFileSync(file+'.yogo-tmp',updated);fs.renameSync(file+'.yogo-tmp',file);
  }
  return {file,changed:updated!==old};
}
if(require.main===module){
  const remove=process.argv.includes('--remove'),{file,changed}=install({remove});
  console.log((remove?'YOGO Claude Code hooks removed':'YOGO Claude Code hooks installed')+(changed?'':' (no change)')+': '+file+'\nNew Claude Code sessions pick them up; restart running sessions. No permission settings were changed.');
}
module.exports={definition,merge,install};
