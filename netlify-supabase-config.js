'use strict';
const {rootCertificates}=require('node:tls');
// pg-connection-string can replace explicit SSL options when sslmode is in the
// URL. Remove those parameters so the project's CA is always enforced.
module.exports=function netlifySupabaseConfig(connectionString,certificate){
 if(!connectionString||!certificate)return null;
 const url=new URL(connectionString);
 if(!['postgres:','postgresql:'].includes(url.protocol))throw Error('Invalid database URL');
 for(const key of ['ssl','sslmode','sslrootcert','sslcert','sslkey','sslnegotiation','uselibpqcompat'])url.searchParams.delete(key);
 const normalized=certificate.replace(/\\n/g,'\n');
 return {connectionString:url.toString(),ssl:{rejectUnauthorized:true,ca:[...rootCertificates,certificate.replace(/\\n/g,'\n')]},idleTimeoutMillis:30000};
};
