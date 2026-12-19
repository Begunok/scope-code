import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {provision,readManifest,login} from './provision.mjs';
import {launch,checkBinaries,hardware} from './qemu.mjs';
import {panel} from './panel.mjs';

const help=`Scope Code sandbox (QEMU x86_64, default offline)
  scopecode sandbox                                    interactive setup prompt
  scopecode sandbox create --dir DIR [--iso ISO] [--setup SCRIPT]
       [--ram MIB] [--cores N] [--disk GIB]
  scopecode sandbox open --dir DIR                      run the private panel
  scopecode sandbox status --dir DIR                    read saved configuration
  scopecode sandbox doctor                             check QEMU and suggested resources
Create downloads the official Alpine ISO and signed guest packages, including
Chromium Headless Shell. An optional setup script runs in the guest as root once.
Normal boots do not have a network device or any host directory mounts.`;

function options(argv){
 let mode='wizard',i=0,result={};
 if(argv[0]&&!argv[0].startsWith('--')){mode=argv[0];i=1;}
 if(!['wizard','create','open','status','doctor','help'].includes(mode))throw Error('Unknown sandbox command. Try sandbox --help.');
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
async function open(dir,profile){
 const locked=path.join(dir,'.scope-running');
 const lock=fs.openSync(locked,'wx',0o600);
 let vm=null,ui=null;
 try{
  fs.writeFileSync(lock,String(process.pid));
  const m=readManifest(dir);inspectDisk(dir);
  vm=await launch(dir,m.resource);
  console.log('Guest booting offline. Waiting for Alpine console…');
  await login(vm);
  ui=await panel(vm,dir,{profile,resource:m.resource});
  console.log('Press Ctrl+C here or Stop VM in the panel to end this session.');
  await new Promise(ok=>{process.once('SIGINT',ok);process.once('SIGTERM',ok);vm.child.once('exit',ok);});
 }finally{
  if(ui)await ui.close();
  else if(vm)await vm.stop();
  fs.closeSync(lock);fs.rmSync(locked,{force:true});
 }
}
export async function command(argv,{ask,profile}){
 let {mode,result}=options(argv);
 if(mode==='help'){console.log(help);return 0;}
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
 await open(dir,profile);return 0;
}
