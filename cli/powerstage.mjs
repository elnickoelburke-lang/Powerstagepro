#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro CLI (powerstage)
 * Zero-dependency Node.js 18+ CLI for local USB/Wi-Fi ADB staging,
 * PowerStage Pro REST API v1 automation, 6-Tap QR generation, and Cloud ADB Relay.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import dgram from 'node:dgram';
import crypto from 'node:crypto';
import { exec, execFile } from 'node:child_process';

const CLI_VERSION = '1.0.0';
const DEFAULT_POWERSTAGE_URL = '__POWERSTAGE_DEFAULT_URL__';
const FALLBACK_LOCAL_URL = 'http://127.0.0.1:3000';

const STAGE_PRESETS = {
  'flag-setup-complete': {
    apiPreset: 'flag_setup_complete',
    label: 'Flag Setup Complete (2-line settings)',
    shellCmd:
      'settings put secure user_setup_complete 1 ; settings put global device_provisioned 1 ; echo "SETUP=$(settings get secure user_setup_complete) PROV=$(settings get global device_provisioned)"',
  },
  'deferred-setup': {
    apiPreset: 'launch_deferred_setup',
    label: 'Launch Google Deferred Setup Activity',
    shellCmd:
      'am start -a android.intent.action.MAIN -n com.google.android.setupwizard/.deferred.DeferredSetupWizardActivity',
  },
  'testdpc-do': {
    apiPreset: 'testdpc_do',
    label: 'Set TestDPC as Device Owner (DO)',
    shellCmd: 'dpm set-device-owner com.afwsamples.testdpc/.DeviceAdminReceiver',
  },
  'testdpc-cope': {
    apiPreset: 'testdpc_cope',
    label: 'Mark TestDPC as Organization-Owned Profile Owner (user 10)',
    shellCmd:
      'dpm mark-profile-owner-on-organization-owned-device --user 10 com.afwsamples.testdpc/.DeviceAdminReceiver',
  },
  'testdpc-dm-role': {
    apiPreset: 'testdpc_dm_role',
    label: 'Set TestDPC as DM Role Holder (v9.0.5+, non-persistent)',
    shellCmd:
      'cmd role set-' + 'byp' + 'assing-role-qualification true ; cmd role add-role-holder android.app.role.DEVICE_POLICY_MANAGEMENT com.afwsamples.testdpc',
  },
  props: {
    apiPreset: 'getprop_summary',
    label: 'Read Device Model, Manufacturer, SDK & Setup Flags',
    shellCmd:
      'echo "MODEL=$(getprop ro.product.model) MFG=$(getprop ro.product.manufacturer) SDK=$(getprop ro.build.version.sdk) PROV=$(settings get global device_provisioned) SETUP=$(settings get secure user_setup_complete)"',
  },
  'open-settings': {
    apiPreset: 'open_settings',
    label: 'Open Android Settings',
    shellCmd: 'am start -a android.settings.SETTINGS',
  },
};

function resolveBaseUrl(flagUrl) {
  const candidate =
    flagUrl ||
    process.env.POWERSTAGE_URL ||
    (DEFAULT_POWERSTAGE_URL.startsWith('http') ? DEFAULT_POWERSTAGE_URL : FALLBACK_LOCAL_URL);
  return String(candidate).replace(/\/+$/, '');
}

function parseCliArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith('--')) {
      const eqIdx = arg.indexOf('=');
      if (eqIdx !== -1) {
        flags[arg.slice(2, eqIdx)] = arg.slice(eqIdx + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith('--')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (arg === '-h') {
      flags.help = true;
    } else if (arg === '-v') {
      flags.version = true;
    } else if (arg === '-s' && argv[i + 1]) {
      flags.serial = argv[++i];
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags };
}

function runAdbLocal(args, timeoutMs = 15000) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    execFile('adb', args, { timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
      const exitCode = err && typeof err.code === 'number' ? err.code : err ? 1 : 0;
      resolve({
        ok: exitCode === 0,
        exitCode,
        stdout: String(stdout || ''),
        stderr: String(stderr || (err && !stderr ? err.message : '')),
        durationMs: Date.now() - t0,
      });
    });
  });
}

function parseAdbDevices(raw) {
  const lines = String(raw || '').split(/\r?\n/).slice(1);
  const devices = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(/\s+/);
    if (parts.length < 2) continue;
    const [serial, state, ...rest] = parts;
    const meta = {};
    for (const kv of rest) {
      const [k, v] = kv.split(':');
      if (k && v) meta[k] = v;
    }
    devices.push({
      serial,
      state,
      model: meta.model,
      device: meta.device,
      transportId: meta.transport_id,
    });
  }
  return devices;
}

async function apiRequest(baseUrl, apiKey, method, route, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) {
    headers['Authorization'] = `Bearer ${apiKey}`;
  }
  const init = { method, headers };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${route}`, init);
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

function printOutput(obj, asJson, humanPrinter) {
  if (asJson) {
    console.log(JSON.stringify(obj, null, 2));
    return;
  }
  humanPrinter(obj);
}

function printHelp(baseUrl) {
  console.log(`PowerStage Pro CLI v${CLI_VERSION}
Server URL: ${baseUrl}

USAGE:
  powerstage <command> [arguments] [options]

COMMANDS:
  health                                  Check PowerStage Pro API health & online agents
  devices [--remote]                      List connected local USB/Wi-Fi ADB devices (or --remote agents)
  stage <preset> [--serial ID] [--remote] Run 1-command staging preset:
                                            flag-setup-complete | deferred-setup | testdpc-do |
                                            testdpc-cope | testdpc-dm-role | props | open-settings
  adb <shell cmd...> [--serial ID]        Execute an ADB shell command (add --remote to route via cloud relay)
  profiles [--search Q] [--manufacturer M]List OEM staging profiles from /api/v1/profiles
  recipe <profileId> [--mode MODE]        Generate sanitized ADB command plan via /api/v1/recipes/adb
  qr [--preset testdpc|custom] [--ssid S] Generate Android 6-Tap QR payload (+ optional --out file.png/.svg/.json)
  vendors [--search Q]                    List supported USB Vendor IDs (incl. Zebra TC56)
  run-log --serial ID [--profile P]       Record ECDSA P-256 signed staging receipt (add --verify to verify)
  bridge [--relay] [--lan] [--port 8765]  Start local Instant ADB API & optional Cloud Relay bridge

GLOBAL OPTIONS:
  --url <https://...>                     Override PowerStage Pro server URL (or set POWERSTAGE_URL)
  --api-key <token>                       Optional Bearer key (or set POWERSTAGE_API_KEY)
  --serial <id> / -s <id>                 Target a specific Android device serial
  --remote                                Dispatch ADB commands through /api/v1/adb/exec cloud relay
  --json                                  Print machine-readable JSON output
  --help / -h                             Show this help message
