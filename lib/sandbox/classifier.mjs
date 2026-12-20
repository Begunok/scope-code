// Policy applies to fixed sandbox tools, never to user-supplied scripts, model
// requests, host input, or network-settings commands.
import {action,tools} from './panel.mjs';

const rule=(kind,reason)=>Object.freeze({kind,reason});
const rules=Object.freeze({
 'guest.info':rule('diagnostic','Reads fixed guest release and kernel metadata.'),
 'guest.memory':rule('diagnostic','Reads guest memory counters.'),
 'guest.disk':rule('diagnostic','Reads guest disk capacity counters.'),
 'guest.files':rule('workspace-read','Lists potentially private guest workspace file names.'),
 'guest.setup':rule('workspace-read','Reads a setup note that may contain private text.'),
 'guest.chromium':rule('diagnostic','Reports the installed Chromium version; does not open a page.'),
 'guest.browser.demo':rule('browser','Starts Chromium and creates temporary demo state inside the guest.'),
 'guest.registration.demo':rule('synthetic-write','Runs the built-in local form and writes temporary guest files; creates no account.'),
 'guest.os-tools':rule('diagnostic','Reports availability of fixed guest binaries.'),
 'guest.node':rule('diagnostic','Reports guest Node.js and npm versions.'),
 'guest.python':rule('diagnostic','Reports guest Python and pip versions.'),
 'guest.network':rule('guest-metadata','Reports guest addresses and interfaces.'),
 'guest.processes':rule('guest-metadata','Lists guest processes and may expose command arguments.'),
});
const modes=new Set(['ask','auto','full']);
const interactive=new Set(['input','browser','synthetic-write']);

function exactRecord(request){
 if(!request||Array.isArray(request)||typeof request!=='object')throw Error('Invalid guest request.');
 const proto=Object.getPrototypeOf(request);
 if(proto!==Object.prototype&&proto!==null)throw Error('Invalid guest request.');
 const keys=Reflect.ownKeys(request);
 if(keys.length<2||keys.length>3||keys.some(k=>typeof k!=='string'))throw Error('Invalid guest request.');
 const pairs=keys.map(k=>{
  const d=Object.getOwnPropertyDescriptor(request,k);
  if(!d||!d.enumerable||!Object.hasOwn(d,'value'))throw Error('Invalid guest request.');
  return [k,d.value];
 });
 return Object.assign(Object.create(null),Object.fromEntries(pairs));
}

export function guestDecision(mode,request,{publicWeb=false}={}){
 if(!modes.has(mode))mode='ask';
 const raw=exactRecord(request);
 let operation,label,policy;
 if(raw.type==='tool'){
  if(Object.keys(raw).length!==2||typeof raw.id!=='string'||!Object.hasOwn(tools,raw.id)||!Object.hasOwn(rules,raw.id))throw Error('Unknown guest tool. Use tools.');
  operation=Object.freeze({type:'tool',id:raw.id});label=raw.id;policy=rules[raw.id];
 }else{
  operation=Object.freeze(action(raw));
  label=operation.type==='key'?'key '+operation.key:'click '+operation.x+' '+operation.y;
  policy=rule('input','Sends input to the current guest window, whose state is not known to the classifier.');
 }
 let confirm=true,code='ask-mode',reason=policy.reason;
 if(policy.kind==='workspace-read'){
  code='private-workspace';
  reason+=' Workspace reads require confirmation in every mode.';
 }else if(publicWeb===true&&interactive.has(policy.kind)){
  code='public-web';
  reason+=' Public Web is enabled; interactive guest actions require confirmation.';
 }else if(mode==='full'){
  confirm=false;code='full-session';
 }else if(mode==='auto'){
  confirm=policy.kind!=='diagnostic';code=confirm?'review-needed':'fixed-diagnostic';
 }
 return Object.freeze({operation,label,confirm,mode,category:policy.kind,code,reason});
}
export function storedGuestMode(preferred){
 return preferred==='auto'?'auto':'ask';
}
export function parseGuestOperation(words){
 if(!Array.isArray(words))throw Error('Invalid guest operation.');
 const [verb,...a]=words;
 if(verb==='run'&&a.length===1)return {type:'tool',id:a[0]};
 if(verb==='register'&&a.length===1&&a[0]==='demo')return {type:'tool',id:'guest.registration.demo'};
 if(verb==='key'&&a.length===1)return {type:'key',key:a[0]};
 if(verb==='click'&&a.length===2&&a.every(x=>typeof x==='string'&&/^(?:0(?:\.\d{1,16})?|1(?:\.0{1,16})?)$/.test(x)))return {type:'click',x:Number(a[0]),y:Number(a[1])};
 return null;
}
export function describeGuestDecision(decision){
 return (decision.confirm?'Ask':'Allow')+' ['+decision.code+'] '+decision.label+' — '+decision.reason;
}
export function guestToolCategory(id){
 return Object.hasOwn(rules,id)?rules[id].kind:'unclassified';
}
