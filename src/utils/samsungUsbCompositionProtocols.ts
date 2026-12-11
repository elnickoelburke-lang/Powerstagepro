/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Samsung *#0808# USBSettings Composition Engine & Live WebUSB / Linux Protocols
 * Covers all 10 Samsung USBSettings modes:
 *   1. CHARGING
 *   2. MTP
 *   3. PTP
 *   4. RNDIS + DM + MODEM
 *   5. RMNET + DM + MODEM
 *   6. RMNET + DM + MODEM + ADPL
 *   7. RMNET + DM + MODEM + ADPL(MDM)
 *   8. RMNET + DM + MODEM + ADPL + QDSS
 *   9. DM + MODEM
 *  10. DM + QDSS
 */

export type SamsungUsbSettingsModeId =
  | 'CHARGING'
  | 'MTP'
  | 'PTP'
  | 'RNDIS_DM_MODEM'
  | 'RMNET_DM_MODEM'
  | 'RMNET_DM_MODEM_ADPL'
  | 'RMNET_DM_MODEM_ADPL_MDM'
  | 'RMNET_DM_MODEM_ADPL_QDSS'
  | 'DM_MODEM'
  | 'DM_QDSS';

export type UsbSubProtocolId =
  | 'CHARGING'
  | 'MTP'
  | 'PTP'
  | 'RNDIS'
  | 'DM'
  | 'MODEM'
  | 'RMNET'
  | 'ADPL'
  | 'ADPL_MDM'
  | 'QDSS';

export interface SamsungUsbCompositionMode {
  id: SamsungUsbSettingsModeId;
  label: string;
  protocols: UsbSubProtocolId[];
  linuxKernelModules: string[];
  summary: string;
  linuxSetupScript: string;
}