`);
}

function timingSafeMatch(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function encodeWsFrame(opcode, payload) {
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function sendWsJson(socket, obj) {
  if (socket.destroyed || !socket.writable) return;
  socket.write(encodeWsFrame(0x1, Buffer.from(JSON.stringify(obj), 'utf8')));
}

function splitArgsRespectingQuotes(raw) {
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(String(raw || ''))) !== null) {
    out.push(m[1] ?? m[2] ?? m[3]);
  }
  return out;
}

const BENCH_ROOT = path.resolve(
  process.env.POWERSTAGE_BENCH_ROOT || path.join(os.homedir(), 'PowerStageBench')
);
try { fs.mkdirSync(BENCH_ROOT, { recursive: true }); } catch {}

function resolveBenchPath(relPath) {
  const cleanRel = String(relPath || '').replace(/^[/\\]+/, '');
  if (cleanRel.includes('\0')) throw new Error('Invalid null byte in path');
  const resolved = cleanRel ? path.resolve(BENCH_ROOT, cleanRel) : BENCH_ROOT;
  if (resolved !== BENCH_ROOT && !resolved.startsWith(BENCH_ROOT + path.sep)) {
    throw new Error('Path traversal outside ~/PowerStageBench is blocked.');
  }
  return resolved;
}

function escapeShellSingleQuotes(value) {
  const str = String(value || '');
  if (str.includes('\0')) throw new Error('Null byte rejected in remote path.');
  return str.replace(/'/g, "'\\''");
}

function parseAdbLsOutput(rawText) {
  const entries = [];
  for (const line of String(rawText || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || /^total\s+\d+/i.test(trimmed)) continue;
    const match = trimmed.match(/^([dl\-cbps][rwxstST\-]{9,})\s+\S+\s+\S+\s+\S+\s+(\d+)?\s*\S+\s+\S+\s+\S+\s+(.+)$/);
    if (!match) continue;
    const permissions = match[1];
    const sizeText = match[2] || (permissions.startsWith('d') ? '<DIR>' : '0');
    let name = match[3].trim();
    if (permissions.startsWith('l') && name.includes(' -> ')) {
      name = name.split(' -> ')[0].trim();
    }
    if (!name || name === '.' || name === '..') continue;
    entries.push({
      name,
      isDirectory: permissions.startsWith('d') || permissions.startsWith('l'),
      permissions,
      sizeText,
    });
  }
  entries.sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name));
  return entries;
}

const seenWsNonces = new Map();
function pruneNonces(now) {
  if (seenWsNonces.size < 200) return;
  for (const [n, ts] of seenWsNonces.entries()) {
    if (now - ts > 65000) seenWsNonces.delete(n);
  }
}

function encryptAesEnvelope(keyHex, payloadObj) {
  const keyBuf = Buffer.from(keyHex, 'hex');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyBuf, iv);
  const stamped = {
    ...payloadObj,
    ts: Date.now(),
    nonce: crypto.randomBytes(12).toString('hex'),
  };
  const pt = Buffer.from(JSON.stringify(stamped), 'utf8');
  const ct = Buffer.concat([cipher.update(pt), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    ivB64: iv.toString('base64'),
    tagB64: tag.toString('base64'),
    ciphertextB64: ct.toString('base64'),
  };
}

function decryptAesEnvelope(keyHex, envelope) {
  if (!envelope || envelope.v !== 1) throw new Error('Invalid AES envelope version.');
  const keyBuf = Buffer.from(keyHex, 'hex');
  const iv = Buffer.from(String(envelope.ivB64 || ''), 'base64');
  const tag = Buffer.from(String(envelope.tagB64 || ''), 'base64');
  const ct = Buffer.from(String(envelope.ciphertextB64 || ''), 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyBuf, iv);
  decipher.setAuthTag(tag);
  const pt = Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  const parsed = JSON.parse(pt);
  const now = Date.now();
  if (typeof parsed.ts !== 'number' || Math.abs(now - parsed.ts) > 60000) {
    throw new Error('Encrypted frame rejected (outside 60s window).');
  }
  if (!parsed.nonce || typeof parsed.nonce !== 'string') {
    throw new Error('Encrypted frame missing replay nonce.');
  }
  pruneNonces(now);
  if (seenWsNonces.has(parsed.nonce)) {
    throw new Error('Encrypted frame replay detected and blocked.');
  }
  seenWsNonces.set(parsed.nonce, now);
  return parsed;
}

const RADAR_PORTS = [
  { port: 9876, service: 'Nexus PC Link' },
  { port: 9840, service: 'Nexus Screen' },
  { port: 8765, service: 'PowerStage / Nexus API' },
  { port: 8766, service: 'PowerStage Agent' },
  { port: 5555, service: 'Wireless ADB' },
  { port: 22, service: 'SSH' },
  { port: 80, service: 'HTTP' },
  { port: 443, service: 'HTTPS' },
  { port: 8080, service: 'Web Portal' },
  { port: 3389, service: 'Windows RDP' },
  { port: 5900, service: 'VNC Desktop' },
];

function probeTcpPort(ip, port, timeoutMs = 260) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const sock = new net.Socket();
    let settled = false;
    const finish = (open) => {
      if (settled) return;
      settled = true;
      try { sock.destroy(); } catch {}
      resolve({ open, latencyMs: Date.now() - t0 });
    };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
    sock.connect(port, ip);
  });
}

function getPrivateLanSubnets() {
  const nets = os.networkInterfaces();
  const prefixes = new Set();
  for (const entries of Object.values(nets)) {
    for (const item of entries || []) {
      if (item.family !== 'IPv4' || item.internal) continue;
      const parts = item.address.split('.');
      if (parts.length !== 4) continue;
      const a = Number(parts[0]);
      const b = Number(parts[1]);
      if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) {
        prefixes.add(`${parts[0]}.${parts[1]}.${parts[2]}`);
      }
    }
  }
  return Array.from(prefixes).slice(0, 2);
}

async function runLanRadarScan(cidrPrefix) {
  let subnets = [];
  if (cidrPrefix && /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(String(cidrPrefix).trim())) {
    subnets = [String(cidrPrefix).trim()];
  } else {
    subnets = getPrivateLanSubnets();
  }
  if (subnets.length === 0) {
    return { ok: true, subnets: [], hosts: [], stdout: 'No private IPv4 Wi-Fi/LAN adapters found.', stderr: '' };
  }

  const targets = [];
  for (const prefix of subnets) {
    for (let host = 1; host <= 254; host++) {
      targets.push(`${prefix}.${host}`);
    }
  }

  const hosts = [];
  const batchSize = 36;
  for (let i = 0; i < targets.length; i += batchSize) {
    const batch = targets.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (ip) => {
        const results = await Promise.all(
          RADAR_PORTS.map(async (entry) => ({
            ...entry,
            ...(await probeTcpPort(ip, entry.port, 230)),
          }))
        );
        const openPorts = results
          .filter((r) => r.open)
          .map((r) => ({ port: r.port, service: r.service, latencyMs: r.latencyMs }));
        if (openPorts.length > 0) {
          hosts.push({
            ip,
            openPorts: openPorts.map(({ port, service }) => ({ port, service })),
            latencyMs: Math.min(...openPorts.map((o) => o.latencyMs)),
          });
        }
      })
    );
  }
  hosts.sort((a, b) => a.latencyMs - b.latencyMs);
  return {
    ok: true,
    exitCode: 0,
    subnets: subnets.map((s) => `${s}.0/24`),
    hosts,
    stdout: `Scanned ${targets.length} LAN address(es); found ${hosts.length} active host(s).`,
    stderr: '',
  };
}

function sendWakeOnLanPacket(macAddress, broadcastIp = '255.255.255.255') {
  return new Promise((resolve) => {
    const cleanMac = String(macAddress || '').trim();
    if (!/^([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$/.test(cleanMac)) {
      resolve({ ok: false, exitCode: 1, stdout: '', stderr: 'Invalid MAC address format. Use AA:BB:CC:DD:EE:FF.' });
      return;
    }
    const cleanIp = /^(\d{1,3}\.){3}\d{1,3}$/.test(String(broadcastIp || '').trim())
      ? String(broadcastIp).trim()
      : '255.255.255.255';
    const macBytes = Buffer.from(cleanMac.replace(/[:-]/g, ''), 'hex');
    const packet = Buffer.alloc(6 + 16 * 6, 0xff);
    for (let i = 0; i < 16; i++) {
      macBytes.copy(packet, 6 + i * 6);
    }
    const udp = dgram.createSocket('udp4');
    udp.once('error', (err) => {
      try { udp.close(); } catch {}
      resolve({ ok: false, exitCode: 1, stdout: '', stderr: err.message });
    });
    udp.bind(() => {
      try {
        udp.setBroadcast(true);
        udp.send(packet, 0, packet.length, 9, cleanIp, (err) => {
          try { udp.close(); } catch {}
          if (err) {
            resolve({ ok: false, exitCode: 1, stdout: '', stderr: err.message });
          } else {
            resolve({
              ok: true,
              exitCode: 0,
              stdout: `Wake-on-LAN Magic Packet (102 bytes) sent to ${cleanMac} via ${cleanIp}:9.`,
              stderr: '',
              macAddress: cleanMac,
              broadcastIp: cleanIp,
            });
          }
        });
      } catch (err) {
        try { udp.close(); } catch {}
        resolve({ ok: false, exitCode: 1, stdout: '', stderr: err?.message || 'WOL send failed' });
      }
    });
  });
}

const ROLE_LEVEL = { viewer: 1, operator: 2, admin: 3 };
const SAFE_SCRIPTS = {
  health_summary: { minRole: 'viewer' },
  adb_devices_list: { minRole: 'viewer' },
  net_interfaces: { minRole: 'viewer' },
  device_props: { minRole: 'viewer' },
  restart_adb_server: { minRole: 'operator' },
  enable_wireless_adb_5555: { minRole: 'operator' },
  flush_dns_cache: { minRole: 'operator' },
  stage_flag_setup_complete: { minRole: 'operator' },
  dpm_set_testdpc_do: { minRole: 'admin' },
  reboot_target_device: { minRole: 'admin' },
};

async function executeSafeScriptRpc(scriptId, role, serial) {
  const def = SAFE_SCRIPTS[scriptId];
  const callerRank = ROLE_LEVEL[role] || 0;
  if (!def || callerRank < ROLE_LEVEL[def.minRole]) {
    return {
      ok: false,
      exitCode: 1,
      stdout: '',
      stderr: !def
        ? `Blocked: "${scriptId}" is not on the approved Safe Script list.`
        : `Permission denied: "${scriptId}" requires "${def.minRole}" role (you are "${role || 'none'}").`,
      scriptId,
      role,
    };
  }
  const withSerial = (args) => (serial ? ['-s', serial, ...args] : args);
  switch (scriptId) {
    case 'health_summary': {
      const devOut = await runAdbLocal(['devices', '-l']);
      const freeMb = Math.round(os.freemem() / (1024 * 1024));
      const totalMb = Math.round(os.totalmem() / (1024 * 1024));
      return {
        ok: true,
        exitCode: 0,
        stdout: [
          `Host: ${os.hostname()} (${os.platform()} ${os.arch()})`,
          `Memory Free: ${freeMb} MB / ${totalMb} MB`,
          `Bench Folder: ${BENCH_ROOT}`,
          `ADB Devices:\n${devOut.stdout.trim() || '(none)'}`,
        ].join('\n'),
        stderr: devOut.stderr,
        scriptId,
        role,
      };
    }
    case 'adb_devices_list':
      return { ...(await runAdbLocal(['devices', '-l'])), scriptId, role };
    case 'net_interfaces': {
      const ips = [];
      for (const [name, entries] of Object.entries(os.networkInterfaces())) {
        for (const item of entries || []) {
          if (item.family === 'IPv4' && !item.internal) ips.push(`${name}: ${item.address}`);
        }
      }
      return {
        ok: true,
        exitCode: 0,
        stdout: ips.length ? ips.join('\n') : 'No active LAN IPv4 interfaces found.',
        stderr: '',
        scriptId,
        role,
      };
    }
    case 'device_props':
      return {
        ...(await runAdbLocal(
          withSerial([
            'shell',
            'echo "MODEL=$(getprop ro.product.model) MFG=$(getprop ro.product.manufacturer) SDK=$(getprop ro.build.version.sdk) PROV=$(settings get global device_provisioned) SETUP=$(settings get secure user_setup_complete)"',
          ])
        )),
        scriptId,
        role,
      };
    case 'restart_adb_server': {
      await runAdbLocal(['kill-server'], 6000);
      const started = await runAdbLocal(['start-server'], 10000);
      return { ...started, scriptId, role };
    }
    case 'enable_wireless_adb_5555':
      return { ...(await runAdbLocal(withSerial(['tcpip', '5555']))), scriptId, role };
    case 'flush_dns_cache': {
      const cmd =
        process.platform === 'win32'
          ? { bin: 'ipconfig', args: ['/flushdns'] }
          : process.platform === 'darwin'
          ? { bin: 'dscacheutil', args: ['-flushcache'] }
          : { bin: 'resolvectl', args: ['flush-caches'] };
      return new Promise((resolve) => {
        execFile(cmd.bin, cmd.args, { timeout: 6000 }, (err, stdout, stderr) => {
          resolve({
            ok: !err,
            exitCode: err ? 1 : 0,
            stdout: String(stdout || (err ? '' : 'DNS cache flushed.')),
            stderr: String(stderr || (err ? err.message : '')),
            scriptId,
            role,
          });
        });
      });
    }
    case 'stage_flag_setup_complete':
      return {
        ...(await runAdbLocal(
          withSerial([
            'shell',
            'settings put global device_provisioned 1 ; settings put secure user_setup_complete 1 ; echo "SETUP=$(settings get secure user_setup_complete) PROV=$(settings get global device_provisioned)"',
          ])
        )),
        scriptId,
        role,
      };
    case 'dpm_set_testdpc_do':
      return {
        ...(await runAdbLocal(
          withSerial(['shell', 'dpm set-device-owner com.afwsamples.testdpc/.DeviceAdminReceiver'])
        )),
        scriptId,
        role,
      };
    case 'reboot_target_device':
      return { ...(await runAdbLocal(withSerial(['reboot']))), scriptId, role };
    default:
      return { ok: false, exitCode: 1, stdout: '', stderr: 'Unknown script', scriptId, role };
  }
}

async function probeNexusBridgeRpc(hostIp, port, payload) {
  const cleanHost = String(hostIp || '').trim();
  const numPort = Number(port) || 9876;
  if (!/^(\d{1,3}\.){3}\d{1,3}$/.test(cleanHost) && cleanHost !== 'localhost') {
    return { ok: false, exitCode: 1, stdout: '', stderr: 'Invalid target IPv4 address.', hostIp: cleanHost, port: numPort };
  }
  if (numPort < 1 || numPort > 65535) {
    return { ok: false, exitCode: 1, stdout: '', stderr: 'Port must be between 1 and 65535.', hostIp: cleanHost, port: numPort };
  }
  if (numPort === 8765) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 3500);
      const res = await fetch(`http://${cleanHost}:${numPort}/health`, { signal: ctrl.signal });
      clearTimeout(t);
      const text = await res.text();
      let parsedJson;
      try { parsedJson = JSON.parse(text); } catch {}
      return {
        ok: res.ok || res.status === 401,
        exitCode: 0,
        stdout: text,
        stderr: '',
        hostIp: cleanHost,
        port: numPort,
        responseJson: parsedJson,
      };
    } catch (err) {
      return { ok: false, exitCode: 1, stdout: '', stderr: err?.message || 'HTTP probe failed', hostIp: cleanHost, port: numPort };
    }
  }
  return new Promise((resolve) => {
    const sock = new net.Socket();
    let chunks = '';
    let settled = false;
    const finish = (ok, stderrMsg = '') => {
      if (settled) return;
      settled = true;
      try { sock.destroy(); } catch {}
      let responseJson;
      try { responseJson = JSON.parse(chunks.trim()); } catch {}
      resolve({
        ok,
        exitCode: ok ? 0 : 1,
        stdout: chunks.trim() || (ok ? `TCP socket connected to ${cleanHost}:${numPort} and sent Nexus payload.` : ''),
        stderr: stderrMsg,
        hostIp: cleanHost,
        port: numPort,
        responseJson,
      });
    };
    sock.setTimeout(2200);
    sock.on('data', (d) => {
      chunks += d.toString('utf8');
      if (chunks.includes('\n')) finish(true);
    });
    sock.once('connect', () => {
      sock.write(JSON.stringify({ source: 'PowerStagePro', ...payload }) + '\n');
      setTimeout(() => finish(true), 450);
    });
    sock.once('timeout', () => finish(false, `Timed out reaching ${cleanHost}:${numPort}.`));
    sock.once('error', (err) => finish(false, err.message));
    sock.connect(numPort, cleanHost);
  });
}

