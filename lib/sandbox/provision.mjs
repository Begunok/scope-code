import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {Readable,Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {randomBytes} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {isAndroidHost} from '../platform.mjs';
import {readBoundedFile} from '../file-io.mjs';
import {acquire,bootFiles,BASE,VERSION} from './iso.mjs';
import {launch,createDisk,policy,checkBinaries,terminalText,termuxStorage} from './qemu.mjs';

const ALLOWED=/^\/alpine\/v3\.25\/(?:main|community)\/x86_64\/(?:APKINDEX\.tar\.gz|[A-Za-z0-9+_.-]{1,170}\.apk)$/;
export const packagePath=p=>typeof p==='string'&&ALLOWED.test(p)&&!p.includes('..');
export function guestPackages(ip='10.0.2.100'){
 if(ip!=='10.0.2.100')throw Error('Unexpected bootstrap mirror address.');
 return 'http://'+ip+'/alpine/v3.25/main\nhttp://'+ip+'/alpine/v3.25/community\n';
}
export async function mirror(){
 let total=0,requests=0;
 const server=http.createServer(async(req,res)=>{
  const p=req.url;
  if(req.method!=='GET'||!packagePath(p)||(++requests)>1700||total>650*1024*1024){res.writeHead(403).end();return;}
  try{
   const remote=new URL(p,'https://dl-cdn.alpinelinux.org');
   const upstream=await fetch(remote,{redirect:'error',signal:AbortSignal.timeout(180000)});
   if(!upstream.ok||!upstream.body){res.writeHead(upstream.status===404?404:502).end();return;}
   const len=Number(upstream.headers.get('content-length'));
   if(Number.isFinite(len)&&len>125*1024*1024){await upstream.body.cancel();res.writeHead(413).end();return;}
   res.writeHead(200,{'Content-Type':'application/octet-stream',...(len>0?{'Content-Length':len}:{})});
   let size=0;
   await pipeline(Readable.fromWeb(upstream.body),new Transform({transform(chunk,_,cb){size+=chunk.length;total+=chunk.length;cb(size>125*1024*1024||total>650*1024*1024?Error('Mirror transfer limit.'):null,chunk);}}),res);
  }catch{if(!res.headersSent)res.writeHead(502).end();else res.destroy();}
 });
 server.requestTimeout=180000;
 await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok);});
 return {port:server.address().port,close(){server.closeAllConnections?.();server.close();}};
}
export async function login(vm,ms=105000,account='root'){
 const s=vm.serial;
 await s.wait(/login:\s*$/m,ms);s.write(account+'\n');
 await s.wait(account==='root'?/# *(?:\x1b\[6n)?$/m:/\$ *(?:\x1b\[6n)?$/m,12000);
 s.write('\x1b[1;1R');
}
export async function guestScript(vm,body,ms=60000,{quiet=true,allowFailure=false}={}){
 if(Buffer.byteLength(body)>64000)throw Error('Guest setup script limit: 64 KiB.');
 const serial=vm.serial,tag='SCOPE_'+randomBytes(10).toString('hex'),at=serial.mark();
 if(quiet){serial.write('stty -echo\n');await sleep(100);}
 const b64=Buffer.from(body).toString('base64'),lines=b64.match(/.{1,480}/g)||[];
 serial.write("cat >/tmp/scope-command.b64 <<'SCOPE_DATA'\n");
 for(const line of lines){serial.write(line+'\n');await sleep(4);}
 const proxy=vm.guestWeb?"http_proxy=http://10.0.2.100:3128 https_proxy=http://10.0.2.100:3128 HTTP_PROXY=http://10.0.2.100:3128 HTTPS_PROXY=http://10.0.2.100:3128 ":"";
 const launch="SCOPE_DATA\nbase64 -d /tmp/scope-command.b64 >/tmp/scope-command.sh; printf '\\n"+tag+"_BEGIN\\n'; "+proxy+"/bin/sh /tmp/scope-command.sh; s=$?; rm -f /tmp/scope-command.b64 /tmp/scope-command.sh; printf '\\n"+tag+"=%s\\n' \"$s\""+(quiet?'; stty echo':'')+"\n";
 serial.write(launch);
 const result=await serial.wait(new RegExp(tag+'=(\\d+)\\r?\\n'),ms);
 const code=Number(result[1]);
 const text=terminalText(serial.since(at)).replaceAll('\r','');
 const from=text.indexOf('\n'+tag+'_BEGIN\n');
 const until=text.lastIndexOf('\n'+tag+'=');
 const output=from>=0&&until>from?text.slice(from+tag.length+8,until).trim():text.trim();
 if(code&&!allowFailure)throw Error('Guest setup exited '+code+': '+output.slice(-3300));
 return {code,tail:serial.tail,output};
}
const NETWORK=`set -eu
ip link set eth0 up
ip addr add 10.0.2.15/24 dev eth0 2>/dev/null || true
cat > /etc/apk/repositories <<'SCOPE_REPOSITORIES'
${guestPackages()}SCOPE_REPOSITORIES
apk update
`;
const DISK=`set -eux
${NETWORK}
echo scope-linux > /etc/hostname
[ -b /dev/vda ]
grep -q '^ttyS0:' /etc/inittab || echo 'ttyS0::respawn:/sbin/getty -L ttyS0 115200 vt100' >> /etc/inittab
grep -qx ttyS0 /etc/securetty || echo ttyS0 >> /etc/securetty
ERASE_DISKS=/dev/vda setup-disk -k virt -s 0 -m sys /dev/vda
sync
`;
export const demoHTML=fs.readFileSync(new URL('./guest-demo.html',import.meta.url),'utf8');
export const STARTER_PACKAGES=Object.freeze([
 'chromium-headless-shell','busybox-extras','curl','git','jq','ripgrep','file','font-dejavu',
 'nodejs','npm','python3','py3-pip','bash','make','unzip','ufw','iptables','nftables',
]);
const TOOLING=`set -eux
${NETWORK}
apk add ${STARTER_PACKAGES.join(' ')}
id scope >/dev/null 2>&1 || adduser -D -s /bin/sh scope
mkdir -p /home/scope/workspace /home/scope/.config/chromium
chown -R scope:scope /home/scope
cat > /home/scope/workspace/demo.html <<'SCOPE_DEMO'
${demoHTML.trim()}
SCOPE_DEMO
cat > /usr/local/bin/scope-browser <<'SCOPE_BROWSER'
#!/bin/sh
set -eu
case "\${1:-demo}" in
version) exec chromium-headless-shell --version ;;
demo) exec su scope -s /bin/sh -c 'chromium-headless-shell --disable-gpu --no-first-run --disable-background-networking --disable-extensions --renderer-process-limit=1 --user-data-dir=/home/scope/.config/chromium --dump-dom file:///home/scope/workspace/demo.html' ;;
*) echo "Usage: scope-browser version|demo" >&2; exit 2 ;;
esac
SCOPE_BROWSER
chmod 0755 /usr/local/bin/scope-browser
scope-browser version
node --version
npm --version
python3 --version
python3 -m pip --version
make --version | head -n 1
ufw --version
nft --version
`;
export function readManifest(dir){
 const file=path.join(dir,'scope-sandbox.json');
 if(!fs.existsSync(file)||fs.lstatSync(file).isSymbolicLink())throw Error('Not an initialized Scope sandbox.');
 const m=JSON.parse(readBoundedFile(file,65536).toString('utf8'));
 if(m.schema!==1||m.alpine!==VERSION||m.status!=='ready'||m.network!=='off')throw Error('Scope sandbox not ready. Provision into a fresh folder.');
 if(!fs.lstatSync(path.join(dir,'scope.qcow2')).isFile()||fs.lstatSync(path.join(dir,'scope.qcow2')).isSymbolicLink())throw Error('Sandbox disk is not a regular local file.');
 return {...m,resource:policy(m.resource)};
}
function writeState(dir,m){fs.writeFileSync(path.join(dir,'scope-sandbox.json'),JSON.stringify(m,null,2)+'\n',{flag:'wx',mode:0o600});}
export async function provision(dir,{ram,cores,disk,setup,iso,log=console.log}={}){
 const android=isAndroidHost();if(android)termuxStorage(dir);
 const isoPath=iso?path.resolve(iso):null,setupPath=setup?path.resolve(setup):null;
 let script=null;
 if(setupPath){try{script=new TextDecoder('utf8',{fatal:true}).decode(readBoundedFile(setupPath,64000));}catch{throw Error('Setup script must be a regular UTF-8 file up to 64 KiB.');}if(script.includes('\0'))throw Error('Setup script must contain text.');}
 const resource=policy(Object.fromEntries(Object.entries({ram,cores,disk}).filter(([,v])=>v!==undefined)));
 if(process.arch!=='x64'&&process.arch!=='arm64')throw Error('This release requires an x64 or ARM64 host with x86_64 QEMU.');
 checkBinaries();
 fs.mkdirSync(dir,{recursive:true,mode:0o700});
 if(fs.readdirSync(dir).length)throw Error('Choose a new empty sandbox directory; existing data is never overwritten.');
 const official=await acquire(dir,isoPath,log);
 bootFiles(official,dir);createDisk(dir,resource);
 const repo=await mirror();
 let vm;
 try{
  log('Booting Alpine installer: '+resource.ram+' MiB, '+resource.cores+' vCPU.');
  vm=await launch(dir,resource,{install:true,mirrorPort:repo.port});
  await login(vm,android?240000:105000);
  log('Installing Alpine onto its dedicated virtual disk…');
  await guestScript(vm,DISK,android?600000:180000);
  await stopSync(vm);
  vm=await launch(dir,resource,{mirrorPort:repo.port});
  await login(vm,android?240000:105000);
  log('Installing Chromium, Node.js, Python and guest tools…');
  const proof=await guestScript(vm,TOOLING,android?1200000:360000);
  const browser=proof.output.match(/(?:^|\r?\n)(Chromium(?: Headless Shell)? [0-9]+\.[^\r\n]*)/m)?.[1]||'Chromium Headless Shell installed';
  if(script!==null){log('Running the supplied script inside the guest only…');await guestScript(vm,script,android?600000:180000);}
  await guestScript(vm,'sync');
  await stopSync(vm);vm=null;
  const state={schema:1,alpine:VERSION,resource,status:'ready',network:'off',browser,starterPackages:STARTER_PACKAGES,customSetup:script!==null};
  writeState(dir,state);
  log('Sandbox ready. Normal launches start with no network and no host mounts.');
  return state;
 }finally{
  try{
   if(vm){
    try{fs.writeFileSync(path.join(dir,'guest-install.log'),terminalText(vm.serial.tail),{flag:'wx',mode:0o600});}catch{/* Diagnostics cannot block cleanup. */}
    await stopSync(vm);
   }
  }finally{repo.close();}
 }
}
async function stopSync(vm){const child=vm.child;if(child.exitCode!==null||child.signalCode!==null)return vm.stop();let onExit,timer;try{const exited=new Promise(r=>{onExit=r;child.once('exit',r);});await vm.stop();await Promise.race([exited,new Promise(r=>{timer=setTimeout(r,1200);})]);}finally{clearTimeout(timer);child.removeListener('exit',onExit);}}
