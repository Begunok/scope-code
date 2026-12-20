import fs from 'node:fs';
import path from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import os from 'node:os';
import {randomBytes} from 'node:crypto';
import {readNetworkSettings,parseHttpTarget} from './settings.mjs';
import {createInterface} from 'node:readline/promises';
import {fileURLToPath} from 'node:url';
import {provision,readManifest,login,guestScript} from './provision.mjs';
import {launch,checkBinaries,hardware,diskChoice,diskHint,freeGiB,terminalText,termuxStorage} from './qemu.mjs';
import {isAndroidHost,termuxFilesRoot} from '../platform.mjs';
import {panel,guestInput,runGuestTool,tools} from './panel.mjs';
import {guestDecision,storedGuestMode,parseGuestOperation,describeGuestDecision,guestToolCategory} from './classifier.mjs';
export {guestDecision};
export const guestMode=storedGuestMode;
import {hostBrowser,launchFlags,localRegistration} from './registration.mjs';

const help=`Scope Code sandbox (QEMU x86_64, default offline)
  scopecode sandbox                                    interactive setup prompt
  scopecode sandbox create --dir DIR [--iso ISO] [--setup SCRIPT]
       [--ram MIB] [--cores N] [--disk GIB]
  scopecode sandbox open --dir DIR [--public-web]       run sandbox; optional public HTTP/HTTPS for this session
  scopecode sandbox status --dir DIR                    read saved configuration
  scopecode sandbox registration-demo                 run an offline local test form (host Chromium)
  scopecode sandbox settings --dir DIR [COMMAND]       inspect firewall and secret names
  scopecode sandbox network --dir DIR [MODE]          Offline / Allowlist / Public Web
  scopecode sandbox http --dir DIR [GET|HEAD] URL      approved HTTPS fetch, from terminal only
  scopecode sandbox doctor                             check QEMU and suggested resources
  scopecode sandbox policy MODE [--public-web] ACTION  preview a permission decision without starting QEMU
Create downloads the official Alpine ISO and signed guest packages, including
Chromium Headless Shell, Node.js/npm and Python/pip. An optional setup script runs in the guest as root once.
Normal boots are offline. Public Web never mounts host folders and is opt-in per session.`;

