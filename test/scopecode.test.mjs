import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {spawn,spawnSync} from 'node:child_process';
import {Decoder} from '../lib/input.mjs';
import {Profile} from '../lib/config.mjs';
import {collect} from '../lib/context.mjs';
import {readClipboard,clipboardBackends,windowsPowerShell} from '../lib/clipboard.mjs';
import {createPlan,invoke} from '../lib/provider.mjs';
import {Desk,Editor} from '../lib/tui.mjs';
import {frame,terminalMark,loadingLine,playLoading} from '../lib/intro.mjs';

const PIX=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWsYAAAAASUVORK5CYII=','base64');
const tmp=t=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'scope-node-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;};
const cli=(...a)=>spawnSync(process.execPath,['bin/scopecode.mjs',...a],{encoding:'utf8'});

test('npm entry point version, arguments, and non-interactive behavior',()=>{
 assert.equal(cli('--version').stdout.trim(),'scopecode '+JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8')).version);
 assert.equal(cli('--intro','--no-intro').status,2);
 assert.match(cli('--intro').stdout,/interactive terminal required/);
 assert.doesNotMatch(cli('--intro').stdout,/\x1b/);
});

test('24 ANSI animation frames match the Python version byte for byte',()=>{
 const cases=JSON.parse(fs.readFileSync(new URL('./intro-golden.json',import.meta.url)));
 for(const [t,w,h,c,expected] of cases)assert.equal(createHash('sha256').update(frame(t,w,h,c)).digest('hex'),expected,'frame '+t+' '+w+'x'+h);
});

test('fragmented bracketed paste is UTF-8 multiline and cannot submit',()=>{
 const d=new Decoder();assert.deepEqual(d.feed('\x1b[20'),[]);
 assert.deepEqual(d.feed('0~первая\r\nвторая\x1b['),[]);
 assert.deepEqual(d.feed('201~\r'),[['INSERT','первая\nвторая'],['ENTER','']]);
 const ed=new Editor('a😀');ed.keys('BACKSPACE','');assert.equal(ed.text,'a');
});

test('context ranges, local search, budgets, exclusions and symlinks',t=>{
 const dir=tmp(t);fs.writeFileSync(path.join(dir,'api.py'),'before\ndef retry_request():\n    return 2\nafter\n');
 fs.writeFileSync(path.join(dir,'.env'),'API_KEY=this_is_private');
 fs.writeFileSync(path.join(dir,'secrets.py'),'API_KEY="secret-private"');
 fs.writeFileSync(path.join(dir,'odd name.txt'),'line a\nline b');
 fs.writeFileSync(path.join(dir,'.scopeignore'),'odd*\n');
 const x=collect(dir,'fix @api.py#L2-L3 @.env @secrets.py @../oops.txt',1024);
 assert.equal(x.pieces.length,1);assert.equal(x.pieces[0].start,2);assert.equal(x.pieces[0].end,3);assert.equal(x.notices.length,3);assert.equal(x.used,Buffer.byteLength(x.pieces[0].block));assert.doesNotMatch(x.pieces[0].text,/before/);
 assert.equal(collect(dir,'@"odd name.txt"#L1',1024).pieces.length,0);
 assert.equal(collect(dir,'@api.py',10).pieces.length,0);
 assert.equal(collect(dir,'retry_request',1024).pieces[0].path,'api.py');
 if(process.platform!=='win32'){fs.symlinkSync('api.py',path.join(dir,'link.py'));assert.equal(collect(dir,'@link.py',1024).pieces.length,0);}
 const g=spawnSync('git',['init','-q',dir]);if(g.status===0){fs.writeFileSync(path.join(dir,'.gitignore'),'api.py\n');assert.equal(collect(dir,'@api.py',1024).pieces.length,0);}
});

test('Creator, text clipboard, request preview confirmation and shared settings',async t=>{
 const dir=tmp(t),p=new Profile(path.join(dir,'settings.json'));p.set('theme','violet');p.set('model','test-text');
 let clipboard=['image',PIX],called=0;
 const d=new Desk(p,dir,'test',{clipboard:()=>clipboard,output:{write:()=>{},columns:95,rows:30},api:async req=>{called++;assert.equal(req.images,undefined);assert.match(req.body,/second line/);return {text:'test answer',usage:{prompt_tokens:11,completion_tokens:3}};}});
 d.beginCreator();for(const x of ['focused','Mode instructions','3000','no']){d.sub.text=x;d.finishField();}
 assert.equal(new Profile(p.path).get('context_bytes'),3000);
 assert.equal(new Profile(p.path).get('auto_context'),false);
 d.setMenu('');await d.handle('F2','');assert.equal(d.editor.text,'');
 clipboard=['text','look at this\nsecond line'];await d.handle('F2','');
 await d.handle('ENTER','');await d.handle('TYPE','s');assert.equal(called,0);
 await d.handle('F8','');assert.equal(called,1);
 assert.match(d.info,/11 in \/ 3 out/);assert.equal(d.editor.text,'');
});

test('API schema is text-only, bounded response, and no redirect',async()=>{
 const p=createPlan({endpoint:'https://api.openai.com/v1/chat/completions',model:'test-text',instructions:'Plan',prompt:'inspect',pieces:[],mode:'build',maxOutput:42});
 const result=await invoke(p,{env:{OPENAI_API_KEY:'synthetic'},request:async(url,req)=>{
  assert.equal(req.redirect,'error');assert.equal(req.headers.Authorization,'Bearer synthetic');const body=JSON.parse(req.body);
  assert.equal(body.max_completion_tokens,42);assert.equal(body.store,false);assert.deepEqual(body.messages[1].content,[{type:'text',text:'inspect'}]);
  assert.throws(()=>createPlan({...p,images:[[PIX]]}),/text only/);
  return new Response(JSON.stringify({choices:[{message:{content:'ok',reasoning_content:'hidden',reasoning_summary:[{type:'summary_text',text:'Published summary'}]}}],usage:{prompt_tokens:10,completion_tokens:1}}));
 }});
 assert.equal(result.text,'ok');assert.equal(result.reasoningSummary,'Published summary');assert.equal(result.usage.prompt_tokens,10);
 const custom=createPlan({...p,endpoint:'https://example.invalid/v1/chat/completions'});
 await assert.rejects(invoke(custom,{env:{OPENAI_API_KEY:'do-not-forward'},request:async()=>{throw Error('unexpected network');}}),/SCOPE_CODE_API_KEY/);
});

test('terminal: first launch, multi-line paste, pinned context and clean exit',{skip:process.platform!=='linux'||spawnSync('script',['--version']).status!==0},async t=>{
 const dir=tmp(t);fs.writeFileSync(path.join(dir,'run.py'),"def handle():\n    return 'PINNED_LINE'\n");
 const proc=spawn('script',['-qefc','stty rows 30 cols 100; exec node bin/scopecode.mjs --root '+dir,'/dev/null'],{env:{...process.env,TERM:'xterm',XDG_CONFIG_HOME:dir},stdio:['pipe','pipe','pipe']});
 t.after(()=>proc.kill());
 proc.stderr.resume();let raw='';const got=target=>new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{proc.stdout.removeListener('data',read);reject(Error('Missing '+target+': '+raw.slice(-1000)));},4500);
  function read(chunk){raw+=chunk.toString();if(raw.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'').includes(target)){clearTimeout(timer);proc.stdout.removeListener('data',read);resolve(raw);}}
  proc.stdout.on('data',read);read('');
 });
 await got('Install an offline sandbox during startup?');raw='';proc.stdin.write('\r');
 await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{proc.stdout.removeListener('data',read);reject(Error('Missing ASCII intro frame'));},4000);
  function read(chunk){raw+=chunk.toString();if(raw.includes('\x1b[H')){clearTimeout(timer);proc.stdout.removeListener('data',read);resolve();}}
  proc.stdout.on('data',read);
 });
 proc.stdin.write('\x03');await got('> _');raw='';
 proc.stdin.write('\x1b[200~inspect @run.py#L2\nsecond line\x1b[201~');await got('second line');raw='';
 proc.stdin.write('\r');const review=await got('PINNED_LINE');assert.match(review,/REQUEST PREVIEW/);assert.doesNotMatch(review,/Sending this approved/);
 raw='';proc.stdin.write('\x1b');await got('second line_');proc.stdin.write('\x03');const exit=await new Promise(resolve=>proc.once('close',resolve));assert.equal(exit,0);
});

