import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {collect,rootFrom} from '../lib/context.mjs';
import {readBoundedFile,sameOpenedFile} from '../lib/file-io.mjs';
import {lookup,Profile} from '../lib/config.mjs';
import {Desk} from '../lib/tui.mjs';
import {serialServer} from '../lib/sandbox/qemu.mjs';
import {createPlan,invoke} from '../lib/provider.mjs';

function tmp(t){
 const p=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'scope-regression-')));
 t.after(()=>fs.rmSync(p,{recursive:true,force:true}));return p;
}
test('an explicitly selected subdirectory is the workspace boundary, even inside Git',t=>{
 const root=tmp(t),selected=path.join(root,'module');
 fs.mkdirSync(selected);fs.writeFileSync(path.join(selected,'unit.js'),'const publicUnit = 42;\n');
 fs.writeFileSync(path.join(selected,'omitted.js'),'const omitted = 1;\n');
 fs.writeFileSync(path.join(selected,'ancestor-rule.js'),'const another = 1;\n');
 fs.writeFileSync(path.join(root,'other.js'),'const outsideSelected = 1;\n');
 if(spawnSync('git',['init','-q',root]).status!==0)return t.skip('Git is not installed');
 fs.writeFileSync(path.join(root,'.gitignore'),'module/omitted.js\n');
 assert.equal(rootFrom(selected),selected);
 fs.writeFileSync(path.join(root,'.scopeignore'),'module/ancestor-rule.js\n');
 const result=collect(selected,'@unit.js @omitted.js @../other.js @ancestor-rule.js',2048);
 assert.deepEqual(result.pieces.map(p=>p.path),['unit.js']);
 assert.match(result.notices.join('\n'),/ignored or not indexed/);
 assert.match(result.notices.join('\n'),/ancestor-rule.js: blocked by .scopeignore/);
});
test('unreadable exclusion rules withhold file context rather than walking unfiltered',t=>{
 const root=tmp(t),file=path.join(root,'unit.js');
 fs.writeFileSync(file,'const sampleUnit = 1;\n');
 fs.mkdirSync(path.join(root,'.scopeignore'));
 assert.deepEqual(collect(root,'@unit.js',2048).pieces,[]);
 assert.match(collect(root,'@unit.js',2048).notices[0],/withheld/);
 fs.rmdirSync(path.join(root,'.scopeignore'));
 fs.mkdirSync(path.join(root,'.git'));
 fs.writeFileSync(path.join(root,'.git','HEAD'),'not a Git ref\n');
 assert.deepEqual(collect(root,'@unit.js',2048).pieces,[]);
 assert.match(collect(root,'@unit.js',2048).notices[0],/Git/);
});
test('bounded file reads accept a regular file, reject directories and cap profile size',t=>{
 const root=tmp(t),file=path.join(root,'settings.json');
 fs.writeFileSync(file,'{"intro":false}');
 assert.deepEqual(lookup(file),{intro:false});
 assert.throws(()=>readBoundedFile(root,128),/not a regular/);
 assert.throws(()=>readBoundedFile(file,4),/read limit/);
 fs.writeFileSync(file,JSON.stringify({intro:true,filler:'a'.repeat(262144)}));
 assert.deepEqual(lookup(file),{});
});
test('Windows bounded reads tolerate only an omitted pathname volume ID',()=>{
 const exact=2n**60n+41n;
 assert.equal(sameOpenedFile({ino:exact,dev:0n},{ino:exact,dev:12n},'win32'),true);
 assert.equal(sameOpenedFile({ino:exact,dev:0n},{ino:exact,dev:12n},'linux'),false);
 assert.equal(sameOpenedFile({ino:exact,dev:11n},{ino:exact,dev:12n},'win32'),false);
 assert.equal(sameOpenedFile({ino:exact,dev:0n},{ino:exact+1n,dev:12n},'win32'),false);
 assert.equal(sameOpenedFile({ino:0n,dev:0n},{ino:0n,dev:12n},'win32'),false);
});
test('bounded reads recheck pathname identity before returning',t=>{
 const root=tmp(t),file=path.join(root,'normal.txt'),replacement=path.join(root,'replacement.txt');
 fs.writeFileSync(file,'initial');
 fs.writeFileSync(replacement,'changed');
 assert.throws(()=>readBoundedFile(file,24,()=>fs.renameSync(replacement,file)),e=>
  /file changed while reading/.test(e.message)||(process.platform==='win32'&&['EPERM','EACCES','EBUSY'].includes(e.code)));
});
test('reject context with invisible controls, and release approved text on cancel',async t=>{
 const root=tmp(t),out={columns:100,rows:30,write(){}};
 fs.writeFileSync(path.join(root,'one.txt'),'plain line\n');
 fs.writeFileSync(path.join(root,'two.txt'),'before\u200bafter\n');
 const d=new Desk(new Profile(path.join(root,'settings.json')),root,'test',{output:out});
 d.editor.insert('@one.txt @two.txt');
 d.prepare();d.render();
 assert.ok(d.plan.body.includes('plain line'));
 assert.ok(!d.plan.body.includes('before'));
 assert.ok(d.previewCache.content.length>0);
 assert.equal(d.displayedPlan,d.plan);
 out.rows=5;d.render();assert.equal(d.displayedPlan,null);
 out.rows=30;d.render();assert.equal(d.displayedPlan,d.plan);
 await d.handle('ESC');
 assert.equal(d.plan,null);
 assert.deepEqual(d.data,[]);
 assert.equal(d.previewCache,null);
});
test('rendering coalesces frames until the terminal transport drains',t=>{
 const root=tmp(t);let frames=0;
 const out={columns:100,rows:30,writableNeedDrain:true,write(){frames++;}};
 const d=new Desk(new Profile(path.join(root,'settings.json')),root,'test',{output:out});
 for(let i=0;i<1000;i++)d.render();
 assert.equal(frames,0);assert.equal(d.pendingRender,true);
 out.writableNeedDrain=false;d.render();
 assert.equal(frames,1);assert.equal(d.pendingRender,false);
});
test('closing a guest console ends pending readiness and waits',async()=>{
 const serial=serialServer();
 const wait=assert.rejects(serial.wait(/placeholder/,300000),/closed/);
 serial.close();
 await assert.rejects(serial.ready,/closed/);
 await wait;
});
test('provider request lifetime is aborted with the Scope session',async()=>{
 const p=createPlan({endpoint:'https://api.openai.com/v1/chat/completions',model:'test',instructions:'',prompt:'hello',pieces:[]});
 const end=new AbortController();
 const check=assert.rejects(invoke(p,{env:{OPENAI_API_KEY:'synthetic'},signal:end.signal,request:async(_url,{signal})=>{
  assert.equal(signal.aborted,false);
  await new Promise((_,no)=>signal.addEventListener('abort',()=>no(signal.reason),{once:true}));
 }}),{code:'PROVIDER_CANCELLED'});
 end.abort();
 await check;
});

