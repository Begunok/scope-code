import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {UPDATE_PACKAGE,UPDATE_REGISTRY,compareVersions,pinnedPackage,checkUpdate,checkPrerelease,downloadPrerelease,verifyPrereleaseArchive,installPrerelease,globalInstallation,installUpdate,updateCommand} from '../lib/update.mjs';

const manifest=(version='0.8.0')=>({
 name:UPDATE_PACKAGE,version,dist:{tarball:UPDATE_REGISTRY+'@begunok/scopecode/-/scopecode-'+version+'.tgz'}
});
const response=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
const update=(latest)=>async version=>({available:true,current:version,latest,message:'Checked.'});
const location={entry:'/test/entry',prefix:'/test/prefix',packageDir:'/test/package'};

test('stable update comparisons handle beta progression and reject invalid versions',()=>{
 assert.equal(compareVersions('0.8.0','0.8.0-beta.3'),1);
 assert.equal(compareVersions('0.7.1','0.8.0-beta.3'),-1);
 assert.equal(compareVersions('0.8.0-beta.12','0.8.0-beta.3'),1);
 assert.equal(compareVersions('0.8.0-beta','0.8.0-beta.3'),-1);
 assert.equal(compareVersions('1.0.0+a','1.0.0+b'),0);
 assert.throws(()=>compareVersions('1.0.0-01','1.0.0'),/Invalid release/);
 assert.throws(()=>pinnedPackage('0.0.0-stage'),/stable/);
 assert.throws(()=>pinnedPackage('0.8.0\n'),/stable/);
});

test('release check uses fixed public URL with bounded timeout and no redirects or auth',async()=>{
 const fetchImpl=async(url,options)=>{
  assert.equal(url,'https://registry.npmjs.org/@begunok%2fscopecode/latest');
  assert.equal(options.method,'GET');assert.equal(options.redirect,'error');
  assert.equal(options.credentials,'omit');assert.ok(options.signal instanceof AbortSignal);
  assert.deepEqual(options.headers,{Accept:'application/json'});
  return response(manifest());
 };
 assert.equal((await checkUpdate('0.7.1',{fetchImpl})).available,true);
 assert.equal((await checkUpdate('0.8.0',{fetchImpl})).available,false);
 assert.equal((await checkUpdate('0.9.0-beta.1',{fetchImpl})).available,false);
});

test('release check rejects untrusted or oversized responses',async()=>{
 await assert.rejects(checkUpdate('0.7.1',{fetchImpl:async()=>response({...manifest(),name:'not-ours'})}),/Unexpected public npm/);
 await assert.rejects(checkUpdate('0.7.1',{fetchImpl:async()=>response(manifest('0.0.0-stage'))}),/stable/);
 await assert.rejects(checkUpdate('0.7.1',{fetchImpl:async()=>response({...manifest(),dist:{tarball:'https://example.test/a.tgz'}})}),/tarball location/);
 await assert.rejects(checkUpdate('0.7.1',{fetchImpl:async()=>new Response('x'.repeat(140*1024))}),/read limit/);
 await assert.rejects(checkUpdate('0.7.1',{fetchImpl:async()=>response({},403)}),/public npm release/);
 await assert.rejects(checkUpdate('0.7.1',{fetchImpl:async()=>{throw Error('redirect');}}),/public npm release/);
});

test('update check never locates global installation, asks, or mutates it',async()=>{
 let seen='';
 const never=()=>assert.fail('unexpected apply operation');
 assert.equal(await updateCommand([],{version:'0.7.1',interactive:false,ask:never,locate:never,install:never,check:update('0.8.0'),write:x=>seen=x}),0);
 assert.equal(seen,'Checked.');
 await assert.rejects(updateCommand(['--apply'],{interactive:false,check:never}),/interactive terminal/);
 await assert.rejects(updateCommand(['--registry','https://example.test'],{check:never}),/scopecode update/);
});

