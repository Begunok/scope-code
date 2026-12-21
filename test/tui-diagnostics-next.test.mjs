import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn,spawnSync} from 'node:child_process';
import {Desk,requestStatus} from '../lib/tui.mjs';
import {Profile} from '../lib/config.mjs';
import {ScopeError} from '../lib/diagnostics.mjs';

const cli=fileURLToPath(new URL('../bin/scopecode.mjs',import.meta.url));
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'scope-next-diagnostics-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;
}
const pty=process.platform==='linux'&&spawnSync('script',['--version']).status===0;
const clock=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
function openTerminal(t,cwd,{provider=false,status='429'}={}){
 const marker=path.join(cwd,'calls.log'),preload=path.join(cwd,'mock-provider.mjs');
 fs.writeFileSync(preload,`import fs from 'node:fs'; globalThis.fetch=async (url,{signal}={})=>{
  fs.appendFileSync(process.env.SCOPE_TEST_CALLS,'one call\\n');
  await new Promise(resolve=>setTimeout(resolve,300));
  if(process.env.SCOPE_TEST_HTTP==='timeout')throw new DOMException('PRIVATE_PROVIDER_TIMEOUT','TimeoutError');
  return new Response('PRIVATE_PROVIDER_BODY',{status:Number(process.env.SCOPE_TEST_HTTP)});
 };`);
 const launch='stty rows 19 cols 38; exec node --import "$SCOPE_TEST_PRELOAD" "$SCOPE_TEST_CLI" --root "$SCOPE_TEST_ROOT" --no-intro'+(provider?' --model test-fixture':'');
 const child=spawn('script',['-qefc',launch,'/dev/null'],{
  env:{...process.env,NO_COLOR:'1',TERM:'xterm',XDG_CONFIG_HOME:cwd,HOME:cwd,OPENAI_API_KEY:'PRIVATE_FIXTURE_KEY',
   SCOPE_TEST_PRELOAD:preload,SCOPE_TEST_CALLS:marker,SCOPE_TEST_CLI:cli,SCOPE_TEST_ROOT:cwd,SCOPE_TEST_HTTP:status},
  stdio:['pipe','pipe','pipe'],
 });
 t.after(()=>child.kill());
 let output='';child.stdout.on('data',d=>{output=(output+d.toString()).slice(-400000);});
 child.stderr.on('data',d=>{output=(output+d.toString()).slice(-400000);});
 const closed=new Promise(resolve=>child.once('close',resolve));
 return {
  marker, text:()=>output, write:s=>child.stdin.write(s),
  async wait(pattern){
   const deadline=Date.now()+9500;
   while(Date.now()<deadline){if(pattern.test(output))return;await new Promise(r=>setTimeout(r,15));}
   throw Error('Missing terminal output '+pattern+' (tail '+output.slice(-800)+')');
  },
  async close(){child.stdin.write('\x03');assert.equal(await closed,0);},
 };
}

test('38-column terminal explains why hi is blocked without making a provider request',{skip:!pty},async t=>{
 const cwd=fixture(t),cli=openTerminal(t,cwd);
 await cli.wait(/\[F1\] Menu/);
 cli.write('hi\r');
 await cli.wait(/REQUEST PREVIEW/);
 await cli.wait(/Not sent \[PROVIDER_MODEL\]/);
 await cli.wait(/Set a model with \/model MODEL_ID/);
 assert.equal(fs.existsSync(cli.marker),false);
 cli.write('\x07');
 await cli.wait(/Error \[PROVIDER_MODEL\]/);
 assert.equal(fs.existsSync(cli.marker),false);
 cli.write('\x15/errors\r');
 await cli.wait(/RECENT ERRORS/);
 await cli.wait(/\d{2}:\d{2}:\d{2}Z PROVIDER_MODEL/);
 assert.doesNotMatch(cli.text(),/PRIVATE_FIXTURE_KEY/);
 await cli.close();
});
for(const {status,code,banner} of [
 {status:'429',code:'PROVIDER_RATE_LIMIT',banner:/HTTP 429\. Check provider quota/},
 {status:'timeout',code:'PROVIDER_TIMEOUT',banner:/No complete reply arrived/},
]){
 test('38-column terminal shows pending and '+code+' without retrying or leaking provider internals',{skip:!pty},async t=>{
  const cwd=fixture(t),cli=openTerminal(t,cwd,{provider:true,status});
  await cli.wait(/\[F1\] Menu/);
  cli.write('hi\r');await cli.wait(/Draft ready/);
  assert.equal(fs.existsSync(cli.marker),false);
  cli.write('\x07');await cli.wait(/Waiting for provider/);
  await cli.wait(new RegExp('Failed \\['+code+'\\]'));
  await cli.wait(banner);
  await cli.wait(/Draft kept\. No automatic retry\./);
  assert.equal(fs.readFileSync(cli.marker,'utf8'),'one call\n');
  cli.write('\x15/debug\r');
  await cli.wait(/REQUEST DIAGNOSTICS/);
  await cli.wait(new RegExp('\\d{2}:\\d{2}:\\d{2}Z '+code));
  assert.doesNotMatch(cli.text(),/PRIVATE_PROVIDER_(BODY|TIMEOUT)|PRIVATE_FIXTURE_KEY/);
  await cli.close();
 });
}

