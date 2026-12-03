'use strict';
// Presentation-independent registration statuses.
function registrationStatus({attendanceCount,noAttendance,holidayCount,registeredHolidayCount,nightTarget,nightConfirmed,unavailableWeekCount}){
 const attendance=attendanceCount>0?'등록 완료':noAttendance?'일정 없음':'미등록';
 const holiday=holidayCount===0?'휴일 없음':registeredHolidayCount===0?'미등록':registeredHolidayCount>=holidayCount?'등록 완료':'일부 미등록';
 const night=!nightTarget?'대상 아님':nightConfirmed||unavailableWeekCount>0?'등록 완료':'미확인';
 return {attendance,holiday,night,incomplete:attendance==='미등록'||holiday==='미등록'||holiday==='일부 미등록'||night==='미확인'};
}
module.exports={registrationStatus};
