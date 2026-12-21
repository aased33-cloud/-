'use strict';
// Called only as an explicit, reviewed deployment step. Never runs at startup.
// Callers supply identities via a secure channel; they are not hard-coded here.
async function applyScopedAdminMigration(pool,{chiefEmployeeNo,candidateNames,apply=false}={}){
 if(apply!==true)throw Error('실제 권한 변경은 별도 승인 후 명시적으로 실행해야 합니다.');
 if(typeof chiefEmployeeNo!=='string'||!chiefEmployeeNo.trim()||!Array.isArray(candidateNames)||candidateNames.length!==5||candidateNames.some(x=>typeof x!=='string'||!x.trim())||new Set(candidateNames).size!==5)throw Error('총괄 계정과 서로 다른 관리자 후보 5명을 확인하세요.');
 const c=await pool.connect();try{
  await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(987651)');
  const rows=(await c.query('SELECT id,employee_no,name,role,active FROM employees ORDER BY id FOR UPDATE')).rows;
  const chiefs=rows.filter(x=>x.employee_no===chiefEmployeeNo&&x.active&&x.role==='admin');if(chiefs.length!==1)throw Error('활성 총괄 관리자 계정을 정확히 한 명 확인할 수 없습니다.');
  const candidates=candidateNames.map(name=>{const found=rows.filter(x=>x.name===name&&x.active);if(found.length!==1)throw Error('관리자 후보의 활성 직원 계정을 유일하게 확인할 수 없습니다.');return found[0]});
  if(new Set(candidates.map(x=>String(x.id))).size!==5)throw Error('관리자 후보 계정을 정확히 확인해 주세요.');
  await c.query('ALTER TABLE employees DROP CONSTRAINT IF EXISTS employees_role_check');
  await c.query("ALTER TABLE employees ADD CONSTRAINT employees_role_check CHECK (role IN ('employee','admin','workplace_admin'))");
  // A chief included in the candidates retains global administrator access.
  const ids=candidates.filter(x=>String(x.id)!==String(chiefs[0].id)).map(x=>x.id);
  await c.query("UPDATE employees SET role=CASE WHEN id=$1 THEN 'admin' WHEN id=ANY($2::bigint[]) THEN 'workplace_admin' ELSE 'employee' END WHERE role IN ('admin','workplace_admin') OR id=$1 OR id=ANY($2::bigint[])",[chiefs[0].id,ids]);
  const verify=(await c.query("SELECT count(*) FILTER (WHERE role='admin')::int AS chiefs,count(*) FILTER (WHERE role='workplace_admin')::int AS candidates FROM employees")).rows[0];
  if(verify.chiefs!==1||verify.candidates!==ids.length)throw Error('권한 변경 결과를 확인할 수 없습니다.');
  await c.query('COMMIT');return {chiefs:verify.chiefs,candidates:verify.candidates};
 }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
}
module.exports={applyScopedAdminMigration};
