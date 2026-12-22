'use strict';
const {seoulDate,validDate,months}=require('./rules');
const {lockPeriods}=require('./period-locks');
const {registrationStatus}=require('./registration-status');
const flowRules=require('./registration-flow-state');
const {GROUPS,workplaceGroup,mayManage}=require('./workplace-groups');
const WORKPLACES=['하림','싱그린','정다운','동우','앤에프','중앙축산'];
const defaultNightRegistrationWorkplace=base=>base==='앤에프'?'동우':['하림','동우'].includes(base)?base:null;
const monthOK=m=>/^\d{4}-(0[1-9]|1[0-2])$/.test(m||'');
function nightWeeks(month,workplace){
 const [y,m]=month.split('-').map(Number),first=new Date(Date.UTC(y,m-1,1)),last=new Date(Date.UTC(y,m,0));
 const startDay=workplace==='동우'?0:1,offset=(first.getUTCDay()-startDay+7)%7;
 let day=new Date(Date.UTC(y,m-1,1-offset));const out=[];
 while(day<=last){const end=new Date(day);end.setUTCDate(end.getUTCDate()+5);if(end>=first)out.push({start:day.toISOString().slice(0,10),end:end.toISOString().slice(0,10)});day.setUTCDate(day.getUTCDate()+7)}
 return out;
}
function previousMonth(month){const [y,m]=month.split('-').map(Number);return new Date(Date.UTC(y,m-2,1)).toISOString().slice(0,7)}
module.exports=function attachWorkplaces(app,pool,user,admin,wrap,scopedAdmin=admin){
 const employeeAllowed=(req,id)=>req.user.role!=='workplace_admin'||mayManage(req.scope,id);
 const groupAllowed=(req,w)=>req.user.role!=='workplace_admin'||w===null||!!req.scope?.group&&workplaceGroup(w)===req.scope.group;
 const validateMonth=(req,res)=>{const m=String(req.query.month||req.body?.month||'');if(!monthOK(m)){res.status(400).json({error:'월을 확인하세요.'});return null}return m};
 const lock=async(c,m)=>c.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',['monthly-workplaces-v1',m]);
 async function registrationOpen(c,req,month){
  if(req.user.role==='admin'||req.user.role==='workplace_admin')return true;
  const active=(await c.query("SELECT 1 FROM attendance_registration_progress WHERE employee_id=$1 AND month=$2::date AND flow_stage IS NOT NULL AND flow_stage<>'completed'",[req.user.id,month+'-01'])).rowCount;
  if(active)return true;
  const p=(await c.query("SELECT start_date::text s,deadline_date::text d FROM monthly_deadlines WHERE kind='attendance' AND month=$1::date",[month+'-01'])).rows[0];
  return !!p?.s&&seoulDate()>=p.s&&seoulDate()<=p.d;
 }
 async function nightContext(c,employeeId,month){
  const a=(await c.query('SELECT workplace FROM monthly_workplace_assignments WHERE month=$1::date AND employee_id=$2',[month+'-01',employeeId])).rows[0];
  const blocked=(await c.query('SELECT blocked FROM employee_night_exclusions WHERE employee_id=$1',[employeeId])).rows[0]?.blocked||false;
  const legacyWorkplace=a?.workplace?(a.workplace==='동우'||a.workplace==='앤에프'?'동우':'하림'):null;
  const extra=(await c.query('SELECT workplace,confirmed_harim,confirmed_dongwoo FROM monthly_night_registration_targets WHERE month=$1::date AND employee_id=$2 AND enabled=true',[month+'-01',employeeId])).rows[0];
  const workplace=extra?.workplace||defaultNightRegistrationWorkplace(a?.workplace);
  return {workplace,blocked,baseWorkplace:a?.workplace||null,extraTarget:!!extra,extraConfirmed:!!(extra?.workplace==='하림'?extra.confirmed_harim:extra?.confirmed_dongwoo),legacyWorkplace};
 }
 const targetEmployee=async(req,res)=>{
  const raw=req.method==='GET'?req.query.employee_id:req.body?.employee_id;
  if(raw===undefined||raw===null||raw==='')return req.user.id;
  const id=Number(raw);
  if(!Number.isSafeInteger(id)||id<1){res.status(400).json({error:'직원을 확인하세요.'});return null}
  if(req.user.role!=='admin'&&id!==Number(req.user.id)&&!(req.user.role==='workplace_admin'&&employeeAllowed(req,id))){res.status(403).json({error:'담당 그룹 또는 본인 정보만 조회하거나 수정할 수 있습니다.'});return null}
  if(!(await pool.query('SELECT id FROM employees WHERE id=$1 AND active=true',[id])).rowCount){res.status(400).json({error:'활성 직원을 선택하세요.'});return null}
  return id;
 };
 // Account-scoped workflow. All progress is stored in the shared database.
 async function flowSnapshot(c,employeeId,month){
  const d=month+'-01';
  const [progress,attendance,holiday,ctx,deadlines]=await Promise.all([
   c.query('SELECT no_attendance,night_confirmed,flow_stage FROM attendance_registration_progress WHERE employee_id=$1 AND month=$2::date',[employeeId,d]),
   c.query("SELECT count(*)::int AS total FROM attendance WHERE employee_id=$1 AND start_date < ($2::date+interval '1 month') AND end_date >= $2::date",[employeeId,d]),
   c.query("SELECT count(*)::int AS total,count(p.holiday_id)::int AS registered FROM holiday_dates h LEFT JOIN holiday_preferences p ON p.holiday_id=h.id AND p.employee_id=$2 WHERE h.excluded=false AND h.holiday_date >= $1::date AND h.holiday_date < ($1::date+interval '1 month')",[d,employeeId]),
   nightContext(c,employeeId,month),
   c.query("SELECT kind,start_date::text AS start_date,deadline_date::text AS deadline_date FROM monthly_deadlines WHERE month=$1::date",[d])
  ]);
  const p=progress.rows[0]||{},windows=ctx.workplace&&!ctx.blocked?nightWeeks(month,ctx.workplace):[];
  const selected=windows.length?(await c.query('SELECT week_start::text AS week_start FROM night_unavailable_weeks WHERE employee_id=$1 AND workplace=$2 AND week_start=ANY($3::date[])',[employeeId,ctx.workplace,windows.map(w=>w.start)])).rows:[];
  const nightConfirmed=ctx.extraConfirmed||(!ctx.extraTarget||ctx.workplace===ctx.legacyWorkplace)&&!!p.night_confirmed;
  const inputs={attendanceCount:Number(attendance.rows[0]?.total||0),noAttendance:!!p.no_attendance,holidayCount:Number(holiday.rows[0]?.total||0),holidaysRegistered:Number(holiday.rows[0]?.registered||0),nightTarget:(!ctx.baseWorkplace&&!ctx.workplace&&!ctx.blocked)?null:!!ctx.workplace&&!ctx.blocked,nightConfirmed,unavailableWeekCount:selected.length};
  const periods=deadlines.rows,day=seoulDate(),open=['attendance','holiday'].every(kind=>{const x=periods.find(z=>z.kind===kind);return !!x?.start_date&&!!x?.deadline_date&&x.start_date<=day&&day<=x.deadline_date});
  const stage=p.flow_stage||null,active=!!stage&&stage!=='completed';
  return {month,stage,active,open,needs_registration:!flowRules.readyToFinish(inputs),inputs};
 }
 app.get('/api/registration-flow/active',user,wrap(async(req,res)=>{
  const r=await pool.query("SELECT month::text AS month,flow_stage AS stage FROM attendance_registration_progress WHERE employee_id=$1 AND flow_stage IS NOT NULL AND flow_stage<>'completed' ORDER BY month DESC LIMIT 1",[req.user.id]);
  res.set('Cache-Control','no-store');res.json(r.rows.length?{active:true,month:r.rows[0].month.slice(0,7),stage:r.rows[0].stage}:{active:false});
 }));
 app.get('/api/registration-flow',user,wrap(async(req,res)=>{
  const month=validateMonth(req,res);if(!month)return;
  res.set('Cache-Control','no-store');res.json(await flowSnapshot(pool,req.user.id,month));
 }));
 app.post('/api/registration-flow/start',user,wrap(async(req,res)=>{
  const month=validateMonth(req,res);if(!month)return;
  const c=await pool.connect();try{
   await c.query('BEGIN');await lockPeriods(c,[`attendance:${month}`,`holiday:${month}`]);
   await c.query("SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))",['registration-flow-user',String(req.user.id)]);
   const other=await c.query("SELECT 1 FROM attendance_registration_progress WHERE employee_id=$1 AND month<>$2::date AND flow_stage IS NOT NULL AND flow_stage<>'completed' LIMIT 1",[req.user.id,month+'-01']);
   if(other.rowCount){await c.query('ROLLBACK');return res.status(409).json({error:'다른 달의 진행 중인 근태등록을 먼저 완료해 주세요. 새로고침 후 이어서 등록할 수 있습니다.'})}
   const status=await flowSnapshot(c,req.user.id,month);
   if(!status.open&&!status.active&&!['admin','workplace_admin'].includes(req.user.role)){await c.query('ROLLBACK');return res.status(403).json({error:'근태 등록 기간이 아닙니다.'})}
   if(!status.active&&status.inputs.nightTarget===null){await c.query('ROLLBACK');return res.status(409).json({error:'기본 작업장이 배치되지 않았습니다. 관리자에게 문의해 주세요.'})}
   if(!status.active)await c.query("INSERT INTO attendance_registration_progress(month,employee_id,flow_stage) VALUES($1::date,$2,'attendance') ON CONFLICT(month,employee_id) DO UPDATE SET flow_stage='attendance',updated_at=now()",[month+'-01',req.user.id]);
   await c.query('COMMIT');res.json({ok:true,stage:status.active?status.stage:'attendance'});
  }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 }));
 app.put('/api/registration-flow/stage',user,wrap(async(req,res)=>{
  const month=validateMonth(req,res);if(!month)return;const wanted=String(req.body.stage||'');
  if(!flowRules.STAGES.includes(wanted))return res.status(400).json({error:'등록 단계를 확인하세요.'});
  const c=await pool.connect();try{
   await c.query('BEGIN');await lockPeriods(c,[`attendance:${month}`,`holiday:${month}`]);
   const status=await flowSnapshot(c,req.user.id,month);
   if(!status.active){await c.query('ROLLBACK');return res.status(409).json({error:'근태등록을 먼저 시작해 주세요.'})}
   const order=flowRules.STAGES.indexOf(wanted),current=flowRules.STAGES.indexOf(status.stage);
   if(current<0){await c.query('ROLLBACK');return res.status(409).json({error:'현재 등록 단계를 확인할 수 없습니다.'})}
   if(order>current){const expected=status.stage==='attendance'?'holiday':status.stage==='holiday'?(status.inputs.nightTarget?'night':'review'):status.stage==='night'?'review':null;if(wanted!==expected){await c.query('ROLLBACK');return res.status(409).json({error:'현재 단계의 확인을 마친 뒤 다음 단계로 진행해 주세요.'})}}
   if(order>0&&!flowRules.attendanceReady(status.inputs)){await c.query('ROLLBACK');return res.status(409).json({error:'근태를 등록하거나 등록할 근태 없음을 선택해 주세요.'})}
   if(order>1&&!flowRules.holidaysReady(status.inputs)){await c.query('ROLLBACK');return res.status(409).json({error:'휴일근무 가능 여부를 확인해 주세요.'})}
   if(order>2&&(!flowRules.nightReady(status.inputs)||(status.inputs.nightTarget===true&&!status.inputs.nightConfirmed))){await c.query('ROLLBACK');return res.status(409).json({error:'야간 불가능 주간의 선택 확인을 눌러 주세요.'})}
   if(wanted==='night'&&!status.inputs.nightTarget){await c.query('ROLLBACK');return res.status(409).json({error:'야간 등록 대상이 아닙니다.'})}
   await c.query('UPDATE attendance_registration_progress SET flow_stage=$3,updated_at=now() WHERE employee_id=$1 AND month=$2::date',[req.user.id,month+'-01',wanted]);
   await c.query('COMMIT');res.json({ok:true,stage:wanted});
  }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 }));
 app.post('/api/registration-flow/finish',user,wrap(async(req,res)=>{
  const month=validateMonth(req,res);if(!month)return;
  const c=await pool.connect();try{
   await c.query('BEGIN');await lockPeriods(c,[`attendance:${month}`,`holiday:${month}`]);
   const status=await flowSnapshot(c,req.user.id,month);
   if(!status.active||status.stage!=='review'){await c.query('ROLLBACK');return res.status(409).json({error:'마지막 확인 단계에서 완료해 주세요.'})}
   if(!flowRules.readyToFinish(status.inputs)||(status.inputs.nightTarget===true&&!status.inputs.nightConfirmed)){await c.query('ROLLBACK');return res.status(409).json({error:'미완료 항목을 확인해 주세요.'})}
   await c.query("UPDATE attendance_registration_progress SET flow_stage='completed',updated_at=now() WHERE employee_id=$1 AND month=$2::date",[req.user.id,month+'-01']);
   await c.query('COMMIT');res.json({ok:true});
  }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 }));
 app.get('/api/registration-status',user,scopedAdmin,wrap(async(req,res)=>{
  const month=validateMonth(req,res);if(!month)return;const d=month+'-01';
  const [staff,holidays,weeks,extra]=await Promise.all([
   pool.query(`SELECT e.id,e.name,e.employee_no,w.workplace AS base,t.workplace AS extra_workplace,t.confirmed_harim,t.confirmed_dongwoo,COALESCE(x.blocked,false) AS blocked,COALESCE(p.no_attendance,false) AS no_attendance,COALESCE(p.night_confirmed,false) AS night_confirmed,COALESCE(att.total,0)::int AS attendance_count,COALESCE(hp.total,0)::int AS holiday_count FROM employees e LEFT JOIN (SELECT employee_id,count(*)::int AS total FROM attendance WHERE start_date < ($1::date+interval '1 month') AND end_date >= $1::date GROUP BY employee_id) att ON att.employee_id=e.id LEFT JOIN (SELECT p.employee_id,count(*)::int AS total FROM holiday_preferences p JOIN holiday_dates h ON h.id=p.holiday_id WHERE h.excluded=false AND h.holiday_date >= $1::date AND h.holiday_date < ($1::date+interval '1 month') GROUP BY p.employee_id) hp ON hp.employee_id=e.id LEFT JOIN monthly_workplace_assignments w ON w.employee_id=e.id AND w.month=$1::date LEFT JOIN monthly_night_registration_targets t ON t.employee_id=e.id AND t.month=$1::date AND t.enabled=true LEFT JOIN employee_night_exclusions x ON x.employee_id=e.id LEFT JOIN attendance_registration_progress p ON p.employee_id=e.id AND p.month=$1::date WHERE e.active=true ORDER BY e.name,e.employee_no`,[d]),
   pool.query(`SELECT count(*)::int AS total FROM holiday_dates WHERE excluded=false AND holiday_date >= $1::date AND holiday_date < ($1::date+interval '1 month')`,[d]),
   pool.query(`SELECT employee_id,workplace,week_start::text AS week_start FROM night_unavailable_weeks WHERE week_start >= ($1::date-interval '7 days') AND week_start < ($1::date+interval '1 month')`,[d]),
   pool.query(`SELECT employee_id,workplace FROM monthly_night_registration_targets WHERE month=$1::date AND enabled=true`,[d])]);
  const people=staff.rows.filter(p=>employeeAllowed(req,p.id)).map(p=>{const targetBasis=p.extra_workplace||defaultNightRegistrationWorkplace(p.base),nightTarget=!!targetBasis&&!p.blocked;
   const legacy=p.base?(p.base==='동우'||p.base==='앤에프'?'동우':'하림'):null,oldConfirmed=!!p.night_confirmed&&(!p.extra_workplace||p.extra_workplace===legacy),extraConfirmed=p.extra_workplace==='하림'?p.confirmed_harim:p.extra_workplace==='동우'?p.confirmed_dongwoo:false;
   const windowStarts=new Set(targetBasis?nightWeeks(month,targetBasis).map(w=>w.start):[]),unavailableWeekCount=weeks.rows.filter(w=>String(w.employee_id)===String(p.id)&&w.workplace===targetBasis&&windowStarts.has(w.week_start)).length;
   return {id:p.id,name:p.name,employee_no:p.employee_no,base:p.base,night_basis:nightTarget?targetBasis:null,night_blocked:!!p.blocked,night_weeks:nightTarget?nightWeeks(month,targetBasis).map(w=>({...w,unavailable:weeks.rows.some(x=>String(x.employee_id)===String(p.id)&&x.workplace===targetBasis&&x.week_start===w.start)})):[],...registrationStatus({attendanceCount:p.attendance_count,noAttendance:p.no_attendance,holidayCount:holidays.rows[0].total,registeredHolidayCount:p.holiday_count,nightTarget,nightConfirmed:oldConfirmed||extraConfirmed,unavailableWeekCount})};
  });res.json({month,people:people.filter(p=>p.incomplete),all_people:people,pending_policy_count:0,extra_targets:extra.rows.filter(p=>employeeAllowed(req,p.employee_id))});
 }));
 app.put('/api/night-registration/target/:employeeId',user,scopedAdmin,wrap(async(req,res)=>{
  const month=validateMonth(req,res);if(!month)return;const id=Number(req.params.employeeId),workplace=req.body.workplace;
  if(!Number.isSafeInteger(id)||id<1||!(workplace===null||['하림','동우'].includes(workplace)))return res.status(400).json({error:'직원과 주간 기준을 확인하세요.'});if(!employeeAllowed(req,id)||!groupAllowed(req,workplace))return res.status(403).json({error:'담당 그룹만 설정할 수 있습니다.'});
  const c=await pool.connect();try{await c.query('BEGIN');await lockPeriods(c,[`attendance:${month}`]);if(!(await c.query('SELECT id FROM employees WHERE id=$1 AND active=true',[id])).rowCount){await c.query('ROLLBACK');return res.status(400).json({error:'활성 직원을 선택하세요.'})}
   const old=(await c.query('SELECT workplace,enabled FROM monthly_night_registration_targets WHERE month=$1::date AND employee_id=$2 FOR UPDATE',[month+'-01',id])).rows[0];
   if(workplace===null){if(old?.enabled)await c.query('UPDATE monthly_night_registration_targets SET enabled=false,updated_at=now() WHERE month=$1::date AND employee_id=$2',[month+'-01',id])}
   else await c.query('INSERT INTO monthly_night_registration_targets(month,employee_id,workplace) VALUES($1::date,$2,$3) ON CONFLICT(month,employee_id) DO UPDATE SET workplace=EXCLUDED.workplace,enabled=true,updated_at=now()',[month+'-01',id,workplace]);
   await c.query('COMMIT');res.json({ok:true});
  }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 }));
 app.get('/api/night-exclusions',user,scopedAdmin,wrap(async(req,res)=>{const r=await pool.query('SELECT employee_id FROM employee_night_exclusions WHERE blocked=true');res.json(r.rows.filter(x=>employeeAllowed(req,x.employee_id)))}));
 app.get('/api/shift-restrictions',user,scopedAdmin,wrap(async(req,res)=>{const r=await pool.query("SELECT employee_id,restriction FROM employee_shift_restrictions UNION SELECT id AS employee_id,'하림조출' AS restriction FROM employees WHERE active=true AND role IN ('admin','workplace_admin')");res.json(r.rows.filter(x=>employeeAllowed(req,x.employee_id)))}));
 app.put('/api/shift-restrictions/:employeeId',user,scopedAdmin,wrap(async(req,res)=>{
  const id=Number(req.params.employeeId),restriction=String(req.body.restriction||''),blocked=req.body.blocked;
  if(!Number.isSafeInteger(id)||id<1||!['하림조출','동우후출'].includes(restriction)||typeof blocked!=='boolean')return res.status(400).json({error:'직원과 설정을 확인하세요.'});if(!employeeAllowed(req,id)||!groupAllowed(req,restriction.startsWith('하림')?'하림':'동우'))return res.status(403).json({error:'담당 그룹만 설정할 수 있습니다.'});
  const c=await pool.connect();try{await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',['shift-restrictions-v1',String(id)]);
   const emp=(await c.query('SELECT id,role FROM employees WHERE id=$1 AND active=true FOR UPDATE',[id]));if(!emp.rowCount){await c.query('ROLLBACK');return res.status(400).json({error:'활성 직원을 선택하세요.'})}
   if(restriction==='하림조출'&&!blocked&&['admin','workplace_admin'].includes(emp.rows[0].role)){await c.query('ROLLBACK');return res.status(409).json({error:'관리자는 하림 조출 불가가 자동 적용됩니다.'})}
   const old=!!(await c.query('SELECT 1 FROM employee_shift_restrictions WHERE employee_id=$1 AND restriction=$2',[id,restriction])).rowCount;
   if(blocked)await c.query('INSERT INTO employee_shift_restrictions(employee_id,restriction) VALUES($1,$2) ON CONFLICT DO NOTHING',[id,restriction]);else await c.query('DELETE FROM employee_shift_restrictions WHERE employee_id=$1 AND restriction=$2',[id,restriction]);

   await c.query('COMMIT');res.json({ok:true});
  }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 }));
 app.put('/api/night-exclusions/:employeeId',user,scopedAdmin,wrap(async(req,res)=>{
  const id=Number(req.params.employeeId),blocked=req.body.blocked;if(!Number.isSafeInteger(id)||id<1||typeof blocked!=='boolean')return res.status(400).json({error:'직원과 설정을 확인하세요.'});if(!employeeAllowed(req,id))return res.status(403).json({error:'담당 그룹만 설정할 수 있습니다.'});
  const c=await pool.connect();try{await c.query('BEGIN');await c.query("SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))",['night-exclusions-v1',String(id)]);
   if(!(await c.query('SELECT id FROM employees WHERE id=$1 AND active=true',[id])).rowCount){await c.query('ROLLBACK');return res.status(400).json({error:'활성 직원을 선택하세요.'})}
   const old=(await c.query('SELECT blocked FROM employee_night_exclusions WHERE employee_id=$1',[id])).rows[0]?.blocked||false;
   if(old!==blocked){await c.query('INSERT INTO employee_night_exclusions(employee_id,blocked) VALUES($1,$2) ON CONFLICT(employee_id) DO UPDATE SET blocked=EXCLUDED.blocked,updated_at=now()',[id,blocked]);}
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

    }
   }
   if(!ctx.extraTarget||ctx.workplace===ctx.legacyWorkplace)await c.query('INSERT INTO attendance_registration_progress(month,employee_id,night_confirmed) VALUES($1::date,$2,$3) ON CONFLICT(month,employee_id) DO UPDATE SET night_confirmed=EXCLUDED.night_confirmed,updated_at=now()',[month+'-01',employeeId,confirm]);
   if(ctx.extraTarget)await c.query(`UPDATE monthly_night_registration_targets SET confirmed_harim=CASE WHEN $4='하림' THEN $3 ELSE confirmed_harim END,confirmed_dongwoo=CASE WHEN $4='동우' THEN $3 ELSE confirmed_dongwoo END,updated_at=now() WHERE month=$1::date AND employee_id=$2`,[month+'-01',employeeId,confirm,ctx.workplace]);

   await c.query('COMMIT');res.json({ok:true});
  }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 }));
 app.get('/api/workplaces',user,scopedAdmin,wrap(async(req,res)=>{
  const month=validateMonth(req,res);if(!month)return;
  const {rows}=await pool.query(`SELECT a.employee_id,a.workplace,e.name,e.employee_no,e.active FROM monthly_workplace_assignments a JOIN employees e ON e.id=a.employee_id WHERE a.month=$1::date ORDER BY e.name,e.employee_no`,[month+'-01']);res.json({month,assignments:rows.filter(x=>employeeAllowed(req,x.employee_id))});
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
   if(!await registrationOpen(c,req,month)){await c.query('ROLLBACK');return res.status(403).json({error:'근태 등록 기간이 아닙니다.'})}
   const existing=await c.query("SELECT 1 FROM attendance WHERE employee_id=$1 AND start_date < ($2::date+interval '1 month') AND end_date >= $2::date LIMIT 1",[employeeId,month+'-01']);
   if(existing.rowCount){await c.query('ROLLBACK');return res.status(409).json({error:'이미 등록된 근태 일정이 있습니다.'})}
   await c.query('INSERT INTO attendance_registration_progress(month,employee_id,no_attendance) VALUES($1::date,$2,true) ON CONFLICT(month,employee_id) DO UPDATE SET no_attendance=true,updated_at=now()',[month+'-01',employeeId]);

   await c.query('COMMIT');res.json({ok:true});
  }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 }));
 app.put('/api/workplaces/:employeeId',user,scopedAdmin,wrap(async(req,res)=>{
  const month=validateMonth(req,res);if(!month)return;
  const id=Number(req.params.employeeId),workplace=req.body.workplace;
  if(!Number.isSafeInteger(id)||id<1||!(workplace===null||WORKPLACES.includes(workplace)))return res.status(400).json({error:'직원과 작업장을 확인하세요.'});if(!employeeAllowed(req,id)||!groupAllowed(req,workplace))return res.status(403).json({error:'담당 그룹만 설정할 수 있습니다.'});
  const expected=req.body.expected_workplace;
  if(expected!==undefined&&expected!==null&&!WORKPLACES.includes(expected))return res.status(400).json({error:'기존 작업장을 확인하세요.'});
  const c=await pool.connect();try{
   await c.query('BEGIN');await lock(c,month);
   const employee=await c.query('SELECT id,active FROM employees WHERE id=$1',[id]);
   if(!employee.rowCount||!employee.rows[0].active){await c.query('ROLLBACK');return res.status(400).json({error:'활성 직원을 선택하세요.'})}
   const old=(await c.query('SELECT workplace FROM monthly_workplace_assignments WHERE month=$1::date AND employee_id=$2',[month+'-01',id])).rows[0]?.workplace||null;if(!groupAllowed(req,old)){await c.query('ROLLBACK');return res.status(403).json({error:'담당 그룹 밖 배치는 변경할 수 없습니다.'})}
   if(expected!==undefined&&old!==expected){await c.query('ROLLBACK');return res.status(409).json({error:'다른 관리자가 배치를 변경했습니다. 화면을 새로고침해 주세요.'})}
   if(old===workplace){await c.query('COMMIT');return res.json({ok:true,unchanged:true})}
   if(workplace===null)await c.query('DELETE FROM monthly_workplace_assignments WHERE month=$1::date AND employee_id=$2',[month+'-01',id]);
   else await c.query('INSERT INTO monthly_workplace_assignments(month,employee_id,workplace) VALUES($1::date,$2,$3) ON CONFLICT(month,employee_id) DO UPDATE SET workplace=EXCLUDED.workplace,updated_at=now()',[month+'-01',id,workplace]);

   await c.query('COMMIT');res.json({ok:true});
  }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 }));
 app.post('/api/workplaces/bulk',user,scopedAdmin,wrap(async(req,res)=>{
  const month=validateMonth(req,res);if(!month)return;
  const workplace=req.body.workplace,raw=req.body.employee_ids;
  if(!WORKPLACES.includes(workplace)||!Array.isArray(raw)||raw.length<1||raw.length>1000)return res.status(400).json({error:'직원과 작업장을 선택하세요.'});
  const ids=raw.map(Number);
  if(ids.some(id=>!Number.isSafeInteger(id)||id<1)||new Set(ids).size!==ids.length)return res.status(400).json({error:'직원 목록을 확인하세요.'});if(!groupAllowed(req,workplace)||ids.some(id=>!employeeAllowed(req,id)))return res.status(403).json({error:'담당 그룹만 설정할 수 있습니다.'});
  const c=await pool.connect();try{
   await c.query('BEGIN');await lock(c,month);
   const people=await c.query('SELECT id FROM employees WHERE active=true AND id=ANY($1::bigint[])',[ids]);
   if(people.rows.length!==ids.length){await c.query('ROLLBACK');return res.status(400).json({error:'활성 직원만 선택할 수 있습니다. 화면을 새로고침해 주세요.'})}
   const existing=await c.query('SELECT employee_id FROM monthly_workplace_assignments WHERE month=$1::date AND employee_id=ANY($2::bigint[])',[month+'-01',ids]);
   if(existing.rows.length){await c.query('ROLLBACK');return res.status(409).json({error:'이미 배치된 직원이 있습니다. 목록을 새로고침한 뒤 미배치 직원만 선택해 주세요.'})}
   const result=await c.query('INSERT INTO monthly_workplace_assignments(month,employee_id,workplace) SELECT $1::date,e.id,$3 FROM employees e WHERE e.id=ANY($2::bigint[]) RETURNING employee_id,workplace',[month+'-01',ids,workplace]);

   await c.query('COMMIT');res.json({ok:true,assigned:result.rows.length});
  }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 }));
 app.post('/api/workplaces/copy-previous',user,scopedAdmin,wrap(async(req,res)=>{
  const month=validateMonth(req,res);if(!month)return;const prev=previousMonth(month),c=await pool.connect();try{
   await c.query('BEGIN');await lock(c,month);
   const groupManager=req.user.role==='workplace_admin',filter=groupManager?' AND a.employee_id=ANY($3::bigint[]) AND a.workplace=ANY($4::text[])':'',params=groupManager?[month+'-01',prev+'-01',req.scope.employeeIds,GROUPS[req.scope.group]]:[month+'-01',prev+'-01'];const result=await c.query(`INSERT INTO monthly_workplace_assignments(month,employee_id,workplace) SELECT $1::date,a.employee_id,a.workplace FROM monthly_workplace_assignments a JOIN employees e ON e.id=a.employee_id WHERE a.month=$2::date AND e.active=true${filter} ON CONFLICT(month,employee_id) DO NOTHING RETURNING employee_id,workplace`,params);

   await c.query('COMMIT');res.json({ok:true,copied:result.rowCount,source_month:prev});
  }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 }));
};
