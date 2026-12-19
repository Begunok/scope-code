import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {providerPreset,providerKey,providerHeaders,authorizeOpenRouter} from '../lib/providers.mjs';

test('presets target exact documented endpoints; only custom can override',()=>{
 const p=providerPreset('openai');
 assert.equal(p.endpoint,'https://api.openai.com/v1/chat/completions');
 assert.equal(providerPreset('openrouter').endpoint,'https://openrouter.ai/api/v1/chat/completions');
 assert.equal(providerPreset('zen').endpoint,'https://opencode.ai/inference/openai/v1/chat/completions');
 assert.equal(providerPreset('go').endpoint,'https://opencode.ai/inference/go/openai/v1/chat/completions');
 assert.equal(providerPreset('custom','https://local.invalid/api/chat/completions/').endpoint,'https://local.invalid/api/chat/completions');
 assert.throws(()=>providerPreset('openai','https://other.invalid/chat/completions'));
 for(const invalid of ['__proto__','constructor','missing'])assert.throws(()=>providerPreset(invalid));
 for(const invalid of ['http://local.invalid/chat/completions','https://user:pass@x.invalid/chat/completions','https://local.invalid/chat/completions?a=1','https://local.invalid/v1','https://local.invalid/chat/completions#x'])assert.throws(()=>providerPreset('custom',invalid));
});

test('named and session keys never cross preset destination boundaries',()=>{
 const env={OPENAI_API_KEY:'test-openai',OPENROUTER_API_KEY:'test-openrouter',OPENCODE_API_KEY:'test-opencode',SCOPE_CODE_API_KEY:'explicit-custom'};
 const session={provider:'openrouter',key:'session-for-openrouter'};
 for(const name of ['openai','opencode-zen','opencode-go']){
  const p=providerPreset(name);
  assert.equal(providerKey(p.endpoint,{env,session}),env[p.keyEnv]);
 }
 assert.equal(providerKey(providerPreset('openrouter').endpoint,{env,session}),session.key);
 assert.equal(providerKey(providerPreset('openrouter').endpoint,{env}),env.OPENROUTER_API_KEY);
 for(const alternate of ['https://openrouter.ai:9443/api/v1/chat/completions','https://openrouter.ai/api/v2/chat/completions','https://openrouter.ai.x.invalid/api/v1/chat/completions']){
  assert.equal(providerKey(alternate,{env,session}),env.SCOPE_CODE_API_KEY);
  assert.equal(providerKey(alternate,{env:{},session}),undefined);
 }
 assert.equal(providerKey(providerPreset('openrouter').endpoint,{env:{SCOPE_CODE_API_KEY:'custom-only'}}),undefined);
 assert.equal(providerKey(providerPreset('openrouter').endpoint,{env:{OPENROUTER_API_KEY:'bad\r\nvalue'}}),undefined);
});

test('Go session header is sent only to the official Go endpoint',()=>{
 const sessionId='ses_ScopeStable123',go=providerPreset('go').endpoint;
 assert.deepEqual(providerHeaders(go,{sessionId}),{'x-opencode-session':sessionId});
 assert.deepEqual(providerHeaders(providerPreset('zen').endpoint,{sessionId}),{});
 assert.deepEqual(providerHeaders('https://local.invalid/api/chat/completions',{sessionId}),{});
 assert.throws(()=>providerHeaders(go,{}));
});

test('official headless authorization uses PKCE and exactly one fixed-host exchange',async()=>{
 const entries=[];
 const issued='sk-or-v1-'+('synthetictest'.repeat(4));
 let calls=0;
 const got=await authorizeOpenRouter({
  log:s=>entries.push(s),ask:async()=> 'one_time_test_code',
  request:async (url,opts)=>{
   calls++;assert.equal(url,'https://openrouter.ai/api/v1/auth/keys');
   assert.equal(opts.method,'POST');assert.equal(opts.redirect,'error');assert.ok(!opts.headers.Authorization);
   const body=JSON.parse(opts.body);assert.equal(body.code,'one_time_test_code');
   assert.equal(body.code_challenge_method,'S256');
   const auth=new URL(entries[1]);assert.equal(auth.href.startsWith('https://openrouter.ai/auth?'),true);
   assert.equal(auth.searchParams.get('callback_url'),null);
   assert.equal(auth.searchParams.get('code_challenge_method'),'S256');
   assert.equal(auth.searchParams.get('code_challenge'),createHash('sha256').update(body.code_verifier).digest('base64url'));
   assert.ok(!entries.join(' ').includes(body.code_verifier));
   return Response.json({key:issued,user_id:'synthetic-user'});
  }
 });
 assert.deepEqual(got,{provider:'openrouter',key:issued});
 assert.equal(calls,1);
 assert.ok(!entries.join(' ').includes(issued));
});

test('cancellation and malformed codes do not contact an auth server; errors never retry',async()=>{
 let calls=0;const log=()=>{},request=async()=>{calls++;return new Response('discard', {status:403});};
 assert.equal(await authorizeOpenRouter({log,ask:()=>'',request}),null);
 await assert.rejects(authorizeOpenRouter({log,ask:()=> 'https://example.invalid/code',request}),/one-time/);
 await assert.rejects(authorizeOpenRouter({log,ask:()=> 'sk-or-v1-pasted-key',request}),/one-time/);
 assert.equal(calls,0);
 await assert.rejects(authorizeOpenRouter({log,ask:()=> 'one_time_test_code',request}),/rejected/);
 assert.equal(calls,1);
});
