import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {PROJECT_TOOLS} from '../lib/tools-project.mjs';

const tools=new Map(PROJECT_TOOLS.map(x=>[x.id,x]));
const use=(id,args=[],input='',root)=>tools.get(id).run(args,{input,root});
const j=JSON.stringify;
test('catalog has 36 distinct documented runnable utilities',()=>{
 assert.equal(PROJECT_TOOLS.length,36);
 assert.equal(tools.size,36);
 assert.ok(PROJECT_TOOLS.every(x=>/^[a-z][a-z-]+$/.test(x.id)&&x.summary&&x.usage&&typeof x.run==='function'));
});
test('lexical navigation rejects escaping, secrets and absolute operands',()=>{
 assert.equal(use('path-normalize',['src\\nested/../file.js']),'src/file.js');
 assert.equal(use('path-join',['src','ui','widget.ts']),'src/ui/widget.ts');
 assert.equal(use('path-relative',['src/ui','docs/readme.md']),'../../docs/readme.md');
 assert.deepEqual(use('path-within',['lib','library/file.js']),{directory:'lib',target:'library/file.js',contained:false});
 assert.throws(()=>use('path-join',['src','/tmp/file']),/relative|bounded/i);
 assert.throws(()=>use('path-normalize',['../private']),/leave/i);
 assert.throws(()=>use('path-normalize',['nested/.env.production']),/blocked/i);
 assert.throws(()=>use('path-normalize',['nested/A\u202Eb']),/relative|bounded/i);
 assert.equal(use('path-common-base',[],'src/a/x.js\nsrc/b/y.js'),'src');
 assert.equal(use('path-common-base',[],'src/a/x.js\ndocs/b/y.js'),'.');
 assert.deepEqual(use('path-components',['src/a.d.ts']),{directory:'src',filename:'a.d.ts',stem:'a.d',extension:'.ts'});
 assert.deepEqual(use('path-ancestors',['src/client/ui/app.ts']),['.','src','src/client','src/client/ui']);
 assert.equal(use('path-change-extension',['src/file.js','.ts']),'src/file.ts');
 assert.deepEqual(use('path-suffixes',['src/file.d.ts']),['.d.ts','.ts']);
});
test('path filters, portability and inventory operations have bounded offline results',()=>{
 const sample='src/client/main.ts\nsrc/index.ts\ntest/index.test.ts\nREADME.md';
 assert.deepEqual(use('path-filter',['src/**/*.ts'],sample),['src/client/main.ts','src/index.ts']);
 assert.deepEqual(use('path-exclude',['**/*.ts'],sample),['README.md']);
 assert.deepEqual(use('path-filter',['**/**/a?.js'],'a0.js\na/b/ab.js\nx/abcd.js'),['a0.js','a/b/ab.js']);
 assert.throws(()=>use('path-filter',['src/**main'],sample),/whole/);
 assert.equal(use('path-portability',[],'src/aux.js\nregular.js')[0].path,'src/aux.js');
 assert.equal(use('path-length-audit',['3'],'жж\na').length,1);
 assert.deepEqual(use('path-depth-histogram',[],sample),[{depth:0,files:1},{depth:1,files:2},{depth:2,files:1}]);
 assert.equal(use('path-group-parent',[],sample).find(x=>x.directory==='src').paths[0],'src/index.ts');
 assert.deepEqual(use('path-duplicates',[],'dir/file\ndir/./file'),[{path:'dir/file',count:2}]);
 assert.equal(use('path-case-collisions',[],'src/User.js\nsrc/user.js').length,1);
 assert.equal(use('path-unicode-collisions',[],'src/Cafe\u0301.js\nsrc/Café.js').length,1);
 assert.deepEqual(use('path-file-directory-conflicts',[],'a\na/b\nab/c'),['a']);
 assert.deepEqual(use('path-diff',[],j({before:['a.js','b.js'],after:['a.js','c.js']})),{added:['c.js'],removed:['b.js'],retained:1});
 assert.deepEqual(use('path-roundtrip-audit',[],'src\\a.js\nsrc/b.js'),[{original:'src\\a.js',normalized:'src/a.js'}]);
 assert.deepEqual(use('path-relocation-plan',['old','new'],'old/file.js\nnew/file.js'),{moves:[{source:'old/file.js',target:'new/file.js'}],collisions:[{target:'new/file.js',sources:['new/file.js','old/file.js']}]});
 assert.throws(()=>use('path-filter',['**'],Array.from({length:161},(_,i)=>'path'+i).join('\n')),/160/);
});
test('test naming supports local and centralized layouts and keeps orphans separate',()=>{
 assert.deepEqual(use('test-candidates',['server/handler.go']),['server/handler_test.go']);
 assert.ok(use('test-candidates',['src/nodes.py']).includes('tests/test_nodes.py'));
 assert.deepEqual(use('test-coverage-map',[],j({before:['src/api.js','src/lib.go'],after:['tests/api.test.js']})),[{source:'src/api.js',matched:['tests/api.test.js']},{source:'src/lib.go',matched:[]}]);
 assert.deepEqual(use('test-orphans',[],'src/api.js\ntest/api.test.js\ntest/missing.spec.js'),['test/missing.spec.js']);
});
test('safe npm manifest reads classify dependencies and never echo commands or resolved secrets',()=>{
 const source=j({name:'@scope/cli',version:'1.2.3',type:'module',private:true,main:'./lib/index.mjs',types:'lib/index.d.ts',bin:{scope:'bin/cli.mjs'},engines:{node:'>=20',npm:'bad://leak'},packageManager:'npm@10.0.0',workspaces:['packages/*','../outside','.env'],exports:{'.':{import:'./lib/index.mjs',types:'./lib/index.d.ts'},'./plugins/*':['./lib/*.mjs']},dependencies:{foo:'^1.0',bar:'file:../../private',baz:'https://example.test/SECRET_PATH'},devDependencies:{foo:'^2.0'},scripts:{test:'SECRET_COMMAND',build:'unsafe example'}});
 assert.deepEqual(use('npm-manifest-summary',[],source),{name:'@scope/cli',version:'1.2.3',private:true,moduleType:'module'});
 assert.deepEqual(use('npm-dependency-groups',[],source).dependencies,['bar','baz','foo']);
 assert.deepEqual(use('npm-dependency-overlaps',[],source),[{name:'foo',groups:['dependencies','devDependencies'],conflictingSpecifications:true}]);
 assert.deepEqual({...use('npm-dependency-sources',[],source)},{'version-range':2,local:1,url:1});
 assert.deepEqual(use('npm-workspaces',[],source),['packages/*']);
 assert.deepEqual(use('npm-export-map',[],source),[{subpath:'.',conditions:['import','types'],targetKind:'conditional'},{subpath:'./plugins/*',conditions:[],targetKind:'fallbacks'}]);
 assert.deepEqual(use('npm-entrypoints',[],source).executables,[{name:'scope',path:'bin/cli.mjs'}]);
 assert.deepEqual(use('npm-script-names',[],source),['build','test']);
 assert.deepEqual(use('npm-engine-constraints',[],source),{engines:{node:'>=20'},packageManager:'npm@10.0.0'});
 for(const id of PROJECT_TOOLS.filter(x=>x.id.startsWith('npm-')).map(x=>x.id))assert.doesNotMatch(j(use(id,[],source)),/SECRET|\.\.\/outside|unsafe example/);
 assert.throws(()=>use('npm-manifest-summary',[],j({secret:'x'.repeat(26000)})),/bounded/i);
});
test('metadata checks honour project scope, ignore rules and symlinks',async t=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'scope-tools-project-'));
 t.after(()=>fs.rm(temp,{recursive:true,force:true}));
 const root=path.join(temp,'project');
 await fs.mkdir(root);
 await fs.writeFile(path.join(root,'.scopeignore'),'hidden.txt\n');
 await fs.writeFile(path.join(root,'visible.txt'),'body');
 await fs.writeFile(path.join(root,'hidden.txt'),'SECRET_HIDDEN');
 await fs.writeFile(path.join(temp,'outside.txt'),'outside');
 const r=await use('file-stat',['visible.txt'],'',root);
 assert.equal(r.bytes,4);
 assert.equal(r.path,'visible.txt');
 assert.doesNotMatch(j(r),/body/);
 assert.equal((await use('file-same-object',['visible.txt','visible.txt'],'',root)).sameObject,true);
 await assert.rejects(use('file-stat',['hidden.txt'],'',root),/excluded/i);
 await assert.rejects(use('file-stat',['../outside.txt'],'',root),/leave/i);
 try{await fs.symlink(path.join(temp,'outside.txt'),path.join(root,'link.txt'));}catch(e){if(!['EPERM','EACCES','ENOTSUP'].includes(e.code))throw e;return;}
 await assert.rejects(use('file-stat',['link.txt'],'',root),/linked/i);
});
