# وصل — مشروع Android مستقل

جهزنا هيكل مشروع أندرويد جديد باسم «وصل» ويستخدم واجهة وصل الحالية وخادمها، مع تجهيز جسر تسجيل رمز Firebase Cloud Messaging.

- اسم التطبيق: وصل
- معرّف Android الجديد: `com.wasool.mobile`
- خادم الخدمة الحالي: https://ibrahim-family-chat.onrender.com/
- التقنية: Capacitor 7 + Vite + Firebase Cloud Messaging plugin.

## بناء التطبيق
يتطلب جهاز كمبيوتر عليه Node.js 20+ وAndroid Studio وبيئة Android SDK.

```bash
npm install
npm run android:add
```

بعد إنشاء مجلد `android`:
1. أنشئ Android app في Firebase بالمعرّف `com.wasool.mobile`.
2. نزّل `google-services.json` وضعه داخل `android/app/`.
3. تأكد من تفعيل Google Services Gradle plugin في مشروع Android الذي أنشأه Capacitor، ثم نفّذ:
```bash
npm run android:sync
npm run android:open
``
4. ابنِ APK من Android Studio واختبر الإشعارات على جهاز حقيقي.

## إعداد الخادم
يجب ضبط متغير Render السري `FIREBASE_SERVICE_ACCOUNT_JSON` بمحتوى حساب خدمة Firebase Admin. لا تضع هذا المفتاح في GitHub أو داخل التطبيق.

## مهم قبل الاستخدام
- هذا تطبيق جديد مستقل بمعرّف `com.wasool.mobile`؛ لا يستبدل APK القديم ولا يحدّثه فوقه. احتفظ بالقديم إلى أن تختبر الجديد.
- الملفات الحالية تجهز الواجهة وربط FCM، لكنها ليست APK مبنياً بعد.
- لم يتم اختبار استقبال المكالمات عند إغلاق التطبيق بعد؛ لا تعتبر الميزة مكتملة حتى نجاح الاختبار على جهاز فعلي.
- لا يوجد ملف توقيع أو `google-services.json` في المستودع.
