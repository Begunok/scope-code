import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {Profile} from '../lib/config.mjs';
import {Desk} from '../lib/tui.mjs';
import {providerPreset,providerKey} from '../lib/providers.mjs';
import {createPlan,checkProviderSetup,invoke,validate} from '../lib/provider.mjs';
import {listLocalModels,validLocalModel} from '../lib/local-models.mjs';

const cli=fileURLToPath(new URL('../bin/scopecode.mjs',import.meta.url));
const options={model:'llama:local',prompt:'hi only',pieces:[],maxOutput:62,effort:'high'};
const secretEnv={OPENAI_API_KEY:'synthetic-openai-key',SCOPE_CODE_API_KEY:'synthetic-cloud-key',OPENROUTER_API_KEY:'synthetic-router-key'};
function tmp(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'scope-local-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 return dir;
}
async function fixture(t,fn){
 const server=http.createServer(fn);
 t.after(()=>{server.closeAllConnections();server.close();});
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 return 'http://127.0.0.1:'+server.address().port+'/v1/chat/completions';
}
function runCLI(cwd,...args){
 return new Promise((resolve,reject)=>{
  const child=spawn(process.execPath,[cli,...args],{cwd,env:{...process.env,...secretEnv,XDG_CONFIG_HOME:cwd,APPDATA:cwd,
   NODE_USE_ENV_PROXY:'1',HTTP_PROXY:'http://127.0.0.1:1',ALL_PROXY:'http://127.0.0.1:1',NO_PROXY:''},stdio:['ignore','pipe','pipe']});
  let stdout='',stderr='';child.stdout.on('data',x=>stdout+=x);child.stderr.on('data',x=>stderr+=x);
  const kill=setTimeout(()=>child.kill(),10000);
  child.once('error',e=>{clearTimeout(kill);reject(e);});
  child.once('close',status=>{clearTimeout(kill);resolve({status,stdout,stderr});});
 });
}

test('loopback presets ship with no API credential and reject host aliases, non-loopback, and cloud models',()=>{
 assert.equal(providerPreset('ollama').endpoint,'http://127.0.0.1:11434/v1/chat/completions');
 assert.equal(providerPreset('lmstudio').endpoint,'http://127.0.0.1:1234/v1/chat/completions');
 assert.equal(providerPreset('llama').endpoint,'http://127.0.0.1:9931/v1/chat/completions');
 for(const endpoint of [
  'http://192.168.0.2:11434/v1/chat/completions','http://localhost:11434/v1/chat/completions',
  'http://127.1:11434/v1/chat/completions','http://user@127.0.0.1:11434/v1/chat/completions',
  'http://127.0.0.1:11434/v1/chat/completions?x=1','http://127.0.0.1:11434/v1/chat/completions\n',
  'http://127.0.0.1:80/v1/chat/completions'
 ]){assert.throws(()=>validate(endpoint),{code:'PROVIDER_ENDPOINT'});assert.throws(()=>providerPreset('local',endpoint));}
 const endpoint=providerPreset('ollama').endpoint;
 assert.equal(providerKey(endpoint,{env:secretEnv,session:{provider:'openrouter',key:'synthetic-session'}}),undefined);
 assert.throws(()=>checkProviderSetup({...options,endpoint,model:'large:123b-cloud'}),{code:'PROVIDER_MODEL'});
 assert.equal(validLocalModel('safe\x1bmodel'),false);
 assert.doesNotThrow(()=>checkProviderSetup({...options,endpoint},{env:{}}));
});

test('direct model discovery and completion use only loopback, and never send cloud credentials or flags',async t=>{
 const calls=[];
 const endpoint=await fixture(t,async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk;
  calls.push({path:req.url,method:req.method,headers:req.headers,raw});
  res.setHeader('content-type','application/json');
  res.end(req.method==='GET'?JSON.stringify({data:[{id:'llama:local'},{id:'llama:local'},{id:'x:cloud'},{id:'bad\x1b'},{id:'core/qwen'}]}):
   JSON.stringify({choices:[{message:{content:'local fixture response'}}]}));
 });
 assert.deepEqual(await listLocalModels(endpoint),['core/qwen','llama:local']);
 assert.equal(calls[0].method,'GET');
 assert.equal(calls[0].path,'/v1/models');
 assert.equal(calls[0].raw,'');
 const answer=await invoke(createPlan({...options,endpoint}),{env:secretEnv,session:{provider:'openrouter',key:'synthetic-session'}});
 assert.equal(answer.text,'local fixture response');
 assert.equal(calls.length,2);
 assert.equal(calls[1].path,'/v1/chat/completions');
 const payload=JSON.parse(calls[1].raw);
 assert.equal(payload.messages[1].content,'hi only');
 assert.equal(payload.max_tokens,62);
 assert.equal(payload.stream,false);
 assert.equal(payload.reasoning_effort,undefined);
 assert.equal(payload.max_completion_tokens,undefined);
 for(const call of calls){assert.equal(call.headers.authorization,undefined);assert.equal(call.headers.cookie,undefined);assert.equal(call.headers['proxy-authorization'],undefined);}
 const dir=tmp(t);
 assert.equal((await runCLI(dir,'providers','use','local',endpoint)).status,0);
 const listed=await runCLI(dir,'providers','models');
 assert.equal(listed.status,0,listed.stderr);
 assert.equal(listed.stdout.trim(),'core/qwen\nllama:local');
});

