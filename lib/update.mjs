import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readBoundedFile} from './file-io.mjs';

export const UPDATE_PACKAGE='@begunok/scopecode';
export const UPDATE_REGISTRY='https://registry.npmjs.org/';
const RELEASE_URL=new URL('@begunok%2fscopecode/latest',UPDATE_REGISTRY).href;
const METADATA_LIMIT=128*1024;
const HELP='scopecode update [--check | --apply]\nChecks the public npm registry. --apply requires interactive confirmation and an existing global @begunok/scopecode installation. Only newer stable releases are installed.';
const exec=promisify(execFile);

function parseVersion(v){
 if(typeof v!=='string'||v.length>100)return null;
 const x=/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/u.exec(v);
 if(!x||x[0]!==v)return null;
 const pre=x[4]?.split('.')??[];
 if(pre.some(s=>/^0\d+$/u.test(s)))return null;
 return {base:x.slice(1,4).map(n=>BigInt(n)),pre};
}
function compareParsed(a,b){
 for(let i=0;i<3;i++)if(a.base[i]!==b.base[i])return a.base[i]>b.base[i]?1:-1;
 if(!a.pre.length||!b.pre.length)return Number(!a.pre.length)-Number(!b.pre.length);
 for(let i=0;i<Math.max(a.pre.length,b.pre.length);i++){
  const x=a.pre[i],y=b.pre[i];if(x===y)continue;
  if(x===undefined||y===undefined)return x===undefined?-1:1;
  const nx=/^\d+$/u.test(x),ny=/^\d+$/u.test(y);
  if(nx&&ny)return BigInt(x)>BigInt(y)?1:-1;
  if(nx!==ny)return nx?-1:1;
  return x>y?1:-1;
 }
 return 0;
}
export function compareVersions(a,b){
 const aa=parseVersion(a),bb=parseVersion(b);
 if(!aa||!bb)throw Error('Invalid release version.');
 return compareParsed(aa,bb);
}
export function pinnedPackage(version){
 const parsed=parseVersion(version);
 if(!parsed||parsed.pre.length||version.includes('+'))throw Error('The public registry did not return a stable release.');
 return UPDATE_PACKAGE+'@'+version;
}
async function boundedResponse(response){
 if(!response?.ok||!response.body)throw Error('Public npm metadata is temporarily unavailable.');
 if(Number(response.headers?.get('content-length'))>METADATA_LIMIT){
  void response.body.cancel().catch(()=>{});
  throw Error('Public npm metadata exceeds the read limit.');
 }
 const reader=response.body.getReader(),pieces=[];
 let size=0;
 try{
  for(;;){
   const {done,value}=await reader.read();
   if(done)break;
   size+=value.byteLength;
   if(size>METADATA_LIMIT)throw Error('Public npm metadata exceeds the read limit.');
   pieces.push(value);
  }
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(pieces,size)));
 }finally{void reader.cancel().catch(()=>{});reader.releaseLock();}
}
export async function checkUpdate(version,{fetchImpl=globalThis.fetch,timeout=5000}={}){
 const current=parseVersion(version);
 if(!current)throw Error('The current Scope Code version is invalid.');
 let metadata;
 try{
  const response=await fetchImpl(RELEASE_URL,{
   method:'GET',redirect:'error',credentials:'omit',
   headers:{Accept:'application/json'},signal:AbortSignal.timeout(timeout)
  });
  metadata=await boundedResponse(response);
 }catch(e){
  if(e.message==='Public npm metadata exceeds the read limit.')throw e;
  throw Error('Could not read the public npm release. Check connectivity and try again.');
 }
 if(metadata?.name!==UPDATE_PACKAGE)throw Error('Unexpected public npm package metadata.');
 const latest=metadata.version;
 pinnedPackage(latest);
 const expected=new URL('@begunok/scopecode/-/scopecode-'+latest+'.tgz',UPDATE_REGISTRY).href;
 if(metadata.dist?.tarball!==expected)throw Error('Unexpected npm tarball location. Nothing was installed.');
 const comparison=compareVersions(latest,version),available=comparison>0;
 return {
  current:version,latest,available,
  message:available?'Update available: '+version+' → '+latest+'. Run scopecode update --apply to install it.'
   :comparison<0?'Scope Code '+version+' is ahead of the latest stable release ('+latest+'). No downgrade.':
    'Scope Code '+version+' is up to date.',
 };
}

