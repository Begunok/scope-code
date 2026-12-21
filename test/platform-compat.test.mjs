import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {isAndroidHost,platformLabel} from '../lib/platform.mjs';
import {clipboardBackends,readClipboard,MAX_TEXT} from '../lib/clipboard.mjs';
import {Decoder} from '../lib/input.mjs';
import {Desk} from '../lib/tui.mjs';
import {Profile} from '../lib/config.mjs';

const cli=fileURLToPath(new URL('../bin/scopecode.mjs',import.meta.url));
function tmp(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'scope-platform-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 return dir;
}

test('detects native Termux without mistaking an inherited Linux PRoot PREFIX',()=>{
 assert.equal(isAndroidHost({platform:'android',execPath:'/system/bin/node'}),true);
 assert.equal(isAndroidHost({platform:'linux',execPath:'/data/data/com.termux/files/usr/bin/node'}),true);
 assert.equal(isAndroidHost({platform:'linux',execPath:'/data/user/12/com.termux.debug/files/usr/bin/node'}),true);
 assert.equal(isAndroidHost({platform:'linux',execPath:'/usr/bin/node',env:{PREFIX:'/data/data/com.termux/files/usr'}}),false);
 assert.equal(platformLabel({platform:'linux',execPath:'/usr/bin/node'}),'Linux');
});

test('native Termux prefers text API and falls back without reading anything implicitly',()=>{
 const env={DISPLAY:':0'},has=n=>['termux-clipboard-get','xsel'].includes(n);
 const options={platform:'android',env,has};
 assert.deepEqual(clipboardBackends(options),['termux-api','x11-xsel']);
 const calls=[];
 assert.deepEqual(readClipboard({...options,exec:(cmd,args,max)=>{
  calls.push(cmd);assert.equal(max,MAX_TEXT);
  if(cmd==='termux-clipboard-get'){assert.deepEqual(args,[]);return null;}
  return Buffer.from('текст\nsecond');
 }}),['text','текст\nsecond']);
 assert.deepEqual(calls,['termux-clipboard-get','xsel']);
 assert.throws(()=>readClipboard({platform:'android',env:{},has:()=>false,exec:()=>assert.fail()}),/Paste in the Termux app/);
 assert.throws(()=>readClipboard({...options,exec:()=>Buffer.alloc(MAX_TEXT+1)}),/size limit/);
});

test('clipboard helper is resolved from an absolute path and receives no API key',{skip:process.platform!=='linux'},t=>{
 const dir=tmp(t),helper=path.join(dir,'termux-clipboard-get');
 fs.writeFileSync(helper,'#!/bin/sh\nif [ -n "$SCOPE_CODE_API_KEY" ]; then printf "unexpected key"; else printf "fixture text"; fi\n',{mode:0o700});
 const env={PATH:'.'+path.delimiter+dir,SCOPE_CODE_API_KEY:'synthetic-fixture-key'};
 assert.deepEqual(readClipboard({platform:'android',env}),['text','fixture text']);
});

test('Android CLI Doctor, guest help and private storage guard operate without a real VM',t=>{
 const dir=tmp(t),android=path.join(dir,'android.cjs'),storage=path.join(dir,'scope-guest');
 fs.writeFileSync(android,"Object.defineProperty(process,'platform',{value:'android'}); Object.defineProperty(process,'execPath',{value:'/system/bin/node'});\n");
 const run=(...argv)=>spawnSync(process.execPath,['--require',android,cli,...argv],{cwd:dir,env:{...process.env,XDG_CONFIG_HOME:dir},encoding:'utf8',timeout:5000});
 const doctor=run('--doctor');
 assert.equal(doctor.status,0,doctor.stderr);
 assert.match(doctor.stdout,/Android\/Termux/);
 assert.match(doctor.stdout,/did not read the clipboard or use the network/);
 assert.equal(run('providers','list').status,0);
 const help=run('sandbox','--help');
 assert.equal(help.status,0,help.stderr);
 assert.match(help.stdout,/sandbox create/);
 const creation=run('sandbox','create','--dir',storage);
 assert.notEqual(creation.status,0);
 assert.match(creation.stderr,/Termux private storage/);
 assert.equal(fs.existsSync(storage),false);
});

test('coalesces terminal text, bounds raw bursts, and ignores Ctrl+G in pasted text',()=>{
 const d=new Decoder();
 assert.deepEqual(d.feed('a'),[['TYPE','a']]);
 assert.deepEqual(d.feed('a🧱'.repeat(12000)),[['TYPE','a🧱'.repeat(12000)]]);
 assert.deepEqual(d.feed('raw\x07 text\r'),[['TYPE','raw'],['TYPE',' text'],['ENTER','']]);
 assert.deepEqual(d.feed('\x1b[200~pasted\x07\x1b[201~'),[['INSERT','pasted']]);
 assert.deepEqual(d.feed('\x07'),[['SEND','']]);
 assert.deepEqual(d.feed('a'.repeat(241000)),[['OVERFLOW','']]);
 assert.deepEqual(d.feed('\x1b[200~'+'a'.repeat(241000)),[]);
 assert.deepEqual(d.feed('\x07'),[]);
 assert.deepEqual(d.feed('\x1b[201~'),[['OVERFLOW','']]);
 assert.deepEqual(d.feed('x\t'.repeat(1025)),[['OVERFLOW','']]);
 assert.deepEqual(d.feed('ready'),[['TYPE','ready']]);
});

test('Ctrl+G triggers one call only with a reviewed request',async t=>{
 const dir=tmp(t),p=new Profile(path.join(dir,'settings.json'));p.set('model','test');
 let sends=0;
 const d=new Desk(p,dir,'test',{output:{columns:48,rows:24,write(){}},api:async()=>{sends++;return {text:'OK',usage:{}};}});
 await d.handle('TYPE','Inspect example');
 await d.handle('SEND');assert.equal(sends,0);assert.equal(d.menu,'');
 await d.handle('ENTER');assert.equal(d.menu,'preview');assert.equal(sends,0);
 await d.handle('SEND');assert.equal(sends,1);assert.equal(d.menu,'');
 await d.handle('SEND');assert.equal(sends,1);
});
