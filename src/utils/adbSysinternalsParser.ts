/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface LiveProcessItem {
  pid: number;
  ppid: number;
  name: string;
  user: string;
  cpu: number;
  memRssMb: number;
  threads: number;
  selinuxContext: string;
  cmdline: string;
  state: 'running' | 'sleeping' | 'stopped' | 'zombie';
  isSystem: boolean;
  isFrozen?: boolean;
  openFilesCount: number;
}

export interface LiveSocketItem {
  id: string;
  protocol: 'TCP' | 'TCP6' | 'UDP';
  localIp: string;
  localPort: number;
  remoteIp: string;
  remotePort: number;
  state: 'ESTABLISHED' | 'LISTEN' | 'TIME_WAIT' | 'CLOSE_WAIT' | 'SYN_SENT';
  pid: number;
  processName: string;
  kbps: number;
}

export interface LiveHandleItem {
  id: string;
  pid: number;
  processName: string;
  fd: number;
  type: 'DIR' | 'REG' | 'CHR' | 'BLK' | 'FIFO' | 'SOCK';
  path: string;
  mountPoint: string;
  isBlockingWipe: boolean;
}

export interface LiveAutorunItem {
  id: string;
  package: string;
  component: string;
  trigger: 'BOOT_COMPLETED' | 'LOCKED_BOOT' | 'PACKAGE_REPLACED' | 'POWER_CONNECTED';
  impact: 'High' | 'Medium' | 'Low';
  enabled: boolean;
  oemVendor: string;
}

export interface DeviceTelemetryMeta {
  model: string;
  serial: string;
  kernel: string;
  selinux: string;
  memTotalMb: number;
  memAvailableMb: number;
}

function parseRssToMb(raw: string): number {
  const s = raw.trim().toUpperCase();
  if (!s || s === '-') return 0;
  const num = parseFloat(s.replace(/[^0-9.]/g, ''));
  if (Number.isNaN(num)) return 0;
  if (s.endsWith('G')) return Math.round(num * 1024 * 10) / 10;
  if (s.endsWith('M')) return Math.round(num * 10) / 10;
  // Android Toybox `ps` reports RSS in KiB by default
  return Math.round((num / 1024) * 10) / 10;
}

function mapProcessState(raw: string): LiveProcessItem['state'] {
  const ch = (raw || 'S').trim().charAt(0).toUpperCase();
  if (ch === 'R') return 'running';
  if (ch === 'T' || ch === 't') return 'stopped';
  if (ch === 'Z') return 'zombie';
  return 'sleeping';
}

/**
 * Parses header-marked sysinfo + MemInfo + `ps -A` output from `adb shell`.
 */
