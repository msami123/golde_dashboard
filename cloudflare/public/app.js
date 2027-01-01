import { sessionClock } from "./session.js";
import { watchForUpdates } from "./updates.js";
import { portfolio, trajectory, forecast } from "./portfolio.js";

const $ = selector => document.querySelector(selector);
const app = $("#app"), tabs = $("#tabs");
import { symbols } from "./icons.js";
document.body.insertAdjacentHTML("afterbegin",`<svg aria-hidden="true" width="0" height="0" style="position:absolute">${symbols}</svg>`);
import { sampleBars } from "./fixtures.js";
import { graph, bindGraph } from "./chart.js";
const localPreview = ["127.0.0.1","localhost","[::1]"].includes(location.hostname);
const isDemo = localPreview && new URLSearchParams(location.search).get("demo")==="1";
if(!isDemo && location.search) history.replaceState(null,"",location.pathname+location.hash);
const timeZone="Asia/Riyadh";
const dayFormat=new Intl.DateTimeFormat("sv-SE",{timeZone});
const riyadhDay=(timestamp=Date.now())=>dayFormat.format(timestamp);
let today=riyadhDay();
const demoAccount={id:1,username:'سارة',is_admin:true};
let currentUser=isDemo?demoAccount:null;
let members=isDemo?[demoAccount,{id:2,username:'ريم'},{id:3,username:'نورة'}]:null;
let bars=isDemo?sampleBars(today):[];
function demoQuote(){
  return {current_gram_price:524.8,current_ounce_price:16323.1,gram_change:6.2,
    change_pct:1.2,fetched_at:today+"T00:00:00+03:00",source:"demo"};
}
let quoteData=isDemo?demoQuote():{};
let price=quoteData.current_gram_price || 0;
let privateMode=!isDemo && history.state?.goldUpdate?.masked===true;
let range=isDemo?"1":"all",showCost=false,shape="",loadingError=false,revision=0;
let {metrics,summary}=portfolio(bars,price);
let filter = "all", search = "", sort = "new", origin = "home";
const demo=isDemo?'<span class="demo">تجريبي</span>':"";
const navigation=[["home","house","الرئيسية"],["bars","search","سجل الذهب"],["edit","plus","إضافة"],["shared","users-round","المشتركة"],["account","user-round","حسابي"]];
const months = "يناير فبراير مارس أبريل مايو يونيو يوليو أغسطس سبتمبر أكتوبر نوفمبر ديسمبر".split(" ");
const esc = x => String(x ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const icon = (id, s=22) => `<svg aria-hidden="true" width="${s}" height="${s}" class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><use href="#i-${id}"></use></svg>`;
const circle = (id, name, act, style="") => `<button type="button" class="circle ${style}" data-do="${act}" aria-label="${name}">${icon(id)}</button>`;
const textBtn = (label, target) => `<a class="link" href="#${target}">${label}${icon("chevron-left",15)}</a>`;

const hidden = text => `<span class="secret">${text}</span>`;
const fmt = (x, d=1, sign=false) => x.toLocaleString("en-US",{minimumFractionDigits:d,maximumFractionDigits:d,signDisplay:sign?"exceptZero":"auto"});
const num = (x,d=1,sign=false) => `<bdi dir="ltr">${fmt(x,d,sign)}</bdi>`;
const money = (x,sign=false)=> `<span class="money">${num(x,Number.isInteger(+x.toFixed(2))?0:2,sign)} <small>ريال</small></span>`;
const weight = x => `${num(x,Number.isInteger(x)?0:1)} <small>جرام</small>`;
const percent = x => `<bdi dir="ltr">${fmt(x,Number.isInteger(x)?0:1)}%</bdi>`;
const change = (x=0) => `<span class="gain ${x<0?"loss":""}" dir="ltr">${fmt(x,1,true)}%</span>`;
const date = x => `${Number(x.slice(-2))} ${months[Number(x.slice(5,7))-1]} ${x.slice(0,4)}`;
const shared = m => m.ownership_percentage<100 || !!m.participants?.length;
const detail = (label,value,kind="") => `<div class="line"><span>${label}</span><strong class="${kind}">${hidden(value)}</strong></div>`;
const heading = (name,button="") => `<div class="section-title"><h2>${name}</h2>${button}</div>`;
const empty = label => `<p class="empty panel">${label}</p>`;
function header(name, {back, add, eye=true}={}) {
  return `<header>${back ? `<a class="circle" href="#${back}" aria-label="رجوع">${icon("chevron-right")}</a>`:""}
  <h1>${name}</h1><div class="tools">
  ${eye ? circle(privateMode?"eye":"eye-off",privateMode?"إظهار القيم":"إخفاء القيم","privacy"):""}
  ${add?circle("plus","إضافة سبيكة","add","primary"):""}</div></header>`;
}
const brand='<a href="#home" class="brand">ذهبك</a>';
const stamp=m=>`<span class="journal-date">${hidden(`<bdi>${Number(m.purchase_date.slice(-2))}</bdi><small>${months[Number(m.purchase_date.slice(5,7))-1]}</small><span class="sr">${m.purchase_date.slice(0,4)}</span>`)}</span>`;

const valuation=(x,sign=false)=>price?money(x,sign):"—";
const currency=(x,d=2,sign=false)=>`<span class="currency" dir="ltr">${icon("saudi-riyal")}<span class="sr">ريال</span>${num(x,d,sign)}</span>`;
const scopeNames=["ذهبي","الفردي","المشترك"];
let scope=0;
function selection(){
  if(!scope) return {summary,metrics};
  return portfolio(bars.filter(b=>shared(b)===(scope===2)),price);
}
function quote() {
  const q=quoteData, timestamp=Date.parse(q.fetched_at);
  const when=Number.isFinite(timestamp)?new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn",{
    day:"numeric",month:"long",hour:"numeric",minute:"2-digit",timeZone,
    year:riyadhDay(timestamp).slice(0,4)===today.slice(0,4)?undefined:"numeric"
  }).format(timestamp):"";
  const label=isDemo?"سعر يومي تجريبي":!price?"سعر يومي":q.stale?"آخر سعر محفوظ":"سعر اليوم المحفوظ";
  return `<section class="quote panel">
    <div class="grow"><h2>سعر جرام الذهب <span>عيار 24</span></h2>
      <div class="today-price">${price?currency(price)+change(q.change_pct):"السعر غير متاح"}</div>
      <div class="sub">${label}${when?` · <time datetime="${esc(q.fetched_at)}" title="بتوقيت الرياض">${esc(when)}</time>`:""}</div></div>
    ${circle("refresh-cw","التحقق من السعر المحفوظ","refresh")}
    ${q.stale?`<p class="warning">${message(q.error)}</p>`:""}</section>`;
}
function balance(s){
  const key=scopeNames[scope], next=scopeNames[(scope+1)%3];
  const total=price||!s.total_grams?currency(s.current_value):weight(s.total_grams);
  const profit=s.profit_loss;
  const showProfit=!!(s.total_cost&&price);
  return `<section class="balance">
    <div class="toolbar">
      <div class="quick"><a href="#account" class="circle" aria-label="حسابي">${icon("circle-user-round",24)}</a>
        <a href="#forecast" class="circle" aria-label="حاسبة الذهب">${icon("calculator",21)}</a></div>
      <h1><button class="scope" data-do="scope" aria-label="${key}، عرض ${next}">${scopeNames.map((name,i)=>i===scope?`<span>${name}</span>`:"<i></i>").join("")}</button></h1>
      <button class="circle comparison" data-do="cost" aria-pressed="${showCost}" aria-label="مقارنة قيمة الذهب بتكلفة الشراء" ${!s.num_bars||!price?"disabled":""}>${icon("chart-no-axes-combined",22)}</button>
    </div>
    <div class="balance-total">
      <div class="amount-line">
        <strong class="total" id="amount" style="--digits:${Math.max(9,fmt(s.current_value,2).length)}">${hidden(total)}</strong>
        ${circle(privateMode?"eye":"eye-off",privateMode?"إظهار القيم":"إخفاء القيم","privacy","eye")}
      </div>
      ${showProfit?`<a class="profit ${profit<0?"loss":""}" href="#analysis">
        ${hidden(`<bdi dir="ltr">${fmt(profit,Number.isInteger(profit)?0:1,true)} (${fmt(s.return_percentage,1,true)}%)</bdi> منذ الشراء`)} ${icon("arrow-left",17)}</a>`:
          `<p class="sub">${!s.num_bars?"لا توجد سبائك هنا بعد":price?"قيمة حصتي":"وزن حصتي"}</p>`}
    </div>
  </section>`;
}
function chart(list){
  if(!list.length) return `<div class="welcome"><h2>${scope?"لا توجد سبائك في هذا القسم":"ابدأ بأول سبيكة"}</h2><p>أضف الوزن والتكلفة لمتابعة قيمة حصتك.</p><a class="btn primary" href="#edit">إضافة سبيكة</a></div>`;
  if(!price) return empty("ستظهر قيمة ذهبك عند توفّر سعر الجرام.");
  return graph(trajectory(list,price,today<list[0].purchase_date?list[0].purchase_date:today),range,showCost);
}
function stats(s){
  return `<div class="stats">
    <a class="panel" href="#bars"><span>وزن حصتي</span><strong>${hidden(weight(s.total_grams))}</strong>
      <div class="sub">${hidden(num(s.num_bars,0))} ${s.num_bars>=3&&s.num_bars<=10?"سبائك":"سبيكة"}</div></a>
    <a class="panel" href="#analysis"><span>تكلفة الشراء</span><strong>${hidden(currency(s.total_cost,Number.isInteger(s.total_cost)?0:1))}</strong>
      <div class="sub">${hidden(money(s.avg_cost_per_gram))} للجرام</div></a>
  </div>`;
}
function home(){
  const {metrics:list,summary:s}=selection();
  const ordered=[...list].sort((a,b)=>b.profit_loss-a.profit_loss);
  return `<div class="overview">
    <div class="primary-column">${balance(s)}<div id="graph">${chart(list)}</div></div>
    <aside>${quote()}${stats(s)}
      ${heading("آخر الإضافات",textBtn("السجل كاملًا","bars"))}${list.length?barRows(list.slice(0,3)):empty("لم تُضف سبائك بعد.")}
      <a class="calc panel" href="#forecast"><div class="grow"><strong>لو تغيّر سعر الذهب؟</strong><div class="sub">جرّب سعرًا آخر واعرف قيمة ذهبك</div></div>${icon("chevron-left",17)}</a></aside>
    <div class="performance">
      ${heading("تفاصيل العائد",`<button data-do="explain" class="link">كيف يُحسب؟ ${icon("info",16)}</button>`)}
      <div class="details panel">${detail("متوسط تكلفة الجرام",money(s.avg_cost_per_gram))}
      ${price?detail("الربح والخسارة",valuation(s.profit_loss,true))+detail("نسبة العائد منذ الشراء",change(s.return_percentage)):""}
      ${price?ordered.filter((_,i,all)=>i===0||i===all.length-1).map((b,i)=>detail((i?"أقل":"أعلى")+" ربح · "+esc(b.bar_type),money(b.profit_loss,true))).join(""):""}
      ${price?detail("سعر الأونصة",money(quoteData.current_ounce_price)):""}</div>
      ${list.length&&price?`<div class="downloads"><button data-do="download:xlsx">${icon("download",17)} Excel</button><button data-do="download:csv">${icon("download",17)} CSV</button></div>`:""}
    </div></div>`;
}

