import {spawn,spawnSync} from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {isAndroidHost,termuxFilesRoot,termuxQemuInstall} from '../platform.mjs';
export const terminalText=s=>String(s).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'').replace(/\x1b[78]/g,'').replace(/[^\P{C}\r\n\t]/gu,'');
export const DISK_MIN=4,DISK_RECOMMENDED=8,DISK_MAX=100;
export const diskHint=()=>'(Minimal required: '+DISK_MIN+' GiB | Recommended: '+DISK_RECOMMENDED+' GiB)';
export function diskChoice(input=''){
 const v=String(input).trim();
 const n=v===''?DISK_RECOMMENDED:/^\d+$/.test(v)?Number(v):NaN;
 if(!Number.isInteger(n)||n<DISK_MIN||n>DISK_MAX)throw Error('Choose a virtual disk between '+DISK_MIN+' and '+DISK_MAX+' GiB.');
 return n;
}
export function freeGiB(dir){
 let probe=path.resolve(dir);
 while(!fs.existsSync(probe)&&probe!==path.dirname(probe))probe=path.dirname(probe);
 try{const data=fs.statfsSync(probe,{bigint:true});return Number(data.bavail*data.bsize)/2**30;}catch{return null;}
}
export const binaries=()=>({qemu:process.env.SCOPE_QEMU||'qemu-system-x86_64',img:process.env.SCOPE_QEMU_IMG||'qemu-img'});
export function hardware(total=os.totalmem(),cpu=os.availableParallelism()){
 const m=total/2**20;
 return {ram:m<=7168?1024:m<=12288?1536:m<=24576?2048:3072,cores:m<=7168||cpu<=2?1:cpu<8?2:3,disk:DISK_RECOMMENDED};
}
export function policy(given={},max=hardware()){
 const opt={...max,...given};
 if(!Number.isInteger(opt.ram)||opt.ram<768||opt.ram>Math.max(max.ram,Math.floor(os.totalmem()/2**21)))throw Error('Choose RAM from 768 MiB up to half of host RAM.');
 if(!Number.isInteger(opt.cores)||opt.cores<1||opt.cores>Math.max(1,Math.floor(os.availableParallelism()/2)))throw Error('Choose from 1 core up to half of host logical CPUs.');
 if(typeof opt.disk!=='number')throw Error('Virtual disk must be measured in GiB.');
 diskChoice(opt.disk);
 return opt;
}
export function checkBinaries({android=isAndroidHost(),arch=process.arch,run=spawnSync}={}){
 if(android&&!['arm64','x64'].includes(arch))throw Error('The Termux VM needs a 64-bit ARM or x86 device.');
 const {qemu,img}=binaries();
 for(const b of [qemu,img]){
  const r=run(b,['--version'],{encoding:'utf8',timeout:8000,maxBuffer:16000,windowsHide:true});
  if(r.status!==0)throw Error(android?'Termux QEMU missing or cannot start. Run: '+termuxQemuInstall:'Install QEMU (qemu-system-x86_64 and qemu-img) and add it to PATH.');
 }
 return {qemu,img};
}
export function createDisk(dir,opts){
 const {img}=checkBinaries(),r=spawnSync(img,['create','-f','qcow2','scope.qcow2',opts.disk+'G'],{cwd:dir,encoding:'utf8',windowsHide:true,timeout:30000});
 if(r.status!==0)throw Error('Could not create a sparse QCOW2 disk.');
}
export function args(opt,{serialPort,serialPath,mirrorPort,webPort,install=false,probeNetwork=false}={}){
 if(serialPath!==undefined&&(!path.isAbsolute(serialPath)||Buffer.byteLength(serialPath)>100||/\p{C}/u.test(serialPath)))throw Error('Invalid private console socket path.');
 if(serialPath===undefined&&(!Number.isInteger(serialPort)||serialPort<1||serialPort>65535))throw Error('Invalid serial port.');
 const serial=serialPath?'path='+serialPath.replaceAll(',',',,'):'host=127.0.0.1,port='+serialPort;
 const out=['-machine','q35,accel=tcg','-cpu','max','-m',String(opt.ram),'-smp',String(opt.cores),'-no-reboot','-display','none','-monitor','none','-qmp','stdio','-serial','chardev:scopeconsole','-chardev','socket,id=scopeconsole,'+serial+',server=off','-device','qemu-xhci,id=inputbus','-device','usb-tablet,bus=inputbus.0','-drive','file=scope.qcow2,format=qcow2,if=virtio','-nodefaults','-device','VGA','-boot','order=c'];
 if(mirrorPort&&webPort)throw Error('Package bootstrap and Public Web must use separate sessions.');
 const gateway=mirrorPort??webPort;
 if(gateway){
  if(!Number.isInteger(gateway)||gateway<1024||gateway>65535)throw Error('Invalid guest gateway port.');
  const quote=s=>"'"+s.replaceAll("'","'\\''")+"'";
  const fixedBridge=fileURLToPath(new URL(mirrorPort?'./mirror-bridge.mjs':'./web-bridge.mjs',import.meta.url));
  const bridge=[quote(process.execPath),quote(fixedBridge),String(gateway)].join(' ').replaceAll(',',',,');
  const name=mirrorPort?'bootstrap':'scopeweb',port=mirrorPort?80:3128;
  out.push('-netdev','user,id='+name+',restrict=on,ipv6=off,guestfwd=tcp:10.0.2.100:'+port+'-cmd:'+bridge,'-device','virtio-net-pci,netdev='+name);
 }else out.push('-nic','none');
 if(install)out.push('-drive','file=alpine-virt-3.25.1-x86_64.iso,format=raw,media=cdrom,readonly=on','-kernel','vmlinuz','-initrd','initramfs','-append','modules=loop,squashfs,sd-mod,usb-storage console=tty0 console=ttyS0,115200');
 return out;
}
export class QMP{
 constructor(child){
  this.child=child;this.id=0;this.pending=new Map();this.buf='';this.closed=false;
  let start;
  this.ready=new Promise((resolve,reject)=>{start={resolve,reject};});this.ready.catch(()=>{});
  this.hello=start;
  child.stdout.setEncoding('utf8');child.stdout.on('data',s=>this.data(s));
  child.stdin.on('error',()=>{});
  child.once('error',e=>this.fail(e));child.once('exit',(code)=>this.fail(Error('QEMU exited ('+code+').')));
 }
 data(s){
  this.buf+=s;
  if(this.buf.length>2_000_000){this.fail(Error('QMP exceeded message limit.'));this.child.kill();return;}
  let i;while((i=this.buf.indexOf('\n'))>=0){const raw=this.buf.slice(0,i);this.buf=this.buf.slice(i+1);let d;try{d=JSON.parse(raw);}catch{continue;}
   if(d.QMP){this.call('qmp_capabilities').then(this.hello.resolve,this.hello.reject);continue;}
   const q=this.pending.get(d.id);if(!q)continue;this.pending.delete(d.id);clearTimeout(q.timer);if(d.error)q.reject(Error('QMP: '+d.error.desc));else q.resolve(d.return);
  }
 }
 fail(err){this.closed=true;this.hello.reject(err);for(const [,p] of this.pending){clearTimeout(p.timer);p.reject(err);}this.pending.clear();}
 call(execute,a={}){
  if(this.closed)return Promise.reject(Error('QEMU is not running.'));
  const id=++this.id;
  return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('QMP timeout: '+execute));},9000);this.pending.set(id,{resolve,reject,timer});this.child.stdin.write(JSON.stringify({execute,arguments:a,id})+'\r\n');});
 }
}
export function serialServer(){
 let socket=null,buf='',log='',length=0,resolveReady,rejectReady,closed=false;
 const ready=new Promise((resolve,reject)=>{resolveReady=resolve;rejectReady=reject;});
 ready.catch(()=>{});
 const server=net.createServer(s=>{
  if(socket||closed){s.destroy();return;}
  socket=s;server.close();s.setNoDelay(true);s.setEncoding('utf8');
  s.on('error',()=>{});
  s.once('close',()=>{closed=true;});
  s.on('data',chunk=>{buf=(buf+chunk).slice(-240000);log=(log+chunk).slice(-220000);length+=chunk.length;});
  resolveReady();
 });
 return {server,ready,get tail(){return log;},mark(){return length;},since(start){return log.slice(Math.max(0,log.length-(length-start)));},write(s){if(!socket||socket.destroyed)throw Error('No guest console connected.');socket.write(s);},
  async wait(re,ms){const until=Date.now()+ms;while(Date.now()<until){const result=buf.match(re);if(result){buf=buf.slice((result.index||0)+result[0].length);return result;}if(closed)throw Error('Guest console closed.');await sleep(100);}throw Error('Guest console timed out: '+terminalText(log.slice(-2400)));},
  close(){closed=true;rejectReady(Error('Guest console closed.'));socket?.destroy();try{server.close();}catch{}}
 };
}
// A native Termux process must use its app-private filesystem. Canonicalize
// the nearest existing parent before allowing a new guest directory.
export function termuxStorage(dir,{execPath=process.execPath,root=termuxFilesRoot(execPath)}={}){
 if(!root)throw Error('Cannot locate Termux private storage. Use the Node package from Termux.');
 const home=fs.realpathSync(root);
 let current=path.resolve(dir);
 for(;;){
  try{
   const st=fs.lstatSync(current);
   if(!st.isDirectory()||st.isSymbolicLink())throw Error('Termux guest storage must be a real private directory.');
   const relative=path.relative(home,fs.realpathSync(current));
   if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw Error('Use a folder under Termux $HOME for the VM, not Android shared storage.');
   return;
  }catch(e){if(e.code!=='ENOENT')throw e;}
  const parent=path.dirname(current);
  if(parent===current)throw Error('Cannot resolve private Termux guest storage.');
  current=parent;
 }
}
export async function listenSerial(serial,{android=isAndroidHost(),temp=os.tmpdir(),execPath=process.execPath}={}){
 if(android){
  const root=termuxFilesRoot(execPath);
  if(!root)throw Error('Cannot locate Termux private storage. Use the Node package from Termux.');
  temp=path.join(fs.realpathSync(root),'usr','tmp');
  termuxStorage(temp,{root});
  if(!fs.existsSync(temp))fs.mkdirSync(temp,{mode:0o700});
 }
 let socketDir;
 const cleanup=()=>{
  serial.close();
  if(socketDir)try{fs.rmSync(socketDir,{recursive:true,force:true});}catch{}
 };
 try{
  if(android){
   socketDir=fs.mkdtempSync(path.join(temp,'sc-'));
   fs.chmodSync(socketDir,0o700);
   const serialPath=path.join(socketDir,'c');
   if(Buffer.byteLength(serialPath)>100)throw Error('The temporary path is too long for a private VM console socket.');
   await new Promise((ok,no)=>{serial.server.once('error',no);serial.server.listen(serialPath,ok);});
   fs.chmodSync(serialPath,0o600);
   return {serialPath,cleanup};
  }
  await new Promise((ok,no)=>{serial.server.once('error',no);serial.server.listen(0,'127.0.0.1',ok);});
  return {serialPort:serial.server.address().port,cleanup};
 }catch(e){cleanup();throw e;}
}
export async function launch(dir,opt,extra={}){
 if(isAndroidHost())termuxStorage(dir);
 const cmd=checkBinaries().qemu,serial=serialServer();
 const {cleanup,...connection}=await listenSerial(serial);
 let argv;
 try{argv=args(opt,{...extra,...connection});}catch(e){cleanup();throw e;}
 const env={...process.env};for(const k of Object.keys(env))if(/(?:TOKEN|KEY|SECRET|PASSWORD|COOKIE)/i.test(k))delete env[k];
 if(extra.webPort){
  if(!/^[A-Za-z0-9_-]{32,100}$/.test(extra.webToken??'')){cleanup();throw Error('Invalid guest web bridge token.');}
  env.SCOPE_WEB_PROXY_TOKEN=extra.webToken;
 }
 let child;
 try{child=spawn(cmd,argv,{cwd:dir,stdio:['pipe','pipe','pipe'],windowsHide:true,env});}catch(e){cleanup();throw e;}
 child.once('exit',()=>cleanup());child.once('error',()=>cleanup());
 let stderr='';child.stderr.setEncoding('utf8');child.stderr.on('data',v=>{stderr=(stderr+v).slice(-14000);});
 const qmp=new QMP(child);
 const boot=Promise.all([qmp.ready,serial.ready]);let to;
 try{await Promise.race([boot,new Promise((_,no)=>{to=setTimeout(()=>no(Error('QEMU startup timeout.')),18000);})]);}
 catch(e){cleanup();child.kill();throw Error(terminalText(e.message+(stderr?' '+stderr.trim():'')));}
 finally{clearTimeout(to);}
 let stopping;
 const stop=()=>stopping??=(async()=>{try{if(!qmp.closed)await qmp.call('quit');}catch{}finally{cleanup();if(child.exitCode===null&&child.signalCode===null)child.kill();}})();
 return {child,qmp,serial,argv,stop,get stderr(){return stderr;}};
}
