import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {activeFileMention,insertFileAnchor} from '../lib/file-hints.mjs';
import {Desk,Editor} from '../lib/tui.mjs';
import {Profile} from '../lib/config.mjs';

function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'scope-file-hints-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 fs.mkdirSync(path.join(dir,'src'));
 fs.writeFileSync(path.join(dir,'src','file.js'),'public first\npublic second\npublic third\n');
 fs.writeFileSync(path.join(dir,'src','with space.js'),'OUTSIDE_REQUEST\nsecond only\nthird only\n');
 fs.writeFileSync(path.join(dir,'README'),'plain extensionless\n');
 fs.writeFileSync(path.join(dir,'hidden.js'),'must not surface\n');
 fs.writeFileSync(path.join(dir,'.env'),'donotread');
 fs.writeFileSync(path.join(dir,'.scopeignore'),'hidden.js\n');
 return dir;
}
test('active @ completion preserves cursor surroundings, quoted spaces, punctuation and suffixes',()=>{
 const s='Read @part#L2-L3, then keep @other.js.';
 const active=activeFileMention(s,7);
 assert.deepEqual(active,{start:5,end:16,query:'p',suffix:'#L2-L3'});
 assert.deepEqual(insertFileAnchor(s,active,'@"src/with space.js"'),{
  text:'Read @"src/with space.js"#L2-L3, then keep @other.js.',cursor:31,
 });
 const q='Try @"src/a b#tag.js"#L20-25 now';
 const middle=activeFileMention(q,11);
 assert.equal(middle.query,'src/a');
 assert.equal(middle.suffix,'#L20-25');
 assert.equal(insertFileAnchor(q,middle,'@src/file.js').text,'Try @src/file.js#L20-25 now');
 assert.equal(activeFileMention('Mail hello@company.com',22),null);
 assert.equal(activeFileMention('In code `@not-a-path',16),null);
 assert.equal(activeFileMention('/set value @file',16),null);
 const unclosed='Explain @"with sp more words';
 assert.equal(insertFileAnchor(unclosed,activeFileMention(unclosed,18),'@"with space.js"').text,'Explain @"with space.js" more words');
});
test('inline picker only inserts an anchor, with selected exact lines sent only after preview',async t=>{
 const cwd=fixture(t),p=new Profile(path.join(cwd,'settings.json'));
 p.set('model','test');
 let rendered='',sends=0;
 const d=new Desk(p,cwd,'test',{output:{columns:38,rows:18,write:s=>{rendered=s;}},api:async()=>{sends++;return {text:'ok'};}});
 const draft='Read @src/with#L2-L3 then be terse';
 d.editor=new Editor(draft,draft.indexOf('#')+1);
 await d.handle('LEFT');
 await d.inlineFiles.promise;
 const panel=rendered.split(/\x1b\[\d+;1H/).map(x=>x.replace(/\x1b\[[\d;]*[mK]/g,''));
 const at=panel.findIndex(s=>s.includes('› @src/with space.js'));
 assert.ok(at>=0);
 assert.match(panel[at+1],/> Read @src\/with_#/);
 assert.equal(d.plan,null);
 await d.handle('TAB');
 assert.equal(d.editor.text,'Read @"src/with space.js"#L2-L3 then be terse');
 assert.equal(d.plan,null);assert.equal(sends,0);assert.equal(d.calls,0);
 await d.handle('ENTER');
 assert.equal(d.menu,'preview');assert.equal(sends,0);
 assert.deepEqual(d.plan.pieces.map(({path,start,end,text})=>({path,start,end,text})),[{path:'src/with space.js',start:2,end:3,text:'second only\nthird only'}]);
 assert.doesNotMatch(d.plan.body,/OUTSIDE_REQUEST/);
 await d.handle('ESC');assert.equal(d.plan,null);
});
test('picker keeps the current draft and excludes unsafe entries',async t=>{
 const cwd=fixture(t),p=new Profile(path.join(cwd,'settings.json'));
 const d=new Desk(p,cwd,'test',{output:{columns:88,rows:30,write(){}}});
 d.editor=new Editor('Review once',6);
 await d.handle('PALETTE');await d.handle('TYPE','Browse project files');await d.handle('ENTER');
 assert.equal(d.menu,'files');assert.equal(d.editor.text,'Review once');
 const paths=d.choices().map(x=>x[0]);
 assert.ok(paths.includes('README'));assert.ok(paths.includes('src/file.js'));
 assert.ok(!paths.some(x=>x.includes('hidden')||x.startsWith('.env')));
 await d.handle('TYPE','readm');assert.deepEqual(d.choices().map(x=>x[0]),['README']);
 await d.handle('ENTER');assert.equal(d.menu,'');
 assert.equal(d.editor.text,'Review @./README once');
 await d.openFilePicker('no-such-file');assert.deepEqual(d.choices(),[]);
 await d.handle('ESC');assert.equal(d.editor.text,'Review @./README once');
 assert.equal(d.plan,null);
});
test('typing ordinary prose or an email does not enumerate the workspace',async t=>{
 const cwd=fixture(t),p=new Profile(path.join(cwd,'settings.json'));
 const d=new Desk(p,cwd,'test',{output:{columns:38,rows:14,write(){}}});
 d.workspaceChoices=()=>{throw Error('must not enumerate');};
 await d.handle('TYPE','Explain mail@domain.test');
 assert.equal(d.inlineFiles??null,null);assert.equal(d.currentHints(),null);
});

const cli=fileURLToPath(new URL('../bin/scopecode.mjs',import.meta.url));
test('real 38-column terminal shows file hints above the composer and Tab never previews',{skip:process.platform!=='linux'||spawnSync('script',['--version']).status!==0},async t=>{
 const cwd=fixture(t);
 const child=spawn('script',['-qefc','stty rows 18 cols 38; exec node "$SCOPE_FILE_ENTRY" --root "$SCOPE_FILE_ROOT" --no-intro','/dev/null'],{
  env:{...process.env,NO_COLOR:'1',TERM:'xterm',XDG_CONFIG_HOME:cwd,SCOPE_FILE_ROOT:cwd,SCOPE_FILE_ENTRY:cli},stdio:['pipe','pipe','pipe'],
 });
 t.after(()=>child.kill());child.stderr.resume();
 let raw='';child.stdout.on('data',data=>{raw=(raw+data.toString()).slice(-400000);});
 const wait=async match=>{for(let i=0;i<350;i++){if(match.test(raw))return;await new Promise(r=>setTimeout(r,10));}throw Error('Missing terminal output '+match);};
 await wait(/\[F1\] Menu/);
 child.stdin.write('Read @src/fi');
 await wait(/› @src\/file\.js[^\x1b]*\x1b\[0m\x1b\[K\x1b\[\d+;1H[^\x1b]*> Read @src\/fi_/);
 child.stdin.write('\t');
 await wait(/> Read @src\/file\.js _/);
 assert.doesNotMatch(raw,/REQUEST PREVIEW/);
 child.stdin.write('\r');
 await wait(/REQUEST PREVIEW/);
 await wait(/Nothing sent yet/);
 child.stdin.write('\x03');
 assert.equal(await new Promise(resolve=>child.once('close',resolve)),0);
});