test('diagnostic memory is bounded and stores fixed codes, phases, timestamps, and HTTP numbers only',async t=>{
 const cwd=fixture(t),p=new Profile(path.join(cwd,'settings.json'));
 const d=new Desk(p,cwd,'unit',{debug:true,output:{write(){}}});
 for(let i=0;i<45;i++)d.reportError(new ScopeError('PROVIDER_AUTH','Provider HTTP 401. PRIVATE_KEY_OR_ENDPOINT'));
 assert.equal(d.diagnosticEvents.length,32);
 for(const event of d.diagnosticEvents){
  assert.deepEqual(Object.keys(event),['time','code','phase','http']);
  assert.match(event.time,clock);assert.equal(event.code,'PROVIDER_AUTH');
  assert.equal(event.phase,'blocked');assert.equal(event.http,401);
 }
 assert.doesNotMatch(JSON.stringify(d.diagnosticEvents),/PRIVATE_KEY_OR_ENDPOINT/);
 assert.doesNotMatch(JSON.stringify(d.notice),/PRIVATE_KEY_OR_ENDPOINT/);
 d.reportError(new Error('SECRET_FIXTURE_PATH'));
 assert.equal(d.diagnosticEvents.at(-1).code,'COMMAND_FAILED');
 assert.doesNotMatch(JSON.stringify(d.diagnosticEvents),/SECRET_FIXTURE_PATH/);
});

test('fixed provider phase notifications are recorded without arbitrary callback values or reply data',async t=>{
 const cwd=fixture(t),p=new Profile(path.join(cwd,'settings.json'));
 p.set('model','test');
 let rendered='';
 const d=new Desk(p,cwd,'unit',{debug:true,output:{rows:18,columns:38,write(s){rendered=s;}},
  async api(_plan,onPhase){
   onPhase('CONNECTING');
   onPhase('UNEXPECTED_RAW_ENDPOINT_AND_KEY');
   onPhase('READING');
   assert.match(rendered,/Reading provider reply/);
   return {text:'UNIQUE_REPLY_FIXTURE',usage:{prompt_tokens:2,completion_tokens:3}};
  }});
 await d.handle('TYPE','UNIQUE_PROMPT_FIXTURE');await d.handle('ENTER');await d.handle('SEND');
 assert.equal(d.calls,1);
 assert.deepEqual(d.diagnosticEvents.map(e=>e.code),['START','PREVIEW_READY','REQUEST_APPROVED','CONNECTING','READING','REPLY_RECEIVED']);
 await d.command('/debug');d.render();
 assert.match(rendered,/REQUEST DIAGNOSTICS/);
 assert.doesNotMatch(rendered,/UNIQUE_(PROMPT|REPLY)|UNEXPECTED_RAW/);
});

test('request animation is bounded and offers a static mode without losing live status',()=>{
 assert.deepEqual([0,240,480,720,960].map(ms=>requestStatus(ms,'CONNECTING')[0]),['|','/','-','\\','|']);
 assert.equal(requestStatus(1240,'READING',{motion:false}),'· Reading provider reply · 1s');
 assert.equal(requestStatus(-10,'CONNECTING',{motion:false}),'· Waiting for provider · 0s');
});
