import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {allowedHostname,parseHttpTarget,publicIPv4,readNetworkSettings,settingsCommand,httpCommand} from '../lib/sandbox/settings.mjs';
import {VERSION} from '../lib/sandbox/iso.mjs';

const MOCK_HOST='api.example.com';
const MOCK_IP='93.184.216.34';
const LOCAL_ENV='SCOPE_HTTP_SECRET_DEMO';
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'scope-net-settings-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 fs.writeFileSync(path.join(dir,'scope-sandbox.json'),JSON.stringify({schema:1,alpine:VERSION,status:'ready',network:'off',resource:{ram:768,cores:1,disk:4}}));
 fs.writeFileSync(path.join(dir,'scope.qcow2'),'fixture only; no VM launched');
 return dir;
}
const quiet={log:()=>{}};
async function allow(dir){
 await settingsCommand(dir,['allow',MOCK_HOST],quiet);
 await settingsCommand(dir,['network','allowlist'],quiet);
}
test('per-sandbox policy starts offline and stores only exact hostnames and scoped variable names',async t=>{
 const dir=fixture(t),logs=[];
 assert.deepEqual(readNetworkSettings(dir),{version:1,network:'offline',allow:[],block:[],secrets:[]});
 await allow(dir);
 await settingsCommand(dir,['secret',MOCK_HOST,'Authorization',LOCAL_ENV],{log:x=>logs.push(x)});
 assert.deepEqual(readNetworkSettings(dir).secrets,[{host:MOCK_HOST,header:'authorization',variable:LOCAL_ENV}]);
 assert.ok(logs.some(line=>line.startsWith('Guest network: offline by default.')));
 assert.match(fs.readFileSync(path.join(dir,'scope-network.json'),'utf8'),/SCOPE_HTTP_SECRET_DEMO/);
 for(const unsafe of ['*.example.com','127.0.0.1','ftp.example.com:9999','localhost.local','api.example.com/path']){
  await assert.rejects(settingsCommand(dir,['allow',unsafe],quiet),/public DNS/);
 }
 for(const args of [['secret',MOCK_HOST,'Host',LOCAL_ENV],['secret',MOCK_HOST,'X-HTTP-Method-Override',LOCAL_ENV],['secret',MOCK_HOST,'Authorization','OPENAI_API_KEY']]){
  await assert.rejects(settingsCommand(dir,args,quiet),/auth header|SCOPE_HTTP_SECRET_/);
 }
 await settingsCommand(dir,['deny',MOCK_HOST],quiet);
 assert.deepEqual(readNetworkSettings(dir).secrets,[]);
});
test('HTTP remains inactive offline or on cancellation and never silently contacts another host',async t=>{
 const dir=fixture(t);
 let dnsCalls=0,requests=0,asked=0;
 const options={...quiet,ask:async()=>{asked++;return 'n';},lookup:async()=>{dnsCalls++;return [];},request:async()=>{requests++;}};
 await assert.rejects(httpCommand(dir,['https://'+MOCK_HOST+'/ok'],options),/denied/);
 await allow(dir);
 await assert.rejects(httpCommand(dir,['https://other.example.com/ok'],options),/denied/);
 await httpCommand(dir,['https://'+MOCK_HOST+'/ok'],options);
 assert.equal(asked,1);
 assert.equal(dnsCalls,0);
 assert.equal(requests,0);
});
test('HTTP validates public DNS then pins one address and keeps auth and response private',async t=>{
 const dir=fixture(t),logs=[],calls=[],questions=[];
 await allow(dir);
 await settingsCommand(dir,['secret',MOCK_HOST,'Authorization',LOCAL_ENV],quiet);
 const options={
  ask:async x=>{questions.push(x);return 'yes';}, log:x=>logs.push(x),
  lookup:async(name,cfg)=>{assert.equal(name,MOCK_HOST);assert.equal(cfg.family,4);return [{family:4,address:MOCK_IP}];},
  request:async x=>{calls.push(x);return {status:200,text:'mock reflected private-value',bytes:28};},
  env:{[LOCAL_ENV]:'Bearer private-value'},
 };
 await httpCommand(dir,['GET','https://'+MOCK_HOST+'/v1/starter?q=safe'],options);
 assert.equal(calls.length,1);
 assert.equal(calls[0].address,MOCK_IP);
 assert.equal(calls[0].headers.authorization,'Bearer private-value');
 assert.equal(calls[0].hasSecrets,true);
 assert.match(questions[0],/host-side GET/);
 assert.doesNotMatch(questions.join(' ')+logs.join(' ')+fs.readFileSync(path.join(dir,'scope-network.json'),'utf8'),/private-value/);
 assert.match(logs.join(' '),/omitted/);
 await assert.rejects(httpCommand(dir,['HEAD','https://'+MOCK_HOST+'/v1'],{...options,env:{}}),/secret is missing/);
 await assert.rejects(httpCommand(dir,['HEAD','https://'+MOCK_HOST+'/v1'],{...options,lookup:async()=>[{family:4,address:MOCK_IP},{family:4,address:'169.254.169.254'}]}),/exclusively/);
 assert.equal(calls.length,1);
});
test('HTTP refuses redirects and a changed firewall policy; unsafe URLs and addresses fail validation',async t=>{
 const dir=fixture(t);
 await allow(dir);
 let posts=0;
 const req={...quiet,ask:async()=> 'y',lookup:async()=>[{family:4,address:MOCK_IP}],request:async()=>{posts++;return {status:302};}};
 await assert.rejects(httpCommand(dir,['HEAD','https://'+MOCK_HOST+'/go'],req),/Redirect refused/);
 assert.equal(posts,1);
 await assert.rejects(httpCommand(dir,['https://'+MOCK_HOST+'/go'],{...req,ask:async()=>{await settingsCommand(dir,['network','offline'],quiet);return 'y';}}),/policy changed/);
 assert.equal(posts,1);
 assert.equal(allowedHostname('API.Example.Com'),MOCK_HOST);
 assert.equal(parseHttpTarget('https://'+MOCK_HOST+'/a@b').hostname,MOCK_HOST);
 for(const url of ['http://api.example.com','https://user@api.example.com','https://api.example.com:444','https://2130706433','https://[::1]','https://api.example.com#frag','https://api.example.com\\@else.com','https://%61pi.example.com/']){
  assert.throws(()=>parseHttpTarget(url));
 }
 for(const ip of ['0.0.0.0','10.0.0.5','100.64.0.1','127.0.0.1','169.254.169.254','172.31.10.10','192.168.1.1','192.0.0.9','192.0.2.1','198.18.1.1','198.51.100.1','203.0.113.5','224.1.1.1','255.255.255.255','::ffff:127.0.0.1']){
  assert.equal(publicIPv4(ip),false,ip);
 }
 assert.equal(publicIPv4(MOCK_IP),true);
});

