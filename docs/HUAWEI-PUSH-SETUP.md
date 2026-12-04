# إعداد إشعارات Huawei Push Kit لتطبيق وصل

يدعم هذا الفرع مسارين منفصلين:
- Firebase Cloud Messaging للأجهزة التي تتوفر فيها خدمات Google.
- Huawei Push Kit للأجهزة التي تتوفر فيها خدمات HMS.

## إعداد AppGallery Connect المطلوب مرة واحدة

1. سجّل الدخول إلى [AppGallery Connect](https://developer.huawei.com/consumer/en/service/josp/agc/index.html).
2. أنشئ مشروعاً ثم أضف تطبيق Android بالمعرّف نفسه تماماً: `com.ibrahimfamily.connect`.
3. فعّل Push Kit للتطبيق من إدارة واجهات API / Grow > Push Kit.
4. أضف بصمة SHA-256 لشهادة التوقيع التي سيُوقّع بها APK. يجب أن تطابق الشهادة الفعلية في APK؛ تغيير شهادة التوقيع يجعل البصمة غير مطابقة.
5. نزّل ملف `agconnect-services.json` من إعدادات المشروع.

## إضافة ملف Huawei إلى GitHub

ضع الملف في هذا المسار داخل الفرع `huawei-push-integration`:

`huawei/agconnect-services.json`

ملف AGConnect إعداد عميل للتطبيق، وليس بديلاً عن سر الخادم. لا تضع App Secret أو مفاتيح OAuth داخل هذا الملف أو في كود JavaScript.

## إعداد خادم Render

أضف متغيري البيئة التاليين في خدمة Render، من AppGallery Connect:

- `HUAWEI_APP_ID`: App ID الخاص بتطبيق Android.
- `HUAWEI_APP_SECRET`: App Secret الخاص بالتطبيق، ويجب أن يبقى سرياً في Render فقط.

أبقِ `FIREBASE_SERVICE_ACCOUNT_JSON` كما هو؛ لا تستبدله ببيانات Huawei. يستخدم الخادم كل مزود لأجهزته المسجلة.

## ما الذي يفعله مسار البناء

بعد إنشاء مشروع Capacitor Android، يشغّل GitHub Actions السكربت `scripts/prepare-huawei-android.js`، الذي يضيف جسر Capacitor الأصلي، ومكتبة HMS Push، ومستودع Huawei Maven، ويطبق AGConnect Gradle plugin إذا وجد ملف الإعداد.

إذا لم يوجد ملف Huawei أو لم تُضف متغيرات Render، يستمر بناء Firebase، لكن لا تعتبر إشعارات Huawei مفعّلة بعد.

## التحقق النهائي

بعد ضبط الملف والمتغيرات وبصمة التوقيع:
1. شغّل بناء APK من فرع `huawei-push-integration`.
2. ثبّت APK على جهاز Huawei الذي يحتوي على HMS Core.
3. سجّل الدخول إلى وصل وفعّل الإشعارات.
4. تحقق من ظهور جهاز Huawei في `/api/push/native-status` ضمن `huaweiDevices`.
5. أرسل رسالة ومكالمة اختباراً بعد إغلاق التطبيق.

ملاحظة: نجاح إنشاء رمز Push لا يثبت وصول الإشعار؛ يجب اختبار الإرسال والاستقبال على جهاز فعلي. كما قد تؤثر إعدادات توفير الطاقة والتشغيل التلقائي في تسليم التنبيهات.
