'use strict';
const fs=require('fs');
for(const file of ['test/auto-assignment-routes.test.js','test/holiday-plan-routes.test.js','test/scoped-roster-export.test.js','test/workplace-registration.test.js']){
 let s=fs.readFileSync(file,'utf8');
 s=s.replace(/active boolean\)/g,"active boolean,role text DEFAULT 'employee')");
 fs.writeFileSync(file,s);
}
