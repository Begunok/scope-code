import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import {createServer,connect} from 'node:net';
import {once} from 'node:events';
import {startGuestWebProxy} from '../lib/sandbox/web-proxy.mjs';

const token='scope-web-test-controlled-key-abcde', host='assets.example.com', publicIP='8.8.4.4';
const limits={lookupMs:1500,idleMs:2000,lifeMs:4000};
const interfaces=()=>({});
const lookup=async()=>[{address:publicIP,family:4}];
const local=port=>connect({host:'127.0.0.1',port});
const firstLine=value=>'SCOPE_PROXY '+value+'\n';
function collect(socket,message){
 return new Promise((resolve,reject)=>{
  let out='';
  socket.on('error',error=>{if(error.code!=='ECONNRESET')reject(error);});
  socket.on('data',chunk=>{out+=chunk.toString();});
  socket.on('close',()=>resolve(out));
  socket.once('connect',()=>socket.write(message));
 });
}
function nextText(socket,needle){
 return new Promise((yes,no)=>{
  let out='';
  function data(bytes){out+=bytes.toString();if(out.includes(needle)){done();yes(out);}}
  function end(){done();no(Error('Connection closed before '+needle));}
  function done(){socket.removeListener('data',data);socket.removeListener('close',end);}
  socket.on('data',data);socket.once('close',end);
 });
}
function u16(n){return Buffer.from([n>>8,n&255]);}
function tlsRecord(data){return Buffer.concat([Buffer.from([22,3,1]),u16(data.length),data]);}
function hello(name){
 const dns=Buffer.from(name,'ascii');
 const serverName=Buffer.concat([u16(3+dns.length),Buffer.from([0]),u16(dns.length),dns]);
 const extensions=Buffer.concat([u16(0),u16(serverName.length),serverName]);
 const body=Buffer.concat([Buffer.from([3,3]),Buffer.alloc(32,3),Buffer.from([0,0,2,0x13,0x01,1,0]),u16(extensions.length),extensions]);
 const first=Buffer.concat([Buffer.from([1,0,0,body.length]),body]);
 return Buffer.concat([tlsRecord(first.subarray(0,13)),tlsRecord(first.subarray(13))]);
}
async function fixture(t,type,handler){
 const server=type==='tcp'?createServer(handler):http.createServer(handler);
 const all=new Set();server.on('connection',s=>{all.add(s);s.on('error',()=>{});s.once('close',()=>all.delete(s));});
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
 t.after(()=>new Promise(ok=>{server.close(ok);for(const s of all)s.destroy();}));
 return server.address().port;
}

test('token handoff, public IPv4 pinning and stripped HTTP auth headers',async t=>{
 let upstream,dnsHost,dialArgs;
 const port=await fixture(t,'http',(req,res)=>{
  upstream={url:req.url,headers:req.headers};
  res.writeHead(200,{'Content-Type':'text/plain','Set-Cookie':'do-not-relay'});
  res.end('fixture response\n');
 });
 const proxy=await startGuestWebProxy({token,limits,interfaces,lookup:async name=>{dnsHost=name;return lookup();},
  dial:opts=>{dialArgs=opts;return local(port);}
 });t.after(()=>proxy.close());
 const msg='GET http://'+host+'/archive?version=1 HTTP/1.1\r\nHost: '+host+'\r\nAuthorization: private\r\nCookie: never\r\nProxy-Authorization: never\r\nConnection: close\r\n\r\n';
 assert.equal(await collect(local(proxy.port),msg),'');
 assert.equal(await collect(local(proxy.port),firstLine(token+'bad')+msg),'');
 assert.equal(dnsHost,undefined);
 const socket=local(proxy.port);await once(socket,'connect');
 const output=nextText(socket,'fixture response');
 socket.write('SCOPE_');socket.write('PROXY '+token+'\n'+msg);
 assert.match(await output,/HTTP\/1.1 200 OK/i);
 assert.equal(dnsHost,host);assert.equal(dialArgs.host,publicIP);assert.equal(dialArgs.port,80);
 assert.equal(upstream.url,'/archive?version=1');assert.equal(upstream.headers.host,host);
 for(const h of ['authorization','cookie','proxy-authorization'])assert.ok(!(h in upstream.headers));
});