export const SAMSUNG_USB_SETTINGS_MODES: SamsungUsbCompositionMode[] = [
  {
    id: 'CHARGING',
    label: 'CHARGING',
    protocols: ['CHARGING'],
    linuxKernelModules: ['usbcore (power only)'],
    summary: 'USB-PD / PPS VBUS charging only; zero USB data interfaces exposed.',
    linuxSetupScript: `#!/usr/bin/env bash
# Inspect USB-PD / VBUS charging descriptors on Linux
lsusb -v -d 04e8: 2>/dev/null | grep -E "idVendor|idProduct|MaxPower|bNumInterfaces"
cat /sys/class/power_supply/*/uevent 2>/dev/null | head -n 25`,
  },
  {
    id: 'MTP',
    label: 'MTP',
    protocols: ['MTP'],
    linuxKernelModules: ['usbfs (WebUSB 0x06/0x01)', 'libmtp'],
    summary: 'Media Transfer Protocol (0x06/0x01 or Samsung 0xFF/0xFF/0x00) for storage & GetDeviceInfo.',
    linuxSetupScript: `#!/usr/bin/env bash
# Linux MTP inspection & udev permission check
mtp-detect 2>/dev/null | head -n 40 || lsusb -d 04e8: -v | grep -A4 -i "Imaging"`,
  },
  {
    id: 'PTP',
    label: 'PTP',
    protocols: ['PTP'],
    linuxKernelModules: ['usbfs (WebUSB 0x06/0x01/0x01)', 'libgphoto2'],
    summary: 'Picture Transfer Protocol (Still Image Class 0x06/0x01/0x01) supported over WebUSB PTP.',
    linuxSetupScript: `#!/usr/bin/env bash
# Linux PTP Still Image Class probe
gphoto2 --auto-detect 2>/dev/null || lsusb -d 04e8: -v | grep -A4 -i "Still Image"`,
  },
  {
    id: 'RNDIS_DM_MODEM',
    label: 'RNDIS + DM + MODEM',
    protocols: ['RNDIS', 'DM', 'MODEM'],
    linuxKernelModules: ['rndis_host', 'cdc_ether', 'qcserial / option', 'cdc_acm'],
    summary: 'USB Ethernet tethering (0xE0/0x01/0x03) + Diagnostic Monitor (QCDM) + CDC-ACM AT Modem.',
    linuxSetupScript: `#!/usr/bin/env bash
# Linux: Bring up RNDIS USB-Ethernet, bind DM (/dev/ttyUSB*) & AT Modem (/dev/ttyACM*)
sudo modprobe rndis_host cdc_acm qcserial
ip -br link show | grep -E "usb|rndis|enx"
IFACE=$(ip -o link show | awk -F': ' '/(usb|enx)/{print $2; exit}')
[ -n "$IFACE" ] && sudo ip link set "$IFACE" up && (sudo dhclient "$IFACE" 2>/dev/null || true)
ls -l /dev/ttyACM* /dev/ttyUSB* 2>/dev/null || true`,
  },
  {
    id: 'RMNET_DM_MODEM',
    label: 'RMNET + DM + MODEM',
    protocols: ['RMNET', 'DM', 'MODEM'],
    linuxKernelModules: ['qmi_wwan', 'cdc_wdm', 'qcserial', 'cdc_acm'],
    summary: 'Qualcomm QMI/RMNET WWAN control + QCDM Diagnostic Monitor + CDC-ACM AT Modem.',
    linuxSetupScript: `#!/usr/bin/env bash
# Linux: Probe RMNET/QMI WWAN, DM serial & AT Modem
sudo modprobe qmi_wwan cdc_wdm qcserial cdc_acm
ls -l /dev/cdc-wdm* /dev/ttyUSB* /dev/ttyACM* 2>/dev/null || true
WDM=$(ls /dev/cdc-wdm* 2>/dev/null | head -n1)
[ -n "$WDM" ] && sudo qmicli -d "$WDM" --dms-get-ids --dms-get-revision`,
  },
  {
    id: 'RMNET_DM_MODEM_ADPL',
    label: 'RMNET + DM + MODEM + ADPL',
    protocols: ['RMNET', 'DM', 'MODEM', 'ADPL'],
    linuxKernelModules: ['qmi_wwan', 'rmnet_ipa', 'qcserial', 'cdc_acm'],
    summary: 'RMNET + DM + MODEM with Qualcomm IPA Accelerated Data Path Logger (ADPL) USB pipe.',
    linuxSetupScript: `#!/usr/bin/env bash
# Linux: Inspect RMNET/QMI + IPA ADPL USB endpoints
sudo modprobe qmi_wwan qcserial cdc_acm
lsusb -d 04e8: -v 2>/dev/null | grep -E "bInterfaceNumber|bInterfaceClass|bInterfaceSubClass|bInterfaceProtocol|iInterface"
WDM=$(ls /dev/cdc-wdm* 2>/dev/null | head -n1)
[ -n "$WDM" ] && sudo qmicli -d "$WDM" --wda-get-data-format`,
  },
  {
    id: 'RMNET_DM_MODEM_ADPL_MDM',
    label: 'RMNET + DM + MODEM + ADPL(MDM)',
    protocols: ['RMNET', 'DM', 'MODEM', 'ADPL_MDM'],
    linuxKernelModules: ['qmi_wwan', 'ipa_usb', 'qcserial', 'cdc_acm'],
    summary: 'RMNET + DM + MODEM with external MDM baseband ADPL(MDM) accelerated tether channel.',
    linuxSetupScript: `#!/usr/bin/env bash
# Linux: Enumerate MDM-bridged QMI/RMNET + ADPL(MDM) interfaces
sudo modprobe qmi_wwan qcserial cdc_acm
dmesg | grep -iE "qmi_wwan|cdc_wdm|qcserial|adpl|mdm" | tail -n 25
ls -l /dev/cdc-wdm* /dev/ttyUSB* /dev/ttyACM* 2>/dev/null || true`,
  },
  {
    id: 'RMNET_DM_MODEM_ADPL_QDSS',
    label: 'RMNET + DM + MODEM + ADPL + QDSS',
    protocols: ['RMNET', 'DM', 'MODEM', 'ADPL', 'QDSS'],
    protocols_note: undefined,
    linuxKernelModules: ['qmi_wwan', 'qcserial', 'cdc_acm', 'coresight_stm / usbfs'],
    summary: 'Full Qualcomm engineering stack: RMNET + DM + MODEM + ADPL + QDSS CoreSight trace.',
    linuxSetupScript: `#!/usr/bin/env bash
# Linux: Full RMNET + DM + MODEM + ADPL + QDSS CoreSight trace capture
sudo modprobe qmi_wwan qcserial cdc_acm usbmon
lsusb -d 04e8: -v 2>/dev/null | grep -E "bInterfaceNumber|bInterfaceClass|bInterfaceSubClass|bInterfaceProtocol|iInterface"
# Capture raw QDSS / USB trace stream via usbmon (Ctrl+C to stop)
# sudo cat /sys/kernel/debug/usb/usbmon/0u > qdss_trace.mon`,
  } as SamsungUsbCompositionMode,
  {
    id: 'DM_MODEM',
    label: 'DM + MODEM',
    protocols: ['DM', 'MODEM'],
    linuxKernelModules: ['qcserial / option', 'cdc_acm'],
    summary: 'Pure Diagnostic Monitor (QCDM binary HDLC) + CDC-ACM AT Modem serial ports.',
    linuxSetupScript: `#!/usr/bin/env bash
# Linux: Bind Samsung DM + MODEM interfaces to qcserial and cdc_acm
sudo modprobe cdc_acm qcserial
ls -l /dev/ttyACM* /dev/ttyUSB* 2>/dev/null || true
# Query AT identity on modem port
for tty in /dev/ttyACM* /dev/ttyUSB*; do
  [ -e "$tty" ] && echo "Found serial node: $tty"
done`,
  },
  {
    id: 'DM_QDSS',
    label: 'DM + QDSS',
    protocols: ['DM', 'QDSS'],
    linuxKernelModules: ['qcserial', 'usbfs (QDSS bulk IN)'],
    summary: 'Diagnostic Monitor (QCDM) paired with Qualcomm Debug Subsystem (QDSS) trace endpoint.',
    linuxSetupScript: `#!/usr/bin/env bash
# Linux: Inspect DM (QCDM) + QDSS CoreSight trace USB endpoints
sudo modprobe qcserial usbmon
lsusb -d 04e8: -v 2>/dev/null | grep -E "bInterfaceNumber|bInterfaceClass|bInterfaceSubClass|bInterfaceProtocol|bEndpointAddress|iInterface"`,
  },
];