export function parseDeviceMetaAndProcesses(rawOutput: string): {
  meta: DeviceTelemetryMeta;
  processes: LiveProcessItem[];
} {
  const extractTag = (tag: string, fallback: string) => {
    const match = rawOutput.match(new RegExp(`^${tag}(.*)$`, 'm'));
    return match && match[1].trim() ? match[1].trim() : fallback;
  };

  const memTotalMatch = rawOutput.match(/MemTotal:\s+(\d+)\s+kB/i);
  const memAvailMatch = rawOutput.match(/MemAvailable:\s+(\d+)\s+kB/i);
  const memTotalMb = memTotalMatch ? Math.round(parseInt(memTotalMatch[1], 10) / 1024) : 0;
  const memAvailableMb = memAvailMatch ? Math.round(parseInt(memAvailMatch[1], 10) / 1024) : 0;

  const meta: DeviceTelemetryMeta = {
    model: extractTag('__MODEL__', 'Android USB Device'),
    serial: extractTag('__SERIAL__', 'USB-ADB'),
    kernel: extractTag('__KERNEL__', 'Android Linux'),
    selinux: extractTag('__SELINUX__', 'Unknown'),
    memTotalMb,
    memAvailableMb,
  };

  const psMarkerIdx = rawOutput.indexOf('__PS_START__');
  const psText = psMarkerIdx >= 0 ? rawOutput.slice(psMarkerIdx + '__PS_START__'.length) : rawOutput;
  const lines = psText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return { meta, processes: [] };
  }

  // Detect column header line
  let headerIdx = -1;
  let headers: string[] = [];
  for (let i = 0; i < Math.min(5, lines.length); i++) {
    const upperCols = lines[i].toUpperCase().split(/\s+/);
    if (upperCols.includes('PID') && (upperCols.includes('NAME') || upperCols.includes('CMD') || upperCols.includes('ARGS'))) {
      headerIdx = i;
      headers = upperCols;
      break;
    }
  }

  const colIdx = {
    pid: headers.indexOf('PID'),
    ppid: headers.indexOf('PPID'),
    user: headers.indexOf('USER'),
    rss: headers.indexOf('RSS'),
    cpu: headers.findIndex((h) => h === '%CPU' || h === 'PCPU' || h === 'CPU'),
    state: headers.findIndex((h) => h === 'S' || h === 'STAT' || h === 'STATE'),
    label: headers.findIndex((h) => h === 'LABEL' || h === 'CONTEXT'),
    name: headers.findIndex((h) => h === 'NAME' || h === 'ARGS' || h === 'CMD' || h === 'COMMAND'),
  };

  const processes: LiveProcessItem[] = [];
  const startRow = headerIdx >= 0 ? headerIdx + 1 : 0;

  for (let i = startRow; i < lines.length; i++) {
    const line = lines[i];
    const parts = line.split(/\s+/);
    if (parts.length < 4) continue;

    let pid = 0;
    let ppid = 0;
    let user = 'shell';
    let memRssMb = 0;
    let cpu = 0;
    let state: LiveProcessItem['state'] = 'sleeping';
    let selinuxContext = 'u:r:untrusted_app:s0';
    let name = '';

    if (headerIdx >= 0 && colIdx.pid >= 0) {
      pid = parseInt(parts[colIdx.pid] || '0', 10);
      if (Number.isNaN(pid) || pid <= 0) continue;
      ppid = colIdx.ppid >= 0 ? parseInt(parts[colIdx.ppid] || '0', 10) || 0 : 0;
      user = colIdx.user >= 0 ? parts[colIdx.user] || 'unknown' : 'unknown';
      memRssMb = colIdx.rss >= 0 ? parseRssToMb(parts[colIdx.rss] || '0') : 0;
      cpu = colIdx.cpu >= 0 ? parseFloat(parts[colIdx.cpu] || '0') || 0 : 0;
      state = colIdx.state >= 0 ? mapProcessState(parts[colIdx.state] || 'S') : 'sleeping';
      selinuxContext =
        colIdx.label >= 0 && parts[colIdx.label] && parts[colIdx.label] !== '-'
          ? parts[colIdx.label]
          : user === 'root'
          ? 'u:r:init:s0'
          : 'u:r:untrusted_app:s0';

      if (colIdx.name >= 0 && parts.length > colIdx.name) {
        name = parts.slice(colIdx.name).join(' ');
      } else {
        name = parts[parts.length - 1];
      }
    } else {
      // Heuristic fallback for standard 9-col AOSP `ps -A`: USER PID PPID VSZ RSS WCHAN ADDR S NAME
      const maybePid = parseInt(parts[1], 10);
      if (!Number.isNaN(maybePid) && maybePid > 0) {
        user = parts[0];
        pid = maybePid;
        ppid = parseInt(parts[2], 10) || 0;
        memRssMb = parts.length >= 6 ? parseRssToMb(parts[4]) : 0;
        state = parts.length >= 8 ? mapProcessState(parts[parts.length - 2]) : 'sleeping';
        name = parts[parts.length - 1];
        selinuxContext = user === 'root' ? 'u:r:init:s0' : user === 'system' ? 'u:r:system_server:s0' : 'u:r:app:s0';
      } else {
        continue;
      }
    }

    const cleanName = name.replace(/^\[|\]$/g, '').trim() || `pid_${pid}`;
    const isSystem =
      user === 'root' ||
      user === 'system' ||
      user === 'radio' ||
      user === 'shell' ||
      user === 'logd' ||
      user === 'media' ||
      selinuxContext.includes(':init:') ||
      selinuxContext.includes(':system_server:') ||
      selinuxContext.includes(':adbd:') ||
      name.startsWith('[') ||
      name.startsWith('/system/') ||
      name.startsWith('/vendor/') ||
      name.startsWith('/apex/');

    processes.push({
      pid,
      ppid,
      name: cleanName,
      user,
      cpu: Number(cpu.toFixed(1)),
      memRssMb,
      threads: 1,
      selinuxContext,
      cmdline: name,
      state,
      isFrozen: state === 'stopped',
      isSystem,
      openFilesCount: 0,
    });
  }

  return { meta, processes };
}