test('Windows PowerShell reads only text in STA mode',()=>{
 const env={SystemRoot:'C:\\Windows',PROCESSOR_ARCHITEW6432:'AMD64'};
 const p=windowsPowerShell(env,'win32'),has=n=>n===p;
 assert.match(p,/Sysnative/i);
 const result=readClipboard({platform:'win32',env,has,exec:(cmd,args)=>{
  assert.equal(cmd,p);assert.ok(args.includes('-STA'));assert.match(args.at(-1),/GetText/);assert.doesNotMatch(args.at(-1),/GetImage/);
  return Buffer.from('T'+Buffer.from('первая\nвторая').toString('base64'));
 }});
 assert.deepEqual(result,['text','первая\nвторая']);
});

test('macOS uses pbpaste for text only',()=>{
 const has=n=>['/usr/bin/pbpaste','/usr/bin/osascript'].includes(n);
 assert.deepEqual(clipboardBackends({platform:'darwin',env:{},has}),['macos-pbpaste']);
 assert.deepEqual(readClipboard({platform:'darwin',env:{},has,exec:p=>{assert.equal(p,'/usr/bin/pbpaste');return Buffer.from('pasted');}}),['text','pasted']);
});

test('Linux Wayland and X11 text clipboard without distro checks',()=>{
 const env={WAYLAND_DISPLAY:'wayland-0',DISPLAY:':0'},has=n=>['wl-paste','xclip','xsel'].includes(n);
 assert.deepEqual(clipboardBackends({platform:'linux',env,has}),['wayland','x11-xclip','x11-xsel']);
 assert.deepEqual(readClipboard({platform:'linux',env,has,exec:(p,a)=>{assert.ok(!a.includes('image/png'));return p==='wl-paste'?null:Buffer.from('X11 text');}}),['text','X11 text']);
 assert.deepEqual(readClipboard({platform:'linux',env:{DISPLAY:':0'},has:n=>n==='xsel',exec:()=>Buffer.from('X11 text')}),['text','X11 text']);
 assert.throws(()=>readClipboard({platform:'linux',env:{},has,exec:()=>{throw Error('should not run');}}),/unavailable/);
});

