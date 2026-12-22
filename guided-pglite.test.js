'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{PGlite}=require('@electric-sql/pglite'),express=require('express'),request=require('supertest'),fs=require('fs');
test('guided registration persists progress, keeps existing holiday choices and finishes after the deadline',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated;
   CREATE TABLE employees(id bigint PRIMARY KEY,name text,employee_no text,active boolean,role text DEFAULT 'employee');
   CREATE TABLE attendance(id bigserial PRIMARY KEY,employee_id bigint,type text,start_date date,end_date date,start_time time,end_time time,note text);
   CREATE TABLE audit_log(id bigserial,actor_id bigint,action text,record_id bigint,before_data jsonb,after_data jsonb,created_at timestamptz DEFAULT now());
   INSERT INTO employees(id,name,employee_no,active) VALUES(1,'직원','1',true),(2,'다른 직원','2',true);`);
  await db.exec(fs.readFileSync('migration.sql','utf8'));
  const current=require('./rules').seoulDate(),month=current.slice(0,7),first=month+'-01',date=month+'-02';
  await db.query("INSERT INTO monthly_deadlines(kind,month,start_date,deadline_date) VALUES('attendance',$1::date,$2::date,$2::date),('holiday',$1::date,$2::date,$2::date)",[first,current]);
  await db.query("INSERT INTO monthly_workplace_assignments(month,employee_id,workplace) VALUES($1::date,1,'하림'),($1::date,2,'하림')",[first]);
  await db.query("INSERT INTO holiday_dates(holiday_date,label) VALUES($1::date,'휴일')",[date]);
  await db.query("INSERT INTO holiday_preferences(holiday_id,employee_id,status,night_status) SELECT id,1,'unavailable','allowed' FROM holiday_dates WHERE holiday_date=$1::date",[date]);
  const client={query:(...a)=>db.query(...a).then(r=>({...r,rowCount:String(a[0]).trim().startsWith('SELECT')?r.rows.length:(r.affectedRows??r.rows.length)})),release(){}},pool={query:client.query,connect:async()=>client};
  const app=express();app.use(express.json());
  const user=(req,res,next)=>{req.user={id:Number(req.get('x-user')||1),role:'employee'};next()},admin=(req,res)=>res.sendStatus(403),wrap=fn=>(req,res)=>Promise.resolve(fn(req,res)).catch(e=>{console.error(e);res.status(500).json({error:e.message})});
  require('./workplace-routes')(app,pool,user,admin,wrap);require('./extra-routes')(app,pool,user,admin,wrap);
  await request(app).post('/api/registration-flow/start').send({month}).expect(200);
  assert.equal((await request(app).get('/api/registration-flow/active').expect(200)).body.stage,'attendance');
  assert.equal((await request(app).get('/api/registration-flow/active').set('x-user','2').expect(200)).body.active,false);
  await request(app).put('/api/registration-flow/stage').send({month,stage:'holiday'}).expect(409);
  await request(app).put('/api/registration-attendance/none').send({month}).expect(200);
  await request(app).put('/api/registration-flow/stage').send({month,stage:'holiday'}).expect(200);
  await request(app).put('/api/holiday-preferences/initialize').send({month}).expect(200);
  const existing=(await db.query('SELECT status,night_status FROM holiday_preferences WHERE employee_id=1')).rows[0];
  assert.deepEqual(existing,{status:'unavailable',night_status:'allowed'});
  await db.query("UPDATE monthly_deadlines SET start_date=$1::date-2,deadline_date=$1::date-1 WHERE month=$2::date",[current,first]);
  await request(app).put('/api/registration-flow/stage').send({month,stage:'night'}).expect(200);
  await request(app).put('/api/night-registration').send({month,confirm:true}).expect(200);
  await request(app).put('/api/registration-flow/stage').send({month,stage:'review'}).expect(200);
  await request(app).post('/api/registration-flow/finish').send({month}).expect(200);
  assert.equal((await request(app).get('/api/registration-flow/active').expect(200)).body.active,false);
 }finally{await db.close()}
});