test('rejects mismatched host, private DNS, attached subnets, methods and nonstandard ports',async t=>{
 let lookups=0,dials=0;
 const proxy=await startGuestWebProxy({limits,block:['blocked.example.com'],
  interfaces:()=>({lan:[{address:'11.22.33.2',netmask:'255.255.255.0',family:'IPv4'}]}),
  lookup:async domain=>{lookups++;return [{address:publicIP,family:4},{address:domain.startsWith('attached')?'11.22.33.3':'10.0.0.1',family:4}];},
  dial:()=>{dials++;throw Error('Network is unavailable in this test.');}
 });t.after(()=>proxy.close());
 async function check(line,hostname,expect,extra=''){
  const output=await collect(local(proxy.port),line+'\r\nHost: '+hostname+'\r\nConnection: close\r\n'+extra+'\r\n');
  assert.match(output,new RegExp('HTTP/1.1 '+expect));
 }
 await check('GET http://127.0.0.1/path HTTP/1.1','127.0.0.1',400);
 await check('GET http://assets.example.com:8080/path HTTP/1.1',host,400);
 await check('GET http://assets.example.com/path HTTP/1.1','other.example.com',400);
 await check('GET http://assets.example.com/path HTTP/1.1',host,400,'Host: '+host+'\r\n');
 await check('GET http://assets.example.com/path HTTP/1.1',host,400,'Content-Length: 1\r\n');
 await check('POST http://assets.example.com/path HTTP/1.1',host,405);
 await check('CONNECT assets.example.com:80 HTTP/1.1',host,400);
 await check('GET http://blocked.example.com/path HTTP/1.1','blocked.example.com',403);
 assert.equal(lookups,0);
 await check('GET http://mixed.example.com/path HTTP/1.1','mixed.example.com',403);
 await check('CONNECT attached.example.com:443 HTTP/1.1','attached.example.com',403);
 assert.equal(lookups,2);assert.equal(dials,0);
});

test('CONNECT requires matching TLS ClientHello from a guest, pins socket and closes cleanly',async t=>{
 let dialArgs,upstream;
 const port=await fixture(t,'tcp',socket=>socket.once('data',chunk=>{upstream=chunk;socket.write('upstream got hello');}));
 const proxy=await startGuestWebProxy({token,limits,interfaces,lookup,dial:opts=>{dialArgs=opts;return local(port);}});
 t.after(()=>proxy.close());
 async function begin(){
  const socket=local(proxy.port), reply=nextText(socket,'Connection Established');
  socket.on('error',()=>{});
  await once(socket,'connect');
  socket.write(firstLine(token)+'CONNECT '+host+':443 HTTP/1.1\r\nHost: '+host+':443\r\n\r\n');
  await reply;return socket;
 }
 const wrong=await begin();const doneWrong=once(wrong,'close');wrong.write(hello('wrong.example.com'));await doneWrong;
 assert.equal(dialArgs,undefined);
 const plain=await begin();const donePlain=once(plain,'close');plain.write('GET / HTTP/1.1\r\n');await donePlain;
 assert.equal(dialArgs,undefined);
 const wanted=hello(host),correct=await begin(),echoed=nextText(correct,'upstream got hello');
 correct.write(wanted.subarray(0,9));correct.write(wanted.subarray(9));
 await echoed;assert.equal(dialArgs.host,publicIP);assert.equal(dialArgs.port,443);
 assert.deepEqual(upstream,wanted);
 const closed=once(correct,'close');await proxy.close();await closed;
});
