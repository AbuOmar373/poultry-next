import { divide, multiply } from '../../public/conversion-ratios.js';

// Value of one unit in Pa, N, J or W. Use the definitions behind the rounded
// conversion tables in NIST SP 811, Table 11 and Appendix B (notes 9–12 and 23).
// https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication811e2008.pdf
// https://www.nist.gov/pml/special-publication-811/nist-guide-si-appendix-b-conversion-factors/nist-guide-si-appendix-b9
const gravity = '9.80665';
const poundKg = '0.45359237';
const inchMetres = '0.0254';
const footMetres = multiply('12', inchMetres);
const atmosphere = '101325';

// Conventional manometer units at standard gravity, independent of local
// temperature. A millimetre of mercury differs slightly from 1/760 atm.
// https://ci.codes.wmo.int/wmdr/unit/_mmHg
const millimeterOfWater = gravity; // 1000 kg/m³ × 0.001 m × standard gravity
const millimeterOfMercury = '133.322387415';
export const pressure = {
  atmosphere,
  pascal: '1',
  bar: '100000',
  footOfWater: multiply('304.8', millimeterOfWater),
  hectopascal: '100',
  ichesOfWater: multiply('25.4', millimeterOfWater), // ERPNext code for inches of water
  inchesOfMercury: multiply('25.4', millimeterOfMercury),
  kilopascal: '1000',
  meterOfWater: multiply('1000', millimeterOfWater),
  microbar: '0.1',
  milibar: '100',
  millimeterOfMercury,
  millimeterOfWater,
  technicalAtmosphere: multiply('10000', gravity), // kgf/cm²
  torr: divide(atmosphere, '760'),
};

const poundForce = multiply(poundKg, gravity);
const gramForce = divide(gravity, '1000');
export const force = {
  dyne: '0.00001',
  gramForce,
  jouleMeter: '1',
  kilogramForce: gravity,
  kilopond: gravity,
  kilopoundForce: multiply('1000', poundForce),
  newton: '1',
  ounceForce: divide(poundForce, '16'),
  pond: gramForce,
  poundForce,
  poundal: multiply(poundKg, footMetres),
  tonneForceMetric: multiply('1000', gravity),
  tonForceUk: multiply('2240', poundForce),
  tonForceUs: multiply('2000', poundForce),
};

const horsepower = multiply('550', multiply(footMetres, poundForce)); // Mechanical hp
const calorieIt = '4.1868';
const calorieTh = '4.184';
// Food Calories use the thermochemical kilocalorie convention.
// https://www.fao.org/4/y4705e/y4705e12.htm
const kilocalorie = multiply('1000', calorieTh);
// One pound in grams, times 5/9 °C per °F. The mean BTU and mean calorie
// are empirical estimates retained at the precision published by NIST.
const caloriesPerBtu = divide(multiply(poundKg, '5000'), '9');
export const energy = {
  btuIt: multiply(calorieIt, caloriesPerBtu),
  btuTh: multiply(calorieTh, caloriesPerBtu),
  btuMean: '1055.87',
  calorieIt,
  calorieTh,
  calorieMean: '4.19002',
  calorieFood: kilocalorie,
  erg: '0.0000001',
  horsepowerHours: multiply(horsepower, '3600'),
  inchPoundForce: multiply(inchMetres, poundForce),
  joule: '1',
  kilojoule: '1000',
  kilocalorie,
  kilowattHour: '3600000',
  litreAtmosphere: divide(atmosphere, '1000'),
  megajoule: '1000000',
  wattHour: '3600',
};

// ERPNext's unlabeled rate units follow the International Table convention.
export const power = {
  btuHour: divide(energy.btuIt, '3600'),
  btuMinutes: divide(energy.btuIt, '60'),
  btuSeconds: energy.btuIt,
  calorieSeconds: calorieIt,
  horsepower,
  kilowatt: '1000',
  megawatt: '1000000',
  // Unity power factor only. In general W = VA × PF.
  // https://www.energy.gov/sites/prod/files/2014/04/f15/NN0116.pdf#page=87
  voltAmpere: '1',
  watt: '1',
};
