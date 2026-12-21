import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {readBoundedFile} from './file-io.mjs';
import {defaults} from './config.mjs';
import {SECRET} from './context.mjs';

const commands = [
 ['tree','List visible project files'],
 ['inventory','Summarize files, directories and size'],
 ['languages','Count project files by extension'],
 ['largest','Show the largest visible files'],
 ['recent','Show the most recently modified visible files'],
 ['manifests','Find build and dependency manifests'],
 ['lockfiles','Find dependency lockfiles'],
 ['tests','Find test and specification files'],
 ['docs','Find project documentation'],
 ['ignore','Check whether a relative file is visible'],
 ['git-info','Show branch, HEAD and repository position'],
 ['branches','List local Git branches and their tips'],
 ['tags','List Git tags and their object identifiers'],
 ['commits','Show recent commit identifiers and dates'],
 ['stashes','Show stash identifiers and dates'],
 ['staged','Count staged changes by category'],
 ['budget','Show effective context and output limits'],
 ['runtime','Show Node and terminal runtime details'],
];
export const DEV_COMMANDS = Object.freeze(commands.map(([name, description])=>Object.freeze({command:'/dev '+name,description})));

const ENTRY_MAX=1800, DEPTH_MAX=20, LIST_MAX=50, GIT_MAX=384*1024;
const unseen = new Set('.git .hg .svn node_modules vendor dist build .venv venv __pycache__ .cache .idea .ssh .aws .gnupg .kube .npmrc .pypirc .netrc .git-credentials .scopeignore id_rsa id_ed25519 credentials credentials.json secrets.json secrets.toml auth.json'.split(' '));
const block = x => unseen.has(x.toLowerCase()) ||
 /^(?:\.env|secrets?[._-]|credentials?[._-])/i.test(x) ||
 /\.(?:pem|key|pfx|p12|kdbx|jks)$/i.test(x) ||
 /\p{C}|[:\\]/u.test(x) || SECRET.test(x);
const within=(root,v)=>{const r=path.relative(root,v);return r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r);};
const collate=(a,b)=>a.localeCompare(b,'en');
const textSafe=s=>s && s.length<=240 && !/\p{C}/u.test(s) && !SECRET.test(s);
const missing=e=>e?.code==='ENOENT'||e?.code==='ENOTDIR';

function glob(pattern,value){
 let i=0,j=0,star=-1,from=0;
 while(i<value.length){
  if(j<pattern.length&&pattern[j]!=='*'&&(pattern[j]==='?'||pattern[j]===value[i])){i++;j++;}
  else if(pattern[j]==='*'){star=j++;from=i;}
  else if(star>=0){j=star+1;i=++from;}
  else return false;
 }
 while(pattern[j]==='*')j++;
 return j===pattern.length;
}

async function ignoreRules(root, prefix=''){
 const location=path.join(root,'.scopeignore');
 let stat;
 try{stat=await fs.lstat(location);}catch(e){if(missing(e))return [];throw e;}
 if(!stat.isFile()||await fs.realpath(location)!==location)throw Error('Project exclusions could not be verified.');
 try{
  const raw=readBoundedFile(location,32768);
  const items=new TextDecoder('utf-8',{fatal:true}).decode(raw).split(/\r?\n/).map(x=>x.trim().replaceAll('\\','/')).filter(x=>x&&!x.startsWith('#')).map(x=>x.replace(/\/$/,''));
  if(items.length>256||items.some(x=>!x||x.length>240||/\p{C}/u.test(x)))throw Error();
  return items.map(x=>[prefix,x]);
 }catch{throw Error('Project exclusions could not be verified.');}
}
function excluded(name,rules){
 return rules.some(([prefix,p])=>{
  const scoped=prefix+name;
  return scoped===p||scoped.startsWith(p+'/')||glob(p,scoped)||glob(p,name.split('/').at(-1));
 });
}

export async function gitMarker(root){
 for(let dir=root;;dir=path.dirname(dir)){
  try{
   const marker=path.join(dir,'.git'), s=await fs.lstat(marker);
   if(!s.isDirectory()||s.isSymbolicLink()||await fs.realpath(marker)!==marker)throw Error('This command requires a regular Git checkout; linked metadata is not opened.');
   // Some sandboxes create empty .git sentinels. An empty marker is not a repository.
   for(const name of ['HEAD','objects','config']){
    try{await fs.lstat(path.join(marker,name));return {dir,marker};}
    catch(e){if(!missing(e))throw e;}
   }
  }catch(e){if(!missing(e))throw e;}
  if(path.dirname(dir)===dir)return null;
 }
}

