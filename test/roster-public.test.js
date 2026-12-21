'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{publicRoster}=require('../roster-public');
test('all employees can see roster attendance times and notes without employee numbers',()=>{
 const input={month:'2027-01',issues:[{message:'민감한 정보'}],warnings:[],days:[{date:'2027-01-04',weekday:1,places:{하림:[{name:'예시',employee_id:1,employee_no:'EMPLOYEE-NO-123',workplace:'하림',base:'하림',shift:'주간',attendance:'출장 09:00~13:00',attendanceDetails:[{id:55,type:'출장',start_time:'09:00',end_time:'13:00',note:'SECRET-NOTE'}]}]}}]};
 const out=publicRoster(input),entry=out.days[0].places.하림[0],serialized=JSON.stringify(out);
 assert.equal(entry.name,'예시');assert.equal(entry.attendanceDetails[0].type,'출장');assert.equal(entry.fourHour,true);
 assert.equal(entry.attendanceDetails[0].note,'SECRET-NOTE');assert.equal(entry.attendanceDetails[0].start_time,'09:00');for(const secret of ['EMPLOYEE-NO-123','employee_id','employee_no','issues'])assert.equal(serialized.includes(secret),false);
});
test('group managers get edit details only for their current group',()=>{
 const {managerRoster}=require('../roster-public');const roster={month:'2027-01',days:[{date:'2027-01-04',places:{하림:[{name:'가상가',employee_id:1,employee_no:'A01',workplace:'하림',attendanceDetails:[{type:'연차',note:'허용'}]}],동우:[{name:'가상나',employee_id:2,employee_no:'B02',workplace:'동우',attendanceDetails:[{type:'출장',note:'비공개'}]}]}}],issues:[{employee_id:1,message:'허용'},{employee_id:2,message:'비공개'}],warnings:[{workplace:'동우',type:'비공개'},{workplace:'하림',type:'확인'}]};
 const result=managerRoster(roster,{group:'harim',employeeIds:['1']});assert.equal(result.days[0].places.하림[0].editable,true);const other=result.days[0].places.동우[0];assert.equal(other.name,'가상나');assert.equal(other.attendanceDetails[0].type,'출장');assert.equal(other.employee_id,undefined);assert.equal(other.employee_no,undefined);assert.equal(other.attendanceDetails[0].note,'비공개');assert.equal(result.issues.length,1);assert.equal(result.warnings.length,1);
});
test('manager workbook preserves existing schedule and attendance duration formatting',async()=>{
 const {managerRoster}=require('../roster-public'),{makeWorkbook}=require('../monthly-workbook'),ExcelJS=require('exceljs');
 const days=[{date:'2026-12-01',weekday:2,places:{하림:[{name:'가상하림',employee_id:1,workplace:'하림',shift:'주간',attendanceDetails:[{type:'외출',start_time:'10:00',end_time:'11:00',note:'개인비고1'}]}],싱그린:[],정다운:[],중앙축산:[],동우:[{name:'가상동우',employee_id:2,workplace:'동우',shift:'주간',attendanceDetails:[{type:'출장',start_time:'09:00',end_time:'13:00',note:'개인비고2'}]}],앤에프:[]}}];
 const data=managerRoster({month:'2026-12',days},{group:'harim',employeeIds:['1']});const bytes=await makeWorkbook(data),wb=new ExcelJS.Workbook();await wb.xlsx.load(bytes);const values=[];for(const sheet of wb.worksheets)sheet.eachRow(row=>row.eachCell(cell=>{if(cell.value!=null)values.push(typeof cell.value==='object'?JSON.stringify(cell.value):String(cell.value))}));const all=values.join('|');assert(all.includes('가상하림'));assert(all.includes('가상동우'));assert(all.includes('출장'));assert(!all.includes('개인비고2'));assert(!all.includes('09:00~13:00'));assert(all.includes('출장 4h'));const other=data.days[0].places.동우[0];assert.equal(require('../public/roster-layout').color(other),'leave');
});
