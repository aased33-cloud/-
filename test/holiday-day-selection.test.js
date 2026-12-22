'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict'),test=require('node:test');
const source=fs.readFileSync(path.join(__dirname,'../public/app.js'),'utf8');
const from=source.indexOf('async function holidayPage(){'),end=source.indexOf('\n render();\n}',from);
assert.ok(from>=0&&end>from);
const code=source.slice(from,end+'\n render();\n}'.length);
function node(){return {innerHTML:'',textContent:'',value:'',open:false,disabled:false,addEventListener(){}}}
async function setup(role='employee'){
 const holidayDates=[{id:1,holiday_date:'2027-01-02',label:'토요일'},{id:2,holiday_date:'2027-01-09',label:'토요일'}];
 const initial=[{holiday_id:2,employee_id:'2',status:'unavailable',night_status:'allowed',note:'기존 기록'}];
 let stored=structuredClone(initial),requests=[],fail=false;
 const ids=['#holiday-bulk-feedback','#holiday-rows','#holiday-night-count','#holiday-night-rows','#holiday-night-settings','#holiday-all',...role==='admin'?['#holiday-employee']:[]];
 const nodes=Object.fromEntries(ids.map(i=>[i,node()]));if(nodes['#holiday-employee'])nodes['#holiday-employee'].value='2';
 const clickables={day:[],night:[],retry:[]};
 function fill(kind,html){
  let re=new RegExp('data-holiday-'+kind+'="([^"]+)"(?: data-value="([^"]+)")?','g');return Array.from(html.matchAll(re),m=>({...node(),dataset:{['holiday'+kind[0].toUpperCase()+kind.slice(1)]:m[1],value:m[2]}}));
 }
 for(const [id,kind] of [['#holiday-rows','day'],['#holiday-night-rows','night']]){
  let html='';Object.defineProperty(nodes[id],'innerHTML',{get:()=>html,set:v=>{html=v;clickables[kind]=fill(kind,v);clickables.retry=fill('retry',nodes['#holiday-rows'].innerHTML+nodes['#holiday-night-rows'].innerHTML);}});
 }
 const doc={querySelector(s){if(nodes[s])return nodes[s];const m=s.match(/^\[data-holiday-(day|night|retry)="([^"]+)"\]$/);return m?clickables[m[1]].find(x=>Object.values(x.dataset).includes(m[2])):null},querySelectorAll(s){if(s==='[data-holiday-day]')return clickables.day;if(s==='[data-holiday-night]')return clickables.night;if(s==='[data-holiday-retry]')return clickables.retry;if(s.includes('data-holiday-feedback'))return [];return [...clickables.day,...clickables.night,...clickables.retry,nodes['#holiday-all'],...nodes['#holiday-employee']?[nodes['#holiday-employee']]:[]]}};
 const context=vm.createContext({guidedFlow:null,month:'2027-01',view:'registration-holiday',user:{id:role==='admin'?1:2,role},holidayEmployee:'2',employees:[],seoulToday:()=> '2026-12-18',esc:String,monthControl:()=>'',registrationSteps:()=>'',shell:()=>{},bindMonth:()=>{},bindRegistrationSteps:()=>{},document:doc,confirm:()=>true,api:async(url,opts)=>{
  if(!opts){if(url.startsWith('/api/holidays?'))return holidayDates;if(url.startsWith('/api/holiday-preferences?'))return structuredClone(stored);if(url.startsWith('/api/deadlines?'))return {holiday_start:'2026-12-01',holiday:'2026-12-31'};if(url==='/api/employees')return [{id:1,active:true},{id:2,active:true}];}
  requests.push({url,method:opts.method,body:opts.body?JSON.parse(opts.body):null});if(fail){fail=false;throw Error('test failure')}
  if(opts.method==='PUT'&&url.endsWith('/bulk-available')){stored=holidayDates.map(h=>({holiday_id:h.id,employee_id:'2',status:'available',night_status:'allowed',note:''}));return {ok:true}}
  const id=Number(url.split('/').pop().split('?')[0]);stored=stored.filter(x=>x.holiday_id!==id);if(opts.method==='PUT')stored.push({holiday_id:id,...JSON.parse(opts.body)});return {ok:true};
 }});
 vm.runInContext(code,context);await vm.runInContext('holidayPage()',context);
 const click=async(kind,id,value)=>{const key='holiday'+kind[0].toUpperCase()+kind.slice(1);const el=clickables[kind].find(x=>x.dataset[key]===String(id)&&(value===undefined||value===x.dataset.value));assert.ok(el,'button exists: '+kind+id+value);el.onclick();await new Promise(setImmediate);};
 return {click,nodes,requests,get stored(){return stored},setFail:()=>{fail=true}};
}
test('day changes sync night while separate night overrides and previous data remain intact',async()=>{
 for(const role of ['employee','admin']){
  const t=await setup(role);assert.equal(t.requests.length,0);assert.equal(t.stored[0].night_status,'allowed');
  await t.click('day',1,'unavailable');assert.deepEqual(t.requests.at(-1).body,{employee_id:'2',status:'unavailable',night_status:'unavailable',note:''});
  assert.match(t.nodes['#holiday-night-count'].textContent,/야간 불가 1일/);
  await t.click('night',1,'allowed');assert.equal(t.requests.at(-1).body.status,'unavailable');assert.equal(t.requests.at(-1).body.night_status,'allowed');
  await t.click('night',1,'unavailable');assert.equal(t.requests.at(-1).body.night_status,'unavailable');
  await t.click('day',1,'available');assert.equal(t.requests.at(-1).body.night_status,'allowed');
  await t.click('night',1,'unavailable');assert.equal(t.requests.at(-1).body.status,'available');
  await t.click('day',1,'unavailable');assert.equal(t.requests.at(-1).body.night_status,'unavailable');
  assert.equal(t.stored.find(x=>x.holiday_id===2).night_status,'allowed');
  t.setFail();await t.click('day',1,'available');assert.match(t.nodes['#holiday-rows'].innerHTML,/저장 실패/);
  assert.equal(t.stored.find(x=>x.holiday_id===1).status,'unavailable');
  await t.click('retry',1);assert.equal(t.stored.find(x=>x.holiday_id===1).status,'available');assert.equal(t.stored.find(x=>x.holiday_id===1).night_status,'allowed');
  await t.click('day',1,'available');assert.equal(t.requests.at(-1).method,'DELETE');
 }
});

