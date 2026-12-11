/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface WlanApObservation {
  ssid: string;
  bssid: string;
  channel: string;
  encryption: string;
  pmfRequired: boolean;
  rssiDbm: number;
  vendorOui: string;
}

export interface WlanFinding {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  ssid: string;
  bssid: string;
  detail: string;
  remediation: string;
}

export interface WlanDefenseReport {
  observations: WlanApObservation[];
  findings: WlanFinding[];
  criticalCount: number;
  warningCount: number;
  uniqueSsids: number;
}

export const SAMPLE_AUTHORIZED_WLAN_SURVEY = `[
  {"ssid": "CorpStage-5G-Secure", "bssid": "00:1A:1E:44:8B:10", "channel": "36", "encryption": "WPA3-Enterprise (802.1X)", "pmfRequired": true, "rssiDbm": -48, "vendorOui": "Aruba Networks"},
  {"ssid": "CorpStage-5G-Secure", "bssid": "02:AA:BB:99:12:04", "channel": "6", "encryption": "Open / None", "pmfRequired": false, "rssiDbm": -39, "vendorOui": "Locally Administered MAC"},
  {"ssid": "Warehouse-Scanner-VLAN", "bssid": "F0:9F:C2:77:14:20", "channel": "149", "encryption": "WPA2-PSK (AES)", "pmfRequired": false, "rssiDbm": -56, "vendorOui": "Ubiquiti Inc."},
  {"ssid": "Guest-Lobby-Portal", "bssid": "00:1A:1E:44:8B:11", "channel": "11", "encryption": "OWE (Enhanced Open)", "pmfRequired": true, "rssiDbm": -64, "vendorOui": "Aruba Networks"}
]`;

function isLocallyAdministeredMac(mac: string): boolean {
  const firstByteHex = mac.trim().split(':')[0];
  if (!firstByteHex || firstByteHex.length < 2) return false;
  const val = parseInt(firstByteHex, 16);
  return Number.isFinite(val) && (val & 0x02) === 0x02;
}

export function parseAndAnalyzeWlanSurvey(rawText: string): WlanDefenseReport {
  const trimmed = rawText.trim();
  const observations: WlanApObservation[] = [];

  if (!trimmed) {
    return { observations: [], findings: [], criticalCount: 0, warningCount: 0, uniqueSsids: 0 };
  }

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed);
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.aps) ? parsed.aps : [parsed];
    for (const row of list) {
      if (!row || typeof row !== 'object') continue;
      observations.push({
        ssid: String(row.ssid || row.essid || '(Hidden SSID)'),
        bssid: String(row.bssid || row.mac || '00:00:00:00:00:00').toUpperCase(),
        channel: String(row.channel || '—'),
        encryption: String(row.encryption || row.security || 'Unknown'),
        pmfRequired: Boolean(row.pmfRequired ?? row.pmf ?? false),
        rssiDbm: Number(row.rssiDbm ?? row.signal ?? -70),
        vendorOui: String(row.vendorOui || row.vendor || 'Unspecified'),
      });
    }
  } else {
    // Parse simple CSV: ssid,bssid,channel,encryption,pmf,rssi,vendor
    const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    lines.forEach((line, idx) => {
      if (idx === 0 && /^ssid\s*,/i.test(line)) return;
      const cols = line.split(',').map((c) => c.trim());
      if (cols.length < 2) return;
      observations.push({
        ssid: cols[0] || '(Hidden SSID)',
        bssid: (cols[1] || '00:00:00:00:00:00').toUpperCase(),
        channel: cols[2] || '—',
        encryption: cols[3] || 'Unknown',
        pmfRequired: /^(true|1|yes|pmf)$/i.test(cols[4] || ''),
        rssiDbm: Number(cols[5] || -70),
        vendorOui: cols[6] || 'Unspecified',
      });
    });
  }

  const findings: WlanFinding[] = [];
  const bySsid = new Map<string, WlanApObservation[]>();
  for (const obs of observations) {
    const bucket = bySsid.get(obs.ssid) || [];
    bucket.push(obs);
    bySsid.set(obs.ssid, bucket);
  }

  for (const [ssid, group] of bySsid.entries()) {
    const encSet = new Set(group.map((g) => g.encryption.toLowerCase()));
    const hasStrong = group.some((g) => /wpa3|802\.1x|enterprise|wpa2/i.test(g.encryption));
    const openOrWeak = group.filter((g) => /(open|none|wep|tkip)/i.test(g.encryption) && !/owe/i.test(g.encryption));

    if (hasStrong && openOrWeak.length > 0) {
      for (const rogue of openOrWeak) {
        findings.push({
          id: `evil-twin-${rogue.bssid}`,
          severity: 'critical',
          title: 'Potential Evil-Twin / Security Downgrade Detected',
          ssid,
          bssid: rogue.bssid,
          detail: `SSID "${ssid}" broadcasts an unencrypted/weak AP (${rogue.encryption}) alongside a secured corporate AP on channel ${rogue.channel} (${rogue.rssiDbm} dBm).`,
          remediation: 'Enable WIPS rogue containment on controller, verify physical AP inventory, and disable auto-join on open SSIDs via MDM Wi-Fi payload.',
        });
      }
    }

    if (encSet.size > 1 && !(hasStrong && openOrWeak.length > 0)) {
      findings.push({
        id: `mixed-sec-${ssid}`,
        severity: 'warning',
        title: 'Mixed Security Suites on Same SSID',
        ssid,
        bssid: group.map((g) => g.bssid).join(', '),
        detail: `Multiple encryption modes (${Array.from(encSet).join(', ')}) observed for "${ssid}".`,
        remediation: 'Standardize all BSSIDs under this SSID to WPA3-SAE or WPA3-Enterprise.',
      });
    }
  }

  for (const obs of observations) {
    if (isLocallyAdministeredMac(obs.bssid) && !findings.some((f) => f.bssid === obs.bssid && f.severity === 'critical')) {
      findings.push({
        id: `local-mac-${obs.bssid}`,
        severity: 'warning',
        title: 'Locally Administered / Spoofable AP BSSID',
        ssid: obs.ssid,
        bssid: obs.bssid,
        detail: `BSSID ${obs.bssid} has the U/L locally-administered bit set, atypical for enterprise infrastructure APs.`,
        remediation: 'Confirm whether this BSSID belongs to a mobile hotspot or unauthorized software AP.',
      });
    }

    if (!obs.pmfRequired && !/open|none/i.test(obs.encryption)) {
      findings.push({
        id: `no-pmf-${obs.bssid}`,
        severity: 'warning',
        title: '802.11w Protected Management Frames (PMF) Disabled',
        ssid: obs.ssid,
        bssid: obs.bssid,
        detail: `AP ${obs.bssid} (${obs.ssid}) lacks mandatory 802.11w PMF, leaving clients exposed to forged deauthentication/disassociation frames.`,
        remediation: 'Set 802.11w PMF to Required (or Capable+WPA3) on enterprise WLAN profiles.',
      });
    }
  }

  return {
    observations,
    findings,
    criticalCount: findings.filter((f) => f.severity === 'critical').length,
    warningCount: findings.filter((f) => f.severity === 'warning').length,
    uniqueSsids: bySsid.size,
  };
}