function decodeHexIpv4LE(hex: string): string {
  if (hex.length !== 8) return '0.0.0.0';
  const b0 = parseInt(hex.slice(6, 8), 16);
  const b1 = parseInt(hex.slice(4, 6), 16);
  const b2 = parseInt(hex.slice(2, 4), 16);
  const b3 = parseInt(hex.slice(0, 2), 16);
  return `${b0}.${b1}.${b2}.${b3}`;
}

function decodeHexIpv6LE(hex: string): string {
  if (hex.length !== 32) return '::';
  if (/^0{32}$/.test(hex)) return '::';
  if (hex === '00000000000000000000000001000000') return '::1';
  // IPv4-mapped ::ffff:a.b.c.d (words: 00000000 00000000 FFFF0000 <ipv4_le>)
  if (/^0{16}(0000ffff|ffff0000)/i.test(hex)) {
    return decodeHexIpv4LE(hex.slice(24, 32));
  }
  const groups: string[] = [];
  for (let w = 0; w < 4; w++) {
    const word = hex.slice(w * 8, w * 8 + 8);
    // Little endian 32-bit word -> 2 big-endian 16-bit hextets
    const hi = word.slice(6, 8) + word.slice(4, 6);
    const lo = word.slice(2, 4) + word.slice(0, 2);
    groups.push(hi.replace(/^0+/, '') || '0', lo.replace(/^0+/, '') || '0');
  }
  return groups.join(':');
}

function mapProcNetState(stHex: string, proto: 'TCP' | 'TCP6' | 'UDP'): LiveSocketItem['state'] {
  if (proto === 'UDP' && stHex === '07') return 'LISTEN';
  switch (stHex.toUpperCase()) {
    case '01':
      return 'ESTABLISHED';
    case '02':
    case '03':
      return 'SYN_SENT';
    case '06':
      return 'TIME_WAIT';
    case '08':
    case '09':
    case '04':
    case '05':
      return 'CLOSE_WAIT';
    case '0A':
    default:
      return 'LISTEN';
  }
}

function mapSsState(raw: string): LiveSocketItem['state'] {
  const s = raw.toUpperCase();
  if (s.includes('ESTAB')) return 'ESTABLISHED';
  if (s.includes('SYN')) return 'SYN_SENT';
  if (s.includes('TIME')) return 'TIME_WAIT';
  if (s.includes('CLOSE')) return 'CLOSE_WAIT';
  return 'LISTEN';
}

function splitEndpoint(ep: string): { ip: string; port: number } {
  const trimmed = ep.trim();
  const lastColon = trimmed.lastIndexOf(':');
  if (lastColon < 0) return { ip: trimmed, port: 0 };
  const rawIp = trimmed.slice(0, lastColon).replace(/^\[|\]$/g, '');
  const rawPort = trimmed.slice(lastColon + 1);
  const port = rawPort === '*' ? 0 : parseInt(rawPort, 10) || 0;
  return { ip: rawIp === '*' ? '0.0.0.0' : rawIp, port };
}

