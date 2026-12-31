/**
 * Where a flight goes. `flight.route` ("JED → NDJ", or only "NDJ") is the one place it is kept; the destination is
 * read from its last three letters. An airport that is not listed here still works: only its code is shown.
 */
const LIST = `ABV Abuja|Nigeria
ADD Addis Ababa|Ethiopia
ALG Algiers|Algeria
ALP Aleppo|Syria
AMD Ahmedabad|India
ASM Asmara|Eritrea
BEN Benghazi|Libya
BGW Baghdad|Iraq
BJL Banjul|Gambia
BKO Bamako|Mali
BOM Mumbai|India
BOY Bobo-Dioulasso|Burkina Faso
BSR Basra|Iraq
CAI Cairo|Egypt
CGK Jakarta|Indonesia
CKY Conakry|Guinea
COO Cotonou|Benin
DAC Dhaka|Bangladesh
DAM Damascus|Syria
DEL Delhi|India
DLA Douala|Cameroon
DSS Dakar|Senegal
FNA Freetown|Sierra Leone
GGR Garowe|Somalia
GOU Garoua|Cameroon
HGA Hargeisa|Somalia
IDR Indore|India
ISB Islamabad|Pakistan
IST Istanbul|Türkiye
JED Jeddah|Saudi Arabia
JIB Djibouti|Djibouti
KAD Kaduna|Nigeria
KAN Kano|Nigeria
KHI Karachi|Pakistan
KNO Medan|Indonesia
KUL Kuala Lumpur|Malaysia
LAQ Al Bayda|Libya
LFW Lomé|Togo
LHE Lahore|Pakistan
LOS Lagos|Nigeria
MED Madinah|Saudi Arabia
MGQ Mogadishu|Somalia
MJI Tripoli Mitiga|Libya
MNL Manila|Philippines
MRA Misrata|Libya
MUX Multan|Pakistan
NAG Nagpur|India
NDJ N'Djamena|Chad
NIM Niamey|Niger
NJF Najaf|Iraq
NSI Yaoundé|Cameroon
ORN Oran|Algeria
OUA Ouagadougou|Burkina Faso
OXB Bissau|Guinea-Bissau
SKT Sialkot|Pakistan
SUB Surabaya|Indonesia`;

/** @type {Map<string, { code: string, city: string, country: string }>} */
const AIRPORTS = new Map(LIST.split('\n').map((line) => {
  const [city, country] = line.slice(4).split('|');
  return [line.slice(0, 3), { code: line.slice(0, 3), city, country }];
}));

/** "JED → NDJ" or "ndj" → "NDJ"; a route written in words → null. @param {{ route?: string|null }|null|undefined} flight */
export function destinationOf(flight) {
  return String(flight?.route || '').trim().match(/(?:^|[^A-Za-z])([A-Za-z]{3})$/)?.[1].toUpperCase() || null;
}

/** City and country; a code that is not listed comes back with neither. @param {string|null|undefined} code @returns {{ code: string, city: string, country: string }|null} */
export function airportInfo(code) {
  if (!code) return null;
  const c = String(code).toUpperCase();
  return AIRPORTS.get(c) || { code: c, city: '', country: '' };
}

/** "Jeddah (JED)"; an unlisted code as it is; '' without one. @param {string|null|undefined} code */
export function airportLabel(code) {
  const a = airportInfo(code);
  return !a ? '' : a.city ? `${a.city} (${a.code})` : a.code;
}
