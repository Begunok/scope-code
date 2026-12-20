import test from 'node:test';
import assert from 'node:assert/strict';
import { DATA_TOOLS } from '../lib/tools-data.mjs';

const map=new Map(DATA_TOOLS.map(x=>[x.id,x]));
const run=(id,input,...args)=>map.get(id).run(args,{input});
const json=JSON.stringify;
const data=(id,value,...args)=>run(id,json(value),...args);
const plain=value=>JSON.parse(json(value));
const people=[{name:'Ada',team:'A',score:4},{name:'Lin',team:'B',score:2},{name:'Pat',team:'A',score:1}];
const csv='name,team,score\r\nAda,A,4\r\nLin,B,2\r\nPat,A,1\r\n';
const cases={
  'json-get':()=>assert.equal(data('json-get',{'a/b':{'~':3}},'/a~1b/~0'),3),
  'json-project':()=>assert.deepEqual(data('json-project',people,'team','name'),[{team:'A',name:'Ada'},{team:'B',name:'Lin'},{team:'A',name:'Pat'}]),
  'json-filter':()=>assert.deepEqual(data('json-filter',people,'score','2'),[people[1]]),
  'json-group':()=>assert.deepEqual(data('json-group',[...people,{name:'No team'}],'team'),[{value:'A',rows:[people[0],people[2]]},{value:'B',rows:[people[1]]},{missing:true,rows:[{name:'No team'}]}]),
  'json-frequency':()=>assert.deepEqual(data('json-frequency',[null,null,{x:1,y:2},{y:2,x:1}]),[{value:null,count:2},{value:{x:1,y:2},count:2}]),
  'json-sort':()=>assert.deepEqual(data('json-sort',[...people,{name:'Unknown'}],'score','desc'),[people[0],people[1],people[2],{name:'Unknown'}]),
  'json-unique':()=>assert.deepEqual(data('json-unique',people,'team'),[people[0],people[1]]),
  'json-flatten':()=>assert.deepEqual(plain(data('json-flatten',{items:[{name:'x'},{}],'a/b':null})),{'/items/0/name':'x','/items/1':{},'/a~1b':null}),
  'json-depth':()=>assert.deepEqual(data('json-depth',{a:[{b:42}]}),{depth:3,nodes:4,containers:3,leaves:1}),
  'json-shape':()=>assert.deepEqual(plain(data('json-shape',[{x:'a'},{x:1,y:null},{}])),{rows:3,fields:{x:{present:2,types:{string:1,number:1}},y:{present:1,types:{null:1}}}}),
  'json-stats':()=>assert.deepEqual(data('json-stats',[2,10,4,0]),{count:4,min:0,max:10,mean:4,median:3}),
  'json-join':()=>assert.deepEqual(data('json-join',people,json([{id:'A',label:'Alpha'}]),'team','id'),[
    {left:people[0],right:{id:'A',label:'Alpha'}},{left:people[2],right:{id:'A',label:'Alpha'}},
  ]),
  'json-merge':()=>assert.deepEqual(plain(data('json-merge',{x:{a:1,list:[3]},old:null},json({x:{list:[7],b:2}}))),{x:{a:1,list:[7],b:2},old:null}),
  'json-diff':()=>assert.deepEqual(data('json-diff',{a:3,b:false,l:[1,2]},json({a:4,c:null,l:[1]})),[
    {path:'/a',change:'changed',before:3,after:4},{path:'/b',change:'removed',before:false},{path:'/l/1',change:'removed',before:2},{path:'/c',change:'added',after:null},
  ]),
  'json-pluck':()=>assert.deepEqual(data('json-pluck',people,'/name'),['Ada','Lin','Pat']),
  'json-rename':()=>assert.deepEqual(data('json-rename',[{old:1}],'old','new'),[{new:1}]),
  'json-index':()=>assert.deepEqual(plain(data('json-index',people.slice(0,2),'name')),{Ada:people[0],Lin:people[1]}),
  'json-redact':()=>assert.deepEqual(data('json-redact',{ok:[{token:'private',id:1}],token:{hidden:true}},'token'),{ok:[{token:'[redacted]',id:1}],token:'[redacted]'}),
  'json-window':()=>assert.deepEqual(data('json-window',['a','b','c','d'],'1','2'),['b','c']),
  'json-pivot':()=>assert.deepEqual(plain(data('json-pivot',people,'team','name')),{A:{Ada:1,Pat:1},B:{Lin:1}}),
  'json-validate':()=>assert.deepEqual(data('json-validate',[{id:2},{id:'3',x:'z'}],json({type:'array',items:{type:'object',properties:{id:{type:'integer'}},required:['id'],additionalProperties:false}})),{
    valid:false,issues:[{path:'/1/id',expected:'integer',actual:'string'},{path:'/1/x',reason:'additional property'}],issueLimitReached:false,
  }),
  'json-transpose':()=>assert.deepEqual(data('json-transpose',[[1,2],[3,4]]),[[1,3],[2,4]]),
  'json-compact':()=>assert.deepEqual(data('json-compact',{a:null,b:[null,{c:null,d:1}]}),{b:[null,{d:1}]}),
  'json-partition':()=>assert.deepEqual(data('json-partition',[1,2,3],'2'),[[1,2],[3]]),
  'json-to-ndjson':()=>assert.equal(data('json-to-ndjson',[{a:1},null]),'{"a":1}\nnull\n'),
  'ndjson-to-json':()=>assert.deepEqual(run('ndjson-to-json','{"a":1}\r\n\r\nnull\n'),[{a:1},null]),
  'json-to-csv':()=>assert.equal(data('json-to-csv',[{x:'=1+1',only:3},{x:-2,more:'A,B'}]),"x,only,more\r\n'=1+1,3,\r\n-2,,\"A,B\"\r\n"),
  'csv-to-json':()=>assert.deepEqual(run('csv-to-json','\uFEFFname,note\r\nAda,"a\nb, ""quote"""\r\n'),[{name:'Ada',note:'a\nb, "quote"'}]),
  'csv-shape':()=>assert.deepEqual(run('csv-shape','x,x\n1\n2,3,4\n'),{columns:2,records:2,headers:['x','x'],duplicateHeaders:['x'],raggedRecords:[{record:2,width:1},{record:3,width:3}]}),
  'csv-profile':()=>assert.deepEqual(run('csv-profile',csv),[{name:'name',blank:0,distinct:3,numeric:0},{name:'team',blank:0,distinct:2,numeric:0},{name:'score',blank:0,distinct:3,numeric:3}]),
  'csv-dialect':()=>assert.equal(run('csv-dialect','x;y\r\n"a;b";2\r\n').delimiter,';'),
  'csv-formulas':()=>assert.deepEqual(run('csv-formulas','x,y\n"  =2",text\nhello,＠SUM\n'),{count:2,locations:[{record:2,column:1},{record:3,column:2}]}),
  'csv-select':()=>assert.equal(run('csv-select',csv,'team','name'),'team,name\r\nA,Ada\r\nB,Lin\r\nA,Pat\r\n'),
  'csv-fill':()=>assert.equal(run('csv-fill','x,y\nmissing,\nvalid,ok\n','y','@unsafe'),"x,y\r\nmissing,'@unsafe\r\nvalid,ok\r\n"),
  'csv-key-check':()=>assert.deepEqual(run('csv-key-check','a,b\nx,1\nx,2\nx,1\n,3\n','a','b'),{valid:false,blankRecords:[5],duplicateRecords:[{record:4,firstRecord:2}]}),
  'csv-normalize':()=>assert.equal(run('csv-normalize','a;b\n"x;y";4\n','semicolon'),'a,b\r\nx;y,4\r\n'),
};
assert.equal(DATA_TOOLS.length,Object.keys(cases).length);
assert.equal(map.size,DATA_TOOLS.length);
for(const [id,check] of Object.entries(cases))test(id,check);
test('input is explicit, and pointer traversal, merges, and CSV object conversion use own properties',()=>{
  assert.equal(map.get('json-get').run(['{"x":4}','/x']),4);
  assert.throws(()=>map.get('json-get').run(['{"x":4}','/x'],{input:''}),/valid JSON|Usage/);
  assert.throws(()=>run('json-get','{}','/constructor'),/not found/);
  assert.throws(()=>run('json-get','[1]','/length'),/not found/);
  assert.throws(()=>run('json-get','{"a~b":4}','/a~b'),/JSON Pointer/);
  const merged=run('json-merge','{}','{"__proto__":{"polluted":true},"constructor":{"other":true}}');
  assert.equal(Object.getPrototypeOf(merged),null);
  assert.deepEqual(Object.keys(merged),['__proto__','constructor']);
  assert.equal({}.polluted,undefined);
  assert.deepEqual(Object.keys(run('csv-to-json','__proto__,constructor\nx,y\n')[0]),['__proto__','constructor']);
});
test('reject malformed, excessive, ambiguous and unsupported data',()=>{
  assert.throws(()=>run('csv-to-json','a,b\nx,"unterminated'),/unterminated/);
  assert.throws(()=>run('csv-to-json','a,b\nx,"y"tail'),/expected separator/);
  assert.throws(()=>run('csv-to-json','a,b\nx\n'),/row width/);
  assert.throws(()=>run('csv-to-json','a,a\nx,y\n'),/distinct/);
  assert.throws(()=>data('json-to-csv',[{x:'\x1b'}]),/control/);
  assert.throws(()=>run('json-get','1e400',''),/finite/);
  assert.throws(()=>run('json-depth','['.repeat(65)+'0'+']'.repeat(65)),/depth/);
  assert.throws(()=>run('json-depth',' '.repeat(256*1024+1)),/256 KiB/);
  assert.throws(()=>data('json-rename',[{a:1,b:2}],'a','b'),/overwrite/);
  assert.throws(()=>data('json-validate',1,json({$ref:'file:///etc/passwd'})),/Unsupported/);
  assert.throws(()=>data('json-join',Array(101).fill({k:1}),json(Array(101).fill({k:1})),'k','k'),/5,000/);
  assert.throws(()=>data('json-flatten',{['x'.repeat(8000)]:Array(200).fill(1)}),/1 MiB/);
  assert.throws(()=>run('ndjson-to-json','1\nnope\n'),/Line 2/);
});
