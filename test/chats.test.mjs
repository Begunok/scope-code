import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ChatStore,MAX_CHATS} from '../lib/chats.mjs';

function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'scope-chat-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const one=path.join(root,'one'),two=path.join(root,'two');
 fs.mkdirSync(one);fs.mkdirSync(two);
 const profile=path.join(root,'profile','settings.json');
 return {root,one,two,profile,first:new ChatStore(profile,one)};
}
test('chat history persists per project and pins outrank recently used chats',t=>{
 const {profile,one,two,first}=fixture(t);
 assert.deepEqual(first.list(),[]);
 const a=first.create('Original');
 const b=first.create('Recent');
 assert.deepEqual(first.list().map(c=>c.id),[b.id,a.id]);
 first.pin(a.id);
 assert.deepEqual(first.list().map(c=>c.id),[a.id,b.id]);
 first.pin(a.id,false);
 first.resume(a.id);
 assert.equal(first.list()[0].id,a.id);
 first.rename(a.id,'Renamed');
 assert.equal(new ChatStore(profile,one).load(a.id).title,'Renamed');
 assert.deepEqual(new ChatStore(profile,two).list(),[]);
 assert.throws(()=>new ChatStore(profile,two).load(a.id),/Unknown chat/);
});
test('stores only bounded visible output, never original workspace path or incidental object fields',t=>{
 const {first,one}=fixture(t);
 const a=first.create();
 const rows=Array.from({length:29},(_,i)=>['MESSAGE','message '+i]);
 rows.push(['Building','',{id:9,detail:'safe details',secret:'not part of the log'}]);
 const save=first.save(a.id,rows);
 assert.equal(save.news.length,24);
 const savedPath=path.join(first.dir,a.id+'.json'),raw=fs.readFileSync(savedPath,'utf8');
 assert.equal(save.news[0][1],'message 6');
 assert.deepEqual(save.news.at(-1),['Building','',{id:9,detail:'safe details'}]);
 assert.equal(raw.includes(one),false);
 assert.equal(raw.includes('not part of the log'),false);
 assert.equal(first.save(a.id,rows).lastUsedAt,save.lastUsedAt);
 first.save(a.id,[['\x1b[2J label','body']]);assert.equal(first.load(a.id).news[0][0],' label');
});
test('chat IDs cannot traverse directories, limits are enforced, and no existing filename is overwritten',t=>{
 const {first}=fixture(t);
 const a=first.create('Title / not a filename');
 assert.throws(()=>first.load('../outside'),/Invalid chat ID/);
 assert.throws(()=>first.rename(a.id,'\n'),/title/);
 assert.deepEqual(fs.readdirSync(first.dir),[a.id+'.json']);
 for(let i=1;i<MAX_CHATS;i++)first.create('Chat '+i);
 assert.equal(first.list().length,MAX_CHATS);
 assert.throws(()=>first.create(),/local limit/);
 assert.equal(first.load(a.id).title,'Title / not a filename');
});
test('storage links are never treated as chats',{skip:process.platform==='win32'},t=>{
 const {first,root}=fixture(t);
 const a=first.create();
 const old=path.join(first.dir,a.id+'.json'),outside=path.join(root,'outside');
 fs.renameSync(old,outside);fs.symlinkSync(outside,old);
 assert.deepEqual(first.list(),[]);
 assert.throws(()=>first.load(a.id),/not a link/);
 assert.throws(()=>first.save(a.id,[]),/not a link/);
 assert.match(fs.readFileSync(outside,'utf8'),/New chat/);
});
