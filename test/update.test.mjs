import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {UPDATE_PACKAGE,UPDATE_REGISTRY,compareVersions,pinnedPackage,checkUpdate,globalInstallation,installUpdate,updateCommand} from '../lib/update.mjs';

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
