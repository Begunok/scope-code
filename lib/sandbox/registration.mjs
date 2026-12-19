import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

export const fixture=fs.readFileSync(new URL('./register-demo.html',import.meta.url),'utf8');
export const registrationProof='SCOPE_DEMO_ACCEPTED: Scope Demo / scope@example.invalid';
export const launchFlags=Object.freeze(['--disable-gpu','--no-first-run','--disable-background-networking','--disable-extensions','--disable-sync','--disable-component-update','--no-default-browser-check','--no-proxy-server']);
export function browserCandidates({graphical=false,platform=process.platform,env=process.env}={}){
 const pf=env.ProgramFiles,pf32=env['ProgramFiles(x86)'];
 const installed=platform==='win32'?[pf&&path.join(pf,'Google','Chrome','Application','chrome.exe'),pf32&&path.join(pf32,'Microsoft','Edge','Application','msedge.exe')]:
  platform==='darwin'?['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/Applications/Chromium.app/Contents/MacOS/Chromium']:
  [...(graphical?[]:['chromium-headless-shell']),'chromium','chromium-browser','google-chrome'];
 return [...new Set([graphical?env.SCOPE_VIEW_CHROMIUM:null,env.SCOPE_CHROMIUM,...installed].filter(v=>v&&(!graphical||!/headless[-_]shell(?:[.]exe)?$/i.test(v))))];
}
export function hostBrowser(options={}){
 for(const command of browserCandidates(options)){const r=spawnSync(command,['--version'],{stdio:'ignore',timeout:4500,windowsHide:true});if(r.status===0)return command;}
 throw Error(options.graphical?'No graphical Chromium found. Set SCOPE_VIEW_CHROMIUM to its path.':'A Chromium executable was not found. Set SCOPE_CHROMIUM to its path.');
}
export function localRegistration(log=console.log){
 const cmd=hostBrowser();
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'scope-form-'));
 try{
  const file=path.join(dir,'fixture.html');
  fs.writeFileSync(file,fixture,{flag:'wx',mode:0o600});
  log('Offline local browser fixture (outside the guest). No real account or credentials.');
  log('Chromium: fill synthetic name and email, run built-in validation, submit.');
  const result=spawnSync(cmd,[...launchFlags,'--headless','--host-resolver-rules=MAP * ~NOTFOUND','--user-data-dir='+path.join(dir,'profile'),'--dump-dom',pathToFileURL(file).href+'#run-local-demo'],{encoding:'utf8',timeout:25000,maxBuffer:500000,windowsHide:true});
  if(result.status!==0)throw Error('Local Chromium could not run the fixture. The browser sandbox must remain enabled.');
  const proof=extractRegistration(result.stdout);
  log(proof);
  return proof;
 }finally{fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});}
}
export function extractRegistration(dom){
 const actual='<output id="result" data-submit="validated">'+registrationProof+'</output>';
 if(typeof dom!=='string'||!dom.includes(actual))throw Error('The local form did not report a validated submission.');
 return 'Validated local form: Scope Demo / scope@example.invalid. No account created.';
}
