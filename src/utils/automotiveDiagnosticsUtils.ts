/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface VinDecodeResult {
  validFormat: boolean;
  checkDigitValid: boolean;
  expectedCheckDigit: string;
  actualCheckDigit: string;
  vin: string;
  wmi: string;
  region: string;
  manufacturerGuess: string;
  modelYear: string;
  plantCode: string;
  serialSequence: string;
  errors: string[];
}

export interface TransponderReferenceSpec {
  id: string;
  oemGroup: string;
  frequencyMhz: string;
  modulation: 'ASK' | 'FSK' | 'ASK/FSK';
  transponderFamily: string;
  fccExample: string;
  notes: string;
}

const VIN_TRANSLITERATION: Record<string, number> = {
  A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8,
  J: 1, K: 2, L: 3, M: 4, N: 5, P: 7, R: 9,
  S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9,
  '0': 0, '1': 1, '2': 2, '3': 3, '4': 4,
  '5': 5, '6': 6, '7': 7, '8': 8, '9': 9,
};

const VIN_WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];

const YEAR_MAP: Record<string, string> = {
  A: '2010 / 1980', B: '2011 / 1981', C: '2012 / 1982', D: '2013 / 1983',
  E: '2014 / 1984', F: '2015 / 1985', G: '2016 / 1986', H: '2017 / 1987',
  J: '2018 / 1988', K: '2019 / 1989', L: '2020 / 1990', M: '2021 / 1991',
  N: '2022 / 1992', P: '2023 / 1993', R: '2024 / 1994', S: '2025 / 1995',
  T: '2026 / 1996', V: '2027 / 1997', W: '2028 / 1998', X: '2029 / 1999',
  Y: '2030 / 2000',
  '1': '2001', '2': '2002', '3': '2003', '4': '2004', '5': '2005',
  '6': '2006', '7': '2007', '8': '2008', '9': '2009',
};

const WMI_PREFIXES: Record<string, string> = {
  '1FA': 'Ford Motor Co. (USA)',
  '1FT': 'Ford Truck (USA)',
  '1G1': 'Chevrolet (USA)',
  '1GC': 'Chevrolet Truck (USA)',
  '1HG': 'Honda (USA)',
  '1N4': 'Nissan (USA)',
  '2T1': 'Toyota (Canada)',
  '3VW': 'Volkswagen (Mexico)',
  '4T1': 'Toyota (USA)',
  '5YJ': 'Tesla (USA)',
  'JHM': 'Honda (Japan)',
  'JM1': 'Mazda (Japan)',
  'JT2': 'Toyota (Japan)',
  'KM8': 'Hyundai SUV (South Korea)',
  'KNA': 'Kia (South Korea)',
  'SAL': 'Land Rover (UK)',
  'WAU': 'Audi (Germany)',
  'WBA': 'BMW (Germany)',
  'WDB': 'Mercedes-Benz (Germany)',
  'WVW': 'Volkswagen (Germany)',
  'YV1': 'Volvo (Sweden)',
};

function decodeWmiRegion(firstChar: string): string {
  if (/[1-5]/.test(firstChar)) return 'North America';
  if (/[6-7]/.test(firstChar)) return 'Oceania (Australia / NZ)';
  if (/[8-9]/.test(firstChar)) return 'South America';
  if (/[A-H]/.test(firstChar)) return 'Africa';
  if (/[J-R]/.test(firstChar)) return 'Asia';
  if (/[S-Z]/.test(firstChar)) return 'Europe';
  return 'Unknown Region';
}

export function decodeAndValidateVin(rawVin: string): VinDecodeResult {
  const vin = rawVin.trim().toUpperCase().replace(/\s+/g, '');
  const errors: string[] = [];

  if (vin.length !== 17) {
    errors.push(`VIN must be exactly 17 characters (got ${vin.length}).`);
  }
  if (/[IOQ]/.test(vin)) {
    errors.push('ISO 3779 prohibits letters I, O, and Q in valid VINs.');
  }
  if (vin.length === 17 && !/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) {
    errors.push('VIN contains invalid non-alphanumeric characters.');
  }

  let checkDigitValid = false;
  let expectedCheckDigit = '—';
  const actualCheckDigit = vin.length >= 9 ? vin[8] : '—';

  if (errors.length === 0) {
    let sum = 0;
    for (let i = 0; i < 17; i++) {
      const val = VIN_TRANSLITERATION[vin[i]] ?? 0;
      sum += val * VIN_WEIGHTS[i];
    }
    const rem = sum % 11;
    expectedCheckDigit = rem === 10 ? 'X' : String(rem);
    checkDigitValid = actualCheckDigit === expectedCheckDigit;
    if (!checkDigitValid) {
      errors.push(`North American ISO 3779 check digit mismatch: expected '${expectedCheckDigit}', found '${actualCheckDigit}'.`);
    }
  }

  const wmi = vin.slice(0, 3) || '—';
  return {
    validFormat: errors.length === 0 || (vin.length === 17 && !/[IOQ]/.test(vin)),
    checkDigitValid,
    expectedCheckDigit,
    actualCheckDigit,
    vin,
    wmi,
    region: vin ? decodeWmiRegion(vin[0]) : 'Unknown',
    manufacturerGuess: WMI_PREFIXES[wmi] || (vin.length >= 3 ? `WMI Prefix ${wmi}` : 'Unknown'),
    modelYear: vin.length >= 10 ? YEAR_MAP[vin[9]] || 'Unmapped Year Code' : '—',
    plantCode: vin.length >= 11 ? vin[10] : '—',
    serialSequence: vin.length === 17 ? vin.slice(11) : '—',
    errors,
  };
}