function barRows(rows){
  if(!rows.length) return empty("لا توجد سبائك مطابقة");
  return `<div class="panel rows">${rows.map(m=>`<a class="barrow" href="#detail/${m.id}">
    ${stamp(m)}<div class="grow"><strong>${esc(m.bar_type)}</strong>
    <div class="sub">${shared(m)?hidden(`${weight(m.grams)} · حصتي ${percent(m.ownership_percentage)}`):"ملكية فردية"}</div></div>
    <div class="align-end"><strong>${hidden(weight(m.my_grams))}</strong>
    ${page==="bars"?`<div class="sub">${hidden(valuation(m.current_value))}</div>`:""}</div>
    ${icon("chevron-left",16)}</a>`).join("")}</div>`;
}
function filtered(){
  const list = metrics.filter(m=>(!shape||m.bar_type===shape) && (filter==="all" || (filter==="shared"?shared(m):!shared(m))) &&
    [m.bar_type, m.notes].some(v=>v?.toLowerCase().includes(search.trim().toLowerCase())));
  if(sort!=="new") list.sort((a,b)=>b[sort]-a[sort]);
  return barRows(list);
}
function barList(){
  return header("سجل الذهب",{add:true})+
  `<div class="search"><label>${icon("search",20)}<input type="search" id="search" aria-label="بحث" placeholder="ابحث بالشكل أو الملاحظات" value="${esc(search)}"></label>
    <label class="circle">${icon("arrow-down-up",19)}<select id="sort" aria-label="ترتيب السبائك">${Object.entries({new:"الأحدث",profit_loss:"الأكثر ربحًا",current_value:"الأعلى قيمة",grams:"الأثقل"}).map(([k,v])=>`<option value="${k}" ${sort===k?"selected":""}>${v}</option>`).join("")}</select></label></div>
    <div class="segments">${Object.entries({all:"الكل",mine:"فردية",shared:"مشتركة"}).map(([k,v])=>`<button data-do="filter:${k}" aria-pressed="${filter===k}">${v}</button>`).join("")}</div>
    <label class="types">شكل السبيكة<select id="shape"><option value="">جميع الأشكال</option>${[...new Set(metrics.map(m=>m.bar_type))].map(v=>`<option ${shape===v?"selected":""}>${esc(v)}</option>`).join("")}</select></label>
    <div id="results">${filtered()}</div>`;
}