test('apply requires confirmation, revalidates location/version and verifies installed release',async()=>{
 const log=[];
 const options={version:'0.7.1',entry:'/fixture/bin/scopecode',interactive:true,check:update('0.8.0'),
  locate:o=>{assert.equal(o.entry,'/fixture/bin/scopecode');log.push('locate '+o.version);return location;},
  install:async(o,v)=>{assert.deepEqual(o,location);log.push('install '+v);},
  write:x=>log.push(x),
 };
 await updateCommand(['--apply'],{...options,ask:async()=>null});
 assert.deepEqual(log,['locate 0.7.1','Update cancelled. Nothing was installed.']);
 log.length=0;
 await updateCommand(['--apply'],{...options,ask:async p=>{assert.match(p,/@begunok\/scopecode@0.8.0/);return 'yes';}});
 assert.deepEqual(log.slice(0,4),['locate 0.7.1','locate 0.7.1','install 0.8.0','locate 0.8.0']);
 assert.match(log[4],/Updated Scope Code to 0.8.0/);
 await assert.rejects(updateCommand(['--apply'],{...options,check:update('0.6.1')}),/older/);
 let n=0;
 await assert.rejects(updateCommand(['--apply'],{...options,ask:async()=> 'y',locate:()=>({...location,prefix:String(++n)})}),/installation changed/);
});

test('global installation guard accepts a real Unix npm link and rejects checkout and unscoped identity',{skip:process.platform==='win32'},t=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'scope-update-fixture-'));
 t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const prefix=fs.realpathSync(tmp);
 const pkg=path.join(prefix,'lib','node_modules','@begunok','scopecode');
 const link=path.join(prefix,'bin','scopecode'),entry=path.join(pkg,'bin','scopecode.mjs');
 fs.mkdirSync(path.dirname(entry),{recursive:true});fs.mkdirSync(path.dirname(link));
 fs.writeFileSync(entry,'');
 const j=path.join(pkg,'package.json');
 const data={name:UPDATE_PACKAGE,version:'0.7.1',bin:{scopecode:'bin/scopecode.mjs'}};
 fs.writeFileSync(j,JSON.stringify(data));
 assert.throws(()=>globalInstallation({entry,version:'0.7.1'}),/global/);
 fs.symlinkSync(entry,link);
 assert.equal(globalInstallation({entry:link,version:'0.7.1'}).prefix,prefix);
 assert.throws(()=>globalInstallation({entry:link,version:'0.7.2'}),/global/);
 fs.writeFileSync(j,JSON.stringify({...data,name:'scopecode'}));
 assert.throws(()=>globalInstallation({entry:link,version:'0.7.1'}),/global/);
});

test('Windows npm shim layout is recognized without shelling out',t=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'scope-win-update-fixture-'));
 t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const prefix=fs.realpathSync(tmp),pkg=path.join(prefix,'node_modules','@begunok','scopecode');
 const entry=path.join(pkg,'bin','scopecode.mjs');
 fs.mkdirSync(path.dirname(entry),{recursive:true});fs.writeFileSync(entry,'');
 fs.writeFileSync(path.join(pkg,'package.json'),JSON.stringify({name:UPDATE_PACKAGE,version:'0.7.1',bin:{scopecode:'bin/scopecode.mjs'}}));
 const shim=path.join(prefix,'scopecode.cmd');
 fs.writeFileSync(shim,'@ECHO OFF\r\nnode "%dp0%\\node_modules\\@begunok\\scopecode\\bin\\scopecode.mjs" %*\r\n');
 assert.equal(globalInstallation({entry,version:'0.7.1',platform:'win32'}).prefix,prefix);
 fs.writeFileSync(shim,'node wrong.mjs\r\n');
 assert.throws(()=>globalInstallation({entry,version:'0.7.1',platform:'win32'}),/global/);
});

test('npm runs only the pinned scope through isolated configs and no shell or scripts',async()=>{
 let temp;
 await installUpdate({prefix:'/test/my npm prefix'},'0.8.0',{
  resolveLauncher:()=>['/test/node',['/test/npm-cli.js']],
  execImpl:async(file,args,options)=>{
   assert.equal(file,'/test/node');assert.equal(args[0],'/test/npm-cli.js');
   assert.deepEqual(args.slice(1,5),['install','--global','--prefix','/test/my npm prefix']);
   assert.equal(args.at(-1),UPDATE_PACKAGE+'@0.8.0');assert.ok(args.includes('--ignore-scripts'));
   assert.ok(args.includes('--registry='+UPDATE_REGISTRY));
   assert.ok(args.includes('--no-audit'));
   assert.equal(options.shell,false);assert.equal(options.env.NPM_TOKEN,undefined);
   assert.equal(options.env.NODE_OPTIONS,undefined);
   assert.equal(options.env.npm_config_registry,undefined);
   temp=options.cwd;
   assert.equal(fs.readFileSync(path.join(temp,'user.npmrc'),'utf8'),'');
   assert.equal(fs.readFileSync(path.join(temp,'global.npmrc'),'utf8'),'');
  },
 });
 assert.equal(fs.existsSync(temp),false);
});

