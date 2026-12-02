"use strict";

const SHELL_CACHE = "wasool-shell-v1";
self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const isNavigation = request.mode === "navigate";
  const isAppScript = url.pathname === "/app.js";
  const isAppStyle = url.pathname === "/wasool.css";
  if (!isNavigation && !isAppScript && !isAppStyle) return;
  event.respondWith((async () => {
    const cache = await caches.open(SHELL_CACHE);
    const cacheKey = isNavigation ? new Request(new URL("/", self.location.origin).href) : request;
    try {
      const response = await fetch(request, { cache: "no-store" });
      if (response.ok) await cache.put(cacheKey, response.clone());
      return response;
    } catch (error) {
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
      return new Response("تعذر الاتصال مؤقتاً. تحقق من الإنترنت ثم أعد المحاولة.", {
        status: 503,
        headers: { "Content-Type": "text/plain; charset=utf-8" }
      });
    }
  })());
});
self.addEventListener("install",event=>{self.skipWaiting();});
self.addEventListener("activate",event=>{event.waitUntil(self.clients.claim());});
self.addEventListener("push",event=>{event.waitUntil((async()=>{let payload={};try{payload=event.data?event.data.json():{};}catch{payload={body:event.data?event.data.text():"لديك إشعار جديد"};}const kind=payload.kind||"call";const windows=await self.clients.matchAll({type:"window",includeUncontrolled:true});const visible=windows.find(client=>client.visibilityState==="visible"&&new URL(client.url).origin===self.location.origin);if(visible){visible.postMessage({type:kind==="message"?"OPEN_PENDING_MESSAGE":kind==="friend"?"OPEN_FRIEND_REQUEST":"OPEN_PENDING_CALL",payload});return;}const title=payload.title||(kind==="message"?"رسالة جديدة — وصل للاتصالات":kind==="friend"?"طلب صداقة جديد — وصل للاتصالات":"مكالمة واردة — وصل للاتصالات");await self.registration.showNotification(title,{body:payload.body||"لديك إشعار جديد",icon:"/icon.svg",badge:"/icon.svg",tag:"wasool-"+kind+"-"+(payload.id||payload.callId||Date.now()),renotify:true,requireInteraction:kind==="call",data:{url:"/",kind,callId:payload.callId||null,senderId:payload.senderId||null}});})());});
self.addEventListener("notificationclick",event=>{event.notification.close();event.waitUntil((async()=>{const windows=await self.clients.matchAll({type:"window",includeUncontrolled:true});const data=event.notification.data||{};for(const client of windows){if(new URL(client.url).origin===self.location.origin){await client.focus();client.postMessage({type:data.kind==="message"?"OPEN_PENDING_MESSAGE":data.kind==="friend"?"OPEN_FRIEND_REQUEST":"OPEN_PENDING_CALL",payload:data});return;}}await self.clients.openWindow(new URL("/",self.location.origin).href);})());});
