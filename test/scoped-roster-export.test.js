'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{PGlite}=require('@electric-sql/pglite'),express=require('express'),request=require('supertest'),fs=require('node:fs'),path=require('node:path');
async function setup(){
 const db=new PGlite();await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;
 CREATE TABLE employees(id bigint PRIMARY KEY,name text,employee_no text,active boolean);
 CREATE TABLE attendance(id bigserial PRIMARY KEY,employee_id bigint,type text,start_date date,end_date date,start_time time,end_time time,note text);
 CREATE TABLE audit_log(id bigserial,actor_id bigint,action text,record_id bigint,before_data jsonb,after_data jsonb,created_at timestamptz DEFAULT now());
 INSERT INTO employees VALUES(1,'관리자','A001',true),(2,'직원','A002',true),(3,'야간불가','A003',true);`);
 const migration=fs.readFileSync(path.join(__dirname,'../migration.sql'),'utf8');await db.exec(migration);await db.exec(migration);
 await db.exec(`INSERT INTO monthly_workplace_assignments(month,employee_id,workplace) VALUES('2026-12-01',1,'하림'),('2026-12-01',2,'하림'),('2026-12-01',3,'하림');
 INSERT INTO holiday_dates(holiday_date,label) VALUES('2026-12-05','토'),('2026-12-12','토');
 INSERT INTO holiday_preferences(holiday_id,employee_id,status,night_status) SELECT id,1,'available','allowed' FROM holiday_dates;
 INSERT INTO holiday_preferences(holiday_id,employee_id,status,night_status) SELECT id,2,'unavailable','allowed' FROM holiday_dates;
 INSERT INTO holiday_preferences(holiday_id,employee_id,status,night_status) SELECT id,3,'available','unavailable' FROM holiday_dates;`);
 const client={query:(...args)=>db.query(...args).then(r=>({...r,rowCount:String(args[0]).trim().startsWith('SELECT')?r.rows.length:(r.affectedRows??r.rows.length)})),release:()=>{}},pool={query:client.query,connect:async()=>client},app=express();app.use(express.json());
 const user=(req,res,next)=>{const role=req.get('x-role')||'admin';req.user={id:role==='employee'?2:1,role};req.scope={group:'harim',employeeIds:['1','2']};next()},admin=(req,res,next)=>req.user.role==='admin'?next():res.sendStatus(403),wrap=fn=>(req,res)=>Promise.resolve(fn(req,res)).catch(e=>{console.error(e);res.sendStatus(500)});require('../extra-routes')(app,pool,user,admin,wrap);require('../holiday-plan-routes')(app,pool,user,admin,wrap);require('../shift-routes')(app,pool,user,admin,wrap);require('../support-routes')(app,pool,user,admin,wrap);require('../roster-routes')(app,pool,user,admin,wrap,(req,res,next)=>['admin','workplace_admin'].includes(req.user.role)?next():res.sendStatus(403));return {db,app};
}
test('manager exports workbook without other group attendance details and employees cannot call export',async()=>{const {db,app}=await setup();try{
 await db.exec("UPDATE monthly_workplace_assignments SET workplace='동우' WHERE employee_id=3;INSERT INTO attendance(employee_id,type,start_date,end_date,start_time,end_time,note) VALUES(3,'출장','2026-12-01','2026-12-01','09:00','13:00','PRIVATE-NOTE')");
 await request(app).get('/api/monthly-roster/export?month=2026-12').set('x-role','employee').expect(403);
 const r=await request(app).get('/api/monthly-roster/export?month=2026-12').set('x-role','workplace_admin').buffer(true).parse((res,cb)=>{const b=[];res.on('data',x=>b.push(x));res.on('end',()=>cb(null,Buffer.concat(b)))}).expect(200);
 const ExcelJS=require('exceljs'),book=new ExcelJS.Workbook();await book.xlsx.load(r.body);assert.equal(book.worksheets.length,2);let values=[];book.eachSheet(s=>s.eachRow(row=>row.eachCell(c=>{if(c.value!=null)values.push(typeof c.value==='object'?JSON.stringify(c.value):String(c.value))})));const text=values.join('|');assert(text.includes('야간불가'));assert(text.includes('출장'));assert(!text.includes('출장 4h'));assert(!text.includes('PRIVATE-NOTE'));
 }finally{await db.close()}});
