import fs from 'node:fs';

/** Only messages written by Scope are displayed as named diagnostics. */
export class ScopeError extends Error{
 constructor(code,message){super(message);this.name='ScopeError';this.code=code;}
}

/** Checks the install source without fetching, unpacking or installing anything. */
export function checkInstallArchive(filename){
 let stat;
 try{
  stat=fs.statSync(filename);
  if(!stat.isFile())throw new ScopeError('ARCHIVE_NOT_FILE','Choose the downloaded .tgz file, not a folder or device.');
  fs.accessSync(filename,fs.constants.R_OK);
 }catch(e){
  if(e instanceof ScopeError)throw e;
  if(e?.code==='ENOENT'||e?.code==='ENOTDIR')throw new ScopeError('ARCHIVE_NOT_FOUND','Archive not found. Use its absolute path or run from the download folder.');
  throw new ScopeError('ARCHIVE_UNREADABLE','Archive is not readable. Choose an accessible copy of the downloaded file.');
 }
 if(!/\.(?:tgz|tar\.gz)$/i.test(filename))throw new ScopeError('ARCHIVE_EXTENSION','Choose a .tgz or .tar.gz release archive.');
 if(!stat.size)throw new ScopeError('ARCHIVE_EMPTY','Archive is empty. Download the release again.');
 return stat.size;
}
