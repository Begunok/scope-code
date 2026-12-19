import test from 'node:test';
import assert from 'node:assert/strict';
import {hardware,args} from '../lib/sandbox/qemu.mjs';
import {packagePath,guestPackages} from '../lib/sandbox/provision.mjs';
import {action,events,tools} from '../lib/sandbox/panel.mjs';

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
 assert.ok(Object.hasOwn(tools,'guest.browser.capture'));
 for(const bad of [{type:'exec',cmd:'x'},{type:'key',key:'ctrl-alt-del'},{type:'click',x:-1,y:0},{type:'tool',id:'constructor'},{type:'click',x:0,y:1,url:'x'}])assert.throws(()=>action(bad));
});
