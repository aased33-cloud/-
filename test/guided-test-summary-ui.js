'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
for(const b of ['current'])test(b+' summary shows all permitted staff with night and holiday statuses',async()=>{
 const src=fs.readFileSync(path.join(__dirname,'..','public/app.js'),'utf8');const i=src.indexOf('async function summaryPage()'),j=src.indexOf('\n(async()=>',i);assert(i>=0&&j>i);
 const staff=[{id:1,name:'가',active:true},{id:2,name:'나',active:true}],nights=[{id:1,base:'하림',night_basis:'하림',night:'등록 완료',night_weeks:[{start:'2027-01-04',end:'2027-01-09',unavailable:true},{start:'2027-01-11',end:'2027-01-16',unavailable:false}]},{id:2,base:'동우',night_basis:'동우',night:'미확인',night_weeks:[{start:'2027-01-03',end:'2027-01-08',unavailable:false}]}];
 const nodes={};const el=s=>nodes[s]??=( {innerHTML:'',textContent:'',value:'',hidden:false,classList:{toggle(){}}} );
 const data={attendance:[],holiday:[{employee_id:1,holiday_date:'2027-01-02',status:'unavailable',night_status:'allowed'}]};
 const c=vm.createContext({user:{id:1,role:'admin'},month:'2027-01',view:'summary',summaryEmployee:'',summaryDate:'',employees:[],types:[],colors:{},api:async url=>url.includes('registration-status?')?{all_people:nights}:url.includes('employee-summary?')?data:url==='/api/employees'?staff:[{holiday_date:'2027-01-02'}],shell(){},monthControl:()=>'',bindMonth(){},document:{querySelector:el,querySelectorAll(){return []}},selectedEmployee:()=>el('#summary-employee').value,esc:x=>String(x),stamp:d=>d.toISOString().slice(0,10),dateMonth:d=>d.slice(0,7),fmtDate:d=>d.slice(5),statusLabel:{available:'근무 가능',unavailable:'근무 불가'},nightLabel:{allowed:'야간 가능',unavailable:'야간 불가'},duration(){return ''},detail(){},refresh(){},setTimeout,URL,Blob});
 vm.runInContext(src.slice(i,j),c);await vm.runInContext('summaryPage()',c);
 let html=el('#summary-availability').innerHTML;assert.match(html,/가 · 하림/);assert.match(html,/나 · 동우/);assert.match(html,/is-unavailable[^>]*>2027-01-04 ~ 2027-01-09/);assert.match(html,/is-unknown[^>]*>2027-01-03 ~ 2027-01-08 · 미확인/);assert.match(html,/is-unavailable[^>]*>2027-01-02/);assert.match(html,/2027-01-02 · 미등록/);
 el('#summary-tab-availability').onclick();assert.equal(el('#summary-availability-panel').hidden,false);assert.equal(el('#summary-attendance-panel').hidden,true);
 el('#summary-employee').value='2';el('#summary-employee').onchange();html=el('#summary-availability').innerHTML;assert.match(html,/나 · 동우/);assert.doesNotMatch(html,/가 · 하림/);
});