async function executable(root){
 const envPath=process.env.PATH??process.env.Path??'';
 for(const item of envPath.split(path.delimiter)){
  if(!path.isAbsolute(item))continue;
  const candidate=path.join(item,process.platform==='win32'?'git.exe':'git');
  if(within(root,candidate))continue;
  try{
   const real=await fs.realpath(candidate);
   if(within(root,real)||!(await fs.stat(real)).isFile())continue;
   await fs.access(real,constants.X_OK);
   return real;
  }catch{}
 }
 throw Error('A Git executable outside the project is required.');
}

export async function gitRunner(root, repo, inputAllowed=true){
 if(!repo)throw Error('This command requires a Git checkout.');
 const {dir,marker}=repo;
 // Do not open alternates or parse local include directives that point outside of the checkout.
 for(const rel of ['objects','objects/info','objects/info/alternates','objects/info/http-alternates','commondir','config','config.worktree','HEAD','index','refs','logs','packed-refs','shallow']){
  const file=path.join(marker,rel);
  try{
   const info=await fs.lstat(file);
   if(info.isSymbolicLink()||await fs.realpath(file)!==file||['objects/info/alternates','objects/info/http-alternates','commondir'].includes(rel))throw Error();
   if(['config','config.worktree'].includes(rel)&&/(?:\[\s*include|\[\s*extensions\s*\][\s\S]*?partialclone)/i.test(readBoundedFile(file,65536).toString('utf8')))throw Error();
  }catch(e){if(!missing(e))throw Error('Git metadata could not be verified safely.');}
 }
 const git=await executable(dir);
 const gitEnv=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^GIT_/i.test(k)));
 Object.assign(gitEnv,{
  GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',
  GIT_TERMINAL_PROMPT:'0',GIT_OPTIONAL_LOCKS:'0',GIT_NO_LAZY_FETCH:'1',
  GIT_ALLOW_PROTOCOL:'',LC_ALL:'C',
 });
 return (args,{provided='',ok=[0]}={})=>new Promise((resolve,reject)=>{
  if((!inputAllowed&&provided)||Buffer.byteLength(provided)>GIT_MAX){reject(Error('Git input limit exceeded.'));return;}
  const child=spawn(git,['--no-pager','-c','core.fsmonitor=false','-c','core.untrackedCache=false','-c','core.quotePath=true','-c','core.attributesFile='+gitEnv.GIT_CONFIG_GLOBAL,'--git-dir='+marker,'--work-tree='+dir,...args],
   {cwd:root,env:gitEnv,stdio:['pipe','pipe','ignore'],windowsHide:true});
  const chunks=[];let size=0,abort=false;
  const fail=()=>{abort=true;child.kill();};
  const timer=setTimeout(fail,4000);
  child.stdout.on('data',v=>{size+=v.length;if(size>GIT_MAX)fail();else chunks.push(v);});
  child.stdin.on('error',()=>{});
  child.on('error',()=>{clearTimeout(timer);reject(Error('Git could not be started.'));});
  child.on('close',code=>{
   clearTimeout(timer);
   if(abort||!ok.includes(code)){reject(Error('Git could not complete the bounded local check.'));return;}
   try{resolve(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}catch{reject(Error('Git output is not valid UTF-8.'));}
  });
  child.stdin.end(provided);
 });
}

export async function inventory(root){
 const repo=await gitMarker(root);
 const rules=await ignoreRules(root);
 if(repo && repo.dir!==root)rules.push(...await ignoreRules(repo.dir,path.relative(repo.dir,root).replaceAll(path.sep,'/')+'/'));
 let traversed=0,truncated=false;const candidates=[];
 async function dive(dir,relative,depth){
  if(depth>DEPTH_MAX){truncated=true;return;}
  const children=[];
  let handle;
  try{handle=await fs.opendir(dir);}catch{truncated=true;return;}
  try{
   while(traversed<ENTRY_MAX){const entry=await handle.read();if(!entry)break;traversed++;children.push(entry);}
  }finally{await handle.close();}
  if(traversed>=ENTRY_MAX)truncated=true;
  if(relative&&children.some(x=>x.name==='.git'))return; // do not scan nested independent repositories
  for(const entry of children.sort((a,b)=>collate(a.name,b.name))){
   const rel=relative?relative+'/'+entry.name:entry.name;
   if(!textSafe(rel)||block(entry.name)||excluded(rel,rules)||entry.isSymbolicLink())continue;
   const fn=path.join(dir,entry.name);
   let st;
   try{st=await fs.lstat(fn);if(await fs.realpath(fn)!==fn||!within(root,fn))continue;}catch{continue;}
   if(st.isDirectory()){
    if(entry.name.startsWith('.')&&!['.github','.gitlab'].includes(entry.name))continue;
    if(traversed<ENTRY_MAX)await dive(fn,rel,depth+1);else truncated=true;
   }
   else if(st.isFile())candidates.push({rel,size:st.size,mtime:st.mtimeMs});
  }
 }
 await dive(root,'',0);
 // If actual Git exclusions exist, evaluate them in a single fixed read-only process.
 if(repo&&candidates.length){
  const git=await gitRunner(root,repo);
  const ignored=new Set((await git(['check-ignore','--no-index','-z','--stdin'],{provided:candidates.map(x=>x.rel+'\0').join(''),ok:[0,1]})).split('\0'));
  return {files:candidates.filter(x=>!ignored.has(x.rel)),truncated};
 }
 return {files:candidates,truncated};
}

