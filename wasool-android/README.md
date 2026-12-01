# وصل — مشروع Android مستقل

هذه بداية مشروع Android جديد لتطبيق وصل، منفصل عن APK المنشور سابقاً.

- معرّف التطبيق الجديد: `com.wasool.mobile`
- الاسم الظاهر: وصل
- التقنية: Capacitor 7 + Firebase Cloud Messaging عبر إضافة Push Notifications.
- خادم التطبيق الحالي: https://ibrahim-family-chat.onrender.com/

## المطلوب قبل بناء APK
1. إعداد تطبيق Android في Firebase بالمعرّف `com.wasool.mobile` وتنزيل `google-services.json`.
2. وضع الملف في `android/app/google-services.json` بعد إنشاء مجلد Android.
3. ضبط سر Firebase Admin في Render باسم `FIREBASE_SERVICE_ACCOUNT_JSON`.
4. بناء التطبيق واختبار الإشعارات على جهاز فعلي في الخلفية وبعد إغلاق التطبيق.

## البناء
```bash
npm install
npm run android:add
# انسخ google-services.json إلى android/app/
npm run android:sync
npm run android:open
```

## تنبيه
هذا إصدار جديد بمعرّف مختلف، وليس تحديثاً فوق APK القديم. لا تحذف النسخة القديمة قبل اختبار الجديدة. هذا المستودع لا يتضمن APK مبنياً أو مفاتيح Firebase أو مفاتيح توقيع.
