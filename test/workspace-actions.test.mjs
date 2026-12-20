import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {collect} from '../lib/context.mjs';
import {Desk} from '../lib/tui.mjs';
import {Profile} from '../lib/config.mjs';
import {focusForRequest,parseWorkspaceReference} from '../lib/workspace-actions.mjs';

function deskFixture(t){
 const project=fs.mkdtempSync(path.join(os.tmpdir(),'scope-workflow-'));
 t.after(()=>fs.rmSync(project,{recursive:true,force:true}));
 const p=new Profile(path.join(project,'config','settings.json'));
 const root=path.join(project,'repo');fs.mkdirSync(root);
 fs.writeFileSync(path.join(root,'main.js'),'first\nproject_search_needle\nlast\n');
 let calls=0;
 const output={rows:24,columns:90,write:()=>true};
 const desk=new Desk(p,root,'0.8.0-beta.4',{output,api:async()=>{calls++;return {text:'ok',usage:{}};}});
 return {desk,root,calls:()=>calls};
}

test('exact workspace references parse quoted paths and reject bad line ranges',()=>{
 assert.deepEqual(parseWorkspaceReference('@"src/a b.js"#L2-L6'),{path:'src/a b.js',start:2,end:6});
 assert.deepEqual(parseWorkspaceReference('src/a.js'),{path:'src/a.js'});
 assert.throws(()=>parseWorkspaceReference('src/a.js#L4-L2'),/line range/);
});
test('workspace search inserts one exact line and never sends automatically',async t=>{
 const {desk,calls}=deskFixture(t);
 await desk.command('/search project_search_needle');
 assert.equal(desk.menu,'workspace-search');
 assert.equal(desk.choices().length,1);
 assert.match(desk.choices()[0][0],/main.js:2/);
 await desk.handle('ENTER');
 assert.match(desk.editor.text,/@(?:"main\.js"|main\.js)#L2/);
 assert.equal(calls(),0);
});
test('context pins only affect the project in which they were explicitly picked',async t=>{
 const {desk,root,calls}=deskFixture(t);
 await desk.command('/focus add main.js#L2');
 await desk.command('/focus strict on');
 assert.equal(focusForRequest(desk,'task').pins.length,1);
 assert.equal(focusForRequest(desk,'task').strict,true);
 desk.editor.keys('INSERT','Explain the function');
 desk.prepare();
 assert.equal(desk.plan.pieces.length,1);
 assert.equal(desk.plan.pieces[0].text,'project_search_needle');
 assert.equal(desk.plan.displayPrompt,'Explain the function');
 assert.equal(calls(),0);
 await desk.handle('ESC');
 const other=path.join(root,'nested');fs.mkdirSync(other);
 desk.switchProject(other);
 assert.equal(focusForRequest(desk,'task').pins.length,0);
 assert.equal(focusForRequest(desk,'task').strict,false);
 desk.switchProject(root);
 assert.equal(focusForRequest(desk,'task').pins.length,1);
 await desk.command('/focus drop 1');
 assert.equal(focusForRequest(desk,'task').pins.length,0);
});
test('local session fork/search does not attach any historical conversation to a new request',async t=>{
 const {desk,calls}=deskFixture(t);
 desk.startChat('Original session');
 desk.news=[['YOU','Local-only history needle'],['MODEL','Previous answer']];
 desk.saveChat('Saved');
 const original=desk.chat.id;
 await desk.command('/session-search history needle');
 assert.equal(desk.choices().length,1);
 await desk.handle('ENTER');
 assert.equal(desk.chat.id,original);
 await desk.command('/fork New approach');
 assert.notEqual(desk.chat.id,original);
 desk.editor.keys('INSERT','New task');
 desk.prepare();
 assert.doesNotMatch(desk.plan.body,/Local-only history needle/);
 assert.equal(calls(),0);
});


test('working-tree review drafts the changed source range and makes no edits or API calls',async t=>{
 const {desk,root,calls}=deskFixture(t);
 const git=(...args)=>spawnSync('git',['-C',root,...args],{encoding:'utf8'});
 if(git('--version').status!==0){t.skip('Git is not installed');return;}
 for(const args of [['init','-q'],['add','main.js'],['-c','user.name=Scope Tests','-c','user.email=test@example.invalid','commit','-qm','base']]){
  const result=git(...args);assert.equal(result.status,0,result.stderr);
 }
 const changed='first\nproject_search_needle changed\nlast\n';
 fs.writeFileSync(path.join(root,'main.js'),changed);
 await desk.command('/review working');
 assert.match(desk.editor.text,/@(?:"main\.js"|main\.js)#L2/);
 assert.equal(desk.news.at(-1)[0],'LOCAL');
 assert.equal(calls(),0);
 desk.prepare();
 assert.equal(desk.plan.pieces[0].text,'project_search_needle changed');
 assert.equal(fs.readFileSync(path.join(root,'main.js'),'utf8'),changed);
 assert.equal(calls(),0);
});

test('manual exact context references also withhold newly recognized credential forms',t=>{
 const {root}=deskFixture(t);
 fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify({password:'synthetic-sample-password'}));
 fs.writeFileSync(path.join(root,'mock.js'),'const marker = "npm_'+'s'.repeat(30)+'";\n');
 const result=collect(root,'Check @settings.json @mock.js',10000,8,4,false);
 assert.equal(result.pieces.length,0);
 assert.match(result.notices.join(' '),/possible credential/);
});
