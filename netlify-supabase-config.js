'use strict';
const {rootCertificates}=require('node:tls');

// Netlify values can arrive flattened. Restore PEM line breaks without changing
// the certificate bytes; malformed content remains malformed and TLS fails shut.
function normalizeCertificate(certificate){
 const input=certificate.replace(/\\r\\n/g,'\n').replace(/\\n/g,'\n').trim();
 return input.replace(/-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/g,(block,body)=>{
  const encoded=body.replace(/\s/g,'');
  if(!encoded||!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))return block;
  const lines=encoded.match(/.{1,64}/g).join('\n');
  return `-----BEGIN CERTIFICATE-----\n${lines}\n-----END CERTIFICATE-----`;
 });
}

// pg-connection-string can replace explicit SSL options when sslmode is in the
// URL. Remove those parameters so the project's CA is always enforced.
function netlifySupabaseConfig(connectionString,certificate){
 if(!connectionString||!certificate)return null;
 const url=new URL(connectionString);
 if(!['postgres:','postgresql:'].includes(url.protocol))throw Error('Invalid database URL');
 for(const key of ['ssl','sslmode','sslrootcert','sslcert','sslkey','sslnegotiation','uselibpqcompat'])url.searchParams.delete(key);
 return {connectionString:url.toString(),ssl:{rejectUnauthorized:true,ca:[...rootCertificates,normalizeCertificate(certificate)]},idleTimeoutMillis:30000};
}
netlifySupabaseConfig.normalizeCertificate=normalizeCertificate;
module.exports=netlifySupabaseConfig;
