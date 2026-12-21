'use strict';
const R=require('./shift-rules');
const {lockPeriods}=require('./period-locks');
const {months,validDate}=require('./rules');
const {workplaceGroup,mayManage}=require('./workplace-groups');
const monthOK=m=>/^\d{4}-(0[1-9]|1[0-2])$/.test(m||'');
const previous=m=>{const [y,n]=m.split('-').map(Number);return new Date(Date.UTC(y,n-2,1)).toISOString().slice(0,7)};
function selected(req,res){const month=String(req.query.month||req.body?.month||''),workplace=String(req.query.workplace||req.body?.workplace||''),shift=String(req.query.shift||req.body?.shift||''),start=String(req.query.week_start||req.body?.week_start||''),spec=R.shiftSpec(workplace,shift);if(!monthOK(month)||!spec||!R.weeks(month,workplace,shift).some(w=>w.start===start)){res.status(400).json({error:'월과 근무 주간을 확인하세요.'});return null}return {month,workplace,shift,start,end:R.add(start,spec.days-1),spec}}
async function candidates(c,q){
 const people=(await c.query(`SELECT e.id,e.name,e.employee_no,e.role,a.workplace AS base,COALESCE(n.blocked,false) AS night_blocked FROM employees e LEFT JOIN monthly_workplace_assignments a ON a.employee_id=e.id AND a.month=$1::date LEFT JOIN employee_night_exclusions n ON n.employee_id=e.id WHERE e.active=true ORDER BY e.name,e.employee_no`,[q.month+'-01'])).rows;
 const attend=(await c.query(`SELECT employee_id,type,start_date::text AS start_date,end_date::text AS end_date FROM attendance WHERE start_date <= $2::date AND end_date >= $1::date`,[q.start,q.end])).rows;
 const off=q.shift==='야간'?(await c.query('SELECT employee_id FROM night_unavailable_weeks WHERE workplace=$1 AND week_start=$2::date',[q.workplace,q.start])).rows:[];
 const restriction=q.workplace+q.shift,restrictions=(await c.query('SELECT employee_id FROM employee_shift_restrictions WHERE restriction=$1',[restriction])).rows;
 const assigned=(await c.query(`SELECT employee_id,workplace,shift,week_start::text AS week_start,slot FROM weekly_shift_assignments WHERE week_start >= ($1::date-interval '6 days') AND week_start <= $2::date`,[q.start,q.end])).rows;
 const support=(await c.query('SELECT employee_id,workplace FROM daily_workplace_support WHERE work_date >= $1::date AND work_date <= $2::date',[q.start,q.end])).rows;
 return people.map(p=>{
  const id=String(p.id),items=attend.filter(x=>String(x.employee_id)===id),unavailable=R.hasAttendance(items,q.start,q.end,q.shift==='야간'),reasons=[];
  if(q.shift==='야간'){
   if(!R.inNightPool(p.base,q.workplace))reasons.push('기본 작업장 기준 제외');
   if(p.night_blocked)reasons.push('관리자 야간 불가');
   if(off.some(x=>String(x.employee_id)===id))reasons.push('불가능 주간 등록');
   if(unavailable)reasons.push('해당 주 평일 근태');
  }else if(q.workplace==='하림'&&q.shift==='조출'&&['admin','workplace_admin'].includes(p.role))reasons.push('관리자 조출 불가');else if(restrictions.some(x=>String(x.employee_id)===id))reasons.push('관리자 근무 불가');
  const overlaps=assigned.filter(x=>String(x.employee_id)===id&&!(x.workplace===q.workplace&&x.shift===q.shift&&x.week_start===q.start));
  if(support.some(x=>String(x.employee_id)===id&&x.workplace!==q.workplace))reasons.push('다른 작업장 날짜별 지원');
  if(overlaps.some(x=>{const spec=R.shiftSpec(x.workplace,x.shift);return spec&&x.week_start<=q.end&&R.add(x.week_start,spec.days-1)>=q.start}))reasons.push('다른 주별 근무와 중복');
  return {id:p.id,name:p.name,employee_no:p.employee_no,base:p.base,attendance:q.shift!=='야간'&&unavailable,reasons};
 }).sort((a,b)=>a.reasons.length-b.reasons.length||Number(a.attendance)-Number(b.attendance)||Number(b.base===q.workplace)-Number(a.base===q.workplace)||a.name.localeCompare(b.name,'ko'));
}
async function hasDayOverlap(c,q,slot,id,day){
 const rows=(await c.query(`SELECT w.workplace,w.shift,w.week_start::text AS week_start,w.slot,CASE WHEN o.work_date IS NULL THEN w.employee_id ELSE o.employee_id END AS employee_id FROM weekly_shift_assignments w LEFT JOIN weekly_shift_overrides o ON o.workplace=w.workplace AND o.shift=w.shift AND o.week_start=w.week_start AND o.slot=w.slot AND o.work_date=$1::date WHERE w.week_start <= $1::date AND w.week_start >= ($1::date-interval '6 days')`,[day])).rows;
 return rows.some(x=>{const spec=R.shiftSpec(x.workplace,x.shift);return spec&&day<=R.add(x.week_start,spec.days-1)&&String(x.employee_id)===String(id)&&!(x.workplace===q.workplace&&x.shift===q.shift&&x.week_start===q.start&&Number(x.slot)===slot)});
}
async function holidayPlanConflict(c,q,slot,id,day){
 const shift=q.workplace==='하림'&&q.shift==='조출'?'주간':q.shift;
 const r=await c.query('SELECT 1 FROM holiday_plan_assignments WHERE work_date=$1::date AND (employee_id=$2 OR (workplace=$3 AND shift=$4 AND slot=$5)) LIMIT 1',[day,id,q.workplace,shift,slot]);
 return r.rowCount>0;
}
module.exports=function attachShifts(app,pool,user,admin,wrap,scopedAdmin=admin){
 const groupAllowed=(req,workplace)=>req.user.role!=='workplace_admin'||!!req.scope?.group&&workplaceGroup(workplace)===req.scope.group;
 const employeeAllowed=(req,id)=>req.user.role!=='workplace_admin'||id==null||mayManage(req.scope,id);
 app.get('/api/weekly-shift/weeks',user,scopedAdmin,wrap(async(req,res)=>{
  const month=String(req.query.month||'');if(!monthOK(month))return res.status(400).json({error:'월을 확인하세요.'});
  const options=[['하림','조출'],['하림','야간'],['동우','후출'],['동우','야간'],['싱그린','조출'],['싱그린','후출']];
  res.json(options.filter(([workplace])=>groupAllowed(req,workplace)).map(([workplace,shift])=>({workplace,shift,slots:R.shiftSpec(workplace,shift).slots,weeks:R.weeks(month,workplace,shift)})));
 }));
 app.get('/api/weekly-shift/month',user,scopedAdmin,wrap(async(req,res)=>{
  const month=String(req.query.month||'');if(!monthOK(month))return res.status(400).json({error:'월을 확인하세요.'});
  const options=[['하림','조출'],['하림','야간'],['동우','후출'],['동우','야간'],['싱그린','조출'],['싱그린','후출']].map(([workplace,shift])=>({workplace,shift,slots:R.shiftSpec(workplace,shift).slots,weeks:R.weeks(month,workplace,shift)}));
  const assignments=(await pool.query(`SELECT workplace,shift,week_start::text AS week_start,slot,employee_id FROM weekly_shift_assignments WHERE week_start >= ($1::date-interval '7 days') AND week_start < ($1::date+interval '1 month')`,[month+'-01'])).rows;
  const overrides=(await pool.query(`SELECT workplace,shift,week_start::text AS week_start,slot,work_date::text AS work_date,employee_id FROM weekly_shift_overrides WHERE work_date >= ($1::date-interval '7 days') AND work_date < ($1::date+interval '1 month 7 days')`,[month+'-01'])).rows;
  if(req.user.role==='workplace_admin'){const safe=x=>x.filter(a=>groupAllowed(req,a.workplace)).map(a=>({...a,employee_id:employeeAllowed(req,a.employee_id)?a.employee_id:null}));return res.json({options:options.filter(a=>groupAllowed(req,a.workplace)),assignments:safe(assignments),overrides:safe(overrides)})}res.json({options,assignments,overrides});
 }));
 app.get('/api/weekly-shift',user,scopedAdmin,wrap(async(req,res)=>{
  const q=selected(req,res);if(!q)return;if(!groupAllowed(req,q.workplace))return res.status(403).json({error:'담당 그룹의 근무표만 수정할 수 있습니다.'});const rows=(await pool.query('SELECT slot,employee_id FROM weekly_shift_assignments WHERE workplace=$1 AND shift=$2 AND week_start=$3::date ORDER BY slot',[q.workplace,q.shift,q.start])).rows;
  const counts=(await pool.query(`SELECT employee_id,week_start::text AS week_start FROM weekly_shift_assignments WHERE workplace=$1 AND shift=$2 AND week_start >= ($3::date-interval '7 days') AND week_start < ($4::date+interval '1 month')`,[q.workplace,q.shift,previous(q.month)+'-01',q.month+'-01'])).rows;
  const overrides=(await pool.query('SELECT slot,work_date::text AS work_date,employee_id FROM weekly_shift_overrides WHERE workplace=$1 AND shift=$2 AND week_start=$3::date ORDER BY work_date,slot',[q.workplace,q.shift,q.start])).rows;
  const replacements=(await pool.query(`SELECT o.employee_id,o.week_start::text AS week_start,count(DISTINCT o.work_date)::int AS days FROM weekly_shift_overrides o JOIN weekly_shift_assignments w USING(workplace,shift,week_start,slot) WHERE o.workplace=$1 AND o.shift=$2 AND o.employee_id IS NOT NULL AND o.employee_id<>w.employee_id AND o.week_start >= ($3::date-interval '7 days') AND o.week_start < ($4::date+interval '1 month') GROUP BY o.employee_id,o.week_start`,[q.workplace,q.shift,previous(q.month)+'-01',q.month+'-01'])).rows;
  const people=await candidates(pool,q);for(const p of people){p.previous_count=0;p.current_count=0;for(const x of counts.filter(x=>String(x.employee_id)===String(p.id))){const m=R.countMonth(x.week_start);if(m===q.month)p.current_count++;if(m===previous(q.month))p.previous_count++}for(const x of replacements.filter(x=>String(x.employee_id)===String(p.id)&&x.days>=3)){const m=R.countMonth(x.week_start);if(m===q.month)p.current_count+=0.5;if(m===previous(q.month))p.previous_count+=0.5}}
  const friday=q.workplace==='동우'&&q.shift==='야간'?2:null;
  const safe=x=>req.user.role==='workplace_admin'?x.map(a=>({...a,employee_id:employeeAllowed(req,a.employee_id)?a.employee_id:null})):x;res.json({week:q.start,end:q.end,assignments:safe(rows),overrides:safe(overrides),candidates:req.user.role==='workplace_admin'?people.filter(p=>employeeAllowed(req,p.id)):people,friday_slot:friday});
 }));
 app.put('/api/weekly-shift',user,scopedAdmin,wrap(async(req,res)=>{
  const q=selected(req,res);if(!q)return;if(!groupAllowed(req,q.workplace))return res.status(403).json({error:'담당 그룹의 근무표만 수정할 수 있습니다.'});const slot=Number(req.body.slot),id=req.body.employee_id===null?null:Number(req.body.employee_id);
  if(!Number.isSafeInteger(slot)||slot<1||slot>q.spec.slots||(id!==null&&(!Number.isSafeInteger(id)||id<1)))return res.status(400).json({error:'담당자 또는 근무 칸을 확인하세요.'});
  if(!employeeAllowed(req,id))return res.status(403).json({error:'담당 그룹의 직원만 선택할 수 있습니다.'});
  const c=await pool.connect();try{await c.query('BEGIN');await lockPeriods(c,months(q.start,q.end).flatMap(m=>[`attendance:${m}`,`holiday:${m}`]));
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',['monthly-workplaces-v1',q.month]);
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',['weekly-shifts-v1',q.start]);
   if(id!==null){await c.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',['shift-restrictions-v1',String(id)]);await c.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',['night-exclusions-v1',String(id)])}
   if(id!==null){const person=(await candidates(c,q)).find(p=>Number(p.id)===id);if(!person||person.reasons.length){await c.query('ROLLBACK');return res.status(409).json({error:'현재 선택할 수 없는 직원입니다.'})}
    const existing=(await c.query('SELECT slot FROM weekly_shift_assignments WHERE workplace=$1 AND shift=$2 AND week_start=$3::date AND employee_id=$4',[q.workplace,q.shift,q.start,id])).rows[0];if(existing&&Number(existing.slot)!==slot){await c.query('ROLLBACK');return res.status(409).json({error:'같은 주의 다른 칸에 이미 배치되어 있습니다.'})}
    for(let day=q.start;day<=q.end;day=R.add(day,1)){if(await hasDayOverlap(c,q,slot,id,day)){await c.query('ROLLBACK');return res.status(409).json({error:'해당 주의 날짜별 근무에 이미 배치되어 있습니다.'})}if(await holidayPlanConflict(c,q,slot,id,day)){await c.query('ROLLBACK');return res.status(409).json({error:'해당 주의 휴일근무 배치와 충돌합니다. 휴일 배치를 먼저 확인하세요.'})}}
   }
   const old=(await c.query('SELECT employee_id FROM weekly_shift_assignments WHERE workplace=$1 AND shift=$2 AND week_start=$3::date AND slot=$4',[q.workplace,q.shift,q.start,slot])).rows[0]?.employee_id||null;
   if(!employeeAllowed(req,old)){await c.query('ROLLBACK');return res.status(403).json({error:'담당 그룹 밖 직원의 배치는 수정할 수 없습니다.'})}if(String(old??'')===String(id??'')){await c.query('COMMIT');return res.json({ok:true,unchanged:true})}
   if(id===null){const hasOverrides=await c.query('SELECT 1 FROM weekly_shift_overrides WHERE workplace=$1 AND shift=$2 AND week_start=$3::date AND slot=$4 LIMIT 1',[q.workplace,q.shift,q.start,slot]);if(hasOverrides.rowCount){await c.query('ROLLBACK');return res.status(409).json({error:'날짜별 대체를 먼저 기본 담당으로 되돌린 뒤 주 담당자를 해제하세요.'})}await c.query('DELETE FROM weekly_shift_assignments WHERE workplace=$1 AND shift=$2 AND week_start=$3::date AND slot=$4',[q.workplace,q.shift,q.start,slot]);}
   else await c.query('INSERT INTO weekly_shift_assignments(workplace,shift,week_start,slot,employee_id) VALUES($1,$2,$3::date,$4,$5) ON CONFLICT(workplace,shift,week_start,slot) DO UPDATE SET employee_id=EXCLUDED.employee_id,updated_at=now()',[q.workplace,q.shift,q.start,slot,id]);

   await c.query('COMMIT');res.json({ok:true});
  }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 }));
 app.put('/api/weekly-shift/friday-time',user,scopedAdmin,wrap(async(req,res)=>{
  const q=selected(req,res);if(!q)return;if(!groupAllowed(req,q.workplace))return res.status(403).json({error:'담당 그룹의 근무표만 수정할 수 있습니다.'});if(q.workplace!=='동우'||q.shift!=='야간')return res.status(400).json({error:'동우 야간 주간을 선택하세요.'});const slot=req.body.slot===null?null:Number(req.body.slot);if(slot!==null&&slot!==2)return res.status(409).json({error:'금요일 특별시간은 동우 야간 담당 2로 고정되어 있습니다.'});
  const c=await pool.connect();try{await c.query('BEGIN');await lockPeriods(c,months(q.start,q.end).flatMap(m=>[`attendance:${m}`,`holiday:${m}`]));await c.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',['weekly-shifts-v1',q.start]);
   const before=(await c.query('SELECT slot FROM dongwoo_friday_time WHERE week_start=$1::date',[q.start])).rows[0]?.slot??null;if(req.user.role==='workplace_admin'&&(slot??before)!==null){const current=(await c.query("SELECT employee_id FROM weekly_shift_assignments WHERE workplace='동우' AND shift='야간' AND week_start=$1::date AND slot=$2",[q.start,slot??before])).rows[0]?.employee_id;if(current!=null&&!employeeAllowed(req,current)){await c.query('ROLLBACK');return res.status(403).json({error:'담당 그룹 밖 직원의 배치는 수정할 수 없습니다.'})}}
   if(slot!==null&&!(await c.query("SELECT 1 FROM weekly_shift_assignments WHERE workplace='동우' AND shift='야간' AND week_start=$1::date AND slot=$2",[q.start,slot])).rowCount){await c.query('ROLLBACK');return res.status(409).json({error:'먼저 해당 야간 담당자를 지정하세요.'})}
   if(slot===null)await c.query('DELETE FROM dongwoo_friday_time WHERE week_start=$1::date',[q.start]);else await c.query('INSERT INTO dongwoo_friday_time(week_start,slot) VALUES($1::date,$2) ON CONFLICT(week_start) DO UPDATE SET slot=EXCLUDED.slot,updated_at=now()',[q.start,slot]);
   await c.query('COMMIT');res.json({ok:true});
  }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 }));
 app.put('/api/weekly-shift/override',user,scopedAdmin,wrap(async(req,res)=>{
  const q=selected(req,res);if(!q)return;if(!groupAllowed(req,q.workplace))return res.status(403).json({error:'담당 그룹의 근무표만 수정할 수 있습니다.'});const day=String(req.body.work_date||''),slot=Number(req.body.slot),reset=req.body.reset===true,id=req.body.employee_id===null?null:Number(req.body.employee_id);
  if(!validDate(day)||day<q.start||day>q.end||!Number.isSafeInteger(slot)||slot<1||slot>q.spec.slots||(!reset&&id!==null&&(!Number.isSafeInteger(id)||id<1)))return res.status(400).json({error:'대체 날짜와 직원을 확인하세요.'});
  if(!employeeAllowed(req,id))return res.status(403).json({error:'담당 그룹의 직원만 선택할 수 있습니다.'});
  const c=await pool.connect();try{await c.query('BEGIN');await lockPeriods(c,months(q.start,q.end).flatMap(m=>[`attendance:${m}`,`holiday:${m}`]));
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',['monthly-workplaces-v1',q.month]);
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',['weekly-shifts-v1',q.start]);
   if(!reset&&id!==null){await c.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',['shift-restrictions-v1',String(id)]);await c.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',['night-exclusions-v1',String(id)])}
   const parent=(await c.query('SELECT employee_id FROM weekly_shift_assignments WHERE workplace=$1 AND shift=$2 AND week_start=$3::date AND slot=$4',[q.workplace,q.shift,q.start,slot])).rows[0];
   if(!parent){await c.query('ROLLBACK');return res.status(400).json({error:'먼저 주 담당자를 지정하세요.'})}
   const old=(await c.query('SELECT employee_id FROM weekly_shift_overrides WHERE workplace=$1 AND shift=$2 AND week_start=$3::date AND slot=$4 AND work_date=$5::date',[q.workplace,q.shift,q.start,slot,day])).rows[0];
   const clearSupport=req.body.clear_previous_support_employee_id==null?null:Number(req.body.clear_previous_support_employee_id),previousEffective=old?old.employee_id:parent.employee_id;if(!employeeAllowed(req,parent.employee_id)||!employeeAllowed(req,previousEffective)||!employeeAllowed(req,clearSupport)){await c.query('ROLLBACK');return res.status(403).json({error:'담당 그룹 밖 직원의 배치는 수정할 수 없습니다.'})}
   if(clearSupport!==null&&(!Number.isSafeInteger(clearSupport)||clearSupport<1||Number(previousEffective)!==clearSupport)){await c.query('ROLLBACK');return res.status(409).json({error:'기존 지원자가 변경됐습니다. 화면을 새로고침해 주세요.'})}
   const resetToDefault=reset||(!reset&&id!==null&&String(parent.employee_id)===String(id));
   if(resetToDefault&&(await c.query('SELECT 1 FROM daily_workplace_support WHERE work_date=$1::date AND employee_id=$2 AND workplace<>$3',[day,parent.employee_id,q.workplace])).rowCount){await c.query('ROLLBACK');return res.status(409).json({error:'기본 담당자가 이 날짜에 다른 작업장을 지원하고 있습니다. 먼저 교환이나 지원을 되돌려 주세요.'})}
   if(resetToDefault&&await hasDayOverlap(c,q,slot,parent.employee_id,day)){await c.query('ROLLBACK');return res.status(409).json({error:'기본 담당자가 해당 날짜의 다른 근무에 이미 배치되어 있습니다.'})}
   if(resetToDefault&&await holidayPlanConflict(c,q,slot,parent.employee_id,day)){await c.query('ROLLBACK');return res.status(409).json({error:'해당 날짜의 휴일근무 배치와 충돌합니다.'})}
   if(!resetToDefault&&id!==null){
    if(await holidayPlanConflict(c,q,slot,id,day)){await c.query('ROLLBACK');return res.status(409).json({error:'해당 날짜의 휴일근무 배치와 충돌합니다.'})}
    const person=(await candidates(c,q)).find(p=>Number(p.id)===id);if(!person||person.reasons.length){await c.query('ROLLBACK');return res.status(409).json({error:'현재 선택할 수 없는 직원입니다.'})}
    const conflict=await c.query("SELECT 1 FROM attendance WHERE employee_id=$1 AND start_date <= $2::date AND end_date >= $2::date AND ($3::boolean=false OR type<>'외출') LIMIT 1",[id,day,q.shift==='야간']);
    if(conflict.rowCount){await c.query('ROLLBACK');return res.status(409).json({error:'해당 날짜에 등록된 근태가 있어 대체할 수 없습니다.'})}
    if(await hasDayOverlap(c,q,slot,id,day)){await c.query('ROLLBACK');return res.status(409).json({error:'해당 날짜에 이미 다른 주별 근무가 있습니다.'})}
    const dow=new Date(day+'T00:00:00Z').getUTCDay(),holiday=(await c.query(`SELECT h.id,p.status,p.night_status FROM holiday_dates h LEFT JOIN holiday_preferences p ON p.holiday_id=h.id AND p.employee_id=$2 WHERE h.holiday_date=$1::date AND h.excluded=false`,[day,id])).rows[0];
    if((holiday||dow===6)&&q.shift==='야간'&&holiday?.night_status!=='allowed'){await c.query('ROLLBACK');return res.status(409).json({error:'해당 휴일에 야간 가능으로 등록된 직원만 선택할 수 있습니다.'})}
    if((holiday||dow===6)&&q.shift!=='야간'&&holiday?.status!=='available'&&req.body.confirm_unavailable!==true){await c.query('ROLLBACK');return res.status(409).json({error:'해당 휴일의 근무 가능 여부가 불가능 또는 미등록입니다.',warning:'해당 휴일의 근무 가능 여부가 불가능 또는 미등록입니다. 직접 배치하시겠습니까?'})}
   }
   if(resetToDefault)await c.query('DELETE FROM weekly_shift_overrides WHERE workplace=$1 AND shift=$2 AND week_start=$3::date AND slot=$4 AND work_date=$5::date',[q.workplace,q.shift,q.start,slot,day]);
   else await c.query('INSERT INTO weekly_shift_overrides(workplace,shift,week_start,slot,work_date,employee_id) VALUES($1,$2,$3::date,$4,$5::date,$6) ON CONFLICT(workplace,shift,week_start,slot,work_date) DO UPDATE SET employee_id=EXCLUDED.employee_id,updated_at=now()',[q.workplace,q.shift,q.start,slot,day,id]);
   if(clearSupport!==null&&Number(previousEffective)!==Number(resetToDefault?parent.employee_id:id))await c.query('DELETE FROM daily_workplace_support WHERE work_date=$1::date AND employee_id=$2 AND workplace=$3',[day,clearSupport,q.workplace]);

   await c.query('COMMIT');res.json({ok:true});
  }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 }));
};
module.exports.autoCandidates=candidates;
