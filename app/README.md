# دليل واجهة بيّاض

لكل قسم مسار في Next.js App Router. افتح `page.js` لمعرفة نقطة دخول الصفحة، و`_components/` لتعديل العرض والنماذج، و`_api/` لمعرفة الطلبات التي يرسلها المتصفح إلى [NestJS](../backend/README.md). تبقى ملفات `_client/` للسلوك الذي يحتاج حالة الجلسة أو أحداث المتصفح.

## أين أعدّل نموذجًا؟

- **تسجيل مزرعة ومالك** يفتح `/login?step=register` [نموذج التسجيل](login/_components/login.js). تجمع `loginCredentials` البيانات ويرسلها `register` في [ملف الحساب](login/_api/auth.js) إلى `POST /api/register`.
- **إضافة موظف للمزرعة** افتح `userDialogs['add-user']` في [الإعدادات](settings/_components/settings.js). يرسل `addUser` في [طلبات الإعدادات](settings/_api/settings.js) البيانات إلى `POST /api/users`.
- **استلام قطيع** يبدأ من [القطعان](flocks/_components/flocks.js). تجد الحقول والقيم المقترحة في [نموذج القطيع](flocks/_components/flock-fields.js) ونوع الطلب في [عمليات القطعان](flocks/_api/flocks.js). يستخدم القطيع الجديد `flock` والافتتاحي `open_flock`. يرسل [حفظ الحركات](_api/events.js) الطلب إلى `POST /api/event` ليعالج الخادم الحركة وآثارها المحاسبية معًا.

## صفحات المزرعة

| القسم | الصفحة | العرض والنماذج | طلبات المتصفح |
| --- | --- | --- | --- |
| الدخول والتسجيل والاستعادة | [login](login/page.js) | [النماذج](login/_components/login.js) | [الحساب](login/_api/auth.js) |
| لوحة التحكم | [dashboard](dashboard/page.js) | [المؤشرات](dashboard/_components/dashboard.js) | [حالة الشهر المشتركة](dashboard/_api/state.js) |
| الحظائر والأصول | [assets](assets/page.js) | [الأصول والتخصيص](assets/_components/) | [حركات الأصول](assets/_api/assets.js) |
| القطعان | [flocks](flocks/page.js) | [القائمة والنماذج](flocks/_components/) | [دورة القطيع](flocks/_api/flocks.js) |
| المشتريات والمخزون | [inventory](inventory/page.js) | [المخزون والنماذج](inventory/_components/) | [حركات المخزون](inventory/_api/inventory.js) |
| المخازن الاحترافية | [stock](stock/page.js) و[الشاشات الفرعية](stock/%5Bview%5D/page.js) | [المستودعات والطلبات والتقارير والتتبع](stock/_components/) | [المستندات والإشعارات](stock/_api/documents.js) |
| الأصناف | [items](items/page.js) | [الدليل والاستيراد](items/_components/) | [حفظ الأصناف](items/_api/items.js) |
| مجموعات الأصناف | [item-groups](item-groups/page.js) | [المجموعات](item-groups/_components/) | [حفظ المجموعات](item-groups/_api/item-groups.js) |
| وحدات القياس | [units](units/page.js) | [الدليل والاستيراد](units/_components/) | [حفظ الوحدات](units/_api/units.js) |
| فئات الوحدات | [unit-categories](unit-categories/page.js) | [الفئات](unit-categories/_components/) | [حفظ الفئات](unit-categories/_api/unit-categories.js) |
| معاملات التحويل | [unit-conversions](unit-conversions/page.js) | [المعاملات والحاسبة](unit-conversions/_components/) | [حفظ التحويلات](unit-conversions/_api/unit-conversions.js) |
| الإنتاج اليومي | [daily](daily/page.js) | [الإنتاج والبيض](daily/_components/) | [اليومية والتالف والافتتاحي](daily/_api/daily.js) |
| المبيعات | [sales](sales/page.js) | [البيع والذمم](sales/_components/) | [البيع](sales/_api/sales.js) |
| المحاسبة | [accounts](accounts/page.js) و[صفحات الدفاتر والتقارير](accounts/%5Bview%5D/page.js) | [الفواتير والبنوك والأطراف والدفاتر والتقارير](accounts/_components/) | [طلبات المحاسبة](accounts/_api/) |
| التقارير والإقفال | [reports](reports/page.js) | [التقارير والتصدير](reports/_components/) | [الإقفال والإصدارات](reports/_api/reports.js) |
| التدقيق | [audit](audit/page.js) | [السجل والتفاصيل](audit/_components/) | [السجل والتعديل والإلغاء](audit/_api/audit.js) |
| الاشتراك | [subscription](subscription/page.js) | [الباقات وسجل التجديد](subscription/_components/) | [طلبات الاشتراك](subscription/_api/subscription.js) |
| الإعدادات | [settings](settings/page.js) | [المستخدمون والترجمات](settings/_components/) | [طلبات الإعدادات](settings/_api/settings.js) |

