import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import {lookup as dnsLookup} from 'node:dns/promises';
import {isIP} from 'node:net';
import {randomUUID} from 'node:crypto';
import {readManifest} from './provision.mjs';

const FILE='scope-network.json', METHODS=new Set(['GET','HEAD']);
const NETWORKS=new Map([
 ['offline','Offline: block all terminal web requests'],
 ['allowlist','Allowlist: approved HTTPS requests to named hosts; scoped HTTP secrets available'],
 ['public-web','Public Web: approved HTTPS requests to public IPv4 hosts except blocked hosts; no HTTP secrets'],
]);
const SECRET_HEADERS=new Set(['authorization','x-api-key','x-auth-token','x-access-token']);
const ENV_NAME=/^SCOPE_HTTP_SECRET_[A-Z0-9_]{1,64}$/;
const LIMIT=32768, TIMEOUT=10000;
const SETTINGS_HELP=[
 'show                            Show the current policy and secret variable names',
 'network [offline|allowlist|public-web]  Choose the terminal HTTPS policy and allow explicit VM web opt-in',
 'allow HOST | deny HOST          Add or remove an exact allowlist hostname',
 'block HOST | unblock HOST       Deny an exact hostname in every Internet mode',
 'secret HOST HEADER ENV_NAME     Map an HTTPS auth header to SCOPE_HTTP_SECRET_*',
 'unsecret HOST HEADER            Remove an auth header mapping',
];

export function allowedHostname(value){
 const host=typeof value==='string'?value.toLowerCase():'';
 if(host.length>253||isIP(host)||!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(host)||
   /(?:^|\.)(?:localhost|local|internal|localhostdomain|arpa|onion|invalid|test|example)$/.test(host))
  throw Error('Choose an exact public DNS hostname without a port, wildcard, or IP address.');
 return host;
}
function headerName(value){
 const h=typeof value==='string'?value.toLowerCase():'';
 if(!SECRET_HEADERS.has(h))throw Error('Use an allowed auth header: Authorization, X-API-Key, X-Auth-Token, or X-Access-Token.');
 return h;
}
function envName(name){
 if(typeof name!=='string'||!ENV_NAME.test(name))throw Error('Use a host environment variable name starting with SCOPE_HTTP_SECRET_.');
 return name;
}
const empty=()=>({version:1,network:'offline',allow:[],block:[],secrets:[]});
function normalize(value){
 if(!value||value.version!==1||!NETWORKS.has(value.network)||!Array.isArray(value.allow)||value.allow.length>64||!Array.isArray(value.secrets)||value.secrets.length>64)throw Error('Invalid sandbox network settings.');
 const rawBlock=value.block===undefined?[]:value.block;
 if(!Array.isArray(rawBlock)||rawBlock.length>64)throw Error('Invalid sandbox hostname blocklist.');
 const allow=[...new Set(value.allow.map(allowedHostname))].sort();
 const block=[...new Set(rawBlock.map(allowedHostname))].sort();
 const secrets=value.secrets.map(row=>{
  if(!row||Object.keys(row).length!==3)throw Error('Invalid secret mapping.');
  const host=allowedHostname(row.host),header=headerName(row.header),variable=envName(row.variable);
  if(!allow.includes(host))throw Error('A secret mapping requires an allowed host.');
  return {host,header,variable};
 });
 if(new Set(secrets.map(row=>row.host+' '+row.header)).size!==secrets.length)throw Error('Duplicate secret mappings.');
 return {version:1,network:value.network,allow,block,secrets};
}
export function readNetworkSettings(dir){
 const file=path.join(dir,FILE);let info;
 try{info=fs.lstatSync(file);}catch(e){if(e?.code==='ENOENT')return empty();throw e;}
 if(!info.isFile()||info.isSymbolicLink())throw Error('Network settings must be a regular file.');
 const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0));
 try{
  info=fs.fstatSync(fd);
  if(!info.isFile()||info.size>16384)throw Error('Network settings must be a small regular file.');
  const buffer=Buffer.alloc(16385);let offset=0;
  while(offset<buffer.length){const n=fs.readSync(fd,buffer,offset,buffer.length-offset,null);if(!n)break;offset+=n;}
  if(offset>16384)throw Error('Network settings are too large.');
  return normalize(JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(buffer.subarray(0,offset))));
 }finally{fs.closeSync(fd);}
}
function writeNetworkSettings(dir,value){
 const record=normalize(value),file=path.join(dir,FILE),temp=path.join(dir,'.scope-network-'+randomUUID()+'.tmp');
 try{
  fs.writeFileSync(temp,JSON.stringify(record,null,2)+'\n',{flag:'wx',mode:0o600});
  fs.renameSync(temp,file);
 }finally{fs.rmSync(temp,{force:true});}
}
function show(setting,log){
 log('Guest network: offline by default. Public Web requires an explicit session opt-in.');
 log('Host HTTPS policy: '+NETWORKS.get(setting.network));
 log('Allowlist: '+(setting.allow.join(', ')||'none'));
 log('Blocked hosts: '+(setting.block.join(', ')||'none'));
 for(const row of setting.secrets)log('HTTP secret: '+row.host+' / '+row.header+' <- '+row.variable+' (value not stored)');
}
export async function settingsCommand(dir,argv=[],{ask,log=console.log}={}){
 readManifest(dir);
 const [cmd='show',...args]=argv;
 if(cmd==='help'||cmd==='--help'){SETTINGS_HELP.forEach(s=>log(s));return 0;}
 const setting=readNetworkSettings(dir);
 if(cmd==='show'&&!args.length){show(setting,log);return 0;}
 if(cmd==='network'&&!args.length){
  show(setting,log);
  let index=0;
  for(const description of NETWORKS.values())log('  '+(++index)+'. '+description);
  log('These are host-side terminal requests only; the guest has no network adapter.');
  if(typeof ask!=='function')return 0;
  const selection=String(await ask('Internet mode [1–3, Enter to keep current]: ')??'').trim();
  if(!selection)return 0;
  if(!/^[123]$/.test(selection))throw Error('Choose an Internet mode from 1 to 3.');
  setting.network=[...NETWORKS.keys()][Number(selection)-1];
 }else if(cmd==='network'&&args.length===1&&NETWORKS.has(args[0]))setting.network=args[0];
 else if((cmd==='block'||cmd==='unblock')&&args.length===1){
  const host=allowedHostname(args[0]);
  if(cmd==='block'){if(!setting.block.includes(host))setting.block.push(host);}
  else setting.block=setting.block.filter(x=>x!==host);
 }else if((cmd==='allow'||cmd==='deny')&&args.length===1){
  const host=allowedHostname(args[0]);
  if(cmd==='allow'){if(!setting.allow.includes(host))setting.allow.push(host);}
  else{setting.allow=setting.allow.filter(x=>x!==host);setting.secrets=setting.secrets.filter(x=>x.host!==host);}
 }else if(cmd==='secret'&&args.length===3){
  const host=allowedHostname(args[0]),header=headerName(args[1]),variable=envName(args[2]);
  if(!setting.allow.includes(host))throw Error('Allow the exact host before assigning a secret.');
  setting.secrets=setting.secrets.filter(x=>x.host!==host||x.header!==header);
  setting.secrets.push({host,header,variable});
 }else if(cmd==='unsecret'&&args.length===2){
  const host=allowedHostname(args[0]),header=headerName(args[1]);
  setting.secrets=setting.secrets.filter(x=>x.host!==host||x.header!==header);
 }else throw Error('Unknown sandbox setting or arguments. Run sandbox settings --dir DIR help.');
 writeNetworkSettings(dir,setting);
 show(normalize(setting),log);return 0;
}