function resolveUidLabel(uid: number, processes: LiveProcessItem[]): { pid: number; name: string } {
  if (uid === 0) return { pid: 1, name: 'root (kernel/init)' };
  if (uid === 1000) {
    const sys = processes.find((p) => p.name === 'system_server');
    return { pid: sys?.pid || 1000, name: sys?.name || 'system (UID 1000)' };
  }
  if (uid === 2000) {
    const adbd = processes.find((p) => p.name.includes('adbd'));
    return { pid: adbd?.pid || 2000, name: adbd?.name || 'adbd (shell)' };
  }
  if (uid >= 10000) {
    const appId = `u0_a${uid - 10000}`;
    const proc = processes.find((p) => p.user === appId);
    if (proc) return { pid: proc.pid, name: proc.name };
    return { pid: 0, name: appId };
  }
  return { pid: 0, name: `uid_${uid}` };
}

/**
 * Parses combined `ss -tunap` + `/proc/net/tcp`, `/proc/net/tcp6`, `/proc/net/udp` output.
 */
export function parseLiveSockets(rawOutput: string, processes: LiveProcessItem[]): LiveSocketItem[] {
  const sockets: LiveSocketItem[] = [];
  const tcpMarker = rawOutput.indexOf('__PROC_TCP__');
  const tcp6Marker = rawOutput.indexOf('__PROC_TCP6__');
  const udpMarker = rawOutput.indexOf('__PROC_UDP__');

  const ssStart = rawOutput.indexOf('__SS_START__');
  const ssEnd = tcpMarker >= 0 ? tcpMarker : rawOutput.length;
  const ssSection = ssStart >= 0 ? rawOutput.slice(ssStart + '__SS_START__'.length, ssEnd) : '';

  // 1. Try parsing `ss` output if available
  const ssLines = ssSection
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('Netid') && !l.startsWith('State'));

  let idxCounter = 0;
  for (const line of ssLines) {
    const parts = line.split(/\s+/);
    if (parts.length < 6) continue;
    const netid = parts[0].toLowerCase();
    if (!netid.startsWith('tcp') && !netid.startsWith('udp')) continue;

    const state = mapSsState(parts[1]);
    const local = splitEndpoint(parts[4]);
    const remote = splitEndpoint(parts[5]);
    const proto: LiveSocketItem['protocol'] =
      netid.startsWith('udp') ? 'UDP' : local.ip.includes(':') || remote.ip.includes(':') ? 'TCP6' : 'TCP';

    let pid = 0;
    let processName = 'kernel';
    const userMatch = line.match(/users:\(\("([^"]+)",pid=(\d+)/);
    if (userMatch) {
      processName = userMatch[1];
      pid = parseInt(userMatch[2], 10) || 0;
    } else {
      const uidMatch = line.match(/uid:(\d+)/);
      if (uidMatch) {
        const resolved = resolveUidLabel(parseInt(uidMatch[1], 10), processes);
        pid = resolved.pid;
        processName = resolved.name;
      }
    }

    sockets.push({
      id: `ss-${idxCounter++}-${local.port}-${remote.port}`,
      protocol: proto,
      localIp: local.ip,
      localPort: local.port,
      remoteIp: remote.ip,
      remotePort: remote.port,
      state,
      pid,
      processName,
      kbps: 0,
    });
  }

  // If `ss` succeeded with rows, return them directly
  if (sockets.length > 0) {
    return sockets;
  }

  // 2. Fallback: parse `/proc/net/tcp`, `/proc/net/tcp6`, `/proc/net/udp`
  const extractSection = (startIdx: number, marker: string, nextIdx: number) => {
    if (startIdx < 0) return '';
    const start = startIdx + marker.length;
    return nextIdx > start ? rawOutput.slice(start, nextIdx) : rawOutput.slice(start);
  };

  const procSections: Array<{ proto: LiveSocketItem['protocol']; text: string }> = [
    { proto: 'TCP', text: extractSection(tcpMarker, '__PROC_TCP__', tcp6Marker) },
    { proto: 'TCP6', text: extractSection(tcp6Marker, '__PROC_TCP6__', udpMarker) },
    { proto: 'UDP', text: extractSection(udpMarker, '__PROC_UDP__', rawOutput.length) },
  ];

  for (const sec of procSections) {
    const lines = sec.text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (const line of lines) {
      if (line.startsWith('sl ')) continue;
      // sl local_address rem_address st tx_queue:rx_queue tr:tm->when retrnsmt uid timeout inode
      const parts = line.split(/\s+/);
      if (parts.length < 8 || !parts[1].includes(':') || !parts[2].includes(':')) continue;

      const [lIpHex, lPortHex] = parts[1].split(':');
      const [rIpHex, rPortHex] = parts[2].split(':');
      const stHex = parts[3];
      const uid = parseInt(parts[7], 10) || 0;

      const localIp = lIpHex.length === 32 ? decodeHexIpv6LE(lIpHex) : decodeHexIpv4LE(lIpHex);
      const remoteIp = rIpHex.length === 32 ? decodeHexIpv6LE(rIpHex) : decodeHexIpv4LE(rIpHex);
      const localPort = parseInt(lPortHex, 16) || 0;
      const remotePort = parseInt(rPortHex, 16) || 0;
      const state = mapProcNetState(stHex, sec.proto);
      const owner = resolveUidLabel(uid, processes);

      sockets.push({
        id: `proc-${sec.proto}-${idxCounter++}-${localPort}`,
        protocol: sec.proto,
        localIp,
        localPort,
        remoteIp,
        remotePort,
        state,
        pid: owner.pid,
        processName: owner.name,
        kbps: 0,
      });
    }
  }

  return sockets;
}

