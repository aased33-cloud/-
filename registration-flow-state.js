'use strict';
// This module is independent of the database and can be checked with synthetic data.
const STAGES=Object.freeze(['attendance','holiday','night','review']);
function attendanceReady(s){return Number(s.attendanceCount)>0||s.noAttendance===true}
function holidaysReady(s){return Number(s.holidayCount)===0||Number(s.holidaysRegistered)>=Number(s.holidayCount)}
function nightReady(s){if(s.nightTarget!==true&&s.nightTarget!==false)return false;return s.nightTarget===false||s.nightConfirmed===true||Number(s.unavailableWeekCount)>0}
function nextStage(current,s){
 if(current==='attendance')return attendanceReady(s)?{ok:true,stage:'holiday'}:{ok:false,error:'근태를 등록하거나 등록할 근태 없음을 선택해 주세요.'};
 if(current==='holiday'){
  if(!holidaysReady(s))return {ok:false,error:'휴일근무 가능 여부를 확인해 주세요.'};
  if(s.nightTarget===null)return {ok:false,error:'기본 작업장이 배치되지 않았습니다. 관리자에게 문의해 주세요.'};
  return {ok:true,stage:s.nightTarget?'night':'review'};
 }
 if(current==='night')return nightReady(s)?{ok:true,stage:'review'}:{ok:false,error:'불가능한 주를 선택하거나 불가능한 주 없음을 확인해 주세요.'};
 return {ok:false,error:'등록 단계를 확인해 주세요.'};
}
function readyToFinish(s){return attendanceReady(s)&&holidaysReady(s)&&nightReady(s)}
module.exports={STAGES,attendanceReady,holidaysReady,nightReady,nextStage,readyToFinish};
