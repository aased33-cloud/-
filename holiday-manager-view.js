'use strict';
const {workplaceGroup,mayManage}=require('./workplace-groups');
function managerHolidayView(data,scope){
 const place=w=>workplaceGroup(w)===scope?.group,employee=id=>id==null||mayManage(scope,id),harim=scope?.group==='harim';
 const byEmployee=arr=>(arr||[]).filter(x=>employee(x.employee_id)&&x.employee_id!=null);
 const byPlace=arr=>(arr||[]).filter(x=>place(x.workplace));
 const assignments=byPlace(data.assignments).filter(x=>employee(x.employee_id)&&(!x.external_id||harim));
 const bySlot=obj=>Object.fromEntries(Object.entries(obj||{}).filter(([key])=>place(key.split('|')[1])));
 const candidates=Object.fromEntries(Object.entries(bySlot(data.candidates)).map(([key,items])=>[key,items.filter(x=>x.type==='staff'?mayManage(scope,x.id):x.type==='external'&&harim)]));
 return {month:data.month,dates:data.dates,staff:(data.staff||[]).filter(x=>mayManage(scope,x.id)),preferences:byEmployee(data.preferences),external:harim?data.external:[],inactiveExternal:harim?data.inactiveExternal:[],externalAvailability:harim?data.externalAvailability:[],requirements:byPlace(data.requirements),assignments,weeklyAssignments:byPlace(data.weeklyAssignments).filter(x=>employee(x.employee_id)),weekly:byPlace(data.weekly).filter(x=>employee(x.employee_id)),overrides:byPlace(data.overrides).filter(x=>employee(x.employee_id)),attendance:byEmployee(data.attendance),support:byPlace(byEmployee(data.support)),exclusions:byEmployee(data.exclusions),restrictions:byEmployee(data.restrictions),unavailableWeeks:byEmployee(data.unavailableWeeks),externalTarget:harim?data.externalTarget:0,workplaces:(data.workplaces||[]).filter(place),shifts:data.shifts,defaults:bySlot(data.defaults),candidates,conflicts:byPlace(data.conflicts).filter(x=>employee(x.employee_id)&&(!x.external_id||harim))};
}
module.exports={managerHolidayView};