export function publicIPv4(address){
 if(typeof address!=='string'||isIP(address)!==4)return false;
 const [a,b,c]=address.split('.').map(Number);
 return !(a===0||a===10||a===127||a>=224||a===100&&b>=64&&b<=127||
  a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&(
   b===168||b===0&&(c===0||c===2)||b===88&&c===99||b===31&&c===196||b===52&&c===193||b===175&&c===48
  )||a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113);
}
export function parseHttpTarget(value){
 if(typeof value!=='string'||value.length>2048||/[\x00-\x20\x7f\\]/.test(value)||!/^https:\/\//i.test(value))throw Error('Use an HTTPS URL without spaces or control characters.');
 let url;try{url=new URL(value);}catch{throw Error('Invalid HTTPS URL.');}
 const authority=value.slice(8).split(/[\/?#]/,1)[0];
 if(url.protocol!=='https:'||url.username||url.password||authority.includes('@')||authority.includes('%')||value.includes('#')||url.port)throw Error('Only HTTPS on port 443, without a fragment or embedded credentials, is allowed.');
 allowedHostname(url.hostname);return url;
}
function deadline(promise,ms){
 let timer;
 return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('HTTPS request timed out.')),ms);})]).finally(()=>clearTimeout(timer));
}
const clean=s=>String(s).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2060-\u206f]/g,'');
async function directRequest({url,method,address,headers,limit=LIMIT,timeout=TIMEOUT,hasSecrets}){
 const agent=new https.Agent({keepAlive:false});
 const result=new Promise((resolve,reject)=>{
  let req;
  try{
   req=https.request({hostname:url.hostname,port:443,path:url.pathname+url.search,method,headers,agent,
    servername:url.hostname,rejectUnauthorized:true,family:4,autoSelectFamily:false,
    lookup:(_host,options,cb)=>options?.all?cb(null,[{address,family:4}]):cb(null,address,4),
   },res=>{
    if((res.statusCode??0)>=300&&(res.statusCode??0)<400){res.destroy();return reject(Error('Redirect refused; no second request was sent.'));}
    if(hasSecrets||method==='HEAD'){res.destroy();return resolve({status:res.statusCode,bytes:0,text:''});}
    const isText=/^(?:text\/|application\/(?:json|[a-z0-9.+-]+\+json)(?:[; ]|$))/i.test(String(res.headers['content-type']||''));
    if(!isText){res.destroy();return resolve({status:res.statusCode,bytes:0,text:''});}
    let bytes=0;const chunks=[];
    res.on('data',chunk=>{
     bytes+=chunk.length;
     if(bytes>limit){res.destroy();reject(Error('HTTPS response exceeded the 32 KiB text limit.'));return;}
     chunks.push(chunk);
    });
    res.once('error',()=>reject(Error('HTTPS response failed.')));
    res.once('aborted',()=>reject(Error('HTTPS response ended early.')));
    res.once('end',()=>resolve({status:res.statusCode,bytes,text:Buffer.concat(chunks).toString('utf8')}));
   });
   req.once('error',()=>reject(Error('HTTPS request failed; no redirect or fallback was attempted.')));
   req.end();
  }catch{req?.destroy();reject(Error('HTTPS request could not be sent.'));}
 });
 try{return await deadline(result,timeout);}finally{agent.destroy();}
}