export interface DetectedSamsungUsbComposition {
  matchedMode: SamsungUsbCompositionMode;
  confidence: 'exact' | 'inferred';
  presentProtocols: UsbSubProtocolId[];
  notes: string;
}

/**
 * Infers which Samsung *#0808# USBSettings composition a device is exposing
 * from its enumerated USB interface descriptors.
 */
export function inferSamsungUsbComposition(
  interfaces: Array<{
    interfaceClass: number;
    interfaceSubclass: number;
    interfaceProtocol: number;
    interfaceName?: string;
    hasBulkInOut: boolean;
    bulkInEndpoint?: number;
    bulkOutEndpoint?: number;
  }>
): DetectedSamsungUsbComposition {
  if (!interfaces || interfaces.length === 0) {
    return {
      matchedMode: SAMSUNG_USB_SETTINGS_MODES[0],
      confidence: 'inferred',
      presentProtocols: ['CHARGING'],
      notes: 'No USB data interfaces exposed (Charging Only).',
    };
  }

  let hasMtp = false;
  let hasPtp = false;
  let hasRndis = false;
  let hasModem = false;
  let hasDm = false;
  let hasRmnet = false;
  let hasAdpl = false;
  let hasAdplMdm = false;
  let hasQdss = false;

  for (const iface of interfaces) {
    const name = (iface.interfaceName || '').toLowerCase();
    const cls = iface.interfaceClass;
    const sub = iface.interfaceSubclass;
    const proto = iface.interfaceProtocol;

    if (cls === 0x06 && sub === 0x01 && proto === 0x01) {
      if (name.includes('mtp')) hasMtp = true;
      else hasPtp = true;
    } else if (cls === 0xff && sub === 0xff && proto === 0x00) {
      hasMtp = true;
    }

    if (cls === 0xe0 && sub === 0x01 && proto === 0x03) hasRndis = true;
    if (name.includes('rndis')) hasRndis = true;

    if (cls === 0x02 && sub === 0x02) hasModem = true;
    if (name.includes('modem') || name.includes('acm')) hasModem = true;

    if (name.includes('qdss') || name.includes('coresight') || (cls === 0xff && sub === 0x70)) {
      hasQdss = true;
    }
    if (name.includes('adpl') && name.includes('mdm')) {
      hasAdplMdm = true;
      hasAdpl = true;
    } else if (name.includes('adpl') || name.includes('ipa')) {
      hasAdpl = true;
    }
    if (name.includes('rmnet') || name.includes('qmi') || (cls === 0x02 && sub === 0x0d) || (cls === 0xff && sub === 0xff && proto === 0xff)) {
      hasRmnet = true;
    }
    if (
      name.includes('diag') ||
      name.includes('dm') ||
      (cls === 0xff && sub === 0x00 && proto === 0x00 && iface.hasBulkInOut) ||
      (cls === 0xff && sub === 0x10 && proto === 0x01)
    ) {
      hasDm = true;
    }
  }

  // Heuristic for unnamed vendor interfaces in Qualcomm/Samsung composite descriptors
  const vendorIfaces = interfaces.filter((i) => i.interfaceClass === 0xff);
  if (vendorIfaces.length >= 1 && !hasMtp && !hasDm && !hasRmnet) {
    hasDm = true;
  }
  if (vendorIfaces.length >= 2 && !hasRmnet && !hasQdss && !hasRndis) {
    // Could be DM + QDSS (if 2nd has only Bulk IN) or RMNET + DM
    const hasBulkInOnlyVendor = vendorIfaces.some(
      (v) => v.bulkInEndpoint !== undefined && v.bulkOutEndpoint === undefined
    );
    if (hasBulkInOnlyVendor) hasQdss = true;
    else hasRmnet = true;
  }

  const present: UsbSubProtocolId[] = [];
  if (hasMtp) present.push('MTP');
  if (hasPtp && !hasMtp) present.push('PTP');
  if (hasRndis) present.push('RNDIS');
  if (hasRmnet) present.push('RMNET');
  if (hasDm) present.push('DM');
  if (hasModem) present.push('MODEM');
  if (hasAdplMdm) present.push('ADPL_MDM');
  else if (hasAdpl) present.push('ADPL');
  if (hasQdss) present.push('QDSS');

  const byId = (id: SamsungUsbSettingsModeId) =>
    SAMSUNG_USB_SETTINGS_MODES.find((m) => m.id === id) || SAMSUNG_USB_SETTINGS_MODES[0];

  if (hasRmnet && hasAdpl && hasQdss) {
    return {
      matchedMode: byId('RMNET_DM_MODEM_ADPL_QDSS'),
      confidence: 'exact',
      presentProtocols: present,
      notes: 'Detected RMNET + DM + MODEM + ADPL + QDSS composition.',
    };
  }
  if (hasRmnet && hasAdplMdm) {
    return {
      matchedMode: byId('RMNET_DM_MODEM_ADPL_MDM'),
      confidence: 'exact',
      presentProtocols: present,
      notes: 'Detected RMNET + DM + MODEM + ADPL(MDM) composition.',
    };
  }
  if (hasRmnet && hasAdpl) {
    return {
      matchedMode: byId('RMNET_DM_MODEM_ADPL'),
      confidence: 'exact',
      presentProtocols: present,
      notes: 'Detected RMNET + DM + MODEM + ADPL composition.',
    };
  }
  if (hasRmnet) {
    return {
      matchedMode: byId('RMNET_DM_MODEM'),
      confidence: hasModem && hasDm ? 'exact' : 'inferred',
      presentProtocols: present,
      notes: 'Detected RMNET + DM + MODEM composition.',
    };
  }
  if (hasRndis) {
    return {
      matchedMode: byId('RNDIS_DM_MODEM'),
      confidence: hasDm || hasModem ? 'exact' : 'inferred',
      presentProtocols: present,
      notes: 'Detected RNDIS + DM + MODEM composition.',
    };
  }
  if (hasDm && hasQdss && !hasModem) {
    return {
      matchedMode: byId('DM_QDSS'),
      confidence: 'exact',
      presentProtocols: present,
      notes: 'Detected DM + QDSS diagnostic & CoreSight trace composition.',
    };
  }
  if (hasDm && hasModem) {
    return {
      matchedMode: byId('DM_MODEM'),
      confidence: 'exact',
      presentProtocols: present,
      notes: 'Detected DM + MODEM serial diagnostic composition.',
    };
  }
  if (hasMtp) {
    return {
      matchedMode: byId('MTP'),
      confidence: 'exact',
      presentProtocols: present,
      notes: 'Detected MTP File Transfer composition.',
    };
  }
  if (hasPtp) {
    return {
      matchedMode: byId('PTP'),
      confidence: 'exact',
      presentProtocols: present,
      notes: 'Detected PTP Still Image composition.',
    };
  }

  return {
    matchedMode: byId('CHARGING'),
    confidence: 'inferred',
    presentProtocols: present.length > 0 ? present : ['CHARGING'],
    notes: 'No Samsung *#0808# composite data stack matched; defaulting to CHARGING/basic.',
  };
}

