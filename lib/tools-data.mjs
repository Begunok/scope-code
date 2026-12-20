// Local, bounded transformations. The caller supplies text; this module never
// opens a path, invokes a program, contacts a service, or mutates a dataset.
const MAX_BYTES = 256 * 1024;
const MAX_NODES = 30_000;
const MAX_ROWS = 5_000;
const MAX_COLS = 256;
const MAX_DEPTH = 64;
const MAX_OUTPUT = 1024 * 1024;
const own = (value, key) => Object.hasOwn(value, key);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const record = entries => Object.fromEntries(entries);
const safeDict = () => Object.create(null);
const need = (condition, message) => { if (!condition) throw Error(message); };
const typeOf = val => val === null ? 'null' : Array.isArray(val) ? 'array' : typeof val;
const quotePath = key => String(key).replaceAll('~','~0').replaceAll('/','~1');
function bounded(text) {
  need(typeof text === 'string' && Buffer.byteLength(text) <= MAX_BYTES, 'Data must be text no larger than 256 KiB.');
  return text;
}
function checked(value) {
  let n = 0;
  function walk(x, d) {
    need(++n <= MAX_NODES && d <= MAX_DEPTH, 'JSON exceeds node or depth limit.');
    if (typeof x === 'number') need(Number.isFinite(x), 'JSON number is not finite.');
    else if (x !== null && typeof x === 'object') for (const child of Object.values(x)) walk(child, d + 1);
  }
  walk(value, 0);
  return value;
}
function parse(text) {
  let raw;
  try { raw = JSON.parse(bounded(text).replace(/^\uFEFF/, '')); }
  catch { throw Error('Expected valid JSON text (up to 256 KiB).'); }
  return checked(raw);
}
const array = (value, label = 'Data') => {
  need(Array.isArray(value) && value.length <= MAX_ROWS, label + ' must be a JSON array with at most 5,000 items.');
  return value;
};
const rows = value => {
  const values = array(value);
  need(values.every(object), 'Expected an array of JSON objects.');
  return values;
};
const literal = value => parse(value);
const integer = (x, label, lo = 0, hi = MAX_ROWS) => {
  need(/^\d+$/.test(x ?? '') && Number.isSafeInteger(Number(x)) && Number(x) >= lo && Number(x) <= hi, label + ' must be an integer from ' + lo + ' to ' + hi + '.');
  return Number(x);
};
const fields = names => {
  need(names.length > 0 && names.length <= MAX_COLS && new Set(names).size === names.length, 'Supply one or more distinct field names.');
  return names;
};
function getPointer(value, pointer) {
  if (pointer === '') return value;
  need(pointer.startsWith('/') && !/~(?:[^01]|$)/.test(pointer), 'Expected a JSON Pointer; use / between keys and ~1 for literal slash.');
  for (const part of pointer.slice(1).split('/')) {
    const key = part.replaceAll('~1','/').replaceAll('~0','~');
    need(value !== null && typeof value === 'object' && (!Array.isArray(value) || /^(?:0|[1-9]\d*)$/.test(key)) && own(value, key), 'JSON Pointer not found.');
    value = value[key];
  }
  return value;
}
function canonical(value) {
  if (value === undefined) return 'undefined';
  if (!object(value)) return Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']' : JSON.stringify(value);
  return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
}
const eq = (a,b) => canonical(a) === canonical(b);
function byField(row,key) { return own(row,key) ? row[key] : undefined; }
function jsonTool(id, summary, usage, fn, min = 0, max = min) {
  return tool('json-' + id, summary, '[JSON text | stdin]' + (usage ? ' ' + usage : ''), parse, fn, min, max);
}
function tool(id,summary,usage,load,fn,min,max) {
  return Object.freeze({id,summary,usage,run(args,{input} = {}) {
    need(Array.isArray(args) && args.every(x => typeof x === 'string'), 'Expected literal text arguments.');
    need(args.length <= MAX_COLS + 2 && args.reduce((n,x) => n + Buffer.byteLength(x),0) <= MAX_BYTES * 2, 'Arguments exceed the data tool size limit.');
    const argv = [...args];
    const raw = bounded(input == null ? argv.shift() : input);
    need(argv.length >= min && argv.length <= max, 'Usage: ' + usage);
    const result = fn(load(raw), ...argv);
    need(result !== undefined, 'Operation did not return a result.');
    const serialized = typeof result === 'string' ? result : JSON.stringify(result);
    need(Buffer.byteLength(serialized) <= MAX_OUTPUT, 'Result exceeds the 1 MiB output limit.');
    return result;
  }});
}
const lex = (a,b) => a < b ? -1 : a > b ? 1 : 0;
function order(value) { return value === undefined ? 4 : value === null ? 3 : typeof value === 'number' ? 0 : typeof value === 'string' ? 1 : 2; }
function compare(a,b) { return lex(order(a),order(b)) || (((typeof a === 'number' || typeof a === 'string') && typeof a === typeof b) ? lex(a,b) : lex(canonical(a),canonical(b))); }
function tally(values) {
  const groups = new Map();
  for (const value of values) {
    const k = canonical(value), current = groups.get(k);
    if (current) current.count++;
    else groups.set(k,value === undefined ? {missing:true,count:1} : {value,count:1});
  }
  return [...groups.values()];
}
function stats(values) {
  need(values.every(v => typeof v === 'number' && Number.isFinite(v)), 'Expected finite numeric data.');
  if (!values.length) return {count:0};
  const sorted = [...values].sort((a,b) => a-b);
  const median = sorted.length % 2 ? sorted[(sorted.length-1)/2] : sorted[sorted.length/2-1]/2+sorted[sorted.length/2]/2;
  const mean = values.reduce((total,x) => total + x / values.length,0);
  need(Number.isFinite(mean), 'Numeric mean exceeds representable range.');
  return {count:values.length,min:sorted[0],max:sorted.at(-1),mean,median};
}
function walkJson(value, fn, path = '', depth = 0) {
  fn(value,path,depth);
  if (value !== null && typeof value === 'object') for (const [k,v] of Object.entries(value)) walkJson(v,fn,path+'/'+quotePath(k),depth+1);
}
function schemaCheck(value, template) {
  const supported = new Set(['type','required','properties','items','enum','additionalProperties']);
  const types = new Set(['null','boolean','number','integer','string','object','array']);
  const issues = [];
  const enumBySchema = new WeakMap();
  function validate(s,depth) {
    need(depth <= 32 && object(s) && Object.keys(s).every(key => supported.has(key)), 'Unsupported or invalid schema; use type, required, properties, items, enum and additionalProperties.');
    if (own(s,'type')) need(types.has(s.type), 'Unsupported schema type.');
    if (own(s,'enum')) {
      need(Array.isArray(s.enum) && s.enum.length > 0 && s.enum.length <= 128, 'Schema enum must contain 1–128 options.');
      enumBySchema.set(s,new Set(s.enum.map(canonical)));
    }
    if (own(s,'required')) need(Array.isArray(s.required) && s.required.length <= MAX_COLS && s.required.every(k => typeof k === 'string'), 'Schema required must be a list of field names.');
    if (own(s,'additionalProperties')) need(typeof s.additionalProperties === 'boolean', 'Schema additionalProperties must be boolean.');
    if (own(s,'properties')) {
      need(object(s.properties), 'Schema properties must be an object.');
      for (const child of Object.values(s.properties)) validate(child, depth+1);
    }
    if (own(s,'items')) validate(s.items,depth+1);
  }
  validate(template,0);
  const check = (v,s,path) => {
    if (issues.length >= 100) return;
    if (s.type && (s.type === 'integer' ? !Number.isInteger(v) : s.type !== typeOf(v))) { issues.push({path,expected:s.type,actual:typeOf(v)}); return; }
    if (enumBySchema.has(s) && !enumBySchema.get(s).has(canonical(v))) issues.push({path,reason:'value not in enum'});
    if (object(v)) {
      for (const k of s.required ?? []) if (!own(v,k) && issues.length < 100) issues.push({path:path+'/'+quotePath(k),reason:'required field missing'});
      for (const [k,x] of Object.entries(v)) {
        if (s.properties && own(s.properties,k)) check(x,s.properties[k],path+'/'+quotePath(k));
        else if (s.additionalProperties === false && issues.length < 100) issues.push({path:path+'/'+quotePath(k),reason:'additional property'});
      }
    } else if (Array.isArray(v) && s.items) v.forEach((x,i) => check(x,s.items,path+'/'+i));
  };
  check(value,template,'');
  return {valid:issues.length===0,issues,issueLimitReached:issues.length===100};
}

