import {spawnSync} from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
export const MAX_IMAGE=8*1024*1024,MAX_TEXT=240000;
const win=String.raw`$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
$image=[Windows.Forms.Clipboard]::GetImage()
if($null -ne $image) {
try {
if([long]$image.Width*[long]$image.Height -gt 24000000) {throw 'Image too large'}
$s=New-Object IO.MemoryStream
try {$image.Save($s,[Drawing.Imaging.ImageFormat]::Png)
if($s.Length -gt 8388608) {throw 'Image too large'}
[Console]::Write('I'+[Convert]::ToBase64String($s.ToArray()))
} finally {$s.Dispose()}
} finally {$image.Dispose()}
} else {
$t=[Windows.Forms.Clipboard]::GetText()
$b=[Text.Encoding]::UTF8.GetBytes($t)
if($b.Length -gt 240000) {throw 'Text too large'}
if($t){[Console]::Write('T'+[Convert]::ToBase64String($b))}
}`;
export function checkImage(b){if(b.length>MAX_IMAGE||b.length<24||!b.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))||b.toString('ascii',12,16)!=='IHDR')throw Error('Clipboard did not contain a supported PNG image.');const w=b.readUInt32BE(16),h=b.readUInt32BE(20);if(!w||!h||w*h>24000000)throw Error('Unsupported clipboard image dimensions.');return [w,h];}
const macScript=fileURLToPath(new URL('./mac-pasteboard.js',import.meta.url));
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
 if(platform==='darwin')return [...(has('/usr/bin/osascript')?['macos-appkit']:[]),...(has('/usr/bin/pbpaste')?['macos-pbpaste']:[])];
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
  const b=exec(p,['-NoLogo','-NoProfile','-NonInteractive','-STA','-Command',win],MAX_IMAGE*2);
  if(!b)throw Error('Windows clipboard unavailable, busy, or too large.');
  if(!b.length)return [null,null];
  const binary=Buffer.from(b.toString('ascii',1),'base64');
  if(b[0]===73){checkImage(binary);return ['image',binary];}
  if(b[0]===84)return ['text',binary.toString('utf8')];
  throw Error('Unexpected Windows clipboard data.');
 }
 // Prefer image types on both Linux backends before falling back to text,
 // so a text-only Wayland bridge cannot hide an available X11 screenshot.
 const image=[],text=[];
 for(const id of options){
  if(id==='macos-appkit')image.push(['/usr/bin/osascript',['-l','JavaScript',macScript],true]);
  if(id==='macos-pbpaste')text.push(['/usr/bin/pbpaste',[]]);
  if(id==='wayland'){image.push(['wl-paste',['-t','image/png'],false]);text.push(['wl-paste',['-n','-t','text']]);}
  if(id==='x11-xclip'){image.push(['xclip',['-selection','clipboard','-t','image/png','-o'],false]);text.push(['xclip',['-selection','clipboard','-t','UTF8_STRING','-o']]);}
  if(id==='x11-xsel')text.push(['xsel',['--clipboard','--output']]);
 }
 for(const [cmd,args,encoded] of image){
  const raw=exec(cmd,args,encoded?MAX_IMAGE*2:MAX_IMAGE);
  if(!raw?.length)continue;
  const printed=encoded?raw.toString('ascii').trim():'';
  if(printed==='TOO_LARGE')throw Error('Clipboard exceeds the image size limit.');
  if(encoded&&!printed)continue;
  const decoded=encoded?Buffer.from(printed,'base64'):raw;
  try{checkImage(decoded);}catch{continue;}
  return ['image',decoded];
 }
 for(const [cmd,args] of text){
  const value=exec(cmd,args,MAX_TEXT);
  if(value?.length)return ['text',value.toString('utf8')];
 }
 if(!options.length)throw Error('Clipboard adapter unavailable. Paste text through your terminal or use /attach for PNG.');
 return [null,null];
}
export function readImageFile(file){
 const fd=fs.openSync(file,fs.constants.O_RDONLY|((fs.constants.O_NONBLOCK||0)));
 try{
  if(!fs.fstatSync(fd).isFile())throw Error('Choose an ordinary PNG file.');
  const b=Buffer.alloc(MAX_IMAGE+1);
  let offset=0;
  while(offset<b.length){const n=fs.readSync(fd,b,offset,b.length-offset,null);if(!n)break;offset+=n;}
  const raw=b.subarray(0,offset);checkImage(raw);
  return raw;
 }finally{fs.closeSync(fd);}
}
