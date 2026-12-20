#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {Writable} from 'node:stream';
import {createInterface} from 'node:readline';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {configPath,lookup,saveFile,Profile} from '../lib/config.mjs';
import {animate,loadingOnly} from '../lib/intro.mjs';
import {run} from '../lib/tui.mjs';
import {clean} from '../lib/input.mjs';
import {ScopeError,checkInstallArchive} from '../lib/diagnostics.mjs';
import {clipboardBackends} from '../lib/clipboard.mjs';
import {providerPresets,providerPreset,authorizeOpenRouter} from '../lib/providers.mjs';
import {chooseProject,pickWindowsProject} from '../lib/project.mjs';
import {androidSandboxNotice,isAndroidHost,platformLabel} from '../lib/platform.mjs';

export const VERSION=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8')).version;
const HELP=`Usage: scopecode [--root DIRECTORY] [--plain] [--intro | --no-intro]
Scope Code terminal coding harness
  sandbox       Private Alpine VM and its separate view (sandbox --help)
  skills        Manage local SKILL.md files
  providers     List, configure, or sign in to a model provider
  workflows     List, search, or print an offline workflow draft
  dev           Run an offline, read-only project utility
  tools         List or search local utilities
  tool GROUP:ID Run a local utility (--stdin for UTF-8 input)
  update        Check for a release; --apply updates a global install
  --root DIR    Choose project directory
  --project     Prompt for a project folder
  --pick-project  Open the native Windows folder picker
  --setup-sandbox       Open the optional sandbox setup wizard
  --sandbox-dir DIR     Set up a guest during startup; hold loading at 60%
  --sandbox-disk GIB    Size of a new sparse guest disk (4–100 GiB; recommended 8)
  --sandbox-iso FILE    Use the verified Alpine ISO instead of downloading it
  --sandbox-setup FILE  Run a setup script inside the guest during installation
  --model ID    Model for this launch only
  --effort L    default, low, medium or high
  --mode NAME   Select an existing mode for this launch
  --context-bytes N  Cap text input for this launch
  --no-auto-context  Disable automatic file selection this launch
  --plain       Use the simple offline shell
  --intro       Play the intro once
  --no-intro    Skip the intro once
  --doctor      Show platform and available clipboard adapters
  --archive FILE  With --doctor, check a downloaded .tgz without installing
  --version     Print version
  --help        Show help`;

