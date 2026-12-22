'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const f=require('../registration-flow-state');
const base={attendanceCount:0,noAttendance:false,holidayCount:2,holidaysRegistered:0,nightTarget:true,nightConfirmed:false,unavailableWeekCount:0};
test('cannot complete attendance with neither an entry nor explicit none',()=>{assert.equal(f.nextStage('attendance',base).ok,false);assert.equal(f.nextStage('attendance',{...base,noAttendance:true}).stage,'holiday');assert.equal(f.nextStage('attendance',{...base,attendanceCount:1}).stage,'holiday')});
test('holiday stage rejects missing records, skips nights only for non-targets',()=>{assert.equal(f.nextStage('holiday',base).ok,false);assert.equal(f.nextStage('holiday',{...base,holidaysRegistered:2}).stage,'night');assert.equal(f.nextStage('holiday',{...base,holidayCount:0,nightTarget:false}).stage,'review')});
test('night confirmation and selected weeks are distinct from missing',()=>{assert.equal(f.nextStage('night',base).ok,false);assert.equal(f.nextStage('night',{...base,nightConfirmed:true}).stage,'review');assert.equal(f.nextStage('night',{...base,unavailableWeekCount:1}).stage,'review')});
test('finishing requires current valid records rather than just reaching the review',()=>{assert.equal(f.readyToFinish(base),false);assert.equal(f.readyToFinish({...base,noAttendance:true,holidaysRegistered:2,nightConfirmed:true}),true);assert.equal(f.readyToFinish({...base,noAttendance:true,holidayCount:0,nightTarget:false}),true)});

test('unassigned workplace cannot be silently skipped as non-target',()=>{const s={...base,holidayCount:0,nightTarget:null};assert.equal(f.nextStage('holiday',s).ok,false);assert.equal(f.readyToFinish({...s,noAttendance:true}),false)});
