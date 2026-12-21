import test from 'node:test';
import assert from 'node:assert/strict';
import {PassThrough} from 'node:stream';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DesktopPet,desktopPython,petEnvironment} from '../lib/desktop-pet.mjs';
import {Desk} from '../lib/tui.mjs';
import {Profile} from '../lib/config.mjs';

function childFixture(){
 const c=new EventEmitter();
 Object.assign(c,{stdin:new PassThrough(),stdout:new PassThrough(),exitCode:null,killed:false});
 c.kill=()=>{c.killed=true;c.emit('exit',0);};
 c.stdin.on('finish',()=>{c.exitCode=0;c.emit('exit',0);});
 return c;
}
test('pet runtime strips cloud credentials and refuses Termux and headless Linux',()=>{
 const env={DISPLAY:':7',PATH:'/bin',OPENAI_API_KEY:'synthetic',SCOPE_CODE_API_KEY:'other',HTTP_PROXY:'should not pass',PYTHONPATH:'local project fake'};
 assert.deepEqual(petEnvironment(env),{DISPLAY:':7',PATH:'/bin'});
 assert.throws(()=>desktopPython('/fixture',{platform:'android',env}),/not in Termux/);
 assert.throws(()=>desktopPython('/fixture',{platform:'linux',execPath:'/usr/bin/node',env:{}}),/X11 or XWayland/);
});
test('pet helper starts on demand and receives only fixed states, then closes on EOF',async()=>{
 const child=childFixture(),tokens=[];
 child.stdin.on('data',x=>tokens.push(x.toString()));
 let spawned=0;
 const pet=new DesktopPet('/fixture',{env:{DISPLAY:':6',SCOPE_CODE_API_KEY:'not passed'},
  resolve:()=>({exe:process.execPath,args:[]}),spawnImpl:(_exe,args,opts)=>{
   spawned++;
   assert.deepEqual(args.slice(0,2),['-I','-u']);
   assert.match(args.at(-1),/desktop-pet\.py$/);
   assert.equal(opts.shell,false);
   assert.deepEqual(opts.env,{DISPLAY:':6'});
   queueMicrotask(()=>child.stdout.write('READY X11\n'));return child;
  }});
 assert.equal(spawned,0);assert.equal(pet.running,false);
 assert.equal(await pet.start(),'X11');assert.equal(pet.running,true);
 assert.equal(await pet.start(),'X11');assert.equal(spawned,1);
 assert.equal(pet.pose('fixture user text'),false);
 pet.beginTask();pet.pose('think');pet.endTask();
 assert.deepEqual(tokens,['idle\n','run\n','think\n','idle\n']);
 pet.stop();assert.equal(pet.running,false);assert.equal(child.stdin.writableEnded,true);
});
test('desktop pet cannot block completion when the runtime closes during startup',async()=>{
 const child=childFixture();
 const pet=new DesktopPet('/fixture',{resolve:()=>({exe:process.execPath,args:[]}),spawnImpl:()=>{
  queueMicrotask(()=>{child.exitCode=2;child.emit('exit',2);});return child;
 }});
 await assert.rejects(pet.start(),/Python 3 with Tk/);
 assert.equal(pet.running,false);
});
test('TUI preview never wakes a pet; one approved request starts and ends its task activity',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'scope-pet-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const p=new Profile(path.join(root,'settings.json'));p.set('model','unit');
 const calls=[];
 const pet={running:false,start(){this.running=true;calls.push('open');},stop(){this.running=false;calls.push('close');},beginTask(){calls.push('run');},endTask(){calls.push('idle');}};
 const d=new Desk(p,root,'test',{pet,output:{columns:110,rows:30,write(){}},api:async()=>({text:'fixture'})});
 await d.command('/pet on');assert.deepEqual(calls,['open']);
 await d.command('/preview temporary test task');d.render();
 assert.deepEqual(calls,['open']);
 await d.handle('ESC');assert.deepEqual(calls,['open']);
 await d.command('/preview actual approved test');d.render();await d.handle('SEND');
 assert.deepEqual(calls,['open','run','idle']);
 await d.command('/pet off');assert.deepEqual(calls,['open','run','idle','close']);
});
