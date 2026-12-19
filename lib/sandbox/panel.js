const frame=document.getElementById('frame');
const token=location.hash.slice(1);
if(token)history.replaceState(null,'','/');
let shown;
async function refresh(){
 if(!token)return;
 try{
  const result=await fetch('/frame',{headers:{authorization:'Bearer '+token},cache:'no-store',signal:AbortSignal.timeout(4500)});
  if(result.status===401)return;
  if(result.ok){
   const next=URL.createObjectURL(await result.blob());
   const previous=shown;shown=next;frame.src=next;frame.hidden=false;
   if(previous)URL.revokeObjectURL(previous);
  }
 }catch{}
 setTimeout(refresh,400);
}
refresh();
