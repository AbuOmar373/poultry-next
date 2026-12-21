// Sizes in metres, square metres and metres per second. A ratio retains all
// digits when a unit cannot be expressed as a terminating decimal.
// https://www.nist.gov/pml/owm/metric-si-prefixes
// https://www.nist.gov/pml/us-surveyfoot/revised-unit-conversion-factors
// https://www.nist.gov/document/appc-19-hb44-finalpdf#page=20
export const length = {
  meter: '1',
  centimeter: '0.01',
  decimeter: '0.1',
  hectometer: '100',
  kilometer: '1000',
  micrometer: '0.000001',
  millimeter: '0.001',
  nanometer: '0.000000001',
  medioMetro: '0.5',
  foot: '0.3048',
  inch: '0.0254',
  yard: '0.9144',
  mile: '1609.344',
  fathom: '1.8288',
  furlong: '201.168',
  hand: '0.1016',
  link: '0.201168',
  rod: '5.0292',

  // M49 explicitly specifies the legacy US survey chain, 66 × 1200/3937 m.
  // Other unqualified lengths above use the international foot.
  // https://service.unece.org/trade/uncefact/publication/SupplyChainMGMT/SCRDM/HTML/043501.htm
  // https://www.nist.gov/pml/us-surveyfoot
  chain: '79200/3937',

  // International cable = 0.1 nautical mile. The historical British and
  // American variants in the catalog use 608 and 720 feet respectively.
  // https://glossary.ametsoc.org/wiki/cable/
  // https://www.usni.org/magazines/proceedings/1949/november/nautical-mile
  mileNautical: '1852',
  cableLength: '185.2',
  cableLengthUk: '185.3184',
  cableLengthUs: '219.456',

  // Barleycorn = 1/3 in, digital pica = 1/6 in, English ell = 45 in.
  // https://snl.no/barleycorn
  // https://www.w3.org/TR/css-values-3/#absolute-lengths
  // https://www.collinsdictionary.com/dictionary/english/ell
  barleycorn: '127/15000',
  emsPica: '127/30000',
  ellsUk: '1.143',

  // The imported Calibre uses decimal inches, e.g. 0.30 denotes 0.30 in.
  // https://www.govinfo.gov/content/pkg/GOVPUB-GP-aecea18c00346f3195b54b86db9c4532/pdf/GOVPUB-GP-aecea18c00346f3195b54b86db9c4532.pdf#page=180
  calibre: '0.0254',
  // The site value matches the Californian vara (33 inches).
  // https://press.uchicago.edu/dam/ucp/books/microsites/humboldt/documents/3_1_New_Spain_Annotations.pdf#page=6
  vara: '0.8382',
  // Russian measures. One sazhen is three arshins, one verst is 500 sazhen.
  // https://www.esruc.atauni.edu.tr/esrucEn.pdf#page=150
  arshin: '0.7112',
  sazhen: '2.1336',
  versta: '1066.8',
};

// https://www.nist.gov/pml/owm/metric-si/si-units-area
export const area = {
  squareMeter: '1',
  centiarea: '1',
  squareKilometer: '1000000',
  are: '100',
  hectare: '10000',
  squareCentimeter: '0.0001',
  squareYard: '0.83612736',
  squareFoot: '0.09290304',
  squareInch: '0.00064516',
  squareMile: '2589988.110336',
  acre: '4046.8564224',
  // Preserve the separate historical US survey acre, 43560 × (1200/3937)².
  acreUs: '62726400000/15499969',
  // Both vary regionally. Use the Nicaraguan agricultural convention for
  // manzana (0.70 ha) and the Cuban caballería (a 366.336 m square).
  // https://www.fao.org/4/as153s/as153s.pdf#page=29
  // https://ufdcimages.uflib.ufl.edu/AA/00/05/93/61/00001/historiadeslinde00cani.pdf#page=175
  manzana: '7000',
  caballeria: '134202.064896',
};

// The rates below use the lengths above, 60 s/min and 3600 s/h.
// https://www.nist.gov/pml/special-publication-811/nist-guide-si-chapter-5-units-outside-si
export const speed = {
  meterSecond: '1',
  inchMinute: '127/300000',
  footMinute: '0.00508',
  inchSecond: length.inch,
  kilometerHour: '5/18',
  footSecond: length.foot,
  mileHour: '0.44704',
  knot: '463/900',
  mileMinute: '26.8224',
  mileSecond: length.mile,
};
