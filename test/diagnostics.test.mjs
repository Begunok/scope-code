import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn,spawnSync} from 'node:child_process';
import {createPlan,checkProviderSetup,invoke} from '../lib/provider.mjs';
import {Profile} from '../lib/config.mjs';
import {Desk} from '../lib/tui.mjs';

const cli=fileURLToPath(new URL('../bin/scopecode.mjs',import.meta.url));
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'scope-diagnostic-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 return dir;
}
const plan=(settings={})=>createPlan({endpoint:'https://api.openai.com/v1/chat/completions',model:'test',instructions:'',prompt:'hi',pieces:[],...settings});

test('CLI entry point diagnoses an archive path and does not unpack or install it',t=>{
 const cwd=fixture(t);
 const run=(...args)=>spawnSync(process.execPath,[cli,...args],{cwd,encoding:'utf8',timeout:5000});
 const missing=run('--doctor','--archive','scopecode-missing.tgz');
 assert.equal(missing.status,2);
 assert.match(missing.stderr,/\[ARCHIVE_NOT_FOUND\].*absolute path/);
 const name='scope release.tgz';fs.writeFileSync(path.join(cwd,name),'not unpacked');
 const ready=run('--doctor','--archive',name);
 assert.equal(ready.status,0,ready.stderr);
 assert.match(ready.stdout,/Archive: readable \(12 bytes\).*not checked/);
 fs.writeFileSync(path.join(cwd,name),'');
 assert.match(run('--doctor','--archive',name).stderr,/\[ARCHIVE_EMPTY\]/);
 const wrong=path.join(cwd,'scope.mp4');fs.writeFileSync(wrong,'not a package');
 assert.match(run('--doctor','--archive',wrong).stderr,/\[ARCHIVE_EXTENSION\]/);
 assert.match(run('--doctor','--archive',cwd).stderr,/\[ARCHIVE_NOT_FILE\]/);
 assert.match(run('--archive',name).stderr,/\[INPUT_OPTION\]/);
 assert.match(run('--root','missing-folder').stderr,/\[INPUT_PROJECT\]/);
 assert.deepEqual(fs.readdirSync(cwd).sort(),[name,'scope.mp4'].sort());
});

test('provider preflight and HTTP errors return safe, distinct diagnostics without retries',async()=>{
 const marker='FIXTURE_PRIVATE_SERVER_DETAIL';
 const env={OPENAI_API_KEY:'synthetic-fixture-key'};
 let calls=0;
 const request=async()=>{calls++;return new Response(marker,{status:401});};
 assert.throws(()=>checkProviderSetup(plan({model:''}),{env}),{code:'PROVIDER_MODEL'});
 assert.throws(()=>checkProviderSetup(plan(),{env:{}}),{code:'PROVIDER_KEY',message:/OPENAI_API_KEY/});
 await assert.rejects(invoke(plan(),{env:{},request}),{code:'PROVIDER_KEY'});
 assert.equal(calls,0);
 await assert.rejects(invoke(plan(),{env,request}),e=>{
  assert.equal(e.code,'PROVIDER_AUTH');assert.doesNotMatch(e.message,new RegExp(marker));return true;
 });
 assert.equal(calls,1);
 for(const [status,code] of [[400,'REQUEST'],[402,'BILLING'],[404,'NOT_FOUND'],[429,'RATE_LIMIT'],[502,'SERVER']]){
  await assert.rejects(invoke(plan(),{env,request:async()=>new Response(marker,{status})}),e=>e.code==='PROVIDER_'+code&&!e.message.includes(marker));
 }
 await assert.rejects(invoke(plan(),{env,request:async()=>new Response(marker)}),{code:'PROVIDER_RESPONSE'});
 await assert.rejects(invoke(plan(),{env,request:async()=>{throw new Error(marker,{cause:{code:'ENOTFOUND'}});}}),e=>e.code==='PROVIDER_DNS'&&!e.message.includes(marker));
 await assert.rejects(invoke(plan(),{env,request:async()=>new Response(new ReadableStream({pull(c){c.error(Error(marker));}}))}),e=>e.code==='PROVIDER_RESPONSE'&&!e.message.includes(marker));
});

