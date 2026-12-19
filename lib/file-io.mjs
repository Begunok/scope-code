import fs from 'node:fs';
const {O_RDONLY,O_NOFOLLOW=0,O_NONBLOCK=0}=fs.constants;

export function readBoundedFile(file, limit, verify=()=>{}){
 const before=fs.lstatSync(file);
 if(!before.isFile())throw Error('not a regular local file');
 if(before.size>limit)throw Error('file exceeds read limit');
 const fd=fs.openSync(file,O_RDONLY|O_NOFOLLOW|O_NONBLOCK);
 try{
  const open=fs.fstatSync(fd);
  if(!open.isFile()||open.ino!==before.ino||open.dev!==before.dev)throw Error('file changed while opening');
  if(open.size>limit)throw Error('file exceeds read limit');
  verify();
  const data=Buffer.alloc(open.size+1);
  let count=0;
  while(count<data.length){
   const got=fs.readSync(fd,data,count,data.length-count,null);
   if(!got)break;
   count+=got;
  }
  const after=fs.fstatSync(fd);
  if(count!==open.size||after.size!==open.size||after.mtimeMs!==open.mtimeMs||after.ctimeMs!==open.ctimeMs)throw Error('file changed while reading');
  verify();
  return data.subarray(0,count);
 }finally{fs.closeSync(fd);}
}