function classifyHandleType(rawType: string, path: string): LiveHandleItem['type'] {
  const t = rawType.toUpperCase();
  if (t === 'DIR' || t === 'REG' || t === 'CHR' || t === 'BLK' || t === 'FIFO' || t === 'SOCK') {
    return t;
  }
  if (path.startsWith('socket:')) return 'SOCK';
  if (path.startsWith('pipe:')) return 'FIFO';
  if (path.startsWith('/dev/block/')) return 'BLK';
  if (path.startsWith('/dev/')) return 'CHR';
  if (path.endsWith('/')) return 'DIR';
  return 'REG';
}

function deriveMountPoint(path: string): string {
  if (path.startsWith('/data')) return '/data';
  if (path.startsWith('/sdcard') || path.startsWith('/storage')) return '/sdcard';
  if (path.startsWith('/dev')) return '/dev';
  if (path.startsWith('/system')) return '/system';
  if (path.startsWith('/vendor')) return '/vendor';
  if (path.startsWith('/apex')) return '/apex';
  if (path.startsWith('/proc')) return '/proc';
  if (path.startsWith('/')) return '/';
  return 'kernel';
}

/**
 * Parses `lsof` output with `/proc/<pid>/fd/*` readlink fallback.
 */
export function parseLiveHandles(rawOutput: string, processes: LiveProcessItem[]): {
  handles: LiveHandleItem[];
  usedFallbackFd: boolean;
} {
  const lsofMarker = rawOutput.indexOf('__LSOF_START__');
  const fdMarker = rawOutput.indexOf('__PROC_FD_START__');
  const lsofText =
    lsofMarker >= 0
      ? rawOutput.slice(lsofMarker + '__LSOF_START__'.length, fdMarker >= 0 ? fdMarker : rawOutput.length)
      : rawOutput;

  const handles: LiveHandleItem[] = [];
  const lsofLines = lsofText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('COMMAND'));

  let idxCounter = 0;
  for (const line of lsofLines) {
    const parts = line.split(/\s+/);
    if (parts.length < 7) continue;
    const processName = parts[0];
    const pid = parseInt(parts[1], 10);
    if (Number.isNaN(pid) || pid <= 0) continue;

    const fdStr = parts[3].replace(/[^0-9]/g, '');
    const fd = fdStr ? parseInt(fdStr, 10) : 0;
    const rawType = parts[4] || '';
    const namePath = parts.slice(parts.length >= 9 ? 8 : parts.length - 1).join(' ');
    const type = classifyHandleType(rawType, namePath);
    const mountPoint = deriveMountPoint(namePath);
    const isBlockingWipe =
      mountPoint === '/data' || mountPoint === '/sdcard' || namePath.startsWith('/dev/block/');

    handles.push({
      id: `lsof-${idxCounter++}-${pid}-${fd}`,
      pid,
      processName,
      fd,
      type,
      path: namePath,
      mountPoint,
      isBlockingWipe,
    });
  }

  if (handles.length > 0) {
    return { handles, usedFallbackFd: false };
  }

  // Fallback: `/proc/<pid>/fd/<n> -> <target>`
  const fdSection = fdMarker >= 0 ? rawOutput.slice(fdMarker + '__PROC_FD_START__'.length) : '';
  const fdLines = fdSection.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const line of fdLines) {
    const m = line.match(/^\/proc\/(\d+)\/fd\/(\d+)\s*->\s*(.+)$/);
    if (!m) continue;
    const pid = parseInt(m[1], 10);
    const fd = parseInt(m[2], 10);
    const targetPath = m[3].trim();
    const proc = processes.find((p) => p.pid === pid);
    const mountPoint = deriveMountPoint(targetPath);
    const isBlockingWipe =
      mountPoint === '/data' || mountPoint === '/sdcard' || targetPath.startsWith('/dev/block/');

    handles.push({
      id: `procfd-${idxCounter++}-${pid}-${fd}`,
      pid,
      processName: proc?.name || `pid_${pid}`,
      fd,
      type: classifyHandleType('', targetPath),
      path: targetPath,
      mountPoint,
      isBlockingWipe,
    });
  }

  return { handles, usedFallbackFd: handles.length > 0 };
}

