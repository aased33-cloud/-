'use strict';
// Extra attendance, holiday and deadline routes. All dates are Seoul-local calendar dates.
const {validDate,seoulDate,months}=require('./rules');
const {keys:periodKeys,lockPeriods}=require('./period-locks');
const {mayManage}=require('./workplace-groups');
const monthOK=s=>/^\d{4}-(0[1-9]|1[0-2])$/.test(s||'');
const holidayStatus=['available','unavailable'];
const nightStatus={available:['allowed','unavailable'],unavailable:['allowed','unavailable']}; // four valid day/night combinations
module.exports=function attachExtra(app,pool,user,admin,wrap){
 const syncPublicHolidays=require('./holiday-source').createHolidaySource({pool,key:process.env.KASI_HOLIDAY_API_KEY});
 const monthParam=(req,res)=>{const m=String(req.query.month||req.body?.month||'');if(!monthOK(m)){res.status(400).json({error:'월을 YYYY-MM 형식으로 입력하세요.'});return null}return m};
 async function periodFor(c,kind,m){const r=await c.query('SELECT start_date::text AS start_date,deadline_date::text AS deadline_date FROM monthly_deadlines WHERE kind=$1 AND month=$2',[kind,m+'-01']);return r.rows[0]||null}
 async function isClosed(c,kind,m){const period=await periodFor(c,kind,m),today=seoulDate();return !period?.start_date||today<period.start_date||today>period.deadline_date}
 async function lateFlowAllowed(c,req,m,eid){
  if(String(req.user.id)!==String(eid))return false;
  const r=await c.query("SELECT 1 FROM attendance_registration_progress WHERE employee_id=$1 AND month=$2::date AND flow_stage IS NOT NULL AND flow_stage<>'completed'",[eid,m+'-01']);
  return r.rowCount>0;
 }
 app.get('/api/deadlines',user,wrap(async(req,res)=>{const m=monthParam(req,res);if(!m)return;const rows=(await pool.query('SELECT kind,start_date::text AS start_date,deadline_date::text AS deadline_date FROM monthly_deadlines WHERE month=$1',[m+'-01'])).rows;const a=rows.find(x=>x.kind==='attendance'),h=rows.find(x=>x.kind==='holiday');res.json({month:m,attendance:a?.deadline_date||null,holiday:h?.deadline_date||null,attendance_start:a?.start_date||null,holiday_start:h?.start_date||null})}));
 app.put('/api/deadlines/common',user,admin,wrap(async(req,res)=>{
  const m=monthParam(req,res);if(!m)return;const start=String(req.body.start_date||''),end=String(req.body.deadline_date||'');
  const [y,mo]=m.split('-').map(Number),prevMonth=new Date(Date.UTC(y,mo-2,1)).toISOString().slice(0,7);
  if(!validDate(start)||!validDate(end)||start>end||start.slice(0,7)!==prevMonth||end.slice(0,7)!==prevMonth)return res.status(400).json({error:'등록 기간은 대상 월의 전월에 지정하고 시작일은 마감일 이전이어야 합니다.'});
  const c=await pool.connect();try{await c.query('BEGIN');await lockPeriods(c,[`attendance:${m}`,`holiday:${m}`]);
   for(const kind of ['attendance','holiday']){
    const old=await periodFor(c,kind,m);if(old?.start_date===start&&old?.deadline_date===end)continue;
    await c.query('INSERT INTO monthly_deadlines(kind,month,start_date,deadline_date) VALUES($1,$2,$3,$4) ON CONFLICT(kind,month) DO UPDATE SET start_date=EXCLUDED.start_date,deadline_date=EXCLUDED.deadline_date',[kind,m+'-01',start,end]);

   }await c.query('COMMIT');res.json({ok:true});
  }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 }));
 app.put('/api/deadlines/:kind',user,admin,wrap(async(req,res)=>{const m=monthParam(req,res);if(!m)return;const kind=req.params.kind;if(!['attendance','holiday'].includes(kind))return res.status(400).json({error:'마감 유형이 올바르지 않습니다.'});const start=String(req.body.start_date||''),date=String(req.body.deadline_date||'');const [y,mo]=m.split('-').map(Number),prev=new Date(Date.UTC(y,mo-2,1)),prevMonth=prev.toISOString().slice(0,7);if(!validDate(start)||!validDate(date)||start>date||start.slice(0,7)!==prevMonth||date.slice(0,7)!==prevMonth)return res.status(400).json({error:'등록 시작일과 마감일은 대상 월의 전월에 지정하고, 시작일은 마감일 이전이어야 합니다.'});const c=await pool.connect();try{await c.query('BEGIN');await lockPeriods(c,[`${kind}:${m}`]);const old=(await c.query('SELECT start_date::text AS start_date,deadline_date::text AS deadline_date FROM monthly_deadlines WHERE kind=$1 AND month=$2 FOR UPDATE',[kind,m+'-01'])).rows[0];if(old?.start_date===start&&old?.deadline_date===date){await c.query('COMMIT');return res.json({ok:true,unchanged:true})}await c.query('INSERT INTO monthly_deadlines(kind,month,start_date,deadline_date) VALUES($1,$2,$3,$4) ON CONFLICT(kind,month) DO UPDATE SET start_date=EXCLUDED.start_date,deadline_date=EXCLUDED.deadline_date',[kind,m+'-01',start,date]);await c.query('COMMIT');res.json({ok:true})}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}}));
 // Saturdays are generated on demand. Exclusions stay in the database so they are never regenerated.
 app.get('/api/holidays',user,wrap(async(req,res)=>{const m=monthParam(req,res);if(!m)return;await syncPublicHolidays(m);await pool.query(`INSERT INTO holiday_dates(holiday_date,label,auto_saturday) SELECT d::date,'토요일',true FROM generate_series($1::date, ($1::date + interval '1 month - 1 day')::date, interval '1 day') AS d WHERE EXTRACT(DOW FROM d)=6 ON CONFLICT(holiday_date) DO NOTHING`,[m+'-01']);const rows=(await pool.query(`SELECT id,holiday_date::text AS holiday_date,label FROM holiday_dates WHERE holiday_date >= $1::date AND holiday_date < ($1::date+interval '1 month') AND excluded=false ORDER BY holiday_date`,[m+'-01'])).rows;res.json(rows)}));
 app.get('/api/holiday-source-status',user,admin,wrap(async(req,res)=>{const m=monthParam(req,res);if(!m)return;res.json(await syncPublicHolidays(m))}));
 app.post('/api/holidays',user,admin,wrap(async(req,res)=>{const d=String(req.body.holiday_date||''),label=String(req.body.label||'').trim();if(!validDate(d)||label.length>80)return res.status(400).json({error:'날짜 또는 명칭을 확인하세요.'});const c=await pool.connect();try{await c.query('BEGIN');await lockPeriods(c,periodKeys('holiday',d));const r=await c.query(`INSERT INTO holiday_dates(holiday_date,label,excluded) VALUES($1,$2,false) ON CONFLICT(holiday_date) DO UPDATE SET excluded=false,label=EXCLUDED.label WHERE holiday_dates.excluded=true RETURNING id`,[d,label]);if(!r.rowCount){await c.query('ROLLBACK');return res.status(409).json({error:'이미 등록된 날짜입니다.'})}await c.query('COMMIT');res.json({ok:true})}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}}));
 app.delete('/api/holidays/:id',user,admin,wrap(async(req,res)=>{const c=await pool.connect();try{await c.query('BEGIN');const old=(await c.query('SELECT id,holiday_date::text AS holiday_date,label FROM holiday_dates WHERE id=$1 AND excluded=false FOR UPDATE',[req.params.id])).rows[0];if(!old){await c.query('ROLLBACK');return res.status(404).json({error:'날짜가 없습니다.'})}await c.query('UPDATE holiday_dates SET excluded=true WHERE id=$1',[old.id]);await c.query('COMMIT');res.json({ok:true})}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}}));
 app.get('/api/holiday-preferences',user,wrap(async(req,res)=>{const m=monthParam(req,res);if(!m)return;const rows=(await pool.query(`SELECT p.holiday_id,p.employee_id,p.status,p.night_status,p.note,h.holiday_date::text AS holiday_date,e.name,e.employee_no FROM holiday_preferences p JOIN holiday_dates h ON h.id=p.holiday_id JOIN employees e ON e.id=p.employee_id WHERE h.excluded=false AND h.holiday_date >= $1::date AND h.holiday_date < ($1::date+interval '1 month') ORDER BY h.holiday_date,e.name`,[m+'-01'])).rows;res.json(req.user.role==='admin'?rows:req.user.role==='workplace_admin'?rows.filter(x=>mayManage(req.scope,x.employee_id)):rows.filter(x=>String(x.employee_id)===String(req.user.id)))}));
 // Initialise only missing dates when an employee actually enters the registration step.
 // Existing preferences and notes must never be overwritten.
 app.put('/api/holiday-preferences/initialize',user,wrap(async(req,res)=>{
  const m=monthParam(req,res);if(!m)return;
  const eid=['admin','workplace_admin'].includes(req.user.role)&&req.body.employee_id?Number(req.body.employee_id):Number(req.user.id);
  if(!Number.isSafeInteger(eid)||eid<1)return res.status(400).json({error:'직원을 확인하세요.'});
  if(req.user.role==='workplace_admin'&&String(eid)!==String(req.user.id)&&!mayManage(req.scope,eid))return res.status(403).json({error:'담당 그룹의 직원만 변경할 수 있습니다.'});
  const c=await pool.connect();try{
   await c.query('BEGIN');await lockPeriods(c,[`holiday:${m}`]);
   if(!['admin','workplace_admin'].includes(req.user.role)&&await isClosed(c,'holiday',m)&&!await lateFlowAllowed(c,req,m,eid)){await c.query('ROLLBACK');return res.status(403).json({error:'휴일근무 등록 기간이 아닙니다.'})}
   if(!(await c.query('SELECT id FROM employees WHERE id=$1 AND active=true',[eid])).rowCount){await c.query('ROLLBACK');return res.status(400).json({error:'활성 직원을 선택하세요.'})}
   const result=await c.query(`INSERT INTO holiday_preferences(holiday_id,employee_id,status,night_status,note)
    SELECT h.id,$2,'available','allowed','' FROM holiday_dates h
    WHERE h.excluded=false AND h.holiday_date >= $1::date AND h.holiday_date < ($1::date+interval '1 month')
    ON CONFLICT(holiday_id,employee_id) DO NOTHING RETURNING holiday_id`,[m+'-01',eid]);
   await c.query('COMMIT');res.json({ok:true,created:result.rowCount});
  }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 }));
 app.put('/api/holiday-preferences/bulk-available',user,wrap(async(req,res)=>{
  const m=monthParam(req,res);if(!m)return;
  const eid=['admin','workplace_admin'].includes(req.user.role)&&req.body.employee_id?Number(req.body.employee_id):Number(req.user.id);
  if(!Number.isSafeInteger(eid)||eid<1)return res.status(400).json({error:'직원을 확인하세요.'});if(req.user.role==='workplace_admin'&&String(eid)!==String(req.user.id)&&!mayManage(req.scope,eid))return res.status(403).json({error:'담당 그룹의 직원만 변경할 수 있습니다.'});
  const c=await pool.connect();try{await c.query('BEGIN');await lockPeriods(c,[`holiday:${m}`]);
   if(!['admin','workplace_admin'].includes(req.user.role)&&await isClosed(c,'holiday',m)&&!await lateFlowAllowed(c,req,m,eid)){await c.query('ROLLBACK');return res.status(403).json({error:'휴일근무 등록 기간이 아닙니다.'})}
   if(!(await c.query('SELECT id FROM employees WHERE id=$1 AND active=true',[eid])).rowCount){await c.query('ROLLBACK');return res.status(400).json({error:'활성 직원을 선택하세요.'})}
   const dates=(await c.query(`SELECT h.id,h.holiday_date::text AS holiday_date,p.status,p.night_status,p.note FROM holiday_dates h LEFT JOIN holiday_preferences p ON p.holiday_id=h.id AND p.employee_id=$2 WHERE h.excluded=false AND h.holiday_date >= $1::date AND h.holiday_date < ($1::date+interval '1 month') ORDER BY h.holiday_date`,[m+'-01',eid])).rows;
   let changed=0;for(const h of dates){if(h.status==='available'&&h.night_status==='allowed')continue;
    await c.query(`INSERT INTO holiday_preferences(holiday_id,employee_id,status,night_status,note) VALUES($1,$2,'available','allowed','') ON CONFLICT(holiday_id,employee_id) DO UPDATE SET status='available',night_status='allowed',updated_at=now()`,[h.id,eid]);
    changed++;
   }await c.query('COMMIT');res.json({ok:true,changed,total:dates.length});
  }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 }));
 app.put('/api/holiday-preferences/:holidayId',user,wrap(async(req,res)=>{const id=Number(req.params.holidayId),eid=['admin','workplace_admin'].includes(req.user.role)&&req.body.employee_id?Number(req.body.employee_id):Number(req.user.id),status=String(req.body.status||''),night=String(req.body.night_status||''),note=String(req.body.note||'').trim();if(!Number.isSafeInteger(id)||!Number.isSafeInteger(eid)||!holidayStatus.includes(status)||!nightStatus[status].includes(night)||note.length>300)return res.status(400).json({error:'입력값을 확인하세요.'});if(req.user.role==='workplace_admin'&&String(eid)!==String(req.user.id)&&!mayManage(req.scope,eid))return res.status(403).json({error:'담당 그룹의 직원만 변경할 수 있습니다.'});const c=await pool.connect();try{await c.query('BEGIN');const h=(await c.query('SELECT holiday_date::text AS d FROM holiday_dates WHERE excluded=false AND id=$1',[id])).rows[0];if(!h){await c.query('ROLLBACK');return res.status(404).json({error:'휴일이 없습니다.'})}await lockPeriods(c,periodKeys('holiday',h.d));if(!['admin','workplace_admin'].includes(req.user.role)&&await isClosed(c,'holiday',h.d.slice(0,7))&&!await lateFlowAllowed(c,req,h.d.slice(0,7),eid)){await c.query('ROLLBACK');return res.status(403).json({error:'휴일근무 등록이 마감되었습니다.'})}const emp=(await c.query('SELECT id FROM employees WHERE id=$1 AND active=true',[eid])).rows[0];if(!emp){await c.query('ROLLBACK');return res.status(400).json({error:'활성 직원을 선택하세요.'})}const old=(await c.query('SELECT status,night_status,note FROM holiday_preferences WHERE holiday_id=$1 AND employee_id=$2 FOR UPDATE',[id,eid])).rows[0];if(old&&old.status===status&&old.night_status===night&&old.note===note){await c.query('COMMIT');return res.json({ok:true,unchanged:true})}await c.query('INSERT INTO holiday_preferences(holiday_id,employee_id,status,night_status,note) VALUES($1,$2,$3,$4,$5) ON CONFLICT(holiday_id,employee_id) DO UPDATE SET status=EXCLUDED.status,night_status=EXCLUDED.night_status,note=EXCLUDED.note,updated_at=now()',[id,eid,status,night,note]);await c.query('COMMIT');res.json({ok:true})}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}}));
 app.delete('/api/holiday-preferences/:holidayId',user,wrap(async(req,res)=>{const id=Number(req.params.holidayId),eid=['admin','workplace_admin'].includes(req.user.role)&&req.query.employee_id?Number(req.query.employee_id):Number(req.user.id);if(req.user.role==='workplace_admin'&&String(eid)!==String(req.user.id)&&!mayManage(req.scope,eid))return res.status(403).json({error:'담당 그룹의 직원만 변경할 수 있습니다.'});const c=await pool.connect();try{await c.query('BEGIN');const h=(await c.query('SELECT holiday_date::text AS d FROM holiday_dates WHERE excluded=false AND id=$1',[id])).rows[0];if(!h){await c.query('ROLLBACK');return res.status(404).json({error:'휴일이 없습니다.'})}await lockPeriods(c,periodKeys('holiday',h.d));if(!['admin','workplace_admin'].includes(req.user.role)&&await isClosed(c,'holiday',h.d.slice(0,7))&&!await lateFlowAllowed(c,req,h.d.slice(0,7),eid)){await c.query('ROLLBACK');return res.status(403).json({error:'등록이 마감되었습니다.'})}const old=(await c.query('DELETE FROM holiday_preferences WHERE holiday_id=$1 AND employee_id=$2 RETURNING status,night_status,note',[id,eid])).rows[0];await c.query('COMMIT');res.json({ok:true})}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}}));
 app.get('/api/employee-summary',user,wrap(async(req,res)=>{
  const m=monthParam(req,res);if(!m)return;
  const manager=req.user.role==='workplace_admin',privileged=req.user.role==='admin'||manager;
  const eid=privileged?Number(req.query.employee_id||0):Number(req.user.id);
  if(!Number.isSafeInteger(eid)||eid<0)return res.status(400).json({error:'직원 선택을 확인하세요.'});
  if(manager&&eid&&!req.scope.employeeIds.includes(String(eid)))return res.status(403).json({error:'담당 그룹의 직원만 조회할 수 있습니다.'});
  const filtered=manager?' AND e.id=ANY($3::bigint[])':'',params=manager?[m+'-01',eid||null,req.scope.employeeIds]:[m+'-01',privileged?(eid||null):eid];
  const att=await pool.query(`SELECT a.id,a.employee_id,e.name,e.employee_no,a.type,a.start_date::text AS start_date,a.end_date::text AS end_date,to_char(a.start_time,'HH24:MI') AS start_time,to_char(a.end_time,'HH24:MI') AS end_time,a.note FROM attendance a JOIN employees e ON e.id=a.employee_id WHERE a.start_date < ($1::date+interval '1 month') AND a.end_date >= $1::date AND ($2::bigint IS NULL OR a.employee_id=$2)${filtered} ORDER BY e.name,a.start_date`,params);
  const prefs=await pool.query(`SELECT p.employee_id,e.name,e.employee_no,h.holiday_date::text AS holiday_date,p.status,p.night_status FROM holiday_preferences p JOIN employees e ON e.id=p.employee_id JOIN holiday_dates h ON h.id=p.holiday_id WHERE h.excluded=false AND h.holiday_date >= $1::date AND h.holiday_date < ($1::date+interval '1 month') AND ($2::bigint IS NULL OR p.employee_id=$2)${filtered} ORDER BY e.name,h.holiday_date`,params);
  res.json({attendance:att.rows,holiday:prefs.rows});
 }));
 // The admin-only warning uses the same cluster database-size measure that
 // Supabase documents for its database usage report. No row data is returned.
 app.get('/api/database-usage',user,admin,wrap(async(req,res)=>{
  const result=await pool.query('SELECT sum(pg_database_size(datname))::bigint AS bytes FROM pg_database');
  if(result.rows[0]?.bytes==null)throw Error('Database size unavailable');
  const bytes=Number(result.rows[0].bytes);
  if(!Number.isSafeInteger(bytes)||bytes<0)throw Error('Database size unavailable');
  res.set('Cache-Control','no-store');
  res.json({bytes});
 }));
};
