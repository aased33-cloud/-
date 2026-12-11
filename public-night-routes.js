'use strict';
const {seoulDate}=require('./rules');
const {add}=require('./shift-rules');

module.exports=function publicNightRoutes(app,pool,wrap,limiter,today=seoulDate){
 app.get('/api/public/night-workers',limiter,wrap(async(req,res)=>{
  const week=req.query.week===undefined?'0':req.query.week;
  if(typeof week!=='string'||!['0','1'].includes(week))return res.status(400).json({error:'조회할 주를 확인하세요.'});
  res.set('Cache-Control','no-store');
  const currentDate=today(),weekday=new Date(currentDate+'T00:00:00Z').getUTCDay(),sunday=add(currentDate,-weekday+Number(week)*7),monday=add(sunday,1);
  const [assignments,overrides]=await Promise.all([
   pool.query(`SELECT w.workplace,w.slot,e.name FROM weekly_shift_assignments w LEFT JOIN employees e ON e.id=w.employee_id WHERE w.shift='야간' AND ((w.workplace='하림' AND w.week_start=$1::date) OR (w.workplace='동우' AND w.week_start=$2::date)) ORDER BY w.slot`,[monday,sunday]),
   pool.query(`SELECT o.workplace,o.slot,to_char(o.work_date,'YYYY-MM-DD') AS work_date,e.name FROM weekly_shift_overrides o LEFT JOIN employees e ON e.id=o.employee_id WHERE o.shift='야간' AND ((o.workplace='하림' AND o.week_start=$1::date AND o.work_date BETWEEN $1::date AND ($1::date+5)) OR (o.workplace='동우' AND o.week_start=$2::date AND o.work_date BETWEEN $2::date AND ($2::date+5))) ORDER BY o.work_date,o.slot`,[monday,sunday])
  ]);
  const workplaces=[['하림',monday],['동우',sunday]].map(([workplace,start])=>({workplace,start,end:add(start,5),slots:[1,2].map(slot=>({name:assignments.rows.find(x=>x.workplace===workplace&&Number(x.slot)===slot)?.name||null,changes:overrides.rows.filter(x=>x.workplace===workplace&&Number(x.slot)===slot).map(x=>({date:x.work_date,name:x.name||null}))}))}));
  res.json({workplaces});
 }));
};
