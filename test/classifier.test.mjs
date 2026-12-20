import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {tools} from '../lib/sandbox/panel.mjs';
import {guestDecision,parseGuestOperation,guestToolCategory,storedGuestMode} from '../lib/sandbox/classifier.mjs';
import {executeGuestAction} from '../lib/sandbox/entry.mjs';

const selected=id=>({type:'tool',id});
const key={type:'key',key:'enter'};
test('every actual guest tool has an explicit rule and Auto only passes fixed diagnostics',()=>{
 const auto=[];
 for(const name of Object.keys(tools)){
  const operation=selected(name),result=guestDecision('auto',operation);
  assert.notEqual(guestToolCategory(name),'unclassified');
  assert.equal(result.category,guestToolCategory(name));
  assert.equal(guestDecision('ask',operation).confirm,true);
  assert.equal(guestDecision('unknown',operation).confirm,true);
  if(!result.confirm){auto.push(name);assert.equal(result.code,'fixed-diagnostic');}
 }
 assert.deepEqual(auto.sort(),['guest.chromium','guest.disk','guest.info','guest.memory','guest.node','guest.os-tools','guest.python'].sort());
 assert.equal(storedGuestMode('full'),'ask');
});
test('Full cannot skip workspace privacy or input approval in Public Web',()=>{
 for(const name of ['guest.files','guest.setup']){
  const result=guestDecision('full',selected(name));
  assert.equal(result.confirm,true);assert.equal(result.code,'private-workspace');
 }
 for(const operation of [key,{type:'click',x:.5,y:.5},selected('guest.browser.demo'),selected('guest.registration.demo')]){
  assert.equal(guestDecision('full',operation).confirm,false);
  const web=guestDecision('full',operation,{publicWeb:true});
  assert.equal(web.confirm,true);assert.equal(web.code,'public-web');
 }
 assert.equal(guestDecision('auto',selected('guest.memory'),{publicWeb:true}).confirm,false);
});
test('malformed requests and unknown operations cannot gain permission in Full',()=>{
 let called=0;
 const malicious={type:'tool',get id(){called++;return 'guest.memory';}};
 for(const request of [malicious,Object.create(selected('guest.memory')),{...key,api:'send'},{...selected('guest.memory'),[Symbol()]:true},
  selected('__proto__'),selected('host.shell'),{type:'fetch',url:'https://example.invalid'},{type:'click',x:Infinity,y:0}]){
  assert.throws(()=>guestDecision('full',request),/Invalid|Unknown|allowlist/);
 }
 assert.equal(called,0);
 assert.equal(parseGuestOperation(['click','NaN','0']),null);
 assert.equal(parseGuestOperation(['key','tab','extra']),null);
});
test('a denied or stale approval never dispatches to the guest',async()=>{
 const vm={guestWeb:false};let calls=0,asked=0;
 const opts={tool:async()=>{calls++;},input:async()=>{calls++;}};
 let result=await executeGuestAction(vm,'full',selected('guest.setup'),{...opts,ask:async text=>{asked++;assert.match(text,/Workspace reads require confirmation/);return 'no';}});
 assert.equal(result.ran,false);
 result=await executeGuestAction(vm,'ask',key,{...opts,ask:async()=>{asked++;vm.guestWeb=true;return 'yes';}});
 assert.equal(result.ran,false);
 result=await executeGuestAction(vm,'full',key,{...opts,active:()=>false,ask:async()=>{asked++;return 'yes';}});
 assert.equal(result.ran,false);
 assert.equal(asked,2);
 assert.equal(calls,0);
});
test('real CLI policy preview works without a running VM and cannot run anything',()=>{
 const entry=fileURLToPath(new URL('../bin/scopecode.mjs',import.meta.url));
 const run=(...args)=>spawnSync(process.execPath,[entry,'sandbox','policy',...args],{encoding:'utf8',timeout:12000});
 const allow=run('auto','run','guest.memory');
 assert.equal(allow.status,0,allow.stderr);assert.match(allow.stdout,/Allow \[fixed-diagnostic\].*Nothing ran/);
 const ask=run('full','--public-web','register','demo');
 assert.equal(ask.status,0,ask.stderr);assert.match(ask.stdout,/Ask \[public-web\].*Nothing ran/);
 const deny=run('full','run','host.shell');
 assert.notEqual(deny.status,0);assert.match(deny.stderr,/Unknown guest tool/);
});
