const views = {
  screens: [["home","الرئيسية"],["bars","سجل الذهب"],["shared","الملكية المشتركة"]],
  more: [["edit","إضافة سبيكة"],["detail/1","تفاصيل السبيكة"],["forecast","حاسبة الذهب"]],
  manage: [["login","الدخول"],["account","حسابي"],["users","إدارة المستخدمين"]]
};
function show(group){
  if(!Object.hasOwn(views,group)) group="screens";
  const phones=document.getElementById("phones");
  phones.replaceChildren();
  document.querySelectorAll("nav button").forEach(btn=>btn.setAttribute("aria-pressed",btn.dataset.mode===group));
  for(const [screen,label] of views[group]){
    const fragment=document.getElementById("mock").content.cloneNode(true);
    const phone=fragment.querySelector(".phone"), frame=fragment.querySelector("iframe");
    fragment.querySelector("h2").textContent=label;
    phone.dataset.screen=screen;
    frame.title=label;
    frame.src=`./?demo=1#${screen}`;
    phones.append(fragment);
  }
}
document.querySelector("nav").onclick=e=>{
  const target = e.target.closest("button");
  if(target) location.hash=target.dataset.mode;
};
window.addEventListener("hashchange",()=>show(location.hash.slice(1)));
window.addEventListener("message",e=>{
  if(e.origin!==location.origin || !e.data?.goldPreview) return;
  const frame=Array.from(document.querySelectorAll("iframe")).find(f=>f.contentWindow===e.source);
  if(frame){

    frame.parentElement.dataset.screen=e.data.page;
  }
});
if (!["localhost","127.0.0.1","[::1]"].includes(location.hostname)) location.replace("/#login");
else show(location.hash.slice(1));
