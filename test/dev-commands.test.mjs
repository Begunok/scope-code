import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {DEV_COMMANDS,runDevCommand} from '../lib/dev-commands.mjs';

async function fixture(t){
 const base=await fs.mkdtemp(path.join(os.tmpdir(),'scope-dev-')),root=path.join(base,'project');
 t.after(()=>fs.rm(base,{recursive:true,force:true}));
 await fs.mkdir(root);
 const put=async(name,value='text')=>{const file=path.join(root,name);await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,value);};
 return {root,put};
}
test('tool catalog lists distinct available actions and rejects unknown arguments',async()=>{
 assert.equal(DEV_COMMANDS.length,18);
 assert.equal(new Set(DEV_COMMANDS.map(x=>x.command)).size,18);
 assert.match(await runDevCommand(),/\/dev inventory/);
 await assert.rejects(runDevCommand('runtime --run-tool'),/no arguments/);
 await assert.rejects(runDevCommand('does-not-exist'),/Unknown/);
 await assert.rejects(runDevCommand('runtime\u001b'),/Invalid/);
 assert.match(await runDevCommand('budget',{profile:{get:k=>k==='context_bytes'?2700:undefined}}),/2700 bytes/);
 assert.match(await runDevCommand('runtime'),/Node\.js/);
});
test('file views stay inside the project, reveal no contents, and respect exclusions',async t=>{
 const {root,put}=await fixture(t);
 await put('.scopeignore','ignored/\n*_private.js\n');
 await put('.env','do not read');
 await put('ignored/ignored.js');
 await put('nested/skip_private.js');
 await put('source/index.js','UNIQUE_FILE_BODY');
 await put('README.md');
 await put('test/example.test.mjs');
 await put('project.lock','0'.repeat(2500));
 await put('package.json');
 await put('pnpm-lock.yaml');
 await put('nested/subproject/.git','does not represent a workspace');
 await put('nested/subproject/nope.md');
 try{await fs.symlink(path.join(root,'README.md'),path.join(root,'linked.md'));}catch(e){if(!['EPERM','EACCES','ENOTSUP'].includes(e.code))throw e;}
 const run=(arg)=>runDevCommand(arg,{root});
 const listing=await run('tree');
 assert.match(listing,/source\/index.js/);
 assert.doesNotMatch(listing,/ignored|private|\.env|UNIQUE_FILE_BODY|linked|nope/);
 assert.match(await run('inventory'),/Visible files: 6/);
 assert.match(await run('manifest'+'s'),/^package.json$/);
 assert.match(await run('lockfiles'),/^pnpm-lock.yaml$/);
 assert.match(await run('tests'),/^test\/example.test.mjs$/);
 assert.match(await run('docs'),/^README.md$/);
 assert.match(await run('languages'),/1  \.js/);
 assert.match(await run('largest'),/2.4 KiB  project.lock/);
 assert.match(await run('recent'),/\d{4}-\d{2}-\d{2}  /);
 assert.match(await run('ignore source/index.js'),/File is visible/);
 assert.match(await run('ignore ignored/ignored.js'),/File is not visible/);
 await assert.rejects(run('ignore ../other.txt'),/Usage/);
});

const gitAvailable=spawnSync('git',['--version'],{stdio:'ignore'}).status===0;
const git=(cwd,...args)=>{const r=spawnSync('git',args,{cwd,encoding:'utf8'});assert.equal(r.status,0,r.stderr);};
test('Git results use local metadata, redact ignored filenames, and refuse nested repository-wide queries',{skip:!gitAvailable},async t=>{
 const {root,put}=await fixture(t), run=(arg)=>runDevCommand(arg,{root});
 git(root,'init','-q','-b','main');
 git(root,'config','user.name','Scope Fixture');
 git(root,'config','user.email','fixture@example.test');
 await put('.gitignore','*.local\n');
 await put('.scopeignore','pkg/hidden.js\n');
 await put('tracked.txt');
 await put('pkg/included.js');
 git(root,'add','.');
 git(root,'commit','-qm','UNIQUE_COMMIT_BODY');
 git(root,'tag','v0.1.0');
 await put('pkg/denied.local');
 await put('pkg/hidden.js');
 git(root,'add','pkg/hidden.js');
 await put('visible.md');
 git(root,'add','visible.md');
 assert.doesNotMatch(await run('tree'),/denied|hidden/);
 assert.match(await run('git-info'),/Branch: main\nHEAD: [0-9a-f]{12}/);
 assert.match(await run('branches'),/main/);
 assert.match(await run('tags'),/v0.1.0/);
 assert.match(await run('commits'),/[0-9a-f]+  \d{4}-\d{2}-\d{2}/);
 assert.doesNotMatch(await run('commits'),/UNIQUE_COMMIT_BODY|example.test/);
 assert.match(await run('stashes'),/No stashes/);
 assert.match(await run('staged'),/Added: 1/);
 const nested=path.join(root,'pkg');
 assert.equal(await runDevCommand('tree',{root:nested}),'included.js');
 await assert.rejects(runDevCommand('commits',{root:nested}),/Open the Git root/);
});
test('invalid project exclude data fails closed',async t=>{
 const {root,put}=await fixture(t);
 await put('sensitive.md');
 await put('.scopeignore','x'.repeat(32769));
 await assert.rejects(runDevCommand('tree',{root}),/exclusions could not be verified/);
});
