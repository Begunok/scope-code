import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {SECRET} from './context.mjs';

export const MAX_CHATS=80;
export const MAX_NEWS_ITEMS=24;
const MAX_FILE=1024*1024;
const MAX_SEARCH_BYTES=8*MAX_FILE;
const MAX_SEARCH_DIR_ENTRIES=512;
const MAX_SEARCH_RESULTS=100;
const EXCERPT_LENGTH=160;
const REDACTED='[Possible credential omitted]';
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
function read(file,id,maxBytes=MAX_FILE){
 const before=stat(file);
 if(!before)throw Error('Unknown chat.');
 if(!before.isFile()||before.isSymbolicLink())throw Error('Chat history must be a local file, not a link.');
 const fd=fs.openSync(file,fs.constants.O_RDONLY|nofollow|nonblock);
 try{
  const opened=fs.fstatSync(fd);
  if(!opened.isFile()||opened.ino!==before.ino||opened.dev!==before.dev)throw Error('Chat history changed while reading.');
  if(opened.size>Math.min(MAX_FILE,maxBytes))throw Error('Saved chat exceeds the local history limit.');
  const data=Buffer.alloc(Math.min(opened.size+1,MAX_FILE+1));
  let n=0;
  while(n<data.length){const got=fs.readSync(fd,data,n,data.length-n,null);if(!got)break;n+=got;}
  if(n!==opened.size)throw Error('Chat history changed while reading.');
  const record=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data.subarray(0,n)));
  if(record?.schema!==1||record.id!==id||typeof record.pinned!=='boolean')throw Error('Invalid saved chat.');
  return {id,title:title(record.title),pinned:record.pinned,createdAt:now(record.createdAt),lastUsedAt:now(record.lastUsedAt),news:sanitizeNews(record.news)};
 }finally{fs.closeSync(fd);}
}

