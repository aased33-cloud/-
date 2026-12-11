'use strict';
const crypto=require('node:crypto');
module.exports=function netlifyAuthLimit(pool,secret){
 return async (req,res,next)=>{
  const client=req.socket?.remoteAddress;
  if(!pool||!secret||!client)return res.status(503).json({error:'로그인 보호 기능을 사용할 수 없습니다. 잠시 후 다시 시도하세요.'});
  const key=crypto.createHmac('sha256',secret).update(client).digest('hex');
  try{
   const {rows}=await pool.query(`INSERT INTO public.netlify_auth_rate_limit(client_hash,attempts,expires_at) VALUES($1,1,now()+interval '15 minutes') ON CONFLICT(client_hash) DO UPDATE SET attempts=CASE WHEN netlify_auth_rate_limit.expires_at<=now() THEN 1 ELSE netlify_auth_rate_limit.attempts+1 END, expires_at=CASE WHEN netlify_auth_rate_limit.expires_at<=now() THEN now()+interval '15 minutes' ELSE netlify_auth_rate_limit.expires_at END RETURNING attempts`,[key]);
   if(Number(rows[0].attempts)>15)return res.status(429).json({error:'시도가 너무 많습니다. 잠시 후 다시 시도하세요.'});
   if(Math.random()<0.01)await pool.query("DELETE FROM public.netlify_auth_rate_limit WHERE client_hash IN (SELECT client_hash FROM public.netlify_auth_rate_limit WHERE expires_at < now() ORDER BY expires_at LIMIT 100)");
   next();
  }catch(err){console.error('Netlify login protection unavailable',err.code||'unknown');return res.status(503).json({error:'로그인 보호 기능을 사용할 수 없습니다. 잠시 후 다시 시도하세요.'})}
 };
};
