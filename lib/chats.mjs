import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';

export const MAX_CHATS=80;
export const MAX_NEWS_ITEMS=24;
const MAX_FILE=1024*1024;
const ID=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const nofollow=fs.constants.O_NOFOLLOW??0;
const nonblock=fs.constants.O_NONBLOCK??0;
function stat(file){
 try{return fs.lstatSync(file);}catch(e){if(e.code==='ENOENT')return null;throw e;}
}
function ensureDir(file,create){
 let s=stat(file);
 if(!s&&create){
  try{fs.mkdirSync(file,{mode:0o700});}
  catch(e){if(e.code!=='EEXIST')throw e;}
  s=stat(file);
 }
 if(!s)return false;
 if(!s.isDirectory()||s.isSymbolicLink())throw Error('Chat storage must use local directories, not links.');
 return true;
}
function strip(value){
 return String(value)
  .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'')
  .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\p{Bidi_Control}]/gu,'');
}
function title(value){
 if(typeof value!=='string')throw Error('A chat title is required.');
 const clean=strip(value).replace(/\s+/gu,' ').trim();
 if(!clean||Array.from(clean).length>80)throw Error('Enter a chat title of 1–80 characters.');
 return clean;
}
function validateId(id){
 if(typeof id!=='string'||!ID.test(id))throw Error('Invalid chat ID.');
 return id;
}
function sanitizeNews(news){
 if(!Array.isArray(news))throw Error('Invalid chat history.');
 const items=news.slice(-MAX_NEWS_ITEMS).map(row=>{
  if(!Array.isArray(row)||typeof row[0]!=='string'||typeof row[1]!=='string')throw Error('Invalid chat history item.');
  const item=[strip(row[0]).slice(0,64),strip(row[1]).slice(0,36000)];
  const step=row[2];
  if(step&&Number.isSafeInteger(step.id)&&step.id>0&&typeof step.detail==='string'){
   item.push({id:step.id,detail:strip(step.detail).slice(0,12000)});
  }
  return item;
 });
 // Preserve the newest activity if Unicode or JSON escaping would exceed disk limits.
 while(items.length&&Buffer.byteLength(JSON.stringify(items))>MAX_FILE-8192)items.shift();
 return items;
}
function now(value){
 if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)||!Number.isFinite(Date.parse(value)))throw Error('Invalid saved chat timestamp.');
 return value;
}
function read(file,id){
 const before=stat(file);
 if(!before)throw Error('Unknown chat.');
 if(!before.isFile()||before.isSymbolicLink())throw Error('Chat history must be a local file, not a link.');
 const fd=fs.openSync(file,fs.constants.O_RDONLY|nofollow|nonblock);
 try{
  const opened=fs.fstatSync(fd);
  if(!opened.isFile()||opened.ino!==before.ino||opened.dev!==before.dev)throw Error('Chat history changed while reading.');
  if(opened.size>MAX_FILE)throw Error('Saved chat exceeds the local history limit.');
  const data=Buffer.alloc(Math.min(opened.size+1,MAX_FILE+1));
  let n=0;
  while(n<data.length){const got=fs.readSync(fd,data,n,data.length-n,null);if(!got)break;n+=got;}
  if(n!==opened.size)throw Error('Chat history changed while reading.');
  const record=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data.subarray(0,n)));
  if(record?.schema!==1||record.id!==id||typeof record.pinned!=='boolean')throw Error('Invalid saved chat.');
  return {id,title:title(record.title),pinned:record.pinned,createdAt:now(record.createdAt),lastUsedAt:now(record.lastUsedAt),news:sanitizeNews(record.news)};
 }finally{fs.closeSync(fd);}
}
const newest=(a,b)=>Number(b.pinned)-Number(a.pinned)||b.lastUsedAt.localeCompare(a.lastUsedAt)||b.createdAt.localeCompare(a.createdAt)||a.id.localeCompare(b.id);

