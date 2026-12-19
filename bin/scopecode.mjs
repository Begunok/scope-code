#!/usr/bin/env node
import fs from 'node:fs';
import {createInterface} from 'node:readline';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {configPath,lookup,saveFile,Profile} from '../lib/config.mjs';
import {animate} from '../lib/intro.mjs';
import {run} from '../lib/tui.mjs';
import {clipboardBackends} from '../lib/clipboard.mjs';

export const VERSION=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8')).version;
const HELP=`Usage: scopecode [--root DIRECTORY] [--plain] [--intro | --no-intro]
Scope Code terminal coding harness
  sandbox       Private Alpine VM and its Computer Use panel (sandbox --help)
  --root DIR    Choose project directory
  --model ID    Model for this launch only
  --effort L    default, low, medium or high
  --mode NAME   Select an existing mode for this launch
  --context-bytes N  Cap text input for this launch
  --no-auto-context  Disable automatic file selection this launch
  --plain       Use the simple offline shell
  --intro       Play the intro once
  --no-intro    Skip the intro once
  --doctor      Show platform and available clipboard adapters
  --version     Print version
  --help        Show help`;

function args(a){const out={root:process.cwd()};for(let i=0;i<a.length;i++){const k=a[i];
 if(k==='-h'||k==='--help')out.help=true;
 else if(k==='--version')out.version=true;
 else if(k==='--doctor')out.doctor=true;
 else if(k==='--plain')out.plain=true;
 else if(k==='--intro'||k==='--no-intro'){const intro=k==='--intro';if(out.intro!==undefined&&out.intro!==intro)throw Error('--intro and --no-intro cannot be used together.');out.intro=intro;}
 else if(k==='--no-auto-context')out.auto_context=false;
 else if(['--model','--effort','--mode','--context-bytes'].includes(k)){
  const val=a[i+1];if(!val||val.startsWith('--'))throw Error(k+' requires a value.');
  i++;
  if(k==='--model'){if(val.length>300||/\p{C}/u.test(val))throw Error('Invalid model ID.');out.model=val;}
  if(k==='--effort'){if(!['default','low','medium','high'].includes(val))throw Error('Effort must be default, low, medium or high.');out.effort=val;}
  if(k==='--mode'){if(!/^[a-z][a-z0-9_-]{0,23}$/.test(val))throw Error('Invalid mode name.');out.mode=val;}
  if(k==='--context-bytes'){const n=/^\d+$/.test(val)?Number(val):NaN;if(!Number.isInteger(n)||n<1024||n>240000)throw Error('Context limit must be between 1024 and 240000 bytes.');out.context_bytes=n;}
 }
 else if(k==='--root'){if(!a[i+1])throw Error('--root requires a directory.');out.root=a[++i];}
 else if(k.startsWith('--root=')){out.root=k.slice(7);if(!out.root)throw Error('--root requires a directory.');}
 else throw Error('Unknown option: '+k);
 }return out;}
function ask(text){return new Promise(resolve=>{const r=createInterface({input:process.stdin,output:process.stdout});let complete=false;const finish=v=>{if(complete)return;complete=true;r.close();process.stdin.pause();resolve(v);};r.once('SIGINT',()=>finish(null));r.once('close',()=>finish(null));r.question(text,finish);});}
function introPref(p,v){saveFile(p,{...lookup(p),intro:v});}
async function shell(p){console.log('Scope Code  '+VERSION+'\nOffline preview. Type help to see commands.');while(true){const q=await ask('scope> ');if(q===null)return;const cmd=q.trim().toLowerCase();if(cmd==='exit'||cmd==='quit')return;if(cmd==='help')console.log('Commands: help, status, intro [on|off], exit');else if(cmd==='status')console.log('Offline. No API requests. No project files read.');else if(cmd==='intro')await animate();else if(cmd==='intro on'||cmd==='intro off'){try{introPref(p,cmd==='intro on');console.log('Startup animation: '+cmd.slice(6)+'.');}catch{console.log('Could not save preferences.');}}else if(cmd)console.log('Unknown command. Type help.');}}
export async function main(argv=process.argv.slice(2)){
 if(argv[0]==='sandbox'){try{const {command}=await import('../lib/sandbox/entry.mjs');return await command(argv.slice(1),{ask,profile:new Profile(configPath())});}catch(e){console.error('Scope sandbox: '+e.message);return 1;}}
 let opts;try{opts=args(argv);}catch(e){console.error(e.message);return 2;}if(opts.help){console.log(HELP);return 0;}if(opts.version){console.log('scopecode '+VERSION);return 0;}
 if(opts.doctor){const adapters=clipboardBackends();console.log('Scope Code '+VERSION+' | '+process.platform+' '+process.arch+' | Node '+process.version);console.log('Clipboard adapters: '+(adapters.join(', ')||'none detected; terminal paste / PNG files still available'));console.log('Diagnostics did not read the clipboard or use the network.');return 0;}
 try{if(!fs.statSync(opts.root).isDirectory())throw Error();}catch{console.error('--root must be an existing directory');return 2;}
 if(!process.stdin.isTTY||!process.stdout.isTTY){console.log('Scope Code '+VERSION+' (interactive terminal required)');return 0;}
 const p=configPath();let intro=opts.intro??lookup(p).intro;
 if(typeof intro!=='boolean'){console.log('Scope Code  /  First launch');const answer=await ask('Play the ASCII intro on startup? [y/N] ');if(answer===null)return 0;intro=/^(?:y|yes|д|да)$/i.test(answer.trim());try{introPref(p,intro);}catch{console.log('Could not save preferences. This choice applies to this run.');}}
 if(intro)await animate();
 if(opts.plain||process.env.TERM==='dumb')await shell(p);
 else {const profile=new Profile(p);
  if(opts.mode){if(!Object.hasOwn(profile.recipes,opts.mode)){console.error('Unknown mode: '+opts.mode);return 2;}profile.mode=opts.mode;}
  for(const k of ['model','effort','auto_context','context_bytes'])if(opts[k]!==undefined)profile.override(k,opts[k]);
  await run(profile,opts.root,VERSION);
 }
 return 0;
}
const isEntry=(()=>{try{return process.argv[1]&&pathToFileURL(fs.realpathSync(process.argv[1])).href===pathToFileURL(fileURLToPath(import.meta.url)).href;}catch{return false;}})();
if(isEntry){try{process.exitCode=await main();}catch(e){console.error('Scope Code: '+e.message);process.exitCode=1;}}
