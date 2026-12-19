import test from 'node:test';
import assert from 'node:assert/strict';
import {hardware,args} from '../lib/sandbox/qemu.mjs';
import {guestMode,guestDecision,executeGuestAction} from '../lib/sandbox/entry.mjs';
import {packagePath,guestPackages} from '../lib/sandbox/provision.mjs';
import {action,events,tools,panel} from '../lib/sandbox/panel.mjs';
import {fixture,extractRegistration,registrationProof} from '../lib/sandbox/registration.mjs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

test('6 GiB host gets 1 GiB and one vCPU',()=>{
 assert.deepEqual(hardware(6*2**30,8),{ram:1024,cores:1,disk:8});
 assert.equal(hardware(16*2**30,8).cores,3);
});
test('normal boot has no NIC or host mounts; installation only has pinned transfer gate',()=>{
 const o={ram:1024,cores:1};
 const opts=args(o,{serialPort:12900});
 assert.equal(opts[opts.indexOf('-nic')+1],'none');
 assert.equal(opts.includes('-netdev'),false);
 for(const item of ['-virtfs','-fsdev','-usbdevice','-shared-folder','hostfwd','readonly=off'])assert.ok(!opts.join(' ').includes(item));
 const init=args(o,{serialPort:12900,mirrorPort:12901,install:true});
 assert.match(init.join(' '),/restrict=on/);
 assert.match(init.join(' '),/guestfwd=tcp:10\.0\.2\.100:80-cmd:/);
 assert.match(init.join(' '),/readonly=on/);
 assert.throws(()=>args(o,{serialPort:12900,mirrorPort:'10;extra'}));
});
test('mirror allowlist accepts Alpine APKs only and does not encode alternate origins',()=>{
 assert.ok(packagePath('/alpine/v3.25/community/x86_64/chromium-headless-shell-1.0-r0.apk'));
 assert.ok(packagePath('/alpine/v3.25/main/x86_64/APKINDEX.tar.gz'));
 for(const p of ['http://evil.test/a','/alpine/v3.25/main/../x86_64/file.apk','/alpine/v3.25/main/x86_64/file.apk?x=1','/alpine/v3.25/main/arm64/file.apk','/alpine/v3.25/main/x86_64/%2f.apk'])assert.ok(!packagePath(p));
 assert.match(guestPackages(),/http:\/\/10\.0\.2\.100/);
});
test('computer input and gadget commands are guest-only and exactly allowlisted',()=>{
 const a=action({type:'click',x:.2,y:.75});
 assert.deepEqual(events(a).map(row=>row.map(el=>el.type)),[['abs','abs'],['btn'],['btn']]);
 assert.equal(events(a)[2][0].data.down,false);
 assert.ok(Object.hasOwn(tools,'guest.chromium'));
 assert.ok(!Object.hasOwn(tools,'guest.browser.capture'));
 assert.ok(Object.hasOwn(tools,'guest.registration.demo'));
 for(const bad of [{type:'exec',cmd:'x'},{type:'key',key:'ctrl-alt-del'},{type:'click',x:-1,y:0},{type:'tool',id:'constructor'},{type:'click',x:0,y:1,url:'x'}])assert.throws(()=>action(bad));
});
test('the separate browser window exposes only read-only guest video frames', async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'scope-view-test-'));
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64');
 let grabs=0;
 const viewer=await panel({qmp:{call:async(method,args)=>{
  assert.equal(method,'screendump');assert.equal(args.format,'png');assert.match(args.filename,/^\.scope-frame-[0-9a-f]+\.png$/);
  fs.writeFileSync(path.join(dir,args.filename),png);grabs++;
 }}},dir);
 t.after(async()=>{await viewer.close();fs.rmSync(dir,{recursive:true,force:true});});
 const url=new URL(viewer.url), root=url.origin;
 const r=await fetch(root);assert.equal(r.status,200);
 const html=await r.text();assert.match(html,/<img /);
 assert.doesNotMatch(html,/<(?:button|input|form|textarea|nav)\b/i);
 assert.equal((await fetch(root+'/frame')).status,401);
 const h={authorization:'Bearer '+url.hash.slice(1)};
 assert.equal((await fetch(root+'/stage',{method:'POST',headers:h})).status,405);
 assert.equal((await fetch(root+'/plan',{method:'POST',headers:h})).status,405);
 assert.equal((await fetch(root+'/frame',{headers:{...h,origin:'https://example.invalid'}})).status,403);
 assert.equal(grabs,0);
 const frame=await fetch(root+'/frame',{headers:h});
 assert.equal(frame.headers.get('content-type'),'image/png');
 assert.deepEqual(Buffer.from(await frame.arrayBuffer()),png);
 assert.equal(grabs,1);
 assert.deepEqual(fs.readdirSync(dir),[]);
});
test('synthetic registration has no external action and must return browser validation proof',()=>{
 assert.match(fixture,/form-action 'none'/);
 assert.match(fixture,/scope@example\.invalid/);
 assert.match(fixture,/form\.requestSubmit\(\)/);
 assert.match(fixture,/event\.preventDefault\(\)/);
 assert.throws(()=>extractRegistration(fixture),/did not report/);
 assert.match(extractRegistration('<output id="result" data-submit="validated">'+registrationProof+'</output>'),/No account created/);
});
test('sandbox classifier defaults to Ask and never restores Full from disk',()=>{
 assert.equal(guestMode('full'),'ask');
 assert.equal(guestMode(undefined),'ask');
 assert.equal(guestMode('auto'),'auto');
 const diagnostic={type:'tool',id:'guest.info'};
 const mutation={type:'tool',id:'guest.registration.demo'};
 const click={type:'click',x:.1,y:.3};
 assert.equal(guestDecision('ask',diagnostic).confirm,true);
 assert.equal(guestDecision('unrecognized',diagnostic).confirm,true);
 assert.equal(guestDecision('auto',diagnostic).confirm,false);
 assert.equal(guestDecision('auto',mutation).confirm,true);
 assert.equal(guestDecision('auto',{type:'tool',id:'guest.browser.demo'}).confirm,true);
 assert.equal(guestDecision('auto',click).confirm,true);
 assert.equal(guestDecision('auto',{type:'key',key:'tab'}).confirm,true);
 assert.equal(guestDecision('full',mutation).confirm,false);
 for(const invalid of [{type:'tool',id:'host.shell'},{type:'tool',id:'__proto__'},{type:'tool',id:'guest.info',extra:'bad'},{type:'key',key:'own-code'},{type:'click',x:.1,y:-1}]){
  assert.throws(()=>guestDecision('full',invalid));
 }
});
test('sandbox dispatch checks confirmation before touching the guest',async()=>{
 const vm={sent:[]};
 let reply='',asks=0;
 const options={
  ask:async prompt=>{assert.match(prompt,/Allow once in the offline guest/);asks++;return reply;},
  tool:async(_,id)=>{vm.sent.push(id);return 'safe text';},
  input:async(_,command)=>{vm.sent.push(command.type);}
 };
 const diag={type:'tool',id:'guest.info'},register={type:'tool',id:'guest.registration.demo'};
 assert.deepEqual(await executeGuestAction(vm,'ask',diag,options),{ran:false});
 assert.deepEqual(vm.sent,[]);
 assert.deepEqual(await executeGuestAction(vm,'auto',diag,options),{ran:true,text:'safe text'});
 assert.equal(asks,1);
 assert.deepEqual(await executeGuestAction(vm,'auto',register,options),{ran:false});
 assert.deepEqual(vm.sent,['guest.info']);
 reply='да';
 assert.equal((await executeGuestAction(vm,'ask',{type:'key',key:'tab'},options)).ran,true);
 assert.equal(asks,3);
 assert.equal((await executeGuestAction(vm,'full',register,options)).ran,true);
 assert.equal(asks,3);
 assert.deepEqual(vm.sent,['guest.info','key','guest.registration.demo']);
 assert.equal((await executeGuestAction(vm,'full',register,{...options,active:()=>false})).ran,false);
 assert.deepEqual(vm.sent,['guest.info','key','guest.registration.demo']);
});