test('the real terminal ignores a confirmation arriving in the same input batch as preview',{skip:process.platform!=='linux'||spawnSync('script',['--version']).status!==0},async t=>{
 const root=tmp(t),{spawn}=await import('node:child_process');
 const command='stty rows 30 cols 100; exec node bin/scopecode.mjs --no-intro --root "$SCOPE_TEST_ROOT"';
 const child=spawn('script',['-qefc',command,'/dev/null'],{env:{...process.env,TERM:'xterm',XDG_CONFIG_HOME:root,SCOPE_TEST_ROOT:root,NO_COLOR:'1'},stdio:['pipe','pipe','pipe']});
 t.after(()=>child.kill());
 child.stderr.resume();let raw='';
 child.stdout.on('data',v=>{raw=(raw+v.toString()).slice(-120000);});
 async function find(text){for(let i=0;i<200;i++){if(raw.includes(text))return;await new Promise(r=>setTimeout(r,10));}throw Error('Missing terminal text: '+text);}
 await find('Ready. Type a task');
 child.stdin.write('Review a small example\r\x07');
 await find('Nothing sent yet');
 await find('Set a model with /model');
 assert.doesNotMatch(raw,/Error \[PROVIDER_MODEL\]/);
 child.stdin.write('\x07');
 await find('Error [PROVIDER_MODEL]');
 assert.match(raw,/Review a small example_/);
 assert.match(raw,/API     0 \/ 8/);
 child.stdin.write('\x03');
 assert.equal(await new Promise(r=>child.once('exit',r)),0);
});