/* ============================================================================
 * 1. QCDM / DM (Qualcomm / Samsung Diagnostic Monitor) Binary HDLC Protocol
 * ============================================================================ */

export const QCDM_CMD = {
  VERSION_INFO: 0x00,
  ESN_READ: 0x01,
  STATUS: 0x0c,
  DIAG_VER: 0x1c,
  NV_READ: 0x26,
  EXT_BUILD_ID: 0x7c,
  SUBSYS_DISPATCH: 0x4b,
} as const;

const CRC_16_CCITT_SEED = 0xffff;

/**
 * Computes standard QCDM / PPP HDLC CRC-16/X.25 (polynomial 0x8408, bit-reflected, inverted).
 */
export function computeQcdmCrc16(data: Uint8Array): number {
  let crc = CRC_16_CCITT_SEED;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i];
    for (let bit = 0; bit < 8; bit++) {
      if (crc & 1) {
        crc = (crc >>> 1) ^ 0x8408;
      } else {
        crc = crc >>> 1;
      }
    }
  }
  return (~crc) & 0xffff;
}

/**
 * Encodes a raw QCDM payload into an HDLC-framed packet (CRC-16 + 0x7D escape + 0x7E flag).
 */
export function encodeQcdmHdlcFrame(payload: Uint8Array): Uint8Array {
  const crc = computeQcdmCrc16(payload);
  const withCrc = new Uint8Array(payload.length + 2);
  withCrc.set(payload, 0);
  withCrc[payload.length] = crc & 0xff;
  withCrc[payload.length + 1] = (crc >>> 8) & 0xff;

  const out: number[] = [];
  for (let i = 0; i < withCrc.length; i++) {
    const b = withCrc[i];
    if (b === 0x7e || b === 0x7d) {
      out.push(0x7d, b ^ 0x20);
    } else {
      out.push(b);
    }
  }
  out.push(0x7e);
  return new Uint8Array(out);
}

/**
 * Decodes an HDLC-framed QCDM response packet and validates its CRC-16 trailer.
 */
export function decodeQcdmHdlcFrame(raw: Uint8Array): {
  ok: boolean;
  payload: Uint8Array;
  crcValid: boolean;
  commandCode?: number;
} {
  const unescaped: number[] = [];
  let escapeNext = false;
  for (let i = 0; i < raw.length; i++) {
    const b = raw[i];
    if (b === 0x7e) {
      if (unescaped.length > 0) break;
      continue;
    }
    if (escapeNext) {
      unescaped.push(b ^ 0x20);
      escapeNext = false;
      continue;
    }
    if (b === 0x7d) {
      escapeNext = true;
      continue;
    }
    unescaped.push(b);
  }
  if (unescaped.length < 3) {
    return { ok: false, payload: new Uint8Array(), crcValid: false };
  }
  const body = new Uint8Array(unescaped.slice(0, unescaped.length - 2));
  const rxCrc = unescaped[unescaped.length - 2] | (unescaped[unescaped.length - 1] << 8);
  const expectedCrc = computeQcdmCrc16(body);
  return {
    ok: true,
    payload: body,
    crcValid: rxCrc === expectedCrc,
    commandCode: body[0],
  };
}

