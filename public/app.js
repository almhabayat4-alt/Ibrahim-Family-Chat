(() => {
"use strict";
const $ = id => document.getElementById(id);
const state = {token:localStorage.getItem("ipf_token")||"", me:null, users:[], friends:[], requests:[], socket:null, privatePeer:null, activeCall:null, room:null, roomKind:null, generalLoaded:false, voiceVideoRequested:false, councilGame:null,seenCallIds:new Set(),notificationUnread:0};
if($("callPanel")&&$("callPanel").parentElement!==document.body)document.body.appendChild($("callPanel"));
let authMode = "login";
window.appState = state;
const esc = v => String(v==null?"":v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const toast = msg => {const el=$("toast");const value=String(msg||"");el.textContent=value;el.classList.remove("hidden","toast-success","toast-error","toast-info");el.classList.add(/رفض|تعذر|فشل|خطأ|انتهت صلاحية/.test(value)?"toast-error":/قبول|نجاح|تم تفعيل|تم إرسال|تم حفظ/.test(value)?"toast-success":"toast-info");clearTimeout(window.__toastTimer);window.__toastTimer=setTimeout(()=>el.classList.add("hidden"),3800);};
const API_BASE = window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() ? "https://ibrahim-family-chat.onrender.com" : "";
window.__WASOOL_API_BASE__ = API_BASE;
const resolveApiUrl = url => (url.startsWith("http://") || url.startsWith("https://")) ? url : API_BASE + url;
const api = async (url,opts={}) => {const headers=Object.assign({},opts.headers||{});if(state.token)headers.Authorization="Bearer "+state.token;if(opts.body && !(opts.body instanceof FormData))headers["Content-Type"]="application/json";const res=await fetch(resolveApiUrl(url),Object.assign({},opts,{headers}));const data=await res.json().catch(()=>({}));if(!res.ok){const error=new Error(data.error||"تعذر تنفيذ الطلب");error.status=res.status;throw error;}return data;};
const initials = s => String(s||"?").trim().slice(0,1).toUpperCase();
const avatarMarkup = u => u && u.avatar ? '<div class="avatar"><img src="'+esc(u.avatar)+'" alt="'+esc(u.username)+'"></div>' : '<div class="avatar">'+esc(initials(u && u.username))+'</div>';
const time = v => {try{return new Date(v||Date.now()).toLocaleTimeString("ar-SA",{hour:"2-digit",minute:"2-digit"});}catch{return "";}};
function renderHeaderAvatar(){const box=$("headerAvatar");if(box)box.innerHTML=state.me&&state.me.avatar?'<img src="'+esc(state.me.avatar)+'" alt="الصورة الشخصية">':"👤";}
 function showView(name,options={}){if(!["home","general","friends","requests","calls","profile","members","blocked","voice","privacy"].includes(name))name="friends";const previous=state.view||"home";if(state.privatePeer){state.privatePeer=null;$("friendsView").classList.remove("private-chat-open");showFriendsList();if(window.history){window.history.replaceState({wasoolApp:true,view:previous},"",window.location.href);}}document.querySelectorAll(".view").forEach(x=>x.classList.add("hidden"));const v=$(name+"View");if(v)v.classList.remove("hidden");document.querySelectorAll("[data-view]").forEach(b=>b.classList.toggle("active",b.dataset.view===name));state.view=name;if(!options.skipHistory&&previous!==name&&window.history){window.history.pushState({wasoolApp:true,view:name},"",window.location.href);}if(name==="friends"||name==="requests")loadFriends();if(name==="general"){loadGeneral();}if(name==="profile")loadProfile();if(name==="voice")renderVoiceProfileCard();if(name==="calls")loadCallFriends();if(name==="members")loadMembers();if(name==="privacy")loadPrivacy();}
window.setView=showView;
if(window.history){window.history.replaceState({wasoolApp:true,view:"home"},"",window.location.href);}
window.addEventListener("popstate",event=>{if(state.privatePeer){window.closePrivate({fromPop:true});return;}const target=event.state&&event.state.wasoolApp&&event.state.view?event.state.view:"home";showView(target,{skipHistory:true});});
document.addEventListener("click",event=>{const button=event.target.closest("[data-view]");if(!button)return;event.preventDefault();showView(button.dataset.view);});
function messageNode(m){const mine=String(m.senderId||m.sender_id)===String(state.me&&state.me.id);const el=document.createElement("div");el.className="msg "+(mine?"mine":"other");let body=m.deletedForEveryone?'<span class="deleted-message">تم حذف هذه الرسالة</span>':esc(m.message||"");if(!m.deletedForEveryone&&m.mediaUrl){if((m.mediaType||"").startsWith("video"))body+='<video class="chat-image" controls playsinline src="'+esc(m.mediaUrl)+'"></video>';else body+='<img class="chat-image" loading="lazy" src="'+esc(m.mediaUrl)+'" alt="مرفق">';}const status=m.readAt?"read":m.deliveredAt?"delivered":"sent";el.innerHTML='<div class="bubble">'+(!mine?'<div class="msgname">'+esc(m.senderName||"عضو")+'</div>':"")+'<div>'+body+'</div><div class="msg-meta"><span class="msgtime">'+time(m.createdAt)+'</span>'+(mine?'<span class="msg-status '+status+'" aria-label="'+(status==="read"?"تمت القراءة":status==="delivered"?"تم الاستلام":"تم الإرسال")+'">'+(status==="sent"?"✓":"✓✓")+'</span>':"")+'</div></div>';return el;}
function updateMessageReceipt(messageIds,status){(messageIds||[]).forEach(id=>{const el=$("privateMessages")?.querySelector('[data-message-id="'+CSS.escape(String(id))+'"] .msg-status');if(!el)return;el.classList.remove("sent","delivered","read");el.classList.add(status);el.textContent=status==="sent"?"✓":"✓✓";el.setAttribute("aria-label",status==="read"?"تمت القراءة":status==="delivered"?"تم الاستلام":"تم الإرسال");});}
function markPrivateRead(peerId){if(!peerId||!state.socket||!state.socket.connected)return;state.socket.emit("private:read",{peerId:String(peerId)});}
function appendMessage(m,box,forceBottom=false){if(!box)return null;if(m.id&&box.querySelector('[data-message-id="'+CSS.escape(String(m.id))+'"]'))return null;const nearBottom=box.scrollHeight-box.scrollTop-box.clientHeight<96;const el=messageNode(m);if(m.id)el.dataset.messageId=m.id;box.appendChild(el);if(forceBottom||nearBottom)requestAnimationFrame(()=>{box.scrollTop=box.scrollHeight;});return el;}
function renderMessages(items,box){if(!box)return;box.innerHTML="";(items||[]).forEach(m=>appendMessage(m,box));requestAnimationFrame(()=>{box.scrollTop=box.scrollHeight;});}
 function updateNotificationBadge(count){state.notificationUnread=Math.max(0,Number(count)||0);const badge=$("notificationBadge"),bell=$("notificationBell");if(badge){badge.textContent=state.notificationUnread>99?"99+":String(state.notificationUnread);badge.classList.toggle("hidden",state.notificationUnread===0);}if(bell)bell.setAttribute("aria-label",state.notificationUnread?"الإشعارات، "+state.notificationUnread+" غير مقروء":"الإشعارات");}
 async function loadNotificationInbox(show=false){try{const data=await api("/api/notifications");const items=Array.isArray(data.items)?data.items:[];updateNotificationBadge(data.unread);const box=$("notificationList");if(box){box.replaceChildren();if(!items.length){box.innerHTML='<div class="notification-empty">ما عندك إشعارات حالياً</div>';}else{items.forEach(item=>{const button=document.createElement("button");button.type="button";button.className="notification-item"+(item.read_at?"":" unread");button.dataset.notificationId=item.id;button.dataset.kind=item.kind||"";button.dataset.senderId=item.sender_id||"";button.innerHTML='<span class="notification-item-icon">'+(item.kind==="message"?"💬":item.kind==="owner"?"👑":"🔔")+'</span><span class="notification-item-copy"><strong>'+esc(item.title||"إشعار جديد")+'</strong><span>'+esc(item.body||"")+'</span><small>'+esc(item.sender_name||"وصل للاتصالات")+' · '+time(item.created_at)+'</small></span>'+(item.read_at?"":'<i class="notification-unread-dot"></i>');box.append(button);});}}if(show){const modal=$("notificationInboxModal");if(modal)modal.classList.remove("hidden");}}catch(error){console.warn("Notification inbox:",error);if(show)toast(error.message||"تعذر تحميل الإشعارات");}}
 const notificationBell=$("notificationBell");if(notificationBell)notificationBell.addEventListener("click",()=>loadNotificationInbox(true));
 const notificationModal=$("notificationInboxModal");if(notificationModal){$("closeNotificationInbox").addEventListener("click",()=>notificationModal.classList.add("hidden"));notificationModal.addEventListener("click",event=>{if(event.target===notificationModal)notificationModal.classList.add("hidden");});$("markAllNotificationsRead").addEventListener("click",async()=>{try{await api("/api/notifications/read-all",{method:"PATCH"});await loadNotificationInbox(true);}catch(error){toast(error.message);}});$("notificationList").addEventListener("click",async event=>{const item=event.target.closest("[data-notification-id]");if(!item)return;const id=item.dataset.notificationId,senderId=item.dataset.senderId,kind=item.dataset.kind;try{await api("/api/notifications/"+encodeURIComponent(id)+"/read",{method:"PATCH"});await loadNotificationInbox(false);notificationModal.classList.add("hidden");if(kind==="message"&&senderId&&window.openWasoolPrivateChat)await window.openWasoolPrivateChat(senderId);else toast("تم فتح الإشعار");}catch(error){toast(error.message||"تعذر فتح الإشعار");}});}
 
function fitChatViewport(){const height=window.visualViewport?window.visualViewport.height:window.innerHeight;document.documentElement.style.setProperty("--wasool-viewport-height",Math.round(height)+"px");}
fitChatViewport();window.addEventListener("resize",fitChatViewport);if(window.visualViewport){window.visualViewport.addEventListener("resize",fitChatViewport);window.visualViewport.addEventListener("scroll",fitChatViewport);}
async function loadGeneral(){try{const items=await api("/api/room-messages?limit=150");renderMessages(items,$("generalMessages"));state.generalLoaded=true;}catch(e){const box=$("generalMessages");if(box&&!box.children.length)box.innerHTML='<div class="empty">تعذر تحميل رسائل المجموعة. تحقق من الاتصال ثم أعد المحاولة.</div>';toast(e.message);}}

async function uploadChatFile(file){
  if(!file)throw new Error("اختر صورة أو فيديو أولاً");
  try{
    const form=new FormData();form.append("file",file);
    const result=await api("/api/upload",{method:"POST",body:form});
    if(!result.url)throw new Error("لم يرجع الخادم رابط الملف");
    return {mediaUrl:result.url,mediaPublicId:result.publicId,mediaType:file.type};
  }catch(error){
    if(!file.type.startsWith("image/"))throw new Error(error.message==="خدمة رفع الملفات غير مهيأة"?"رفع الفيديو غير مفعّل حالياً؛ يلزم إعداد التخزين السحابي على الخادم":error.message||"تعذر رفع الفيديو");
    const data=await resizeImageFile(file,1280,.72);
    return {mediaUrl:data,mediaPublicId:null,mediaType:"image/jpeg"};
  }
}
function setupMedia(prefix,formId,inputId,sendFn,boxId){
  const input=$(inputId),preview=$(prefix+"Preview"),form=$(formId),box=$(boxId),textInput=$(prefix+"Input");
  let selected=null,previewUrl=null,busy=false;
  if(textInput&&textInput.tagName==="TEXTAREA"){
    const resize=()=>{textInput.style.height="auto";textInput.style.height=Math.min(textInput.scrollHeight,128)+"px";};
    textInput.addEventListener("input",resize);
    textInput.addEventListener("keydown",event=>{if(event.key==="Enter"&&!event.shiftKey&&!event.isComposing){event.preventDefault();form.requestSubmit();}});
    resize();
  }
  document.querySelectorAll('[data-media-pick="'+prefix+'"]').forEach(button=>{
    button.addEventListener("click",()=>{
      input.accept=button.dataset.kind==="video"?"video/mp4,video/webm,video/quicktime":"image/*";
      input.click();
    });
  });
  input.addEventListener("change",()=>{
    selected=input.files&&input.files[0]||null;
    if(previewUrl){URL.revokeObjectURL(previewUrl);previewUrl=null;}
    if(!selected){preview.innerHTML="";preview.classList.add("hidden");return;}
    previewUrl=URL.createObjectURL(selected);
    const mediaPreview=selected.type.startsWith("video")
      ?'<video controls playsinline muted src="'+previewUrl+'"></video>'
      :'<img loading="lazy" src="'+previewUrl+'" alt="معاينة الصورة">';
    preview.innerHTML='<div class="media-preview-card">'+mediaPreview+'<div><strong>'+esc(selected.name)+'</strong><small>جاهز للإرسال</small></div><button type="button" class="media-clear" aria-label="إلغاء المرفق">×</button></div>';
    preview.classList.remove("hidden");
    const clear=preview.querySelector(".media-clear");
    clear.addEventListener("click",()=>{
      selected=null;input.value="";
      if(previewUrl)URL.revokeObjectURL(previewUrl);
      previewUrl=null;preview.innerHTML="";preview.classList.add("hidden");
    });
  });
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    if(busy)return;
    const message=textInput.value.trim();
    if(!message&&!selected)return;
    busy=true;
    const submit=form.querySelector('button[type="submit"]')||form.querySelector("button");
    if(submit)submit.disabled=true;
    try{
      const media=selected?await uploadChatFile(selected):null;
      const result=await sendFn(message,media);
      if(result.message)appendMessage(result.message,box,true);
      textInput.value="";if(textInput.tagName==="TEXTAREA")textInput.style.height="auto";
      selected=null;input.value="";
      if(previewUrl)URL.revokeObjectURL(previewUrl);
      previewUrl=null;preview.innerHTML="";preview.classList.add("hidden");
    }catch(error){toast(error.message||"تعذر إرسال الرسالة");}
    finally{busy=false;if(submit)submit.disabled=false;textInput.focus();}
  });
  const bgButton=$(prefix+"BgBtn");
  if(bgButton&&prefix==="general")bgButton.onclick=()=>{
    const url=prompt("ألصق رابط صورة الخلفية (https://)");
    if(!url)return;
    if(!/^https:\/\//i.test(url))return toast("أدخل رابط https صحيح");
    box.style.backgroundImage='linear-gradient(#080b18bb,#080b18bb),url("'+url.replace(/["\\]/g,"")+'")';
    box.style.backgroundSize="cover";box.style.backgroundPosition="center";
    localStorage.setItem("ipf_bg_"+prefix,url);
  };
  const saved=localStorage.getItem("ipf_bg_"+prefix);
  if(saved&&prefix==="general"){
    box.style.backgroundImage='linear-gradient(#080b18bb,#080b18bb),url("'+saved.replace(/["\\]/g,"")+'")';
    box.style.backgroundSize="cover";box.style.backgroundPosition="center";
  }
}

function connectSocket(){if(!window.io)return toast("تعذر تحميل اتصال الشات");if(state.socket)state.socket.disconnect();state.socket=io(API_BASE || window.location.origin,{auth:{token:state.token}});state.socket.on("connect",()=>{$("connectionState").textContent="متصل";state.socket.emit("council:game:get");if(state.token)loadPendingCalls();});state.socket.on("disconnect",()=>{$("connectionState").textContent="غير متصل";});state.socket.on("private:pending-delivery",payload=>{(payload&&payload.messageIds||[]).forEach(messageId=>state.socket.emit("private:delivered",{messageId}));});state.socket.on("family:new-message",m=>{if(m&&String(m.senderId||m.sender_id)!==String(state.me&&state.me.id))playNotificationTone();appendMessage(m,$("generalMessages"));});state.socket.on("family:history-cleared-by-owner",()=>{$("generalMessages").innerHTML="";});state.socket.on("council:game:state",game=>{state.councilGame=game;renderCouncilGame(game);});state.socket.on("private:new-message",m=>{const incoming=state.me&&String(m.receiverId)===String(state.me.id);const open=incoming&&state.view==="friends"&&!document.hidden&&state.privatePeer&&String(state.privatePeer.id)===String(m.senderId)&&!$("privatePanel").classList.contains("hidden");if(incoming){state.socket.emit("private:delivered",{messageId:m.id});if(open)markPrivateRead(m.senderId);else playNotificationTone();loadNotificationInbox(false);}if(state.privatePeer&&(String(m.senderId)===String(state.privatePeer.id)||String(m.receiverId)===String(state.privatePeer.id)))appendMessage(m,$("privateMessages"));if(incoming&&!open)toast("رسالة جديدة من "+(m.senderName||"عضو"));});state.socket.on("private:receipt",payload=>{if(payload&&payload.messageIds)updateMessageReceipt(payload.messageIds,payload.status||"delivered");});state.socket.on("private:history-cleared",payload=>{if(state.privatePeer&&payload&&String(payload.peerId)===String(state.privatePeer.id))$("privateMessages").innerHTML="";});state.socket.on("private:message-deleted",payload=>{const el=payload&&$("privateMessages").querySelector('[data-message-id="'+CSS.escape(String(payload.messageId))+'"]');if(el)el.innerHTML='<div class="bubble"><span class="deleted-message">تم حذف هذه الرسالة</span></div>';});state.socket.on("private:message-hidden",payload=>{const el=payload&&$("privateMessages").querySelector('[data-message-id="'+CSS.escape(String(payload.messageId))+'"]');if(el)el.remove();});state.socket.on("owner:direct-messages-cleared",()=>{loadNotificationInbox(false);if(state.privatePeer)$("privateMessages").innerHTML="";});state.socket.on("notifications:refresh",()=>loadNotificationInbox(false));state.socket.on("members:online",m=>{const u=state.users.find(x=>String(x.id)===String(m.userId));if(u)u.online=!!m.online;renderPeople();});state.socket.on("friend:request:new",payload=>notifyFriendRequest(payload||{}));state.socket.on("friend:request:response",payload=>{loadFriends().then(()=>{if(payload&&payload.accepted&&payload.userId){showView("friends");openPrivate(payload.userId);toast("تمت الإضافة المتبادلة — بدأت الدردشة الآن");}});});state.socket.on("call:incoming",payload=>{try{if(!payload||!payload.callerId)throw new Error("بيانات المتصل غير مكتملة");incomingCall(payload);}catch(error){console.error("Incoming call event failed:",error);loadPendingCalls();}});state.socket.on("call:accepted",m=>{if(state.activeCall&&state.activeCall.role==="caller"&&String(m.userId)===String(state.activeCall.peerId))connectCallRoom();});state.socket.on("call:rejected",()=>{stopIncomingRingtone();toast("تم رفض المكالمة");state.activeCall=null;});state.socket.on("call:ended",()=>{stopIncomingRingtone();toast("انتهت المكالمة");leaveRoom(false);});}
function waitForSocketConnection(timeout=15000){if(!state.socket)connectSocket();const socket=state.socket;if(socket.connected)return Promise.resolve();return new Promise((resolve,reject)=>{let settled=false;let timer=null;const finish=(error)=>{if(settled)return;settled=true;if(timer)clearTimeout(timer);socket.off("connect",onConnect);error?reject(error):resolve();};const onConnect=()=>finish();socket.on("connect",onConnect);timer=setTimeout(()=>finish(new Error("تعذر إعادة اتصال التطبيق بالخادم. تأكد من الإنترنت ثم أعد قبول المكالمة")),timeout);if(socket.disconnected&&typeof socket.connect==="function")socket.connect();});}
function renderGeneralPresence(){return;}
function memberBackgroundStyle(u){const value=String(u&&u.background||"");if(!(/^https:\/\//i.test(value)||/^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(value)))return "";const safe=value.replace(/["\\)\s]/g,"");return "background-image:linear-gradient(100deg,rgba(8,8,7,.84),rgba(8,8,7,.68)),url('"+safe+"');background-size:cover;background-position:center;";}
function renderPeople(){const box=$("onlineSidebar");box.innerHTML="";state.users.filter(u=>u.online).slice(0,8).forEach(u=>{const d=document.createElement("div");d.className="person";d.innerHTML=''+avatarMarkup(u)+'<span>'+esc(u.username)+'</span><i class="online"></i>';box.appendChild(d);});if(!box.children.length)box.innerHTML='<div class="muted small">لا يوجد متصلون الآن</div>';}
async function loadMembers(){const list=$("membersList");if(list)list.innerHTML="";const result=$("memberNumberResult");if(result&&!result.innerHTML.trim())result.innerHTML='<div class="empty">اكتب رمز العضوية للعثور على شخص محدد. قائمة الأعضاء مخفية حفاظاً على الخصوصية.</div>';}
function formatMemberCode(value){const digits=String(value||"").trim().toUpperCase().replace(/^LV-/,"");return /^\d{6}$/.test(digits)?"LV-"+digits:"";}
function normalizeMemberNumber(value){const raw=String(value||"").trim().toUpperCase();const digits=raw.replace(/^LV-/,"").replace(/\D/g,"");return "LV-"+digits;}
 async function searchMemberByNumber(){const number=normalizeMemberNumber($("memberNumberSearch").value);if(!/^LV-\d{6}$/.test(number))return toast("اكتب رقم العضوية بالشكل LV-123456");$("memberNumberSearch").value=number;try{const u=await api("/api/members/by-number/"+encodeURIComponent(number));const already=state.friends.some(friend=>String(friend.id)===String(u.id));$("memberNumberResult").innerHTML='<article class="membercard" style="margin-top:10px">'+avatarMarkup(u)+'<div class="info"><strong>'+esc(u.username)+'</strong><span class="muted small">'+esc(formatMemberCode(u.userNumber)||number)+' · '+(u.online?"متصل الآن":"غير متصل")+'</span>'+(already?'<button class="btn primary small" data-open-chat="'+esc(u.id)+'">توجه للدردشة</button>':'<button class="btn primary small member-add-button" data-add-number="'+esc(formatMemberCode(u.userNumber)||number)+'" data-target-id="'+esc(u.id)+'" title="إرسال طلب صداقة">＋</button>')+'</div></article>';}catch(e){$("memberNumberResult").textContent=e.message;}}
$("memberNumberSearchBtn").addEventListener("click",searchMemberByNumber);
$("memberNumberSearch").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();searchMemberByNumber();}});
async function removeFriend(peer){if(!confirm("هل تريد حذف "+peer.username+" من قائمة الأصدقاء؟"))return;try{await api("/api/friends/"+encodeURIComponent(peer.id),{method:"DELETE"});state.friends=state.friends.filter(x=>String(x.id)!==String(peer.id));if(state.privatePeer&&String(state.privatePeer.id)===String(peer.id))window.closePrivate();$("friendProfileModal").classList.add("hidden");renderFriendsFromState();toast("تم حذف الصديق");}catch(e){toast(e.message||"تعذر حذف الصديق");}}
async function blockFriend(peer){if(!confirm("هل تريد حظر "+peer.username+"؟ سيتم إيقاف التواصل وإزالته من الأصدقاء."))return;try{await api("/api/block",{method:"POST",body:JSON.stringify({userId:peer.id})});state.friends=state.friends.filter(x=>String(x.id)!==String(peer.id));if(state.privatePeer&&String(state.privatePeer.id)===String(peer.id))window.closePrivate();$("friendProfileModal").classList.add("hidden");renderFriendsFromState();toast("تم حظر العضو");}catch(e){toast(e.message||"تعذر الحظر");}}
async function deletePrivateHistory(peer){if(!confirm("سيتم حذف سجل المحادثة كاملًا ونهائيًا للطرفين. هل تريد المتابعة؟"))return;try{await api("/api/messages/"+encodeURIComponent(peer.id)+"/history",{method:"DELETE"});if(state.privatePeer&&String(state.privatePeer.id)===String(peer.id))$("privateMessages").innerHTML="";toast("تم حذف سجل المحادثة للطرفين");}catch(e){toast(e.message||"تعذر حذف السجل");}}
async function openFriendProfile(id){let peer=state.friends.find(u=>String(u.id)===String(id))||state.users.find(u=>String(u.id)===String(id));if(!peer){try{peer=await api("/api/members/by-number/"+encodeURIComponent(id));}catch(e){return toast(e.message);}}const content=$("friendProfileContent");content.innerHTML='<div class="friend-profile-cover" style="'+memberBackgroundStyle(peer)+'"></div><div class="friend-profile-main">'+avatarMarkup(peer)+'<h2>'+esc(peer.username)+'</h2><strong class="member-number">'+esc(formatMemberCode(peer.userNumber))+'</strong><p>'+esc(peer.bio||"لا توجد نبذة شخصية")+'</p><div class="feature-actions"><button class="btn primary" id="profileOpenChat" type="button">فتح المحادثة</button><button class="btn" id="profileShowGallery" type="button">الصور المحفوظة</button><button class="btn danger-action" id="profileDeleteFriend" type="button">حذف الصديق</button><button class="btn danger-action" id="profileBlockFriend" type="button">حظر</button><button class="btn danger-action" id="profileDeleteHistory" type="button">حذف الرسائل</button></div></div>'; $("friendProfileModal").classList.remove("hidden");$("profileOpenChat").onclick=()=>{$("friendProfileModal").classList.add("hidden");openPrivate(peer.id);};$("profileShowGallery").onclick=()=>{ $("friendProfileModal").classList.add("hidden");openMediaGallery(peer);};$("profileDeleteFriend").onclick=()=>removeFriend(peer);$("profileBlockFriend").onclick=()=>blockFriend(peer);$("profileDeleteHistory").onclick=()=>deletePrivateHistory(peer);}
async function openMediaGallery(peer){$("galleryTitle").textContent="صور ووسائط "+peer.username;$("mediaGalleryModal").classList.remove("hidden");$("friendMediaGrid").innerHTML='<div class="empty">جاري تحميل الصور…</div>';try{const items=await api("/api/messages/"+encodeURIComponent(peer.id)+"/media");$("friendMediaGrid").innerHTML=items.map(item=>item.mediaType&&item.mediaType.startsWith("video")?'<video controls preload="metadata" src="'+esc(item.mediaUrl)+'"></video>':'<button class="saved-photo" type="button" data-view-image="'+esc(item.mediaUrl)+'"><img loading="lazy" src="'+esc(item.mediaUrl)+'" alt="صورة محفوظة"><small>'+esc(item.senderName)+' · '+time(item.createdAt)+'</small></button>').join("")||'<div class="empty">ما فيه صور محفوظة في هذه المحادثة حتى الآن</div>';}catch(e){$("friendMediaGrid").innerHTML='<div class="empty">'+esc(e.message)+'</div>';}}
$("friendMediaGrid").addEventListener("click",e=>{const b=e.target.closest("[data-view-image]");if(!b)return;$("viewerImage").src=b.dataset.viewImage;$("imageViewerModal").classList.remove("hidden");});
async function openGeneralMediaGallery(){
  $("galleryTitle").textContent="الوسائط المحفوظة — المجموعة العامة";
  $("mediaGalleryModal").classList.remove("hidden");
  $("friendMediaGrid").innerHTML='<div class="empty">جاري تحميل الوسائط…</div>';
  try{
    const items=await api("/api/room-messages/media?limit=100");
    $("friendMediaGrid").innerHTML=items.map(item=>{
      const isVideo=String(item.mediaType||"").startsWith("video");
      return isVideo
        ?'<div class="saved-photo"><video controls playsinline preload="metadata" src="'+esc(item.mediaUrl)+'"></video><small>'+esc(item.senderName||"عضو")+' · '+time(item.createdAt)+'</small></div>'
        :'<button class="saved-photo" type="button" data-view-image="'+esc(item.mediaUrl)+'"><img loading="lazy" src="'+esc(item.mediaUrl)+'" alt="صورة محفوظة"><small>'+esc(item.senderName||"عضو")+' · '+time(item.createdAt)+'</small></button>';
    }).join("")||'<div class="empty">ما فيه صور أو فيديوهات محفوظة في المجموعة العامة حتى الآن</div>';
  }catch(error){$("friendMediaGrid").innerHTML='<div class="empty">'+esc(error.message||"تعذر تحميل الوسائط")+'</div>';}
}

$("closeFriendProfile").onclick=()=>$("friendProfileModal").classList.add("hidden");
$("closeGallery").onclick=()=>$("mediaGalleryModal").classList.add("hidden");
$("closeImageViewer").onclick=()=>$("imageViewerModal").classList.add("hidden");
$("downloadViewerImage").onclick=()=>{const src=$("viewerImage").src;if(!src)return;const a=document.createElement("a");a.href=src;a.download="wasool-photo.jpg";document.body.appendChild(a);a.click();a.remove();};
$("imageViewerModal").addEventListener("click",e=>{if(e.target===$("imageViewerModal"))$("imageViewerModal").classList.add("hidden");});
$("privateHeadProfile").onclick=()=>{if(state.privatePeer)openFriendProfile(state.privatePeer.id);};
$("privateAudioCall").onclick=()=>{if(state.privatePeer)startCall(state.privatePeer.id,"audio",state.privatePeer.username);};
$("privateVideoCall").onclick=()=>{if(state.privatePeer)startCall(state.privatePeer.id,"video",localStorage.getItem("iv_contact_name_"+state.privatePeer.id)||state.privatePeer.username);};
$("callExpand").onclick=()=>{const panel=$("callPanel");panel.classList.toggle("call-expanded");$("callExpand").textContent=panel.classList.contains("call-expanded")?"⤢ تصغير الشاشة":"⛶ تكبير الشاشة";if(panel.classList.contains("call-expanded")&&panel.requestFullscreen)panel.requestFullscreen().catch(()=>{});else if(document.fullscreenElement&&document.exitFullscreen)document.exitFullscreen().catch(()=>{});};
function applyPrivateBackground(){const box=$("privateMessages");if(!box||!state.privatePeer)return;const saved=localStorage.getItem("ipf_bg_private_"+state.privatePeer.id);box.style.backgroundImage=saved?'linear-gradient(#09070bb8,#09070bb8),url("'+saved+'")':"";box.style.backgroundSize="cover";box.style.backgroundPosition="center";}
$("privateBgBtn").onclick=()=>$("privateBgFile").click();
$("privateBgFile").addEventListener("change",async e=>{const file=e.target.files&&e.target.files[0];if(!file||!state.privatePeer)return;try{const data=await resizeImageFile(file,1400,.78);localStorage.setItem("ipf_bg_private_"+state.privatePeer.id,data);applyPrivateBackground();toast("تم تغيير خلفية هذه المحادثة على جهازك");}catch(err){toast(err.message);}e.target.value="";});
function renderFriendRequests(container){
 if(!container)return;
 container.innerHTML=(state.requests||[]).map(r=>{
  const avatar=r.avatar?'<div class="avatar"><img src="'+esc(r.avatar)+'" alt="'+esc(r.username)+'"></div>':'<div class="avatar">'+esc((r.username||"?").slice(0,1))+'</div>';
  return '<article class="glass membercard friend-row">'+avatar+'<div class="info"><strong>'+esc(r.username)+'</strong><span class="muted small">أرسل لك طلب صداقة</span><div class="feature-actions"><button class="btn primary small" data-respond="'+esc(r.id)+'" data-accept="true">قبول</button><button class="btn danger small" data-respond="'+esc(r.id)+'" data-accept="false">رفض</button></div></div></article>';
 }).join("")||'<div class="empty">ما عندك طلبات صداقة جديدة</div>';
}
function renderFriendsFromState(){
 const friends=Array.isArray(state.friends)?state.friends:[];
 const requests=Array.isArray(state.requests)?state.requests:[];
 const q=($("contactSearch")?.value||"").trim().toLowerCase();
 const alias=u=>localStorage.getItem("iv_contact_name_"+u.id)||u.username;
 const visible=friends.filter(u=>!q||alias(u).toLowerCase().includes(q));
 $("contactsCount").textContent=friends.length?friends.length+" جهة اتصال":"";
 const requestsMarkup=requests.length?'<div class="friend-requests-inline"><h3>طلبات الصداقة الواردة ('+requests.length+')</h3>'+requests.map(r=>'<article class="glass membercard friend-row incoming-friend-request">'+(r.avatar?'<div class="avatar"><img src="'+esc(r.avatar)+'" alt="'+esc(r.username)+'"></div>':'<div class="avatar">'+esc((r.username||"?").slice(0,1))+'</div>')+'<div class="info"><strong>'+esc(r.username)+'</strong><span class="muted small">أرسل لك طلب صداقة</span><div class="feature-actions"><button class="btn primary small" data-respond="'+esc(r.id)+'" data-accept="true">قبول</button><button class="btn danger small" data-respond="'+esc(r.id)+'" data-accept="false">رفض</button></div></div></article>').join("")+'</div>':'';
 $("friendsList").innerHTML=requestsMarkup+(visible.map(u=>'<article class="glass membercard friend-row"><button class="friend-avatar-button" data-open-profile="'+esc(u.id)+'" type="button">'+avatarMarkup(u)+'</button><div class="info"><button class="friend-name-button" data-open-profile="'+esc(u.id)+'" type="button">'+esc(alias(u))+'</button><span class="muted small">'+(u.online?"متصل الآن":"غير متصل")+'</span><div class="feature-actions"><button class="btn primary small" data-open-chat="'+esc(u.id)+'">فتح الدردشة</button><button class="btn small" data-rename-contact="'+esc(u.id)+'">تعديل الاسم</button><button class="btn small danger-action" data-delete-friend="'+esc(u.id)+'">حذف الصديق</button><button class="btn small danger-action" data-block-friend="'+esc(u.id)+'">حظر</button><button class="btn small danger-action" data-delete-history="'+esc(u.id)+'">حذف الرسائل</button><button class="btn small" data-call="'+esc(u.id)+'" data-call-type="audio" data-name="'+esc(alias(u))+'">صوت</button><button class="btn small" data-call="'+esc(u.id)+'" data-call-type="video" data-name="'+esc(alias(u))+'">فيديو</button></div></div></article>').join("")||(friends.length?'<div class="empty">لا توجد نتيجة مطابقة</div>':(requests.length?'':'<div class="empty">ما عندك محادثات بعد<br>اضغط ＋ وأضف شخصاً برقم عضويته</div>')));
 renderFriendRequests($("requestsList"));renderFriendRequests($("requestsPageList"));
 const requestsCard=$("requestsCard");if(requestsCard)requestsCard.classList.toggle("hidden",requests.length===0);
 $("friendSidebar").innerHTML="";
 document.querySelectorAll(".request-count").forEach(count=>{count.textContent=requests.length?String(requests.length):"";count.setAttribute("aria-label",requests.length+" طلبات صداقة");count.title=requests.length+" طلبات صداقة";});
}
async function loadFriends(){
 try{
  const [friends,requests]=await Promise.all([api("/api/friends"),api("/api/friends/requests")]);
  state.friends=Array.isArray(friends)?friends:[];state.requests=Array.isArray(requests)?requests:[];
  renderFriendsFromState();
 }catch(e){toast(e.message);}
}
function showFriendsList(){ $("friendsViewHead").classList.remove("hidden");$("friendsList").closest(".glass").classList.remove("hidden"); $("requestsList").closest(".glass").classList.remove("hidden"); $("privatePanel").classList.add("hidden"); }
async function openPrivate(id){const peer=state.friends.find(u=>String(u.id)===String(id));if(!peer)return toast("لازم تقبل طلب الصداقة أولاً عشان تبدأ المحادثة");state.privatePeer=peer;if(window.history)window.history.pushState({wasoolApp:true,view:"friends",privatePeer:String(id)},"",window.location.href);$("friendsView").classList.add("private-chat-open");$("friendsViewHead").classList.add("hidden");$("friendsList").closest(".glass").classList.add("hidden");$("requestsList").closest(".glass").classList.add("hidden");$("privatePanel").classList.remove("hidden");$("privateHeadAvatar").innerHTML=avatarMarkup(peer);$("privateHeadName").textContent=localStorage.getItem("iv_contact_name_"+peer.id)||peer.username;$("privateHeadStatus").textContent=peer.online?"متصل الآن":"غير متصل";$("privateMessages").innerHTML="";applyPrivateBackground();try{const items=await api("/api/messages/"+encodeURIComponent(id));renderMessages(items,$("privateMessages"));items.filter(m=>String(m.receiverId)===String(state.me&&state.me.id)).forEach(m=>state.socket&&state.socket.emit("private:delivered",{messageId:m.id}));markPrivateRead(id);$("privateInput").focus();}catch(e){toast(e.message);}}
window.closePrivate=(options={})=>{state.privatePeer=null;$("friendsView").classList.remove("private-chat-open");showFriendsList();if(!options.fromPop&&window.history&&window.history.state&&window.history.state.privatePeer)window.history.back();};
window.openWasoolPrivateChat=async id=>{if(!state.token){window.__pendingNativeMessage={senderId:id,kind:"message"};return;}showView("home");await loadFriends();await openPrivate(id);};

$("privateBackBtn").addEventListener("click",()=>window.closePrivate());
async function sendGeneral(text,media=null){
  if(!state.socket||!state.socket.connected)throw new Error("اتصال الشات غير جاهز");
  return new Promise((resolve,reject)=>state.socket.emit("family:message",Object.assign({message:text},media||{}),r=>r&&r.success?resolve(r):reject(new Error(r&&r.error||"تعذر إرسال الرسالة"))));
}
async function sendPrivate(text,media=null){
  if(!state.privatePeer)throw new Error("اختر صديقاً أولاً");
  if(!state.socket||!state.socket.connected)throw new Error("اتصال الشات غير جاهز");
  return new Promise((resolve,reject)=>state.socket.emit("private:message",Object.assign({receiverId:state.privatePeer.id,message:text},media||{}),r=>r&&r.success?resolve(r):reject(new Error(r&&r.error||"تعذر إرسال الرسالة"))));
}
setupMedia("general","generalForm","generalFile",sendGeneral,"generalMessages");
setupMedia("private","privateForm","privateFile",sendPrivate,"privateMessages");
$("privateGalleryBtn").addEventListener("click",()=>{if(state.privatePeer)openMediaGallery(state.privatePeer);});
$("generalGalleryBtn").addEventListener("click",openGeneralMediaGallery);
$("contactSearch").addEventListener("input",()=>{if(!state.privatePeer)loadFriends();});
$("friendsList").addEventListener("click",async e=>{const del=e.target.closest("[data-delete-friend]");if(del){const u=state.friends.find(x=>String(x.id)===String(del.dataset.deleteFriend));if(u)await removeFriend(u);return;}const block=e.target.closest("[data-block-friend]");if(block){const u=state.friends.find(x=>String(x.id)===String(block.dataset.blockFriend));if(u)await blockFriend(u);return;}const history=e.target.closest("[data-delete-history]");if(history){const u=state.friends.find(x=>String(x.id)===String(history.dataset.deleteHistory));if(u)await deletePrivateHistory(u);return;}const rename=e.target.closest("[data-rename-contact]");if(rename){const u=state.friends.find(x=>String(x.id)===String(rename.dataset.renameContact));if(!u)return;const current=localStorage.getItem("iv_contact_name_"+u.id)||u.username;const next=prompt("اكتب الاسم الذي تريده لهذا الشخص",current);if(next&&next.trim()){localStorage.setItem("iv_contact_name_"+u.id,next.trim().slice(0,40));loadFriends();}return;}const profile=e.target.closest("[data-open-profile]");if(profile){openFriendProfile(profile.dataset.openProfile);return;}const chat=e.target.closest("[data-open-chat]");if(chat){openPrivate(chat.dataset.openChat);return;}const call=e.target.closest("[data-call]");if(call)startCall(call.dataset.call,call.dataset.callType,call.dataset.name);});
$("friendSidebar").addEventListener("click",e=>{const p=e.target.closest("[data-open-chat]");if(p)openPrivate(p.dataset.openChat);});
$("privateMessages").addEventListener("click",async e=>{const msg=e.target.closest(".msg");if(!msg||!msg.dataset.messageId||!state.privatePeer)return;document.querySelectorAll("#privateMessages .msg.selected").forEach(n=>n.classList.remove("selected"));msg.classList.add("selected");const mine=msg.classList.contains("mine");const choice=prompt(mine?"اختر إجراء الرسالة:\n1- حذف لدي فقط\n2- حذف لدى الجميع":"اختر إجراء الرسالة:\n1- حذف لدي فقط");if(!choice){msg.classList.remove("selected");return;}const scope=choice.trim()==="2"&&mine?"everyone":choice.trim()==="1"?"me":null;if(!scope){msg.classList.remove("selected");return toast("اختيار غير صحيح");}if(scope==="everyone"&&!confirm("هل تريد حذف الرسالة لدى الجميع؟")){msg.classList.remove("selected");return;}try{await api("/api/message/"+encodeURIComponent(msg.dataset.messageId),{method:"DELETE",body:JSON.stringify({scope})});if(scope==="me")msg.remove();else{msg.innerHTML='<div class="bubble"><span class="deleted-message">تم حذف هذه الرسالة</span></div>';msg.classList.remove("selected");}}catch(err){toast(err.message||"تعذر حذف الرسالة");msg.classList.remove("selected");}});

async function respondToFriendRequest(b){
 if(!b||b.disabled)return;
 const accepted=b.dataset.accept==="true",requestId=b.dataset.respond;
 if(!requestId)return;
 const card=b.closest(".friend-row"),buttons=card?Array.from(card.querySelectorAll("button")):[b];
 buttons.forEach(button=>button.disabled=true);b.textContent=accepted?"جارٍ قبول الطلب…":"جارٍ رفض الطلب…";
 try{
  const result=await api("/api/friends/respond",{method:"POST",body:JSON.stringify({requestId,accept:accepted})});
  if(!result||result.success!==true||result.accepted!==accepted)throw new Error("لم يؤكد الخادم تنفيذ طلب الصداقة");
  state.requests=(state.requests||[]).filter(item=>String(item.id)!==String(requestId));
  if(accepted&&result.friend){
   state.friends=state.friends||[];
   if(!state.friends.some(friend=>String(friend.id)===String(result.friend.id)))state.friends.unshift(result.friend);
  }
  renderFriendsFromState();
  if(accepted){showView("friends");toast("تم قبول طلب الصداقة وإضافة الشخص إلى قائمة الأصدقاء");}
  else toast("تم رفض طلب الصداقة");
 }catch(err){
  buttons.forEach(button=>button.disabled=false);b.textContent=accepted?"قبول":"رفض";
  toast(err.message||"تعذر تنفيذ طلب الصداقة");
 }
}
$("requestsList").addEventListener("click",e=>respondToFriendRequest(e.target.closest("[data-respond]")));
$("friendsList").addEventListener("click",e=>{const button=e.target.closest("[data-respond]");if(button)respondToFriendRequest(button);});
$("requestsPageList").addEventListener("click",e=>respondToFriendRequest(e.target.closest("[data-respond]")));
async function sendFriendRequestButton(b){if(!b)return;try{const result=await api("/api/friends/request",{method:"POST",body:JSON.stringify({userId:b.dataset.addFriend})});if(result.accepted){toast("تم قبول طلب الصداقة — توجه للدردشة");await loadFriends();openPrivate(b.dataset.addFriend);}else{toast("تم إرسال طلب الصداقة بنجاح");b.disabled=true;b.textContent="✓ تم الإرسال";}}catch(err){toast(err.message);}}
$("membersList").addEventListener("click",e=>sendFriendRequestButton(e.target.closest("[data-add-friend]")));
$("memberNumberResult").addEventListener("click",async e=>{const add=e.target.closest("[data-add-number]");if(add){try{const result=await api("/api/friends/add-by-number",{method:"POST",body:JSON.stringify({userNumber:add.dataset.addNumber})});if(result.accepted){toast("تم قبول طلب الصداقة — توجه للدردشة");await loadFriends();openPrivate(add.dataset.targetId);}else{toast("تم إرسال طلب الصداقة. بمجرد أن يضيفك الطرف الآخر برمزك ستُفتح الدردشة بينكما.");add.disabled=true;add.textContent="بانتظار الإضافة";}await loadFriends();}catch(err){toast(err.message);}return;}const chat=e.target.closest("[data-open-chat]");if(chat)openPrivate(chat.dataset.openChat);});
$("addFriendBtn").onclick=()=>{showView("members");$("memberNumberSearch").focus();};
$("backToContacts").addEventListener("click",()=>showView("friends"));

async function loadProfile(){try{const u=await api("/api/me");state.me=u;$("myUserNumber").textContent=formatMemberCode(u.userNumber)||"جارٍ تجهيز الرمز";$("accountPasswordStatus").textContent=u.hasPassword?"كلمة المرور مفعّلة — تقدر تسترجع حسابك بها من أي جهاز":"فعّل كلمة مرور لحماية حسابك واسترجاعه عند تغيير الجهاز";$("currentPasswordWrap").classList.toggle("hidden",!u.hasPassword);$("currentPassword").required=!!u.hasPassword;$("myAvatarPreview").innerHTML=u.avatar?'<img src="'+esc(u.avatar)+'" alt="الصورة الشخصية">':"👤";$("profileUsername").value=u.username||"";$("bioText").value=u.bio||"";}catch(e){toast(e.message);}}
function resizeImageFile(file,maxSide=1500,quality=.82){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>{const img=new Image();img.onload=()=>{const scale=Math.min(1,maxSide/Math.max(img.width,img.height));const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(img.width*scale));canvas.height=Math.max(1,Math.round(img.height*scale));canvas.getContext("2d").drawImage(img,0,0,canvas.width,canvas.height);resolve(canvas.toDataURL("image/jpeg",quality));};img.onerror=()=>reject(new Error("تعذر قراءة الصورة"));img.src=reader.result;};reader.onerror=()=>reject(new Error("تعذر تحميل الصورة"));reader.readAsDataURL(file);});}
$("myAvatarButton").addEventListener("click",()=>$("myAvatarFile").click());
$("myAvatarFile").addEventListener("change",async e=>{const file=e.target.files&&e.target.files[0];if(!file)return;if(!file.type.startsWith("image/"))return toast("اختر صورة فقط");if(file.size>12*1024*1024)return toast("اختر صورة حجمها أقل من 12 ميجابايت");try{const avatar=await resizeImageFile(file,640,.82);const updated=await api("/api/profile",{method:"PATCH",body:JSON.stringify({avatar})});state.me=updated;renderHeaderAvatar();$("myAvatarPreview").innerHTML=updated.avatar?'<img src="'+esc(updated.avatar)+'" alt="الصورة الشخصية">':"👤";state.friends=state.friends.map(friend=>({...friend,avatar:updated.avatar}));state.users=state.users.map(member=>String(member.id)===String(updated.id)?{...member,avatar:updated.avatar}:member);if(state.view==="friends")await loadFriends();toast("تم تحديث صورتك، وستظهر عند أصدقائك");}catch(err){toast(err.message||"تعذر حفظ الصورة");}finally{$("myAvatarFile").value="";}});
const profileNotice=(message,type="success")=>{const box=$("profileSaveNotice");if(!box)return;box.textContent=message;box.className="profile-save-notice "+(type==="error"?"error":"success");box.hidden=false;clearTimeout(profileNotice.timer);profileNotice.timer=setTimeout(()=>{box.hidden=true;},5500);};
$("profileForm").addEventListener("submit",async e=>{e.preventDefault();const username=$("profileUsername").value.trim();const bio=$("bioText").value.trim();const button=$("profileSaveButton");if(username.length<3||username.length>24){profileNotice("الاسم يجب أن يكون من 3 إلى 24 حرفاً","error");return;}button.disabled=true;const oldLabel=button.textContent;button.textContent="جارٍ حفظ التغييرات...";profileNotice("جارٍ إرسال التحديث وحفظه...","success");try{const u=await api("/api/profile",{method:"PATCH",body:JSON.stringify({username,bio})});if(!u||!u.id)throw new Error("لم يصل تأكيد الحفظ من الخادم. حاول مرة أخرى.");state.me=u;$("myName").textContent=u.username||username;if(state.socket&&state.socket.connected){state.socket.disconnect();connectSocket();}await loadFriends();await loadProfile();profileNotice("تم تحديث الاسم والوصف الشخصي بنجاح","success");}catch(err){profileNotice(err&&err.message?err.message:"تعذر حفظ التغييرات. حاول مرة أخرى.","error");}finally{button.disabled=false;button.textContent=oldLabel;}});
$("shareUserNumber").addEventListener("click",async()=>{const number=state.me&&state.me.userNumber;if(!number)return toast("رقم العضوية غير جاهز");const code=formatMemberCode(number);const message="أضفني في وصل للاتصالات برمز العضوية: "+code;try{if(navigator.share)await navigator.share({title:"رمز عضويتي في وصل للاتصالات",text:message});else toast(message);}catch(err){if(err.name!=="AbortError")toast("تعذرت مشاركة الرقم");}});
$("accountPasswordForm").addEventListener("submit",async e=>{e.preventDefault();const newPassword=$("newPassword").value,confirmPassword=$("confirmPassword").value;try{await api("/api/account/password",{method:"PATCH",body:JSON.stringify({currentPassword:$("currentPassword").value,newPassword,confirmPassword})});$("currentPassword").value="";$("newPassword").value="";$("confirmPassword").value="";state.me.hasPassword=true;$("accountPasswordStatus").textContent="كلمة المرور مفعّلة — تقدر تسترجع حسابك بها من أي جهاز";$("currentPasswordWrap").classList.remove("hidden");$("currentPassword").required=true;toast("تم حفظ كلمة المرور بشكل آمن");}catch(err){toast(err.message);}});
function base64UrlToBytes(value){const padding="=".repeat((4-value.length%4)%4);const base64=(value+padding).replace(/-/g,"+").replace(/_/g,"/");const raw=atob(base64);const output=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)output[i]=raw.charCodeAt(i);return output;}
let ringtoneAudioContext=null,ringtoneTimer=null;
const callTonePatterns={classic:[523,659,784,659,587,698,880,698],royal:[392,523,659,784,659,523,440,587,698,880],digital:[880,660,990,740,880,660,990,740],bell:[784,988,1175,988,880,1047,1319,1047],pulse:[440,440,587,587,440,440,659,659],soft:[392,494,587,494,392,494,659,587],arcade:[659,784,988,784,659,523,659,784],rise:[392,440,494,587,659,784,880,1047]};
const notificationTonePatterns={pop:[880,1175,0],soft:[523,659],double:[784,0,784],bell:[988,784,0],spark:[1047,1319,1568],drop:[659,523],marimba:[587,784,988],digital:[1175,880,1175]};
function stopIncomingRingtone(){if(ringtoneTimer){clearInterval(ringtoneTimer);ringtoneTimer=null;}stopNativeCallService();}
function playToneSequence(notes,kind="notification"){
 const AudioCtx=window.AudioContext||window.webkitAudioContext;if(!AudioCtx)return;
 try{if(!ringtoneAudioContext)ringtoneAudioContext=new AudioCtx();const ctx=ringtoneAudioContext;if(ctx.state==="suspended")ctx.resume().catch(()=>{});const isCall=kind==="call",step=isCall ? 0.19 : 0.13,duration=isCall ? 0.34 : 0.12;
  notes.forEach((frequency,index)=>{if(!frequency)return;const start=ctx.currentTime+index*step;[[1,.10],[2,.018]].forEach(([ratio,volume])=>{const osc=ctx.createOscillator(),gain=ctx.createGain();osc.type=isCall?"sine":"triangle";osc.frequency.setValueAtTime(frequency*ratio,start);gain.gain.setValueAtTime(.0001,start);gain.gain.exponentialRampToValueAtTime(volume,start+.01);gain.gain.exponentialRampToValueAtTime(.0001,start+duration);osc.connect(gain);gain.connect(ctx.destination);osc.start(start);osc.stop(start+duration+.02);});});
 }catch(error){console.warn("Tone playback failed:",error);}
}
function playRingtoneBurst(){const key=localStorage.getItem("ipf_ringtone")||"classic";playToneSequence(callTonePatterns[key]||callTonePatterns.classic,"call");}
function playNotificationTone(){const key=localStorage.getItem("ipf_notification_tone")||"pop";playToneSequence(notificationTonePatterns[key]||notificationTonePatterns.pop,"notification");}
let lastFriendRequestSoundAt=0;
function notifyFriendRequest(payload){const now=Date.now();if(now-lastFriendRequestSoundAt>1200){lastFriendRequestSoundAt=now;playNotificationTone();}loadFriends();const sender=payload&&(payload.username||payload.senderName);toast(sender?"وصلك طلب صداقة من "+sender:"وصلك طلب صداقة جديد");}
function startIncomingRingtone(){stopIncomingRingtone();const box=$("incomingCall");if(window.WasoolCallService&&typeof window.WasoolCallService.startCall==="function"){window.WasoolCallService.startCall({callType:"incoming",peerName:box&&box.dataset.name||"مكالمة واردة"}).catch(error=>console.warn("Native incoming ringtone:",error));}playRingtoneBurst();ringtoneTimer=setInterval(()=>{const current=$("incomingCall");if(!current||current.classList.contains("hidden")){stopIncomingRingtone();return;}playRingtoneBurst();},3000);}
async function loadTonePreferences(){try{const pref=await api("/api/push/preferences");const callTone=pref.call_tone||"classic",notificationTone=pref.notification_tone||"pop";localStorage.setItem("ipf_ringtone",callTone);localStorage.setItem("ipf_notification_tone",notificationTone);if($("ringtoneSelect"))$("ringtoneSelect").value=callTone;if($("notificationToneSelect"))$("notificationToneSelect").value=notificationTone;}catch(error){console.warn("Load tone preferences:",error.message);}}
async function saveTonePreferences(){if(!state.token)return;try{await api("/api/push/preferences",{method:"PUT",body:JSON.stringify({callTone:localStorage.getItem("ipf_ringtone")||"classic",notificationTone:localStorage.getItem("ipf_notification_tone")||"pop"})});}catch(error){console.warn("Save tone preferences:",error.message);toast("حُفظ الاختيار على هذا الجهاز، تعذرت مزامنته مع إشعارات الخلفية");}}
function setupRingtoneSettings(){
 const callSelect=$("ringtoneSelect"),notificationSelect=$("notificationToneSelect"),callPreview=$("previewRingtoneBtn"),notificationPreview=$("previewNotificationToneBtn");
 if(callSelect){callSelect.value=localStorage.getItem("ipf_ringtone")||"classic";callSelect.addEventListener("change",()=>{localStorage.setItem("ipf_ringtone",callSelect.value);saveTonePreferences();toast("تم حفظ نغمة المكالمات");});}
 if(notificationSelect){notificationSelect.value=localStorage.getItem("ipf_notification_tone")||"pop";notificationSelect.addEventListener("change",()=>{localStorage.setItem("ipf_notification_tone",notificationSelect.value);saveTonePreferences();toast("تم حفظ نغمة الإشعارات");});}
 if(callPreview)callPreview.addEventListener("click",()=>{playRingtoneBurst();toast("تجربة نغمة المكالمة");});
 if(notificationPreview)notificationPreview.addEventListener("click",()=>{playNotificationTone();toast("تجربة نغمة الإشعار");});
}
if("serviceWorker" in navigator)navigator.serviceWorker.addEventListener("message",event=>{const data=event.data||{};if(data.type==="OPEN_PENDING_CALL")loadPendingCalls();else if(data.type==="OPEN_PENDING_MESSAGE"){const p=data.payload||{};if(state.privatePeer&&String(state.privatePeer.id)===String(p.senderId)){api("/api/messages/"+encodeURIComponent(state.privatePeer.id)).then(items=>renderMessages(items,$("privateMessages"))).catch(()=>{});}else toast(p.body||"وصلتك رسالة جديدة");}else if(data.type==="OPEN_FRIEND_REQUEST"){notifyFriendRequest(data.payload||{});}});
window.addEventListener("wasool-native-push",event=>{const data=event.detail||{};if(data.kind==="call"&&data.callerId){incomingCall({callerId:data.callerId,callerName:data.callerName||data.title||"أحد أفراد العائلة",callType:data.callType||"audio",callId:data.callId||""});}/* Foreground messages and friend requests are handled by Socket.IO; OS push is reserved for background delivery. */});
window.addEventListener("wasool-native-push-action",event=>{const data=event.detail||{};if(data.kind==="call")loadPendingCalls();else if(data.kind==="message"&&data.senderId&&window.openWasoolPrivateChat)window.openWasoolPrivateChat(data.senderId);});
document.addEventListener("visibilitychange",()=>{if(!document.hidden){const box=$("incomingCall");if(box&&!box.classList.contains("hidden")&&!ringtoneTimer)startIncomingRingtone();if(state.token)loadPendingCalls();}});window.addEventListener("pageshow",()=>{if(state.token)loadPendingCalls();});
async function registerCallServiceWorker(){if(window.Capacitor&&window.Capacitor.isNativePlatform&&window.Capacitor.isNativePlatform())return null;if(!("serviceWorker" in navigator))return null;try{const registration=await navigator.serviceWorker.register("/sw.js",{updateViaCache:"none"});registration.update().catch(()=>{});return registration;}catch(error){console.warn("Service worker registration failed",error);return null;}}
let serviceWorkerRefreshing=false;
if(!(window.Capacitor&&window.Capacitor.isNativePlatform&&window.Capacitor.isNativePlatform())&&"serviceWorker" in navigator){navigator.serviceWorker.addEventListener("controllerchange",()=>{if(serviceWorkerRefreshing)return;serviceWorkerRefreshing=true;window.location.reload();});}
registerCallServiceWorker();
function showPushFeedback(message,kind="info"){const box=$("pushStatus");if(!box)return;box.textContent=message;box.hidden=false;box.className="push-status "+kind;box.setAttribute("role",kind==="success"?"status":"alert");box.scrollIntoView({block:"nearest",behavior:"smooth"});}
async function enableCallNotifications(){try{
const ua=navigator.userAgent||"",platform=navigator.platform||"";
const isIOS=/iPhone|iPad|iPod/i.test(ua)||(platform==="MacIntel"&&navigator.maxTouchPoints>1);
const standalone=window.matchMedia("(display-mode: standalone)").matches||window.navigator.standalone===true;
if(isIOS&&!standalone){showPushFeedback("على الآيفون: افتح رابط وصل في Safari، ثم اضغط مشاركة ← إضافة إلى الشاشة الرئيسية. بعد الإضافة افتح وصل من الأيقونة الجديدة وفعّل الإشعارات. لا تعمل إشعارات الخلفية من تبويب Safari العادي أو المتصفح الداخلي لبعض التطبيقات.","warning");return false;}
if(!window.isSecureContext){showPushFeedback("يلزم فتح وصل عبر اتصال آمن HTTPS لتفعيل الإشعارات.","error");return false;}
if(!("serviceWorker" in navigator)||!("PushManager" in window)||!("Notification" in window)){
const message=isIOS?"إشعارات الآيفون تحتاج iOS 16.4 أو أحدث، وأن يكون وصل مضافاً إلى الشاشة الرئيسية ومفتوحاً من أيقونته. حدّث iOS ثم أعد المحاولة.":(/Android/i.test(ua)?"هذا المتصفح لا يوفّر إشعارات الخلفية. ثبّت تطبيق Ibrahim Plus Android الأصلي لتصلك رسائل ومكالمات وصل حتى عند إغلاق التطبيق.":"هذا المتصفح أو المتصفح الداخلي لا يدعم إشعارات الخلفية. افتح وصل في Safari على الآيفون أو Chrome على Android.");
showPushFeedback(message,"error");return false;}
if(Notification.permission==="denied"){showPushFeedback("الإشعارات محظورة من إعدادات الجهاز. افتح إعدادات الإشعارات لوصل واسمح بها، ثم حاول مجدداً.","error");return false;}
let permission=Notification.permission;
if(permission!=="granted")permission=await Notification.requestPermission();
if(permission!=="granted"){showPushFeedback("لم يتم منح إذن الإشعارات. اختر سماح من نافذة النظام ثم أعد المحاولة.","warning");return false;}
const registration=await registerCallServiceWorker();
if(!registration||!registration.pushManager){showPushFeedback("تعذر تجهيز خدمة الإشعارات على هذا الجهاز. حدّث وصل وأعد المحاولة.","error");return false;}
const keyData=await api("/api/push/public-key");
if(!keyData||!keyData.publicKey){showPushFeedback("خدمة الإشعارات غير مهيأة على الخادم حالياً. يلزم إكمال إعداد مفاتيح الإشعارات أولاً.","error");return false;}
let subscription=await registration.pushManager.getSubscription();
if(!subscription)subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:base64UrlToBytes(keyData.publicKey)});
await api("/api/push/subscribe",{method:"POST",body:JSON.stringify({subscription:subscription.toJSON()})});
showPushFeedback("تم تسجيل هذا الجهاز لاستقبال إشعارات وصل. سنختبر الآن وصول تنبيه المكالمة عند خروجك من التطبيق.","success");
return true;
}catch(error){console.warn("Push activation failed",error);showPushFeedback(error.message||"تعذر تفعيل الإشعارات. تحقق من اتصال الإنترنت وأذونات الجهاز ثم حاول مجدداً.","error");return false;}}
const enablePushButton=$("enablePushNotificationsButton");
if(enablePushButton)enablePushButton.addEventListener("click",async()=>{
enablePushButton.disabled=true;enablePushButton.textContent="جارٍ تفعيل الإشعارات…";
try{
if(window.__wasoolNativeAndroid&&window.syncNativePushToken){
 let notificationStatus=null;
 try{
  if(window.WasoolAndroidNotifications&&window.WasoolAndroidNotifications.getStatus){
   notificationStatus=await window.WasoolAndroidNotifications.getStatus();
   if(notificationStatus&&notificationStatus.enabled===false){
    await window.WasoolAndroidNotifications.openSettings();
    showPushFeedback("إشعارات وصل مقفلة من إعدادات Android. فعّل السماح بالإشعارات ثم ارجع واضغط تفعيل الإشعارات مرة ثانية.","warning");
    return;
   }
  }
 }catch(settingsError){console.warn("Android notification settings check:",settingsError);}
 // Android 10–12 have no POST_NOTIFICATIONS runtime dialog: app-level notification
 // access is checked above and the user can enable it from Android settings.
 // Android 13+ still receives the native OneSignal permission prompt.
 if((!notificationStatus||Number(notificationStatus.sdkInt)>=33)&&window.WasoolOneSignal&&window.WasoolOneSignal.requestPermission){
  try{
   const granted=await window.WasoolOneSignal.requestPermission();
   if(granted&&granted.granted===false){
    showPushFeedback("لم يتم السماح بالإشعارات. فعّلها من إعدادات وصل ثم حاول مرة أخرى.","warning");
    return;
   }
  }catch(oneSignalPermissionError){console.warn("OneSignal permission:",oneSignalPermissionError);}
 }

try{
const nativeResult=await window.syncNativePushToken();
if(nativeResult&&nativeResult.success){showPushFeedback("تم تفعيل إشعارات Android لهذا الجهاز. ستصلك الرسائل والمكالمات خارج التطبيق ما دامت أذونات الإشعارات مفعّلة.","success");return;}
showPushFeedback(nativeResult&&nativeResult.error||"تعذر تسجيل جهاز Android في Firebase. حدّث التطبيق ثم أعد المحاولة.","error");return;
}catch(nativeError){console.error("Native push setup:",nativeError);showPushFeedback(nativeError.message||"تعذر تسجيل إشعارات Android في Firebase.","error");return;}
}
await enableCallNotifications();
}finally{enablePushButton.disabled=false;enablePushButton.textContent="تفعيل إشعارات الخلفية";}
});
window.addEventListener("ibrahim:push-open",()=>{loadPendingCalls();});
async function loadPendingCalls(){if(!state.token||state.activeCall)return;try{const calls=await api("/api/calls/pending");if(calls.length){const call=calls[0],box=$("incomingCall");if(box.classList.contains("hidden")||box.dataset.callId!==String(call.callId))incomingCall({callerId:call.callerId,callerName:call.callerName,callerAvatar:call.callerAvatar,callType:call.callType,callId:call.callId});}}catch(error){console.warn("Pending calls unavailable",error);}}window.loadPendingCalls=loadPendingCalls;
async function loadPrivacy(){try{const u=await api("/api/me");$("allowMessages").checked=u.allowMessages!==false;$("messagePrivacy").value=u.messagePrivacy==="everyone"?"everyone":"friends";$("privateEnabled").checked=u.privateEnabled!==false;}catch(e){toast(e.message);}}
$("privacyForm").addEventListener("submit",async e=>{e.preventDefault();const form=e.currentTarget,save=form.querySelector('button[type="submit"],button:not([type])');if(save){save.disabled=true;save.textContent="جارٍ الحفظ…";}try{await api("/api/privacy/messages",{method:"PATCH",body:JSON.stringify({allowMessages:$("allowMessages").checked,messagePrivacy:$("messagePrivacy").value})});await api("/api/privacy",{method:"PATCH",body:JSON.stringify({privateEnabled:$("privateEnabled").checked})});await loadPrivacy();toast("تم حفظ إعدادات الخصوصية وتأكيدها");}catch(err){toast("لم تُحفظ الإعدادات: "+(err.message||"تحقق من الاتصال ثم أعد المحاولة"));}finally{if(save){save.disabled=false;save.textContent="حفظ الخصوصية";}}});
async function loadBlocked(){try{const [blocked,members]=await Promise.all([api("/api/blocked"),api("/api/members")]);$("blockMember").innerHTML='<option value="">اختر عضواً</option>'+members.filter(u=>!blocked.some(b=>String(b.id)===String(u.id))).map(u=>'<option value="'+esc(u.id)+'">'+esc(u.username)+'</option>').join("");$("blockedList").innerHTML=blocked.map(u=>'<article class="glass membercard" style="'+memberBackgroundStyle(u)+'">'+avatarMarkup(u)+'<div class="info"><strong>'+esc(u.username)+'</strong><button class="btn small" data-unblock="'+esc(u.id)+'">فك الحظر</button></div></article>').join("")||'<div class="empty">قائمة الحظر فارغة</div>';}catch(e){toast(e.message);}}
$("blockForm").addEventListener("submit",async e=>{e.preventDefault();const id=$("blockMember").value;if(!id)return toast("اختر عضواً");if(!confirm("تأكيد حظر العضو؟"))return;try{await api("/api/block",{method:"POST",body:JSON.stringify({userId:id})});toast("تم الحظر");loadBlocked();loadFriends();}catch(err){toast(err.message);}});
$("blockedList").addEventListener("click",async e=>{const b=e.target.closest("[data-unblock]");if(!b)return;try{await api("/api/block/"+encodeURIComponent(b.dataset.unblock),{method:"DELETE"});toast("تم فك الحظر");loadBlocked();}catch(err){toast(err.message);}});
function lk(){return window.LivekitClient||window.LiveKitClient||window.LiveKit||null;}
function stopNativeCallService(){try{if(window.WasoolCallService&&typeof window.WasoolCallService.stopCall==="function")window.WasoolCallService.stopCall().catch(error=>console.warn("Stop native call service:",error));}catch(error){console.warn("Stop native call service:",error);}}
function startNativeCallService(call){if(!call||!window.WasoolCallService||typeof window.WasoolCallService.startCall!=="function")return;window.WasoolCallService.startCall({callType:call.type==="video"?"video":"audio",peerName:String(call.name||"مكالمة وصل")}).catch(error=>console.warn("Start native call service:",error));}
function roomReset(){stopNativeCallService();state.room=null;state.roomKind=null;state.voiceVideoRequested=false;stopIncomingRingtone();$("incomingCall").classList.add("hidden");$("callPanel").classList.add("hidden");$("callPanel").classList.remove("call-panel-active","call-compact","call-minimized");$("callExpand").innerHTML=callIcon("expand");$("callExpand").title="تصغير نافذة الاتصال";$("callTitle").textContent="المكالمة";$("callType").textContent="";$("callVideos").innerHTML='<div id="callAudioFallback" class="call-audio-fallback"><span id="callAudioAvatar" class="call-audio-avatar">👤</span><strong id="callAudioName"></strong><small id="callConnectionStatus">جاري الاتصال…</small></div>';$("callMic").classList.remove("is-off");$("callMic").innerHTML=callIcon("mic");$("callMic").title="كتم الصوت";$("callCamera").classList.remove("is-off");$("callCamera").innerHTML=callIcon("camera");$("callCamera").title="إيقاف الكاميرا";$("callCamera").disabled=false;state.activeCall=null;$("voiceStatus").textContent="غير متصل";$("joinVoice").disabled=false;$("joinVideoVoice").disabled=false;$("toggleVoiceCamera").disabled=true;$("toggleVoiceCamera").textContent="تشغيل الكاميرا";$("muteVoice").disabled=true;$("leaveVoice").disabled=true;$("voiceVideos").innerHTML="";$("voiceAudio").innerHTML="";$("voiceMembers").textContent="";}
function liveKitSocketUrl(value){let url=String(value||"").trim();url=url.replace(/^https:/i,"wss:").replace(/^http:/i,"ws:");url=url.replace(/\/+$/,"");if(!/^wss?:\/\//i.test(url))throw new Error("رابط خدمة المكالمات غير صحيح؛ يجب أن يبدأ بـ wss://");return url;}
async function connectRoom(data,kind){
 const lib=lk();if(!lib||!lib.Room)throw new Error("تعذر تحميل مكتبة المكالمات. حدّث الصفحة أو جرّب شبكة أخرى");
 if(!data||!data.token||!data.serverUrl)throw new Error("بيانات الاتصال غير مكتملة من الخادم");
 const room=new lib.Room({adaptiveStream:{pixelDensity:"screen"},dynacast:true,stopLocalTrackOnUnpublish:true,audioCaptureDefaults:{echoCancellation:true,noiseSuppression:true,autoGainControl:true,channelCount:1},videoCaptureDefaults:{facingMode:"user",resolution:{width:3840,height:2160,frameRate:30}},publishDefaults:{videoCodec:"h264",videoEncoding:{maxBitrate:12000000,maxFramerate:30},videoSimulcastLayers:[lib.VideoPresets&&lib.VideoPresets.h720,lib.VideoPresets&&lib.VideoPresets.h360].filter(Boolean),degradationPreference:"balanced"}});
 room.on(lib.RoomEvent.TrackSubscribed,track=>{
  const el=track.attach();el.autoplay=true;
  if(track.kind==="video"){el.playsInline=true;el.className="remote-video";(kind==="voice"?$("voiceVideos"):$("callVideos")).appendChild(el);if(kind==="call"){$("callAudioFallback").classList.add("hidden");syncCallVideoLayout();}}
  else{if(kind==="call")$("callAudioTracks").appendChild(el);else $("voiceAudio").appendChild(el);const play=el.play();if(play&&play.catch)play.catch(()=>{});}
 });
 room.on(lib.RoomEvent.TrackUnsubscribed,track=>{track.detach().forEach(el=>el.remove());if(kind==="call"){if(!$("callVideos").querySelector(".remote-video"))$("callAudioFallback").classList.remove("hidden");syncCallVideoLayout();}});
 room.on(lib.RoomEvent.ParticipantConnected,()=>{if(kind==="call")$("callConnectionStatus").textContent="تم الاتصال";if(kind==="voice")renderVoiceMembers(room);});
 room.on(lib.RoomEvent.ParticipantDisconnected,participant=>{if(kind==="voice")renderVoiceMembers(room);else if(room.remoteParticipants.size===0)$("callConnectionStatus").textContent="بانتظار عودة الطرف الآخر…";});
 if(lib.RoomEvent.Reconnecting)room.on(lib.RoomEvent.Reconnecting,()=>{if(kind==="call")$("callConnectionStatus").textContent="انقطع الاتصال مؤقتاً — جارٍ إعادة الاتصال…";else $("voiceStatus").textContent="جارٍ إعادة الاتصال بالمجلس…";});
 if(lib.RoomEvent.Reconnected)room.on(lib.RoomEvent.Reconnected,()=>{if(kind==="call")$("callConnectionStatus").textContent="عاد الاتصال";else $("voiceStatus").textContent="عاد الاتصال بالمجلس";});
 room.on(lib.RoomEvent.Disconnected,reason=>{console.warn("LiveKit room disconnected:",kind,reason);if(state.room===room){state.room=null;state.roomKind=null;if(kind==="call"){state.activeCall=null;$("callConnectionStatus").textContent="انقطع الاتصال بالخدمة";}roomReset();}});
 try{
  await room.connect(liveKitSocketUrl(data.serverUrl),data.token,{autoSubscribe:true});if(kind==="call"&&!state.activeCall)throw new Error("تم إلغاء المكالمة قبل اكتمال الاتصال");state.room=room;state.roomKind=kind;if(kind==="call")startNativeCallService(state.activeCall);if(kind==="call"&&room.remoteParticipants.size)$("callConnectionStatus").textContent="تم الاتصال";await room.localParticipant.setMicrophoneEnabled(true);
  if(kind==="voice"){
   $("voiceStatus").textContent=state.voiceVideoRequested?"داخل المجلس الصوتي والمرئي":"داخل مجلس الصوت العائلي";$("joinVoice").disabled=true;$("joinVideoVoice").disabled=true;$("toggleVoiceCamera").disabled=false;$("muteVoice").disabled=false;$("leaveVoice").disabled=false;
   if(state.voiceVideoRequested){await room.localParticipant.setCameraEnabled(true);attachLocalVoiceVideo(room);}renderVoiceMembers(room);
  }else{
   $("callPanel").classList.remove("hidden");$("callPanel").classList.add("call-panel-active");$("callTitle").textContent=state.activeCall&&state.activeCall.name||"المكالمة";$("callType").textContent=state.activeCall&&state.activeCall.type==="video"?"اتصال مرئي":"اتصال صوتي";$("callAudioName").textContent=state.activeCall&&state.activeCall.name||"جارٍ الاتصال";$("callConnectionStatus").textContent="بانتظار الطرف الآخر…";
   if(state.activeCall&&state.activeCall.type==="video"){callFacingMode="user";await room.localParticipant.setCameraEnabled(true);attachLocalCallVideo(room);}else{await room.localParticipant.setCameraEnabled(false);}
   syncCallControls();
  }
  if(typeof room.startAudio==="function"){try{await room.startAudio();}catch(e){}}
 }catch(error){
  if(kind==="call")stopNativeCallService();
  try{await room.disconnect();}catch(e){}state.room=null;state.roomKind=null;const message=error&&error.message?error.message:"";
  if((error&&error.name==="NotAllowedError")||/permission|denied/i.test(message))throw new Error("اسمح للمتصفح باستخدام المايك"+(kind==="call"&&state.activeCall&&state.activeCall.type==="video"?" والكاميرا":"")+" ثم أعد الاتصال");
  throw new Error("فشل الاتصال بخدمة المكالمات: "+(message||"تحقق من إعدادات LiveKit"));
 }
}
async function leaveRoom(notifyPeer=true){const room=state.room,kind=state.roomKind,call=state.activeCall;stopNativeCallService();state.room=null;if(room)await room.disconnect();if(notifyPeer&&call&&call.peerId&&state.socket&&(kind==="call"||call.role==="caller"||call.role==="receiver"))state.socket.emit("call:end",{peerId:call.peerId});state.activeCall=null;roomReset();}
$("joinVoice").onclick=async()=>{try{$("joinVoice").disabled=true;const d=await api("/api/voice/room-token",{method:"POST",body:"{}"});await connectRoom(d,"voice");}catch(e){$("joinVoice").disabled=false;toast(e.message);}};
$("muteVoice").onclick=async()=>{if(!state.room)return;const on=!state.room.localParticipant.isMicrophoneEnabled;await state.room.localParticipant.setMicrophoneEnabled(on);$("muteVoice").textContent=on?"كتم المايك":"تشغيل المايك";};
$("leaveVoice").onclick=()=>leaveRoom(false);
const VOICE_BG_KEY="wasool_voice_room_background_v1";
function renderVoiceProfileCard(){
 const avatar=$("voiceProfileAvatar"),name=$("voiceProfileName");
 if(!avatar||!name)return;
 const me=state.me||{};
 avatar.innerHTML=me.avatar?'<img src="'+esc(me.avatar)+'" alt="الصورة الشخصية">':"👤";
 name.textContent=me.username||"ملفك في المجلس";
 const bg=localStorage.getItem(VOICE_BG_KEY)||"";
 $("voiceBackgroundPreview").style.backgroundImage=bg?'url("'+bg+'")':"none";$("voiceView").style.backgroundImage=bg?`linear-gradient(#090908bb,#090908cc),url("${bg}")`:"";
}
$("voiceEditProfile").onclick=()=>showView("profile");
$("voiceAvatarChange")&&($("voiceAvatarChange").onclick=()=>$("myAvatarFile").click());
$("voiceChooseBackground").onclick=()=>$("voiceBackgroundFile").click();
$("voiceBackgroundFile").addEventListener("change",async e=>{
 const file=e.target.files&&e.target.files[0];if(!file)return;
 if(!file.type.startsWith("image/")){toast("اختر صورة فقط");e.target.value="";return;}
 if(file.size>12*1024*1024){toast("اختر صورة أقل من 12 ميجابايت");e.target.value="";return;}
 try{const data=await resizeImageFile(file,1200,.72);localStorage.setItem(VOICE_BG_KEY,data);$("voiceBackgroundPreview").style.backgroundImage='url("'+data+'")';$("voiceView").style.backgroundImage='linear-gradient(#090908bb,#090908cc),url("'+data+'")';toast("تم حفظ خلفية المجلس على جهازك");}
 catch(err){toast("تعذر حفظ الخلفية؛ جرّب صورة أصغر");}
 finally{e.target.value="";}
});
$("voiceClearBackground").onclick=()=>{localStorage.removeItem(VOICE_BG_KEY);$("voiceBackgroundPreview").style.backgroundImage="none";$("voiceView").style.backgroundImage="";toast("تمت إزالة خلفية المجلس");};
function renderVoiceMembers(room){const names=Array.from(room.remoteParticipants.values()).map(p=>p.name||p.identity);$("voiceMembers").textContent="الموجودون في المجلس: "+([state.me&&state.me.username,...names].filter(Boolean).join(" • "));renderVoiceProfileCard();}
function attachLocalVoiceVideo(room){for(const publication of room.localParticipant.videoTrackPublications.values()){if(publication.track){const el=publication.track.attach();el.autoplay=true;el.muted=true;el.playsInline=true;el.className="local-video";$("voiceVideos").appendChild(el);}}}
async function joinVoiceRoom(withVideo){try{renderVoiceProfileCard();state.voiceVideoRequested=!!withVideo;$("joinVoice").disabled=true;$("joinVideoVoice").disabled=true;const d=await api("/api/voice/room-token",{method:"POST",body:"{}"});await connectRoom(d,"voice");}catch(e){state.voiceVideoRequested=false;$("joinVoice").disabled=false;$("joinVideoVoice").disabled=false;toast(e.message);}}
$("joinVoice").onclick=()=>joinVoiceRoom(false);
$("joinVideoVoice").onclick=()=>joinVoiceRoom(true);
$("toggleVoiceCamera").onclick=async()=>{if(!state.room||state.roomKind!=="voice")return;try{const on=!state.room.localParticipant.isCameraEnabled;if(on)callFacingMode="user";await state.room.localParticipant.setCameraEnabled(on);$("toggleVoiceCamera").textContent=on?"إيقاف الكاميرا":"تشغيل الكاميرا";if(on)attachLocalVoiceVideo(state.room);else $("voiceVideos").querySelectorAll(".local-video").forEach(el=>el.remove());}catch(e){toast("تعذر تشغيل الكاميرا؛ تحقق من إذن المتصفح");}};
function refreshVoice(){if(state.roomKind==="voice")$("voiceStatus").textContent=state.voiceVideoRequested?"داخل المجلس الصوتي والمرئي":"داخل مجلس الصوت العائلي";}
function startCouncilGame(type){if(!state.socket||!state.socket.connected)return toast("اتصال المجلس غير جاهز");state.socket.emit("council:game:start",{type},r=>{if(!r||!r.success)toast(r&&r.error||"تعذر بدء اللعبة");});}
function renderCouncilGame(game){const status=$("gameStatus"),question=$("gameQuestion"),options=$("gameQuizOptions"),form=$("gameNumberForm");if(!game){status.textContent="لا توجد لعبة نشطة — ابدأ لعبة مع أعضاء المجلس";question.textContent="";options.innerHTML="";form.classList.add("hidden");return;}status.textContent=game.status==="finished"?"🏆 الفائز: "+(game.winner&&game.winner.name||"عضو"):"اللعبة بدأت بواسطة "+(game.startedByName||"عضو");question.textContent=game.question||"";options.innerHTML="";form.classList.toggle("hidden",game.type!=="number"||game.status!=="playing");if(game.type==="quiz"&&game.status==="playing")(game.options||[]).forEach((label,index)=>{const b=document.createElement("button");b.className="btn small";b.textContent=label;b.dataset.gameChoice=String(index);options.appendChild(b);});}
$("startNumberGame").onclick=()=>startCouncilGame("number");$("startQuizGame").onclick=()=>startCouncilGame("quiz");
$("gameNumberForm").addEventListener("submit",e=>{e.preventDefault();if(!state.socket)return;state.socket.emit("council:game:answer",{guess:$("gameGuess").value},r=>{if(!r||!r.success)return toast(r&&r.error||"تعذر إرسال الإجابة");toast(r.correct?"إجابة صحيحة! فزت بالجولة":"محاولة جيدة — "+(r.hint||"حاول مرة ثانية"));});$("gameGuess").value="";});
$("gameQuizOptions").addEventListener("click",e=>{const b=e.target.closest("[data-game-choice]");if(!b||!state.socket)return;state.socket.emit("council:game:answer",{choice:b.dataset.gameChoice},r=>{if(!r||!r.success)return toast(r&&r.error||"تعذر إرسال الإجابة");toast(r.correct?"إجابة صحيحة!":"مو هي الإجابة الصحيحة");});});
async function loadCallFriends(){try{const friends=await api("/api/friends");$("callFriends").innerHTML=friends.map(u=>{const name=localStorage.getItem("iv_contact_name_"+u.id)||u.username;return '<article class="glass membercard">'+avatarMarkup(u)+'<div class="info"><strong>'+esc(name)+'</strong><div class="feature-actions"><button class="btn primary small" data-call="'+esc(u.id)+'" data-call-type="audio" data-name="'+esc(name)+'">اتصال صوتي</button><button class="btn small" data-call="'+esc(u.id)+'" data-call-type="video" data-name="'+esc(name)+'">فيديو</button></div></div></article>';}).join("")||'<div class="empty">لا توجد جهات اتصال — أضف شخصاً برقم العضوية أولاً</div>';}catch(e){toast(e.message);}}
async function startCall(peerId,type,name){if(!state.socket||!state.socket.connected)return toast("اتصال الشات غير جاهز");if(state.room)await leaveRoom(false);state.activeCall={peerId:peerId,type:type,name:name,role:"caller",connecting:false};prepareCallStage(name,type);state.socket.emit("call:invite",{receiverId:peerId,callType:type},r=>{if(!r||!r.success){state.activeCall=null;$("callPanel").classList.add("hidden");$("callPanel").classList.remove("call-panel-active");toast(r&&r.error||"تعذر إرسال الدعوة");}else{ $("callConnectionStatus").textContent=r.pending?"تم إرسال طلب الاتصال، بانتظار الرد…":"جارٍ ربط المكالمة…";toast(r.pending?"تم إرسال إشعار المكالمة إلى جهاز العضو":"يتم الاتصال الآن");}});}
async function connectCallRoom(){const call=state.activeCall;if(!call||call.connecting||state.roomKind==="call")return;call.connecting=true;$("callPanel").classList.remove("hidden");$("callPanel").classList.add("call-panel-active");$("callConnectionStatus").textContent="جارٍ تجهيز الاتصال الآمن…";try{if(!state.socket||!state.socket.connected)throw new Error("انقطع اتصال التطبيق بالخادم؛ أعد المحاولة");const d=await api("/api/calls/token",{method:"POST",body:JSON.stringify({peerId:String(call.peerId)})});if(state.activeCall!==call)throw new Error("تم إلغاء المكالمة قبل بدء الاتصال");await connectRoom(d,"call");}catch(e){console.error("Call connection failed:",e);if(state.activeCall===call){call.connecting=false;const message=e&&e.message?e.message:"تعذر ربط المكالمة";$("callPanel").classList.remove("hidden");$("callPanel").classList.add("call-panel-active");$("callConnectionStatus").textContent="تعذر الاتصال: "+message+" — اضغط إنهاء ثم أعد المحاولة بعد التحقق من الشبكة والمايك";toast("فشل الاتصال: "+message);}}}
function incomingCall(d){window.showNativeIncomingCall=incomingCall;const box=$("incomingCall");if(d.callId&&state.seenCallIds.has(String(d.callId)))return;if(d.callId&&state.activeCall&&String(state.activeCall.peerId)===String(d.callerId))return;if(d.callId)state.seenCallIds.add(String(d.callId));const name=d.callerName||"أحد أفراد العائلة";$("incomingCallerName").textContent=name;$("incomingText").textContent=d.callType==="video"?"يتصل بك اتصالاً مرئياً":"يتصل بك اتصالاً صوتياً";$("incomingAvatar").innerHTML=d.callerAvatar?'<img src="'+esc(d.callerAvatar)+'" alt="'+esc(name)+'">':esc(initials(name));box.classList.remove("hidden");box.dataset.caller=d.callerId;box.dataset.type=d.callType;box.dataset.name=name;box.dataset.avatar=d.callerAvatar||"";box.dataset.callId=d.callId||"";if(!document.hidden)startIncomingRingtone();}
window.showNativeIncomingCall=incomingCall;if(window.__pendingNativeCall){incomingCall(window.__pendingNativeCall);window.__pendingNativeCall=null;}
$("acceptCall").onclick=async()=>{const box=$("incomingCall"),id=box.dataset.caller,callId=box.dataset.callId,name=box.dataset.name,type=box.dataset.type,avatar=box.dataset.avatar;box.classList.add("hidden");stopIncomingRingtone();state.activeCall={peerId:id,type:type,name:name,avatar:avatar,role:"receiver",connecting:false};prepareCallStage(name,type,avatar);try{await waitForSocketConnection();if(callId){const response=await api("/api/calls/respond",{method:"POST",body:JSON.stringify({callId,accept:true})});if(response&&response.callerId)state.activeCall.peerId=String(response.callerId);}else{state.socket.emit("call:accept",{callerId:id});}await connectCallRoom();}catch(err){toast(err.message);state.activeCall=null;$("callPanel").classList.add("hidden");}};
$("rejectCall").onclick=async()=>{const box=$("incomingCall"),callId=box.dataset.callId;stopIncomingRingtone();try{if(callId)await api("/api/calls/respond",{method:"POST",body:JSON.stringify({callId,accept:false})});else state.socket.emit("call:reject",{callerId:box.dataset.caller});}catch(err){toast(err.message);}box.classList.add("hidden");state.activeCall=null;};
$("callFriends").addEventListener("click",e=>{const b=e.target.closest("[data-call]");if(b)startCall(b.dataset.call,b.dataset.callType,b.dataset.name);});
function prepareCallStage(name,type,avatar){$("callPanel").classList.remove("hidden","call-compact","call-minimized");$("callPanel").classList.add("call-panel-active");$("callVideos").classList.remove("call-local-promoted");$("callVideos").style.removeProperty("--local-video-left");$("callVideos").style.removeProperty("--local-video-top");$("callTitle").textContent=name||"المكالمة";$("callType").textContent=type==="video"?"اتصال مرئي":"اتصال صوتي";$("callAudioName").textContent=name||"";const picture=avatar?'<img src="'+esc(avatar)+'" alt="">':esc(initials(name||"؟"));$("callPeerAvatar").innerHTML=picture;$("callAudioAvatar").innerHTML=picture;$("callConnectionStatus").textContent="جارٍ الاتصال…";$("callAudioFallback").classList.remove("hidden");$("callVideos").querySelectorAll("video").forEach(v=>v.remove());$("callExpand").innerHTML=callIcon("expand");$("callExpand").title="تصغير نافذة الاتصال";syncCallControls();}
function attachLocalCallVideo(room){$("callVideos").querySelectorAll(".local-video").forEach(v=>{try{const pub=Array.from(room.localParticipant.videoTrackPublications.values()).find(p=>p.track&&p.track.mediaStreamTrack===v.srcObject?.getVideoTracks?.()[0]);if(pub&&pub.track)pub.track.detach(v);}catch(e){}v.remove();});for(const publication of room.localParticipant.videoTrackPublications.values()){if(publication.track&&publication.source===lk().Track.Source.Camera){const preview=publication.track.attach();preview.autoplay=true;preview.muted=true;preview.playsInline=true;preview.className="local-video";$("callVideos").appendChild(preview);try{const saved=JSON.parse(localStorage.getItem("wasool_call_local_video_position")||"null");if(saved&&Number.isFinite(saved.left)&&Number.isFinite(saved.top)){preview.style.setProperty("left",Math.max(8,saved.left)+"px","important");preview.style.setProperty("top",Math.max(8,saved.top)+"px","important");preview.style.setProperty("right","auto","important");preview.style.setProperty("bottom","auto","important");}}catch(e){}}}syncCallVideoLayout();}
function syncCallControls(){const room=state.room;if(!room||state.roomKind!=="call")return;const mic=room.localParticipant.isMicrophoneEnabled,cam=room.localParticipant.isCameraEnabled;$("callMic").classList.toggle("is-off",!mic);$("callMic").innerHTML=callIcon(mic?"mic":"micOff");$("callMic").title=mic?"كتم الصوت":"تشغيل الصوت";$("callCamera").classList.toggle("is-off",!cam);$("callCamera").innerHTML=callIcon(cam?"camera":"cameraOff");$("callCamera").title=cam?"إيقاف الكاميرا":"تشغيل الكاميرا";$("callFlip").disabled=!cam;}
$("callMic").onclick=async()=>{if(!state.room||state.roomKind!=="call")return;try{await state.room.localParticipant.setMicrophoneEnabled(!state.room.localParticipant.isMicrophoneEnabled);syncCallControls();}catch(e){toast("تعذر تغيير حالة المايك");}};
$("callCamera").onclick=async()=>{if(!state.room||state.roomKind!=="call")return;try{const on=!state.room.localParticipant.isCameraEnabled;await state.room.localParticipant.setCameraEnabled(on);$("callVideos").querySelectorAll(".local-video").forEach(el=>el.remove());if(on)attachLocalCallVideo(state.room);syncCallControls();}catch(e){toast("تعذر تشغيل الكاميرا؛ تحقق من إذن المتصفح");}};
$("endCall").onclick=()=>leaveRoom(true);
let callFacingMode="user";
$("callFlip").onclick=async()=>{const room=state.room;if(!room||state.roomKind!=="call"||!room.localParticipant.isCameraEnabled)return toast("شغّل الكاميرا أولاً");const lib=lk();const publication=room.localParticipant.getTrackPublication(lib.Track.Source.Camera);const videoTrack=publication&&publication.videoTrack;if(!videoTrack||typeof videoTrack.restartTrack!=="function")return toast("تعذر الوصول إلى بث الكاميرا؛ أعد تشغيلها وحاول مجددًا");try{$("callFlip").disabled=true;const current=videoTrack.mediaStreamTrack&&videoTrack.mediaStreamTrack.getSettings().facingMode;const next=(current==="environment"||(!current&&callFacingMode==="environment"))?"user":"environment";await videoTrack.restartTrack({facingMode:next});callFacingMode=next;attachLocalCallVideo(room);syncCallControls();}catch(e){console.error("Camera switch failed:",e);toast("تعذر تبديل الكاميرا. تأكد من صلاحية الكاميرا ثم حاول مرة أخرى");}finally{$("callFlip").disabled=!room.localParticipant.isCameraEnabled;}};

function callIcon(name){const paths={mic:'<path d="M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v1a7 7 0 0 1-14 0v-1M12 18v4m-4 0h8"/>',micOff:'<path d="M9 9v2a3 3 0 0 0 5.12 2.12M15 9V5a3 3 0 0 0-5.83-1M19 10v1a7 7 0 0 1-11.95 4.95M12 18v4m-4 0h8M2 2l20 20"/>',camera:'<rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3z"/>',cameraOff:'<path d="m3 3 18 18M10.6 6H14a2 2 0 0 1 2 2v1l5-3v10l-3-1.8M6 6H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h9"/>',hangup:'<path d="M4 14.5a13 13 0 0 1 16 0l-2.2 3.1a1.5 1.5 0 0 1-1.8.5l-2.1-1a1.5 1.5 0 0 1-.8-1.1l-.2-1.3a9 9 0 0 0-1.8 0l-.2 1.3a1.5 1.5 0 0 1-.8 1.1l-2.1 1a1.5 1.5 0 0 1-1.8-.5L4 14.5Z"/>',expand:'<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',restore:'<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>'.replaceAll('M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5','M8 8h8v8H8z M4 8V4h4m8 0h4v4m0 8v4h-4m-8 0H4v-4')};return '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><g fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">'+(paths[name]||paths.expand)+'</g></svg>';}
async function requestCallPictureInPicture(){if(!state.activeCall||state.activeCall.type!=="video")return false;const video=$("callVideos").querySelector("video.remote-video")||$("callVideos").querySelector("video.local-video");try{if(video&&typeof video.requestPictureInPicture==="function"){await video.requestPictureInPicture();return true;}if(video&&typeof video.webkitSetPresentationMode==="function"){video.webkitSetPresentationMode("picture-in-picture");return true;}}catch(error){console.warn("Picture-in-picture unavailable:",error);}return false;}
function syncCallVideoLayout(){const box=$("callVideos");if(!box)return;const local=box.querySelector("video.local-video"),remote=box.querySelector("video.remote-video");box.classList.toggle("has-local-video",!!local);box.classList.toggle("has-remote-video",!!remote);if(!local||!remote)box.classList.remove("call-local-promoted");}
$("callVideos").addEventListener("click",e=>{const video=e.target.closest("video.local-video,video.remote-video");if(!video||$("callPanel").classList.contains("call-minimized"))return;if(video.dataset.dragged){delete video.dataset.dragged;e.stopImmediatePropagation();return;}$("callVideos").classList.toggle("call-local-promoted");});
let localVideoDrag=null;
$("callVideos").addEventListener("pointerdown",e=>{const video=e.target.closest("video.local-video");if(!video||$("callPanel").classList.contains("call-minimized"))return;const r=video.getBoundingClientRect();localVideoDrag={video,startX:e.clientX,startY:e.clientY,dx:e.clientX-r.left,dy:e.clientY-r.top,moved:false};video.setPointerCapture&&video.setPointerCapture(e.pointerId);});
$("callVideos").addEventListener("pointermove",e=>{if(!localVideoDrag)return;const d=localVideoDrag;if(Math.hypot(e.clientX-d.startX,e.clientY-d.startY)>5)d.moved=true;if(!d.moved)return;const box=$("callVideos").getBoundingClientRect(),w=d.video.offsetWidth,h=d.video.offsetHeight;const left=Math.max(8,Math.min(box.width-w-8,e.clientX-box.left-d.dx)),top=Math.max(8,Math.min(box.height-h-8,e.clientY-box.top-d.dy));d.video.style.setProperty("left",left+"px","important");d.video.style.setProperty("top",top+"px","important");d.video.style.setProperty("right","auto","important");d.video.style.setProperty("bottom","auto","important");});
["pointerup","pointercancel","lostpointercapture"].forEach(type=>$("callVideos").addEventListener(type,()=>{if(localVideoDrag&&localVideoDrag.moved){const video=localVideoDrag.video,box=$("callVideos").getBoundingClientRect(),w=video.offsetWidth,h=video.offsetHeight,r=video.getBoundingClientRect(),candidates=[{left:8,top:8},{left:Math.max(8,box.width-w-8),top:8},{left:8,top:Math.max(8,box.height-h-8)},{left:Math.max(8,box.width-w-8),top:Math.max(8,box.height-h-8)}];candidates.sort((a,b)=>Math.hypot(r.left-box.left-a.left,r.top-box.top-a.top)-Math.hypot(r.left-box.left-b.left,r.top-box.top-b.top));const pos=candidates[0];video.style.setProperty("left",pos.left+"px","important");video.style.setProperty("top",pos.top+"px","important");video.style.setProperty("right","auto","important");video.style.setProperty("bottom","auto","important");localStorage.setItem("wasool_call_local_video_position",JSON.stringify(pos));video.dataset.dragged="1";setTimeout(()=>delete video.dataset.dragged,180);}localVideoDrag=null;}));
function restoreCallPanel(){const panel=$("callPanel");panel.classList.remove("call-minimized","call-compact");$("callExpand").innerHTML=callIcon("expand");$("callExpand").title="تصغير نافذة الاتصال";if(document.pictureInPictureElement&&document.exitPictureInPicture)document.exitPictureInPicture().catch(()=>{});}
$("callExpand").onclick=()=>{const panel=$("callPanel");if(panel.classList.contains("call-minimized")){restoreCallPanel();return;}panel.classList.add("call-minimized");$("callExpand").innerHTML=callIcon("restore");$("callExpand").title="العودة إلى المكالمة";};
$("callPanel").addEventListener("click",e=>{if($("callPanel").classList.contains("call-minimized")&&!e.target.closest("button")){if($("callPanel").dataset.dragged){delete $("callPanel").dataset.dragged;return;}restoreCallPanel();}});
/* Tap the video stage to reveal/hide call controls. */
$("callPanel").addEventListener("click",e=>{
 const panel=$("callPanel");
 if(!panel.classList.contains("call-panel-active")||panel.classList.contains("call-minimized"))return;
 if(e.target.closest("button"))return;
 panel.classList.toggle("call-controls-visible");
});
$("callPanel").addEventListener("keydown",e=>{
 if((e.key==="Enter"||e.key===" ")&&e.target===$("callVideos")){
  e.preventDefault();$("callPanel").classList.toggle("call-controls-visible");
 }
});
let callDrag=null;
$("callPanel").addEventListener("pointerdown",e=>{const panel=$("callPanel");if(!panel.classList.contains("call-minimized")||e.target.closest("button"))return;const r=panel.getBoundingClientRect();callDrag={x:e.clientX-r.left,y:e.clientY-r.top,startX:e.clientX,startY:e.clientY,moved:false};panel.setPointerCapture&&panel.setPointerCapture(e.pointerId);});
$("callPanel").addEventListener("pointermove",e=>{const panel=$("callPanel");if(!callDrag||!panel.classList.contains("call-minimized"))return;if(Math.hypot(e.clientX-callDrag.startX,e.clientY-callDrag.startY)>6)callDrag.moved=true;const x=Math.max(6,Math.min(window.innerWidth-panel.offsetWidth-6,e.clientX-callDrag.x));const y=Math.max(6,Math.min(window.innerHeight-panel.offsetHeight-6,e.clientY-callDrag.y));panel.style.setProperty("left",x+"px","important");panel.style.setProperty("top",y+"px","important");panel.style.setProperty("right","auto","important");panel.style.setProperty("bottom","auto","important");});
["pointerup","pointercancel","lostpointercapture"].forEach(type=>$("callPanel").addEventListener(type,()=>{if(callDrag&&callDrag.moved){const panel=$("callPanel"),w=panel.offsetWidth,h=panel.offsetHeight,corners=[{left:6,top:6},{left:Math.max(6,window.innerWidth-w-6),top:6},{left:6,top:Math.max(6,window.innerHeight-h-6)},{left:Math.max(6,window.innerWidth-w-6),top:Math.max(6,window.innerHeight-h-6)}],r=panel.getBoundingClientRect();corners.sort((a,b)=>Math.hypot(r.left-a.left,r.top-a.top)-Math.hypot(r.left-b.left,r.top-b.top));const p=corners[0];panel.style.setProperty("left",p.left+"px","important");panel.style.setProperty("top",p.top+"px","important");panel.style.setProperty("right","auto","important");panel.style.setProperty("bottom","auto","important");localStorage.setItem("wasool_call_mini_position",JSON.stringify(p));panel.dataset.dragged="1";setTimeout(()=>delete panel.dataset.dragged,180);}callDrag=null;}));

setupRingtoneSettings();
 document.addEventListener("click",e=>{const b=e.target.closest(".sidebar .nav button[data-view]");if(!b)return;e.preventDefault();const target=b.dataset.view;if(target==="voice")return;showView(target);});
$("headerProfileButton").onclick=()=>showView("profile");
 const logoutButton=$("logout");if(logoutButton)logoutButton.onclick=()=>{if(!confirm("هل تريد تسجيل الخروج من هذا الجهاز؟"))return;if(window.WasoolOneSignal)window.WasoolOneSignal.logout().catch(error=>console.warn("OneSignal logout:",error));localStorage.removeItem("ipf_token");if(state.socket)state.socket.disconnect();location.reload();};
function updateAuthMode(){const registering=authMode==="register";$("authIntro").textContent=registering?"أنشئ حسابك باسم مستخدم وكلمة مرور ثابتة":"سجّل الدخول باسم المستخدم وكلمة المرور";$("authSubmit").textContent=registering?"إنشاء الحساب":"تسجيل الدخول";$("authModeToggle").textContent=registering?"لديك حساب؟ سجّل الدخول":"عضو جديد؟ قم بإنشاء حساب";$("password").autocomplete=registering?"new-password":"current-password";}
$("authModeToggle").addEventListener("click",()=>{authMode=authMode==="login"?"register":"login";updateAuthMode();});
$("authForm").addEventListener("submit",async e=>{e.preventDefault();const username=$("username").value.trim(),password=$("password").value;try{const endpoint=authMode==="register"?"/api/register":"/api/login";const d=await api(endpoint,{method:"POST",body:JSON.stringify({username,password})});state.token=d.token;localStorage.setItem("ipf_token",state.token);await startApp();}catch(err){toast(err.message);}});
 async function startApp(){const auth=$("auth"),app=$("app");let startupStep="التحقق من جلسة الدخول";auth.classList.add("hidden");app.classList.add("hidden");try{let lastError;for(let attempt=0;attempt<3;attempt++){try{state.me=await api("/api/me");await loadTonePreferences();lastError=null;break;}catch(error){lastError=error;if(error.status===401)throw error;if(attempt<2)await new Promise(resolve=>setTimeout(resolve,1200*(attempt+1)));}}if(lastError)throw lastError;if(!state.me||!state.me.username)throw new Error("الخادم لم يُرجع بيانات الحساب بشكل صحيح؛ حاول تحديث التطبيق");if(window.WasoolOneSignal){try{await window.WasoolOneSignal.login(state.me.id);}catch(oneSignalError){console.warn("OneSignal account linking:",oneSignalError);}}startupStep="تجهيز الواجهة";$("myName").textContent=state.me.username;renderHeaderAvatar();app.classList.remove("hidden");auth.classList.add("hidden");startupStep="توصيل المحادثات";connectSocket();registerCallServiceWorker();showView("home");await loadFriends();await loadNotificationInbox(false);if(window.__pendingNativeMessage&&window.openWasoolPrivateChat){const pending=window.__pendingNativeMessage;window.__pendingNativeMessage=null;if(pending.senderId){await window.openWasoolPrivateChat(pending.senderId);}}startupStep="فحص المكالمات الواردة";await loadPendingCalls();if(window.syncNativePushToken&&localStorage.getItem("ipf_native_push_token")){try{await window.syncNativePushToken();}catch(pushError){console.warn("Native push token re-link:",pushError.message);}}setTimeout(showNotificationPermissionNudge,700);}catch(e){console.error("App startup failed at "+startupStep,e);if(e.status===401){localStorage.removeItem("ipf_token");state.token="";if(state.socket){state.socket.disconnect();state.socket=null;}app.classList.add("hidden");auth.classList.remove("hidden");authMode="login";updateAuthMode();toast("انتهت صلاحية جلسة الدخول؛ سجّل الدخول مرة أخرى");return;}if(state.me&&state.me.username){app.classList.remove("hidden");auth.classList.add("hidden");toast("تم فتح حسابك، لكن تعذر "+startupStep+". تحقق من الاتصال ثم أعد المحاولة.");}else{app.classList.add("hidden");auth.classList.remove("hidden");authMode="login";updateAuthMode();const message="تعذر تشغيل التطبيق أثناء "+startupStep+": "+(e&&e.message?e.message:"خطأ اتصال")+". حسابك محفوظ؛ تحقق من الإنترنت ثم أعد المحاولة.";console.error(message);toast(message);}}}
async function showNotificationPermissionNudge(){
  const nativeAndroid=!!(window.Capacitor&&window.Capacitor.isNativePlatform&&window.Capacitor.isNativePlatform()&&window.Capacitor.getPlatform()==="android");
  if(nativeAndroid){
    const banner=$("pushPermissionNudge"),copy=$("pushPermissionNudgeText"),enable=$("pushNudgeEnable"),later=$("pushNudgeLater");
    if(!banner||!enable||!later)return;
    if(localStorage.getItem("ipf_native_push_token")){banner.hidden=true;return;}
    if(window.__wasoolPushNudgeDismissed){banner.hidden=true;return;}
    const match=(navigator.userAgent||"").match(/Android\s([0-9.]+)/i);
    const version=match?parseFloat(match[1]):0;
    if(copy){
      copy.textContent=version>0&&version<13
        ?"فعّل تنبيهات وصل لتصلك الرسائل والمكالمات. في Android 10 إلى 12 لا تظهر نافذة إذن مستقلة؛ اضغط تفعيل لتسجيل جهازك، وإذا كانت إشعارات التطبيق معطّلة من إعدادات الهاتف فعّلها يدوياً."
        :"فعّل تنبيهات وصل لتصلك الرسائل والمكالمات حتى عندما يكون التطبيق مغلقاً. عند الضغط سيطلب Android الإذن الرسمي إذا لم يكن ممنوحاً.";
    }
    banner.hidden=false;
    if(!enable.dataset.bound){
      enable.dataset.bound="1";
      enable.addEventListener("click",async()=>{
        if(enable.disabled)return;
        enable.disabled=true;enable.textContent="جارٍ تفعيل الإشعارات…";
        try{
          if(window.WasoolOneSignal&&typeof window.WasoolOneSignal.requestPermission==="function"&&version>=13){
            try{await window.WasoolOneSignal.requestPermission();}catch(error){console.warn("OneSignal permission:",error);}
          }
          if(typeof window.syncNativePushToken!=="function")throw new Error("إضافة إشعارات Android غير متاحة في هذه النسخة. حدّث التطبيق إلى أحدث إصدار.");
          const result=await window.syncNativePushToken();
          if(!result||!result.success)throw new Error(result&&result.error||"تعذر تسجيل هذا الجهاز للإشعارات");
          banner.hidden=true;
          window.__wasoolPushNudgeDismissed=true;
          toast("تم تفعيل إشعارات وصل على هذا الجهاز");
        }catch(error){
          console.warn("Enable Android notifications:",error);
          if(copy)copy.textContent=error.message||"تعذر تفعيل الإشعارات. تحقق من إعدادات التطبيق وحاول مجدداً.";
          enable.textContent="إعادة المحاولة";
        }finally{enable.disabled=false;if(!banner.hidden&&enable.textContent!=="إعادة المحاولة")enable.textContent="تفعيل الإشعارات الآن";}
      });
      later.addEventListener("click",()=>{window.__wasoolPushNudgeDismissed=true;banner.hidden=true;});
    }
    return;
  }
  if("Notification" in window&&Notification.permission==="default"){
    const button=$("enablePushButton");
    if(button)button.classList.remove("hidden");
  }
}
updateAuthMode();
if(state.token){startApp();}else{$("app").classList.add("hidden");$("auth").classList.remove("hidden");}
})();