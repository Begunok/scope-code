import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {commandCatalog, commandHints, suggestionCompletion} from '../lib/command-hints.mjs';
import {Desk} from '../lib/tui.mjs';
import {Profile} from '../lib/config.mjs';

const extra=[
 {name:'/dev',summary:'Local tools',usage:'/dev [ACTION]'},
 {name:'/dev status',summary:'Show workspace state'},
 {name:'/dev search',summary:'Find local text',usage:'/dev search QUERY'},
];
const catalog=commandCatalog(extra);
const hints=(s,c=s.length)=>commandHints(s,c,catalog);
test('catalog ranks exact matches, rejects duplicate or unsafe entries, and bounds raw input',()=>{
 assert.equal(hints('/pro').matches[0].name,'/providers');
 assert.equal(hints('/provider').matches[0].name,'/provider');
 assert.deepEqual(hints('/DEV').matches.map(c=>c.name),['/dev']);
 assert.equal(hints('/exi').matches[0].name,'/quit');
 assert.equal(hints('make a /dev'),null);
 assert.equal(hints('/model\nthen do work'),null);
 assert.equal(hints('/'+ 'a'.repeat(5000)),null);
 const validated=commandCatalog([{name:'/model', summary:'override'},{name:'/bad',summary:'control\u001b[0m'},
  {name:'/okay',summary:'clean',usage:'/other'}]);
 assert.notEqual(validated.find(q=>q.name==='/model').summary,'override');
 assert.equal(validated.some(q=>['/bad','/okay'].includes(q.name)),false);
});
test('nested suggestions are only shown after the parent and preserve the current argument',()=>{
 assert.equal(hints('/dev').matches.length,1);
 assert.deepEqual(hints('/dev ').matches.map(c=>c.name),['/dev status','/dev search']);
 assert.deepEqual(suggestionCompletion('/dev sea',hints('/dev sea')),{text:'/dev search ',cursor:12});
 const argument=hints('/dev search exact text');
 assert.equal(argument.matches[0].usage,'/dev search QUERY');
 assert.equal(argument.selectable,false);
 assert.equal(suggestionCompletion('/dev search exact text',argument),null);
 assert.deepEqual(suggestionCompletion('  /mo',hints('  /mo')),{text:'  /model ',cursor:9});
});

