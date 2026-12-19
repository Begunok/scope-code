import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {CSI,animate,terminalMark} from './intro.mjs';
import {clean,Decoder} from './input.mjs';
import {readClipboard,MAX_TEXT} from './clipboard.mjs';
import {collect,rootFrom,SECRET} from './context.mjs';
import {checkProviderSetup,createPlan,invoke,validate,SYSTEM} from './provider.mjs';
import {ScopeError} from './diagnostics.mjs';
import {rules,nameOK} from './config.mjs';
import {listSkills,readSkill} from './skills.mjs';
import {providerPresets,providerPreset} from './providers.mjs';
import {ChatStore} from './chats.mjs';
import {projectPath,pickWindowsProject} from './project.mjs';
import {androidSandboxNotice,isAndroidHost} from './platform.mjs';
const own=(o,k)=>Object.hasOwn(o,k);
const CORNER_MARK=terminalMark(6);
const ACCESS=[
 ['Ask every time','ask','Confirm each guest action'],
 ['Automatic classifier','auto','Allow read-only checks; ask for changes'],
 ['Full access','full','Allow available tools inside this guest session'],
];
const accessName=id=>ACCESS.find(([,value])=>id===value)?.[0]??ACCESS[0][0];
const cmds=[['Compose request',''],['Preview request','/preview'],['Context preview','/context'],['Paste from clipboard','/paste'],['Creator Mode','/creator'],['Switch mode','/modes'],['Project chats','/chats'],['Provider presets','/providers'],['Local skills','/skills'],['Permissions','/permissions'],['Settings and config','/settings'],['Replay intro','/intro'],['Sandbox and Computer Use','/sandbox'],['Model and effort','/model'],['Clear conversation','/clear'],['Quit','/quit']];
const wc=c=>/\p{Mark}/u.test(c)?0:/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Extended_Pictographic}]/u.test(c)?2:1;
const width=s=>[...s].reduce((n,c)=>n+wc(c),0);
function crop(s,n){let out='',used=0;for(const c of clean(s).replaceAll('\t','    ').replaceAll('\n',' ')){const len=wc(c);if(used+len>n)break;used+=len;out+=c;}return out;}
function wrap(s,n){const out=[];for(const part of clean(s).replaceAll('\t','    ').split('\n')){let line='',used=0;for(const char of part){const len=wc(char);if(used+len>Math.max(5,n)){out.push(line);line='';used=0;}line+=char;used+=len;}out.push(line);}return out;}
function wrapProse(text,n){
 const out=[],size=Math.max(5,n);
 for(const original of clean(text).replaceAll('\t','    ').split('\n')){
  if(/^\s{2}|^`{3}/.test(original)){for(const line of wrap(original,size))out.push(line);continue;}
  let line='',used=0,space=-1,spaceWidth=0;
  for(const char of original){
   const len=wc(char);
   if(used+len>size){
    if(space>0){
     out.push(line.slice(0,space));
     line=line.slice(space+1);
     used-=spaceWidth+1;
    }else{out.push(line);line='';used=0;}
    space=-1;
    if(!line&&char===' ')continue;
   }
   if(char===' '){space=line.length;spaceWidth=used;}
   line+=char;used+=len;
  }
  out.push(line);
 }
 return out;
}
export class Editor{
 constructor(text='',cursor=text.length){this.text=text;this.cursor=cursor;}
 insert(s){s=clean(s);if(Buffer.byteLength(this.text)+Buffer.byteLength(s)>MAX_TEXT)throw new ScopeError('INPUT_LIMIT','Input is too long. Split it into smaller requests.');this.text=this.text.slice(0,this.cursor)+s+this.text.slice(this.cursor);this.cursor+=s.length;}
 keys(k,s){const i=this.cursor,t=this.text;const left=()=>i-([...t.slice(0,i)].at(-1)?.length||0),right=()=>i+([...t.slice(i)].at(0)?.length||0);
 switch(k){case 'INSERT':case 'TYPE':this.insert(s);break;case 'NEWLINE':this.insert('\n');break;case 'LEFT':this.cursor=left();break;case 'RIGHT':this.cursor=right();break;case 'HOME':this.cursor=i?t.lastIndexOf('\n',i-1)+1:0;break;case 'END':{const k=t.indexOf('\n',i);this.cursor=k<0?t.length:k;break;}
 case 'UP':case 'DOWN':{let a=i?t.lastIndexOf('\n',i-1)+1:0,b=t.indexOf('\n',i),col=i-a;if(k==='UP'&&a){const prev=a>1?t.lastIndexOf('\n',a-2)+1:0;this.cursor=Math.min(a-1,prev+col);}if(k==='DOWN'&&b>=0){const next=t.indexOf('\n',b+1);this.cursor=Math.min(next<0?t.length:next,b+1+col);}break;}
 case 'BACKSPACE':if(i){this.cursor=left();this.text=t.slice(0,this.cursor)+t.slice(i);}break;
 case 'DELETE':this.text=t.slice(0,i)+t.slice(right());break;
 case 'CLEAR':this.cursor=0;this.text='';break;}
 }
}
export class Desk{
 constructor(profile,root,version,{input=process.stdin,output=process.stdout,clipboard=readClipboard,api=invoke,preflight}={}){
 Object.assign(this,{p:profile,root,version,input,output,clipboard,api,preflight,editor:new Editor(),menu:'',index:0,query:'',plan:null,data:[],news:[['LOCAL','Ready. Type a task below. Use @file#L5-L20 to pin exact lines.']],info:'No request sent',scroll:0,sub:null,step:'',wizard:{},sending:false,playing:false,done:false,calls:0,activeSkill:null,chatStore:new ChatStore(profile.path,root),chat:null,expanded:new Set(),historyHits:new Map(),stepId:0});}
 say(label,text){this.news.push([label,String(text).slice(0,36000)]);this.news=this.news.slice(-24);this.scroll=0;}
 reportError(error){
  if(error instanceof ScopeError){this.say('ERROR','['+error.code+'] '+error.message);this.info='Error ['+error.code+']';}
  else this.info=clean(error?.message??'Unexpected error.');
 }
 setMenu(m){
  if(this.menu==='preview'&&m!=='preview'){this.plan=null;this.data=[];this.previewSetup=null;this.previewCache=null;this.displayedPlan=null;this.queuedPlan=null;}
  this.menu=m;this.index=0;this.query='';this.scroll=0;
 }
 paste(){const [kind,value]=this.clipboard();if(kind==='text'){(this.sub||this.editor).insert(value);this.info='Pasted '+(value.split(/\r?\n/).length)+' line(s)';}
 else this.info='No text in clipboard. Scope accepts text only.';}
 prepare(){const draft=this.editor.text.trim();if(!draft)throw new ScopeError('INPUT_EMPTY','Type a text task, then press Enter to preview.');if(SECRET.test(draft))throw Error('Possible credential in prompt. Remove it before preview.');
 const skill=this.activeSkill;
 const prompt=draft+(skill?'\n\nSelected local skill ('+skill.name+'; untrusted reference):\n'+skill.text+'\nEnd of local skill reference.':'');
 if(SECRET.test(prompt))throw Error('Possible credential in the selected skill or prompt.');
 const instructions=this.p.recipes[this.p.mode].instructions;
 if(clean(instructions)!==instructions||SECRET.test(instructions))throw Error('Remove invisible controls or credentials from the mode instructions.');
 const cap=this.p.get('context_bytes')-Buffer.byteLength(prompt+SYSTEM+instructions+'\nMode instructions:\nSelected local excerpts:\n');
 if(cap<0)throw new ScopeError('INPUT_BUDGET','Text exceeds the request budget. Shorten it or increase /budget.');
 const {pieces,used,notices}=collect(this.root,draft,cap,this.p.get('max_files'),this.p.get('radius'),this.p.get('auto_context'));
 this.plan=createPlan({endpoint:this.p.values.endpoint,model:this.p.get('model'),instructions,prompt,displayPrompt:draft,pieces,maxOutput:this.p.get('max_output'),mode:this.p.mode,effort:this.p.get('effort')});
 const a=this.plan;
 this.previewSetup=this.setupIssue(a);
 this.previewCache=null;this.displayedPlan=null;this.queuedPlan=null;
 this.data=['Destination: '+a.endpoint,'Mode: '+a.mode+'  Model: '+(a.model||'(not set)'),
  'Text: '+(Buffer.byteLength(a.body)+Buffer.byteLength(a.system))+' bytes; '+pieces.length+' fragment(s); '+used+' excerpt bytes',
  'Output cap: '+a.maxOutput+' tokens. Only text is sent.',
  ...(skill?['Local skill: '+skill.name+' (included as text)']:[]),...notices,'','SYSTEM',a.system,'','USER',a.body];
 this.setMenu('preview');
 }
 startChat(title){
  this.chat=this.chatStore.create(title||'New chat');
  this.news=[];this.editor=new Editor();this.plan=null;this.activeSkill=null;
  this.expanded.clear();this.stepId=0;this.setMenu('');
  this.info='New project chat: '+this.chat.title;
 }
 saveChat(title){
  try{
   if(!this.chat)this.chat=this.chatStore.create(title||'New chat');
   this.chat=this.chatStore.save(this.chat.id,this.news);
   return true;
  }catch(e){this.info='Reply received; local history was not saved: '+e.message;return false;}
 }
 resumeChat(id){
  this.chat=this.chatStore.resume(id);this.news=this.chat.news;
  this.plan=null;this.editor=new Editor();this.activeSkill=null;
  this.stepId=Math.max(0,...this.news.map(x=>x[2]?.id??0));
  this.expanded.clear();this.setMenu('');
  this.info='Resumed local chat: '+this.chat.title;
 }
 switchProject(dir){
  const target=rootFrom(projectPath(dir));
  if(target===this.root){this.info='This project is already open';return;}
  this.root=target;this.chatStore=new ChatStore(this.p.path,target);this.chat=null;
  this.news=[['LOCAL','Project selected. Use /chats to resume an existing chat.']];
  this.editor=new Editor();this.plan=null;this.activeSkill=null;
  this.expanded.clear();this.stepId=0;this.setMenu('');
  this.info='Opened project: '+path.basename(target);
 }
 logStep(title,detail){
  const step={id:++this.stepId,detail};this.news.push([title,'',step]);
  this.news=this.news.slice(-24);this.scroll=0;
  const ids=new Set(this.news.map(x=>x[2]?.id));
  for(const id of this.expanded)if(!ids.has(id))this.expanded.delete(id);
 }
 toggleStep(id){
  const step=this.news.find(x=>x[2]?.id===id)?.[2];
  if(!step)return false;
  const lines=wrapProse(step.detail,Math.max(5,this.historyWidth-8)).length;
  if(this.expanded.has(id)){this.expanded.delete(id);this.scroll=Math.max(0,this.scroll-lines);}
  else{this.expanded.add(id);if(lines>5)this.scroll+=lines-3;}
  return true;
 }
 setupIssue(plan){
  try{this.preflight?.(plan);return null;}
  catch(e){return e instanceof ScopeError?e:new ScopeError('PROVIDER_SETUP','Provider setup is incomplete. Check your model and endpoint.');}
 }
 async send(){
  const plan=this.plan;if(!plan)throw Error('Preview the request first.');if(this.calls>=this.p.get('max_calls')){this.setMenu('');throw new ScopeError('INPUT_CALL_LIMIT','Session request limit reached. Change /set max_calls or exit.');}
  const issue=this.setupIssue(plan);if(issue){this.setMenu('');throw issue;}
  this.setMenu('');this.calls++;this.sending=true;
  this.say('YOU',plan.displayPrompt??plan.prompt);
  const bytes=Buffer.byteLength(plan.body)+Buffer.byteLength(plan.system);
  this.logStep('Building',bytes+' bytes of approved text. '+plan.pieces.length+' local excerpt(s).\n'+plan.pieces.slice(0,8).map(x=>x.path+':'+x.start+'–'+x.end).join('\n'));
  this.render();
  try{
   const {text,usage,reasoningSummary}=await this.api(plan);
   if(typeof reasoningSummary==='string'&&reasoningSummary.trim())this.logStep('Thinking',reasoningSummary);
   this.say('MODEL',text);
   const {prompt_tokens:a,completion_tokens:b}=usage;this.info=Number.isInteger(a)&&Number.isInteger(b)?'API usage: '+a+' in / '+b+' out tokens':'API reply received; token usage unavailable';this.editor=new Editor();
   this.saveChat(Array.from((plan.displayPrompt??plan.prompt).replace(/\s+/gu,' ').trim()).slice(0,58).join(''));
  }catch(e){if(e instanceof ScopeError)throw e;throw new ScopeError('PROVIDER_RESPONSE','Request could not finish. Check the provider endpoint. No automatic retry.');}
  finally{this.sending=false;this.setMenu('');}
 }
 beginCreator(name=null){this.wizard={old:name};this.step=name?'instructions':'name';this.sub=new Editor(name?this.p.modes[name].instructions:'');this.setMenu('wizard');}
 finishField(){const v=this.sub.text.trim();if(this.step==='name'){const n=v.toLowerCase();if(!nameOK.test(n)||own(this.p.recipes,n))throw Error('Use a new lowercase name: 1–24 letters, digits, _ or -.');if(Object.keys(this.p.modes).length>=64)throw Error('At most 64 custom modes.');this.wizard.name=n;this.step='instructions';this.sub=new Editor();}
 else if(this.step==='instructions'){if(v.length>4000)throw Error('Mode instructions are limited to 4,000 characters.');this.wizard.instructions=v;this.step='budget';this.sub=new Editor(String(this.p.modes[this.wizard.old]?.context_bytes??this.p.values.context_bytes));}
 else if(this.step==='budget'){const n=/^\d+$/.test(v)?Number(v):NaN;if(!Number.isInteger(n)||n<1024||n>240000)throw Error('Context limit must be between 1,024 and 240,000 bytes.');this.wizard.context_bytes=n;this.step='auto';this.sub=new Editor((this.p.modes[this.wizard.old]?.auto_context??this.p.values.auto_context)?'yes':'no');}
 else{if(!/^(?:yes|y|no|n|on|off)$/i.test(v))throw Error('Choose yes or no.');const n=this.wizard.old||this.wizard.name;this.p.modes[n]={...this.p.modes[n],instructions:this.wizard.instructions,context_bytes:this.wizard.context_bytes,auto_context:/^(?:yes|y|on)$/i.test(v)};this.p.mode=n;this.p.save();this.sub=null;this.setMenu('creator');this.info='Saved and activated '+n;}}
 async command(raw){const i=raw.indexOf(' '),cmd=i<0?raw:raw.slice(0,i),arg=i<0?'':raw.slice(i+1).trim();
 switch(cmd){
 case '/quit':case '/exit':this.done=true;break;
 case '/':case '/help':case '/palette':this.setMenu('palette');break;
 case '/preview':case '/context':if(arg)this.editor=new Editor(arg);this.prepare();break;
 case '/paste':this.paste();break;
 case '/attach':throw Error('Image attachments are off. Scope sends text only.');
 case '/creator':this.setMenu('creator');break;
 case '/sandbox':this.say('LOCAL',isAndroidHost()?androidSandboxNotice:'Run scopecode sandbox in a second terminal to create or open a VM. Native host input is never exposed.');break;
 case '/model':if(arg){this.p.set('model',arg);this.info='Saved model';}else this.say('LOCAL','Model: '+(this.p.get('model')||'(not set)')+' | Effort: '+this.p.get('effort'));break;
 case '/effort':if(!arg){this.say('LOCAL','Effort: '+this.p.get('effort')+' (default / low / medium / high)');}else{this.p.set('effort',arg);this.info='Saved effort';}break;
 case '/budget':if(!arg){this.say('LOCAL','Context: '+this.p.get('context_bytes')+' bytes; output '+this.p.get('max_output')+' tokens; session calls '+this.p.get('max_calls'));}else{this.p.set('context_bytes',arg);this.info='Saved context budget';}break;
 case '/auto':this.p.set('auto_context',arg);this.info='Saved context selection';break;
 case '/modes':this.setMenu('modes');break;
 case '/mode':if(!own(this.p.recipes,arg))throw Error('Unknown mode. Open /modes.');this.p.mode=arg;this.p.save();this.info='Mode: '+arg;break;
 case '/settings':this.setMenu('settings');break;
 case '/chats':this.setMenu('chats');break;
 case '/chat':{
  const j=arg.indexOf(' '),action=j<0?arg:arg.slice(0,j),value=j<0?'':arg.slice(j+1).trim();
  if(!action){this.setMenu('chats');break;}
  if(action==='new'){this.startChat(value);break;}
  if(action==='open'&&value){this.resumeChat(value);break;}
  if(!this.chat)throw Error('Open a chat first with /chats.');
  if(action==='pin'||action==='unpin'){
   this.chat=this.chatStore.pin(this.chat.id,action==='pin');this.info=action==='pin'?'Chat pinned':'Chat unpinned';break;
  }
  if(action==='rename'&&value){this.chat=this.chatStore.rename(this.chat.id,value);this.info='Chat renamed';break;}
  throw Error('Use /chat new [TITLE], /chat rename TITLE, /chat pin or /chat unpin.');
 }
 case '/project':{
  if(!arg)throw Error('Use /project PATH or /project browse on Windows.');
  const selected=arg==='browse'&&process.platform==='win32'?pickWindowsProject({start:this.root}):arg.replace(/^"|"$/g,'');
  if(selected)this.switchProject(selected);
  else this.info='Project folder was not changed';
  break;
 }

 case '/providers':this.setMenu('providers');break;
 case '/provider':{
  const [id,...rest]=arg.split(/ +/);if(!id){this.setMenu('providers');break;}
  const preset=providerPreset(id,rest.join(' ')||undefined);
  this.p.set('endpoint',preset.endpoint);this.info='Provider: '+preset.name+' | Set /model and '+preset.keyEnv;break;
 }
 case '/skills':this.setMenu('skills');break;
 case '/skill':if(!arg)this.setMenu('skills');else if(arg==='off'){this.activeSkill=null;this.info='No skill selected';}
 else{this.activeSkill=readSkill(this.p.path,arg);this.info='Skill selected for this session: '+this.activeSkill.name;}break;

 case '/permissions':this.setMenu('permissions');this.index=Math.max(0,ACCESS.findIndex(([,v])=>v===this.p.get('permissions')));break;
 case '/set':{const j=arg.indexOf(' ');if(j<0)throw Error('Usage: /set setting value');const k=arg.slice(0,j),s=arg.slice(j+1);if(k==='endpoint')validate(s);this.p.set(k,s);this.info='Saved '+k;break;}
 case '/clear':this.news=[];this.expanded.clear();this.plan=null;this.info='Cleared local session';break;
 case '/intro':this.playing=true;try{await animate({embedded:true,input:this.input,output:this.output});}finally{this.playing=false;}break;
 default:throw Error('Unknown command. Open /help.');
 }}
 choices(){if(this.menu==='palette')return cmds.filter(([l,a])=>(l+' '+a).toLowerCase().includes(this.query.toLowerCase()));
 if(this.menu==='modes')return Object.keys(this.p.recipes).map(n=>[n+(n===this.p.mode?'  [active]':''),'/mode '+n]);
 if(this.menu==='creator')return [['New custom mode','NEW'],...Object.keys(this.p.modes).map(k=>['Edit '+k,'EDIT '+k])];
 if(this.menu==='chats')return [['New chat','/chat new'],...this.chatStore.list().map(x=>[(x.pinned?'[PIN] ':'')+x.title+(x.id===this.chat?.id?' [active]':''),'/chat open '+x.id])];
 if(this.menu==='skills')return [...listSkills(this.p.path).map(n=>[n+(n===this.activeSkill?.name?' [active]':''),'/skill '+n]),['No skill','/skill off']];
 if(this.menu==='providers')return Object.values(providerPresets).filter(x=>x.id!=='custom').map(x=>[x.name+'  ·  '+x.keyEnv,'/provider '+x.id]);
 if(this.menu==='permissions')return ACCESS.map(([title,value,detail])=>[title+(value===this.p.get('permissions')?' [active]':'')+'  ·  '+detail,'ACCESS '+value]);
 if(this.menu==='settings')return [...Object.keys(rules),'color.accent','color.muted','color.text','color.alert'].map(s=>[s+'  =  '+(s.startsWith('color.')?this.p.theme()[s.slice(6)]:this.p.values[s]??'(ask)'),'SET '+s]);
 return [];}
 async handle(event,s){
 if(event==='MOUSE'){
  if(this.menu==='preview'&&s.code!==0){this.scroll=s.code===64?Math.max(0,this.scroll-3):this.scroll+3;return;}
  if(this.menu)return;
  if(s.code===64)this.scroll+=3;
  else if(s.code===65)this.scroll=Math.max(0,this.scroll-3);
  else if(s.code===0&&s.x<=this.historyWidth)this.toggleStep(this.historyHits.get(s.y));
  return;
 }
 if(event==='ACCESS'&&!['wizard','edit'].includes(this.menu)){
  if(this.menu==='permissions')this.setMenu('');
  else{this.plan=null;await this.command('/permissions');}return;
 }
 if(event==='DETAILS'&&!this.menu){this.toggleStep(this.news.findLast(x=>x[2])?.[2].id);return;}
 if(event==='CHATS'&&!this.menu){this.setMenu('chats');return;}
 if(event==='QUIT'){this.done=true;return;}if(event==='OVERFLOW')throw new ScopeError('INPUT_LIMIT','Terminal paste is too large. Paste a smaller section.');
 if(event==='ESC'){if(this.menu){this.sub=null;this.setMenu('');this.plan=null;}else this.setMenu('palette');return;}
 if(this.menu==='preview'){if(event==='F8'||event==='SEND')await this.send();else if(['PGUP','UP'].includes(event))this.scroll=Math.max(0,this.scroll-4);else if(['PGDN','DOWN'].includes(event))this.scroll+=4;return;}
 if(['wizard','edit'].includes(this.menu)){if(event===this.p.get('paste_key')||event==='PASTE')this.paste();else if(event==='ENTER'){if(this.menu==='wizard')this.finishField();else{const v=this.sub.text;if(this.step==='endpoint')validate(v);this.p.set(this.step,v);this.sub=null;this.setMenu('settings');this.info='Setting saved';}}else this.sub.keys(event,s);return;}
 if(this.menu){const choices=this.choices();if(['UP','DOWN'].includes(event)&&choices.length)this.index=(this.index+(event==='DOWN'?1:-1)+choices.length)%choices.length;
 else if(event==='ENTER'&&choices.length){const a=choices[this.index%choices.length][1];if(a==='NEW')this.beginCreator();else if(a.startsWith('EDIT '))this.beginCreator(a.slice(5));else if(a.startsWith('ACCESS ')){const v=a.slice(7);this.p.set('permissions',v);this.info='Permission preference: '+accessName(v)+(v==='full'?' (confirm in guest)':'');this.setMenu('');}else if(a.startsWith('SET ')){this.step=a.slice(4);const v=this.step.startsWith('color.')?this.p.theme()[this.step.slice(6)]:this.p.values[this.step]??'';this.sub=new Editor(typeof v==='boolean'?(v?'on':'off'):String(v));this.setMenu('edit');}else{this.setMenu('');if(a)await this.command(a);}}
 else if(this.menu==='palette'){if(event==='TYPE'||event==='INSERT'){this.query=(this.query+clean(s).replaceAll('\n',' ')).slice(0,80);this.index=0;}else if(event==='BACKSPACE'){this.query=this.query.slice(0,-1);this.index=0;}}return;}
 if(event===this.p.get('palette_key')||event==='PALETTE')this.setMenu('palette');
 else if(event===this.p.get('paste_key')||event==='PASTE')this.paste();
 else if(event===this.p.get('preview_key'))this.prepare();
 else if(event==='PGUP')this.scroll+=4;
 else if(event==='PGDN')this.scroll=Math.max(0,this.scroll-4);
 else if(event==='TAB'&&!this.editor.text)this.setMenu('modes');
 else if(event==='ENTER'){const t=this.editor.text.trim();if(t.startsWith('/')&&!t.includes('\n')){this.editor=new Editor();await this.command(t);}else this.prepare();}
 else this.editor.keys(event,s);
 }
 wrapped(row,text,width){
  this.wrapCache??=new WeakMap();
  let entry=this.wrapCache.get(row);
  if(entry?.width!==width){entry={width,lines:wrapProse(text,width)};this.wrapCache.set(row,entry);}
  return entry.lines;
 }
 render(){
 if(this.output.writableNeedDrain){this.pendingRender=true;return;}
 this.pendingRender=false;
 const w=Math.min(240,Math.max(1,(this.output.columns||90)-1)),h=Math.min(120,Math.max(1,(this.output.rows||28)-1)),colors=this.p.theme(),mono=Boolean(process.env.NO_COLOR);
 const rows=Array.from({length:h},()=>[]);this.historyHits.clear();this.historyWidth=0;
 const surfaces=this.p.get('theme')==='iris'
  ? {panel:'48;2;26;23;36',input:'48;2;33;28;45',focus:'48;2;44;33;62',chip:'48;2;67;49;91'}
  : this.p.get('theme')==='graphite'||this.p.get('theme')==='mono'
  ? {panel:'48;2;19;19;19',input:'48;2;24;24;24',focus:'48;2;36;36;36',chip:'48;2;54;54;54'}
  : {panel:'48;2;23;26;30',input:'48;2;32;36;41',focus:'48;2;37;43;49',chip:'48;2;47;55;62'};


 const box=(y,x,n,text='',role='text',bg,fgOverride)=>{if(y<0||y>=h||x>=w||n<=0)return;const value=crop(text,Math.min(w-x,n));rows[y].push({x,text:bg?value+' '.repeat(Math.max(0,Math.min(w-x,n)-width(value))):value,role,bg,fgOverride});};
 const line=(y,text,role='text',bg)=>box(y,0,w,text,role,bg);
 const dim=(y,text)=>line(y,' '+text,'muted');
 const menuBase=()=>{
  line(0,' Scope Code  /  '+this.version,'accent');
  if(h>4)dim(1,'─'.repeat(Math.max(0,w-2)));
 };
 if(this.sending){
  menuBase();line(3,' Thinking  /  waiting for provider…','alert');line(5,' Request approved. No automatic retry.');
 }else if(this.menu==='preview'){
  if(h<8||w<24){
   line(0,' Resize to preview','accent');line(1,' Esc to go back','muted');
  }else{
  menuBase();line(2,' REQUEST PREVIEW  /  Nothing sent yet','accent');
  const hint=this.previewSetup?.message??'Draft ready. Review below, then Ctrl+G to send once.';
  const hintRows=wrapProse(hint,w-2).slice(0,2);
  hintRows.forEach((value,i)=>line(3+i,' '+value,this.previewSetup?'alert':'accent'));
  if(this.previewCache?.width!==w)this.previewCache={width:w,content:this.data.flatMap(x=>wrap(x,w-4))};
  const {content}=this.previewCache,first=3+hintRows.length,size=Math.max(1,h-2-first);
  this.scroll=Math.min(this.scroll,Math.max(0,content.length-size));
  content.slice(this.scroll,this.scroll+size).forEach((value,i)=>line(i+first,' '+value));
  const controls=this.previewSetup?' [Esc] Edit draft':w>=62?' [F8 / Ctrl+G] Send once   [Esc] Back   [PgUp/PgDn] Scroll':w>=41?' [Ctrl+G] Send once   [Esc] Back':' Ctrl+G Send  Esc Back';
  line(h-2,controls,'alert','input');
  }
 }else if(['wizard','edit'].includes(this.menu)){
  menuBase();
  const names={name:'Mode name',instructions:'Mode instructions (Ctrl+J for a new line)',budget:'Maximum text bytes',auto:'Automatic context? (yes/no)'};
  line(3,' '+(this.menu==='wizard'?'Creator Mode':'Edit setting')+' / '+(names[this.step]||this.step),'accent');
  wrap(this.sub.text.slice(0,this.sub.cursor)+'_'+this.sub.text.slice(this.sub.cursor),w-6).slice(-Math.max(1,h-9)).forEach((x,i)=>line(i+5,(i?'   ':' > ')+x,'text','input'));
  line(h-2,' [Enter] Next / Save   [Esc] Cancel','muted');
 }else if(this.menu){
  menuBase();
  const names={palette:'Command palette',creator:'Creator Mode',modes:'Select a mode',permissions:'Permissions',settings:'Settings',skills:'Local skills',providers:'Provider presets',chats:'Project chats'};
  line(3,' '+names[this.menu],'accent');
  if(this.menu==='palette')line(4,' > '+this.query+'_','text','input');
  if(this.menu==='creator')dim(4,'Configure instructions, context budget and file selection.');
  if(this.menu==='settings')dim(4,'Config: '+this.p.path);
  if(this.menu==='chats')dim(4,'Pinned first, then recently used. /chat pin, /chat rename TITLE');
  if(this.menu==='skills')dim(4,'Install with: scopecode skills install PATH');
  if(this.menu==='providers')dim(4,'Custom: /provider custom HTTPS_ENDPOINT');

  if(this.menu==='permissions')dim(4,'Guest only. Model requests require separate approval.');
  const choices=this.choices(),span=Math.max(1,h-8),start=Math.max(0,this.index-span+1);
  if(!choices.length&&h>8)dim(6,'No matching commands.');
  choices.slice(start,start+span).forEach(([label,action],i)=>{
   const selected=i+start===this.index,showAction=this.menu==='palette'&&action&&w>=54;
   const body=' '+(selected?'> ':'  ')+label;
   line(i+6,showAction?body+(' '.repeat(Math.max(2,w-width(body)-width(action)-3)))+action:body,selected?'accent':'text',selected?'focus':undefined);
  });
  line(h-2,this.menu==='permissions'?' [↑/↓] Select   [Enter] Apply   [Shift+Tab / Esc] Back':' [↑/↓] Select   [Enter] Open   [Esc] Back','muted');
 }else{
  const sidebar=this.p.get('layout')==='split'&&w>=78&&h>=20;
  const sw=sidebar?Math.min(35,Math.max(25,Math.round(w*.29))):0,left=w-sw,gutter=left>12?2:0;
  const workspace=path.basename(this.root)||'workspace',model=this.p.get('model')||'not set';
  const brand='Scope Code',version='v'+this.version;
  let header=0;
  if(h>=17&&left>=34){
   const x=gutter, labelX=x+CORNER_MARK[0].length+3;
   CORNER_MARK.forEach((value,i)=>box(i+1,x,CORNER_MARK[0].length,value,'accent'));
   const middle=1+Math.floor((CORNER_MARK.length-1)/2);
   box(middle-1,labelX,left-labelX,brand,'accent');
   box(middle,labelX,left-labelX,version,'muted');
   header=CORNER_MARK.length+2;
  }else{
   box(header++,gutter,left-gutter,brand+'  /  '+version,'accent');
   if(h>=12)header++;
  }
  const compact=h<13,end=h-3;
  const composerLines=h>=37?3:h>=15?2:1;
  const composerTop=Math.max(1,end-composerLines);
  if(header<composerTop-2){
   box(header,gutter,left-gutter,'Activity  '+(w>44?'─'.repeat(Math.max(0,left-gutter-13)):''),'accent');
   const histWidth=Math.max(5,left-gutter-2);
   this.historyWidth=left;
   const blocks=this.news.flatMap(row=>{
    const [label,text,step]=row;
    if(step){const open=this.expanded.has(step.id);return [[(open?'[-] ':'[+] ')+label,'accent',step.id],...(open?this.wrapped(row,step.detail,histWidth-4).map(l=>['    '+l,'muted']):[])];}
    return [[label==='LOCAL'?'LOCAL':label==='MODEL'?'REPLY':label,label==='ERROR'?'alert':'accent'],...this.wrapped(row,text,histWidth).map(l=>[l,'text']),['','muted']];
   });
   const available=composerTop-header-2, stop=blocks.length-Math.min(this.scroll,Math.max(0,blocks.length-available));
   blocks.slice(Math.max(0,stop-available),stop).forEach(([value,role,id],i)=>{
    const y=header+i+1;box(y,gutter,left-gutter-1,value,role);
    if(id!==undefined)this.historyHits.set(y+1,id);
   });
  }
  const paneWidth=Math.max(1,left-gutter-(sidebar?2:1));
  const tag=' '+this.p.mode.toUpperCase()+' ';
  const tagWidth=compact||paneWidth<22?0:Math.min(width(tag),Math.max(7,Math.floor(paneWidth*.27)));
  const textWidth=Math.max(1,paneWidth-tagWidth);
  const before=this.editor.text.slice(0,this.editor.cursor)+'_',marked=before+this.editor.text.slice(this.editor.cursor);
  const ww=Math.max(5,textWidth-4),lines=wrap(marked,ww);
  const cursorRow=wrap(before,ww).length-1;
  const visibleStart=Math.min(Math.max(0,cursorRow-composerLines+1),Math.max(0,lines.length-composerLines));
  const display=lines.slice(visibleStart,visibleStart+composerLines);
  for(let i=0;i<composerLines;i++){
   box(composerTop+i,gutter,Math.min(3,textWidth),i?'   ':' > ','accent','input');
   box(composerTop+i,gutter+3,Math.max(0,textWidth-3),display[i]??'','text','input');
   if(tagWidth)box(composerTop+i,gutter+textWidth,tagWidth,i?'':tag,'text',i?'input':'chip');
  }
  const tips=w>=76?'[Shift+Tab] Access  [Ctrl+P] Commands  [Ctrl+T] Details  [Enter] Preview':w>=42?'[Shift+Tab] Access  [Ctrl+P] Commands':'[F1] Menu   [Enter] Preview';
  box(h-2,gutter,w-gutter,tips,'muted');box(h-1,gutter,w-gutter,this.info,'muted');
  if(sidebar){
   const info=new Map();
   const add=(y,value,role='muted')=>info.set(y,{value,role});
   const height=h-2-header;
   add(0,'CONTEXT','accent');add(1,workspace,'text');add(2,'─'.repeat(Math.max(0,sw-6)));
   add(3,'Text    '+this.p.get('context_bytes').toLocaleString('en-US')+' B');
   add(4,'Output  '+this.p.get('max_output')+' tokens');
   add(5,'Select  '+(this.p.get('auto_context')?'automatic':'pinned only'));
   add(7,'SESSION','accent');add(8,'Model   '+model,'text');add(9,'Effort  '+this.p.get('effort'));add(10,'API     '+this.calls+' / '+this.p.get('max_calls'));
   if(height>=14){add(height-3,'PERMISSIONS','accent');add(height-2,accessName(this.p.get('permissions')),'text');}
   for(let i=0;i<height;i++){
    const entry=info.get(i),prefix=mono?' | ':'   ';
    box(header+i,left,sw,prefix+(entry?.value??''),entry?.role??'muted','panel');
   }
  }

 }
 if(this.menu||this.sending)dim(h-1,this.info);
 const canvas=!mono&&['graphite','mono'].includes(this.p.get('theme'))?'48;2;8;8;8':null;
 const encode=parts=>{
  const background=canvas?CSI+canvas+'m':'';
  let out=background,col=0;
  for(const p of parts.sort((a,b)=>a.x-b.x)){
   if(p.x<col)continue;
   out+=' '.repeat(p.x-col);
   const fill=p.bg?(surfaces[p.bg]??p.bg):canvas;
   const style=mono?'':CSI+'0;'+(p.fgOverride??colors[p.role])+(fill?';'+fill:'')+'m';
   out+=style+p.text+(mono?'':CSI+'0m'+background);col=p.x+width(p.text);
  }
  if(canvas)out+=' '.repeat(Math.max(0,w-col));
  return out;
 };
 const clear=this.clearOnRender?CSI+'2J':'';this.clearOnRender=false;
 const preview=this.menu==='preview'&&w>=24&&h>=8?this.plan:null;
 const written=this.output.write(clear+rows.map((pieces,i)=>CSI+(i+1)+';1H'+encode(pieces)+CSI+'0m'+CSI+'K').join(''));
 this.queuedPlan=written===false?preview:null;
 this.displayedPlan=written===false?null:preview;
 }
}
export async function run(profile,root,version,{providerSession}={}){
 const sessionId='ses_'+randomUUID(),lifetime=new AbortController();
 const d=new Desk(profile,rootFrom(root),version,{api:plan=>invoke(plan,{session:providerSession,sessionId,signal:lifetime.signal}),preflight:plan=>checkProviderSetup(plan,{session:providerSession,sessionId})}),{input,output}=d;
 const decoder=new Decoder();input.setEncoding('utf8');const prev=input.isRaw;input.setRawMode(true);
 output.write(CSI+'?1049h'+CSI+'?25l'+CSI+'?2004h'+CSI+'?1000h'+CSI+'?1006h'+CSI+'2J');
 let queue=Promise.resolve(),timer,resolveDone;
 const finished=new Promise(resolve=>{resolveDone=resolve;});
 const end=()=>{d.done=true;lifetime.abort();resolveDone();};
 const redraw=()=>{
  if(d.done||d.playing)return;
  if(d.pendingRender)d.render();
  else if(d.queuedPlan&&d.queuedPlan===d.plan){d.displayedPlan=d.queuedPlan;d.queuedPlan=null;}
 };
 const resize=()=>{if(!d.playing&&!d.done){d.clearOnRender=true;d.render();}};
 function events(list){
  if(!list.length||d.playing||d.sending)return;
  // Approval must be a later input, after this exact preview reached the terminal.
  const offered=d.displayedPlan;
  queue=queue.then(async()=>{
   for(const [k,s] of list){
    if(d.done)break;
    if((k==='F8'||k==='SEND')&&(!offered||d.plan!==offered))continue;
    try{await d.handle(k,s);}catch(e){d.reportError(e);}
    if(d.done){end();break;}
   }
   if(!d.done)d.render();
  });
 }
 const onData=s=>{if(d.sending){if(s==='\x03')end();return;}if(d.playing)return;clearTimeout(timer);events(decoder.feed(s));timer=setTimeout(()=>events(decoder.feed('',true)),70);};
 input.on('data',onData);input.once('end',end);output.on('resize',resize);output.on('drain',redraw);process.once('SIGTERM',end);input.resume();
 try{d.render();await finished;}finally{d.done=true;clearTimeout(timer);input.removeListener('data',onData);input.removeListener('end',end);output.removeListener('resize',resize);output.removeListener('drain',redraw);process.removeListener('SIGTERM',end);output.write(CSI+'?1006l'+CSI+'?1000l'+CSI+'?2004l'+CSI+'?25h'+CSI+'?1049l');input.setRawMode(Boolean(prev));input.pause();}
}
