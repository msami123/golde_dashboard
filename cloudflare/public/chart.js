const periods = [
  ["day","1D","يوم"],["week","1W","أسبوع"],["1","1M","شهر"],["3","3M","ثلاثة أشهر"],
  ["6","6M","ستة أشهر"],["ytd","YTD","منذ بداية العام"],["12","1Y","سنة"],["all","ALL","الكل"]
];
const time = p=>Date.parse(p.date);

// Preserve the original cumulative holdings valued at the current spot price.
// Use the balance brought forward at the start of the selected interval.
export function interval(series,period){
  if(!series.length) return [];
  const end=time(series.at(-1)), cutoff=new Date(end);
  if(period==="all") return series;
  if(period==="day"||period==="week") cutoff.setUTCDate(cutoff.getUTCDate()-(period==="day"?1:7));
  else if(period==="ytd") cutoff.setUTCMonth(0,1);
  else {
    const day=cutoff.getUTCDate();
    cutoff.setUTCDate(1);
    cutoff.setUTCMonth(cutoff.getUTCMonth()-Number(period));
    const lastDay=new Date(Date.UTC(cutoff.getUTCFullYear(),cutoff.getUTCMonth()+1,0)).getUTCDate();
    cutoff.setUTCDate(Math.min(day,lastDay));
  }
  let start=0;
  while(start<series.length&&time(series[start])<cutoff.getTime()) start++;
  const points=series.slice(start);
  if(time(points[0])!==cutoff.getTime()) points.unshift({
    date:cutoff.toISOString().slice(0,10),value:series[start-1]?.value??0,invested:series[start-1]?.invested??0
  });
  return points;
}
function round(n){return Math.round(n*100)/100}
export function graph(series,range,showCost){
  const points=interval(series,range);
  const from=time(points[0]), to=time(points.at(-1));
  let min=Infinity,max=-Infinity;
  for(const p of points){
    min=Math.min(min,p.value,showCost?p.invested:Infinity);
    max=Math.max(max,p.value,showCost?p.invested:0);
  }
  const span=Math.max(max-min,max*.035,1);
  const lo=min-span*.05,hi=max+span*.04;
  const x=p=>round(from===to?396:4+392*(time(p)-from)/(to-from));
  const y=n=>round(192-180*(n-lo)/(hi-lo));
  const path=key=>{
    let d=`M0,${y(points[0][key])}`;
    for(let i=1;i<points.length;i++){
      const a=points[i-1],b=points[i];
      const start=round(Math.max(x(a),x(b)-Math.min(13,(x(b)-x(a))*.42)));
      const mid=round((start+x(b))/2);
      d+=` H${start} C${mid},${y(a[key])} ${mid},${y(b[key])} ${x(b)},${y(b[key])}`;
    }
    return d+` L396,${y(points.at(-1)[key])}`;
  };
  const value=path("value");
  return `<div class="plot secret" dir="ltr" aria-label="تراكم قيمة حصتي بسعر اليوم">
    <svg viewBox="0 0 400 200" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <pattern id="speckle" patternUnits="userSpaceOnUse" width="3" height="3">
          <circle cx="1.5" cy="1.5" r=".62" fill="var(--line)"/>
        </pattern>
        <linearGradient id="fade" x2="0%" y2="100%">
          <stop stop-color="white" stop-opacity=".64"/>
          <stop offset=".76" stop-color="white" stop-opacity="0"/>
        </linearGradient>
        <mask id="fade-mask"><rect width="400" height="200" fill="url(#fade)"/></mask>
      </defs>
      <path d="${value}V200H0Z" fill="url(#speckle)" mask="url(#fade-mask)"/>
      ${showCost?`<path d="${path("invested")}" fill="none" stroke="var(--muted)" stroke-dasharray="5 5" vector-effect="non-scaling-stroke" stroke-width="1.9"/>`:""}
      <path d="${value}" fill="none" stroke="var(--line)" stroke-linejoin="round" vector-effect="non-scaling-stroke" stroke-width="2"/>
    </svg>
    <span class="dot" style="top:${y(points.at(-1).value)/2}%"></span>
    <div class="guide" hidden></div>
    <output dir="rtl" hidden></output>
    <input type="range" min="0" max="${Math.max(1,points.length-1)}" value="${points.length-1}" aria-label="تصفّح تواريخ الشراء">
    <script type="application/json">${JSON.stringify(points.map(p=>({date:p.date,value:p.value,x:x(p)/4}))).replaceAll("<","\\u003c")}</script>
   </div>
   <div class="periods" dir="ltr" role="group" aria-label="الفترة">
     ${periods.map(([key,title,label])=>`<button aria-label="${label}" title="${label}" data-do="period:${key}" aria-pressed="${key===range}"><span>${title}</span></button>`).join("")}
   </div>
   ${showCost?'<div class="chart-note"><span>قيمة حصتي بسعر اليوم</span><span>تكلفة الشراء</span></div>':""}`;
}

export function bindGraph(root,format) {
  const plot=root?.querySelector(".plot");
  if(!plot) return;
  const points=JSON.parse(plot.querySelector("script").textContent);
  const guide=plot.querySelector(".guide"), output=plot.querySelector("output"), control=plot.querySelector("input");
  const first=time(points[0]), days=(time(points.at(-1))-first)/86400000;
  let lastIndex=-1, lastDay=-1, rect;
  function draw(index,day,x){
    // Keep the crosshair with the finger. Reformat only at a day boundary.
    guide.style.transform=`translateX(${x}px)`;
    if(lastIndex!==index || lastDay!==day || output.hidden){
      lastDay=day;lastIndex=index;
      const date=new Date(first+day*86400000).toISOString().slice(0,10);
      output.textContent=format({...points[index],date});
      control.value=index;
      control.setAttribute("aria-valuetext",output.textContent);
      guide.hidden=output.hidden=false;
    }
  }
  function byKey(){
    const i=Math.min(+control.value,points.length-1);
    draw(i,(time(points[i])-first)/86400000,plot.getBoundingClientRect().width*points[i].x/100);
  }
  const hide=()=>{guide.hidden=output.hidden=true};
  function track(e){
    const x=Math.max(0,Math.min(e.clientX-rect.left,rect.width-1));
    const ratio=Math.min(1,Math.max(0,(x/rect.width-.01)/.98));
    const day=Math.round(ratio*days);
    const when=first+day*86400000;
    let a=0,b=points.length-1;
    while(a<b){
      const m=Math.ceil((a+b)/2);
      if(time(points[m])<=when) a=m;
      else b=m-1;
    }
    draw(a,day,x);
  }
  plot.addEventListener("pointerenter",()=>{rect=plot.getBoundingClientRect()});
  plot.addEventListener("pointerdown",e=>{
    rect=plot.getBoundingClientRect();
    plot.setPointerCapture(e.pointerId);
    track(e);
  });
  plot.addEventListener("pointermove",e=>{
    if(plot.hasPointerCapture(e.pointerId)||e.pointerType==="mouse"){
      rect??=plot.getBoundingClientRect();track(e);
    }
  });
  for(const event of ["pointerleave","pointercancel","pointerup","lostpointercapture"]) plot.addEventListener(event,hide);
  control.addEventListener("focus",byKey);
  control.addEventListener("input",byKey);
  control.addEventListener("blur",hide);
}