function options(argv){
 let mode='wizard',i=0,result={};
 if(argv[0]&&!argv[0].startsWith('--')){mode=argv[0];i=1;}
 if(!['wizard','create','open','status','doctor','registration-demo','help'].includes(mode))throw Error('Unknown sandbox command. Try sandbox --help.');
 const valid=['dir','ram','cores','disk','setup','iso'];
 for(;i<argv.length;i++){
  const a=argv[i];if(a==='--public-web'&&mode==='open'&&!result.publicWeb){result.publicWeb=true;continue;}if(a==='--help'||a==='-h')return {mode:'help',result:{}};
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
const guestHelp='Commands: tools | run TOOL | view [link] | register demo | click X Y | key KEY | permissions | network | settings | http | stop';
const levels=new Set(['ask','auto','full']);
const levelName={ask:'Ask always',auto:'Automatic classifier',full:'Full access (allowlisted guest actions only)'};
const yes=x=>typeof x==='string'&&/^(?:y|yes|д|да)$/i.test(x.trim());
export async function executeGuestAction(vm,mode,request,{ask,tool=runGuestTool,input=guestInput,active=()=>true}={}){
 const publicWeb=vm?.guestWeb===true;
 const decision=guestDecision(mode,request,{publicWeb});
 const {operation,label,confirm,reason}=decision;
 if(!active())return {ran:false};
 if(confirm&&(!ask||!yes(await ask('Allow once in the '+(publicWeb?'Public Web-enabled guest':'offline guest')+': '+label+'? '+reason+' [y/N] '))))return {ran:false};
 if(!active()||(vm?.guestWeb===true)!==publicWeb)return {ran:false};
 if(operation.type==='tool')return {ran:true,text:await tool(vm,operation.id)||'(no output)'};
 await input(vm,operation);
 return {ran:true,text:operation.type==='key'?'Guest key sent.':'Guest click sent.'};
}
async function permissionMenu(args,mode,ask,{publicWeb=false}={}){
 if(args[0]==='check'){
  const request=parseGuestOperation(args.slice(1));
  if(!request)throw Error('Use permissions check run TOOL, key KEY, click X Y, or register demo.');
  console.log(describeGuestDecision(guestDecision(mode,request,{publicWeb}))+' Nothing ran.');
  return mode;
 }
 if(args.length>1||args.length===1&&!levels.has(args[0])&&args[0]!=='status'){
  console.log('Usage: permissions [ask|auto|full|status|check ACTION]');return mode;
 }
 if(args[0]==='status'){
  console.log('Guest permissions: '+levelName[mode]);return mode;
 }
 let picked=args[0];
 if(!picked){
  console.log('Guest permissions (current: '+levelName[mode]+')');
  console.log('  1 Ask always\n  2 Automatic classifier\n  3 Full access (bounded to this guest)');
  const choice=String(await ask('Choose a mode [Enter to keep current]: ')).trim();
  picked=/^[1-3]$/.test(choice)?['ask','auto','full'][Number(choice)-1]:null;
  if(!picked)return mode;
 }
 if(picked==='full'&&mode!=='full'){
  console.log('Full access skips ordinary approvals in THIS session. Private workspace reads and Public Web input still ask.');
  console.log('No host shell, host folders, or external registration. Network has a separate opt-in.');
  if(!yes(await ask('Activate Full access for this guest session? [y/N] '))){
   console.log('Unchanged: '+levelName[mode]);return mode;
  }
 }
 console.log('Guest permissions: '+levelName[picked]);
 return picked;
}
function nativeViewer(url){
 const python=process.env.SCOPE_VIEW_PYTHON||'python3';
 const checked=spawnSync(python,['-c','import tkinter'],{stdio:'ignore',timeout:4000,windowsHide:true});
 if(checked.status!==0)throw Error('Python Tk is not installed for the native viewer.');
 const script=fileURLToPath(new URL('./viewer-native.py',import.meta.url));
 const child=spawn(python,[script],{stdio:['pipe','ignore','ignore'],windowsHide:false});
 child.on('error',()=>{});
 child.stdin.on('error',()=>{});
 child.stdin.end(url+'\n');
 return child;
}
function viewerBrowser(url){
 if(isAndroidHost()){
  const root=termuxFilesRoot();
  if(!root)throw Error('Use the native Termux Node package to open the viewer.');
  const browser=path.join(root,'usr','bin','termux-open-url');
  fs.accessSync(browser,fs.constants.X_OK);
  const child=spawn(browser,[url],{stdio:'ignore'});
  child.once('error',()=>console.error('Android could not open the display. Use view link to open it manually.'));
  child.once('exit',code=>{if(code)console.error('Android could not open the display. Use view link to open it manually.');});
  return child;
 }
 if(process.platform==='linux'&&!process.env.DISPLAY&&!process.env.WAYLAND_DISPLAY)throw Error('No graphical display is available in this terminal.');
 if(process.env.SCOPE_VIEW_NATIVE==='1')return nativeViewer(url);
 if(process.platform==='linux'&&!process.env.SCOPE_VIEW_CHROMIUM){try{return nativeViewer(url);}catch{}}
 let cmd;
 try{cmd=hostBrowser({graphical:true});}
 catch(error){if(process.platform==='linux')return nativeViewer(url);throw error;}
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'scope-view-'));
 const child=spawn(cmd,[...launchFlags,'--user-data-dir='+profile,'--new-window','--app='+url],{stdio:'ignore',windowsHide:false});
 const dispose=()=>{try{fs.rmSync(profile,{recursive:true,force:true,maxRetries:1});}catch{}};
 child.once('error',dispose);
 child.once('exit',dispose);
 return child;
}
async function open(dir,profile,{publicWeb,ask}={}){
 if(!process.stdin.isTTY)throw Error('Open the sandbox in an interactive terminal.');
 const locked=path.join(dir,'.scope-running');
 const lock=fs.openSync(locked,'wx',0o600);
 let vm=null,ui=null,browser=null,stopVM=null,input=null,web=null;
 const stop=new AbortController();
 const halt=()=>{stop.abort();if(vm&&!stopVM)stopVM=vm.stop();};
 process.on('SIGINT',halt);process.on('SIGTERM',halt);
 try{
  fs.writeFileSync(lock,String(process.pid));
  const m=readManifest(dir);inspectDisk(dir);
  let bridge={};
  if(publicWeb){
   const policy=readNetworkSettings(dir);
   if(policy.network!=='public-web')throw Error('Select Public Web in sandbox network settings first.');
   if(!yes(await ask('Enable Public Web (HTTP/HTTPS only, no host or LAN) for this VM session? [y/N] ')))return;
   if(stop.signal.aborted)return;
   const {startGuestWebProxy}=await import('./web-proxy.mjs');
   const token=randomBytes(32).toString('base64url');
   web=await startGuestWebProxy({block:policy.block,token});bridge={webPort:web.port,webToken:token};
  }
  vm=await launch(dir,m.resource,bridge);

  if(stop.signal.aborted){halt();return;}
  vm.child.once('exit',()=>stop.abort());
  console.log(web?'Guest booting with a restricted Public Web bridge…':'Guest booting offline. Waiting for Alpine console…');
  await login(vm,isAndroidHost()?240000:105000);
  if(web){
   await guestScript(vm,'set -eu; ip link set eth0 up; ip address replace 10.0.2.15/24 dev eth0');
   vm.guestWeb=true;
  }

  input=createInterface({input:process.stdin,output:process.stdout});
  input.once('close',halt);input.on('SIGINT',halt);
  console.log('Sandbox ready. The display is off until you run view.');
  const preferred=profile?.get?.('permissions');
  let permission=guestMode(preferred);
  const question=prompt=>input.question(prompt,{signal:stop.signal});
  const execute=async request=>{
   const result=await executeGuestAction(vm,permission,request,{ask:question,active:()=>!stop.signal.aborted&&vm.child.exitCode===null});
   console.log(result.ran?result.text:'Not approved; nothing ran.');
  };
  console.log(guestHelp);
  console.log('Guest permissions: '+levelName[permission]+(preferred==='full'?' (saved Full access requires session activation)':''));
  while(vm.child.exitCode===null&&!stop.signal.aborted){
   let line;try{line=await question('sandbox> ');}catch(e){if(stop.signal.aborted)break;throw e;}
   const [verb,...args]=line.trim().split(/\s+/);
   if(!verb)continue;
   try{
    if(verb==='stop'||verb==='exit'||verb==='quit')break;
    if(verb==='help'){console.log(guestHelp);continue;}
    if(verb==='permissions'){permission=await permissionMenu(args,permission,question,{publicWeb:vm.guestWeb===true});continue;}
    if(verb==='fetch'&&args.length===1){
     if(!vm.guestWeb)throw Error('Guest Public Web is off. Restart with --public-web and approve.');
     const url=parseHttpTarget(args[0]).href;
     if(!yes(await question('Fetch text from '+new URL(url).hostname+' inside this guest? [y/N] ')))continue;
     const q="'"+url.replaceAll("'","'\\''")+"'";
     const fetched=await guestScript(vm,`set -eu; f=\$(mktemp); trap 'rm -f "\$f"' EXIT; curl -fsS --max-time 12 --max-filesize 65536 --proto '=https' -- ${q} >"\$f"; head -c 12000 "\$f"`,15000,{allowFailure:true});
     console.log(fetched.output.replace(/[^\P{C}\n\t]/gu,'')||'(empty response or denied)');continue;
    }
    if(verb==='settings'||verb==='http'||verb==='network'){
     const {settingsCommand,httpCommand}=await import('./settings.mjs');
     await (verb==='http'?httpCommand:settingsCommand)(dir,verb==='network'?['network',...args]:args,{ask:question,log:console.log});
     if(web&&verb!=='http'){
      await web.close();web=null;vm.guestWeb=false;
      console.log('Guest web session stopped after settings access. Reopen to apply a new policy.');
     }
     continue;
    }
    if(verb==='tools'&&!args.length){for(const [id,[label]] of Object.entries(tools))console.log('  '+id+' ['+guestToolCategory(id)+'] — '+label);continue;}
    if(verb==='view'&&(!args.length||args.join(' ')==='link')){
     if(!ui)ui=await panel(vm,dir);
     if(args.length){console.log('Private read-only display (keep local): '+ui.url);continue;}
     if(!browser||browser.exitCode!==null||browser.signalCode!==null){
      try{browser=viewerBrowser(ui.url);}
      catch(e){console.log(terminalText(e.message)+' Open privately in a separate window: '+ui.url);continue;}
     }
     console.log('Private read-only display opened in a separate window.');
     continue;
    }
    const operation=parseGuestOperation([verb,...args]);
    if(operation){await execute(operation);continue;}
    console.log(guestHelp);
   }catch(e){console.error(terminalText(e.message));}
  }
 }catch(e){if(!stop.signal.aborted)throw e;}
 finally{
  process.removeListener('SIGINT',halt);process.removeListener('SIGTERM',halt);
  input?.removeListener('close',halt);input?.close();browser?.kill();
  try{if(ui)await ui.close();}
  finally{try{if(vm)await (stopVM||vm.stop());}finally{try{if(web)await web.close();}finally{fs.closeSync(lock);fs.rmSync(locked,{force:true});}}}
 }
}
export async function command(argv,{ask,profile}){
 if(argv[0]==='policy'){
  const [,mode,...words]=argv;
  if(['-h','--help'].includes(mode)){
   console.log('Usage: scopecode sandbox policy ask|auto|full [--public-web] ACTION');
   console.log('ACTION: run TOOL | key KEY | click X Y | register demo. This is a preview only.');
   return 0;
  }
  if(!levels.has(mode))throw Error('Use sandbox policy ask|auto|full [--public-web] ACTION.');
  const publicWeb=words[0]==='--public-web';
  const request=parseGuestOperation(publicWeb?words.slice(1):words);
  if(!request)throw Error('Use run TOOL, key KEY, click X Y, or register demo.');
  console.log(describeGuestDecision(guestDecision(mode,request,{publicWeb}))+' Nothing ran.');
  return 0;
 }
 const android=isAndroidHost();
 if(['settings','http','network'].includes(argv[0])){
  if(argv[1]!=='--dir'||!argv[2])throw Error('Usage: scopecode sandbox '+argv[0]+' --dir DIR [COMMAND]');
  const dir=path.resolve(argv[2]);if(android)termuxStorage(dir);readManifest(dir);
  const {settingsCommand,httpCommand}=await import('./settings.mjs');
  const args=argv[0]==='network'?['network',...argv.slice(3)]:argv.slice(3);
  if(argv[0]!=='http'&&fs.existsSync(path.join(dir,'.scope-running'))&&
     !['show','help','--help'].includes(args[0]??'show')){
   throw Error('Change network policy inside the running sandbox terminal, or stop the VM first.');
  }
  const result=await (argv[0]==='http'?httpCommand:settingsCommand)(dir,args,{ask:process.stdin.isTTY?ask:undefined,log:console.log});
  return typeof result==='number'?result:0;
 }
 let {mode,result}=options(argv);
 if(mode==='help'){console.log(help);return 0;}
 if(mode==='registration-demo'){
  if(android)throw Error('The host Chromium demo is not supported on Termux. Use register demo inside the Scope guest instead.');
  if(Object.keys(result).length)throw Error('registration-demo uses a built-in fixture and accepts no options.');
  localRegistration();return 0;
 }
 if(mode==='doctor'){
  const h=hardware(),{qemu,img}=checkBinaries();
  console.log('QEMU:',qemu,'| qemu-img:',img);
  console.log('Suggested guest:',h.ram+' MiB,',h.cores+' vCPU,',h.disk+' GiB sparse disk.');
  if(android)console.log('Termux: the x86-64 guest uses software emulation. Keep VM files in Termux $HOME.');return 0;
 }
 if(mode==='wizard'){
  if(!process.stdin.isTTY)throw Error('Use sandbox create --dir DIR in non-interactive mode.');
  const h=hardware(),kind=await ask('Create a new sandbox or open an existing one? [C/o] ');
  if(kind===null)return 0;
  if(/^o(?:pen)?$/i.test(kind.trim())){
   const selected=await ask('Existing sandbox storage folder (Enter to cancel): ');
   if(!selected?.trim())return 0;
   result.dir=selected.trim().replace(/^"|"$/g,'');mode='open';
  }else{
   if(kind.trim()&&!/^c(?:reate)?$/i.test(kind.trim()))throw Error('Choose C to create or O to open.');
   const size=await ask('Virtual disk size in GiB '+diskHint()+' [Enter = '+h.disk+']: ');
   if(size===null)return 0;
   result.disk=diskChoice(size);
   const selected=await ask('New sandbox storage folder (Enter to cancel): ');
   if(!selected?.trim())return 0;
   result.dir=selected.trim().replace(/^"|"$/g,'');
   const free=freeGiB(result.dir);if(free!==null)console.log('Host free space: '+free.toFixed(1)+' GiB. Sparse disk grows with use.');
   const setup=await ask('Optional guest setup .sh (Enter to skip): ');
   if(setup===null)return 0;
   if(setup.trim())result.setup=setup.trim().replace(/^"|"$/g,'');
   for(const [key,label] of [['ram','Guest RAM in MiB'],['cores','Guest vCPUs']]){
    const q=await ask(label+' ['+h[key]+']: ');
    if(q===null)return 0;
    if(q.trim()&&!/^\d+$/.test(q.trim()))throw Error('Invalid resource value.');
    result[key]=q.trim()?Number(q.trim()):h[key];
   }
   const res=await ask('Install Alpine and the starter packages inside this guest? [y/N] ');
   if(!res||!/^(y|yes|д|да)$/i.test(res.trim()))return 0;
   mode='create';
  }

 }
 if(!result.dir)throw Error('Choose a directory with --dir.');
 const dir=path.resolve(result.dir);
 if(android)termuxStorage(dir);
 if(mode==='status'){console.log(JSON.stringify(readManifest(dir),null,2));return 0;}
 if(mode==='create'){
  await provision(dir,result);
  console.log('Launch: scopecode sandbox open --dir '+JSON.stringify(dir));
  return 0;
 }
 if(Object.keys(result).some(k=>k!=='dir'&&k!=='publicWeb'))throw Error('Resource overrides are used only while creating the guest.');
 await open(dir,profile,{publicWeb:result.publicWeb,ask});return 0;
}