const inputError=message=>new ScopeError('INPUT_OPTION',message);
const reportError=error=>console.error(error instanceof ScopeError?'['+error.code+'] '+error.message:'Scope Code: '+clean(error?.message??'Unexpected error.'));
function args(a){const out={root:process.cwd()};for(let i=0;i<a.length;i++){const k=a[i];
 if(k==='-h'||k==='--help')out.help=true;
 else if(k==='--version')out.version=true;
 else if(k==='--doctor')out.doctor=true;
 else if(k==='--archive'){const value=a[++i];if(!value||value.startsWith('--'))throw inputError('--archive needs a file path.');if(out.archive!==undefined)throw inputError('Specify --archive only once.');out.archive=value;}
 else if(k==='--plain')out.plain=true;
 else if(k==='--intro'||k==='--no-intro'){const intro=k==='--intro';if(out.intro!==undefined&&out.intro!==intro)throw Error('--intro and --no-intro cannot be used together.');out.intro=intro;}
 else if(k==='--no-auto-context')out.auto_context=false;
 else if(k==='--setup-sandbox')out.ask_sandbox=true;
 else if(k==='--project')out.ask_project=true;
 else if(k==='--pick-project')out.pick_project=true;
 else if(['--sandbox-dir','--sandbox-disk','--sandbox-iso','--sandbox-setup'].includes(k)){
  const v=a[i+1];if(!v||v.startsWith('--'))throw Error(k+' requires a path.');
  const key=k.slice(2).replace('-','_');if(out[key])throw Error('Duplicate option: '+k);
  out[key]=v;i++;
 }
 else if(['--model','--effort','--mode','--context-bytes'].includes(k)){
  const val=a[i+1];if(!val||val.startsWith('--'))throw Error(k+' requires a value.');
  i++;
  if(k==='--model'){if(val.length>300||/\p{C}/u.test(val))throw Error('Invalid model ID.');out.model=val;}
  if(k==='--effort'){if(!['default','low','medium','high'].includes(val))throw Error('Effort must be default, low, medium or high.');out.effort=val;}
  if(k==='--mode'){if(!/^[a-z][a-z0-9_-]{0,23}$/.test(val))throw Error('Invalid mode name.');out.mode=val;}
  if(k==='--context-bytes'){const n=/^\d+$/.test(val)?Number(val):NaN;if(!Number.isInteger(n)||n<1024||n>240000)throw Error('Context limit must be between 1024 and 240000 bytes.');out.context_bytes=n;}
 }
 else if(k==='--root'){if(!a[i+1]||a[i+1].startsWith('--'))throw inputError('--root needs a directory.');out.root=a[++i];out.root_set=true;}
 else if(k.startsWith('--root=')){out.root=k.slice(7);out.root_set=true;if(!out.root)throw Error('--root requires a directory.');}
 else throw inputError('Unknown option. Run scopecode --help.');
 }if(out.archive!==undefined&&!out.doctor)throw inputError('--archive requires --doctor.');
 if(Number(Boolean(out.root_set))+Number(Boolean(out.ask_project))+Number(Boolean(out.pick_project))>1)throw Error('Choose one of --root, --project or --pick-project.');
 if(out.ask_sandbox&&out.sandbox_dir)throw Error('Choose either --setup-sandbox or --sandbox-dir.');
 if((out.sandbox_iso||out.sandbox_setup||out.sandbox_disk)&&!out.sandbox_dir&&!out.ask_sandbox)throw Error('Sandbox install options require --sandbox-dir or --setup-sandbox.');return out;}
