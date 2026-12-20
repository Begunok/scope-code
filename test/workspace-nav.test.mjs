import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {collect} from '../lib/context.mjs';
import {formatWorkspaceAnchor as anchor,listWorkspaceFiles as list,searchWorkspaceText as search,inspectWorkspaceLines as inspect} from '../lib/workspace-nav.mjs';

async function fixture(t){
 const base=await fs.mkdtemp(path.join(os.tmpdir(),'scope-nav-')),root=path.join(base,'project');
 t.after(()=>fs.rm(base,{recursive:true,force:true}));
 await fs.mkdir(root);
 const put=async(name,data='normal fixture')=>{const target=path.join(root,name);await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,data);};
 return {root,put,base};
}
test('fuzzy picker prioritizes exact names, supports path segments, and emits valid non-sending anchors',async t=>{
 const {root,put}=await fixture(t);
 await put('README','welcome\nstart here\n');
 await put('src/file-reader.mjs','needle\nreturn a value\n');
 await put('src/My notes.txt','one\ntwo\nthree\n');
 await put('test/file-reader.test.mjs','needle');
 await put('docs/File reader guide.md');
 const names=await list(root,{query:'reader'});
 assert.equal(names.files[0].path,'src/file-reader.mjs');
 assert.ok(names.files.some(x=>x.path==='docs/File reader guide.md'));
 assert.deepEqual((await list(root,{query:'src rdr'})).files.map(x=>x.path),['src/file-reader.mjs']);
 assert.equal((await list(root,{limit:1})).truncated,true);
 assert.equal(anchor('README'),'@./README');
 assert.equal(anchor('src/My notes.txt',2,3),'@"src/My notes.txt"#L2-L3');
 const selection=collect(root,anchor('README')+' '+anchor('src/My notes.txt',2,3),2000,8,2,false);
 assert.deepEqual(selection.pieces.map(x=>[x.path,x.start,x.end,x.text]),[['README',1,2,'welcome\nstart here'],['src/My notes.txt',2,3,'two\nthree']]);
 assert.throws(()=>anchor('../outside'),/path/);
 assert.throws(()=>anchor('src/misleading#L20'),/path/);
 assert.throws(()=>anchor('abc.js',30,29),/End line/);
});
test('literal content search handles regex punctuation, casing, UTF-8 and exact lines',async t=>{
 const {root,put}=await fixture(t);
 await put('src/My notes.txt','First line\r\nThe Foo.*[é] here\r\nlast line\r\n');
 await put('elsewhere.mjs','Foo2é and too regex-like');
 const {matches}=await search(root,'foo.*[é]');
 assert.deepEqual(matches,[{path:'src/My notes.txt',line:2,snippet:'The Foo.*[é] here',anchor:'@"src/My notes.txt"#L2'}]);
 assert.deepEqual((await search(root,'foo.*[é]',{caseSensitive:true})).matches,[]);
 assert.deepEqual(await inspect(root,'src/My notes.txt',{start:2,end:3}),{
  path:'src/My notes.txt',start:2,end:3,totalLines:3,
  lines:[{line:2,text:'The Foo.*[é] here'},{line:3,text:'last line'}],truncated:false,anchor:'@"src/My notes.txt"#L2-L3',
 });
 await assert.rejects(inspect(root,'src/My notes.txt',{start:2,end:4}),/outside the file/);
 await assert.rejects(search(root,'\u001b[0m'),/plain search/);
});
test('secrets, links, excluded paths and nested projects never enter search or inspect',async t=>{
 const {root,put,base}=await fixture(t);
 await put('.scopeignore','excluded/\n');
 await put('allowed.md','needle visible');
 await put('excluded/ignored.md','needle hidden');
 await put('.env.local','needle hidden');
 await put('docs/secrets-not-real.txt','needle hidden');
 await put('nested/.git','unsafe nested metadata');
 await put('nested/doc.md','needle hidden');
 await put('secret-body.md','needle hidden\nexport ACCESS_TOKEN=HiddenFixtureString12345');
 await put('opaque.txt','needle '+('A'.repeat(50)));
 await put('settings.txt','{"password":"<placeholder>","nearby":"needle"}\nnormal line');
 await put('binary.txt',Buffer.from([0,105]));
 await put('invalid.txt',Buffer.from([0xff,0xff]));
 await put('empty.txt','');
 await fs.writeFile(path.join(base,'outside.md'),'needle hidden');
 try{await fs.symlink(path.join(base,'outside.md'),path.join(root,'linked.md'));}catch(e){if(!['EPERM','EACCES','ENOTSUP'].includes(e.code))throw e;}
 const visible=await list(root);
 assert.doesNotMatch(visible.files.map(x=>x.path).join('\n'),/\.env|secrets-not|excluded|nested|linked/);
 assert.deepEqual((await search(root,'needle')).matches.map(x=>x.snippet),['needle visible','needle [redacted]']);
 assert.equal((await inspect(root,'settings.txt',{start:1,end:1})).lines[0].text,'[redacted: possible credential field]');
 for(const name of ['excluded/ignored.md','../outside.md','linked.md','secret-body.md','binary.txt','invalid.txt','empty.txt'])await assert.rejects(inspect(root,name),/path|missing|withheld|empty/);
});
const gitAvailable=spawnSync('git',['--version'],{stdio:'ignore'}).status===0;
test('Git ignores and both root scope-ignore files apply inside a nested workspace',{skip:!gitAvailable},async t=>{
 const {root,put}=await fixture(t);
 const res=spawnSync('git',['init','-q'],{cwd:root,encoding:'utf8'});assert.equal(res.status,0,res.stderr);
 await put('.gitignore','*.local\n');
 await put('.scopeignore','pkg/veto.md\n');
 await put('pkg/.scopeignore','skip.md\n');
 await put('pkg/veto.md','needle hidden');
 await put('pkg/skip.md','needle hidden');
 await put('pkg/personal.local','needle hidden');
 await put('pkg/good.md','needle visible');
 await put('outside.md','needle hidden');
 const nested=path.join(root,'pkg');
 assert.deepEqual((await list(nested)).files.map(x=>x.path),['good.md']);
 assert.deepEqual((await search(nested,'needle')).matches.map(x=>x.anchor),['@good.md#L1']);
 await assert.rejects(inspect(nested,'../outside.md'));
 await put('pkg/.scopeignore','x'.repeat(32769));
 await assert.rejects(list(nested),/verify project exclusion/);
});
test('bounded navigation clips display and does not search oversized files',async t=>{
 const {root,put}=await fixture(t);
 await put('oversized.txt','needle '+'a'.repeat(150000));
 await put('a.txt','needle '+'repeat gap '.repeat(100)+'\nneedle twice\n');
 const view=await search(root,'needle',{limit:1});
 assert.equal(view.truncated,true);
 assert.equal(view.matches[0].line,1);
 assert.ok(view.matches[0].snippet.length<215);
 await assert.rejects(inspect(root,'oversized.txt'),/withheld/);
 const read=await inspect(root,'a.txt');
 assert.equal(read.totalLines,2);
 assert.equal(read.truncated,true);
 assert.equal(read.anchor,'@a.txt#L1-L2');
});
