import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {installSkill,listSkills,readSkill,skillsCommand,MAX_SKILL_BYTES} from '../lib/skills.mjs';

function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'scope-skill-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const profile=path.join(root,'profile','settings.json'),src=path.join(root,'demo-from-folder');
 fs.mkdirSync(src);
 return {root,profile,src,file:path.join(src,'SKILL.md')};
}
test('local skill installation copies exactly one bounded Markdown file and never overwrites',t=>{
 const {profile,src,file}=fixture(t);
 const text='---\nname: inspect-plan\ndescription: "Local sample"\n---\n# Brief\nRead the plan.\n';
 fs.writeFileSync(file,text);fs.writeFileSync(path.join(src,'side.sh'),'must not run');
 assert.deepEqual(listSkills(profile),[]);
 assert.equal(installSkill(profile,src),'inspect-plan');
 assert.deepEqual(listSkills(profile),['inspect-plan']);
 assert.deepEqual(readSkill(profile,'inspect-plan'),{name:'inspect-plan',text});
 assert.deepEqual(fs.readdirSync(path.join(path.dirname(profile),'skills')),['inspect-plan.md']);
 fs.writeFileSync(file,text+'Modified');
 assert.throws(()=>installSkill(profile,file),/already installed/);
 assert.equal(readSkill(profile,'inspect-plan').text,text);
});
test('rejects malformed paths or content before installation',t=>{
 const {profile,file}=fixture(t);
 assert.throws(()=>installSkill(profile,'https://example.invalid/SKILL.md'),/local/);
 assert.throws(()=>readSkill(profile,'../secret'),/Skill name/);
 fs.writeFileSync(file,'---\nname: con\n---\ntext');
 assert.throws(()=>installSkill(profile,file),/Skill name/);
 fs.writeFileSync(file,'x'.repeat(MAX_SKILL_BYTES+1));
 assert.throws(()=>installSkill(profile,file),/16 KiB/);
 fs.writeFileSync(file,Buffer.from([0xc0,0xa0]));
 assert.throws(()=>installSkill(profile,file),/UTF-8/);
 fs.writeFileSync(file,'plain text\x1b[2J');
 assert.throws(()=>installSkill(profile,file),/control/);
 assert.deepEqual(listSkills(profile),[]);
});
test('blocks symlink source and installed text files',{skip:process.platform==='win32'},t=>{
 const {root,profile,src,file}=fixture(t);
 const outside=path.join(root,'outside.md');
 fs.writeFileSync(outside,'should not be read from a link');
 fs.symlinkSync(outside,file);
 assert.throws(()=>installSkill(profile,src),/symlink/);
 const store=path.join(path.dirname(profile),'skills');fs.mkdirSync(store,{recursive:true});
 fs.symlinkSync(outside,path.join(store,'unsafe.md'));
 assert.deepEqual(listSkills(profile),[]);
 assert.throws(()=>readSkill(profile,'unsafe'),/symlink/);
});
test('local CLI shows and lists text, and requires an explicit yes before removal',async t=>{
 const {profile,file}=fixture(t);
 fs.writeFileSync(file,'# Plan\nReview the proposed patch.\n');
 const logs=[],log=s=>logs.push(s);
 assert.equal(await skillsCommand(['install',file],{profilePath:profile,log}),0);
 assert.match(logs.at(-1),/Installed demo-from-folder.*\/skill demo-from-folder/);
 await skillsCommand(['show','demo-from-folder'],{profilePath:profile,log});
 assert.match(logs.at(-1),/Review the proposed patch/);
 await assert.rejects(skillsCommand(['remove','demo-from-folder'],{profilePath:profile,log}),/interactive/);
 await skillsCommand(['remove','demo-from-folder'],{profilePath:profile,ask:async()=>'',log});
 assert.deepEqual(listSkills(profile),['demo-from-folder']);
 await skillsCommand(['remove','demo-from-folder'],{profilePath:profile,ask:async()=> 'yes',log});
 assert.deepEqual(listSkills(profile),[]);
});
