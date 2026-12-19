import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
const skip=new Set('.git .hg .svn node_modules vendor dist build .venv venv __pycache__ .cache .idea .ssh .aws .gnupg .kube'.split(' '));
const block=new Set('.npmrc .pypirc .netrc .git-credentials .scopeignore id_rsa id_ed25519 credentials credentials.json secrets.json secrets.toml auth.json'.split(' '));
const ext=new Set('.py .js .jsx .ts .tsx .mjs .cjs .json .yaml .yml .toml .md .txt .rs .go .java .kt .c .cpp .h .hpp .cs .sh .ps1 .rb .php .lua .luau .css .html .sql .xml .vue .svelte .swift .zig'.split(' '));
export const SECRET=/-----BEGIN[^\r\n]{0,40}PRIVATE KEY-----|\b(?:sk-(?:proj-)?[a-z0-9_-]{16,}|gh[pousr]_[a-z0-9]{15,}|AKIA[A-Z0-9]{16})\b|^\s*(?:export\s+)?[\w.-]*(?:secret|password|api[_-]?key|access[_-]?token)\s*[:=]\s*["']?[^\s"'$<{][^\s"']{7,}/im;
const stop=new Set('the and for with this that from would could для как где который что это'.split(' '));
function git(cwd,...args){const p=spawnSync('git',['-c','core.fsmonitor=false','-C',cwd,...args],{encoding:'utf8',timeout:3000,maxBuffer:1600000,windowsHide:true,stdio:['ignore','pipe','ignore']});return p.status===0?p.stdout:null;}
export function rootFrom(p){const r=git(p,'rev-parse','--show-toplevel');return fs.realpathSync(r?.trim()||p);}
function forbidden(x){x=x.toLowerCase();return skip.has(x)||block.has(x)||/^(?:\.env|secret\.|credentials\.)/.test(x)||/\.(?:pem|key|pfx|p12|kdbx|jks)$/.test(x);}
function bounded(p,n){const fd=fs.openSync(p,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));try{const b=Buffer.alloc(n+1);let length=0;while(length<b.length){const got=fs.readSync(fd,b,length,b.length-length,null);if(!got)break;length+=got;}if(length>n)throw Error('file exceeds read limit');return b.subarray(0,length);}finally{fs.closeSync(fd);}}
function glob(g){let s='^';for(const c of g){s+=c==='*'?'.*':c==='?'?'.':(/[\\^$.[\]{}()+|]/.test(c)?'\\'+c:c);}return new RegExp(s+'$');}
function ignore(root){const p=path.join(root,'.scopeignore');try{return bounded(p,32768).toString('utf8').split(/\r?\n/).map(x=>x.trim().replaceAll('\\','/')).filter(x=>x&&!x.startsWith('#')).map(x=>[x.replace(/\/$/,''),glob(x)]);}catch{return [];}}
function safe(root,name,patterns){
 const n=name.replaceAll('\\','/'),parts=n.split('/').filter(p=>p&&p!=='.');
 if(!parts.length||n.startsWith('/')||parts.some(x=>x==='..'||x.includes(':')))throw Error('outside workspace');
 if(parts.some(forbidden))throw Error('blocked by privacy filter');
 const rel=parts.join('/');
 if(patterns.some(([p,m])=>rel===p||rel.startsWith(p+'/')||m.test(rel)||m.test(parts.at(-1))))throw Error('blocked by .scopeignore');
 let cur=root;
 for(const part of parts){cur=path.join(cur,part);if(fs.lstatSync(cur).isSymbolicLink())throw Error('links are excluded');}
 const resolved=fs.realpathSync(cur),inside=path.relative(root,resolved);
 if(!inside||inside==='..'||inside.startsWith('..'+path.sep)||path.isAbsolute(inside)||!fs.statSync(resolved).isFile())throw Error('not a workspace file');
 return [resolved,rel];
}
function read(p,limit=160000){const raw=bounded(p,limit);if(raw.includes(0))throw Error('binary file');let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(raw);}catch{throw Error('cannot read UTF-8 text');}if(SECRET.test(text))throw Error('possible credential in file');return [text?text.replace(/\r?\n$/,'').split(/\r?\n|\r/):[],raw.length];}
function* files(root,stage){if(stage!==null){yield* [...new Set(stage.split('\0').filter(Boolean))].slice(0,2500);return;}let count=0;function* walk(dir,level){if(level>35)return;let es;try{es=fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name));}catch{return;}for(const e of es){if(++count>2500)return;const p=path.join(dir,e.name);if(e.isDirectory()&&!forbidden(e.name)&&!e.name.startsWith('.'))yield* walk(p,level+1);else if(e.isFile()&&!forbidden(e.name))yield path.relative(root,p).replaceAll(path.sep,'/');}}yield* walk(root,0);}
function piece(path,start,end,text){return {path,start,end,text,block:'\n--- '+path+':'+start+'-'+end+' ---\n'+text+'\n'};}
export function collect(root,prompt,cap,maxFiles=8,radius=4,auto=true){
 root=fs.realpathSync(root);
 const stage=git(root,'ls-files','-z','--cached','--others','--exclude-standard');
 const known=stage===null?null:new Set(stage.split('\0'));
 const patterns=ignore(root),pieces=[],notices=[],seen=new Set();let used=0;
 function add(p){const k=p.path+':'+p.start+'-'+p.end;if(seen.has(k))return;seen.add(k);const size=Buffer.byteLength(p.block);if(size+used>cap)notices.push('Skipped '+p.path+': context limit');else if(pieces.length>=maxFiles)notices.push('Skipped '+p.path+': fragment limit');else{pieces.push(p);used+=size;}}
 const explicit=[];
 for(const m of prompt.matchAll(/(?<![\w\x60])@(?:"([^"\r\n]+)"|([^\s<>()\[\]{}\x60]+))/gu)){
  let n=(m[1]||m[2]).replace(/[.,;]+$/,'');if(m[1]){const r=prompt.slice(m.index+m[0].length).match(/^#L\d+(?:-L?\d+)?/i);if(r)n+=r[0];}if(!/[/.\\]|#L/.test(n))continue;explicit.push(n);if(explicit.length>=64)break;
 }
 for(const n of explicit){const match=n.match(/^(.*?)#L(\d+)(?:-L?(\d+))?$/i),name=match?.[1]||n;
  try {const [p,rel]=safe(root,name,patterns);if(known&&!known.has(rel))throw Error('ignored or not indexed by Git');const [lines]=read(p);const a=match?Number(match[2]):1,b=match?Number(match[3]||match[2]):lines.length;if(a<1||b<a||b>lines.length)throw Error('invalid line range');add(piece(rel,a,b,lines.slice(a-1,b).join('\n')));}
  catch(e){notices.push('Skipped '+name+': '+(e.code?'cannot read workspace file':e.message));}
 }
 if(!explicit.length&&auto){
  const words=[...new Set((prompt.toLowerCase().match(/[\p{L}\p{N}_-]{3,}/gu)||[]).slice(0,120).filter(x=>!stop.has(x)))].slice(0,24);
  if(words.length){const nameScore=n=>words.filter(x=>n.toLowerCase().includes(x)).length;const names=[...files(root,stage)].filter(n=>ext.has(path.extname(n).toLowerCase())).sort((a,b)=>nameScore(b)-nameScore(a));let scanned=0;const matches=[];
  for(const name of names.slice(0,160)){if(scanned>=2400000)break;try{const [p,rel]=safe(root,name,patterns),[lines,size]=read(p,Math.min(160000,2400000-scanned));scanned+=size;let best=0,idx=0;for(let i=0;i<lines.length;i++){if(lines[i].length>2048)continue;const q=nameScore(lines[i]);if(q>best){best=q;idx=i;}}const named=nameScore(name);if((best||named)&&lines.length){const a=Math.max(0,idx-radius),b=Math.min(lines.length,idx+radius+1);matches.push([3*named+best,piece(rel,a+1,b,lines.slice(a,b).join('\n'))]);}}catch{}}
  matches.sort((a,b)=>b[0]-a[0]||a[1].path.localeCompare(b[1].path)).slice(0,maxFiles).forEach(([,p])=>add(p));}
 }
 return {pieces,used,notices};
}