const INSTALL_GUIDE='Automatic updates require the global @begunok/scopecode package. For a checkout or older unscoped install, use the public npm installation instructions.';
function same(a,b,platform){return platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;}
export function globalInstallation({entry=process.argv[1],version,platform=process.platform}={}){
 try{
  if(!entry)throw Error();
  const actual=fs.realpathSync(entry);
  const pkg=path.dirname(path.dirname(actual)),scope=path.dirname(pkg),modules=path.dirname(scope);
  if(path.basename(actual)!=='scopecode.mjs'||path.basename(path.dirname(actual))!=='bin'||
    path.basename(pkg)!=='scopecode'||path.basename(scope)!=='@begunok'||path.basename(modules)!=='node_modules')throw Error();
  const container=path.dirname(modules),win=platform==='win32';
  if(!win&&path.basename(container)!=='lib')throw Error();
  const prefix=win?container:path.dirname(container);
  // A local workspace can have the same names. Require npm's global command shim/link.
  const link=win?path.join(prefix,'scopecode.cmd'):path.join(prefix,'bin','scopecode');
  if(win){
   const shim=readBoundedFile(link,16384).toString('utf8').replaceAll('\\','/').toLowerCase();
   if(!shim.includes('%dp0%/node_modules/@begunok/scopecode/bin/scopecode.mjs')&&
      !shim.includes('%~dp0/node_modules/@begunok/scopecode/bin/scopecode.mjs'))throw Error();
  }else if(!fs.lstatSync(link).isSymbolicLink()||!same(fs.realpathSync(link),actual,platform))throw Error();
  const expected=path.join(prefix,...(win?[]:['lib']),'node_modules','@begunok','scopecode');
  for(const candidate of [expected,path.dirname(expected),modules]){
   const stat=fs.lstatSync(candidate);if(!stat.isDirectory()||stat.isSymbolicLink())throw Error();
  }
  if(!same(expected,pkg,platform))throw Error();
  const manifest=JSON.parse(readBoundedFile(path.join(pkg,'package.json'),65536).toString('utf8'));
  if(manifest.name!==UPDATE_PACKAGE||manifest.version!==version||manifest.bin?.scopecode!=='bin/scopecode.mjs')throw Error();
  return {prefix,packageDir:pkg,entry:actual};
 }catch{throw Error(INSTALL_GUIDE);}
}

function launcher(node=process.execPath,platform=process.platform){
 const dir=path.dirname(node);
 const candidates=[
  path.join(dir,'node_modules','npm','bin','npm-cli.js'),
  path.join(dir,'..','lib','node_modules','npm','bin','npm-cli.js'),
  path.join(dir,'..','share','nodejs','npm','bin','npm-cli.js'),
 ];
 for(const script of candidates){
  try{if(fs.statSync(script).isFile())return [node,[fs.realpathSync(script)]];}catch{}
 }
 if(platform!=='win32'){
  const exe=path.join(dir,'npm');
  try{fs.accessSync(exe,fs.constants.X_OK);return [exe,[]];}catch{}
 }
 throw Error('Cannot locate npm alongside this Node.js installation.');
}
function isolatedEnv(){
 const names=new Set(['PATH','PATHEXT','SYSTEMROOT','WINDIR','TEMP','TMP','TMPDIR','LANG','LC_ALL']);
 return Object.fromEntries(Object.entries(process.env).filter(([key])=>names.has(key.toUpperCase())));
}
export async function installUpdate(install,version,{execImpl=exec,resolveLauncher=launcher}={}){
 const packageSpec=pinnedPackage(version),[file,base]=resolveLauncher();
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'scope-update-'));
 try{
  for(const name of ['user.npmrc','global.npmrc'])fs.writeFileSync(path.join(temp,name),'',{mode:0o600,flag:'wx'});
  const args=[...base,'install','--global','--prefix',install.prefix,'--ignore-scripts','--no-audit','--no-fund',
   '--registry='+UPDATE_REGISTRY,'--userconfig='+path.join(temp,'user.npmrc'),'--globalconfig='+path.join(temp,'global.npmrc'),
   '--cache='+path.join(temp,'cache'),'--fetch-retries=0','--fetch-timeout=20000','--',packageSpec];
  try{
   await execImpl(file,args,{cwd:temp,env:isolatedEnv(),shell:false,windowsHide:true,timeout:60000,maxBuffer:256*1024});
  }catch{throw Error('npm could not finish the update. Check your connection and write access to this installation.');}
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
}

export async function updateCommand(args=[],{
 version,entry=process.argv[1],ask=async()=>null,write=console.log,
 interactive=Boolean(process.stdin.isTTY&&process.stdout.isTTY),
 check=checkUpdate,locate=globalInstallation,install=installUpdate,
}={}){
 if(args.length>1||args.length===1&&!['--check','--apply','--help','-h'].includes(args[0]))throw Error(HELP);
 if(['--help','-h'].includes(args[0])){write(HELP);return 0;}
 const apply=args[0]==='--apply';
 if(apply&&!interactive)throw Error('Updating requires an interactive terminal. Use scopecode update --check here.');
 const here=apply?locate({entry,version}):null;
 const result=await check(version);
 if(!result.available||!apply){write(result.message);return 0;}
 if(compareVersions(result.latest,version)<=0)throw Error('Refusing to install an older or identical version.');
 const target=pinnedPackage(result.latest);
 const answer=await ask('Install '+target+' from npm into the existing global installation? [y/N] ');
 if(typeof answer!=='string'||!/^(?:y|yes)$/iu.test(answer.trim())){write('Update cancelled. Nothing was installed.');return 0;}
 const stillHere=locate({entry,version});
 if(here.prefix!==stillHere.prefix||here.entry!==stillHere.entry||here.packageDir!==stillHere.packageDir)throw Error('The global installation changed before the update.');
 await install(stillHere,result.latest);
 locate({entry,version:result.latest});
 write('Updated Scope Code to '+result.latest+'. Start a new Scope Code session to use it.');
 return 0;
}
