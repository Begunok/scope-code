const MAX_BYTES=128*1024, MAX_LINES=12000, MAX_LIST=150, MAX_DIFF_CELLS=1_000_000;
const br=/\r\n|\n|\r/;
const words=text=>text.match(/[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu)??[];
const list=text=>{
 const parts=text.split(br);
 if(parts.length>MAX_LINES)throw new Error('Text has too many lines (max 12,000).');
 if(parts.at(-1)===''&&parts.length>1)parts.pop();
 return text===''?[]:parts;
};
const linesText=(source,items)=>items.join('\n')+(items.length&&/(?:\r\n|\n|\r)$/.test(source)?'\n':'');
const instruction=(message)=>{throw new Error(message);};
function integer(value,fallback,min,max){
 if(value===undefined&&fallback!==undefined)return fallback;
 if(!/^\d+$/.test(value??''))instruction('Expected a positive whole number.');
 const n=Number(value);
 if(n<min||n>max)instruction('Number must be between '+min+' and '+max+'.');
 return n;
}
function wordArguments(args,count){
 if(args.length!==count||args.some(a=>a.length===0))instruction('Supply '+count+' nonempty literal argument(s).');
 return args;
}
const codepoints=text=>Array.from(text).length;
const ordered=(a,b)=>a<b?-1:a>b?1:0;
const leading=line=>line.match(/^[ \t]*/)[0];
function stripHorizontalEnd(line){
 let end=line.length;
 while(end&&(line[end-1]===' '||line[end-1]==='\t'))end--;
 return line.slice(0,end);
}
const cpHex=cp=>'U+'+cp.toString(16).toUpperCase().padStart(4,'0');
function bounded(text){
 if(typeof text!=='string')instruction('Provide text via standard input or the explicit inline text field.');
 if(Buffer.byteLength(text,'utf8')>MAX_BYTES)instruction('Text is limited to 128 KiB of UTF-8 data.');
 return text;
}
function compactOutput(value){
 if(typeof value==='string')return bounded(value);
 if(Buffer.byteLength(JSON.stringify(value),'utf8')>MAX_BYTES)instruction('Result exceeds 128 KiB; supply less text.');
 return value;
}
function define(id,summary,usage,limits,fn){
 return Object.freeze({id,summary,usage,run(args,{input=null}={}){
  if(!Array.isArray(args)||args.some(x=>typeof x!=='string'))instruction('Arguments must be literal strings.');
  if(args.length<limits[0]||args.length>limits[1])instruction('Usage: text '+id+(usage?' '+usage:''));
  if(args.some(x=>Buffer.byteLength(x,'utf8')>MAX_BYTES))instruction('Argument exceeds 128 KiB.');
  return compactOutput(fn(bounded(input),args));
 }});
}
const zero=[0,0], optional=[0,1], one=[1,1], two=[2,2];
const indentWidth=(prefix,stop)=>{let n=0;for(const c of prefix)n+=c==='\t'?stop-(n%stop):1;return n;};
const splitName=s=>s.replace(/([\p{Ll}\p{N}])(\p{Lu})/gu,'$1 $2').replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu,'$1 $2').match(/[\p{L}\p{N}]+/gu)??[];
function replacement(text,from,to){
 const at=text.indexOf(from);
 if(at===-1)return text;
 // Check expansion before allocating a potentially much larger string.
 let count=0,i=at;
 while(i!==-1){
  count++;i=text.indexOf(from,i+from.length);
 }
 const n=Buffer.byteLength(text)+count*(Buffer.byteLength(to)-Buffer.byteLength(from));
 if(n>MAX_BYTES)instruction('Replacement exceeds 128 KiB.');
 return text.split(from).join(to);
}
function diff(a,b){
 const left=list(a),right=list(b),n=left.length,m=right.length;
 if((n+1)*(m+1)>MAX_DIFF_CELLS)instruction('Comparison is too large; provide shorter excerpts.');
 let prev=new Uint16Array(m+1), curr=new Uint16Array(m+1);
 for(let i=1;i<=n;i++){
  for(let j=1;j<=m;j++)curr[j]=left[i-1]===right[j-1]?prev[j-1]+1:Math.max(curr[j-1],prev[j]);
  const swap=prev;prev=curr;curr=swap;
 }
 const unchanged=prev[m];return {left:n,right:m,unchanged,removed:n-unchanged,added:m-unchanged};
}
function suppressPrefixes(lines,prefix){
 return lines.filter(line=>!line.trimStart().startsWith(prefix));
}
export const TEXT_TOOLS=Object.freeze([
 define('stats','Count lines, words, Unicode code points and UTF-8 bytes','',zero,(t)=>({
  lines:list(t).length, words:words(t).length, codePoints:codepoints(t), utf8Bytes:Buffer.byteLength(t), blank:list(t).filter(x=>!x.trim()).length,
 })),
 define('eol','Inspect line endings and the final newline','',zero,t=>{
  const result={lf:0,crlf:0,cr:0,final:/(?:\r\n|\n|\r)$/.test(t)};
  for(const [e] of t.matchAll(/\r\n|\n|\r/g))result[e==='\r\n'?'crlf':e==='\r'?'cr':'lf']++;
  return {...result,mixed:[result.lf,result.crlf,result.cr].filter(Boolean).length>1};
 }),
 define('line-endings','Normalize all newline sequences to one format','[lf|crlf|cr]',optional,(t,[mode='lf'])=>{
  const by={lf:'\n',crlf:'\r\n',cr:'\r'};
  if(!Object.hasOwn(by,mode))instruction('Choose lf, crlf, or cr.');
  return t.replace(/\r\n|\n|\r/g,by[mode]);
 }),
 define('indentation','Report leading indentation widths and mixed indentation','[tab width]',optional,(t,[tab])=>{
  const stop=integer(tab,4,1,16),counts=new Map();
  let tabs=0,spaces=0,mixed=0,unindented=0;
  for(const line of list(t)){
   if(!line.trim())continue;
   const prefix=leading(line);
   if(!prefix){unindented++;continue;}
   if(prefix.includes('\t')&&prefix.includes(' '))mixed++;
   else if(prefix.includes('\t'))tabs++;
   else spaces++;
   const width=indentWidth(prefix,stop);
   counts.set(width,(counts.get(width)??0)+1);
  }
  return {tabs,spaces,mixed,unindented,widths:[...counts].sort((a,b)=>a[0]-b[0]).slice(0,MAX_LIST)};
 }),
 define('trim-trailing','Remove trailing spaces and tabs without changing line endings','',zero,t=>t.split(/(\r\n|\n|\r)/).map((part,i)=>i%2===0?stripHorizontalEnd(part):part).join('')),
 define('dedent','Remove the common exact space/tab prefix from all nonblank lines','',zero,t=>{
  const src=t.split(/(\r\n|\n|\r)/),prefixes=src.filter((x,i)=>i%2===0&&x.trim()).map(leading);
  if(!prefixes.length)return t;
  let p=prefixes[0];
  for(const x of prefixes){let j=0;while(j<p.length&&j<x.length&&p[j]===x[j])j++;p=p.slice(0,j);if(!p)break;}
  return p?src.map((x,i)=>i%2===0&&x.startsWith(p)?x.slice(p.length):x).join(''):t;
 }),
 define('indent','Add a fixed amount of space before each nonblank line','[spaces]',optional,(t,[width])=>{
  const pad=' '.repeat(integer(width,2,1,64));
  return t.split(/(\r\n|\n|\r)/).map((x,i)=>i%2===0&&x.trim()?pad+x:x).join('');
 }),
 define('expand-tabs','Expand tabs to aligned spaces using tab stops','[tab width]',optional,(t,[width])=>{
  const stop=integer(width,4,1,16),out=[];
  let col=0;
  for(const c of t){
   if(c==='\t'){const n=stop-(col%stop);out.push(' '.repeat(n));col+=n;}
   else{out.push(c);col=c==='\r'||c==='\n'?0:col+1;}
  }
  return out.join('');
 }),
 define('word-frequency','Rank case-insensitive Unicode words by occurrence','[limit]',optional,(t,[limit])=>{
  const max=integer(limit,20,1,MAX_LIST),counts=new Map();
  for(const x of words(t)){const key=x.toLowerCase();counts.set(key,(counts.get(key)??0)+1);}
  return [...counts].sort((a,b)=>b[1]-a[1]||ordered(a[0],b[0])).slice(0,max).map(([word,count])=>({word,count}));
 }),
 define('unique-lines','Keep the first occurrence of each exact line, preserving order','',zero,t=>linesText(t,[...new Set(list(t))])),
 define('duplicate-lines','List duplicate lines with count and first occurrence','[limit]',optional,(t,[limit])=>{
  const max=integer(limit,20,1,MAX_LIST),counts=new Map();
  list(t).forEach((line,i)=>{const entry=counts.get(line);if(entry)entry.count++;else counts.set(line,{line,count:1,first:i+1});});
  return [...counts.values()].filter(x=>x.count>1).sort((a,b)=>b.count-a.count||a.first-b.first).slice(0,max);
 }),
 define('sort-lines','Sort lines deterministically by code-unit order','',zero,t=>linesText(t,list(t).sort(ordered))),
 define('number-lines','Prefix lines with their original one-based line numbers','[start]',optional,(t,[start])=>{
  const src=list(t),first=integer(start,1,1,1000000000),digits=String(first+src.length-1).length;
  return linesText(t,src.map((line,i)=>String(first+i).padStart(digits)+' | '+line));
 }),
 define('line-range','Keep only an inclusive line range','START [END]',[1,2],(t,[start,end])=>{
  const a=integer(start,undefined,1,MAX_LINES),b=integer(end,a,a,MAX_LINES);
  return linesText(t,list(t).slice(a-1,b));
 }),
 define('drop-prefix-lines','Remove lines whose trimmed starts match a literal prefix','PREFIX',one,(t,args)=>linesText(t,suppressPrefixes(list(t),wordArguments(args,1)[0]))),
 define('filter-lines','Keep only lines containing a case-sensitive literal substring','LITERAL',one,(t,args)=>{
  const [needle]=wordArguments(args,1);return linesText(t,list(t).filter(x=>x.includes(needle)));
 }),
 define('replace','Replace every nonoverlapping exact literal, with no regex interpretation','FROM TO',two,(t,[from,to])=>{
  if(!from.length)instruction('The search literal must not be empty.');
  return replacement(t,from,to);
 }),
 define('between','Extract text between the first literal opening and following closing marker','OPEN CLOSE',two,(t,args)=>{
  const [open,close]=wordArguments(args,2),start=t.indexOf(open),end=start<0?-1:t.indexOf(close,start+open.length);
  if(start<0||end<0)instruction('Opening marker or following closing marker was not found.');
  return t.slice(start+open.length,end);
 }),
 define('wrap','Wrap prose at Unicode code-point widths, preserving paragraph breaks','[width]',optional,(t,[width])=>{
  const cap=integer(width,72,8,240),out=[];
  for(const para of list(t)){
   if(!para.trim()){out.push('');continue;}
   let acc='',size=0;
   for(const word of para.trim().split(/\s+/u)){
    const chars=[...word],n=chars.length;
    if(size&&size+1+n>cap){out.push(acc);acc='';size=0;}
    if(n>cap){
     for(let i=0;i<n;i+=cap){
      const part=chars.slice(i,i+cap).join('');if(i+cap<n)out.push(part);else {acc=part;size=n-i;}
     }
    }else if(!size){acc=word;size=n;}
    else{acc+=' '+word;size+=1+n;}
   }
   if(acc)out.push(acc);
  }
  return linesText(t,out);
 }),
 define('overlong','Find lines longer than a given Unicode code-point count','[width]',optional,(t,[width])=>{
  const max=integer(width,100,1,10000),matches=list(t).map((line,i)=>({line:i+1,length:codepoints(line)})).filter(x=>x.length>max);
  return {threshold:max,total:matches.length,shown:matches.slice(0,MAX_LIST)};
 }),
 define('unicode','Count non-ASCII Unicode code points without echoing control characters','[limit]',optional,(t,[limit])=>{
  const cap=integer(limit,30,1,MAX_LIST),found=new Map();
  for(const c of t){const cp=c.codePointAt(0);if(cp<128)continue;found.set(cp,(found.get(cp)??0)+1);}
  return [...found].sort((a,b)=>b[1]-a[1]||a[0]-b[0]).slice(0,cap).map(([cp,count])=>({codePoint:cpHex(cp),count}));
 }),
 define('controls','Locate nonprinting controls other than tabs and line separators','',zero,t=>{
  let row=1,col=1,total=0,sawCR=false;const shown=[];
  for(const c of t){
   if(c==='\r'){row++;col=1;sawCR=true;continue;}
   if(c==='\n'){if(!sawCR)row++;col=1;sawCR=false;continue;}
   sawCR=false;
   if(c!=='\t'&&/[\p{Cc}\p{Cf}]/u.test(c)){total++;if(shown.length<MAX_LIST)shown.push({line:row,column:col,codePoint:cpHex(c.codePointAt(0))});}
   col++;
  }
  return {total,shown};
 }),
 define('normalize','Normalize Unicode combining sequences with an explicit normalization form','[NFC|NFD|NFKC|NFKD]',optional,(t,[form='NFC'])=>{
  if(!['NFC','NFD','NFKC','NFKD'].includes(form))instruction('Choose NFC, NFD, NFKC, or NFKD.');
  return t.normalize(form);
 }),
 define('identifier','Convert names or titles to a programming identifier style, one per line','[camel|pascal|snake|kebab|constant]',optional,(t,[style='camel'])=>{
  const styles=['camel','pascal','snake','kebab','constant'];
  if(!styles.includes(style))instruction('Choose '+styles.join(', ')+'.');
  const upperFirst=x=>{const [letter,...rest]=x;return letter.toUpperCase()+rest.join('');};
  return linesText(t,list(t).map(line=>{
   const tokens=splitName(line).map(x=>x.toLowerCase());if(!tokens.length)return '';
   if(style==='snake'||style==='constant')return style==='snake'?tokens.join('_'):tokens.join('_').toUpperCase();
   if(style==='kebab')return tokens.join('-');
   if(style==='pascal')return tokens.map(upperFirst).join('');
   return tokens[0]+tokens.slice(1).map(upperFirst).join('');
  }));
 }),
 define('ascii-punctuation','Replace common curly quotes, dashes, ellipses and nonbreaking spaces with ASCII','',zero,t=>{
  const map={'“':'"','”':'"','‘':"'",'’':"'",'—':'--','–':'-','…':'...','\u00a0':' '};
  return t.replace(/[“”‘’—–…\u00a0]/gu,x=>map[x]);
 }),
 define('diff-summary','Count inserted, removed and unchanged lines against a second literal text','OTHER',one,(t,[other])=>diff(t,bounded(other))),
 define('word-overlap','Compare distinct terms with a second literal text using Jaccard overlap','OTHER',one,(t,[other])=>{
  const set=s=>new Set(words(s).map(x=>x.toLowerCase())),a=set(t),b=set(bounded(other));let shared=0;
  for(const x of a)if(b.has(x))shared++;
  const union=a.size+b.size-shared;
  return {left:a.size,right:b.size,shared,union,similarity:union?Number((shared/union).toFixed(6)):1};
 }),
 define('common-prefix','Find the exact leading text shared with a second literal text','OTHER',one,(t,[other])=>{
  const a=[...t],b=[...bounded(other)],n=Math.min(a.length,b.length);let k=0;
  while(k<n&&a[k]===b[k])k++;return a.slice(0,k).join('');
 }),
 define('paragraphs','Summarize nonblank paragraphs by starting line and word count','',zero,t=>{
  const source=list(t),found=[];let start=0,count=0,span=0,total=0;
  const flush=()=>{if(span){total++;if(found.length<MAX_LIST)found.push({startLine:start,lineCount:span,words:count});span=0;count=0;}};
  for(let i=0;i<source.length;i++){
   const line=source[i];if(!line.trim()){flush();continue;}
   if(!span)start=i+1;span++;count+=words(line).length;
  }
  flush();return {total,shown:found};
 }),
 define('blank-runs','Locate runs of consecutive blank lines','[minimum]',optional,(t,[minimum])=>{
  const cutoff=integer(minimum,2,1,MAX_LINES),source=list(t),shown=[];let total=0,start=-1;
  for(let i=0;i<=source.length;i++){
   if(i<source.length&&!source[i].trim()){if(start<0)start=i;continue;}
   if(start>=0&&i-start>=cutoff){total++;if(shown.length<MAX_LIST)shown.push({from:start+1,to:i,length:i-start});}
   start=-1;
  }
  return {total,shown};
 }),
 define('compress-blank','Collapse consecutive blank lines to a specified maximum','[maximum]',optional,(t,[maximum])=>{
  const max=integer(maximum,1,0,20);let blank=0;return linesText(t,list(t).filter(line=>line.trim()?(blank=0,true):++blank<=max));
 }),
 define('join-lines','Join nonblank trimmed lines with a literal separator','[separator]',optional,(t,[separator=' '])=>{
  const src=list(t).map(x=>x.trim()).filter(Boolean),bytes=src.reduce((n,x)=>n+Buffer.byteLength(x),0)+Math.max(0,src.length-1)*Buffer.byteLength(separator);
  if(bytes>MAX_BYTES)instruction('Joining would exceed 128 KiB.');return src.join(separator);
 }),
 define('delimiter-count','Count occurrences per line of a nonempty literal delimiter','LITERAL',one,(t,args)=>{
  const [delimiter]=wordArguments(args,1),shown=[];let occurrences=0,matchedLines=0;
  list(t).forEach((text,i)=>{
   let count=0,from=0;
   for(let at;(at=text.indexOf(delimiter,from))!==-1;){count++;from=at+delimiter.length;}
   if(count){matchedLines++;occurrences+=count;if(shown.length<MAX_LIST)shown.push({line:i+1,count});}
  });
  return {occurrences,matchedLines,shown};
 }),
 define('columns','Extract one-based delimited fields from each line; no CSV quoting','DELIMITER COLUMN',two,(t,[delimiter,index])=>{
  if(!delimiter.length)instruction('Delimiter must not be empty.');
  const col=integer(index,undefined,1,1000);
  return linesText(t,list(t).map(line=>line.split(delimiter,col)[col-1]??''));
 }),
]);
