'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
for(const b of ['current'])test(b+' guided administrators cannot change employee but proxy remains available after finishing',async()=>{
 const s=fs.readFileSync(path.join(__dirname,'..','public/app.js'),'utf8'),i=s.indexOf('async function registrationTarget()'),j=s.indexOf('\nasync function registrationNightPage()',i);assert(i>=0&&j>i);
 const list=[{id:1,name:'관리자',employee_no:'001',active:true},{id:2,name:'직원',employee_no:'002',active:true}];
 const ctx=vm.createContext({guidedFlow:{},user:{id:1,role:'admin'},employees:[],holidayEmployee:'2',api:async()=>list,esc:String,document:{querySelector:()=>null}});
 vm.runInContext(s.slice(i,j),ctx);
 assert.equal(await vm.runInContext('registrationTarget()',ctx),'1');const html=vm.runInContext('registrationEmployeePicker("1")',ctx);assert.match(html,/disabled/);assert.match(html,/관리자/);
 ctx.guidedFlow=null;assert.equal(await vm.runInContext('registrationTarget()',ctx),'2');assert.doesNotMatch(vm.runInContext('registrationEmployeePicker("2")',ctx),/disabled/);
});
