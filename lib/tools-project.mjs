import fs from 'node:fs/promises';
import path from 'node:path';
import {SECRET} from './context.mjs';
import {runDevCommand} from './dev-commands.mjs';

const MAX_TEXT=25600, MAX_PATHS=160, MAX_PATH=420, GROUPS=['dependencies','devDependencies','peerDependencies','optionalDependencies'];
const posix=path.posix;
const control=/\p{C}/u;
const sensitive=/^(?:\.env|\.git$|\.ssh$|\.aws$|\.gnupg$|\.kube$|\.npmrc$|\.pypirc$|\.netrc$|\.git-credentials$|credentials(?:[._-]|$)|secrets?(?:[._-]|$)|id_(?:rsa|ed25519)|auth\.json$)|\.(?:pem|key|pfx|p12|kdbx|jks)$/i;
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const text=(x,max=MAX_PATH)=>typeof x==='string'&&x.length>0&&x.length<=max&&!control.test(x)&&!SECRET.test(x);
function namesafe(value){return text(value)&&!sensitive.test(value);}
function rel(name,{dots=true}={}){
 if(!text(name)||/^(?:[/\\]|[a-z]:)/i.test(name)||name.includes(':'))throw Error('Use a bounded relative project path.');
 const parts=[];
 for(const component of name.replaceAll('\\','/').split('/')){
  if(!component||component==='.')continue;
  if(component==='..'){
   if(!dots||!parts.length)throw Error('Path would leave the selected project.');
   parts.pop();
  }else{
   if(!namesafe(component))throw Error('Path is blocked by the local privacy filter.');
   parts.push(component);
  }
 }
 return parts.join('/')||'.';
}
function inputText(s=''){
 if(typeof s!=='string'||s.length>MAX_TEXT)throw Error('Input exceeds the local tool limit.');
 return s;
}
function json(s){
 try{return JSON.parse(inputText(s));}catch{throw Error('Provide valid bounded JSON input.');}
}
function paths(values,{allowRoot=false}={}){
 if(!Array.isArray(values)||values.length>MAX_PATHS)throw Error('Provide at most '+MAX_PATHS+' project paths.');
 return values.map(x=>{const p=rel(x);if(!allowRoot&&p==='.')throw Error('Expected a file path, not the project root.');return p;});
}
function lines(input){return paths(inputText(input).split(/\r?\n/).filter(Boolean));}
function pairs(input){
 const x=json(input);
 if(!object(x))throw Error('Provide a JSON object with before and after arrays.');
 return [paths(x.before),paths(x.after)];
}
function arity(args,min,max=min){
 if(!Array.isArray(args)||args.length<min||args.length>max||args.some(a=>!text(a)))throw Error('Provide the required bounded arguments; see tool usage.');
 return args;
}
const unique=arr=>[...new Set(arr)];
const sorted=arr=>unique(arr).sort();
const parts=p=>p==='.'?[]:p.split('/');
const dirname=p=>posix.dirname(p);
const contained=(base,p)=>base==='.'||p===base||p.startsWith(base+'/');
const pathList=(args,input)=>{arity(args,0);return lines(input);};
function grouped(ps,index){
 const groups=new Map();
 for(const p of ps){const group=index(p);groups.set(group,[...(groups.get(group)??[]),p]);}
 return groups;
}
const originalPaths=input=>{
 const raw=inputText(input).split(/\r?\n/).filter(Boolean);
 paths(raw);
 return raw;
};
function segmentMatch(pattern,value){
 let i=0,j=0,m=-1,k=0;
 while(i<value.length){
  if(j<pattern.length&&(pattern[j]==='?'||pattern[j]!=='*'&&pattern[j]===value[i])){j++;i++;}
  else if(pattern[j]==='*'){m=j++;k=i;}
  else if(m>=0){j=m+1;i=++k;}
  else return false;
 }
 return /^\**$/.test(pattern.slice(j));
}
function matcher(pattern){
 if(!text(pattern,160)||pattern.startsWith('/')||pattern.includes('\\'))throw Error('Use a relative glob with *, ? or **.');
 const patterns=pattern.split('/');
 if(patterns.some(p=>!p||p==='..'||p==='.'||p.includes('[')||p.includes(']')||p.includes('**')&&p!=='**'))throw Error('Use ** only as a whole glob component.');
 return value=>{
  const names=parts(value);
  let positions=new Set([0]);
  for(const p of patterns){
   if(p==='**'){const start=Math.min(...positions);positions=new Set(Array.from({length:names.length-start+1},(_,i)=>i+start));continue;}
   positions=new Set([...positions].filter(i=>i<names.length&&segmentMatch(p,names[i])).map(i=>i+1));
   if(!positions.size)return false;
  }
  return positions.has(names.length);
 };
}
function collisions(ps,index){
 return [...grouped(unique(ps),index)].filter(([,xs])=>xs.length>1).map(([key,paths])=>({key,paths:sorted(paths)}));
}
const manifest=input=>{
 const value=json(input);
 if(!object(value))throw Error('Provide one JSON package manifest via standard input.');
 return value;
};
const packName=x=>text(x,214)&&/^(?:@[a-z\d][a-z\d._-]*\/)?[a-z\d][a-z\d._-]*$/i.test(x);
const safeVersion=x=>text(x,90)&&/^v?\d+(?:\.\d+){0,2}(?:[-+][\w.-]+)?$/i.test(x)?x:null;
const dependencies=(m,k)=>object(m[k])?Object.entries(m[k]).filter(([name])=>packName(name)).slice(0,MAX_PATHS):[];
function kind(s){
 if(typeof s!=='string')return 'invalid';
 if(/^workspace:/.test(s))return 'workspace';
 if(/^(?:file|link|portal):/.test(s))return 'local';
 if(/^npm:/.test(s))return 'alias';
 if(/^(?:git(?:\+\w+)?|github|gitlab|bitbucket):/.test(s)||/^git@/.test(s))return 'vcs';
 if(/^https?:/.test(s))return 'url';
 if(/^[~^<>*=\d.vxX| -]+$/.test(s)&&/[\dxX*]/.test(s))return 'version-range';
 if(/^[a-z][a-z\d._-]{0,40}$/i.test(s))return 'tag';
 return 'other';
}
function testPath(p){
 const segments=parts(p),base=segments.pop()??'';
 return segments.some(x=>/^(?:__tests__|tests?|specs?)$/i.test(x))||/(?:\.test|\.spec|_test)\.[^.]+$|^test_/i.test(base);
}
const stem=p=>posix.basename(p,posix.extname(p));
function testKey(p){
 return stem(p).replace(/^test_/i,'').replace(/(?:\.test|\.spec|_test)$/i,'').toLowerCase();
}
function testCandidates(p){
 const dir=dirname(p), ext=posix.extname(p);
 if(!ext)throw Error('A source path with a file extension is required.');
 const n=stem(p);
 const local=s=>dir==='.'?s:dir+'/'+s;
 if(ext==='.py')return sorted([local('test_'+n+'.py'),'tests/test_'+n+'.py']);
 if(ext==='.go')return [local(n+'_test.go')];
 if(ext==='.rs')return sorted(['tests/'+n+'.rs',local(n+'_test.rs')]);
 return sorted([local(n+'.test'+ext),local(n+'.spec'+ext),local('__tests__/'+n+'.test'+ext),'tests/'+n+'.test'+ext]);
}
async function fileStats(root,raw){
 const name=rel(raw,{dots:false});
 if(name==='.')throw Error('An existing visible project file is required.');
 let home;
 try{home=await fs.realpath(root);}catch{throw Error('Choose an accessible project folder first.');}
 if(await runDevCommand('ignore '+name,{root:home})!=='File is visible to developer commands.')throw Error('File is absent, excluded, linked or outside the local scan limit.');
 const absolute=path.resolve(home,...parts(name));
 const actual=await fs.realpath(absolute);
 if(actual!==absolute)throw Error('File links are excluded.');
 const entry=await fs.lstat(absolute);
 if(!entry.isFile()||entry.isSymbolicLink()||await fs.realpath(absolute)!==absolute)throw Error('File metadata could not be verified.');
 return {name,entry};
}
function portableReasons(p){
 const issues=new Set();
 for(const component of parts(p)){
  if(/[<>"|?*]/.test(component))issues.add('Unsupported Windows character');
  if(/[. ]$/.test(component))issues.add('Trailing space or period');
  if(/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(component))issues.add('Reserved Windows name');
  if(Buffer.byteLength(component)>255)issues.add('Component exceeds 255 UTF-8 bytes');
 }
 return [...issues];
}

const item=(id,summary,usage,run)=>Object.freeze({id,summary,usage,run});
const one=(fn)=>(args)=>fn(rel(arity(args,1)[0]));
const list=(fn)=>(args,{input}={})=>fn(pathList(args,input));
const fromManifest=(fn)=>(args,{input}={})=>{arity(args,0);return fn(manifest(input));};
export const PROJECT_TOOLS=Object.freeze([
 item('path-normalize','Normalize project path separators and dot components','PATH',one(p=>p)),
 item('path-join','Join safely scoped path components','PATH COMPONENT [COMPONENT ...]',args=>{const values=arity(args,2,18);if(values.some(x=>/^(?:[/\\]|[a-z]:)/i.test(x)))throw Error('Use relative components.');return rel(values.join('/'));}),
 item('path-relative','Express one path relative to another directory','DIRECTORY TARGET',args=>{const [a,b]=paths(arity(args,2),{allowRoot:true});return posix.relative(a,b)||'.';}),
 item('path-within','Check lexical containment within a directory','DIRECTORY TARGET',args=>{const [a,b]=paths(arity(args,2),{allowRoot:true});return {directory:a,target:b,contained:contained(a,b)};}),
 item('path-common-base','Find the common containing directory of a file list','(newline paths on stdin)',list(xs=>{if(!xs.length)return '.';const pp=xs.map(p=>parts(dirname(p)));return pp[0].filter((_,i)=>pp.every(v=>v.slice(0,i+1).join('/')===pp[0].slice(0,i+1).join('/'))).join('/')||'.';})),
 item('path-components','Show the directory, filename, stem and extension of a path','PATH',one(p=>({directory:dirname(p),filename:posix.basename(p),stem:stem(p),extension:posix.extname(p)}))),
 item('path-ancestors','List ancestors from the project root to a path’s parent','PATH',one(p=>['.',...parts(dirname(p)).map((_,i,a)=>a.slice(0,i+1).join('/'))])),
 item('path-change-extension','Calculate a replacement extension without renaming any file','PATH EXT',args=>{const [raw,ext]=arity(args,2);if(!/^\.[a-z\d][a-z\d.-]{0,24}$/i.test(ext))throw Error('Provide an extension such as .ts.');const p=rel(raw);if(p==='.')throw Error('A file path is required.');return rel(p.slice(0,p.length-posix.extname(p).length)+ext);}),
 item('path-suffixes','List compound suffixes such as .d.ts and .ts','PATH',one(p=>{const b=posix.basename(p);return [...b.matchAll(/\./g)].filter(m=>m.index>0&&m.index<b.length-1).map(m=>b.slice(m.index));})),
 item('path-portability','Flag relative paths that are not portable across operating systems','(newline paths on stdin)',list(xs=>unique(xs).map(p=>({path:p,issues:portableReasons(p)})).filter(x=>x.issues.length))),
 item('path-length-audit','Flag paths exceeding a chosen byte or character budget','LIMIT (newline paths on stdin)',(args,{input}={})=>{const [n]=arity(args,1);if(!/^\d{1,3}$/.test(n)||Number(n)<1)throw Error('Limit must be 1–999.');return unique(lines(input)).map(p=>({path:p,utf8Bytes:Buffer.byteLength(p),utf16Units:p.length})).filter(x=>Math.max(x.utf8Bytes,x.utf16Units)>Number(n));}),
 item('path-filter','Select paths that match a bounded segment glob','GLOB (newline paths on stdin)',(args,{input}={})=>lines(input).filter(matcher(arity(args,1)[0]))),
 item('path-exclude','Remove paths that match a glob from a candidate list','GLOB (newline paths on stdin)',(args,{input}={})=>{const match=matcher(arity(args,1)[0]);return lines(input).filter(p=>!match(p));}),
 item('path-relocation-plan','Preview relocating a folder prefix and detect target clashes','FROM TO (newline paths on stdin)',(args,{input}={})=>{const [from,to]=paths(arity(args,2),{allowRoot:true}), all=sorted(lines(input)), byTarget=new Map();const moves=all.map(source=>{const tail=from==='.'?source:source.slice(from.length+1);const target=source!==from&&contained(from,source)?rel([to,tail].join('/')):source;byTarget.set(target,[...(byTarget.get(target)??[]),source]);return {source,target};}).filter(x=>x.source!==x.target);return {moves,collisions:[...byTarget].filter(([,xs])=>xs.length>1).map(([target,sources])=>({target,sources}))};}),
 item('path-group-parent','Group explicit paths by immediate containing directory','(newline paths on stdin)',list(xs=>[...grouped(sorted(xs),dirname)].map(([directory,paths])=>({directory,paths})))),
 item('path-duplicates','Detect repeated paths after separator and dot normalization','(newline paths on stdin)',list(xs=>[...grouped(xs,x=>x)].filter(([,a])=>a.length>1).map(([path,a])=>({path,count:a.length})))),
 item('path-case-collisions','Report possible collisions on case-insensitive file systems','(newline paths on stdin)',list(xs=>collisions(xs,p=>p.toLowerCase()))),
 item('path-unicode-collisions','Report NFC normalization collisions among explicit paths','(newline paths on stdin)',list(xs=>collisions(xs,p=>p.normalize('NFC')))),
 item('path-file-directory-conflicts','Find names declared both as files and directory prefixes','(newline paths on stdin)',list(xs=>{const s=new Set(xs);return sorted(xs.flatMap(p=>parts(dirname(p)).map((_,i,a)=>a.slice(0,i+1).join('/')).filter(q=>s.has(q))));})),
 item('path-depth-histogram','Measure file nesting in an explicit path list','(newline paths on stdin)',list(xs=>[...grouped(sorted(xs),p=>parts(dirname(p)).length)].sort(([a],[b])=>a-b).map(([depth,x])=>({depth,files:x.length})))),
 item('path-diff','Compare before and after file inventories','(JSON: {"before":[...],"after":[...]} on stdin)',(args,{input}={})=>{arity(args,0);const [a,b]=pairs(input),aa=new Set(a),bb=new Set(b);return {added:sorted(b.filter(p=>!aa.has(p))),removed:sorted(a.filter(p=>!bb.has(p))),retained:sorted(a.filter(p=>bb.has(p))).length};}),
 item('path-roundtrip-audit','Flag original spellings that normalize to another path','(newline paths on stdin)',(args,{input}={})=>{arity(args,0);return originalPaths(input).map(original=>({original,normalized:rel(original)})).filter(x=>x.original!==x.normalized);}),
 item('test-candidates','Suggest conventional test paths for a source file','SOURCE_PATH',one(testCandidates)),
 item('test-coverage-map','Match listed source files to test files by path and naming conventions','(JSON: {"before":[sources],"after":[tests]} on stdin)',(args,{input}={})=>{arity(args,0);const [src,cases]=pairs(input), existing=new Set(cases);return sorted(src).map(source=>({source,matched:posix.extname(source)?testCandidates(source).filter(p=>existing.has(p)):[]}));}),
 item('test-orphans','Find test files without a matching source basename','(newline source and test paths on stdin)',list(xs=>{const source=new Set(xs.filter(p=>!testPath(p)).map(testKey));return sorted(xs.filter(p=>testPath(p)&&!source.has(testKey(p))));})),
 item('file-stat','Show size, UTC modification time and permissions for a visible file','PATH',async(args,{root}={})=>{const {name,entry}=await fileStats(root,arity(args,1)[0]);return {path:name,bytes:entry.size,modified:entry.mtime.toISOString(),permissions:process.platform==='win32'?null:(entry.mode&0o777).toString(8).padStart(3,'0')};}),
 item('file-same-object','Check whether two visible file paths share a filesystem object','FIRST SECOND',async(args,{root}={})=>{const [a,b]=arity(args,2);const [x,y]=await Promise.all([fileStats(root,a),fileStats(root,b)]);return {first:x.name,second:y.name,sameObject:x.name===y.name||Boolean(x.entry.ino&&y.entry.ino&&x.entry.ino===y.entry.ino&&x.entry.dev===y.entry.dev)};}),
 item('npm-manifest-summary','Summarize package identity, version and module mode from JSON','(package.json JSON on stdin)',fromManifest(m=>({name:packName(m.name)?m.name:null,version:safeVersion(m.version),private:m.private===true,moduleType:m.type==='module'?'module':m.type==='commonjs'?'commonjs':'default'}))),
 item('npm-dependency-groups','List valid package names by the dependency group that declares them','(package.json JSON on stdin)',fromManifest(m=>Object.fromEntries(GROUPS.map(k=>[k,sorted(dependencies(m,k).map(([n])=>n))])))),
 item('npm-dependency-overlaps','Find conflicting dependency specifications between manifest groups','(package.json JSON on stdin)',fromManifest(m=>{const byName=new Map();for(const k of GROUPS)for(const [n,v] of dependencies(m,k))byName.set(n,[...(byName.get(n)??[]),[k,v]]);return [...byName].filter(([,v])=>v.length>1).map(([name,v])=>({name,groups:v.map(([k])=>k),conflictingSpecifications:new Set(v.map(([,s])=>s)).size>1}));})),
 item('npm-dependency-sources','Count version, alias, local, workspace and remote dependency specs without emitting values','(package.json JSON on stdin)',fromManifest(m=>{const out=Object.create(null);for(const k of GROUPS)for(const [,v] of dependencies(m,k)){const t=kind(v);out[t]=(out[t]??0)+1;}return out;})),
 item('npm-workspaces','Read bounded relative npm workspace patterns without expanding them','(package.json JSON on stdin)',fromManifest(m=>{const xs=Array.isArray(m.workspaces)?m.workspaces:m.workspaces?.packages;if(!Array.isArray(xs))return [];return sorted(xs.slice(0,MAX_PATHS).flatMap(x=>{try{matcher(x);return [rel(x)];}catch{return [];}}));})),
 item('npm-export-map','Show public package export subpaths and condition names without reading any files','(package.json JSON on stdin)',fromManifest(m=>{const exp=m.exports;if(exp===undefined)return [];const entries=object(exp)&&Object.keys(exp).some(k=>k.startsWith('.'))?Object.entries(exp):[['.',exp]];return entries.slice(0,MAX_PATHS).filter(([k])=>text(k,160)&&(k==='.'||k.startsWith('./'))).flatMap(([k,v])=>{try{rel(k);return [{subpath:k,conditions:object(v)?Object.keys(v).filter(c=>text(c,40)&&/^[\w-]+$/.test(c)).slice(0,30):[],targetKind:Array.isArray(v)?'fallbacks':v===null?'blocked':object(v)?'conditional':typeof v==='string'?'path':'invalid'}];}catch{return [];}});})),
 item('npm-entrypoints','Identify declared main, module, types and executable targets','(package.json JSON on stdin)',fromManifest(m=>{const visible=x=>{try{return rel(x,{dots:false});}catch{return null;}};return {main:visible(m.main),module:visible(m.module),types:visible(m.types??m.typings),executables:typeof m.bin==='string'?[{name:packName(m.name)?m.name:null,path:visible(m.bin)}]:object(m.bin)?Object.entries(m.bin).slice(0,30).filter(([k])=>packName(k)).map(([name,v])=>({name,path:visible(v)})):[]};})),
 item('npm-script-names','List declared npm script names without displaying or running commands','(package.json JSON on stdin)',fromManifest(m=>object(m.scripts)?sorted(Object.keys(m.scripts).slice(0,MAX_PATHS).filter(k=>text(k,60)&&/^[\w.:-]+$/.test(k))):[])),
 item('npm-engine-constraints','Show recognized runtime constraints and the package-manager declaration','(package.json JSON on stdin)',fromManifest(m=>{const engines=Object.fromEntries(['node','npm','pnpm','yarn','bun'].flatMap(k=>{const v=m.engines?.[k];return text(v,80)&&/^[\d.xXv*~^<=>| -]+$/.test(v)?[[k,v]]:[];}));return {engines,packageManager:text(m.packageManager,80)&&/^(?:npm|pnpm|yarn|bun)@\d[\w.+-]*$/.test(m.packageManager)?m.packageManager:null};})),
]);