function sharing(){
  const list = metrics.filter(shared);
  return header("الملكية المشتركة",{add:true})+
    (list.length?list.map(m=>`<section class="panel share">
      <a class="share-title" href="#detail/${m.id}"><div class="grow"><strong>${esc(m.bar_type)}</strong>
      <div class="sub">${hidden(weight(m.grams))} <i>·</i> ${hidden(date(m.purchase_date))}</div></div>${icon("chevron-left",18)}</a>
      <div class="share-summary">
        <div class="share-meta"><div><span>حصتي من الذهب</span><strong>${hidden(weight(m.my_grams))}</strong></div>
        <div class="align-end"><span>قيمة حصتي</span><strong>${hidden(valuation(m.current_value))}</strong></div></div>
        <div class="portions secret" style="--share:${m.ownership_percentage}%"><div></div></div>
        <div class="share-meta labels"><span>حصتي ${hidden(percent(m.ownership_percentage))}</span><span>الباقي ${hidden(percent(100-m.ownership_percentage))}</span></div>
      </div>
      ${m.participants.map(p=>`<details><summary><span class="avatar">${esc(p.participant_name[0])}</span>
        <div class="grow">${esc(p.participant_name)}<div class="sub">${hidden(percent(p.ownership_percentage))} · ${hidden(weight(p.grams))}</div></div>
        <strong>${hidden(valuation(p.current_value))}</strong>${icon("chevron-down",16)}</summary>
        <div class="details">${detail("التكلفة",money(p.cost))}${detail("الربح والخسارة",valuation(p.profit_loss,true))}${detail("العائد",price?change(p.cost?p.profit_loss/p.cost*100:0):"—")}</div></details>`).join("")}
    </section>`).join(""):empty("لا توجد سبائك مشتركة"));
}
function details(m){
  if(!m) return barList();
  return header("تفاصيل السبيكة",{back:origin})+
    `<div class="panel item"><h2>${esc(m.bar_type)}</h2><p>${hidden(date(m.purchase_date))}</p>
      <strong class="total">${hidden(valuation(m.current_value))}</strong>${price?hidden(change(m.return_percentage)):""}</div>
    <div class="panel details">${detail("الوزن الكلي",weight(m.grams))}${detail("سعر الشراء الإجمالي",money(m.purchase_price))}
    ${detail("نسبة ملكيتي",percent(m.ownership_percentage))}${detail("وزن حصتي",weight(m.my_grams))}
    ${detail("تكلفة حصتي",money(m.my_cost))}${detail("تكلفة الجرام",money(m.cost_per_gram))}
    ${detail("الربح والخسارة",valuation(m.profit_loss,true))}${m.notes?detail("ملاحظات",esc(m.notes)):""}</div>
    <a href="#edit/${m.id}" class="btn primary">${icon("pencil",18)}تعديل السبيكة</a>
    <button type="button" data-do="delete:${m.id}" class="btn danger">حذف السبيكة</button>`;
}
function projection(price){
  const f = forecast(selection().summary,price);
  return detail("قيمة المحفظة",money(f.portfolio_value))+detail("الربح والخسارة",money(f.profit,true))+detail("نسبة العائد",change(f.return_percentage));
}
function scenarios() {
  return header("حاسبة الذهب",{back:"home"})+
    `<h2>كم تصبح قيمة ${scope?"الذهب "+scopeNames[scope]:"ذهبي"}؟</h2><p>اختر سعرًا افتراضيًا للجرام بالريال.</p>
    <div class="segments">${[price||550,600,650].map((p,i)=>`<button data-do="scenario:${p}" aria-pressed="${i===0}">${i||!price?p:"السعر المحفوظ"}</button>`).join("")}</div>
    <label class="field">سعر الجرام<input id="custom" type="number" min="0.1" step="0.1" inputmode="decimal" value="${price||550}"></label>
    <div class="panel details" id="projection">${projection(price||550)}</div>`;
}
const input = (label,id,value,type="text",attrs="") => `<label class="field">${label}<input name="${id}" value="${esc(value)}" type="${type}" ${attrs} required></label>`;
function person(p={}) {
  return `<div class="person">${input("الاسم","person",p.participant_name,"text",'maxlength="100"')}
    ${input("النسبة ٪","portion",p.ownership_percentage,"number",'min="0" max="100" step="any" inputmode="decimal"')}
    ${circle("x","إزالة مشارك","remove")}</div>`;
}
function edit(b){
  const current = b||{purchase_date:riyadhDay(), grams:5, ownership_percentage:100,participants:[]};
  return header(b?"تعديل السبيكة":"إضافة سبيكة",{back:b?"detail/"+b.id:origin,eye:false})+
  `<form method="post" id="editor" data-id="${b?.id||""}" autocomplete="off">
    ${input("شكل السبيكة","bar_type",current.bar_type,"text",'placeholder="مثلاً سبيكة سويسرية" maxlength="100"')}
    <div class="pair">${input("تاريخ الشراء","purchase_date",current.purchase_date,"date",'dir="ltr"')}
    ${input("الوزن بالجرام","grams",current.grams,"number",'min="0.1" step="any" inputmode="decimal"')}</div>
    ${input("سعر الشراء الإجمالي (ر.س)","purchase_price",current.purchase_price,"number",'min="0.01" placeholder="0.0" step="any" inputmode="decimal"')}
    ${input("نسبة ملكيتي ٪","ownership_percentage",current.ownership_percentage,"number",'min="1" max="100" step="any" inputmode="decimal"')}
    <label class="check">ملكية مشتركة<input id="split" type="checkbox" ${current.participants.length?"checked":""}></label>
    <fieldset id="people" ${current.participants.length?"":"disabled hidden"}>
      <p>أدخل جميع الحصص بما فيها حصتك. المجموع 100٪.</p>
      <div id="members">${current.participants.length?current.participants.map(person).join(""):person({participant_name:"أنا",ownership_percentage:50})+person({ownership_percentage:50})}</div>
      <button type="button" class="link" data-do="person">${icon("circle-plus",18)}إضافة مشارك</button>
    </fieldset>
    <label class="field">ملاحظات<textarea name="notes" rows="2" maxlength="500">${esc(current.notes)}</textarea></label>
    <p id="error" role="alert"></p>
    <button class="primary btn">حفظ السبيكة</button><p class="footnote">${isDemo?"الحفظ مؤقت في النسخة التجريبية.":""}</p>
  </form>`;
}
async function save(form) {
  const data = new FormData(form);
  const id = +form.dataset.id || Math.max(0,...bars.map(b=>b.id)) + 1;
  const portions = data.getAll("portion");
  const participants = data.getAll("person").map((name,i)=>({participant_name:name.trim(),ownership_percentage:+portions[i]}));
  const bar = { id, bar_type:data.get("bar_type").trim(),purchase_date:data.get("purchase_date"),
    grams:+data.get("grams"), purchase_price:+data.get("purchase_price"), ownership_percentage:+data.get("ownership_percentage"),
    notes:data.get("notes").trim(), participants };
  if(!bar.bar_type || participants.some(p=>!p.participant_name)) return $("#error").textContent="أكمل الأسماء المطلوبة.";
  if($("#split").checked && Math.abs(portions.reduce((sum,n)=>sum+Number(n),0)-100)>.01) {
    return $("#error").textContent="يجب أن يكون مجموع النسب 100٪.";
  }
  const saved=isDemo ? bar : (await api(form.dataset.id?'bars/'+id:'bars',form.dataset.id?'PUT':'POST',bar)).bar;
  bars=[saved,...bars.filter(b=>b.id!==saved.id)].sort((a,b)=>b.purchase_date.localeCompare(a.purchase_date));
  search=""; shape=""; filter="all"; sort="new";
  location.hash="bars"; notify(isDemo?"تم الحفظ في المعاينة":"تم حفظ السبيكة");
}
const row = (img,title,path)=>`<a class="line" href="#${path}">${icon(img,21)}<div class="grow">${title}</div>${icon("chevron-left",17)}</a>`;
function account() {
  const u=currentUser;
  return header("حسابي",{back:"home",eye:false})+`<div class="panel profile"><span class="avatar">${esc(u.username[0])}</span>
    <div class="grow"><h2>${esc(u.username)}</h2><span class="sub">${u.is_admin?"مدير الحساب":"مستخدم"}</span></div>${demo}</div>
    ${heading("إعدادات الحساب")}
    <div class="panel details">${u.is_admin?row("users-round","إدارة المستخدمين","users")+row("link","مشاركة رابط الدخول","invite"):""}
    ${!isDemo?row("lock-keyhole","تغيير كلمة المرور","password"):""}
    <button class="line" data-do="privacy">${icon("eye-off",21)}<div class="grow">إخفاء القيم</div><span>${privateMode?"مفعّل":"متوقف"}</span></button></div>
    ${heading("المحفظة")}<div class="panel details">${row("calculator","حاسبة الذهب","forecast")}
    ${row("chart-line","تفاصيل الأداء","analysis")}
    ${!isDemo && u.is_admin && quoteData.usage?detail("طلبات السعر هذا الشهر",num(quoteData.usage.month_total,0)+" / 100"):""}</div>
    <button class="btn danger" data-do="logout">${icon("log-out",19)}${isDemo?"الخروج من التجربة":"تسجيل الخروج"}</button>
    ${isDemo?'<p class="footnote">هذه محفظة تجريبية. لا تُحفظ تعديلاتك بعد إعادة التحميل.</p>':""}`;
}
function credentials(name,label,mode,value=""){
  const password=mode!=="username";
  return `<label class="field">${label}<span>${icon(password?"lock-keyhole":"user-round",19)}
    <input type="${password?"password":"text"}" name="${name}" value="${esc(value)}" dir="auto"
      autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="${isDemo?"off":mode}"
      ${name==="username"?'maxlength="100"':""} ${mode==="new-password"?'minlength="6"':""} ${isDemo?"readonly":""} required>
    ${password&&!isDemo?circle("eye","إظهار كلمة المرور","reveal"):""}</span></label>`;
}
const submit = title=>`<p id="error" role="alert"></p><button class="btn primary">${title}</button>`;
function login(){
  return `<div class="login">
    <div class="login-heading"><span class="brand">ذهبك</span></div>
    <div class="login-body"><h1>تسجيل الدخول</h1><p>سجلّك الشخصي لكل ما تملك من الذهب.</p>
    <form method="post" id="login">${credentials("username","اسم المستخدم","username",isDemo?"sara_demo":"")}
    ${credentials("password","كلمة المرور","current-password",isDemo?"demoonly":"")}
    ${submit("تسجيل الدخول")}</form>
    ${isDemo?'<p class="footnote">بيانات تجريبية فقط</p>':localPreview?'<a class="btn secondary" href="./?demo=1#home">استكشاف نسخة تجريبية</a>':'<p class="footnote">تنتهي الجلسة بعد 30 دقيقة من تسجيل الدخول.</p>'}
    </div></div>`;
}
function users(){
  return header("إدارة المستخدمين",{back:"account",eye:false})+
    `<section class="panel details">${members?members.map(u=>`<div class="line"><b class="avatar">${esc(u.username[0])}</b>
    <div class="grow">${esc(u.username)}${u.id===currentUser.id?" (أنت)":""}</div><span>${u.is_admin?"مدير":"مستخدم"}</span>${u.id!==currentUser.id?circle('trash-2','حذف المستخدم','removeUser:'+u.id,'danger'):""}</div>`).join(""):"<p>تحميل المستخدمين…</p>"}</section>
    <a class="btn primary" href="#newUser">${icon("user-round-plus",20)}إضافة مستخدم جديد</a>
    <a class="btn secondary" href="#invite">${icon("link",20)}مشاركة رابط الدخول</a>`;
}
function newUser(){
  return header("إضافة مستخدم",{back:"users",eye:false})+
    `<form method="post" id="newUser">${credentials("username","اسم المستخدم","username",isDemo?"demo_guest":"")}
      ${credentials("password","كلمة المرور","new-password",isDemo?"demoonly":"")}
      <label class="check">صلاحيات المدير<input type="checkbox" name="is_admin"></label>
      ${submit(isDemo?"تجربة إضافة مستخدم":"إنشاء الحساب")}
      <p class="footnote">${isDemo?"لن يُنشأ حساب فعلي في التجربة.":"بعد إنشاء الحساب يمكنك مشاركة رابط الدخول."}</p></form>`;
}
function password(){
  return header("تغيير كلمة المرور",{back:"account",eye:false})+
    `<form method="post" id="password">${credentials("current_password","كلمة المرور الحالية","current-password")}
    ${credentials("new_password","كلمة المرور الجديدة","new-password")}
    ${credentials("confirm","تأكيد كلمة المرور","new-password")}${submit("تحديث كلمة المرور")}</form>`;
}
const loginLink = location.origin + "/#login";
function invite(){
  return header("رابط الدخول",{back:"users",eye:false})+
    `<section class="item panel"><span class="avatar">${icon("link",28)}</span><h2>مشاركة رابط الدخول</h2>
    <p>يفتح الرابط صفحة تسجيل الدخول. كل شخص يدخل ببيانات حسابه.</p>
    ${localPreview?`<p class="footnote">هذه معاينة محلية. شارك رابط الدخول من التطبيق المنشور.</p><a class="btn primary" href="./?demo=1#login">معاينة صفحة الدخول</a>`:
    `<p dir="ltr">${esc(loginLink)}</p><button class="btn primary" data-do="share">${icon("share-2",19)}مشاركة الرابط</button><button class="btn secondary" data-do="copy">نسخ الرابط</button>`}</section>`;
}
function analysis(){
  return header(scope?"أداء الذهب "+scopeNames[scope]:"تفاصيل الأداء",{back:"home"})+
    `<p>يمثّل كل تاريخٍ مجموعة السبائك التي اشتريتها حتى ذلك اليوم. نحسب قيمة حصتك من وزنها بآخر سعر محفوظ للجرام، ونقارنها بما دفعته. يُحدَّث السعر مرة يوميًا بتوقيت الرياض. الرسم لا يعرض أسعار السوق السابقة.</p>
      ${heading("الربح والخسارة لكل سبيكة")}
      <div class="details">${(scope?selection().metrics:metrics).map(m=>`<a class="line" href="#detail/${m.id}"><div class="grow">${esc(m.bar_type)}<div class="sub">${hidden(date(m.purchase_date))}</div></div><b class="${m.profit_loss<0?"negative":"positive"}">${hidden(valuation(m.profit_loss,true))}</b>${icon("chevron-left",16)}</a>`).join("")}</div>`;
}