const preV='0.8.2-beta.4.5';
const gh='https://github.com/Begunok/scope-code';
const sha=bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex');
function githubAsset(version=preV,bytes=Buffer.from('test fixture')){
 const name='begunok-scopecode-'+version+'.tgz';
 return {name,url:gh+'/releases/download/v'+version+'/'+name,digest:sha(bytes),size:bytes.length};
}
function githubRecord(version=preV,asset=githubAsset(version)){
 return {tag_name:'v'+version,html_url:gh+'/releases/tag/v'+version,draft:false,prerelease:true,assets:[
  {name:asset.name,state:'uploaded',browser_download_url:asset.url,digest:asset.digest,size:asset.size},
 ]};
}

test('explicit GitHub check finds newest real prerelease and ignores draft, stable or arbitrary repositories',async()=>{
 const fetchImpl=async(url,options)=>{
  assert.equal(url,'https://api.github.com/repos/Begunok/scope-code/releases?per_page=20');
  assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');
  assert.ok(!('Authorization'in options.headers));assert.equal(options.method,'GET');
  return response([githubRecord('0.8.2-beta.4.4'),{...githubRecord('9.9.9-beta.1'),draft:true},
   {...githubRecord('9.8.0-beta.1'),html_url:'https://github.com/unrelated/project/releases/tag/v9.8.0-beta.1'},
   githubRecord(),{...githubRecord('9.0.0'),prerelease:false}]);
 };
 const available=await checkPrerelease('0.8.1',{fetchImpl});
 assert.equal(available.latest,preV);assert.equal(available.available,true);
 assert.deepEqual(available.asset,githubAsset());
 assert.equal((await checkPrerelease('0.8.2',{fetchImpl})).available,false);
 const missing=githubRecord();delete missing.assets[0].digest;
 const noDigest=await checkPrerelease('0.8.1',{fetchImpl:async()=>response([missing])});
 assert.equal(noDigest.available,true);assert.equal(noDigest.asset,null);
 assert.match(noDigest.message,/No verified installation asset/);
 const foreign=githubRecord();foreign.assets[0].browser_download_url='https://example.test/x.tgz';
 assert.equal((await checkPrerelease('0.8.1',{fetchImpl:async()=>response([foreign])})).asset,null);
});

test('GitHub asset download verifies approved CDN, rejects redirects to other domains, and checks exact digest',async()=>{
 const bytes=Buffer.from('integrity fixture'),asset=githubAsset(preV,bytes);
 const goodCdn='https://release-assets.githubusercontent.com/github-production-release-asset/42?fixture=signed';
 const seen=[];
 const fetchImpl=async(url,opts)=>{
  seen.push(url);assert.equal(opts.credentials,'omit');assert.equal(opts.redirect,'manual');
  return url===asset.url?new Response(null,{status:302,headers:{Location:goodCdn}}):new Response(bytes);
 };
 assert.deepEqual(await downloadPrerelease(preV,asset,{fetchImpl}),bytes);
 assert.deepEqual(seen,[asset.url,goodCdn]);
 await assert.rejects(downloadPrerelease(preV,asset,{fetchImpl:async()=>new Response(null,{status:302,headers:{Location:'https://example.test/file.tgz'}})}),/Unexpected GitHub asset redirect/);
 await assert.rejects(downloadPrerelease(preV,asset,{fetchImpl:async()=>new Response(Buffer.alloc(bytes.length))}),/SHA-256 verification/);
 await assert.rejects(downloadPrerelease(preV,asset,{fetchImpl:async()=>new Response(Buffer.alloc(bytes.length+1))}),/size limit/);
 await assert.rejects(downloadPrerelease(preV,{...asset,digest:null},{fetchImpl:async()=>assert.fail('never fetch')}),/verified prerelease asset/);
});

test('apply prerelease fails closed without verification and does not prompt or install',async()=>{
 await assert.rejects(updateCommand(['--pre','--apply'],{
  interactive:true,version:'0.8.1',locate:()=>location,checkPre:async()=>({available:true,latest:preV,asset:null}),
  ask:()=>assert.fail('should not prompt'),installPre:()=>assert.fail('should not install'),
 }),/verified prerelease asset/);
 const results=[];
 await updateCommand(['--pre'],{version:'0.8.1',checkPre:async()=>({message:'checked GitHub'}),
  check:()=>assert.fail('should not check npm'),locate:()=>assert.fail('should not require install'),write:x=>results.push(x)});
 assert.deepEqual(results,['checked GitHub']);
});

