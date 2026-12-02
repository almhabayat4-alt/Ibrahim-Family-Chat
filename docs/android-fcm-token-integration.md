# وصل — Android / Capacitor / Firebase Cloud Messaging

## فصل مشروع Android عن الإنتاج

يُبنى تطبيق Android المستقل داخل `wasool-android/` باستخدام Capacitor 7. لا نغيّر مشروع الويب الأساسي ولا خادم Render ولا قاعدة PostgreSQL في هذا المسار.

- اسم التطبيق: وصل
- Android applicationId / Capacitor appId: `com.wasool.mobile`
- واجهة التطبيق المعبأة: `wasool-android/www/` وتُبنى إلى `wasool-android/dist/`
- API وSocket.IO وLiveKit: الخادم الحالي `https://ibrahim-family-chat.onrender.com`
- لا تستخدم `server.url` في إعداد Capacitor؛ يجب أن تُحمّل الواجهة المحلية المعبأة داخل التطبيق، بينما تتصل الواجهة بخدمات Render عبر عناوين API الصريحة.

## آلية البناء

ملف GitHub Actions: `.github/workflows/android-apk.yml`

عند الدفع إلى فرع `wasool-capacitor-android-shell` مع تغيير داخل `wasool-android/**`، أو عند تشغيل workflow يدويًا، يقوم CI بـ:
1. تثبيت Node 20 وJava 21 وAndroid SDK.
2. تثبيت Capacitor 7 وPush Notifications plugin وبناء الواجهة باستخدام Vite.
3. إنشاء مشروع Android الأصلي عبر `npx cap add android`.
4. وضع ملف Firebase Android client config داخل `android/app/google-services.json` مؤقتًا في بيئة CI.
5. إضافة Google Services Gradle plugin وإذن Android 13+ للإشعارات ثم مزامنة Capacitor.
6. بناء Debug APK ورفعه كـ GitHub Actions artifact لمدة 14 يومًا.

لا يُحفظ مجلد Android الناتج ولا ملف `google-services.json` في Git. هذا مقصود لتجنب إدخال إعدادات محلية أو أسرار إلى المستودع.

## إعداد Firebase المطلوب

1. في Firebase Console، سجّل تطبيق Android بالمعرّف الدقيق `com.wasool.mobile`.
2. نزّل `google-services.json` لهذا التطبيق.
3. أضف محتوى الملف في GitHub Repository Settings → Secrets and variables → Actions باسم:
   `WASOOL_GOOGLE_SERVICES_JSON`
4. لا ترفع الملف إلى المحادثة ولا تضعه في Git. وهو إعداد عميل Android وليس مفتاح Firebase Admin.

خادم Render يستخدم سرًا مختلفًا باسم `FIREBASE_SERVICE_ACCOUNT_JSON` لحساب Firebase Admin. لا نغيّر هذا المتغير ولا قاعدة البيانات ضمن هذا الفرع.

## تسجيل رمز FCM للعضو

`wasool-android/www/native-push.js`:
- يطلب إذن الإشعارات من نظام Android.
- ينشئ قناة `ibrahim_calls`.
- يستقبل رمز FCM من Capacitor.
- يحفظ الرمز بعد وجود جلسة دخول، ويرسل الرمز إلى `POST /api/push/native-token` باستخدام JWT الحالي.
- يعيد محاولة المزامنة إذا وصل الرمز قبل تسجيل دخول العضو.

للتحقق بعد تثبيت APK وتسجيل الدخول، اطلب `GET /api/push/native-status` من جلسة العضو. يجب أن تظهر `devices` بقيمة 1 أو أكثر و`firebaseReady: true`.

## حدود الاختبار

نجاح بناء APK لا يثبت وحده وصول الإشعارات. يجب تثبيت التطبيق على Android حقيقي، والسماح بالإشعارات، وتسجيل الدخول، ثم اختبار:
- التطبيق مفتوح.
- التطبيق في الخلفية.
- الشاشة مقفلة.
- انتهاء التطبيق/إغلاقه، بحسب سلوك النظام وإعدادات الجهاز.

يجب أن يرسل الخادم FCM payload مناسبًا يحتوي على notification/data وقناة المكالمات والأولوية المطلوبة. استقبال المكالمات بواجهة مكالمة نظام كاملة قد يحتاج تنفيذ Android native إضافيًا مثل foreground service / full-screen intent وفق قيود Android الحديثة.

## iOS

هذا الفرع يجهز Android فقط. iOS يحتاج إعداد APNs منفصلًا، ومكالمات VoIP الواردة قد تتطلب PushKit وCallKit مع حساب Apple Developer. لا نعتبر إشعارات iPhone أو المكالمات عند إغلاق التطبيق جاهزة نتيجة هذا العمل.

## حماية الإنتاج

- لا تعدّل قاعدة Render ولا تحذف أو تنقل بيانات الأعضاء أو الرسائل.
- لا تغيّر خدمة Render أو إعداد النشر التلقائي.
- لا تدمج هذا الفرع مع `main` قبل اكتمال البناء والاختبار على جهاز فعلي.
