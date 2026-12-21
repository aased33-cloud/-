'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),express=require('express'),request=require('supertest');
const attachShift=require('../shift-routes'),attachSupport=require('../support-routes');
function makeApp(group){const app=express();app.use(express.json());const pool={query:()=>{throw Error('unauthorized request reached database')},connect:()=>{throw Error('unauthorized write reached database')}};const user=(req,res,next)=>{req.user={id:1,role:'workplace_admin'};req.scope={group,employeeIds:group==='harim'?['1','2']:['3','4']};next()},admin=(req,res)=>res.sendStatus(403),scoped=(req,res,next)=>next(),wrap=fn=>(req,res)=>Promise.resolve(fn(req,res)).catch(e=>res.status(500).json({error:e.message}));attachShift(app,pool,user,admin,wrap,scoped);attachSupport(app,pool,user,admin,wrap,scoped);return app}
test('group managers cannot edit another group or target employees outside their scope',async()=>{
 const h=makeApp('harim'),d=makeApp('dongwoo'),base={month:'2027-01',workplace:'동우',shift:'야간',week_start:'2027-01-03',slot:1,employee_id:3};
 await request(h).put('/api/weekly-shift').send(base).expect(403);
 await request(d).put('/api/weekly-shift').send({...base,employee_id:1}).expect(403);
 await request(h).get('/api/weekly-shift').query({month:'2027-01',workplace:'동우',shift:'야간',week_start:'2027-01-03'}).expect(403);
 await request(h).put('/api/workplace-support').send({date:'2027-01-04',employee_id:3,workplace:'하림'}).expect(403);
 await request(h).put('/api/workplace-support').send({date:'2027-01-04',employee_id:1,workplace:'동우'}).expect(403);
 await request(d).post('/api/workplace-support/swap').send({date:'2027-01-04',employee_id:1,other_employee_id:3}).expect(403);
 assert.ok(true);
});
