import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {readBoundedFile} from './file-io.mjs';

export const themes={graphite:{accent:'38;5;255',muted:'38;5;249',text:'38;5;254',alert:'38;5;255'},iris:{accent:'38;5;183',muted:'38;5;249',text:'38;5;255',alert:'38;5;222'},orbit:{accent:'96',muted:'90',text:'37',alert:'93'},amber:{accent:'93',muted:'90',text:'37',alert:'91'},violet:{accent:'95',muted:'90',text:'37',alert:'93'},mono:{accent:'97',muted:'90',text:'37',alert:'97'}};
export const defaults={theme:'graphite',layout:'split',motion:true,permissions:'ask',context_bytes:20000,max_files:8,radius:4,auto_context:true,model:'',max_output:1400,max_calls:8,effort:'default',paste_key:'F2',palette_key:'F1',preview_key:'F4',endpoint:'https://api.openai.com/v1/chat/completions'};
export const builtins={build:{instructions:'Propose a minimal, testable patch. Do not claim edits were applied.'},plan:{instructions:'Return an implementation plan. Do not perform or claim edits.'},review:{instructions:'Review for correctness and regressions. Cite supplied file lines.'},
 workspace:{instructions:'Begin from the workspace facts below. Use only visible file excerpts. If context is missing, ask for a precise relative file and line range. Never claim access to unprovided data.',auto_context:false},
 openhands:{instructions:'Work in short iterations. State the task and evidence, propose one concrete next step with its expected outcome, and distinguish proposal from execution. If a file, change, or test result is needed, ask the operator and stop. Reassess after the operator provides that result. Never claim to have edited files or run commands.',auto_context:false}};

export const rules={theme:Object.keys(themes),layout:['split','compact'],motion:'boolean',permissions:['ask','auto','full'],context_bytes:[1024,240000],max_files:[1,30],radius:[0,40],max_output:[32,16000],max_calls:[1,100],effort:['default','low','medium','high'],auto_context:'boolean',paste_key:['F1','F2','F3','F4'],palette_key:['F1','F2','F3','F4'],preview_key:['F1','F2','F3','F4'],model:'string',endpoint:'string'};
export const nameOK=/^[a-z][a-z0-9_-]{0,23}$/;
const colorOK=/^(?:3[0-7]|9[0-7]|38;5;(?:[0-9]|[1-9][0-9]|1[0-9]{2}|2[0-4][0-9]|25[0-5]))$/;
const keys=['palette_key','paste_key','preview_key'];
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const own=(o,k)=>Object.hasOwn(o,k);
export function configPath(env=process.env,platform=process.platform){return path.join(platform==='win32'&&env.APPDATA?env.APPDATA:env.XDG_CONFIG_HOME||path.join(os.homedir(),'.config'),'scope-code','settings.json');}
export function lookup(p){try{const o=JSON.parse(readBoundedFile(p,262144).toString('utf8'));return object(o)?o:{};}catch{return {};}}
export function saveFile(p,value){fs.mkdirSync(path.dirname(p),{recursive:true});const t=path.join(path.dirname(p),'.scope-'+randomUUID());try{fs.writeFileSync(t,JSON.stringify(value,null,2),{flag:'wx',mode:0o600});fs.renameSync(t,p);}finally{fs.rmSync(t,{force:true});}}
function valid(k,v){const r=rules[k];if(r==='boolean')return typeof v==='boolean';if(r==='string')return typeof v==='string'&&v.length<=300&&!/\p{C}/u.test(v);return typeof r[0]==='number'?Number.isInteger(v)&&r[0]<=v&&v<=r[1]:r.includes(v);}
export class Profile{
 constructor(p){this.path=p;this.session=Object.create(null);this.raw=lookup(p);this.values={...defaults};for(const k of Object.keys(rules))if(valid(k,this.raw[k]))this.values[k]=this.raw[k];if(new Set(keys.map(k=>this.values[k])).size<keys.length)for(const k of keys)this.values[k]=defaults[k];this.modes=Object.create(null);if(object(this.raw.modes))for(const [k,v] of Object.entries(this.raw.modes).slice(0,64)){if(!nameOK.test(k)||own(builtins,k)||!object(v)||typeof v.instructions!=='string'||v.instructions.length>4000)continue;this.modes[k]={instructions:v.instructions};for(const f of ['context_bytes','max_files','auto_context','radius','max_output'])if(valid(f,v[f]))this.modes[k][f]=v[f];}this.mode=own(this.recipes,this.raw.mode)?this.raw.mode:'build';}
 get recipes(){return {...builtins,...this.modes};}
 get(k){return this.session[k]??this.recipes[this.mode]?.[k]??this.values[k];}
 override(k,value){if(!own(rules,k)||!valid(k,value))throw Error('Invalid launch override: '+k);this.session[k]=value;}
 theme(){const t={...themes[this.values.theme]};for(const [k,v] of Object.entries(object(this.raw.colors)?this.raw.colors:{}))if(own(t,k)&&typeof v==='string'&&colorOK.test(v))t[k]=v;return t;}
 set(k,s){if(k.startsWith('color.')){const role=k.slice(6);if(!own(themes.orbit,role)||!colorOK.test(s))throw Error('Use color.accent|text|muted|alert and an ANSI color code.');this.raw.colors={...(object(this.raw.colors)?this.raw.colors:{}),[role]:s};}else{
 if(!own(rules,k))throw Error('Unknown setting. Use /settings.');const r=rules[k];let v=s;if(r==='boolean')v=({on:true,off:false,true:true,false:false})[s.toLowerCase()];else if(Array.isArray(r)&&typeof r[0]==='number')v=/^\d+$/.test(s)?Number(s):NaN;if(!valid(k,v))throw Error('Invalid value for '+k+'.');if(keys.includes(k)&&keys.some(q=>q!==k&&this.values[q]===v))throw Error('This key is already assigned.');this.raw[k]=this.values[k]=v;delete this.session[k];
 }this.save();}
 selectProvider(endpoint,model=''){
  if(!valid('endpoint',endpoint)||!valid('model',model))throw Error('Invalid provider endpoint or model.');
  const raw={...this.raw,endpoint,model,mode:this.mode,modes:this.modes};
  saveFile(this.path,raw);
  this.raw=raw;Object.assign(this.values,{endpoint,model});
  delete this.session.endpoint;delete this.session.model;
 }
 save(){saveFile(this.path,{...this.raw,mode:this.mode,modes:this.modes});}
}
