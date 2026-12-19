const $=id=>document.getElementById(id);
const token=location.hash.slice(1);
if(token)history.replaceState(null,'','/');
let live=true,current=null,frameUrl=null,still=false;
const headers={'Authorization':'Bearer '+token};
async function request(url,data){
 const response=await fetch(url,data===undefined?{headers}:{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(data)});
 const json=await response.json();
 if(!response.ok)throw Error(json.error||'Request failed.');
 return json;
}
function show(s){$('notice').textContent=s;}
function mark(x,y){$('cursor').style.left=(100*x)+'%';$('cursor').style.top=(100*y)+'%';}
function candidate(a){return a.type==='tool'?a.id:a.type==='key'?'Key: '+a.key:a.type+' at '+Math.round(a.x*100)+'%, '+Math.round(a.y*100)+'%';}
function displayStage(data){
 current=data;$('candidate').textContent=candidate(data.a);$('staged').hidden=false;
 if('x'in data.a)mark(data.a.x,data.a.y);
}
async function stage(a){try{displayStage(await request('/stage',a));show('Review and approve this single action.');}catch(e){show(e.message);}}
$('stage-tool').onclick=()=>stage({type:'tool',id:$('tools').value});
$('frame').onclick=e=>{if(still)return;const r=e.target.getBoundingClientRect();stage({type:'click',x:(e.clientX-r.left)/r.width,y:(e.clientY-r.top)/r.height});};
$('frame').addEventListener('keydown',e=>{const key={Enter:'enter',Escape:'esc',Tab:'tab',ArrowDown:'down',ArrowUp:'up',ArrowLeft:'left',ArrowRight:'right',Backspace:'backspace'}[e.key];if(!still&&key&&e.altKey){e.preventDefault();stage({type:'key',key});}});
$('frame').tabIndex=0;
$('approve').onclick=async()=>{if(!current)return;const id=current.id;current=null;$('approve').disabled=true;try{const r=await request('/approve',{id});if(r.text!==undefined)$('output').textContent=r.text||'(no output)';if(r.position)mark(r.position.x,r.position.y);if(r.png)showCapture(r.png);show(r.exit===undefined?'Guest action completed.':'Guest tool finished, exit '+r.exit+'.');}catch(e){show(e.message);}finally{$('staged').hidden=true;$('approve').disabled=false;}};
$('cancel').onclick=async()=>{try{await request('/cancel',{});current=null;$('staged').hidden=true;show('Cancelled. Nothing sent to the guest.');}catch(e){show(e.message);}};
$('plan').onclick=async()=>{const goal=$('goal').value;const target=$('destination').textContent;if(!confirm('Send one screenshot of this guest VM, and your goal, to '+target+'?'))return;
 $('plan').disabled=true;try{displayStage(await request('/plan',{goal,sendScreenshot:true}));show('Proposed only. Nothing ran.');}catch(e){show(e.message);}finally{$('plan').disabled=false;}};
$('stop').onclick=async()=>{if(!confirm('Stop this guest VM?'))return;try{await request('/stop',{});live=false;$('signal').textContent='○ STOPPED';show('Guest stopped.');}catch(e){show(e.message);}};
try{
 const status=await request('/status');
 $('signal').textContent='● GUEST ONLINE';
 if(status.resources)$('machine').textContent='Alpine / '+status.resources.ram+' MiB / '+status.resources.cores+' vCPU';
 mark(status.position.x,status.position.y);
 for(const tool of status.tools){const el=document.createElement('option');el.value=tool.id;el.textContent=tool.label;$('tools').append(el);}
 if(status.model){$('destination').textContent=status.model+' @ '+status.endpoint;$('plan').disabled=false;}
}catch(e){show(e.message);live=false;$('signal').textContent='○ DISCONNECTED';}
function showCapture(b64){
 still=true;
 const bytes=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
 const next=URL.createObjectURL(new Blob([bytes],{type:'image/png'}));
 $('frame').src=next;if(frameUrl)URL.revokeObjectURL(frameUrl);frameUrl=next;
 $('display-title').textContent='Guest Chromium capture';
 $('cursor').hidden=true;$('back-display').hidden=false;
}
$('back-display').onclick=()=>{
 still=false;$('display-title').textContent='Sandbox display';
 $('cursor').hidden=false;$('back-display').hidden=true;
};
async function frame(){
 if(!live)return;
 if(!still)try{
  const r=await fetch('/frame',{headers});
  if(r.ok){const b=await r.blob();if(still){if(live)setTimeout(frame,275);return;}const next=URL.createObjectURL(b);$('frame').src=next;
   if(frameUrl)URL.revokeObjectURL(frameUrl);frameUrl=next;}
 }catch{}
 if(live)setTimeout(frame,275);
}
frame();
