import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {Desk} from '../lib/tui.mjs';
import {Profile} from '../lib/config.mjs';
import {listLocalTools,localSelection,parseToolLine,readToolInput,runLocalTool} from '../lib/tools-local.mjs';

test('five groups provide 172 unique runnable commands, separate from workflows and /dev',async()=>{
 const rows=await listLocalTools();
 assert.equal(rows.length,172);
 assert.equal(new Set(rows.map(t=>t.key)).size,172);
 assert.deepEqual(Object.fromEntries(['text','data','project','time','calc'].map(g=>[g,rows.filter(t=>t.group===g).length])),
  {text:34,data:36,project:36,time:34,calc:32});
 assert.ok(localSelection(rows,'json project').some(t=>t.key==='data:json-project'));
 assert.equal(localSelection(rows,'__does_not_match__').length,0);
 await assert.rejects(runLocalTool('constructor:source',[]),/Unknown local tool group/);
 await assert.rejects(runLocalTool('calc:missing',[]),/Unknown local tool/);
});

test('literal TUI parsing does not interpret shell syntax and rejects unterminated quotes',()=>{
 assert.deepEqual(parseToolLine(`text:contains "\$HOME" 'simple ; literal' "" C:\\Users\\Name two\\ words`),
  ['text:contains','$HOME','simple ; literal','','C:\\Users\\Name','two words']);
 assert.throws(()=>parseToolLine(`"bad`),/Close quotes/);
});
test('piped input is bounded, UTF-8 checked, and BOM preserved for text tools',async()=>{
 await assert.rejects(readToolInput(Readable.from([Buffer.alloc(66000)])),/64 KiB/);
 await assert.rejects(readToolInput(Readable.from([Buffer.from([0xc3,0x28])])),/UTF-8/);
 assert.equal(await readToolInput(Readable.from([Buffer.from('\uFEFFx\r\n')])),'\uFEFFx\r\n');
});
test('shell entry point works without a model, including stdin and quoted arguments',()=>{
 const cli=fileURLToPath(new URL('../bin/scopecode.mjs',import.meta.url));
 const run=(argv,input)=>spawnSync(process.execPath,[cli,...argv],{encoding:'utf8',timeout:15000,input});
 const list=run(['tools','list']);
 assert.equal(list.status,0,list.stderr);assert.equal(list.stdout.trim().split('\n').length,172);
 const numeric=run(['tool','calc:median','--stdin'],'9, 2, 5');
 assert.equal(numeric.status,0,numeric.stderr);assert.equal(numeric.stdout,'5');
 const json=run(['tool','data:json-get','--stdin','/session/id'],'{"session":{"id":"local only"}}');
 assert.equal(json.status,0,json.stderr);assert.equal(json.stdout,'local only');
 const invalid=run(['tool','calc:median','--stdin'],'x'.repeat(66000));
 assert.equal(invalid.status,2);assert.match(invalid.stderr,/64 KiB/);
});
test('palette and inline completion fill a local tool; only Enter runs it and never uses provider',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'scope-tools-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const profile=new Profile(path.join(root,'scope.settings.json'));
 let requests=0;
 const d=new Desk(profile,root,'0.8.0-beta.3',{api:async()=>{requests++;throw Error('May not send');}});
 await d.command('/tools calc:median');
 assert.equal(d.choices().length,1);
 await d.handle('ENTER');
 assert.equal(d.editor.text,'/tool calc:median ');
 assert.equal(d.news.at(-1)[0],'LOCAL');
 assert.doesNotMatch(d.info,/complete/i);
 await d.handle('TYPE','2 7 9');
 await d.handle('ENTER');
 assert.equal(d.news.at(-1)[1],'7');
 assert.equal(d.menu,'');
 await d.handle('SEND');
 assert.equal(requests,0);
 await d.handle('TYPE','/tool text:trim-tr');
 assert.equal(d.currentHints()?.matches[0]?.name,'/tool text:trim-trailing');
 await d.handle('TAB');
 assert.match(d.editor.text,/^\/tool text:trim-trailing /);
 await d.handle('TYPE','--input "literal  "');
 await d.handle('ENTER');
 assert.equal(d.news.at(-1)[1],'literal');
 assert.equal(requests,0);
});
