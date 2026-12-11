'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),config=require('../netlify-supabase-config');
test('Netlify connection enforces a trusted CA even when URL requests another SSL mode',()=>{const c=config('postgres://u:p@db.example/test?sslmode=require&ssl=false&sslnegotiation=direct&application_name=test','line1\\nline2');assert.equal(c.ssl.rejectUnauthorized,true);assert(c.ssl.ca.includes('line1\nline2'));assert(c.ssl.ca.length>1);const u=new URL(c.connectionString);for(const key of ['sslmode','ssl','sslnegotiation'])assert.equal(u.searchParams.has(key),false);assert.equal(u.searchParams.get('application_name'),'test')});
test('Netlify connection is disabled without a CA',()=>{assert.equal(config('postgres://u:p@db.example/test',''),null)});
