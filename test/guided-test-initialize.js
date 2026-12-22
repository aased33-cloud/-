'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
for(const b of ['current'])test(b+' default holiday initialization inserts only missing days and enforces scope',async()=>{
 const attach=require(path.join(__dirname,'..','extra-routes.js')),routes={},prefs=new Map([['1:2',{status:'unavailable',night:'allowed',note:'keep'}]]),dates=[1,2,3],log=[],late={closed:false,active:false};
 const c={release(){},async query(sql,args=[]){log.push(sql);if(['BEGIN','COMMIT','ROLLBACK'].includes(sql)||sql.includes('pg_advisory_xact_lock'))return {rows:[],rowCount:0};if(sql.startsWith('SELECT start_date::text AS start_date'))return {rows:[{start_date:'2000-01-01',deadline_date:late.closed?'2001-01-01':'2099-12-31'}]};if(sql.startsWith('SELECT 1 FROM attendance_registration_progress'))return {rowCount:late.active?1:0,rows:[]};if(sql.startsWith('SELECT id FROM employees'))return {rowCount:1,rows:[{id:args[0]}]};if(sql.startsWith('INSERT INTO holiday_preferences')){assert.match(sql,/ON CONFLICT\(holiday_id,employee_id\) DO NOTHING/);let n=0;for(const d of dates){const k=d+':'+args[1];if(!prefs.has(k)){prefs.set(k,{status:'available',night:'allowed',note:''});n++}}return {rowCount:n,rows:[]}}throw Error('unexpected SQL '+sql)}};
 const pool={connect:async()=>c,query:(...a)=>c.query(...a)},pass=(q,r,n)=>n(),wrap=f=>async(q,r)=>f(q,r);
 const app={put:(u,...f)=>routes['PUT '+u]=f,get(){},post(){},delete(){},patch(){}};attach(app,pool,pass,pass,wrap);
 async function call(role,id,target){const req={user:{id,role},scope:{group:'harim',employeeIds:['2']},query:{},body:{month:'2027-01',employee_id:target}},res={code:200,status(v){this.code=v;return this},json(v){this.body=v;return this}};await routes['PUT /api/holiday-preferences/initialize'].at(-1)(req,res);return res}
 let r=await call('admin',1,2);assert.equal(r.body.created,2);assert.deepEqual(prefs.get('1:2'),{status:'unavailable',night:'allowed',note:'keep'});
 r=await call('admin',1,2);assert.equal(r.body.created,0);
 r=await call('workplace_admin',1,9);assert.equal(r.code,403);
 r=await call('employee',2,9);assert.equal(r.body.created,0);assert(!prefs.has('2:9'));late.closed=true;r=await call('employee',2,2);assert.equal(r.code,403);late.active=true;r=await call('employee',2,2);assert.equal(r.body.created,0);
});
