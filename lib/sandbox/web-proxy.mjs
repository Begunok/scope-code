import http from 'node:http';
import {connect as directDial,createServer as netServer,isIP} from 'node:net';
import {lookup as dnsLookup} from 'node:dns/promises';
import {networkInterfaces} from 'node:os';
import {timingSafeEqual} from 'node:crypto';
import {allowedHostname,publicIPv4} from './settings.mjs';

const MAX_HEADERS=8192, MAX_HELLO=32768;
const DEFAULT=Object.freeze({active:12,connections:32,lookupMs:6000,idleMs:30000,lifeMs:180000,bytes:128*1024*1024,sessionBytes:1024*1024*1024});
const status={400:'Bad Request',403:'Forbidden',405:'Method Not Allowed',407:'Proxy Authentication Required',417:'Expectation Failed',502:'Bad Gateway',503:'Service Unavailable'};
const allowedMethods=new Set(['GET','HEAD']);
const availableHeaders=new Set(['content-type','content-length','content-encoding','etag','last-modified','cache-control','expires','content-range','accept-ranges','location']);
const peer=socket=>socket.remoteAddress==='127.0.0.1';

function authority(raw,port){
 if(typeof raw!=='string'||raw.length>260||/[^\x21-\x7e]/.test(raw))throw Error('Invalid authority.');
 const match=/^([A-Za-z0-9.-]+)(?::(80|443))?$/.exec(raw);
 if(!match||match[2]&&Number(match[2])!==port)throw Error('Invalid authority or port.');
 return allowedHostname(match[1]);
}
function exactHeader(req,name){
 const values=[];
 for(let i=0;i<req.rawHeaders.length;i+=2)if(req.rawHeaders[i].toLowerCase()===name)values.push(req.rawHeaders[i+1]);
 if(values.length>1)throw Error('Duplicate header.');
 return values[0];
}
function requestTarget(req,mode){
 if(exactHeader(req,'transfer-encoding')||![undefined,'0'].includes(exactHeader(req,'content-length'))||exactHeader(req,'upgrade'))throw Error('Request body and upgrades are not supported.');
 const raw=req.url, hostHeader=exactHeader(req,'host');
 if(!hostHeader)throw Error('Host is required.');
 if(mode==='connect'){
  if(!/^[-.A-Za-z0-9]+:443$/.test(raw))throw Error('CONNECT requires a hostname on port 443.');
  const host=authority(raw,443);
  if(authority(hostHeader,443)!==host)throw Error('Host mismatch.');
  return {host,port:443};
 }
 if(typeof raw!=='string'||raw.length>2048||/[\x00-\x20\x7f\\#]/.test(raw)||!/^http:\/\//i.test(raw))throw Error('Use an absolute HTTP URL.');
 const rawAuthority=raw.slice(7).split(/[/?]/,1)[0];
 const host=authority(rawAuthority,80);
 if(authority(hostHeader,80)!==host)throw Error('Host mismatch.');
 const url=new URL(raw);
 if(url.protocol!=='http:'||url.hostname!==host||url.port||url.username||url.password)throw Error('Invalid URL.');
 return {host,port:80,path:url.pathname+url.search};
}
function ipv4Num(s){return s.split('.').reduce((n,b)=>(n*256+Number(b))>>>0,0);}
function onAttachedNetwork(ip,interfaces){
 const n=ipv4Num(ip);
 return Object.values(interfaces).flat().some(row=>{
  if(!row||isIP(row.address)!==4||isIP(row.netmask)!==4)return false;
  const mask=ipv4Num(row.netmask);
  return mask===0?row.address===ip:(ipv4Num(row.address)&mask)===(n&mask);
 });
}
function limited(promise,ms){
 let timer;
 return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Operation timed out.')),ms);timer.unref();})]).finally(()=>clearTimeout(timer));
}
function bridgeLineMatches(actual,token){
 const expected=Buffer.from('SCOPE_PROXY '+token);
 return actual.length===expected.length&&timingSafeEqual(actual,expected);
}
// Verify the first TLS ClientHello names the approved CONNECT authority. This
// is a structural gate, not TLS termination: encryption remains end to end.
function clientName(input,expected){
 let off=0, total=0;const packets=[];
 while(input.length-off>=5){
  if(input[off]!==22||input[off+1]!==3||input[off+2]>4)throw Error('A TLS ClientHello is required.');
  const length=input.readUInt16BE(off+3);
  if(length<1||length>16384)throw Error('Invalid TLS record.');
  if(input.length-off<5+length)return false;
  packets.push(input.subarray(off+5,off+5+length));total+=length;off+=5+length;
  if(total<4)continue;
  const hello=Buffer.concat(packets,total),end=hello.readUIntBE(1,3)+4;
  if(hello[0]!==1||end<47||end>MAX_HELLO)throw Error('Invalid TLS ClientHello.');
  if(total<end)continue;
  let i=38;
  const take=(width,at=i)=>{if(at+width>end)throw Error('Truncated TLS ClientHello.');return hello.readUIntBE(at,width);};
  const field=width=>{const n=take(width);i+=width+n;if(i>end)throw Error('Invalid TLS ClientHello field.');};
  field(1);field(2);field(1);
  const extensions=take(2);i+=2;
  if(i+extensions!==end)throw Error('Invalid TLS extension length.');
  let seenName=false;
  while(i<end){
   const type=take(2),len=take(2,i+2);i+=4;
   const next=i+len;if(next>end)throw Error('Invalid TLS extension.');
   if(type===0xfe0d)throw Error('Encrypted TLS server names are not allowed.');
   if(type===0){
    if(seenName||len<5||take(2)!==len-2||hello[i+2]!==0||take(2,i+3)!==len-5)throw Error('Invalid TLS server name.');
    const str=hello.toString('latin1',i+5,next);
    if(allowedHostname(str)!==expected)throw Error('TLS server name does not match CONNECT host.');
    seenName=true;
   }
   i=next;
  }
  if(!seenName)throw Error('TLS server name is required.');
  return true;
 }
 return false;
}
function waitHello(client,head,hostname,timeout){
 return new Promise((resolve,reject)=>{
  let bytes=Buffer.alloc(0);
  const timer=setTimeout(()=>finish(Error('TLS ClientHello timed out.')),timeout);timer.unref();
  function finish(err){
   clearTimeout(timer);client.removeListener('data',read);client.removeListener('close',closed);client.pause();
   if(err)reject(err);else resolve(bytes);
  }
  function closed(){finish(Error('Client closed the tunnel.'));}
  function read(chunk){
   try{
    if(bytes.length+chunk.length>MAX_HELLO)throw Error('TLS ClientHello is too large.');
    bytes=Buffer.concat([bytes,chunk]);
    if(clientName(bytes,hostname))finish();
   }catch(e){finish(e);}
  }
  client.once('close',closed);
  if(head.length)read(head);
  if(client.listeners('close').includes(closed)){client.on('data',read);client.resume();}
 });
}

/**
 * Session-scoped, loopback-only proxy for an explicitly selected Public Web
 * guest. Never injects a host credential. The caller owns the trusted bridge
 * and must not expose the port on a public interface.
 */
export async function startGuestWebProxy({block=[],lookup=dnsLookup,dial=directDial,interfaces=networkInterfaces,limits={},token}={}){
 const blocked=new Set(block.map(allowedHostname));
 if(token!==undefined&&(typeof token!=='string'||!/^[A-Za-z0-9_-]{24,128}$/.test(token)))throw Error('Invalid bridge token.');
 const config={...DEFAULT};
 for(const key of Object.keys(DEFAULT)){
  const n=limits[key];if(n!==undefined){if(!Number.isSafeInteger(n)||n<1||n>DEFAULT[key])throw Error('Invalid proxy resource limit.');config[key]=n;}
 }
 let closed=false,closePromise,active=0,spent=0;
 const clients=new Set(),outbound=new Set();
 function fail(target,code){
  if(target.destroyed)return;
  if(typeof target.writeHead==='function'){
   if(target.headersSent){target.destroy();return;}
   target.writeHead(code,{'Connection':'close','Content-Type':'text/plain; charset=utf-8'});
   target.end(status[code]+'\n');return;
  }
  target.end('HTTP/1.1 '+code+' '+status[code]+'\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
 }
 function enter(req,target){
  if(closed||!peer(req.socket)){fail(target,403);return false;}
  if(active>=config.active||spent>=config.sessionBytes){fail(target,503);return false;}
  active++;return true;
 }
 function account(bytes,counter){
  counter.bytes+=bytes;spent+=bytes;
  return counter.bytes<=config.bytes&&spent<=config.sessionBytes;
 }
 async function resolve(target){
  if(blocked.has(target.host))throw Error('Host is denied.');
  const response=await limited(lookup(target.host,{family:4,all:true,verbatim:true}),config.lookupMs);
  const attached=interfaces();
  if(!Array.isArray(response)||!response.length||response.some(row=>row?.family!==4||!publicIPv4(row.address)||onAttachedNetwork(row.address,attached)))throw Error('Only public IPv4 outside attached host networks is accepted.');
  if(closed)throw Error('Proxy closed.');
  return response[0].address;
 }
 function socketFor(address,port){
  // Using an IP literal here (never the URL hostname) pins the connect after
  // DNS validation. HTTP still uses the verified authority as its Host.
  const socket=dial({host:address,port,family:4,autoSelectFamily:false});
  outbound.add(socket);
  socket.once('close',()=>outbound.delete(socket));
  socket.on('error',()=>{});
  socket.setTimeout(config.idleMs,()=>socket.destroy());
  return socket;
 }
 const server=http.createServer({maxHeaderSize:MAX_HEADERS,headersTimeout:config.lookupMs,requestTimeout:config.lifeMs,keepAliveTimeout:1000},async(req,res)=>{
  if(!allowedMethods.has(req.method)){fail(res,405);return;}
  if(!enter(req,res))return;
  let done=false,up,upSocket,timer;const counter={bytes:0};
  function finish(){
   if(done)return;done=true;active--;
   clearTimeout(timer);up?.destroy();upSocket?.destroy();
  }
  res.once('close',finish);
  timer=setTimeout(()=>{fail(res,502);finish();},config.lifeMs);timer.unref();
  let target,address;
  try{target=requestTarget(req,'http');}catch{fail(res,400);finish();return;}
  try{address=await resolve(target);}catch{fail(res,403);finish();return;}
  if(done||res.destroyed){finish();return;}
  try{
   const agent=new http.Agent({keepAlive:false});
   agent.createConnection=()=>socketFor(address,target.port);
   up=http.request({
    host:address,port:target.port,path:target.path,method:req.method,headers:{
     'Host':target.host,'Accept':'*/*','User-Agent':'Scope-Code-Guest','Connection':'close'
    },agent,maxHeaderSize:MAX_HEADERS,
   },reply=>{
    const rawLength=reply.headers['content-length'];
    if(rawLength!==undefined&&(!/^\d+$/.test(rawLength)||Number(rawLength)>config.bytes)){reply.destroy();fail(res,502);finish();return;}
    const headers={'Connection':'close'};
    for(const [key,value] of Object.entries(reply.headers))if(availableHeaders.has(key)&&typeof value==='string'&&!/[\r\n]/.test(value))headers[key]=value;
    if(done)return;
    res.writeHead(reply.statusCode??502,headers);
    reply.on('data',chunk=>{
     if(!account(chunk.length,counter)){res.destroy();finish();return;}
     if(!res.write(chunk)){reply.pause();res.once('drain',()=>reply.resume());}
    });
    reply.once('end',()=>{res.end();});
    reply.once('aborted',()=>{res.destroy();finish();});
    reply.once('error',()=>{res.destroy();finish();});
   });
   up.once('socket',s=>{upSocket=s;});
   up.once('error',()=>{fail(res,502);finish();});
   up.end();
  }catch{fail(res,502);finish();}
 });
 server.on('checkContinue',(_req,res)=>fail(res,417));
 server.on('checkExpectation',(_req,res)=>fail(res,417));
 server.on('upgrade',(_req,socket)=>fail(socket,405));
 server.on('connect',async(req,client,head)=>{
  if(!enter(req,client))return;
  let done=false,up,timer,established=false;const counter={bytes:0};
  function finish(){
   if(done)return;done=true;active--;
   clearTimeout(timer);client.destroy();up?.destroy();
  }
  client.pause();
  client.setTimeout(config.idleMs,finish);
  client.once('close',finish);
  client.once('error',finish);
  timer=setTimeout(finish,config.lifeMs);timer.unref();
  try{
   let target;try{target=requestTarget(req,'connect');}catch{fail(client,400);return;}
   let address;try{address=await resolve(target);}catch{fail(client,403);return;}
   if(done)return;
   established=true;
   client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
   const first=await waitHello(client,head,target.host,config.lookupMs);
   if(done||!account(first.length,counter)){finish();return;}
   up=socketFor(address,target.port);
   up.once('error',finish);up.once('close',finish);
   function pipe(src,dst){
    src.on('data',chunk=>{
     if(!account(chunk.length,counter)){finish();return;}
     if(!dst.write(chunk)){src.pause();dst.once('drain',()=>{if(!done)src.resume();});}
    });
    src.once('end',()=>dst.end());
   }
   pipe(client,up);pipe(up,client);
   if(!up.write(first)){up.once('drain',()=>{if(!done)client.resume();});}else client.resume();
  }catch{if(!established)fail(client,502);finish();}
 });
 server.on('clientError',(_err,socket)=>fail(socket,400));
 const front=netServer({pauseOnConnect:true},socket=>{
  if(closed||!peer(socket)||clients.size>=config.connections){socket.destroy();return;}
  clients.add(socket);socket.on('error',()=>{});socket.once('close',()=>clients.delete(socket));
  socket.setTimeout(config.idleMs,()=>socket.destroy());
  function handoff(rest){
   if(rest?.length)socket.unshift(rest);
   server.emit('connection',socket);
   socket.resume();
  }
  if(!token){handoff();return;}
  const max=140,scopeTimer=setTimeout(()=>socket.destroy(),Math.min(3000,config.lookupMs));scopeTimer.unref();
  let pending=Buffer.alloc(0);
  socket.once('close',()=>clearTimeout(scopeTimer));
  function handshake(chunk){
   const newline=chunk.indexOf(10);
   if(newline<0){
    if(pending.length+chunk.length>max){socket.destroy();return;}
    pending=Buffer.concat([pending,chunk]);return;
   }
   if(pending.length+newline>max||!bridgeLineMatches(Buffer.concat([pending,chunk.subarray(0,newline)]),token)){
    socket.destroy();return;
   }
   clearTimeout(scopeTimer);socket.removeListener('data',handshake);socket.pause();
   handoff(chunk.subarray(newline+1));
  }
  socket.on('data',handshake);socket.resume();
 });
 await new Promise((yes,no)=>{front.once('error',no);front.listen(0,'127.0.0.1',()=>{front.removeListener('error',no);yes();});});
 const port=front.address().port;
 function close(){
  if(closePromise)return closePromise;
  closed=true;
  closePromise=new Promise(yes=>{front.close(()=>yes());for(const s of clients)s.destroy();for(const s of outbound)s.destroy();});
  return closePromise;
 }
 return {port,close};
}
