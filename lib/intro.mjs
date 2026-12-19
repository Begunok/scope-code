import fs from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
const [stars,dust]=JSON.parse(fs.readFileSync(new URL('./field.json',import.meta.url),'utf8'));
const logo=fs.readFileSync(new URL('./logo.gray',import.meta.url));
const ASCII=' .,:;=+*o%#',INK=' .:-=+*o%#',palette=['90','37','36','96','33','93','97','2;36','2;33'];
export const CSI='\x1b[',DURATION=6.85;
const pi2=2*Math.PI;
const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
function round(n){const k=Math.floor(n);return n-k===.5&&k%2===0?k:Math.round(n);}
const smooth=v=>{let x=clamp(v,0,1);return x*x*(3-2*x);};
const ramp=(t,a,b)=>smooth((t-a)/(b-a));
function logoRows(a,nc,nr,scale){
 const sin=Math.sin(a),cos=Math.cos(a),rows=[];
 for(let y=0;y<nr;y++){let row='';for(let x=0;x<nc;x++){let opacity=0;for(const [dx,dy] of [[-.24,-.23],[.24,-.23],[0,.26]]){
 const nx=((x+.5+dx)/nc-.5)/scale,ny=((y+.5+dy)/nr-.5)/scale,u=(.5+nx*cos+ny*sin)*63,v=(.5-nx*sin+ny*cos)*63;
 if(u<0||u>=63||v<0||v>=63)continue;const i=Math.floor(u),j=Math.floor(v),fx=u-i,fy=v-j,k=j*64+i;
 const val=(logo[k]*(1-fx)+logo[k+1]*fx)*(1-fy)+(logo[k+64]*(1-fx)+logo[k+65]*fx)*fy;opacity+=(255-val)/255;
 }row+=INK[round((INK.length-1)*opacity/3)];}rows.push(row);}return rows;
}
// Reuse the approved mark instead of introducing a second logo.
export function terminalMark(rows=12){
 const art=logoRows(0,rows*2,rows,1).map(row=>Array.from(row,c=>{
  const ink=INK.indexOf(c);
  return ink>=6?'#':ink>=3?'+':' ';
 }).join(''));
 const inkRows=art.filter(row=>row.trim());
 const start=Math.min(...inkRows.map(row=>row.search(/[^ ]/)));
 const end=Math.max(...inkRows.map(row=>row.trimEnd().length));
 return inkRows.map(row=>row.slice(start,end));
}
function ringPoint(theta,r,yaw,tilt,roll){let x=r*Math.cos(theta),y=r*Math.sin(theta);let z=y*Math.sin(tilt);y*=Math.cos(tilt);[x,z]=[x*Math.cos(yaw)+z*Math.sin(yaw),-x*Math.sin(yaw)+z*Math.cos(yaw)];return [x*Math.cos(roll)-y*Math.sin(roll),x*Math.sin(roll)+y*Math.cos(roll),z];}
export function frame(t,cols,rows,colors=true){
 const cx=(cols-1)/2,cy=(rows-1)/2-1.1*ramp(t,3.9,5.2),sy=Math.min(rows*.47,cols/4.1),sx=sy*2;
 const cells=new Map(),tracks=new Map(),canvas=new Map();const key=(x,y)=>y*cols+x;
 const inside=(x,y)=>x>=0&&y>=0&&x<cols&&y<rows;
 function grid(u,v){let x=Math.floor(u),y=Math.floor(v),fx=u-x,fy=v-y;return [[x,y,(1-fx)*(1-fy)],[x+1,y,fx*(1-fy)],[x,y+1,(1-fx)*fy],[x+1,y+1,fx*fy]];}
 function add(x,y,en,col=1){for(const [px,py,w] of grid(cx+x*sx,cy+y*sy)){const e=en*w;if(e<.035||!inside(px,py))continue;const k=key(px,py),[before,shade]=cells.get(k)||[0,0];cells.set(k,[Math.min(1.7,before+e*.72),e>before*.40?col:shade]);}}
 const camera=2.75;
 function project(x,y,z){const f=camera/(camera-z);return [x*f,y*f];}
 function depth(x,y,r){const a=x*x+y*y,b=a+camera*camera,disc=a*a-b*(a-r*r);return disc<0?null:camera*(a+Math.sqrt(disc))/b;}
 function trace(x,y,z,en,col){const [u,v]=project(x,y,z);for(const [px,py,w] of grid(cx+u*sx,cy+v*sy)){const e=en*w;if(e<.07||!inside(px,py))continue;const k=key(px,py),[d,p,h]=tracks.get(k)||[-10,0,col];if(z>d+.105)tracks.set(k,[z,Math.min(1.5,e),col]);else if(z>=d-.105)tracks.set(k,[Math.max(z,d),Math.min(1.5,p+e*.62),e>p?col:h]);}}
 const settle=ramp(t,3.85,5.05),clear=1-ramp(t,4.55,5.45),kick=ramp(t,.05,.6);
 for(const [x,y,n,p] of stars)add(x,y,(.14+.14*n+.032*Math.sin(t*(1.7+n)+p))*kick*clear,0);
 const dustOut=1-ramp(t,1.05,2.15);
 for(const [arm,p,j] of dust){const r=(.16+.99*arm)*(1-.88*ramp(t,.18,1.48)),a=p+1.3*t+6.1*arm,g=(.5+.5*Math.cos(2*p+6*arm+.18*t))**3;add(Math.cos(a)*r*1.25,Math.sin(a)*r*.74,kick*dustOut*g*(.49+.45*j),arm<.66?1:2);}
 const core=ramp(t,.82,1.68)*(1-settle),globe=(.20+.103*ramp(t,1.55,2.8))*(1-.45*settle);
 if(core)for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){const u=(x-cx)/sx,v=(y-cy)/sy,z=depth(u,v,globe);if(z===null)continue;const k=(camera-z)/camera,l=Math.max(0,(-.52*u*k-.56*v*k+.645*z)/globe),e=core*(.11+.64*l**1.35)*(.90+.10*Math.sin(5*x+11*y));if(e>.10)cells.set(key(x,y),[e,l>.65?4:8]);}
 const growth=.34+.66*ramp(t,1.31,2.59);
 for(let ring=0;ring<3;ring++){const get=ramp(t,1.30+ring*.16,1.97+ring*.24)*(1-settle);if(get<=.005)continue;const radius=(.48+ring*.162)*growth*(1-.49*settle),yaw=(.44+.23*ring)*Math.sin(t*1.21+ring*1.66),tilt=1.17*Math.cos(t*1.33-ring*1.30),roll=ring*1.16+.34*t+.69*settle;
 for(let j=0;j<184;j++){const theta=pi2*j/184;if((j+ring*17)%92<4)continue;for(const [off,w] of [[0,1],[.027,.55],[-.027,.50]]){const [x,y,z]=ringPoint(theta,radius+off,yaw,tilt,roll);const [u,v]=project(x,y,z),d=depth(u,v,globe);if(core>.17&&d!==null&&z<d-.025)continue;const f=smooth((z/Math.max(radius,.11)+.70)/1.35),tr=(.5+.5*Math.cos(theta-t*(2.3+ring*.29)))**22;trace(x,y,z,get*w*(.075+.68*f+.32*tr),ring!==1?(f>.51?3:7):(f>.51?5:8));}}
 }
 for(const [pos,[,e,h]] of tracks)if(e>.075){const [old,shade]=cells.get(pos)||[0,0];cells.set(pos,[Math.max(e,old*.28),e>old*.40?h:shade]);}
 for(const [pos,[energy,col]] of cells){const i=Math.min(ASCII.length-1,round(energy*6));if(i>0)canvas.set(pos,[ASCII[i],col]);}
 const appear=ramp(t,4.15,5.28);
 if(appear){const nr=Math.min(21,Math.max(8,rows-7)),nc=Math.min(cols-4,nr*2),top=Math.max(0,round(cy-(nr-1)/2)),left=Math.floor((cols-nc)/2),art=logoRows(pi2*.40*(1-appear)**2,nc,nr,.75+.25*appear);
 for(let y=0;y<nr;y++)for(let x=0;x<nc;x++){const strength=INK.indexOf(art[y][x]);if(strength<=0)continue;const i=clamp(round(strength*appear),0,ASCII.length-1);if(i)canvas.set(key(left+x,top+y),[ASCII[i],appear>.77?6:x%5?3:5]);}
 const title='Scope Code',count=t>=5.20?clamp(Math.trunc((t-5.20)/.089)+1,0,title.length):0;
 if(count){const y=Math.min(rows-1,top+nr+1),x=Math.floor((cols-title.length)/2);for(let i=0;i<count;i++)canvas.set(key(x+i,y),[title[i],6]);if(count<title.length)canvas.set(key(x+count,y),['_',3]);}}
 let output=CSI+'H';
 for(let y=0;y<rows;y++){let last=-1,cur=-1,line='';for(let x=0;x<cols;x++)if(canvas.has(key(x,y)))last=x;for(let x=0;x<=last;x++){const [c,shade]=canvas.get(key(x,y))||[' ',1];if(colors&&shade!==cur){cur=shade;line+=CSI+'0;'+palette[shade]+'m';}line+=c;}output+=CSI+(y+1)+';1H'+line+CSI+'0m'+CSI+'K';}
 return output;
}
export function loadingLine(percent,columns){
 const cells=Math.max(4,Math.min(44,columns-28));
 const completed=percent===100?'Completed!':'';
 // At 99%, deliberately leave just one cell. At 100%, print every cell.
 const filled=percent===100?cells:percent===99?cells-1:Math.floor(cells*percent/100);
 return 'Loading ['+'='.repeat(filled)+'-'.repeat(cells-filled)+'] '+String(percent).padStart(3)+'% '+completed.padEnd(10);
}
function compactFrame(t,columns,rows){
 const phase=Math.min(3,Math.floor(t*9)%4);
 const spinner=['|','/','-','\\'][phase];
 const art=t>=1.05?'Scope Code':spinner+'  Scope';
 const text=art.slice(0,Math.max(1,columns-1));
 const pad=Math.max(0,Math.floor((columns-text.length)/2));
 return CSI+Math.max(1,Math.floor(rows/2))+';1H'+' '.repeat(pad)+text+CSI+'K';
}
export async function playLoading({columns=80,rows=24,write,pause=delay,skipped=()=>false,installSandbox}){
 const last=Math.max(1,rows),barRow=Math.max(1,rows-1);
 const clearStatus=()=>write(CSI+last+';1H'+CSI+'K');
 const banner=(message='')=>{
  const suffix=String(message).replace(/[^ -~]/g,' ').trim();
  const label='Installing sandbox…'+(suffix?'  '+suffix:'');
  const fitted=[...label].slice(0,Math.max(1,columns-1)).join('');
  const offset=Math.max(0,Math.floor((columns-[...fitted].length)/2));
  write(CSI+last+';1H'+' '.repeat(offset)+fitted+CSI+'K');
 };
 const steps=[[12,95],[28,95],[46,95],...(installSandbox?[[60,0]]:[]),[65,95],[83,95],[95,95],[99,1000],[100,700]];
 for(const [percent,ms] of steps){
  if(!installSandbox&&skipped())return;
  const text=columns<28
   ? (percent===100?(columns>=18?'100% Completed!':'Completed!'):'Loading '+percent+'%').slice(0,Math.max(1,columns-1))
   : loadingLine(percent,columns);
  const pad=Math.max(0,Math.floor((columns-text.length)/2));
  write(CSI+barRow+';1H'+' '.repeat(pad)+text.trimEnd()+CSI+'K');
  if(percent===60&&installSandbox){
   banner();
   try{await installSandbox(banner);}finally{clearStatus();}
  }
  if(ms)await pause(ms);
 }
}
export async function loadingOnly({output=process.stdout,installSandbox}={}){
 const width=output.columns||80,height=output.rows||24;
 output.write(CSI+'?1049h'+CSI+'?25l'+CSI+'2J');
 try{await playLoading({columns:width,rows:height,write:chunk=>output.write(chunk),installSandbox});}
 finally{output.write(CSI+'?25h'+CSI+'?1049l');}
}
export async function animate({embedded=false,output=process.stdout,input=process.stdin,installSandbox}={}){
 const width=output.columns||80,height=output.rows||24;
 if(process.env.TERM==='dumb'){if(installSandbox)return loadingOnly({output,installSandbox});output.write('Scope Code\n');return;}
 const start=performance.now();let next=start,skip=false;
 const cancel=b=>{if(b.toString().includes('\x03'))skip=true;};
 const prev=input.isRaw;input.setRawMode(true);input.on('data',cancel);input.resume();
 output.write((embedded?'':CSI+'?1049h')+CSI+'?25l'+CSI+'2J');
 const duration=width<32||height<15?1.38:DURATION;
 try{while(!skip){
  const now=performance.now(),t=Math.min(duration,(now-start)/1000);
  const c=output.columns||width,r=output.rows||height;
  output.write(duration!==DURATION||c<32||r<15
   ?compactFrame(t,c,r)
   :frame(t,Math.min(c-1,132),Math.min(r-1,52),!process.env.NO_COLOR));
  if(t>=duration)break;
  next=Math.max(next+1000/30,now);await delay(Math.max(0,next-performance.now()));
 }
 if(!embedded&&(!skip||installSandbox))await playLoading({columns:width,rows:height,write:chunk=>output.write(chunk),skipped:()=>skip,installSandbox});}
 finally{output.write(embedded?CSI+'2J':CSI+'?25h'+CSI+'?1049l');input.removeListener('data',cancel);input.setRawMode(Boolean(prev));if(!embedded)input.pause();}
}
