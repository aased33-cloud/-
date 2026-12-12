'use strict';
let calendarNightWeek=0,calendarNightRequest=0;
function mountCalendarNight(){
 const root=document.querySelector('#calendar-night');if(!root)return;
 const escape=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 root.innerHTML='<div class="calendar-night-heading"><h2>야간 근무자 현황</h2><div class="calendar-night-controls"><button type="button" class="calendar-night-prev" aria-label="이번 주 보기">‹</button><strong class="calendar-night-week"></strong><button type="button" class="calendar-night-next" aria-label="다음 주 보기">›</button></div></div><div class="calendar-night-places" role="status" aria-live="polite">불러오는 중입니다.</div>';
 const previous=root.querySelector('.calendar-night-prev'),next=root.querySelector('.calendar-night-next'),week=root.querySelector('.calendar-night-week'),places=root.querySelector('.calendar-night-places');
 async function load(){
  const id=++calendarNightRequest;previous.disabled=calendarNightWeek===0;next.disabled=calendarNightWeek===1;week.textContent=calendarNightWeek===0?'이번 주':'다음 주';places.textContent='불러오는 중입니다.';
  try{
   const response=await fetch('/api/public/night-workers?week='+calendarNightWeek,{cache:'no-store'});if(!response.ok)throw Error();const data=await response.json();
   if(!root.isConnected||id!==calendarNightRequest)return;
   if(!Array.isArray(data.workplaces))throw Error();
   places.innerHTML=['하림','동우'].map(name=>{const place=data.workplaces.find(x=>x.workplace===name);if(!place||!Array.isArray(place.slots))throw Error();const names=[0,1].map(i=>escape(place.slots[i]?.name||'미배치'));return `<div class="calendar-night-place"><strong class="calendar-night-name">${name}</strong><span class="calendar-night-people">${names.join(' · ')}</span></div>`}).join('');
  }catch{if(root.isConnected&&id===calendarNightRequest){places.innerHTML='야간 현황을 불러오지 못했습니다. <button type="button" class="link calendar-night-retry">다시 시도</button>';places.querySelector('.calendar-night-retry').onclick=load}}
 }
 previous.onclick=()=>{if(calendarNightWeek!==0){calendarNightWeek=0;load()}};
 next.onclick=()=>{if(calendarNightWeek!==1){calendarNightWeek=1;load()}};
 load();
}
