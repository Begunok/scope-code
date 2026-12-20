import test from 'node:test';
import assert from 'node:assert/strict';
import {TIME_TOOLS} from '../lib/tools-time.mjs';

const map=new Map(TIME_TOOLS.map(x=>[x.id,x]));
const run=(id,...args)=>map.get(id).run(args,{input:null});
const close=(actual,expected)=>assert.ok(Math.abs(actual-expected)<=Math.max(1e-10,Math.abs(expected)*1e-12),`${actual} does not match ${expected}`);

test('tool catalog contains 34 unique invocable native operations',()=>{
 assert.equal(map.size,34);
 assert.equal(TIME_TOOLS.length,map.size);
 for(const x of TIME_TOOLS){
  assert.match(x.id,/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
  assert.ok(x.summary&&x.usage&&typeof x.run==='function');
 }
});

test('Gregorian date validation, normalization, arithmetic, and range boundaries',()=>{
 assert.deepEqual(run('date-valid','2000-02-29'),{valid:true});
 assert.deepEqual(run('date-valid','1900-02-29'),{valid:false});
 assert.deepEqual(run('date-valid','2026-03-15\n'),{valid:false});
 assert.equal(run('date-normalize','9/3/2026','dmy'),'2026-03-09');
 assert.equal(run('date-normalize','03.09.2026','mdy'),'2026-03-09');
 assert.throws(()=>run('date-normalize','2026.3/9','ymd'),/separator/);
 assert.equal(run('date-add-days','2024-02-28','2'),'2024-03-01');
 assert.throws(()=>run('date-add-days','0001-01-01','-1'),/outside/);
 assert.throws(()=>run('date-add-days','2026-01-01','1\n'),/integer/);
 assert.equal(run('date-add-months','2023-01-31','1'),'2023-02-28');
 assert.equal(run('date-add-months','2024-03-31','-1'),'2024-02-29');
 assert.deepEqual(run('date-diff','2026-01-02','2026-01-01'),{days:-1});
 assert.deepEqual(run('date-range','2026-01-01','2026-01-05','2'),['2026-01-01','2026-01-03','2026-01-05']);
 assert.throws(()=>run('date-range','2025-01-01','2026-07-01'),/400 entries/);
 assert.deepEqual(run('date-overlap','2026-01-01','2026-01-02','2026-01-02','2026-01-03'),{days:1,start:'2026-01-02',end:'2026-01-02'});
 assert.deepEqual(run('date-overlap','2026-01-01','2026-01-01','2026-01-02','2026-01-03'),{days:0,start:null,end:null});
 assert.deepEqual(run('date-age','2020-01-31','2021-03-01'),{years:1,months:1,days:1});
});

test('calendar grids, quarters, ISO week edges and weekday arithmetic',()=>{
 assert.deepEqual(run('calendar-month','2024','2').weeks[0],[null,null,null,1,2,3,4]);
 assert.deepEqual(run('calendar-year','2020'),{year:2020,leap:true,days:366,firstWeekday:'Wed',lastWeekday:'Thu',isoWeeks:53});
 assert.deepEqual(run('iso-week','2021-01-01'),{year:2020,week:53,weekday:5});
 assert.equal(run('iso-week-date','2020','53','5'),'2021-01-01');
 assert.throws(()=>run('iso-week-date','2021','53','1'),/does not exist/);
 assert.deepEqual(run('calendar-quarter','2026-05-12'),{year:2026,quarter:2,start:'2026-04-01',end:'2026-06-30'});
 assert.equal(run('nth-weekday','2026','3','Mon','-1'),'2026-03-30');
 assert.throws(()=>run('nth-weekday','2026','2','Mon','5'),/Invalid Gregorian/);
 assert.deepEqual(run('business-days','2026-03-13','2026-03-16'),{days:2});
 assert.equal(run('business-add','2026-03-13','1'),'2026-03-16');
 assert.equal(run('business-add','2026-03-16','-1'),'2026-03-13');
});

test('timezone conversion and transition search use fixed historical dates',()=>{
 const tz=run('timezone-local','2025-03-09T07:00:00Z','America/New_York');
 assert.equal(tz.local,'2025-03-09T03:00:00');
 assert.equal(tz.offset,'-04:00');
 const change=run('timezone-transitions','America/New_York','2025-03-08','2025-03-10');
 assert.deepEqual(change.transitions,[{utc:'2025-03-09T07:00:00.000Z',from:'-05:00',to:'-04:00'}]);
 assert.throws(()=>run('timezone-transitions','UTC','2024-01-01','2026-01-01'),/370 days/);
 assert.throws(()=>run('timezone-local','2025-03-09T07:00:00','UTC'),/timezone required/);
 assert.throws(()=>run('timezone-local','2025-03-09T24:00:00Z','UTC'),/clock time/);
 assert.throws(()=>run('timezone-local','2025-03-09T07:00:00Z','Mars/South'),/Unknown IANA/);
});

test('time calculations preserve offsets and fractional milliseconds without unsafe input',()=>{
 assert.equal(run('unix-time','-0.123'),'1969-12-31T23:59:59.877Z');
 assert.deepEqual(run('unix-time','1970-01-01T01:00:01.234+01:00','ms'),{value:1234,unit:'ms'});
 assert.throws(()=>run('unix-time','0.001','ms'),/whole milliseconds/);
 assert.deepEqual(run('duration-parts','-P2DT3H4M5.5S'),{sign:-1,days:2,hours:3,minutes:4,seconds:5.5,totalMilliseconds:-183845500});
 assert.equal(run('duration-scale','PT30M','3'),'PT1H30M');
 assert.equal(run('duration-scale','-PT1S','0.5'),'-PT0.5S');
 assert.throws(()=>run('duration-parts','PT'),/ISO duration/);
 assert.deepEqual(run('elapsed-window','2024-11-03T01:30:00-04:00','2024-11-03T01:30:00-05:00'),{milliseconds:3600000,duration:'PT1H'});
 assert.deepEqual(run('schedule-occurrences','2024-02-28T12:00:00Z','P1D','3'),['2024-02-28T12:00:00.000Z','2024-02-29T12:00:00.000Z','2024-03-01T12:00:00.000Z']);
 assert.throws(()=>run('schedule-occurrences','2024-02-28T12:00:00Z','PT0S','2'),/positive/);
});

test('independent converter families are consistently dimensioned and reject invalid units',()=>{
 for(const [id,value,from,to,expected] of [
  ['bytes-convert','1024','KiB','MiB',1],['data-rate','8','Mbps','MB/s',1],
  ['temperature','32','F','C',0],['length-convert','36','in','yd',1],
  ['volume-convert','1','gal-imperial','L',4.54609],['mass-convert','16','oz','lb',1],
  ['area-convert','1','ha','m2',10000],['pressure-convert','1','atm','kPa',101.325],
  ['angle-convert','180','deg','rad',Math.PI],['energy-convert','1','kWh','J',3600000],
  ['speed-convert','36','km/h','m/s',10],
 ]){
  const out=run(id,value,from,to);assert.equal(out.unit,to);close(out.value,expected);
 }
 assert.throws(()=>run('bytes-convert','1','__proto__','B'),/Allowed units/);
 assert.throws(()=>run('speed-convert','NaN','m/s','mph'),/decimal/);
 assert.throws(()=>run('speed-convert','10\n','m/s','mph'),/decimal/);
});
