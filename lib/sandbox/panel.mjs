import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {guestScript} from './provision.mjs';
import {fixture,extractRegistration} from './registration.mjs';

const assets=new Map([
 ['/', ['panel.html','text/html; charset=utf-8']],
 ['/panel.css',['panel.css','text/css; charset=utf-8']],
 ['/panel.js',['panel.js','text/javascript; charset=utf-8']]
]);
const registration=`set -eu
d=\$(mktemp -d /tmp/scope-reg.XXXXXX)
trap 'rm -rf "\$d"' EXIT
cat >"\$d/fixture.html" <<'SCOPE_REG_FIXTURE'
${fixture.trim()}
SCOPE_REG_FIXTURE
chown -R scope:scope "\$d"
su scope -s /bin/sh -c "chromium-headless-shell --disable-gpu --no-first-run --disable-background-networking --disable-extensions --user-data-dir=\$d/profile --dump-dom file://\$d/fixture.html#run-local-demo" 2>"\$d/chromium.stderr" || { tail -n 10 "\$d/chromium.stderr" >&2; exit 1; }`;
export const tools=Object.freeze({
 'guest.info': ['Alpine release and kernel','cat /etc/alpine-release; uname -smr'],
 'guest.memory': ['Guest memory usage','free -m'],
 'guest.disk': ['Guest disk usage','df -h / /home/scope'],
 'guest.files': ['List the guest workspace','ls -lah /home/scope/workspace'],
 'guest.setup': ['Guest setup result','if [ -f /home/scope/workspace/setup-note.txt ]; then head -c 2000 /home/scope/workspace/setup-note.txt; else echo "No setup note in guest workspace."; fi'],
 'guest.chromium': ['Installed Chromium version','scope-browser version'],
 'guest.browser.demo': ['Render a local page inside Chromium','scope-browser demo 2>/tmp/scope-browser-stderr || { n=$?; tail -n 12 /tmp/scope-browser-stderr; exit "$n"; }'],
 'guest.registration.demo':['Synthetic browser form (no account)',registration],
 'guest.os-tools': ['Installed tool binaries', `for t in chromium-headless-shell node npm python3 pip3 bash make unzip ufw iptables nft curl git jq rg file; do command -v "$t" || printf '%s: not installed\n' "$t"; done`],
 'guest.node': ['Node.js and npm versions','node --version; npm --version'],
 'guest.python': ['Python and pip versions','python3 --version; python3 -m pip --version'],
 'guest.network': ['Show guest interfaces','ip -brief address 2>/dev/null || ip addr'],
 'guest.processes': ['Show first guest processes','ps | head -n 18'],
});
const allowedKeys=new Set(['enter','esc','tab','backspace','up','down','left','right','home','end','pgup','pgdn']);
export function action(a){
 if(!a||Array.isArray(a)||typeof a!=='object')throw Error('Invalid action.');
 const keys=Object.keys(a);
 if(keys.length===3&&a.type==='click'&&keys.includes('type')&&keys.includes('x')&&keys.includes('y')&&Number.isFinite(a.x)&&Number.isFinite(a.y)&&a.x>=0&&a.x<=1&&a.y>=0&&a.y<=1)return {type:a.type,x:a.x,y:a.y};
 if(keys.length===2&&a.type==='key'&&keys.includes('type')&&keys.includes('key')&&allowedKeys.has(a.key))return {type:'key',key:a.key};
 throw Error('This action is outside the guest allowlist.');
}
const pointer=(axis,t)=>({type:'abs',data:{axis,value:Math.round(t*32767)}});
export function events(a){
 if(a.type==='key'){const qcode=a.key==='enter'?'ret':a.key;return [true,false].map(down=>[{type:'key',data:{down,key:{type:'qcode',data:qcode}}}]);}
 return [[pointer('x',a.x),pointer('y',a.y)],[{type:'btn',data:{button:'left',down:true}}],[{type:'btn',data:{button:'left',down:false}}]];
}
export async function guestInput(vm,input){for(const e of events(action(input)))await vm.qmp.call('input-send-event',{events:e});}
const clean=s=>String(s).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'').replace(/\x1b[78]/g,'').replace(/[^\P{C}\r\n\t]/gu,'');
export async function runGuestTool(vm,id){
 if(!Object.hasOwn(tools,id))throw Error('Unknown guest tool. Use tools.');
 const r=await guestScript(vm,tools[id][1],id.startsWith('guest.browser.')||id.startsWith('guest.registration.')?55000:12000,{allowFailure:true});
 const output=clean(r.output).slice(-6000);
 if(r.code)throw Error('Guest tool exited '+r.code+': '+output);
 return id==='guest.registration.demo'?extractRegistration(output):output;
}
function same(a,b){return typeof a==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));}
export async function panel(vm,dir){
 const capability=randomBytes(32).toString('base64url');
 const shot='.scope-frame-'+randomBytes(9).toString('hex')+'.png';
 const file=path.join(dir,shot);
 let port=0,frame=null,frameTime=0,pending=null;
 const getFrame=()=>{
  if(frame&&Date.now()-frameTime<250)return Promise.resolve(frame);
  if(!pending)pending=(async()=>{
   try{
    await vm.qmp.call('screendump',{filename:shot,format:'png'});
    const s=fs.lstatSync(file);
    if(!s.isFile()||s.isSymbolicLink()||s.size>8000000)throw Error('Invalid guest frame');
    frame=fs.readFileSync(file);frameTime=Date.now();return frame;
   }finally{fs.rmSync(file,{force:true});}
  })().finally(()=>{pending=null;});
  return pending;
 };
 const server=http.createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; img-src blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  const local='127.0.0.1:'+port;
  if(req.headers.host!==local||req.headers.origin&&req.headers.origin!=='http://'+local){res.writeHead(403).end();return;}
  if(req.method!=='GET'){res.writeHead(405,{'Allow':'GET'}).end();return;}
  const item=assets.get(req.url);
  if(item){
   const [asset,type]=item;
   res.writeHead(200,{'Content-Type':type});res.end(fs.readFileSync(new URL('./'+asset,import.meta.url)));return;
  }
  if(req.url!=='/frame'){res.writeHead(404).end();return;}
  if(!same(req.headers.authorization,'Bearer '+capability)){res.writeHead(401).end();return;}
  try{const b=await getFrame();res.writeHead(200,{'Content-Type':'image/png'});res.end(b);}
  catch{res.writeHead(503).end();}
 });
 server.requestTimeout=10000;
 await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok);});
 port=server.address().port;
 const close=async()=>{server.closeAllConnections?.();await new Promise(ok=>server.close(ok));if(pending)await pending.catch(()=>{});fs.rmSync(file,{force:true});};
 return {url:'http://127.0.0.1:'+port+'/#'+capability,close,server};
}