function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'scope-command-hints-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;
}
test('suggestions are directly above the real composer and never execute on Tab or highlight alone',async t=>{
 const cwd=fixture(t),p=new Profile(path.join(cwd,'settings.json'));
 let screen='';
 const d=new Desk(p,cwd,'test',{commandCatalog:extra,output:{rows:16,columns:38,write(s){screen=s;}},api:()=>{throw Error('network forbidden');}});
 await d.handle('TYPE','/mo');d.render();
 const framed=screen.split(/\x1b\[\d+;1H/).map(x=>x.replace(/\x1b\[[\d;]*[mK]/g,'').trim());
 assert.equal(framed.findIndex(s=>s.includes('/mo_'))-framed.findIndex(s=>s.includes('/model  Show')),1);
 assert.equal(d.editor.text,'/mo');
 await d.handle('TAB');assert.equal(d.editor.text,'/model ');assert.equal(d.news.length,1);
 await d.handle('ENTER');assert.match(d.news.at(-1)[1],/^Model:/);
 await d.handle('TYPE','/');await d.handle('DOWN');await d.handle('ENTER');
 assert.equal(d.editor.text,'/context ');assert.equal(d.plan,null);
 await d.handle('ESC');d.render();assert.equal(d.menu,'');assert.equal(d.editor.text,'/context ');
 await d.handle('ESC');assert.equal(d.menu,'palette');
 await d.handle('ESC');await d.handle('CLEAR');await d.handle('TAB');assert.equal(d.menu,'modes');
 await d.handle('ESC');await d.handle('TYPE','Explain this');await d.handle('ENTER');
 assert.equal(d.menu,'preview');assert.equal(d.calls,0);assert(d.plan);
});

const cli=fileURLToPath(new URL('../bin/scopecode.mjs',import.meta.url));
test('the installed CLI entry point shows hints and visibly completes in a narrow PTY',{skip:process.platform!=='linux'||spawnSync('script',['--version']).status!==0},async t=>{
 const cwd=fixture(t);
 const child=spawn('script',['-qefc','stty rows 16 cols 38; exec node "$SCOPE_HINT_ENTRY" --root "$SCOPE_HINT_ROOT" --no-intro','/dev/null'],{
  env:{...process.env,NO_COLOR:'1',TERM:'xterm',XDG_CONFIG_HOME:cwd,SCOPE_HINT_ROOT:cwd,SCOPE_HINT_ENTRY:cli},stdio:['pipe','pipe','pipe'],
 });
 t.after(()=>child.kill());child.stderr.resume();
 let raw='';child.stdout.on('data',b=>{raw=(raw+b.toString()).slice(-400000);});
 const wait=async pattern=>{for(let i=0;i<350;i++){if(pattern.test(raw))return;await new Promise(r=>setTimeout(r,10));}throw Error('Missing terminal output '+pattern);};
 await wait(/\[F1\] Menu/);
 child.stdin.write('/mo');
 await wait(/› \/model  Show[^\x1b]*\x1b\[0m\x1b\[K\x1b\[\d+;1H[^\x1b]*> \/mo_/);
 child.stdin.write('\t');
 await wait(/> \/model _/);
 assert.doesNotMatch(raw,/REQUEST PREVIEW/);
 child.stdin.write('\r');
 await wait(/Model: \(not set\)/);
 child.stdin.write('\x03');
 assert.equal(await new Promise(resolve=>child.once('close',resolve)),0);
});

test('add-on menus filter, palette stages argument commands, and nested Tab preserves drafts',async t=>{
 const cwd=fixture(t),p=new Profile(path.join(cwd,'settings.json'));
 let screen='';
 const d=new Desk(p,cwd,'test',{output:{rows:25,columns:58,write(s){screen=s;}},api:()=>{throw Error('network forbidden');}});
 await d.handle('TYPE','/draft sa');await d.handle('TAB');
 assert.equal(d.editor.text,'/draft save ');assert.equal(d.drafts,undefined);
 await d.handle('TYPE','alpha :: alpha task');await d.handle('ENTER');
 await d.handle('TYPE','/draft save beta :: beta task');await d.handle('ENTER');
 await d.handle('TYPE','/drafts');await d.handle('ENTER');
 assert.equal(d.menu,'drafts');d.render();assert.match(screen,/Session drafts/);
 assert.equal(d.choices().length,2);
 await d.handle('TYPE','bet');assert.deepEqual(d.choices(),[['beta','/draft load beta']]);
 await d.handle('ENTER');assert.equal(d.menu,'');assert.equal(d.editor.text,'beta task');assert.equal(d.calls,0);
 await d.handle('PALETTE');await d.handle('TYPE','/find');await d.handle('ENTER');
 assert.equal(d.menu,'');assert.equal(d.editor.text,'/find ');
});

test('desktop menus are centered over the workspace, keep one highlight, and support paging/click selection',async t=>{
 const cwd=fixture(t),p=new Profile(path.join(cwd,'settings.json'));
 let screen='';
 const output={rows:30,columns:100,write(s){screen=s;}};
 const d=new Desk(p,cwd,'test',{output});
 await d.handle('TYPE','Draft stays in the composer');
 await d.handle('PALETTE');d.render();
 const framed=()=>screen.split(/\x1b\[\d+;1H/).map(x=>x.replace(/\x1b\[[\d;]*[mK]/g,''));
 let rows=framed();
 const top=rows.findIndex(x=>x.includes('╭'));
 const modal=rows[top];
 assert.ok(top>2);
 assert.equal(modal.indexOf('╭'),Math.floor((99-74)/2));
 assert.match(rows[top+1],/Command palette/);
 assert.ok(rows.some(x=>x.includes('Draft stays in the composer')));
 assert.equal(rows.filter(row=>row.includes(' › ')).length,1);
 await d.handle('PGDN');assert.ok(d.index>0);d.render();
 const selectable=[...d.menuHits].at(-1);
 await d.handle('MOUSE',{y:selectable[0],x:selectable[1].left,code:0});
 assert.equal(d.index,selectable[1].index);assert.equal(d.menu,'palette');
 await d.handle('TYPE','permissions');assert.equal(d.index,0);d.render();
 assert.match(framed().join('\n'),/Permissions/);
 await d.handle('ESC');await d.handle('PALETTE');await d.handle('TYPE','prvdr');
 assert.equal(d.choices()[0][1],'/providers');
 await d.handle('ESC');d.render();rows=framed();
 assert.equal(d.editor.text,'Draft stays in the composer');
 assert.equal(rows.some(x=>x.includes('╭')),false);
 output.columns=38;output.rows=14;
 await d.handle('PALETTE');d.render();rows=framed();
 assert.equal(rows.some(x=>x.includes('╭')),false);
 assert.ok(rows.some(x=>x.startsWith(' Command palette')));
 assert.ok(rows.some(x=>/Esc/.test(x)));
});

test('the bundled project utilities are available as nested interactive completions',async t=>{
 const cwd=fixture(t),p=new Profile(path.join(cwd,'settings.json'));
 const d=new Desk(p,cwd,'test',{output:{rows:16,columns:38,write(){}},api:()=>{throw Error('network forbidden');}});
 await d.handle('TYPE','/dev run');await d.handle('TAB');
 assert.equal(d.editor.text,'/dev runtime');assert.equal(d.news.length,1);
 await d.handle('ENTER');assert.match(d.news.at(-1)[1],/Node/);
 assert.equal(d.calls,0);assert.equal(d.plan,null);
});