/**
 * Parses `cmd package query-receivers --brief -a android.intent.action.BOOT_COMPLETED` output.
 */
export function parseLiveBootAutoruns(rawOutput: string): LiveAutorunItem[] {
  const autoruns: LiveAutorunItem[] = [];
  const seen = new Set<string>();
  const lines = rawOutput.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  for (const line of lines) {
    // Format examples: `com.pkg/.Receiver` or `com.pkg/com.pkg.Receiver`
    const match = line.match(/^([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.$-]+)$/);
    if (!match) continue;
    const pkg = match[1];
    const comp = match[2];
    const key = `${pkg}/${comp}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const lowerPkg = pkg.toLowerCase();
    const oemVendor = lowerPkg.includes('samsung') || lowerPkg.includes('sec.')
      ? 'Samsung One UI'
      : lowerPkg.includes('google')
      ? 'Google / AOSP'
      : lowerPkg.includes('qualcomm') || lowerPkg.includes('qti')
      ? 'Qualcomm'
      : lowerPkg.includes('mediatek') || lowerPkg.includes('mtk')
      ? 'MediaTek'
      : lowerPkg.includes('xiaomi') || lowerPkg.includes('miui')
      ? 'Xiaomi HyperOS'
      : 'Installed Package';

    const impact: LiveAutorunItem['impact'] =
      lowerPkg.includes('setupwizard') || lowerPkg.includes('knox') || lowerPkg.includes('gms') || lowerPkg.includes('facebook')
        ? 'High'
        : lowerPkg.startsWith('com.android.')
        ? 'Medium'
        : 'Low';

    autoruns.push({
      id: `boot-${autoruns.length + 1}`,
      package: pkg,
      component: comp,
      trigger: 'BOOT_COMPLETED',
      impact,
      enabled: true,
      oemVendor,
    });
  }

  return autoruns;
}