## إدارة المنصة

تستخدم [صفحة الإدارة](admin/page.js) [جلسة المدير](admin/_api/session.js) و[اتصال الإدارة](admin/_api/request.js). لكل مجلد في الجدول التالي صفحته ومكوناته وطلباته.

| القسم | الصفحة | المكونات | الطلبات |
| --- | --- | --- | --- |
| المزارع | [farms](admin/farms/page.js) | [القائمة والمحرر](admin/farms/_components/) | [المزارع](admin/farms/_api/) |
| الباقات | [plans](admin/plans/page.js) | [الباقات](admin/plans/_components/) | [الباقات](admin/plans/_api/) |
| النشاط | [activity](admin/activity/page.js) | [النشاط](admin/activity/_components/) | [الملخص](admin/activity/_api/) |
| سجل التجديد | [renewal-history](admin/renewal-history/page.js) | [السجل](admin/renewal-history/_components/) | [السجل والتحديثات](admin/renewal-history/_api/) |
| سجل البريد | [email-log](admin/email-log/page.js) | [البريد](admin/email-log/_components/) | [السجل](admin/email-log/_api/) |
| إعدادات الإرسال | [smtp](admin/smtp/page.js) | [الإعدادات](admin/smtp/_components/) | [الإرسال](admin/smtp/_api/) |

## المحاسبة اليومية والنظام الأحترافي

يعرض [مكوّن المحاسبة](accounts/_components/workspace.js) الملخص اليومي عند فتح `/accounts`، والدليل القابل للبحث عند فتح `/accounts/professional`. تبقى روابط التقارير مستقلة وتخضع [لقائمة المسارات](accounts/_components/menu.js). تشترك الشاشتان في بيانات الشهر وصلاحيات المالك والمحاسب. تضبط [نافذة الحركة](_components/event-dialog.js) عرض الحقول الإضافية مع إبقاء القيم الافتراضية في النموذج.

يستعمل [محرّر التحصيل](accounts/_components/parties/collections.js) و[المطابقة الجماعية](accounts/_components/parties/matching.js) [حسابات العملات المشتركة](../public/invoice-currency.js) نفسها التي يراجعها الخادم عند الحفظ.

## ما تشترك فيه الصفحات

- يقرأ [FarmPage](_components/FarmPage.js) لغة الصفحة على الخادم. يعرض [FarmClient](_components/FarmClient.js) هيكل React ويربطه [بوحدات المزرعة](_client/mount-farm.js). تحتفظ مكونات الأقسام بقوالب العرض الحالية، ويعيد المحرر التركيز والمسودات بعد إعادة العرض. يزيل العميل المستمعين ويلغي الطلبات والتحديثات الحية عند مغادرة الصفحة.
- يضيف [عميل HTTP](_api/http.js) لغة العرض ورمز المزرعة. تجمع [نافذة الحركة](_components/event-dialog.js) الحقول المشتركة مع حقول القسم. يستخدم [الحفظ](_client/submit.js) نتيجة الترجمة لعرض رسالة واحدة بعد اكتمال الطلب.
- يعالج [التنقل](_client/navigation.js) الشهر والعودة بعد الدخول. يطبّق [دليل الروابط](../public/farm-routes.js) قائمة المسارات والمعاملات المسموحة. يتشارك المساران `/` و`/dashboard` لوحة التحكم.
- تستخدم المعاينة المستقلة [مدخل المزرعة](../public/farm.js) و[مدخل الإدارة](../public/admin.js). تحتفظ بعض ملفات `public/` بمسارات الاستيراد السابقة للاختبارات والشيفرة المشتركة. عدّل التنفيذ في مجلد القسم. تبقى التنسيقات والقواميس في `public/`.
