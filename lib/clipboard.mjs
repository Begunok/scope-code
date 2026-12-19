import {spawnSync} from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import {isAndroidHost} from './platform.mjs';
export const MAX_TEXT=240000;
const winText=String.raw`$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
$t=[Windows.Forms.Clipboard]::GetText()
$b=[Text.Encoding]::UTF8.GetBytes($t)
if($b.Length -gt 240000) {throw 'Text too large'}
if($t){[Console]::Write('T'+[Convert]::ToBase64String($b))}
`;
export function windowsPowerShell(env=process.env,platform=process.platform){
 const root=env.SystemRoot||'C:\\Windows';
 const rel=path.win32.join('WindowsPowerShell','v1.0','powershell.exe');
 const native=path.win32.join(root,env.PROCESSOR_ARCHITEW6432&&platform==='win32'?'Sysnative':'System32',rel);
 return native;
}
function executable(name,{env,platform}){
 const candidate=file=>{
  try{fs.accessSync(file,fs.constants.X_OK);return fs.statSync(file).isFile()?file:null;}catch{return null;}
 };
 if(path.isAbsolute(name))return candidate(name);
 for(const raw of (env.PATH||'').split(path.delimiter)){
  const base=raw.replace(/^"|"$/g,'');if(!path.isAbsolute(base))continue;
  const found=candidate(path.join(base,name));if(found)return found;
  if(platform==='win32'){const exe=candidate(path.join(base,name+'.exe'));if(exe)return exe;}
 }
 return null;
}
export function clipboardBackends({platform=process.platform,execPath=process.execPath,env=process.env,has=name=>Boolean(executable(name,{env,platform}))}={}){
 if(platform==='win32')return has(windowsPowerShell(env,platform))?['windows-powershell']:[];
 if(platform==='darwin')return has('/usr/bin/pbpaste')?['macos-pbpaste']:[];
 return [...(isAndroidHost({platform,execPath})&&has('termux-clipboard-get')?['termux-api']:[]),
   ...(env.WAYLAND_DISPLAY&&has('wl-paste')?['wayland']:[]),
   ...(env.DISPLAY&&has('xclip')?['x11-xclip']:[]),
   ...(env.DISPLAY&&has('xsel')?['x11-xsel']:[])];
}
function run(cmd,args,max,env,timeout=2000){
 const childEnv={...env};
 for(const k of Object.keys(childEnv))if(/(?:TOKEN|KEY|SECRET|PASSWORD|COOKIE)/i.test(k))delete childEnv[k];
 const r=spawnSync(cmd,args,{env:childEnv,timeout,killSignal:'SIGKILL',maxBuffer:max+1,windowsHide:true,stdio:['ignore','pipe','ignore']});
 if(r.error?.code==='ENOBUFS'||r.stdout?.length>max)throw Error('Clipboard exceeds the size limit.');
 return r.status===0?r.stdout:null;
}
export function readClipboard({platform=process.platform,execPath=process.execPath,env=process.env,exec=run,has}={}){
 const resolve=name=>has?(has(name)?name:null):executable(name,{env,platform});
 const options=clipboardBackends({platform,execPath,env,has:name=>Boolean(resolve(name))});
 if(platform==='win32'&&options.length){
  const p=resolve(windowsPowerShell(env,platform));
  if(!p)throw Error('Windows clipboard unavailable. Paste text through your terminal.');
  const b=exec(p,['-NoLogo','-NoProfile','-NonInteractive','-STA','-Command',winText],MAX_TEXT*2,env,4000);
  if(!b)throw Error('Windows clipboard unavailable, busy, or too large.');
  if(!b.length)return [null,null];
  const binary=Buffer.from(b.toString('ascii',1),'base64');
  if(binary.length>MAX_TEXT)throw Error('Clipboard exceeds the size limit.');
  if(b[0]===84)return ['text',binary.toString('utf8')];
  throw Error('Unexpected Windows clipboard data.');
 }
 const text=[];
 for(const id of options){
  if(id==='termux-api')text.push(['termux-clipboard-get',[]]);
  if(id==='macos-pbpaste')text.push(['/usr/bin/pbpaste',[]]);
  if(id==='wayland')text.push(['wl-paste',['-n','-t','text']]);
  if(id==='x11-xclip')text.push(['xclip',['-selection','clipboard','-t','UTF8_STRING','-o']]);
  if(id==='x11-xsel')text.push(['xsel',['--clipboard','--output']]);
 }
 for(const [cmd,args] of text){
  const file=resolve(cmd);if(!file)continue;
  const value=exec(file,args,MAX_TEXT,env);
  if(value?.length>MAX_TEXT)throw Error('Clipboard exceeds the size limit.');
  if(value?.length)return ['text',value.toString('utf8')];
 }
 if(isAndroidHost({platform,execPath}))throw Error('Clipboard unavailable or empty. Use Paste in the Termux app, or install Termux:API and its termux-api package.');
 if(!options.length)throw Error('Clipboard adapter unavailable. Paste text through your terminal.');
 return [null,null];
}
