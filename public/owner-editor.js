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
  if(node.parentElement){const same=[...node.parentElement.children].filter(x=>x.tagName===node.tagName);if(same.length>1)part+=":nth-of-type("+(same.indexOf(node)+1)+")";}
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
const apply=(el,v)=>{
 if(typeof v.text==="string"&&el.children.length===0)el.textContent=v.text;
 if(typeof v.placeholder==="string"&&"placeholder" in el)el.placeholder=v.placeholder;
 if(typeof v.color==="string")el.style.color=v.color;
 if(typeof v.background==="string")el.style.backgroundColor=v.background;
 if(typeof v.hidden==="boolean")el.style.display=v.hidden?"none":"";
 if(typeof v.alt==="string"&&el.tagName==="IMG")el.alt=v.alt;
 if(typeof v.title==="string")el.title=v.title;
 if(typeof v.ariaLabel==="string")el.setAttribute("aria-label",v.ariaLabel);
 if(typeof v.imageUrl==="string"&&el.tagName==="IMG")el.src=v.imageUrl;
};
const save=async(el,key,value)=>{
 try{await api("/api/owner/content-settings",{method:"PUT",body:JSON.stringify({key,value})});settings[key]={...(settings[key]||{}),...value};apply(el,settings[key]);alert("تم حفظ التعديل.");}
 catch(error){alert(error.message);}
};
const edit=async(el,key)=>{
 const old=settings[key]||{};
 const choice=prompt("اختر نوع التعديل:\n1- النص الظاهر\n2- لون النص\n3- لون الخلفية\n4- إظهار أو إخفاء العنصر\n5- النص الإرشادي للحقل\n6- النص البديل للصورة\n7- عنوان/وصف الزر\n8- رابط الصورة");
 if(choice===null)return;
 let field,value;
 if(choice==="1"&&el.children.length===0){field="text";value=prompt("اكتب النص الجديد:",old.text??el.textContent.trim());}
 else if(choice==="2"){field="color";value=prompt("اكتب لون CSS مثل #d9b45b أو gold:",old.color??getComputedStyle(el).color);}
 else if(choice==="3"){field="background";value=prompt("اكتب لون الخلفية مثل #160b29:",old.background??getComputedStyle(el).backgroundColor);}
 else if(choice==="4"){field="hidden";value=!(old.hidden??false);}
 else if(choice==="5"&&"placeholder" in el){field="placeholder";value=prompt("النص الإرشادي الجديد:",old.placeholder??el.placeholder??"");}
 else if(choice==="6"&&el.tagName==="IMG"){field="alt";value=prompt("الوصف البديل للصورة:",old.alt??el.alt??"");}
 else if(choice==="7"){const label=prompt("عنوان العنصر:",old.title??el.title??"");if(label===null)return;await save(el,key,{title:label});const aria=prompt("وصف قارئ الشاشة (اختياري):",old.ariaLabel??el.getAttribute("aria-label")??"");if(aria!==null)await save(el,key,{ariaLabel:aria});return;}
 else if(choice==="8"&&el.tagName==="IMG"){field="imageUrl";value=prompt("ضع رابط صورة HTTPS:",old.imageUrl??el.src??"");if(value!==null&&!/^https:\/\//i.test(value)){alert("يجب أن يبدأ رابط الصورة بـ HTTPS");return;}}
 else {alert("هذا الخيار غير متاح لهذا العنصر.");return;}
 if(value===null)return;
 if(field==="color"||field==="background"){if(!CSS.supports("color",value)){alert("صيغة اللون غير صحيحة.");return;}}
 await save(el,key,{[field]:value});
};
const scan=()=>{
 document.querySelectorAll("h1,h2,h3,h4,p,span,strong,b,label,a,button,option,li,img,input[placeholder],textarea[placeholder],.you-logo,.council-title").forEach(el=>{
  if(el.closest(".wasool-editor-banner")||el.classList.contains("wasool-edit-pencil")||el.dataset.wasoolEditorDone)return;
  if(!el.isConnected||el.getClientRects().length===0)return;
  const field=el.tagName==="INPUT"||el.tagName==="TEXTAREA";
  const image=el.tagName==="IMG";
  if(!field&&!image&&el.children.length>0&&el.tagName!=="BUTTON")return;
  if(!field&&!image&&el.children.length===0&&!el.textContent.trim())return;
  if(el.closest("script,style,svg,template"))return;
  const key=keyFor(el);el.dataset.wasoolEditorDone="1";el.dataset.wasoolEditorKey=key;
  if(settings[key])apply(el,settings[key]);
  const pencil=document.createElement("button");pencil.type="button";pencil.className="wasool-edit-pencil";pencil.textContent="✏️";
  pencil.title="تعديل العنصر — الملك إبراهيم فقط";pencil.setAttribute("aria-label","تعديل العنصر");
  pencil.addEventListener("click",event=>{event.preventDefault();event.stopPropagation();edit(el,key);});
  el.insertAdjacentElement("afterend",pencil);
 });
};
(async()=>{
 try{await api("/api/owner/me");const rows=await api("/api/owner/content-settings");rows.forEach(row=>settings[row.setting_key]=row.setting_value||{});scan();new MutationObserver(()=>scan()).observe(document.body,{childList:true,subtree:true});}
 catch(error){banner.remove();console.warn("Owner editor disabled:",error.message);}
})();
})();