// Search and exports display history locally, not through the model. Remove a
// whole field when it looks like a credential so a clipped excerpt cannot leak
// the unmatched part of a token or a multi-line private key.
const EXTRA_SECRET=/(?:\b(?:github_pat_[a-z0-9_]{16,}|(?:npm|hf|xox[baprs]|sk_live|rk_live)_[a-z0-9_-]{12,}|ya29\.[a-z0-9_-]{12,})\b|\b(?:bearer|basic)\s+[a-z0-9+/_.=-]{10,}|\b(?:password|passwd|passphrase|client[_ -]?secret|secret|api[_ -]?key|(?:access[_ -]?|auth[_ -]?|refresh[_ -]?)?token|authorization)["']?\s*(?:[:=]|\bis\b)\s*["']?[^\s"',<>{}]{4,}|:\/\/[^\s/@:]+:[^\s/@]+@|\beyJ[a-z0-9_-]{8,}\.[a-z0-9_-]{8,}\.[a-z0-9_-]{8,})/iu;
function visible(value){
 // Remove invisible format controls before testing so directionality and
 // zero-width separators cannot hide a recognizable credential.
 const cleaned=strip(value).replace(/[^\P{C}\n\t]/gu,'');
 return SECRET.test(cleaned)||EXTRA_SECRET.test(cleaned)?null:cleaned;
}
const singleLine=s=>s.replace(/\s+/gu,' ').trim();
const onelineSafe=(s,fallback='')=>singleLine(visible(s)??fallback);
function limitedExcerpt(text,query){
 text=singleLine(text);
 const position=text.toLowerCase().indexOf(query);
 if(position<0)return null;
 const start=Math.max(0,position-Math.min(42,EXCERPT_LENGTH-query.length));
 let right=text.slice(start,start+EXCERPT_LENGTH);
 // Do not cut inside a surrogate pair on either side of the window.
 right=right.replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g,'');
 return (start?'…':'')+right+(start+EXCERPT_LENGTH<text.length?'…':'');
}
function markdownTitle(s){
 return onelineSafe(s,REDACTED).replace(/[\\`*_{}\[\]()#+.!|<>~&]/g,'\\$&');
}
function codeBlock(value){
 const text=visible(value)??REDACTED;
 return text.split('\n').map(line=>'    '+line).join('\n');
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

 fork(id,{title:value,through}={}){
  validateId(id);
  const requestedTitle=value===undefined?null:title(value);
  return this.#locked(()=>{
   const source=this.load(id);
   if(this.#entries().length>=MAX_CHATS)throw Error('This project has reached the 80-chat local limit.');
   const end=through===undefined?source.news.length:through;
   if(!Number.isSafeInteger(end)||end<0||end>source.news.length)throw Error('Choose a saved row number from 0 to '+source.news.length+'.');
   const name=requestedTitle??Array.from(source.title).slice(0,73).join('')+' (fork)';
   const stamp=this.#stamp(Date.parse(source.lastUsedAt));
   return this.#write({id:randomUUID(),title:name,pinned:false,createdAt:stamp,lastUsedAt:stamp,news:sanitizeNews(source.news.slice(0,end))});
  });
 }
 search(query,{limit=20}={}){
  if(typeof query!=='string'||query.length>160)throw Error('Search history with 1–160 characters.');
  const wanted=onelineSafe(query).toLowerCase();
  if(!wanted)return [];
  if(!Number.isSafeInteger(limit)||limit<1||limit>MAX_SEARCH_RESULTS)throw Error('Search limit must be from 1 to 100.');
  if(!this.ready())return [];
  const files=[];
  const directory=fs.opendirSync(this.dir);
  try{
   for(let i=0;i<MAX_SEARCH_DIR_ENTRIES;i++){
    const entry=directory.readSync();
    if(!entry)break;
    const id=entry.name.slice(0,-5);
    if(!entry.isFile()||!entry.name.endsWith('.json')||!ID.test(id))continue;
    const file=this.#file(id);
    try{
     const meta=stat(file);
     if(meta?.isFile()&&!meta.isSymbolicLink()&&meta.size<=MAX_FILE)files.push({file,id,size:meta.size,modified:meta.mtimeMs});
    }catch{ /* Unreadable records are not searched. */ }
   }
  }finally{directory.closeSync();}
  files.sort((a,b)=>b.modified-a.modified||a.id.localeCompare(b.id));
  const results=[];
  let budget=MAX_SEARCH_BYTES;
  for(const candidate of files.slice(0,MAX_CHATS)){
   if(results.length>=limit||budget<=0)break;
   if(candidate.size>budget)continue;
   budget-=candidate.size;
   let chat;
   try{chat=read(candidate.file,candidate.id,candidate.size);}catch{continue;}
   const name=onelineSafe(chat.title,REDACTED);
   const nameText=visible(chat.title);
   const nameHit=nameText===null?null:limitedExcerpt(nameText,wanted);
   if(nameHit!==null)results.push({id:chat.id,title:name,row:0,role:'TITLE',excerpt:nameHit});
   for(let i=chat.news.length-1;i>=0&&results.length<limit;i--){
    const [label,body,step]=chat.news[i];
    const role=onelineSafe(label,'ACTIVITY')||'ACTIVITY';
    const options=[body,step?.detail,label];
    for(const text of options){
     if(!text)continue;
     const shown=visible(text);
     const excerpt=shown===null?null:limitedExcerpt(shown,wanted);
     if(excerpt===null)continue;
     results.push({id:chat.id,title:name,row:i+1,role,excerpt});
     break;
    }
   }
  }
  return results;
 }
 exportMarkdown(id){
  const chat=this.load(id);
  const header=['# '+markdownTitle(chat.title),'','Session: `'+chat.id+'`',
   'Created: '+chat.createdAt,'Last used: '+chat.lastUsedAt,'','## Saved history',''];
  if(!chat.news.length)header.push('_No saved messages._','');
  for(const [index,[label,body,step]] of chat.news.entries()){
   header.push('### '+(index+1)+'. '+(markdownTitle(label)||'Activity'),'');
   if(body)header.push(codeBlock(body),'');
   if(step?.detail)header.push(codeBlock(step.detail),'');
  }
  return header.join('\n')+'\n';
 }
 stats(id){
  const chat=this.load(id),rows=chat.news.length;
  const userMessages=chat.news.filter(([role])=>role==='YOU').length;
  const modelMessages=chat.news.filter(([role])=>role==='MODEL').length;
  return {rows,userMessages,modelMessages,activityRows:rows-userMessages-modelMessages,
   bytes:Buffer.byteLength(JSON.stringify(chat.news)),createdAt:chat.createdAt,lastUsedAt:chat.lastUsedAt};
 }
}
