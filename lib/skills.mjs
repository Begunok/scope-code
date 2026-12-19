import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const MAX_SKILL_BYTES=16*1024;
const validName=/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const reserved=/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/;
const valid=s=>typeof s==='string'&&s.length<=48&&validName.test(s)&&!reserved.test(s);
function nameOrThrow(s){
 if(!valid(s))throw Error('Skill name must be 1–48 lowercase letters, digits or single hyphens, starting with a letter.');
 return s;
}
function location(profilePath,create=false){
 if(typeof profilePath!=='string'||!profilePath.trim())throw Error('A profile path is required.');
 const root=path.join(path.dirname(path.resolve(profilePath)),'skills');
 if(create)fs.mkdirSync(root,{recursive:true,mode:0o700});
 let stat;
 try{stat=fs.lstatSync(root);}catch(e){if(e.code==='ENOENT'&&!create)return null;throw e;}
 if(stat.isSymbolicLink()||!stat.isDirectory())throw Error('Skills directory must be a real local directory.');
 return root;
}
function exists(file){
 try{return fs.lstatSync(file);}catch(e){if(e.code==='ENOENT')return null;throw e;}
}
function textFile(file){
 const before=exists(file);
 if(!before?.isFile()||before.isSymbolicLink())throw Error('Use a regular local Markdown file, not a symlink.');
 const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0)|(fs.constants.O_NONBLOCK??0));
 try{
  const actual=fs.fstatSync(fd);
  if(!actual.isFile()||actual.ino!==before.ino||actual.dev!==before.dev)throw Error('The skill file changed while opening.');
  if(actual.size>MAX_SKILL_BYTES)throw Error('Skill Markdown must be 16 KiB or smaller.');
  const data=Buffer.alloc(MAX_SKILL_BYTES+1);
  let count=0;
  while(count<data.length){const n=fs.readSync(fd,data,count,data.length-count,null);if(!n)break;count+=n;}
  if(count>MAX_SKILL_BYTES)throw Error('Skill Markdown must be 16 KiB or smaller.');
  let text;
  try{text=new TextDecoder('utf-8',{fatal:true}).decode(data.subarray(0,count)).replace(/\r\n?/g,'\n');}
  catch{throw Error('Skill Markdown must be valid UTF-8.');}
  if(!text.trim()||/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\p{Bidi_Control}]/u.test(text))throw Error('Skill Markdown must be nonempty text without terminal control characters.');
  return text;
 }finally{fs.closeSync(fd);}
}
function source(input){
 if(typeof input!=='string'||!input.trim()||/^[a-z][a-z0-9+.-]*:\/\//i.test(input))throw Error('Use a local SKILL.md file or folder.');
 const resolved=path.resolve(input);
 const info=exists(resolved);
 if(!info||info.isSymbolicLink())throw Error('Use a regular local SKILL.md file or folder, not a symlink.');
 const file=info.isDirectory()?path.join(resolved,'SKILL.md'):resolved;
 if(path.basename(file).toLowerCase()!=='skill.md')throw Error('Use a local SKILL.md file or a folder containing it.');
 return file;
}
function skillName(text,file){
 const front=text.match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/)?.[1];
 const names=front?.split('\n').filter(l=>/^name[ \t]*:/.test(l))??[];
 if(names.length>1)throw Error('Specify only one skill name in SKILL.md.');
 let value=names[0]?.slice(names[0].indexOf(':')+1).trim()??path.basename(path.dirname(file));
 if(value.length>=2&&["'",'"'].includes(value[0])&&value.at(-1)===value[0])value=value.slice(1,-1);
 return nameOrThrow(value);
}
export function listSkills(profilePath){
 const root=location(profilePath);
 return root?fs.readdirSync(root,{withFileTypes:true}).filter(f=>f.isFile()&&f.name.endsWith('.md')&&valid(f.name.slice(0,-3))).map(f=>f.name.slice(0,-3)).sort():[];
}
export function readSkill(profilePath,name){
 nameOrThrow(name);
 const root=location(profilePath),file=root&&path.join(root,name+'.md');
 if(!file||!exists(file))throw Error('Unknown skill: '+name);
 return Object.freeze({name,text:textFile(file)});
}
export function installSkill(profilePath,input){
 const file=source(input),text=textFile(file),name=skillName(text,file),root=location(profilePath,true);
 const dest=path.join(root,name+'.md');
 // Publish only a fully written file, and never replace an existing installation.
 const staging=fs.mkdtempSync(path.join(root,'.install-'));
 try{
  const draft=path.join(staging,'skill.md');
  fs.writeFileSync(draft,text,{mode:0o600,flag:'wx'});
  try{fs.linkSync(draft,dest);}
  catch(e){if(e.code==='EEXIST')throw Error('Skill already installed: '+name+'. Remove it explicitly before reinstalling.');throw e;}
 }finally{
  const draft=path.join(staging,'skill.md');
  try{fs.unlinkSync(draft);}catch(e){if(e.code!=='ENOENT')throw e;}
  fs.rmdirSync(staging);
 }
 return name;
}
const help='Usage: scopecode skills [list | install PATH | show NAME | remove NAME]\nSkills are local Markdown only. Scripts are not installed or run.';
export async function skillsCommand(argv,{profilePath,ask,log=console.log}={}){
 const [action='list',arg,...extra]=argv;
 if(['--help','-h','help'].includes(action)&&arg===undefined){log(help);return 0;}
 if(extra.length||!['list','install','show','remove'].includes(action)||(action==='list'?arg!==undefined:!arg))throw Error(help);
 if(action==='list'){
  const items=listSkills(profilePath);
  log(items.length?items.join(os.EOL):'No installed skills.');
 }else if(action==='install'){
  const name=installSkill(profilePath,arg);
  log('Installed '+name+' (local text only). Select it with /skill '+name+' for this session.');
 }else if(action==='show'){
  log(readSkill(profilePath,arg).text);
 }else{
  nameOrThrow(arg);
  const root=location(profilePath),file=root&&path.join(root,arg+'.md');
  const initial=file&&exists(file);
  if(!initial?.isFile())throw Error('Unknown skill: '+arg);
  if(typeof ask!=='function')throw Error('Remove a skill from an interactive terminal.');
  const answer=await ask('Remove skill '+arg+'? [y/N] ');
  if(!/^(?:y|yes)$/i.test((answer??'').trim())){log('Skill kept.');return 0;}
  const current=exists(file);
  if(!current?.isFile()||current.ino!==initial.ino||current.dev!==initial.dev)throw Error('Installed skill changed; nothing removed.');
  fs.unlinkSync(file);
  log('Removed '+arg+'.');
 }
 return 0;
}
