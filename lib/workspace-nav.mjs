import fs from 'node:fs';
import path from 'node:path';
import {inventory} from './dev-commands.mjs';
import {readBoundedFile} from './file-io.mjs';
import {SECRET} from './context.mjs';

const FILE_MAX=128*1024, SEARCH_BYTES=2*1024*1024, SEARCH_FILES=150, INSPECT_BYTES=7000;
const control=/[^\P{C}\n\r\t]/u;
const regexSpecial=/[.*+?^${}()|[\]\\]/g;
const sensitiveName=/^(?:\.env|\.git$|\.scopeignore$|\.(?:ssh|aws|gnupg|kube|npmrc|pypirc|netrc|git-credentials|docker|mozilla|config|local)$|(?:credentials?|secrets?)(?:[._-]|$)|(?:auth|token)\.json$|id_(?:rsa|ed25519|ecdsa|dsa)(?:$|[.-]))|\.(?:pem|key|pfx|p12|kdbx|jks)$/i;
const providerCredentialPattern=/\b(?:ASIA[A-Z\d]{16}|eyJ[A-Za-z\d_-]{8,}\.[A-Za-z\d_-]{8,}\.[A-Za-z\d_-]{8,}|(?:github_pat_|glpat-|xox[baprs]-|AIza|npm_|pypi-|hf_)[A-Za-z\d_-]{15,})\b|\b(?:Authorization\s*[:=]\s*['"]?(?:Bearer|Basic)\s+)[^\s'"]{8,}|(?:https?:\/\/)[^\s/:@]{2,}:[^\s/@]{3,}@/iu;
const suspiciousLine=/(?:^|[\s,{;])[\w"'_.-]*(?:password|passwd|passphrase|authorization|api[_-]?key|secret|access[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key)[\w"'_.-]*\s*[:=]/iu;
const opaqueValue=/(?<![\p{L}\p{N}_])[A-Za-z\d_+/-]{40,}={0,2}(?![\p{L}\p{N}_])/gu;
const normalized=s=>s.normalize('NFC').toLowerCase();
const byPath=(a,b)=>a.localeCompare(b,'en')||(a<b?-1:Number(a>b));
const knownMissing=e=>e?.code==='ENOENT'||e?.code==='ENOTDIR';

function filePath(value){
 if(typeof value!=='string'||value.length>240||/\p{C}|[:\\"]|#L\d+/iu.test(value)||/[.,;]$/.test(value)||SECRET.test(value)||providerCredentialPattern.test(value))
  throw Error('This is not a supported project file path.');
 const name=value.startsWith('./')?value.slice(2):value;
 if(!name||name.split('/').some(p=>!p||p==='.'||p==='..'||sensitiveName.test(p)))
  throw Error('This is not a supported project file path.');
 return name;
}
function index(n,min,max,label){
 if(!Number.isSafeInteger(n)||n<min||n>max)throw Error(label+' must be '+min+'–'+max+'.');
 return n;
}
export function formatWorkspaceAnchor(file,start,end){
 const name=filePath(file);
 const raw=!name.includes('/')&&!name.includes('.')?'./'+name:name;
 const encoded=/[\s<>()\[\]{}`]/u.test(raw)?'@"'+raw+'"':'@'+raw;
 if(start===undefined&&end===undefined)return encoded;
 index(start,1,1_000_000,'Start line');
 if(end===undefined||end===start)return encoded+'#L'+start;
 index(end,start,1_000_000,'End line');
 return encoded+'#L'+start+'-L'+end;
}
function ranked(name,terms,fullQuery){
 if(!terms.length)return 0;
 const norm=normalized(name),base=norm.split('/').at(-1),stem=path.posix.basename(base,path.posix.extname(base));
 let total=norm===fullQuery?400:base===fullQuery?250:0;
 for(const term of terms){
  if(base.startsWith(term)){total+=100;continue;}
  if(stem.split(/[\s_.-]+/u).at(-1)===term){total+=90;continue;}
  if(norm.split('/').some(p=>p.startsWith(term))){total+=75;continue;}
  if(base.includes(term)){total+=65;continue;}
  if(norm.includes(term)){total+=50;continue;}
  if(term.length<=1)return -1;
  let gap=0, cursor=0;
  for(const ch of term){const at=norm.indexOf(ch,cursor);if(at<0){gap=Infinity;break;}gap+=at-cursor;cursor=at+1;}
  if(gap>Math.max(15,term.length*5))return -1;
  total+=Math.max(1,30-gap);
 }
 return total;
}
const share=new Map();
// Coalesce concurrent file picker keystrokes, but never reuse a completed inventory for a file read.
async function snapshot(root){
 let canonical;
 try{canonical=fs.realpathSync.native(root);if(!fs.statSync(canonical).isDirectory())throw Error();}
 catch{throw Error('Choose an accessible project folder first.');}
 if(!share.has(canonical)){
  const pending=inventory(canonical).finally(()=>{if(share.get(canonical)===pending)share.delete(canonical);});
  share.set(canonical,pending);
 }
 let view;
 try{view=await share.get(canonical);}catch{throw Error('Could not verify project exclusion rules. No project files were opened.');}
 const files=view.files.flatMap(x=>{try{return [{path:filePath(x.rel),size:x.size}];}catch{return [];}});
 return {root:canonical,files,truncated:view.truncated};
}
function queryString(query,{empty=false}={}){
 if(typeof query!=='string'||query.length>160||/\p{C}/u.test(query)||SECRET.test(query)||providerCredentialPattern.test(query)||(!empty&&!query.trim()))throw Error('Use a short, plain search query.');
 return query;
}
export async function listWorkspaceFiles(root,{query='',limit=40}={}){
 index(limit,1,100,'Result limit');
 const q=normalized(queryString(query,{empty:true}).replaceAll('\\','/').trim());
 const terms=q.split(/\s+/u).filter(Boolean);
 const view=await snapshot(root);
 const hits=view.files.map(f=>({...f,score:ranked(f.path,terms,q)})).filter(x=>x.score>=0).sort((a,b)=>b.score-a.score||a.path.split('/').length-b.path.split('/').length||byPath(a.path,b.path));
 return {files:hits.slice(0,limit).map(({path,size})=>({path,size})),truncated:view.truncated||hits.length>limit};
}
function checkPath(root,name){
 if(fs.realpathSync.native(root)!==root)throw Error('Workspace path changed.');
 let current=root;
 const levels=name.split('/');
 for(let i=0;i<levels.length;i++){
  current=path.join(current,levels[i]);
  const st=fs.lstatSync(current), leaf=i===levels.length-1;
  if(st.isSymbolicLink()||(leaf?!st.isFile():!st.isDirectory())||fs.realpathSync.native(current)!==current)throw Error('Workspace path changed.');
  if(!leaf){
   try{fs.lstatSync(path.join(current,'.git'));throw Error('Nested Git project is separate.');}
   catch(e){if(!knownMissing(e))throw e;}
  }
 }
 return current;
}
function redactLine(line){
 if(suspiciousLine.test(line))return {text:'[redacted: possible credential field]',searchable:false};
 const ranges=[];let removed=0;
 const text=line.replace(opaqueValue,(value,index)=>{
  const marker='[redacted]';
  ranges.push([index-removed,index-removed+marker.length]);
  removed+=value.length-marker.length;
  return marker;
 });
 return {text,searchable:true,ranges};
}
function openVisibleText(root,file){
 const abs=checkPath(root,file.path);
 const raw=readBoundedFile(abs,FILE_MAX,()=>{if(checkPath(root,file.path)!==abs)throw Error('Workspace path changed.');});
 const s=new TextDecoder('utf-8',{fatal:true}).decode(raw);
 if(control.test(s)||SECRET.test(s)||providerCredentialPattern.test(s))throw Error('File is not safe to display.');
 const source=s?s.replace(/\r\n$|[\r\n]$/,'').split(/\r\n|\n|\r/):[];
 return source.map(redactLine);
}
function snippet(line,at,span){
 const width=210, start=Math.max(0,at-Math.floor((width-Math.min(width,span))/2));
 let lo=Math.min(start,Math.max(0,line.length-width)), hi=Math.min(line.length,lo+width);
 if(lo>0&&/[\uDC00-\uDFFF]/u.test(line[lo]))lo--;
 if(hi<line.length&&/[\uD800-\uDBFF]/u.test(line[hi-1]))hi--;
 return (lo>0?'…':'')+line.slice(lo,hi).replaceAll('\t',' ')+(hi<line.length?'…':'');
}
export async function searchWorkspaceText(root,query,{limit=30,caseSensitive=false}={}){
 index(limit,1,100,'Result limit');
 const term=queryString(query);
 const match=new RegExp(term.replace(regexSpecial,'\\$&'),caseSensitive?'u':'iu');
 const view=await snapshot(root);
 const files=view.files.sort((a,b)=>ranked(b.path,[normalized(term)],normalized(term))-ranked(a.path,[normalized(term)],normalized(term))||byPath(a.path,b.path));
 let seen=0,bytes=0,truncated=view.truncated;
 const matches=[];
 for(const file of files){
  if(file.size>FILE_MAX){truncated=true;continue;}
  if(seen>=SEARCH_FILES||bytes+file.size>SEARCH_BYTES){truncated=true;break;}
  seen++;bytes+=file.size;
  let rows;
  try{rows=openVisibleText(view.root,file);}catch{continue;}
  for(let i=0;i<rows.length;i++){
   const row=rows[i];
   if(!row.searchable)continue;
   let hit=null;
   let from=0;
   while(from<row.text.length){
    const candidate=match.exec(row.text.slice(from));
    if(!candidate)break;
    const at=from+candidate.index;
    const overlap=row.ranges.find(([lo,hi])=>at<hi&&at+candidate[0].length>lo);
    if(!overlap){hit={at,length:candidate[0].length};break;}
    from=overlap[1];
   }
   if(!hit)continue;
   if(matches.length>=limit)return {matches,truncated:true};
   const line=i+1;
   matches.push({path:file.path,line,snippet:snippet(row.text,hit.at,hit.length),anchor:formatWorkspaceAnchor(file.path,line)});
  }
 }
 return {matches,truncated};
}
export async function inspectWorkspaceLines(root,file,{start=1,end}={}){
 index(start,1,1_000_000,'Start line');
 if(end!==undefined)index(end,start,Math.min(start+99,1_000_000),'End line');
 const name=filePath(file), view=await snapshot(root);
 const item=view.files.find(f=>f.path===name);
 if(!item)throw Error('File is missing, excluded, linked or outside the bounded project scan.');
 let rows;
 try{rows=openVisibleText(view.root,item);}catch{throw Error('File was withheld: it may be unreadable, changing, binary, too large or contain possible credentials.');}
 if(!rows.length)throw Error('File is empty.');
 if(start>rows.length||end!==undefined&&end>rows.length)throw Error('The requested line range is outside the file.');
 const finish=end??Math.min(start+19,rows.length);
 const lines=[];let bytes=0,truncated=false;
 for(let line=start;line<=finish;line++){
  const row=rows[line-1],raw=row.text;
  if(raw.length>550)truncated=true;
  const text=raw.length>550?snippet(raw,0,0)+' [line clipped]':raw;
  const next=Buffer.byteLength(text);
  if(bytes+next>INSPECT_BYTES){truncated=true;lines.push({line,text:'[display clipped]'});continue;}
  bytes+=next;
  lines.push({line,text});
 }
 return {path:name,start,end:finish,totalLines:rows.length,lines,truncated,anchor:formatWorkspaceAnchor(name,start,finish)};
}
