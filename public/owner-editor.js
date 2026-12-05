(()=> {
"use strict";
const token=sessionStorage.getItem("wasool_owner_token");
if(!token || !new URLSearchParams(location.search).has("ownerEditor")) return;
const headers={"Authorization":"Bearer "+token};
const api=async(path,options={})=>{
 const response=await fetch(path,{...options,headers:{...headers,...(options.headers||{}),"Content-Type":"application/json"}});
 let data={};try{data=await response.json()}catch{}
 if(!response.ok)throw new Error(data.error||"تعذر تنفيذ العملية");
 return data;
};
const keyFor=(el)=>{
 if(el.id)return "#"+CSS.escape(el.id);
 const parts=[];let node=el;
 while(node&&node!==document.body){
  let part=node.tagName.toLowerCase();
  if(node.parentElement){
   const same=[...node.parentElement.children].filter(x=>x.tagName===node.tagName);
   if(same.length>1)part+=":nth-of-type("+(same.indexOf(node)+1)+")";
  }
  parts.unshift(part);node=node.parentElement;
 }
 return "body > "+parts.join(" > ");
};
const style=document.createElement("style");
style.textContent=".wasool-edit-pencil{display:inline-flex!important;align-items:center;justify-content:center;margin-inline:5px;padding:2px 6px;border:1px solid #e8c46b;border-radius:7px;background:#211333;color:#ffd76e;font:700 13px Arial;line-height:1.4;cursor:pointer;vertical-align:middle;z-index:99999}.wasool-editor-banner{position:fixed;z-index:99998;top:8px;left:8px;background:#201333;color:#ffe09a;border:1px solid #d9b45b;border-radius:12px;padding:8px 12px;font:700 12px Tahoma;box-shadow:0 4px 18px #0008}.wasool-editor-banner a{color:#fff;margin-inline-start:8px}";
document.head.append(style);
const banner=document.createElement("div");banner.className="wasool-editor-banner";banner.textContent="وضع تعديل الملك إبراهيم مفعّل";
const back=document.createElement("a");back.href="/owner.html";back.textContent="لوحة التحكم";banner.append(back);document.body.append(banner);
let settings={};
const apply=(el,value)=>{
 if(typeof value.text==="string" && el.children.length===0)el.textContent=value.text;
 if(typeof value.placeholder==="string" && "placeholder" in el)el.placeholder=value.placeholder;
};
const save=async(el,key,value)=>{
 try{await api("/api/owner/content-settings",{method:"PUT",body:JSON.stringify({key,value})});settings[key]=value;apply(el,value);alert("تم حفظ التعديل وظهر في التطبيق.");}
 catch(error){alert(error.message);}
};
const edit=async(el,key)=>{
 const current=settings[key]||{};
 if("placeholder" in el && (el.tagName==="INPUT"||el.tagName==="TEXTAREA")){
  const next=prompt("عدّل النص الإرشادي لهذا الحقل:",current.placeholder??el.placeholder??"");
  if(next!==null)await save(el,key,{...current,placeholder:next});
 }else{
  const next=prompt("عدّل النص الظاهر:",current.text??el.textContent.trim());
  if(next!==null)await save(el,key,{...current,text:next});
 }
};
const scan=()=>{
 const selector="h1,h2,h3,h4,p,span,strong,b,label,a,button,option,li";
 document.querySelectorAll(selector+",input[placeholder],textarea[placeholder]").forEach(el=>{
  if(el.closest(".wasool-editor-banner")||el.classList.contains("wasool-edit-pencil")||el.dataset.wasoolEditorDone)return;
  if(!el.isConnected||el.getClientRects().length===0)return;
  const isField=(el.tagName==="INPUT"||el.tagName==="TEXTAREA");
  if(!isField&&(el.children.length>0||!el.textContent.trim()))return;
  if(el.closest("script,style,svg,template"))return;
  const key=keyFor(el);el.dataset.wasoolEditorDone="1";el.dataset.wasoolEditorKey=key;
  if(settings[key])apply(el,settings[key]);
  const pencil=document.createElement("button");pencil.type="button";pencil.className="wasool-edit-pencil";pencil.textContent="✏️";
  pencil.title="تعديل هذا العنصر — الملك إبراهيم فقط";
  pencil.setAttribute("aria-label","تعديل العنصر");
  pencil.addEventListener("click",event=>{event.preventDefault();event.stopPropagation();edit(el,key);});
  el.insertAdjacentElement("afterend",pencil);
 });
};
(async()=>{
 try{
  await api("/api/owner/me");
  const rows=await api("/api/owner/content-settings");
  rows.forEach(row=>settings[row.setting_key]=row.setting_value||{});
  scan();
  new MutationObserver(()=>scan()).observe(document.body,{childList:true,subtree:true});
 }catch(error){banner.remove();console.warn("Owner editor disabled:",error.message);}
})();
})();