export function parseQcdmAsciiStrings(payload: Uint8Array): string[] {
  const strings: string[] = [];
  let current = '';
  for (let i = 0; i < payload.length; i++) {
    const c = payload[i];
    if (c >= 0x20 && c <= 0x7e) {
      current += String.fromCharCode(c);
    } else {
      if (current.length >= 3) strings.push(current);
      current = '';
    }
  }
  if (current.length >= 3) strings.push(current);
  return strings;
}

export interface QcdmProbeResult {
  ok: boolean;
  interfaceNumber: number;
  diagVersion?: number;
  buildStrings: string[];
  rawResponsesHex: string[];
  error?: string;
}

function bytesToHex(bytes: Uint8Array, limit = 48): string {
  const slice = bytes.slice(0, limit);
  const hex = Array.from(slice)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
  return bytes.length > limit ? `${hex} ...(+${bytes.length - limit}B)` : hex;
}

function findBulkInOut(iface: any): { bulkIn: number; bulkOut: number } | null {
  const alts = iface?.alternates || (iface?.alternate ? [iface.alternate] : []);
  for (const alt of alts) {
    let bulkIn: number | null = null;
    let bulkOut: number | null = null;
    for (const ep of alt.endpoints || []) {
      if (ep.type === 'bulk') {
        if (ep.direction === 'in' && bulkIn === null) bulkIn = ep.endpointNumber;
        if (ep.direction === 'out' && bulkOut === null) bulkOut = ep.endpointNumber;
      }
    }
    if (bulkIn !== null && bulkOut !== null) return { bulkIn, bulkOut };
  }
  return null;
}

/**
 * Probes a DM (QCDM) WebUSB interface with Version Info (0x00), Diag Ver (0x1C),
 * and Extended Build ID (0x7C) HDLC commands.
 */
export async function probeQcdmViaWebUsb(
  device: any,
  interfaceNumber?: number
): Promise<QcdmProbeResult> {
  if (!device) {
    return { ok: false, interfaceNumber: -1, buildStrings: [], rawResponsesHex: [], error: 'No USB device selected.' };
  }
  let openedHere = false;
  let claimedNum: number | null = null;
  try {
    if (!device.opened) {
      await device.open();
      openedHere = true;
    }
    if (!device.configuration && device.configurations?.length > 0) {
      await device.selectConfiguration(device.configurations[0].configurationValue);
    }
    const ifaces: any[] = device.configuration?.interfaces || [];
    const targetIface =
      (interfaceNumber !== undefined
        ? ifaces.find((i) => i.interfaceNumber === interfaceNumber)
        : undefined) ||
      ifaces.find((i) => {
        const alt = i.alternates?.[0];
        const name = String(alt?.interfaceName || '').toLowerCase();
        return (
          (name.includes('diag') || name.includes('dm') || alt?.interfaceClass === 0xff) &&
          findBulkInOut(i) !== null
        );
      });

    if (!targetIface) {
      return {
        ok: false,
        interfaceNumber: -1,
        buildStrings: [],
        rawResponsesHex: [],
        error: 'No bulk-capable DM/QCDM (0xFF) interface found on this USB composition.',
      };
    }

    const eps = findBulkInOut(targetIface);
    if (!eps) {
      return {
        ok: false,
        interfaceNumber: targetIface.interfaceNumber,
        buildStrings: [],
        rawResponsesHex: [],
        error: 'DM interface does not expose Bulk IN/OUT endpoints.',
      };
    }

    await device.claimInterface(targetIface.interfaceNumber);
    claimedNum = targetIface.interfaceNumber;

    const cmds = [
      new Uint8Array([QCDM_CMD.VERSION_INFO]),
      new Uint8Array([QCDM_CMD.DIAG_VER]),
      new Uint8Array([QCDM_CMD.EXT_BUILD_ID]),
    ];

    const rawResponsesHex: string[] = [];
    const buildStrings = new Set<string>();
    let diagVersion: number | undefined;

    for (const cmdPayload of cmds) {
      const frame = encodeQcdmHdlcFrame(cmdPayload);
      await device.transferOut(eps.bulkOut, frame.slice().buffer);
      const rx = await Promise.race([
        device.transferIn(eps.bulkIn, 512),
        new Promise<null>((r) => setTimeout(() => r(null), 900)),
      ]);
      if (rx && rx.data && rx.data.byteLength > 0) {
        const rawBytes = new Uint8Array(rx.data.buffer, rx.data.byteOffset, rx.data.byteLength);
        rawResponsesHex.push(bytesToHex(rawBytes));
        const decoded = decodeQcdmHdlcFrame(rawBytes);
        if (decoded.ok) {
          if (decoded.commandCode === QCDM_CMD.DIAG_VER && decoded.payload.length >= 3) {
            diagVersion = decoded.payload[1] | (decoded.payload[2] << 8);
          }
          for (const s of parseQcdmAsciiStrings(decoded.payload)) {
            buildStrings.add(s);
          }
        }
      }
    }

    return {
      ok: rawResponsesHex.length > 0,
      interfaceNumber: targetIface.interfaceNumber,
      diagVersion,
      buildStrings: Array.from(buildStrings),
      rawResponsesHex,
      error:
        rawResponsesHex.length === 0
          ? 'DM interface claimed, but device returned no QCDM HDLC response (firmware may gate DM behind Carrier/Engineering unlock).'
          : undefined,
    };
  } catch (err: any) {
    return {
      ok: false,
      interfaceNumber: claimedNum ?? interfaceNumber ?? -1,
      buildStrings: [],
      rawResponsesHex: [],
      error: err?.message || 'DM/QCDM WebUSB probe failed (kernel driver may own the interface — use Linux qcserial/udev rules).',
    };
  } finally {
    if (claimedNum !== null) {
      await device.releaseInterface(claimedNum).catch(() => {});
    }
    if (openedHere) {
      await device.close().catch(() => {});
    }
  }
}

