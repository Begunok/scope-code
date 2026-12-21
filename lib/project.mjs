import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {windowsPowerShell} from './clipboard.mjs';
const selector=String.raw`
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object Windows.Forms.FolderBrowserDialog
try {
  $dialog.Description = 'Choose a project folder for Scope Code'
  $dialog.ShowNewFolderButton = $false
  if ([IO.Directory]::Exists($env:SCOPE_PROJECT_PICK_START)) { $dialog.SelectedPath = $env:SCOPE_PROJECT_PICK_START }
  if ($dialog.ShowDialog() -eq [Windows.Forms.DialogResult]::OK) {
    [Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($dialog.SelectedPath)))
  }
} finally { $dialog.Dispose() }
`;
export function projectPath(value){
 if(typeof value!=='string'||!value.trim()||value.includes('\0'))throw Error('Choose an existing project folder.');
 const resolved=path.resolve(value);
 try{if(!fs.statSync(resolved).isDirectory())throw Error();}
 catch{throw Error('Choose an existing project folder.');}
 return fs.realpathSync.native(resolved);
}
export function pickWindowsProject({start=process.cwd(),platform=process.platform,env=process.env,run=spawnSync}={}){
 if(platform!=='win32')throw Error('The native folder picker is only available on Windows. Enter a project path instead.');
 const result=run(windowsPowerShell(env,'win32'),['-NoLogo','-NoProfile','-NonInteractive','-STA','-Command',selector],{
  env:{...env,SCOPE_PROJECT_PICK_START:start},timeout:240000,maxBuffer:32768,encoding:'utf8',windowsHide:true,
 });
 if(result.error||result.status!==0)throw Error('Could not open the Windows folder picker. Enter the path instead.');
 const encoded=result.stdout?.trim();
 if(!encoded)return null;
 if(!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))throw Error('Windows returned an invalid project folder.');
 const selected=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.from(encoded,'base64'));
 return projectPath(selected);
}
export async function chooseProject({ask,start=process.cwd(),platform=process.platform,pick=pickWindowsProject,log=console.log}={}){
 for(;;){
  const raw=await ask(platform==='win32'?'Project folder path (type browse to open Windows folder picker; Enter = current): ':'Project folder path (Enter = current): ');
  if(raw===null)return null;
  if(!raw.trim())return projectPath(start);
  try{
   const result=platform==='win32'&&raw.trim().toLowerCase()==='browse'?pick({start,platform}):projectPath(raw.trim().replace(/^"|"$/g,''));
   if(result)return result;
   log('No folder selected. Choose a path or press Enter to keep the current one.');
  }catch(e){log(e.message);}
 }
}
