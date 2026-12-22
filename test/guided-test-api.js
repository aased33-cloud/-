'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
for(const b of ['current'])test(b+' guided state validates stages, preserves account isolation and recovers across devices',async()=>{
 const attach=require(path.join(__dirname,'..','workplace-routes.js')),routes={};
 const state={progress:{},attendance:{},holidayCount:2,holidayPrefs:{},base:'하림',periodOpen:true,weekSelection:{}};
 const k=(id,month)=>id+':'+month.slice(0,7);
 const client={release(){},async query(sql,args=[]){
  if(['BEGIN','COMMIT','ROLLBACK'].includes(sql)||sql.includes('pg_advisory_xact_lock'))return {rows:[],rowCount:0};
  if(sql.startsWith("SELECT 1 FROM attendance_registration_progress WHERE employee_id=$1 AND month<>"))return {rows:[],rowCount:0};
  if(sql.startsWith('SELECT no_attendance,night_confirmed,flow_stage')){const p=state.progress[k(args[0],args[1])];return {rows:p?[{...p}]:[]}}
  if(sql.startsWith('SELECT count(*)::int AS total FROM attendance'))return {rows:[{total:state.attendance[k(args[0],args[1])]||0}]};
  if(sql.startsWith('SELECT count(*)::int AS total,count(p.holiday_id)'))return {rows:[{total:state.holidayCount,registered:state.holidayPrefs[k(args[1],args[0])]||0}]};
  if(sql.startsWith('SELECT workplace FROM monthly_workplace_assignments'))return {rows:state.base?[{workplace:state.base}]:[]};
  if(sql.startsWith('SELECT blocked FROM employee_night_exclusions'))return {rows:[]};
  if(sql.startsWith('SELECT workplace,confirmed_harim'))return {rows:[]};
  if(sql.startsWith('SELECT kind,start_date::text AS start_date'))return {rows:['attendance','holiday'].map(kind=>({kind,start_date:'2000-01-01',deadline_date:state.periodOpen?'2099-12-31':'2001-01-01'}))};
  if(sql.startsWith('SELECT week_start::text AS week_start FROM night_unavailable_weeks'))return {rows:(state.weekSelection[args[0]]||[]).map(week_start=>({week_start}))};
  if(sql.startsWith('SELECT month::text AS month,flow_stage AS stage')){const item=Object.entries(state.progress).find(([key,p])=>key.startsWith(args[0]+':')&&p.flow_stage&&p.flow_stage!=='completed');return {rows:item?[{month:item[0].split(':')[1]+'-01',stage:item[1].flow_stage}]:[]}};
  if(sql.startsWith('INSERT INTO attendance_registration_progress')&&sql.includes('flow_stage')){const key=k(args[1],args[0]);state.progress[key]={...(state.progress[key]||{}),flow_stage:'attendance'};return {rows:[],rowCount:1}};
  if(sql.startsWith('UPDATE attendance_registration_progress SET flow_stage=$3')){state.progress[k(args[0],args[1])].flow_stage=args[2];return {rows:[],rowCount:1}};
  if(sql.startsWith("UPDATE attendance_registration_progress SET flow_stage='completed'")){state.progress[k(args[0],args[1])].flow_stage='completed';return {rows:[],rowCount:1}};
  throw Error('unrecognised '+sql)
 }};
 const pool={query:(...args)=>client.query(...args),connect:async()=>client};
 const app={get:(u,...f)=>routes['GET '+u]=f,post:(u,...f)=>routes['POST '+u]=f,put:(u,...f)=>routes['PUT '+u]=f,delete(){}},pass=(req,res,next)=>next(),wrap=fn=>async(req,res)=>fn(req,res);
 attach(app,pool,pass,pass,wrap,pass);
 async function call(method,url,id,body={}){const req={user:{id,role:'employee'},query:{month:'2027-01'},body:{month:'2027-01',...body},method},res={code:200,status(x){this.code=x;return this},set(){return this},json(x){this.body=x;return this}};await routes[method+' '+url].at(-1)(req,res);return res}
 let x=await call('GET','/api/registration-flow',1);assert.equal(x.body.needs_registration,true);state.base='앤에프';x=await call('GET','/api/registration-flow',1);assert.equal(x.body.inputs.nightTarget,true);state.base=null;x=await call('GET','/api/registration-flow',1);assert.equal(x.body.inputs.nightTarget,null);state.base='하림';
 x=await call('POST','/api/registration-flow/start',1);assert.equal(x.body.stage,'attendance');
 x=await call('PUT','/api/registration-flow/stage',1,{stage:'holiday'});assert.equal(x.code,409);
 state.progress['1:2027-01'].no_attendance=true;
 x=await call('PUT','/api/registration-flow/stage',1,{stage:'holiday'});assert.equal(x.body.stage,'holiday');
 x=await call('GET','/api/registration-flow/active',1);assert.equal(x.body.stage,'holiday');
 x=await call('GET','/api/registration-flow/active',2);assert.equal(x.body.active,false);
 x=await call('PUT','/api/registration-flow/stage',1,{stage:'review'});assert.equal(x.code,409);
 state.holidayPrefs['1:2027-01']=2;state.periodOpen=false;
 x=await call('POST','/api/registration-flow/start',1);assert.equal(x.body.stage,'holiday');
 x=await call('POST','/api/registration-flow/start',2);assert.equal(x.code,403);
 x=await call('PUT','/api/registration-flow/stage',1,{stage:'night'});assert.equal(x.body.stage,'night');
 x=await call('PUT','/api/registration-flow/stage',1,{stage:'review'});assert.equal(x.code,409);
 state.progress['1:2027-01'].night_confirmed=true;
 x=await call('PUT','/api/registration-flow/stage',1,{stage:'review'});assert.equal(x.body.stage,'review');
 x=await call('POST','/api/registration-flow/finish',1);assert.equal(x.body.ok,true);
 x=await call('GET','/api/registration-flow/active',1);assert.equal(x.body.active,false);
});
