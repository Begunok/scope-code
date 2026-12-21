import fs from 'node:fs';
const {O_RDONLY,O_NOFOLLOW=0,O_NONBLOCK=0}=fs.constants;
const statOptions={bigint:true};

export function sameOpenedFile(pathStat,handleStat,platform=process.platform){
 // Windows pathname stats can omit the volume ID that handle stats report.
 // Keep a full-width, nonzero file ID and reject known different volumes.
 return pathStat.ino!==0n&&pathStat.ino===handleStat.ino&&(
  pathStat.dev===handleStat.dev||(platform==='win32'&&pathStat.dev===0n));
}

export function readBoundedFile(file, limit, verify=()=>{}){
 const before=fs.lstatSync(file,statOptions);
 if(!before.isFile())throw Error('not a regular local file');
 if(before.size>limit)throw Error('file exceeds read limit');
 const fd=fs.openSync(file,O_RDONLY|O_NOFOLLOW|O_NONBLOCK);
 try{
  const open=fs.fstatSync(fd,statOptions);
  if(!open.isFile()||!sameOpenedFile(before,open))throw Error('file changed while opening');
  if(open.size>limit)throw Error('file exceeds read limit');
  verify();
  const data=Buffer.alloc(Number(open.size)+1);
  let count=0;
  while(count<data.length){
   const got=fs.readSync(fd,data,count,data.length-count,null);
   if(!got)break;
   count+=got;
  }
  const after=fs.fstatSync(fd,statOptions), named=fs.lstatSync(file,statOptions);
  if(BigInt(count)!==open.size||after.size!==open.size||after.mtimeNs!==open.mtimeNs||after.ctimeNs!==open.ctimeNs||
     !named.isFile()||!sameOpenedFile(named,after)||named.dev!==before.dev)throw Error('file changed while reading');
  verify();
  return data.subarray(0,count);
 }finally{fs.closeSync(fd);}
}
