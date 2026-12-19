import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {pipeline} from 'node:stream/promises';
import {Readable,Transform} from 'node:stream';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
export const VERSION='3.25.1';
export const NAME='alpine-virt-'+VERSION+'-x86_64.iso';
export const BASE='https://dl-cdn.alpinelinux.org/alpine/v3.25';
export const URL=BASE+'/releases/x86_64/'+NAME;
export const SHA='898a1dbca84095f8d154feb34c190d2e7d0c158057bf4013b41b666212d57352';
async function hash(file){const h=createHash('sha256');for await(const b of fs.createReadStream(file))h.update(b);return h.digest('hex');}
export async function acquire(dir,source,log=()=>{}){
 const target=path.join(dir,NAME);
 if(fs.existsSync(target)){
  if(fs.lstatSync(target).isSymbolicLink()||!fs.lstatSync(target).isFile()||await hash(target)!==SHA)throw Error('Existing Alpine ISO does not match the pinned SHA-256.');
  return target;
 }
 const tmp=target+'.part-'+randomUUID();
 try{
  if(source){const s=fs.statSync(source);if(!s.isFile()||s.size>120*1024*1024)throw Error('Expected the exact official Alpine virtual ISO.');fs.copyFileSync(source,tmp,fs.constants.COPYFILE_EXCL);}
  else{log('Downloading Alpine '+VERSION+' from Alpine Linux…');const r=await fetch(URL,{redirect:'error',signal:AbortSignal.timeout(180000)});if(!r.ok||!r.body)throw Error('Alpine download failed: HTTP '+r.status);let size=0;await pipeline(Readable.fromWeb(r.body),new Transform({transform(chunk,_,cb){size+=chunk.length;cb(size>120*1024*1024?Error('ISO exceeds download limit.'):null,chunk);}}),fs.createWriteStream(tmp,{flags:'wx',mode:0o600}));}
  if(await hash(tmp)!==SHA)throw Error('Alpine ISO SHA-256 mismatch.');
  fs.renameSync(tmp,target);return target;
 }finally{fs.rmSync(tmp,{force:true});}
}
const sector=2048;
function readAt(fd,pos,len){if(!Number.isSafeInteger(pos)||len<0||len>48*1024*1024)throw Error('Invalid Alpine ISO extent.');const b=Buffer.alloc(len);let at=0;while(at<len){const n=fs.readSync(fd,b,at,len-at,pos+at);if(!n)throw Error('Truncated Alpine ISO.');at+=n;}return b;}
function name(record){
 const n=record[32],raw=record.subarray(33,33+n);if(n===1&&raw[0]<2)return '';
 let at=33+n+(n%2===0?1:0),nm='';
 while(at+4<=record.length){const len=record[at+2];if(len<4||at+len>record.length)break;if(record.toString('ascii',at,at+2)==='NM'&&len>5)nm+=record.toString('utf8',at+5,at+len);at+=len;}
 return nm||raw.toString('ascii').split(';')[0].toLowerCase();
}
function children(fd,record){const b=readAt(fd,record.readUInt32LE(2)*sector,record.readUInt32LE(10));const out=new Map();for(let i=0;i<b.length;){const len=b[i];if(!len){i=(Math.floor(i/sector)+1)*sector;continue;}if(len<34||i+len>b.length)throw Error('Invalid ISO directory record.');const r=b.subarray(i,i+len),n=name(r);if(n)out.set(n,r);i+=len;}return out;}
export function bootFiles(iso,dir){
 const fd=fs.openSync(iso,'r');
 try{const v=readAt(fd,16*sector,sector);if(v[0]!==1||v.toString('ascii',1,6)!=='CD001')throw Error('Not the expected Alpine ISO format.');const root=children(fd,v.subarray(156,156+v[156]));const boot=root.get('boot');if(!boot)throw Error('Alpine boot folder absent.');const files=children(fd,boot);
 for(const [src,dst] of [['vmlinuz-virt','vmlinuz'],['initramfs-virt','initramfs']]){const rec=files.get(src);if(!rec)throw Error('Alpine boot asset missing: '+src);const data=readAt(fd,rec.readUInt32LE(2)*sector,rec.readUInt32LE(10));fs.writeFileSync(path.join(dir,dst),data,{flag:'wx',mode:0o600});}
 }finally{fs.closeSync(fd);}
}