test('TUI rejects image attachments and leaves the draft unchanged',async t=>{
 const dir=tmp(t),d=new Desk(new Profile(path.join(dir,'settings.json')),dir,'test');
 await assert.rejects(d.command('/attach "a screenshot.png"'),/text only/);
 assert.equal(d.editor.text,'');
});

test('mouse clicks on steps expand details; mouse never submits; wheel scrolls',async t=>{
 const d=new Desk(new Profile(path.join(tmp(t),'settings.json')),process.cwd(),'0.7.0-beta.1',{output:{write:()=>{},columns:112,rows:42},api:()=>{throw Error('unexpected network');}});
 d.logStep('Building','Actual request details');
 d.logStep('Thinking','A published summary');
 d.render();
 const y=[...d.historyHits].find(([,id])=>id===2)?.[0];
 assert.ok(y);
 for(const [kind,value] of new Decoder().feed('\x1b[<0;4;'+y+'M'))await d.handle(kind,value);
 assert.ok(d.expanded.has(2));
 await d.handle('MOUSE',{code:64,x:5,y});
 assert.equal(d.scroll,3);
 await d.handle('MOUSE',{code:65,x:5,y});
 assert.equal(d.scroll,0);
 await d.handle('DETAILS');
 assert.equal(d.expanded.has(2),false);
 await d.handle('PALETTE');
 assert.equal(d.menu,'palette');
 assert.equal(d.calls,0);
});