const manifest=/^(?:package\.json|pyproject\.toml|requirements[^/]*\.txt|setup\.(?:py|cfg)|Cargo\.toml|go\.mod|pom\.xml|Gemfile|composer\.json|CMakeLists\.txt|GNUmakefile|Makefile|Dockerfile|(?:build|settings)\.gradle(?:\.kts)?|Package\.swift|mix\.exs|pubspec\.yaml|.*\.csproj)$/i;
const lockfile=/^(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Pipfile\.lock|poetry\.lock|uv\.lock|Cargo\.lock|go\.sum|Gemfile\.lock|composer\.lock|packages\.lock\.json|pubspec\.lock|gradle\.lockfile)$/i;
const group={
 manifests:x=>manifest.test(x.split('/').at(-1)),
 lockfiles:x=>lockfile.test(x.split('/').at(-1)),
 tests:x=>/(?:^|\/)(?:test|tests|spec|specs|__tests__)(?:\/|$)|(?:\.test|\.spec|_test)\.[^/]+$|(?:^|\/)test_[^/]+$/i.test(x),
 docs:x=>/(?:^|\/)(?:docs?|documentation)\/|\.(?:md|rst|adoc|org)$/i.test(x),
};
const empty = 'No matching visible project files.';
function listing(rows,truncated){
 const out=rows.slice(0,LIST_MAX);
 if(!out.length)out.push(empty);
 if(rows.length>LIST_MAX)out.push('… '+(rows.length-LIST_MAX)+' more matches.');
 if(truncated)out.push('Project scan stopped at its local safety limit.');
 return out.join('\n');
}
const size=n=> n<1024?n+' B':n<1024*1024?(n/1024).toFixed(1)+' KiB':(n/(1024*1024)).toFixed(1)+' MiB';
const number=(p,k)=>{const v=p?.get?.(k);return Number.isSafeInteger(v)&&v>=0?v:defaults[k];};

