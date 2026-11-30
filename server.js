<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<meta name="theme-color" content="#090909">
<title>إبراهيم بلس العائلي</title>

<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;500;600;700;800;900&display=swap" rel="stylesheet">
<script src="/socket.io/socket.io.js"></script>
<script src="https://cdn.jsdelivr.net/npm/livekit-client/dist/livekit-client.umd.min.js"></script>

<style>
:root{
 --gold:#d8b56b;--gold2:#f5dfaa;--bg:#080808;
 --panel:#121212;--muted:#999;--line:#302719;
}
*{box-sizing:border-box}
body{
 margin:0;background:var(--bg);color:#fff;font-family:Cairo,sans-serif;
 min-height:100vh;overflow-x:hidden;
}
body:before{
 content:"";position:fixed;inset:0;z-index:-2;
 background:
 radial-gradient(ellipse at 15% 15%,#5c421b55,transparent 40%),
 radial-gradient(ellipse at 90% 80%,#38234b44,transparent 40%),
 linear-gradient(145deg,#080808,#11100d 55%,#080808);
}
body:after{
 content:"";position:fixed;inset:-50%;z-index:-1;pointer-events:none;
 background:repeating-linear-gradient(115deg,transparent 0 90px,#d8b56b08 92px,transparent 94px);
 animation:drift 28s linear infinite;
}
@keyframes drift{to{transform:translate(100px,100px)}}
@keyframes glow{0%,100%{box-shadow:0 0 10px #d8b56b22}50%{box-shadow:0 0 28px #d8b56b66}}
@keyframes float{0%,100%{transform:translateY(0)}50%{transform:translateY(-7px)}}
@keyframes pulse{0%,100%{opacity:.5}50%{opacity:1}}
@keyframes shine{0%{background-position:0%}100%{background-position:200%}}
button,input,textarea{font:inherit}
button{cursor:pointer}
.hidden{display:none!important}
.gold{color:var(--gold2)}
.muted{color:var(--muted)}
.wrap{max-width:1100px;margin:auto;padding:14px}
header{
 position:sticky;top:0;z-index:20;backdrop-filter:blur(18px);
 background:#090909dc;border-bottom:1px solid var(--line);
}
.top{max-width:1100px;margin:auto;padding:12px 15px;display:flex;align-items:center;justify-content:space-between}
.brand{display:flex;align-items:center;gap:10px}
.lion{
 width:48px;height:48px;border-radius:16px;display:grid;place-items:center;
 background:linear-gradient(145deg,#332718,#100e0b);
 border:1px solid #9d7941;color:#f1d394;font-size:27px;
 animation:glow 4s infinite;
}
.brand strong{font-size:18px;color:var(--gold2);font-weight:900}
.brand small{display:block;color:#999;font-size:10px}
.iconbtn{
 border:1px solid var(--line);background:#17140f;color:var(--gold2);
 border-radius:13px;padding:9px 13px;font-size:19px;
}
.hero{
 position:relative;overflow:hidden;border:1px solid #70552d;
 border-radius:25px;padding:24px 19px;margin:18px 0;
 background:linear-gradient(120deg,#17130e,#090909 55%,#20182a);
}
.hero:after{
 content:"♛";position:absolute;left:18px;top:-22px;font-size:145px;
 color:#d8b56b12;animation:float 5s infinite;
}
.hero h1{font-size:25px;margin:0;color:var(--gold2);font-weight:900}
.hero p{color:#b5a78d;font-size:12px;margin:5px 0 0}
.hero .shine{
 display:inline-block;margin-top:15px;padding:7px 13px;border-radius:30px;
 color:#f6dfac;background:linear-gradient(90deg,#5a421e,#a27c3e,#5a421e);
 background-size:200%;animation:shine 5s linear infinite;font-size:11px;
}
.layout{display:grid;grid-template-columns:1fr 285px;gap:15px}
.panel{
 background:linear-gradient(145deg,#151515,#0d0d0d);
 border:1px solid #29231a;border-radius:20px;padding:15px;margin-bottom:14px;
}
.panel h3{margin:0 0 12px;color:var(--gold2);font-size:15px}
.tabs{display:flex;gap:8px;overflow:auto;margin-bottom:12px}
.tab{
 flex:1;white-space:nowrap;border:1px solid var(--line);
 background:#111;color:#b9aa8d;border-radius:12px;padding:10px 13px;font-size:12px;
}
.tab.active{background:linear-gradient(120deg,#6b4d20,#a98445);color:#fff;border-color:#d6b16b}
input,textarea{
 width:100%;background:#090909;border:1px solid #393025;
 color:white;border-radius:12px;padding:12px;outline:none;
}
input:focus,textarea:focus{border-color:var(--gold)}
.btn{
 border:1px solid #85683a;background:linear-gradient(120deg,#5b421d,#9c783d);
 color:#fff;border-radius:12px;padding:10px 15px;font-weight:700;
}
.btn.secondary{background:#17130e;border-color:#3d3020;color:var(--gold2)}
.btn.danger{background:#381b1b;border-color:#6d3030}
.btn:disabled{opacity:.5}
.row{display:flex;gap:8px;align-items:center}
.row>*{min-width:0}
.chatbox{
 height:390px;overflow:auto;display:flex;flex-direction:column;gap:10px;
 padding:5px 2px 12px;scroll-behavior:smooth;
}
.msg{
 max-width:88%;padding:10px 12px;border-radius:15px;
 background:#1a1a1a;border:1px solid #30291f;align-self:flex-start;
 overflow-wrap:anywhere;
}
.msg.mine{align-self:flex-end;background:#282013;border-color:#72552c}
.msg b{font-size:11px;color:var(--gold2)}
.msg p{margin:4px 0;font-size:13px;white-space:pre-wrap}
.msg img,.msg video{display:block;max-width:100%;max-height:250px;border-radius:10px;margin-top:7px}
.msg time{font-size:9px;color:#888}
.member{
 display:flex;align-items:center;gap:10px;padding:9px 0;
 border-bottom:1px solid #29241d;cursor:pointer;
}
.avatar{
 width:38px;height:38px;border-radius:50%;object-fit:cover;
 background:#302719;border:1px solid #866a3c;display:grid;place-items:center;
 color:var(--gold2);flex-shrink:0;
}
.dot{width:8px;height:8px;background:#48c77a;border-radius:50%;margin-right:auto}
.voice{
 border:1px solid #755b31;border-radius:20px;padding:16px;
 background:radial-gradient(circle at 50% 0,#49351b55,transparent 70%),#100f0d;
 text-align:center;
}
.voice-emblem{
 width:80px;height:80px;border-radius:50%;margin:8px auto 13px;
 display:grid;place-items:center;font-size:36px;
 background:linear-gradient(145deg,#47351d,#14110c);
 border:1px solid #b38a4c;animation:glow 3s infinite;
}
.voice-users{display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin:14px 0}
.voice-user{padding:7px 11px;border-radius:30px;background:#211b12;border:1px solid #574323;font-size:11px}
.voice-user.speaking{border-color:#e8c87e;animation:pulse 1s infinite}
.login{
 max-width:420px;margin:13vh auto;padding:25px;border-radius:24px;
 background:#12110f;border:1px solid #72552d;text-align:center;
}
.login .lion{margin:0 auto 12px;width:75px;height:75px;font-size:40px}
#toast{
 position:fixed;bottom:20px;left:50%;transform:translateX(-50%);
 background:#282116;border:1px solid #997643;color:#f5dfaa;
 border-radius:12px;padding:10px 17px;z-index:100;font-size:12px;
 max-width:90%;text-align:center;
}
.menu{
 position:absolute;left:12px;top:64px;background:#17140f;
 border:1px solid #5d4828;border-radius:14px;padding:8px;width:190px;
 box-shadow:0 15px 40px #000;z-index:30;
}
.menu button{display:block;width:100%;text-align:right;background:none;color:#e7d2a5;border:0;padding:10px}
#remoteVideos{display:flex;flex-wrap:wrap;gap:8px;justify-content:center}
#remoteVideos video,#localVideo{
 width:100%;max-width:220px;border-radius:12px;background:#000;
}
@media(max-width:760px){
 .layout{grid-template-columns:1fr}
 .hero h1{font-size:22px}
 .chatbox{height:48vh;min-height:280px}
}
</style>
</head>

<body>

<section id="loginScreen" class="login">
 <div class="lion">♛</div>
 <h2 class="gold">إبراهيم بلس العائلي</h2>
 <p class="muted">مرحباً بك في مجلس العائلة</p>
 <input id="username" maxlength="24" placeholder="اكتب اسم المستخدم">
 <button class="btn" style="width:100%;margin-top:12px" onclick="login()">دخول العائلة</button>
 <p class="muted" style="font-size:10px">استخدم اسمك المسجل إذا كانت لديك جلسة محفوظة</p>
</section>

<div id="app" class="hidden">
<header>
 <div class="top">
  <div class="brand">
   <div class="lion">♛</div>
   <div><strong>إبراهيم بلس</strong><small>العائلي • FAMILY</small></div>
  </div>
  <div class="row">
   <button class="iconbtn" onclick="toggleMenu()">☰</button>
   <div id="menu" class="menu hidden">
    <button onclick="showTab('chat')">الدردشة العائلية</button>
    <button onclick="showTab('voice')">المجلس الصوتي العام</button>
    <button onclick="loadMembers()">تحديث الأعضاء</button>
    <button onclick="logout()">تسجيل الخروج</button>
   </div>
  </div>
 </div>
</header>

<main class="wrap">
 <section class="hero">
  <h1>العائلة تجمعنا</h1>
  <p>مساحة خاصة للتواصل والمشاركة واللقاء</p>
  <span class="shine">✦ أهلاً بك في عالم إبراهيم بلس ✦</span>
 </section>

 <div class="layout">
  <section>
   <div class="tabs">
    <button id="tabChat" class="tab active" onclick="showTab('chat')">💬 الدردشة</button>
    <button id="tabVoice" class="tab" onclick="showTab('voice')">🎙 المجلس الصوتي</button>
   </div>

   <section id="chatPanel" class="panel">
    <h3>✦ الدردشة العائلية العامة</h3>
    <div id="messages" class="chatbox"></div>
    <div class="row" style="margin-bottom:8px">
     <input id="messageInput" placeholder="اكتب رسالتك للعائلة..." onkeydown="if(event.key==='Enter')sendMessage()">
     <button class="btn" onclick="sendMessage()">إرسال</button>
    </div>
    <div class="row">
     <label class="btn secondary" style="flex:1;text-align:center">
      📎 صورة أو فيديو
      <input id="mediaFile" type="file" accept="image/*,video/*" hidden onchange="uploadMedia(this)">
     </label>
     <button class="btn secondary" onclick="loadMessages()">↻ تحديث</button>
    </div>
   </section>

   <section id="voicePanel" class="panel hidden">
    <h3>✦ المجلس الصوتي العام</h3>
    <div class="voice">
     <div class="voice-emblem">🎙</div>
     <h3 style="margin:0">مجلس إبراهيم بلس العام</h3>
     <p class="muted" style="font-size:11px">اجتمعوا وتحدثوا مباشرة بالصوت</p>
     <div id="voiceStatus" class="gold" style="font-size:12px">المجلس جاهز للدخول</div>
     <div id="voiceUsers" class="voice-users"></div>
     <div id="remoteVideos"></div>
     <div class="row" style="justify-content:center;flex-wrap:wrap;margin-top:14px">
      <button id="joinVoiceBtn" class="btn" onclick="joinGroupVoice()">دخول المجلس</button>
      <button id="micBtn" class="btn secondary hidden" onclick="toggleMic()">🎙 إيقاف المايك</button>
      <button id="leaveVoiceBtn" class="btn danger hidden" onclick="leaveVoice()">مغادرة</button>
     </div>
    </div>
   </section>

   <section id="callPanel" class="panel hidden">
    <h3>✦ الاتصال الفردي</h3>
    <div id="callStatus" class="muted">لا يوجد اتصال حالياً</div>
    <div class="row" style="margin-top:10px;flex-wrap:wrap">
     <button class="btn secondary" onclick="toggleCallMic()">🎙 المايك</button>
     <button class="btn secondary" onclick="toggleCallCamera()">📷 الكاميرا</button>
     <button class="btn danger" onclick="endCall()">إنهاء الاتصال</button>
    </div>
    <div id="callVideos" style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px"></div>
   </section>
  </section>

  <aside>
   <section class="panel">
    <h3>✦ ملفي الشخصي</h3>
    <div class="row">
     <div id="myAvatar" class="avatar">♛</div>
     <div><b id="myName" class="gold">عضو العائلة</b><div class="muted" style="font-size:10px">عضو في إبراهيم بلس</div></div>
    </div>
    <label class="btn secondary" style="display:block;text-align:center;margin-top:12px">
     تغيير الصورة الشخصية
     <input type="file" accept="image/*" hidden onchange="uploadAvatar(this)">
    </label>
   </section>

   <section class="panel">
    <h3>✦ أعضاء العائلة</h3>
    <div id="members"><p class="muted" style="font-size:11px">جاري تحميل الأعضاء...</p></div>
   </section>

   <section class="panel">
    <h3>✦ حالة الاتصال</h3>
    <div id="connectionState" class="muted" style="font-size:12px">جاري الاتصال بالخادم...</div>
   </section>
  </aside>
 </div>
</main>
</div>

<div id="toast" class="hidden"></div>
<audio id="remoteAudio" autoplay></audio>

<script>
const API = location.origin;
let token = localStorage.getItem("ibp_token") || "";
let me = null;
let socket = null;
let groupRoom = null;
let callRoom = null;
let currentPeer = null;
let incomingCall = null;
let micEnabled = true;
let cameraEnabled = true;
let toastTimer = null;

function toast(message){
 const el=document.getElementById("toast");
 el.textContent=message;el.classList.remove("hidden");
 clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.add("hidden"),3000);
}
function authHeaders(){
 return {"Authorization":"Bearer "+token};
}
async function api(path,options={}){
 const headers={...(options.headers||{}),...authHeaders()};
 const response=await fetch(API+path,{...options,headers});
 let data={};try{data=await response.json()}catch{}
 if(!response.ok)throw new Error(data.error||"حدث خطأ في الاتصال");
 return data;
}
function toggleMenu(){document.getElementById("menu").classList.toggle("hidden")}
function showTab(tab){
 document.getElementById("chatPanel").classList.toggle("hidden",tab!=="chat");
 document.getElementById("voicePanel").classList.toggle("hidden",tab!=="voice");
 document.getElementById("callPanel").classList.add("hidden");
 document.getElementById("tabChat").classList.toggle("active",tab==="chat");
 document.getElementById("tabVoice").classList.toggle("active",tab==="voice");
 document.getElementById("menu").classList.add("hidden");
}
function showCallPanel(){
 document.getElementById("callPanel").classList.remove("hidden");
 document.getElementById("chatPanel").classList.add("hidden");
 document.getElementById("voicePanel").classList.add("hidden");
 document.getElementById("tabChat").classList.remove("active");
 document.getElementById("tabVoice").classList.remove("active");
}
async function login(){
 const username=document.getElementById("username").value.trim();
 if(username.length<3){toast("الاسم يجب أن يكون 3 أحرف على الأقل");return}
 try{
  const data=await fetch(API+"/api/join",{
   method:"POST",headers:{"Content-Type":"application/json"},
   body:JSON.stringify({username,token})
  }).then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error);return d});
  token=data.token;localStorage.setItem("ibp_token",token);
  me=data.user;startApp();
 }catch(e){toast(e.message)}
}
async function restoreSession(){
 if(!token)return;
 try{me=await api("/api/me");startApp()}catch{token="";localStorage.removeItem("ibp_token")}
}
function logout(){
 if(socket)socket.disconnect();
 leaveVoice();endCall();
 localStorage.removeItem("ibp_token");token="";me=null;
 document.getElementById("app").classList.add("hidden");
 document.getElementById("loginScreen").classList.remove("hidden");
}
function startApp(){
 document.getElementById("loginScreen").classList.add("hidden");
 document.getElementById("app").classList.remove("hidden");
 document.getElementById("myName").textContent=me.username;
 setAvatar(document.getElementById("myAvatar"),me.avatar);
 connectSocket();loadMessages();loadMembers();
}
function setAvatar(el,url){
 if(url){el.innerHTML="";const img=document.createElement("img");img.src=url;img.className="avatar";el.appendChild(img)}
 else el.textContent="♛";
}
function connectSocket(){
 if(socket)socket.disconnect();
 socket=io(API,{auth:{token}});
 socket.on("connect",()=>{document.getElementById("connectionState").textContent="متصل بالخادم ✓";});
 socket.on("disconnect",()=>{document.getElementById("connectionState").textContent="انقطع الاتصال بالخادم";});
 socket.on("connect_error",e=>{document.getElementById("connectionState").textContent=e.message;});
 socket.on("family:new-message",addMessage);
 socket.on("members:online",loadMembers);
 socket.on("call:incoming",handleIncomingCall);
 socket.on("call:accepted",async()=>{if(currentPeer)await connectIndividualCall(currentPeer,"audio")});
 socket.on("call:rejected",()=>{toast("تم رفض الاتصال");endCall(false)});
 socket.on("call:ended",()=>{toast("انتهى الاتصال");endCall(false)});
}
async function loadMessages(){
 try{
  const list=await api("/api/room-messages");
  const box=document.getElementById("messages");box.innerHTML="";
  list.forEach(addMessage);box.scrollTop=box.scrollHeight;
 }catch(e){toast(e.message)}
}
function addMessage(m){
 const box=document.getElementById("messages");
 if(!box||document.querySelector('[data-mid="'+m.id+'"]'))return;
 const item=document.createElement("div");
 item.className="msg "+(m.senderId===me.id?"mine":"");
 item.dataset.mid=m.id;
 const name=document.createElement("b");name.textContent=m.senderName||"عضو العائلة";
 const p=document.createElement("p");p.textContent=m.message||"";
 item.append(name);
 if(m.message)item.append(p);
 if(m.mediaUrl){
  if(m.mediaType==="video"){
   const v=document.createElement("video");v.src=m.mediaUrl;v.controls=true;v.playsInline=true;item.append(v);
  }else{
   const img=document.createElement("img");img.src=m.mediaUrl;img.loading="lazy";item.append(img);
  }
 }
 const time=document.createElement("time");
 time.textContent=m.createdAt?new Date(m.createdAt).toLocaleTimeString("ar-SA",{hour:"2-digit",minute:"2-digit"}):"";
 item.append(time);box.append(item);box.scrollTop=box.scrollHeight;
}
function sendMessage(){
 const input=document.getElementById("messageInput");
 const message=input.value.trim();if(!message)return;
 if(!socket?.connected){toast("الاتصال بالخادم غير متاح");return}
 socket.emit("family:message",{message},res=>{
  if(res?.error)toast(res.error);else input.value="";
 });
}
async function uploadMedia(input){
 const file=input.files[0];if(!file)return;
 if(file.size>100*1024*1024){toast("الملف أكبر من 100 ميجابايت");input.value="";return}
 try{
  toast("جاري رفع الملف...");
  const form=new FormData();form.append("file",file);form.append("visibility","public");
  const result=await api("/api/upload",{method:"POST",body:form});
  socket.emit("family:message",{
   message:"",mediaUrl:result.url,mediaPublicId:result.publicId,mediaType:result.type
  },res=>{if(res?.error)toast(res.error);else toast("تم إرسال الملف")});
 }catch(e){toast(e.message)}
 input.value="";
}
async function uploadAvatar(input){
 const file=input.files[0];if(!file)return;
 try{
  const form=new FormData();form.append("file",file);form.append("visibility","profile");
  const result=await api("/api/upload",{method:"POST",body:form});
  const updated=await api("/api/profile",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({avatar:result.url})});
  me=updated;setAvatar(document.getElementById("myAvatar"),me.avatar);toast("تم تحديث الصورة");
 }catch(e){toast(e.message)}
 input.value="";
}
async function loadMembers(){
 try{
  const users=await api("/api/members");
  const box=document.getElementById("members");box.innerHTML="";
  users.forEach(u=>{
   const el=document.createElement("div");el.className="member";
   const av=document.createElement("div");av.className="avatar";
   if(u.avatar){const img=document.createElement("img");img.src=u.avatar;img.className="avatar";av.replaceWith(img)}else av.textContent="♛";
   const name=document.createElement("div");name.style.fontSize="12px";name.textContent=u.username;
   const dot=document.createElement("span");dot.className="dot";dot.style.background=u.online?"#48c77a":"#777";
   el.append(av,name,dot);
   el.onclick=()=>memberActions(u);
   box.append(el);
  });
  if(!users.length)box.innerHTML='<p class="muted" style="font-size:11px">لا يوجد أعضاء آخرون حالياً</p>';
 }catch(e){console.log(e)}
}
async function memberActions(user){
 const action=prompt("عضو: "+user.username+"\nاكتب 1 لإرسال طلب صداقة\nاكتب 2 لاتصال صوتي\nاكتب 3 لاتصال فيديو");
 if(action==="1"){
  try{await api("/api/friends/request",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({userId:user.id})});toast("تم إرسال طلب الصداقة")}
  catch(e){toast(e.message)}
 }
 if(action==="2"||action==="3"){
  if(!user.online){toast("العضو غير متصل حالياً");return}
  currentPeer=user.id;
  socket.emit("call:invite",{receiverId:user.id,callType:action==="3"?"video":"audio"},res=>{
   if(res?.error)toast(res.error);else{toast("تم إرسال طلب الاتصال");showCallPanel()}
  });
 }
}

/* المجلس الصوتي العام - يحتاج endpoint إضافياً في server.js */
async function joinGroupVoice(){
 if(groupRoom)return;
 try{
  document.getElementById("voiceStatus").textContent="جاري الاتصال بالمجلس...";
  const data=await api("/api/voice/room-token",{
   method:"POST",headers:{"Content-Type":"application/json"},
   body:JSON.stringify({room:"family-general"})
  });
  if(!data.serverUrl||!data.token)throw Error("بيانات اتصال المجلس غير مكتملة");
  groupRoom=new LivekitClient.Room({adaptiveStream:true,dynacast:true});
  groupRoom.on(LivekitClient.RoomEvent.TrackSubscribed,(track,publication,participant)=>{
   if(track.kind==="audio"){
    const el=track.attach();el.autoplay=true;document.body.append(el);
   }else if(track.kind==="video"){
    const el=track.attach();el.style.maxWidth="220px";el.style.borderRadius="12px";
    document.getElementById("remoteVideos").append(el);
   }
   renderVoiceUsers();
  });
  groupRoom.on(LivekitClient.RoomEvent.TrackUnsubscribed,(track)=>{
   track.detach().forEach(el=>el.remove());renderVoiceUsers();
  });
  groupRoom.on(LivekitClient.RoomEvent.ParticipantConnected,renderVoiceUsers);
  groupRoom.on(LivekitClient.RoomEvent.ParticipantDisconnected,renderVoiceUsers);
  groupRoom.on(LivekitClient.RoomEvent.Disconnected,()=>{groupRoom=null;voiceUi(false)});
  await groupRoom.connect(data.serverUrl,data.token);
  await groupRoom.localParticipant.setMicrophoneEnabled(true);
  micEnabled=true;voiceUi(true);renderVoiceUsers();
  document.getElementById("voiceStatus").textContent="أنت الآن داخل المجلس العام";
 }catch(e){
  groupRoom=null;voiceUi(false);document.getElementById("voiceStatus").textContent=e.message;
  toast(e.message);
 }
}
function voiceUi(joined){
 document.getElementById("joinVoiceBtn").classList.toggle("hidden",joined);
 document.getElementById("micBtn").classList.toggle("hidden",!joined);
 document.getElementById("leaveVoiceBtn").classList.toggle("hidden",!joined);
}
async function toggleMic(){
 if(!groupRoom)return;
 micEnabled=!micEnabled;
 await groupRoom.localParticipant.setMicrophoneEnabled(micEnabled);
 document.getElementById("micBtn").textContent=micEnabled?"🎙 إيقاف المايك":"🔇 تشغيل المايك";
}
function renderVoiceUsers(){
 if(!groupRoom)return;
 const box=document.getElementById("voiceUsers");box.innerHTML="";
 const people=[groupRoom.localParticipant,...Array.from(groupRoom.remoteParticipants.values())];
 people.forEach(p=>{
  const el=document.createElement("span");el.className="voice-user";
  el.textContent=(p.identity===me.id?"أنت":p.name||"عضو")+(p.isSpeaking?" 🎙":"");
  if(p.isSpeaking)el.classList.add("speaking");
  box.append(el);
 });
}
async function leaveVoice(){
 if(groupRoom){try{await groupRoom.disconnect()}catch{}groupRoom=null}
 document.getElementById("remoteVideos").innerHTML="";
 document.getElementById("voiceUsers").innerHTML="";
 document.getElementById("voiceStatus").textContent="غادرت المجلس";
 voiceUi(false);
}

/* الاتصال الفردي الصوتي والفيديو عبر LiveKit */
async function handleIncomingCall(data){
 incomingCall=data;
 const answer=confirm("اتصال "+(data.callType==="video"?"فيديو":"صوتي")+" وارد من "+data.callerName+"\nهل تريد الرد؟");
 if(!answer){socket.emit("call:reject",{callerId:data.callerId});return}
 currentPeer=data.callerId;
 socket.emit("call:accept",{callerId:data.callerId});
 await connectIndividualCall(data.callerId,data.callType,data.roomName);
}
async function connectIndividualCall(peerId,type="audio",knownRoom){
 try{
  const data=await api("/api/calls/token",{
   method:"POST",headers:{"Content-Type":"application/json"},
   body:JSON.stringify({peerId})
  });
  callRoom=new LivekitClient.Room();
  callRoom.on(LivekitClient.RoomEvent.TrackSubscribed,(track)=>{
   const el=track.attach();el.autoplay=true;
   if(track.kind==="video"){el.style.maxWidth="220px";document.getElementById("callVideos").append(el)}
   else document.body.append(el);
  });
  callRoom.on(LivekitClient.RoomEvent.TrackUnsubscribed,track=>track.detach().forEach(el=>el.remove()));
  await callRoom.connect(data.serverUrl,data.token);
  await callRoom.localParticipant.setMicrophoneEnabled(true);
  if(type==="video")await callRoom.localParticipant.setCameraEnabled(true);
  document.getElementById("callStatus").textContent="المكالمة متصلة";
  showCallPanel();
 }catch(e){toast("تعذر بدء المكالمة: "+e.message);endCall(false)}
}
async function toggleCallMic(){
 if(!callRoom)return;
 const enabled=callRoom.localParticipant.isMicrophoneEnabled;
 await callRoom.localParticipant.setMicrophoneEnabled(!enabled);
}
async function toggleCallCamera(){
 if(!callRoom)return;
 const enabled=callRoom.localParticipant.isCameraEnabled;
 await callRoom.localParticipant.setCameraEnabled(!enabled);
}
async function endCall(notify=true){
 if(notify&&currentPeer&&socket)socket.emit("call:end",{peerId:currentPeer});
 if(callRoom){try{await callRoom.disconnect()}catch{}callRoom=null}
 document.getElementById("callVideos").innerHTML="";
 document.getElementById("callStatus").textContent="لا يوجد اتصال حالياً";
 currentPeer=null;
}

restoreSession();
</script>
</body>
</html>
