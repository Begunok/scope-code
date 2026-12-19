import {spawnSync} from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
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
function available(name,env=process.env){
 if(path.isAbsolute(name)){try{fs.accessSync(name,fs.constants.X_OK);return true;}catch{return false;}}
 for(const raw of (env.PATH||'').split(path.delimiter)){
  const base=raw.replace(/^"|"$/g,'');if(!base||!path.isAbsolute(base))continue;
  for(const suffix of process.platform==='win32'?['','.exe','.cmd','.bat']:['']){
   try{const f=path.join(base,name+suffix);fs.accessSync(f,fs.constants.X_OK);if(fs.statSync(f).isFile())return true;}catch{}
  }
 }
 return false;
}
export function clipboardBackends({platform=process.platform,env=process.env,has=name=>available(name,env)}={}){
 if(platform==='win32')return has(windowsPowerShell(env,platform))?['windows-powershell']:[];
 if(platform==='darwin')return has('/usr/bin/pbpaste')?['macos-pbpaste']:[];
 return [...(env.WAYLAND_DISPLAY&&has('wl-paste')?['wayland']:[]),
   ...(env.DISPLAY&&has('xclip')?['x11-xclip']:[]),
   ...(env.DISPLAY&&has('xsel')?['x11-xsel']:[])];
}
function run(cmd,args,max){
 const r=spawnSync(cmd,args,{timeout:4000,maxBuffer:max+1,windowsHide:true,stdio:['ignore','pipe','ignore']});
 if(r.error?.code==='ENOBUFS'||r.stdout?.length>max)throw Error('Clipboard exceeds the size limit.');
 return r.status===0?r.stdout:null;
}
export function readClipboard({platform=process.platform,env=process.env,exec=run,has}={}){
 const options=clipboardBackends({platform,env,has});
 if(platform==='win32'&&options.length){
  const p=windowsPowerShell(env,platform);
  const b=exec(p,['-NoLogo','-NoProfile','-NonInteractive','-STA','-Command',winText],MAX_TEXT*2);
  if(!b)throw Error('Windows clipboard unavailable, busy, or too large.');
  if(!b.length)return [null,null];
  const binary=Buffer.from(b.toString('ascii',1),'base64');
  if(b[0]===84)return ['text',binary.toString('utf8')];
  throw Error('Unexpected Windows clipboard data.');
 }
 const text=[];
 for(const id of options){
  if(id==='macos-pbpaste')text.push(['/usr/bin/pbpaste',[]]);
  if(id==='wayland')text.push(['wl-paste',['-n','-t','text']]);
  if(id==='x11-xclip')text.push(['xclip',['-selection','clipboard','-t','UTF8_STRING','-o']]);
  if(id==='x11-xsel')text.push(['xsel',['--clipboard','--output']]);
 }
 for(const [cmd,args] of text){
  const value=exec(cmd,args,MAX_TEXT);
  if(value?.length)return ['text',value.toString('utf8')];
 }
 if(!options.length)throw Error('Clipboard adapter unavailable. Paste text through your terminal.');
 return [null,null];
}