test('responsive ANSI skin shows mark at wide sizes and leaves narrow input usable',t=>{
 for(const [columns,rows] of [[112,39],[62,21],[33,12]]){
  let raw='';
  const d=new Desk(new Profile(path.join(tmp(t),'settings.json')),process.cwd(),'0.7.0-beta.1',{output:{write:s=>raw+=s,columns,rows}});
  d.editor.insert('Draft text');
  d.render();
  assert.match(raw,/Scope Code/);
  const plain=raw.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'');
  assert.match(plain,/> Draft text_/);
  assert.doesNotMatch(plain,/undefined/);
  if(columns>=78){
   const lines=raw.split(/\x1b\[\d+;1H/).map(x=>x.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,''));
   const idx=lines.findIndex(x=>x.includes('Scope Code'));
   assert.ok(idx>=1 && idx<7);assert.ok(lines[idx].indexOf('Scope Code')<21);
   assert.ok(raw.split(/\x1b\[\d+;1H/).map(x=>x.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'')).some(x=>/> Draft text_.*BUILD/.test(x)));
  }
  if(columns>=78){assert.match(plain,/#+/);assert.doesNotMatch(plain,/[█▄▀■]/);assert.match(raw,/CONTEXT/);if(!process.env.NO_COLOR)assert.match(raw,/48;2;19;19;19/);}
  else assert.doesNotMatch(raw,/CONTEXT/);
 }
});

test('incomplete mouse escape sequences decode across chunks',()=>{
 const d=new Decoder();
 assert.deepEqual(d.feed('\x1b[<0;'),[]);
 assert.deepEqual(d.feed('11;22M'),[['MOUSE',{code:0,x:11,y:22}]]);
 assert.deepEqual(d.feed('\x1b[<0;11;22m'),[]);
});

test('Shift+Tab opens a separate permissions menu and persists only the guest preference',async t=>{
 const p=new Profile(path.join(tmp(t),'profile.json'));
 const d=new Desk(p,process.cwd(),'0.7.0-beta.1',{output:{write:()=>{}}});
 assert.equal(p.get('permissions'),'ask');
 const [k,v]=new Decoder().feed('\x1b[Z')[0];
 await d.handle(k,v);assert.equal(d.menu,'permissions');
 await d.handle('DOWN');await d.handle('ENTER');
 assert.equal(new Profile(p.path).get('permissions'),'auto');
 assert.equal(d.calls,0);assert.equal(d.menu,'');
});

test('the corner mark fits in a short header',()=>{
 const art=terminalMark(6);
 assert.ok(art.length>1&&art.length<=6);
 assert.ok(art.every(row=>row.length<=12));
});
test('ASCII startup loading waits one second at 99% before Completed',async()=>{
 const records=[];
 await playLoading({columns:80,rows:28,write:x=>records.push(x),pause:async n=>records.push(n)});
 assert.match(records.at(-4),/Loading.*99%/);
 assert.equal(records.at(-3),1000);
 assert.match(records.at(-2),/100% Completed!/);
 for(const w of [32,60,110]){
  const before=loadingLine(99,w).match(/\[(=+)-\]/)[1];
  const complete=loadingLine(100,w).match(/\[(=+)\]/)[1];
  assert.equal(complete.length,before.length+1);
  assert.equal(loadingLine(99,w).length,loadingLine(100,w).length);
  assert.ok(loadingLine(100,w).length<=w);
 }
});

test('loading holds at 60% while provisioning and does not reach 100% on failure',async()=>{
 const first=[];let complete;const gate=new Promise(r=>complete=r);
 const play=playLoading({columns:80,rows:30,write:v=>first.push(v),pause:async()=>{},installSandbox:async report=>{report('Installing packages');await gate;}});
 await new Promise(r=>setImmediate(r));
 assert.match(first.join(''),/60%/);assert.match(first.join(''),/Installing sandbox/);
 assert.doesNotMatch(first.join(''),/65%|100%/);
 complete();await play;assert.match(first.join(''),/100% Completed!/);
 const failed=[];
 await assert.rejects(playLoading({write:v=>failed.push(v),pause:async()=>{},installSandbox:()=>{throw Error('guest failed');}}),/guest failed/);
 assert.doesNotMatch(failed.join(''),/65%|Completed!/);
});

test('startup wizard asks for consent, then validates capacity, then asks for storage',{skip:process.platform!=='linux'||spawnSync('script',['--version']).status!==0},async t=>{
 const dir=tmp(t);
 const proc=spawn('script',['-qefc','stty rows 30 cols 105; exec node bin/scopecode.mjs --no-intro --setup-sandbox','/dev/null'],{env:{...process.env,TERM:'xterm',XDG_CONFIG_HOME:dir},stdio:['pipe','pipe','pipe']});
 t.after(()=>proc.kill());proc.stderr.resume();
 let output='';
 async function wait(text){
  const result=await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{proc.stdout.removeListener('data',read);reject(Error('Missing '+text+': '+output.slice(-300)));},4500);
   function read(s){output+=s.toString();if(!output.includes(text))return;clearTimeout(timer);proc.stdout.removeListener('data',read);resolve(output);}
   proc.stdout.on('data',read);read('');
  });output=result.slice(result.indexOf(text)+text.length);return result;
 }
 await wait('Install an offline sandbox during startup?');
 proc.stdin.write('y\r');await wait('Minimal required: 4 GiB | Recommended: 8 GiB');
 proc.stdin.write('3\r');await wait('Choose a virtual disk between 4 and 100 GiB.');
 await wait('Enter = 8');proc.stdin.write('8\r');await wait('New sandbox storage folder');
 proc.stdin.write('\r');await wait('No request sent');proc.stdin.write('\x03');
 assert.equal(await new Promise(r=>proc.once('close',r)),0);
 assert.deepEqual(fs.readdirSync(dir),[]);
});