test('a narrow preview explains the next action without sending, burning a call or dropping draft',async t=>{
 const dir=fixture(t),p=new Profile(path.join(dir,'settings.json'));
 let screen='',sent=0;
 const out={columns:39,rows:24,write(s){screen=s;}};
 const d=new Desk(p,dir,'test',{output:out,api:async()=>{sent++;return {text:'OK',usage:{}};},
  preflight:q=>checkProviderSetup(q,{env:{OPENAI_API_KEY:'synthetic'}})});
 await d.handle('TYPE','hi');
 await d.handle('ENTER');d.render();
 assert.match(screen,/REQUEST PREVIEW/);
 assert.match(screen,/Set a model with \/model/);
 assert.equal(sent,0);assert.equal(d.calls,0);assert.equal(d.editor.text,'hi');
 await assert.rejects(d.handle('SEND'),{code:'PROVIDER_MODEL'});
 assert.equal(sent,0);assert.equal(d.calls,0);assert.equal(d.editor.text,'hi');
 p.set('model','test');
 await d.handle('ENTER');d.render();
 assert.match(screen,/Draft ready/);assert.match(screen,/Ctrl\+G/);assert.equal(sent,0);
 await d.handle('ESC');
 assert.equal(sent,0);assert.equal(d.editor.text,'hi');
});

test('ordinary interactive launch plays the ASCII intro even with an old disabled preference',{skip:process.platform!=='linux'||spawnSync('script',['--version']).status!==0},async t=>{
 const cwd=fixture(t),dir=path.join(cwd,'scope-code');
 fs.mkdirSync(dir);fs.writeFileSync(path.join(dir,'settings.json'),'{"intro":false}');
 for(const {withSkip,compact} of [{withSkip:false,compact:false},{withSkip:true,compact:false},{withSkip:false,compact:true}]){
  const launch=(compact?'stty rows 14 cols 38; ':'stty rows 30 cols 100; ')+'exec node "$SCOPE_BETA_ENTRY" --root "$SCOPE_TEST_ROOT"'+(withSkip?' --no-intro':'');
  const child=spawn('script',['-qefc',launch,'/dev/null'],{env:{...process.env,TERM:'xterm',XDG_CONFIG_HOME:cwd,SCOPE_TEST_ROOT:cwd,SCOPE_BETA_ENTRY:cli},stdio:['pipe','pipe','pipe']});
  t.after(()=>child.kill());child.stderr.resume();
  let raw='';child.stdout.on('data',b=>{raw=(raw+b.toString()).slice(-180000);});
  const wait=async matcher=>{for(let i=0;i<400;i++){if(matcher.test(raw))return;await new Promise(r=>setTimeout(r,10));}throw Error('Missing terminal output '+matcher);};
  if(!withSkip){await wait(compact?/Scope\x1b\[K/:/\x1b\[H/);child.stdin.write('\x03');}
  await wait(compact?/Press Enter to preview|\[F1\] Menu/:/Ready\. Type a task/);
  if(withSkip)assert.doesNotMatch(raw,/\x1b\[H/);
  child.stdin.write('\x03');
  assert.equal(await new Promise(resolve=>child.once('close',resolve)),0);
 }
});

test('provider phase callbacks expose only fixed status words, not payload data',async()=>{
 const phases=[];
 const body=JSON.stringify({choices:[{message:{content:'fake confidential reply'}}]});
 await invoke(plan(),{env:{OPENAI_API_KEY:'synthetic-fixture-only'},onPhase:x=>phases.push(x),request:async()=>new Response(body)});
 assert.deepEqual(phases,['CONNECTING','READING']);
 const denied=[];
 await assert.rejects(invoke(plan(),{env:{},onPhase:x=>denied.push(x),request:async()=>{throw Error('must not fetch');}}),{code:'PROVIDER_KEY'});
 assert.deepEqual(denied,[]);
});

test('shareable doctor JSON reports missing setup without exposing paths, keys or model IDs',t=>{
 const cwd=fixture(t),cfg=path.join(cwd,'scope-code');
 fs.mkdirSync(cfg);
 const key='synthetic-key-do-not-print',model='private-model-alias-do-not-print';
 const diagnose=(extraEnv={})=>spawnSync(process.execPath,[cli,'--doctor','--provider-check','--json'],{
  cwd,env:{...process.env,...extraEnv,XDG_CONFIG_HOME:cwd,APPDATA:cwd},encoding:'utf8',timeout:6000
 });
 let result=diagnose({OPENAI_API_KEY:key});
 assert.equal(result.status,2,result.stderr);
 assert.equal(JSON.parse(result.stdout).provider.code,'PROVIDER_MODEL');
 fs.writeFileSync(path.join(cfg,'settings.json'),JSON.stringify({model}));
 result=diagnose({OPENAI_API_KEY:''});
 assert.equal(result.status,2,result.stderr);
 assert.equal(JSON.parse(result.stdout).provider.code,'PROVIDER_KEY');
 result=diagnose({OPENAI_API_KEY:key});
 assert.equal(result.status,0,result.stderr);
 const report=JSON.parse(result.stdout);
 assert.equal(report.provider.code,'PROVIDER_READY');
 assert.equal(report.networkUsed,false);
 for(const forbidden of [key,model,cwd])assert.ok(!result.stdout.includes(forbidden));
});
