const MAX=4096;
function number(s){
 if(typeof s!=='string'||s.length>128||!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i.test(s))throw Error('Use finite decimal numbers.');
 const v=Number(s);
 if(!Number.isFinite(v)||Math.abs(v)>1e100)throw Error('Numbers must be finite and at most 1e100 in magnitude.');
 return v;
}
function series(args,input=null,{min=1,max=MAX}={}){
 const fields=input===null?args:input.trim().split(/[\s,]+/u).filter(Boolean);
 if(fields.length<min||fields.length>max)throw Error('Expected '+min+(min===max?'':'–'+max)+' numeric value(s).');
 return fields.map(number);
}
function exact(args,n){return series(args,null,{min:n,max:n});}
function pairs(args){
 const v=series(args,null,{min:2});
 if(v.length%2)throw Error('Supply complete pairs of numeric values.');
 const x=[],y=[];for(let i=0;i<v.length;i+=2){x.push(v[i]);y.push(v[i+1]);}
 return [x,y];
}
function sum(v){
 let s=0,c=0;for(const x of v){const t=s+x;c+=Math.abs(s)>=Math.abs(x)?(s-t)+x:(x-t)+s;s=t;}return s+c;
}
const mean=v=>sum(v)/v.length;
const sorted=v=>[...v].sort((a,b)=>a-b);
const pct=(v,p)=>{const a=sorted(v),i=(a.length-1)*p/100,j=Math.floor(i);return a[j]+((a[j+1]??a[j])-a[j])*(i-j);};
function span(v){let min=v[0],max=min;for(const x of v){min=Math.min(min,x);max=Math.max(max,x);}return [min,max];}
const delta=v=>v.slice(1).map((value,i)=>value-v[i]);
const deviations=v=>{const m=mean(v);return v.map(x=>x-m);};
const squares=v=>sum(v.map(x=>x*x));
const population=v=>squares(deviations(v))/v.length;
function required(b,msg){if(!b)throw Error(msg);}
function unit(n,max,label){required(Number.isInteger(n)&&n>=1&&n<=max,label+' must be an integer from 1 to '+max+'.');return n;}
function nonArgs(args,input){if(input!==null&&args.length)throw Error('Use either values or piped input, not both.');}
const simple=(id,summary,fn,min=1)=>({id,summary,usage:'[VALUES …] or stdin',run:(args,{input=null}={})=>{nonArgs(args,input);return fn(series(args,input,{min}));}});
const tool=(id,summary,usage,run)=>({id,summary,usage,run});
const withParam=(id,summary,usage,fn)=>tool(id,summary,usage,(args,{input=null}={})=>{
 if(input!==null&&args.length!==1)throw Error('Provide exactly one parameter with stdin.');
 return fn(number(args[0]),series(args.slice(1),input));
});
export const CALC_TOOLS=Object.freeze([
 simple('sum','Total a series using compensated arithmetic',sum),
 simple('mean','Calculate the arithmetic average',mean),
 simple('median','Find the midpoint of the ordered observations',v=>pct(v,50)),
 simple('range','Report the observed endpoints and width',v=>{const [min,max]=span(v);return {min,max,width:max-min};}),
 simple('mode','Find all values tied for most frequent',v=>{
  const count=new Map();for(const n of v)count.set(n,(count.get(n)??0)+1);
  const hits=Math.max(...count.values());return {values:sorted([...count].filter(([,n])=>n===hits).map(([x])=>x)),count:hits};
 }),
 withParam('percentile','Estimate a percentile with linear interpolation','PERCENT VALUES…',(p,v)=>{
  required(p>=0&&p<=100,'Percentile must be 0–100.');return pct(v,p);
 }),
 simple('variance','Calculate population variance',population),
 simple('iqr','Report the middle half and interquartile spread',v=>{const q1=pct(v,25),q3=pct(v,75);return {q1,q3,iqr:q3-q1};}),
 withParam('histogram','Count observations into evenly spaced bins','BINS VALUES…',(bins,v)=>{
  unit(bins,100,'Bins');const [min,max]=span(v);
  if(min===max)return [{from:min,to:max,count:v.length}];
  const w=(max-min)/bins,rows=Array.from({length:bins},(_,i)=>({from:min+i*w,to:i===bins-1?max:min+(i+1)*w,count:0}));
  for(const n of v)rows[Math.max(0,Math.min(bins-1,Math.floor((n-min)/w)))].count++;
  return rows;
 }),
 simple('normalize','Scale observations to the 0–1 range',v=>{const [a,b]=span(v);return v.map(n=>b===a?0:(n-a)/(b-a));}),
 simple('z-scores','Express observations in standard deviations',v=>{const d=deviations(v),std=Math.sqrt(squares(d)/d.length);return d.map(n=>std===0?0:n/std);}),
 simple('geomean','Average positive multiplicative factors',v=>{required(v.every(x=>x>0),'All factors must be positive.');return Math.exp(mean(v.map(Math.log)));}),
 simple('rms','Calculate the root-mean-square magnitude',v=>Math.sqrt(squares(v)/v.length)),
 tool('weighted-mean','Average values with nonnegative weights','VALUE WEIGHT [VALUE WEIGHT …]',args=>{
  const [values,weights]=pairs(args),total=sum(weights);required(weights.every(x=>x>=0)&&total>0,'Weights must be nonnegative and total more than zero.');
  return sum(values.map((x,i)=>x*(weights[i]/total)));
 }),
 withParam('moving-average','Smooth a series with a trailing window','WINDOW VALUES…',(window,v)=>{
  unit(window,v.length,'Window');let total=sum(v.slice(0,window));const out=[total/window];
  for(let i=window;i<v.length;i++){total+=v[i]-v[i-window];out.push(total/window);}return out;
 }),
 simple('running-total','Calculate cumulative totals in original order',v=>{let total=0;return v.map(x=>total+=x);}),
 simple('deltas','Calculate consecutive differences',delta,2),
 simple('drawdown','Measure the largest absolute drop from an earlier peak',v=>{
  let peak=v[0],peakIndex=0,from=0,to=0,drop=0;
  for(let i=1;i<v.length;i++){if(v[i]>peak){peak=v[i];peakIndex=i;}if(peak-v[i]>drop){drop=peak-v[i];from=peakIndex;to=i;}}
  return {drop,fromIndex:from,toIndex:to};
 }),
 simple('outliers','Find observations outside Tukey’s 1.5×IQR fences',v=>{
  const q1=pct(v,25),q3=pct(v,75),width=1.5*(q3-q1),lower=q1-width,upper=q3+width;
  return {lower,upper,points:v.flatMap((value,index)=>value<lower||value>upper?[{index,value}]:[])};
 },4),
 simple('rank','Rank observations with averaged ties',v=>{
  const ordered=v.map((value,index)=>({value,index})).sort((a,b)=>a.value-b.value),ranks=[];
  for(let i=0;i<ordered.length;){let j=i+1;while(j<ordered.length&&ordered[i].value===ordered[j].value)j++;
   for(let k=i;k<j;k++)ranks[ordered[k].index]=(i+1+j)/2;i=j;
  }return ranks;
 }),
 simple('monotonic','Classify the direction of a series',v=>{
  const d=delta(v);return d.every(x=>x>0)?'increasing':d.every(x=>x<0)?'decreasing':d.every(x=>x===0)?'constant':d.every(x=>x>=0)?'nondecreasing':d.every(x=>x<=0)?'nonincreasing':'mixed';
 },2),
 tool('trend','Fit a straight line to paired observations','X Y [X Y …]',args=>{
  const [x,y]=pairs(args),dx=deviations(x),dy=deviations(y),xx=squares(dx);
  required(x.length>=2&&xx>0,'At least two different X values are required.');
  const slope=sum(dx.map((v,i)=>v*dy[i]))/xx;
  return {slope,intercept:mean(y)-slope*mean(x)};
 }),
 tool('correlation','Calculate Pearson correlation of paired series','X Y [X Y …]',args=>{
  const [x,y]=pairs(args),dx=deviations(x),dy=deviations(y),den=Math.sqrt(squares(dx))*Math.sqrt(squares(dy));
  required(x.length>=2&&den>0,'Both series must vary.');return Math.max(-1,Math.min(1,sum(dx.map((v,i)=>v*dy[i]))/den));
 }),
 tool('error-metrics','Compare expected and measured values with MAE and RMSE','EXPECTED ACTUAL [EXPECTED ACTUAL …]',args=>{
  const [expected,actual]=pairs(args),e=actual.map((x,i)=>x-expected[i]);
  return {mae:mean(e.map(Math.abs)),rmse:Math.sqrt(squares(e)/e.length),bias:mean(e)};
 }),
 tool('confusion','Count binary decisions and report precision and recall','EXPECTED ACTUAL [EXPECTED ACTUAL …]',args=>{
  const [x,y]=pairs(args);required([...x,...y].every(v=>v===0||v===1),'Decisions must be 0 or 1.');
  const r={truePositive:0,trueNegative:0,falsePositive:0,falseNegative:0};
  for(let i=0;i<x.length;i++)r[y[i]?(x[i]?'truePositive':'falsePositive'):(x[i]?'falseNegative':'trueNegative')]++;
  return {...r,accuracy:(r.truePositive+r.trueNegative)/x.length,precision:r.truePositive/(r.truePositive+r.falsePositive)||0,recall:r.truePositive/(r.truePositive+r.falseNegative)||0};
 }),
 tool('percent-change','Compute signed change relative to a nonzero baseline','BEFORE AFTER',args=>{
  const [before,after]=exact(args,2);required(before!==0,'Baseline must be nonzero.');return 100*(after-before)/Math.abs(before);
 }),
 tool('map-range','Map a value between two numeric domains','VALUE SOURCE_MIN SOURCE_MAX TARGET_MIN TARGET_MAX',args=>{
  const [x,a,b,c,d]=exact(args,5);required(a!==b,'Source endpoints must differ.');return c+((x-a)/(b-a))*(d-c);
 }),
 tool('linear-fill','Fill interior gaps marked with ? by interpolation','VALUES WITH ? MARKERS',args=>{
  required(args.length>=2&&args.length<=MAX,'Supply 2–4096 values or ? marks.');
  const v=args.map(x=>x==='?'?null:number(x));
  required(v[0]!==null&&v.at(-1)!==null,'First and last values must be known.');
  for(let i=1,from=0;i<v.length;i++)if(v[i]!==null){
   for(let j=from+1;j<i;j++)v[j]=v[from]+(v[i]-v[from])*(j-from)/(i-from);
   from=i;
  }return v;
 }),
 tool('sequence','Generate a bounded arithmetic sequence','START STEP COUNT',args=>{
  const [start,step,count]=exact(args,3);unit(count,MAX,'Count');return Array.from({length:count},(_,i)=>start+step*i);
 }),
 tool('buckets','Count data below, inside, and above a threshold interval','LOW HIGH VALUE…',args=>{
  const [lo,hi]=exact(args.slice(0,2),2);required(lo<=hi,'Low must not exceed high.');
  const v=series(args.slice(2)),r={below:0,inside:0,above:0};for(const x of v)r[x<lo?'below':x>hi?'above':'inside']++;return r;
 }),
 tool('sampling-error','Estimate a proportion and its Wilson 95% interval','SUCCESSES TRIALS',args=>{
  const [x,n]=exact(args,2);required(Number.isSafeInteger(x)&&Number.isSafeInteger(n)&&n>0&&x>=0&&x<=n,'Use whole counts with 0 ≤ successes ≤ trials.');
  const z=1.959963984540054,p=x/n,base=1+z*z/n,center=(p+z*z/(2*n))/base,half=(z/base)*Math.sqrt((p*(1-p)+z*z/(4*n))/n);
  return {proportion:p,lower:Math.max(0,center-half),upper:Math.min(1,center+half)};
 }),
 tool('retry-capacity','Compute total attempts and remaining budget from a retry policy','REQUESTS MAX_RETRIES ATTEMPT_BUDGET',args=>{
  const [requests,retries,budget]=exact(args,3);required([requests,retries,budget].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=1e6),'Use whole counts from 0 to 1,000,000.');
  const worst=requests*(retries+1);return {firstAttempts:requests,worstCaseAttempts:worst,remainingBudget:budget-worst,withinBudget:worst<=budget};
 }),
]);