// RFC-style parser: no malformed multiline cells, unescaped quotes or
// silently skipped rows. Tokens preserve text exactly, except record delimiters.
function parseCsv(text, separator = ',') {
  text = bounded(text).replace(/^\uFEFF/,'');
  const records = [];
  let row = [], cell = '', state = 0, cells = 0; // 0 start, 1 plain, 2 quoted, 3 after quoted
  function endCell() {
    need(++cells <= MAX_NODES && row.length < MAX_COLS, 'CSV exceeds cell or column limit.');
    row.push(cell); cell = ''; state = 0;
  }
  function endRow() {
    endCell();
    need(records.length < MAX_ROWS + 1, 'CSV exceeds the 5,000 record limit.');
    records.push(row); row = [];
  }
  for (let i=0;i<text.length;i++) {
    const c=text[i];
    if (state === 2) {
      if (c === '"') {
        if (text[i+1] === '"') { cell += '"'; i++; }
        else state = 3;
      } else cell += c;
      continue;
    }
    if (c === separator) { endCell(); continue; }
    if (c === '\r' || c === '\n') { if (c==='\r' && text[i+1]==='\n') i++; endRow(); continue; }
    need(state !== 3,'Invalid CSV: expected separator or line break after closing quote.');
    if (c === '"') { need(state === 0,'Invalid CSV: quote inside unquoted cell.'); state = 2; }
    else { cell += c; state = 1; }
  }
  need(state !== 2,'Invalid CSV: unterminated quoted cell.');
  if (row.length || state !== 0) endRow();
  return records;
}
function table(records) {
  const [header,...data] = records;
  need(header && header.every(k => k.length > 0) && new Set(header).size===header.length, 'CSV must start with distinct nonempty header names.');
  need(data.every(row => row.length === header.length), 'CSV row width differs from header. Run csv-shape.');
  return {header,data};
}
function formula(value) {
  // Protect spreadsheet imports even after leading whitespace/BOM trimming.
  return /^[\u0000-\u0020\p{White_Space}\p{Cf}]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(value);
}
function csvCell(value) {
  if (value === null || value === undefined) return '';
  const numeric = typeof value === 'number';
  let s = numeric || typeof value === 'string' || typeof value === 'boolean' ? String(value) : JSON.stringify(value);
  need(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/.test(s),'CSV output cannot contain non-text control characters.');
  if (!numeric && formula(s)) s = "'" + s;
  if (/[",\r\n]/.test(s)) return '"' + s.replaceAll('"','""') + '"';
  return s;
}
function formatCsv(header,data) {
  return [header,...data].map(line => line.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
function csvTool(id,summary,usage,fn,min=0,max=min,load=x=>table(parseCsv(x))) {
  return tool('csv-'+id,summary,'[CSV text | stdin]' + (usage ? ' ' + usage : ''),load,fn,min,max);
}
function column(header,name) {
  const pos=header.indexOf(name);
  need(pos !== -1,'Unknown CSV column.');
  return pos;
}
const JSON_TOOLS = [
  jsonTool('get','Read a value at an RFC 6901 JSON Pointer.','POINTER',(v,p)=>getPointer(v,p),1),
  jsonTool('project','Keep only the named fields in each object.','FIELD [FIELD ...]',(v,...ns)=>rows(v).map(r=>record(fields(ns).filter(k=>own(r,k)).map(k=>[k,r[k]]))),1,MAX_COLS),
  jsonTool('filter','Keep objects whose field equals a typed JSON value.','FIELD VALUE_JSON',(v,k,x)=>{const expected=literal(x);return rows(v).filter(r=>own(r,k)&&eq(r[k],expected));},2),
  jsonTool('group','Partition objects by a field, grouping missing separately.','FIELD',(v,k)=>{
    const groups=new Map();
    for(const r of rows(v)){const value=byField(r,k), tag=canonical(value); if(!groups.has(tag))groups.set(tag,value===undefined?{missing:true,rows:[]}:{value,rows:[]});groups.get(tag).rows.push(r);}
    return [...groups.values()];
  },1),
  jsonTool('frequency','Count structural values in an array or values from a field.','[FIELD]',(v,k)=>tally(k===undefined?array(v):rows(v).map(r=>byField(r,k))),0,1),
  jsonTool('sort','Stably sort objects by a field using deterministic typed ordering.','FIELD [asc|desc]',(v,k,dir='asc')=>{
    need(dir==='asc'||dir==='desc','Direction must be asc or desc.');
    return [...rows(v)].sort((a,b)=>{const x=byField(a,k),y=byField(b,k);return x===undefined||y===undefined ? lex(Number(x===undefined),Number(y===undefined)) : (dir==='asc'?1:-1)*compare(x,y);});
  },1,2),
  jsonTool('unique','Deduplicate an array structurally, optionally by object field.','[FIELD]',(v,k)=>{
    const seen=new Set();return (k===undefined?array(v):rows(v)).filter(r=>{const key=canonical(k===undefined?r:byField(r,k));if(seen.has(key))return false;seen.add(key);return true;});
  },0,1),
  jsonTool('flatten','Map nested leaf addresses to their values.','',(v)=>{
    const out=safeDict(); let bytes=0;
    walkJson(v,(x,p)=>{if(x===null||typeof x!=='object'||!Object.keys(x).length){
      bytes+=Buffer.byteLength(JSON.stringify(p))+Buffer.byteLength(JSON.stringify(x))+2;
      need(bytes<=MAX_OUTPUT,'Flattened result exceeds 1 MiB.'); out[p]=x;
    }});return out;
  }),
  jsonTool('depth','Measure structural depth and node counts.','',(v)=>{
    let depth=0,nodes=0,containers=0;walkJson(v,(x,_p,d)=>{depth=Math.max(depth,d);nodes++;if(x!==null&&typeof x==='object')containers++;});return {depth,nodes,containers,leaves:nodes-containers};
  }),
  jsonTool('shape','Profile field presence and observed value types across records.','',(v)=>{
    const r=rows(v), info=safeDict();
    for(const row of r)for(const[k,x]of Object.entries(row)){const col=info[k]??(info[k]={present:0,types:safeDict()});col.present++;const t=typeOf(x);col.types[t]=(col.types[t]??0)+1;}
    return {rows:r.length,fields:info};
  }),
  jsonTool('stats','Measure min, max, mean and median over numeric values.','[FIELD]',(v,k)=>stats(k===undefined?array(v):rows(v).map(r=>byField(r,k))),0,1),
  jsonTool('join','Inner join two object arrays by an exact key; preserve each side.','RIGHT_JSON LEFT_FIELD RIGHT_FIELD',(v,rk,lk,rkey)=>{
    const left=rows(v),right=rows(parse(rk)),indexed=new Map(),output=[];
    for(const r of right)if(own(r,rkey)){const key=canonical(r[rkey]);if(!indexed.has(key))indexed.set(key,[]);indexed.get(key).push(r);}
    let bytes=0;
    for(const l of left)if(own(l,lk))for(const r of indexed.get(canonical(l[lk]))??[]){
      need(output.length<MAX_ROWS,'Join result exceeds 5,000 rows.');const item={left:l,right:r};
      bytes+=Buffer.byteLength(JSON.stringify(item));need(bytes<=MAX_OUTPUT,'Join result exceeds 1 MiB.');output.push(item);
    }
    return output;
  },3),
  jsonTool('merge','Merge nested JSON objects; right-hand values replace arrays and scalars.','RIGHT_JSON',(v,x)=>{
    const r=parse(x);need(object(v)&&object(r),'Both merge values must be JSON objects.');
    const merge=(a,b)=>{const out=Object.assign(safeDict(),a);for(const[k,z]of Object.entries(b))out[k]=object(z)&&object(out[k])?merge(out[k],z):z;return out;};return merge(v,r);
  },1),
  jsonTool('diff','List additions, removals and changed values by JSON Pointer.','RIGHT_JSON',(v,x)=>{
    const result=[];let bytes=0;
    function add(item){bytes+=Buffer.byteLength(JSON.stringify(item))+1;need(bytes<=MAX_OUTPUT,'Diff result exceeds 1 MiB.');result.push(item);}
    function diff(a,b,p){
      if(a===undefined){add({path:p,change:'added',after:b});return;}
      if(b===undefined){add({path:p,change:'removed',before:a});return;}
      if((Array.isArray(a)&&Array.isArray(b))||(object(a)&&object(b))){
        for(const k of new Set([...Object.keys(a),...Object.keys(b)]))diff(own(a,k)?a[k]:undefined,own(b,k)?b[k]:undefined,p+'/'+quotePath(k));
      }else if(!eq(a,b))add({path:p,change:'changed',before:a,after:b});
    }diff(v,parse(x),'');return result;
  },1),
  jsonTool('pluck','Extract one nested value per array item, preserving order.','POINTER',(v,p)=>array(v).map(r=>getPointer(r,p)),1),
  jsonTool('rename','Rename a field without overwriting an existing field.','OLD_FIELD NEW_FIELD',(v,a,b)=>{
    need(a!==b,'Field names must differ.');return rows(v).map(r=>{need(!own(r,a)||!own(r,b),'Cannot overwrite an existing field.');return record(Object.entries(r).map(([k,x])=>[k===a?b:k,x]));});
  },2),
  jsonTool('index','Build a string-keyed index; reject missing or duplicate keys.','FIELD',(v,k)=>{
    const out=safeDict();for(const r of rows(v)){const key=byField(r,k);need(typeof key==='string','Index field must be a present string.');need(!own(out,key),'Duplicate index key.');out[key]=r;}return out;
  },1),
  jsonTool('redact','Replace named fields throughout a nested JSON document.','FIELD [FIELD ...]',(v,...names)=>{
    const selected=new Set(fields(names));
    function redact(x){if(Array.isArray(x))return x.map(redact);if(!object(x))return x;return record(Object.entries(x).map(([k,y])=>[k,selected.has(k)?'[redacted]':redact(y)]));}
    return redact(v);
  },1,MAX_COLS),
  jsonTool('window','Take a bounded offset/count window of an array.','OFFSET COUNT',(v,o,c)=>{const offset=integer(o,'Offset');return array(v).slice(offset,offset+integer(c,'Count'));},2),
  jsonTool('pivot','Cross-tabulate record counts for two text fields.','ROW_FIELD COLUMN_FIELD',(v,a,b)=>{
    const grid=safeDict(); for(const r of rows(v)){const row=byField(r,a),col=byField(r,b);need(typeof row==='string'&&typeof col==='string','Pivot values must be strings.');const cells=grid[row]??(grid[row]=safeDict());cells[col]=(cells[col]??0)+1;}return grid;
  },2),
  jsonTool('validate','Validate JSON using a local shape schema (types, fields, items, enum).','SCHEMA_JSON',(v,s)=>schemaCheck(v,parse(s)),1),
  jsonTool('transpose','Swap rows and columns in a rectangular array matrix.','',(v)=>{
    const matrix=array(v),width=matrix[0]?.length??0;
    need(width<=MAX_COLS&&matrix.every(r=>Array.isArray(r)&&r.length===width),'Expected a rectangular array matrix with up to 256 columns.');
    return Array.from({length:width},(_,i)=>matrix.map(r=>r[i]));
  }),
  jsonTool('compact','Remove null-valued object fields recursively without changing array positions.','',(v)=>{
    function compact(x){if(Array.isArray(x))return x.map(compact);if(!object(x))return x;return record(Object.entries(x).filter(([,y])=>y!==null).map(([k,y])=>[k,compact(y)]));}return compact(v);
  }),
  jsonTool('partition','Split array items into chunks of a fixed maximum size.','SIZE',(v,s)=>{
    const size=integer(s,'Size',1),out=[],items=array(v);for(let i=0;i<items.length;i+=size)out.push(items.slice(i,i+size));return out;
  },1),
  jsonTool('to-ndjson','Serialize an array as newline-delimited JSON.','',(v)=>{const items=array(v);return items.length?items.map(x=>JSON.stringify(x)).join('\n')+'\n':'';}),
  tool('ndjson-to-json','Parse newline-delimited JSON with line-specific errors.','[NDJSON text | stdin]',text=>{
    const lines=text.split(/\r?\n/);const items=[];for(let i=0;i<lines.length;i++){if(!lines[i].trim())continue;need(items.length<MAX_ROWS,'NDJSON exceeds 5,000 records.');try{items.push(parse(lines[i]));}catch(e){throw Error('Line '+(i+1)+': '+e.message);}}return checked(items);
  },x=>x,0,0),
  jsonTool('to-csv','Convert objects to a spreadsheet-safe CSV using all encountered fields.','',(v)=>{
    const r=rows(v),header=[...new Set(r.flatMap(x=>Object.keys(x)))];if(!r.length)return '';
    need(header.length>0&&header.length<=MAX_COLS&&header.every(k=>k.length>0),'CSV needs 1–256 nonempty header names.');
    need(r.length*header.length<=MAX_NODES,'CSV exceeds the row/column product limit.');
    return formatCsv(header,r.map(x=>header.map(k=>byField(x,k))));
  }),
];
const CSV_TOOLS = [
  csvTool('to-json','Convert headers and CSV rows to objects without guessing types.','',({header,data})=>data.map(r=>record(header.map((k,i)=>[k,r[i]])))),
  csvTool('shape','Report row widths, duplicate headers and ragged records.','',records=>{
    const [header=[],...data]=records;
    const counts=new Map();
    for(const k of header)counts.set(k,(counts.get(k)??0)+1);
    const bad=data.flatMap((r,i)=>r.length!==header.length?[{record:i+2,width:r.length}]:[]);
    return {columns:header.length,records:data.length,headers:header,duplicateHeaders:[...counts].filter(([,n])=>n>1).map(([v])=>v),raggedRecords:bad};
  },0,0,parseCsv),
  csvTool('profile','Profile each column for blanks, distinct values and numeric cells.','',({header,data})=>header.map((name,i)=>{
    const values=data.map(row=>row[i]);
    return {name,blank:values.filter(x=>x.trim()==='').length,distinct:new Set(values).size,numeric:values.filter(x=>/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(x.trim())&&Number.isFinite(Number(x))).length};
  })),
  csvTool('dialect','Detect a plausible delimiter using consistent parsed record widths.','',text=>{
    const candidates=[',',';','\t','|'].map(delimiter=>{
      try{const parsed=parseCsv(text,delimiter);const width=parsed[0]?.length??0;return {delimiter,columns:width,records:parsed.length,consistent:width>1&&parsed.every(r=>r.length===width)};}
      catch{return {delimiter,consistent:false};}
    });
    const consistent=candidates.filter(r=>r.consistent).sort((a,b)=>b.columns-a.columns);
    return {delimiter:consistent.length&&(consistent.length===1||consistent[0].columns>consistent[1].columns)?consistent[0].delimiter:null,candidates};
  },0,0,x=>x),
  csvTool('formulas','Find spreadsheet-formula-like cells by record and column without printing the values.','',records=>{
    const matches=[];for(let row=0;row<records.length;row++)for(let col=0;col<records[row].length;col++)if(formula(records[row][col]))matches.push({record:row+1,column:col+1});return {count:matches.length,locations:matches};
  },0,0,parseCsv),
  csvTool('select','Export selected columns in the requested order as safe CSV.','COLUMN [COLUMN ...]',({header,data},...names)=>{
    const idx=fields(names).map(k=>column(header,k));return formatCsv(names,data.map(r=>idx.map(i=>r[i])));
  },1,MAX_COLS),
  csvTool('fill','Fill empty cells in one column with a literal replacement.','COLUMN VALUE',({header,data},name,value)=>{
    const i=column(header,name);
    need(Buffer.byteLength(value)<=1024,'Replacement must be at most 1 KiB.');
    const next=data.map(row=>row[i]===''?row.map((v,k)=>k===i?value:v):row);
    return formatCsv(header,next);
  },2),
  csvTool('key-check','Report blank and duplicate composite keys by CSV record number.','COLUMN [COLUMN ...]',({header,data},...names)=>{
    const indexes=fields(names).map(k=>column(header,k));
    const first=new Map(),blanks=[],duplicates=[];
    data.forEach((row,i)=>{
      const key=indexes.map(j=>row[j]);const recordNumber=i+2;
      if(key.some(v=>!v.trim())){blanks.push(recordNumber);return;}
      const canonicalKey=JSON.stringify(key);
      if(first.has(canonicalKey))duplicates.push({record:recordNumber,firstRecord:first.get(canonicalKey)});
      else first.set(canonicalKey,recordNumber);
    });return {valid:!blanks.length&&!duplicates.length,blankRecords:blanks,duplicateRecords:duplicates};
  },1,MAX_COLS),
  csvTool('normalize','Normalize a selected CSV dialect into formula-safe comma CSV.','comma|semicolon|tab|pipe',(text,dialect)=>{
    const delimiters={comma:',',semicolon:';',tab:'\t',pipe:'|'};
    need(own(delimiters,dialect),'Dialect must be comma, semicolon, tab or pipe.');
    const {header,data}=table(parseCsv(text,delimiters[dialect]));return formatCsv(header,data);
  },1,1,x=>x),
];
export const DATA_TOOLS = Object.freeze([...JSON_TOOLS,...CSV_TOOLS]);
