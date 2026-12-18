/* ================= state & storage ================= */
const DAY_COLORS=['#3182F6','#F04452','#00C473','#FF9F0A','#7048E8','#0BB8CC','#F35CA6','#8B95A1'];
const KEY='tripmate-v1';
/* 여행 하나의 기본 데이터. 여행을 바꿀 때마다 이걸로 새로 시작해야 이전 여행 데이터가 섞이지 않아요 */
function defaultState(){
  return {
    title:'',
    days:[{stops:[]}],          // stops: {name, addr, lat, lng, pid, gmap, time, memo}
    food:[],                    // {id, name, cat, memo, link, files, done, lat, lng}
    shopItems:[],               // {name, price, memo, links, files, done, placeId}
    shopPlaces:[],              // {id, name, tag, memo, links, files, lat, lng}
    budget:{total:0, expenses:[], settlements:[]}, // expenses:{name,amount,cat,payer,shares,settled}
    docs:[],                    // {cat, title, memo, link, files}
    cats:{budget:[], docs:[], food:[], shop:[]},  // 사용자 추가 카테고리
    members:[],                 // 함께 가는 사람 [{id,name}]
    region:'jp',                // 검색 우선 지역
    _rev:0                      // 저장 버전 (동시 편집 충돌 감지용)
  };
}
let S=defaultState();
let curDay=0, curDocCat='전체', curShopSeg='items', curExpWho='all';

/* ===== Supabase 설정 =====
   DB 스키마와 보안 정책은 supabase/schema.sql 에 있어요. */
   
const SUPABASE_URL = 'https://vdfnisnaqxbbfowzgabu.supabase.co';      // 예: https://abcd.supabase.co
const SUPABASE_KEY = 'sb_publishable_3Sll84fs4OumieSb2FYhxQ_CAVjMsnc'; 

const cloudOn = ()=>SUPABASE_URL.startsWith('http') && SUPABASE_KEY.length>20;
/* 아이디 → 내부 이메일.
   PW_PAD 는 보안 장치가 아니라 Supabase 최소 길이 규칙을 맞추기 위한 값이에요.
   (기존 계정 호환 때문에 바꾸면 안 돼요. 실제 보안은 비밀번호 길이로 확보해요) */
const ID_DOMAIN='@example.com', PW_PAD='::tripmate-9f2a';  // .local 등 예약 TLD는 Supabase가 거부해요
const ID_RE=/^[a-z0-9._-]{3,20}$/;
const SIGNUP_PW_MIN=8;
const normId=id=>id.trim().toLowerCase();
const toEmail=id=>normId(id).replace(/[^a-z0-9._-]/g,'')+ID_DOMAIN;
const toPw=pw=>pw+PW_PAD;
const fromEmail=e=>(e||'').split('@')[0];

let session=null, CODE=null, myName='';
const SKEY='tripmate-session';
function saveSession(x){session=x;try{localStorage.setItem(SKEY,JSON.stringify(x));}catch(e){}}
function clearSession(){session=null;try{localStorage.removeItem(SKEY);}catch(e){}}
function loadSession(){try{session=JSON.parse(localStorage.getItem(SKEY)||'null');}catch(e){session=null;}}

function hdrs(){
  return {'apikey':SUPABASE_KEY,'Content-Type':'application/json',
    'Authorization':'Bearer '+(session&&session.access_token?session.access_token:SUPABASE_KEY)};
}
async function api(path,opts){
  opts=opts||{};
  let r=await fetch(SUPABASE_URL+path,{...opts,headers:{...hdrs(),...(opts.headers||{})}});
  if(r.status===401&&session&&session.refresh_token){
    if(await doRefresh()) r=await fetch(SUPABASE_URL+path,{...opts,headers:{...hdrs(),...(opts.headers||{})}});
  }
  return r;
}
/* 토큰 갱신은 한 번에 하나만 (동시에 여러 번 갱신하면 Supabase가 토큰 재사용으로 보고 세션을 끊어요) */
let refreshing=null;
function doRefresh(){
  if(refreshing)return refreshing;
  const rt=session&&session.refresh_token;
  refreshing=(async()=>{
    try{
      const r=await fetch(SUPABASE_URL+'/auth/v1/token?grant_type=refresh_token',{
        method:'POST',headers:{'apikey':SUPABASE_KEY,'Content-Type':'application/json'},
        body:JSON.stringify({refresh_token:rt})});
      if(!r.ok){
        clearSession();
        showGate('#authGate');
        toast('로그인이 만료됐어요. 다시 로그인해 주세요');
        return false;
      }
      const j=await r.json();saveSession(j);return true;
    }catch(e){return false;}
    finally{ setTimeout(()=>{refreshing=null;},0); }
  })();
  return refreshing;
}
async function authRequest(kind,id,pw){
  const path=kind==='signup'?'/auth/v1/signup':'/auth/v1/token?grant_type=password';
  const r=await fetch(SUPABASE_URL+path,{
    method:'POST',headers:{'apikey':SUPABASE_KEY,'Content-Type':'application/json'},
    body:JSON.stringify({email:toEmail(id),password:toPw(pw)})});
  const j=await r.json();
  if(!r.ok||j.error){
    const m=(j.error_description||j.msg||j.message||'').toLowerCase();
    if(m.includes('invalid login')) throw new Error('아이디 또는 비밀번호가 맞지 않아요');
    if(m.includes('already registered')||m.includes('already been')) throw new Error('이미 있는 아이디예요. 로그인해 주세요');
    if(m.includes('confirm')) throw new Error('Supabase에서 "Confirm email"을 꺼주세요');
    throw new Error(j.msg||j.error_description||'요청에 실패했어요');
  }
  if(!j.access_token) throw new Error('가입은 됐지만 자동 로그인에 실패했어요. 로그인해 주세요');
  saveSession(j);
  myName=normId(id);
  return j;
}

/* ---------- 게이트 화면 ---------- */
const showGate=g=>{document.querySelectorAll('.gate').forEach(x=>x.classList.remove('on'));if(g)$(g).classList.add('on');};
let authMode='login';
function initAuthUI(){
  const err=$('#au-err'), go=$('#au-go'), swap=$('#au-swap');
  swap.onclick=()=>{
    authMode=authMode==='login'?'signup':'login';
    go.textContent=authMode==='login'?'로그인':'가입하고 시작하기';
    swap.textContent=authMode==='login'?'처음이신가요? 회원가입':'이미 계정이 있어요';
    $('#authSub').textContent=authMode==='login'?'아이디와 비밀번호로 시작하세요':'아이디(영문·숫자 3~20자)와 8자 이상 비밀번호를 정하세요';
    $('#au-pw').autocomplete=authMode==='login'?'current-password':'new-password';
    err.textContent='';
  };
  go.onclick=async()=>{
    const id=$('#au-id').value.trim(), pw=$('#au-pw').value;
    if(!id){err.textContent='아이디를 입력해 주세요';return;}
    if(authMode==='signup'){
      /* 영문·숫자 외 문자는 이메일 변환 때 지워져 다른 아이디와 겹칠 수 있어서 가입 단계에서 막아요 */
      if(!ID_RE.test(normId(id))){err.textContent='아이디는 영문 소문자·숫자·. _ - 로 3~20자여야 해요';return;}
      if(pw.length<SIGNUP_PW_MIN){err.textContent='비밀번호는 '+SIGNUP_PW_MIN+'자 이상으로 정해 주세요';return;}
      if(/^\d+$/.test(pw)){err.textContent='숫자로만 된 비밀번호는 쓸 수 없어요';return;}
    }else if(pw.length<4){err.textContent='비밀번호를 입력해 주세요';return;}
    err.textContent='';go.textContent='잠시만요…';go.disabled=true;
    try{ await authRequest(authMode,id,pw); await afterLogin(); }
    catch(e){ err.textContent=e.message; }
    go.disabled=false;go.textContent=authMode==='login'?'로그인':'가입하고 시작하기';
  };
  $('#au-pw').onkeydown=e=>{if(e.key==='Enter')go.click();};
  $('#tg-out').onclick=()=>{
    try{ localStorage.removeItem(lastKey()); }catch(e){}
    /* 예전 버전에서 남은 공용 키도 정리해요 */
    try{ localStorage.removeItem('tripmate-lasttrip'); }catch(e){}
    clearSession();
    location.href=location.pathname;
  };
  $('#tg-new').onclick=()=>createTrip();
}

/* 마지막에 본 여행은 계정별로 따로 기억해요 (다른 계정으로 로그인하면 섞이지 않게) */
function lastKey(){ return 'tripmate-lasttrip:'+(session&&session.user&&session.user.id?session.user.id:'anon'); }
async function afterLogin(){
  const u=new URL(location.href);
  let code=u.searchParams.get('trip');
  const k=u.searchParams.get('k');
  if(code&&k){ try{ await api('/rest/v1/rpc/join_trip',{method:'POST',body:JSON.stringify({p_code:code,p_secret:k})}); }catch(e){} }
  /* 주소에 여행이 없으면 마지막에 보던 여행으로 복귀 */
  if(!code){ try{ code=localStorage.getItem(lastKey())||''; }catch(e){} if(code) setUrlCode(code); }
  if(code){ CODE=code; return openTrip(); }
  return showTripList();
}
function setUrlCode(c){
  const u=new URL(location.href);u.searchParams.set('trip',c);u.searchParams.delete('k');
  history.replaceState(null,'',u);
}
async function showTripList(){
  showGate('#tripGate');
  const nm=(myName||'').split('@')[0];
  $('#tg-who').textContent=nm?nm+'님, 어디로 떠나볼까요?':'어디로 떠나볼까요?';
  const w=$('#tg-list');w.innerHTML='<div class="empty">불러오는 중…</div>';
  try{
    /* 목록에는 제목과 일수만 필요해서 첨부파일이 담긴 전체 data는 받지 않아요 */
    const r=await api('/rest/v1/trips?select=code,updated_at,title:data->>title,days:data->days&order=updated_at.desc');
    if(!r.ok) throw new Error();
    const rows=await r.json();
    if(!rows.length){w.innerHTML='<div class="empty"><span class="emo">✈️</span>아직 여행이 없어요<br>아래에서 첫 여행을 만들어 보세요</div>';return;}
    w.innerHTML='';
    rows.forEach(t=>{
      const title=t.title||'이름 없는 여행';
      const n=Array.isArray(t.days)?t.days.length:0;
      const row=document.createElement('div');row.className='trip-row';
      row.innerHTML='<span class="ic">🧳</span><span style="min-width:0;flex:1"><b>'+esc(title)+'</b><small>'+n+'일 일정 · '+esc(t.code)+'</small></span>'+
        '<button class="row-del" data-a="del" aria-label="여행 삭제">'+ICON_TRASH+'</button>';
      row.onclick=e=>{ if(e.target.closest('[data-a=del]'))return; CODE=t.code;setUrl();openTrip(); };
      row.querySelector('[data-a=del]').onclick=()=>confirmDelete(t.code,title);
      w.appendChild(row);
    });
  }catch(e){w.innerHTML='<div class="empty">불러오지 못했어요</div>';}
}
function confirmDelete(code,title){
  openSheet('여행 삭제',
    '<div style="font-size:14px;color:#4E5968;line-height:1.7;padding:0 4px 16px"><b style="color:#191F28">'+esc(title)+'</b> 을(를) 삭제할까요?<br>일정·맛집·쇼핑·예산·정보가 모두 사라지고 되돌릴 수 없어요.<br><span style="color:#B0B8C1;font-size:12.5px">함께 보던 사람들도 볼 수 없게 돼요</span></div>'+
    '<button class="btn" id="dl-yes" style="background:var(--red);color:#fff">삭제하기</button>'+
    '<button class="btn btn-grey" style="margin-top:8px" onclick="closeSheet()">취소</button>');
  $('#dl-yes').onclick=async()=>{
    const btn=$('#dl-yes');btn.disabled=true;btn.textContent='삭제 중…';
    try{
      const r=await api('/rest/v1/trips?code=eq.'+encodeURIComponent(code),
        {method:'DELETE',headers:{'Prefer':'return=representation'}});
      const gone=await r.json();
      if(!r.ok) throw new Error();
      closeSheet();
      if(Array.isArray(gone)&&gone.length===0){ toast('만든 사람만 삭제할 수 있어요'); return; }
      toast('여행을 삭제했어요');
      try{ if(localStorage.getItem(lastKey())===code) localStorage.removeItem(lastKey()); }catch(e){}
      if(CODE===code){CODE=null;history.replaceState(null,'',location.pathname);}
      showTripList();
    }catch(e){ btn.disabled=false;btn.textContent='삭제하기'; toast('삭제하지 못했어요'); }
  };
}
function randomCode(n){
  const abc='abcdefghijkmnpqrstuvwxyz23456789';      /* 헷갈리는 글자(l,o,0,1) 제외 */
  const buf=new Uint8Array(n);crypto.getRandomValues(buf);
  return Array.from(buf,x=>abc[x%abc.length]).join('');
}
async function createTrip(){
  const btn=$('#tg-new');btn.disabled=true;btn.textContent='만드는 중…';
  try{
    let ok=false;
    for(let tries=0;tries<3&&!ok;tries++){
      const code=randomCode(8);
      const r=await api('/rest/v1/trips',{method:'POST',
        body:JSON.stringify({code,data:{...defaultState(),_rev:1}})});
      if(r.status===409) continue;                 /* 코드가 겹치면 새 코드로 다시 */
      if(!r.ok) throw new Error();
      CODE=code;ok=true;
    }
    if(!ok) throw new Error();
    setUrl();await openTrip();
  }catch(e){ toast('여행을 만들지 못했어요'); }
  btn.disabled=false;btn.textContent='새 여행 만들기';
}
function setUrl(){
  setUrlCode(CODE);
  try{ localStorage.setItem(lastKey(),CODE); }catch(e){}
}
async function openTrip(){
  /* 내가 볼 수 있는 여행인지 먼저 확인해요 */
  if(cloudOn()){
    try{
      const r=await api('/rest/v1/trips?code=eq.'+encodeURIComponent(CODE)+'&select=code');
      /* 로그인이 만료됐거나(다른 Supabase 프로젝트의 옛 토큰 등) 갱신에 실패하면 로그인 화면에 머물러요 */
      if(r.status===401||!session||!session.access_token){
        clearSession(); showGate('#authGate');
        toast('다시 로그인해 주세요');
        return;
      }
      const rows=await r.json();
      if(r.ok&&(!Array.isArray(rows)||!rows.length)){
        try{ localStorage.removeItem(lastKey()); }catch(e){}
        history.replaceState(null,'',location.pathname);
        CODE=null;
        toast('이 여행에 접근할 수 없어요');
        return showTripList();
      }
    }catch(e){ /* 네트워크 문제면 진행하되, load()가 실패하면 저장을 막아요 */ }
  }
  showGate(null);
  try{ localStorage.setItem(lastKey(),CODE); }catch(e){}
  curDay=0;curDocCat='전체';curExpWho='all';
  await load();
  boot();
}

/* ---------- 데이터 ---------- */
function setSync(state,text){
  const el=$('#syncState');if(!el)return;
  el.className='sync '+state;
  el.innerHTML='<span class="dot"></span>'+esc(text);
}
const localKey=()=>KEY+':'+CODE;
const clone=o=>JSON.parse(JSON.stringify(o));
const newId=p=>p+Date.now().toString(36)+Math.random().toString(36).slice(2,6);

/* 서버·로컬에서 읽은 데이터를 항상 기본값 위에 올려서, 이전 여행 데이터가 섞이지 않게 해요 */
function normalize(raw){
  const d={...defaultState(),...(raw||{})};
  if(!Array.isArray(d.days)||!d.days.length) d.days=[{stops:[]}];
  d.days.forEach(x=>{ if(!Array.isArray(x.stops))x.stops=[]; });
  ['food','shopItems','shopPlaces','docs','members'].forEach(k=>{ if(!Array.isArray(d[k]))d[k]=[]; });
  d.cats={budget:[],docs:[],food:[],shop:[],...(d.cats||{})};
  d.budget={total:0,expenses:[],settlements:[],...(d.budget||{})};
  if(!Array.isArray(d.budget.expenses))d.budget.expenses=[];
  if(!Array.isArray(d.budget.settlements))d.budget.settlements=[];
  delete d.budget.settled;                           /* 쓰이지 않던 예전 정산 표시 */
  d.shopPlaces.forEach(p=>{ if(!p.id)p.id=newId('p'); });
  d.food.forEach(f=>{ if(!f.id)f.id=newId('f'); });
  /* 예전 버전의 단일 PDF(d.pdf)는 첨부 목록(files)으로 옮겨요 */
  d.docs.forEach(x=>{
    if(x.pdf){
      const fs=filesOf(x);
      if(x.pdf.data)fs.push({type:'pdf',name:x.pdf.name||'PDF',data:x.pdf.data});
      x.files=fs;delete x.pdf;delete x.img;
    }
  });
  /* 예전 버그로 '🏷️' 없이 저장된 직접 만든 정보 카테고리를 탭과 맞춰요 */
  d.docs.forEach(x=>{ if(x.cat&&d.cats.docs.includes(x.cat))x.cat='🏷️ '+x.cat; });
  if(!d.region)d.region='jp';
  d._rev=+d._rev||0;
  return d;
}

/* 동기화 상태
   base   : 마지막으로 서버와 맞춘 데이터 (충돌 시 3-way 병합 기준)
   loadOK : 처음 불러오기에 성공했는지. 실패한 상태로 저장하면 서버 데이터를 빈 값으로 덮어쓰기 때문에 막아요 */
let base=null, loadOK=false;
async function load(){
  loadOK=false;
  S=defaultState();
  try{
    if(cloudOn()){
      const r=await api('/rest/v1/trips?code=eq.'+encodeURIComponent(CODE)+'&select=data');
      if(!r.ok){
        const j=await r.json().catch(()=>({}));
        throw new Error(r.status===401?'auth':(j.code==='42501'?'perm':'http '+r.status));
      }
      const rows=await r.json();
      if(!Array.isArray(rows)||!rows[0]) throw new Error('not found');
      S=normalize(rows[0].data);
      setSync('ok','자동 저장 중');
    }else{
      /* 예전 버전은 'tripmate-v1' 키에 저장했어요 */
      const v=localStorage.getItem(localKey())||localStorage.getItem(KEY);
      S=normalize(v?JSON.parse(v):null);
      setSync('','이 기기에만 저장');
    }
    base=clone(S);
    loadOK=true;
  }catch(e){
    S=defaultState();base=null;
    /* 원인을 화면에 구분해서 보여줘요 */
    const why={auth:'로그인이 필요해요',perm:'DB 권한 설정이 필요해요 (SQL 실행)','not found':'여행을 찾을 수 없어요'}[e.message];
    setSync('err','불러오기 실패 — '+(why||'연결되면 다시 시도해요'));
    if(e.message==='perm')console.error('Supabase 권한 없음: supabase/migrations/002_api_grants.sql 을 SQL Editor에서 실행하세요');
  }
}

let saveTimer=null, saving=false, saveCode=null, warnedSize=false;
function save(){
  clearTimeout(saveTimer);
  saveCode=CODE;
  if(!loadOK){
    setSync('err','불러오기 전이라 저장하지 않았어요');
    toast('여행을 아직 불러오지 못해 저장할 수 없어요');
    return;
  }
  if(cloudOn()) setSync('saving','저장 중…');
  saveTimer=setTimeout(flushSave,700);
}
/* 다른 사람이 먼저 저장했으면 덮어쓰지 않고, 최상위 항목 단위로 합쳐서 다시 저장해요.
   (내가 바꾼 항목은 내 것, 안 바꾼 항목은 상대 것을 써요) */
function merge3(local,remote,baseData){
  const out={...remote};
  Object.keys(local).forEach(k=>{
    if(k==='_rev')return;
    const changed=!baseData||JSON.stringify(local[k])!==JSON.stringify(baseData[k]);
    if(changed||!(k in remote))out[k]=local[k];
  });
  return out;
}
async function flushSave(){
  clearTimeout(saveTimer);saveTimer=null;
  if(saving){ saveTimer=setTimeout(flushSave,400); return; }
  if(saveCode!==CODE) return;              /* 그사이 다른 여행으로 바뀌었으면 엉뚱한 여행에 저장하지 않아요 */
  if(!cloudOn()){
    try{ localStorage.setItem(localKey(),JSON.stringify(S)); base=clone(S); }
    catch(e){ setSync('err','저장 공간이 부족해요 — 첨부를 줄여 주세요'); }
    return;
  }
  saving=true;
  try{
    for(let attempt=0;attempt<3;attempt++){
      const rev=+S._rev||0;
      const next=clone({...S,_rev:rev+1});   /* 보내는 순간의 스냅샷 (요청 중 수정과 섞이지 않게) */
      if(attempt===0&&!warnedSize&&JSON.stringify(next).length>6e6){
        warnedSize=true; toast('첨부가 많아 저장이 느려질 수 있어요. 큰 사진·PDF를 줄여 주세요');
      }
      /* 내가 마지막으로 본 버전일 때만 저장돼요 (낙관적 잠금) */
      const cond=rev?('data->>_rev=eq.'+rev):'data->>_rev=is.null';
      const r=await api('/rest/v1/trips?code=eq.'+encodeURIComponent(CODE)+'&'+cond+'&select=code',{
        method:'PATCH',headers:{'Prefer':'return=representation'},
        body:JSON.stringify({data:next,updated_at:new Date().toISOString()})});
      if(!r.ok) throw new Error('http '+r.status);
      const rows=await r.json();
      if(Array.isArray(rows)&&rows.length){
        S._rev=rev+1; base=next;
        setSync('ok','자동 저장 중');
        return;
      }
      /* 충돌: 최신 데이터를 받아 합친 뒤 다시 저장 */
      const g=await api('/rest/v1/trips?code=eq.'+encodeURIComponent(CODE)+'&select=data');
      if(!g.ok) throw new Error('http '+g.status);
      const remote=normalize(((await g.json())[0]||{}).data);
      S=normalize({...merge3(S,remote,base),_rev:remote._rev});
      base=clone(remote);
      renderAll();
      toast('다른 사람의 수정 내용과 합쳤어요');
    }
    throw new Error('conflict');
  }catch(e){
    setSync('err','저장 실패 — 잠시 후 다시 시도해요');
    saveTimer=setTimeout(flushSave,8000);
  }finally{ saving=false; }
}

