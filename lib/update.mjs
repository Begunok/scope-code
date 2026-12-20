import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {readBoundedFile} from './file-io.mjs';

export const UPDATE_PACKAGE='@begunok/scopecode';
export const UPDATE_REGISTRY='https://registry.npmjs.org/';
const RELEASE_URL=new URL('@begunok%2fscopecode/latest',UPDATE_REGISTRY).href;
const METADATA_LIMIT=128*1024;
const GITHUB_REPO='https://github.com/Begunok/scope-code';
const GITHUB_RELEASES='https://api.github.com/repos/Begunok/scope-code/releases?per_page=20';
const GITHUB_ASSET_HOSTS=new Set(['release-assets.githubusercontent.com','objects.githubusercontent.com']);
const PRE_METADATA_LIMIT=384*1024,ARCHIVE_LIMIT=8*1024*1024,EXPANDED_LIMIT=24*1024*1024;
const HELP='scopecode update [--pre] [--check | --apply]\nChecks stable releases on npm by default; --pre opts into GitHub prereleases. --apply requires confirmation and an existing global @begunok/scopecode installation. No downgrades.';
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

const ghHeaders={Accept:'application/vnd.github+json','User-Agent':'Scope-Code-updater','X-GitHub-Api-Version':'2022-11-28'};
function previewVersion(version){
 const parsed=parseVersion(version);
 return Boolean(parsed&&parsed.pre.length&&!version.includes('+'));
}
const releaseLink=version=>GITHUB_REPO+'/releases/tag/v'+version;
const archiveName=version=>'begunok-scopecode-'+version+'.tgz';
const archiveUrl=version=>GITHUB_REPO+'/releases/download/v'+version+'/'+archiveName(version);
function verifiedAsset(version,candidate){
 if(!previewVersion(version)||!candidate||candidate.name!==archiveName(version)||
    candidate.url!==archiveUrl(version)||typeof candidate.digest!=='string'||candidate.digest.length!==71||
    !/^sha256:[0-9a-f]{64}$/u.test(candidate.digest)||
    !Number.isSafeInteger(candidate.size)||candidate.size<1||candidate.size>ARCHIVE_LIMIT)return null;
 return {name:candidate.name,url:candidate.url,digest:candidate.digest,size:candidate.size};
}
async function boundedBytes(response,limit,context){
 if(!response?.ok||!response.body)throw Error('Could not read '+context+'.');
 if(Number(response.headers?.get('content-length'))>limit){
  void response.body.cancel().catch(()=>{});
  throw Error(context+' exceeds its size limit.');
 }
 const r=response.body.getReader(),blocks=[];
 let size=0;
 try{
  for(;;){
   const {done,value}=await r.read();
   if(done)break;
   size+=value.byteLength;
   if(size>limit)throw Error(context+' exceeds its size limit.');
   blocks.push(value);
  }
  return Buffer.concat(blocks,size);
 }finally{void r.cancel().catch(()=>{});r.releaseLock();}
}
export async function checkPrerelease(version,{fetchImpl=globalThis.fetch,timeout=8000}={}){
 if(!parseVersion(version))throw Error('The current Scope Code version is invalid.');
 let metadata;
 try{
  const response=await fetchImpl(GITHUB_RELEASES,{method:'GET',redirect:'error',credentials:'omit',
   headers:ghHeaders,signal:AbortSignal.timeout(timeout)});
  const buffer=await boundedBytes(response,PRE_METADATA_LIMIT,'GitHub release metadata');
  metadata=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buffer));
  if(!Array.isArray(metadata)||metadata.length>20)throw Error();
 }catch{throw Error('Could not read the public GitHub prerelease list. Check connectivity and try again.');}
 const releases=metadata.filter(item=>{
  const v=typeof item?.tag_name==='string'&&item.tag_name.startsWith('v')?item.tag_name.slice(1):'';
  return item?.draft===false&&item.prerelease===true&&previewVersion(v)&&item.html_url===releaseLink(v);
 }).sort((a,b)=>compareVersions(b.tag_name.slice(1),a.tag_name.slice(1)));
 if(!releases.length)return {current:version,latest:null,available:false,asset:null,source:'github',
  message:'No public Scope Code prerelease found. '+GITHUB_REPO+'/releases'};
 const release=releases[0],latest=release.tag_name.slice(1);
 const records=Array.isArray(release.assets)?release.assets.filter(x=>x?.name===archiveName(latest)):[],record=records.length===1?records[0]:null;
 const asset=record?.state==='uploaded'?verifiedAsset(latest,{name:record.name,url:record.browser_download_url,size:record.size,digest:record.digest}):null;
 const available=compareVersions(latest,version)>0;
 return {
  current:version,latest,available,asset,source:'github',releaseUrl:releaseLink(latest),
  message:available?'GitHub prerelease available: '+version+' → '+latest+'. '+(asset?
    'Run scopecode update --pre --apply to install it.':'No verified installation asset is available; see '+releaseLink(latest)+'.'):
   'No newer GitHub prerelease than '+version+' (latest found: '+latest+'). No downgrade.',
 };
}
function isOfficialAssetCdn(url){
 if(url.protocol!=='https:'||url.port||url.username||url.password||url.hash||!GITHUB_ASSET_HOSTS.has(url.hostname))return false;
 return /^\/github-production-release-asset(?:-[0-9a-f]+)?\//u.test(url.pathname);
}
export async function downloadPrerelease(version,asset,{fetchImpl=globalThis.fetch,timeout=20000}={}){
 const expected=verifiedAsset(version,asset);
 if(!expected)throw Error('GitHub did not provide a verified prerelease asset.');
 let url=expected.url;
 const signal=AbortSignal.timeout(timeout);
 for(let i=0;i<3;i++){
  const response=await fetchImpl(url,{method:'GET',redirect:'manual',credentials:'omit',signal,
   headers:{Accept:'application/octet-stream','User-Agent':'Scope-Code-updater'}});
  if([301,302,303,307,308].includes(response.status)){
   const location=response.headers.get('location');
   if(response.body)void response.body.cancel().catch(()=>{});
   let next;try{next=new URL(location,url);}catch{throw Error('Unexpected GitHub asset redirect.');}
   if(!location||!isOfficialAssetCdn(next))throw Error('Unexpected GitHub asset redirect.');
   url=next.href;continue;
  }
  const bytes=await boundedBytes(response,expected.size,'GitHub release archive');
  if(bytes.length!==expected.size||'sha256:'+createHash('sha256').update(bytes).digest('hex')!==expected.digest)
   throw Error('GitHub release archive failed its size or SHA-256 verification.');
  return bytes;
 }
 throw Error('Too many GitHub asset redirects.');
}
const textField=bytes=>bytes.subarray(0,bytes.indexOf(0)<0?bytes.length:bytes.indexOf(0)).toString('utf8');
const unsafeWinName=/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu;
function tarPathValid(name){
 return name.startsWith('package/')&&name.length<=240&&name.split('/').slice(1).every(piece=>
  /^[\p{L}\p{N}._-]+$/u.test(piece)&&piece!=='.'&&piece!=='..'&&!piece.endsWith('.')&&!unsafeWinName.test(piece));
}
export function verifyPrereleaseArchive(archive,version){
 if(!Buffer.isBuffer(archive)||!previewVersion(version)||archive.length>ARCHIVE_LIMIT)
  throw Error('Invalid GitHub prerelease archive.');
 let tar;
 try{tar=gunzipSync(archive,{maxOutputLength:EXPANDED_LIMIT});}
 catch{throw Error('GitHub prerelease archive could not be decoded within the size limit.');}
 const seen=new Set(),regular=new Set();
 let i=0,manifest=null,terminator=false;
 while(i+512<=tar.length&&seen.size<512){
  const header=tar.subarray(i,i+512);i+=512;
  if(header.every(x=>x===0)){
   terminator=tar.length-i>=512&&tar.subarray(i).every(x=>x===0);break;
  }
  const sizeText=textField(header.subarray(124,136)).trim(),type=header[156];
  const headName=textField(header.subarray(0,100)),prefix=textField(header.subarray(345,500));
  const filename=(prefix?prefix+'/':'')+headName.replace(/\/$/u,''),key=filename.toLowerCase();
  if(header.subarray(257,262).toString('ascii')!=='ustar'||!tarPathValid(filename)||seen.has(key)||
     !/^[0-7]{1,11}$/u.test(sizeText)||![0,48,53].includes(type))break;
  const length=Number.parseInt(sizeText,8),next=i+Math.ceil(length/512)*512;
  if(!Number.isSafeInteger(length)||next>tar.length||(type===53&&length!==0))break;
  seen.add(key);
  if(type!==53)regular.add(filename);
  if(filename==='package/package.json'&&type!==53&&length<=65536){
   try{manifest=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(tar.subarray(i,i+length)));}catch{break;}
  }
  i=next;
 }
 const depKeys=['dependencies','optionalDependencies','peerDependencies','bundleDependencies','bundledDependencies','workspaces'];
 if(!terminator||!regular.has('package/bin/scopecode.mjs')||manifest?.name!==UPDATE_PACKAGE||
    manifest.version!==version||manifest.bin?.scopecode!=='bin/scopecode.mjs'||Object.keys(manifest.bin).length!==1||
    depKeys.some(k=>manifest[k]&&Object.keys(manifest[k]).length>0||manifest[k]===true))
  throw Error('GitHub archive is not the expected dependency-free scoped package and exact release.');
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
async function npmInstall(install,packageSpec,{archive,execImpl=exec,resolveLauncher=launcher}={}){
 const [file,base]=resolveLauncher(),temp=fs.mkdtempSync(path.join(os.tmpdir(),'scope-update-'));
 try{
  for(const name of ['user.npmrc','global.npmrc'])fs.writeFileSync(path.join(temp,name),'',{mode:0o600,flag:'wx'});
  if(archive){
   packageSpec=path.join(temp,'verified-scope-code.tgz');
   fs.writeFileSync(packageSpec,archive,{mode:0o600,flag:'wx'});
  }
  const args=[...base,'install','--global','--prefix',install.prefix,'--ignore-scripts','--no-audit','--no-fund',
   '--registry='+UPDATE_REGISTRY,'--userconfig='+path.join(temp,'user.npmrc'),'--globalconfig='+path.join(temp,'global.npmrc'),
   '--cache='+path.join(temp,'cache'),'--fetch-retries=0','--fetch-timeout=20000',...(archive?['--offline']:[]),'--',packageSpec];
  try{
   await execImpl(file,args,{cwd:temp,env:isolatedEnv(),shell:false,windowsHide:true,timeout:60000,maxBuffer:256*1024});
  }catch{throw Error('npm could not finish the update. Check your connection and write access to this installation.');}
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
}
export async function installUpdate(install,version,{execImpl,resolveLauncher}={}){
 return npmInstall(install,pinnedPackage(version),{execImpl,resolveLauncher});
}
export async function installPrerelease(install,version,asset,{fetchImpl,timeout,execImpl,resolveLauncher}={}){
 const archive=await downloadPrerelease(version,asset,{fetchImpl,timeout});
 verifyPrereleaseArchive(archive,version);
 return npmInstall(install,null,{archive,execImpl,resolveLauncher});
}

export async function updateCommand(args=[],{
 version,entry=process.argv[1],ask=async()=>null,write=console.log,
 interactive=Boolean(process.stdin.isTTY&&process.stdout.isTTY),
 check=checkUpdate,locate=globalInstallation,install=installUpdate,
 checkPre=checkPrerelease,installPre=installPrerelease,
}={}){
 if(args.length===1&&['--help','-h'].includes(args[0])){write(HELP);return 0;}
 if(args.length>2||new Set(args).size!==args.length||args.some(a=>!['--check','--apply','--pre'].includes(a))||
    (args.includes('--check')&&args.includes('--apply')))throw Error(HELP);
 const apply=args.includes('--apply'),pre=args.includes('--pre');
 if(apply&&!interactive)throw Error('Updating requires an interactive terminal. Use scopecode update --check here.');
 const here=apply?locate({entry,version}):null;
 const result=await (pre?checkPre:check)(version);
 if(!result.available||!apply){write(result.message);return 0;}
 if(compareVersions(result.latest,version)<=0)throw Error('Refusing to install an older or identical version.');
 const asset=pre&&verifiedAsset(result.latest,result.asset);
 if(pre&&!asset)throw Error('GitHub did not provide a verified prerelease asset. Nothing was installed. See '+releaseLink(result.latest)+'.');
 const target=pre?UPDATE_PACKAGE+'@'+result.latest:pinnedPackage(result.latest);
 const answer=await ask('Install '+target+' from '+(pre?'GitHub Releases':'npm')+' into the existing global installation? [y/N] ');
 if(typeof answer!=='string'||!/^(?:y|yes)$/iu.test(answer.trim())){write('Update cancelled. Nothing was installed.');return 0;}
 const stillHere=locate({entry,version});
 if(here.prefix!==stillHere.prefix||here.entry!==stillHere.entry||here.packageDir!==stillHere.packageDir)throw Error('The global installation changed before the update.');
 if(pre)await installPre(stillHere,result.latest,asset);
 else await install(stillHere,result.latest);
 locate({entry,version:result.latest});
 write('Updated Scope Code to '+result.latest+'. Start a new Scope Code session to use it.');
 return 0;
}
