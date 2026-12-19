import path from 'node:path';
import {CSI,animate} from './intro.mjs';
import {clean,Decoder} from './input.mjs';
import {readClipboard,checkImage,readImageFile,MAX_TEXT} from './clipboard.mjs';
import {collect,rootFrom,SECRET} from './context.mjs';
import {createPlan,invoke,validate,SYSTEM} from './provider.mjs';
import {rules,nameOK} from './config.mjs';
const own=(o,k)=>Object.hasOwn(o,k);
const cmds=[['Compose request',''],['Preview request','/preview'],['Context preview','/context'],['Paste from clipboard','/paste'],['Creator Mode','/creator'],['Switch mode','/modes'],['Settings and config','/settings'],['Replay intro','/intro'],['Sandbox and Computer Use','/sandbox'],['Model and effort','/model'],['Clear conversation','/clear'],['Quit','/quit']];
const wc=c=>/\p{Mark}/u.test(c)?0:/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Extended_Pictographic}]/u.test(c)?2:1;
const width=s=>[...s].reduce((n,c)=>n+wc(c),0);
function crop(s,n){let out='',used=0;for(const c of clean(s).replaceAll('\t','    ').replaceAll('\n',' ')){const len=wc(c);if(used+len>n)break;used+=len;out+=c;}return out;}
function wrap(s,n){const out=[];for(const part of clean(s).replaceAll('\t','    ').split('\n')){let line='',used=0;for(const char of part){const len=wc(char);if(used+len>Math.max(5,n)){out.push(line);line='';used=0;}line+=char;used+=len;}out.push(line);}return out;}
export class Editor{
 constructor(text='',cursor=text.length){this.text=text;this.cursor=cursor;}
 insert(s){s=clean(s);if(Buffer.byteLength(this.text)+Buffer.byteLength(s)>MAX_TEXT)throw Error('Input exceeds the local paste limit.');this.text=this.text.slice(0,this.cursor)+s+this.text.slice(this.cursor);this.cursor+=s.length;}
 keys(k,s){const i=this.cursor,t=this.text;const left=()=>i-([...t.slice(0,i)].at(-1)?.length||0),right=()=>i+([...t.slice(i)].at(0)?.length||0);
 switch(k){case 'INSERT':case 'TYPE':this.insert(s);break;case 'NEWLINE':this.insert('\n');break;case 'LEFT':this.cursor=left();break;case 'RIGHT':this.cursor=right();break;case 'HOME':this.cursor=i?t.lastIndexOf('\n',i-1)+1:0;break;case 'END':{const k=t.indexOf('\n',i);this.cursor=k<0?t.length:k;break;}
 case 'UP':case 'DOWN':{let a=i?t.lastIndexOf('\n',i-1)+1:0,b=t.indexOf('\n',i),col=i-a;if(k==='UP'&&a){const prev=a>1?t.lastIndexOf('\n',a-2)+1:0;this.cursor=Math.min(a-1,prev+col);}if(k==='DOWN'&&b>=0){const next=t.indexOf('\n',b+1);this.cursor=Math.min(next<0?t.length:next,b+1+col);}break;}
 case 'BACKSPACE':if(i){this.cursor=left();this.text=t.slice(0,this.cursor)+t.slice(i);}break;
 case 'DELETE':this.text=t.slice(0,i)+t.slice(right());break;
 case 'CLEAR':this.cursor=0;this.text='';break;}
 }
}
export class Desk{
 constructor(profile,root,version,{input=process.stdin,output=process.stdout,clipboard=readClipboard,api=invoke}={}){
 Object.assign(this,{p:profile,root,version,input,output,clipboard,api,editor:new Editor(),images:[],menu:'',index:0,query:'',plan:null,data:[],news:[['LOCAL','Ready. Type a task below. Use @file#L5-L20 to pin exact lines.']],info:'No request sent',scroll:0,sub:null,step:'',wizard:{},sending:false,playing:false,done:false,calls:0});}
 say(label,text){this.news.push([label,String(text).slice(0,36000)]);this.news=this.news.slice(-24);this.scroll=0;}
 setMenu(m){this.menu=m;this.index=0;this.query='';this.scroll=0;}
 paste(){const [kind,value]=this.clipboard();if(kind==='text'){(this.sub||this.editor).insert(value);this.info='Pasted '+(value.split(/\r?\n/).length)+' line(s)';}
 else if(kind==='image'){if(this.sub)throw Error('Paste image into the main composer, not a settings field.');this.attach(value);}else this.info='Clipboard empty or format unsupported';}
 attach(value){const [w,h]=checkImage(value);if(this.images.length>=4||this.images.reduce((a,[b])=>a+b.length,0)+value.length>12*1024*1024)throw Error('Image limit: 4 files / 12 MiB total.');this.images.push([value,w,h]);this.info='Attached PNG '+w+' x '+h+' ('+value.length+' bytes)';}
 prepare(){const prompt=this.editor.text.trim();if(!prompt&&!this.images.length)throw Error('Type a task or attach an image before preview.');if(SECRET.test(prompt))throw Error('Possible credential in prompt. Remove it before preview.');
 const instructions=this.p.recipes[this.p.mode].instructions,cap=this.p.get('context_bytes')-Buffer.byteLength(prompt+SYSTEM+instructions+'\nMode instructions:\nSelected local excerpts:\n');
 if(cap<0)throw Error('Draft and mode instructions exceed the configured input budget.');
 const {pieces,used,notices}=collect(this.root,prompt,cap,this.p.get('max_files'),this.p.get('radius'),this.p.get('auto_context'));
 this.plan=createPlan({endpoint:this.p.values.endpoint,model:this.p.get('model'),instructions,prompt,pieces,images:this.images,maxOutput:this.p.get('max_output'),mode:this.p.mode,effort:this.p.get('effort')});
 const a=this.plan;
 this.data=['Destination: '+a.endpoint,'Mode: '+a.mode+'  Model: '+(a.model||'(not set)'),
  'Text: '+(Buffer.byteLength(a.body||'Review the attached image.')+Buffer.byteLength(a.system))+' bytes; '+pieces.length+' fragment(s); '+used+' excerpt bytes',
  'Output cap: '+a.maxOutput+' tokens. Images have separate provider metering.',
  ...a.images.map(([b,w,h],i)=>'[PNG '+(i+1)+'] '+w+' x '+h+'  '+b.length+' bytes'),...notices,'','SYSTEM',a.system,'','USER',a.body||'Review the attached image.'];
 this.setMenu('preview');
 }
 async send(){const plan=this.plan;if(!plan)throw Error('Preview the request first.');if(this.calls>=this.p.get('max_calls'))throw Error('Session request limit reached. Change /set max_calls or exit.');
 this.plan=null;this.calls++;this.sending=true;this.render();try{const {text,usage}=await this.api(plan);this.say('YOU',plan.prompt||'[image]');this.say('MODEL',text);const {prompt_tokens:a,completion_tokens:b}=usage;this.info=Number.isInteger(a)&&Number.isInteger(b)?'API usage: '+a+' in / '+b+' out tokens':'API reply received; token usage unavailable';this.editor=new Editor();this.images=[];}finally{this.sending=false;this.setMenu('');}}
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
 case '/attach':{if(!arg)throw Error('Usage: /attach PATH_TO_PNG');const n=(arg.startsWith('"')&&arg.endsWith('"'))?arg.slice(1,-1):arg;if(path.extname(n).toLowerCase()!=='.png')throw Error('Choose a .png file.');this.attach(readImageFile(path.resolve(this.root,n)));break;}
 case '/detach':{const n=arg?Number(arg):this.images.length;if(!Number.isInteger(n)||n<1||n>this.images.length)throw Error('Use /detach N with the attachment number.');this.images.splice(n-1,1);this.info='Image removed';break;}
 case '/creator':this.setMenu('creator');break;
 case '/sandbox':this.say('LOCAL','Run scopecode sandbox in a second terminal to create or open a VM. Native host input is never exposed.');break;
 case '/model':if(arg){this.p.set('model',arg);this.info='Saved model';}else this.say('LOCAL','Model: '+(this.p.get('model')||'(not set)')+' | Effort: '+this.p.get('effort'));break;
 case '/effort':if(!arg){this.say('LOCAL','Effort: '+this.p.get('effort')+' (default / low / medium / high)');}else{this.p.set('effort',arg);this.info='Saved effort';}break;
 case '/budget':if(!arg){this.say('LOCAL','Context: '+this.p.get('context_bytes')+' bytes; output '+this.p.get('max_output')+' tokens; session calls '+this.p.get('max_calls'));}else{this.p.set('context_bytes',arg);this.info='Saved context budget';}break;
 case '/auto':this.p.set('auto_context',arg);this.info='Saved context selection';break;
 case '/modes':this.setMenu('modes');break;
 case '/mode':if(!own(this.p.recipes,arg))throw Error('Unknown mode. Open /modes.');this.p.mode=arg;this.p.save();this.info='Mode: '+arg;break;
 case '/settings':this.setMenu('settings');break;
 case '/set':{const j=arg.indexOf(' ');if(j<0)throw Error('Usage: /set setting value');const k=arg.slice(0,j),s=arg.slice(j+1);if(k==='endpoint')validate(s);this.p.set(k,s);this.info='Saved '+k;break;}
 case '/clear':this.news=[];this.images=[];this.plan=null;this.info='Cleared local session';break;
 case '/intro':this.playing=true;try{await animate({embedded:true,input:this.input,output:this.output});}finally{this.playing=false;}break;
 default:throw Error('Unknown command. Open /help.');
 }}
 choices(){if(this.menu==='palette')return cmds.filter(([l,a])=>(l+' '+a).toLowerCase().includes(this.query.toLowerCase()));
 if(this.menu==='modes')return Object.keys(this.p.recipes).map(n=>[n+(n===this.p.mode?'  [active]':''),'/mode '+n]);
 if(this.menu==='creator')return [['New custom mode','NEW'],...Object.keys(this.p.modes).map(k=>['Edit '+k,'EDIT '+k])];
 if(this.menu==='settings')return [...Object.keys(rules),'color.accent','color.muted','color.text','color.alert'].map(s=>[s+'  =  '+(s.startsWith('color.')?this.p.theme()[s.slice(6)]:this.p.values[s]??'(ask)'),'SET '+s]);
 return [];}
 async handle(event,s){
 if(event==='QUIT'){this.done=true;return;}if(event==='OVERFLOW')throw Error('Terminal paste exceeds the local size limit.');
 if(event==='ESC'){if(this.menu){this.sub=null;this.setMenu('');this.plan=null;}else this.setMenu('palette');return;}
 if(this.menu==='preview'){if(event==='F8')await this.send();else if(['PGUP','UP'].includes(event))this.scroll=Math.max(0,this.scroll-4);else if(['PGDN','DOWN'].includes(event))this.scroll+=4;return;}
 if(['wizard','edit'].includes(this.menu)){if(event===this.p.get('paste_key')||event==='PASTE')this.paste();else if(event==='ENTER'){if(this.menu==='wizard')this.finishField();else{const v=this.sub.text;if(this.step==='endpoint')validate(v);this.p.set(this.step,v);this.sub=null;this.setMenu('settings');this.info='Setting saved';}}else this.sub.keys(event,s);return;}
 if(this.menu){const choices=this.choices();if(['UP','DOWN'].includes(event)&&choices.length)this.index=(this.index+(event==='DOWN'?1:-1)+choices.length)%choices.length;
 else if(event==='ENTER'&&choices.length){const a=choices[this.index%choices.length][1];if(a==='NEW')this.beginCreator();else if(a.startsWith('EDIT '))this.beginCreator(a.slice(5));else if(a.startsWith('SET ')){this.step=a.slice(4);const v=this.step.startsWith('color.')?this.p.theme()[this.step.slice(6)]:this.p.values[this.step]??'';this.sub=new Editor(typeof v==='boolean'?(v?'on':'off'):String(v));this.setMenu('edit');}else{this.setMenu('');if(a)await this.command(a);}}
 else if(this.menu==='palette'){if(event==='TYPE'||event==='INSERT'){this.query=(this.query+clean(s).replaceAll('\n',' ')).slice(0,80);this.index=0;}else if(event==='BACKSPACE'){this.query=this.query.slice(0,-1);this.index=0;}}return;}
 if(event===this.p.get('palette_key'))this.setMenu('palette');
 else if(event===this.p.get('paste_key')||event==='PASTE')this.paste();
 else if(event===this.p.get('preview_key'))this.prepare();
 else if(event==='PGUP')this.scroll+=4;
 else if(event==='PGDN')this.scroll=Math.max(0,this.scroll-4);
 else if(event==='TAB'&&!this.editor.text)this.setMenu('modes');
 else if(event==='ENTER'){const t=this.editor.text.trim();if(t.startsWith('/')&&!t.includes('\n')){this.editor=new Editor();await this.command(t);}else this.prepare();}
 else this.editor.keys(event,s);
 }
 render(){
 const w=Math.max(1,(this.output.columns||90)-1),h=Math.max(1,(this.output.rows||28)-1),colors=this.p.theme(),mono=Boolean(process.env.NO_COLOR);const rows=Array(h).fill('');
 const color=role=>mono?'':CSI+colors[role]+'m';
 const paint=(i,text,role='text')=>{if(i>=0&&i<h)rows[i]=color(role)+crop(text,w);};
 paint(0,' Scope Code '+this.version+'    /    '+(path.basename(this.root)||'workspace'),'accent');paint(1,' '+'-'.repeat(Math.max(0,w-1)),'muted');
 if(this.sending){paint(3,' Sending this approved request...','alert');paint(4,' No automatic retry. The provider may bill the call.');}
 else if(this.menu==='preview'){paint(2,' REQUEST PREVIEW  /  Nothing sent yet','accent');const lines=this.data.flatMap(x=>wrap(x,w-4)),size=Math.max(1,h-5);this.scroll=Math.min(this.scroll,Math.max(0,lines.length-size));lines.slice(this.scroll,this.scroll+size).forEach((line,i)=>paint(i+3,' '+line));paint(h-2,' F8 Send once  |  Esc Back  |  PgUp/PgDn Scroll','alert');}
 else if(['wizard','edit'].includes(this.menu)){const names={name:'Mode name',instructions:'Mode instructions (Ctrl+J for a new line)',budget:'Maximum text bytes',auto:'Automatic context? (yes/no)'};
  paint(3,' '+(this.menu==='wizard'?'Creator Mode':'Edit setting')+' / '+(names[this.step]||this.step),'accent');wrap(this.sub.text.slice(0,this.sub.cursor)+'_'+this.sub.text.slice(this.sub.cursor),w-6).slice(-Math.max(1,h-9)).forEach((x,i)=>paint(i+5,'   '+x));paint(h-2,' Enter Next / Save  |  Esc Cancel','muted');}
 else if(this.menu){const names={palette:'Command palette',creator:'Creator Mode',modes:'Select a mode',settings:'Settings'};paint(3,' '+names[this.menu],'accent');if(this.menu==='palette')paint(4,' Filter: '+this.query+'_');if(this.menu==='creator')paint(4,' Configure instructions, context budget and file selection.');if(this.menu==='settings')paint(4,' Config: '+this.p.path,'muted');const span=Math.max(1,h-8),start=Math.max(0,this.index-span+1);this.choices().slice(start,start+span).forEach(([l],i)=>paint(i+6,(i+start===this.index?' > ':'   ')+l,i+start===this.index?'accent':'text'));paint(h-2,' Up/Down Select  |  Enter Open  |  Esc Back','muted');}
 else{const right=this.p.get('layout')==='split'&&w>=76&&h>=14?w-30:0,left=right?right-1:w;
 const history=this.news.flatMap(([l,t])=>[l,...wrap(t,left-4).map(x=>'  '+x),'']);
 const eh=Math.min(6,Math.max(2,Math.floor(h/5))),composer=Math.max(4,h-eh-4),lh=Math.max(1,composer-4),end=Math.max(0,history.length-Math.min(this.scroll,Math.max(0,history.length-lh)));
 history.slice(Math.max(0,end-lh),end).forEach((line,i)=>paint(i+3,' '+crop(line,left-1),['LOCAL','MODEL','YOU'].includes(line)?'muted':'text'));
 const side=(i,line,role='muted')=>{if(right&&i<h){const plain=rows[i].replace(/\x1b\[[\d;]*m/g,'');rows[i]+=' '.repeat(Math.max(0,right-width(plain)))+color(role)+'| '+crop(line,w-right-2);}};
 side(3,'SESSION','accent');side(4,'Mode   '+this.p.mode);side(5,'Model  '+(this.p.get('model')||'not set'));side(6,'Text   '+this.p.get('context_bytes')+' bytes');side(7,'Output '+this.p.get('max_output')+' tokens');side(8,'API    '+this.calls+'/'+this.p.get('max_calls')+' attempts');side(10,'/creator   /settings','accent');
 paint(composer,' COMPOSER  '+'-'.repeat(Math.max(0,w-11)),'accent');
 const before=this.editor.text.slice(0,this.editor.cursor)+'_',decorated=before+this.editor.text.slice(this.editor.cursor);let lines=wrap(decorated,w-5);if(lines.length>eh-1){const at=wrap(before,w-5).length-1,start=Math.max(0,at-eh+2);lines=lines.slice(start,start+eh-1);}
 lines.slice(0,eh-1).forEach((x,i)=>paint(composer+i+1,(i?'   ':' > ')+x));
 if(this.images.length)paint(h-4,' '+this.images.map((p,i)=>'['+(i+1)+': PNG '+p[1]+'x'+p[2]+']').join('  '),'alert');
 paint(h-2,' '+this.p.get('palette_key')+' Menu  '+this.p.get('paste_key')+' Paste  Enter Preview  Ctrl+J New line','muted');}
 paint(h-1,' '+this.info,'muted');
 this.output.write(rows.map((r,i)=>CSI+(i+1)+';1H'+r+CSI+'0m'+CSI+'K').join(''));
 }
}
export async function run(profile,root,version){
 const d=new Desk(profile,rootFrom(root),version),{input,output}=d;
 const decoder=new Decoder();input.setEncoding('utf8');const prev=input.isRaw;input.setRawMode(true);
 output.write(CSI+'?1049h'+CSI+'?25l'+CSI+'?2004h'+CSI+'2J');
 let queue=Promise.resolve(),timer,resolveDone;
 const finished=new Promise(resolve=>{resolveDone=resolve;});
 const end=()=>resolveDone();
 const resize=()=>{if(!d.playing&&!d.done){output.write(CSI+'2J');d.render();}};
 function events(list){if(!list.length||d.playing||d.sending)return;queue=queue.then(async()=>{for(const [k,s] of list){if(d.done)break;try{await d.handle(k,s);}catch(e){d.info=e.message;}if(d.done){end();break;}}if(!d.done)d.render();});}
 const onData=s=>{if(d.playing||d.sending)return;clearTimeout(timer);events(decoder.feed(s));timer=setTimeout(()=>events(decoder.feed('',true)),70);};
 input.on('data',onData);input.once('end',end);output.on('resize',resize);process.once('SIGTERM',end);input.resume();
 try{d.render();await finished;}finally{d.done=true;clearTimeout(timer);input.removeListener('data',onData);input.removeListener('end',end);output.removeListener('resize',resize);process.removeListener('SIGTERM',end);output.write(CSI+'?2004l'+CSI+'?25h'+CSI+'?1049l');input.setRawMode(Boolean(prev));input.pause();}
}