/* 다른 사람이 바꾼 내용을 주기적으로 가져와요.
   버전(_rev)만 비교해요 — jsonb 는 키 순서를 바꿔 저장해서 JSON 문자열 비교는 항상 달라 보여요 */
let pulling=false;
const sheetOpen=()=>$('#sheet').classList.contains('on');
async function pull(){
  if(!cloudOn()||!CODE||pulling||saveTimer||saving)return;
  if(!loadOK){ await load(); if(loadOK)renderAll(); return; }
  /* 입력 중이거나 편집 시트가 열려 있으면 다음 차례로 미뤄요 (시트가 들고 있는 순서 번호가 어긋나지 않게) */
  if(sheetOpen())return;
  if(document.activeElement&&/INPUT|TEXTAREA/.test(document.activeElement.tagName))return;
  pulling=true;
  try{
    const r=await api('/rest/v1/trips?code=eq.'+encodeURIComponent(CODE)+'&select=rev:data->>_rev');
    if(!r.ok)return;
    const rows=await r.json();
    if(!rows[0]||(+rows[0].rev||0)===(+S._rev||0))return;
    const g=await api('/rest/v1/trips?code=eq.'+encodeURIComponent(CODE)+'&select=data');
    if(!g.ok)return;
    const remote=(await g.json())[0];
    if(!remote||saveTimer||saving||sheetOpen())return;
    S=normalize(remote.data); base=clone(S);
    renderAll();
    setSync('ok','업데이트됨');setTimeout(()=>setSync('ok','자동 저장 중'),2000);
  }catch(e){}finally{pulling=false;}
}
function renderAll(){
  if(curDay>=S.days.length)curDay=S.days.length-1;
  renderPlan();renderFood();renderShop();renderBudget();renderDocs();
  if($('#budSettleWrap').style.display!=='none')renderSettle();
  $('#tripTitle').value=S.title||'';
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)pull();});
setInterval(pull,20000);

