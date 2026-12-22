'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
for(const b of ['current'])test(b+' navigation is locked during registration and admin proxy remains within same menu',async()=>{
 const s=fs.readFileSync(path.join(__dirname,'..','public/app.js'),'utf8'),i=s.indexOf('function shell(content){'),j=s.indexOf('\nasync function loadNotifications()',i);assert(i>=0&&j>i);
 let alertText='',refreshes=0;
 const button=(view)=>({dataset:{view},onclick:null}),reg=button('registration'),calendar=button('calendar'),summary=button('summary');
 const nav={classList:{toggle(){},contains(){return false}},querySelectorAll(q){return q==='[data-view]'?[reg,calendar,summary]:[]},querySelector(){return null},contains(){return false}};
 const nodes={'#main-navigation':nav,'#menu-toggle':{setAttribute(){},focus(){}},'#menu-close':{},'#logout':{}};
 const ctx=vm.createContext({app:{innerHTML:''},user:{id:1,role:'employee',name:'예시'},view:'registration',guidedFlow:{month:'2027-01',stage:'attendance'},flowCheck:'ok',dismissNavigation:null,document:{querySelector:k=>nodes[k]||null,addEventListener(){},removeEventListener(){}},esc:String,refresh:async()=>refreshes++,alert:x=>{alertText=x},setGuidedView:s=>{ctx.view='registration';},requestRegistrationFlow:()=>{},showDatabaseUsage(){},loadNotifications(){},api(){}});
 vm.runInContext(s.slice(i,j),ctx);vm.runInContext('shell("<div>시험</div>")',ctx);
 await summary.onclick();assert.match(alertText,/완료해야/);assert.equal(refreshes,0);
 await reg.onclick();assert.equal(refreshes,1);
 ctx.guidedFlow=null;ctx.flowCheck='error';await calendar.onclick();assert.match(alertText,/상태를 확인/);
 assert.doesNotMatch(ctx.app.innerHTML,/data-view="registration-admin"/);
});