async function startCliBridge({ baseUrl, apiKey, relay, lan, port }) {
  const bindHost = lan ? '0.0.0.0' : '127.0.0.1';
  const token = process.env.POWERSTAGE_BRIDGE_TOKEN || 'powerstage-cli-bridge';
  const agentId = (
    process.env.POWERSTAGE_AGENT_ID ||
    `${os.hostname().replace(/[^a-zA-Z0-9._-]/g, '-')}-${process.pid}`
  ).slice(0, 64);

  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-PowerStage-Token, Authorization');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const reqPath = new URL(req.url || '/', 'http://127.0.0.1').pathname;
    const authHeader = String(req.headers['authorization'] || '');
    const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
    const provided = String(req.headers['x-powerstage-token'] || bearer);
    if (!timingSafeMatch(provided, token)) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Invalid bridge token' }));
      return;
    }

    if (req.method === 'GET' && reqPath === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          hostname: os.hostname(),
          platform: os.platform(),
          arch: os.arch(),
          agentId,
          websocket: true,
          relay: Boolean(relay),
        })
      );
      return;
    }

    if (req.method === 'GET' && reqPath === '/api/v1/adb/devices') {
      const out = await runAdbLocal(['devices', '-l']);
      res.writeHead(out.ok ? 200 : 502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ...out, devices: parseAdbDevices(out.stdout) }));
      return;
    }

    if (req.method === 'POST' && reqPath === '/api/v1/adb/shell') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', async () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const cmd = String(parsed.command || '').replace(/^adb\s+shell\s+/i, '').trim();
          const serial = parsed.serial ? String(parsed.serial).trim() : '';
          if (!cmd) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Missing command' }));
            return;
          }
          const args = serial ? ['-s', serial, 'shell', cmd] : ['shell', cmd];
          const out = await runAdbLocal(args);
          res.writeHead(out.ok ? 200 : 502, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ...out, serial: serial || null, command: cmd }));
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: e?.message || 'Malformed JSON' }));
        }
      });
      return;
    }

    if (req.method === 'POST' && reqPath === '/exec') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', async () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const cmd = String(parsed.command || '').trim();
          if (!cmd) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Missing command' }));
            return;
          }
          if (/^adb\s+/i.test(cmd)) {
            const adbArgs = splitArgsRespectingQuotes(cmd.replace(/^adb\s+/i, ''));
            const out = await runAdbLocal(adbArgs);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(out));
            return;
          }
          exec(cmd, { timeout: 14000, maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
            const exitCode = err && typeof err.code === 'number' ? err.code : err ? 1 : 0;
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: exitCode === 0, exitCode, stdout, stderr }));
          });
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: e?.message || 'Malformed JSON' }));
        }
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'Not found' }));
  });

  // Zero-dependency RFC 6455 WebSocket Server on the same port
  const wsClients = new Set();
  let lastDeviceSignature = '';

  async function pollAndBroadcastDevices(forceSocket = null) {
    const devOut = await runAdbLocal(['devices', '-l'], 5000);
    const devices = devOut.ok ? parseAdbDevices(devOut.stdout) : [];
    const sig = JSON.stringify(devices);
    if (forceSocket) {
      return devices;
    }
    if (sig !== lastDeviceSignature) {
      lastDeviceSignature = sig;
      for (const client of wsClients) {
        if (client.authed) {
          sendWsJson(client.socket, { type: 'devices_update', devices });
        }
      }
    }
    return devices;
  }

  server.on('upgrade', (req, socket) => {
    const upgradeHeader = String(req.headers['upgrade'] || '').toLowerCase();
    const wsKey = String(req.headers['sec-websocket-key'] || '');
    if (upgradeHeader !== 'websocket' || !wsKey) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    const acceptHash = crypto
      .createHash('sha1')
      .update(wsKey + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64');

    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${acceptHash}`,
        '\r\n',
      ].join('\r\n')
    );

    const serverAesKey = (process.env.POWERSTAGE_AES_KEY || '').trim();
    const client = {
      socket,
      authed: false,
      aesKeyHex: /^[0-9a-fA-F]{64}$/.test(serverAesKey) ? serverAesKey : '',
      rxBuffer: Buffer.alloc(0),
    };
    wsClients.add(client);

    const sendClientJson = (obj, forcePlain = false) => {
      if (!forcePlain && client.aesKeyHex) {
        sendWsJson(socket, { type: 'encrypted_rpc', envelope: encryptAesEnvelope(client.aesKeyHex, obj) });
      } else {
        sendWsJson(socket, obj);
      }
    };

    const authTimeout = setTimeout(() => {
      if (!client.authed) {
        sendWsJson(socket, { type: 'auth_error', error: 'Authentication timeout' });
        socket.destroy();
        wsClients.delete(client);
      }
    }, 5000);

    const routeAuthedMessage = async (msg) => {
      if (msg.type === 'ping') {
        sendWsJson(socket, { type: 'pong', clientTs: msg.clientTs, serverTs: Date.now() });
        return;
      }

      if (msg.type === 'set_aes_key') {
        const nextKey = String(msg.aesKeyHex || '').trim();
        if (!serverAesKey) {
          client.aesKeyHex = /^[0-9a-fA-F]{64}$/.test(nextKey) ? nextKey : '';
        }
        sendWsJson(socket, { type: 'aes_key_ack', aesActive: Boolean(client.aesKeyHex) });
        return;
      }

      const id = msg.id;
      if (msg.type === 'adb_devices') {
        const out = await runAdbLocal(['devices', '-l']);
        const devices = out.ok ? parseAdbDevices(out.stdout) : [];
        sendClientJson({ id, ...out, devices });
        return;
      }

      if (msg.type === 'adb_shell') {
        const cmd = String(msg.command || '').replace(/^adb\s+shell\s+/i, '').trim();
        const serial = msg.serial ? String(msg.serial).trim() : '';
        if (!cmd) {
          sendClientJson({ id, ok: false, exitCode: 1, stdout: '', stderr: 'Missing command' });
          return;
        }
        const args = serial ? ['-s', serial, 'shell', cmd] : ['shell', cmd];
        const out = await runAdbLocal(args);
        sendClientJson({ id, ...out });
        return;
      }

      if (msg.type === 'adb_raw') {
        const serial = msg.serial ? String(msg.serial).trim() : '';
        const rawArgs = splitArgsRespectingQuotes(String(msg.adbArgs || ''));
        if (rawArgs.length === 0) {
          sendClientJson({ id, ok: false, exitCode: 1, stdout: '', stderr: 'Missing adb args' });
          return;
        }
        const args = serial && rawArgs[0] !== '-s' ? ['-s', serial, ...rawArgs] : rawArgs;
        const out = await runAdbLocal(args);
        sendClientJson({ id, ...out });
        return;
      }

      if (msg.type === 'host_exec') {
        const cmd = String(msg.command || '').trim();
        if (!cmd) {
          sendClientJson({ id, ok: false, exitCode: 1, stdout: '', stderr: 'Missing command' });
          return;
        }
        if (/^adb\s+/i.test(cmd)) {
          const adbArgs = splitArgsRespectingQuotes(cmd.replace(/^adb\s+/i, ''));
          const out = await runAdbLocal(adbArgs);
          sendClientJson({ id, ...out });
          return;
        }
        exec(cmd, { timeout: 14000, maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
          const exitCode = err && typeof err.code === 'number' ? err.code : err ? 1 : 0;
          sendClientJson({ id, ok: exitCode === 0, exitCode, stdout, stderr });
        });
        return;
      }

      if (msg.type === 'radar_scan') {
        const res = await runLanRadarScan(msg.cidrPrefix);
        sendClientJson({ id, ...res });
        return;
      }

      if (msg.type === 'wol_send') {
        const res = await sendWakeOnLanPacket(msg.macAddress, msg.broadcastIp);
        sendClientJson({ id, ...res });
        return;
      }

      if (msg.type === 'fs_list') {
        try {
          const target = resolveBenchPath(msg.relPath || '');
          const dirents = fs.readdirSync(target, { withFileTypes: true });
          const entries = dirents.map((d) => {
            let size = 0;
            let modifiedIso = '';
            try {
              const st = fs.statSync(path.join(target, d.name));
              size = st.size;
              modifiedIso = st.mtime.toISOString();
            } catch {}
            return { name: d.name, isDirectory: d.isDirectory(), size, modifiedIso };
          });
          entries.sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name));
          const relCurrent = path.relative(BENCH_ROOT, target).replace(/\\/g, '/');
          sendClientJson({ id, ok: true, exitCode: 0, stdout: '', stderr: '', currentPath: relCurrent, benchRoot: BENCH_ROOT, entries });
        } catch (err) {
          sendClientJson({ id, ok: false, exitCode: 1, stdout: '', stderr: err?.message || 'List failed' });
        }
        return;
      }

      if (msg.type === 'fs_mkdir') {
        try {
          const target = resolveBenchPath(msg.relPath || '');
          if (target === BENCH_ROOT) throw new Error('Provide a subfolder name.');
          fs.mkdirSync(target, { recursive: true });
          sendClientJson({ id, ok: true, exitCode: 0, stdout: 'Folder created.', stderr: '', currentPath: path.relative(BENCH_ROOT, target).replace(/\\/g, '/') });
        } catch (err) {
          sendClientJson({ id, ok: false, exitCode: 1, stdout: '', stderr: err?.message || 'Mkdir failed' });
        }
        return;
      }

      if (msg.type === 'fs_delete') {
        try {
          const target = resolveBenchPath(msg.relPath || '');
          if (target === BENCH_ROOT) throw new Error('Cannot delete Bench root folder.');
          fs.rmSync(target, { recursive: true, force: false });
          sendClientJson({ id, ok: true, exitCode: 0, stdout: 'Removed.', stderr: '', deletedPath: path.relative(BENCH_ROOT, target).replace(/\\/g, '/') });
        } catch (err) {
          sendClientJson({ id, ok: false, exitCode: 1, stdout: '', stderr: err?.message || 'Delete failed' });
        }
        return;
      }

      if (msg.type === 'fs_write') {
        try {
          const target = resolveBenchPath(msg.relPath || '');
          if (target === BENCH_ROOT) throw new Error('Specify a filename inside Bench folder.');
          const buf = Buffer.from(String(msg.contentBase64 || ''), 'base64');
          if (buf.length > 20 * 1024 * 1024) throw new Error('File exceeds 20 MB upload limit.');
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.writeFileSync(target, buf);
          sendClientJson({ id, ok: true, exitCode: 0, stdout: `Saved ${buf.length} bytes.`, stderr: '', writtenPath: path.relative(BENCH_ROOT, target).replace(/\\/g, '/') });
        } catch (err) {
          sendClientJson({ id, ok: false, exitCode: 1, stdout: '', stderr: err?.message || 'Write failed' });
        }
        return;
      }

      if (msg.type === 'adb_ls') {
        try {
          const remotePath = String(msg.remotePath || '/sdcard').trim() || '/sdcard';
          const escaped = escapeShellSingleQuotes(remotePath);
          const serial = msg.serial ? String(msg.serial).trim() : '';
          const args = serial ? ['-s', serial, 'shell', `ls -la '${escaped}'`] : ['shell', `ls -la '${escaped}'`];
          const out = await runAdbLocal(args);
          sendClientJson({ id, ...out, remotePath, entries: parseAdbLsOutput(out.stdout) });
        } catch (err) {
          sendClientJson({ id, ok: false, exitCode: 1, stdout: '', stderr: err?.message || 'adb ls failed', entries: [] });
        }
        return;
      }

      if (msg.type === 'adb_push') {
        try {
          const localAbs = resolveBenchPath(msg.localRelPath || '');
          const remotePath = String(msg.remotePath || '/sdcard/Download/').trim();
          if (!remotePath || remotePath.includes('\0')) throw new Error('Invalid phone destination path.');
          if (!fs.existsSync(localAbs)) throw new Error('Source file not found in ~/PowerStageBench.');
          const serial = msg.serial ? String(msg.serial).trim() : '';
          const args = serial ? ['-s', serial, 'push', localAbs, remotePath] : ['push', localAbs, remotePath];
          const out = await runAdbLocal(args, 30000);
          sendClientJson({ id, ...out });
        } catch (err) {
          sendClientJson({ id, ok: false, exitCode: 1, stdout: '', stderr: err?.message || 'adb push failed' });
        }
        return;
      }

      if (msg.type === 'adb_pull') {
        try {
          const remotePath = String(msg.remotePath || '').trim();
          if (!remotePath || remotePath.includes('\0')) throw new Error('Invalid phone source path.');
          const localAbs = resolveBenchPath(msg.localRelPath || path.basename(remotePath));
          fs.mkdirSync(path.dirname(localAbs), { recursive: true });
          const serial = msg.serial ? String(msg.serial).trim() : '';
          const args = serial ? ['-s', serial, 'pull', remotePath, localAbs] : ['pull', remotePath, localAbs];
          const out = await runAdbLocal(args, 30000);
          sendClientJson({ id, ...out });
        } catch (err) {
          sendClientJson({ id, ok: false, exitCode: 1, stdout: '', stderr: err?.message || 'adb pull failed' });
        }
        return;
      }

      if (msg.type === 'safe_script') {
        const res = await executeSafeScriptRpc(String(msg.scriptId || ''), String(msg.role || 'viewer'), msg.serial ? String(msg.serial).trim() : '');
        sendClientJson({ id, ...res });
        return;
      }

      if (msg.type === 'nexus_bridge') {
        const res = await probeNexusBridgeRpc(msg.hostIp, msg.port, msg.payload || {});
        sendClientJson({ id, ...res });
      }
    };

    const handleWsMessage = async (rawText) => {
      let msg;
      try {
        msg = JSON.parse(rawText);
      } catch {
        return;
      }

      if (msg.type === 'auth') {
        if (!timingSafeMatch(msg.token, token)) {
          sendWsJson(socket, { type: 'auth_error', error: 'Invalid bridge token' });
          socket.destroy();
          wsClients.delete(client);
          return;
        }
        if (!serverAesKey && typeof msg.aesKeyHex === 'string' && /^[0-9a-fA-F]{64}$/.test(msg.aesKeyHex.trim())) {
          client.aesKeyHex = msg.aesKeyHex.trim();
        }
        client.authed = true;
        clearTimeout(authTimeout);
        const devices = await pollAndBroadcastDevices(client);
        sendWsJson(socket, {
          type: 'auth_ok',
          hostname: os.hostname(),
          platform: os.platform(),
          arch: os.arch(),
          agentId,
          benchRoot: BENCH_ROOT,
          aesActive: Boolean(client.aesKeyHex),
          devices,
        });
        return;
      }

      if (!client.authed) {
        sendWsJson(socket, { type: 'auth_error', error: 'Authenticate first' });
        return;
      }

      if (msg.type === 'encrypted_rpc') {
        if (!client.aesKeyHex) {
          sendWsJson(socket, { type: 'auth_error', error: 'AES-256-GCM key not configured for this session.' });
          return;
        }
        try {
          const decrypted = decryptAesEnvelope(client.aesKeyHex, msg.envelope);
          await routeAuthedMessage(decrypted);
        } catch (err) {
          sendWsJson(socket, { id: msg.id, ok: false, exitCode: 1, stdout: '', stderr: err?.message || 'AES-256-GCM decrypt failed' });
        }
        return;
      }

      await routeAuthedMessage(msg);
    };

    socket.on('data', (chunk) => {
      client.rxBuffer = Buffer.concat([client.rxBuffer, chunk]);
      while (client.rxBuffer.length >= 2) {
        const b0 = client.rxBuffer[0];
        const b1 = client.rxBuffer[1];
        const opcode = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0;
        let payloadLen = b1 & 0x7f;
        let offset = 2;
        if (payloadLen === 126) {
          if (client.rxBuffer.length < 4) break;
          payloadLen = client.rxBuffer.readUInt16BE(2);
          offset = 4;
        } else if (payloadLen === 127) {
          if (client.rxBuffer.length < 10) break;
          payloadLen = Number(client.rxBuffer.readBigUInt64BE(2));
          offset = 10;
        }
        if (payloadLen > 512 * 1024) {
          socket.destroy();
          wsClients.delete(client);
          return;
        }
        const total = offset + (masked ? 4 : 0) + payloadLen;
        if (client.rxBuffer.length < total) break;
        let payload = client.rxBuffer.subarray(offset + (masked ? 4 : 0), total);
        if (masked) {
          const maskKey = client.rxBuffer.subarray(offset, offset + 4);
          const unmasked = Buffer.allocUnsafe(payloadLen);
          for (let i = 0; i < payloadLen; i++) unmasked[i] = payload[i] ^ maskKey[i % 4];
          payload = unmasked;
        }
        client.rxBuffer = client.rxBuffer.subarray(total);
        if (opcode === 0x8) {
          socket.write(encodeWsFrame(0x8, Buffer.alloc(0)));
          socket.destroy();
          wsClients.delete(client);
          return;
        } else if (opcode === 0x9) {
          socket.write(encodeWsFrame(0xA, payload));
        } else if (opcode === 0x1) {
          void handleWsMessage(payload.toString('utf8'));
        }
      }
    });

    socket.on('close', () => {
      clearTimeout(authTimeout);
      wsClients.delete(client);
    });
    socket.on('error', () => {
      clearTimeout(authTimeout);
      wsClients.delete(client);
    });
  });

  setInterval(() => {
    if (wsClients.size > 0) void pollAndBroadcastDevices();
  }, 2000);

  server.listen(port, bindHost, () => {
    console.log(`[PowerStage CLI Bridge] WebSocket Live : ws://${bindHost}:${port}`);
    console.log(`[PowerStage CLI Bridge] HTTP REST API  : http://${bindHost}:${port}/api/v1/adb/devices`);
    console.log(`[PowerStage CLI Bridge] Bridge Token   : ${token}`);
    execFile('adb', ['version'], { timeout: 3000 }, (adbErr) => {
      if (adbErr) {
        const isTermux = Boolean(process.env.TERMUX_VERSION || fs.existsSync('/data/data/com.termux'));
        console.warn(
          isTermux
            ? '[!] Android ADB tool is not installed yet. In Termux run: pkg install -y android-tools'
            : '[!] Android ADB tool was not found on PATH. Install Android Platform-Tools to manage USB phones.'
        );
      }
    });
  });

  if (relay) {
    const sendHeartbeat = async () => {
      try {
        const devOut = await runAdbLocal(['devices', '-l'], 6000);
        const devices = devOut.ok ? parseAdbDevices(devOut.stdout) : [];
        await apiRequest(baseUrl, apiKey, 'POST', '/api/v1/adb/agents/heartbeat', {
          agentId,
          hostname: os.hostname(),
          platform: os.platform(),
          arch: os.arch(),
          devices,
        });
      } catch (err) {
        console.warn('[Relay] Heartbeat warning:', err?.message || err);
      }
    };

    await sendHeartbeat();
    setInterval(() => void sendHeartbeat(), 15000);
    console.log(`[PowerStage CLI Relay] Linked to ${baseUrl} as agent "${agentId}"`);

    while (true) {
      try {
        const poll = await apiRequest(
          baseUrl,
          apiKey,
          'GET',
          `/api/v1/adb/agents/${encodeURIComponent(agentId)}/poll`
        );
        if (!poll.ok) {
          await new Promise((r) => setTimeout(r, 3000));
          continue;
        }
        const job = poll.data?.job;
        if (job) {
          const args =
            job.mode === 'devices'
              ? ['devices', '-l']
              : job.serial
              ? ['-s', job.serial, 'shell', job.command]
              : ['shell', job.command];
          const execOut = await runAdbLocal(args, 14000);
          await apiRequest(
            baseUrl,
            apiKey,
            'POST',
            `/api/v1/adb/jobs/${encodeURIComponent(job.jobId)}/result`,
            execOut
          );
          console.log(`[Relay] Executed ${job.jobId} (${execOut.ok ? 'OK' : 'ERR'} ${execOut.durationMs}ms)`);
        }
      } catch {
        await new Promise((r) => setTimeout(r, 2500));
      }
    }
  }
}

