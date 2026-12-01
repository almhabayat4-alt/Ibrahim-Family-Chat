import { PushNotifications } from '@capacitor/push-notifications';
const API='https://ibrahim-family-chat.onrender.com';
let currentToken='';
let syncTimer=null;
async function saveToken(){
 const auth=localStorage.getItem('ipf_token');
 if(!auth||!currentToken)return;
 const stamp=auth.slice(-16)+':'+currentToken;
 if(localStorage.getItem('ipf_native_push_saved')===stamp)return;
 const response=await fetch(API+'/api/push/native-token',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+auth},body:JSON.stringify({token:currentToken,platform:'android'})});
 const data=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error(data.error||'تعذر تسجيل إشعارات الجهاز');
 localStorage.setItem('ipf_native_push_token',currentToken);
 localStorage.setItem('ipf_native_push_saved',stamp);
 const status=document.getElementById('pushStatus');if(status)status.textContent='تم ربط إشعارات المكالمات بهذا الجهاز';
}
async function startPush(){
 if(!window.Capacitor?.isNativePlatform?.())return;
 try{
  let permission=await PushNotifications.checkPermissions();
  if(permission.receive!=='granted')permission=await PushNotifications.requestPermissions();
  if(permission.receive!=='granted')return;
  await PushNotifications.createChannel({id:'ibrahim_calls',name:'مكالمات وصل',description:'تنبيهات المكالمات الواردة',importance:5,sound:'default',vibration:true});
  await PushNotifications.addListener('registration',async ({value})=>{currentToken=value;try{await saveToken()}catch(error){console.error('FCM token save:',error)}});
  await PushNotifications.addListener('registrationError',error=>console.error('FCM registration error:',error));
  await PushNotifications.addListener('pushNotificationReceived',notification=>console.info('Wasool notification received',notification));
  await PushNotifications.addListener('pushNotificationActionPerformed',action=>{
   const data=action.notification?.data||{};
   window.dispatchEvent(new CustomEvent('ibrahim:push-open',{detail:data}));
  });
  await PushNotifications.register();
  if(!syncTimer)syncTimer=window.setInterval(()=>saveToken().catch(error=>console.error('FCM sync:',error)),8000);
 }catch(error){console.error('Wasool push setup:',error)}
}
document.addEventListener('DOMContentLoaded',startPush);
