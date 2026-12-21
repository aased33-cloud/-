'use strict';
// 월별 기본 작업장 명칭만 허용하고, 알 수 없는 값은 권한을 주지 않는다.
const GROUPS=Object.freeze({
 harim:Object.freeze(['하림','싱그린','정다운','중앙축산']),
 dongwoo:Object.freeze(['동우','앤에프'])
});
function workplaceGroup(workplace){
 for(const [group,workplaces] of Object.entries(GROUPS))if(workplaces.includes(workplace))return group;
 return null;
}
function sameWorkplaceGroup(first,second){
 const group=workplaceGroup(first);return group!==null&&group===workplaceGroup(second);
}
module.exports={GROUPS,workplaceGroup,sameWorkplaceGroup};

// 호출자가 전달한 같은 기준 월의 기본 배치에서만 권한 대상을 만든다.
// 지원 배치나 주별 담당은 기본 소속을 변경하지 않는다.
function managerScope(assignments,managerId){
 const rows=Array.isArray(assignments)?assignments:[];
 const own=rows.filter(row=>String(row.employee_id)===String(managerId));
 if(own.length!==1)return {group:null,employeeIds:[]};
 const workplace=own[0].workplace;
 const group=workplace==='하림'?'harim':workplace==='동우'?'dongwoo':null;
 if(!group)return {group:null,employeeIds:[]};
 const employeeIds=rows.filter(row=>workplaceGroup(row.workplace)===group).map(row=>String(row.employee_id));
 return {group,employeeIds};
}
function mayManage(scope,employeeId){return !!scope?.group&&scope.employeeIds.includes(String(employeeId))}
module.exports.managerScope=managerScope;
module.exports.mayManage=mayManage;

async function loadManagerScope(pool,managerId,today){
 const month=String(today).slice(0,7)+'-01';
 const {rows}=await pool.query('SELECT employee_id,workplace FROM monthly_workplace_assignments WHERE month=$1::date',[month]);
 return managerScope(rows,managerId);
}
module.exports.loadManagerScope=loadManagerScope;
