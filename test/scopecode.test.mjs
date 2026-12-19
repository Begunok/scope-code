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
import {frame} from '../lib/intro.mjs';

const PIX=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWsYAAAAASUVORK5CYII=','base64');
const tmp=t=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'scope-node-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;};
const cli=(...a)=>spawnSync(process.execPath,['bin/scopecode.mjs',...a],{encoding:'utf8'});

test('npm entry point version, arguments, and non-interactive behavior',()=>{
 assert.equal(cli('--version').stdout.trim(),'scopecode 0.6.1');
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
  return new Response(JSON.stringify({choices:[{message:{content:'ok'}}],usage:{prompt_tokens:10,completion_tokens:1}}));
 }});
 assert.equal(result.text,'ok');assert.equal(result.usage.prompt_tokens,10);
 const custom=createPlan({...p,endpoint:'https://example.invalid/v1/chat/completions'});
 await assert.rejects(invoke(custom,{env:{OPENAI_API_KEY:'do-not-forward'},request:async()=>{throw Error('unexpected network');}}),/SCOPE_CODE_API_KEY/);
});

test('terminal: first launch, multi-line paste, pinned context and clean exit',{skip:process.platform!=='linux'||spawnSync('script',['--version']).status!==0},async t=>{
 const dir=tmp(t);fs.writeFileSync(path.join(dir,'run.py'),"def handle():\n    return 'PINNED_LINE'\n");
 const proc=spawn('script',['-qefc','stty rows 30 cols 100; exec node bin/scopecode.mjs --root '+dir,'/dev/null'],{env:{...process.env,TERM:'xterm',XDG_CONFIG_HOME:dir},stdio:['pipe','pipe','pipe']});
 t.after(()=>proc.kill());
 proc.stderr.resume();let raw='';const got=target=>new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{proc.stdout.removeListener('data',read);reject(Error('Missing '+target+': '+raw.slice(-1000)));},4500);
  function read(chunk){raw+=chunk.toString();if(raw.includes(target)){clearTimeout(timer);proc.stdout.removeListener('data',read);resolve(raw);}}
  proc.stdout.on('data',read);read('');
 });
 await got('Play the ASCII intro');raw='';proc.stdin.write('n\r');await got('COMPOSER');raw='';
 proc.stdin.write('\x1b[200~inspect @run.py#L2\nsecond line\x1b[201~');await got('second line');raw='';
 proc.stdin.write('\r');const review=await got('PINNED_LINE');assert.match(review,/REQUEST PREVIEW/);assert.doesNotMatch(review,/Sending this approved/);
 raw='';proc.stdin.write('\x1b');await got('COMPOSER');proc.stdin.write('\x03');const exit=await new Promise(resolve=>proc.once('close',resolve));assert.equal(exit,0);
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