export async function runDevCommand(argument='',{root,profile}={}){
 if(typeof argument!=='string'||argument.length>512||/\p{C}/u.test(argument))throw Error('Invalid developer command.');
 const [, key='', rest='']=argument.trim().match(/^(\S+)(?: +(.*))?$/)??[];
 if(!key)return DEV_COMMANDS.map(({command,description})=>command.padEnd(19)+description).join('\n');
 if(!commands.some(([name])=>name===key))throw Error('Unknown developer command. Use /dev.');
 if(key!=='ignore'&&rest)throw Error('This developer command takes no arguments.');
 if(key==='runtime')return ['Node.js '+process.versions.node,'Platform: '+process.platform+' '+process.arch,'Terminal: '+(process.stdout.isTTY?'interactive':'non-interactive'), 'Terminal size: '+(process.stdout.columns??'unknown')+' × '+(process.stdout.rows??'unknown')].join('\n');
 if(key==='budget')return ['Context: '+number(profile,'context_bytes')+' bytes','Fragment cap: '+number(profile,'max_files'),'Match radius: '+number(profile,'radius')+' lines','Output: '+number(profile,'max_output')+' tokens','Request limit: '+number(profile,'max_calls'),'Automatic context: '+((profile?.get?.('auto_context')??defaults.auto_context)?'on':'off')].join('\n');
 try{root=await fs.realpath(root);if(!(await fs.stat(root)).isDirectory())throw Error();}catch{throw Error('Choose an accessible project folder first.');}
 if(['git-info','branches','tags','commits','stashes','staged'].includes(key)){
  const repo=await gitMarker(root);
  if(repo&&repo.dir!==root)throw Error('Open the Git root for repository-wide commands; this folder is kept separate.');
  const git=await gitRunner(root,repo,false);
  const idRe=/^[0-9a-f]{7,64}$/i;
  if(key==='git-info'){
   const [branch,head]=await Promise.all([git(['symbolic-ref','--short','-q','HEAD'],{ok:[0,1]}),git(['rev-parse','--short=12','--verify','HEAD'],{ok:[0,128]})]);
   return ['Branch: '+(textSafe(branch.trim())?branch.trim():'(detached or withheld)'), 'HEAD: '+(idRe.test(head.trim())?head.trim():'(no commits yet)'), 'View: Git project root'].join('\n');
  }
  if(key==='branches'||key==='tags'){
   const rows=(await git(['for-each-ref','--count=31','--sort=refname','--format=%(objectname:short=12)%09%(refname:short)',key==='branches'?'refs/heads':'refs/tags'])).split('\n').map(l=>l.split('\t')).filter(([id,name])=>idRe.test(id)&&textSafe(name)).map(([id,name])=>id+'  '+name);
   return [...rows.slice(0,30),...(rows.length>30?['… more refs exist.']:[])].join('\n')||'No matching refs.';
  }
  if(key==='commits'||key==='stashes'){
   const args=key==='commits'?['log','--max-count=20','--no-decorate','--no-notes','--format=%h%x09%cs']:['reflog','show','--max-count=20','--no-decorate','--no-notes','--format=%h%x09%cs','refs/stash'];
   const rows=(await git(args,{ok:[0,128]})).split('\n').map(l=>l.split('\t')).filter(([id,date])=>idRe.test(id)&&/^\d{4}-\d{2}-\d{2}$/.test(date)).map(([id,date])=>id+'  '+date);
   return rows.join('\n')||(key==='commits'?'No available commits.':'No stashes.');
  }
  const visible=new Set((await inventory(root)).files.map(x=>x.rel));
  const raw=(await git(['diff','--cached','--name-status','--no-renames','--no-ext-diff','--no-textconv','--ignore-submodules=all','-z','--','.'])).split('\0');
  // No deleted names are recovered from Git history; show only visible current files.
  const counts={A:0,M:0,T:0,U:0};
  for(let i=0;i<raw.length-1;i+=2){if(Object.hasOwn(counts,raw[i])&&visible.has(raw[i+1]))counts[raw[i]]++;}
  return 'Visible staged files (current paths only):\nAdded: '+counts.A+'\nModified: '+counts.M+'\nType changed: '+counts.T+'\nUnmerged: '+counts.U;
 }
 if(key==='ignore'&&(!rest||path.isAbsolute(rest)||rest.includes('\\')||rest.split('/').some(x=>!x||x==='.'||x==='..'||/[:]/.test(x))))throw Error('Usage: /dev ignore relative/path');
 const {files,truncated}=await inventory(root);
 if(key==='ignore')return files.some(x=>x.rel===rest)?'File is visible to developer commands.':'File is not visible: it may be absent, excluded, linked or outside the scan limit.';
 if(key==='inventory'){
  const dirs=new Set();
  for(const {rel} of files){let parent=rel;while(parent.includes('/')){parent=parent.slice(0,parent.lastIndexOf('/'));dirs.add(parent);}}
  return ['Visible files: '+files.length,'Visible folders with files: '+dirs.size,'Total file size: '+size(files.reduce((a,x)=>a+x.size,0)),...(truncated?['Project scan stopped at its local safety limit.']:[])].join('\n');
 }
 if(key==='languages'){
  const exts=new Map();
  for(const {rel} of files){const ext=path.extname(rel).toLowerCase()||'(none)';exts.set(ext,(exts.get(ext)??0)+1);}
  return listing([...exts].sort((a,b)=>b[1]-a[1]||collate(a[0],b[0])).map(([ext,n])=>n+'  '+ext),truncated);
 }
 if(key==='largest')return listing(files.sort((a,b)=>b.size-a.size||collate(a.rel,b.rel)).map(x=>size(x.size).padStart(10)+'  '+x.rel),truncated);
 if(key==='recent')return listing(files.sort((a,b)=>b.mtime-a.mtime||collate(a.rel,b.rel)).map(x=>new Date(x.mtime).toISOString().slice(0,10)+'  '+x.rel),truncated);
 return listing(files.filter(x=>!Object.hasOwn(group,key)||group[key](x.rel)).map(x=>x.rel).sort(collate),truncated);
}
