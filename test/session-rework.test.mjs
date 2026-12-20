import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ChatStore,MAX_CHATS} from '../lib/chats.mjs';

function fixture(t){
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'scope-session-rework-'));
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const setting=path.join(base,'profile','settings.json');
 return {base,one:new ChatStore(setting,path.join(base,'project-a')),two:new ChatStore(setting,path.join(base,'project-b'))};
}

test('fork copies selected saved rows without editing an original or crossing projects',t=>{
 const {one,two}=fixture(t);
 const original=one.create('Release preparation');
 const rows=[['YOU','Make a release plan'],['Building','',{id:4,detail:'Preparing context'}],['MODEL','Here is the plan']];
 one.save(original.id,rows);
 const source=one.pin(original.id);
 const folder=path.join(one.dir,original.id+'.json');
 const before=fs.readFileSync(folder);
 const fork=one.fork(original.id,{title:'Alternative packaging',through:2});
 assert.notEqual(fork.id,original.id);
 assert.equal(fork.title,'Alternative packaging');
 assert.equal(fork.pinned,false);
 assert.deepEqual(fork.news,rows.slice(0,2));
 assert.deepEqual(fs.readFileSync(folder),before);
 assert.equal(one.load(original.id).lastUsedAt,source.lastUsedAt);
 assert.deepEqual(one.fork(original.id,{through:0}).news,[]);
 assert.deepEqual(one.fork(original.id).news,rows);
 assert.equal(one.fork(original.id).title,'Release preparation (fork)');
 assert.throws(()=>one.fork(original.id,{through:4}),/row number from 0 to 3/);
 assert.throws(()=>one.fork(original.id,{through:'2'}),/row number/);
 assert.throws(()=>two.fork(original.id),/Unknown chat/);
 assert.deepEqual(two.list(),[]);
});

test('fork respects long Unicode titles and the existing project chat count limit',t=>{
 const {one}=fixture(t);
 const original=one.create('✓'.repeat(80));
 const copy=one.fork(original.id);
 assert.equal(Array.from(copy.title).length,80);
 assert.ok(copy.title.endsWith(' (fork)'));
 for(let i=2;i<MAX_CHATS;i++)one.create('Chat '+i);
 assert.throws(()=>one.fork(original.id),/local limit/);
 assert.equal(one.list().length,MAX_CHATS);
});

test('search maps title, message and activity hits to saved rows with compact excerpts',t=>{
 const {one,two}=fixture(t);
 const first=one.create('Shipping NOTES');
 one.save(first.id,[['YOU','repro notes\nwith exact steps'],['MODEL','Generated '+('a'.repeat(90))+' notes '+('b'.repeat(240))],['Building','',{id:1,detail:'Packaging notes available'}]]);
 const second=two.create('NOTES in another project');
 two.save(second.id,[['YOU','Another project notes']]);
 const matches=one.search('  NoTeS ');
 assert.deepEqual(matches.map(({id,row,role})=>[id,row,role]),[
  [first.id,0,'TITLE'],[first.id,3,'Building'],[first.id,2,'MODEL'],[first.id,1,'YOU'],
 ]);
 assert.equal(matches[1].excerpt,'Packaging notes available');
 assert.equal(matches[3].excerpt,'repro notes with exact steps');
 assert.ok(matches[2].excerpt.startsWith('…'));
 assert.ok(matches[2].excerpt.endsWith('…'));
 assert.ok(matches.every(m=>m.excerpt.length<=162));
 assert.equal(one.search('notes',{limit:1}).length,1);
 assert.deepEqual(one.search('another project'),[]);
 assert.throws(()=>one.search('notes',{limit:101}),/limit/);
 assert.throws(()=>one.search('x'.repeat(161)),/160/);
});

test('search and export omit credential-like fields and invisible controls',t=>{
 const {one}=fixture(t);
 const token='npm_'+'x'.repeat(26);
 const source=one.create('private title access token: '+token);
 const http='Authorization: Bearer synthetic0123456789';
 one.save(source.id,[['YOU','hidden deployment '+http],['MODEL','normal deployment\x1b[2J message\u202e'],['Building','',{id:2,detail:'hidden deployment API_KEY=example123secret'}],
  ['MODEL','possible key\n-----BEGIN PRIVATE KEY-----\nthis-part-must-not-leak\n-----END PRIVATE KEY-----'],
  ['MODEL','visible elsewhere: \u200bgo'],['access token: '+token,'ordinary visible update']]);
 const matches=one.search('deployment');
 assert.equal(matches.length,1);
 assert.equal(matches[0].excerpt,'normal deployment message');
 assert.equal(matches[0].title,'[Possible credential omitted]');
 assert.equal(one.search('this-part-must-not-leak').length,0);
 assert.equal(one.search('private title').length,0);
 assert.equal(one.search(token).length,0);
 const md=one.exportMarkdown(source.id);
 for(const unsafe of [token,http,'example123secret','this-part-must-not-leak','\x1b','\u202e','\u200b']){
  assert.ok(!md.includes(unsafe));
  assert.ok(!JSON.stringify(matches).includes(unsafe));
 }
 assert.match(md,/Possible credential omitted/);
 assert.match(md,/ordinary visible update/);
});

test('Markdown export is read-only and keeps untrusted Markdown or HTML literal',t=>{
 const {one,two}=fixture(t);
 const original=one.create('[Release](https://example.invalid) # title');
 const history=[['YOU','Line one\n\n<script>alert(1)</script>\n![image](https://example.invalid/x)'],['Building','',{id:1,detail:'Local work'}],['MODEL','Done']];
 const saved=one.save(original.id,history);
 const md=one.exportMarkdown(original.id);
 assert.match(md,/^# \\\[Release\\\]/);
 assert.match(md,/### 1\. YOU/);
 assert.match(md,/\n    <script>alert\(1\)<\/script>/);
 assert.match(md,/\n    !\[image\]\(https:\/\/example\.invalid\/x\)/);
 assert.match(md,/\n    Local work/);
 assert.match(md,/### 3\. MODEL/);
 assert.deepEqual(one.load(original.id),saved);
 assert.throws(()=>two.exportMarkdown(original.id),/Unknown chat/);
 assert.deepEqual(one.stats(original.id),{
  rows:3,userMessages:1,modelMessages:1,activityRows:1,
  bytes:Buffer.byteLength(JSON.stringify(history)),createdAt:saved.createdAt,lastUsedAt:saved.lastUsedAt,
 });
 assert.match(one.exportMarkdown(one.create('Empty').id),/No saved messages/);
});

test('search skips unpackable records rather than losing all project matches',t=>{
 const {one}=fixture(t);
 const valid=one.create('local topic');
 const broken=one.create('broken');
 one.save(valid.id,[['YOU','findme here']]);
 fs.writeFileSync(path.join(one.dir,broken.id+'.json'),'{invalid');
 assert.deepEqual(one.search('findme').map(m=>m.id),[valid.id]);
});

test('search ignores linked history and export refuses it',{skip:process.platform==='win32'},t=>{
 const {one,base}=fixture(t);
 const original=one.create('linked topic');
 const file=path.join(one.dir,original.id+'.json');
 const outside=path.join(base,'outside.json');
 fs.renameSync(file,outside);
 fs.symlinkSync(outside,file);
 assert.deepEqual(one.search('linked topic'),[]);
 assert.throws(()=>one.exportMarkdown(original.id),/not a link/);
 assert.throws(()=>one.fork(original.id),/not a link/);
});
