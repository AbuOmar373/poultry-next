# دليل الباك إند في بيّاض

ابدأ من [وحدات الأقسام](src/modules/features.module.ts). يحتوي كل قسم على ملف `module.ts` لتسجيل المكوّنات، و`controller.ts` لتعريف المسارات، و`service.ts` لتنفيذ العملية، ومجلد `dto/` يصف بيانات الطلبات. عدّل ملفات TypeScript في `backend/src` ثم شغّل `pnpm run build:api` من جذر المشروع لتحديث JavaScript في `backend/dist`.

## أين أجد الملفات؟

| القسم | مجلدات المصدر |
| --- | --- |
| التسجيل والدخول والمستخدمون | [auth](src/modules/auth/) · [users](src/modules/users/) |
| حالة المزرعة وإعداداتها والاشتراك | [dashboard](src/modules/dashboard/) · [settings](src/modules/settings/) · [subscriptions](src/modules/subscriptions/) |
| القطعان والحظائر والإنتاج | [flocks](src/modules/flocks/) · [barns](src/modules/barns/) · [production](src/modules/production/) |
| المخزون والمستودعات والأصول | [inventory](src/modules/inventory/) · [locations](src/modules/locations/) · [assets](src/modules/assets/) |
| الأصناف والمجموعات | [items](src/modules/items/) · [item-groups](src/modules/item-groups/) |
| وحدات القياس | [units](src/modules/units/) · [unit-categories](src/modules/unit-categories/) · [unit-conversions](src/modules/unit-conversions/) |
| المبيعات والمشتريات | [sales](src/modules/sales/) · [purchases](src/modules/purchases/) |
| دليل الحسابات والدفاتر والقوالب | [accounts](src/modules/accounts/) · [ledger](src/modules/ledger/) · [ledger-templates](src/modules/ledger-templates/) |
| المحاسبة والاستحقاقات وحقوق الملكية | [accounting](src/modules/accounting/) · [accruals](src/modules/accruals/) · [equity](src/modules/equity/) |
| البنوك وأدوات الدفع والتحصيل | [banking](src/modules/banking/) · [bank-instruments](src/modules/bank-instruments/) · [collections](src/modules/collections/) |
| العملات والضرائب | [exchange-rates](src/modules/exchange-rates/) · [foreign-currency](src/modules/foreign-currency/) · [tax](src/modules/tax/) |
| الإقفال والتقارير الشهرية | [periods](src/modules/periods/) · [monthly-reports](src/modules/monthly-reports/) |
| التدقيق والنسخ الاحتياطي والترجمة | [audit](src/modules/audit/) · [translations](src/modules/translations/) |
| دخول مدير النظام وإدارة المزارع | [admin-auth](src/modules/admin-auth/) · [admin-tenants](src/modules/admin-tenants/) |
| الباقات والتجديد والبريد | [admin-plans](src/modules/admin-plans/) · [admin-renewals](src/modules/admin-renewals/) · [admin-mail](src/modules/admin-mail/) |
| توافق طلبات الحركات والتعريفات | [events](src/modules/events/) · [masters](src/modules/masters/) |

## مثال استلام قطيع

يستقبل [FlocksController](src/modules/flocks/flocks.controller.ts) طلب `POST /api/flocks` بالحقول المعرّفة في [CreateFlockDto](src/modules/flocks/dto/flocks.dto.ts). يحدّد [FlocksService](src/modules/flocks/flocks.service.ts) نوع الحركة. يستخدم المثال بيانات افتراضية لحظيرة موجودة وفترة مفتوحة.

```json
{
  "ref": "CH-001",
  "date": "2026-06-01",
  "code": "F01",
  "barn": "H01",
  "count": "100",
  "price": "2",
  "freight": "10",
  "party": "مورد الصيصان"
}
```

