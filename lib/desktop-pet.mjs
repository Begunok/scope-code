import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {isAndroidHost} from './platform.mjs';

const script=fileURLToPath(new URL('./desktop-pet.py',import.meta.url));
const poses=new Set(['idle','run','think']);
const readyCodes=new Set(['READY WIN32','READY AQUA','READY X11','READY WINDOW']);
const setup='Desktop pet needs a graphical desktop and Python 3 with Tk (python3-tk on Debian/Ubuntu).';
const within=(root,candidate)=>{const r=path.relative(root,candidate);return r===''||(!r.startsWith('..'+path.sep)&&r!=='..'&&!path.isAbsolute(r));};

export function petEnvironment(env=process.env){
 const keep=new Set(['DISPLAY','XAUTHORITY','HOME','USERPROFILE','SYSTEMROOT','WINDIR','TEMP','TMP','TMPDIR','LANG','LC_ALL','LOCALAPPDATA','APPDATA','PATH','PATHEXT']);
 return Object.fromEntries(Object.entries(env).filter(([k])=>keep.has(k.toUpperCase())));
}

export function desktopPython(root,{env=process.env,platform=process.platform,execPath=process.execPath}={}){
 if(isAndroidHost({platform,execPath})||!['linux','darwin','win32'].includes(platform))
  throw Error('Desktop pet is available on graphical desktop systems, not in Termux.');
 if(platform==='linux'&&!env.DISPLAY)throw Error('Desktop pet needs an X11 or XWayland display.');
 const osPath=platform==='win32'?path.win32:path.posix;
 const names=platform==='win32'?['python.exe','python3.exe','py.exe']:['python3'];
 const dirs=(env.PATH??env.Path??'').split(osPath.delimiter).slice(0,128);
 for(const dir of dirs){
  if(!osPath.isAbsolute(dir))continue;
  for(const name of names){
   try{
    const exe=fs.realpathSync(osPath.join(dir,name));
    if(within(root,exe)||!fs.statSync(exe).isFile())continue;
    fs.accessSync(exe,fs.constants.X_OK);
    return {exe,args:name==='py.exe'?['-3']:[]};
   }catch{}
  }
 }
 throw Error(setup);
}

export class DesktopPet{
 constructor(root,{resolve=desktopPython,spawnImpl=spawn,env=process.env,onClose=()=>{}}={}){
  this.root=root;this.resolve=resolve;this.spawnImpl=spawnImpl;this.env=env;this.onClose=onClose;this.state='idle';
 }
 get running(){return Boolean(this.child&&this.ready);}
 async start(){
  if(this.running)return this.surface;
  if(this.child)throw Error('Desktop pet is already starting.');
  const {exe,args}=this.resolve(this.root,{env:this.env});
  const child=this.spawnImpl(exe,[...args,'-I','-u',script],{
   cwd:path.dirname(script),env:petEnvironment(this.env),shell:false,windowsHide:true,stdio:['pipe','pipe','ignore']
  });
  this.child=child;
  child.stdin.on('error',()=>{});
  return new Promise((resolve,reject)=>{
   let line='',settled=false,opened=false;
   const finish=(error,surface)=>{
    if(settled)return;
    settled=true;clearTimeout(timer);
    if(error){if(this.child===child)this.stop();reject(error);}
    else{opened=true;resolve(surface);}
   };
   const timer=setTimeout(()=>finish(Error(setup)),6000);timer.unref?.();
   child.stdout.setEncoding('utf8');
   child.stdout.on('data',chunk=>{
    if(settled)return;
    line+=chunk;
    if(line.length>96){finish(Error(setup));return;}
    if(!line.includes('\n'))return;
    const token=line.split('\n')[0].trim();
    if(!readyCodes.has(token)||this.child!==child){finish(Error(setup));return;}
    this.ready=true;this.surface=token.slice(6);this.flush();
    finish(null,this.surface);
   });
   const closed=()=>{
    if(this.child===child){
     clearTimeout(this.thinkTimer);this.child=null;this.ready=false;
     if(opened)this.onClose();
    }
    finish(Error(setup));
   };
   child.once('error',closed);child.once('exit',closed);
  });
 }
 flush(){
  if(!this.running||!this.child.stdin.writable||this.child.stdin.writableNeedDrain)return;
  const child=this.child;
  if(!child.stdin.write(this.state+'\n'))child.stdin.once('drain',()=>{if(child===this.child)this.flush();});
 }
 pose(state){
  if(!poses.has(state))return false;
  this.state=state;this.flush();return true;
 }
 beginTask(){
  if(!this.running)return;
  clearTimeout(this.thinkTimer);this.pose('run');
  this.thinkTimer=setTimeout(()=>this.pose('think'),1000);this.thinkTimer.unref?.();
 }
 endTask(){
  clearTimeout(this.thinkTimer);this.pose('idle');
 }
 stop(){
  clearTimeout(this.thinkTimer);
  const child=this.child;
  this.child=null;this.ready=false;this.state='idle';
  if(!child)return;
  child.stdin.end();
  const reap=setTimeout(()=>{if(child.exitCode===null&&!child.killed)child.kill();},350);
  reap.unref?.();child.once('exit',()=>clearTimeout(reap));
 }
}
