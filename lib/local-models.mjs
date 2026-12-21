import http from 'node:http';
import {Readable} from 'node:stream';

const LOCAL_CHAT=/^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/v1\/chat\/completions$/;
const LOCAL_MODELS=/^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/v1\/models$/;
const MAX_MODELS_BYTES=256*1024;
const MAX_MODELS=100;

function localPort(pattern,value){
 const m=typeof value==='string'?pattern.exec(value):null;
 return m&&m[0]===value&&Number(m[1])>=1024&&Number(m[1])<=65535?Number(m[1]):null;
}
export function localChatEndpoint(value){return localPort(LOCAL_CHAT,value)!==null;}
export function validLocalModel(id){
 return typeof id==='string'&&id.length>0&&id.length<=180&&id===id.trim()&&!/\p{C}/u.test(id)&&!/(?:^|[:.-])cloud(?:$|[:.-])/iu.test(id);
}

// Use direct node:http, not the global fetch dispatcher or a proxy from the environment.
export function localModelRequest(url,{method,signal,body}={}){
 const models=method==='GET';
 const port=localPort(models?LOCAL_MODELS:LOCAL_CHAT,url);
 if(port===null||(!models&&method!=='POST')||(models&&body!==undefined))
  throw Error('Use a loopback model server on 127.0.0.1.');
 const headers={Accept:'application/json'};
 if(!models){headers['Content-Type']='application/json';headers['Content-Length']=Buffer.byteLength(body);}
 return new Promise((resolve,reject)=>{
  const req=http.request({hostname:'127.0.0.1',port,path:models?'/v1/models':'/v1/chat/completions',method,headers,signal,agent:false,maxHeaderSize:8192},res=>{
   const status=res.statusCode??0,ok=status>=200&&status<300;
   if(!ok){res.destroy();resolve({ok,status,body:null});return;}
   resolve({ok,status,body:Readable.toWeb(res)});
  });
  req.once('error',reject);req.end(body);
 });
}

export async function listLocalModels(endpoint,{timeout=5000,request=localModelRequest,signal}={}){
 if(!localChatEndpoint(endpoint))throw Error('Choose Ollama, LM Studio, llama.cpp, or a loopback provider first.');
 const deadline=AbortSignal.timeout(timeout),pending=signal?AbortSignal.any([signal,deadline]):deadline;
 const endpointModels=endpoint.replace(/\/chat\/completions$/,'/models');
 let response;
 try{response=await request(endpointModels,{method:'GET',signal:pending});}
 catch{throw Error('Could not reach the local model server. Start it, then try /models again.');}
 if(!response?.ok||!response.body)throw Error('The local server did not return a model list. Check its port and OpenAI-compatible API.');
 const reader=response.body.getReader(),blocks=[];
 let length=0;
 try{
  for(;;){
   const {done,value}=await reader.read();
   if(done)break;
   length+=value.byteLength;
   if(length>MAX_MODELS_BYTES)throw Error();
   blocks.push(value);
  }
  const parsed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(blocks,length)));
  if(!Array.isArray(parsed?.data))throw Error();
  const ids=new Set();
  for(const item of parsed.data){
   if(validLocalModel(item?.id))ids.add(item.id);
   if(ids.size>=MAX_MODELS)break;
  }
  return [...ids].sort((a,b)=>a.localeCompare(b,'en'));
 }catch{throw Error('The local model list was invalid, interrupted, or too large.');}
 finally{void reader.cancel().catch(()=>{});reader.releaseLock();}
}
