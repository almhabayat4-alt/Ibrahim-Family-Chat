# وصل — مشروع Android مستقل

هذا المجلد هو غلاف Android مستقل لتطبيق وصل باستخدام Capacitor 7، مع إضافة Capacitor Push Notifications لتسجيل رمز FCM لكل عضو بعد تسجيل الدخول.

- اسم التطبيق: وصل
- Android applicationId: `com.wasool.mobile`
- واجهة التطبيق: `www/` وتُبنى إلى `dist/`
- API الحالي: https://ibrahim-family-chat.onrender.com
- لا يغيّر هذا المشروع موقع الويب أو Render أو PostgreSQL.

## بناء APK

يُنشئ GitHub Actions مشروع Android الأصلي ويُنتج Debug APK على فرع `wasool-capacitor-android-shell`.

يلزم إضافة GitHub Actions secret باسم `WASOOL_GOOGLE_SERVICES_JSON` يحتوي ملف Firebase Android `google-services.json` المسجّل للمعرّف `com.wasool.mobile`. لا تضع الملف أو مفاتيح Firebase Admin في Git.

بعد نجاح البناء، حمّل artifact باسم `wasool-android-debug-apk` من صفحة Actions وثبّته على جهاز Android حقيقي للاختبار.

## ربط FCM

يطلب `www/native-push.js` إذن الإشعارات، يستقبل رمز الجهاز من Capacitor، ثم يرسله بعد تسجيل دخول العضو إلى:
`POST /api/push/native-token`

التحقق يتم من:
`GET /api/push/native-status`

ويجب أن يكون سر Firebase Admin `FIREBASE_SERVICE_ACCOUNT_JSON` مضبوطًا مسبقًا في Render حتى يستطيع الخادم إرسال الرسائل. هذا السر منفصل عن ملف `google-services.json`.

## ملاحظات

- مجلد `android/` يُولّد أثناء CI ولا يُحفظ في Git.
- لا يوجد APK نهائي أو اختبار إشعارات على جهاز حقيقي حتى الآن.
- هذا الإعداد لا يجهز iOS؛ إشعارات iPhone ومكالمات VoIP تتطلب APNs وPushKit/CallKit حسب السيناريو.
- أبقِ Render وقاعدة البيانات كما هما، ولا تدمج الفرع قبل الاختبارات.
