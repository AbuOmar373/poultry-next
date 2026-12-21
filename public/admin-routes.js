// Shared by the admin shell, login redirect and both page servers. Keep user
// text, email addresses and form values out of URLs and sign-in redirects.
const tenant = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const plan = /^(monthly|annual|pkg-[a-z0-9-]{1,64})$/;
const page = /^[1-9]\d{0,8}$/;
const day = /^20\d{2}-\d{2}-\d{2}$/;
const sections = {
  farms: {
    status: /^(accessible|enabled|suspended|active|scheduled|expiring|pending|expired|cancelled)$/,
    plan: /^(monthly|annual|pkg-[a-z0-9-]{1,64}|unlimited|custom|trial)$/,
    page, new: /^1$/, subscription: tenant, edit: plan,
  },
  plans: { new: /^1$/, edit: plan },
  'renewal-history': { tenant, status: /^(pending|approved|declined)$/, from: day, to: day, page, subscription: tenant },
  activity: { page },
  smtp: {},
  'email-log': { type: /^(test|reset|changed)$/, status: /^(pending|sent|failed)$/, page },
};

export const adminPaths = Object.freeze(['/admin', ...Object.keys(sections).map((name) => '/admin/' + name)]);

export function adminReturnURL(candidate) {
  if (typeof candidate !== 'string') return null;
  const [path, query] = candidate.split('#', 1)[0].split('?', 2);
  const pathname = path.replace(/\/$/, '');
  if (!adminPaths.includes(pathname)) return null;
  const input = new URLSearchParams(query);
  const output = new URLSearchParams();
  for (const [name, rule] of Object.entries(sections[pathname.split('/')[2] || 'farms'])) {
    const value = input.get(name);
    if (!value || !rule.test(value) || (name === 'page' && value === '1')) continue;
    if (rule === day && (!Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)) continue;
    if (output.has('new') || output.has('subscription')) break;
    output.set(name, value);
  }
  return pathname + (output.size ? '?' + output : '');
}