/* ============================================================================
 * 2. RMNET / QMI (Qualcomm MSM Interface) QMUX Control Probe
 * ============================================================================ */

/**
 * Builds a standard QMI_CTL_GET_VERSION_INFO_REQ QMUX frame (Service=0x00, MsgId=0x0021).
 */
export function buildQmiCtlGetVersionInfo(txId = 1): Uint8Array {
  // QMUX header (6 bytes): IFType(0x01), Length(12), CtrlFlags(0x00), ServiceType(0x00=CTL), ClientId(0x00)
  // QMI CTL header (3 bytes): CtrlFlags(0x00), TxId(1B), MsgId(2B LE=0x0021), MsgLen(2B LE=0x0000)
  return new Uint8Array([
    0x01, // TF = QMUX
    0x0c, 0x00, // Length excluding TF = 12
    0x00, // Ctrl flags (Control point)
    0x00, // Service = QMI_CTL
    0x00, // Client ID = 0
    0x00, // SDU flags = Request
    txId & 0xff, // CTL Transaction ID (1 byte)
    0x21, 0x00, // MsgId = QMI_CTL_GET_VERSION_INFO
    0x00, 0x00, // TLV length = 0
  ]);
}

export interface QmiServiceVersion {
  serviceType: number;
  serviceName: string;
  major: number;
  minor: number;
}

const QMI_SERVICE_NAMES: Record<number, string> = {
  0x00: 'CTL',
  0x01: 'WDS',
  0x02: 'DMS',
  0x03: 'NAS',
  0x04: 'QOS',
  0x05: 'WMS',
  0x09: 'VOICE',
  0x0b: 'UIM',
  0x1a: 'WDA',
};

export function parseQmiCtlVersionResponse(bytes: Uint8Array): QmiServiceVersion[] {
  const services: QmiServiceVersion[] = [];
  if (bytes.length < 13 || bytes[0] !== 0x01) return services;
  // Walk TLVs starting after QMUX(6) + CTL SDU header(6) = offset 12
  let off = 12;
  while (off + 3 <= bytes.length) {
    const tlvType = bytes[off];
    const tlvLen = bytes[off + 1] | (bytes[off + 2] << 8);
    off += 3;
    if (off + tlvLen > bytes.length) break;
    if (tlvType === 0x01 && tlvLen >= 1) {
      const count = bytes[off];
      let p = off + 1;
      for (let i = 0; i < count && p + 5 <= off + tlvLen; i++) {
        const svc = bytes[p];
        const major = bytes[p + 1] | (bytes[p + 2] << 8);
        const minor = bytes[p + 3] | (bytes[p + 4] << 8);
        services.push({
          serviceType: svc,
          serviceName: QMI_SERVICE_NAMES[svc] || `SVC_0x${svc.toString(16).toUpperCase()}`,
          major,
          minor,
        });
        p += 5;
      }
    }
    off += tlvLen;
  }
  return services;
}

export interface QmiRmnetProbeResult {
  ok: boolean;
  interfaceNumber: number;
  services: QmiServiceVersion[];
  rawHex?: string;
  error?: string;
}

