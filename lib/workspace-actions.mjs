import {clean} from './input.mjs';
import {SECRET} from './context.mjs';

export const WORKSPACE_COMMANDS=Object.freeze([
 {name:'/search',summary:'Find literal text in this project, with line references',usage:'/search TEXT'},
 {name:'/inspect',summary:'Read a bounded range of local source lines',usage:'/inspect PATH[#LSTART-LEND]'},
 {name:'/focus',summary:'Manage exact local context pins for this project',usage:'/focus [list|add|drop|clear|strict]'},
 {name:'/focus add',summary:'Pin exact lines after a local privacy check',usage:'/focus add PATH[#LSTART-LEND]'},
 {name:'/focus drop',summary:'Remove one local context pin by number',usage:'/focus drop NUMBER'},
 {name:'/focus strict',summary:'Exclude unpinned automatic context for this project',usage:'/focus strict [on|off]'},
 {name:'/change',summary:'Inspect Git changes without changing the repository',usage:'/change [status|stat|diff|anchors|history] [working|staged|both]'},
 {name:'/review',summary:'Draft a review using current changed line references',usage:'/review [working|staged|both]'},
 {name:'/session-search',summary:'Find a phrase across this project’s saved sessions',usage:'/session-search TEXT'},
 {name:'/fork',summary:'Fork the saved session without modifying it',usage:'/fork [title]'},
 {name:'/session-export',summary:'Show a local Markdown export of the saved session',usage:'/session-export [ID]'},
]);
export const WORKSPACE_MENUS=Object.freeze({
 'workspace-search':{heading:'Search results',hint:'Enter inserts an exact line reference; nothing is sent.'},
 'session-search':{heading:'Saved session search',hint:'Enter opens the matching local session.'},
});
const cap=12;
const plain=s=>typeof s==='string'&&s.length>0&&clean(s)===s&&!SECRET.test(s);
const split=(raw)=>{
 const withArgs=/^([^\s]+)(?:\s+([\s\S]*))?$/.exec(raw.trim());
 return [withArgs?.[1]??'',withArgs?.[2]?.trim()??''];
};
function state(desk,create=false){
 if(!create)return desk.focusByRoot?.get(desk.root)??{pins:[],strict:false};
 desk.focusByRoot??=new Map();
 let f=desk.focusByRoot.get(desk.root);
 if(!f){
  if(desk.focusByRoot.size>=20)throw Error('Too many project focus sets for this run.');
  f={pins:[],strict:false};desk.focusByRoot.set(desk.root,f);
 }
 return f;
}
export function focusForRequest(desk,draft){
 const {pins,strict}=state(desk);
 return {pins:[...pins],strict,searchText:pins.length?draft+'\n\n'+pins.join(' '):draft};
}
export function parseWorkspaceReference(raw){
 let input=String(raw).trim();
 if(input.startsWith('@'))input=input.slice(1);
 if(!plain(input)||input.length>512)throw Error('Enter a visible project file and an optional line range.');
 let match=/^"([^"]+)"(?:#L(\d+)(?:-L?(\d+))?)?$/i.exec(input);
 if(!match)match=/^([^"\r\n]+?)(?:#L(\d+)(?:-L?(\d+))?)?$/i.exec(input);
 if(!match)throw Error('Quote paths with spaces: "src/my file.js"#L1-L10.');
 const [,path,startRaw,endRaw]=match;
 if(path.includes('#')||path.trim()!==path)throw Error('Use a supported project path.');
 if(startRaw===undefined)return {path};
 const start=Number(startRaw),end=endRaw===undefined?start:Number(endRaw);
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<1||end<start)throw Error('Use a valid line range.');
 return {path,start,end};
}
async function source(root,raw){
 const n=await import('./workspace-nav.mjs');
 const {path,...range}=parseWorkspaceReference(raw);
 return n.inspectWorkspaceLines(root,path,range);
}
function draftRef(desk,anchor){
 const cursor=desk.editor.cursor,t=desk.editor.text;
 const before=cursor>0&&!/\s/u.test(t[cursor-1])?' ':'';
 const after=cursor===t.length||!/\s/u.test(t[cursor])?' ':'';
 desk.editor.keys('INSERT',before+anchor+after);
 desk.info='Reference inserted. Enter previews; nothing sent.';
}
export async function runWorkspaceAction(desk,cmd,arg){
 switch(cmd){
 case '/search': {
  if(!plain(arg)||arg.length>150)throw Error('Use /search TEXT (1–150 characters).');
  const {searchWorkspaceText}=await import('./workspace-nav.mjs');
  const result=await searchWorkspaceText(desk.root,arg);
  desk.workspaceSearch={root:desk.root,...result};
  desk.setMenu('workspace-search');
  desk.info=result.matches.length+' local matches'+(result.truncated?' (limited)':'');
  return true;
 }
 case '/inspect':{
  const result=await source(desk.root,arg);
  desk.say('LOCAL',result.anchor+'\n'+result.lines.map(x=>x.line+' | '+x.text).join('\n'));
  desk.info='Local source only. Nothing sent.';
  return true;
 }
 case '/insert-ref':{
  const result=await source(desk.root,arg);
  draftRef(desk,result.anchor);
  return true;
 }
 case '/focus':{
  const [action,value]=split(arg);
  if(!action||action==='list'){
   const f=state(desk);
   desk.say('LOCAL','Focus: '+(f.strict?'exact references only':'automatic fallback if no references')+'\n'+
    (f.pins.length?f.pins.map((pin,i)=>(i+1)+'. '+pin).join('\n'):'No pins in this project.'));
  }else if(action==='add'){
   const f=state(desk,true);
   if(f.pins.length>=cap)throw Error('At most '+cap+' focus pins. Drop one first.');
   const result=await source(desk.root,value);
   if(!f.pins.includes(result.anchor))f.pins.push(result.anchor);
   desk.info='Pinned '+result.anchor+'; only the preview can approve sending.';
  }else if(action==='drop'){
   const f=state(desk);
   const n=/^[1-9]\d?$/.test(value)?Number(value):0;
   if(n<1||n>f.pins.length)throw Error('Use /focus list, then /focus drop NUMBER.');
   f.pins.splice(n-1,1);
   desk.info='Removed local context pin.';
  }else if(action==='clear'){
   state(desk).pins.length=0;
   desk.info='Cleared local context pins. Strict setting unchanged.';
  }else if(action==='strict'){
   if(value&&!['on','off'].includes(value))throw Error('Use /focus strict [on|off].');
   const f=state(desk,true);
   if(value)f.strict=value==='on';
   desk.info='Exact-context mode: '+(f.strict?'on':'off');
  }else throw Error('Use /focus list, add, drop, clear, or strict.');
  return true;
 }
 case '/change':{
  const {runChangeReview}=await import('./change-review.mjs');
  const [raw,file]=arg.split(/\s+--\s+/,2);
  const args=raw.trim().split(/\s+/u).filter(Boolean);
  if(file)args.push('--',parseWorkspaceReference(file).path);
  desk.say('LOCAL',await runChangeReview(args,{root:desk.root}));
  desk.info='Local Git inspection only. Nothing sent.';
  return true;
 }
 case '/review':{
  const scope=arg||'working';
  if(!['working','staged','both'].includes(scope))throw Error('Use /review [working|staged|both].');
  const {reviewChanges}=await import('./change-review.mjs');
  const result=await reviewChanges({root:desk.root,scope,view:'anchors'});
  const limit=Math.min(8,desk.p.get('max_files'));
  const {formatWorkspaceAnchor}=await import('./workspace-nav.mjs');
  const grouped=new Map();
  for(const value of result.anchors){
   if(!grouped.has(value.path))grouped.set(value.path,[]);
   grouped.get(value.path).push(value);
  }
  const picks=[];
  // Ensure several changed files can contribute even when the first has many hunks.
  while(picks.length<limit&&[...grouped.values()].some(list=>list.length)){
   for(const list of grouped.values()){
    const hit=list.shift();
    if(!hit||picks.length>=limit)continue;
    try{picks.push(formatWorkspaceAnchor(hit.path,hit.start,Math.min(hit.end,hit.start+23)));}catch{}
   }
  }
  if(!picks.length)throw Error('No visible changed text lines to attach. Use /change diff to inspect local deletions and withheld files.');
  desk.setMenu('');
  desk.editor.keys('CLEAR');
  desk.editor.keys('INSERT','Review these changed lines for correctness and regressions. Distinguish confirmed issues from hypotheses and suggest focused tests.\n\n'+picks.join('\n'));
  desk.info='Review draft loaded for '+picks.length+' fragment(s). Edit or Enter to preview.';
  return true;
 }
 case '/session-search':{
  if(!plain(arg)||arg.length>100)throw Error('Use /session-search TEXT (1–100 characters).');
  const results=await desk.chatStore.search(arg);
  desk.sessionMatches={root:desk.root,results};
  desk.setMenu('session-search');
  desk.info=results.length+' local session match(es).';
  return true;
 }
 case '/fork':{
  if(!desk.chat)throw Error('Open a saved chat before forking.');
  const fork=desk.chatStore.fork(desk.chat.id,{title:arg||undefined});
  desk.resumeChat(fork.id);
  desk.info='Opened fork: '+fork.title+'. Original session unchanged.';
  return true;
 }
 case '/session-export':{
  const id=arg||desk.chat?.id;
  if(!id)throw Error('Open a saved chat or specify its ID.');
  const markdown=desk.chatStore.exportMarkdown(id);
  desk.say('LOCAL',markdown.length>34000?markdown.slice(0,33700)+'\n[For the full export use scopecode session export ID.]':markdown);
  return true;
 }
 default:return false;
 }
}
export function workspaceMenuChoices(desk){
 const q=desk.query.toLowerCase().trim();
 if(desk.menu==='workspace-search'){
  if(desk.workspaceSearch?.root!==desk.root)return [];
  return desk.workspaceSearch.matches.filter(x=>!q||[x.path,x.snippet].some(v=>v.toLowerCase().includes(q)))
   .map(x=>[x.path+':'+x.line+'  '+x.snippet,'/insert-ref '+x.anchor]);
 }
 if(desk.menu==='session-search'){
  if(desk.sessionMatches?.root!==desk.root)return [];
  return desk.sessionMatches.results.filter(x=>!q||[x.title,x.excerpt].some(v=>v.toLowerCase().includes(q)))
   .map(x=>[x.title+(x.row?' · '+x.row:'')+'  '+x.excerpt,'/chat open '+x.id]);
 }
 return null;
}
