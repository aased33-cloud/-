'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
for(const branch of ['current'])test(branch+' guided prompt supports defer, own start, proxy, and active resume',async()=>{
 const src=fs.readFileSync(path.join(__dirname,'..','public/app.js'),'utf8'),i=src.indexOf('const registrationViews='),j=src.indexOf('let dismissNavigation=null;',i);assert(i>=0&&j>i);
 async function setup(role='admin'){
  const nodes={};const get=k=>nodes[k]??={disabled:false,textContent:'',addEventListener(_ev,f){this.onclick=f}};
  const model={active:false,stage:'attendance',month:'2027-01',open:true,needs_registration:true};
  let closeListener,refreshes=0,markup='',calls=[];
  const c=vm.createContext({user:{id:42,role},month:'',selected:'',view:'calendar',holidayEmployee:'',seoulToday:()=> '2026-12-22',stamp:d=>d.toISOString().slice(0,10),document:{querySelector:get},
   modal:{addEventListener(_name,fn){closeListener=fn}},showDialog(x){markup=x},closeDialog(){if(closeListener){const f=closeListener;closeListener=null;f()}},alert(){},
   refresh:async()=>{refreshes++},api:async(url,opts={})=>{calls.push([url,opts]);if(url.startsWith('/api/registration-flow/active'))return model.active?{active:true,stage:model.stage,month:model.month}:{active:false};if(url.startsWith('/api/registration-flow?'))return {...model};if(url.endsWith('/start')){model.active=true;return {stage:model.stage}};if(url.endsWith('/stage'))return {stage:JSON.parse(opts.body).stage};throw Error(url)}
  });
  vm.runInContext(src.slice(i,j),c);
  return {c,get,model,calls,markup:()=>markup,refreshes:()=>refreshes};
 }
 const later=await setup();let run=vm.runInContext('requestRegistrationFlow()',later.c);await new Promise(setImmediate);assert.match(later.markup(),/他|他|他|他|다른 메뉴로 이동할 수 없습니다/);later.get('#flow-later').onclick();assert.equal(await run,false);
 const own=await setup();run=vm.runInContext('requestRegistrationFlow()',own.c);await new Promise(setImmediate);await own.get('#flow-start').onclick({currentTarget:own.get('#flow-start')});assert.equal(await run,true);assert.equal(vm.runInContext('view',own.c),'registration');assert.equal(vm.runInContext('holidayEmployee',own.c),'42');
 const proxy=await setup();run=vm.runInContext('requestRegistrationFlow()',proxy.c);await new Promise(setImmediate);proxy.get('#flow-proxy').onclick();assert.equal(await run,'proxy');assert.equal(vm.runInContext('view',proxy.c),'registration');assert.equal(vm.runInContext('guidedFlow',proxy.c),null);
 const resume=await setup('employee');resume.model.active=true;resume.model.stage='night';resume.model.month='2026-12';await vm.runInContext('restoreOrPromptRegistration()',resume.c);assert.equal(vm.runInContext('view',resume.c),'registration-night');assert.equal(vm.runInContext('month',resume.c),'2026-12');
});
