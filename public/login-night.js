'use strict';
function mountLoginNight(){
 const root=document.querySelector('#login-night');if(!root)return;
 let week=0,requestId=0;
 const escape=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const format=s=>`${Number(s.slice(5,7))}월 ${Number(s.slice(8,10))}일`;
 async function load(){
  const id=++requestId;
  root.innerHTML=`<div class="night-heading"><h2>☾ 야간 근무자</h2></div><div class="night-week"><button type="button" id="night-prev" aria-label="이번 주" ${week===0?'disabled':''}>‹</button><strong>${week===0?'이번 주':'다음 주'}</strong><button type="button" id="night-next" aria-label="다음 주" ${week===1?'disabled':''}>›</button></div><div id="night-content" role="status">불러오는 중입니다.</div>`;
  root.querySelector('#night-prev').onclick=()=>{if(week){week=0;load()}};
  root.querySelector('#night-next').onclick=()=>{if(!week){week=1;load()}};
  try{
   const response=await fetch('/api/public/night-workers?week='+week,{cache:'no-store'});if(!response.ok)throw Error();const data=await response.json();
   if(id!==requestId||!root.isConnected)return;
   root.querySelector('#night-content').innerHTML=data.workplaces.map(p=>`<section class="night-place"><div class="night-place-title"><strong>${escape(p.workplace)}</strong><span>${format(p.start)} ~ ${format(p.end)}</span></div><p class="night-names">${p.slots.map(s=>escape(s.name||'미배치')).join(' · ')}</p>${p.slots.map((s,i)=>s.changes.map(c=>`<p class="night-change">${format(c.date)} 담당 ${i+1} → ${escape(c.name||'미배치')}</p>`).join('')).join('')}</section>`).join('');
  }catch{if(id===requestId&&root.isConnected)root.querySelector('#night-content').innerHTML='야간 근무자를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요. <button type="button" class="link" id="night-retry">다시 시도</button>';root.querySelector('#night-retry')?.addEventListener('click',load)}
 }
 load();
}