/* ================= helpers ================= */
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const won=n=>(n||0).toLocaleString('ko-KR')+'원';
function toast(msg){const t=$('#toast');t.textContent=msg;t.classList.add('on');clearTimeout(t._h);t._h=setTimeout(()=>t.classList.remove('on'),1800);}
function hostOf(u){try{return new URL(u).hostname.replace('www.','');}catch(e){return u;}}
function normLink(u){u=(u||'').trim();if(!u)return '';if(!/^https?:\/\//i.test(u))u='https://'+u;return u;}
/* ---------- 보안: 다른 멤버가 서버 데이터를 직접 고쳐도 스크립트가 실행되지 않게 걸러요 ---------- */
/* http/https 링크만 허용 (javascript: 등 차단) */
function safeUrl(u){
  u=String(u||'').trim();
  try{ const p=new URL(u); return (p.protocol==='https:'||p.protocol==='http:')?p.href:''; }catch(e){ return ''; }
}
const IMG_DATA_RE=/^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+$/;
const PDF_DATA_RE=/^data:application\/pdf;base64,[A-Za-z0-9+/=]+$/;
function safeImg(d){ return IMG_DATA_RE.test(String(d||''))?d:''; }
function safePdf(d){ return PDF_DATA_RE.test(String(d||''))?d:''; }
/* #RRGGBB 형태 색만 허용 (style 속성 주입 차단) */
function safeColor(c,fb){ return /^#[0-9a-fA-F]{6}$/.test(String(c||''))?c:(fb||'#8B95A1'); }
const ICON_LINK='<svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M10 14a5 5 0 0 0 7.1.4l3-3a5 5 0 0 0-7-7.1l-1.7 1.6M14 10a5 5 0 0 0-7.1-.4l-3 3a5 5 0 0 0 7 7.1l1.7-1.6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const ICON_CHK='<svg viewBox="0 0 24 24" fill="none"><path d="M5 12.5 10 17.5 19 7" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ICON_MAP='<svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M12 21s7-5.1 7-11a7 7 0 1 0-14 0c0 5.9 7 11 7 11Z" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="10" r="2.4" fill="currentColor"/></svg>';
const ICON_TRASH='<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m3 0-1 13a2 2 0 0 1-2 1.8H9A2 2 0 0 1 7 20L6 7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const ICON_DRAG='<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M8 7h.01M8 12h.01M8 17h.01M16 7h.01M16 12h.01M16 17h.01" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>';

/* ---------- 첨부(사진·PDF, 최대 5개) ---------- */
const MAX_FILES=5;
/* 형식이 올바른 첨부만 돌려줘요 (이미지·PDF data URL 이 아니면 버려요) */
function filesOf(o){
  const raw=Array.isArray(o.files)?o.files:(o.img?[{type:'image',name:'사진',data:o.img}]:[]);
  return raw.filter(f=>f&&(f.type==='pdf'?safePdf(f.data):safeImg(f.data)));
}
function openAttach(f){
  const data=f.type==='pdf'?safePdf(f.data):safeImg(f.data);
  if(!data)return;
  try{
    const mime=data.slice(5,data.indexOf(';'));
    const b=atob(data.split(',')[1]);
    const arr=new Uint8Array(b.length);
    for(let i=0;i<b.length;i++)arr[i]=b.charCodeAt(i);
    const url=URL.createObjectURL(new Blob([arr],{type:mime}));
    window.open(url,'_blank','noopener');
    setTimeout(()=>URL.revokeObjectURL(url),60000);
  }catch(e){ toast('파일을 열지 못했어요'); }
}
/* 카드에 보여줄 첨부 목록 */
function attachHtml(o,collapsed){
  const fs=filesOf(o);
  if(!fs.length)return '';
  const imgs=fs.filter(f=>f.type!=='pdf');
  const pdfs=fs.filter(f=>f.type==='pdf');
  let h='';
  if(collapsed){
    /* 처음엔 접혀 있고, 버튼을 누르면 사진이 정사각형으로 펼쳐져요 */
    if(imgs.length){
      h+='<button class="photo-toggle" data-a="ptog">📷 사진 '+imgs.length+'장 보기</button>';
      h+='<div class="photo-wrap" data-photos hidden>'+
        '<div class="photo-sq'+(imgs.length>1?' multi':'')+'">'+
          imgs.map(f=>'<img class="attach-img" data-fi="'+fs.indexOf(f)+'" src="'+esc(safeImg(f.data))+'" alt="" loading="lazy">').join('')+
        '</div></div>';
    }
  }else{
    if(imgs.length===1){
      h+='<img class="thumb attach-img" data-fi="'+fs.indexOf(imgs[0])+'" src="'+esc(safeImg(imgs[0].data))+'" alt="">';
    }else if(imgs.length>1){
      h+='<div class="attach-grid">'+imgs.map(f=>'<img class="attach-img" data-fi="'+fs.indexOf(f)+'" src="'+esc(safeImg(f.data))+'" alt="">').join('')+'</div>';
    }
  }
  if(pdfs.length){
    h+='<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">'+
      pdfs.map(f=>'<button class="pdfchip attach-pdf" data-fi="'+fs.indexOf(f)+'">📄 '+esc(f.name||'PDF')+'</button>').join('')+'</div>';
  }
  return h;
}
/* 카드의 첨부 클릭 연결 */
function bindAttach(el,o){
  const fs=filesOf(o);
  const tog=el.querySelector('[data-a=ptog]');
  if(tog){
    const wrap=el.querySelector('[data-photos]');
    const n=fs.filter(f=>f.type!=='pdf').length;
    tog.onclick=(ev)=>{
      ev.stopPropagation();
      const open=wrap.hasAttribute('hidden');
      if(open)wrap.removeAttribute('hidden');else wrap.setAttribute('hidden','');
      tog.classList.toggle('on',open);
      tog.textContent=open?'📷 사진 접기':'📷 사진 '+n+'장 보기';
    };
  }
  el.querySelectorAll('.attach-img,.attach-pdf').forEach(n=>{
    n.onclick=(ev)=>{ev.stopPropagation();const f=fs[+n.dataset.fi];if(f)openAttach(f);};
  });
}
/* 폼에서 첨부를 편집하는 위젯 */
function attachEditor(boxId,files,onChange){
  const box=document.getElementById(boxId);
  if(!box)return;
  const draw=()=>{
    box.innerHTML='';
    const row=document.createElement('div');
    row.style.cssText='display:flex;gap:7px;flex-wrap:wrap;margin-bottom:8px';
    files.forEach((f,i)=>{
      const cell=document.createElement('div');
      cell.style.cssText='position:relative;width:66px;height:66px;border-radius:10px;overflow:hidden;background:var(--g50);flex-shrink:0';
      cell.innerHTML=(f.type==='pdf'
          ?'<div style="width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;font-size:19px">📄<span style="font-size:9px;color:var(--g500);font-weight:700;max-width:60px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0 3px">'+esc(f.name||'PDF')+'</span></div>'
          :'<img src="'+esc(safeImg(f.data))+'" style="width:100%;height:100%;object-fit:cover" alt="">')+
        '<button class="fdel" aria-label="첨부 삭제" style="position:absolute;top:2px;right:2px;width:20px;height:20px;border-radius:50%;background:rgba(25,31,40,.72);color:#fff;font-size:11px;line-height:1">✕</button>';
      cell.querySelector('.fdel').onclick=()=>{files.splice(i,1);draw();if(onChange)onChange();};
      row.appendChild(cell);
    });
    box.appendChild(row);
    const left=MAX_FILES-files.length;
    const add=document.createElement('button');
    add.className='imgpick';
    add.style.marginBottom='10px';
    add.innerHTML=left>0
      ?'📎 사진·PDF 첨부하기 <span style="color:#B0B8C1;font-weight:500">('+files.length+'/'+MAX_FILES+')</span>'
      :'첨부는 최대 '+MAX_FILES+'개까지예요';
    add.disabled=left<=0;
    if(left>0)add.onclick=()=>pickFiles(left,arr=>{arr.forEach(f=>files.push(f));draw();if(onChange)onChange();});
    box.appendChild(add);
  };
  draw();
}
/* 파일 선택: 이미지는 압축, PDF는 그대로 */
function pickFiles(limit,cb){
  const inp=document.createElement('input');
  inp.type='file';inp.accept='image/*,application/pdf';inp.multiple=true;
  inp.onchange=async()=>{
    const list=Array.from(inp.files).slice(0,limit);
    const out=[];
    for(const file of list){
      try{
        if(file.type==='application/pdf'){
          if(file.size>3*1024*1024){ toast(file.name+' 은(는) 3MB를 넘어 건너뛰었어요'); continue; }
          out.push({type:'pdf',name:file.name,data:await readAsDataURL(file)});
        }else{
          out.push({type:'image',name:file.name,data:await compressImage(file)});
        }
      }catch(e){ toast('일부 파일을 불러오지 못했어요'); }
    }
    if(out.length)cb(out);
  };
  inp.click();
}
function readAsDataURL(file){
  return new Promise((res,rej)=>{
    const r=new FileReader();
    r.onload=()=>res(r.result);r.onerror=rej;r.readAsDataURL(file);
  });
}
function compressImage(file){
  return new Promise((res,rej)=>{
    const img=new Image();
    img.onload=()=>{
      const MAX=680;let w=img.width,h=img.height;
      if(w>MAX){h=h*MAX/w;w=MAX;}
      const cv=document.createElement('canvas');cv.width=w;cv.height=h;
      cv.getContext('2d').drawImage(img,0,0,w,h);
      res(cv.toDataURL('image/jpeg',0.68));
    };
    const src=URL.createObjectURL(file);
    img.onload=(o=>()=>{URL.revokeObjectURL(src);o();})(img.onload);
    img.onerror=e=>{URL.revokeObjectURL(src);rej(e);};
    img.src=src;
  });
}

/* ================= sheet ================= */
function openSheet(title,html){
  $('#sheetTitle').textContent=title;
  $('#sheetBody').innerHTML=html;
  $('#dim').classList.add('on');$('#sheet').classList.add('on');
}
function closeSheet(){$('#dim').classList.remove('on');$('#sheet').classList.remove('on');}
/* 되돌릴 수 없는 삭제 전에 한 번 물어봐요 (msg 는 일반 텍스트) */
function confirmSheet(title,msg,okLabel,onOk){
  openSheet(title,
    '<div style="font-size:14px;color:#4E5968;line-height:1.7;padding:0 4px 16px">'+esc(msg)+'</div>'+
    '<button class="btn" id="cf-yes" style="background:var(--red);color:#fff">'+esc(okLabel||'삭제하기')+'</button>'+
    '<button class="btn btn-grey" id="cf-no" style="margin-top:8px">취소</button>');
  $('#cf-no').onclick=closeSheet;
  $('#cf-yes').onclick=()=>{closeSheet();onOk();};
}
$('#dim').onclick=closeSheet;

/* ================= nav ================= */
document.querySelectorAll('[data-nav]').forEach(b=>{
  b.onclick=()=>{
    document.querySelectorAll('[data-nav]').forEach(x=>x.classList.remove('on'));
    document.querySelectorAll('.page').forEach(p=>p.classList.remove('on'));
    b.classList.add('on');
    $('#pg-'+b.dataset.nav).classList.add('on');
    if(b.dataset.nav==='plan') setTimeout(fitMap,60);
    if(b.dataset.nav==='food') setTimeout(drawFoodMap,60);
    if(b.dataset.nav==='docs') setTimeout(updateExportCount,30);
    setTimeout(relayout,80);
  };
});
/* ================= 지도 & 일정 ================= */
/* ===== 구글맵 설정 =====
   1) https://console.cloud.google.com 에서 Maps JavaScript API + Places API 활성화
   2) API 키 생성 후 아래에 붙여넣기
   3) 키 제한(필수): HTTP 리퍼러 → 본인 깃페이지 주소 (예: username.github.io/*)
      API 제한 → Maps JavaScript API, Places API (New) 만 허용
      브라우저용 키는 공개될 수밖에 없어서, 이 두 제한이 유일한 보호 장치예요.
   4) MAP_ID: 'DEMO_MAP_ID' 는 테스트 전용이에요.
      Cloud Console → Google Maps Platform → 지도 관리에서 JavaScript용 Map ID를 만들어 넣어주세요. */
const MAP_ID='DEMO_MAP_ID';
const GMAPS_KEY_FILE = 'AIzaSyBUinLaJzkk7MEAdQHbF4sUDrOylQk3STI';   // 여기에 넣어도 되고, 앱 안에서 입력해도 돼요
const GKEY_LS='tripmate-gmapskey';
function gmapsKey(){
  try{ const v=localStorage.getItem(GKEY_LS); if(v) return v; }catch(e){}
  return GMAPS_KEY_FILE;
}
/* 'YOUR_API_KEY_HERE' 같은 placeholder 문자열이 아니라, 실제 구글 키 형태(AIza로 시작, 30자 이상)인지로 판단해요.
   이렇게 하면 에디터에서 "전체 바꾸기"로 키를 넣어도 이 검사 로직이 같이 깨지지 않아요. */
function isRealKey(k){ return !!k && /^AIza[\w-]{20,}$/.test(k); }

let map=null, gmapObjs=[], infoWin=null, gmapReady=false, acQueue=[], GM=null;
function loadGmaps(){
  const key=gmapsKey();
  let keySrc='파일에 있는 키';
  try{ if(localStorage.getItem(GKEY_LS)) keySrc='앱에 저장된 키'; }catch(e){}
  if(!isRealKey(key)){
    mapOff('구글 지도 키를 입력해 주세요','AIza로 시작하는 올바른 키인지 확인해 주세요','키 입력하기');
    return;
  }
  window.__gmInit=async()=>{
    try{
      restoreConsole();
      const [mapsLib,markerLib,coreLib]=await Promise.all([
        google.maps.importLibrary('maps'),
        google.maps.importLibrary('marker'),
        google.maps.importLibrary('core')      /* LatLngBounds는 core에 있어요 */
      ]);
      const {Map,InfoWindow,Polyline}=mapsLib;
      const {AdvancedMarkerElement}=markerLib;
      const LatLngBounds=(coreLib&&coreLib.LatLngBounds)||mapsLib.LatLngBounds||google.maps.LatLngBounds;
      GM={Map,InfoWindow,Polyline,LatLngBounds,AdvancedMarkerElement};
      if(!LatLngBounds)throw new Error('LatLngBounds를 불러오지 못했어요');
      const ri0=regionInfo();
      map=new Map($('#map'),{
        center:{lat:ri0[2],lng:ri0[3]},zoom:ri0[4],mapId:MAP_ID,
        disableDefaultUI:true,zoomControl:true,gestureHandling:'greedy'
      });
      infoWin=new InfoWindow();
      gmapReady=true;
      acQueue.forEach(f=>f());acQueue=[];
      drawMap();fitMap();drawShopMap();drawFoodMap();
    }catch(e){
      mapOff('지도를 여는 중 문제가 생겼어요',esc((e&&e.message)||'알 수 없는 오류'),'키 다시 입력하기');
    }
  };
  /* 구글은 실패 이유를 콘솔에만 찍어서, 지도가 뜰 때까지만 잠깐 가로채 화면에 보여줘요 */
  const GM_ERRORS={
    ApiNotActivatedMapError:['API가 켜져 있지 않아요','Cloud Console → 라이브러리에서 <b>Maps JavaScript API</b>를 사용 설정해 주세요'],
    ApiTargetBlockedMapError:['이 키로는 지도를 쓸 수 없어요','키 설정 → <b>API 제한사항</b>에 Maps JavaScript API와 Places API (New)를 추가해 주세요'],
    RefererNotAllowedMapError:['이 주소는 키에 등록돼 있지 않아요','키 설정 → 웹사이트 제한에 <b>'+location.origin+'/*</b> 를 추가해 주세요'],
    InvalidKeyMapError:['키가 올바르지 않아요','키를 다시 확인해 주세요'],
    MissingKeyMapError:['키가 없어요','키를 입력해 주세요'],
    BillingNotEnabledMapError:['결제 계정이 연결되지 않았어요','Cloud Console → 결제에서 계정을 연결해 주세요 (무료 한도 내에선 청구되지 않아요)'],
    ExpiredKeyMapError:['키가 만료됐어요','새 키를 발급받아 입력해 주세요'],
    InvalidMapIdError:['지도 ID가 올바르지 않아요','잠시 후 다시 시도해 주세요']
  };
  const origErr=console.error;
  const restoreConsole=()=>{ console.error=origErr; };
  console.error=(...a)=>{
    const msg=a.map(String).join(' ');
    for(const k in GM_ERRORS){ if(msg.includes(k)){ mapOff(GM_ERRORS[k][0],GM_ERRORS[k][1],'키 다시 입력하기'); restoreConsole(); break; } }
    origErr.apply(console,a);
  };
  window.gm_authFailure=()=>{ restoreConsole(); mapOff('구글맵 인증에 실패했어요','사용 중: '+keySrc+' ('+esc(key.slice(0,8))+'…)<br>키 값·리퍼러 제한·결제 연결을 확인해 주세요','키 다시 입력하기'); };
  setTimeout(()=>{ if(!gmapReady){ restoreConsole(); mapOff('지도가 응답하지 않아요','사용 중: '+keySrc+' ('+esc(key.slice(0,8))+'…)<br>브라우저 콘솔(F12)에 자세한 이유가 나와요','키 다시 입력하기'); } },8000);
  const sc=document.createElement('script');
  sc.src=`https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&libraries=core,maps,marker,places&language=ko&region=KR&loading=async&v=weekly&callback=__gmInit`;
  sc.async=true;
  sc.onerror=()=>{ restoreConsole(); mapOff('지도를 불러오지 못했어요','깃페이지에 올린 뒤 열면 정상 표시돼요. (미리보기 환경은 외부 스크립트가 차단돼요)'); };
  document.head.appendChild(sc);
}
function mapOff(t1,t2,btn){
  $('#map').innerHTML=`<div class="map-off"><span class="emo">🗺️</span><b style="color:var(--g600)">${t1}</b><span style="max-width:340px">${t2}</span>`+
    (btn?`<button id="mapKeyBtn" class="btn btn-blue" style="width:auto;padding:11px 20px;margin-top:6px;font-size:14px">${btn}</button>`:'')+`</div>`;
  if(btn)$('#mapKeyBtn').onclick=keySheet;
}
function keySheet(){
  let cur='';try{cur=localStorage.getItem(GKEY_LS)||'';}catch(e){}
  openSheet('구글 지도 키',
    '<div style="font-size:13px;color:#8B95A1;line-height:1.7;padding:0 4px 12px">Google Cloud Console에서 발급한 키를 넣어주세요. 이 기기에만 저장되고, 파일을 새로 올려도 유지돼요.<br><span style="color:#B0B8C1">Maps JavaScript API · Places API (New) 활성화 필요</span></div>'+
    '<div class="field"><input id="k-val" value="'+esc(cur)+'" placeholder="AIza로 시작하는 키" autocapitalize="off" spellcheck="false"></div>'+
    '<button class="btn btn-blue" id="k-save">저장하고 지도 켜기</button>'+
    (cur?'<button class="btn btn-grey" id="k-del" style="margin-top:8px">키 지우기</button>':''));
  $('#k-save').onclick=()=>{
    const v=$('#k-val').value.trim();
    if(!v){toast('키를 입력해 주세요');return;}
    try{localStorage.setItem(GKEY_LS,v);}catch(e){}
    closeSheet();location.reload();
  };
  if($('#k-del'))$('#k-del').onclick=()=>{try{localStorage.removeItem(GKEY_LS);}catch(e){}closeSheet();location.reload();};
}

function pinEl(n,color,dim){
  const d=document.createElement('div');
  d.className='numpin';
  d.style.cssText='width:30px;height:30px;background:'+color+';opacity:'+(dim?0.5:1)+
    ';display:flex;align-items:center;justify-content:center;color:#fff;font-weight:800;font-size:13px;'+
    'border-radius:50%;box-shadow:0 2px 8px rgba(2,32,71,.35);border:2.5px solid #fff;'+
    'font-family:inherit;cursor:pointer';
  const t=document.createElement('span');
  t.textContent=n;
  d.appendChild(t);
  return d;
}
function drawMap(){
  if(!gmapReady)return;
  gmapObjs.forEach(o=>{ o.map=null; if(o.setMap)o.setMap(null); });
  gmapObjs=[];
  S.days.forEach((d,di)=>{
    const c=DAY_COLORS[di%DAY_COLORS.length];
    const isCur=di===curDay;
    const pts=d.stops.filter(s=>s.lat!=null).map(s=>({lat:+s.lat,lng:+s.lng}));
    if(pts.length>1){
      const line=new GM.Polyline({path:pts,map,strokeOpacity:0,
        icons:[{icon:{path:'M 0,-1 0,1',strokeOpacity:isCur?0.9:0.25,strokeWeight:isCur?4:2.5,strokeColor:c,scale:2},offset:'0',repeat:'14px'}]});
      gmapObjs.push(line);
    }
    d.stops.forEach((s,si)=>{
      if(s.lat==null)return;
      const m=new GM.AdvancedMarkerElement({
        position:{lat:+s.lat,lng:+s.lng}, map,
        content:pinEl(si+1,c,!isCur), zIndex:isCur?100:1, title:s.name
      });
      m.__key=di+':'+si;
      m.__openInfo=()=>{
        infoWin.setContent(infoHtml(s, s.time?('Day '+(di+1)+' · '+s.time):('Day '+(di+1)), c, s.memo));
        infoWin.open({map,anchor:m});
      };
      m.addListener('click',m.__openInfo);
      gmapObjs.push(m);
    });
  });
}
/* 핀들이 흩어져 있으면 가장 밀집한 구역에 맞춰요 (멀리 떨어진 하나 때문에 지도가 넓어지지 않게) */
function densePoints(pts){
  if(pts.length<3)return pts;
  const lats=pts.map(p=>+p.lat).sort((a,b)=>a-b);
  const lngs=pts.map(p=>+p.lng).sort((a,b)=>a-b);
  const mid=a=>a[Math.floor(a.length/2)];
  const cLat=mid(lats), cLng=mid(lngs);
  const km=(p)=>{
    const dy=(+p.lat-cLat)*111;
    const dx=(+p.lng-cLng)*111*Math.cos(cLat*Math.PI/180);
    return Math.sqrt(dx*dx+dy*dy);
  };
  const near=pts.filter(p=>km(p)<=80);          // 중심에서 80km 이내
  return near.length>=Math.max(2,Math.ceil(pts.length*0.5))?near:pts;
}
function fitPoints(mapObj,pts,zoomOne){
  if(!mapObj||!pts.length)return;
  const use=densePoints(pts);
  if(use.length===1){
    mapObj.setCenter({lat:+use[0].lat,lng:+use[0].lng});
    mapObj.setZoom(zoomOne||15);
    return;
  }
  const b=new GM.LatLngBounds();
  use.forEach(p=>b.extend({lat:+p.lat,lng:+p.lng}));
  mapObj.fitBounds(b,{top:44,bottom:44,left:44,right:44});
}
/* 목록 항목을 누르면 해당 핀으로 지도를 옮기고 말풍선을 열어요 */
function focusPin(mapObj,infoObj,objs,idxOrMatch,scrollTo){
  if(!gmapReady||!mapObj)return;
  const m=typeof idxOrMatch==='function'?objs.find(idxOrMatch):objs[idxOrMatch];
  if(!m||!m.position)return;
  const p=m.position;
  const lat=typeof p.lat==='function'?p.lat():p.lat;
  const lng=typeof p.lng==='function'?p.lng():p.lng;
  mapObj.setCenter({lat:+lat,lng:+lng});
  mapObj.setZoom(14);
  /* 지도 모드에선 아래쪽 목록 패널만큼 위로 올려서 핀이 가리지 않게 해요 */
  if(document.body.classList.contains('mapmode')&&mapObj.panBy){
    const shift=document.body.classList.contains('panel-down')?60:Math.round(window.innerHeight*0.22);
    setTimeout(()=>mapObj.panBy(0,shift),60);
  }
  if(m.__openInfo)m.__openInfo();
  if(scrollTo&&!document.body.classList.contains('mapmode')){
    const el=document.getElementById(scrollTo);
    if(el&&el.scrollIntoView)el.scrollIntoView({behavior:'smooth',block:'start'});
  }
}
function allStops(){
  const out=[];
  S.days.forEach(d=>d.stops.forEach(s=>{ if(s.lat!=null)out.push(s); }));
  return out;
}
function fitMap(){
  if(!gmapReady)return;
  if(curDay>=S.days.length)curDay=Math.max(0,S.days.length-1);
  const day=S.days[curDay]||{stops:[]};
  /* 선택한 날에 장소가 있으면 그 날 기준, 없으면 전체 일정 기준으로 이동 */
  let pts=day.stops.filter(s=>s.lat!=null);
  if(!pts.length)pts=allStops();
  if(!pts.length){
    const ri=regionInfo();
    map.setCenter({lat:ri[2],lng:ri[3]});map.setZoom(ri[4]);
    return;
  }
  fitPoints(map,pts,14);
}
/* ---------- 쇼핑 태그 ---------- */
const SHOP_TAGS=[
  ['👕 옷','#3182F6','👕'],
  ['🎰 쿠지','#F04452','🎰'],
  ['🧸 피규어','#7048E8','🧸'],
  ['💄 화장품','#F35CA6','💄'],
  ['🍫 식품','#FF9F0A','🍫'],
  ['📚 굿즈','#00C473','📚'],
  ['🏬 잡화','#0BB8CC','🏬']
];
const FOOD_DEFAULTS=[
  ['🍣 일식','#F04452','🍣'],['🍝 양식','#FF9F0A','🍝'],['🍜 중식','#E8590C','🍜'],
  ['🇰🇷 한식','#00C473','🇰🇷'],['☕ 카페','#8B5E3C','☕'],['🍰 디저트','#F35CA6','🍰'],
  ['🍺 술집','#7048E8','🍺'],['🍽️ 기타','#4E5968','🍽️']
];
const TAG_COLORS=['#3182F6','#F04452','#00C473','#FF9F0A','#7048E8','#0BB8CC','#F35CA6','#8B5E3C','#E8590C','#4E5968'];

/* 태그 정의(이름·이모지·색)를 편집할 수 있게 저장해요 */
function tagDefs(kind){
  if(!S.tagDefs)S.tagDefs={};
  if(!S.tagDefs[kind]){
    const base=(kind==='shop'?SHOP_TAGS:FOOD_DEFAULTS).map(t=>({label:t[0],color:t[1],emo:t[2]}));
    const custom=((S.cats&&S.cats[kind])||[]).map((c,i)=>({label:'🏷️ '+c,color:TAG_COLORS[i%TAG_COLORS.length],emo:'🏷️'}));
    S.tagDefs[kind]=base.concat(custom);
  }
  return S.tagDefs[kind];
}
function defOf(kind,label){ return tagDefs(kind).find(t=>t.label===label); }
function shopTags(){ return tagDefs('shop').map(t=>t.label); }
function addTag(kind,name){
  const defs=tagDefs(kind);
  const label='🏷️ '+name;
  defs.push({label,color:TAG_COLORS[defs.length%TAG_COLORS.length],emo:'🏷️'});
  return label;
}
/* 색은 #RRGGBB 만 허용해요. emo 는 textContent 용 원본, emoHtml 은 HTML 용 이스케이프본 */
function styleOf(kind,label,fb){
  const d=defOf(kind,label);
  const emo=d?String(d.emo||''):emojiOf(label,fb);
  return {color:d?safeColor(d.color):'#8B95A1',emo,emoHtml:esc(emo)};
}
function tagStyle(tag){ return styleOf('shop',tag,'🛍️'); }
let curShopTag='전체';
let showFoodOnShop=false;   /* 쇼핑 지도에 맛집도 함께 표시할지 */

/* ---------- 쇼핑 장소 지도 ---------- */
let shopMap=null, shopObjs=[], shopInfo=null;
function drawShopMap(){
  const box=document.getElementById('shopMap');
  if(!box)return;
  if(!gmapReady){
    box.innerHTML='<div class="map-off"><span class="emo">🗺️</span><b style="color:var(--g600)">지도를 준비하는 중이에요</b></div>';
    return;
  }
  const listed=(curShopTag==='전체'?S.shopPlaces:S.shopPlaces.filter(p=>p.tag===curShopTag)).filter(matchShop);
  const pts=listed.filter(p=>p.lat!=null);
  if(!shopMap){
    box.innerHTML='';
    const ri=regionInfo();
    shopMap=new GM.Map(box,{center:{lat:ri[2],lng:ri[3]},zoom:ri[4],mapId:MAP_ID,
      disableDefaultUI:true,zoomControl:true,gestureHandling:'greedy'});
    shopInfo=new GM.InfoWindow();
  }
  shopObjs.forEach(m=>{m.map=null;});shopObjs=[];
  if(!pts.length){
    const ri=regionInfo();
    shopMap.setCenter({lat:ri[2],lng:ri[3]});shopMap.setZoom(ri[4]);
    return;
  }
  pts.forEach((p)=>{
    const st=tagStyle(p.tag);
    const el=document.createElement('div');
    el.className='tagpin';
    el.style.background=st.color;
    el.textContent=st.emo;
    const m=new GM.AdvancedMarkerElement({position:{lat:+p.lat,lng:+p.lng},map:shopMap,content:el,title:p.name});
    m.__key=p.id||p.name;
    m.__openInfo=()=>{
      shopInfo.setContent(infoHtml(p, p.tag, st.color, p.memo));
      shopInfo.open({map:shopMap,anchor:m});
    };
    m.addListener('click',m.__openInfo);
    shopObjs.push(m);
  });
  /* 맛집도 함께 보기: 살짝 작고 테두리가 다른 마커로 구분해요 */
  if(showFoodOnShop){
    S.food.filter(f=>f.lat!=null).forEach(f=>{
      const fs=foodStyle(f.cat);
      const el=document.createElement('div');
      el.className='tagpin foodpin';
      el.style.background=fs.color;
      el.textContent=fs.emo;
      if(f.done)el.style.opacity='.5';
      const m=new GM.AdvancedMarkerElement({position:{lat:+f.lat,lng:+f.lng},map:shopMap,content:el,title:f.name,zIndex:1});
      m.__openInfo=()=>{
        shopInfo.setContent(infoHtml(f,f.cat,fs.color,f.memo));
        shopInfo.open({map:shopMap,anchor:m});
      };
      m.addListener('click',m.__openInfo);
      shopObjs.push(m);
    });
  }
  fitPoints(shopMap,pts.length?pts:S.food.filter(f=>f.lat!=null),14);
}

/* ---------- 맛집 지도 ---------- */
function emojiOf(label,fallback){
  const first=(label||'').trim().split(' ')[0];
  return first&&!/^[A-Za-z0-9가-힣]/.test(first)?first:fallback;
}
function foodStyle(cat){ return styleOf('food',cat,'🍽️'); }
let foodMap=null, foodObjs=[], foodInfo=null;
function drawFoodMap(){
  const box=document.getElementById('foodMap');
  if(!box)return;
  if(!gmapReady){
    box.innerHTML='<div class="map-off"><span class="emo">🗺️</span><b style="color:var(--g600)">지도를 준비하는 중이에요</b></div>';
    return;
  }
  const listed=(curFoodCat==='전체'?S.food:S.food.filter(f=>f.cat===curFoodCat)).filter(matchFood);
  const pts=listed.filter(f=>f.lat!=null);
  if(!foodMap){
    box.innerHTML='';
    const ri=regionInfo();
    foodMap=new GM.Map(box,{center:{lat:ri[2],lng:ri[3]},zoom:ri[4],mapId:MAP_ID,
      disableDefaultUI:true,zoomControl:true,gestureHandling:'greedy'});
    foodInfo=new GM.InfoWindow();
  }
  foodObjs.forEach(m=>{m.map=null;});foodObjs=[];
  if(!pts.length){
    const ri=regionInfo();
    foodMap.setCenter({lat:ri[2],lng:ri[3]});foodMap.setZoom(ri[4]);
    return;
  }
  pts.forEach(f=>{
    const st=foodStyle(f.cat);
    const el=document.createElement('div');
    el.className='tagpin';el.style.background=st.color;el.textContent=st.emo;
    if(f.done)el.style.opacity='.5';
    const m=new GM.AdvancedMarkerElement({position:{lat:+f.lat,lng:+f.lng},map:foodMap,content:el,title:f.name});
    m.__key=f.id;
    m.__openInfo=()=>{
      foodInfo.setContent(infoHtml(f, f.cat, st.color, f.memo));
      foodInfo.open({map:foodMap,anchor:m});
    };
    m.addListener('click',m.__openInfo);
    foodObjs.push(m);
  });
  fitPoints(foodMap,pts,14);
}

/* Places 자동완성: 구글 위젯 대신 AutocompleteSuggestion API로 직접 검색·렌더
   (위젯 드롭다운이 바텀시트에 가려지는 문제를 피하고, 오류도 화면에 표시해요) */
async function mountAC(boxId,cb){
  const box=document.getElementById(boxId);
  if(!box)return;
  box.innerHTML=
    '<div class="field" style="margin-bottom:0">'+
      '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" style="color:#8B95A1;flex-shrink:0"><circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="2"/><path d="m16.5 16.5 4 4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'+
      '<input id="'+boxId+'-q" placeholder="장소 이름으로 검색" autocomplete="off" autocapitalize="off">'+
      '<button id="'+boxId+'-x" style="color:#B0B8C1;font-size:18px;flex-shrink:0;display:none">✕</button>'+
    '</div>'+
    '<div id="'+boxId+'-r"></div>';
  const inp=document.getElementById(boxId+'-q');
  const res=document.getElementById(boxId+'-r');
  const clr=document.getElementById(boxId+'-x');
  let timer=null, token=null;

  const render=(list)=>{
    res.innerHTML='';
    if(!list.length){res.innerHTML='<div class="searching">결과가 없어요. 지점명을 빼거나 영문으로도 검색해 보세요</div>';return;}
    list.forEach(pred=>{
      const main=pred.mainText?pred.mainText.toString():pred.text.toString();
      const sub=pred.secondaryText?pred.secondaryText.toString():'';
      const b=document.createElement('button');b.className='sr';
      b.innerHTML='<span class="pin">'+ICON_MAP+'</span><span style="min-width:0"><b>'+esc(main)+'</b>'+(sub?'<small>'+esc(sub)+'</small>':'')+'</span>';
      b.onclick=async()=>{
        res.innerHTML='<div class="searching">불러오는 중…</div>';
        try{
          const place=pred.toPlace();
          await place.fetchFields({fields:['displayName','formattedAddress','location','id']});
          const loc=place.location;
          cb({name:place.displayName||main,
              addr:place.formattedAddress||sub,
              lat:typeof loc.lat==='function'?loc.lat():loc.lat,
              lng:typeof loc.lng==='function'?loc.lng():loc.lng,
              pid:place.id||'',
              gmap:place.id?('https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(place.displayName||main)+'&query_place_id='+place.id):''});
          res.innerHTML='';inp.value='';clr.style.display='none';token=null;
        }catch(e){ res.innerHTML='<div class="searching">장소 정보를 가져오지 못했어요: '+esc(e.message||'')+'</div>'; }
      };
      res.appendChild(b);
    });
  };

  const run=async()=>{
    const q=inp.value.trim();
    clr.style.display=q?'':'none';
    if(q.length<2){res.innerHTML='';return;}
    res.innerHTML='<div class="searching">검색 중…</div>';
    try{
      const places=await google.maps.importLibrary('places');
      const {AutocompleteSuggestion,AutocompleteSessionToken}=places;
      if(!AutocompleteSuggestion){
        res.innerHTML='<div class="searching" style="color:#F04452">Places API (New)를 활성화해 주세요</div>';return;
      }
      if(!token)token=new AutocompleteSessionToken();
      const ri=regionInfo();
      const req={input:q, sessionToken:token, language:'ko', region:ri[0],
        includedRegionCodes:[ri[0].toUpperCase()]};
      /* 이미 찍은 핀이 있으면 그 근처를 우선해서 찾아요.
         (구글 제한: 반경은 최대 50,000m — 핀이 없으면 국가 코드만으로 걸러요) */
      const anchor=allStops()[0]||S.shopPlaces.find(p=>p.lat!=null)||S.food.find(f=>f.lat!=null);
      if(anchor){
        req.locationBias={center:{lat:+anchor.lat,lng:+anchor.lng},radius:50000};
      }
      const {suggestions}=await AutocompleteSuggestion.fetchAutocompleteSuggestions(req);
      render((suggestions||[]).map(s=>s.placePrediction).filter(Boolean));
    }catch(e){
      res.innerHTML='<div class="searching" style="color:#F04452">검색 실패: '+esc(e.message||'알 수 없는 오류')+'<br><span style="color:#B0B8C1">Places API (New) 활성화와 키 제한을 확인해 주세요</span></div>';
    }
  };

  inp.oninput=()=>{clearTimeout(timer);timer=setTimeout(run,350);};
  inp.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();clearTimeout(timer);run();}};
  clr.onclick=()=>{inp.value='';res.innerHTML='';clr.style.display='none';inp.focus();};

  if(!gmapReady){
    res.innerHTML='<div class="searching">지도를 준비하는 중이에요…</div>';
    acQueue.push(()=>{res.innerHTML='';});
  }
}

/* ---------- 지역 ---------- */
const REGIONS=[
  ['jp','🇯🇵 일본',36.2,138.2,5],
  ['kr','🇰🇷 한국',36.5,127.8,6],
  ['tw','🇹🇼 대만',23.7,121.0,7],
  ['vn','🇻🇳 베트남',16.0,107.5,5],
  ['th','🇹🇭 태국',13.7,100.5,6],
  ['sg','🇸🇬 싱가포르',1.35,103.8,10],
  ['us','🇺🇸 미국',39.8,-98.6,4],
  ['fr','🇪🇺 유럽',48.8,9.0,4]
];
function regionInfo(){ return REGIONS.find(r=>r[0]===S.region)||REGIONS[0]; }

/* ---------- 날짜 ---------- */
const WD=['일','월','화','수','목','금','토'];
function dayDate(i){
  if(!S.startDate)return null;
  const d=new Date(S.startDate+'T00:00:00');
  if(isNaN(d))return null;
  d.setDate(d.getDate()+i);return d;
}
function dayDateLabel(i,long){
  const d=dayDate(i);if(!d)return '';
  return (d.getMonth()+1)+'/'+d.getDate()+(long?' ':'')+' ('+WD[d.getDay()]+')';
}
function tripRangeLabel(){
  if(!S.startDate)return '여행 날짜';
  const a=dayDate(0), b=dayDate(S.days.length-1);
  return (a.getMonth()+1)+'/'+a.getDate()+' – '+(b.getMonth()+1)+'/'+b.getDate()+' · '+S.days.length+'일';
}
function iso(d){return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}

$('#dateBtn').onclick=()=>{
  const endD=S.startDate?iso(dayDate(S.days.length-1)):'';
  openSheet('여행 설정',
    '<div style="font-size:12.5px;font-weight:700;color:var(--g400);padding:2px 4px 8px">여행 지역</div>'+
    '<div class="catpick" id="d-region">'+REGIONS.map(r=>'<button data-r="'+r[0]+'"'+(r[0]===S.region?' class="on"':'')+'>'+r[1]+'</button>').join('')+'</div>'+
    '<div style="font-size:12px;color:#B0B8C1;padding:0 4px 16px">장소 검색이 이 지역을 우선해서 찾아줘요</div>'+
    '<div class="field"><span class="lab">출발</span><input type="date" id="d-start" value="'+(S.startDate||'')+'"></div>'+
    '<div class="field"><span class="lab">도착</span><input type="date" id="d-end" value="'+endD+'"></div>'+
    '<div id="d-info" style="font-size:12.5px;font-weight:600;color:#8B95A1;padding:0 4px 14px"></div>'+
    '<button class="btn btn-blue" id="d-save">저장하기</button>'+
    (S.startDate?'<button class="btn btn-grey" id="d-clear" style="margin-top:8px">날짜 없이 쓰기</button>':''));
  const rbox=$('#d-region');
  rbox.querySelectorAll('button').forEach(btn=>btn.onclick=()=>{
    rbox.querySelectorAll('button').forEach(x=>x.classList.remove('on'));
    btn.classList.add('on'); S.region=btn.dataset.r; save();
    if(gmapReady&&!S.days.some(d=>d.stops.some(s=>s.lat!=null))){
      const ri=regionInfo(); map.setCenter({lat:ri[2],lng:ri[3]}); map.setZoom(ri[4]);
    }
  });
  const a=$('#d-start'), b=$('#d-end'), info=$('#d-info');
  const calc=()=>{
    if(!a.value||!b.value){info.textContent='출발일과 도착일을 골라주세요';return 0;}
    const n=Math.round((new Date(b.value)-new Date(a.value))/86400000)+1;
    if(n<1){info.textContent='도착일이 출발일보다 빨라요';info.style.color='#F04452';return 0;}
    info.style.color='#8B95A1';
    const diff=n-S.days.length;
    info.textContent=n+'일 일정'+(diff>0?' · '+diff+'일이 추가돼요':diff<0?' · 마지막 '+(-diff)+'일의 장소는 마지막 날로 옮겨져요':'');
    return n;
  };
  a.onchange=b.onchange=calc; calc();
  $('#d-save').onclick=()=>{
    const n=calc();
    if(!n){ save(); closeSheet(); toast('여행 지역을 저장했어요'); return; }
    S.startDate=a.value;
    while(S.days.length<n) S.days.push({stops:[]});
    if(S.days.length>n){
      const cut=S.days.splice(n);
      const moved=cut.reduce((acc,d)=>acc.concat(d.stops),[]);
      if(moved.length) S.days[n-1].stops=S.days[n-1].stops.concat(moved);
    }
    if(curDay>=S.days.length)curDay=S.days.length-1;
    save();closeSheet();renderPlan();fitMap();toast('여행 날짜를 저장했어요');
  };
  if($('#d-clear'))$('#d-clear').onclick=()=>{S.startDate='';save();closeSheet();renderPlan();};
};

function renderDays(){
  $('#dateBtn').textContent=tripRangeLabel();
  const wrap=$('#dayChips');wrap.innerHTML='';
  S.days.forEach((d,i)=>{
    const b=document.createElement('button');
    b.className='dchip'+(i===curDay?' on':'');
    const dl=dayDateLabel(i);
    b.innerHTML='Day '+(i+1)+(dl?'<span class="dd">'+dl+'</span>':'');
    if(i===curDay)b.style.background=DAY_COLORS[i%DAY_COLORS.length];
    b.onclick=()=>{curDay=i;renderPlan();fitMap();};
    wrap.appendChild(b);
  });
  const plus=document.createElement('button');
  plus.className='dchip plus';plus.textContent='+ 날짜';
  plus.onclick=()=>{S.days.push({stops:[]});curDay=S.days.length-1;save();renderPlan();};
  wrap.appendChild(plus);
}
/* 다른 날로 옮기기 */
function moveStop(fromDay,idx,toDay){
  if(toDay===fromDay)return;
  const s=S.days[fromDay].stops.splice(idx,1)[0];
  S.days[toDay].stops.push(s);
  save();renderPlan();
  toast('Day '+(toDay+1)+'로 옮겼어요');
}
function moveSheet(idx){
  const s=S.days[curDay].stops[idx];
  openSheet('다른 날로 옮기기',
    '<div style="font-size:13.5px;color:#6B7684;padding:0 4px 14px"><b style="color:#191F28">'+esc(s.name)+'</b> 을(를) 옮길 날짜를 골라주세요</div>'+
    '<div class="moveday" id="mv"></div>');
  const box=$('#mv');
  S.days.forEach((d,i)=>{
    const b=document.createElement('button');
    const dl=dayDateLabel(i);
    b.innerHTML='Day '+(i+1)+(dl?'<span class="dd">'+dl+'</span>':'');
    if(i===curDay)b.classList.add('on');
    b.onclick=()=>{moveStop(curDay,idx,i);closeSheet();};
    box.appendChild(b);
  });
}
function updateDayDirBtn(){
  const btn=$('#dayDir');if(!btn)return;
  const n=((S.days[curDay]||{stops:[]}).stops.filter(x=>x.lat!=null)).length;
  btn.classList.toggle('dim',n<2);
}
function renderStops(){
  const d=S.days[curDay];
  const dl=dayDateLabel(curDay);
  $('#dayTitle').innerHTML='Day '+(curDay+1)+(dl?' <span class="dsub">'+dl+'</span>':'');
  const c=DAY_COLORS[curDay%DAY_COLORS.length];
  const w=$('#stopList');w.innerHTML='';
  if(!d.stops.length){w.innerHTML='<div class="empty"><span class="emo">🗺️</span>아직 장소가 없어요<br>아래에서 첫 장소를 추가해 보세요</div>';return;}
  d.stops.forEach((s,i)=>{
    const el=document.createElement('div');el.className='stop';el.dataset.sort=i;
    el.innerHTML=`
      <div class="stop-rail"><div class="stop-dot" style="background:${c}">${i+1}</div><div class="stop-line"></div></div>
      <div class="stop-body">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
          <div style="min-width:0">
            ${s.time?`<div class="stop-time">${esc(s.time)}</div>`:''}
            <div class="stop-name">${esc(s.name)}</div>
            ${s.addr?`<div class="stop-addr">${esc(s.addr)}</div>`:''}
            ${s.memo?`<div class="memoline">${esc(s.memo)}</div>`:''}
          </div>
          <div class="stop-acts">
            ${i>0&&s.lat!=null&&d.stops[i-1].lat!=null?`<button class="mini dirmini" data-a="dir" title="이전 장소에서 길찾기">🧭</button>`:''}
            <button class="draghandle" data-drag title="끌어서 순서 변경" aria-label="끌어서 순서 변경">${ICON_DRAG}</button>
            <button class="mini" data-a="mv" aria-label="다른 날로 옮기기"><svg width="15" height="15" viewBox="0 0 24 24" fill="none"><path d="M14 4h5v5M19 4l-7 7M10 20H5v-5M5 20l7-7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
            <button class="mini" data-a="ed" aria-label="수정"><svg width="15" height="15" viewBox="0 0 24 24" fill="none"><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg></button>
            <button class="mini" data-a="del" aria-label="삭제">${ICON_TRASH}</button>
          </div>
        </div>
      </div>`;

    el.querySelector('.stop-body').onclick=(ev)=>{
      if(ev.target.closest('.stop-acts'))return;
      if(s.lat==null){toast('위치 정보가 없어요. 수정에서 검색해 등록해 보세요');return;}
      focusPin(map,infoWin,gmapObjs,m=>m.__key===curDay+':'+i,'map');
    };
    el.querySelector('.stop-dot').onclick=()=>{
      if(s.lat!=null)focusPin(map,infoWin,gmapObjs,m=>m.__key===curDay+':'+i,'map');
    };

    const db=el.querySelector('[data-a=dir]');
    if(db)db.onclick=(ev)=>{
      ev.stopPropagation();
      openDirections(d.stops[i-1].name+' → '+s.name, d.stops[i-1], s);
    };
    el.querySelector('[data-a=mv]').onclick=()=>moveSheet(i);
    el.querySelector('[data-a=del]').onclick=()=>{d.stops.splice(i,1);save();renderPlan();};
    el.querySelector('[data-a=ed]').onclick=()=>editStop(i);
    w.appendChild(el);
  });
}
function renderPlan(){
  renderDays();renderStops();updateDayDirBtn();drawMap();
  makeSortable($('#stopList'),order=>{
    S.days[curDay].stops=applyOrder(S.days[curDay].stops,order);
    save();renderPlan();fitMap();
  });
}

$('#dayDir').onclick=()=>{
  const pts=(S.days[curDay]||{stops:[]}).stops.filter(x=>x.lat!=null);
  if(pts.length<2){toast('위치가 있는 장소가 2곳 이상이어야 해요');return;}
  const from=pts[0], to=pts[pts.length-1], vias=pts.slice(1,-1);
  const dl=dayDateLabel(curDay);
  openDirections('Day '+(curDay+1)+(dl?' · '+dl:'')+' 동선 · '+pts.length+'곳',
    from,to,vias, vias.length>9?'경유지는 9곳까지만 전달돼요':'');
};

$('#dayDel').onclick=()=>{
  const n=S.days[curDay].stops.length;
  const only=S.days.length<=1;
  confirmSheet('Day '+(curDay+1)+' 삭제',
    only?'이 날의 장소 '+n+'곳을 모두 지울까요?':'Day '+(curDay+1)+'과 장소 '+n+'곳을 지울까요? 뒤의 날짜는 하루씩 당겨져요.',
    '삭제하기',()=>{
      if(only){S.days[0].stops=[];}
      else{S.days.splice(curDay,1);curDay=Math.max(0,curDay-1);}
      save();renderPlan();fitMap();
    });
};

/* 장소 검색 시트 */
$('#addStopBtn').onclick=()=>stopForm(null);
function stopForm(place, editIdx=null){
  const s=editIdx!=null?S.days[curDay].stops[editIdx]:(place||{name:'',addr:'',lat:null,lng:null});
  openSheet(editIdx!=null?'장소 수정':'일정에 추가',`
    <div class="acbox" id="ac-stop"></div>
    <div class="field"><span class="lab">장소</span><input id="f-name" value="${esc(s.name)}" placeholder="장소 이름">
      <button id="f-search" style="display:flex;align-items:center;gap:4px;color:#00A661;font-weight:700;font-size:13px;flex-shrink:0;background:#E7F8F0;padding:7px 11px;border-radius:999px">${ICON_MAP}구글맵</button></div>
    ${GMAP_GUIDE}
    <div class="field"><span class="lab">링크</span><input id="f-gmap" value="${esc(s.gmap||'')}" placeholder="구글맵 링크 붙여넣기" inputmode="url"></div>
    <div id="f-pinstate" style="font-size:12.5px;font-weight:600;padding:0 4px 10px;margin-top:-4px;${s.lat!=null?'color:#00A661':'color:#B0B8C1'}">${s.lat!=null?'✓ 핀 위치가 지정돼 있어요':'링크를 붙여넣으면 지도에 핀이 찍혀요'}</div>
    <div style="font-size:12.5px;font-weight:700;color:var(--g400);padding:2px 4px 8px">날짜</div>
    <div class="moveday" id="f-days"></div>
    <div class="field"><span class="lab">시간</span><input id="f-time" value="${esc(s.time||'')}" placeholder="예: 10:30 또는 점심쯤"></div>
    <div class="field"><span class="lab">메모</span><textarea id="f-memo" rows="2" placeholder="예: 예약 필수, 3번 출구">${esc(s.memo||'')}</textarea></div>
    <button class="btn btn-blue" id="f-save">Day ${curDay+1}에 ${editIdx!=null?'저장':'추가'}</button>
  `);
  let lat=s.lat!=null?s.lat:null, lng=s.lng!=null?s.lng:null, pid=s.pid||'', addr=s.addr||'';
  let targetDay=curDay;
  const dbox=$('#f-days');
  const drawDays=()=>{
    dbox.innerHTML='';
    S.days.forEach((d,i)=>{
      const b=document.createElement('button');
      const dl=dayDateLabel(i);
      b.innerHTML='Day '+(i+1)+(dl?'<span class="dd">'+dl+'</span>':'');
      if(i===targetDay)b.classList.add('on');
      b.onclick=()=>{targetDay=i;drawDays();$('#f-save').textContent=(editIdx!=null?'Day '+(i+1)+'에 저장':'Day '+(i+1)+'에 추가');};
      dbox.appendChild(b);
    });
  };
  drawDays();
  $('#f-search').onclick=()=>openGmapSearch($('#f-name').value.trim());
  mountAC('ac-stop',p=>{
    lat=p.lat;lng=p.lng;pid=p.pid||'';addr=p.addr||'';
    $('#f-name').value=p.name;
    if(p.gmap)$('#f-gmap').value=p.gmap;
    const st=$('#f-pinstate');
    st.textContent='✓ '+(p.addr||'위치를 찾았어요')+' — 지도에 핀이 찍힐 거예요';
    st.style.color='#00A661';
  });
  const gm=$('#f-gmap');
  const onLink=()=>{
    const u=gm.value.trim();
    const c=parseGmap(u);
    const st=$('#f-pinstate');
    if(c){lat=c.lat;lng=c.lng;pid='';addr='';st.textContent='✓ 위치를 인식했어요! 지도에 핀이 찍힐 거예요';st.style.color='#00A661';}
    else if(u){lat=null;lng=null;pid='';addr='';
      if(/goo\.gl|maps\.app/.test(u)) st.textContent='짧은 공유 링크는 위치를 못 읽어요. 주소창의 전체 링크를 붙여넣어 주세요';
      else st.textContent='이 링크에선 위치를 못 찾았어요. 저장은 되지만 핀은 안 찍혀요';
      st.style.color='#F04452';}
    if(!$('#f-name').value.trim()){const n=nameFromGmap(u);if(n)$('#f-name').value=n;}
  };
  gm.oninput=onLink; gm.onpaste=()=>setTimeout(onLink,50);
  $('#f-save').onclick=()=>{
    const name=$('#f-name').value.trim();if(!name){toast('장소 이름을 입력해 주세요');return;}
    const obj={...s,name,lat,lng,pid,addr,gmap:normLink(gm.value),time:$('#f-time').value.trim(),memo:$('#f-memo').value.trim()};
    if(editIdx!=null){
      if(targetDay===curDay){ S.days[curDay].stops[editIdx]=obj; }
      else { S.days[curDay].stops.splice(editIdx,1); S.days[targetDay].stops.push(obj); }
    }else{ S.days[targetDay].stops.push(obj); }
    save();closeSheet();renderPlan();fitMap();
    toast(`Day ${targetDay+1}에 ${editIdx!=null?'저장했어요':'추가했어요'}`);
  };
}
function editStop(i){stopForm(null,i);}
/* 구글맵 링크에서 좌표/이름 추출 */
function parseGmap(u){
  if(!u) return null;
  let m=u.match(/!3d(-?\d+\.?\d*)!4d(-?\d+\.?\d*)/);   // 장소 정확 좌표
  if(m) return {lat:+m[1],lng:+m[2]};
  m=u.match(/@(-?\d+\.?\d*),(-?\d+\.?\d*)/);            // 지도 중심 좌표
  if(m) return {lat:+m[1],lng:+m[2]};
  m=u.match(/[?&](?:q|query|ll|center)=(-?\d+\.?\d*)(?:,|%2C)(-?\d+\.?\d*)/);
  if(m) return {lat:+m[1],lng:+m[2]};
  return null;
}
function nameFromGmap(u){
  const m=(u||'').match(/\/place\/([^/@?]+)/);
  if(!m) return '';
  try{return decodeURIComponent(m[1]).replace(/\+/g,' ');}catch(e){return '';}
}
function openGmapSearch(q){
  window.open('https://www.google.com/maps/search/'+encodeURIComponent(q||''),'_blank');
}
const GMAP_GUIDE='<div style="font-size:12px;color:#8B95A1;line-height:1.6;background:var(--g25);border-radius:12px;padding:12px 14px;margin-bottom:10px">💡 위 검색창에서 장소를 고르면 이름·위치·링크가 자동으로 채워져요.<br><span style="color:#B0B8C1">검색이 안 되면 구글맵 전체 링크를 아래 칸에 붙여넣어도 돼요</span></div>';

$('#tripTitle').oninput=e=>{S.title=e.target.value;save();};
/* ================= 맛집 ================= */
function foodCats(){ return tagDefs('food').map(t=>t.label); }
let curFoodCat='전체';
function renderFood(){
  setTimeout(relayout,0);
  /* 카테고리 필터 탭 (실제 등록된 것 + 전체) */
  const used=[...new Set(S.food.map(f=>f.cat).filter(Boolean))];
  const tabs=['전체',...used];
  const tw=$('#foodTabs');tw.innerHTML='';
  if(used.length){
    tabs.forEach(c=>{
      const b=document.createElement('button');
      b.className='dchip'+(c===curFoodCat?' on':'');b.textContent=c;
      b.onclick=()=>{curFoodCat=c;renderFood();drawFoodMap();};
      tw.appendChild(b);
    });
  }
  {
    const mg=document.createElement('button');
    mg.className='dchip';mg.textContent='⚙️';mg.style.color='var(--g400)';mg.title='종류 관리';
    mg.onclick=()=>tagManager('food');
    tw.appendChild(mg);
  }
  const list=(curFoodCat==='전체'?S.food:S.food.filter(f=>f.cat===curFoodCat)).filter(matchFood);
  const w=$('#foodList');w.innerHTML='';
  if(!S.food.length){w.innerHTML='<div class="card"><div class="empty"><span class="emo">🍜</span>저장한 맛집이 없어요<br>블로그·릴스에서 본 곳들을 모아보세요</div></div>';return;}
  if(!list.length){w.innerHTML='<div class="card"><div class="empty">'+(foodQuery?'검색 결과가 없어요':'이 카테고리에는 아직 없어요')+'</div></div>';return;}
  list.forEach((f)=>{
    const i=S.food.indexOf(f);
    const el=document.createElement('div');el.className='card'+(f.done?' done':'');el.dataset.sort=i;
    el.innerHTML=`
      <div style="display:flex;align-items:flex-start;gap:12px">
        <button class="check ${f.done?'on':''}" data-a="chk" aria-label="완료 표시">${ICON_CHK}</button>
        <div style="flex:1;min-width:0">
          ${f.cat?`<div style="font-size:11.5px;font-weight:700;color:#3182F6;margin-bottom:3px">${esc(f.cat)}</div>`:''}
          <div class="it-name" style="font-size:16px;font-weight:700">${esc(f.name)}</div>
          ${f.memo?`<div class="memoline">${esc(f.memo)}</div>`:''}
          ${linkChip(f.link)}
          ${attachHtml(f,true)}
        </div>
        <div style="display:flex;flex-direction:column;align-items:center;gap:3px;flex-shrink:0">
          ${f.lat!=null?`<button class="mini planbtn" data-a="plan" title="일정에 추가"><svg width="15" height="15" viewBox="0 0 24 24" fill="none"><path d="M12 21s7-5.1 7-11a7 7 0 1 0-14 0c0 5.9 7 11 7 11Z" stroke="currentColor" stroke-width="2"/><path d="M12 7v6M9 10h6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>`:''}
          <button class="draghandle" data-drag title="끌어서 순서 변경" aria-label="끌어서 순서 변경">${ICON_DRAG}</button>
          ${gmapBtn(f)}
          <button class="mini" data-a="ed" aria-label="수정">${ICON_EDIT}</button>
          <button class="mini" data-a="del" aria-label="삭제">${ICON_TRASH}</button>
        </div>
      </div>`;
    el.onclick=(ev)=>{
      if(ev.target.closest('button')||ev.target.closest('a'))return;
      if(f.lat==null){toast('위치 정보가 없어요. 검색해서 다시 등록하면 지도에 표시돼요');return;}
      focusPin(foodMap,foodInfo,foodObjs,m=>m.__key===f.id,'foodMap');
    };
    el.querySelector('[data-a=chk]').onclick=()=>{f.done=!f.done;save();renderFood();drawFoodMap();};
    bindAttach(el,f);
    const pb=el.querySelector('[data-a=plan]');
    if(pb)pb.onclick=(ev)=>{ev.stopPropagation();addToPlanSheet(f);};
    el.querySelector('[data-a=ed]').onclick=()=>foodForm(null,i);
    el.querySelector('[data-a=del]').onclick=()=>{S.food.splice(i,1);save();renderFood();drawFoodMap();};
    w.appendChild(el);
  });
  makeSortable(w,order=>{
    if(foodQuery||curFoodCat!=='전체'){toast('필터를 해제하면 순서를 바꿀 수 있어요');renderFood();return;}
    S.food=applyOrder(S.food,order);save();renderFood();drawFoodMap();
  });
}

/* 맛집 추가: 장소 검색 → 등록 (구글맵 링크 자동 생성) */
$('#addFoodBtn').onclick=()=>foodForm({},null);
function foodForm(pre,idx){
  const edit=idx!=null;
  const o=edit?S.food[idx]:(pre||{});
  openSheet(edit?'맛집 수정':'맛집 등록',
    '<div class="acbox" id="ac-food"></div>'+
    '<div class="field"><span class="lab">가게</span><input id="f-name" value="'+esc(o.name||'')+'" placeholder="가게 이름"></div>'+
    '<div style="font-size:12.5px;font-weight:700;color:var(--g400);padding:2px 4px 8px">종류</div>'+
    '<div class="catpick" id="f-fcats" data-kind="food"></div>'+
    '<div id="f-pinstate" style="font-size:12.5px;font-weight:600;padding:0 4px 10px;color:'+(o.lat!=null?'#00A661':'#B0B8C1')+'">'+
      (o.lat!=null?'✓ 지도에 표시돼요':'위에서 검색해 고르면 지도에 표시돼요')+'</div>'+
    '<div class="field"><span class="lab">지도용</span><input id="f-gmap" value="'+esc(o.gmap||'')+'" placeholder="검색하면 자동으로 채워져요" inputmode="url"></div>'+
    '<div class="field"><span class="lab">구글맵</span><input id="f-gshort" value="'+esc(o.gshort||'')+'" placeholder="https://maps.app.goo.gl/… (공유 링크)" inputmode="url"></div>'+
    '<div style="font-size:12px;color:#B0B8C1;padding:0 4px 12px;line-height:1.6">구글맵 앱에서 <b style="color:#8B95A1">공유 → 링크 복사</b>한 주소를 넣으면, 카드의 지도 버튼이 구글맵으로 바로 연결돼요</div>'+
    '<div class="field"><span class="lab">링크</span><input id="f-link" value="'+esc(o.link||'')+'" placeholder="블로그·릴스 링크 (선택)" inputmode="url"></div>'+
    '<div class="field"><span class="lab">메모</span><textarea id="f-memo" rows="2" placeholder="예: 우니 크림 파스타가 유명, 웨이팅 있음">'+esc(o.memo||'')+'</textarea></div>'+
    '<div id="f-files"></div>'+
    '<button class="btn btn-blue" id="f-save">'+(edit?'저장하기':'맛집 리스트에 추가')+'</button>');
  const files=filesOf(o).slice();
  let fcat=o.cat||(curFoodCat!=='전체'?curFoodCat:foodCats()[0]);
  let flat=o.lat!=null?o.lat:null, flng=o.lng!=null?o.lng:null, faddr=o.addr||'', fpid=o.pid||'';
  buildCatPick($('#f-fcats'), foodCats, fcat, c=>fcat=c, v=>{fcat=addTag('food',v);}, 'food');
  mountAC('ac-food',p=>{
    flat=p.lat;flng=p.lng;faddr=p.addr||'';fpid=p.pid||'';
    $('#f-name').value=p.name;
    if(p.gmap)$('#f-gmap').value=p.gmap;
    const st=$('#f-pinstate');
    st.textContent='✓ '+(p.addr||'위치를 찾았어요')+' — 지도에 표시돼요';
    st.style.color='#00A661';
  });
  attachEditor('f-files',files);
  $('#f-save').onclick=()=>{
    const name=$('#f-name').value.trim();if(!name){toast('가게 이름을 입력해 주세요');return;}
    const gmapUrl=normLink($('#f-gmap').value);
    if(flat==null){ const c=parseGmap(gmapUrl); if(c){flat=c.lat;flng=c.lng;} }
    const obj={name, cat:fcat, lat:flat, lng:flng, addr:faddr, pid:fpid,
      gmap:gmapUrl, gshort:normLink($('#f-gshort').value),
      link:normLink($('#f-link').value),
      memo:$('#f-memo').value.trim(), files:files.slice(), done:edit?!!o.done:false,
      id:o.id||newId('f')};
    if(edit)S.food[idx]=obj; else S.food.unshift(obj);
    save();closeSheet();renderFood();drawFoodMap();
    toast(edit?'수정했어요':'맛집을 추가했어요');
  };
}

/* ================= 쇼핑 ================= */
document.querySelectorAll('[data-shopseg]').forEach(b=>{
  b.onclick=()=>{
    document.querySelectorAll('[data-shopseg]').forEach(x=>x.classList.remove('on'));
    b.classList.add('on');curShopSeg=b.dataset.shopseg;
    $('#shopItemsWrap').style.display=curShopSeg==='items'?'':'none';
    $('#shopPlacesWrap').style.display=curShopSeg==='places'?'':'none';
    if(curShopSeg==='places')setTimeout(drawShopMap,50);
    setTimeout(relayout,60);
  };
});
/* 링크는 여러 개 저장 가능 (예전 단일 link 데이터도 그대로 읽어요) */
function linksOf(o){
  if(Array.isArray(o.links))return o.links.filter(Boolean);
  return o.link?[o.link]:[];
}
/* 링크 칩 하나 (http/https 가 아니면 그리지 않아요) */
function linkChip(u){
  const href=safeUrl(u);
  if(!href)return '';
  return '<a class="linkline" href="'+esc(href)+'" target="_blank" rel="noopener">'+ICON_LINK+'<span>'+esc(hostOf(href))+'</span></a>';
}
function linksHtml(o){
  const ls=linksOf(o).map(safeUrl).filter(Boolean);
  if(!ls.length)return '';
  return '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:2px">'+ls.map(linkChip).join('')+'</div>';
}
/* ---------- 길찾기 (구글맵 딥링크) ---------- */
const TRAVEL_MODES=[['transit','🚃 대중교통'],['walking','🚶 도보'],['driving','🚗 자동차'],['bicycling','🚲 자전거']];
function placeParam(o){
  /* 이름보다 좌표가 정확해요. place_id가 있으면 함께 넘겨서 정확도를 높여요 */
  if(o&&o.lat!=null)return {q:o.lat+','+o.lng, pid:placeIdOf(o)};
  return {q:(o&&o.name)||'', pid:placeIdOf(o)};
}
function dirUrl(from,to,vias,mode){
  const d=placeParam(to);
  let u='https://www.google.com/maps/dir/?api=1&destination='+encodeURIComponent(d.q);
  const o=from?placeParam(from):null;      /* 출발지를 안 주면 현재 위치에서 안내돼요 */
  if(o)u+='&origin='+encodeURIComponent(o.q);
  if(o&&o.pid)u+='&origin_place_id='+o.pid;
  if(d.pid)u+='&destination_place_id='+d.pid;
  if(vias&&vias.length){
    u+='&waypoints='+vias.slice(0,9).map(v=>encodeURIComponent(placeParam(v).q)).join('%7C');
  }
  u+='&travelmode='+(mode||'transit');
  return u;
}
/* 이동수단을 고르고 구글맵을 여는 시트 */
/* title·note 는 일반 텍스트로 받아서 여기서 한 번만 이스케이프해요 */
function openDirections(title,from,to,vias,note){
  openSheet('길찾기',
    '<div style="font-size:13.5px;color:#4E5968;line-height:1.6;padding:0 4px 14px">'+esc(title)+
      (note?'<br><span style="color:#B0B8C1;font-size:12px">'+esc(note)+'</span>':'')+'</div>'+
    '<div style="font-size:12.5px;font-weight:700;color:var(--g400);padding:0 4px 8px">이동수단</div>'+
    '<div id="dir-modes"></div>');
  const box=$('#dir-modes');
  TRAVEL_MODES.forEach(([m,label])=>{
    const b=document.createElement('button');
    b.className='btn btn-grey';b.style.marginBottom='8px';b.style.justifyContent='flex-start';
    b.innerHTML='<span style="font-size:17px;margin-right:8px">'+label.split(' ')[0]+'</span><span>'+label.split(' ')[1]+'</span>';
    b.onclick=()=>{ window.open(dirUrl(from,to,vias,m),'_blank','noopener'); closeSheet(); };
    box.appendChild(b);
  });
}

/* 구글맵으로 이동하는 링크: 공유 링크(gshort)가 있으면 우선, 없으면 지도용 링크 */
function gmapHref(o){ return mapsUrlFor(o); }
/* 지도 말풍선: 오른쪽에 구글맵으로 이동하는 버튼을 붙여요 */
/* 저장된 링크에서 place_id만 뽑아내요 */
function placeIdOf(o){
  if(!o)return '';
  if(o.pid)return /^[\w-]+$/.test(o.pid)?o.pid:'';
  const m=String(o.gmap||'').match(/place_id[:=]([\w-]+)/);
  return m?m[1]:'';
}
/* 구글맵 앱으로 바로 열리는 짧은 주소를 만들어요 */
function mapsUrlFor(o){
  const gs=safeUrl(o&&o.gshort);
  if(gs)return gs;                                    // 직접 넣은 공유 링크가 최우선
  const name=encodeURIComponent((o&&o.name)||'');
  const pid=placeIdOf(o);
  if(pid)return 'https://www.google.com/maps/search/?api=1&query='+name+'&query_place_id='+pid;
  if(o&&o.lat!=null)return 'https://maps.google.com/?q='+o.lat+','+o.lng;
  return 'https://maps.google.com/?q='+name;
}
function infoHtml(o,label,color,sub){
  const addr=o.addr?String(o.addr).replace(/^〒?\d{3}-?\d{4}\s*/,'').slice(0,42):'';
  return '<div style="font-family:inherit;display:flex;align-items:center;gap:8px;padding:1px 0;max-width:210px">'+
      '<div style="min-width:0;flex:1">'+
        (label?'<div style="font-size:10px;font-weight:700;color:'+color+';margin-bottom:1px">'+esc(label)+'</div>':'')+
        '<div style="font-size:13px;font-weight:800;color:#191F28;line-height:1.3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+esc(o.name)+'</div>'+
        (sub?'<div style="font-size:11px;color:#6B7684;margin-top:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+esc(sub)+'</div>':'')+
        (addr?'<div style="font-size:10.5px;color:#B0B8C1;margin-top:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+esc(addr)+'</div>':'')+
      '</div>'+
      '<div style="display:flex;gap:5px;flex-shrink:0">'+
        '<a href="'+esc(dirUrl(null,o,null,'transit'))+'" target="_blank" rel="noopener" title="길찾기" '+
          'style="width:28px;height:28px;border-radius:50%;background:#E7F8F0;display:flex;align-items:center;justify-content:center;text-decoration:none;font-size:13px">🧭</a>'+
        '<a href="'+esc(mapsUrlFor(o))+'" target="_blank" rel="noopener" title="구글맵에서 열기" '+
          'style="width:28px;height:28px;border-radius:50%;background:#E8F3FF;display:flex;align-items:center;justify-content:center;text-decoration:none">'+
          '<svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M14 4h6v6M20 4l-8.5 8.5M18 14v4.5A1.5 1.5 0 0 1 16.5 20h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10" stroke="#3182F6" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>'+
        '</a>'+
      '</div>'+
    '</div>';
}
function gmapBtn(o){
  const u=gmapHref(o);
  if(!u)return '';
  return '<a class="gmapbtn" href="'+esc(u)+'" target="_blank" rel="noopener" title="구글맵에서 열기">'+ICON_MAP+'</a>';
}
const ICON_EDIT='<svg width="15" height="15" viewBox="0 0 24 24" fill="none"><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';

function renderShop(){
  setTimeout(relayout,0);
  const iw=$('#shopItemList');iw.innerHTML='';
  if(!S.shopItems.length){iw.innerHTML='<div class="card"><div class="empty"><span class="emo">🛍️</span>살 것이 아직 없어요<br>릴스에서 본 그 아이템, 여기 저장해 두세요</div></div>';}
  const ilist=S.shopItems.filter(matchItem);
  if(S.shopItems.length&&!ilist.length){iw.innerHTML='<div class="card"><div class="empty">검색 결과가 없어요</div></div>';}
  ilist.forEach((f)=>{
    const i=S.shopItems.indexOf(f);
    const el=document.createElement('div');el.className='card'+(f.done?' done':'');el.dataset.sort=i;
    el.innerHTML=`
      <div style="display:flex;align-items:flex-start;gap:11px">
        <button class="check ${f.done?'on':''}" data-a="chk" aria-label="완료 표시">${ICON_CHK}</button>
        <div style="flex:1;min-width:0">
          <div style="display:flex;justify-content:space-between;gap:8px;align-items:center">
            <div style="display:flex;align-items:center;gap:6px;min-width:0;flex-wrap:wrap">
              <span class="it-name" style="font-size:15.5px;font-weight:700">${esc(f.name)}</span>
              ${(()=>{const p=f.placeId&&S.shopPlaces.find(x=>x.id===f.placeId);
                if(!p)return '';
                const st=tagStyle(p.tag);
                return `<button class="shop-tag" data-a="goplace" style="background:${st.color}1a;color:${st.color};margin:0">${st.emoHtml} ${esc(p.name)}</button>`;})()}
            </div>
            ${f.price?`<div style="font-size:13.5px;font-weight:700;color:#3182F6;flex-shrink:0">${esc(f.price)}</div>`:''}
          </div>
          ${f.memo?`<div class="memoline">${esc(f.memo)}</div>`:''}
          ${linksHtml(f)}
          ${attachHtml(f,true)}
        </div>
        <div style="display:flex;flex-direction:column;align-items:center;gap:2px">
          <button class="draghandle" data-drag title="끌어서 순서 변경" aria-label="끌어서 순서 변경">${ICON_DRAG}</button>
          <button class="mini" data-a="ed" aria-label="수정">${ICON_EDIT}</button>
          <button class="mini" data-a="del" aria-label="삭제">${ICON_TRASH}</button>
        </div>
      </div>`;
    const gp=el.querySelector('[data-a=goplace]');
    if(gp)gp.onclick=()=>{
      const p=S.shopPlaces.find(x=>x.id===f.placeId);
      document.querySelector('[data-shopseg="places"]').click();
      curShopTag='전체';renderShop();
      setTimeout(()=>{ drawShopMap();
        if(p&&p.lat!=null&&shopMap){shopMap.setCenter({lat:+p.lat,lng:+p.lng});shopMap.setZoom(14);}
      },80);
    };
    bindAttach(el,f);
    el.querySelector('[data-a=chk]').onclick=()=>{f.done=!f.done;save();renderShop();};
    el.querySelector('[data-a=ed]').onclick=()=>shopForm('item',i);
    el.querySelector('[data-a=del]').onclick=()=>{S.shopItems.splice(i,1);save();renderShop();};
    iw.appendChild(el);
  });
  makeSortable(iw,order=>{
    if(itemQuery){toast('검색을 해제하면 순서를 바꿀 수 있어요');renderShop();return;}
    S.shopItems=applyOrder(S.shopItems,order);save();renderShop();
  });
  /* 태그 필터 탭 */
  const usedTags=[...new Set(S.shopPlaces.map(p=>p.tag).filter(Boolean))];
  const stw=$('#shopTabs');stw.innerHTML='';
  if(usedTags.length){
    if(curShopTag!=='전체'&&!usedTags.includes(curShopTag))curShopTag='전체';
    ['전체',...usedTags].forEach(t=>{
      const b=document.createElement('button');
      b.className='dchip'+(t===curShopTag?' on':'');b.textContent=t;
      if(t===curShopTag&&t!=='전체')b.style.background=tagStyle(t).color;
      b.onclick=()=>{curShopTag=t;renderShop();drawShopMap();};
      stw.appendChild(b);
    });
  }else{ curShopTag='전체'; }
  {
    const mg=document.createElement('button');
    mg.className='dchip';mg.textContent='⚙️';mg.style.color='var(--g400)';mg.title='태그 관리';
    mg.onclick=()=>tagManager('shop');
    stw.appendChild(mg);
  }

  const pw=$('#shopPlaceList');pw.innerHTML='';
  if(!S.shopPlaces.length){pw.innerHTML='<div class="card"><div class="empty"><span class="emo">🏬</span>쇼핑 장소가 아직 없어요<br>돈키호테, 편집숍… 갈 곳을 적어두세요</div></div>';}
  const plist=(curShopTag==='전체'?S.shopPlaces:S.shopPlaces.filter(p=>p.tag===curShopTag)).filter(matchShop);
  if(S.shopPlaces.length&&!plist.length){
    pw.innerHTML='<div class="card"><div class="empty">'+(shopQuery?'검색 결과가 없어요':'이 태그에는 아직 없어요')+'</div></div>';}
  plist.forEach((f)=>{
    const i=S.shopPlaces.indexOf(f);
    const st=tagStyle(f.tag);
    const el=document.createElement('div');el.className='card';el.dataset.sort=i;
    el.innerHTML=`
      <div style="display:flex;align-items:flex-start;gap:11px">
        <div style="width:36px;height:36px;border-radius:12px;background:${f.tag?st.color+'1a':'var(--g50)'};display:flex;align-items:center;justify-content:center;font-size:17px;flex-shrink:0">${f.tag?st.emoHtml:'🏬'}</div>
        <div style="flex:1;min-width:0">
          <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-bottom:2px">
            ${f.tag?`<span class="shop-tag" style="background:${st.color}1a;color:${st.color};margin:0">${esc(f.tag)}</span>`:''}
            ${(()=>{const items=S.shopItems.filter(x=>x.placeId===f.id);
              if(!items.length)return '';
              const left=items.filter(x=>!x.done).length;
              return `<button class="shop-tag" data-a="goitems" style="background:var(--g50);color:var(--g500);margin:0">🛍️ ${items.length}개${left?` · ${left} 남음`:' 완료'}</button>`;})()}
          </div>
          <div style="font-size:15.5px;font-weight:700">${esc(f.name)}</div>
          ${f.addr?`<div class="stop-addr">${esc(f.addr)}</div>`:''}
          ${f.memo?`<div class="memoline">${esc(f.memo)}</div>`:''}
          ${linksHtml(f)}
          ${attachHtml(f,true)}
        </div>
        <div style="display:flex;flex-direction:column;align-items:center;gap:3px;flex-shrink:0">
          ${f.lat!=null?`<button class="mini planbtn" data-a="plan" title="일정에 추가"><svg width="15" height="15" viewBox="0 0 24 24" fill="none"><path d="M12 21s7-5.1 7-11a7 7 0 1 0-14 0c0 5.9 7 11 7 11Z" stroke="currentColor" stroke-width="2"/><path d="M12 7v6M9 10h6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>`:''}
          <button class="draghandle" data-drag title="끌어서 순서 변경" aria-label="끌어서 순서 변경">${ICON_DRAG}</button>
          ${gmapBtn(f)}
          <button class="mini" data-a="ed" aria-label="수정">${ICON_EDIT}</button>
          <button class="mini" data-a="del" aria-label="삭제">${ICON_TRASH}</button>
        </div>
      </div>`;
    el.onclick=(ev)=>{
      if(ev.target.closest('button')||ev.target.closest('a'))return;
      if(f.lat==null){toast('위치 정보가 없어요. 수정에서 검색해 등록해 보세요');return;}
      focusPin(shopMap,shopInfo,shopObjs,m=>m.__key===(f.id||f.name),'shopMap');
    };
    bindAttach(el,f);
    const pb=el.querySelector('[data-a=plan]');
    if(pb)pb.onclick=(ev)=>{ev.stopPropagation();addToPlanSheet(f);};
    const gi=el.querySelector('[data-a=goitems]');
    if(gi)gi.onclick=()=>{ document.querySelector('[data-shopseg="items"]').click(); toast(f.name+'에서 살 것들이에요'); };
    el.querySelector('[data-a=ed]').onclick=()=>shopForm('place',i);
    el.querySelector('[data-a=del]').onclick=()=>{
      S.shopItems.forEach(x=>{ if(x.placeId===f.id)x.placeId=''; });
      S.shopPlaces.splice(i,1);save();renderShop();drawShopMap();};
    pw.appendChild(el);
  });
  makeSortable(pw,order=>{
    if(shopQuery||curShopTag!=='전체'){toast('필터를 해제하면 순서를 바꿀 수 있어요');renderShop();return;}
    S.shopPlaces=applyOrder(S.shopPlaces,order);save();renderShop();drawShopMap();
  });
}

/* 살 것 / 쇼핑 장소 공용 폼 (추가 + 수정, 링크 여러 개) */
function shopForm(kind,idx,pre){
  const isItem=kind==='item';
  const arr=isItem?S.shopItems:S.shopPlaces;
  const edit=idx!=null;
  const o=edit?arr[idx]:Object.assign({name:'',price:'',memo:'',img:'',links:[]},pre||{});
  let links=linksOf(o).slice();
  if(!links.length)links=[''];
  let plat=o.lat!=null?o.lat:null, plng=o.lng!=null?o.lng:null, paddr=o.addr||'', ppid=o.pid||'';
  let tag=o.tag||(curShopTag!=='전체'?curShopTag:SHOP_TAGS[0][0]);
  openSheet((edit?'수정':'추가')+' · '+(isItem?'살 것':'쇼핑 장소'),
    (isItem?'':'<div class="acbox" id="ac-shop"></div>')+
    '<div class="field"><span class="lab">이름</span><input id="f-name" value="'+esc(o.name||'')+'" placeholder="'+(isItem?'아이템 이름':'예: 돈키호테 시부야점')+'"></div>'+
    (isItem?'':'<div id="f-pin" style="font-size:12.5px;font-weight:600;padding:0 4px 10px;margin-top:-4px;color:'+(plat!=null?'#00A661':'#B0B8C1')+'">'+(plat!=null?'✓ 지도에 표시돼요':'검색해서 고르면 지도에 표시할 수 있어요')+'</div>'+
      '<div class="field"><span class="lab">구글맵</span><input id="f-gshort" value="'+esc(o.gshort||'')+'" placeholder="https://maps.app.goo.gl/… (공유 링크)" inputmode="url"></div>'+
      '<div style="font-size:12px;color:#B0B8C1;padding:0 4px 12px;line-height:1.6">구글맵 앱에서 <b style="color:#8B95A1">공유 → 링크 복사</b>한 주소를 넣으면 지도 버튼이 구글맵으로 연결돼요</div>'+
      '<div style="font-size:12.5px;font-weight:700;color:var(--g400);padding:2px 4px 8px">태그 <span style="font-weight:500;color:var(--g300)">지도 마커 색이 달라져요</span></div>'+
      '<div class="catpick" id="f-stags"></div>')+
    (isItem?'<div class="field"><span class="lab">가격</span><input id="f-price" value="'+esc(o.price||'')+'" placeholder="예: ¥1,200 (선택)"></div>'+
      '<div style="font-size:12.5px;font-weight:700;color:var(--g400);padding:2px 4px 8px">어디서 살까요 <span style="font-weight:500;color:var(--g300)">쇼핑 장소와 연결</span></div>'+
      '<div class="catpick" id="f-place"></div>':'')+
    '<div style="font-size:12.5px;font-weight:700;color:var(--g400);padding:2px 4px 8px">링크 <span style="font-weight:500;color:var(--g300)">블로그·릴스·쇼핑몰 등</span></div>'+
    '<div id="f-links"></div>'+
    '<button class="chip-add" id="f-addlink" style="margin-bottom:12px">＋ 링크 추가</button>'+
    '<div class="field"><span class="lab">메모</span><textarea id="f-memo" rows="2" placeholder="'+(isItem?'예: 3층 화장품 코너, 색상은 03호':'예: 면세 카운터 2층, 24시간')+'">'+esc(o.memo||'')+'</textarea></div>'+
    '<div id="f-files"></div>'+
    '<button class="btn btn-blue" id="f-save">'+(edit?'저장하기':'추가하기')+'</button>');

  let placeId=o.placeId||'';
  if(isItem){
    const pbox=$('#f-place');
    const drawPlaces=()=>{
      pbox.innerHTML='';
      const none=document.createElement('button');
      none.textContent='미정';
      if(!placeId)none.classList.add('on');
      none.onclick=()=>{placeId='';drawPlaces();};
      pbox.appendChild(none);
      S.shopPlaces.forEach(p=>{
        const b=document.createElement('button');
        b.textContent=(p.tag?tagStyle(p.tag).emo+' ':'')+p.name;
        if(placeId===p.id)b.classList.add('on');
        b.onclick=()=>{placeId=p.id;drawPlaces();};
        pbox.appendChild(b);
      });
      if(!S.shopPlaces.length){
        const hint=document.createElement('div');
        hint.style.cssText='font-size:12px;color:var(--g300);font-weight:500;padding:2px 4px';
        hint.textContent='쇼핑 장소를 먼저 추가하면 연결할 수 있어요';
        pbox.appendChild(hint);
      }
    };
    drawPlaces();
  }
  if(!isItem){
    buildCatPick($('#f-stags'), shopTags, tag, c=>tag=c, v=>{tag=addTag('shop',v);}, 'shop');
    mountAC('ac-shop',p=>{
      plat=p.lat;plng=p.lng;paddr=p.addr||'';ppid=p.pid||'';
      $('#f-name').value=p.name;
      const st=$('#f-pin');st.textContent='✓ '+(p.addr||'위치를 찾았어요')+' — 지도에 표시돼요';st.style.color='#00A661';
      if(p.gmap&&!links.filter(Boolean).length){links[0]=p.gmap;drawLinks();}
    });
  }
  const lbox=$('#f-links');
  const drawLinks=()=>{
    lbox.innerHTML='';
    links.forEach((u,li)=>{
      const row=document.createElement('div');row.className='field';
      row.innerHTML='<input value="'+esc(u)+'" placeholder="https://…" inputmode="url" autocapitalize="off" spellcheck="false">'+
        (links.length>1?'<button class="row-del" style="width:28px;height:28px">✕</button>':'');
      const inp=row.querySelector('input');
      inp.oninput=()=>{links[li]=inp.value;};
      const del=row.querySelector('.row-del');
      if(del)del.onclick=()=>{links.splice(li,1);drawLinks();};
      lbox.appendChild(row);
    });
  };
  drawLinks();
  $('#f-addlink').onclick=()=>{links.push('');drawLinks();
    const inputs=lbox.querySelectorAll('input');inputs[inputs.length-1].focus();};
  const files=filesOf(o).slice();
  attachEditor('f-files',files);
  $('#f-save').onclick=()=>{
    const name=$('#f-name').value.trim();
    if(!name){toast('이름을 입력해 주세요');return;}
    const obj={name,
      memo:$('#f-memo').value.trim(),
      links:links.map(normLink).filter(Boolean),
      price:isItem?$('#f-price').value.trim():'',
      files:files.slice(), done:edit?!!o.done:false};
    if(!isItem){
      if(plat==null){ for(const u of obj.links){ const c=parseGmap(u); if(c){plat=c.lat;plng=c.lng;break;} } }
      obj.lat=plat; obj.lng=plng; obj.tag=tag; obj.addr=paddr; obj.pid=ppid;
      obj.id=o.id||newId('p');
      const gs=$('#f-gshort'); obj.gshort=gs?normLink(gs.value):(o.gshort||'');
    }else{
      obj.placeId=placeId;
    }
    if(edit)arr[idx]=obj; else arr.unshift(obj);
    save();closeSheet();renderShop();drawMap();drawShopMap();
    toast(edit?'수정했어요':(isItem?'살 것에 추가했어요':'쇼핑 장소를 추가했어요'));
  };
}
$('#addShopItemBtn').onclick=()=>shopForm('item',null);
$('#addShopPlaceBtn').onclick=()=>shopForm('place',null);

/* ================= 예산 ================= */
const CATS=[['🍽️','식비'],['🛍️','쇼핑'],['🚕','교통'],['🏨','숙소'],['🎫','관광'],['💳','기타']];
function budgetCats(){return [...CATS.map(c=>c[1]), ...S.cats.budget];}
function catIcon(c){const f=CATS.find(x=>x[1]===c);return f?f[0]:'🏷️';}
/* 공용: 카테고리 선택 UI (＋ 버튼으로 직접 추가) */
/* 태그 편집: 이름·이모지·색을 바꾸고, 사용 중인 항목에도 반영해요 */
const EMOJI_SET=['👕','👟','👜','🎰','🧸','🎮','💄','🧴','🍫','🍜','🍣','🍰','☕','🍺','📚','💿','🏬','🎁','🛍️','⭐','🏷️','🍝','🍔','🥐','🍦','🐟','🥩','🌸'];
function tagManager(kind,onDone){
  const title=kind==='shop'?'쇼핑 태그 관리':'맛집 종류 관리';
  openSheet(title,'<div id="tm-list"></div>'+
    '<button class="btn btn-grey" id="tm-add" style="margin-top:4px">＋ 새 태그 만들기</button>'+
    '<button class="btn btn-blue" id="tm-close" style="margin-top:8px">완료</button>');
  const box=$('#tm-list');
  const usedCount=(label)=>kind==='shop'
    ? S.shopPlaces.filter(p=>p.tag===label).length
    : S.food.filter(f=>f.cat===label).length;
  const draw=()=>{
    box.innerHTML='';
    tagDefs(kind).forEach((d,i)=>{
      const row=document.createElement('div');
      row.style.cssText='background:var(--g25);border-radius:12px;padding:11px;margin-bottom:8px';
      const cnt=usedCount(d.label);
      row.innerHTML=
        '<div style="display:flex;align-items:center;gap:9px;margin-bottom:9px">'+
          '<span class="tagpin" style="background:'+safeColor(d.color)+';width:32px;height:32px;flex-shrink:0">'+esc(d.emo)+'</span>'+
          '<input class="tm-name" value="'+esc(d.name||d.label.replace(d.emo,'').trim())+'" maxlength="10" '+
            'style="flex:1;font-size:14.5px;font-weight:700;background:#fff;border-radius:9px;padding:8px 10px;min-width:0">'+
          '<button class="row-del tm-del" aria-label="태그 삭제">'+ICON_TRASH+'</button>'+
        '</div>'+
        '<div class="tm-emos" style="display:flex;gap:4px;overflow-x:auto;padding-bottom:7px;scrollbar-width:none"></div>'+
        '<div class="tm-cols" style="display:flex;gap:6px;flex-wrap:wrap"></div>'+
        (cnt?'<div style="font-size:11.5px;color:var(--g400);font-weight:600;padding-top:7px">'+cnt+'곳에서 사용 중</div>':'');
      /* 이모지 선택 */
      const eb=row.querySelector('.tm-emos');
      EMOJI_SET.forEach(e=>{
        const b=document.createElement('button');
        b.textContent=e;
        b.style.cssText='flex-shrink:0;width:30px;height:30px;border-radius:9px;font-size:16px;background:'+(e===d.emo?'var(--g900)':'#fff');
        b.onclick=()=>{ renameTag(kind,i,{emo:e}); draw(); };
        eb.appendChild(b);
      });
      /* 색 선택 */
      const cb=row.querySelector('.tm-cols');
      TAG_COLORS.forEach(c=>{
        const b=document.createElement('button');
        b.style.cssText='width:22px;height:22px;border-radius:50%;background:'+c+
          ';border:'+(c===d.color?'3px solid var(--g900)':'2px solid #fff')+';box-shadow:0 1px 3px rgba(2,32,71,.2)';
        b.onclick=()=>{ renameTag(kind,i,{color:c}); draw(); };
        cb.appendChild(b);
      });
      /* 이름 변경 */
      const ni=row.querySelector('.tm-name');
      ni.onchange=()=>{ const v=ni.value.trim(); if(v)renameTag(kind,i,{name:v}); draw(); };
      /* 삭제 */
      row.querySelector('.tm-del').onclick=()=>{
        if(cnt){ toast(cnt+'곳에서 쓰는 중이라 지울 수 없어요'); return; }
        tagDefs(kind).splice(i,1); save(); draw();
      };
      box.appendChild(row);
    });
  };
  draw();
  $('#tm-add').onclick=()=>{
    const defs=tagDefs(kind);
    defs.push({label:'🏷️ 새 태그',name:'새 태그',emo:'🏷️',color:TAG_COLORS[defs.length%TAG_COLORS.length]});
    save();draw();
    box.lastChild.querySelector('.tm-name').focus();
  };
  $('#tm-close').onclick=()=>{
    closeSheet();
    if(kind==='shop'){renderShop();drawShopMap();}else{renderFood();drawFoodMap();}
    if(onDone)onDone();
  };
}
/* 태그 정의를 바꾸고, 그 태그를 쓰던 항목들의 라벨도 함께 갱신해요 */
function renameTag(kind,idx,patch){
  const defs=tagDefs(kind);
  const d=defs[idx];
  const oldLabel=d.label;
  /* 이름은 반드시 '바꾸기 전' 이모지로 떼어내야 해요 (먼저 바꾸면 옛 이모지가 이름에 남아요) */
  const curName=d.name||oldLabel.replace(d.emo,'').trim();
  const emo=patch.emo!==undefined?patch.emo:d.emo;
  const nm=patch.name!==undefined?patch.name:curName;
  const newLabel=emo+' '+nm;
  if(newLabel!==oldLabel&&defs.some((x,i)=>i!==idx&&x.label===newLabel)){ toast('같은 이름의 태그가 있어요'); return; }
  d.emo=emo; d.name=nm;
  if(patch.color!==undefined)d.color=patch.color;
  if(newLabel!==oldLabel){
    d.label=newLabel;
    if(kind==='shop'){
      S.shopPlaces.forEach(p=>{ if(p.tag===oldLabel)p.tag=newLabel; });
      if(curShopTag===oldLabel)curShopTag=newLabel;
    }else{
      S.food.forEach(f=>{ if(f.cat===oldLabel)f.cat=newLabel; });
      if(curFoodCat===oldLabel)curFoodCat=newLabel;
    }
  }
  save();
}

function buildCatPick(box, getCats, selected, onSelect, onAddSave, tagKind){
  const draw=()=>{
    box.innerHTML='';
    getCats().forEach(c=>{
      const b=document.createElement('button');
      b.textContent=(catIconFor(box,c)?catIconFor(box,c)+' ':'')+c;
      if(c===selected){
        b.classList.add('on');
        if(tagKind){const st=styleOf(tagKind,c);b.style.background=st.color;}
      }
      b.onclick=()=>{selected=c;onSelect(c);draw();};
      box.appendChild(b);
    });
    if(tagKind){
      const mg=document.createElement('button');
      mg.textContent='⚙️ 태그 관리';mg.style.color='var(--g500)';
      mg.onclick=()=>tagManager(tagKind,()=>{draw();});
      box.appendChild(mg);
    }
    const plus=document.createElement('button');
    plus.textContent='＋ 추가';plus.style.color='#3182F6';plus.style.background='#E8F3FF';
    plus.onclick=()=>{
      box.innerHTML='';
      const row=document.createElement('div');
      row.style.cssText='display:flex;gap:8px;width:100%';
      row.innerHTML=`<div class="field" style="flex:1;margin-bottom:0"><input id="newcat" placeholder="새 카테고리 이름" maxlength="12"></div>
        <button class="btn btn-blue" style="width:auto;padding:0 18px" id="newcatOk">추가</button>`;
      box.appendChild(row);
      const inp=row.querySelector('#newcat');inp.focus();
      const commit=()=>{
        const v=inp.value.trim();
        if(!v){draw();return;}
        if(getCats().includes(v)||getCats().includes('🏷️ '+v)){toast('이미 있는 이름이에요');return;}
        const r=onAddSave(v);
        selected=tagKind?('🏷️ '+v):v;
        if(typeof r==='string')selected=r;
        onSelect(selected);save();draw();
      };
      row.querySelector('#newcatOk').onclick=commit;
      inp.onkeydown=e=>{if(e.key==='Enter')commit();};
    };
    box.appendChild(plus);
  };
  draw();
}
function catIconFor(box,c){return box.dataset.kind==='budget'?catIcon(c):'';}
function renderBudget(){
  const allSpent=S.budget.expenses.reduce((a,b)=>a+(+b.amount||0),0);
  const spent=S.members.length?sharedTotal():allSpent;   // 사람이 있으면 공동 지출만
  const total=+S.budget.total||0;
  const remain=total-spent;
  $('#budRemain').textContent=won(remain);
  $('#budRemain').classList.toggle('over',remain<0);
  $('#budSpent').textContent=(S.members.length?'공동 지출 ':'쓴 돈 ')+won(spent);
  $('#budTotal').textContent=total?'공동 예산 '+won(total)+' ›':'공동 예산 설정 ›';
  const pct=total?Math.min(100,spent/total*100):0;
  $('#budFill').style.width=pct+'%';
  $('#budFill').classList.toggle('over',remain<0);
  /* 정산 상태 뱃지 */
  const sb=$('#settleBadge');sb.innerHTML='';
  if(S.members.length&&S.budget.expenses.length){
    /* tx 는 이미 '정산 완료' 지출을 뺀 나머지로 계산돼요 */
    const {tx}=settleData();
    sb.innerHTML='<div class="settle-badge '+(tx.length?'wait':'ok')+'">'+
      (tx.length?'⏳ 정산 대기 '+tx.length+'건 · '+won(tx.reduce((a,t)=>a+t.amt,0)):'✓ 주고받을 돈 없음')+'</div>';
  }
  /* 인원 필터 탭 */
  const tw=$('#expWhoTabs');tw.innerHTML='';
  if(S.members.length){
    if(curExpWho!=='all'&&!memById(curExpWho))curExpWho='all';
    const mk=(id,label)=>{
      const b=document.createElement('button');
      b.className='dchip'+(curExpWho===id?' on':'');b.textContent=label;
      if(curExpWho===id&&id!=='all'){b.style.background=memColor(memIdx(id));}
      b.onclick=()=>{curExpWho=id;renderBudget();};
      tw.appendChild(b);
    };
    mk('all','전체');
    S.members.forEach(m=>mk(m.id,m.name));
  }else{ curExpWho='all'; }

  /* 선택한 사람이 관여한 지출만, 금액은 그 사람 몫으로 */
  const mine=curExpWho!=='all';
  const rows=S.budget.expenses
    .map((e,i)=>({e,i}))
    .filter(({e})=>!mine||(e.shares&&e.shares.includes(curExpWho)));
  const myTotal=rows.reduce((a,{e})=>{
    const n=(e.shares&&e.shares.filter(id=>memById(id)).length)||1;
    return a+(mine?(+e.amount||0)/n:(+e.amount||0));
  },0);
  $('#expCnt').textContent=rows.length||'';

  const w=$('#expList');w.innerHTML='';
  if(!S.budget.expenses.length){w.innerHTML='<div class="empty"><span class="emo">💸</span>아직 지출이 없어요</div>';return;}
  if(!rows.length){w.innerHTML='<div class="empty">'+esc(memName(curExpWho))+'님이 쓴 지출이 없어요</div>';return;}

  if(mine){
    const head=document.createElement('div');
    head.style.cssText='display:flex;justify-content:space-between;align-items:center;padding:2px 0 12px;border-bottom:1px solid var(--g50);margin-bottom:4px';
    head.innerHTML='<span style="font-size:13px;font-weight:600;color:var(--g500)">'+esc(memName(curExpWho))+'님이 쓴 금액</span>'+
      '<span style="font-size:17px;font-weight:800">'+won(Math.round(myTotal))+'</span>';
    w.appendChild(head);
  }
  rows.forEach(({e,i})=>{
    const n=(e.shares&&e.shares.filter(id=>memById(id)).length)||1;
    const shown=mine?Math.round((+e.amount||0)/n):(+e.amount||0);
    const split=mine&&n>1;
    const canSettle=!!(e.payer&&memById(e.payer)&&e.shares&&e.shares.filter(id=>memById(id)).length);
    const el=document.createElement('div');el.className='exp-row'+(e.settled?' exp-settled':'');
    el.innerHTML=`
      <div class="exp-ic">${catIcon(e.cat)}</div>
      <div style="flex:1;min-width:0"><div class="exp-name">${esc(e.name)}</div>
        <div class="exp-cat">${esc(e.cat||'기타')}${e.payer&&memById(e.payer)?' · '+esc(memName(e.payer))+' 결제':''}${isShared(e)?' · 공동 '+e.shares.length+'명':(e.shares&&e.shares.length===1&&memById(e.shares[0])?' · 개인':'')}</div>
        ${canSettle?`<button class="sflag ${e.settled?'done':'todo'}" data-a="flag">${e.settled?'✓ 정산 완료':'정산 미완료'}</button>`:''}
      </div>
      <div style="text-align:right;flex-shrink:0">
        <div class="exp-amt">-${won(shown)}</div>
        ${split?`<div class="exp-who" style="margin-top:1px">${won(+e.amount||0)} ÷ ${n}</div>`:''}
      </div>
      <div style="display:flex;flex-direction:column;gap:1px">
        <button class="mini" data-a="ed" aria-label="수정">${ICON_EDIT}</button>
        <button class="mini" data-a="del" aria-label="삭제">${ICON_TRASH}</button>
      </div>`;
    const fb=el.querySelector('[data-a=flag]');
    if(fb)fb.onclick=()=>{e.settled=!e.settled;save();renderBudget();renderSettle();
      toast(e.settled?'정산 완료로 표시했어요':'정산 미완료로 되돌렸어요');};
    el.querySelector('[data-a=ed]').onclick=()=>expForm(i);
    el.querySelector('[data-a=del]').onclick=()=>{S.budget.expenses.splice(i,1);save();renderBudget();renderSettle();};
    w.appendChild(el);
  });
}
$('#budTotal').onclick=()=>{
  openSheet('공동 예산 설정',`
    <div class="field"><span class="lab">예산</span><input id="f-total" inputmode="numeric" placeholder="예: 1500000" value="${S.budget.total||''}"></div>
    <div style="font-size:12.5px;color:#B0B8C1;padding:0 4px 14px;line-height:1.6">다 같이 쓸 돈을 정해주세요. 2명 이상이 나눠 쓴 지출만 여기서 차감돼요.<br>혼자 쓴 지출은 인당 사용 금액에만 반영돼요.</div>
    <button class="btn btn-blue" id="f-save">저장하기</button>`);
  $('#f-total').focus();
  $('#f-save').onclick=()=>{S.budget.total=+($('#f-total').value.replace(/[^0-9]/g,''))||0;save();closeSheet();renderBudget();};
};
/* ---------- 멤버 ---------- */
const MEM_COLORS=['#3182F6','#F04452','#00C473','#FF9F0A','#7048E8','#0BB8CC','#F35CA6','#4E5968'];
function memColor(i){return MEM_COLORS[i%MEM_COLORS.length];}
function memById(id){return S.members.find(m=>m.id===id);}
function memName(id){const m=memById(id);return m?m.name:'알 수 없음';}
function memIdx(id){return S.members.findIndex(m=>m.id===id);}
function avatarHtml(id){
  const i=memIdx(id), n=memName(id);
  return '<span class="avatar" style="background:'+memColor(i<0?0:i)+'">'+esc(n.slice(0,1))+'</span>';
}
document.querySelectorAll('[data-budseg]').forEach(b=>{
  b.onclick=()=>{
    document.querySelectorAll('[data-budseg]').forEach(x=>x.classList.remove('on'));
    b.classList.add('on');
    const list=b.dataset.budseg==='list';
    $('#budListWrap').style.display=list?'':'none';
    $('#budSettleWrap').style.display=list?'none':'';
    if(!list)renderSettle();
  };
});
$('#addMemBtn').onclick=()=>{
  openSheet('사람 추가',
    '<div class="field"><span class="lab">이름</span><input id="m-name" placeholder="예: 지지, 부부기" maxlength="10"></div>'+
    '<div style="font-size:12.5px;color:#B0B8C1;padding:0 4px 14px">지출을 등록할 때 누가 냈는지, 누가 나눠 쓰는지 고를 수 있어요</div>'+
    '<button class="btn btn-blue" id="m-save">추가하기</button>');
  const inp=$('#m-name');inp.focus();
  const commit=()=>{
    const n=inp.value.trim();if(!n){toast('이름을 입력해 주세요');return;}
    S.members.push({id:'m'+Date.now().toString(36)+Math.random().toString(36).slice(2,5),name:n});
    save();closeSheet();renderSettle();toast(n+'님을 추가했어요');
  };
  $('#m-save').onclick=commit;
  inp.onkeydown=e=>{if(e.key==='Enter')commit();};
};

/* ---------- 정산 계산 ---------- */
function isShared(e){ return e.shares && e.shares.filter(id=>memById(id)).length>=2; }
function sharedTotal(){ return S.budget.expenses.reduce((a,e)=>a+(isShared(e)?(+e.amount||0):0),0); }
/* 정산 계산
   - paid / personal / shareCost / ownCost : 화면 표시용, 모든 지출 기준 (정산 완료 여부와 무관)
   - bal / tx : 실제로 주고받을 돈, '정산 완료'로 표시한 지출은 제외 */
function settleData(){
  const bal={}, paid={}, personal={}, shareCost={}, ownCost={};
  S.members.forEach(m=>{bal[m.id]=0;paid[m.id]=0;personal[m.id]=0;shareCost[m.id]=0;ownCost[m.id]=0;});
  S.budget.expenses.forEach(e=>{
    const amt=+e.amount||0;
    const payer=e.payer;
    const shares=(e.shares&&e.shares.length)?e.shares.filter(id=>memById(id)):[];
    if(!payer||!memById(payer)||!shares.length)return;   // 정산 대상 아님
    const per=amt/shares.length;
    const shared=shares.length>=2;
    paid[payer]+=amt;
    shares.forEach(id=>{
      personal[id]+=per;
      if(shared)shareCost[id]+=per; else ownCost[id]+=per;
    });
    if(e.settled)return;                                  // 이미 정산 끝난 지출은 송금 계산에서 제외
    bal[payer]+=amt;
    shares.forEach(id=>{ bal[id]-=per; });
  });
  /* 이미 주고받은 정산은 잔액에서 차감 → 남은 것만 다시 계산돼요 */
  (S.budget.settlements||[]).forEach(t=>{
    if(bal[t.from]!=null)bal[t.from]+=t.amt;
    if(bal[t.to]!=null)bal[t.to]-=t.amt;
  });
  /* 최소 송금 계산 */
  const cred=[],debt=[];
  Object.keys(bal).forEach(id=>{
    const v=Math.round(bal[id]);
    if(v>0)cred.push({id,v});else if(v<0)debt.push({id,v:-v});
  });
  cred.sort((a,b)=>b.v-a.v);debt.sort((a,b)=>b.v-a.v);
  const tx=[];let i=0,j=0;
  while(i<debt.length&&j<cred.length){
    const amt=Math.min(debt[i].v,cred[j].v);
    if(amt>0)tx.push({from:debt[i].id,to:cred[j].id,amt});
    debt[i].v-=amt;cred[j].v-=amt;
    if(debt[i].v<=0)i++;
    if(cred[j].v<=0)j++;
  }
  return {bal,paid,personal,tx,shareCost,ownCost};
}
function renderSettle(){
  /* 사람 목록 */
  const mw=$('#memList');mw.innerHTML='';
  if(!S.members.length){
    mw.innerHTML='<div class="empty"><span class="emo">👥</span>함께 가는 사람을 추가해 보세요<br>지출을 나눠 계산해 드려요</div>';
  }else{
    S.members.forEach((m,i)=>{
      const el=document.createElement('div');el.className='mem-row';
      el.innerHTML='<span class="avatar" style="background:'+memColor(i)+'">'+esc(m.name.slice(0,1))+'</span>'+
        '<span class="mem-name">'+esc(m.name)+'</span>'+
        '<button class="row-del">'+ICON_TRASH+'</button>';
      el.querySelector('.row-del').setAttribute('aria-label',m.name+' 삭제');
      el.querySelector('.row-del').onclick=()=>{
        const paidCnt=S.budget.expenses.filter(e=>e.payer===m.id).length;
        const shareCnt=S.budget.expenses.filter(e=>e.shares&&e.shares.includes(m.id)).length;
        const doDel=()=>{
          S.members.splice(S.members.indexOf(m),1);
          S.budget.expenses.forEach(e=>{
            if(e.payer===m.id)e.payer='';
            if(e.shares)e.shares=e.shares.filter(x=>x!==m.id);
          });
          save();renderSettle();renderBudget();
        };
        if(!paidCnt&&!shareCnt){doDel();return;}
        confirmSheet(m.name+'님 삭제',
          m.name+'님이 결제한 지출 '+paidCnt+'건은 결제자가 비워져 정산에서 빠지고, 나눠 쓴 지출 '+shareCnt+'건에서도 빠져요. 계속할까요?',
          '삭제하기',doDel);
      };
      mw.appendChild(el);
    });
  }
  const {paid,personal,tx,shareCost,ownCost}=settleData();
  /* 인당 사용 금액: 공동 분담 몫 + 혼자 쓴 돈 */
  const pl=$('#perList');pl.innerHTML='';
  const shTot=sharedTotal();
  if(!S.members.length){
    pl.innerHTML='<div class="empty">사람을 추가하면 인당 사용 금액이 계산돼요</div>';
  }else{
    S.members.forEach((m,i)=>{
      const sh=Math.round(shareCost[m.id]||0), ow=Math.round(ownCost[m.id]||0);
      const el=document.createElement('div');el.className='mem-row';
      el.innerHTML='<span class="avatar" style="background:'+memColor(i)+'">'+esc(m.name.slice(0,1))+'</span>'+
        '<span class="mem-name">'+esc(m.name)+
          '<div class="exp-who">공동 '+won(sh)+' + 개인 '+won(ow)+'</div></span>'+
        '<span class="mem-amt" style="color:var(--g900);font-size:15.5px">'+won(sh+ow)+'</span>';
      pl.appendChild(el);
    });
    const foot=document.createElement('div');
    foot.style.cssText='font-size:12px;color:var(--g400);font-weight:600;padding:12px 0 2px;border-top:1px solid var(--g50);margin-top:6px';
    foot.textContent='공동 지출 합계 '+won(shTot)+' · 인원수로 나눠 계산했어요';
    pl.appendChild(foot);
  }
  /* 누가 얼마 냈나 */
  const pw=$('#paidList');pw.innerHTML='';
  if(!S.members.length){ pw.innerHTML='<div class="empty">사람을 먼저 추가해 주세요</div>'; }
  else{
    S.members.forEach((m,i)=>{
      const el=document.createElement('div');el.className='mem-row';
      el.innerHTML='<span class="avatar" style="background:'+memColor(i)+'">'+esc(m.name.slice(0,1))+'</span>'+
        '<span class="mem-name">'+esc(m.name)+
          '<div class="exp-who">써야 할 몫 '+won(Math.round(personal[m.id]))+'</div></span>'+
        '<span class="mem-amt">'+won(paid[m.id])+'</span>';
      pw.appendChild(el);
    });
  }
  /* 정산 결과: 지출의 정산 플래그를 기준으로 계산 */
  const sw=$('#settleList');sw.innerHTML='';
  const target=S.budget.expenses.filter(e=>e.payer&&memById(e.payer)&&e.shares&&e.shares.filter(id=>memById(id)).length);
  const unsettled=target.filter(e=>!e.settled);
  const settledCnt=target.length-unsettled.length;
  const unsettledSum=unsettled.reduce((a,e)=>a+(+e.amount||0),0);
  const leftAmt=tx.reduce((a,t)=>a+t.amt,0);

  const badge=document.createElement('div');
  badge.style.cssText='display:flex;align-items:center;gap:8px;padding:0 0 12px;flex-wrap:wrap';
  if(!S.members.length||!target.length){
    badge.innerHTML='<span class="sbadge wait">준비 중</span><span class="sbnote">사람과 지출을 등록하면 계산돼요</span>';
  }else if(!unsettled.length){
    badge.innerHTML='<span class="sbadge ok">정산 완료</span><span class="sbnote">'+target.length+'건 모두 정산했어요</span>';
  }else if(!tx.length){
    badge.innerHTML='<span class="sbadge ok">정산 완료</span><span class="sbnote">더 주고받을 돈이 없어요</span>';
  }else{
    badge.innerHTML='<span class="sbadge todo">정산 필요</span><span class="sbnote">미정산 '+unsettled.length+'건 · '+won(leftAmt)+' 주고받으면 끝나요</span>';
  }
  sw.appendChild(badge);

  if(target.length){
    const head=document.createElement('div');
    head.style.cssText='display:flex;justify-content:space-between;align-items:center;gap:8px;padding:0 0 10px;border-bottom:1px solid var(--g50);margin-bottom:6px';
    head.innerHTML='<span style="font-size:13px;font-weight:600;color:var(--g500)">'+
        target.length+'건 중 <b style="color:var(--g900)">'+settledCnt+'건</b> 정산 완료'+
        (unsettled.length?' · 미정산 '+won(unsettledSum):'')+'</span>'+
      (unsettled.length?'<button class="chip-add" id="markAll">모두 완료</button>':
        (settledCnt?'<button class="chip-add" id="unmarkAll">모두 해제</button>':''));
    sw.appendChild(head);
    const ma=head.querySelector('#markAll'), ua=head.querySelector('#unmarkAll');
    if(ma)ma.onclick=()=>{target.forEach(e=>e.settled=true);save();renderBudget();renderSettle();toast('모두 정산 완료로 표시했어요');};
    if(ua)ua.onclick=()=>{target.forEach(e=>e.settled=false);save();renderBudget();renderSettle();};
  }

  if(!tx.length){
    const e=document.createElement('div');e.className='empty';
    e.innerHTML='<span class="emo">🤝</span>'+(target.length?'지금은 주고받을 돈이 없어요':'사람과 지출을 등록하면 정산해 드려요');
    sw.appendChild(e);
  }else{
    tx.forEach(t=>{
      const el=document.createElement('div');el.className='settle-row';
      el.innerHTML=avatarHtml(t.from)+'<span>'+esc(memName(t.from))+'</span>'+
        '<span class="arw">→</span>'+avatarHtml(t.to)+'<span>'+esc(memName(t.to))+'</span>'+
        '<span class="amt">'+won(t.amt)+'</span>';
      sw.appendChild(el);
    });
    const note=document.createElement('div');
    note.style.cssText='font-size:11.5px;color:var(--g400);font-weight:500;padding:12px 0 2px;line-height:1.6';
    note.textContent='미정산 지출만 계산한 결과예요. 지출 탭에서 정산이 끝난 항목을 완료로 바꾸면 바로 다시 계산돼요.';
    sw.appendChild(note);
  }
}

/* ---------- 지출 추가/수정 ---------- */
$('#addExpBtn').onclick=()=>expForm(null);
function expForm(idx){
  const edit=idx!=null;
  const o=edit?S.budget.expenses[idx]:null;
  let cat=edit?(o.cat||'기타'):'기타';
  let payer=edit?(o.payer||''):(S.members.length?S.members[0].id:'');
  let shares=edit?(o.shares||[]).slice():S.members.map(m=>m.id);
  openSheet(edit?'지출 수정':'지출 추가',
    '<div class="catpick" id="f-cats" data-kind="budget"></div>'+
    '<div class="field"><span class="lab">내용</span><input id="f-name" value="'+(edit?esc(o.name):'')+'" placeholder="예: 이치란 라멘"></div>'+
    '<div class="field"><span class="lab">금액</span><input id="f-amt" inputmode="numeric" value="'+(edit?(+o.amount||''):'')+'" placeholder="원화 기준 숫자만"></div>'+
    (S.members.length?
      '<div style="font-size:12.5px;font-weight:700;color:var(--g400);padding:6px 4px 8px">누가 냈나요</div>'+
      '<div class="payer-pick" id="f-payer"></div>'+
      '<div style="font-size:12.5px;font-weight:700;color:var(--g400);padding:6px 4px 8px">누가 나눠 쓰나요</div>'+
      '<div class="share-pick" id="f-shares"></div>'+
      '<div style="display:flex;gap:8px;margin:4px 0 14px"><button class="chip-add" id="f-all">모두 선택</button><button class="chip-add" id="f-none">모두 해제</button></div>'
      :'<div style="font-size:12.5px;color:#B0B8C1;padding:6px 4px 14px">정산 탭에서 사람을 추가하면 더치페이 계산도 할 수 있어요</div>')+
    '<button class="btn btn-blue" id="f-save">'+(edit?'저장하기':'추가하기')+'</button>');
  buildCatPick($('#f-cats'), budgetCats, cat, c=>cat=c, v=>S.cats.budget.push(v));
  if(S.members.length){
    const pbox=$('#f-payer'), sbox=$('#f-shares');
    const drawP=()=>{ pbox.innerHTML='';
      S.members.forEach(m=>{ const b=document.createElement('button');
        b.textContent=m.name; if(m.id===payer)b.classList.add('on');
        b.onclick=()=>{payer=m.id;drawP();}; pbox.appendChild(b); }); };
    const drawS=()=>{ sbox.innerHTML='';
      S.members.forEach(m=>{ const b=document.createElement('button');
        const on=shares.includes(m.id);
        b.innerHTML=(on?'✓ ':'')+esc(m.name); if(on)b.classList.add('on');
        b.onclick=()=>{ shares=on?shares.filter(x=>x!==m.id):shares.concat(m.id); drawS(); };
        sbox.appendChild(b); }); };
    drawP();drawS();
    $('#f-all').onclick=()=>{shares=S.members.map(m=>m.id);drawS();};
    $('#f-none').onclick=()=>{shares=[];drawS();};
  }
  $('#f-save').onclick=()=>{
    const name=$('#f-name').value.trim(), amt=+($('#f-amt').value.replace(/[^0-9]/g,''));
    if(!name||!amt){toast('내용과 금액을 입력해 주세요');return;}
    const obj={name,amount:amt,cat,payer,shares:shares.slice()};
    if(edit){
      const changed=(+o.amount!==+obj.amount)||(o.payer!==obj.payer)||
        JSON.stringify((o.shares||[]).slice().sort())!==JSON.stringify((obj.shares||[]).slice().sort());
      obj.settled=changed?false:!!o.settled;   // 금액·분담이 바뀌면 다시 미정산으로
      S.budget.expenses[idx]=obj;
      if(changed&&o.settled)toast('금액이 바뀌어 정산 미완료로 되돌렸어요');
    } else S.budget.expenses.unshift(obj);
    save();closeSheet();renderBudget();renderSettle();
    if(edit)toast('수정했어요 · 정산 결과에 바로 반영됐어요');
  };
}

/* ================= 정보 ================= */
const DOC_CATS=['전체','✈️ 항공권','🏨 호텔','🎫 티켓·예약','🚌 교통·공항버스','📌 기타'];
function docCats(){return [...DOC_CATS.slice(1), ...S.cats.docs.map(c=>'🏷️ '+c)];}
function renderDocs(){
  setTimeout(updateExportCount,0);
  const tw=$('#docTabs');tw.innerHTML='';
  ['전체',...docCats()].forEach(c=>{
    const b=document.createElement('button');
    b.className='dchip'+(c===curDocCat?' on':'');b.textContent=c;
    b.onclick=()=>{curDocCat=c;renderDocs();};
    tw.appendChild(b);
  });
  const list=curDocCat==='전체'?S.docs:S.docs.filter(d=>d.cat===curDocCat);
  const w=$('#docList');w.innerHTML='';
  if(!list.length){w.innerHTML='<div class="card"><div class="empty"><span class="emo">🎒</span>저장된 정보가 없어요<br>항공권 예약번호, 호텔 체크인, 공항버스 시간표…<br>여행에 필요한 걸 모두 모아두세요</div></div>';return;}
  list.forEach(d=>{
    const i=S.docs.indexOf(d);
    const el=document.createElement('div');el.className='card';el.dataset.sort=i;
    el.innerHTML=`
      <div style="display:flex;align-items:flex-start;gap:12px">
        <div style="flex:1;min-width:0">
          <div style="font-size:11.5px;font-weight:700;color:#3182F6;margin-bottom:4px">${esc(d.cat)}</div>
          <div style="font-size:16px;font-weight:700">${esc(d.title)}</div>
          ${d.memo?`<div class="memoline">${esc(d.memo)}</div>`:''}
          ${linkChip(d.link)}
          ${attachHtml(d,true)}
        </div>
        <div style="display:flex;flex-direction:column;align-items:center;gap:2px">
          <button class="draghandle" data-drag title="끌어서 순서 변경" aria-label="끌어서 순서 변경">${ICON_DRAG}</button>
          <button class="mini" data-a="ed" aria-label="수정">${ICON_EDIT}</button>
          <button class="mini" data-a="del" aria-label="삭제">${ICON_TRASH}</button>
        </div>
      </div>`;
    el.querySelector('[data-a=ed]').onclick=()=>docForm(i);
    bindAttach(el,d);
    el.querySelector('[data-a=del]').onclick=()=>{S.docs.splice(i,1);save();renderDocs();};
    w.appendChild(el);
  });
  makeSortable(w,order=>{
    if(curDocCat!=='전체'){toast('전체 탭에서 순서를 바꿀 수 있어요');renderDocs();return;}
    S.docs=applyOrder(S.docs,order);save();renderDocs();
  });
}
/* 정보 추가 + 수정 공용 폼 */
function docForm(idx){
  const edit=idx!=null;
  const o=edit?S.docs[idx]:{};
  let cat=edit?(o.cat||'📌 기타'):(curDocCat!=='전체'?curDocCat:'✈️ 항공권');
  openSheet(edit?'여행 정보 수정':'여행 정보 추가',`
    <div class="catpick" id="f-cats" data-kind="docs"></div>
    <div class="field"><span class="lab">제목</span><input id="f-name" value="${esc(o.title||'')}" placeholder="예: 인천→나리타 KE705"></div>
    <div class="field"><span class="lab">메모</span><textarea id="f-memo" rows="3" placeholder="예약번호, 체크인 시간, 버스 승차장 위치 등 자유롭게">${esc(o.memo||'')}</textarea></div>
    <div class="field"><span class="lab">링크</span><input id="f-link" value="${esc(o.link||'')}" placeholder="예약 확인 페이지 링크 (선택)" inputmode="url"></div>
    <div id="f-files"></div>
    <button class="btn btn-blue" id="f-save">${edit?'저장하기':'추가하기'}</button>`);
  /* 직접 만든 카테고리는 목록·탭과 같은 '🏷️ 이름' 형태로 저장해요 */
  buildCatPick($('#f-cats'), docCats, cat, c=>cat=c, v=>{S.cats.docs.push(v);return '🏷️ '+v;});
  const files=filesOf(o).slice();
  attachEditor('f-files',files);
  $('#f-save').onclick=()=>{
    const title=$('#f-name').value.trim();if(!title){toast('제목을 입력해 주세요');return;}
    const obj={cat,title,memo:$('#f-memo').value.trim(),link:normLink($('#f-link').value),files:files.slice()};
    if(edit)S.docs[idx]=obj; else S.docs.unshift(obj);
    save();closeSheet();renderDocs();toast(edit?'수정했어요':'정보를 저장했어요');
  };
}
$('#addDocBtn').onclick=()=>docForm(null);

/* ================= init ================= */
/* 공유: join_secret이 담긴 초대 링크 생성 */
$('#shareBtn').onclick=async()=>{
  if(!cloudOn()){
    openSheet('링크 공유','<div style="font-size:13.5px;color:#6B7684;line-height:1.7;padding:4px 4px 16px">아직 이 기기에만 저장되고 있어요.<br>같이 쓰려면 파일 상단의 <b style="color:#191F28">SUPABASE_URL</b>과 <b style="color:#191F28">SUPABASE_KEY</b>를 설정해 주세요.</div><button class="btn btn-grey" onclick="closeSheet()">닫기</button>');
    return;
  }
  let url=location.href;
  try{
    const r=await api('/rest/v1/trips?code=eq.'+encodeURIComponent(CODE)+'&select=join_secret');
    const rows=await r.json();
    if(rows[0]&&rows[0].join_secret){
      const u=new URL(location.href);
      u.searchParams.set('trip',CODE);u.searchParams.set('k',rows[0].join_secret);
      url=u.toString();
    }
  }catch(e){}
  openSheet('함께 보기',
    '<div style="font-size:13.5px;color:#6B7684;line-height:1.7;padding:0 4px 14px">이 링크를 받은 사람이 <b style="color:#191F28">각자 아이디로 로그인</b>하면 이 여행을 함께 보고 수정할 수 있어요.</div>'+
    '<div class="field"><input id="sh-url" value="'+esc(url)+'" readonly></div>'+
    '<button class="btn btn-blue" id="sh-copy">링크 복사하기</button>'+
    '<button class="btn btn-grey" style="margin-top:8px" onclick="closeSheet()">닫기</button>');
  $('#sh-url').onclick=function(){this.select();};
  $('#sh-copy').onclick=async()=>{
    try{ await navigator.clipboard.writeText(url); toast('링크를 복사했어요'); closeSheet(); }
    catch(e){ $('#sh-url').select(); toast('링크를 길게 눌러 복사해 주세요'); }
  };
};

/* 여행 목록으로 돌아가기 */
function addTripSwitcher(){
  const bar=$('#syncState').parentNode;
  const b=document.createElement('button');
  b.className='sharebtn';b.style.background='var(--g50)';b.style.color='var(--g500)';
  b.textContent='내 여행';
  b.onclick=async()=>{
    if(!cloudOn())return;
    if(saveTimer) await flushSave();        /* 남은 저장을 먼저 끝내고 나가요 */
    try{localStorage.removeItem(lastKey());}catch(e){}
    history.replaceState(null,'',location.pathname);
    showTripList();
  };
  if(cloudOn()) bar.appendChild(b);
}

/* 저장한 쇼핑 장소를 이름·태그·메모로 걸러내요 */
let shopQuery='';
function initShopQuickSearch(){
  const inp=$('#shopFilter'), x=$('#shopFilterX');
  if(!inp)return;
  inp.oninput=()=>{
    shopQuery=inp.value.trim().toLowerCase();
    x.style.display=inp.value?'':'none';
    renderShop();drawShopMap();
  };
  x.onclick=()=>{inp.value='';shopQuery='';x.style.display='none';renderShop();drawShopMap();inp.focus();};
}
function matchShop(p){
  if(!shopQuery)return true;
  const hay=[p.name,p.tag,p.memo,p.addr].filter(Boolean).join(' ').toLowerCase();
  return hay.includes(shopQuery);
}
/* 맛집 / 살 것 목록 검색 */
let foodQuery='', itemQuery='';
function matchFood(f){
  if(!foodQuery)return true;
  const hay=[f.name,f.cat,f.memo,f.addr].filter(Boolean).join(' ').toLowerCase();
  return hay.includes(foodQuery);
}
function matchItem(it){
  if(!itemQuery)return true;
  const place=it.placeId&&S.shopPlaces.find(p=>p.id===it.placeId);
  const hay=[it.name,it.memo,it.price,place&&place.name,place&&place.tag].filter(Boolean).join(' ').toLowerCase();
  return hay.includes(itemQuery);
}
function bindListSearch(inputId,clearId,onChange){
  const inp=$(inputId), x=$(clearId);
  if(!inp)return;
  inp.oninput=()=>{ x.style.display=inp.value?'':'none'; onChange(inp.value.trim().toLowerCase()); };
  x.onclick=()=>{ inp.value='';x.style.display='none';onChange('');inp.focus(); };
}
function initListSearches(){
  bindListSearch('#foodFilter','#foodFilterX',q=>{foodQuery=q;renderFood();drawFoodMap();});
  bindListSearch('#itemFilter','#itemFilterX',q=>{itemQuery=q;renderShop();});
}

/* ---------- 화면 크기에 맞춰 지도·목록 비율을 잡아요 ---------- */
function sizeMaps(){
  if(document.body.classList.contains('mapmode')){
    document.querySelectorAll('.mapwrap').forEach(el=>el.style.removeProperty('--maph'));
    return;
  }
  const vh=window.innerHeight, nav=(document.querySelector('.nav')||{offsetHeight:58}).offsetHeight||58;
  document.querySelectorAll('.page.on .mapwrap').forEach(wrap=>{
    const w=wrap.clientWidth||Math.min(520,window.innerWidth);
    const top=wrap.getBoundingClientRect().top+window.scrollY;
    const room=vh-nav-top;                    /* 지도 아래로 남는 공간 */
    /* 가로 대비 4:3 정도를 기준으로, 화면이 낮으면 줄이고 넓으면 키워요 */
    let h=Math.min(w*0.74, room*0.52, vh*0.44);
    h=Math.max(180, Math.min(h, 420));
    wrap.style.setProperty('--maph', Math.round(h)+'px');
  });
}

/* 화면에 남는 만큼만 목록에 주고, 나머지는 고정해요 */
function sizePanels(){
  if(document.body.classList.contains('mapmode')){
    document.querySelectorAll('.panel-scroll').forEach(el=>el.style.maxHeight='');
    return;
  }
  const navH=(document.querySelector('.nav')||{offsetHeight:60}).offsetHeight||60;
  document.querySelectorAll('.page.on .panel-scroll').forEach(el=>{
    const top=el.getBoundingClientRect().top+window.scrollY;
    const h=window.innerHeight-navH-(top-window.scrollY)-10;
    el.style.maxHeight=Math.max(180,h)+'px';
  });
}
function relayout(){
  sizeMaps(); sizePanels();
  /* 지도 크기가 바뀌면 핀이 화면 밖으로 나가지 않게 다시 맞춰요 */
  clearTimeout(relayout._t);
  relayout._t=setTimeout(()=>{
    if(!gmapReady)return;
    const nav=document.querySelector('[data-nav].on');
    const tab=nav?nav.dataset.nav:'plan';
    if(tab==='plan')fitMap();
    else if(tab==='food'&&foodMap)refitFood();
    else if(tab==='shop'&&shopMap&&curShopSeg==='places')refitShop();
  },220);
}
let rzTimer=null;
window.addEventListener('resize',()=>{clearTimeout(rzTimer);rzTimer=setTimeout(relayout,90);});
window.addEventListener('orientationchange',()=>setTimeout(relayout,260));
if(window.visualViewport)window.visualViewport.addEventListener('resize',()=>{clearTimeout(rzTimer);rzTimer=setTimeout(relayout,120);});

/* 지도 모드: 지도가 화면을 채우고 목록은 아래 패널로 */
let mapMode=null;                       // 'plan' | 'shop' | 'food' | null
function setMapMode(kind,after){
  const body=document.body;
  if(mapMode===kind){                   // 끄기
    body.classList.remove('mapmode','panel-down');
    body.dataset.mapmode='';
    mapMode=null;
  }else{
    body.classList.add('mapmode');
    body.classList.remove('panel-down');
    body.dataset.mapmode=kind;
    mapMode=kind;
    window.scrollTo(0,0);
  }
  document.querySelectorAll('.splitbtn').forEach(b=>{
    const on=mapMode&&b.id.startsWith(mapMode);
    b.textContent=on?'⤡':'⤢';
    b.title=on?'지도 작게 보기':'지도 크게 보기';
  });
  setTimeout(()=>{ relayout(); if(after)after(); },260);
}
function bindSplit(btnId,kind,after){
  const btn=$(btnId);if(!btn)return;
  btn.onclick=()=>setMapMode(kind,after);
}
const refitPlan=()=>fitMap();
const refitShop=()=>{
  const listed=(curShopTag==='전체'?S.shopPlaces:S.shopPlaces.filter(p=>p.tag===curShopTag)).filter(matchShop);
  fitPoints(shopMap,listed.filter(p=>p.lat!=null),14);
};
const refitFood=()=>{
  const listed=(curFoodCat==='전체'?S.food:S.food.filter(f=>f.cat===curFoodCat)).filter(matchFood);
  fitPoints(foodMap,listed.filter(f=>f.lat!=null),14);
};
bindSplit('#planSplit','plan',refitPlan);
bindSplit('#shopSplit','shop',refitShop);
bindSplit('#foodSplit','food',refitFood);

/* ---------- 드래그로 순서 바꾸기 ---------- */
/* 목록을 다시 그릴 때마다 불려도 이벤트는 컨테이너당 한 번만 붙여요.
   (예전엔 그릴 때마다 리스너가 쌓여서, 드래그 한 번에 저장·렌더가 기하급수로 늘었어요) */
function makeSortable(container,onReorder){
  if(!container)return;
  container._onReorder=onReorder;
  if(container._sortableBound)return;
  container._sortableBound=true;
  let dragged=null,grabOff=0,curY=0,scrollTimer=null,active=false;

  const cleanup=()=>{
    if(dragged){dragged.style.transform='';dragged.classList.remove('dragging');}
    container.classList.remove('sorting');
    dragged=null;active=false;
    clearInterval(scrollTimer);scrollTimer=null;
  };
  const autoScroll=(y)=>{
    const sc=container.closest('.panel-scroll');
    clearInterval(scrollTimer);
    const top=90,bot=window.innerHeight-120;
    if(y<top||y>bot){
      const dir=y<top?-1:1;
      scrollTimer=setInterval(()=>{
        if(sc)sc.scrollTop+=dir*7;
        else window.scrollBy(0,dir*7);
      },16);
    }
  };
  /* 손가락 위치를 기준으로 자리를 계산해요 (요소 변형에 흔들리지 않게) */
  const place=(y)=>{
    const top=y-grabOff;                                   /* 끌고 있는 카드의 실제 위쪽 위치 */
    const h=dragged.getBoundingClientRect().height;
    const bottom=top+h;
    dragged.style.transform='translateY('+(top-dragged.offsetTop)+'px)';
    for(let guard=0;guard<20;guard++){
      const prev=dragged.previousElementSibling;
      const next=dragged.nextElementSibling;
      let moved=false;
      if(prev&&prev.hasAttribute('data-sort')){
        const pr=prev.getBoundingClientRect();
        if(top<pr.top+pr.height/2){ container.insertBefore(dragged,prev); moved=true; }
      }
      if(!moved&&next&&next.hasAttribute('data-sort')){
        const nr=next.getBoundingClientRect();
        if(bottom>nr.top+nr.height/2){ container.insertBefore(next,dragged); moved=true; }
      }
      if(!moved)break;
      dragged.style.transform='translateY('+(top-dragged.offsetTop)+'px)';
    }
  };
  const onStart=(e,handle)=>{
    const item=handle.closest('[data-sort]');
    if(!item||!container.contains(item))return;
    dragged=item;active=true;
    const y=(e.touches?e.touches[0]:e).clientY;
    grabOff=y-item.getBoundingClientRect().top;   /* 잡은 지점을 그대로 유지 */
    curY=y;
    dragged.classList.add('dragging');
    container.classList.add('sorting');
    dragged.style.transform='translateY(0px)';
    if(navigator.vibrate)navigator.vibrate(12);
  };
  const onMove=(e)=>{
    if(!active||!dragged)return;
    curY=(e.touches?e.touches[0]:e).clientY;
    place(curY);
    autoScroll(curY);
    if(e.cancelable)e.preventDefault();
  };
  const onEnd=()=>{
    if(!active||!dragged){cleanup();return;}
    const order=Array.from(container.querySelectorAll('[data-sort]')).map(el=>+el.dataset.sort);
    cleanup();
    container._onReorder(order);
  };

  container.addEventListener('touchstart',e=>{
    const h=e.target.closest('[data-drag]');
    if(!h)return;
    onStart(e,h);
    if(e.cancelable)e.preventDefault();
  },{passive:false});
  container.addEventListener('touchmove',onMove,{passive:false});
  container.addEventListener('touchend',onEnd,{passive:true});
  container.addEventListener('touchcancel',onEnd,{passive:true});
  container.addEventListener('mousedown',e=>{
    const h=e.target.closest('[data-drag]');
    if(!h)return;
    onStart(e,h);e.preventDefault();
    const mm=ev=>onMove(ev);
    const mu=()=>{document.removeEventListener('mousemove',mm);document.removeEventListener('mouseup',mu);onEnd();};
    document.addEventListener('mousemove',mm);
    document.addEventListener('mouseup',mu);
  });
}
/* 새 순서대로 배열을 다시 정렬해요 */
function applyOrder(arr,order){
  const next=order.map(i=>arr[i]).filter(Boolean);
  if(next.length!==arr.length)return arr.slice();
  return next;
}

/* 손잡이를 누르면 목록을 내렸다 올렸다 할 수 있어요 */
document.querySelectorAll('.panel-grip').forEach(g=>{
  g.onclick=()=>document.body.classList.toggle('panel-down');
});

/* 패널 스와이프: 손가락을 따라 움직이고, 놓으면 가까운 쪽으로 붙어요 */
document.querySelectorAll('.listpanel').forEach(panel=>{
  let startY=0, lastY=0, dragging=false, startedDown=false, moved=false, t0=0;
  const scroller=()=>panel.querySelector('.panel-scroll')||panel;
  const maxShift=()=>Math.max(120,Math.round(window.innerHeight*0.46)-46);

  const canDrag=(target,dy)=>{
    if(!document.body.classList.contains('mapmode'))return false;
    if(target.closest('.panel-grip'))return true;          // 손잡이는 항상 끌림
    const sc=scroller();
    if(startedDown)return true;                             // 접힌 상태면 어디서든 끌어올리기
    if(dy>0&&sc.scrollTop<=0)return true;                   // 맨 위에서 아래로 끌면 내리기
    if(dy<0)return false;                                   // 목록 스크롤은 그대로 두기
    return false;
  };

  panel.addEventListener('touchstart',e=>{
    if(!document.body.classList.contains('mapmode'))return;
    startY=lastY=e.touches[0].clientY;
    startedDown=document.body.classList.contains('panel-down');
    dragging=false;moved=false;t0=Date.now();
    panel.style.transition='none';
  },{passive:true});

  panel.addEventListener('touchmove',e=>{
    if(!document.body.classList.contains('mapmode'))return;
    const y=e.touches[0].clientY;
    const dy=y-startY;
    lastY=y;
    if(!dragging){
      if(Math.abs(dy)<6)return;
      if(!canDrag(e.target,dy))return;
      dragging=true;
    }
    moved=true;
    const base=startedDown?maxShift():0;
    let shift=base+dy;
    if(shift<0)shift=shift*0.25;                            // 위쪽으로는 잘 안 늘어나게
    if(shift>maxShift())shift=maxShift()+(shift-maxShift())*0.25;
    panel.style.transform='translate(-50%,'+shift+'px)';
    if(e.cancelable)e.preventDefault();
  },{passive:false});

  const finish=()=>{
    panel.style.transition='';
    if(!dragging||!moved){ panel.style.transform=''; dragging=false; return; }
    const dy=lastY-startY;
    const fast=(Date.now()-t0)<300&&Math.abs(dy)>40;        // 빠르게 튕기면 방향대로
    const half=maxShift()*0.4;
    let down;
    if(fast)down=dy>0;
    else down=startedDown?(dy>-half):(dy>half);
    document.body.classList.toggle('panel-down',down);
    panel.style.transform='';
    dragging=false;
  };
  panel.addEventListener('touchend',finish,{passive:true});
  panel.addEventListener('touchcancel',finish,{passive:true});
});

/* 다른 탭으로 가면 지도 모드 해제 */
document.querySelectorAll('[data-nav]').forEach(b=>{
  const prev=b.onclick;
  b.onclick=(e)=>{
    if(mapMode&&document.body.dataset.mapmode!==b.dataset.nav){
      document.body.classList.remove('mapmode','panel-down');mapMode=null;
      document.querySelectorAll('.splitbtn').forEach(x=>{x.textContent='⤢';});
    }
    if(prev)prev.call(b,e);
  };
});

/* 쇼핑 지도에 맛집 함께 보기 */
$('#shopFoodToggle').onclick=()=>{
  showFoodOnShop=!showFoodOnShop;
  $('#shopFoodToggle').classList.toggle('on',showFoodOnShop);
  drawShopMap();
  toast(showFoodOnShop?'맛집도 함께 표시해요':'맛집 표시를 껐어요');
};

/* 지도 되돌리기 버튼 */
$('#planRecenter').onclick=()=>fitMap();
$('#shopRecenter').onclick=()=>{
  const listed=(curShopTag==='전체'?S.shopPlaces:S.shopPlaces.filter(p=>p.tag===curShopTag)).filter(matchShop);
  fitPoints(shopMap,listed.filter(p=>p.lat!=null),14);
};
$('#foodRecenter').onclick=()=>{
  const listed=(curFoodCat==='전체'?S.food:S.food.filter(f=>f.cat===curFoodCat)).filter(matchFood);
  fitPoints(foodMap,listed.filter(f=>f.lat!=null),14);
};

/* ---------- 맛집·쇼핑 장소를 일정에 끼워넣기 ---------- */
function addToPlanSheet(src){
  if(src.lat==null){toast('위치 정보가 있어야 일정에 넣을 수 있어요');return;}
  let day=curDay;
  openSheet('일정에 추가',
    '<div style="font-size:13.5px;color:#4E5968;line-height:1.6;padding:0 4px 12px"><b style="color:#191F28">'+esc(src.name)+'</b> 을(를) 어디에 넣을까요?</div>'+
    '<div style="font-size:12.5px;font-weight:700;color:var(--g400);padding:2px 4px 8px">날짜</div>'+
    '<div class="moveday" id="ap-days"></div>'+
    '<div style="font-size:12.5px;font-weight:700;color:var(--g400);padding:8px 4px 8px">순서</div>'+
    '<div id="ap-slots"></div>'+
    '<div class="field" style="margin-top:10px"><span class="lab">시간</span><input id="ap-time" placeholder="예: 13:00 (선택)"></div>');
  const dbox=$('#ap-days'), sbox=$('#ap-slots');
  const drawSlots=()=>{
    const stops=S.days[day].stops;
    sbox.innerHTML='';
    const mk=(pos,label,sub)=>{
      const b=document.createElement('button');
      b.className='slotbtn';
      b.innerHTML='<span style="flex:1;text-align:left">'+label+(sub?'<span style="display:block;font-size:11.5px;color:var(--g400);font-weight:500;margin-top:1px">'+sub+'</span>':'')+'</span><span style="color:var(--blue);font-weight:700">＋</span>';
      b.onclick=()=>doInsert(pos);
      sbox.appendChild(b);
    };
    if(!stops.length){ mk(0,'첫 장소로 추가'); return; }
    mk(0,'맨 앞에 넣기', stops[0].name+' 앞');
    stops.forEach((st,i)=>{
      mk(i+1, (i+1)+'번 다음에 넣기', st.name+(st.time?' ('+st.time+')':''));
    });
  };
  const drawDays=()=>{
    dbox.innerHTML='';
    S.days.forEach((d,i)=>{
      const b=document.createElement('button');
      const dl=dayDateLabel(i);
      b.innerHTML='Day '+(i+1)+(dl?'<span class="dd">'+dl+'</span>':'');
      if(i===day)b.classList.add('on');
      b.onclick=()=>{day=i;drawDays();drawSlots();};
      dbox.appendChild(b);
    });
  };
  const doInsert=(pos)=>{
    const stop={name:src.name,lat:src.lat,lng:src.lng,addr:src.addr||'',pid:src.pid||'',
      gmap:src.gmap||'',gshort:src.gshort||'',
      time:$('#ap-time').value.trim(),
      memo:src.cat||src.tag||''};
    S.days[day].stops.splice(pos,0,stop);
    save();closeSheet();
    curDay=day;renderPlan();fitMap();
    toast('Day '+(day+1)+' '+(pos+1)+'번째에 추가했어요');
  };
  drawDays();drawSlots();
}

/* 홈 화면에 추가하면 주소창 없이 전체화면으로 쓸 수 있어요 */
function isStandalone(){
  return window.navigator.standalone===true||window.matchMedia('(display-mode: standalone)').matches;
}
function maybeSuggestFullscreen(){
  if(isStandalone())return;
  try{ if(localStorage.getItem('tripmate-fs-hint'))return; }catch(e){}
  const iOS=/iPad|iPhone|iPod/.test(navigator.userAgent);
  setTimeout(()=>{
    openSheet('전체화면으로 쓰기',
      '<div style="font-size:13.5px;color:#4E5968;line-height:1.8;padding:0 4px 14px">'+
        '홈 화면에 추가하면 주소창 없이 앱처럼 전체화면으로 쓸 수 있어요.</div>'+
      '<div style="background:var(--g25);border-radius:12px;padding:13px 15px;margin-bottom:14px;font-size:12.5px;color:#8B95A1;line-height:1.9">'+
        (iOS?'1. 사파리 아래쪽 <b style="color:#4E5968">공유 버튼</b> 누르기<br>'+
             '2. <b style="color:#4E5968">홈 화면에 추가</b> 선택<br>'+
             '3. 홈 화면의 트립로그 아이콘으로 열기'
            :'1. 브라우저 <b style="color:#4E5968">메뉴(⋮)</b> 열기<br>'+
             '2. <b style="color:#4E5968">홈 화면에 추가</b> 선택')+
      '</div>'+
      '<button class="btn btn-blue" id="fs-ok">알겠어요</button>'+
      '<button class="btn btn-grey" id="fs-never" style="margin-top:8px">다시 보지 않기</button>');
    $('#fs-ok').onclick=closeSheet;
    $('#fs-never').onclick=()=>{try{localStorage.setItem('tripmate-fs-hint','1');}catch(e){}closeSheet();};
  },1200);
}

/* ---------- 구글 마이맵으로 내보내기 ---------- */
function allPlaces(){
  const out=[];
  S.days.forEach((d,di)=>d.stops.forEach((st,si)=>{
    if(st.lat!=null)out.push({group:'일정 Day '+(di+1),name:st.name,lat:st.lat,lng:st.lng,
      memo:[st.time,st.memo].filter(Boolean).join(' · '),url:mapsUrlFor(st),color:DAY_COLORS[di%DAY_COLORS.length],order:si+1});
  }));
  S.food.forEach(f=>{ if(f.lat!=null)out.push({group:'맛집',name:f.name,lat:f.lat,lng:f.lng,
    memo:[f.cat,f.memo].filter(Boolean).join(' · '),url:mapsUrlFor(f),color:foodStyle(f.cat).color}); });
  S.shopPlaces.forEach(p=>{ if(p.lat!=null)out.push({group:'쇼핑',name:p.name,lat:p.lat,lng:p.lng,
    memo:[p.tag,p.memo].filter(Boolean).join(' · '),url:mapsUrlFor(p),color:tagStyle(p.tag).color}); });
  return out;
}
function xmlEsc(t){return String(t||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));}
function buildKML(places,title){
  const groups={};
  places.forEach(p=>{(groups[p.group]=groups[p.group]||[]).push(p);});
  let k='<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document>';
  k+='<name>'+xmlEsc(title||'트립로그')+'</name>';
  Object.keys(groups).forEach(g=>{
    k+='<Folder><name>'+xmlEsc(g)+'</name>';
    groups[g].forEach(p=>{
      const desc=[p.memo,p.url].filter(Boolean).join('\n');
      k+='<Placemark><name>'+xmlEsc((p.order?p.order+'. ':'')+p.name)+'</name>'+
         (desc?'<description>'+xmlEsc(desc)+'</description>':'')+
         '<Point><coordinates>'+p.lng+','+p.lat+',0</coordinates></Point></Placemark>';
    });
    k+='</Folder>';
  });
  return k+'</Document></kml>';
}
function buildCSV(places){
  const rows=[['이름','분류','위도','경도','메모','구글맵링크']];
  places.forEach(p=>rows.push([p.name,p.group,p.lat,p.lng,p.memo||'',p.url||'']));
  return '\ufeff'+rows.map(r=>r.map(c=>'"'+String(c).replace(/"/g,'""')+'"').join(',')).join('\n');
}
function downloadFile(name,mime,text){
  try{
    const blob=new Blob([text],{type:mime+';charset=utf-8'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url;a.download=name;document.body.appendChild(a);a.click();
    setTimeout(()=>{document.body.removeChild(a);URL.revokeObjectURL(url);},1500);
    return true;
  }catch(e){ return false; }
}
function updateExportCount(){
  const el=$('#exportCount');if(!el)return;
  const n=allPlaces().length;
  el.textContent=n?n+'곳을 구글 마이맵으로 옮길 수 있어요':'위치가 등록된 장소가 아직 없어요';
}
$('#exportBtn').onclick=()=>{
  updateExportCount();
  const places=allPlaces();
  if(!places.length){toast('검색해서 등록한 장소가 있어야 해요');return;}
  const byGroup={};places.forEach(p=>{byGroup[p.group]=(byGroup[p.group]||0)+1;});
  const summary=Object.keys(byGroup).map(g=>g+' '+byGroup[g]+'곳').join(' · ');
  const title=(S.title||'트립로그').trim();
  openSheet('구글 지도로 내보내기',
    '<div style="font-size:13px;color:#6B7684;line-height:1.7;padding:0 4px 12px">'+
      '<b style="color:#191F28">'+esc(summary)+'</b><br>'+
      '구글 지도에는 한 번에 저장하는 기능이 없어서, <b style="color:#191F28">구글 마이맵</b>으로 불러오는 방식이에요. '+
      '만든 지도는 구글 지도 앱의 <b style="color:#191F28">저장됨 → 지도</b>에서 볼 수 있어요.</div>'+
    '<div style="background:var(--g25);border-radius:12px;padding:13px 15px;margin-bottom:14px;font-size:12.5px;color:#8B95A1;line-height:1.8">'+
      '1. 아래 <b style="color:#4E5968">KML 파일 받기</b>를 눌러 저장<br>'+
      '2. <b style="color:#4E5968">google.com/mymaps</b> 접속 → 새 지도 만들기<br>'+
      '3. <b style="color:#4E5968">가져오기</b> → 받은 KML 선택<br>'+
      '4. 구글 지도 앱 → 저장됨 → 지도에서 확인</div>'+
    '<button class="btn btn-blue" id="ex-kml">KML 파일 받기 (마이맵용)</button>'+
    '<button class="btn btn-grey" id="ex-csv" style="margin-top:8px">CSV 파일 받기 (엑셀·시트용)</button>'+
    '<a class="btn btn-grey" id="ex-open" href="https://www.google.com/mymaps" target="_blank" rel="noopener" style="margin-top:8px;text-decoration:none">구글 마이맵 열기</a>');
  const safe=title.replace(/[\\/:*?"<>|]/g,'').slice(0,30)||'트립로그';
  $('#ex-kml').onclick=()=>{
    const ok=downloadFile(safe+'.kml','application/vnd.google-earth.kml+xml',buildKML(places,title));
    toast(ok?'KML을 저장했어요':'저장에 실패했어요');
  };
  $('#ex-csv').onclick=()=>{
    const ok=downloadFile(safe+'.csv','text/csv',buildCSV(places));
    toast(ok?'CSV를 저장했어요':'저장에 실패했어요');
  };
};

/* ---------- 시작 ---------- */
let booted=false;
function boot(){
  $('#tripTitle').value=S.title||'';
  if(booted){ renderPlan();renderFood();renderShop();renderBudget();renderDocs(); return; }
  booted=true;
  loadGmaps();
  renderPlan();renderFood();renderShop();renderBudget();renderDocs();
  addTripSwitcher();
  initShopQuickSearch();
  initListSearches();
  setTimeout(relayout,120);
  setTimeout(relayout,500);
}

(async()=>{
  if(!cloudOn()){ CODE='local'; await load(); boot(); return; }
  initAuthUI();
  loadSession();
  if(session&&session.access_token){
    myName=fromEmail(session.user&&session.user.email);
    try{ await afterLogin(); }
    catch(e){
      /* 인증이 실제로 끊긴 경우에만 로그인 화면으로, 일시적 오류면 유지 */
      const dead=!session||!session.access_token;
      if(dead){ clearSession(); showGate('#authGate'); }
      else { showGate(null); await load(); boot(); toast('연결이 불안정해요. 잠시 후 다시 동기화돼요'); }
    }
  }else{
    showGate('#authGate');
  }
})();
