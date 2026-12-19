import {spawnSync} from 'node:child_process';
import path from 'node:path';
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
function run(cmd,args,max){const r=spawnSync(cmd,args,{timeout:5000,maxBuffer:max+1,windowsHide:true,stdio:['ignore','pipe','ignore']});if(r.error?.code==='ENOBUFS')throw Error('Clipboard exceeds the size limit.');return r.status===0?r.stdout:null;}
export function readClipboard(){
 if(process.platform==='win32'){const p=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');const b=run(p,['-NoLogo','-NoProfile','-NonInteractive','-STA','-Command',win],MAX_IMAGE*2);if(!b)throw Error('Windows clipboard unavailable, busy, or too large.');if(!b.length)return [null,null];const binary=Buffer.from(b.toString('ascii',1),'base64');return b[0]===73?['image',binary]:['text',binary.toString('utf8')];}
 const opts=[];
 if(process.env.WAYLAND_DISPLAY)opts.push(['image','wl-paste',['-t','image/png']],['text','wl-paste',['-n','-t','text']]);
 if(process.env.DISPLAY)opts.push(['image','xclip',['-selection','clipboard','-t','image/png','-o']],['text','xclip',['-selection','clipboard','-t','UTF8_STRING','-o']]);
 if(process.platform==='darwin')opts.push(['text','pbpaste',[]]);
 for(const [kind,cmd,args] of opts){const b=run(cmd,args,kind==='image'?MAX_IMAGE:MAX_TEXT);if(b?.length)return [kind,kind==='image'?b:b.toString('utf8')];}
 if(!opts.length)throw Error('Clipboard adapter unavailable. Use terminal paste for text.');return [null,null];
}
