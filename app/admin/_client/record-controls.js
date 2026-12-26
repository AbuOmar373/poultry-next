import { installChoiceSearch } from '../../../public/choice-search.js';
import { installRecordLinks } from '../../../public/record-links.js';

export function installAdminRecords(root, model, ui, plans, { planSelection, run, modal }) {
  const { t, date } = ui;
  const { localizedPlan, durationLabel, priceLabel } = plans;
  const removeChoices = installChoiceSearch(root, {
    recordSearch({ id }) {
      if (!model.admin || !model.data) return;
      if (id === 'tenant-plan' || id === 'adm-plan') {
        // The editor can display a renewal snapshot instead of the live plan.
        return {
          fields: ['code', 'name'],
          describe: ({ value, label }) => ({ code: value, name: label }),
        };
      }
      if (id === 'renewal-tenant') {
        const names = new Map(model.data.tenants.map(({ tenant, farmName }) => [tenant, farmName]));
        return {
          fields: ['code', 'name'],
          describe: ({ value, label }) => ({ code: value, name: names.get(value) ?? label }),
        };
      }
    },
  });
  function adminRecordPreview({ id, value, form, selectedOptions }) {
    if (!model.admin || !model.data || !value || selectedOptions?.[0]?.disabled) return;
    if (id === 'tenant-plan' || id === 'adm-plan') {
      const item = id === 'adm-plan' ? planSelection(form).shown : model.data.plans?.find((entry) => entry.id === value);
      if (!item) return;
      const { name, features } = localizedPlan(item);
      return {
        type: t('plan'), title: name, code: item.id,
        fields: [
          [t('planDuration'), durationLabel(item)],
          [t('planPrice'), priceLabel(item)],
          [t('planFeatures'), features.slice(0, 2).join(' · ')],
        ],
      };
    }
    if (id === 'renewal-tenant') {
      const row = model.data.tenants.find((entry) => entry.tenant === value);
      if (!row) return;
      const fields = [
        [t('status'), t(row.active ? 'enabled' : 'suspended')],
        [t('plan'), row.package ? localizedPlan(row.package).name : t(row.plan)],
        [t('subscription'), t(row.subscriptionStatus)],
      ];
      if (row.end) fields.push([t('end'), date(row.end)]);
      return { type: t('farm'), title: row.farmName, code: row.tenant, fields };
    }
  }
  const removeLinks = installRecordLinks(root, ({ id, value }) => {
    if (!model.admin || !model.data || !value) return;
    if (id === 'tenant-plan' || id === 'adm-plan') {
      const item = model.data.plans?.find((entry) => entry.id === value);
      if (item) return {
        label: t('editPlan') + ' · ' + localizedPlan(item).name,
        open: () => run(() => modal('edit-plan', item)),
      };
    }
    if (id === 'renewal-tenant') {
      const row = model.data.tenants.find((entry) => entry.tenant === value);
      if (row) return {
        label: t('manage') + ' · ' + row.farmName,
        open: () => run(() => modal('subscription', row)),
      };
    }
  }, adminRecordPreview);

  return () => {
    removeChoices();
    removeLinks();
  };
}