test('local skill is sent only when selected and only after preview approval',async t=>{
 const {installSkill}=await import('../lib/skills.mjs');
 const root=tmp(t),skillPath=path.join(root,'SKILL.md');
 fs.writeFileSync(skillPath,'---\nname: review-helper\n---\nCheck this text for malformed inputs.');
 const profile=new Profile(path.join(root,'config','settings.json'));
 installSkill(profile.path,skillPath);
 let sent=[];
 const d=new Desk(profile,root,'0.7.0-beta.1',{output:{columns:100,rows:34,write:()=>{}},api:async p=>{sent.push(p);return {text:'done',usage:{}};}});
 d.editor.insert('Dummy task');
 await d.handle('ENTER');
 assert.doesNotMatch(d.plan.body,/malformed inputs/);
 await d.handle('ESC');
 await d.command('/skill review-helper');
 await d.handle('ENTER');
 assert.match(d.plan.body,/untrusted reference/);
 assert.match(d.plan.body,/malformed inputs/);
 assert.equal(sent.length,0);
 await d.handle('F8');
 assert.equal(sent.length,1);
 assert.equal(sent[0].displayPrompt,'Dummy task');
 assert.match(sent[0].body,/malformed inputs/);
 await d.command('/skill off');
 d.editor.insert('Another task');
 d.prepare();
 assert.doesNotMatch(d.plan.body,/malformed inputs/);
});

test('resuming a pinned project chat restores local display, not outgoing history',async t=>{
 const root=tmp(t),profile=new Profile(path.join(root,'profile','config.json'));
 const d=new Desk(profile,root,'0.7.0-beta.1',{output:{columns:100,rows:32,write:()=>{}}});
 d.chat=d.chatStore.create('Pinned conversation');
 d.chatStore.save(d.chat.id,[['YOU','old-context-canary'],['MODEL','old answer']]);
 await d.command('/chat pin');
 await d.command('/chats');assert.match(d.choices()[1][0],/PIN/);
 await d.command(d.choices()[1][1]);
 assert.equal(d.news[0][1],'old-context-canary');
 d.editor.insert('Fresh request');d.prepare();
 assert.doesNotMatch(d.plan.body,/old-context-canary/);
});