function npmAvailable(){
 if(process.platform==='win32')return false;
 return spawnSync('npm',['--version'],{stdio:'ignore',timeout:5000}).status===0;
}
function fixtureCommand(bin,args,cwd){
 const result=spawnSync(bin,args,{cwd,encoding:'utf8',timeout:20000,windowsHide:true});
 assert.equal(result.status,0,result.stderr||String(result.error??''));
 return result.stdout.trim();
}
function packFixture(t,dir,version,{runtimeDependency=false}={}){
 const cwd=path.join(dir,version),bin=path.join(cwd,'bin'),marker=path.join(dir,'script-must-not-run');
 fs.mkdirSync(bin,{recursive:true});
 fs.writeFileSync(path.join(cwd,'package.json'),JSON.stringify({
  name:UPDATE_PACKAGE,version,private:true,type:'module',bin:{scopecode:'bin/scopecode.mjs'},
  ...(runtimeDependency?{dependencies:{'unavailable-dummy-dependency':'1.0.0'}}:{}),
  scripts:{postinstall:'node script.mjs'},
 }));
 fs.writeFileSync(path.join(cwd,'script.mjs'),'import fs from "node:fs";fs.writeFileSync('+JSON.stringify(marker)+',"bad");');
 fs.writeFileSync(path.join(bin,'scopecode.mjs'),'#!/usr/bin/env node\nconsole.log("scopecode '+version+'");\n',{mode:0o755});
 const name=fixtureCommand('npm',['pack','--ignore-scripts','--offline','--cache='+path.join(dir,'cache'),'--userconfig='+path.join(dir,'clean.npmrc'),'--globalconfig='+path.join(dir,'global.npmrc'),'--loglevel=warn'],cwd);
 const archive=path.join(cwd,name);
 return {archive,bytes:fs.readFileSync(archive),marker};
}

test('real npm replaces a scoped global prerelease in a disposable prefix using verified offline archive',{skip:!npmAvailable()},async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'scope-update-integration-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const prefix=path.join(dir,'global npm installation');
 const check=path.join(dir,'clean.npmrc');
 fs.writeFileSync(check,'');
 const oldVersion='0.8.2-beta.4.4',old=packFixture(t,dir,oldVersion),released=packFixture(t,dir,preV);
 fixtureCommand('npm',['install','-g','--prefix',prefix,'--offline','--ignore-scripts','--no-audit','--no-fund',
  '--userconfig='+check,'--globalconfig='+path.join(dir,'global.npmrc'),'--cache='+path.join(dir,'cache'),'--',old.archive],dir);
 const entry=path.join(prefix,'bin','scopecode');
 assert.equal(fixtureCommand(entry,['--version'],dir),'scopecode '+oldVersion);
 assert.equal(globalInstallation({entry,version:oldVersion}).prefix,fs.realpathSync(prefix));
 const asset=githubAsset(preV,released.bytes),messages=[];
 const fetchImpl=async url=>{
  if(url.startsWith('https://api.github.com/'))return response([githubRecord(preV,asset)]);
  assert.equal(url,asset.url);return new Response(released.bytes);
 };
 const output=await updateCommand(['--pre','--apply'],{
  version:oldVersion,entry,interactive:true,ask:async q=>{assert.match(q,/from GitHub Releases/);return 'yes';},
  write:x=>messages.push(x),
  checkPre:v=>checkPrerelease(v,{fetchImpl}),
  installPre:(i,v,a)=>installPrerelease(i,v,a,{fetchImpl}),
 });
 assert.equal(output,0);assert.match(messages.at(-1),/Updated Scope Code to 0.8.2-beta.4.5/);
 assert.equal(fixtureCommand(entry,['--version'],dir),'scopecode '+preV);
 assert.equal(fs.existsSync(released.marker),false);
 const wrong=packFixture(t,dir,'0.8.2-beta.4.6',{runtimeDependency:true});
 assert.throws(()=>verifyPrereleaseArchive(wrong.bytes,'0.8.2-beta.4.6'),/dependency-free/);
 assert.throws(()=>verifyPrereleaseArchive(released.bytes,'0.8.2-beta.4.6'),/exact release/);
});
