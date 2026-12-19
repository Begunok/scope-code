import fs from 'node:fs';
import path from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import os from 'node:os';
import {createInterface} from 'node:readline/promises';
import {provision,readManifest,login} from './provision.mjs';
import {launch,checkBinaries,hardware} from './qemu.mjs';
import {panel,guestInput,runGuestTool,tools} from './panel.mjs';
import {hostBrowser,launchFlags,localRegistration} from './registration.mjs';

const help=`Scope Code sandbox (QEMU x86_64, default offline)
  scopecode sandbox                                    interactive setup prompt
  scopecode sandbox create --dir DIR [--iso ISO] [--setup SCRIPT]
       [--ram MIB] [--cores N] [--disk GIB]
  scopecode sandbox open --dir DIR                      run the sandbox terminal
  scopecode sandbox status --dir DIR                    read saved configuration
  scopecode sandbox registration-demo                 run an offline local test form (host Chromium)
  scopecode sandbox doctor                             check QEMU and suggested resources
Create downloads the official Alpine ISO and signed guest packages, including
Chromium Headless Shell. An optional setup script runs in the guest as root once.
Normal boots do not have a network device or any host directory mounts.`;

function options(argv){
 let mode='wizard',i=0,result={};
 if(argv[0]&&!argv[0].startsWith('--')){mode=argv[0];i=1;}
 if(!['wizard','create','open','status','doctor','registration-demo','help'].includes(mode))throw Error('Unknown sandbox command. Try sandbox --help.');
 const valid=['dir','ram','cores','disk','setup','iso'];
 for(;i<argv.length;i++){
  const a=argv[i];if(a==='--help'||a==='-h')return {mode:'help',result:{}};
  const name=a.slice(2),value=argv[i+1];
  if(!a.startsWith('--')||!valid.includes(name)||!value||value.startsWith('--')||Object.hasOwn(result,name))throw Error('Invalid sandbox option: '+a);
  i++;
  if(['ram','cores','disk'].includes(name)){if(!/^\d+$/.test(value))throw Error('Numeric value required: '+a);result[name]=Number(value);}
  else result[name]=value;
 }
 return {mode,result};
}
function inspectDisk(dir){
 const {img}=checkBinaries();
 const r=spawnSync(img,['info','--output=json','-f','qcow2','scope.qcow2'],{cwd:dir,encoding:'utf8',timeout:9500,windowsHide:true,maxBuffer:1000000});
 if(r.status!==0)throw Error('VM disk is not a valid standalone QCOW2 image.');
 let o;try{o=JSON.parse(r.stdout);}catch{throw Error('Invalid disk inspection result.');}
 if(o.format!=='qcow2'||o['backing-filename']||o['full-backing-filename']||o['format-specific']?.data?.['data-file'])throw Error('External disk backing files are not permitted.');
}
const guestHelp='Commands: tools | run TOOL | view | register demo | click X Y | key KEY | stop';
function viewerBrowser(url){
 const cmd=hostBrowser();
 if(/headless-shell(?:\.exe)?$/i.test(cmd))throw Error('A graphical Chromium or Chrome is needed to open the window automatically.');
 if(process.platform==='linux'&&!process.env.DISPLAY&&!process.env.WAYLAND_DISPLAY)throw Error('No graphical display is available in this terminal.');
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'scope-view-'));
 const child=spawn(cmd,[...launchFlags,'--user-data-dir='+profile,'--new-window','--app='+url],{stdio:'ignore',windowsHide:false});
 const dispose=()=>{try{fs.rmSync(profile,{recursive:true,force:true,maxRetries:1});}catch{}};
 child.once('error',dispose);
 child.once('exit',dispose);
 return child;
}
async function open(dir){
 if(!process.stdin.isTTY)throw Error('Open the sandbox in an interactive terminal.');
 const locked=path.join(dir,'.scope-running');
 const lock=fs.openSync(locked,'wx',0o600);
 let vm=null,ui=null,browser=null,stopVM=null,input=null;
 const stop=new AbortController();
 const halt=()=>{stop.abort();if(vm&&!stopVM)stopVM=vm.stop();};
 process.on('SIGINT',halt);process.on('SIGTERM',halt);
 try{
  fs.writeFileSync(lock,String(process.pid));
  const m=readManifest(dir);inspectDisk(dir);
  vm=await launch(dir,m.resource);
  if(stop.signal.aborted){halt();return;}
  vm.child.once('exit',()=>stop.abort());
  console.log('Guest booting offline. Waiting for Alpine console…');
  await login(vm);
  input=createInterface({input:process.stdin,output:process.stdout});
  input.once('close',halt);input.on('SIGINT',halt);
  console.log('Sandbox ready. The display is off until you run view.');
  console.log(guestHelp);
  while(vm.child.exitCode===null&&!stop.signal.aborted){
   let line;try{line=await input.question('sandbox> ',{signal:stop.signal});}catch(e){if(stop.signal.aborted)break;throw e;}
   const [verb,...args]=line.trim().split(/\s+/);
   if(!verb)continue;
   try{
    if(verb==='stop'||verb==='exit'||verb==='quit')break;
    if(verb==='help'){console.log(guestHelp);continue;}
    if(verb==='tools'&&!args.length){for(const [id,[label]] of Object.entries(tools))console.log('  '+id+' — '+label);continue;}
    if(verb==='view'&&!args.length){
     if(!ui)ui=await panel(vm,dir);
     if(!browser||browser.exitCode!==null){
      try{browser=viewerBrowser(ui.url);}catch(e){console.log(e.message+' Open the URL manually in a separate window.');}
     }
     console.log('Private read-only display (keep the URL local): '+ui.url);
     continue;
    }
    if(verb==='run'&&args.length===1){console.log(await runGuestTool(vm,args[0])||'(no output)');continue;}
    if(verb==='register'&&args.join(' ')==='demo'){console.log(await runGuestTool(vm,'guest.registration.demo'));continue;}
    if(verb==='click'&&args.length===2&&args.every(x=>/^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(x))){await guestInput(vm,{type:'click',x:Number(args[0]),y:Number(args[1])});console.log('Guest click sent.');continue;}
    if(verb==='key'&&args.length===1){await guestInput(vm,{type:'key',key:args[0]});console.log('Guest key sent.');continue;}
    console.log(guestHelp);
   }catch(e){console.error(e.message);}
  }
 }catch(e){if(!stop.signal.aborted)throw e;}
 finally{
  process.removeListener('SIGINT',halt);process.removeListener('SIGTERM',halt);
  input?.removeListener('close',halt);input?.close();browser?.kill();
  try{if(ui)await ui.close();}
  finally{try{if(vm)await (stopVM||vm.stop());}finally{fs.closeSync(lock);fs.rmSync(locked,{force:true});}}
 }
}
export async function command(argv,{ask}){
 let {mode,result}=options(argv);
 if(mode==='help'){console.log(help);return 0;}
 if(mode==='registration-demo'){
  if(Object.keys(result).length)throw Error('registration-demo uses a built-in fixture and accepts no options.');
  localRegistration();return 0;
 }
 if(mode==='doctor'){
  const h=hardware(),{qemu,img}=checkBinaries();
  console.log('QEMU:',qemu,'| qemu-img:',img);
  console.log('Suggested guest:',h.ram+' MiB,',h.cores+' vCPU,',h.disk+' GiB sparse disk.');return 0;
 }
 if(mode==='wizard'){
  if(!process.stdin.isTTY)throw Error('Use sandbox create --dir DIR in non-interactive mode.');
  const h=hardware(),s=await ask('New sandbox folder (choose disk and path): ');
  if(!s?.trim())return 0;
  result.dir=s.trim().replace(/^"|"$/g,'');
  if(fs.existsSync(path.join(path.resolve(result.dir),'scope-sandbox.json')))mode='open';
  else{
   const setup=await ask('Optional guest setup .sh (Enter to skip): ');
   if(setup===null)return 0;
   if(setup.trim())result.setup=setup.trim().replace(/^"|"$/g,'');
   for(const [key,label] of [['ram','Guest RAM in MiB'],['cores','Guest vCPUs'],['disk','Sparse disk in GiB']]){
    const q=await ask(label+' ['+h[key]+']: ');
    if(q===null)return 0;
    if(q.trim()&&!/^\d+$/.test(q.trim()))throw Error('Invalid resource value.');
    result[key]=q.trim()?Number(q.trim()):h[key];
   }
   const res=await ask('Download Alpine and install Chromium inside this guest? [y/N] ');
   if(!res||!/^(y|yes|д|да)$/i.test(res.trim()))return 0;
   mode='create';
  }
 }
 if(!result.dir)throw Error('Choose a directory with --dir.');
 const dir=path.resolve(result.dir);
 if(mode==='status'){console.log(JSON.stringify(readManifest(dir),null,2));return 0;}
 if(mode==='create'){
  await provision(dir,result);
  console.log('Launch: scopecode sandbox open --dir '+JSON.stringify(dir));
  return 0;
 }
 if(Object.keys(result).some(k=>k!=='dir'))throw Error('Resource overrides are used only while creating the guest.');
 await open(dir);return 0;
}
