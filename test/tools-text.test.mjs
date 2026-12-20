import test from 'node:test';
import assert from 'node:assert/strict';
import {TEXT_TOOLS} from '../lib/tools-text.mjs';

const examples=[
 ['stats',[],'é x\n\n',{lines:2,words:2,codePoints:5,utf8Bytes:6,blank:1}],
 ['eol',[],'a\r\nb\rc\n',{lf:1,crlf:1,cr:1,final:true,mixed:true}],
 ['line-endings',['crlf'],'a\rb\nc\r\n','a\r\nb\r\nc\r\n'],
 ['indentation',['4'],'a\n  b\n\tc\n \td\n',{tabs:1,spaces:1,mixed:1,unindented:1,widths:[[2,1],[4,2]]}],
 ['trim-trailing',[],'  a \t\r\nb \n c\t','  a\r\nb\n c'],
 ['dedent',[],'\ta\n\t b\r\n\tc\n','a\n b\r\nc\n'],
 ['indent',['3'],'a\n\r\nb','   a\n\r\n   b'],
 ['expand-tabs',['4'],'ab\t1\n\tx','ab  1\n    x'],
 ['word-frequency',['2'],'É É B b z',[{word:'b',count:2},{word:'é',count:2}]],
 ['unique-lines',[],'b\r\na\nb\n','b\na\n'],
 ['duplicate-lines',[],'b\na\nb\nb\na',[{line:'b',count:3,first:1},{line:'a',count:2,first:2}]],
 ['sort-lines',[],'cat\nBee\nApple','Apple\nBee\ncat'],
 ['number-lines',['9'],'a\nb\n',' 9 | a\n10 | b\n'],
 ['line-range',['2','3'],'a\nb\nc\nd','b\nc'],
 ['drop-prefix-lines',['#'],'# doc\n b\n  # ignore\n',' b\n'],
 ['filter-lines',['#'],'# doc\n b\n  # keep\n','# doc\n  # keep\n'],
 ['replace',['.','$&'],'a.b.a','a$&b$&a'],
 ['between',['<x>','</x>'],'noise<x>one\ntwo</x>end','one\ntwo'],
 ['wrap',['8'],'one two threeeeeee\n\nend','one two\nthreeeee\nee\n\nend'],
 ['overlong',['3'],'éab\n😀bcd\nabcd',{threshold:3,total:2,shown:[{line:2,length:4},{line:3,length:4}]}],
 ['unicode',[],'éé😀 A',[{codePoint:'U+00E9',count:2},{codePoint:'U+1F600',count:1}]],
 ['controls',[],'a\r\nb\u200dc\u0000\t',{total:2,shown:[{line:2,column:2,codePoint:'U+200D'},{line:2,column:4,codePoint:'U+0000'}]}],
 ['normalize',['NFD'],'é','e\u0301'],
 ['identifier',['snake'],'parseHTTPHeader\nSome API Name','parse_http_header\nsome_api_name'],
 ['ascii-punctuation',[],'“hello”—world…\u00a0ok','"hello"--world... ok'],
 ['diff-summary',['a\nc\nd'],'a\nb\nc',{left:3,right:3,unchanged:2,removed:1,added:1}],
 ['word-overlap',['FOO baz'],'foo bar',{left:2,right:2,shared:1,union:3,similarity:0.333333}],
 ['common-prefix',['😀ab3'],'😀ab2','😀ab'],
 ['paragraphs',[],'First line\nand second\n\nSingle',{total:2,shown:[{startLine:1,lineCount:2,words:4},{startLine:4,lineCount:1,words:1}]}],
 ['blank-runs',['2'],'a\n\n \nx\n\n',{total:1,shown:[{from:2,to:3,length:2}]}],
 ['compress-blank',['1'],'a\n\n \n\nb\n','a\n\nb\n'],
 ['join-lines',[', '],' a \n\n b \n','a, b'],
 ['delimiter-count',['aa'],'aaaa\nab\nbaaa\n',{occurrences:3,matchedLines:2,shown:[{line:1,count:2},{line:3,count:1}]}],
 ['columns',['|','2'],'a|one|x\nb|two|x\n','one\ntwo\n'],
];

test('the standalone text catalog registers exactly 34 distinct documented utilities',()=>{
 assert.equal(TEXT_TOOLS.length,34);
 assert.deepEqual(TEXT_TOOLS.map(x=>x.id),examples.map(x=>x[0]));
 assert.equal(new Set(TEXT_TOOLS.map(x=>x.id)).size,TEXT_TOOLS.length);
 for(const tool of TEXT_TOOLS){
  assert.match(tool.id,/^[a-z][a-z0-9-]+$/);
  assert.ok(tool.summary.length>12);
  assert.equal(typeof tool.usage,'string');
 }
});
for(const [id,args,input,expected] of examples){
 test('text '+id+' performs its documented local operation',()=>{
  const tool=TEXT_TOOLS.find(x=>x.id===id);
  assert.deepEqual(tool.run(args,{input}),expected);
 });
}

test('input, expansions and comparison work are bounded; patterns are literal',()=>{
 const table=new Map(TEXT_TOOLS.map(tool=>[tool.id,tool]));
 const run=(id,args,input)=>table.get(id).run(args,{input});
 assert.throws(()=>run('stats',[],null),/Provide text/);
 assert.throws(()=>run('stats',[],'é'.repeat(65537)),/128 KiB/);
 assert.throws(()=>run('stats',[],'\n'.repeat(12001)),/too many lines/);
 assert.throws(()=>run('replace',['x','z'.repeat(128)],'x'.repeat(2000)),/exceeds 128 KiB/);
 assert.throws(()=>run('join-lines',['z'.repeat(128)],'a\n'.repeat(2000)),/exceed 128 KiB/);
 assert.throws(()=>run('diff-summary',['a\n'.repeat(1000)],'b\n'.repeat(1000)),/too large/);
 assert.throws(()=>run('line-range',['0'],'x'),/between 1/);
 assert.throws(()=>run('line-endings',['constructor'],'x'),/Choose/);
 assert.throws(()=>run('normalize',['toString'],'x'),/Choose/);
 assert.throws(()=>run('columns',['','3'],'x'),/not be empty/);
 assert.throws(()=>run('between',['x','y'],'z'),/not found/);
 assert.equal(run('filter-lines',['.*'],'aaa\n.* b\n'),'.* b\n');
 assert.equal(run('trim-trailing',[],' '.repeat(130000)+'z'),' '.repeat(130000)+'z');
});
