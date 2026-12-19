const START='\x1b[200~',END='\x1b[201~';
const MAX_INPUT=240000,MAX_EVENTS=1024,plain=/^[^\p{C}]+/u;
const key={'\x1b[Z':'ACCESS','\x1b[A':'UP','\x1b[B':'DOWN','\x1b[C':'RIGHT','\x1b[D':'LEFT','\x1b[H':'HOME','\x1b[F':'END','\x1b[1~':'HOME','\x1b[4~':'END','\x1b[3~':'DELETE','\x1b[5~':'PGUP','\x1b[6~':'PGDN','\x1bOP':'F1','\x1bOQ':'F2','\x1bOR':'F3','\x1bOS':'F4','\x1b[11~':'F1','\x1b[12~':'F2','\x1b[13~':'F3','\x1b[14~':'F4','\x1b[19~':'F8','\x1b[1;2M':'NEWLINE','\x1b[13;2u':'NEWLINE','\x1b[27;2;13~':'NEWLINE'};
const ctl={'\r':'ENTER','\x7f':'BACKSPACE','\b':'BACKSPACE','\x03':'QUIT','\x04':'QUIT','\x16':'PASTE','\n':'NEWLINE','\t':'TAB','\x01':'HOME','\x05':'END','\x15':'CLEAR','\x10':'PALETTE','\x14':'DETAILS','\x12':'CHATS'};
export const clean=s=>String(s).replace(/[^\P{C}\n\t]/gu,'');
export class Decoder{
 constructor(){this.reset();}
 reset(){this.pending='';this.paste=false;this.retained='';this.overflow=false;}
 feed(s,flush=false){
  const tooMuch=()=>{this.reset();return [['OVERFLOW','']];};
  if(s.length>MAX_INPUT+START.length+END.length){
   // A large bracketed chunk must remain a paste until its terminator arrives.
   const wrapped=this.paste||(this.pending+s).startsWith(START);
   const closing=(this.pending+s).includes(END);
   if(wrapped&&!closing){
    this.reset();this.paste=true;this.overflow=true;this.pending=s.slice(1-END.length);
    return [];
   }
   return tooMuch();
  }
  // Ctrl+G only counts as approval when delivered as its own key, not in pasted text.
  if(s==='\x07'&&!this.pending&&!this.paste)return [['SEND','']];
  this.pending+=s;const out=[];while(this.pending){
  if(out.length>=MAX_EVENTS)return tooMuch();
  const q=this.pending;
  if(this.paste){const at=q.indexOf(END),count=at>=0?at:Math.max(0,q.length-END.length+1);if(this.retained.length+count>MAX_INPUT)this.overflow=true;if(!this.overflow)this.retained+=q.slice(0,count);this.pending=q.slice(count);if(at<0)break;this.pending=this.pending.slice(END.length);out.push(this.overflow?['OVERFLOW','']:['INSERT',clean(this.retained.replace(/\r\n?/g,'\n'))]);this.paste=false;this.retained='';this.overflow=false;continue;}
  if(q.startsWith(START)){this.paste=true;this.pending=q.slice(START.length);continue;}
  const hit=Object.keys(key).find(k=>q.startsWith(k));if(hit){out.push([key[hit],'']);this.pending=q.slice(hit.length);continue;}
  if(q.startsWith('\x1b[<')){
   const m=q.match(/^\x1b\[<(\d{1,3});(\d{1,5});(\d{1,5})([Mm])/);
   if(m){this.pending=q.slice(m[0].length);const code=Number(m[1]);if(m[4]==='M'&&[0,64,65].includes(code))out.push(['MOUSE',{code,x:Number(m[2]),y:Number(m[3])}]);continue;}
   if(!flush&&q.length<=19&&/^\x1b\[<[0-9;]*$/.test(q))break;
  }
  if(q[0]==='\x1b'){if(!flush&&[...Object.keys(key),START].some(k=>k.startsWith(q)))break;const m=q.match(/^\x1b(?:\[[0-?]*[ -/]*[@-~]|O.)/);if(m){this.pending=q.slice(m[0].length);continue;}out.push(['ESC','']);this.pending=q.slice(1);continue;}
  const text=q.match(plain)?.[0];if(text){out.push(['TYPE',text]);this.pending=q.slice(text.length);continue;}
  const ch=String.fromCodePoint(q.codePointAt(0));this.pending=q.slice(ch.length);if(ctl[ch])out.push([ctl[ch],'']);}
  return out;
 }
}
