import {createHash,randomBytes} from 'node:crypto';
import {localChatEndpoint} from './local-models.mjs';

const endpoints={
 openai:'https://api.openai.com/v1/chat/completions',
 openrouter:'https://openrouter.ai/api/v1/chat/completions',
 'opencode-zen':'https://opencode.ai/inference/openai/v1/chat/completions',
 'opencode-go':'https://opencode.ai/inference/go/openai/v1/chat/completions',
};
const openCodeDocs='https://opencode.ai/docs/console/harnesses';
const oauthDocs='https://openrouter.ai/docs/guides/overview/auth/oauth';
export const providerPresets=Object.freeze({
 openai:Object.freeze({id:'openai',name:'OpenAI API',endpoint:endpoints.openai,keyEnv:'OPENAI_API_KEY',docs:'https://developers.openai.com/api/reference/resources/chat'}),
 openrouter:Object.freeze({id:'openrouter',name:'OpenRouter',endpoint:endpoints.openrouter,keyEnv:'OPENROUTER_API_KEY',docs:oauthDocs}),
 'opencode-zen':Object.freeze({id:'opencode-zen',name:'OpenCode Console (Zen)',endpoint:endpoints['opencode-zen'],keyEnv:'OPENCODE_API_KEY',docs:openCodeDocs}),
 'opencode-go':Object.freeze({id:'opencode-go',name:'OpenCode Go',endpoint:endpoints['opencode-go'],keyEnv:'OPENCODE_API_KEY',docs:openCodeDocs,requiresSession:true}),
 ollama:Object.freeze({id:'ollama',name:'Ollama',endpoint:'http://127.0.0.1:11434/v1/chat/completions',local:true,docs:'https://docs.ollama.com/api/openai-compatibility'}),
 'lm-studio':Object.freeze({id:'lm-studio',name:'LM Studio',endpoint:'http://127.0.0.1:1234/v1/chat/completions',local:true,docs:'https://lmstudio.ai/docs/developer/openai-compat'}),
 'llama.cpp':Object.freeze({id:'llama.cpp',name:'llama.cpp',endpoint:'http://127.0.0.1:9931/v1/chat/completions',local:true,docs:'https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md'}),
 local:Object.freeze({id:'local',name:'Local OpenAI-compatible',endpoint:null,local:true,docs:null}),
 custom:Object.freeze({id:'custom',name:'OpenAI-compatible HTTPS',endpoint:null,keyEnv:'SCOPE_CODE_API_KEY',docs:null})
});
const aliases=Object.freeze({lmstudio:'lm-studio',llama:'llama.cpp','llama-cpp':'llama.cpp',zen:'opencode-zen',opencode:'opencode-zen',go:'opencode-go',compatible:'custom'});
const endpointSet=new Map(Object.values(providerPresets).filter(p=>p.endpoint).map(p=>[p.endpoint,p]));