export function parseElm327Dtcs(rawResponse: string): string[] {
  const tokens = rawResponse
    .toUpperCase()
    .replace(/SEARCHING\.\.\./g, '')
    .trim()
    .split(/\s+/)
    .filter((t) => /^[0-9A-F]{2}$/.test(t));

  const dtcs: string[] = [];
  for (let i = 0; i < tokens.length - 1; i++) {
    if (tokens[i] === '43') {
      // Mode 03 response header byte; pairs follow
      for (let j = i + 1; j + 1 < tokens.length; j += 2) {
        const b1 = parseInt(tokens[j], 16);
        const b2 = parseInt(tokens[j + 1], 16);
        if (b1 === 0 && b2 === 0) continue;
        const sysBits = (b1 >> 6) & 0x03;
        const prefix = ['P', 'C', 'B', 'U'][sysBits];
        const d1 = (b1 >> 4) & 0x03;
        const d2 = b1 & 0x0f;
        const code = `${prefix}${d1}${d2.toString(16).toUpperCase()}${b2.toString(16).toUpperCase().padStart(2, '0')}`;
        if (!dtcs.includes(code)) dtcs.push(code);
      }
      break;
    }
  }
  return dtcs;
}

export const OEM_TRANSPONDER_REFERENCES: TransponderReferenceSpec[] = [
  {
    id: 'ford-hitag-pro',
    oemGroup: 'Ford / Lincoln (2018–2026)',
    frequencyMhz: '315 / 902 MHz (NA) · 433.92 MHz (EU/AU)',
    modulation: 'FSK',
    transponderFamily: 'NXP Hitag Pro (49 / AES-128)',
    fccExample: 'M3N-A2C931426',
    notes: 'Requires NASTF VSP SDRM/FDRS dealer or authorized locksmith session for replacement fob enrollment.',
  },
  {
    id: 'toyota-dst-aes',
    oemGroup: 'Toyota / Lexus (2019–2026)',
    frequencyMhz: '314.35 / 315.10 MHz (NA) · 433.92 MHz (EU/AU)',
    modulation: 'FSK',
    transponderFamily: 'TI DST-AES / Page 4A-BA',
    fccExample: 'HYQ14FBX',
    notes: 'Verify OEM board number (231451-xxxx) before ordering replacement shell/smart proximity unit.',
  },
  {
    id: 'gm-hitag-ext',
    oemGroup: 'GM / Chevrolet / GMC (2017–2026)',
    frequencyMhz: '433.92 MHz / 315 MHz',
    modulation: 'ASK',
    transponderFamily: 'PCF7937 / Hitag Extended (46E)',
    fccExample: 'HYQ4EA / YG0G21TB2',
    notes: 'Check RPO passive-entry option code before assigning 4-button vs 5-button proximity replacement.',
  },
  {
    id: 'vag-mqb-aes',
    oemGroup: 'VW / Audi MQB (2015–2025)',
    frequencyMhz: '434.42 MHz (EU/AU) · 315 MHz (NA)',
    modulation: 'FSK',
    transponderFamily: 'Megamos AES (MQB48/49)',
    fccExample: 'NBGFS12P71',
    notes: 'Dealer-pre-coded CS component security handled exclusively through OEM ODIS / authorized VSP portal.',
  },
  {
    id: 'honda-47-aes',
    oemGroup: 'Honda / Acura (2016–2026)',
    frequencyMhz: '433.92 MHz',
    modulation: 'FSK',
    transponderFamily: 'Hitag 3 / PCF7953P (47)',
    fccExample: 'KR5V2X / KR5T44',
    notes: 'Confirm memory ID / driver 1 vs driver 2 memory slot prior to HDS / authorized i-HDS verification.',
  },
];
