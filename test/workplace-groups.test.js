'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {workplaceGroup,sameWorkplaceGroup}=require('../workplace-groups');
test('workplace groups respect the agreed manager visibility boundary',()=>{
 for(const workplace of ['하림','싱그린','정다운','중앙축산'])assert.equal(workplaceGroup(workplace),'harim');
 for(const workplace of ['동우','앤에프'])assert.equal(workplaceGroup(workplace),'dongwoo');
 assert.equal(sameWorkplaceGroup('싱그린','중앙축산'),true);
 assert.equal(sameWorkplaceGroup('동우','앤에프'),true);
 assert.equal(sameWorkplaceGroup('하림','동우'),false);
 for(const workplace of [null,undefined,'','미배치','기타']){assert.equal(workplaceGroup(workplace),null);assert.equal(sameWorkplaceGroup(workplace,workplace),false)}
});
test('manager permissions follow base assignment and reject unassigned or different groups',()=>{
 const {managerScope,mayManage}=require('../workplace-groups');
 const current=[{employee_id:1,workplace:'하림'},{employee_id:2,workplace:'중앙축산'},{employee_id:3,workplace:'앤에프'},{employee_id:4,workplace:'동우'}];
 const h=managerScope(current,1),d=managerScope(current,4),none=managerScope(current,99);
 assert.equal(mayManage(h,2),true);assert.equal(mayManage(h,3),false);
 assert.equal(mayManage(d,3),true);assert.equal(mayManage(d,1),false);
 assert.equal(mayManage(none,99),false);assert.equal(mayManage(none,1),false);
 const moved=[{employee_id:1,workplace:'동우'},...current.slice(1)];
 assert.equal(mayManage(managerScope(moved,1),3),true);
 assert.equal(mayManage(managerScope(moved,1),2),false);
 assert.equal(managerScope([...current,{employee_id:1,workplace:'동우'}],1).group,null);
 for(const base of ['싱그린','정다운','중앙축산','앤에프'])assert.equal(managerScope([{employee_id:1,workplace:base}],1).group,null);
});
