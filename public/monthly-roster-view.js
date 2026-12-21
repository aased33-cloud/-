'use strict';
// 수정 권한이 없는 직원의 근무표도 이름을 눌러 근태와 비고를 확인한다.
function showRosterReadOnlyDetail(entry,date){
 const details=entry.attendanceDetails||[];
 showDialog(`<div class="dialog-inner"><div class="dialog-header"><h2>${esc(entry.name)}</h2><button type="button" class="close" id="roster-readonly-close" aria-label="닫기">×</button></div><p>${esc(date)} · ${esc(entry.workplace)}</p><h3>근태 상세</h3>${details.length?details.map(a=>`<div class="event-row"><div><strong>${esc(a.type)}</strong><div class="muted">${esc(a.start_date||date)}${a.end_date&&a.end_date!==a.start_date?' ~ '+esc(a.end_date):''}${a.start_time?' · '+esc(a.start_time)+' ~ '+esc(a.end_time):' · 1일'}</div>${a.note?`<div class="detail-note">${esc(a.note)}</div>`:''}</div></div>`).join(''):'<p class="muted">등록된 근태가 없습니다.</p>'}</div>`);document.querySelector('#roster-readonly-close').onclick=closeDialog;
}
async function monthlyRosterReadOnlyPage(){
 const data=await api('/api/monthly-roster/public-view?month='+encodeURIComponent(month)),layout=RosterLayout;
 const refs=[];
 const first=new Date(month+'-01T00:00:00Z').getUTCDay(),weeks=Math.ceil((first+data.days.length)/7),dates=new Map(data.days.map(d=>[d.date,d]));
 function render(group){refs.length=0;let html='';for(let week=0;week<weeks;week++){
  const weekDays=Array.from({length:7},(_,i)=>{const n=week*7+i-first+1;return n>=1&&n<=data.days.length?dates.get(`${month}-${String(n).padStart(2,'0')}`):null});
  const cache=new Map();for(const d of weekDays)if(d)for(const w of group)cache.set(`${d.date}|${w}`,layout.shiftRows(d.places[w]||[],w));
  const header=weekDays.map((d,i)=>`<th scope="col" class="${i===0||d?.isPublicHoliday?'roster-sun':i===6?'roster-sat':''}">${['일','월','화','수','목','금','토'][i]}${d?`<span>${Number(d.date.slice(8))}</span>`:''}</th>`).join('');let rows='';
  for(const work of group){const bands=layout.bands[work],count=row=>Math.max(1,...weekDays.filter(Boolean).map(d=>(cache.get(`${d.date}|${work}`).get(row)||[]).length)),size=band=>Array.from({length:band.end-band.start+1},(_,i)=>count(band.start+i)).reduce((a,b)=>a+b,0),total=bands.reduce((n,b)=>n+size(b),0);let firstWork=true;
   for(const band of bands){let firstTime=true;for(let row=band.start;row<=band.end;row++)for(let slot=0;slot<count(row);slot++){
    const workCell=firstWork?`<th scope="rowgroup" rowspan="${total}" class="roster-workplace">${esc(work)}</th>`:'';firstWork=false;
    const timeCell=firstTime?`<th scope="rowgroup" rowspan="${size(band)}" class="roster-time">${esc(band.time)}</th>`:'';firstTime=false;
    const cells=weekDays.map(d=>{if(!d)return '<td class="roster-outside"></td>';const entry=(cache.get(`${d.date}|${work}`).get(row)||[])[slot];if(!entry)return '<td></td>';const kind=entry.fourHour?'leave':entry.support||(entry.annotationOnly&&!entry.absenceOnly)?'support':'normal',label=layout.composeScreen(entry),index=refs.push({entry,date:d.date})-1;return `<td><button type="button" class="roster-person roster-${kind}" data-readonly-entry="${index}" aria-label="${esc(label)} 상세 보기">${esc(label)}${entry.fridaySpecial?'<span class="roster-special-time">22:30~07:30</span>':''}</button></td>`}).join('');
    const night=(work==='하림'&&row>=17&&row<=18)||(work==='동우'&&row>=10&&row<=11);rows+=`<tr class="roster-work-${layout.groups.flat().indexOf(work)} ${night?'roster-night':''}">${workCell}${timeCell}${cells}</tr>`;
   }}
  }
  html+=`<section class="roster-week" aria-label="${week+1}주차"><table class="roster-week-table"><colgroup><col class="roster-col-work"><col class="roster-col-time">${'<col class="roster-col-day">'.repeat(7)}</colgroup><thead><tr><th scope="col">작업장</th><th scope="col">근무시간</th>${header}</tr></thead><tbody>${rows}</tbody></table></section>`;
 }return html}
 shell(`<div class="page-title"><div><h1>월 근무표 확인</h1><span class="muted">전체 작업장 근무표를 확인합니다.</span></div>${monthControl()}</div><div class="card roster-panel"><div class="roster-legend"><span><i class="roster-dot roster-dot-normal"></i>정상</span><span><i class="roster-dot roster-dot-night"></i>야간</span><span><i class="roster-dot roster-dot-leave"></i>근태 합계 4시간 이상</span><span><i class="roster-dot roster-dot-support"></i>지원</span></div><div class="roster-tabs"><button id="roster-view-tab-0" class="button">하림 · 싱그린 · 정다운 · 중앙축산</button><button id="roster-view-tab-1" class="button">동우 · 앤에프</button></div><div id="roster-view-weeks" class="roster-weeks"></div></div>`);
 bindMonth();function draw(){document.querySelector('#roster-view-weeks').innerHTML=render(layout.groups[rosterTab]);document.querySelectorAll('[data-readonly-entry]').forEach(b=>b.onclick=()=>{const x=refs[Number(b.dataset.readonlyEntry)];showRosterReadOnlyDetail(x.entry,x.date)});for(let i=0;i<2;i++)document.querySelector('#roster-view-tab-'+i).classList.toggle('primary',rosterTab===i)}for(let i=0;i<2;i++)document.querySelector('#roster-view-tab-'+i).onclick=()=>{rosterTab=i;draw()};draw();
}
