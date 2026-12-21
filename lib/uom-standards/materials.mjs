import { divide, multiply } from '../../public/conversion-ratios.js';

// One catalog unit in kg, L or g/L. Derive the cross-unit relationships from
// common definitions so e.g. lb → oz and lb → kg → g → oz agree exactly.
// https://www.legislation.gov.uk/ukpga/1985/72/schedule/1
// https://www.nist.gov/pml/special-publication-811/nist-guide-si-appendix-b-conversion-factors/nist-guide-si-appendix-b8
const pound = '0.45359237';
const ounce = divide(pound, '16');
const foot = '0.3048';

export const mass = {
  kg: '1',
  gram: '0.001',
  milligram: '0.000001',
  microgram: '0.000000001',
  carat: '0.0002',
  quintal: '100',
  tonne: '1000',
  pound,
  ounce,
  dram: divide(ounce, '16'),
  grain: divide(pound, '7000'),
  cental: multiply(pound, '100'),
  hundredweightUs: multiply(pound, '100'),
  hundredweightUk: multiply(pound, '112'),
  stone: multiply(pound, '14'),
  // The imported Mass entry is a kilopound of mass. Force has its own kilopoundForce.
  kip: multiply(pound, '1000'),
  // One slug is 1 lbf·s²/ft, with lbf defined at standard gravity.
  // https://www.nist.gov/glossary-term/29611
  slug: divide(multiply(pound, '9.80665'), foot),
  // Russian pood from 1899, equal to 40 Russian pounds.
  // https://new.ras.ru/upload/iblock/2b0/xhpjf2prr2gkrnu6q9gnakfy9b9zbfgu.pdf#page=150
  pood: '16.3804964',
};

// International inch = 2.54 cm. US liquid gallons and dry bushels have
// distinct definitions in cubic inches (231 and 2150.42 respectively).
// https://www.nist.gov/system/files/documents/2024/01/14/NIST%20HB%2044%202024%20Appendix%20C%20General%20Tables%20of%20Units%20of%20Measurement.pdf#page=6
const cubicInch = '0.016387064';
const cubicFoot = multiply(cubicInch, '1728');
const gallonLiquidUs = multiply(cubicInch, '231');
const bushelUsDryLevel = multiply(cubicInch, '2150.42');
const gallonDryUs = divide(bushelUsDryLevel, '8');
const gallonUk = '4.54609';

export const volume = {
  liter: '1',
  decilitre: '0.1',
  centilitre: '0.01',
  millilitre: '0.001',
  cubicMillimeter: '0.000001',
  cubicCentimeter: '0.001',
  cubicDecimeter: '1',
  cubicMeter: '1000',
  cubicInch,
  cubicFoot,
  cubicYard: multiply(cubicFoot, '27'),
  gallonLiquidUs,
  quartLiquidUs: divide(gallonLiquidUs, '4'),
  pintLiquidUs: divide(gallonLiquidUs, '8'),
  fluidOunceUs: divide(gallonLiquidUs, '128'),
  tablespoonUs: divide(gallonLiquidUs, '256'),
  teaspoon: divide(gallonLiquidUs, '768'),
  barrelOil: multiply(gallonLiquidUs, '42'),
  // https://www.ttb.gov/regulated-commodities/beverage-alcohol/beer/beer-faqs
  barrelBeer: multiply(gallonLiquidUs, '31'),
  bushelUsDryLevel,
  peck: divide(bushelUsDryLevel, '4'),
  gallonDryUs,
  quartDryUs: divide(gallonDryUs, '4'),
  pintDryUs: divide(gallonDryUs, '8'),
  gallonUk,
  // https://cdn.forestresearch.gov.uk/1960/04/fcbk005.pdf#page=19
  bushelUk: multiply(gallonUk, '8'),
  quartUk: divide(gallonUk, '4'),
  pintUk: divide(gallonUk, '8'),
  fluidOunceUk: divide(gallonUk, '160'),
  // The site uses a metric cup (4 per litre) alongside US customary spoons.
  // https://www.canada.ca/content/dam/esdc-edsc/images/services/jobs/training/initiatives/skills-success/tools/wp-167-workbook/WP-167_Workbook_FINAL_EN.pdf#page=22
  cup: '0.25',
};

const gramsPerLitre = (kg, litres) => divide(multiply(kg, '1000'), litres);

export const density = {
  gramLitre: '1',
  centigramLitre: '0.01',
  decigramLitre: '0.1',
  dekagramLitre: '10',
  hectogramLitre: '100',
  kilogramLitre: '1000',
  megagramLitre: '1000000',
  milligramLitre: '0.001',
  microgramLitre: '0.000001',
  nanogramLitre: '0.000000001',
  gramCubicMeter: gramsPerLitre(mass.gram, volume.cubicMeter),
  gramCubicCentimeter: gramsPerLitre(mass.gram, volume.cubicCentimeter),
  gramCubicMillimeter: gramsPerLitre(mass.gram, volume.cubicMillimeter),
  kilogramCubicMeter: gramsPerLitre(mass.kg, volume.cubicMeter),
  kilogramCubicCentimeter: gramsPerLitre(mass.kg, volume.cubicCentimeter),
  milligramCubicMeter: gramsPerLitre(mass.milligram, volume.cubicMeter),
  milligramCubicCentimeter: gramsPerLitre(mass.milligram, volume.cubicCentimeter),
  milligramCubicMillimeter: gramsPerLitre(mass.milligram, volume.cubicMillimeter),
  grainGallonUs: gramsPerLitre(mass.grain, gallonLiquidUs),
  grainGallonUk: gramsPerLitre(mass.grain, gallonUk),
  grainCubicFoot: gramsPerLitre(mass.grain, cubicFoot),
  ounceCubicInch: gramsPerLitre(ounce, cubicInch),
  ounceCubicFoot: gramsPerLitre(ounce, cubicFoot),
  ounceGallonUs: gramsPerLitre(ounce, gallonLiquidUs),
  ounceGallonUk: gramsPerLitre(ounce, gallonUk),
  poundCubicInch: gramsPerLitre(pound, cubicInch),
  poundCubicFoot: gramsPerLitre(pound, cubicFoot),
  poundCubicYard: gramsPerLitre(pound, volume.cubicYard),
  poundGallonUs: gramsPerLitre(pound, gallonLiquidUs),
  poundGallonUk: gramsPerLitre(pound, gallonUk),
  slugCubicFoot: gramsPerLitre(mass.slug, cubicFoot),
  tonShortCubicYard: gramsPerLitre(multiply(pound, '2000'), volume.cubicYard),
  tonLongCubicYard: gramsPerLitre(multiply(pound, '2240'), volume.cubicYard),
  // Hydrostatic density equivalent at standard gravity. In Δp = ρ g Δh,
  // gravity cancels that in lbf, leaving one lb per 1 in² × 12000 in.
  // https://nsco.unl.edu/news/hydrostatic-equation/
  psi1000Feet: gramsPerLitre(pound, multiply(cubicInch, '12000')),
};
