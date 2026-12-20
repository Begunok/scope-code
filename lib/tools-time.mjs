const DAY=86400000,HOUR=3600000,MINUTE=60000,SECOND=1000;
const DAY_NAMES=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const MIN_DATE=Date.parse('0001-01-01'),MAX_DATE=Date.parse('9999-12-31');
const pad=(n,w=2)=>String(n).padStart(w,'0');
const mod=(n,d)=>(n%d+d)%d;
const parts=t=>{const d=new Date(t);return [d.getUTCFullYear(),d.getUTCMonth()+1,d.getUTCDate()];};
const leap=y=>y%4===0&&(y%100!==0||y%400===0);
const daysIn=(y,m)=>[31,leap(y)?29:28,31,30,31,30,31,31,30,31,30,31][m-1];
function arity(a,min,max=min){if(!Array.isArray(a)||a.length<min||a.length>max)throw Error('Incorrect number of arguments.');}
function integer(s,min,max){
 if(typeof s!=='string'||!/^[-+]?\d{1,16}(?![\s\S])/u.test(s))throw Error('Expected an integer.');
 const n=Number(s);
 if(!Number.isSafeInteger(n)||n<min||n>max)throw Error('Integer is outside the allowed range.');
 return n;
}
function decimal(s){
 if(typeof s!=='string'||s.length>36||!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d{1,3})?(?![\s\S])/iu.test(s))throw Error('Expected a finite decimal value.');
 const n=Number(s);
 if(!Number.isFinite(n)||Math.abs(n)>1e18)throw Error('Decimal is outside the allowed range.');
 return n;
}
function date(y,m,d){
 if(y<1||y>9999||m<1||m>12||d<1||d>daysIn(y,m))throw Error('Invalid Gregorian date (years 0001–9999).');
 return Date.parse(pad(y,4)+'-'+pad(m)+'-'+pad(d));
}
function parseDate(s){
 if(typeof s!=='string'||s.length!==10||!/^\d{4}-\d{2}-\d{2}$/u.test(s))throw Error('Expected a date in YYYY-MM-DD format.');
 return date(...s.split('-').map(Number));
}
function asDate(t){
 if(t<MIN_DATE||t>MAX_DATE||!Number.isFinite(t))throw Error('Resulting date is outside years 0001–9999.');
 return new Date(t).toISOString().slice(0,10);
}
function rangeDates(a,b){
 const s=parseDate(a),e=parseDate(b);
 if(e<s)throw Error('End date precedes start date.');
 return [s,e];
}
function parseInstant(s){
 if(typeof s!=='string'||s.length>32||
 !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[-+]\d{2}:\d{2})(?![\s\S])/u.test(s))
  throw Error('Expected an ISO instant such as 2026-03-15T12:30:00Z (timezone required).');
 parseDate(s.slice(0,10));
 const [h,m,ss]=s.slice(11,19).split(':').map(Number);
 if(h>23||m>59||ss>59)throw Error('Invalid clock time.');
 const t=Date.parse(s);
 if(t<MIN_DATE||t>=MAX_DATE+DAY||!Number.isFinite(t))throw Error('Invalid ISO instant or resulting UTC year.');
 return t;
}
function toIso(t){
 if(t<MIN_DATE||t>=MAX_DATE+DAY||!Number.isFinite(t))throw Error('Resulting UTC instant is outside years 0001–9999.');
 return new Date(t).toISOString();
}
function weekdays(t){const d=new Date(t).getUTCDay();return d!==0&&d!==6;}
function addMonths(t,n){
 const [y,m,d]=parts(t),months=y*12+(m-1)+n;
 const outY=Math.floor(months/12),outM=mod(months,12)+1;
 return date(outY,outM,Math.min(d,daysIn(outY,outM)));
}
function isoWeek(t){
 const weekday=mod(new Date(t).getUTCDay()+6,7)+1,thursday=t+(4-weekday)*DAY;
 const y=new Date(thursday).getUTCFullYear();
 const jan4=date(y,1,4),monday=jan4-mod(new Date(jan4).getUTCDay()+6,7)*DAY;
 return {year:y,week:1+Math.floor((t-monday)/(7*DAY)),weekday};
}
function fromWeek(y,w,weekday){
 const jan4=date(y,1,4),monday=jan4-mod(new Date(jan4).getUTCDay()+6,7)*DAY;
 const t=monday+((w-1)*7+(weekday-1))*DAY;
 const actual=isoWeek(t);
 if(actual.year!==y||actual.week!==w)throw Error('This ISO week does not exist in the given year.');
 return t;
}
function zoneFormat(zone){
 if(typeof zone!=='string'||!/^[-+A-Za-z0-9_/:]{1,64}$/u.test(zone))throw Error('Expected a valid IANA timezone.');
 try{return new Intl.DateTimeFormat('en-GB',{
  timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',
  hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',timeZoneName:'longOffset',
 });}catch{throw Error('Unknown IANA timezone on this runtime.');}
}
function zoneParts(format,t){
 const p=Object.fromEntries(format.formatToParts(t).filter(x=>x.type!=='literal').map(x=>[x.type,x.value]));
 const local=pad(Number(p.year),4)+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute+':'+p.second;
 return {local,offset:p.timeZoneName.replace(/^GMT/u,'')||'+00:00'};
}
function duration(s){
 if(typeof s!=='string'||s.length>48)throw Error('Expected an ISO duration such as P2DT3H4M5.5S.');
 const m=/^(-)?P(?:(\d{1,7})D)?(?:T(?:(\d{1,7})H)?(?:(\d{1,7})M)?(?:(\d{1,7}(?:\.\d{1,3})?)S)?)?$/u.exec(s);
 if(!m||m[0]!==s||m.slice(2).every(v=>v===undefined)||s.endsWith('T'))throw Error('Expected an ISO duration with days, hours, minutes or seconds (no calendar months).');
 const ms=(Number(m[2]||0)*DAY+Number(m[3]||0)*HOUR+Number(m[4]||0)*MINUTE+Math.round(Number(m[5]||0)*SECOND))*(m[1]?-1:1);
 if(!Number.isSafeInteger(ms))throw Error('Duration is outside the allowed range.');
 return ms;
}
function formattedDuration(ms){
 if(!Number.isSafeInteger(ms))throw Error('Duration is outside the allowed range.');
 const sign=ms<0?'-':'';
 let value=Math.abs(ms);
 const d=Math.floor(value/DAY);value%=DAY;
 const h=Math.floor(value/HOUR);value%=HOUR;
 const m=Math.floor(value/MINUTE);value%=MINUTE;
 const s=String(value/1000);
 return sign+'P'+(d?d+'D':'')+((h||m||value||!d)?'T'+(h?h+'H':'')+(m?m+'M':'')+((value||(!h&&!m))?s+'S':''):'');
}
function convert(a,factors){
 arity(a,3);
 if(!Object.hasOwn(factors,a[1])||!Object.hasOwn(factors,a[2]))throw Error('Allowed units: '+Object.keys(factors).join(', ')+'.');
 const value=decimal(a[0])*factors[a[1]]/factors[a[2]];
 if(!Number.isFinite(value))throw Error('Conversion is outside the allowed range.');
 return {value,unit:a[2]};
}
const tool=(id,summary,usage,run)=>Object.freeze({id,summary,usage,run});
const dim=(id,summary,factors)=>tool(id,summary,'VALUE FROM TO (units: '+Object.keys(factors).join(', ')+')',a=>convert(a,factors));
export const TIME_TOOLS=Object.freeze([
 tool('date-valid','Validate a strict Gregorian date','YYYY-MM-DD',a=>{
  arity(a,1);
  try{parseDate(a[0]);return {valid:true};}catch{return {valid:false};}
 }),
 tool('date-normalize','Normalize a date with an explicit field order','DATE dmy|mdy|ymd',a=>{
  arity(a,2);
  if(!['dmy','mdy','ymd'].includes(a[1]))throw Error('Use dmy, mdy or ymd.');
  const m=/^(\d{1,4})([.\/-])(\d{1,4})\2(\d{1,4})$/u.exec(a[0]);
  if(!m||m[0]!==a[0])throw Error('Expected a three-part date with a consistent separator.');
  const order=Object.fromEntries([...a[1]].map((k,i)=>[k,m[[1,3,4][i]]]));
  if(order.y.length!==4||order.m.length>2||order.d.length>2)throw Error('Expected a four-digit year and one- or two-digit day and month.');
  return asDate(date(Number(order.y),Number(order.m),Number(order.d)));
 }),
 tool('date-add-days','Add or subtract calendar days in UTC','YYYY-MM-DD DAYS',a=>{
  arity(a,2);return asDate(parseDate(a[0])+integer(a[1],-3652058,3652058)*DAY);
 }),
 tool('date-add-months','Shift by calendar months, clamping the last day','YYYY-MM-DD MONTHS',a=>{
  arity(a,2);return asDate(addMonths(parseDate(a[0]),integer(a[1],-119988,119988)));
 }),
 tool('date-diff','Count signed calendar days between two dates','START END',a=>{
  arity(a,2);return {days:(parseDate(a[1])-parseDate(a[0]))/DAY};
 }),
 tool('calendar-month','Build a Monday-first month grid','YEAR MONTH',a=>{
  arity(a,2);
  const y=integer(a[0],1,9999),m=integer(a[1],1,12),first=date(y,m,1),lead=mod(new Date(first).getUTCDay()+6,7);
  const days=Array(lead).fill(null).concat(Array.from({length:daysIn(y,m)},(_,i)=>i+1));
  while(days.length%7)days.push(null);
  const weeks=[];for(let i=0;i<days.length;i+=7)weeks.push(days.slice(i,i+7));
  return {year:y,month:m,weekdays:['Mon','Tue','Wed','Thu','Fri','Sat','Sun'],weeks};
 }),
 tool('calendar-year','Inspect leap year, weekdays and ISO week count','YEAR',a=>{
  arity(a,1);const y=integer(a[0],1,9999);
  return {year:y,leap:leap(y),days:leap(y)?366:365,firstWeekday:DAY_NAMES[new Date(date(y,1,1)).getUTCDay()],
   lastWeekday:DAY_NAMES[new Date(date(y,12,31)).getUTCDay()],isoWeeks:isoWeek(date(y,12,28)).week};
 }),
 tool('iso-week','Get ISO week-year, number and weekday','YYYY-MM-DD',a=>{arity(a,1);return isoWeek(parseDate(a[0]));}),
 tool('iso-week-date','Resolve an ISO week date to a Gregorian date','WEEK_YEAR WEEK WEEKDAY',a=>{
  arity(a,3);return asDate(fromWeek(integer(a[0],1,9999),integer(a[1],1,53),integer(a[2],1,7)));
 }),
 tool('calendar-quarter','Find the quarter and its inclusive boundaries','YYYY-MM-DD',a=>{
  arity(a,1);const [year,month]=parts(parseDate(a[0])),quarter=Math.ceil(month/3),m=quarter*3;
  return {year,quarter,start:asDate(date(year,m-2,1)),end:asDate(date(year,m,daysIn(year,m)))};
 }),
 tool('nth-weekday','Find an ordinal weekday in a month; negative counts from the end','YEAR MONTH MON..SUN ORDINAL',a=>{
  arity(a,4);
  const y=integer(a[0],1,9999),m=integer(a[1],1,12),weekday=DAY_NAMES.findIndex(x=>x.toLowerCase()===a[2].toLowerCase()),n=integer(a[3],-5,5);
  if(weekday<0||!n)throw Error('Expected a weekday and a nonzero ordinal (−5 to 5).');
  const end=daysIn(y,m);
  const d=n>0?1+mod(weekday-new Date(date(y,m,1)).getUTCDay(),7)+(n-1)*7:
   end-mod(new Date(date(y,m,end)).getUTCDay()-weekday,7)+(n+1)*7;
  return asDate(date(y,m,d));
 }),
 tool('business-days','Count Monday–Friday dates inclusively; no holidays','START END',a=>{
  arity(a,2);let [s,e]=rangeDates(...a);
  const days=1+(e-s)/DAY,weeks=Math.floor(days/7);
  let count=weeks*5;
  s+=weeks*7*DAY;for(;s<=e;s+=DAY)if(weekdays(s))count++;
  return {days:count};
 }),
 tool('business-add','Move by weekdays, excluding the starting date','YYYY-MM-DD DAYS',a=>{
  arity(a,2);let t=parseDate(a[0]),n=integer(a[1],-10000,10000),step=Math.sign(n);
  while(n){t+=step*DAY;if(weekdays(t))n-=step;}
  return asDate(t);
 }),
 tool('date-range','List an inclusive bounded date range with optional stride','START END [STEP_DAYS]',a=>{
  arity(a,2,3);const [s,e]=rangeDates(a[0],a[1]),step=a[2]===undefined?1:integer(a[2],1,366),count=1+Math.floor((e-s)/(step*DAY));
  if(count>400)throw Error('Date range would produce more than 400 entries.');
  return Array.from({length:count},(_,i)=>asDate(s+i*step*DAY));
 }),
 tool('date-overlap','Intersect two inclusive date ranges','START1 END1 START2 END2',a=>{
  arity(a,4);
  const [a0,a1]=rangeDates(a[0],a[1]),[b0,b1]=rangeDates(a[2],a[3]),s=Math.max(a0,b0),e=Math.min(a1,b1);
  return s>e?{days:0,start:null,end:null}:{days:1+(e-s)/DAY,start:asDate(s),end:asDate(e)};
 }),
 tool('date-age','Measure whole calendar years, months, and days between dates','START END',a=>{
  arity(a,2);const [s,e]=rangeDates(...a),[sy,sm]=parts(s),[ey,em]=parts(e);
  let months=(ey-sy)*12+em-sm,anchor=addMonths(s,months);
  if(anchor>e)anchor=addMonths(s,--months);
  return {years:Math.floor(months/12),months:months%12,days:(e-anchor)/DAY};
 }),
 tool('timezone-local','Display an explicit instant in an IANA timezone','ISO_INSTANT ZONE',a=>{
  arity(a,2);const t=parseInstant(a[0]),f=zoneFormat(a[1]);
  return {utc:toIso(t),zone:f.resolvedOptions().timeZone,...zoneParts(f,t)};
 }),
 tool('timezone-transitions','Find UTC offset changes in a bounded timezone interval','ZONE START_DATE END_DATE',a=>{
  arity(a,3);const f=zoneFormat(a[0]),[start,end]=rangeDates(a[1],a[2]);
  if(end-start>370*DAY)throw Error('Timezone scan is limited to 370 days.');
  const offsets=[],offset=t=>zoneParts(f,t).offset;
  let previous=start,old=offset(start);
  for(let t=Math.min(start+6*HOUR,end);t>previous;t=Math.min(t+6*HOUR,end)){
   const current=offset(t);
   if(current!==old){
    let lo=previous/SECOND,hi=t/SECOND;
    while(hi-lo>1){const mid=Math.floor((lo+hi)/2);if(offset(mid*SECOND)===old)lo=mid;else hi=mid;}
    offsets.push({utc:toIso(hi*SECOND),from:old,to:current});
   }
   previous=t;old=current;
  }
  return {zone:f.resolvedOptions().timeZone,initialOffset:offset(start),transitions:offsets};
 }),
 tool('unix-time','Convert between epoch values and ISO instants','EPOCH_OR_ISO [s|ms]',a=>{
  arity(a,1,2);const unit=a[1]??'s';
  if(!['s','ms'].includes(unit))throw Error('Use s for seconds or ms for milliseconds.');
  const factor=unit==='s'?SECOND:1;
  if(a[0].includes('T'))return {value:parseInstant(a[0])/factor,unit};
  const ms=decimal(a[0])*factor;
  if(Math.abs(Math.round(ms)-ms)>1e-7)throw Error('Only whole milliseconds are supported.');
  return toIso(Math.round(ms));
 }),
 tool('duration-parts','Break an ISO duration into signed elapsed units','P2DT3H4M5S',a=>{
  arity(a,1);const ms=duration(a[0]),v=Math.abs(ms);
  return {sign:Math.sign(ms),days:Math.floor(v/DAY),hours:Math.floor(v%DAY/HOUR),minutes:Math.floor(v%HOUR/MINUTE),
   seconds:(v%MINUTE)/SECOND,totalMilliseconds:ms};
 }),
 tool('duration-scale','Multiply an ISO duration and round to milliseconds','ISO_DURATION MULTIPLIER',a=>{
  arity(a,2);return formattedDuration(Math.round(duration(a[0])*decimal(a[1])));
 }),
 tool('elapsed-window','Calculate exact elapsed time between ISO instants','START_INSTANT END_INSTANT',a=>{
  arity(a,2);const delta=parseInstant(a[1])-parseInstant(a[0]);return {milliseconds:delta,duration:formattedDuration(delta)};
 }),
 tool('schedule-occurrences','Generate a bounded fixed-interval UTC schedule','START_INSTANT ISO_DURATION COUNT',a=>{
  arity(a,3);const t=parseInstant(a[0]),ms=duration(a[1]),n=integer(a[2],1,400);
  if(ms<=0)throw Error('Schedule duration must be positive.');
  return Array.from({length:n},(_,i)=>toIso(t+ms*i));
 }),
 dim('bytes-convert','Convert decimal and binary storage sizes',{B:1,kB:1000,MB:1e6,GB:1e9,TB:1e12,KiB:1024,MiB:1024**2,GiB:1024**3,TiB:1024**4}),
 dim('data-rate','Convert bit and byte transfer rates',{bps:1,Kbps:1000,Mbps:1e6,Gbps:1e9,'B/s':8,'kB/s':8000,'MB/s':8e6,'GB/s':8e9,'KiB/s':8192,'MiB/s':8*1024**2}),
 tool('temperature','Convert Celsius, Fahrenheit or Kelvin','VALUE C|F|K C|F|K',a=>{
  arity(a,3);const [,from,to]=a;
  if(!['C','F','K'].includes(from)||!['C','F','K'].includes(to))throw Error('Use C, F or K.');
  const value=decimal(a[0]),c=from==='C'?value:from==='F'?(value-32)*5/9:value-273.15;
  return {value:from===to?value:to==='C'?c:to==='F'?c*9/5+32:c+273.15,unit:to};
 }),
 dim('length-convert','Convert metric and customary lengths',{mm:1e-3,cm:1e-2,m:1,km:1e3,in:0.0254,ft:0.3048,yd:0.9144,mi:1609.344}),
 dim('volume-convert','Convert volumes, including US and Imperial gallons',{mL:1e-3,L:1,m3:1000,'fl-oz-us':0.0295735295625,'gal-us':3.785411784,'gal-imperial':4.54609}),
 dim('mass-convert','Convert metric and customary mass units',{mg:1e-6,g:1e-3,kg:1,t:1e3,oz:0.028349523125,lb:0.45359237}),
 dim('area-convert','Convert metric and customary area units',{mm2:1e-6,cm2:1e-4,m2:1,ha:1e4,km2:1e6,in2:0.00064516,ft2:0.09290304,acre:4046.8564224}),
 dim('pressure-convert','Convert pascals, bar, atmosphere and psi',{Pa:1,kPa:1000,MPa:1e6,bar:1e5,mbar:100,atm:101325,psi:6894.757293168}),
 dim('angle-convert','Convert degrees, radians, turns and gradians',{rad:1,deg:Math.PI/180,turn:2*Math.PI,grad:Math.PI/200}),
 dim('energy-convert','Convert joules, watt-hours, calories and BTU',{J:1,kJ:1000,Wh:3600,kWh:3.6e6,cal:4.184,kcal:4184,'BTU-IT':1055.05585262}),
 dim('speed-convert','Convert speed across metric, US and nautical units',{'m/s':1,'km/h':1/3.6,mph:0.44704,knot:1852/3600,'ft/s':0.3048}),
]);
