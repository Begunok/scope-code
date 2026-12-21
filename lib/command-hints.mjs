const builtin=[
 ['/preview','Review exactly what would be sent','/preview TASK'],
 ['/context','Review selected project excerpts','/context TASK'],
 ['/model','Show or set the current model','/model [MODEL_ID]'],
 ['/effort','Show or set reasoning effort','/effort [default|low|medium|high]'],
 ['/budget','Show or set the context budget','/budget [BYTES]'],
 ['/chat','Manage the current project chat','/chat [new|open|pin|unpin|rename]'],
 ['/chats','Browse and resume project chats'],
 ['/providers','Choose a provider preset'],
 ['/models','Browse models installed on the selected loopback server'],
 ['/provider','Set a provider','/provider [ID] [HTTPS_ENDPOINT]'],
 ['/project','Open another workspace','/project PATH'],
 ['/settings','Browse settings and configuration'],
 ['/set','Set a preference','/set NAME VALUE'],
 ['/mode','Activate a mode','/mode NAME'],
 ['/modes','Browse available modes'],
 ['/creator','Create or edit a mode'],
 ['/auto','Control automatic context selection','/auto on|off'],
 ['/permissions','Open guest permission settings'],
 ['/sandbox','Show guest sandbox instructions'],
 ['/skills','Browse installed local skills'],
 ['/skill','Select a local skill','/skill [NAME|off]'],
 ['/pet','Show or hide Bracket on the desktop','/pet [on|off|status]'],
 ['/paste','Paste text from the clipboard'],
 ['/intro','Replay the startup animation'],
 ['/clear','Clear the local conversation display'],
 ['/help','Open the command palette'],
 ['/quit','Exit Scope Code'],
 ['/chat new','Start a new chat','/chat new [TITLE]'],
 ['/chat open','Open an existing chat by ID','/chat open ID'],
 ['/chat pin','Pin the current chat'],
 ['/chat unpin','Unpin the current chat'],
 ['/chat rename','Rename the current chat','/chat rename TITLE'],
 ['/draft save','Save an unsent draft','/draft save NAME :: text'],
 ['/draft load','Restore an unsent draft','/draft load NAME'],
 ['/draft drop','Delete an unsent draft','/draft drop NAME'],
];
const aliases=new Map([['/exit','/quit'],['/palette','/help']]);
const nameRule=/^\/[a-z][a-z0-9-]{0,47}(?: [a-z0-9][a-z0-9_:-]{0,63})?$/;
const plain=value=>typeof value==='string' && !/[\p{C}]/u.test(value);

export function commandCatalog(extra=[]){
 const result=new Map(builtin.map(([name,summary,usage=name])=>[name,Object.freeze({name,summary,usage})]));
 for(const item of Array.isArray(extra)?extra:[]){
  const {name,summary,usage=name}=item??{};
  if(!nameRule.test(name)||aliases.has(name)||result.has(name)||!plain(summary)||!plain(usage)||
     !(usage===name||usage.startsWith(name+' '))||!summary.trim())continue;
  result.set(name,Object.freeze({name,summary:summary.slice(0,200),usage:usage.slice(0,160)}));
 }
 return Object.freeze([...result.values()]);
}

export function commandHints(draft,cursor,catalog){
 if(typeof draft!=='string'||draft.length===0||draft.length>4096||draft.includes('\n'))return null;
 const split=draft.match(/^( *)(\/[a-zA-Z0-9-]{0,48})(?:( +)(.*))?$/);
 if(!split)return null;
 const [,indent,token,spacer,args]=split, start=indent.length, end=start+token.length;
 // Keep the command's argument help visible, but do not capture arrow keys in arguments.
 const key=token.toLowerCase(), canonical=aliases.get(key)??key;
 if(spacer){
  const found=catalog.find(entry=>entry.name===canonical);
  const argMatch=args.match(/^([a-z0-9_:-]{0,64})(?:( +)(.*))?$/i);
  const childStart=end+spacer.length;
  if(argMatch&&canonical===key){
   const [,partial,extra]=argMatch, folded=partial.toLowerCase(), prefix=canonical+' ';
   const childExact=catalog.find(entry=>entry.name===prefix+folded);
   if(extra||cursor<childStart||cursor>childStart+partial.length){
    const item=childExact??found;
    return item?{matches:[item],start,end,exact:true,token,selectable:false}:null;
   }
   const matches=catalog.filter(entry=>entry.name.startsWith(prefix+folded));
   const exact=matches.findIndex(entry=>entry.name===prefix+folded);
   if(exact>0)matches.unshift(...matches.splice(exact,1));
   if(matches.length)return {matches,start,end:childStart+partial.length,exact:exact>=0,
    token:token+' '+partial,selectable:true,justSpace:!partial};
  }
  return found?{matches:[found],start,end,exact:true,token,selectable:false}:null;
 }
 if(cursor<start||cursor>end)return null;
 const aliasTargets=[...aliases].filter(([alias])=>alias.startsWith(key)).map(([,target])=>target);
 const matches=catalog.filter(entry=>!entry.name.includes(' ')&&(entry.name.startsWith(key)||aliasTargets.includes(entry.name)));
 const exact=matches.findIndex(entry=>entry.name===canonical);
 if(exact>0)matches.unshift(...matches.splice(exact,1));
 return {matches,start,end,token,exact:exact>=0,selectable:true};
}

export function suggestionCompletion(draft,hints,index=0){
 if(!hints?.selectable||hints.matches.length===0)return null;
 const item=hints.matches[index%hints.matches.length];
 const value=item.name+(item.usage===item.name?'':' ');
 return {text:draft.slice(0,hints.start)+value+draft.slice(hints.end),cursor:hints.start+value.length};
}