export async function probeQmiRmnetViaWebUsb(
  device: any,
  interfaceNumber?: number
): Promise<QmiRmnetProbeResult> {
  if (!device) return { ok: false, interfaceNumber: -1, services: [], error: 'No USB device selected.' };
  let openedHere = false;
  let claimedNum: number | null = null;
  try {
    if (!device.opened) {
      await device.open();
      openedHere = true;
    }
    if (!device.configuration && device.configurations?.length > 0) {
      await device.selectConfiguration(device.configurations[0].configurationValue);
    }
    const ifaces: any[] = device.configuration?.interfaces || [];
    const targetIface =
      (interfaceNumber !== undefined
        ? ifaces.find((i) => i.interfaceNumber === interfaceNumber)
        : undefined) ||
      ifaces.find((i) => {
        const alt = i.alternates?.[0];
        const name = String(alt?.interfaceName || '').toLowerCase();
        return (
          name.includes('rmnet') ||
          name.includes('qmi') ||
          (alt?.interfaceClass === 0x02 && alt?.interfaceSubclass === 0x0d) ||
          (alt?.interfaceClass === 0xff && alt?.interfaceSubclass === 0xff && alt?.interfaceProtocol === 0xff)
        );
      });

    if (!targetIface) {
      return {
        ok: false,
        interfaceNumber: -1,
        services: [],
        error: 'No RMNET / QMI WWAN interface detected in current USB composition.',
      };
    }

    await device.claimInterface(targetIface.interfaceNumber);
    claimedNum = targetIface.interfaceNumber;

    const req = buildQmiCtlGetVersionInfo(1);
    // CDC SEND_ENCAPSULATED_COMMAND (bRequest=0x00) to interface
    await device.controlTransferOut(
      {
        requestType: 'class',
        recipient: 'interface',
        request: 0x00,
        value: 0,
        index: targetIface.interfaceNumber,
      },
      req.slice().buffer
    );

    await new Promise((r) => setTimeout(r, 120));
    const rx = await device.controlTransferIn(
      {
        requestType: 'class',
        recipient: 'interface',
        request: 0x01, // GET_ENCAPSULATED_RESPONSE
        value: 0,
        index: targetIface.interfaceNumber,
      },
      1024
    );

    const rawBytes = rx?.data ? new Uint8Array(rx.data.buffer, rx.data.byteOffset, rx.data.byteLength) : new Uint8Array();
    const services = parseQmiCtlVersionResponse(rawBytes);
    return {
      ok: rawBytes.length > 0,
      interfaceNumber: targetIface.interfaceNumber,
      services,
      rawHex: rawBytes.length > 0 ? bytesToHex(rawBytes) : undefined,
      error: rawBytes.length === 0 ? 'RMNET interface returned empty encapsulated response.' : undefined,
    };
  } catch (err: any) {
    return {
      ok: false,
      interfaceNumber: claimedNum ?? interfaceNumber ?? -1,
      services: [],
      error:
        err?.message ||
        'RMNET/QMI interface locked by Linux qmi_wwan driver. Use `qmicli -d /dev/cdc-wdm0` or unbind qmi_wwan.',
    };
  } finally {
    if (claimedNum !== null) await device.releaseInterface(claimedNum).catch(() => {});
    if (openedHere) await device.close().catch(() => {});
  }
}

/* ============================================================================
 * 3. RNDIS (0xE0/0x01/0x03) Control Plane Probe
 * ============================================================================ */

export function buildRndisInitializeMsg(requestId = 1): Uint8Array {
  const buf = new ArrayBuffer(24);
  const v = new DataView(buf);
  v.setUint32(0, 0x00000002, true); // REMOTE_NDIS_INITIALIZE_MSG
  v.setUint32(4, 24, true); // MessageLength
  v.setUint32(8, requestId, true); // RequestID
  v.setUint32(12, 1, true); // MajorVersion
  v.setUint32(16, 0, true); // MinorVersion
  v.setUint32(20, 16384, true); // MaxTransferSize
  return new Uint8Array(buf);
}

export interface RndisProbeResult {
  ok: boolean;
  interfaceNumber: number;
  majorVersion?: number;
  minorVersion?: number;
  maxPacketsPerTransfer?: number;
  rawHex?: string;
  error?: string;
}