test('local discovery rejects redirects, oversized lists, invalid JSON and timeouts',async t=>{
 let n=0;
 const endpoint=await fixture(t,(_req,res)=>{
  n++;
  if(n===1){res.writeHead(302,{Location:'/v1/models'}).end();return;}
  if(n===2){res.end('x'.repeat(270000));return;}
  if(n===3){res.end('{}');return;}
 });
 await assert.rejects(listLocalModels(endpoint),/did not return a model list/);
 await assert.rejects(listLocalModels(endpoint),/invalid, interrupted, or too large/);
 await assert.rejects(listLocalModels(endpoint),/invalid, interrupted, or too large/);
 await assert.rejects(listLocalModels(endpoint,{timeout:80}),/Could not reach/);
 assert.equal(n,4);
});

test('the installed CLI configures llama.cpp by alias, without contacting the server',async t=>{
 const dir=tmp(t);
 const used=await runCLI(dir,'providers','use','llama-cpp','gguf-coder');
 assert.equal(used.status,0,used.stderr);
 assert.match(used.stdout,/llama\.cpp.*No API key/);
 const profile=new Profile(path.join(dir,'scope-code','settings.json'));
 assert.equal(profile.get('endpoint'),'http://127.0.0.1:9931/v1/chat/completions');
 assert.equal(profile.get('model'),'gguf-coder');
 const doctor=await runCLI(dir,'--doctor','--provider-check','--json');
 assert.equal(doctor.status,0,doctor.stderr);
 const json=JSON.parse(doctor.stdout);
 assert.equal(json.provider.provider,'llama.cpp');
 assert.equal(json.networkUsed,false);
});

test('picker and both modes preview visible scoped instructions without automatic context or execution',async t=>{
 const dir=tmp(t),p=new Profile(path.join(dir,'settings.json'));
 p.set('model','old-cloud-model');fs.writeFileSync(path.join(dir,'needle.txt'),'needle fixture contents');
 let scans=0,sends=0,display='';
 const d=new Desk(p,dir,'0.9.0',{output:{columns:105,rows:42,write(x){display=x;}},
  discoverModels:async endpoint=>{scans++;assert.equal(endpoint,providerPreset('ollama').endpoint);return ['other','llama:local'];},
  api:async()=>{sends++;return {text:'Next step: check the fixture.'};}});
 await d.command('/provider ollama');
 assert.equal(scans,0);assert.equal(p.get('model'),'');
 await d.command('/models');assert.equal(scans,1);assert.equal(sends,0);assert.equal(d.menu,'local-models');
 await d.handle('TYPE','llama');await d.handle('ENTER');assert.equal(p.get('model'),'llama:local');assert.equal(sends,0);
 for(const mode of ['workspace','openhands']){
  await d.command('/mode '+mode);
  await d.command('/preview Review needle');d.render();
  assert.match(d.plan.system,/user-selected project is "\."/);
  assert.match(d.plan.system,/loopback model server/);
  assert.match(d.plan.system,/do not have direct file, terminal, browser, or VM control/);
  assert.doesNotMatch(d.plan.system,new RegExp(path.basename(dir)));
  assert.equal(d.plan.pieces.length,0);assert.equal(sends,0);
  assert.ok(d.data.includes(d.plan.system));assert.match(display,/REQUEST PREVIEW/);
  await d.handle('ESC');
 }
 await d.command('/preview Inspect @needle.txt#L1');d.render();
 assert.match(d.plan.system,/propose one concrete next step/);
 assert.equal(d.plan.pieces[0].text,'needle fixture contents');
 assert.equal(sends,0);
 await d.handle('SEND');assert.equal(sends,1);
});
