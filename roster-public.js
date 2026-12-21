'use strict';
const {hasFourHourAttendance}=require('./public/roster-layout');
// 직원 전체 조회에는 근무표 구성에 필요한 정보만 제공한다.
function publicRoster(roster){
 const days=(roster.days||[]).map(day=>({date:day.date,weekday:day.weekday,holiday:day.holiday,holidayLabel:day.holidayLabel,isPublicHoliday:day.isPublicHoliday,places:Object.fromEntries(Object.entries(day.places||{}).map(([workplace,entries])=>[workplace,entries.map(entry=>({name:entry.name,workplace:entry.workplace,base:entry.base,shift:entry.shift,slot:entry.slot,support:!!entry.support,annotationOnly:!!entry.annotationOnly,absenceOnly:!!entry.absenceOnly,destination:entry.destination||null,fridaySpecial:!!entry.fridaySpecial,attendanceDetails:(entry.attendanceDetails||[]).map(a=>({type:a.type,start_date:a.start_date,end_date:a.end_date,start_time:a.start_time,end_time:a.end_time,note:a.note||''})),fourHour:hasFourHourAttendance(entry.attendanceDetails)}))]))}));
 return {month:roster.month,days};
}
module.exports={publicRoster};

function managerRoster(roster,scope){
 const {mayManage,workplaceGroup}=require('./workplace-groups');
 const safe=publicRoster(roster),allowedPlace=place=>workplaceGroup(place)===scope?.group;
 for(let i=0;i<safe.days.length;i++)for(const [place,entries] of Object.entries(safe.days[i].places)){
  const originals=roster.days[i].places[place]||[];
  for(let j=0;j<entries.length;j++)if(allowedPlace(place)&&originals[j]?.employee_id&&mayManage(scope,originals[j].employee_id))entries[j]={...originals[j],editable:true};
 }
 const allowedIssue=x=>x.employee_id?mayManage(scope,x.employee_id):x.workplace?allowedPlace(x.workplace):false;
 // 작업장을 특정할 수 없는 오류도 숨기지 않는다. 원문에는 다른 그룹의
 // 개인정보가 포함될 수 있어 총괄 확인을 안내하는 공통 문구만 전달한다.
 safe.issues=(roster.issues||[]).flatMap(x=>allowedIssue(x)?[x]:!x.employee_id&&!x.workplace?[{type:x.type,date:x.date,message:'배치 확인이 필요합니다. 총괄 관리자에게 문의하세요.'}]:[]);
 safe.warnings=(roster.warnings||[]).filter(x=>x.workplace&&allowedPlace(x.workplace));
 return safe;
}
module.exports.managerRoster=managerRoster;
