import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {reviewChanges,runChangeReview} from '../lib/change-review.mjs';

const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^GIT_/i.test(k)));
Object.assign(env,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_AUTHOR_NAME:'Scope Test',GIT_AUTHOR_EMAIL:'scope@example.test',GIT_COMMITTER_NAME:'Scope Test',GIT_COMMITTER_EMAIL:'scope@example.test'});
const git=(cwd,...args)=>{
 const r=spawnSync('git',args,{cwd,encoding:'utf8',env,timeout:5000,windowsHide:true});
 if(r.status!==0)throw Error('Git fixture failed: '+JSON.stringify(args)+' '+r.stderr);
 return r.stdout;
};
const available=spawnSync('git',['--version'],{env,windowsHide:true}).status===0;
async function fixture(t,paths){
 const location=await fs.mkdtemp(path.join(os.tmpdir(),'scope-change-review-')),root=await fs.realpath(location);
 t.after(()=>fs.rm(location,{recursive:true,force:true}));
 git(root,'init','-q');
 async function write(name,text){const file=path.join(root,name);await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,text);}
 for(const [name,text] of Object.entries(paths))await write(name,text);
 git(root,'add','--','.');
 git(root,'-c','commit.gpgsign=false','commit','-qm','Initial fixture with a private message');
 return {root,write};
}

test('working and staged review use distinct sources and do not write to the checkout',{skip:!available},async t=>{
 const {root,write}=await fixture(t,{'src/main.js':'first\nold\nlast\n'});
 await write('src/main.js','first\nstaged\nlast\n');
 git(root,'add','src/main.js');
 await write('src/main.js','first\nworking\nlast\n');
 const before=await fs.readFile(path.join(root,'.git','index'));
 const s=await reviewChanges({root,scope:'both',view:'diff'});
 assert.deepEqual(s.files.map(x=>[x.scope,x.path,x.added,x.deleted]),[['staged','src/main.js',1,1],['working','src/main.js',1,1]]);
 assert.match(s.patch,/\[staged\] src\/main.js[\s\S]*-old\n\+staged/);
 assert.match(s.patch,/\[working\] src\/main.js[\s\S]*-staged\n\+working/);
 assert.deepEqual(await fs.readFile(path.join(root,'.git','index')),before);
 assert.equal(await fs.readFile(path.join(root,'src','main.js'),'utf8'),'first\nworking\nlast\n');
 const scope=await reviewChanges({root:path.join(root,'src'),scope:'working',view:'anchors'});
 assert.deepEqual(scope.anchors.map(x=>x.pin),['@"main.js"#L2']);
 const stage=await reviewChanges({root,scope:'staged',view:'anchors'});
 assert.deepEqual(stage.anchors,[]);
 assert.equal(stage.files[0].indexOnly,true);
});

test('excluded, secret-bearing or nonproject changes are never included in the patch',{skip:!available},async t=>{
 const {root,write}=await fixture(t,{
  '.scopeignore':'src/blocked.js\n',
  '.gitignore':'src/git-ignored.js\n',
  '.env.example':'secret file\n',
  'src/ordinary.js':'accessToken = "example-sensitive-1234"\n',
  'src/blocked.js':'withheld tracked path\n','src/a.js':'original\n','outer.js':'outer old\n',
 });
 await write('src/ordinary.js','now looks clean\n');
 await write('src/blocked.js','concealed line\n');
 await write('src/git-ignored.js','git exclusion\n');
 await write('outer.js','outer new\n');
 await write('.env.example','secret changed\n');
 await write('src/a.js','visible new\n');
 const r=await reviewChanges({root:path.join(root,'src'),scope:'working',view:'diff'});
 assert.deepEqual(r.files.map(x=>x.path).sort(),['a.js','ordinary.js']);
 assert.match(r.patch,/visible new/);
 for(const text of ['concealed line','ordinary.js','example-sensitive','outer new','git exclusion','secret changed'])assert.ok(!r.patch.includes(text));
 assert.equal(r.files.find(x=>x.path==='ordinary.js').content,'withheld');
 await assert.rejects(reviewChanges({root,view:'diff',file:'../outside'}),/relative path/);
 await assert.rejects(reviewChanges({root,view:'diff',file:'src/blocked.js'}),/relative path/);
});

test('Git history contains only a date and object identifier; invalid commands do not execute',{skip:!available},async t=>{
 const {root}=await fixture(t,{'src/a.js':'a\n'});
 const history=await runChangeReview(['history','working','--','src/a.js'],{root});
 assert.match(history,/\d{4}-\d{2}-\d{2} [0-9a-f]{12}/);
 assert.doesNotMatch(history,/private message|scope@example/);
 await assert.rejects(runChangeReview(['diff','--ext-diff'],{root}),/Use change/);
 await assert.rejects(runChangeReview(['diff','working','--','--output=./unexpected'],{root}),/relative path/);
 assert.equal(await fs.stat(path.join(root,'unexpected')).then(()=>true,()=>false),false);
});

test('foreign object stores are rejected rather than followed',{skip:!available||process.platform==='win32'},async t=>{
 const {root}=await fixture(t,{'a.txt':'file\n'});
 const objects=path.join(root,'.git','objects');
 await fs.symlink(root,path.join(objects,'scope-fixture-link'));
 await assert.rejects(reviewChanges({root,view:'status'}),/regular local Git checkout/);
});

test('change inspection does not run Git external diffs or worktree content filters',{skip:!available||process.platform==='win32'},async t=>{
 const {root,write}=await fixture(t,{'a.txt':'before\n'});
 const marker=path.join(root,'helper-ran');
 git(root,'config','diff.external','touch "'+marker+'"');
 git(root,'config','filter.scopefixture.clean','touch "'+marker+'"; cat');
 await write('.gitattributes','a.txt filter=scopefixture diff=scopefixture\n');
 await write('a.txt','after\n');
 const r=await reviewChanges({root,scope:'working',view:'diff'});
 assert.match(r.patch,/-before\n\+after/);
 assert.equal(await fs.stat(marker).then(()=>true,()=>false),false);
});