function ask(text){return new Promise(resolve=>{const r=createInterface({input:process.stdin,output:process.stdout});let complete=false;const finish=v=>{if(complete)return;complete=true;r.close();process.stdin.pause();resolve(v);};r.once('SIGINT',()=>finish(null));r.once('close',()=>finish(null));r.question(text,finish);});}
function askSecret(prompt){
 return new Promise(resolve=>{
  process.stdout.write(prompt);
  const quiet=new Writable({write(_chunk,_enc,next){next();}});
  const r=createInterface({input:process.stdin,output:quiet,terminal:true,historySize:0});
  let settled=false;
  const end=value=>{if(settled)return;settled=true;r.close();process.stdin.pause();process.stdout.write('\n');resolve(value);};
  r.once('SIGINT',()=>end(null));r.once('close',()=>end(null));
  r.question('',end);
 });
}
async function askDisk(){
 const {diskChoice,diskHint,DISK_RECOMMENDED}=await import('../lib/sandbox/qemu.mjs');
 for(;;){
  const reply=await ask('Virtual disk size in GiB '+diskHint()+' [Enter = '+DISK_RECOMMENDED+']: ');
  if(reply===null)return null;
  try{return diskChoice(reply);}catch(e){console.log(e.message);}
 }
}
async function shell(){console.log('Scope Code  '+VERSION+'\nOffline preview. Type help to see commands.');while(true){const q=await ask('scope> ');if(q===null)return;const cmd=q.trim().toLowerCase();if(cmd==='exit'||cmd==='quit')return;if(cmd==='help')console.log('Commands: help, status, intro, exit');else if(cmd==='status')console.log('Offline. No API requests. No project files read.');else if(cmd==='intro')await animate();else if(cmd==='intro on'||cmd==='intro off')console.log('Use --no-intro to skip the animation for one launch.');else if(cmd)console.log('Unknown command. Type help.');}}
export async function main(argv=process.argv.slice(2),providerSession){
 if(argv[0]==='tools'||argv[0]==='tool'){
  try{
   const {listLocalTools,localSelection,localToolHelp,runLocalTool,readToolInput,LOCAL_GROUPS}=await import('../lib/tools-local.mjs');
   if(argv[0]==='tools'){
    const [action='list',first,...rest]=argv.slice(1);
    if(['--help','-h'].includes(action))console.log('Tools: list [GROUP] | groups | search QUERY | help GROUP:ID');
    else if(action==='groups'&&!first)console.log(LOCAL_GROUPS.join('\n'));
    else if(action==='help'&&first&&!rest.length)console.log(await localToolHelp(first));
    else if((action==='list'&&!rest.length)||(action==='search'&&first)){
     const catalog=await listLocalTools(action==='list'?first:undefined);
     const rows=localSelection(catalog,action==='search'?[first,...rest].join(' '):'');
     console.log(rows.length?rows.map(t=>t.key.padEnd(27)+' '+t.summary).join('\n'):'No matching tools.');
    }else throw Error('Run scopecode tools --help for usage.');
    return 0;
   }
   let rest=argv.slice(1),root=process.cwd();
   if(rest[0]==='--root'){
    if(rest.length<3||rest[1].startsWith('--'))throw Error('Use scopecode tool --root DIRECTORY GROUP:ID [arguments].');
    root=rest[1];rest=rest.slice(2);
   }
   const [key,...raw]=rest;
   if(!key||key==='--help'||key==='-h'){
    console.log('Usage: scopecode tool [--root DIRECTORY] GROUP:ID [--stdin] [--] [ARG …]');return key?0:2;
   }
   const pipe=raw[0]==='--stdin';
   if(pipe)raw.shift();
   if(raw[0]==='--')raw.shift();
   if(pipe&&process.stdin.isTTY)throw Error('--stdin expects piped UTF-8 input.');
   root=fs.realpathSync(root);
   if(!fs.statSync(root).isDirectory())throw Error('Project root must be a directory.');
   const output=await runLocalTool(key,raw,{root,input:pipe?await readToolInput(process.stdin):null});
   if(process.stdout.isTTY){const display=clean(output);process.stdout.write(display.endsWith('\n')?display:display+'\n');}
   else process.stdout.write(output);
   return 0;
  }catch(e){reportError(e);return 2;}
 }
 if(argv[0]==='update'){
  try{
   const {updateCommand}=await import('../lib/update.mjs');
   return await updateCommand(argv.slice(1),{version:VERSION,entry:process.argv[1],ask});
  }catch(e){reportError(e);return 1;}
 }
 if(argv[0]==='workflows'){
  try{
   const {WORKFLOW_CATEGORIES,searchWorkflows,getWorkflow,formatWorkflow}=await import('../lib/workflow-catalog.mjs');
   const [action='list',first,...rest]=argv.slice(1);
   if(action==='--help'||action==='-h'){
    console.log('Workflows: list | categories | search QUERY | show ID | draft ID [TASK]');
   }else if(action==='categories'&&!first)console.log(WORKFLOW_CATEGORIES.join('\n'));
   else if((action==='list'&&!first)||(action==='search'&&first)){
    const query=[first,...rest].filter(Boolean).join(' ');
    const rows=searchWorkflows(query);
    console.log(rows.length?rows.map(x=>x.id+'  ['+x.category+']  '+x.title).join('\n'):'No matching workflows.');
   }else if(((action==='show'&&rest.length===0)||action==='draft')&&first){
    const selected=getWorkflow(first);
    if(!selected)throw Error('Unknown workflow. Run scopecode workflows list.');
    console.log(formatWorkflow(selected,rest.join(' ')));
   }else throw Error('Run scopecode workflows --help for usage.');
   return 0;
  }catch(e){reportError(e);return 2;}
 }
 if(argv[0]==='dev'){
  try{
   const {runDevCommand}=await import('../lib/dev-commands.mjs');
   let rest=argv.slice(1),project=process.cwd();
   if(rest[0]==='--root'){
    if(!rest[1]||rest[1].startsWith('--'))throw Error('Use scopecode dev --root DIRECTORY [UTILITY].');
    project=rest[1];rest=rest.slice(2);
   }
   if(rest[0]==='--help'||rest[0]==='-h')rest=[];
   const root=fs.realpathSync(project);
   if(!fs.statSync(root).isDirectory())throw Error('Project root must be a directory.');
   console.log(clean(await runDevCommand(rest.join(' '),{root,profile:new Profile(configPath())})));
   return 0;
  }catch(e){reportError(e);return 2;}
 }
 const android=isAndroidHost();
 if(argv[0]==='skills'){
  try{const {skillsCommand}=await import('../lib/skills.mjs');return await skillsCommand(argv.slice(1),{profilePath:configPath(),ask});}
  catch(e){console.error('Scope skills: '+clean(e.message));return 1;}
 }
 if(argv[0]==='providers'){
  try{
   const [action,id,...rest]=argv.slice(1);
   if(!action||['list','--help','-h'].includes(action)){
    console.log('Providers: list | use ID [HTTPS_ENDPOINT] | login openrouter [LAUNCH_FLAGS]');
    for(const p of Object.values(providerPresets))console.log('  '+p.id+'  '+p.name+'  '+p.keyEnv);
    return 0;
   }
   if(action==='use'&&id&&rest.length<=1){
    const p=providerPreset(id,rest[0]),profile=new Profile(configPath());
    profile.set('endpoint',p.endpoint);
    console.log('Provider: '+p.name+' | Set the model with /model | Key environment: '+p.keyEnv);
    return 0;
   }
   if(action==='login'&&id==='openrouter'){
    if(!process.stdin.isTTY||!process.stdout.isTTY)throw Error('OpenRouter sign-in needs an interactive terminal.');
    const opts=args(rest); // Validate flags before opening the authorization flow.
    if(opts.help||opts.version||opts.doctor)return await main(rest);
    const session=await authorizeOpenRouter({ask:askSecret});
    if(!session)return 0;
    const profile=new Profile(configPath());profile.set('endpoint',providerPreset(id).endpoint);
    return await main(rest,session);
   }
   throw Error('Use providers list, providers use ID, or providers login openrouter.');
  }catch(e){console.error('Scope provider: '+clean(e.message));return 1;}
 }
 if(argv[0]==='sandbox'){
  try{const {command}=await import('../lib/sandbox/entry.mjs');return await command(argv.slice(1),{ask,profile:new Profile(configPath())});}catch(e){console.error('Scope sandbox: '+clean(e.message));return 1;}}
 let opts;try{opts=args(argv);}catch(e){reportError(e instanceof ScopeError?e:inputError(clean(e.message)));return 2;}if(opts.help){console.log(HELP);return 0;}if(opts.version){console.log('scopecode '+VERSION);return 0;}
 if(opts.doctor){
  const adapters=clipboardBackends();
  console.log('Scope Code '+VERSION+' | '+platformLabel()+' '+process.arch+' | Node '+process.version);
  console.log('Clipboard adapters: '+(adapters.join(', ')||'none detected; terminal text paste still available'));
  if(android)console.log(androidSandboxNotice);
  console.log('Diagnostics did not read the clipboard or use the network.');
  if(opts.archive!==undefined){
   try{console.log('Archive: readable ('+checkInstallArchive(opts.archive)+' bytes). Package contents were not checked.');}
   catch(e){reportError(e);return 2;}
  }
  return 0;
 }
 try{if(!fs.statSync(opts.root).isDirectory())throw Error();}catch{reportError(new ScopeError('INPUT_PROJECT','Project folder is unavailable. Use --root with an existing, accessible directory.'));return 2;}
 if(!process.stdin.isTTY||!process.stdout.isTTY){console.log('Scope Code '+VERSION+' (interactive terminal required)');return 0;}
 const p=configPath(),saved=lookup(p);
 const intro=opts.intro??(!opts.plain&&process.env.TERM!=='dumb');
 const firstLaunch=opts.intro===undefined&&intro&&saved.setup_seen!==true&&typeof saved.intro!=='boolean';
 let offerSetup=opts.ask_sandbox;
 if(firstLaunch){console.log('Scope Code  /  First launch');offerSetup=true;}
 if(!opts.sandbox_dir&&offerSetup){
  const answer=await ask('Install an offline sandbox during startup? [y/N] ');
  if(answer===null)return 0;
  if(/^(?:y|yes|д|да)$/i.test(answer.trim())){
   const {diskChoice}=await import('../lib/sandbox/qemu.mjs');
   const disk=opts.sandbox_disk===undefined?await askDisk():diskChoice(opts.sandbox_disk);
   if(disk===null)return 0;
   for(;;){
    const raw=await ask('New sandbox storage folder (Enter to skip): ');
    if(raw===null)return 0;
    const chosen=raw.trim().replace(/^"|"$/g,'');
    if(!chosen)break;
    const folder=path.resolve(chosen);
    let usable;
    try{usable=fs.readdirSync(folder).length===0;}catch(e){if(e.code==='ENOENT')usable=true;else console.log('Cannot use that folder: '+clean(e.message));}
    if(!usable){console.log('Choose a new or empty folder. Existing files will not be overwritten.');continue;}
    opts.sandbox_dir=folder;opts.sandbox_disk=String(disk);break;
   }
  }
 }
 if(opts.pick_project){
  const selected=pickWindowsProject({start:opts.root});
  if(!selected){console.log('No project folder selected.');return 0;}
  opts.root=selected;
 }else if(opts.ask_project||(firstLaunch&&!opts.sandbox_dir&&!opts.root_set)){
  const selected=await chooseProject({ask,start:opts.root});
  if(!selected)return 0;
  opts.root=selected;
 }
 let installSandbox;
 if(opts.sandbox_dir){
  const dir=path.resolve(opts.sandbox_dir);
  const {diskChoice,freeGiB,termuxStorage}=await import('../lib/sandbox/qemu.mjs');
  if(android)termuxStorage(dir);
  const existing=fs.existsSync(path.join(dir,'scope-sandbox.json'));
  let disk;
  if(!existing){
   console.log('Sandbox installation');
   disk=opts.sandbox_disk===undefined?await askDisk():diskChoice(opts.sandbox_disk);
   if(disk===null)return 0;
   const free=freeGiB(dir);
   if(free!==null)console.log('Host free space: '+free.toFixed(1)+' GiB. Sparse disk grows with use.');
  }else if(opts.sandbox_disk!==undefined)throw Error('Disk size applies to a new sandbox folder only.');
  installSandbox=async progress=>{
   const {provision,readManifest}=await import('../lib/sandbox/provision.mjs');
   try{
    fs.lstatSync(path.join(dir,'scope-sandbox.json'));
    if(opts.sandbox_setup)throw Error('A setup script requires a fresh sandbox folder.');
    readManifest(dir);
    progress('Existing sandbox checked');
   }catch(e){
    if(e?.code!=='ENOENT')throw e;
    await provision(dir,{iso:opts.sandbox_iso,setup:opts.sandbox_setup,disk,log:progress});
   }
  };
 }
 if(firstLaunch){try{saveFile(p,{...lookup(p),setup_seen:true});}catch{console.log('Could not save first-launch preferences.');}}
 if(intro)await animate({installSandbox});
 else if(installSandbox)await loadingOnly({installSandbox});
 if(opts.plain||process.env.TERM==='dumb')await shell();
 else {const profile=new Profile(p);
  if(opts.mode){if(!Object.hasOwn(profile.recipes,opts.mode)){console.error('Unknown mode: '+opts.mode);return 2;}profile.mode=opts.mode;}
  for(const k of ['model','effort','auto_context','context_bytes'])if(opts[k]!==undefined)profile.override(k,opts[k]);
  await run(profile,opts.root,VERSION,{providerSession});
 }
 return 0;
}
const isEntry=(()=>{try{return process.argv[1]&&pathToFileURL(fs.realpathSync(process.argv[1])).href===pathToFileURL(fileURLToPath(import.meta.url)).href;}catch{return false;}})();
if(isEntry){try{process.exitCode=await main();}catch(e){reportError(e);process.exitCode=1;}}
