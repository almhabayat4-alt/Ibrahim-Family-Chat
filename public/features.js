
(() => {
'use strict';
const $ = id => document.getElementById(id);
const token = () => localStorage.getItem('ipf_token') || '';
const api = async (url, options = {}) => {
  const headers = {...(options.headers || {}), Authorization:'Bearer '+token()};
  if (options.body) headers['Content-Type'] = 'application/json';
  const r = await fetch(url, {...options, headers});
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'تعذر تنفيذ الطلب');
  return data;
};
const say = msg => window.toast ? window.toast(msg) : alert(msg);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let liveRoom = null, liveKind = null, activeCall = null;
const nav = document.querySelector('.nav'), main = document.querySelector('.content');
if (!nav || !main) return;
const style = document.createElement('style');
style.textContent = '.feature-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}.feature-card{padding:16px;border:1px solid var(--line);border-radius:18px;background:#ffffff08}.feature-actions,.voice-controls{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}.voice-status{text-align:center;padding:20px;border:1px solid var(--line);border-radius:18px;background:#ffffff08}.voice-status strong{display:block;font-size:20px;margin:8px}.voice-controls{justify-content:center}.call-overlay{position:fixed;inset:0;z-index:50;background:#050711dd;display:grid;place-items:center;padding:18px}.call-dialog{width:min(420px,100%);padding:22px;border-radius:22px;background:#171d33;border:1px solid var(--line);text-align:center}.call-dialog .avatar{margin:0 auto 12px;width:64px;height:64px}.call-videos{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-top:14px}.call-videos video{width:100%;max-height:280px;background:#050711;border-radius:14px}';
document.head.appendChild(style);
[['blocked','🚫','الحظر'],['voice','🎙️','الغرفة الصوتية'],['calls','📞','المكالمات']].forEach(item => {
 const b=document.createElement('button'); b.dataset.featureView=item[0]; b.innerHTML='<span class="navicon">'+item[1]+'</span>'+item[2]; nav.appendChild(b);
});
main.insertAdjacentHTML('beforeend',
'<section id="blockedFeatureView" class="view hidden"><div class="viewhead"><h2>🚫 إدارة الحظر</h2><button class="btn" id="refreshBlocked">تحديث</button></div><div class="glass profile"><h3>حظر عضو</h3><div class="field"><label>اختر عضو العائلة</label><select class="search" id="blockMemberSelect"><option value="">تحميل الأعضاء…</option></select></div><button class="btn danger" id="blockMemberBtn">حظر العضو</button></div><div class="glass profile" style="margin-top:14px"><h3>قائمة المحظورين</h3><div id="blockedItems" class="feature-grid"></div></div></section>'+
'<section id="voiceFeatureView" class="view hidden"><div class="viewhead"><h2>🎙️ مجلس الصوت العائلي</h2><span class="pill">غرفة جماعية</span></div><div class="glass profile"><div class="voice-status"><div style="font-size:34px">🎧</div><strong id="voiceStatus">الغرفة غير متصل بها</strong><span class="muted small" id="voiceMembers">ادخل للتحدث مباشرة مع أفراد العائلة</span></div><div class="voice-controls"><button class="btn primary" id="joinVoice">دخول الغرفة</button><button class="btn" id="muteVoice" disabled>كتم المايك</button><button class="btn danger" id="leaveVoice" disabled>مغادرة الغرفة</button></div><div id="voiceAudio" class="hidden"></div></div></section>'+
'<section id="callsFeatureView" class="view hidden"><div class="viewhead"><h2>📞 المكالمات الخاصة</h2><span class="pill">للأصدقاء</span></div><div class="glass profile"><p class="muted small">اختر صديقاً لبدء مكالمة صوتية أو مرئية. سيصل للطرف الآخر طلب قبول.</p><div id="callFriends" class="feature-grid"></div></div><div id="activeCallPanel" class="glass profile hidden" style="margin-top:14px"><div class="viewhead"><h3 id="activeCallTitle">المكالمة</h3><span class="pill" id="activeCallType">صوتية</span></div><div id="callVideos" class="call-videos"></div><div class="voice-controls"><button class="btn" id="toggleCallMic">كتم المايك</button><button class="btn" id="toggleCallCamera">إيقاف الكاميرا</button><button class="btn danger" id="endCall">إنهاء المكالمة</button></div></div></section>'
);
function showFeature(id) {
 document.querySelectorAll('.content > .view').forEach(v=>v.classList.add('hidden'));
 const section=$(id+'FeatureView'); if(section)section.classList.remove('hidden');
 document.querySelectorAll('.nav button').forEach(b=>b.classList.toggle('active',b.dataset.featureView===id));
 if(window.state)window.state.view=id;
 if(id==='blocked')loadBlocked(); if(id==='calls')loadCallFriends();
}
nav.addEventListener('click',e=>{const b=e.target.closest('[data-feature-view]');if(b)showFeature(b.dataset.featureView);});
async function loadBlocked(){
 const box=$('blockedItems'), select=$('blockMemberSelect');
 try{
  const results=await Promise.all([api('/api/blocked'),api('/api/members')]);
  const blocked=results[0], members=results[1], blockedIds=new Set(blocked.map(u=>String(u.id)));
  select.innerHTML='<option value="">اختر عضواً…</option>'+members.filter(u=>!blockedIds.has(String(u.id))).map(u=>'<option value="'+esc(u.id)+'">'+esc(u.username)+'</option>').join('');
  box.innerHTML=blocked.length?blocked.map(u=>'<article class="feature-card"><strong>'+esc(u.username)+'</strong><div class="muted small">ضمن قائمة الحظر</div><div class="feature-actions"><button class="btn primary" data-unblock="'+esc(u.id)+'">فك الحظر</button></div></article>').join(''):'<div class="empty">قائمة الحظر فارغة</div>';
 }catch(e){box.textContent=e.message;}
}
$('refreshBlocked').onclick=loadBlocked;
$('blockMemberBtn').onclick=async()=>{
 const userId=$('blockMemberSelect').value;if(!userId)return say('اختر عضواً أولاً');
 if(!confirm('هل تريد حظر هذا العضو؟'))return;
 try{await api('/api/block',{method:'POST',body:JSON.stringify({userId})});say('تم حظر العضو');loadBlocked();}catch(e){say(e.message);}
};
$('blockedItems').onclick=async e=>{
 const b=e.target.closest('[data-unblock]');if(!b)return;
 try{await api('/api/block/'+encodeURIComponent(b.dataset.unblock),{method:'DELETE'});say('تم فك الحظر');loadBlocked();}catch(err){say(err.message);}
};
function lk(){return window.LivekitClient||window.LiveKit||window.livekitClient||null;}
function resetRoom(){
 liveRoom=null;liveKind=null;
 $('voiceStatus').textContent='الغرفة غير متصل بها';$('voiceMembers').textContent='ادخل للتحدث مباشرة مع أفراد العائلة';
 $('joinVoice').disabled=false;$('muteVoice').disabled=true;$('leaveVoice').disabled=true;$('muteVoice').textContent='كتم المايك';
 $('voiceAudio').innerHTML='';$('callVideos').innerHTML='';$('activeCallPanel').classList.add('hidden');
}
async function connectRoom(data,kind){
 const client=lk();if(!client||!client.Room)throw new Error('تعذر تحميل خدمة الصوت والفيديو. حدّث الصفحة وحاول ثانية.');
 const room=new client.Room({adaptiveStream:true,dynacast:true});
 room.on(client.RoomEvent.TrackSubscribed,(track,pub,participant)=>{
  const el=track.attach();el.autoplay=true;
  if(track.kind==='video'){$('callVideos').appendChild(el);el.playsInline=true;}
  else $('voiceAudio').appendChild(el);
 });
 room.on(client.RoomEvent.TrackUnsubscribed,track=>track.detach().forEach(el=>el.remove()));
 room.on(client.RoomEvent.Disconnected,()=>{if(liveRoom===room)resetRoom();});
 await room.connect(data.serverUrl,data.token);
 await room.localParticipant.setMicrophoneEnabled(true);
 liveRoom=room;liveKind=kind;
 if(kind==='voice'){$('voiceStatus').textContent='أنت داخل مجلس العائلة الصوتي';$('voiceMembers').textContent=(room.remoteParticipants.size+1)+' مشارك';$('joinVoice').disabled=true;$('muteVoice').disabled=false;$('leaveVoice').disabled=false;}
 else{$('activeCallPanel').classList.remove('hidden');$('activeCallTitle').textContent='متصل مع '+(activeCall.name||'صديقك');$('activeCallType').textContent=activeCall.type==='video'?'مكالمة فيديو':'مكالمة صوتية';$('toggleCallCamera').style.display=activeCall.type==='video'?'':'none';if(activeCall.type==='video')await room.localParticipant.setCameraEnabled(true);}
}
async function leaveRoom(notifyPeer){
 const oldKind=liveKind,room=liveRoom;liveRoom=null;if(room)await room.disconnect();
 if(oldKind==='call'&&notifyPeer&&activeCall&&window.state&&window.state.socket)window.state.socket.emit('call:end',{peerId:activeCall.peerId});
 activeCall=null;resetRoom();
}
$('joinVoice').onclick=async()=>{
 try{$('joinVoice').disabled=true;const data=await api('/api/voice/room-token',{method:'POST',body:'{}'});await connectRoom(data,'voice');}
 catch(e){$('joinVoice').disabled=false;say(e.message);}
};
$('leaveVoice').onclick=()=>leaveRoom(false);
$('muteVoice').onclick=async()=>{
 if(!liveRoom)return;const enabled=!liveRoom.localParticipant.isMicrophoneEnabled;await liveRoom.localParticipant.setMicrophoneEnabled(enabled);$('muteVoice').textContent=enabled?'كتم المايك':'تشغيل المايك';
};
async function loadCallFriends(){
 const box=$('callFriends');
 try{const friends=await api('/api/friends');box.innerHTML=friends.length?friends.map(u=>'<article class="feature-card"><strong>'+esc(u.username)+'</strong><div class="muted small">'+(u.online?'متصل الآن':'غير متصل')+'</div><div class="feature-actions"><button class="btn primary" data-call="'+esc(u.id)+'" data-type="audio" data-name="'+esc(u.username)+'">اتصال صوتي</button><button class="btn" data-call="'+esc(u.id)+'" data-type="video" data-name="'+esc(u.username)+'">اتصال فيديو</button></div></article>').join(''):'<div class="empty">أضف أفراد العائلة إلى قائمة الأصدقاء أولاً</div>';}catch(e){box.textContent=e.message;}
}
function emitAck(socket,event,payload){
 return new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('لم يصل رد من الخادم')),10000);socket.emit(event,payload,r=>{clearTimeout(timer);if(!r||!r.success)reject(new Error((r&&r.error)||'تعذر تنفيذ الطلب'));else resolve(r);});});
}
async function inviteCall(peerId,type,name){
 const socket=window.state&&window.state.socket;if(!socket||!socket.connected)return say('اتصال الشات غير جاهز، حدّث الصفحة');
 if(liveRoom)await leaveRoom(false);
 activeCall={peerId,type,name,role:'caller'};
 try{await emitAck(socket,'call:invite',{receiverId:peerId,callType:type});say('أرسلنا طلب المكالمة، انتظر قبول الطرف الآخر');}
 catch(e){activeCall=null;say(e.message);}
}
$('callFriends').onclick=e=>{const b=e.target.closest('[data-call]');if(b)inviteCall(b.dataset.call,b.dataset.type,b.dataset.name);};
async function connectPrivateCall(peerId){
 try{const data=await api('/api/calls/token',{method:'POST',body:JSON.stringify({peerId})});await connectRoom(data,'call');}
 catch(e){say(e.message);await leaveRoom(false);}
}
$('toggleCallMic').onclick=async()=>{if(!liveRoom)return;const enabled=!liveRoom.localParticipant.isMicrophoneEnabled;await liveRoom.localParticipant.setMicrophoneEnabled(enabled);$('toggleCallMic').textContent=enabled?'كتم المايك':'تشغيل المايك';};
$('toggleCallCamera').onclick=async()=>{if(!liveRoom)return;const enabled=!liveRoom.localParticipant.isCameraEnabled;await liveRoom.localParticipant.setCameraEnabled(enabled);$('toggleCallCamera').textContent=enabled?'إيقاف الكاميرا':'تشغيل الكاميرا';};
$('endCall').onclick=()=>leaveRoom(true);
function incoming(data){
 const overlay=document.createElement('div');overlay.className='call-overlay';overlay.id='incomingCallOverlay';
 overlay.innerHTML='<div class="call-dialog"><div class="avatar">📞</div><h3>مكالمة واردة</h3><p>'+esc(data.callerName||'أحد أفراد العائلة')+' يطلب '+(data.callType==='video'?'مكالمة فيديو':'مكالمة صوتية')+'</p><div class="feature-actions" style="justify-content:center"><button class="btn primary" id="acceptIncoming">قبول</button><button class="btn danger" id="rejectIncoming">رفض</button></div></div>';
 document.body.appendChild(overlay);
 $('acceptIncoming').onclick=async()=>{overlay.remove();window.state.socket.emit('call:accept',{callerId:data.callerId});activeCall={peerId:data.callerId,type:data.callType,name:data.callerName,role:'receiver'};await connectPrivateCall(data.callerId);};
 $('rejectIncoming').onclick=()=>{overlay.remove();window.state.socket.emit('call:reject',{callerId:data.callerId});};
}
function wireSocket(){
 const socket=window.state&&window.state.socket;if(!socket||socket.__featuresWired)return;socket.__featuresWired=true;
 socket.on('call:incoming',incoming);
 socket.on('call:accepted',data=>{if(activeCall&&activeCall.role==='caller'&&data.userId===activeCall.peerId)connectPrivateCall(activeCall.peerId);});
 socket.on('call:rejected',()=>{say('الطرف الآخر رفض المكالمة');activeCall=null;});
 socket.on('call:ended',()=>{say('انتهت المكالمة');leaveRoom(false);});
 socket.on('disconnect',()=>{if(liveRoom)leaveRoom(false);});
}
const watcher=setInterval(()=>{wireSocket();if(window.state&&window.state.socket&&window.state.socket.__featuresWired)clearInterval(watcher);},500);
const home=document.querySelector('#homeView .gridcards');
if(home)home.insertAdjacentHTML('beforeend',
 '<div class="glass membercard"><div class="avatar">🎙️</div><div class="info"><strong>الغرفة الصوتية</strong><span class="muted small">تحدثوا كلكم مع بعض</span><button class="btn small" data-open-feature="voice">دخول الغرفة</button></div></div>'+
 '<div class="glass membercard"><div class="avatar">📞</div><div class="info"><strong>المكالمات</strong><span class="muted small">صوت وفيديو مع الأصدقاء</span><button class="btn small" data-open-feature="calls">فتح المكالمات</button></div></div>'+
 '<div class="glass membercard"><div class="avatar">🚫</div><div class="info"><strong>الحظر</strong><span class="muted small">إدارة المحظورين</span><button class="btn small" data-open-feature="blocked">إدارة الحظر</button></div></div>');
document.addEventListener('click',e=>{const b=e.target.closest('[data-open-feature]');if(b)showFeature(b.dataset.openFeature);});
})();
