const groups=Object.freeze({
 text:()=>import('./tools-text.mjs').then(m=>m.TEXT_TOOLS),
 data:()=>import('./tools-data.mjs').then(m=>m.DATA_TOOLS),
 project:()=>import('./tools-project.mjs').then(m=>m.PROJECT_TOOLS),
 time:()=>import('./tools-time.mjs').then(m=>m.TIME_TOOLS),
 calc:()=>import('./tools-calc.mjs').then(m=>m.CALC_TOOLS),
});
export const LOCAL_GROUPS=Object.freeze(Object.keys(groups));
const pending=new Map(),idPattern=/^[a-z][a-z0-9-]{0,47}$/;
const cleanMetadata=s=>typeof s==='string'&&s.length>0&&s.length<=200&&!/\p{C}/u.test(s);
export const MAX_TOOL_INPUT=65536;
const MAX_TOOL_OUTPUT=256*1024;
async function load(group){
 if(!Object.hasOwn(groups,group))throw Error('Unknown local tool group. Use: scopecode tools list');
 if(!pending.has(group))pending.set(group,groups[group]().then(raw=>{
  if(!Array.isArray(raw))throw Error('Invalid local tool catalog.');
  const result=new Map();
  for(const entry of raw){
   const {id,summary,usage,run}=entry;
   if(!idPattern.test(id)||result.has(id)||!cleanMetadata(summary)||typeof usage!=='string'||usage.length>200||/\p{C}/u.test(usage)||typeof run!=='function')
    throw Error('Invalid local tool descriptor in '+group+'.');
   result.set(id,Object.freeze({group,id,key:group+':'+id,summary,usage,run}));
  }
  return result;
 }));
 return pending.get(group);
}
export function localSelection(catalog,query=''){
 const terms=query.trim().toLowerCase().split(/\s+/u).filter(Boolean);
 if(!terms.length)return catalog;
 return catalog.filter(row=>terms.every(term=>
  (row.key+' '+row.summary+' '+row.usage).toLowerCase().includes(term)));
}
export async function listLocalTools(group){
 const indexes=await Promise.all((group===undefined?LOCAL_GROUPS:[group]).map(load));
 return indexes.flatMap(index=>[...index.values()].map(({run,...descriptor})=>descriptor));
}
async function lookup(key){
 const [group,id,...rest]=String(key).split(':');
 if(!idPattern.test(group)||!idPattern.test(id??'')||rest.length)throw Error('Use a tool ID such as calc:median. Open /tools or run scopecode tools list.');
 const entry=(await load(group)).get(id);
 if(!entry)throw Error('Unknown local tool. Open /tools or run scopecode tools search.');
 return entry;
}
export async function localToolHelp(key){
 const {key:name,summary,usage}=await lookup(key);
 return name+' — '+summary+'\nUsage: scopecode tool '+name+(usage?' '+usage:'')+'\nFor tools that read text input, put --stdin before arguments and pipe UTF-8 data.';
}
export async function runLocalTool(key,args=[],{root,input=null}={}){
 if(!Array.isArray(args)||args.length>4096||args.some(a=>typeof a!=='string'||a.includes('\0'))||args.reduce((sum,a)=>sum+Buffer.byteLength(a),0)>MAX_TOOL_INPUT)
  throw Error('Too many arguments or argument text exceeds 64 KiB.');
 if(input!==null&&(typeof input!=='string'||Buffer.byteLength(input)>MAX_TOOL_INPUT))throw Error('Local tool input exceeds 64 KiB.');
 const {run}=await lookup(key);
 const value=await run(args,{input,root});
 const formatted=typeof value==='string'?value:JSON.stringify(value,null,2);
 if(typeof formatted!=='string')throw Error('Local tool produced no result.');
 if(Buffer.byteLength(formatted)>MAX_TOOL_OUTPUT)throw Error('Local tool result exceeds 256 KiB. Reduce the input.');
 return formatted;
}
export async function readToolInput(stream){
 let size=0;
 const parts=[];
 for await(const value of stream){
  const chunk=Buffer.isBuffer(value)?value:Buffer.from(value);
  size+=chunk.length;
  if(size>MAX_TOOL_INPUT)throw Error('Local tool input exceeds 64 KiB.');
  parts.push(chunk);
 }
 try{return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(Buffer.concat(parts,size));}
 catch{throw Error('Local tool input must be UTF-8.');}
}

// This tokenizer parses literals only. No expansion, evaluation, or subprocess.
export function parseToolLine(text){
 const args=[];let token='',quoted='',hasToken=false;
 for(let i=0;i<text.length;i++){
  const c=text[i];
  if(quoted){
   if(c===quoted){quoted='';hasToken=true;}
   else if(c==='\\'&&quoted==='"'&&(text[i+1]==='"'||text[i+1]==='\\')){token+=text[++i];hasToken=true;}
   else{token+=c;hasToken=true;}
  }else if(c==='"'||c==="'"){quoted=c;hasToken=true;}
  else if(/\s/u.test(c)){if(hasToken){args.push(token);token='';hasToken=false;}}
  else if(c==='\\'&&/\s/u.test(text[i+1]??'')){token+=text[++i];hasToken=true;}
  else{token+=c;hasToken=true;}
 }
 if(quoted)throw Error('Close quotes before running the local tool.');
 if(hasToken)args.push(token);
 return args;
}
