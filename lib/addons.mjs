import {clean} from './input.mjs';
import {SECRET} from './context.mjs';

export const ADDON_COMMANDS = Object.freeze([
 {name:'/workflows',summary:'Browse or search built-in workflows',usage:'/workflows [keyword or category]'},
 {name:'/workflow',summary:'Load a workflow as an editable draft',usage:'/workflow ID [task and @file#L1-L5]'},
 {name:'/tools',summary:'Browse the offline utility catalog',usage:'/tools [group or keyword]'},
 {name:'/tool',summary:'Run a local utility with literal arguments',usage:'/tool GROUP:ID [--input TEXT] [args]'},
 {name:'/dev',summary:'Run a bounded read-only project utility',usage:'/dev [utility]'},
 {name:'/drafts',summary:'Browse unsent drafts for this project',usage:'/drafts'},
 {name:'/draft',summary:'Save or restore a session-only draft',usage:'/draft save NAME :: text | load NAME | drop NAME'},
 {name:'/find',summary:'Find text in the current conversation',usage:'/find QUERY'},
 {name:'/chatfind',summary:'Search local chat titles in this project',usage:'/chatfind [query]'},
 {name:'/update',summary:'Check npm for a stable Scope Code release',usage:'/update'},
 {name:'/session',summary:'Show remaining requests and active text budget',usage:'/session'},
]);
export const ADDON_MENUS = Object.freeze({
 tools:{heading:'Local tools',hint:'Search by group or name. Enter fills the command without running.'},
 workflows:{heading:'Workflow library',hint:'Type to filter. Enter loads a draft; it does not send.'},
 drafts:{heading:'Session drafts',hint:'Enter restores an unsent draft. /draft save NAME :: text'},
 chatfind:{heading:'Find project chats',hint:'Type to filter chat titles. Enter opens a local chat.'},
});
const split=(value)=>{
 const m=/^(\S+)(?:\s+([\s\S]+))?$/u.exec(value);
 return [m?.[1]??'',m?.[2]??''];
};
const find=(s,q)=>String(s).toLowerCase().includes(q);
const safeName=/^[a-z][a-z0-9_-]{0,23}$/;
const MAX_DRAFTS=16,MAX_DRAFT_BYTES=16000;
let workflowApi;
const workflows=()=>workflowApi??=import('./workflow-catalog.mjs');
const idFor=(desk,name)=>JSON.stringify([desk.root,name]);
function compose(desk,value,info){
 desk.setMenu('');
 desk.editor.keys('CLEAR');
 desk.editor.keys('INSERT',value);
 desk.scroll=0;
 desk.info=info;
}
function queryMenu(desk,name,arg){
 desk.setMenu(name);
 desk.query=arg;
}
export async function runAddonCommand(desk,cmd,arg=''){
 switch(cmd){
 case '/workflows': {
  desk.workflowSearch=(await workflows()).searchWorkflows;
  queryMenu(desk,'workflows',arg);
  return true;
 }
 case '/workflow': {
  const [id,task]=split(arg);
  if(!id)return runAddonCommand(desk,'/workflows');
  const {getWorkflow,formatWorkflow}=await workflows();
  const recipe=getWorkflow(id);
  if(!recipe)throw Error('Unknown workflow. Use /workflows to browse.');
  compose(desk,formatWorkflow(recipe,task),'Workflow draft loaded. Edit, then Enter to preview. Nothing sent.');
  return true;
 }
 case '/tools':{
  await desk.loadLocalHints();
  queryMenu(desk,'tools',arg);
  return true;
 }
 case '/tool':{
  if(!arg)return runAddonCommand(desk,'/tools');
  const {parseToolLine,localToolHelp,runLocalTool}=await import('./tools-local.mjs');
  const [id,...args]=parseToolLine(arg);
  if(id==='help'){
   if(args.length!==1)throw Error('Use /tool help GROUP:ID.');
   desk.say('LOCAL',(await localToolHelp(args[0]))+'\nIn the TUI, replace --stdin with --input TEXT.');
   return true;
  }
  if(SECRET.test(arg))throw Error('Possible credential in the local tool input.');
  let input=null;
  if(args[0]==='--input'){
   args.shift();
   if(!args.length)throw Error('Use /tool GROUP:ID --input TEXT [arguments].');
   input=args.shift();
  }
  if(args[0]==='--')args.shift();
  const output=clean(await runLocalTool(id,args,{root:desk.root,input}));
  if(SECRET.test(output))throw Error('Possible credential in the result. Result hidden from the chat display.');
  desk.say('LOCAL',output.length>35000?output.slice(0,35000)+'\n[Output shortened; use the shell command for the full result.]':output||'(empty result)');
  desk.info='Local tool complete. Nothing sent.';
  return true;
 }
 case '/dev':{
  const {runDevCommand}=await import('./dev-commands.mjs');
  const text=await runDevCommand(arg,{root:desk.root,profile:desk.p});
  desk.say('LOCAL',text);
  desk.info='Local utility complete. Nothing sent.';
  return true;
 }
 case '/drafts':
  queryMenu(desk,'drafts','');
  return true;
 case '/draft': {
  const [action,value]=split(arg);
  if(!action)return runAddonCommand(desk,'/drafts');
  desk.drafts??=new Map();
  if(action==='save'){
   const marker=value.indexOf('::');
   const label=marker<0?'':value.slice(0,marker).trim();
   const body=marker<0?'':value.slice(marker+2).trim();
   if(!safeName.test(label)||!body)throw Error('Use /draft save NAME :: text (lowercase name, 1–24 characters).');
   if(clean(body)!==body||SECRET.test(body))throw Error('Remove invisible controls or credentials before saving this draft.');
   if(Buffer.byteLength(body)>MAX_DRAFT_BYTES)throw Error('Drafts are limited to 16,000 UTF-8 bytes.');
   const key=idFor(desk,label);
   if(!desk.drafts.has(key)&&desk.drafts.size>=MAX_DRAFTS)throw Error('At most 16 session drafts. Drop one before saving another.');
   desk.drafts.set(key,{name:label,root:desk.root,body});
   desk.info='Saved this draft in memory: '+label;
  }else if(['load','drop'].includes(action)&&safeName.test(value)){
   const key=idFor(desk,value),draft=desk.drafts.get(key);
   if(!draft)throw Error('No matching draft in this project. Open /drafts.');
   if(action==='load')compose(desk,draft.body,'Draft restored. Nothing sent.');
   else{desk.drafts.delete(key);desk.info='Dropped session draft: '+value;}
  }else throw Error('Use /draft save NAME :: text, /draft load NAME or /draft drop NAME.');
  return true;
 }
 case '/chatfind':
  desk.chatTitleCache=desk.chatStore.list();
  queryMenu(desk,'chatfind',arg);
  return true;
 case '/find':{
  if(!arg||arg.length>100)throw Error('Use /find QUERY (1–100 characters).');
  const q=arg.toLowerCase(),results=[];
  for(const [role,text] of [...desk.news].reverse()){
   if(role==='SEARCH')continue;
   for(const line of text.split('\n')){
    const spot=line.toLowerCase().indexOf(q);
    if(spot===-1)continue;
    const start=Math.max(0,spot-44),end=Math.min(line.length,spot+110);
    results.push(role+': '+(start?'…':'')+line.slice(start,end)+(end<line.length?'…':''));
    if(results.length>=12)break;
   }
   if(results.length>=12)break;
  }
  desk.say('SEARCH',results.length?results.join('\n'):'No matches in the current conversation.');
  desk.info='Local search. Nothing sent.';
  return true;
 }
 case '/update':{
  if(arg)throw Error('Use /update to check. To install, exit and run scopecode update --apply.');
  const {checkUpdate}=await import('./update.mjs');
  const result=await checkUpdate(desk.version);
  desk.say('LOCAL',result.message);
  return true;
 }
 case '/session':{
  const p=desk.p;
  const limit=p.get('max_calls'),text=p.get('context_bytes'),out=p.get('max_output');
  desk.say('LOCAL',[
   'Requests used: '+desk.calls+' / '+limit+' ('+Math.max(0,limit-desk.calls)+' remaining)',
   'Context ceiling: '+text+' UTF-8 bytes',
   'Output ceiling: '+out+' tokens per request',
   'Automatic selection: '+(p.get('auto_context')?'on':'off'),
   'Model: '+(p.get('model')||'not set')+' · Effort: '+p.get('effort'),
   'Press Enter to preview; only Ctrl+G or F8 sends.'
  ].join('\n'));
  return true;
 }
 default: return false;
 }
}
export function addonChoices(desk){
 const q=desk.query.trim().toLowerCase();
 switch(desk.menu){
 case 'tools':
  return (desk.localSelection?.(desk.localCatalog??[],q)??[])
   .map(t=>[t.key+' · '+t.summary,'COMPLETE /tool '+t.key]);
 case 'workflows':
  return (desk.workflowSearch?.(q)??[]).map(r=>[r.title+' · '+r.category+' · '+r.id,'/workflow '+r.id]);
 case 'drafts':
  return [...(desk.drafts?.values()??[])].filter(x=>x.root===desk.root&&find(x.name,q)).sort((a,b)=>a.name.localeCompare(b.name)).map(x=>[x.name,'/draft load '+x.name]);
 case 'chatfind':
  return (desk.chatTitleCache??[]).filter(x=>find(x.title,q)).map(x=>[(x.pinned?'[PIN] ':'')+x.title,'/chat open '+x.id]);
 default:return null;
 }
}