test('Public Web accepts public hosts without an allowlist but never supplies HTTP secrets',async t=>{
 const dir=fixture(t),calls=[],questions=[],messages=[];
 await allow(dir);
 await settingsCommand(dir,['secret',MOCK_HOST,'Authorization',LOCAL_ENV],quiet);
 await settingsCommand(dir,['network'],{log:x=>messages.push(x),ask:async()=> '3'});
 assert.equal(readNetworkSettings(dir).network,'public-web');
 assert.match(messages.join(' '),/Public Web/);
 assert.match(messages.join(' '),/guest has no network adapter/);
 const options={
  ...quiet,env:{[LOCAL_ENV]:'must-not-be-read'},
  ask:async prompt=>{questions.push(prompt);return 'y';},
  lookup:async()=>[{family:4,address:MOCK_IP}],
  request:async cfg=>{calls.push(cfg);return {status:200,text:'example',bytes:7};},
 };
 await httpCommand(dir,['https://another.example.com/docs'],options);
 await httpCommand(dir,['GET','https://'+MOCK_HOST+'/docs'],options);
 assert.equal(calls.length,2);
 assert.ok(calls.every(x=>!x.hasSecrets&&Object.keys(x.headers).length===0));
 assert.ok(questions.every(x=>x.includes('without a secret header')));
 await settingsCommand(dir,['block','another.example.com'],quiet);
 await assert.rejects(httpCommand(dir,['https://another.example.com/docs'],options),/denied/);
 await assert.rejects(httpCommand(dir,['https://'+MOCK_HOST+'/docs'],{...options,lookup:async()=>[{family:4,address:'10.0.0.2'}]}),/public IPv4/);
 assert.equal(calls.length,2);
 assert.equal(questions.length,3);
 await settingsCommand(dir,['unblock','another.example.com'],quiet);
 await httpCommand(dir,['https://another.example.com/docs'],options);
 assert.equal(calls.length,3);
});

test('legacy sidecar without a block list still reads and a block overrides a permitted host',async t=>{
 const dir=fixture(t);
 fs.writeFileSync(path.join(dir,'scope-network.json'),JSON.stringify({version:1,network:'allowlist',allow:[MOCK_HOST],secrets:[]}));
 assert.deepEqual(readNetworkSettings(dir).block,[]);
 await settingsCommand(dir,['block',MOCK_HOST],quiet);
 await assert.rejects(httpCommand(dir,['https://'+MOCK_HOST+'/docs'],{
  ...quiet,ask:()=>assert.fail('blocked host should not be offered'),lookup:()=>assert.fail('blocked host should not resolve'),
 }),/denied/);
});