export async function httpCommand(dir,argv=[],{ask,log=console.log,lookup=dnsLookup,request=directRequest,env=process.env}={}){
 readManifest(dir);
 if(argv.length===0||argv[0]==='--help'){log('sandbox http --dir DIR [GET|HEAD] https://public-host/path (host terminal only)');return 0;}
 const method=argv.length===1?'GET':argv[0];
 if((argv.length!==1&&argv.length!==2)||!METHODS.has(method))throw Error('Only explicit GET and HEAD are supported.');
 const url=parseHttpTarget(argv.at(-1)),initial=readNetworkSettings(dir);
 const allowed=policy=>!policy.block.includes(url.hostname)&&(policy.network==='public-web'||policy.network==='allowlist'&&policy.allow.includes(url.hostname));
 const matching=policy=>policy.network==='allowlist'?policy.secrets.filter(row=>row.host===url.hostname):[];
 if(!allowed(initial))throw Error('HTTPS denied by the sandbox policy. Direct VM routing is disabled.');
 if(typeof ask!=='function')throw Error('An interactive confirmation is required for each host-side HTTPS request.');
 const initialSecrets=matching(initial).map(row=>row.header).sort().join(', ');
 const answer=await ask('Make one host-side '+method+' request to '+url.href+
  (initialSecrets?' with '+initialSecrets+' from host environment':' without a secret header')+'? [y/N] ');
 if(!/^(?:y|yes)$/i.test(String(answer??'').trim())){log('Cancelled. No DNS or HTTPS request was made.');return 0;}
 const current=readNetworkSettings(dir);
 if(!allowed(current)||JSON.stringify(current)!==JSON.stringify(initial))throw Error('The sandbox policy changed. Review it before retrying.');
 const bindings=matching(current);
 const headers=Object.create(null);
 for(const row of bindings){
  const v=env[row.variable];
  if(typeof v!=='string'||!/^[\x20-\x7e]{1,4096}$/.test(v)||v.trim()!==v)throw Error('A required host HTTP secret is missing or invalid.');
  headers[row.header]=v;
 }
 let answers;
 try{answers=await deadline(lookup(url.hostname,{family:4,all:true,verbatim:true}),TIMEOUT);}catch{throw Error('Could not resolve an approved public IPv4 address.');}
 if(!Array.isArray(answers)||!answers.length||answers.some(row=>row?.family!==4||!publicIPv4(row?.address)))throw Error('HTTPS denied: the hostname did not resolve exclusively to public IPv4 addresses.');
 if(JSON.stringify(readNetworkSettings(dir))!==JSON.stringify(current))throw Error('The sandbox policy changed. Review it before retrying.');
 const result=await request({url,method,address:answers[0].address,headers,hasSecrets:bindings.length>0});
 if(!Number.isInteger(result?.status)||result.status<100||result.status>599)throw Error('Invalid HTTPS response.');
 if(result.status>=300&&result.status<400)throw Error('Redirect refused; no second request was sent.');
 log('HTTPS '+result.status+' from '+url.hostname);
 if(bindings.length)log('Response headers and body omitted for secret-bearing requests.');
 else if(method==='GET'&&typeof result.text==='string'&&result.text)log(clean(result.text).slice(0,LIMIT));
 return 0;
}
