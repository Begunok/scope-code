import test from 'node:test';
import assert from 'node:assert/strict';
import {CALC_TOOLS} from '../lib/tools-calc.mjs';
const m=new Map(CALC_TOOLS.map(x=>[x.id,x.run]));
const cases=[
 ['sum','1e20 1 -1e20',1],['mean','1 2 6',3],['median','1 4 9 10',6.5],
 ['range','1 -3 12',{min:-3,max:12,width:15}],['mode','5 7 5 7 9',{values:[5,7],count:2}],
 ['percentile','25 0 4 8 12',3],['variance','1 3',1],['iqr','0 4 8 12',{q1:3,q3:9,iqr:6}],
 ['histogram','2 0 1 2',[{from:0,to:1,count:1},{from:1,to:2,count:2}]],
 ['normalize','1 2 3',[0,.5,1]],['z-scores','1 3',[-1,1]],['geomean','1 4',2],['rms','0 0 3 4',2.5],
 ['weighted-mean','2 3 10 1',4],['moving-average','2 1 3 5',[2,4]],['running-total','1 -3 4',[1,-2,2]],
 ['deltas','1 3 2',[2,-1]],['drawdown','5 9 2 4',{drop:7,fromIndex:1,toIndex:2}],
 ['outliers','1 2 2 3 4 99',{lower:-.625,upper:6.375,points:[{index:5,value:99}]}],
 ['rank','9 2 2 5',[4,1.5,1.5,3]],['monotonic','1 1 2','nondecreasing'],
 ['trend','0 3 2 7',{slope:2,intercept:3}],['correlation','0 1 1 0',-1],
 ['error-metrics','1 2 2 1',{mae:1,rmse:1,bias:0}],
 ['confusion','1 1 1 0 0 1 0 0',{truePositive:1,trueNegative:1,falsePositive:1,falseNegative:1,accuracy:.5,precision:.5,recall:.5}],
 ['percent-change','20 25',25],['map-range','5 0 10 20 40',30],
 ['linear-fill','0 ? ? 9',[0,3,6,9]],['sequence','10 -2 4',[10,8,6,4]],
 ['buckets','1 3 0 1 2 3 4',{below:1,inside:3,above:1}],
 ['sampling-error','50 100',v=>assert.ok(v.proportion===.5&&v.lower>.40&&v.upper<.60)],
 ['retry-capacity','12 2 30',{firstAttempts:12,worstCaseAttempts:36,remainingBudget:-6,withinBudget:false}],
];
assert.equal(m.size,cases.length);
for(const [id,args,expected] of cases)test('calc:'+id,()=>{
 const result=m.get(id)(args.split(' '),{input:null});
 if(typeof expected==='function')expected(result);
 else if(typeof result==='number')assert.ok(Math.abs(result-expected)<1e-10);
 else assert.deepEqual(result,expected);
});
test('calc respects bounded decimal-only input and rejects unsafe quantities',()=>{
 assert.equal(m.get('sum')([],{input:'1,2\n3'}),6);
 assert.throws(()=>m.get('sum')(['1e600']),/finite/i);
 assert.throws(()=>m.get('sequence')(['0','1','7000']),/Count/);
 assert.throws(()=>m.get('sum')(['eval(2)']),/decimal/);
 assert.throws(()=>m.get('linear-fill')(['0','?']),/last value/);
});
