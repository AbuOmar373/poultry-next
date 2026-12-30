import { partySide } from '../../public/party-side.js';
import { invoiceParties, partyDirectory } from '../accounts/_components/parties/statements.js';

export function partyField(field, tr) {
  const type = field.partyType;
  const side = partySide(type, {}, {});
  return {
    ...field,
    autocomplete: 'off',
    list: type === 'sale' ? 'sale-customers' : type === 'purchase' ? 'purchase-suppliers' : type + '-parties',
    help: side === 'ar' ? tr('ابحث عن عميل أو أدخل اسمًا جديدًا.') :
      side === 'ap' ? tr('ابحث عن مورد أو أدخل اسمًا جديدًا.') : tr('اختر طرفًا مسجلاً أو أدخل اسمًا جديدًا.'),
  };
}

// Each editor owns its list. A linked asset can open over a second editor.
export function mountPartyPicker(container, state, tr) {
  const input = container.querySelector('input[data-party-type]');
  if (!input) return;
  const { form } = input;
  const type = input.dataset.partyType;
  const saved = input.dataset.partyKey && { key: input.dataset.partyKey, name: input.defaultValue };
  const list = document.createElement('datalist');
  list.id = input.getAttribute('list');
  form.append(list);
  const choices = new Map();
  const selected = () => choices.get(input.value.trim());
  const find = ({ key, side }) => [...choices.values()].find(row => row.key === key && (!side || side === row.side));
  let currentSide;

  function update() {
    const { direction, flow, planRef, template } = form.elements;
    const employee = type === 'advance' && direction?.value === 'employee';
    const partyType = type === 'tax-rule' && form.elements.appliesTo?.value || type;
    const side = employee ? 'employee' : partySide(partyType, {
      direction: direction?.value, flow: flow?.value, planRef: planRef?.value, template: template?.value,
    }, state) ?? 'both';
    if (side === currentSide) return;
    const previous = selected();
    currentSide = side;
    choices.clear();
    const options = document.createDocumentFragment();
    const parties = employee ? partyDirectory([
      ...(state.invoices ?? []).filter(row => row.account === '212'),
      ...(state.collections?.advances ?? []).filter(row => row.employee),
    ]).sort((a,b) => a.name.localeCompare(b.name)) : invoiceParties(state, side, saved);
    for (const row of parties) {
      choices.set(row.name, row);
      const option = document.createElement('option');
      option.value = row.name;
      option.label = side === 'both' ? (row.side === 'ar' ? tr('عميل') : tr('مورد')) + ' · ' + row.ref : row.ref;
      options.append(option);
    }
    list.replaceChildren(options);
    // Never carry a selected customer over as free text on a supplier voucher.
    if (previous) input.value = find(previous)?.name ?? '';
  }

  function changed({ target }) {
    if (['direction', 'flow', 'planRef', 'template', 'appliesTo'].includes(target.name)) update();
    if (target === input && type === 'advance' && !form.elements.direction.value && selected()) {
      const direction = form.elements.direction;
      direction.value = selected().side;
      direction.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }
  update();
  if (saved) {
    const row = find(saved);
    if (row) input.defaultValue = input.value = row.name;
  }
  form.addEventListener('input', changed);
  form.addEventListener('change', changed);
  form.partyPicker = {
    input, choices, selected,
    restore(row, text) {
      update();
      input.value = row ? find(row)?.name ?? '' : text;
    },
    prepare(raw) {
      const row = selected();
      const name = input.value.trim();
      if (row) raw[input.name + 'Ref'] = row.ref;
      else if (saved && name === saved.name && !find(saved)) return;
      else if (name && [...choices.values()].some(r => r.party === name))
        throw Error(currentSide === 'ar' ? tr('يتطابق الاسم مع أكثر من عميل. اختر العميل من القائمة.') :
          currentSide === 'ap' ? tr('يتطابق الاسم مع أكثر من مورد. اختر المورد من القائمة.') :
            tr('يتطابق الاسم مع أكثر من طرف. اختر الطرف من القائمة.'));
    },
  };
}
