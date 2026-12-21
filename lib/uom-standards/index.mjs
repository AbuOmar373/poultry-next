import { length, area, speed } from './length.mjs';
import { mass, volume, density } from './materials.mjs';
import { force, pressure, power, energy } from './physics.mjs';
import { divide } from '../../public/conversion-ratios.js';

// Each scale describes one unit in the indicated reference unit. Taking a
// quotient also covers redundant links (gram/ounce and pound/ounce) without
// introducing a second independent source of error.
// https://www.bipm.org/en/publications/si-brochure
// https://www.nist.gov/pml/special-publication-811/nist-guide-si-appendix-b-conversion-factors/nist-guide-si-appendix-b9
const time = {
  second: '1', minute: '60', hour: '3600', day: '86400', week: '604800',
  millisecond: '0.001', microsecond: '0.000001', nanosecond: '0.000000001',
};
const electricalCharge = {
  coulomb: '1', ampereHour: '3600', ampereMinute: '60', ampereSecond: '1',
  emuOfCharge: '10', kilocoulomb: '1000', megacoulomb: '1000000', millicoulomb: '0.001', nanocoulomb: '0.000000001',
  // One mole of elementary charges. F = N_A e (exact in the revised SI).
  // https://physics.nist.gov/cuu/pdf/wallet_2022.pdf
  faraday: '96485.3321233100184',
};
const electricCurrent = {
  ampere: '1', abampere: '10', biot: '10', emuOfCurrent: '10', kiloampere: '1000', milliampere: '0.001',
};
const magneticInduction = { gauss: '1', gamma: '0.00001', tesla: '10000' };
// https://www.nist.gov/pml/special-publication-330/sp-330-section-5
const agriculture = { percent: '1', partsPerMillion: '0.0001' };
const frequencyAndWavelength = {
  hertz: '1', cycleSecond: '1', nanohertz: '0.000000001', millihertz: '0.001',
  kilohertz: '1000', megahertz: '1000000',
};

const standards = {
  length, area, speed, mass, volume, time, pressure, force, energy, power, density,
  frequencyAndWavelength, electricalCharge, electricCurrent, magneticInduction, agriculture,
};

export function standardRatio(category, from, to) {
  if (from === to) return '1/1';
  const units = standards[category];
  if (!units?.[from] || !units[to]) throw new Error('Missing unit definition: ' + [category, from, to].join(' / '));
  return divide(units[from], units[to]);
}