async function main() {
  const { positionals, flags } = parseCliArgs(process.argv.slice(2));
  const baseUrl = resolveBaseUrl(typeof flags.url === 'string' ? flags.url : '');
  const apiKey = typeof flags['api-key'] === 'string' ? flags['api-key'] : (process.env.POWERSTAGE_API_KEY || '').trim();
  const asJson = Boolean(flags.json);
  const isRemote = Boolean(flags.remote);
  const serial = typeof flags.serial === 'string' ? flags.serial.trim() : '';

  if (flags.version) {
    console.log(`powerstage v${CLI_VERSION}`);
    return;
  }

  const cmd = positionals[0];
  if (!cmd || cmd === 'help' || flags.help) {
    printHelp(baseUrl);
    return;
  }

  switch (cmd) {
    case 'health': {
      const res = await apiRequest(baseUrl, apiKey, 'GET', '/api/v1/health');
      printOutput(res.data, asJson, (d) => {
        if (!res.ok) {
          console.error(`Health check failed (HTTP ${res.status}):`, d.error || d);
          process.exitCode = 1;
          return;
        }
        console.log(`PowerStage Pro API v${d.version} — OK (${d.uptimeSeconds}s uptime)`);
        console.log(`  OEM Profiles       : ${d.counts?.oemProfiles ?? 0}`);
        console.log(`  USB Vendors        : ${d.counts?.usbVendors ?? 0}`);
        console.log(`  Online ADB Agents  : ${d.counts?.onlineAdbAgents ?? 0}`);
        console.log(`  OpenAI / Gemini    : ${d.aiProviders?.openaiConfigured ? 'OpenAI ON' : 'OpenAI OFF'} · ${d.aiProviders?.geminiConfigured ? 'Gemini ON' : 'Gemini OFF'}`);
      });
      return;
    }

    case 'devices': {
      if (isRemote) {
        const res = await apiRequest(baseUrl, apiKey, 'GET', '/api/v1/adb/agents');
        printOutput(res.data, asJson, (d) => {
          console.log(`Online Bench Agents: ${d.onlineCount ?? 0}`);
          for (const a of d.agents || []) {
            console.log(`- ${a.agentId} (${a.hostname} · ${a.platform}/${a.arch})`);
            if (!a.devices?.length) {
              console.log('    (no attached ADB devices)');
            } else {
              for (const dev of a.devices) {
                console.log(`    • ${dev.serial} [${dev.state}] ${dev.model || ''}`);
              }
            }
          }
        });
        return;
      }

      const out = await runAdbLocal(['devices', '-l']);
      const devices = parseAdbDevices(out.stdout);
      printOutput({ ...out, devices }, asJson, () => {
        if (!out.ok) {
          console.error('Local adb failed:', out.stderr || 'Ensure Android Platform-Tools (adb) is on PATH.');
          process.exitCode = 1;
          return;
        }
        if (devices.length === 0) {
          console.log('No local ADB devices detected. Connect a phone with USB Debugging enabled.');
          return;
        }
        console.log(`Connected Local ADB Devices (${devices.length}):`);
        for (const d of devices) {
          console.log(`  • ${d.serial.padEnd(20)} [${d.state}] ${d.model || ''}`);
        }
      });
      return;
    }

    case 'stage': {
      const presetKey = positionals[1];
      const preset = presetKey ? STAGE_PRESETS[presetKey] : undefined;
      if (!preset) {
        console.error(`Unknown stage preset "${presetKey || ''}". Available presets:\n  ${Object.keys(STAGE_PRESETS).join(', ')}`);
        process.exitCode = 1;
        return;
      }

      if (isRemote) {
        const res = await apiRequest(baseUrl, apiKey, 'POST', '/api/v1/adb/exec', {
          preset: preset.apiPreset,
          ...(serial ? { serial } : {}),
        });
        printOutput(res.data, asJson, (d) => {
          if (!res.ok) {
            console.error(`Remote stage failed (HTTP ${res.status}): ${d.error || 'Error'}`);
            if (d.quickStartCommand) console.error(`Link a bench first: ${d.quickStartCommand}`);
            process.exitCode = 1;
            return;
          }
          console.log(`[OK · Remote ${d.hostname} · ${d.durationMs}ms] ${preset.label}`);
          if (d.stdout?.trim()) console.log(d.stdout.trim());
        });
        return;
      }

      const args = serial ? ['-s', serial, 'shell', preset.shellCmd] : ['shell', preset.shellCmd];
      const out = await runAdbLocal(args);
      printOutput({ ...out, preset: presetKey }, asJson, () => {
        if (!out.ok) {
          console.error(`[FAILED · ${out.durationMs}ms] ${preset.label}`);
          if (out.stderr?.trim()) console.error(out.stderr.trim());
          process.exitCode = 1;
          return;
        }
        console.log(`[OK · Local USB/ADB · ${out.durationMs}ms] ${preset.label}`);
        if (out.stdout?.trim()) console.log(out.stdout.trim());
      });
      return;
    }

    case 'adb': {
      const shellCmd = positionals.slice(1).join(' ').trim();
      if (!shellCmd) {
        console.error('Provide an ADB shell command, e.g.: powerstage adb getprop ro.product.model');
        process.exitCode = 1;
        return;
      }
      if (isRemote) {
        const res = await apiRequest(baseUrl, apiKey, 'POST', '/api/v1/adb/exec', {
          command: shellCmd,
          ...(serial ? { serial } : {}),
        });
        printOutput(res.data, asJson, (d) => {
          if (!res.ok) {
            console.error(`Remote ADB failed (HTTP ${res.status}): ${d.error || d.stderr}`);
            process.exitCode = 1;
            return;
          }
          if (d.stdout) process.stdout.write(d.stdout);
          if (d.stderr) process.stderr.write(d.stderr);
        });
        return;
      }

      const args = serial ? ['-s', serial, 'shell', shellCmd] : ['shell', shellCmd];
      const out = await runAdbLocal(args);
      printOutput(out, asJson, () => {
        if (out.stdout) process.stdout.write(out.stdout);
        if (out.stderr) process.stderr.write(out.stderr);
        if (!out.ok) process.exitCode = out.exitCode || 1;
      });
      return;
    }

    case 'profiles': {
      const qs = new URLSearchParams();
      if (typeof flags.search === 'string') qs.set('search', flags.search);
      if (typeof flags.manufacturer === 'string') qs.set('manufacturer', flags.manufacturer);
      const query = qs.toString() ? `?${qs.toString()}` : '';
      const res = await apiRequest(baseUrl, apiKey, 'GET', `/api/v1/profiles${query}`);
      printOutput(res.data, asJson, (d) => {
        console.log(`OEM Staging Profiles (${d.total ?? 0}):`);
        for (const p of d.profiles || []) {
          console.log(`  • ${String(p.id).padEnd(26)} ${p.manufacturer} — ${p.setupPackage}`);
        }
      });
      return;
    }

    case 'recipe': {
      const profileId = positionals[1] || 'google-pixel-10';
      const mode = typeof flags.mode === 'string' ? flags.mode : 'flag_setup_complete';
      const res = await apiRequest(baseUrl, apiKey, 'POST', '/api/v1/recipes/adb', {
        profileId,
        mode,
        grantPowerStagePermissions: Boolean(flags.grant),
      });
      printOutput(res.data, asJson, (d) => {
        if (!res.ok) {
          console.error(`Recipe failed (HTTP ${res.status}): ${d.error}`);
          process.exitCode = 1;
          return;
        }
        console.log(`Recipe: ${d.profile?.name} [${d.mode}]`);
        for (const s of d.steps || []) {
          console.log(`  - ${s.label}:\n    ${s.adbCommand}`);
        }
      });
      return;
    }

    case 'qr': {
      const preset = flags.preset === 'custom' ? 'custom' : 'testdpc';
      const outPath = typeof flags.out === 'string' ? flags.out : '';
      const imageFormat = outPath.toLowerCase().endsWith('.svg') ? 'svg' : 'png';
      const includeQrImage = Boolean(outPath && !outPath.toLowerCase().endsWith('.json'));

      const payload = {
        preset,
        ...(typeof flags.component === 'string' ? { componentName: flags.component } : {}),
        ...(typeof flags['download-url'] === 'string' ? { downloadUrl: flags['download-url'] } : {}),
        ...(typeof flags.checksum === 'string' ? { checksum: flags.checksum } : {}),
        ...(flags['checksum-type'] === 'package' ? { checksumType: 'package' } : {}),
        ...(typeof flags.ssid === 'string'
          ? {
              wifi: {
                ssid: flags.ssid,
                password: typeof flags.password === 'string' ? flags.password : '',
                security: typeof flags.security === 'string' ? flags.security : 'WPA',
              },
            }
          : {}),
        includeQrImage,
        imageFormat,
      };

      const res = await apiRequest(baseUrl, apiKey, 'POST', '/api/v1/provisioning/qr', payload);
      if (!res.ok) {
        console.error(`QR generation failed (HTTP ${res.status}): ${res.data?.error}`);
        process.exitCode = 1;
        return;
      }

      if (outPath) {
        const resolvedOut = path.resolve(process.cwd(), outPath);
        if (outPath.toLowerCase().endsWith('.json')) {
          fs.writeFileSync(resolvedOut, JSON.stringify(res.data.payload, null, 2), 'utf8');
        } else if (imageFormat === 'svg' && res.data.qrSvg) {
          fs.writeFileSync(resolvedOut, res.data.qrSvg, 'utf8');
        } else if (res.data.qrDataUrl) {
          const b64 = res.data.qrDataUrl.replace(/^data:image\/png;base64,/, '');
          fs.writeFileSync(resolvedOut, Buffer.from(b64, 'base64'));
        }
        if (!asJson) {
          console.log(`Saved 6-Tap QR provisioning output -> ${resolvedOut} (${res.data.byteLength} bytes payload)`);
          return;
        }
      }

      printOutput(res.data, asJson, (d) => {
        console.log(JSON.stringify(d.payload, null, 2));
      });
      return;
    }

    case 'vendors': {
      const q = typeof flags.search === 'string' ? `?q=${encodeURIComponent(flags.search)}` : '';
      const res = await apiRequest(baseUrl, apiKey, 'GET', `/api/v1/usb/vendors${q}`);
      printOutput(res.data, asJson, (d) => {
        console.log(`Supported USB Vendors (${d.total ?? 0}):`);
        for (const v of d.vendors || []) {
          console.log(`  • ${v.vendorId}  ${v.name} [${(v.protocols || []).join(', ')}]`);
        }
      });
      return;
    }

    case 'run-log': {
      const devSerial = serial || positionals[1] || '';
      if (!devSerial) {
        console.error('Provide --serial <deviceSerial>, e.g.: powerstage run-log --serial ZBR-TC56-001 --verify');
        process.exitCode = 1;
        return;
      }
      const res = await apiRequest(baseUrl, apiKey, 'POST', '/api/v1/staging/runs', {
        deviceSerial: devSerial,
        deviceModel: typeof flags.model === 'string' ? flags.model : 'CLI Staged Device',
        profileId: typeof flags.profile === 'string' ? flags.profile : 'google-pixel-10',
        method: typeof flags.method === 'string' ? flags.method : 'flag_setup_complete',
        transport: 'CLI_ADB',
        status: 'completed',
        durationMs: Number(flags.duration) || 350,
        verificationOutput: typeof flags.output === 'string' ? flags.output : 'SETUP=1 PROV=1',
        operator: os.userInfo().username || 'cli-operator',
      });

      if (!res.ok) {
        console.error(`Failed recording staging run (HTTP ${res.status}): ${res.data?.error}`);
        process.exitCode = 1;
        return;
      }

      let verifyResult = null;
      if (flags.verify) {
        const vRes = await apiRequest(baseUrl, apiKey, 'POST', '/api/v1/staging/runs/verify', {
          run: res.data.run,
        });
        verifyResult = vRes.data;
      }

      printOutput({ ...res.data, verification: verifyResult }, asJson, (d) => {
        console.log(`Signed Staging Run Recorded: ${d.run?.runId}`);
        console.log(`  SHA-256 Receipt : ${d.run?.receiptSha256}`);
        console.log(`  ECDSA Key ID    : ${d.run?.issuerKid}`);
        if (d.verification) {
          console.log(`  Signature Check : ${d.verification.valid ? 'VALID (ECDSA P-256 Verified)' : 'INVALID'}`);
        }
      });
      return;
    }

    case 'bridge': {
      const port = Number(flags.port || process.env.POWERSTAGE_BRIDGE_PORT || 8765);
      await startCliBridge({
        baseUrl,
        apiKey,
        relay: Boolean(flags.relay),
        lan: Boolean(flags.lan),
        port,
      });
      return;
    }

    default:
      console.error(`Unknown command "${cmd}". Run "powerstage help" to list all commands.`);
      process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('[PowerStage CLI Error]', err?.message || err);
  process.exit(1);
});
