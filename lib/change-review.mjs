import fs from 'node:fs/promises';
import {realpathSync} from 'node:fs';
import path from 'node:path';
import {readBoundedFile} from './file-io.mjs';
import {SECRET} from './context.mjs';
import {gitMarker,gitRunner,inventory} from './dev-commands.mjs';

const SCOPES=['working','staged','both'],VIEWS=['status','stat','diff','anchors','history'];
export const CHANGE_HELP='Use change [status|stat|diff|anchors|history] [working|staged|both] [-- FILE]. Read-only; tracked files only.';
const MAX_STATUS=80,MAX_CONTENT=12,MAX_FILE=96000,MAX_PATCH=18000,MAX_ANCHORS=30;
const zero=/^0+$/,id=/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const regular=/^100(?:644|755)$/;
const controls=/[^\P{C}\n\r\t]/u;
const bareSecret=/(?:\b(?:github_pat_[a-z0-9_]{20,}|npm_[a-z0-9]{20,}|xox[baprs]-[a-z0-9-]{15,}|glpat-[a-z0-9_-]{15,}|AIza[a-z0-9_-]{30,})\b|\bbearer\s+[a-z0-9._~+\/-]{16,}|(?:^|[^\w])["']?[\w.-]*(?:password|secret|api[_-]?key|access[_-]?token|client[_-]?secret)["']?\s*[:=]\s*["'][^"'\n]{8,}["'])/im;
const safePath=s=>typeof s==='string'&&s.length>0&&s.length<=240&&!/[\\:\p{C}]/u.test(s)&&!SECRET.test(s)&&!bareSecret.test(s)&&s.split('/').every(x=>x&&x!=='.'&&x!=='..');
const EOL=/\r\n|\n|\r/;
const argvBase=['--raw','-z','--no-abbrev','--no-renames','--no-ext-diff','--no-textconv','--ignore-submodules=all','--diff-filter=ADMTU'];
const rel=(root,dir)=>path.relative(root,dir).split(path.sep).join('/');
const badPath=()=>Error('Choose a visible project file by its relative path.');
const withheldError=()=>Error('Change content could not be shown safely.');
const allowedError=()=>Error('Git review requires a regular local Git checkout.');

async function safeWorkingPath(root,name){
 let current=root;
 for(const [i,piece] of name.split('/').entries()){
  if(i){
   try{await fs.lstat(path.join(current,'.git'));throw badPath();}
   catch(e){if(e.code!=='ENOENT')throw e;}
  }
  current=path.join(current,piece);
  const s=await fs.lstat(current);if(s.isSymbolicLink())throw badPath();
 }
 if(await fs.realpath(current)!==current||!(await fs.stat(current)).isFile())throw badPath();
 return current;
}
function asText(value){
 const t=typeof value==='string'?value:new TextDecoder('utf-8',{fatal:true}).decode(value);
 if(Buffer.byteLength(t)>MAX_FILE||controls.test(t)||SECRET.test(t)||bareSecret.test(t))throw withheldError();
 return t;
}
async function workingText(root,name){
 const file=await safeWorkingPath(root,name);
 return asText(readBoundedFile(file,MAX_FILE,()=>{if(realpathSync.native(file)!==file)throw badPath();}));
}
function rowsFromGit(raw,prefix,which,visible,only){
 const fields=raw.split('\0');if(fields.pop()!==''||fields.length%2)throw allowedError();
 const found=[],seen=new Set();let withheld=0;
 for(let i=0;i<fields.length;i+=2){
  const record=fields[i].match(/^:(\d{6}) (\d{6}) ([0-9a-f]+) ([0-9a-f]+) ([ADMTU])$/u),name=fields[i+1];
  if(!record||!id.test(record[3])||!id.test(record[4]))throw allowedError();
  if(prefix&&!name.startsWith(prefix+'/'))continue;
  const local=prefix?name.slice(prefix.length+1):name;
  if(only&&only!==local)continue;
  if(!safePath(local)||!visible.has(local)){withheld++;continue;}
  if(seen.has(local))continue;
  seen.add(local);
  const [,beforeMode,afterMode,old,newer,status]=record;
  if((!regular.test(beforeMode)&&beforeMode!=='000000')||(!regular.test(afterMode)&&afterMode!=='000000')){withheld++;continue;}
  found.push({path:local,scope:which,status,old,newer});
 }
 return {found,withheld};
}
function sourceLines(t){
 if(t==='')return [];
 const lines=t.split(EOL);
 if(lines.at(-1)==='')lines.pop();
 return lines;
}
function hunks(a,b){
 let lo=0;
 while(lo<a.length&&lo<b.length&&a[lo]===b[lo])lo++;
 let ai=a.length,bi=b.length;
 while(ai>lo&&bi>lo&&a[ai-1]===b[bi-1]){ai--;bi--;}
 if(lo===ai&&lo===bi)return {hunks:[],coarse:false};
 const cols=bi-lo+1,rows=ai-lo+1;
 const cells=cols*rows;
 if(cells>650000)return {hunks:[{i:lo,j:lo,remove:a.slice(lo,ai),add:b.slice(lo,bi)}],coarse:true};
 const grid=new Uint32Array(cells),out=[];
 for(let i=rows-2;i>=0;i--)for(let j=cols-2;j>=0;j--){
  const k=i*cols+j;grid[k]=a[lo+i]===b[lo+j]?1+grid[k+cols+1]:Math.max(grid[k+cols],grid[k+1]);
 }
 let i=lo,j=lo,active;
 while(i<ai||j<bi){
  if(i<ai&&j<bi&&a[i]===b[j]){
   if(active){out.push(active);active=null;}
   i++;j++;continue;
  }
  active??={i,j,remove:[],add:[]};
  const k=(i-lo)*cols+j-lo;
  if(i<ai&&(j===bi||grid[k+cols]>=grid[k+1]))active.remove.push(a[i++]);
  else active.add.push(b[j++]);
 }
 if(active)out.push(active);
 return {hunks:out,coarse:false};
}
function pin(name,start,end){
 // Do not generate ambiguous prompt tokens. Quoting preserves file spaces.
 if(name.includes('"')||name.includes('#'))return null;
 return '@"'+name+'"#L'+start+(end>start?'-L'+end:'');
}
function makePatch(file,changes,remaining){
 const prefix=(file.scope==='staged'?'[staged] ':'[working] ')+file.path+'\n';
 let text=prefix,truncated=false,size=Buffer.byteLength(text);
 for(const x of changes){
  const format=(at,count)=>String(count?at+1:at)+','+count;
  const lines=['@@ -'+format(x.i,x.remove.length)+' +'+format(x.j,x.add.length)+' @@',
   ...x.remove.map(x=>'-'+x),...x.add.map(x=>'+'+x)];
  for(const line of lines){
   const add=Buffer.byteLength(line)+1;
   if(size+add>remaining){truncated=true;break;}
   text+=line+'\n';size+=add;
  }
  if(truncated)break;
 }
 return {text,truncated};
}
async function blob(git,object){
 if(zero.test(object))return '';
 if(!id.test(object))throw withheldError();
 const size=(await git(['cat-file','-s',object])).trim();
 if(!/^\d{1,9}$/u.test(size)||Number(size)>MAX_FILE)throw withheldError();
 return asText(await git(['cat-file','blob',object]));
}
async function protectMetadata(repo){
 // Git's plumbing will parse packfiles and loose objects. Refuse linked
 // entries up front so malformed repository metadata cannot read outside it.
 let count=0;
 const walk=async(dir,depth)=>{
  if(depth>4)throw allowedError();
  let handle;
  try{handle=await fs.opendir(dir);}catch(e){if(e.code==='ENOENT')return;throw allowedError();}
  try{
   for(let entry;(entry=await handle.read());){
    if(++count>25000||entry.isSymbolicLink()||(!entry.isDirectory()&&!entry.isFile())||entry.name.endsWith('.promisor'))throw allowedError();
    if(entry.isDirectory())await walk(path.join(dir,entry.name),depth+1);
   }
  }finally{await handle.close();}
 };
 for(const sub of ['objects','refs']){
  const base=path.join(repo.marker,sub);
  try{if(await fs.realpath(base)!==base)throw allowedError();}
  catch(e){if(e.code==='ENOENT')continue;throw allowedError();}
  await walk(base,0);
 }
 for(const name of ['info','info/exclude','info/grafts','refs/replace']){
  const file=path.join(repo.marker,name);
  try{
   const stat=await fs.lstat(file);
   if(name==='info/grafts'||name==='refs/replace'||stat.isSymbolicLink()||await fs.realpath(file)!==file)throw allowedError();
   if(name==='info/exclude'&&(!stat.isFile()||stat.size>65536))throw allowedError();
  }catch(e){if(e.code!=='ENOENT')throw allowedError();}
 }
}
export async function reviewChanges({root,scope='working',view='status',file}={}){
 if(!SCOPES.includes(scope)||!VIEWS.includes(view))throw Error(CHANGE_HELP);
 if(file!==undefined&&!safePath(file))throw badPath();
 try{root=await fs.realpath(root);if(!(await fs.stat(root)).isDirectory())throw Error();}catch{throw badPath();}
 const repo=await gitMarker(root);if(!repo)throw allowedError();
 await protectMetadata(repo);
 const {files:inventoryFiles,truncated:scanLimited}=await inventory(root);
 const visible=new Set(inventoryFiles.map(x=>x.rel));
 if(file&&!visible.has(file))throw badPath();
 const gitBase=await gitRunner(repo.dir,repo);
 const git=(args,opts)=>gitBase(['--literal-pathspecs','--no-replace-objects',...args],opts);
 const prefix=rel(repo.dir,root),filter=file?(prefix?prefix+'/'+file:file):prefix||'.';
 const report={scope,view,files:[],anchors:[],patch:null,withheld:0,truncated:scanLimited};
 if(view==='history'){
  // Keep history scoped and never request commit messages, names or email addresses.
  const text=await git(['log','-n','16','--no-decorate','--no-notes','--no-show-signature','--format=%H%x09%cs','HEAD','--',filter],{ok:[0,128]});
  report.commits=text.split('\n').flatMap(line=>{
   const [hash,date]=line.split('\t');
   return id.test(hash)&&/^\d{4}-\d{2}-\d{2}$/u.test(date)?[{hash,date}]:[];
  });
  return report;
 }
 const list=[];
 for(const which of scope==='both'?['staged','working']:[scope]){
  const command=which==='working'?['diff-files']:['diff','--cached'];
  const raw=await git([...command,...argvBase,'--',filter]);
  const {found,withheld}=rowsFromGit(raw,prefix,which,visible,file);
  list.push(...found);report.withheld+=withheld;
 }
 const max=view==='status'?MAX_STATUS:MAX_CONTENT;
 report.truncated||=list.length>max;
 let patch='';
 for(const {old,newer,...f} of list.slice(0,max)){
  report.files.push(f);
  if(view==='status'||f.status==='U')continue;
  try{
   const before=await blob(git,old);
   const after=f.scope==='working'?await workingText(root,f.path):await blob(git,newer);
   const a=sourceLines(before),b=sourceLines(after),diff=hunks(a,b);
   const newlineChanged=before.endsWith('\n')!==after.endsWith('\n');
   f.added=diff.hunks.reduce((n,x)=>n+x.add.length,0);
   f.deleted=diff.hunks.reduce((n,x)=>n+x.remove.length,0);
   if(newlineChanged)f.newlineChanged=true;
   if(diff.coarse)f.coarse=true;
   if(view==='diff'){
    const left=MAX_PATCH-Buffer.byteLength(patch);
    if(left<=400){report.truncated=true;continue;}
    const p=makePatch(f,diff.hunks,left);
    patch+=p.text;report.truncated||=p.truncated;
   }
   if(view==='anchors'){
    // A pin resolves against the working file; don't cite index-only revisions.
    if(f.scope==='staged'&&await workingText(root,f.path)!==after){f.indexOnly=true;continue;}
    for(const x of diff.hunks){
     if(!x.add.length)continue;
     const start=x.j+1,end=x.j+x.add.length,token=pin(f.path,start,end);
     if(!token)continue;
     if(report.anchors.length>=MAX_ANCHORS){report.truncated=true;break;}
     if(!report.anchors.some(a=>a.pin===token))report.anchors.push({path:f.path,start,end,pin:token,scope:f.scope});
    }
   }
  }catch{f.content='withheld';report.withheld++;}
 }
 if(view==='diff')report.patch=patch;
 return report;
}
export async function runChangeReview(args=[],{root}={}){
 if(!Array.isArray(args))throw Error(CHANGE_HELP);
 if(args.length===1&&['--help','-h','help'].includes(args[0]))return CHANGE_HELP;
 const end=args.indexOf('--'),opts=end<0?args:args.slice(0,end),tail=end<0?[]:args.slice(end+1);
 if(opts.length>2||tail.length>1||(end>=0&&!tail.length))throw Error(CHANGE_HELP);
 const [view='status',scope='both']=opts,report=await reviewChanges({root,view,scope,file:tail[0]});
 if(view==='history')return ['Scoped commits (date and identifier only):',...report.commits.map(x=>x.date+' '+x.hash.slice(0,12)),...(!report.commits.length?['No matching commits.']:[])].join('\n');
 const lines=['Tracked changes ('+scope+'):'];
 for(const f of report.files)lines.push(f.scope.padEnd(7)+' '+f.status+'  '+f.path+(f.added!==undefined?'  +'+f.added+' -'+f.deleted:'')+
  (f.newlineChanged?' [final newline changed]':'')+(f.coarse?' [coarse range]':'')+(f.indexOnly?' [index differs from working file]':'')+(f.content?' [content withheld]':''));
 if(!report.files.length)lines.push('No visible tracked changes.');
 if(report.patch)lines.push('',report.patch.trimEnd());
 if(view==='anchors'&&report.anchors.length)lines.push('Working-copy anchors (copy into a draft; nothing sent):',...report.anchors.map(x=>x.pin));
 if(report.withheld)lines.push(report.withheld+' item(s) withheld by local visibility or content policy.');
 if(report.truncated)lines.push('Stopped at the local review limit.');
 return lines.join('\n');
}