export function normalizeEndpoint(input){
 if(typeof input!=='string'||!input.trim())throw Error('Select an HTTPS chat-completions endpoint.');
 let url;try{url=new URL(input);}catch{throw Error('Select a valid HTTPS chat-completions endpoint.');}
 if(url.protocol!=='https:'||url.username||url.password||url.href.includes('?')||url.href.includes('#'))throw Error('Provider endpoint must use HTTPS, without credentials, query or fragment.');
 url.pathname=url.pathname.replace(/\/+$/,'');
 if(!url.pathname.endsWith('/chat/completions'))throw Error('Provider endpoint must end in /chat/completions.');
 return url.href;
}
export function providerPreset(id,customEndpoint){
 const name=String(id||'').trim().toLowerCase();
 const canonical=Object.hasOwn(aliases,name)?aliases[name]:name;
 if(!Object.hasOwn(providerPresets,canonical))throw Error('Unknown provider preset. Run providers list for the available connections.');
 if(canonical==='local'){
  if(!localChatEndpoint(customEndpoint))throw Error('Use http://127.0.0.1:PORT/v1/chat/completions for a local endpoint.');
  return Object.freeze({...providerPresets.local,endpoint:customEndpoint});
 }
 if(canonical==='custom')return Object.freeze({...providerPresets.custom,endpoint:normalizeEndpoint(customEndpoint)});
 if(customEndpoint!==undefined)throw Error('Only local and custom accept an endpoint override.');
 return providerPresets[canonical];
}
export function identifyProvider(endpoint){
 if(localChatEndpoint(endpoint))return endpointSet.get(endpoint)||providerPresets.local;
 return endpointSet.get(normalizeEndpoint(endpoint))||providerPresets.custom;
}
function validKey(s){return typeof s==='string'&&/^[!-~]{1,4096}$/.test(s);}
export function providerKey(endpoint,{env=process.env,session}={}){
 const p=identifyProvider(endpoint);
 if(p.local)return undefined;
 // A session key and official env variables are never sent to an endpoint override,
 // including alternate ports, paths, or lookalike hosts.
 if(p.id==='openrouter'&&session?.provider===p.id&&validKey(session.key))return session.key;
 const value=env?.[p.keyEnv];
 return validKey(value)?value:undefined;
}
export function providerHeaders(endpoint,{sessionId}={}){
 if(!identifyProvider(endpoint).requiresSession)return {};
 if(typeof sessionId!=='string'||!/^ses_[a-zA-Z0-9_-]{8,96}$/.test(sessionId))throw Error('OpenCode Go requires a stable session ID.');
 return {'x-opencode-session':sessionId};
}
async function boundedJSON(response){
 const reader=response.body?.getReader?.();
 if(!reader)throw Error('OpenRouter returned no authorization response.');
 const blocks=[];let len=0;
 try{
  for(;;){
   const {done,value}=await reader.read();if(done)break;
   len+=value.byteLength;
   if(len>8192){await reader.cancel().catch(()=>{});throw Error('OpenRouter returned an oversized authorization response.');}
   blocks.push(Buffer.from(value));
  }
 }finally{reader.releaseLock();}
 let data;try{data=JSON.parse(Buffer.concat(blocks).toString('utf8'));}catch{throw Error('OpenRouter returned an invalid authorization response.');}
 return data;
}

// Official headless (no callback) authorization. The browser displays one code; the
// verifier never leaves this process until the one exchange for that exact code.
export async function authorizeOpenRouter({ask,log=console.log,request=fetch}={}){
 if(typeof ask!=='function')throw Error('OpenRouter authorization requires a user prompt.');
 const verifier=randomBytes(32).toString('base64url');
 const challenge=createHash('sha256').update(verifier).digest('base64url');
 const auth=new URL('https://openrouter.ai/auth');
 auth.search=new URLSearchParams({code_challenge:challenge,code_challenge_method:'S256',key_label:'Scope Code',expiration:'1-day'});
 const expires=Date.now()+10*60*1000;
 log('Open this official OpenRouter page and review the key and billing settings:');
 log(auth.href);
 log('The key is kept only in the current Scope Code session.');
 const answer=await ask('Paste the one-time authorization code (Enter to cancel): ');
 if(answer==null||!String(answer).trim())return null;
 if(Date.now()>expires)throw Error('The OpenRouter authorization session expired. Start again.');
 const code=String(answer).trim();
 if(!/^[A-Za-z0-9._~-]{1,2048}$/.test(code)||/^sk[-_]/i.test(code))throw Error('Paste the one-time OpenRouter code, not a URL or API key.');
 let response;
 try{response=await request('https://openrouter.ai/api/v1/auth/keys',{
  method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},redirect:'error',
  body:JSON.stringify({code,code_verifier:verifier,code_challenge_method:'S256'}),
  signal:AbortSignal.timeout(15000)
 });}catch{throw Error('OpenRouter authorization exchange failed. No automatic retry.');}
 if(!response.ok){await response.body?.cancel?.().catch(()=>{});throw Error('OpenRouter rejected the authorization exchange. Start again.');}
 const data=await boundedJSON(response);
 if(typeof data?.key!=='string'||!/^sk-or-v\d+-[A-Za-z0-9_-]{20,1024}$/.test(data.key))throw Error('OpenRouter did not return a usable API key.');
 return Object.freeze({provider:'openrouter',key:data.key});
}
