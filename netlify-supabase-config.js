'use strict';
const {rootCertificates}=require('node:tls');
const {X509Certificate}=require('node:crypto');
// pg-connection-string can replace explicit SSL options when sslmode is in the
// URL. Remove those parameters so the project's CA is always enforced.
module.exports=function netlifySupabaseConfig(connectionString,certificate){
 if(!connectionString||!certificate)return null;
 const url=new URL(connectionString);
 if(!['postgres:','postgresql:'].includes(url.protocol))throw Error('Invalid database URL');
 for(const key of ['ssl','sslmode','sslrootcert','sslcert','sslkey','sslnegotiation','uselibpqcompat'])url.searchParams.delete(key);
 const normalized=certificate.replace(/\\n/g,'\n');
 let valid=false,isCa=false;try{const cert=new X509Certificate(normalized);valid=true;isCa=cert.ca}catch{}
 process.env.NETLIFY_TLS_CHECK=JSON.stringify({valid,isCa,header:normalized.includes('-----BEGIN CERTIFICATE-----'),footer:normalized.includes('-----END CERTIFICATE-----'),newlines:normalized.includes('\n'),quoted:normalized.startsWith('\"')||normalized.startsWith("'"),base64Only:/^[A-Za-z0-9+/=\s]+$/.test(normalized),short:normalized.length<200});
 return {connectionString:url.toString(),ssl:{rejectUnauthorized:true,ca:[...rootCertificates,certificate.replace(/\\n/g,'\n')]},idleTimeoutMillis:30000};
};
