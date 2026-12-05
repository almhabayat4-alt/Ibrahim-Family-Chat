(()=> {
"use strict";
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
(async()=>{
 try{
  const apiBase=window.__WASOOL_API_BASE__||"";
  const response=await fetch(apiBase+"/api/owner/content-settings",{cache:"no-store"});
  if(!response.ok)throw new Error("settings unavailable");
  const rows=await response.json();
  const settings={};rows.forEach(row=>settings[row.setting_key]=row.setting_value||{});
  const scan=()=>document.querySelectorAll("h1,h2,h3,h4,p,span,strong,b,label,a,button,option,li,img,input[placeholder],textarea[placeholder],.you-logo,.council-title").forEach(el=>{
   if(el.closest(".wasool-edit-pencil,.wasool-editor-banner")||el.dataset.wasoolContentApplied)return;
   if(!el.isConnected||el.getClientRects().length===0)return;
   const field=el.tagName==="INPUT"||el.tagName==="TEXTAREA";
   const image=el.tagName==="IMG";
   if(!field&&!image&&el.children.length>0&&el.tagName!=="BUTTON")return;
   if(!field&&!image&&el.children.length===0&&!el.textContent.trim())return;
   if(el.closest("script,style,svg,template"))return;
   const value=settings[keyFor(el)];
   if(value)apply(el,value);
   el.dataset.wasoolContentApplied="1";
  });
  scan();
  new MutationObserver(scan).observe(document.body,{childList:true,subtree:true});
 }catch(error){console.warn("Wasool content settings:",error.message);}
})();
})();
