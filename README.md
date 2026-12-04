Ibrahim Plus Family

منصة إبراهيم بلس العائلية للتواصل والدردشة

منصة عائلية خاصة للتواصل بين أفراد الأسرة، تجمع بين المحادثات العامة والخاصة، وإدارة الأصدقاء، والخصوصية، ومشاركة الصور والفيديو، والمكالمات الصوتية والمرئية.

✨ المميزات

- تسجيل الدخول وحفظ الجلسة.
- دردشة عائلية عامة وفورية.
- محادثات خاصة بين الأصدقاء.
- إرسال واستقبال طلبات الصداقة.
- قبول ورفض طلبات الصداقة.
- إدارة قائمة الأصدقاء.
- حظر المستخدمين وإلغاء الحظر.
- إعدادات الخصوصية.
- التحكم في استقبال الرسائل الخاصة.
- مشاركة الصور والفيديو.
- رفع الوسائط باستخدام Cloudinary.
- ملفات شخصية وصور للمستخدمين.
- معرفة الأعضاء المتصلين.
- مؤشر الكتابة في المحادثات.
- مكالمات صوتية ومرئية باستخدام LiveKit.
- تحديثات فورية باستخدام Socket.IO.
- قاعدة بيانات PostgreSQL.
- تصميم عربي RTL متوافق مع الجوال.

🛠️ التقنيات المستخدمة

- Node.js 20+
- Express.js
- Socket.IO
- PostgreSQL
- JWT
- Cloudinary
- LiveKit
- HTML / CSS / JavaScript

📦 متطلبات التشغيل

- Node.js إصدار 20 أو أحدث.
- قاعدة بيانات PostgreSQL.
- حساب Cloudinary لرفع الصور والفيديو.
- إعداد LiveKit للمكالمات.
- Render Web Service للنشر.

🚀 التشغيل محليًا

npm install
npm start

🔐 متغيرات البيئة

DATABASE_URL=
JWT_SECRET=
CLIENT_ORIGIN=
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=
LIVEKIT_API_KEY=
LIVEKIT_API_SECRET=
LIVEKIT_URL=
FIREBASE_SERVICE_ACCOUNT_JSON=
HUAWEI_APP_ID=
HUAWEI_APP_SECRET=

يجب وضع القيم الحقيقية في إعدادات البيئة، وعدم نشر مفاتيح الاتصال أو الأسرار في ملفات الواجهة أو المستودع العام. لإشعارات Android عبر Firebase Cloud Messaging، أضف متغير FIREBASE_SERVICE_ACCOUNT_JSON في إعدادات خدمة Render، وضع فيه محتوى ملف حساب الخدمة JSON من Firebase (Project settings ← Service accounts ← Generate new private key). لا ترفع ملف حساب الخدمة إلى GitHub ولا ترسله في المحادثات. لدعم أجهزة Huawei، أضف HUAWEI_APP_ID وHUAWEI_APP_SECRET في Render فقط، وجهّز ملف agconnect-services.json وفق docs/HUAWEI-PUSH-SETUP.md.

🌐 النشر

يمكن نشر المشروع باستخدام Render Web Service مع ربط قاعدة بيانات PostgreSQL وإضافة متغيرات البيئة المطلوبة.

📁 هيكل المشروع

Ibrahim-Family-Chat/
├── server.js
├── package.json
├── public/
│   └── index.html
└── README.md

🏷️ اسم المشروع

Ibrahim Plus Family
إبراهيم بلس العائلي

منصة عائلية خاصة للتواصل، تجمع أفراد الأسرة في مكان واحد.
