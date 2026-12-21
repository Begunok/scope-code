import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {Desk} from '../lib/tui.mjs';
import {Profile} from '../lib/config.mjs';
import {WORKFLOWS} from '../lib/workflow-catalog.mjs';

const bin=new URL('../bin/scopecode.mjs',import.meta.url);
function fixture(t){
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'scope-addons-'));
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const root=path.join(base,'project');fs.mkdirSync(root);
 return {root,base,p:new Profile(path.join(base,'settings.json'))};
}

test('workflow must be staged, previewed, rendered, and separately approved',async t=>{
 const {root,p}=fixture(t);
 let sent=0;
 const output={columns:80,rows:24,write:()=>true};
 const desk=new Desk(p,root,'0.8.0-beta.1',{output,api:async()=>{sent++;return {text:'ok',usage:{}};}});
 const id=WORKFLOWS[0].id;
 await desk.command('/workflow '+id+' Use the smallest change');
 assert.match(desk.editor.text,/Use the smallest change/);
 assert.equal(desk.menu,'');
 await desk.handle('SEND');
 assert.equal(sent,0);
 await desk.handle('ENTER');
 assert.equal(desk.menu,'preview');
 assert.equal(sent,0);
 await desk.handle('ESC');
 assert.equal(sent,0);
 assert.match(desk.editor.text,/Use the smallest change/);
});

test('scoped in-memory drafts and local conversation search',async t=>{
 const {root,p}=fixture(t);
 const desk=new Desk(p,root,'0.8.0-beta.1');
 await desk.command('/draft save note :: keep this :: delimiter');
 assert.equal(desk.drafts.size,1);
 await desk.command('/draft load note');
 assert.equal(desk.editor.text,'keep this :: delimiter');
 const other=path.join(root,'child');fs.mkdirSync(other);
 desk.switchProject(other);
 await assert.rejects(desk.command('/draft load note'),/No matching draft/);
 desk.switchProject(root);
 await desk.command('/draft drop note');
 assert.equal(desk.drafts.size,0);
 desk.say('YOU','Fix the cache invalidation');
 await desk.command('/find invalidation');
 assert.match(desk.news.at(-1)[1],/cache invalidation/);
 await desk.command('/session');
 assert.match(desk.news.at(-1)[1],/Requests used: 0/);
});

test('opening a project by an alias keeps its drafts after switching away and back',async t=>{
 const {root,base,p}=fixture(t),alias=path.join(base,'alias'),other=path.join(base,'other');
 fs.mkdirSync(other);
 fs.symlinkSync(root,alias,process.platform==='win32'?'junction':'dir');
 const desk=new Desk(p,alias,'test');
 await desk.command('/draft save note :: keep this draft');
 desk.switchProject(other);
 await assert.rejects(desk.command('/draft load note'),/No matching draft/);
 desk.switchProject(root);
 await desk.command('/draft load note');
 assert.equal(desk.editor.text,'keep this draft');
});
test('packaged CLI entry point lists recipes and provides read-only utility',t=>{
 const {root,base}=fixture(t);
 const run=(...argv)=>spawnSync(process.execPath,[fileURLToPath(bin),...argv],{
  cwd:root,env:{...process.env,XDG_CONFIG_HOME:base,APPDATA:base},encoding:'utf8',timeout:12000,
 });
 const list=run('workflows','list');
 assert.equal(list.status,0,list.stderr);assert.ok(list.stdout.trim().split('\n').length>=150);
 const result=run('dev','--root',root,'inventory');
 assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/files/i);
 const draft=run('workflows','draft',WORKFLOWS[0].id,'Focus on tests');
 assert.equal(draft.status,0,draft.stderr);assert.match(draft.stdout,/Focus on tests/);
});
