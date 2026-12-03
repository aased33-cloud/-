'use strict';
const {seoulDate,validDate,months}=require('./rules');
const {lockPeriods}=require('./period-locks');
const {registrationStatus}=require('./registration-status');
const WORKPLACES=['하림','싱그린','정다운','동우','앤에프','중앙축산'];
const monthOK=m=>/^\d{4}-(0[1-9]|1[0-2])$/.test(m||'');
function nightWeeks(month,workplace){
 const [y,m]=month.split('-').map(Number),first=new Date(Date.UTC(y,m-1,1)),last=new Date(Date.UTC(y,m,0));
 const startDay=workplace==='동우'?0:1,offset=(first.getUTCDay()-startDay+7)%7;
 let day=new Date(Date.UTC(y,m-1,1-offset));const out=[];
 while(day<=last){const end=new Date(day);end.setUTCDate(end.getUTCDate()+5);if(end>=first)out.push({start:day.toISOString().slice(0,10),end:end.toISOString().slice(0,10)});day.setUTCDate(day.getUTCDate()+7)}
 return out;
}
function previousMonth(month){const [y,m]=month.split('-').map(Number);return new Date(Date.UTC(y,m-2,1)).toISOString().slice(0,7)}
module.exports=function attachWorkplaces(app,pool,user,admin,wrap){
 const validateMonth=(req,res)=>{const m=String(req.query.month||req.body?.month||'');if(!monthOK(m)){res.status(400).json({error:'월을 확인하세요.'});return null}return m};
 const lock=async(c,m)=>c.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',['monthly-workplaces-v1',m]);
 async function registrationOpen(c,req,month){
  if(req.user.role==='admin')return true;
  const p=(await c.query("SELECT start_date::text s,deadline_date::text d FROM monthly_deadlines WHERE kind='attendance' AND month=$1::date",[month+'-01'])).rows[0];
  return !!p?.s&&seoulDate()>=p.s&&seoulDate()<=p.d;
 }
 async function nightContext(c,employeeId,month){
  const a=(await c.query('SELECT workplace FROM monthly_workplace_assignments WHERE month=$1::date AND employee_id=$2',[month+'-01',employeeId])).rows[0];
  const blocked=(await c.query('SELECT blocked FROM employee_night_exclusions WHERE employee_id=$1',[employeeId])).rows[0]?.blocked||false;
  const legacyWorkplace=a?.workplace?(a.workplace==='동우'||a.workplace==='앤에프'?'동우':'하림'):null;
  const extra=(await c.query('SELECT workplace,confirmed_harim,confirmed_dongwoo FROM monthly_night_registration_targets WHERE month=$1::date AND employee_id=$2 AND enabled=true',[month+'-01',employeeId])).rows[0];
  const workplace=extra?.workplace||(['하림','동우'].includes(a?.workplace)?a.workplace:null);
  return {workplace,blocked,baseWorkplace:a?.workplace||null,extraTarget:!!extra,extraConfirmed:!!(extra?.workplace==='하림'?extra.confirmed_harim:extra?.confirmed_dongwoo),legacyWorkplace};
 }
 const targetEmployee=async(req,res)=>{
  const raw=req.method==='GET'?req.query.employee_id:req.body?.employee_id;
  if(raw===undefined||raw===null||raw==='')return req.user.id;
  const id=Number(raw);
  if(!Number.isSafeInteger(id)||id<1){res.status(400).json({error:'직원을 확인하세요.'});return null}
  if(req.user.role!=='admin'&&id!==Number(req.user.id)){res.status(403).json({error:'본인 정보만 조회하거나 수정할 수 있습니다.'});return null}
  if(!(await pool.query('SELECT id FROM employees WHERE id=$1 AND active=true',[id])).rowCount){res.status(400).json({error:'활성 직원을 선택하세요.'});return null}
  return id;
 };
 app.get('/api/registration-status',user,admin,wrap(async(req,res)=>{
  const month=validateMonth(req,res);if(!month)return;const d=month+'-01';
  const [staff,holidays,weeks,extra]=await Promise.all([
   pool.query(`SELECT e.id,e.name,e.employee_no,w.workplace AS base,t.workplace AS extra_workplace,t.confirmed_harim,t.confirmed_dongwoo,COALESCE(x.blocked,false) AS blocked,COALESCE(p.no_attendance,false) AS no_attendance,COALESCE(p.night_confirmed,false) AS night_confirmed,COALESCE(att.total,0)::int AS attendance_count,COALESCE(hp.total,0)::int AS holiday_count FROM employees e LEFT JOIN (SELECT employee_id,count(*)::int AS total FROM attendance WHERE start_date < ($1::date+interval '1 month') AND end_date >= $1::date GROUP BY employee_id) att ON att.employee_id=e.id LEFT JOIN (SELECT p.employee_id,count(*)::int AS total FROM holiday_preferences p JOIN holiday_dates h ON h.id=p.holiday_id WHERE h.excluded=false AND h.holiday_date >= $1::date AND h.holiday_date < ($1::date+interval '1 month') GROUP BY p.employee_id) hp ON hp.employee_id=e.id LEFT JOIN monthly_workplace_assignments w ON w.employee_id=e.id AND w.month=$1::date LEFT JOIN monthly_night_registration_targets t ON t.employee_id=e.id AND t.month=$1::date AND t.enabled=true LEFT JOIN employee_night_exclusions x ON x.employee_id=e.id LEFT JOIN attendance_registration_progress p ON p.employee_id=e.id AND p.month=$1::date WHERE e.active=true ORDER BY e.name,e.employee_no`,[d]),
   pool.query(`SELECT count(*)::int AS total FROM holiday_dates WHERE excluded=false AND holiday_date >= $1::date AND holiday_date < ($1::date+interval '1 month')`,[d]),
   pool.query(`SELECT employee_id,workplace,week_start::text AS week_start FROM night_unavailable_weeks WHERE week_start >= ($1::date-interval '7 days') AND week_start < ($1::date+interval '1 month')`,[d]),
   pool.query(`SELECT employee_id,workplace FROM monthly_night_registration_targets WHERE month=$1::date AND enabled=true`,[d])]);
  let pendingPolicy=0;const people=staff.rows.map(p=>{const targetBasis=p.extra_workplace||(['하림','동우'].includes(p.base)?p.base:null),nightTarget=targetBasis?(p.blocked?null:true):false;
   if(nightTarget===null)pendingPolicy++;
   const legacy=p.base?(p.base==='동우'||p.base==='앤에프'?'동우':'하림'):null,oldConfirmed=!!p.night_confirmed&&(!p.extra_workplace||p.extra_workplace===legacy),extraConfirmed=p.extra_workplace==='하림'?p.confirmed_harim:p.extra_workplace==='동우'?p.confirmed_dongwoo:false;
   const windowStarts=new Set(targetBasis?nightWeeks(month,targetBasis).map(w=>w.start):[]),unavailableWeekCount=weeks.rows.filter(w=>String(w.employee_id)===String(p.id)&&w.workplace===targetBasis&&windowStarts.has(w.week_start)).length;
   return {id:p.id,name:p.name,employee_no:p.employee_no,base:p.base,night_basis:targetBasis,...registrationStatus({attendanceCount:p.attendance_count,noAttendance:p.no_attendance,holidayCount:holidays.rows[0].total,registeredHolidayCount:p.holiday_count,nightTarget,nightConfirmed:oldConfirmed||extraConfirmed,unavailableWeekCount})};
  });res.json({month,people:people.filter(p=>p.incomplete),pending_policy_count:pendingPolicy,extra_targets:extra.rows});
 }));
 app.put('/api/night-registration/target/:employeeId',user,admin,wrap(async(req,res)=>{
  const month=validateMonth(req,res);if(!month)return;const id=Number(req.params.employeeId),workplace=req.body.workplace;
  if(!Number.isSafeInteger(id)||id<1||!(workplace===null||['하림','동우'].includes(workplace)))return res.status(400).json({error:'직원과 주간 기준을 확인하세요.'});
  const c=await pool.connect();try{await c.query('BEGIN');await lockPeriods(c,[`attendance:${month}`]);if(!(await c.query('SELECT id FROM employees WHERE id=$1 AND active=true',[id])).rowCount){await c.query('ROLLBACK');return res.status(400).json({error:'활성 직원을 선택하세요.'})}
   const old=(await c.query('SELECT workplace,enabled FROM monthly_night_registration_targets WHERE month=$1::date AND employee_id=$2 FOR UPDATE',[month+'-01',id])).rows[0];
   if(workplace===null){if(old?.enabled)await c.query('UPDATE monthly_night_registration_targets SET enabled=false,updated_at=now() WHERE month=$1::date AND employee_id=$2',[month+'-01',id])}
   else await c.query('INSERT INTO monthly_night_registration_targets(month,employee_id,workplace) VALUES($1::date,$2,$3) ON CONFLICT(month,employee_id) DO UPDATE SET workplace=EXCLUDED.workplace,enabled=true,updated_at=now()',[month+'-01',id,workplace]);
   if((old?.enabled?old.workplace:null)!==workplace)await c.query('INSERT INTO audit_log(actor_id,action,record_id,before_data,after_data) VALUES($1,$2,$3,$4,$5)',[req.user.id,'야간 등록 대상 변경',id,JSON.stringify({month,workplace:old?.enabled?old.workplace:null}),JSON.stringify({month,workplace})]);await c.query('COMMIT');res.json({ok:true});
  }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 }));
 app.get('/api/night-exclusions',user,admin,wrap(async(req,res)=>{const r=await pool.query('SELECT employee_id FROM employee_night_exclusions WHERE blocked=true');res.json(r.rows)}));
 app.get('/api/shift-restrictions',user,admin,wrap(async(req,res)=>{const r=await pool.query('SELECT employee_id,restriction FROM employee_shift_restrictions');res.json(r.rows)}));
 app.put('/api/shift-restrictions/:employeeId',user,admin,wrap(async(req,res)=>{
  const id=Number(req.params.employeeId),restriction=String(req.body.restriction||''),blocked=req.body.blocked;
  if(!Number.isSafeInteger(id)||id<1||!['하림조출','동우후출'].includes(restriction)||typeof blocked!=='boolean')return res.status(400).json({error:'직원과 설정을 확인하세요.'});
  const c=await pool.connect();try{await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',['shift-restrictions-v1',String(id)]);
   if(!(await c.query('SELECT id FROM employees WHERE id=$1 AND active=true',[id])).rowCount){await c.query('ROLLBACK');return res.status(400).json({error:'활성 직원을 선택하세요.'})}
   const old=!!(await c.query('SELECT 1 FROM employee_shift_restrictions WHERE employee_id=$1 AND restriction=$2',[id,restriction])).rowCount;
   if(blocked)await c.query('INSERT INTO employee_shift_restrictions(employee_id,restriction) VALUES($1,$2) ON CONFLICT DO NOTHING',[id,restriction]);else await c.query('DELETE FROM employee_shift_restrictions WHERE employee_id=$1 AND restriction=$2',[id,restriction]);
   if(old!==blocked)await c.query('INSERT INTO audit_log(actor_id,action,record_id,before_data,after_data) VALUES($1,$2,$3,$4,$5)',[req.user.id,'근무 제한 변경',id,JSON.stringify({restriction,blocked:old}),JSON.stringify({restriction,blocked})]);
   await c.query('COMMIT');res.json({ok:true});
  }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 }));
 app.put('/api/night-exclusions/:employeeId',user,admin,wrap(async(req,res)=>{
  const id=Number(req.params.employeeId),blocked=req.body.blocked;if(!Number.isSafeInteger(id)||id<1||typeof blocked!=='boolean')return res.status(400).json({error:'직원과 설정을 확인하세요.'});
  const c=await pool.connect();try{await c.query('BEGIN');await c.query("SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))",['night-exclusions-v1',String(id)]);
   if(!(await c.query('SELECT id FROM employees WHERE id=$1 AND active=true',[id])).rowCount){await c.query('ROLLBACK');return res.status(400).json({error:'활성 직원을 선택하세요.'})}
   const old=(await c.query('SELECT blocked FROM employee_night_exclusions WHERE employee_id=$1',[id])).rows[0]?.blocked||false;
   if(old!==blocked){await c.query('INSERT INTO employee_night_exclusions(employee_id,blocked) VALUES($1,$2) ON CONFLICT(employee_id) DO UPDATE SET blocked=EXCLUDED.blocked,updated_at=now()',[id,blocked]);await c.query('INSERT INTO audit_log(actor_id,action,record_id,before_data,after_data) VALUES($1,$2,$3,$4,$5)',[req.user.id,'야간 가능 설정 변경',id,JSON.stringify({blocked:old}),JSON.stringify({blocked})])}
   await c.query('COMMIT');res.json({ok:true});
  }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 }));
 app.get('/api/night-registration',user,wrap(async(req,res)=>{
  const month=validateMonth(req,res);if(!month)return;const employeeId=await targetEmployee(req,res);if(employeeId===null)return;const context=await nightContext(pool,employeeId,month);
  if(!context.workplace||context.blocked)return res.json({month,...context,weeks:[],confirmed:false});
  const windows=nightWeeks(month,context.workplace),keys=windows.map(w=>w.start),selected=(await pool.query('SELECT week_start::text AS week_start FROM night_unavailable_weeks WHERE employee_id=$1 AND workplace=$2 AND week_start=ANY($3::date[])',[employeeId,context.workplace,keys])).rows;
  const prior=(await pool.query('SELECT night_confirmed FROM attendance_registration_progress WHERE month=$1::date AND employee_id=$2',[month+'-01',employeeId])).rows[0]?.night_confirmed||false;const confirmed=context.extraConfirmed||(!context.extraTarget||context.workplace===context.legacyWorkplace)&&prior;
  res.json({month,...context,confirmed,weeks:windows.map(w=>({...w,unavailable:selected.some(x=>x.week_start===w.start)}))});
 }));
 app.put('/api/night-registration',user,wrap(async(req,res)=>{
  const month=validateMonth(req,res);if(!month)return;const employeeId=await targetEmployee(req,res);if(employeeId===null)return;const week=String(req.body.week_start||''),unavailable=req.body.unavailable,confirm=req.body.confirm===true;
  if(!confirm&&(typeof unavailable!=='boolean'||!validDate(week)))return res.status(400).json({error:'야간 불가능 주간을 확인하세요.'});
  const weekEnd=confirm?null:new Date(Date.parse(week+'T00:00:00Z')+5*86400000).toISOString().slice(0,10);
  const affectedMonths=confirm?[month]:months(week,weekEnd);
  const c=await pool.connect();try{await c.query('BEGIN');await lockPeriods(c,[`attendance:${month}`,...affectedMonths.map(m=>`attendance:${m}`)]);
   if(!await registrationOpen(c,req,month)){await c.query('ROLLBACK');return res.status(403).json({error:'근태 등록 기간이 아닙니다.'})}
   const ctx=await nightContext(c,employeeId,month);if(!ctx.workplace||ctx.blocked){await c.query('ROLLBACK');return res.status(403).json({error:'야간 등록 대상이 아닙니다.'})}
   if(!confirm){if(!nightWeeks(month,ctx.workplace).some(w=>w.start===week)){await c.query('ROLLBACK');return res.status(400).json({error:'주간 날짜를 확인하세요.'})}
    const previous=!!(await c.query('SELECT 1 FROM night_unavailable_weeks WHERE employee_id=$1 AND workplace=$2 AND week_start=$3::date',[employeeId,ctx.workplace,week])).rowCount;
    if(unavailable)await c.query('INSERT INTO night_unavailable_weeks(employee_id,workplace,week_start) VALUES($1,$2,$3::date) ON CONFLICT DO NOTHING',[employeeId,ctx.workplace,week]);
    else await c.query('DELETE FROM night_unavailable_weeks WHERE employee_id=$1 AND workplace=$2 AND week_start=$3::date',[employeeId,ctx.workplace,week]);
    if(previous!==unavailable){
     if(!ctx.extraTarget||ctx.workplace===ctx.legacyWorkplace)await c.query('UPDATE attendance_registration_progress SET night_confirmed=false,updated_at=now() WHERE employee_id=$1 AND month=ANY($2::date[])',[employeeId,affectedMonths.map(m=>m+'-01')]);
     await c.query(`UPDATE monthly_night_registration_targets SET confirmed_harim=CASE WHEN $2='하림' THEN false ELSE confirmed_harim END,confirmed_dongwoo=CASE WHEN $2='동우' THEN false ELSE confirmed_dongwoo END,updated_at=now() WHERE employee_id=$1 AND month=ANY($3::date[])`,[employeeId,ctx.workplace,affectedMonths.map(m=>m+'-01')]);
     await c.query('INSERT INTO audit_log(actor_id,action,before_data,after_data) VALUES($1,$2,$3,$4)',[req.user.id,'야간 불가능 주간 변경',JSON.stringify({employee_id:employeeId,workplace:ctx.workplace,week_start:week,unavailable:previous}),JSON.stringify({employee_id:employeeId,workplace:ctx.workplace,week_start:week,unavailable})]);
    }
   }
   if(!ctx.extraTarget||ctx.workplace===ctx.legacyWorkplace)await c.query('INSERT INTO attendance_registration_progress(month,employee_id,night_confirmed) VALUES($1::date,$2,$3) ON CONFLICT(month,employee_id) DO UPDATE SET night_confirmed=EXCLUDED.night_confirmed,updated_at=now()',[month+'-01',employeeId,confirm]);
   if(ctx.extraTarget)await c.query(`UPDATE monthly_night_registration_targets SET confirmed_harim=CASE WHEN $4='하림' THEN $3 ELSE confirmed_harim END,confirmed_dongwoo=CASE WHEN $4='동우' THEN $3 ELSE confirmed_dongwoo END,updated_at=now() WHERE month=$1::date AND employee_id=$2`,[month+'-01',employeeId,confirm,ctx.workplace]);
   if(confirm&&Number(employeeId)!==Number(req.user.id))await c.query('INSERT INTO audit_log(actor_id,action,record_id,after_data) VALUES($1,$2,$3,$4)',[req.user.id,'야간 주간 확인',employeeId,JSON.stringify({month,employee_id:employeeId})]);
   await c.query('COMMIT');res.json({ok:true});
  }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 }));
 app.get('/api/workplaces',user,admin,wrap(async(req,res)=>{
  const month=validateMonth(req,res);if(!month)return;
  const {rows}=await pool.query(`SELECT a.employee_id,a.workplace,e.name,e.employee_no,e.active FROM monthly_workplace_assignments a JOIN employees e ON e.id=a.employee_id WHERE a.month=$1::date ORDER BY e.name,e.employee_no`,[month+'-01']);res.json({month,assignments:rows});
 }));
 app.get('/api/my-workplace',user,wrap(async(req,res)=>{
  const month=validateMonth(req,res);if(!month)return;const employeeId=await targetEmployee(req,res);if(employeeId===null)return;
  const {rows}=await pool.query('SELECT workplace FROM monthly_workplace_assignments WHERE month=$1::date AND employee_id=$2',[month+'-01',employeeId]);res.json({month,workplace:rows[0]?.workplace||null});
 }));
 app.get('/api/registration-attendance',user,wrap(async(req,res)=>{
  const month=validateMonth(req,res);if(!month)return;const employeeId=await targetEmployee(req,res);if(employeeId===null)return;
  const r=await pool.query(`SELECT a.id,a.type,to_char(a.start_date,'YYYY-MM-DD') AS start_date,to_char(a.end_date,'YYYY-MM-DD') AS end_date,to_char(a.start_time,'HH24:MI') AS start_time,to_char(a.end_time,'HH24:MI') AS end_time,a.note FROM attendance a WHERE a.employee_id=$1 AND a.start_date < ($2::date+interval '1 month') AND a.end_date >= $2::date ORDER BY a.start_date,a.id`,[employeeId,month+'-01']);
  const progress=await pool.query('SELECT no_attendance FROM attendance_registration_progress WHERE employee_id=$1 AND month=$2::date',[employeeId,month+'-01']);
  res.json({month,items:r.rows,no_attendance:!r.rows.length&&!!progress.rows[0]?.no_attendance});
 }));
 app.put('/api/registration-attendance/none',user,wrap(async(req,res)=>{
  const month=validateMonth(req,res);if(!month)return;const employeeId=await targetEmployee(req,res);if(employeeId===null)return;
  const c=await pool.connect();try{
   await c.query('BEGIN');await lockPeriods(c,[`attendance:${month}`]);
   if(req.user.role!=='admin'){
    const period=(await c.query("SELECT start_date::text AS s,deadline_date::text AS d FROM monthly_deadlines WHERE kind='attendance' AND month=$1::date",[month+'-01'])).rows[0];
    if(!period?.s||seoulDate()<period.s||seoulDate()>period.d){await c.query('ROLLBACK');return res.status(403).json({error:'근태 등록 기간이 아닙니다.'})}
   }
   const existing=await c.query("SELECT 1 FROM attendance WHERE employee_id=$1 AND start_date < ($2::date+interval '1 month') AND end_date >= $2::date LIMIT 1",[employeeId,month+'-01']);
   if(existing.rowCount){await c.query('ROLLBACK');return res.status(409).json({error:'이미 등록된 근태 일정이 있습니다.'})}
   await c.query('INSERT INTO attendance_registration_progress(month,employee_id,no_attendance) VALUES($1::date,$2,true) ON CONFLICT(month,employee_id) DO UPDATE SET no_attendance=true,updated_at=now()',[month+'-01',employeeId]);
   if(Number(employeeId)!==Number(req.user.id))await c.query('INSERT INTO audit_log(actor_id,action,record_id,after_data) VALUES($1,$2,$3,$4)',[req.user.id,'근태 일정 없음 확인',employeeId,JSON.stringify({month,employee_id:employeeId})]);
   await c.query('COMMIT');res.json({ok:true});
  }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 }));
 app.put('/api/workplaces/:employeeId',user,admin,wrap(async(req,res)=>{
  const month=validateMonth(req,res);if(!month)return;
  const id=Number(req.params.employeeId),workplace=req.body.workplace;
  if(!Number.isSafeInteger(id)||id<1||!(workplace===null||WORKPLACES.includes(workplace)))return res.status(400).json({error:'직원과 작업장을 확인하세요.'});
  const expected=req.body.expected_workplace;
  if(expected!==undefined&&expected!==null&&!WORKPLACES.includes(expected))return res.status(400).json({error:'기존 작업장을 확인하세요.'});
  const c=await pool.connect();try{
   await c.query('BEGIN');await lock(c,month);
   const employee=await c.query('SELECT id,active FROM employees WHERE id=$1',[id]);
   if(!employee.rowCount||!employee.rows[0].active){await c.query('ROLLBACK');return res.status(400).json({error:'활성 직원을 선택하세요.'})}
   const old=(await c.query('SELECT workplace FROM monthly_workplace_assignments WHERE month=$1::date AND employee_id=$2',[month+'-01',id])).rows[0]?.workplace||null;
   if(expected!==undefined&&old!==expected){await c.query('ROLLBACK');return res.status(409).json({error:'다른 관리자가 배치를 변경했습니다. 화면을 새로고침해 주세요.'})}
   if(old===workplace){await c.query('COMMIT');return res.json({ok:true,unchanged:true})}
   if(workplace===null)await c.query('DELETE FROM monthly_workplace_assignments WHERE month=$1::date AND employee_id=$2',[month+'-01',id]);
   else await c.query('INSERT INTO monthly_workplace_assignments(month,employee_id,workplace) VALUES($1::date,$2,$3) ON CONFLICT(month,employee_id) DO UPDATE SET workplace=EXCLUDED.workplace,updated_at=now()',[month+'-01',id,workplace]);
   await c.query('INSERT INTO audit_log(actor_id,action,record_id,before_data,after_data) VALUES($1,$2,$3,$4,$5)',[req.user.id,'작업장 기본 배치 변경',id,JSON.stringify({month,employee_id:id,workplace:old}),JSON.stringify({month,employee_id:id,workplace})]);
   await c.query('COMMIT');res.json({ok:true});
  }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 }));
 app.post('/api/workplaces/bulk',user,admin,wrap(async(req,res)=>{
  const month=validateMonth(req,res);if(!month)return;
  const workplace=req.body.workplace,raw=req.body.employee_ids;
  if(!WORKPLACES.includes(workplace)||!Array.isArray(raw)||raw.length<1||raw.length>1000)return res.status(400).json({error:'직원과 작업장을 선택하세요.'});
  const ids=raw.map(Number);
  if(ids.some(id=>!Number.isSafeInteger(id)||id<1)||new Set(ids).size!==ids.length)return res.status(400).json({error:'직원 목록을 확인하세요.'});
  const c=await pool.connect();try{
   await c.query('BEGIN');await lock(c,month);
   const people=await c.query('SELECT id FROM employees WHERE active=true AND id=ANY($1::bigint[])',[ids]);
   if(people.rows.length!==ids.length){await c.query('ROLLBACK');return res.status(400).json({error:'활성 직원만 선택할 수 있습니다. 화면을 새로고침해 주세요.'})}
   const existing=await c.query('SELECT employee_id FROM monthly_workplace_assignments WHERE month=$1::date AND employee_id=ANY($2::bigint[])',[month+'-01',ids]);
   if(existing.rows.length){await c.query('ROLLBACK');return res.status(409).json({error:'이미 배치된 직원이 있습니다. 목록을 새로고침한 뒤 미배치 직원만 선택해 주세요.'})}
   const result=await c.query('INSERT INTO monthly_workplace_assignments(month,employee_id,workplace) SELECT $1::date,e.id,$3 FROM employees e WHERE e.id=ANY($2::bigint[]) RETURNING employee_id,workplace',[month+'-01',ids,workplace]);
   await c.query('INSERT INTO audit_log(actor_id,action,after_data) VALUES($1,$2,$3)',[req.user.id,'작업장 일괄 배치',JSON.stringify({month,workplace,employee_ids:ids})]);
   await c.query('COMMIT');res.json({ok:true,assigned:result.rows.length});
  }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 }));
 app.post('/api/workplaces/copy-previous',user,admin,wrap(async(req,res)=>{
  const month=validateMonth(req,res);if(!month)return;const prev=previousMonth(month),c=await pool.connect();try{
   await c.query('BEGIN');await lock(c,month);
   const result=await c.query(`INSERT INTO monthly_workplace_assignments(month,employee_id,workplace) SELECT $1::date,a.employee_id,a.workplace FROM monthly_workplace_assignments a JOIN employees e ON e.id=a.employee_id WHERE a.month=$2::date AND e.active=true ON CONFLICT(month,employee_id) DO NOTHING RETURNING employee_id,workplace`,[month+'-01',prev+'-01']);
   if(result.rowCount)await c.query('INSERT INTO audit_log(actor_id,action,after_data) VALUES($1,$2,$3)',[req.user.id,'이전 달 작업장 배치 불러오기',JSON.stringify({month,source_month:prev,assignments:result.rows})]);
   await c.query('COMMIT');res.json({ok:true,copied:result.rowCount,source_month:prev});
  }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 }));
};
