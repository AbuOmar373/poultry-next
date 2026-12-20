<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## نشر بيّاض على خادم الإنتاج

- قبل الدفع اقرأ [مسار النشر](.github/workflows/deploy-production.yml) و[إعداد الإنتاج](compose.production.yaml). افحص `git status --short --branch` و`git fetch origin main` و`git log --oneline HEAD..origin/main`. راجع الملفات المقصودة صراحةً عبر `git diff --cached` و`git diff --cached --check`، ثم ادفع إلى `main` عند طلب النشر. تجنّب الدفع القسري. أبقِ `.env.local` و`.admin-setup.txt` وبيانات المزارع والنسخ الاحتياطية ونماذج الترجمة ومفاتيح SSH خارج Git.
- استخدم Node.js 24 وpnpm 10.28.0 مع `pnpm install --frozen-lockfile` و`pnpm build` و`pnpm test` و`pnpm test:browser`. يحتاج اختبار المتصفح إلى Chromium. وجّه `FARM_TEST_POSTGRES` إلى قاعدة اختبار مؤقتة فقط. راجع توافق أي ترحيل جديد مع الإصدار السابق قبل الدفع. تتطلب الترحيلات غير المتوافقة خطة صيانة واستعادة مستقلة.
- يبدأ **Deploy production** عند الدفع إلى `main` أو التشغيل اليدوي من الفرع نفسه. يبني GitHub صورة واحدة لـNestJS وNext.js وينشرها في `ghcr.io/abuomar373/poultry-next`، ويختبر بصمتها مع SQLite وPostgreSQL 18 وChromium. تُفحص نماذج الترجمة على الخادم قبل التفعيل. يتخطى المسار النشر إذا سبقته نسخة أحدث على `main`.
- تقتصر بيئة GitHub `production` على فرع `main`. تستخدم أسرار `DEPLOY_HOST` و`DEPLOY_USER` و`DEPLOY_SSH_KEY` و`DEPLOY_KNOWN_HOSTS`. يتصل [عميل النشر](.github/scripts/deploy-over-ssh.sh) عبر SSH بحساب `poultry-ci`، ويرسل اعتماد GHCR المؤقت عبر الإدخال القياسي. احتفظ بالتحقق الصارم من بصمة المضيف.
- يعمل التطبيق في `/opt/poultry-next` خلف Nginx على `127.0.0.1:8085` ويتصل بقاعدة ودور `poultry_next` عبر `shared-postgres:5432` على الشبكة الداخلية `platform-db-poultry`. يحفظ ملف `.env` المحمي اتصال القاعدة ومفتاح SMTP ومرجع الصورة. تستخدم الحاوية وحدة `poultry-next_data` ومجلد `.translation/models` للقراءة فقط. احفظ النماذج الأربعة وبصماتها في `.deploy/models.sha256`. يجهّز `pnpm translation:setup` النماذج على جهاز موثوق عند إعادة تهيئة الخادم.
- يحتفظ مسؤول الخادم بنسخ مملوكة للجذر من [البوابة](infrastructure/deploy-ssh-gateway.sh) في `/usr/local/libexec/poultry-gateway` و[أمر التثبيت](infrastructure/deploy-production.sh) في `/usr/local/libexec/poultry-deploy` وملف Compose في `/opt/poultry-next/compose.yaml`. حدّث هذه الملفات إداريًا عند تغيّرها، بعد مراجعتها وفحص `bash -n` و`docker compose config --quiet`. تقتصر صلاحية sudo للحساب على أمر التثبيت دون وسائط. استخدم `restrict,command="/usr/local/libexec/poultry-gateway"` للمفتاح العام في `authorized_keys`، وافحص نجاح `poultry-probe` ورفض أمر عام مثل `id`.
- راقب [تشغيلات النشر](https://github.com/AbuOmar373/poultry-next/actions/workflows/deploy-production.yml) حتى النهاية. تحقّق من تطابق SHA وبصمة الصورة عبر `poultry-status` و`/opt/poultry-next/.deploy/last-healthy-release.env` مع التشغيل المطلوب. افحص [الدخول](https://poultry.alaram.net/login) و[جلسة المزرعة](https://poultry.alaram.net/api/session). قد يستجيب الإصدار السابق برمز 200.
- عند الفشل ابدأ بأول خطوة فاشلة. افحص حساب النشر ومطابقة مفتاحه مع سر البيئة عند `Permission denied`. طابق بصمة المضيف من مصدر إداري موثوق قبل تحديث `DEPLOY_KNOWN_HOSTS` عند `Host key verification failed`. عند نجاح البناء وبقاء SHA مطابقًا لـ`main` أعد تشغيل الوظائف الفاشلة. عند فشل التفعيل يحاول أمر النشر إعادة الصورة السابقة. تتطلب استعادة البيانات مراجعة النسخة المشفّرة السابقة للترحيل في `/var/backups/alaram-rebuild/poultry-*.cms` وتحديد أثرها على أي سجلات أحدث.