export class ChatStore{
 #last=0;
 #stamp(old=0){this.#last=Math.max(Date.now(),this.#last+1,old+1);return new Date(this.#last).toISOString();}
 constructor(profilePath,canonicalProjectRoot){
  if(typeof profilePath!=='string'||!profilePath.trim()||typeof canonicalProjectRoot!=='string'||!path.isAbsolute(canonicalProjectRoot))throw Error('Chat storage needs a settings file and an absolute project root.');
  const home=path.dirname(path.resolve(profilePath));
  this.base=path.join(home,'project-chats');
  this.dir=path.join(this.base,createHash('sha256').update(path.normalize(canonicalProjectRoot)).digest('hex'));
  this.home=home;
 }
 ready(create=false){
  if(create)this.#ensureHome();
  return ensureDir(this.base,create)&&ensureDir(this.dir,create);
 }
 #ensureHome(){
  fs.mkdirSync(this.home,{mode:0o700,recursive:true});
  if(!ensureDir(this.home,false))throw Error('Could not create the profile directory.');
 }
 #locked(fn){
  this.ready(true);
  const lock=path.join(this.dir,'.lock');
  let fd;
  try{fd=fs.openSync(lock,'wx',0o600);}
  catch(e){if(e.code==='EEXIST')throw Error('Chat storage is busy. Close other Scope Code sessions and retry.');throw e;}
  try{return fn();}
  finally{fs.closeSync(fd);fs.unlinkSync(lock);}
 }
 #file(id){return path.join(this.dir,validateId(id)+'.json');}
 #entries(){
  if(!this.ready())return [];
  return fs.readdirSync(this.dir,{withFileTypes:true})
   .filter(f=>f.name.endsWith('.json')&&ID.test(f.name.slice(0,-5)));
 }
 #write(record){
  const file=this.#file(record.id),old=stat(file);
  if(old&&(!old.isFile()||old.isSymbolicLink()))throw Error('Chat history must be a local file, not a link.');
  const text=JSON.stringify({schema:1,...record})+'\n';
  if(Buffer.byteLength(text)>MAX_FILE)throw Error('Chat history exceeds the local history limit.');
  const tmp=path.join(this.dir,'.draft-'+randomUUID());
  try{
   fs.writeFileSync(tmp,text,{flag:'wx',mode:0o600});
   fs.renameSync(tmp,file);
  }finally{
   try{fs.unlinkSync(tmp);}catch(e){if(e.code!=='ENOENT')throw e;}
  }
  return record;
 }
 #update(id,change){
  validateId(id);
  return this.#locked(()=>{const old=this.load(id),next=change(old);return next===old?old:this.#write(next);});
 }
 list({includeNews=false}={}){
  return this.#entries().filter(f=>f.isFile()).slice(0,MAX_CHATS).flatMap(({name})=>{
   try{const record=this.load(name.slice(0,-5));if(includeNews)return [record];
    const {news,...metadata}=record;return [metadata];
   }catch{return [];}
  }).sort(newest);
 }
 create(value='New chat'){
  const name=title(value);
  return this.#locked(()=>{
   if(this.#entries().length>=MAX_CHATS)throw Error('This project has reached the 80-chat local limit.');
   const id=randomUUID(),stamp=this.#stamp();
   return this.#write({id,title:name,pinned:false,createdAt:stamp,lastUsedAt:stamp,news:[]});
  });
 }
 load(id){
  const file=this.#file(id);
  if(!this.ready())throw Error('Unknown chat.');
  return read(file,id);
 }
 resume(id){return this.#update(id,r=>({...r,lastUsedAt:this.#stamp(Date.parse(r.lastUsedAt))}));}
 rename(id,value){
  const name=title(value);
  return this.#update(id,r=>({...r,title:name}));
 }
 pin(id,pinned=true){
  if(typeof pinned!=='boolean')throw Error('A pin value must be true or false.');
  return this.#update(id,r=>({...r,pinned}));
 }
 save(id,news){
  const items=sanitizeNews(news);
  return this.#update(id,r=>JSON.stringify(r.news)===JSON.stringify(items)?r:({...r,news:items,lastUsedAt:this.#stamp(Date.parse(r.lastUsedAt))}));
 }
}