لا يزال `POST /api/event` يقبل الحقول نفسها داخل `event` مع `type: "flock"`. يمرّ الطلبان بالخدمة نفسها ويستعملان مرجع المستند نفسه لمنع التكرار. يسجّل `POST /api/flocks/opening` قطيعًا افتتاحيًا، ويستقبل `POST /api/flocks/ready` بدء الإنتاج. راجع [خريطة أنواع الحركات ومساراتها](../tests/fixtures/event-routes.json) لبقية الأنواع، وأضف البادئة `/api/` إلى المسار.

يستقبل `POST /api/master` الحقول `kind` و`value` و`originalCode` عند التعديل. تقبل مسارات التعريفات المباشرة مثل `POST /api/barns` و`POST /api/items` الحقول مباشرة، ويتحدد النوع من المسار. يشرح [اختبار التعريفات](../tests/master-endpoints.test.mjs) التوافق في الاتجاهين.

## كيف يمرّ الطلب؟

1. يربط [AppModule](src/app.module.ts) الوحدات بمصدر بيانات TypeORM. يشغّل [ApplicationJobs](src/common/application-jobs.ts) التهيئة والمهام المجدولة مرة واحدة.
2. يختار [OperationInterceptor](src/common/operation.interceptor.ts) سياسة الطلب من بيانات المتحكم. تتحقق [طبقة الطلب](../lib/server.mjs) من المصدر والحجم والجلسة والمزرعة، وتفصل [جلسة المنصة](../lib/admin-api.mjs) عن جلسة المزرعة.
3. يقرأ المتحكم السياق من `@Context()` والبيانات من `@Body()`. يستدعي الخدمة داخل المعاملة الحالية. يصف DTO شكل البيانات في TypeScript، وتتولى قواعد النطاق التحقق الفعلي من القيم ورسائل الخطأ المترجمة.
4. يستخدم [حفظ الحركات](src/common/event.ts) صلاحيات الدور ثم يمرّر الحركة إلى [مخزن المعاملة](../lib/store.mjs). يتحقق [محرك الحسابات](../lib/engine.mjs) من الأرصدة والقيود. يُشتق وضع القطيع من جدول الحركات، وتبقى الجداول والترحيلات القائمة مشتركة بين الواجهة وأدوات الصيانة.
5. بعد نجاح المعاملة يبدأ التصدير والعمل الخارجي. تُعاد مراجعة الجلسة عند استئناف عمليات التكامل. تبقى اتصالات الإشعارات خارج المعاملة.

## إضافة عملية واختبارها

- حدّد مسار العملية في متحكم القسم، ومرّر السياق أولًا ثم جسم الطلب إلى الخدمة. يعتمد [الاستدعاء داخل العملية](src/common/in-process.ts) على ترتيب الوسيطين نفسه ويستخدم وحدات NestJS دون تشغيل خادم أو جدولة أعمال.
- تتطلب مسارات المزرعة جلسة افتراضيًا. استخدم `@FarmData()` للعمليات التي تتعامل مع بيانات المزرعة الحالية، و`@TranslatedInput()` للكتابات التي تتطلب لغة إدخال صالحة عند إرسالها. يجمع `@FarmEntry()` الخاصيتين. تراجع الخدمة أيضًا صلاحيات الدور.
- عند إضافة نوع حركة، اربط نوعه بخدمة القسم في [EventsService](src/modules/events/events.service.ts) وأضفه إلى [أنواع الطلبات](src/modules/events/dto/events.dto.ts) وخريطة الاختبار. عند إضافة تعريف راجع [MastersService](src/modules/masters/masters.service.ts).
- شغّل `pnpm test` لبناء الخادم وفحص المسارات والتعامل مع بيانات معزولة. شغّل `pnpm build` قبل `pnpm test:browser` لاختبار صفحات Next.js مع الخادم الفعلي. عند اختبار PostgreSQL استخدم `FARM_TEST_POSTGRES` لقاعدة اختبار مؤقتة فقط.
