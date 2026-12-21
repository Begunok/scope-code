import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {chooseProject,pickWindowsProject,projectPath} from '../lib/project.mjs';
function project(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'scope folder '));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return root;
}
test('native Windows picker uses a fixed STA script and handles cancel',t=>{
 const dir=project(t);
 const base={platform:'win32',env:{SystemRoot:'C:\\Windows'},start:dir};
 const got=pickWindowsProject({...base,run:(_cmd,args,options)=>{
  assert.ok(args.includes('-STA'));assert.match(args.at(-1),/FolderBrowserDialog/);assert.equal(options.env.SCOPE_PROJECT_PICK_START,dir);
  return {status:0,stdout:Buffer.from(dir).toString('base64')};
 }});
 assert.equal(got,fs.realpathSync.native(dir));
 assert.equal(pickWindowsProject({...base,run:()=>({status:0,stdout:''})}),null);
 assert.throws(()=>pickWindowsProject({...base,platform:'linux'}),/only available on Windows/);
});
test('typing a project path or using the Windows picker resolves real folders',async t=>{
 const dir=project(t); assert.throws(()=>projectPath(path.join(dir,'not-a-folder')));
 const ans=[path.join(dir,'missing'),'browse'];
 const got=await chooseProject({platform:'win32',start:dir,ask:async()=>ans.shift(),pick:()=>dir,log:()=>{}});
 assert.equal(got,dir);
 const keep=await chooseProject({platform:'linux',start:dir,ask:async()=>''});
 assert.equal(keep,fs.realpathSync.native(dir));
});
