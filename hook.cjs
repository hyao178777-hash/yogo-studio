'use strict';
const fs=require('fs'),path=require('path');
const {normalize}=require('./attention.cjs');
// Deliver one event to this app's own running player, never to another instance.
async function post(route,body,dataDir=process.env.YOGO_DATA_DIR||__dirname){
  const info=JSON.parse(fs.readFileSync(path.join(dataDir,'.local/runtime.json'),'utf8'));
  if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(info.url))return;
  const localRequest={signal:AbortSignal.timeout(1500),redirect:'error'};
  const status=await(await fetch(info.url+'/status',localRequest)).json();
  if(status.appId!=='yogo75-codex-status'||status.instance!==__dirname)return;
  const html=await(await fetch(info.url,localRequest)).text();
  const token=html.match(/const token='([a-f0-9]+)'/)?.[1];if(!token)return;
  await fetch(info.url+route,{...localRequest,method:'POST',headers:{'X-Player-Token':token,'Content-Type':'application/json'},body:JSON.stringify(body)});
}
async function send(input){const event=normalize(input);if(event)await post('/attention',event);}
if(require.main===module){
  // Never approve, deny, block, start the player, or emit model-visible output.
  const deadline=setTimeout(()=>process.exit(0),2200);let data='';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data',c=>{data+=c;if(data.length>1024*1024)process.exit(0);});
  process.stdin.on('end',()=>{Promise.resolve().then(()=>send(JSON.parse(data))).catch(()=>{}).finally(()=>clearTimeout(deadline));});
  process.stdin.on('error',()=>process.exit(0));
}
module.exports={send,post};
