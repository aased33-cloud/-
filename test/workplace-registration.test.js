'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite'),express=require('express'),request=require('supertest'),fs=require('node:fs'),path=require('node:path');
const attach=require('../workplace-routes');

async function setup(){
 const db=new PGlite();
 await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;
 CREATE TABLE employees(id bigint PRIMARY KEY,name text,employee_no text,active boolean);
 CREATE TABLE attendance(id bigserial PRIMARY KEY,employee_id bigint,type text,start_date date,end_date date,start_time time,end_time time,note text);
 CREATE TABLE audit_log(id bigserial,actor_id bigint,action text,record_id bigint,before_data jsonb,after_data jsonb,created_at timestamptz DEFAULT now());
 INSERT INTO employees VALUES(1,'관리자','A001',true),(2,'직원','A002',true),(3,'비활성','A003',false);`);
 const migration=fs.readFileSync(path.join(__dirname,'../migration.sql'),'utf8');
 await db.exec(migration);await db.exec(migration); // existing migrations are repeatable
 const client={query:(...args)=>db.query(...args).then(r=>({...r,rowCount:String(args[0]).trim().startsWith('SELECT')?r.rows.length:(r.affectedRows??r.rows.length)})),release:()=>{}};
 const pool={query:client.query,connect:async()=>client},app=express();app.use(express.json());
 const user=(req,res,next)=>{const role=req.get('x-test-role')||'admin';if(role==='anonymous')return res.sendStatus(401);req.user={id:role==='employee'?2:1,role};next()};
 const admin=(req,res,next)=>req.user.role==='admin'?next():res.sendStatus(403);
 const wrap=fn=>(req,res)=>Promise.resolve(fn(req,res)).catch(e=>{console.error(e);res.sendStatus(500)});
 attach(app,pool,user,admin,wrap);require('../shift-routes')(app,pool,user,admin,wrap);return {db,app};
}

test('month assignments copy only empty active employees and preserve older months',async()=>{
 const {db,app}=await setup();try{
  await request(app).put('/api/workplaces/2').send({month:'2026-11',workplace:'하림'}).expect(200);
  const copied=await request(app).post('/api/workplaces/copy-previous').send({month:'2026-12'}).expect(200);assert.equal(copied.body.copied,1);
  await request(app).put('/api/workplaces/2').send({month:'2026-12',workplace:'동우'}).expect(200);
  const previous=await request(app).get('/api/workplaces?month=2026-11').expect(200);assert.equal(previous.body.assignments[0].workplace,'하림');
  const again=await request(app).post('/api/workplaces/copy-previous').send({month:'2026-12'}).expect(200);assert.equal(again.body.copied,0);
  const current=await request(app).get('/api/workplaces?month=2026-12').expect(200);assert.equal(current.body.assignments[0].workplace,'동우');
  await request(app).put('/api/workplaces/3').send({month:'2026-12',workplace:'하림'}).expect(400);
  await request(app).put('/api/workplaces/2').send({month:'2026-12',workplace:'잘못된 작업장'}).expect(400);
  await request(app).get('/api/workplaces?month=2026-12').set('x-test-role','employee').expect(403);
  const own=await request(app).get('/api/my-workplace?month=2026-12').set('x-test-role','employee').expect(200);assert.equal(own.body.workplace,'동우');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM audit_log')).rows[0].n,0);
 }finally{await db.close()}
});

test('employee can confirm no attendance only inside the registration window and when no entry exists',async()=>{
 const {db,app}=await setup();try{
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),month=today.slice(0,7),date=month+'-01';
  await request(app).put('/api/registration-attendance/none').set('x-test-role','employee').send({month}).expect(403);
  await db.query("INSERT INTO monthly_deadlines(kind,month,start_date,deadline_date) VALUES('attendance',$1::date,$2::date,$2::date)",[date,today]);
  await request(app).put('/api/registration-attendance/none').set('x-test-role','employee').send({month}).expect(200);
  let r=await request(app).get('/api/registration-attendance').set('x-test-role','employee').query({month}).expect(200);assert.equal(r.body.no_attendance,true);
  await db.query("INSERT INTO attendance(employee_id,type,start_date,end_date,note) VALUES(2,'연차',$1::date,$1::date,'')",[date]);
  await request(app).put('/api/registration-attendance/none').set('x-test-role','employee').send({month}).expect(409);
  r=await request(app).get('/api/registration-attendance').set('x-test-role','employee').query({month}).expect(200);assert.equal(r.body.no_attendance,false);assert.equal(r.body.items.length,1);
 }finally{await db.close()}
});

test('night selection uses assigned workplace and shares crossing weeks across months',async()=>{
 const {db,app}=await setup();try{
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  await db.query("INSERT INTO monthly_deadlines(kind,month,start_date,deadline_date) VALUES('attendance','2026-12-01',$1::date,$1::date),('attendance','2027-01-01',$1::date,$1::date)",[today]);
  await db.exec("INSERT INTO monthly_workplace_assignments(month,employee_id,workplace) VALUES('2026-12-01',2,'하림'),('2027-01-01',2,'하림')");
  let r=await request(app).get('/api/night-registration?month=2027-01').set('x-test-role','employee').expect(200);assert.equal(r.body.workplace,'하림');assert.deepEqual(r.body.weeks[0],{start:'2026-12-28',end:'2027-01-02',unavailable:false});
  await request(app).put('/api/night-registration').set('x-test-role','employee').send({month:'2027-01',week_start:'2026-12-28',unavailable:true}).expect(200);
  r=await request(app).get('/api/night-registration?month=2026-12').set('x-test-role','employee').expect(200);assert.equal(r.body.weeks.find(w=>w.start==='2026-12-28').unavailable,true);
  await request(app).put('/api/night-registration').set('x-test-role','employee').send({month:'2027-01',confirm:true}).expect(200);r=await request(app).get('/api/night-registration?month=2027-01').set('x-test-role','employee').expect(200);assert.equal(r.body.confirmed,true);
  await request(app).put('/api/night-registration').set('x-test-role','employee').send({month:'2027-01',week_start:'2026-11-01',unavailable:true}).expect(400);
  await request(app).put('/api/night-exclusions/2').set('x-test-role','employee').send({blocked:true}).expect(403);
  await request(app).put('/api/night-exclusions/2').send({blocked:true}).expect(200);r=await request(app).get('/api/night-registration?month=2027-01').set('x-test-role','employee').expect(200);assert.equal(r.body.blocked,true);assert.deepEqual(r.body.weeks,[]);
  await request(app).put('/api/night-registration').set('x-test-role','employee').send({month:'2027-01',confirm:true}).expect(403);
  await request(app).put('/api/night-exclusions/2').send({blocked:false}).expect(200);await db.exec("UPDATE monthly_workplace_assignments SET workplace='앤에프' WHERE month='2027-01-01' AND employee_id=2");
  r=await request(app).get('/api/night-registration?month=2027-01').set('x-test-role','employee').expect(200);assert.equal(r.body.workplace,'동우');assert.equal(r.body.baseWorkplace,'앤에프');assert.equal(r.body.extraTarget,false);assert.equal(r.body.weeks[0].start,'2026-12-27');assert.equal(r.body.weeks[0].end,'2027-01-01');
 }finally{await db.close()}
});

test('night assignment excludes blocked or unavailable employees and permits outings',async()=>{
 const {db,app}=await setup();try{
  await db.exec("INSERT INTO monthly_workplace_assignments(month,employee_id,workplace) VALUES('2026-12-01',1,'하림'),('2026-12-01',2,'싱그린');INSERT INTO attendance(employee_id,type,start_date,end_date,note) VALUES(2,'외출','2026-12-01','2026-12-01','');");
  const q={month:'2026-12',workplace:'하림',shift:'야간',week_start:'2026-11-30'};
  await request(app).get('/api/weekly-shift').set('x-test-role','employee').query(q).expect(403);
  let r=await request(app).get('/api/weekly-shift').query(q).expect(200);assert.equal(r.body.candidates.find(x=>Number(x.id)===2).reasons.length,0);
  await request(app).put('/api/weekly-shift').send({...q,slot:1,employee_id:2}).expect(200);
  await request(app).put('/api/weekly-shift').send({...q,slot:2,employee_id:2}).expect(409);
  await db.exec("INSERT INTO attendance(employee_id,type,start_date,end_date,note) VALUES(1,'병가','2026-12-01','2026-12-01','');");
  r=await request(app).get('/api/weekly-shift').query(q).expect(200);assert(r.body.candidates.find(x=>Number(x.id)===1).reasons.includes('해당 주 평일 근태'));
  await request(app).put('/api/weekly-shift').send({...q,slot:2,employee_id:1}).expect(409);
  await db.exec("DELETE FROM attendance WHERE employee_id=1;INSERT INTO employee_night_exclusions VALUES(1,true,now())");
  r=await request(app).get('/api/weekly-shift').query(q).expect(200);assert(r.body.candidates.find(x=>Number(x.id)===1).reasons.includes('관리자 야간 불가'));
  await request(app).put('/api/weekly-shift').send({...q,slot:2,employee_id:1}).expect(409);
  await request(app).put('/api/weekly-shift').send({...q,slot:1,employee_id:null}).expect(200);
 }finally{await db.close()}
});

test('date substitutes preserve weekly assignment, prevent duplicates, and count only three or more days',async()=>{
 const {db,app}=await setup();try{
  await db.exec("INSERT INTO monthly_workplace_assignments(month,employee_id,workplace) VALUES('2026-12-01',1,'하림'),('2026-12-01',2,'하림')");
  const q={month:'2026-12',workplace:'하림',shift:'조출',week_start:'2026-11-30'};
  await request(app).put('/api/weekly-shift').send({...q,slot:1,employee_id:1}).expect(200);
  await request(app).put('/api/weekly-shift/override').send({...q,slot:1,work_date:'2026-12-01',employee_id:2}).expect(200);
  let r=await request(app).get('/api/weekly-shift').query(q).expect(200);assert.equal(Number(r.body.assignments[0].employee_id),1);assert.equal(r.body.candidates.find(x=>Number(x.id)===2).current_count,0);
  await request(app).put('/api/weekly-shift/override').send({...q,slot:1,work_date:'2026-12-02',employee_id:2}).expect(200);
  await request(app).put('/api/weekly-shift/override').send({...q,slot:1,work_date:'2026-12-03',employee_id:2}).expect(200);
  r=await request(app).get('/api/weekly-shift').query(q).expect(200);assert.equal(r.body.candidates.find(x=>Number(x.id)===2).current_count,0.5);assert.equal(r.body.candidates.find(x=>Number(x.id)===1).current_count,1);
  await request(app).put('/api/weekly-shift').send({...q,slot:1,employee_id:null}).expect(409);
  await db.exec("INSERT INTO attendance(employee_id,type,start_date,end_date,note) VALUES(2,'연차','2026-12-04','2026-12-04','')");
  await request(app).put('/api/weekly-shift/override').send({...q,slot:1,work_date:'2026-12-04',employee_id:2}).expect(409);
  await request(app).put('/api/weekly-shift/override').send({...q,slot:1,work_date:'2026-12-01',reset:true,employee_id:null}).expect(200);
  r=await request(app).get('/api/weekly-shift').query(q).expect(200);assert.equal(r.body.candidates.find(x=>Number(x.id)===2).current_count,0);
 }finally{await db.close()}
});

test('date replacement rejects another person already working the same date',async()=>{
 const {db,app}=await setup();try{
  await db.exec("INSERT INTO monthly_workplace_assignments(month,employee_id,workplace) VALUES('2026-12-01',1,'하림'),('2026-12-01',2,'하림')");
  const q={month:'2026-12',workplace:'하림',shift:'야간',week_start:'2026-11-30'};
  await request(app).put('/api/weekly-shift').send({...q,slot:1,employee_id:1}).expect(200);
  await request(app).put('/api/weekly-shift').send({...q,slot:2,employee_id:2}).expect(200);
  await request(app).put('/api/weekly-shift/override').send({...q,slot:1,work_date:'2026-12-01',employee_id:2}).expect(409);
  const r=await request(app).get('/api/weekly-shift').query(q).expect(200);assert.equal(r.body.overrides.length,0);
 }finally{await db.close()}
});

test('Dongwoo Friday special time stays fixed on slot 2 without blocking removal',async()=>{
 const {db,app}=await setup();try{
  await db.exec("INSERT INTO monthly_workplace_assignments(month,employee_id,workplace) VALUES('2026-12-01',1,'동우'),('2026-12-01',2,'앤에프')");
  const q={month:'2026-12',workplace:'동우',shift:'야간',week_start:'2026-11-29'};
  await request(app).put('/api/weekly-shift/friday-time').send({...q,slot:1}).expect(409);
  await request(app).put('/api/weekly-shift').send({...q,slot:1,employee_id:1}).expect(200);
  await request(app).put('/api/weekly-shift').send({...q,slot:2,employee_id:2}).expect(200);
  await request(app).put('/api/weekly-shift/friday-time').send({...q,slot:2}).expect(200);
  let r=await request(app).get('/api/weekly-shift').query(q).expect(200);assert.equal(r.body.friday_slot,2);
  await request(app).put('/api/weekly-shift').send({...q,slot:2,employee_id:null}).expect(200);
  r=await request(app).get('/api/weekly-shift').query(q).expect(200);assert.equal(r.body.friday_slot,2);
 }finally{await db.close()}
});

test('bulk workplace assignment is atomic, rejects already assigned employees and preserves other months',async()=>{
 const {db,app}=await setup();try{
  await db.exec("INSERT INTO employees VALUES(4,'직원2','A004',true); INSERT INTO monthly_workplace_assignments(month,employee_id,workplace) VALUES('2026-11-01',1,'동우')");
  await request(app).post('/api/workplaces/bulk').set('x-test-role','employee').send({month:'2026-12',workplace:'하림',employee_ids:[1,2]}).expect(403);
  await request(app).post('/api/workplaces/bulk').send({month:'2026-12',workplace:'하림',employee_ids:[1,1]}).expect(400);
  await request(app).post('/api/workplaces/bulk').send({month:'2026-12',workplace:'하림',employee_ids:[1,3]}).expect(400);
  let r=await request(app).post('/api/workplaces/bulk').send({month:'2026-12',workplace:'하림',employee_ids:[1,2]}).expect(200);assert.equal(r.body.assigned,2);
  await request(app).post('/api/workplaces/bulk').send({month:'2026-12',workplace:'동우',employee_ids:[2,4]}).expect(409);
  r=await request(app).get('/api/workplaces?month=2026-12').expect(200);assert.equal(r.body.assignments.length,2);assert(r.body.assignments.every(x=>x.workplace==='하림'));assert(!r.body.assignments.some(x=>Number(x.employee_id)===4));
  r=await request(app).get('/api/workplaces?month=2026-11').expect(200);assert.equal(r.body.assignments[0].workplace,'동우');
  await request(app).put('/api/workplaces/2').send({month:'2026-12',workplace:null,expected_workplace:'동우'}).expect(409);
  await request(app).put('/api/workplaces/2').send({month:'2026-12',workplace:null,expected_workplace:'하림'}).expect(200);
  await request(app).post('/api/workplaces/bulk').send({month:'2026-12',workplace:'동우',employee_ids:[2,4]}).expect(200);
  r=await request(app).get('/api/workplaces?month=2026-12').expect(200);assert.equal(r.body.assignments.find(x=>Number(x.employee_id)===2).workplace,'동우');assert.equal(r.body.assignments.length,3);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM audit_log')).rows[0].n,0);
 }finally{await db.close()}
});

test('administrators can manage another employee registration while employees remain isolated',async()=>{
 const {db,app}=await setup();try{
  await db.exec("INSERT INTO monthly_workplace_assignments(month,employee_id,workplace) VALUES('2026-12-01',1,'하림'),('2026-12-01',2,'동우'),('2027-01-01',2,'동우'); INSERT INTO attendance(employee_id,type,start_date,end_date,note) VALUES(2,'연차','2026-12-09','2026-12-09','');");
  let r=await request(app).get('/api/registration-attendance').query({month:'2026-12',employee_id:2}).expect(200);assert.equal(r.body.items.length,1);
  r=await request(app).get('/api/my-workplace').query({month:'2026-12',employee_id:2}).expect(200);assert.equal(r.body.workplace,'동우');
  await request(app).put('/api/registration-attendance/none').send({month:'2026-12',employee_id:2}).expect(409);
  await request(app).put('/api/registration-attendance/none').send({month:'2027-01',employee_id:2}).expect(200);
  r=await request(app).get('/api/registration-attendance').query({month:'2027-01',employee_id:2}).expect(200);assert.equal(r.body.no_attendance,true);
  await request(app).put('/api/night-registration').send({month:'2026-12',employee_id:2,week_start:'2026-12-27',unavailable:true}).expect(200);
  r=await request(app).get('/api/night-registration').query({month:'2027-01',employee_id:2}).expect(200);assert.equal(r.body.weeks.find(w=>w.start==='2026-12-27').unavailable,true);
  await request(app).put('/api/night-registration').send({month:'2026-12',employee_id:2,confirm:true}).expect(200);
  r=await request(app).get('/api/night-registration').query({month:'2026-12',employee_id:2}).expect(200);assert.equal(r.body.confirmed,true);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM audit_log')).rows[0].n,0);
  for(const path of ['/api/night-registration','/api/registration-attendance','/api/my-workplace'])await request(app).get(path).query({month:'2026-12',employee_id:1}).set('x-test-role','employee').expect(403);
  await request(app).put('/api/night-registration').set('x-test-role','employee').send({month:'2026-12',employee_id:1,week_start:'2026-11-30',unavailable:true}).expect(403);
  await request(app).put('/api/registration-attendance/none').set('x-test-role','employee').send({month:'2026-12',employee_id:1}).expect(403);
  await request(app).get('/api/night-registration').query({month:'2026-12',employee_id:3}).expect(400);
 }finally{await db.close()}
});

test('weekly substitute replacement safely clears linked daily support only after validation',async()=>{
 const {db,app}=await setup();try{
  await db.exec("UPDATE employees SET active=true WHERE id=3; INSERT INTO monthly_workplace_assignments(month,employee_id,workplace) VALUES('2026-12-01',1,'하림'),('2026-12-01',2,'싱그린'),('2026-12-01',3,'하림')");
  const weekly={month:'2026-12',workplace:'하림',shift:'조출',week_start:'2026-12-07',slot:1};await request(app).put('/api/weekly-shift').send({...weekly,employee_id:1}).expect(200);
  const override={...weekly,work_date:'2026-12-08',employee_id:2};await request(app).put('/api/weekly-shift/override').send(override).expect(200);
  await db.exec("INSERT INTO daily_workplace_support(work_date,employee_id,workplace) VALUES('2026-12-08',2,'하림')");
  await request(app).put('/api/weekly-shift/override').send({...override,employee_id:3,clear_previous_support_employee_id:1}).expect(409);
  assert.equal((await db.query("SELECT count(*)::int n FROM daily_workplace_support WHERE employee_id=2")).rows[0].n,1);
  await request(app).put('/api/weekly-shift/override').send({...override,employee_id:3,clear_previous_support_employee_id:2}).expect(200);
  assert.equal((await db.query("SELECT count(*)::int n FROM daily_workplace_support WHERE employee_id=2")).rows[0].n,0);
  assert.equal(Number((await db.query("SELECT employee_id FROM weekly_shift_overrides WHERE work_date='2026-12-08'")).rows[0].employee_id),3);
 }finally{await db.close()}
});

test('restoring a weekly duty cannot silently conflict with a daily transfer',async()=>{
 const {db,app}=await setup();try{
  await db.exec("INSERT INTO monthly_workplace_assignments(month,employee_id,workplace) VALUES('2026-12-01',1,'하림'),('2026-12-01',2,'싱그린')");
  const weekly={month:'2026-12',workplace:'하림',shift:'조출',week_start:'2026-12-07',slot:1};await request(app).put('/api/weekly-shift').send({...weekly,employee_id:1}).expect(200);
  await request(app).put('/api/weekly-shift/override').send({...weekly,work_date:'2026-12-08',employee_id:2}).expect(200);
  await db.exec("INSERT INTO daily_workplace_support(work_date,employee_id,workplace) VALUES('2026-12-08',1,'동우')");
  await request(app).put('/api/weekly-shift/override').send({...weekly,work_date:'2026-12-08',employee_id:null,reset:true}).expect(409);
  assert.equal(Number((await db.query("SELECT employee_id FROM weekly_shift_overrides WHERE work_date='2026-12-08'")).rows[0].employee_id),2);
 }finally{await db.close()}
});

test('admin registration status excludes permanently night-blocked staff',async()=>{const {db,app}=await setup();try{
 await db.exec("INSERT INTO employees VALUES(4,'직원2','A004',true);INSERT INTO monthly_workplace_assignments(month,employee_id,workplace) VALUES('2026-12-01',1,'하림'),('2026-12-01',2,'싱그린'),('2026-12-01',4,'동우');INSERT INTO holiday_dates(holiday_date,label) VALUES('2026-12-05','토'),('2026-12-12','토');INSERT INTO holiday_preferences(holiday_id,employee_id,status,night_status) SELECT id,2,'available','unavailable' FROM holiday_dates WHERE holiday_date='2026-12-05';INSERT INTO attendance_registration_progress(month,employee_id,no_attendance) VALUES('2026-12-01',2,true);INSERT INTO employee_night_exclusions(employee_id,blocked) VALUES(4,true)");
 await request(app).get('/api/registration-status?month=2026-12').set('x-test-role','employee').expect(403);
 let r=await request(app).get('/api/registration-status?month=2026-12').expect(200),p=r.body.people.find(x=>Number(x.id)===2);assert.equal(p.attendance,'일정 없음');assert.equal(p.holiday,'일부 미등록');assert.equal(p.night,'대상 아님');assert.equal(r.body.pending_policy_count,0);assert.equal(r.body.people.find(x=>Number(x.id)===4).night,'대상 아님');
 await request(app).put('/api/night-registration/target/2').set('x-test-role','employee').send({month:'2026-12',workplace:'동우'}).expect(403);
 await request(app).put('/api/night-registration/target/2').send({month:'2026-12',workplace:'동우'}).expect(200);r=await request(app).get('/api/night-registration').query({month:'2026-12',employee_id:2}).expect(200);assert.equal(r.body.workplace,'동우');assert.equal(r.body.weeks[0].start,'2026-11-29');
 await request(app).put('/api/night-registration').send({month:'2026-12',employee_id:2,week_start:'2026-11-29',unavailable:true}).expect(200);
 r=await request(app).get('/api/registration-status?month=2026-12').expect(200);p=r.body.people.find(x=>Number(x.id)===2);assert.equal(p.night,'등록 완료');assert.equal(p.holiday,'일부 미등록');
 await request(app).put('/api/night-registration/target/2').send({month:'2026-12',workplace:null}).expect(200);const selected=(await db.query("SELECT count(*)::int n FROM night_unavailable_weeks WHERE employee_id=2")).rows[0].n;assert.equal(selected,1);
 r=await request(app).get('/api/registration-status?month=2027-01').expect(200);assert.equal(r.body.extra_targets.length,0);
 }finally{await db.close()}});

test('monthly extra night confirmations remain separated by basis',async()=>{const {db,app}=await setup();try{
 await db.exec("INSERT INTO monthly_workplace_assignments(month,employee_id,workplace) VALUES('2026-12-01',2,'싱그린')");
 await request(app).put('/api/night-registration/target/2').send({month:'2026-12',workplace:'동우'}).expect(200);await request(app).put('/api/night-registration').send({month:'2026-12',employee_id:2,confirm:true}).expect(200);
 let r=await request(app).get('/api/night-registration').query({month:'2026-12',employee_id:2}).expect(200);assert.equal(r.body.confirmed,true);
 await request(app).put('/api/night-registration/target/2').send({month:'2026-12',workplace:'하림'}).expect(200);r=await request(app).get('/api/night-registration').query({month:'2026-12',employee_id:2}).expect(200);assert.equal(r.body.confirmed,false);
 await request(app).put('/api/night-registration/target/2').send({month:'2026-12',workplace:'동우'}).expect(200);r=await request(app).get('/api/night-registration').query({month:'2026-12',employee_id:2}).expect(200);assert.equal(r.body.confirmed,true);
 }finally{await db.close()}});

test('permanent night exclusion removes only night requirement while preserving saved weeks',async()=>{const {db,app}=await setup();try{
 await db.exec("INSERT INTO monthly_workplace_assignments(month,employee_id,workplace) VALUES('2026-12-01',2,'하림');INSERT INTO attendance_registration_progress(month,employee_id,no_attendance) VALUES('2026-12-01',2,true);INSERT INTO night_unavailable_weeks(employee_id,workplace,week_start) VALUES(2,'하림','2026-11-30');INSERT INTO employee_night_exclusions(employee_id,blocked) VALUES(2,true)");
 let r=await request(app).get('/api/registration-status?month=2026-12').expect(200);assert(!r.body.people.some(p=>Number(p.id)===2));assert.equal(r.body.pending_policy_count,0);
 const q={month:'2026-12',workplace:'하림',shift:'야간',week_start:'2026-11-30'};r=await request(app).get('/api/weekly-shift').query(q).expect(200);assert(r.body.candidates.find(p=>Number(p.id)===2).reasons.includes('관리자 야간 불가'));
 assert.equal((await db.query('SELECT count(*)::int n FROM night_unavailable_weeks WHERE employee_id=2')).rows[0].n,1);
 await request(app).put('/api/night-exclusions/2').send({blocked:false}).expect(200);r=await request(app).get('/api/night-registration').query({month:'2026-12',employee_id:2}).expect(200);assert.equal(r.body.weeks.find(w=>w.start==='2026-11-30').unavailable,true);
 }finally{await db.close()}});


test('NF staff register Dongwoo night weeks without a monthly extra target',async()=>{const {db,app}=await setup();try{
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 await db.query("INSERT INTO monthly_deadlines(kind,month,start_date,deadline_date) VALUES('attendance','2027-01-01',$1::date,$1::date)",[today]);
 await db.exec("INSERT INTO monthly_workplace_assignments(month,employee_id,workplace) VALUES('2027-01-01',2,'앤에프')");
 let r=await request(app).get('/api/night-registration?month=2027-01').set('x-test-role','employee').expect(200);
 assert.equal(r.body.workplace,'동우');assert.equal(r.body.extraTarget,false);
 assert.deepEqual(r.body.weeks[0],{start:'2026-12-27',end:'2027-01-01',unavailable:false});
 r=await request(app).get('/api/registration-status?month=2027-01').expect(200);
 let p=r.body.people.find(x=>Number(x.id)===2);assert.equal(p.night_basis,'동우');assert.equal(p.night,'미확인');
 await request(app).put('/api/night-registration').set('x-test-role','employee').send({month:'2027-01',week_start:'2026-12-27',unavailable:true}).expect(200);
 r=await request(app).get('/api/night-registration?month=2027-01').set('x-test-role','employee').expect(200);assert.equal(r.body.weeks[0].unavailable,true);
 r=await request(app).get('/api/registration-status?month=2027-01').expect(200);
 p=r.body.people.find(x=>Number(x.id)===2);assert.equal(p.night,'등록 완료');
 await request(app).put('/api/night-exclusions/2').send({blocked:true}).expect(200);
 r=await request(app).get('/api/night-registration?month=2027-01').set('x-test-role','employee').expect(200);assert.equal(r.body.blocked,true);assert.deepEqual(r.body.weeks,[]);
 r=await request(app).get('/api/registration-status?month=2027-01').expect(200);assert.equal(r.body.people.find(x=>Number(x.id)===2).night,'대상 아님');
 }finally{await db.close()}});