const routes={home,bars:barList,shared:sharing,account,users,newUser,invite,login,password,analysis,forecast:scenarios,
  detail:id=>details(metrics.find(m=>m.id===id)),edit:id=>edit(bars.find(m=>m.id===id))};
const errors={
 invalid_credentials:"تحقق من اسم المستخدم وكلمة المرور.",unauthorized:"انتهت الجلسة، سجّل دخولك مجددًا.",
 forbidden:"لا تملك صلاحية تنفيذ هذا الإجراء.",invalid_username:"أدخل اسم مستخدم صالحًا.",
 invalid_bar:"تحقق من تاريخ الشراء والوزن وسعر السبيكة.",participants_sum_error:"يجب أن يكون مجموع الحصص 100٪.",
 username_taken:"اسم المستخدم مسجّل.",password_too_short:"استخدم 6 أحرف على الأقل.",password_too_long:"كلمة المرور طويلة جدًا.",
 too_many_attempts:"محاولات كثيرة. انتظر 15 دقيقة وحاول مجددًا.",not_found:"هذا السجل غير موجود.",
 missing_key:"مفتاح الأسعار غير مهيأ.",invalid_key:"تعذّر توثيق خدمة الأسعار.",quota_exceeded:"تم بلوغ حد تحديثات الأسعار.",
 refresh_pending:"يجري حفظ سعر اليوم. تحقّق مجددًا بعد قليل.",network_error:"تعذّر التحقّق من سعر اليوم.",
 invalid_response:"تعذّر الحصول على سعر اليوم.",
 unavailable:"تعذّر الاتصال بالخادم. أعد المحاولة.",invalid_request:"تحقق من البيانات المدخلة."
};
const message=key=>errors[key]||"تعذّر إكمال الطلب. حاول مجددًا.";
let page,toast,started=false;
function notify(text){
 clearTimeout(toast);
 $("#notice").textContent=text;
 toast=setTimeout(()=>$("#notice").textContent="",3000);
}
const expiry = sessionClock(() => lockScreen(errors.unauthorized));
const changes = !isDemo && "BroadcastChannel" in window ? new BroadcastChannel("gold-auth") : null;
let validating = false;
let updates, busyActions = 0;
function updateBlocked(){
 return !started || validating || busyActions>0 || document.body.hasAttribute("data-locked") ||
   document.activeElement?.matches("input,textarea,select") || !!app.querySelector("[data-dirty]");
}
function clearData(){
 revision++;
 expiry.clear();
 currentUser=null; bars=[]; members=null; quoteData={}; price=0; privateMode=false;
 ({metrics,summary}=portfolio([],0));
 search="";shape="";filter="all";scope=0;showCost=false;range="all";sort="new";loadingError=false;
 origin="home";
 clearTimeout(toast);
 $("#notice").textContent="";
}
function lockScreen(reason=""){
 clearData();
 validating=false;
 document.body.removeAttribute("data-locked");
 history.replaceState(null,"","/#login");
 render();
 if(reason) notify(reason);
}
if(changes) changes.onmessage=()=>{
 if(currentUser) lockScreen("تغيّرت الجلسة في نافذة أخرى. سجّل دخولك مجددًا.");
};
async function api(path,method="GET",data) {
 if(isDemo) throw new Error("unavailable");
 if(!expiry.check()) throw new Error("unauthorized");
 const version=revision;
 const response=await fetch("/api/"+path,{method,cache:"no-store",credentials:"same-origin",
   redirect:"error",headers:data?{"Content-Type":"application/json"}:{},body:data?JSON.stringify(data):undefined});
 const received=performance.now();
 const result=await response.json();
 if(version!==revision || !expiry.check()) throw new Error("unauthorized");
 if(!response.ok){
   if(response.status===401 && currentUser) lockScreen(errors.unauthorized);
   throw new Error(result.error || "unavailable");
 }
 if((path==="login" || path==="session") && result.user && !expiry.accept(result,received)){
   if(currentUser) lockScreen(errors.unauthorized);
   throw new Error("unauthorized");
 }
 return result;
}
function coverPrivatePage(){
 if(!isDemo && currentUser) document.body.dataset.locked="";
}
async function resume(){
 if(document.hidden || !expiry.check() || validating) return;
 if(isDemo || !currentUser || !document.body.hasAttribute("data-locked")) return checkDay();
 const version=revision;
 validating=true;
 try{
   const {user}=await api("session");
   if(version!==revision) return;
   if(!user || user.id!==currentUser.id || user.is_admin!==currentUser.is_admin){
     return lockScreen(errors.unauthorized);
   }
   document.body.removeAttribute("data-locked");
   checkDay();
 }catch{
   if(version===revision) lockScreen("تعذّر التحقّق من الجلسة. سجّل دخولك مجددًا.");
 }finally{
   if(version===revision) validating=false;
   updates?.retry();
 }
}
async function readQuote(){
 if(isDemo) return demoQuote();
 try{
   const q=await api("price");
   const stamp=Date.parse(q.fetched_at);
   if(!q.error && (q.stale||!Number.isFinite(stamp)||riyadhDay(stamp)!==today)){
     return {...q,stale:true,error:"invalid_response"};
   }
   return q;
 }catch{
   return {...quoteData,error:"network_error",stale:true};
 }
}
async function loadData() {
 today=riyadhDay();
 const version=revision;
 try{
   const [data,q]=await Promise.all([api("bars"),readQuote()]);
   if(version!==revision) return;
   bars=data.bars; quoteData=q; price=q.current_gram_price||0; loadingError=false;
 } catch { if(version===revision) loadingError=true; }
}
async function start(){
 if(!isDemo && location.hash!=="#login"){
   const version=revision;
   try {
     const {user}=await api("session");
     if(version===revision && location.hash!=="#login"){
       currentUser=user;
       if(currentUser) await loadData();
     }else expiry.clear();
   } catch { if(version===revision) loadingError=true; }
 }
 started=true;
 render();
 if(document.hidden) coverPrivatePage();
}
function bindChart(){
 bindGraph($("#graph"),p=>privateMode?"••••":date(p.date)+" · "+fmt(p.value,2)+" ر.س");
}
function render(top=true){
 if(!started || !expiry.check()) return;
 const [name,id]=location.hash.slice(1).split("/");
 if(["home","bars","shared","analysis"].includes(page)) origin=page;
 page=Object.hasOwn(routes,name)?name:"home";
 if(!currentUser){
   page="login";
   if(location.hash!=="#login") history.replaceState(null,"","/#login");
 }else if(page==="login"&&!isDemo) return lockScreen();
 if(["users","newUser","invite"].includes(page)&&!currentUser?.is_admin) page="account";
 if(isDemo&&page==="password") page="account";
 if(privateMode&&page==="edit"&&id){page="bars";notify("أظهر القيم أولًا لتعديل السبيكة.")}
 ({metrics,summary}=portfolio(bars,price));
 document.body.classList.toggle("private",privateMode);
 document.body.dataset.view=page;
 const navPage=({detail:origin,forecast:"home",analysis:"home",users:"account",password:"account",newUser:"account",invite:"account"})[page]||page;
 const nav=navigation.map(([id,glyph,name])=>`<a href="#${id}" data-tab="${id}" ${id===navPage?'aria-current="page"':""} aria-label="${name}" title="${name}">${icon(glyph,23)}<span>${name}</span></a>`).join("");
 const loginPage=page==="login";
 tabs.hidden=loginPage || ["detail","edit"].includes(page) || loadingError;
 tabs.innerHTML=loginPage?"":nav;
 tabs.querySelector('[data-tab=account]')?.remove();
 $("#mast").innerHTML=loginPage?"":`<div class="mast-inner">${brand}<nav>${nav}</nav>
 <div class="mast-tools"><a href="#edit" class="add-desktop primary">${icon("plus",17)}إضافة سبيكة</a>
 <a class="account-link" href="#account" aria-label="حسابي">${icon("circle-user-round",24)}</a></div></div>`;
 app.innerHTML=loadingError?`<div class="welcome"><h1>تعذّر فتح محفظتك</h1><p>تحقق من الاتصال ثم حاول مجددًا.</p><button class="btn primary" data-do="retry">إعادة المحاولة</button>${currentUser?'<button class="btn" data-do="logout">تسجيل الخروج</button>':'<a class="btn" href="/#login">تسجيل الدخول</a>'}</div>`:routes[page](+id);
 if(page==="home"&&!loadingError) bindChart();
 if(page==="users"&&!members&&!loadingError){
   api("users").then(result=>{members=result.users;if(page==="users") render(false)})
    .catch(e=>{if(page==="users" && currentUser?.is_admin) app.innerHTML=header("المستخدمون",{back:"account",eye:false})+empty(message(e.message))});
 }
 if(parent!==window)parent.postMessage({goldPreview:true,page},location.origin);
 if(top) window.scrollTo(0,0);
 updates?.retry();
}
async function refresh(silent=false){
 const version=revision,previousDay=today;
 today=riyadhDay();
 const q=await readQuote();
 if(version!==revision) return;
 const changed=previousDay!==today || q.fetched_at!==quoteData.fetched_at ||
   q.error!==quoteData.error || q.stale!==quoteData.stale || q.current_gram_price!==price;
 quoteData=q;
 price=q.current_gram_price||0;
 if(changed){
   // Preserve in-progress edits, calculator entries and search focus on resume.
   const {scrollX,scrollY}=window;
   if(page==="bars"){
     ({metrics,summary}=portfolio(bars,price));
     $("#results").innerHTML=filtered();
   }else if(page==="forecast"){
     const preset=$(".segments button");
     preset.dataset.do="scenario:"+(price||550);
     preset.textContent=price?"السعر المحفوظ":"550";
     preset.setAttribute("aria-pressed",Number($("#custom").value)===(price||550));
   }else if(["home","shared","analysis","detail","account"].includes(page)){
     const offset=$(".periods")?.scrollLeft;
     render(false);
     if(offset!=null && $(".periods")) $(".periods").scrollLeft=offset;
   }
   if(scrollY!==window.scrollY || scrollX!==window.scrollX) window.scrollTo(scrollX,scrollY);
 }
 if(!silent) notify(q.error?message(q.error):isDemo?"السعر التجريبي ثابت طوال اليوم.":"يُحفظ سعر الذهب مرة يوميًا بتوقيت الرياض.");
}
function checkDay(){
 if(started && currentUser && !loadingError && !document.hidden && today!==riyadhDay() && !app.querySelector("form")) refresh(true);
}
async function handle(el,op,key){
 switch(op) {
    case "privacy":
      privateMode=!privateMode;
      document.body.classList.toggle("private",privateMode);
      if(page==="account") el.querySelector("span").textContent=privateMode?"مفعّل":"متوقف";
      else {
        el.setAttribute("aria-label",privateMode?"إظهار القيم":"إخفاء القيم");
        el.innerHTML=icon(privateMode?"eye":"eye-off");
      }
      break;
    case "add": location.hash="edit"; break;
    case "filter":
      filter=key;
      app.querySelectorAll(".segments button").forEach(b=>b.setAttribute("aria-pressed",b===el));
      $("#results").innerHTML=filtered(); break;
    case "scenario":
      $("#custom").value=key;
      $("#custom").dispatchEvent(new Event("input",{bubbles:true})); break;
    case "refresh":await refresh();break;
    case "scope":
      scope=(scope+1)%3;
      render(false);
      $(".scope").focus({preventScroll:true});
      break;
    case "period": case "cost": {
      if(op==="period")range=key;else showCost=!showCost;
      const periods=$(".periods"), offset=periods.scrollLeft;
      $("#graph").innerHTML=chart(selection().metrics);
      $(".periods").scrollLeft=offset;
      bindChart();
      $(".comparison").setAttribute("aria-pressed",String(showCost));
      if(op==="period") $(".periods [aria-pressed=true]").focus({preventScroll:true});
      break;
    }
    case "delete":
      if(confirm("حذف هذه السبيكة وجميع الحصص المرتبطة بها؟")){
        if(!isDemo) await api("bars/"+key,"DELETE");
        bars=bars.filter(b=>b.id!==+key);
        shape=""; location.hash="bars";notify("تم حذف السبيكة");
      }
      break;
    case "person": $("#members").insertAdjacentHTML("beforeend",person()); break;
    case "remove": el.closest(".person").remove(); break;
    case "explain":location.hash="analysis";break;
    case "download":
      if(!privateMode&&metrics.length&&price){
         const mod=await import("./export.js");
         if(!privateMode&&page==="home")mod.downloadPortfolio(selection().metrics,key);
      }
      break;
    case "reveal":{
      const field=el.parentElement.querySelector("input");
      const show=field.type==="password";
      field.type=show?"text":"password";
      el.innerHTML=icon(show?"eye-off":"eye",19);
      el.setAttribute("aria-label",show?"إخفاء كلمة المرور":"إظهار كلمة المرور");break;
    }
    case "removeUser":
      if(confirm("حذف المستخدم "+members.find(u=>u.id===+key)?.username+" وجميع سبائكه نهائيًا؟")){
        if(!isDemo)await api("users/"+key,"DELETE");
        members=members.filter(u=>u.id!==+key);render(false);
      }break;
    case "share":
      if(navigator.share){await navigator.share({title:"ذهبك",url:loginLink});break}
    case "copy":await navigator.clipboard.writeText(loginLink);notify("نُسخ رابط الدخول");break;
    case "retry":location.reload();break;
    case "logout":
      if(isDemo){location.href="./#login";break}
      try { await api("logout","POST"); }
      finally { changes?.postMessage("logout"); lockScreen(); }
      break;
 }
}
app.addEventListener("click",async event=>{
 const el=event.target.closest("[data-do]");
 if(!el||el.dataset.busy) return;
 el.dataset.busy="1";
 if(["person","remove"].includes(el.dataset.do)) el.closest("form").dataset.dirty="";
 busyActions++;
 try{await handle(el,...el.dataset.do.split(":"))}catch(e){if(e.name!=="AbortError")notify(message(e.message))}
 finally{delete el.dataset.busy;busyActions--;updates?.retry()}
});
app.addEventListener("focusout",()=>queueMicrotask(()=>updates?.retry()));
app.addEventListener("input",({target})=>{
  if(target.form) target.form.dataset.dirty="";
  if(target.id==="custom" || target.id==="search") target.toggleAttribute("data-dirty",target.value!==target.defaultValue);
  if(target.id==="custom"){
    const value=Number(target.value);
    app.querySelectorAll(".segments button").forEach(btn=>btn.setAttribute("aria-pressed",btn.dataset.do==="scenario:"+value));
    $("#projection").innerHTML=value>0 && Number.isFinite(value)?projection(value):"<p>أدخل سعرًا أكبر من صفر.</p>";
  }
  if(target.id==="search"){ search=target.value; $("#results").innerHTML=filtered(); }
  if(target.id==="split"){
    $("#people").disabled=$("#people").hidden=!target.checked;
    if(target.checked && !$("#members").children.length) $("#members").innerHTML=person();
  }
});
app.addEventListener("change",({target})=>{
  if(target.form) target.form.dataset.dirty="";
  if(target.id==="sort"){ sort=target.value; $("#results").innerHTML=filtered(); }
  if(target.id==="shape"){ shape=target.value; $("#results").innerHTML=filtered(); }
});

