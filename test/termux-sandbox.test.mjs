import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {args,checkBinaries,termuxStorage} from '../lib/sandbox/qemu.mjs';
import {termuxFilesRoot} from '../lib/platform.mjs';

test('Termux recognizes only the app private prefix for a sandbox socket',()=>{
 assert.equal(termuxFilesRoot('/data/data/com.termux/files/usr/bin/node'),'/data/data/com.termux/files');
 assert.equal(termuxFilesRoot('/data/user/12/com.termux.debug/files/usr/bin/node'),'/data/user/12/com.termux.debug/files');
 assert.equal(termuxFilesRoot('/usr/bin/node'),null);
});
test('native Termux sandbox requires supported architecture and QEMU packages',()=>{
 const seen=[];
 const binaries=checkBinaries({android:true,arch:'arm64',run:(cmd,args)=>{seen.push([cmd,args]);return {status:0};}});
 assert.deepEqual(seen,[[binaries.qemu,['--version']],[binaries.img,['--version']]]);
 assert.throws(()=>checkBinaries({android:true,arch:'arm64',run:()=>({status:null})}),/pkg install qemu-system-x86-64-headless qemu-utils/);
 assert.throws(()=>checkBinaries({android:true,arch:'arm',run:()=>assert.fail()}),/64-bit/);
});
test('Termux guest storage accepts a new private child but not a shared or linked directory',t=>{
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'scope-mobile-'));
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const root=path.join(base,'files'),outside=path.join(base,'shared');
 fs.mkdirSync(root);fs.mkdirSync(outside);
 assert.doesNotThrow(()=>termuxStorage(path.join(root,'guest','disk'),{root}));
 assert.throws(()=>termuxStorage(outside,{root}),/private|shared/);
 if(process.platform!=='win32'){
  fs.symlinkSync(outside,path.join(root,'media'),'dir');
  assert.throws(()=>termuxStorage(path.join(root,'media','disk'),{root}),/private|shared/);
 }
});
test('Termux serial transport is path-based and normal boots remain networkless',()=>{
 const argv=args({ram:1024,cores:1},{serialPath:path.resolve('/private/session,1/c')});
 assert.ok(argv.includes('socket,id=scopeconsole,path='+path.resolve('/private/session,1/c').replaceAll(',',',,')+',server=off'));
 assert.equal(argv.includes('host=127.0.0.1'),false);
 assert.equal(argv[argv.indexOf('-nic')+1],'none');
});