export async function probeRndisViaWebUsb(
  device: any,
  interfaceNumber?: number
): Promise<RndisProbeResult> {
  if (!device) return { ok: false, interfaceNumber: -1, error: 'No USB device selected.' };
  let openedHere = false;
  let claimedNum: number | null = null;
  try {
    if (!device.opened) {
      await device.open();
      openedHere = true;
    }
    if (!device.configuration && device.configurations?.length > 0) {
      await device.selectConfiguration(device.configurations[0].configurationValue);
    }
    const ifaces: any[] = device.configuration?.interfaces || [];
    const targetIface =
      (interfaceNumber !== undefined
        ? ifaces.find((i) => i.interfaceNumber === interfaceNumber)
        : undefined) ||
      ifaces.find((i) => {
        const alt = i.alternates?.[0];
        return alt?.interfaceClass === 0xe0 && alt?.interfaceSubclass === 0x01 && alt?.interfaceProtocol === 0x03;
      });

    if (!targetIface) {
      return { ok: false, interfaceNumber: -1, error: 'No RNDIS (0xE0/0x01/0x03) interface present.' };
    }

    await device.claimInterface(targetIface.interfaceNumber);
    claimedNum = targetIface.interfaceNumber;

    const initMsg = buildRndisInitializeMsg(1);
    await device.controlTransferOut(
      {
        requestType: 'class',
        recipient: 'interface',
        request: 0x00, // SEND_ENCAPSULATED_COMMAND
        value: 0,
        index: targetIface.interfaceNumber,
      },
      initMsg.slice().buffer
    );
    await new Promise((r) => setTimeout(r, 100));
    const rx = await device.controlTransferIn(
      {
        requestType: 'class',
        recipient: 'interface',
        request: 0x01, // GET_ENCAPSULATED_RESPONSE
        value: 0,
        index: targetIface.interfaceNumber,
      },
      512
    );
    const raw = rx?.data ? new Uint8Array(rx.data.buffer, rx.data.byteOffset, rx.data.byteLength) : new Uint8Array();
    if (raw.length >= 28) {
      const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
      return {
        ok: true,
        interfaceNumber: targetIface.interfaceNumber,
        majorVersion: dv.getUint32(16, true),
        minorVersion: dv.getUint32(20, true),
        maxPacketsPerTransfer: dv.getUint32(28, true),
        rawHex: bytesToHex(raw),
      };
    }
    return {
      ok: raw.length > 0,
      interfaceNumber: targetIface.interfaceNumber,
      rawHex: raw.length > 0 ? bytesToHex(raw) : undefined,
      error: raw.length === 0 ? 'RNDIS control pipe returned no INITIALIZE_CMPLT frame.' : undefined,
    };
  } catch (err: any) {
    return {
      ok: false,
      interfaceNumber: claimedNum ?? interfaceNumber ?? -1,
      error: err?.message || 'RNDIS interface claimed by Linux rndis_host kernel driver (use `ip link` / `dhclient`).',
    };
  } finally {
    if (claimedNum !== null) await device.releaseInterface(claimedNum).catch(() => {});
    if (openedHere) await device.close().catch(() => {});
  }
}

/* ============================================================================
 * 4. QDSS (Qualcomm Debug Subsystem CoreSight Trace) Bulk IN Sampler
 * ============================================================================ */

export interface QdssTraceSampleResult {
  ok: boolean;
  interfaceNumber: number;
  bytesCaptured: number;
  sampleHex?: string;
  error?: string;
}

export async function probeQdssViaWebUsb(
  device: any,
  interfaceNumber?: number
): Promise<QdssTraceSampleResult> {
  if (!device) return { ok: false, interfaceNumber: -1, bytesCaptured: 0, error: 'No USB device selected.' };
  let openedHere = false;
  let claimedNum: number | null = null;
  try {
    if (!device.opened) {
      await device.open();
      openedHere = true;
    }
    if (!device.configuration && device.configurations?.length > 0) {
      await device.selectConfiguration(device.configurations[0].configurationValue);
    }
    const ifaces: any[] = device.configuration?.interfaces || [];
    const targetIface =
      (interfaceNumber !== undefined
        ? ifaces.find((i) => i.interfaceNumber === interfaceNumber)
        : undefined) ||
      ifaces.find((i) => {
        const alt = i.alternates?.[0];
        const name = String(alt?.interfaceName || '').toLowerCase();
        return name.includes('qdss') || name.includes('coresight') || (alt?.interfaceClass === 0xff && alt?.interfaceSubclass === 0x70);
      });

    if (!targetIface) {
      return {
        ok: false,
        interfaceNumber: -1,
        bytesCaptured: 0,
        error: 'No QDSS CoreSight trace interface found in current USB composition.',
      };
    }

    const alt = targetIface.alternates?.[0];
    const bulkInEp = (alt?.endpoints || []).find((e: any) => e.type === 'bulk' && e.direction === 'in');
    if (!bulkInEp) {
      return {
        ok: false,
        interfaceNumber: targetIface.interfaceNumber,
        bytesCaptured: 0,
        error: 'QDSS interface has no Bulk IN trace endpoint.',
      };
    }

    await device.claimInterface(targetIface.interfaceNumber);
    claimedNum = targetIface.interfaceNumber;

    const rx = await Promise.race([
      device.transferIn(bulkInEp.endpointNumber, 512),
      new Promise<null>((r) => setTimeout(() => r(null), 900)),
    ]);
    const raw = rx?.data ? new Uint8Array(rx.data.buffer, rx.data.byteOffset, rx.data.byteLength) : new Uint8Array();
    return {
      ok: true,
      interfaceNumber: targetIface.interfaceNumber,
      bytesCaptured: raw.byteLength,
      sampleHex: raw.byteLength > 0 ? bytesToHex(raw, 64) : undefined,
      error:
        raw.byteLength === 0
          ? 'QDSS Bulk IN endpoint claimed cleanly; no active CoreSight STM trace frames emitted during 900ms window.'
          : undefined,
    };
  } catch (err: any) {
    return {
      ok: false,
      interfaceNumber: claimedNum ?? interfaceNumber ?? -1,
      bytesCaptured: 0,
      error: err?.message || 'Failed to read QDSS trace endpoint.',
    };
  } finally {
    if (claimedNum !== null) await device.releaseInterface(claimedNum).catch(() => {});
    if (openedHere) await device.close().catch(() => {});
  }
}