app.addEventListener("submit",async event=>{
 event.preventDefault();
 const form=event.target, button=form.querySelector("button.primary"), error=form.querySelector("#error");
 if(button.disabled) return;
 const data=Object.fromEntries(new FormData(form));
 const text=button.textContent;
 button.disabled=true;button.textContent="لحظة…";error.textContent="";
 busyActions++;
 try{
   if(form.id==="editor") return await save(form);
   if(form.id==="login"){
     if(!isDemo){
       currentUser=(await api("login","POST",data)).user;
       changes?.postMessage("login");
       await loadData();
       if(!currentUser || !expiry.check()) return;
       history.replaceState(null,"","/#home");
     }else location.hash="home";
     render();
     if(document.hidden) coverPrivatePage();
   }else if(form.id==="newUser"){
     data.is_admin=data.is_admin==="on";
     if(!isDemo){await api("users","POST",data);members=null}
     else if(!members.some(m=>m.username===data.username)) members.push({id:4,username:data.username,is_admin:data.is_admin});
     location.hash="invite";notify(isDemo?"إضافة تجريبية فقط":"تم إنشاء الحساب");
   }else if(form.id==="password"){
     if(data.new_password!==data.confirm){error.textContent="كلمتا المرور غير متطابقتين.";return}
     delete data.confirm;
     await api("password","POST",data);
     changes?.postMessage("password");
     location.hash="account";notify("تم تحديث كلمة المرور");
   }
 }catch(e){
   error.textContent=message(e.message);
   if(!error.isConnected) notify(error.textContent);
 }finally{button.disabled=false;button.textContent=text;busyActions--;updates?.retry()}
});
window.addEventListener("hashchange",()=>{render();checkDay()});
document.addEventListener("visibilitychange",()=>document.hidden?coverPrivatePage():resume());
window.addEventListener("pagehide",coverPrivatePage);
window.addEventListener("pageshow",resume);
window.addEventListener("focus",resume);
for(const name of ["pointerdown","keydown","submit","click"]){
 document.addEventListener(name,event=>{
   if(!expiry.check()){
     event.preventDefault();
     event.stopImmediatePropagation();
   }
 },true);
}
history.scrollRestoration="manual";
if(!isDemo && window===parent){
 updates=watchForUpdates({blocked:updateBlocked,masked:()=>privateMode});
}
start();
