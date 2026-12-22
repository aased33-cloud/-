'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
for(const branch of ['current']) test(branch+' registration status preserves missing-only result while exposing scoped employee weeks',async()=>{
 const attach=require(path.join(__dirname,'..','workplace-routes.js')),handlers={};
 const rows=[
  {id:1,name:'가',employee_no:'1',base:'하림',extra_workplace:null,blocked:false,no_attendance:true,night_confirmed:true,attendance_count:0,holiday_count:2},
  {id:2,name:'나',employee_no:'2',base:'동우',extra_workplace:null,blocked:false,no_attendance:false,night_confirmed:false,attendance_count:0,holiday_count:0},
  {id:3,name:'다',employee_no:'3',base:'하림',extra_workplace:null,blocked:true,no_attendance:true,night_confirmed:false,attendance_count:0,holiday_count:2}
 ];
 const pool={query:async(sql)=>{if(sql.includes('SELECT e.id,e.name,e.employee_no,w.workplace AS base'))return {rows};if(sql.includes('SELECT count(*)::int AS total FROM holiday_dates'))return {rows:[{total:2}]};if(sql.includes('SELECT employee_id,workplace,week_start::text'))return {rows:[{employee_id:1,workplace:'하림',week_start:'2027-01-04'},{employee_id:2,workplace:'동우',week_start:'2027-01-03'}]};if(sql.includes('SELECT employee_id,workplace FROM monthly_night_registration_targets'))return {rows:[]};throw Error(sql)}};
 const app={get:(url,...f)=>handlers['GET '+url]=f,put(){},post(){},delete(){}};
 const pass=(req,res,next)=>next(),wrap=fn=>(req,res)=>fn(req,res);
 attach(app,pool,pass,pass,wrap,pass);
 async function go(role,ids){const req={user:{role},scope:{group:'harim',employeeIds:ids},query:{month:'2027-01'},body:{}},res={json(x){this.body=x;return x},status(c){this.code=c;return this}};const f=handlers['GET /api/registration-status'].at(-1);await f(req,res);return res.body}
 const admin=await go('admin',[]);assert.equal(admin.all_people.length,3);assert.deepEqual(admin.people.map(x=>x.id),[2]);let a=admin.all_people.find(x=>x.id===1),d=admin.all_people.find(x=>x.id===2),z=admin.all_people.find(x=>x.id===3);
 assert.equal(a.night_basis,'하림');assert(a.night_weeks.some(w=>w.start==='2027-01-04'&&w.end==='2027-01-09'&&w.unavailable));assert(d.night_weeks.some(w=>w.start==='2027-01-03'&&w.end==='2027-01-08'&&w.unavailable));assert.equal(z.night_blocked,true);assert.deepEqual(z.night_weeks,[]);
 const scope=await go('workplace_admin',['1']);assert.deepEqual(scope.all_people.map(x=>x.id),[1]);assert.equal(scope.people.length,0);
});
