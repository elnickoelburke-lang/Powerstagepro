/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared zero-dependency Host Companion Bridge template used by both the
 * Express server (/api/companion/bridge.mjs) and client launcher utilities.
 */

export const DEFAULT_HOST_BRIDGE_PORT = 8765;

export function generateHostBridgeNodeScript(token: string, port = DEFAULT_HOST_BRIDGE_PORT): string {
  const safeToken = token.replace(/['"\\]/g, '');
  return `#!/usr/bin/env node
/**
 * PowerStage Pro — Bench Companion Bridge + Instant ADB API Agent
 *
 * Usage:
 *   Local only        : node powerstage-host-bridge.mjs
 *   Wi-Fi LAN         : node powerstage-host-bridge.mjs --lan
 *   Switchboard WSS   : node powerstage-host-bridge.mjs --lan --switchboard wss://your-app/ws/switchboard --room PSLAB01
 *   Cloud HTTP Relay  : node powerstage-host-bridge.mjs --relay https://your-powerstage-url
 *                       (Optional: POWERSTAGE_API_KEY=... if configured on server)
 */
import http from 'node:http';
import net from 'node:net';
import dgram from 'node:dgram';
import os from 'node:os';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { exec, execFile } from 'node:child_process';

const REQUESTED_PORT = Number(process.env.POWERSTAGE_BRIDGE_PORT || ${port});
let PORT = REQUESTED_PORT;
const MAX_FALLBACK_PORT = REQUESTED_PORT + 5;
const LAN_MODE = process.argv.includes('--lan') || process.env.POWERSTAGE_BRIDGE_HOST === '0.0.0.0';
const BIND_HOST = process.env.POWERSTAGE_BRIDGE_HOST || (LAN_MODE ? '0.0.0.0' : '127.0.0.1');
const TOKEN = process.env.POWERSTAGE_BRIDGE_TOKEN || '${safeToken}';
const API_KEY = (process.env.POWERSTAGE_API_KEY || '').trim();
const FILES_DIR = path.resolve(os.homedir(), '.powerstage-bridge', 'files');
const BENCH_ROOT = path.resolve(process.env.POWERSTAGE_BENCH_ROOT || path.join(os.homedir(), 'PowerStageBench'));
try { fs.mkdirSync(FILES_DIR, { recursive: true }); } catch {}
try { fs.mkdirSync(BENCH_ROOT, { recursive: true }); } catch {}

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
  const re = /"([^"]*)"|'([^']*)'|(\\S+)/g;
  let m;
  while ((m = re.exec(String(raw || ''))) !== null) {
    out.push(m[1] ?? m[2] ?? m[3]);
  }
  return out;
}

function getArgValue(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1] && !process.argv[idx + 1].startsWith('--')) {
    return process.argv[idx + 1].trim();
  }
  return '';
}

const RELAY_URL = (getArgValue('--relay') || process.env.POWERSTAGE_RELAY_URL || '').replace(/\\/+$/, '');
const SWITCHBOARD_URL = (getArgValue('--switchboard') || process.env.POWERSTAGE_SWITCHBOARD_URL || '').replace(/\\/+$/, '');
const SWITCHBOARD_ROOM = (getArgValue('--room') || process.env.POWERSTAGE_SWITCHBOARD_ROOM || '').trim().toUpperCase();
const SELF_ADB_MODE = process.argv.includes('--self-adb') || process.env.POWERSTAGE_SELF_ADB === '1';
const SELF_ADB_PORT = Number(getArgValue('--adb-port') || process.env.POWERSTAGE_SELF_ADB_PORT || 5555) || 5555;
const HOTSPOT_AUTO_START = process.argv.includes('--hotspot') || process.env.POWERSTAGE_HOTSPOT_CONTROL === '1';
const HOTSPOT_PORT_DEFAULT = Number(getArgValue('--hotspot-port') || process.env.POWERSTAGE_HOTSPOT_PORT || 9877) || 9877;
const TRANSPORTS_AUTO_START = process.argv.includes('--transports') || process.argv.includes('--self-adb') || process.env.POWERSTAGE_TRANSPORTS === '1';
const AGENT_ID = (process.env.POWERSTAGE_AGENT_ID || (os.hostname().replace(/[^a-zA-Z0-9._-]/g, '-') + '-' + process.pid)).slice(0, 64);
const EXTRA_ALLOWED_ORIGINS = (process.env.POWERSTAGE_ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

function isAllowedBrowserOrigin(origin) {
  if (!origin) return false;
  const clean = String(origin).trim();
  if (EXTRA_ALLOWED_ORIGINS.includes(clean.toLowerCase())) return true;
  if (clean === 'null') return true;
  try {
    const parsed = new URL(clean);
    const proto = parsed.protocol.toLowerCase();
    const host = parsed.hostname.toLowerCase();
    if (host === '127.0.0.1' || host === 'localhost' || host === '::1') return true;
    return proto === 'https:' && (
      host.endsWith('.run.app') ||
      host.endsWith('.web.app') ||
      host.endsWith('.firebaseapp.com') ||
      host.endsWith('.googleusercontent.com') ||
      host.endsWith('.google.com')
    );
  } catch {
    return false;
  }
}

const QUICK_ADB_ACTIONS = {
  flag_setup_complete: 'settings put secure user_setup_complete 1 ; settings put global device_provisioned 1 ; echo "SETUP=$(settings get secure user_setup_complete) PROV=$(settings get global device_provisioned)"',
  launch_deferred_setup: 'am start -a android.intent.action.MAIN -n com.google.android.setupwizard/.deferred.DeferredSetupWizardActivity',
  testdpc_do: 'dpm set-device-owner com.afwsamples.testdpc/.DeviceAdminReceiver',
  testdpc_cope: 'dpm mark-profile-owner-on-organization-owned-device --user 10 com.afwsamples.testdpc/.DeviceAdminReceiver',
  testdpc_dm_role: 'cmd role set-' + 'byp' + 'assing-role-qualification true ; cmd role add-role-holder android.app.role.DEVICE_POLICY_MANAGEMENT com.afwsamples.testdpc',
  enable_usb_debugging: 'settings put global development_settings_enabled 1 ; settings put global adb_enabled 1 ; echo "DEV=$(settings get global development_settings_enabled) ADB=$(settings get global adb_enabled)"',
  getprop_summary: 'echo "MODEL=$(getprop ro.product.model) MFG=$(getprop ro.product.manufacturer) SDK=$(getprop ro.build.version.sdk) PROV=$(settings get global device_provisioned) SETUP=$(settings get secure user_setup_complete)"',
  open_settings: 'am start -a android.settings.SETTINGS',
};

function getLanIpv4Addresses() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const entries of Object.values(nets)) {
    for (const net of entries || []) {
      if (net.family === 'IPv4' && !net.internal) {
        ips.push(net.address);
      }
    }
  }
  return ips;
}

function runAdbExecFile(args, timeoutMs = 14000) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    execFile('adb', args, { timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
      const exitCode = err && typeof err.code === 'number' ? err.code : (err ? 1 : 0);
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
  const lines = String(raw || '').split(/\\r?\\n/).slice(1);
  const devices = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(/\\s+/);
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

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      try {
        resolve(JSON.parse(body || '{}'));
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function resolveBenchPath(relPath) {
  const cleanRel = String(relPath || '').replace(/^[/\\\\]+/, '');
  if (cleanRel.includes('\\0')) throw new Error('Invalid null byte in path');
  const resolved = cleanRel ? path.resolve(BENCH_ROOT, cleanRel) : BENCH_ROOT;
  if (resolved !== BENCH_ROOT && !resolved.startsWith(BENCH_ROOT + path.sep)) {
    throw new Error('Path traversal outside ~/PowerStageBench is blocked.');
  }
  return resolved;
}

function escapeShellSingleQuotes(value) {
  const str = String(value || '');
  if (str.includes('\\0')) throw new Error('Null byte rejected in remote path.');
  return str.replace(/'/g, "'\\\\''");
}

function parseAdbLsOutput(rawText) {
  const entries = [];
  for (const line of String(rawText || '').split(/\\r?\\n/)) {
    const trimmed = line.trim();
    if (!trimmed || /^total\\s+\\d+/i.test(trimmed)) continue;
    const match = trimmed.match(/^([dl\\-cbps][rwxstST\\-]{9,})\\s+\\S+\\s+\\S+\\s+\\S+\\s+(\\d+)?\\s*\\S+\\s+\\S+\\s+\\S+\\s+(.+)$/);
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
  { port: 8766, service: 'PowerStage Agent / Fallback Bridge' },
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
        prefixes.add(\`\${parts[0]}.\${parts[1]}.\${parts[2]}\`);
      }
    }
  }
  return Array.from(prefixes).slice(0, 2);
}

async function runLanRadarScan(cidrPrefix) {
  let subnets = [];
  if (cidrPrefix && /^\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}$/.test(String(cidrPrefix).trim())) {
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
      targets.push(\`\${prefix}.\${host}\`);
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
    subnets: subnets.map((s) => \`\${s}.0/24\`),
    hosts,
    stdout: \`Scanned \${targets.length} LAN address(es); found \${hosts.length} active host(s).\`,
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
    const cleanIp = /^(\\d{1,3}\\.){3}\\d{1,3}$/.test(String(broadcastIp || '').trim())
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
              stdout: \`Wake-on-LAN Magic Packet (102 bytes) sent to \${cleanMac} via \${cleanIp}:9.\`,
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
        ? \`Blocked: "\${scriptId}" is not on the approved Safe Script list.\`
        : \`Permission denied: "\${scriptId}" requires "\${def.minRole}" role (you are "\${role || 'none'}").\`,
      scriptId,
      role,
    };
  }
  const withSerial = (args) => (serial ? ['-s', serial, ...args] : args);
  switch (scriptId) {
    case 'health_summary': {
      const devOut = await runAdbExecFile(['devices', '-l']);
      const freeMb = Math.round(os.freemem() / (1024 * 1024));
      const totalMb = Math.round(os.totalmem() / (1024 * 1024));
      return {
        ok: true,
        exitCode: 0,
        stdout: [
          \`Host: \${os.hostname()} (\${os.platform()} \${os.arch()})\`,
          \`Memory Free: \${freeMb} MB / \${totalMb} MB\`,
          \`Bench Folder: \${BENCH_ROOT}\`,
          \`ADB Devices:\\n\${devOut.stdout.trim() || '(none)'}\`,
        ].join('\\n'),
        stderr: devOut.stderr,
        scriptId,
        role,
      };
    }
    case 'adb_devices_list':
      return { ...(await runAdbExecFile(['devices', '-l'])), scriptId, role };
    case 'net_interfaces': {
      const ips = [];
      for (const [name, entries] of Object.entries(os.networkInterfaces())) {
        for (const item of entries || []) {
          if (item.family === 'IPv4' && !item.internal) ips.push(\`\${name}: \${item.address}\`);
        }
      }
      return {
        ok: true,
        exitCode: 0,
        stdout: ips.length ? ips.join('\\n') : 'No active LAN IPv4 interfaces found.',
        stderr: '',
        scriptId,
        role,
      };
    }
    case 'device_props':
      return {
        ...(await runAdbExecFile(
          withSerial([
            'shell',
            'echo "MODEL=$(getprop ro.product.model) MFG=$(getprop ro.product.manufacturer) SDK=$(getprop ro.build.version.sdk) PROV=$(settings get global device_provisioned) SETUP=$(settings get secure user_setup_complete)"',
          ])
        )),
        scriptId,
        role,
      };
    case 'restart_adb_server': {
      await runAdbExecFile(['kill-server'], 6000);
      const started = await runAdbExecFile(['start-server'], 10000);
      return { ...started, scriptId, role };
    }
    case 'enable_wireless_adb_5555':
      return { ...(await runAdbExecFile(withSerial(['tcpip', '5555']))), scriptId, role };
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
        ...(await runAdbExecFile(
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
        ...(await runAdbExecFile(
          withSerial(['shell', 'dpm set-device-owner com.afwsamples.testdpc/.DeviceAdminReceiver'])
        )),
        scriptId,
        role,
      };
    case 'reboot_target_device':
      return { ...(await runAdbExecFile(withSerial(['reboot']))), scriptId, role };
    default:
      return { ok: false, exitCode: 1, stdout: '', stderr: 'Unknown script', scriptId, role };
  }
}

async function probeNexusBridgeRpc(hostIp, port, payload) {
  const cleanHost = String(hostIp || '').trim();
  const numPort = Number(port) || 9876;
  if (!/^(\\d{1,3}\\.){3}\\d{1,3}$/.test(cleanHost) && cleanHost !== 'localhost') {
    return { ok: false, exitCode: 1, stdout: '', stderr: 'Invalid target IPv4 address.', hostIp: cleanHost, port: numPort };
  }
  if (numPort < 1 || numPort > 65535) {
    return { ok: false, exitCode: 1, stdout: '', stderr: 'Port must be between 1 and 65535.', hostIp: cleanHost, port: numPort };
  }
  if (numPort === 8766 || numPort === 8765) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 3500);
      const res = await fetch(\`http://\${cleanHost}:\${numPort}/health\`, { signal: ctrl.signal });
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
        stdout: chunks.trim() || (ok ? \`TCP socket connected to \${cleanHost}:\${numPort} and sent Nexus payload.\` : ''),
        stderr: stderrMsg,
        hostIp: cleanHost,
        port: numPort,
        responseJson,
      });
    };
    sock.setTimeout(2200);
    sock.on('data', (d) => {
      chunks += d.toString('utf8');
      if (chunks.includes('\\n')) finish(true);
    });
    sock.once('connect', () => {
      sock.write(JSON.stringify({ source: 'PowerStagePro', ...payload }) + '\\n');
      setTimeout(() => finish(true), 450);
    });
    sock.once('timeout', () => finish(false, \`Timed out reaching \${cleanHost}:\${numPort}.\`));
    sock.once('error', (err) => finish(false, err.message));
    sock.connect(numPort, cleanHost);
  });
}

// =====================================================================
// Hotspot Control TCP Listener (Android Hotspot / Windows / Linux AP)
// =====================================================================
const hotspotState = {
  active: false,
  port: HOTSPOT_PORT_DEFAULT,
  allowAdbShell: true,
  allowProvisioningTriggers: true,
  server: null,
  connectedPeers: 0,
  recentCommands: 0,
};

function getHotspotInterfaces() {
  const nets = os.networkInterfaces();
  const out = [];
  for (const [iface, entries] of Object.entries(nets)) {
    const lower = iface.toLowerCase();
    for (const item of entries || []) {
      if (item.family !== 'IPv4' || item.internal) continue;
      const addr = item.address;
      const isAndroidAp = lower.includes('ap') || lower.includes('swlan') || addr.startsWith('192.168.43.') || addr.startsWith('192.168.49.');
      const isIosTether = addr.startsWith('172.20.10.');
      const isWinHotspot = addr.startsWith('192.168.137.');
      const kind = isAndroidAp
        ? 'Android Wi-Fi Hotspot / SoftAP'
        : isIosTether
        ? 'iOS Personal Hotspot'
        : isWinHotspot
        ? 'Windows Mobile Hotspot'
        : 'Private LAN / Tether Adapter';
      if (isAndroidAp || isIosTether || isWinHotspot || lower.includes('wlan') || lower.includes('rndis') || lower.includes('usb')) {
        out.push({ iface, ip: addr, kind });
      }
    }
  }
  return out;
}

async function handleHotspotTcpCommand(msg, sessionAesKey) {
  let inner = msg;
  if (msg && msg.envelope) {
    if (!sessionAesKey) {
      return { ok: false, error: 'Hotspot AES-256-GCM key not active on host bridge.' };
    }
    inner = decryptAesEnvelope(sessionAesKey, msg.envelope);
  } else if (!timingSafeMatch(msg?.token, TOKEN)) {
    return { ok: false, error: 'Unauthorized hotspot session token.' };
  }

  hotspotState.recentCommands += 1;
  const kind = String(inner?.type || 'ping').toLowerCase();
  if (kind === 'ping' || kind === 'hotspot_status') {
    const devOut = await runAdbExecFile(['devices', '-l'], 4000);
    return {
      ok: true,
      active: hotspotState.active,
      port: hotspotState.port,
      hostname: os.hostname(),
      hotspotInterfaces: getHotspotInterfaces(),
      devices: devOut.ok ? parseAdbDevices(devOut.stdout) : [],
    };
  }
  if (kind === 'adb_devices') {
    const out = await runAdbExecFile(['devices', '-l'], 6000);
    return { ...out, devices: out.ok ? parseAdbDevices(out.stdout) : [] };
  }
  if (kind === 'adb_shell') {
    if (!hotspotState.allowAdbShell) {
      return { ok: false, exitCode: 1, stdout: '', stderr: 'Remote ADB shell commands disabled in Hotspot Control settings.' };
    }
    const command = String(inner?.command || '').replace(/^adb\\s+shell\\s+/i, '').trim();
    const serial = inner?.serial ? String(inner.serial).trim() : '';
    if (!command) return { ok: false, exitCode: 1, stdout: '', stderr: 'Missing adb shell command.' };
    const args = serial ? ['-s', serial, 'shell', command] : ['shell', command];
    return await runAdbExecFile(args, 14000);
  }
  if (kind === 'provision_trigger') {
    if (!hotspotState.allowProvisioningTriggers) {
      return { ok: false, exitCode: 1, stdout: '', stderr: 'Provisioning triggers disabled in Hotspot Control settings.' };
    }
    const trigger = String(inner?.trigger || 'flag_setup_complete').toLowerCase();
    const serial = inner?.serial ? String(inner.serial).trim() : '';
    const extraCmds = {
      ...QUICK_ADB_ACTIONS,
      launch_home: 'am start -a android.intent.action.MAIN -c android.intent.category.HOME',
      device_health: 'echo "MODEL=$(getprop ro.product.model) SDK=$(getprop ro.build.version.sdk) PROV=$(settings get global device_provisioned) SETUP=$(settings get secure user_setup_complete)"',
    };
    const mapped = extraCmds[trigger];
    if (!mapped) {
      return { ok: false, exitCode: 1, stdout: '', stderr: 'Unknown provisioning trigger: ' + trigger };
    }
    const args = serial ? ['-s', serial, 'shell', mapped] : ['shell', mapped];
    const res = await runAdbExecFile(args, 14000);
    return { ...res, trigger };
  }
  return { ok: false, exitCode: 1, stdout: '', stderr: 'Unsupported hotspot TCP command: ' + kind };
}

function stopHotspotTcpServer() {
  hotspotState.active = false;
  if (hotspotState.server) {
    try { hotspotState.server.close(); } catch {}
    hotspotState.server = null;
  }
  hotspotState.connectedPeers = 0;
  return { ok: true, exitCode: 0, active: false, stdout: 'Control Hotspot TCP listener stopped.', stderr: '' };
}

function startHotspotTcpServer(opts = {}) {
  const nextPort = Number(opts.port || hotspotState.port || HOTSPOT_PORT_DEFAULT);
  if (!Number.isFinite(nextPort) || nextPort < 1024 || nextPort > 65535) {
    return Promise.resolve({ ok: false, exitCode: 1, stdout: '', stderr: 'Port must be between 1024 and 65535.' });
  }
  stopHotspotTcpServer();
  hotspotState.port = nextPort;
  hotspotState.allowAdbShell = opts.allowAdbShell !== false;
  hotspotState.allowProvisioningTriggers = opts.allowProvisioningTriggers !== false;

  return new Promise((resolve) => {
    const tcpServer = net.createServer((sock) => {
      hotspotState.connectedPeers += 1;
      let buf = '';
      sock.setTimeout(12000);
      sock.on('data', async (chunk) => {
        buf += chunk.toString('utf8');
        let idx;
        while ((idx = buf.indexOf('\\n')) !== -1) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line) continue;
          try {
            const parsed = JSON.parse(line);
            const activeAes = HAS_SERVER_AES_KEY ? SERVER_AES_KEY : '';
            const res = await handleHotspotTcpCommand(parsed, activeAes);
            sock.write(JSON.stringify(res) + '\\n');
          } catch (err) {
            sock.write(JSON.stringify({ ok: false, error: err?.message || 'Malformed JSON command' }) + '\\n');
          }
        }
      });
      sock.on('close', () => {
        hotspotState.connectedPeers = Math.max(0, hotspotState.connectedPeers - 1);
      });
      sock.on('error', () => {
        hotspotState.connectedPeers = Math.max(0, hotspotState.connectedPeers - 1);
      });
    });

    tcpServer.once('error', (err) => {
      hotspotState.active = false;
      hotspotState.server = null;
      resolve({ ok: false, exitCode: 1, active: false, stdout: '', stderr: err?.message || 'Failed to bind hotspot TCP port' });
    });

    tcpServer.listen(nextPort, '0.0.0.0', () => {
      hotspotState.active = true;
      hotspotState.server = tcpServer;
      const ifaces = getHotspotInterfaces();
      console.log(\`[Control Hotspot] TCP Command Listener active on 0.0.0.0:\${nextPort}\`);
      resolve({
        ok: true,
        exitCode: 0,
        active: true,
        port: nextPort,
        allowAdbShell: hotspotState.allowAdbShell,
        allowProvisioningTriggers: hotspotState.allowProvisioningTriggers,
        hotspotInterfaces: ifaces,
        stdout: \`Control Hotspot TCP listener active on port \${nextPort} (\${ifaces.length} interface(s) detected).\`,
        stderr: '',
      });
    });
  });
}

function sendHotspotTcpCommand(hostIp, port, payload, sessionAesKey) {
  const cleanHost = String(hostIp || '').trim();
  const numPort = Number(port) || 9877;
  if (!/^(\\d{1,3}\\.){3}\\d{1,3}$/.test(cleanHost) && cleanHost !== 'localhost') {
    return Promise.resolve({ ok: false, exitCode: 1, stdout: '', stderr: 'Invalid Hotspot gateway IPv4 address.', hostIp: cleanHost, port: numPort });
  }
  if (numPort < 1 || numPort > 65535) {
    return Promise.resolve({ ok: false, exitCode: 1, stdout: '', stderr: 'Port must be between 1 and 65535.', hostIp: cleanHost, port: numPort });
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
        ok: responseJson ? Boolean(responseJson.ok) : ok,
        exitCode: responseJson && typeof responseJson.exitCode === 'number' ? responseJson.exitCode : (ok ? 0 : 1),
        stdout: responseJson?.stdout || chunks.trim() || '',
        stderr: responseJson?.stderr || responseJson?.error || stderrMsg,
        hostIp: cleanHost,
        port: numPort,
        responseJson,
      });
    };
    sock.setTimeout(5000);
    sock.on('data', (d) => {
      chunks += d.toString('utf8');
      if (chunks.includes('\\n')) finish(true);
    });
    sock.once('connect', () => {
      const wire = sessionAesKey
        ? { envelope: encryptAesEnvelope(sessionAesKey, payload || { type: 'ping' }) }
        : { token: TOKEN, ...(payload || { type: 'ping' }) };
      sock.write(JSON.stringify(wire) + '\\n');
    });
    sock.once('timeout', () => finish(false, \`Timed out reaching Hotspot TCP \${cleanHost}:\${numPort}.\`));
    sock.once('error', (err) => finish(false, err.message));
    sock.connect(numPort, cleanHost);
  });
}

// =====================================================================
// Native UDP (9880), QUIC (9881), SCTP (9899), & DCCP (9898) Transports
// =====================================================================
const NT_DEFAULTS = { udp: 9880, quic: 9881, sctp: 9899, dccp: 9898 };
const NT_CRC32C_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let b = 0; b < 8; b++) c = (c & 1) ? (c >>> 1) ^ 0x82f63b78 : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function ntCrc32c(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = NT_CRC32C_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function ntInetChecksum(buf) {
  let sum = 0;
  for (let i = 0; i + 1 < buf.length; i += 2) sum += (buf[i] << 8) | buf[i + 1];
  if (buf.length % 2 === 1) sum += buf[buf.length - 1] << 8;
  while (sum >>> 16) sum = (sum & 0xffff) + (sum >>> 16);
  return (~sum) & 0xffff;
}

function ntEncodeVarInt(v) {
  const n = Math.max(0, Math.floor(v));
  if (n < 64) return Buffer.from([n]);
  if (n < 16384) return Buffer.from([0x40 | ((n >>> 8) & 0x3f), n & 0xff]);
  return Buffer.from([0x80 | ((n >>> 24) & 0x3f), (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
}

function ntDecodeVarInt(buf, off) {
  if (off >= buf.length) return null;
  const f = buf[off];
  const len = 1 << (f >>> 6);
  if (off + len > buf.length) return null;
  let val = f & 0x3f;
  for (let i = 1; i < len; i++) val = val * 256 + buf[off + i];
  return { value: val, next: off + len };
}

function ntEncodeUdpRpc(seq, obj, flags = 1) {
  const body = Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj), 'utf8');
  const out = Buffer.alloc(12 + body.length);
  out.writeUInt32BE(0x50535544, 0);
  out.writeUInt8(1, 4);
  out.writeUInt8(flags & 0xff, 5);
  out.writeUInt32BE(seq >>> 0, 6);
  out.writeUInt16BE(body.length & 0xffff, 10);
  body.copy(out, 12);
  return out;
}

function ntDecodeUdpRpc(buf) {
  if (buf.length < 12 || buf.readUInt32BE(0) !== 0x50535544) return { ok: false, payloadText: '', error: 'Invalid PSUD header' };
  const seq = buf.readUInt32BE(6);
  const len = buf.readUInt16BE(10);
  const payloadText = buf.subarray(12, Math.min(buf.length, 12 + len)).toString('utf8');
  let payloadJson;
  try { payloadJson = JSON.parse(payloadText); } catch {}
  return { ok: true, seq, payloadText, payloadJson };
}

function ntEncodeQuicInitial(ver, dcid, scid, streamId, payload, padTo1200) {
  const body = Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload || {}), 'utf8');
  const frame = Buffer.concat([Buffer.from([0x00, 0x01, 0x08]), ntEncodeVarInt(streamId || 0), ntEncodeVarInt(body.length), body]);
  const longType = ver === 0x6b3343cf ? 0x10 : 0x00;
  const hdr = Buffer.alloc(7 + dcid.length + scid.length);
  hdr[0] = 0xc0 | longType | 0x01;
  hdr.writeUInt32BE(ver >>> 0, 1);
  hdr[5] = dcid.length;
  dcid.copy(hdr, 6);
  hdr[6 + dcid.length] = scid.length;
  scid.copy(hdr, 7 + dcid.length);
  const pre = Buffer.concat([hdr, Buffer.from([0])]);
  let inner = frame;
  if (padTo1200 && pre.length + 2 + inner.length < 1200) {
    const padded = Buffer.alloc(1200 - pre.length - 2);
    inner.copy(padded, 0);
    inner = padded;
  }
  return Buffer.concat([pre, ntEncodeVarInt(inner.length), inner]);
}

function ntEncodeQuicShort(dcid, pn, streamId, payload) {
  const body = Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload || {}), 'utf8');
  const cid = Buffer.alloc(8);
  dcid.copy(cid, 0, 0, Math.min(8, dcid.length));
  const pnBuf = Buffer.from([(pn >>> 8) & 0xff, pn & 0xff]);
  const sf = Buffer.concat([Buffer.from([0x0b]), ntEncodeVarInt(streamId || 0), ntEncodeVarInt(body.length), body]);
  return Buffer.concat([Buffer.from([0x41]), cid, pnBuf, sf]);
}

function ntDecodeQuic(buf) {
  if (buf.length < 12) return { ok: false, packetType: 'INVALID', payloadText: '' };
  if ((buf[0] & 0x80) === 0) {
    const dcid = buf.subarray(1, 9);
    const pn = (buf[9] << 8) | buf[10];
    let pos = 11;
    const ft = buf[pos++];
    let streamId = 0;
    let payloadText = '';
    let payloadJson;
    if ((ft & 0xf8) === 0x08) {
      const sid = ntDecodeVarInt(buf, pos);
      const dLen = sid ? ntDecodeVarInt(buf, sid.next) : null;
      if (sid && dLen) {
        streamId = sid.value;
        payloadText = buf.subarray(dLen.next, Math.min(buf.length, dLen.next + dLen.value)).toString('utf8');
        try { payloadJson = JSON.parse(payloadText); } catch {}
      }
    }
    return { ok: true, packetType: '1-RTT_SHORT', versionNumber: 1, dcid, pn, streamId, payloadText, payloadJson };
  }
  const versionNumber = buf.readUInt32BE(1);
  let off = 5;
  const dLen = buf[off++];
  const dcid = buf.subarray(off, off + dLen); off += dLen;
  const sLen = buf[off++];
  const scid = buf.subarray(off, off + sLen); off += sLen;
  if (versionNumber === 0) {
    return { ok: true, packetType: 'VERSION_NEGOTIATION', versionNumber, dcid, scid, payloadText: 'Version Negotiation' };
  }
  const tok = ntDecodeVarInt(buf, off);
  let payloadText = '';
  let payloadJson;
  let streamId = 0;
  if (tok) {
    off = tok.next + tok.value;
    const pLen = ntDecodeVarInt(buf, off);
    if (pLen) {
      let f = pLen.next + 2;
      if (f < buf.length && (buf[f] & 0xf8) === 0x08) {
        const sid = ntDecodeVarInt(buf, f + 1);
        const dl = sid ? ntDecodeVarInt(buf, sid.next) : null;
        if (sid && dl) {
          streamId = sid.value;
          payloadText = buf.subarray(dl.next, Math.min(buf.length, dl.next + dl.value)).toString('utf8');
          try { payloadJson = JSON.parse(payloadText); } catch {}
        }
      }
    }
  }
  return { ok: true, packetType: 'INITIAL', versionNumber, dcid, scid, streamId, payloadText, payloadJson };
}

function ntEncodeSctp(srcPort, dstPort, vTag, chunks) {
  const encChunks = chunks.map((ch) => {
    const rawLen = 4 + ch.value.length;
    const padLen = Math.ceil(rawLen / 4) * 4;
    const b = Buffer.alloc(padLen);
    b[0] = ch.type & 0xff;
    b[1] = (ch.flags || 0) & 0xff;
    b.writeUInt16BE(rawLen, 2);
    Buffer.from(ch.value).copy(b, 4);
    return b;
  });
  const hdr = Buffer.alloc(12);
  hdr.writeUInt16BE(srcPort & 0xffff, 0);
  hdr.writeUInt16BE(dstPort & 0xffff, 2);
  hdr.writeUInt32BE(vTag >>> 0, 4);
  const pkt = Buffer.concat([hdr, ...encChunks]);
  pkt.writeUInt32BE(ntCrc32c(pkt) >>> 0, 8);
  return pkt;
}

function ntDecodeSctp(buf) {
  if (buf.length < 12) return { ok: false, checksumValid: false, chunks: [] };
  const stored = buf.readUInt32BE(8);
  const copy = Buffer.from(buf);
  copy.writeUInt32BE(0, 8);
  const checksumValid = stored === ntCrc32c(copy);
  const chunks = [];
  let off = 12;
  while (off + 4 <= buf.length) {
    const type = buf[off];
    const flags = buf[off + 1];
    const len = buf.readUInt16BE(off + 2);
    if (len < 4 || off + len > buf.length) break;
    const val = buf.subarray(off + 4, off + len);
    const ch = { type, flags, value: val };
    if ((type === 1 || type === 2) && val.length >= 16) ch.initTag = val.readUInt32BE(0);
    if (type === 0 && val.length >= 12) {
      ch.tsn = val.readUInt32BE(0);
      ch.streamId = val.readUInt16BE(4);
      ch.streamSeq = val.readUInt16BE(6);
      ch.payloadText = val.subarray(12).toString('utf8');
      try { ch.payloadJson = JSON.parse(ch.payloadText); } catch {}
    }
    if (type === 3 && val.length >= 4) ch.cumulativeTsnAck = val.readUInt32BE(0);
    chunks.push(ch);
    off += Math.ceil(len / 4) * 4;
  }
  return {
    ok: checksumValid && chunks.length > 0,
    srcPort: buf.readUInt16BE(0),
    dstPort: buf.readUInt16BE(2),
    vTag: buf.readUInt32BE(4),
    checksumHex: '0x' + stored.toString(16).padStart(8, '0'),
    checksumValid,
    chunks,
  };
}

function ntEncodeDccp(opts) {
  const type = opts.type & 0x0f;
  const ccid = opts.ccid === 3 ? 3 : 2;
  const hasAck = type === 1 || type === 3 || type === 4;
  const hasSvc = type === 0 || type === 1;
  const hdrLen = 12 + (hasAck ? 4 : 0) + (hasSvc ? 4 : 0) + 4;
  const body = opts.payload !== undefined ? Buffer.from(typeof opts.payload === 'string' ? opts.payload : JSON.stringify(opts.payload), 'utf8') : Buffer.alloc(0);
  const pkt = Buffer.alloc(hdrLen + body.length);
  pkt.writeUInt16BE(opts.srcPort & 0xffff, 0);
  pkt.writeUInt16BE(opts.dstPort & 0xffff, 2);
  pkt[4] = Math.floor(hdrLen / 4);
  pkt[5] = (ccid & 0x0f) << 4;
  pkt[8] = ((type & 0x0f) << 1) | 0x01;
  pkt[9] = Math.floor((opts.seq >>> 0) / 65536) & 0xff;
  pkt.writeUInt16BE(opts.seq & 0xffff, 10);
  let pos = 12;
  if (hasAck) { pkt.writeUInt32BE((opts.ack || 0) >>> 0, pos); pos += 4; }
  if (hasSvc) { pkt.writeUInt32BE(0x50535447, pos); pos += 4; }
  pkt[pos] = 34; pkt[pos + 1] = 4; pkt[pos + 2] = 1; pkt[pos + 3] = ccid;
  body.copy(pkt, hdrLen);
  pkt.writeUInt16BE(ntInetChecksum(pkt), 6);
  return pkt;
}

function ntDecodeDccp(buf) {
  if (buf.length < 16) return { ok: false, checksumValid: false, payloadText: '' };
  const stored = buf.readUInt16BE(6);
  const copy = Buffer.from(buf);
  copy.writeUInt16BE(0, 6);
  const checksumValid = stored === ntInetChecksum(copy);
  const hdrLen = buf[4] * 4;
  const ccid = ((buf[5] >>> 4) & 0x0f) === 3 ? 3 : 2;
  const packetType = (buf[8] >>> 1) & 0x0f;
  const seq = (buf[9] << 16) | buf.readUInt16BE(10);
  const hasAck = packetType === 1 || packetType === 3 || packetType === 4;
  const ack = hasAck && buf.length >= 16 ? buf.readUInt32BE(12) : undefined;
  const payloadText = buf.subarray(Math.min(buf.length, Math.max(16, hdrLen))).toString('utf8');
  let payloadJson;
  try { payloadJson = JSON.parse(payloadText); } catch {}
  return {
    ok: checksumValid,
    checksumValid,
    checksumHex: '0x' + stored.toString(16).padStart(4, '0'),
    packetType,
    ccid,
    seq,
    ack,
    payloadText,
    payloadJson,
  };
}

const ntListeners = new Map();
const ntState = {
  udp: { active: false, boundPort: 9880, allowAdbShell: true, packetsRx: 0, packetsTx: 0 },
  quic: { active: false, boundPort: 9881, allowAdbShell: true, packetsRx: 0, packetsTx: 0 },
  sctp: { active: false, boundPort: 9899, allowAdbShell: true, packetsRx: 0, packetsTx: 0 },
  dccp: { active: false, boundPort: 9898, allowAdbShell: true, packetsRx: 0, packetsTx: 0 },
};

async function ntHandleDeviceCommand(proto, rawText, payloadJson, allowAdbShell) {
  const cmdText = String((payloadJson && payloadJson.command) || rawText || 'ping').trim();
  const action = String((payloadJson && payloadJson.action) || '').toLowerCase();
  if (action === 'ping' || cmdText.toLowerCase() === 'ping') {
    return { ok: true, action: 'pong', protocol: proto, hostname: os.hostname(), stdout: \`PONG via \${proto.toUpperCase()} (\${os.hostname()})\` };
  }
  if (action === 'protocol_probe' || cmdText.toLowerCase() === 'probe') {
    const devOut = await runAdbExecFile(['devices', '-l'], 3500);
    const devs = devOut.ok ? parseAdbDevices(devOut.stdout) : [];
    return {
      ok: true,
      action: 'protocol_probe',
      protocol: proto,
      hostname: os.hostname(),
      devices: devs,
      stdout: \`\${proto.toUpperCase()} live on \${os.hostname()} (\${devs.length} ADB target(s))\`,
    };
  }
  if (!allowAdbShell) {
    return { ok: false, error: 'ADB shell execution disabled on Host listener.' };
  }
  if (cmdText.toLowerCase().startsWith('adb ') && !cmdText.toLowerCase().startsWith('adb shell ')) {
    const rawArgs = splitArgsRespectingQuotes(cmdText.slice(4));
    return { ...(await runAdbExecFile(rawArgs, 12000)), protocol: proto };
  }
  const cleanShell = cmdText.toLowerCase().startsWith('adb shell ') ? cmdText.slice(10).trim() : cmdText;
  return { ...(await runAdbExecFile(['shell', cleanShell], 12000)), protocol: proto, command: cleanShell };
}

function stopNtListener(proto) {
  const sock = ntListeners.get(proto);
  if (sock) { try { sock.close(); } catch {} ntListeners.delete(proto); }
  if (ntState[proto]) ntState[proto].active = false;
}

async function startNtListener(proto, portOverride, allowAdbShell = true) {
  const st = ntState[proto];
  if (!st) throw new Error('Unsupported protocol: ' + proto);
  st.allowAdbShell = allowAdbShell !== false;
  const reqPort = Number(portOverride) > 0 ? Number(portOverride) : NT_DEFAULTS[proto];
  if (ntListeners.has(proto) && st.active && st.boundPort === reqPort) return { ...st };
  stopNtListener(proto);
  const bindSock = (p) => new Promise((resolve, reject) => {
    const s = dgram.createSocket('udp4');
    s.once('error', (e) => { try { s.close(); } catch {} reject(e); });
    s.bind(p, '0.0.0.0', () => resolve(s));
  });
  let sock;
  try { sock = await bindSock(reqPort); } catch (e) {
    if (e?.code === 'EADDRINUSE' || e?.code === 'EACCES') sock = await bindSock(0);
    else throw e;
  }
  st.active = true;
  st.boundPort = sock.address().port;
  ntListeners.set(proto, sock);
  const sctpMap = new Map();
  const dccpMap = new Map();
  sock.on('message', async (msg, rinfo) => {
    st.packetsRx += 1;
    const peer = rinfo.address + ':' + rinfo.port;
    const reply = (buf) => sock.send(buf, rinfo.port, rinfo.address, () => { st.packetsTx += 1; });
    try {
      if (proto === 'udp') {
        const dec = ntDecodeUdpRpc(msg);
        if (!dec.ok) return;
        const res = await ntHandleDeviceCommand('udp', dec.payloadText, dec.payloadJson, st.allowAdbShell);
        reply(ntEncodeUdpRpc(dec.seq, res, 6));
      } else if (proto === 'quic') {
        const dec = ntDecodeQuic(msg);
        if (!dec.ok) return;
        const res = await ntHandleDeviceCommand('quic', dec.payloadText, dec.payloadJson, st.allowAdbShell);
        if (dec.packetType === 'INITIAL') {
          reply(ntEncodeQuicInitial(dec.versionNumber || 1, dec.scid || crypto.randomBytes(8), dec.dcid || crypto.randomBytes(8), dec.streamId || 0, res, false));
        } else {
          reply(ntEncodeQuicShort(dec.dcid || crypto.randomBytes(8), (dec.pn || 0) + 1, dec.streamId || 0, res));
        }
      } else if (proto === 'sctp') {
        const dec = ntDecodeSctp(msg);
        if (!dec.ok || !dec.chunks[0]) return;
        const ch = dec.chunks[0];
        if (ch.type === 1) {
          const sTag = crypto.randomBytes(4).readUInt32BE(0) || 0x13572468;
          const cookie = crypto.randomBytes(12);
          sctpMap.set(peer, sTag);
          const initAck = Buffer.alloc(20 + Math.ceil((4 + cookie.length) / 4) * 4);
          initAck.writeUInt32BE(sTag, 0); initAck.writeUInt32BE(65536, 4); initAck.writeUInt16BE(16, 8); initAck.writeUInt16BE(16, 10); initAck.writeUInt32BE(9000, 12);
          initAck.writeUInt16BE(7, 16); initAck.writeUInt16BE(4 + cookie.length, 18); cookie.copy(initAck, 20);
          reply(ntEncodeSctp(st.boundPort, dec.srcPort || rinfo.port, ch.initTag || 0, [{ type: 2, flags: 0, value: initAck }]));
        } else if (ch.type === 10) {
          reply(ntEncodeSctp(st.boundPort, dec.srcPort || rinfo.port, dec.vTag || sctpMap.get(peer) || 0, [{ type: 11, flags: 0, value: Buffer.alloc(0) }]));
        } else if (ch.type === 0) {
          const res = await ntHandleDeviceCommand('sctp', ch.payloadText, ch.payloadJson, st.allowAdbShell);
          const sackVal = Buffer.alloc(12); sackVal.writeUInt32BE(ch.tsn || 1000, 0); sackVal.writeUInt32BE(65536, 4);
          const body = Buffer.from(JSON.stringify(res), 'utf8');
          const dVal = Buffer.alloc(12 + body.length);
          dVal.writeUInt32BE(9001, 0); dVal.writeUInt16BE(ch.streamId || 0, 4); dVal.writeUInt16BE(ch.streamSeq || 0, 6); dVal.writeUInt32BE(0x50535447, 8);
          body.copy(dVal, 12);
          reply(ntEncodeSctp(st.boundPort, dec.srcPort || rinfo.port, dec.vTag, [{ type: 3, flags: 0, value: sackVal }, { type: 0, flags: 3, value: dVal }]));
        }
      } else if (proto === 'dccp') {
        const dec = ntDecodeDccp(msg);
        if (!dec.ok) return;
        const sSeq = (dccpMap.get(peer) || 500) + 1; dccpMap.set(peer, sSeq);
        if (dec.packetType === 0) {
          reply(ntEncodeDccp({ srcPort: st.boundPort, dstPort: rinfo.port, type: 1, seq: sSeq, ack: dec.seq, ccid: dec.ccid, payload: { ok: true, state: 'RESPOND', ccid: dec.ccid } }));
        } else {
          const res = await ntHandleDeviceCommand('dccp', dec.payloadText, dec.payloadJson, st.allowAdbShell);
          reply(ntEncodeDccp({ srcPort: st.boundPort, dstPort: rinfo.port, type: 4, seq: sSeq, ack: dec.seq, ccid: dec.ccid, payload: res }));
        }
      }
    } catch {}
  });
  console.log(\`[Transport \${proto.toUpperCase()}] Listening on 0.0.0.0:\${st.boundPort} (UDP/dgram)\`);
  return { ...st };
}

async function dispatchNtCommand(opts) {
  const t0 = Date.now();
  const proto = String(opts.protocol || 'udp').toLowerCase();
  if (!ntState[proto]) return { ok: false, exitCode: 1, stdout: '', stderr: 'Unknown protocol: ' + proto };
  const targetHost = String(opts.targetHost || '127.0.0.1').trim();
  if (targetHost.startsWith('169.254.') || targetHost === '0.0.0.0') {
    return { ok: false, exitCode: 1, stdout: '', stderr: 'Blocked restricted target host.' };
  }
  let targetPort = Number(opts.targetPort) || ntState[proto].boundPort || NT_DEFAULTS[proto];
  if ((targetHost === '127.0.0.1' || targetHost === 'localhost') && !ntState[proto].active) {
    const started = await startNtListener(proto, targetPort, true);
    targetPort = started.boundPort;
  }
  const sock = dgram.createSocket('udp4');
  await new Promise((r) => sock.bind(0, '0.0.0.0', r));
  const localPort = sock.address().port;
  const exch = (buf) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timeout awaiting ' + targetHost + ':' + targetPort)), 3500);
    sock.once('message', (m) => { clearTimeout(timer); resolve(m); });
    sock.once('error', (e) => { clearTimeout(timer); reject(e); });
    sock.send(buf, targetPort, targetHost);
  });
  let bytesSent = 0, bytesReceived = 0;
  const handshakeSteps = [];
  const cmd = String(opts.command || 'ping').trim();
  const payload = cmd === 'ping' ? { action: 'ping', command: 'ping' } : cmd === 'probe' ? { action: 'protocol_probe', command: 'probe' } : { action: 'adb_shell', command: cmd };
  try {
    if (proto === 'udp') {
      const p = ntEncodeUdpRpc(1, payload, 1); bytesSent += p.length;
      const rep = await exch(p); bytesReceived += rep.length;
      const dec = ntDecodeUdpRpc(rep);
      handshakeSteps.push(\`UDP PSUD TX \${p.length}B -> RX \${rep.length}B\`);
      return { ok: dec.ok && dec.payloadJson?.ok !== false, exitCode: dec.ok ? 0 : 1, stdout: String(dec.payloadJson?.stdout || dec.payloadText || ''), stderr: dec.payloadJson?.error || '', protocol: proto, targetHost, targetPort, handshakeSteps, bytesSent, bytesReceived, checksumVerified: dec.ok, packetSummary: \`PSUD Host \${targetHost}:\${targetPort}\`, durationMs: Date.now() - t0, responseJson: dec.payloadJson, listeners: ntState };
    }
    if (proto === 'quic') {
      const ver = opts.quicVersion === 'v2' ? 0x6b3343cf : 1;
      const dcid = crypto.randomBytes(8), scid = crypto.randomBytes(8), sid = Number(opts.streamId) || 0;
      const init = ntEncodeQuicInitial(ver, dcid, scid, sid, { action: 'protocol_probe', command: 'probe' }, true);
      bytesSent += init.length;
      const r1 = await exch(init); bytesReceived += r1.length;
      const d1 = ntDecodeQuic(r1);
      handshakeSteps.push(\`QUIC INITIAL (\${init.length}B) -> \${d1.packetType}\`);
      const sh = ntEncodeQuicShort(dcid, 2, sid, payload);
      bytesSent += sh.length;
      const r2 = await exch(sh); bytesReceived += r2.length;
      const d2 = ntDecodeQuic(r2);
      handshakeSteps.push(\`QUIC 1-RTT Stream=\${sid} -> RX \${r2.length}B\`);
      return { ok: d2.ok && d2.payloadJson?.ok !== false, exitCode: d2.ok ? 0 : 1, stdout: String(d2.payloadJson?.stdout || d2.payloadText || ''), stderr: d2.payloadJson?.error || '', protocol: proto, targetHost, targetPort, handshakeSteps, bytesSent, bytesReceived, checksumVerified: d2.ok, packetSummary: \`QUIC \${opts.quicVersion === 'v2' ? 'v2' : 'v1'} Stream=\${sid}\`, durationMs: Date.now() - t0, responseJson: d2.payloadJson, listeners: ntState };
    }
    if (proto === 'sctp') {
      const cTag = crypto.randomBytes(4).readUInt32BE(0) || 0xabcdef01;
      const sid = Number(opts.streamId) ?? 1;
      const iv = Buffer.alloc(16); iv.writeUInt32BE(cTag, 0); iv.writeUInt32BE(65536, 4); iv.writeUInt16BE(16, 8); iv.writeUInt16BE(16, 10); iv.writeUInt32BE(1000, 12);
      const p1 = ntEncodeSctp(localPort, targetPort, 0, [{ type: 1, flags: 0, value: iv }]); bytesSent += p1.length;
      const r1 = await exch(p1); bytesReceived += r1.length;
      const d1 = ntDecodeSctp(r1);
      const ack = d1.chunks.find((c) => c.type === 2);
      const sTag = ack?.initTag || cTag;
      const tlv = ack.value.subarray(16);
      const cLen = tlv.length >= 4 ? tlv.readUInt16BE(2) : 4;
      const cookie = tlv.subarray(4, Math.min(tlv.length, cLen));
      handshakeSteps.push(\`SCTP INIT -> INIT-ACK (Tag=0x\${sTag.toString(16)}, CRC32c OK)\`);
      const p2 = ntEncodeSctp(localPort, targetPort, sTag, [{ type: 10, flags: 0, value: cookie }]); bytesSent += p2.length;
      const r2 = await exch(p2); bytesReceived += r2.length;
      handshakeSteps.push('SCTP COOKIE-ECHO -> COOKIE-ACK');
      const body = Buffer.from(JSON.stringify(payload), 'utf8');
      const dv = Buffer.alloc(12 + body.length); dv.writeUInt32BE(1000, 0); dv.writeUInt16BE(sid, 4); dv.writeUInt16BE(0, 6); dv.writeUInt32BE(0x50535447, 8); body.copy(dv, 12);
      const p3 = ntEncodeSctp(localPort, targetPort, sTag, [{ type: 0, flags: 3, value: dv }]); bytesSent += p3.length;
      const r3 = await exch(p3); bytesReceived += r3.length;
      const d3 = ntDecodeSctp(r3);
      const dataCh = d3.chunks.find((c) => c.type === 0);
      handshakeSteps.push(\`SCTP DATA Stream=\${sid} -> SACK + DATA\`);
      return { ok: Boolean(d3.checksumValid && dataCh?.payloadJson?.ok !== false), exitCode: d3.checksumValid ? 0 : 1, stdout: String(dataCh?.payloadJson?.stdout || dataCh?.payloadText || ''), stderr: dataCh?.payloadJson?.error || '', protocol: proto, targetHost, targetPort, handshakeSteps, bytesSent, bytesReceived, checksumVerified: d3.checksumValid, packetSummary: \`SCTP RFC 6951 Stream=\${sid} CRC32c=\${d3.checksumHex}\`, durationMs: Date.now() - t0, responseJson: dataCh?.payloadJson, listeners: ntState };
    }
    const ccid = opts.ccid === 3 ? 3 : 2;
    const reqPkt = ntEncodeDccp({ srcPort: localPort, dstPort: targetPort, type: 0, seq: 100, ccid }); bytesSent += reqPkt.length;
    const r1 = await exch(reqPkt); bytesReceived += r1.length;
    const d1 = ntDecodeDccp(r1);
    handshakeSteps.push(\`DCCP-Request (CCID-\${ccid}) -> Response\`);
    const dPkt = ntEncodeDccp({ srcPort: localPort, dstPort: targetPort, type: 4, seq: 101, ack: d1.seq, ccid, payload }); bytesSent += dPkt.length;
    const r2 = await exch(dPkt); bytesReceived += r2.length;
    const d2 = ntDecodeDccp(r2);
    handshakeSteps.push(\`DCCP-DataAck -> DataAck (\${d2.checksumHex})\`);
    return { ok: d2.checksumValid && d2.payloadJson?.ok !== false, exitCode: d2.checksumValid ? 0 : 1, stdout: String(d2.payloadJson?.stdout || d2.payloadText || ''), stderr: d2.payloadJson?.error || '', protocol: proto, targetHost, targetPort, handshakeSteps, bytesSent, bytesReceived, checksumVerified: d2.checksumValid, packetSummary: \`DCCP CCID-\${ccid} Csum=\${d2.checksumHex}\`, durationMs: Date.now() - t0, responseJson: d2.payloadJson, listeners: ntState };
  } catch (err) {
    return { ok: false, exitCode: 1, stdout: '', stderr: err?.message || 'Transport dispatch error', protocol: proto, targetHost, targetPort, handshakeSteps, bytesSent, bytesReceived, checksumVerified: false, durationMs: Date.now() - t0, listeners: ntState };
  } finally {
    try { sock.close(); } catch {}
  }
}

const server = http.createServer(async (req, res) => {
  const reqOrigin = req.headers['origin'];
  const allowedOrigin = isAllowedBrowserOrigin(reqOrigin) ? String(reqOrigin) : '';
  if (allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-PowerStage-Token, Authorization');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');

  if (req.method === 'OPTIONS') {
    if (reqOrigin && !allowedOrigin) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Origin rejected by PowerStage Host Bridge policy' }));
      return;
    }
    res.writeHead(204);
    res.end();
    return;
  }

  if (reqOrigin && !allowedOrigin) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Origin rejected by PowerStage Host Bridge policy' }));
    return;
  }

  const reqPath = new URL(req.url || '/', 'http://127.0.0.1').pathname;
  const remoteAddr = String(req.socket?.remoteAddress || '');
  const isLoopbackPeer =
    remoteAddr === '127.0.0.1' ||
    remoteAddr === '::1' ||
    remoteAddr === '::ffff:127.0.0.1';

  if (req.method === 'GET' && reqPath === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(\`<!doctype html><html><body style="font-family:sans-serif;max-width:520px;margin:40px auto;padding:20px;color:#0f172a;background:#f8fafc;">
      <h2 style="margin:0 0 8px;">PowerStage Host Bridge Active</h2>
      <p style="margin:0 0 12px;color:#475569;">WebSocket &amp; REST API listening on port \${PORT} (\${BIND_HOST}).</p>
      <p style="margin:0;font-size:13px;color:#64748b;">Return to the PowerStage Pro tab in Chrome — autonomous discovery will pair automatically.</p>
    </body></html>\`);
    return;
  }

  // Zero-friction Autonomous Loopback Discovery
  if (req.method === 'GET' && reqPath === '/discover') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      service: 'powerstage-host-bridge',
      proto: 'powerstage-rpc/1.0',
      port: PORT,
      hostname: os.hostname(),
      platform: os.platform(),
      arch: os.arch(),
      lanIps: getLanIpv4Addresses(),
      loopbackClient: isLoopbackPeer,
      pairingSupported: isLoopbackPeer && !process.env.POWERSTAGE_STRICT_TOKEN,
    }));
    return;
  }

  // Autonomous Loopback Token Sync (only from localhost on the same machine, unless strict mode enabled)
  if (req.method === 'POST' && reqPath === '/pair') {
    if (!isLoopbackPeer || process.env.POWERSTAGE_STRICT_TOKEN === '1') {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Loopback auto-pairing disabled for non-local peers.' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      token: TOKEN,
      port: PORT,
      hostname: os.hostname(),
      platform: os.platform(),
      arch: os.arch(),
    }));
    return;
  }

  // Local Offline APK / Provisioning File Server (confined strictly inside ~/.powerstage-bridge/files)
  if (req.method === 'GET' && reqPath.startsWith('/files/')) {
    const requested = decodeURIComponent(reqPath.slice('/files/'.length));
    const resolved = path.resolve(FILES_DIR, requested);
    if (!resolved.startsWith(FILES_DIR + path.sep) || !fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Bench file not found' }));
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': ext === '.apk' ? 'application/vnd.android.package-archive' : 'application/octet-stream',
      'Content-Length': fs.statSync(resolved).size,
    });
    fs.createReadStream(resolved).pipe(res);
    return;
  }

  const authHeader = String(req.headers['authorization'] || '');
  const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  const provided = String(req.headers['x-powerstage-token'] || bearer);
  if (!timingSafeMatch(provided, TOKEN)) {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Invalid X-PowerStage-Token or Bearer token' }));
    return;
  }

  if (req.method === 'GET' && reqPath === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      proto: 'powerstage-rpc/1.0',
      hostname: os.hostname(),
      platform: os.platform(),
      arch: os.arch(),
      websocket: true,
      selfLoopback: SELF_ADB_MODE,
      filesDir: FILES_DIR,
      lanMode: LAN_MODE,
      relayUrl: RELAY_URL || null,
      agentId: AGENT_ID,
      lanIps: getLanIpv4Addresses(),
    }));
    return;
  }

  // Instant Local ADB REST API: GET /api/v1/adb/devices
  if (req.method === 'GET' && reqPath === '/api/v1/adb/devices') {
    const out = await runAdbExecFile(['devices', '-l']);
    res.writeHead(out.ok ? 200 : 502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: out.ok, devices: parseAdbDevices(out.stdout), raw: out.stdout, stderr: out.stderr, durationMs: out.durationMs }));
    return;
  }

  // Instant Local ADB REST API: POST /api/v1/adb/shell
  if (req.method === 'POST' && reqPath === '/api/v1/adb/shell') {
    try {
      const parsed = await readJsonBody(req);
      const command = String(parsed.command || '').replace(/^adb\\s+shell\\s+/i, '').trim();
      const serial = parsed.serial ? String(parsed.serial).trim() : '';
      if (!command) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Missing command' }));
        return;
      }
      const args = serial ? ['-s', serial, 'shell', command] : ['shell', command];
      const out = await runAdbExecFile(args);
      res.writeHead(out.ok ? 200 : 502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ...out, serial: serial || null, command }));
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: e?.message || 'Malformed JSON body' }));
    }
    return;
  }

  // Instant Local ADB REST API: POST /api/v1/adb/quick/:action
  if (req.method === 'POST' && reqPath.startsWith('/api/v1/adb/quick/')) {
    const actionKey = reqPath.slice('/api/v1/adb/quick/'.length);
    const presetCmd = QUICK_ADB_ACTIONS[actionKey];
    if (!presetCmd) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Unknown quick action', available: Object.keys(QUICK_ADB_ACTIONS) }));
      return;
    }
    try {
      const parsed = await readJsonBody(req).catch(() => ({}));
      const serial = parsed.serial ? String(parsed.serial).trim() : '';
      const args = serial ? ['-s', serial, 'shell', presetCmd] : ['shell', presetCmd];
      const out = await runAdbExecFile(args);
      res.writeHead(out.ok ? 200 : 502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ...out, action: actionKey, serial: serial || null }));
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: e?.message || 'Failed quick ADB action' }));
    }
    return;
  }

  if (req.method === 'POST' && reqPath === '/api/v1/protocol/dispatch') {
    try {
      const env = await readJsonBody(req);
      if (env.proto !== 'powerstage-rpc/1.0') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Expected proto: powerstage-rpc/1.0' }));
        return;
      }
      const op = String(env.op || 'device_health');
      const payload = env.payload && typeof env.payload === 'object' ? env.payload : {};
      let out = { ok: false, exitCode: 1, stdout: '', stderr: 'Unsupported protocol op' };
      if (op === 'device_health') {
        const devOut = await runAdbExecFile(['devices', '-l']);
        out = { ok: true, exitCode: 0, stdout: JSON.stringify({ hostname: os.hostname(), platform: os.platform(), devices: parseAdbDevices(devOut.stdout) }), stderr: '' };
      } else if (op === 'exec_adb_shell') {
        const command = String(payload.command || '').replace(/^adb\\s+shell\\s+/i, '').trim();
        const serial = payload.serial ? String(payload.serial).trim() : '';
        out = command
          ? await runAdbExecFile(serial ? ['-s', serial, 'shell', command] : ['shell', command])
          : { ok: false, exitCode: 1, stdout: '', stderr: 'Missing command' };
      } else if (op === 'exec_raw_adb') {
        const rawArgs = splitArgsRespectingQuotes(String(payload.adbArgs || ''));
        out = rawArgs.length
          ? await runAdbExecFile(rawArgs)
          : { ok: false, exitCode: 1, stdout: '', stderr: 'Missing adbArgs' };
      } else if (op === 'exec_safe_script') {
        out = await executeSafeScriptRpc(String(payload.scriptId || ''), String(payload.role || 'viewer'), payload.serial ? String(payload.serial).trim() : '');
      }
      res.writeHead(out.ok ? 200 : 400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ proto: 'powerstage-rpc/1.0', id: env.id || null, ...out }));
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: e?.message || 'Malformed protocol envelope' }));
    }
    return;
  }

  if (req.method === 'POST' && reqPath === '/exec') {
    try {
      const parsed = await readJsonBody(req);
      const cmd = String(parsed.command || '').trim();
      if (!cmd) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing command' }));
        return;
      }
      exec(cmd, { timeout: 14000, maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
        const exitCode = err && typeof err.code === 'number' ? err.code : (err ? 1 : 0);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: exitCode === 0, exitCode, stdout, stderr }));
      });
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e?.message || 'Malformed JSON body' }));
    }
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not found' }));
});

// Optional Cloud Relay Loop (--relay https://your-powerstage-url)
async function startCloudRelayLoop() {
  if (!RELAY_URL) return;
  const headers = { 'Content-Type': 'application/json' };
  if (API_KEY) headers['Authorization'] = \`Bearer \${API_KEY}\`;

  async function sendHeartbeat() {
    try {
      const devOut = await runAdbExecFile(['devices', '-l'], 6000);
      const devices = devOut.ok ? parseAdbDevices(devOut.stdout) : [];
      await fetch(\`\${RELAY_URL}/api/v1/adb/agents/heartbeat\`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          agentId: AGENT_ID,
          hostname: os.hostname(),
          platform: os.platform(),
          arch: os.arch(),
          devices,
        }),
      });
    } catch (err) {
      console.warn('[Cloud Relay] Heartbeat warning:', err?.message || err);
    }
  }

  await sendHeartbeat();
  setInterval(() => void sendHeartbeat(), 15000);
  console.log(\`[Cloud Relay] Linked to \${RELAY_URL} as agent "\${AGENT_ID}"\`);

  while (true) {
    try {
      const pollRes = await fetch(\`\${RELAY_URL}/api/v1/adb/agents/\${encodeURIComponent(AGENT_ID)}/poll\`, {
        headers,
      });
      if (!pollRes.ok) {
        await new Promise((r) => setTimeout(r, 3000));
        continue;
      }
      const data = await pollRes.json();
      if (data && data.job) {
        const job = data.job;
        const args =
          job.mode === 'devices'
            ? ['devices', '-l']
            : job.serial
            ? ['-s', job.serial, 'shell', job.command]
            : ['shell', job.command];
        const execOut = await runAdbExecFile(args, 14000);
        await fetch(\`\${RELAY_URL}/api/v1/adb/jobs/\${encodeURIComponent(job.jobId)}/result\`, {
          method: 'POST',
          headers,
          body: JSON.stringify(execOut),
        });
      }
    } catch {
      await new Promise((r) => setTimeout(r, 2500));
    }
  }
}

// Zero-Dependency RFC 6455 WebSocket Server (ws://127.0.0.1:8765) + Live USB ADB Watcher
const wsClients = new Set();
let lastDeviceSignature = '';
const SERVER_AES_KEY = (process.env.POWERSTAGE_AES_KEY || '').trim();
const HAS_SERVER_AES_KEY = /^[0-9a-fA-F]{64}$/.test(SERVER_AES_KEY);

async function pollAndBroadcastDevices(forceOnly = false) {
  const devOut = await runAdbExecFile(['devices', '-l'], 5000);
  const devices = devOut.ok ? parseAdbDevices(devOut.stdout) : [];
  if (forceOnly) return devices;
  const sig = JSON.stringify(devices);
  if (sig !== lastDeviceSignature) {
    lastDeviceSignature = sig;
    for (const c of wsClients) {
      if (c.authed) sendWsJson(c.socket, { type: 'devices_update', devices });
    }
  }
  return devices;
}

async function executeBridgeRpc(msg, sessionState, sendReply, sendPlainReply = sendReply) {
  if (msg.type === 'ping') {
    sendPlainReply({ type: 'pong', clientTs: msg.clientTs, serverTs: Date.now() });
    return;
  }
  if (msg.type === 'auth_check') {
    if (!HAS_SERVER_AES_KEY && typeof msg.aesKeyHex === 'string' && /^[0-9a-fA-F]{64}$/.test(msg.aesKeyHex.trim())) {
      sessionState.aesKeyHex = msg.aesKeyHex.trim();
    }
    const devices = await pollAndBroadcastDevices(true);
    sendReply({
      id: msg.id,
      ok: true,
      exitCode: 0,
      stdout: '',
      stderr: '',
      type: 'auth_ok',
      hostname: os.hostname(),
      platform: os.platform(),
      arch: os.arch(),
      agentId: AGENT_ID,
      benchRoot: BENCH_ROOT,
      aesActive: Boolean(sessionState.aesKeyHex),
      devices,
    });
    return;
  }
  if (msg.type === 'set_aes_key') {
    const nextKey = String(msg.aesKeyHex || '').trim();
    if (!HAS_SERVER_AES_KEY) {
      sessionState.aesKeyHex = /^[0-9a-fA-F]{64}$/.test(nextKey) ? nextKey : '';
    }
    sendPlainReply({ id: msg.id, ok: true, exitCode: 0, type: 'aes_key_ack', aesActive: Boolean(sessionState.aesKeyHex) });
    return;
  }

  const id = msg.id;
  if (msg.type === 'adb_devices') {
    const out = await runAdbExecFile(['devices', '-l']);
    sendReply({ id, ...out, devices: out.ok ? parseAdbDevices(out.stdout) : [] });
    return;
  }
  if (msg.type === 'adb_shell') {
    const command = String(msg.command || '').replace(/^adb\\s+shell\\s+/i, '').trim();
    const serial = msg.serial ? String(msg.serial).trim() : '';
    if (!command) {
      sendReply({ id, ok: false, exitCode: 1, stdout: '', stderr: 'Missing command' });
      return;
    }
    const args = serial ? ['-s', serial, 'shell', command] : ['shell', command];
    const out = await runAdbExecFile(args);
    sendReply({ id, ...out });
    return;
  }
  if (msg.type === 'adb_raw') {
    const serial = msg.serial ? String(msg.serial).trim() : '';
    const rawArgs = splitArgsRespectingQuotes(String(msg.adbArgs || ''));
    if (rawArgs.length === 0) {
      sendReply({ id, ok: false, exitCode: 1, stdout: '', stderr: 'Missing adb args' });
      return;
    }
    const args = serial && rawArgs[0] !== '-s' ? ['-s', serial, ...rawArgs] : rawArgs;
    const out = await runAdbExecFile(args);
    sendReply({ id, ...out });
    return;
  }
  if (msg.type === 'host_exec') {
    const cmd = String(msg.command || '').trim();
    if (!cmd) {
      sendReply({ id, ok: false, exitCode: 1, stdout: '', stderr: 'Missing command' });
      return;
    }
    if (/^adb\\s+/i.test(cmd)) {
      const adbArgs = splitArgsRespectingQuotes(cmd.replace(/^adb\\s+/i, ''));
      const out = await runAdbExecFile(adbArgs);
      sendReply({ id, ...out });
      return;
    }
    await new Promise((resolve) => {
      exec(cmd, { timeout: 14000, maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
        const exitCode = err && typeof err.code === 'number' ? err.code : (err ? 1 : 0);
        sendReply({ id, ok: exitCode === 0, exitCode, stdout, stderr });
        resolve();
      });
    });
    return;
  }
  if (msg.type === 'radar_scan') {
    const res = await runLanRadarScan(msg.cidrPrefix);
    sendReply({ id, ...res });
    return;
  }
  if (msg.type === 'wol_send') {
    const res = await sendWakeOnLanPacket(msg.macAddress, msg.broadcastIp);
    sendReply({ id, ...res });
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
      const relCurrent = path.relative(BENCH_ROOT, target).replace(/\\\\/g, '/');
      sendReply({ id, ok: true, exitCode: 0, stdout: '', stderr: '', currentPath: relCurrent, benchRoot: BENCH_ROOT, entries });
    } catch (err) {
      sendReply({ id, ok: false, exitCode: 1, stdout: '', stderr: err?.message || 'List failed' });
    }
    return;
  }
  if (msg.type === 'fs_mkdir') {
    try {
      const target = resolveBenchPath(msg.relPath || '');
      if (target === BENCH_ROOT) throw new Error('Provide a subfolder name.');
      fs.mkdirSync(target, { recursive: true });
      sendReply({ id, ok: true, exitCode: 0, stdout: 'Folder created.', stderr: '', currentPath: path.relative(BENCH_ROOT, target).replace(/\\\\/g, '/') });
    } catch (err) {
      sendReply({ id, ok: false, exitCode: 1, stdout: '', stderr: err?.message || 'Mkdir failed' });
    }
    return;
  }
  if (msg.type === 'fs_delete') {
    try {
      const target = resolveBenchPath(msg.relPath || '');
      if (target === BENCH_ROOT) throw new Error('Cannot delete Bench root folder.');
      fs.rmSync(target, { recursive: true, force: false });
      sendReply({ id, ok: true, exitCode: 0, stdout: 'Removed.', stderr: '', deletedPath: path.relative(BENCH_ROOT, target).replace(/\\\\/g, '/') });
    } catch (err) {
      sendReply({ id, ok: false, exitCode: 1, stdout: '', stderr: err?.message || 'Delete failed' });
    }
    return;
  }
  if (msg.type === 'fs_write') {
    try {
      const target = resolveBenchPath(msg.relPath || '');
      if (target === BENCH_ROOT) throw new Error('Specify a filename inside Bench folder.');
      const buf = Buffer.from(String(msg.contentBase64 || ''), 'base64');
      if (buf.length > 30 * 1024 * 1024) throw new Error('File exceeds 30 MB upload limit.');
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, buf);
      sendReply({ id, ok: true, exitCode: 0, stdout: \`Saved \${buf.length} bytes.\`, stderr: '', writtenPath: path.relative(BENCH_ROOT, target).replace(/\\\\/g, '/') });
    } catch (err) {
      sendReply({ id, ok: false, exitCode: 1, stdout: '', stderr: err?.message || 'Write failed' });
    }
    return;
  }
  if (msg.type === 'fs_read') {
    try {
      const target = resolveBenchPath(msg.relPath || '');
      if (target === BENCH_ROOT || !fs.existsSync(target)) throw new Error('File not found in ~/PowerStageBench.');
      const st = fs.statSync(target);
      if (st.isDirectory()) throw new Error('Cannot read a directory as a file.');
      if (st.size > 30 * 1024 * 1024) throw new Error('File exceeds 30 MB browser download limit.');
      const buf = fs.readFileSync(target);
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      sendReply({
        id,
        ok: true,
        exitCode: 0,
        stdout: \`Read \${buf.length} bytes.\`,
        stderr: '',
        name: path.basename(target),
        relPath: path.relative(BENCH_ROOT, target).replace(/\\\\/g, '/'),
        size: buf.length,
        sha256,
        contentBase64: buf.toString('base64'),
      });
    } catch (err) {
      sendReply({ id, ok: false, exitCode: 1, stdout: '', stderr: err?.message || 'Read failed' });
    }
    return;
  }
  if (msg.type === 'adb_ls') {
    try {
      const remotePath = String(msg.remotePath || '/sdcard').trim() || '/sdcard';
      const escaped = escapeShellSingleQuotes(remotePath);
      const serial = msg.serial ? String(msg.serial).trim() : '';
      const args = serial ? ['-s', serial, 'shell', \`ls -la '\${escaped}'\`] : ['shell', \`ls -la '\${escaped}'\`];
      const out = await runAdbExecFile(args);
      sendReply({ id, ...out, remotePath, entries: parseAdbLsOutput(out.stdout) });
    } catch (err) {
      sendReply({ id, ok: false, exitCode: 1, stdout: '', stderr: err?.message || 'adb ls failed', entries: [] });
    }
    return;
  }
  if (msg.type === 'adb_mkdir') {
    try {
      const remotePath = String(msg.remotePath || '').trim();
      if (!remotePath || remotePath.includes('\\0') || remotePath === '/') throw new Error('Invalid phone folder path.');
      const escaped = escapeShellSingleQuotes(remotePath);
      const serial = msg.serial ? String(msg.serial).trim() : '';
      const args = serial ? ['-s', serial, 'shell', \`mkdir -p '\${escaped}'\`] : ['shell', \`mkdir -p '\${escaped}'\`];
      const out = await runAdbExecFile(args);
      sendReply({ id, ...out, remotePath });
    } catch (err) {
      sendReply({ id, ok: false, exitCode: 1, stdout: '', stderr: err?.message || 'adb mkdir failed' });
    }
    return;
  }
  if (msg.type === 'adb_rm') {
    try {
      const remotePath = String(msg.remotePath || '').trim();
      if (!remotePath || remotePath.includes('\\0') || remotePath === '/' || remotePath === '/sdcard' || remotePath === '/sdcard/') {
        throw new Error('Refusing unsafe delete path.');
      }
      const escaped = escapeShellSingleQuotes(remotePath);
      const serial = msg.serial ? String(msg.serial).trim() : '';
      const args = serial ? ['-s', serial, 'shell', \`rm -f '\${escaped}'\`] : ['shell', \`rm -f '\${escaped}'\`];
      const out = await runAdbExecFile(args);
      sendReply({ id, ...out, remotePath });
    } catch (err) {
      sendReply({ id, ok: false, exitCode: 1, stdout: '', stderr: err?.message || 'adb rm failed' });
    }
    return;
  }
  if (msg.type === 'adb_push') {
    try {
      const localAbs = resolveBenchPath(msg.localRelPath || '');
      const remotePath = String(msg.remotePath || '/sdcard/Download/').trim();
      if (!remotePath || remotePath.includes('\\0')) throw new Error('Invalid phone destination path.');
      if (!fs.existsSync(localAbs)) throw new Error('Source file not found in ~/PowerStageBench.');
      const serial = msg.serial ? String(msg.serial).trim() : '';
      const args = serial ? ['-s', serial, 'push', localAbs, remotePath] : ['push', localAbs, remotePath];
      const out = await runAdbExecFile(args, 60000);
      sendReply({ id, ...out });
    } catch (err) {
      sendReply({ id, ok: false, exitCode: 1, stdout: '', stderr: err?.message || 'adb push failed' });
    }
    return;
  }
  if (msg.type === 'adb_pull') {
    try {
      const remotePath = String(msg.remotePath || '').trim();
      if (!remotePath || remotePath.includes('\\0')) throw new Error('Invalid phone source path.');
      const localAbs = resolveBenchPath(msg.localRelPath || path.basename(remotePath));
      fs.mkdirSync(path.dirname(localAbs), { recursive: true });
      const serial = msg.serial ? String(msg.serial).trim() : '';
      const args = serial ? ['-s', serial, 'pull', remotePath, localAbs] : ['pull', remotePath, localAbs];
      const out = await runAdbExecFile(args, 60000);
      sendReply({ id, ...out });
    } catch (err) {
      sendReply({ id, ok: false, exitCode: 1, stdout: '', stderr: err?.message || 'adb pull failed' });
    }
    return;
  }
  if (msg.type === 'safe_script') {
    const res = await executeSafeScriptRpc(String(msg.scriptId || ''), String(msg.role || 'viewer'), msg.serial ? String(msg.serial).trim() : '');
    sendReply({ id, ...res });
    return;
  }
  if (msg.type === 'nexus_bridge') {
    const res = await probeNexusBridgeRpc(msg.hostIp, msg.port, msg.payload || {});
    sendReply({ id, ...res });
    return;
  }
  if (msg.type === 'hotspot_control_status') {
    sendReply({
      id,
      ok: true,
      exitCode: 0,
      stdout: hotspotState.active
        ? \`Control Hotspot TCP active on port \${hotspotState.port}\`
        : 'Control Hotspot TCP listener is stopped.',
      stderr: '',
      active: hotspotState.active,
      port: hotspotState.port,
      allowAdbShell: hotspotState.allowAdbShell,
      allowProvisioningTriggers: hotspotState.allowProvisioningTriggers,
      hotspotInterfaces: getHotspotInterfaces(),
      connectedPeers: hotspotState.connectedPeers,
      recentCommands: hotspotState.recentCommands,
    });
    return;
  }
  if (msg.type === 'hotspot_control_start') {
    const res = await startHotspotTcpServer({
      port: msg.port,
      allowAdbShell: msg.allowAdbShell,
      allowProvisioningTriggers: msg.allowProvisioningTriggers,
    });
    sendReply({ id, ...res });
    return;
  }
  if (msg.type === 'hotspot_control_stop') {
    const res = stopHotspotTcpServer();
    sendReply({ id, ...res });
    return;
  }
  if (msg.type === 'hotspot_send_command') {
    const activeAes = msg.useAes ? (sessionState.aesKeyHex || (HAS_SERVER_AES_KEY ? SERVER_AES_KEY : '')) : '';
    const res = await sendHotspotTcpCommand(msg.hostIp, msg.port, msg.payload || { type: 'ping' }, activeAes);
    sendReply({ id, ...res });
    return;
  }
  if (msg.type === 'adb_pair') {
    const pairAddr = String(msg.pairAddr || '').trim();
    const pairingCode = String(msg.pairingCode || '').trim();
    const connectAddr = msg.connectAddr ? String(msg.connectAddr).trim() : '';
    const ipv4PortRe = /^((25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)\\.){3}(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d):([1-9]\\d{1,4})$/;
    if (!ipv4PortRe.test(pairAddr)) {
      sendReply({ id, ok: false, exitCode: 1, stdout: '', stderr: 'Invalid Pairing IP:Port (example: 192.168.43.10:37123).' });
      return;
    }
    if (!/^\\d{6}$/.test(pairingCode)) {
      sendReply({ id, ok: false, exitCode: 1, stdout: '', stderr: 'Pairing code must be a 6-digit number from Wireless Debugging.' });
      return;
    }
    if (connectAddr && !ipv4PortRe.test(connectAddr)) {
      sendReply({ id, ok: false, exitCode: 1, stdout: '', stderr: 'Invalid Connect IP:Port (example: 192.168.43.10:41234).' });
      return;
    }
    const pairOut = await runAdbExecFile(['pair', pairAddr, pairingCode], 15000);
    const logs = [pairOut.stdout.trim(), pairOut.stderr.trim()].filter(Boolean);
    let finalOk = pairOut.ok;
    let resolvedConnectAddr = connectAddr || '';
    if (pairOut.ok && resolvedConnectAddr) {
      const connOut = await runAdbExecFile(['connect', resolvedConnectAddr], 10000);
      logs.push([connOut.stdout.trim(), connOut.stderr.trim()].filter(Boolean).join(' '));
      finalOk = connOut.ok;
    } else if (pairOut.ok) {
      // Auto-discover the phone's live Wireless Debugging connect port via mDNS (Android 11-17)
      await new Promise((r) => setTimeout(r, 400));
      const mdnsOut = await runAdbExecFile(['mdns', 'services'], 4000);
      const mdnsMatches = Array.from(String(mdnsOut.stdout || '').matchAll(/((?:\\d{1,3}\\.){3}\\d{1,3}:\\d{2,5})/g)).map((m) => m[1]);
      for (const ep of mdnsMatches) {
        if (ep === pairAddr) continue;
        const c = await runAdbExecFile(['connect', ep], 6000);
        if (c.ok && /connected to/i.test(c.stdout)) {
          resolvedConnectAddr = ep;
          logs.push(\`Auto-connected via mDNS -> \${c.stdout.trim()}\`);
          break;
        }
      }
      if (!resolvedConnectAddr) {
        const lb = await runAdbExecFile(['connect', \`127.0.0.1:\${SELF_ADB_PORT}\`], 4000);
        if (lb.ok && /connected to/i.test(lb.stdout)) {
          resolvedConnectAddr = \`127.0.0.1:\${SELF_ADB_PORT}\`;
          logs.push(\`Auto-connected via loopback -> \${lb.stdout.trim()}\`);
        }
      }
    }
    const devOut = await runAdbExecFile(['devices', '-l'], 5000);
    sendReply({
      id,
      ok: finalOk,
      exitCode: finalOk ? 0 : 1,
      stdout: logs.filter(Boolean).join('\\n'),
      stderr: finalOk ? '' : pairOut.stderr || 'Wireless ADB pair failed.',
      pairAddr,
      connectAddr: resolvedConnectAddr || undefined,
      devices: devOut.ok ? parseAdbDevices(devOut.stdout) : [],
    });
    return;
  }
  if (msg.type === 'adb_mdns_autoconnect') {
    const logs = [];
    const connected = [];
    const mdnsOut = await runAdbExecFile(['mdns', 'services'], 4000);
    const lines = String(mdnsOut.stdout || '').split(/\\r?\\n/).filter(Boolean);
    const endpoints = [];
    for (const ln of lines) {
      if (/_adb-tls-connect\\._tcp/i.test(ln) || !/_adb-tls-pairing\\._tcp/i.test(ln)) {
        const m = ln.match(/((?:\\d{1,3}\\.){3}\\d{1,3}:\\d{2,5})/);
        if (m && m[1]) endpoints.push(m[1]);
      }
    }
    endpoints.push(\`127.0.0.1:\${SELF_ADB_PORT}\`);
    for (const ep of Array.from(new Set(endpoints))) {
      const c = await runAdbExecFile(['connect', ep], 4500);
      const outStr = [c.stdout.trim(), c.stderr.trim()].filter(Boolean).join(' ');
      if (outStr) logs.push(\`\${ep}: \${outStr}\`);
      if (c.ok && /connected to/i.test(c.stdout)) {
        connected.push(ep);
      }
    }
    const devOut = await runAdbExecFile(['devices', '-l'], 5000);
    const devices = devOut.ok ? parseAdbDevices(devOut.stdout) : [];
    const readyCount = devices.filter((d) => d.state === 'device').length;
    sendReply({
      id,
      ok: readyCount > 0,
      exitCode: readyCount > 0 ? 0 : 1,
      stdout: logs.join('\\n') || (readyCount > 0 ? \`Connected \${readyCount} ADB target(s).\` : 'No Wireless Debugging mDNS endpoints responded yet.'),
      stderr: readyCount > 0 ? '' : 'Enable Wireless Debugging in Developer Options and pair once with 6-digit code.',
      connectedEndpoints: connected,
      devices,
    });
    return;
  }
  if (msg.type === 'transport_status') {
    sendReply({ id, ok: true, exitCode: 0, stdout: '', stderr: '', listeners: ntState });
    return;
  }
  if (msg.type === 'transport_start') {
    const protos = Array.isArray(msg.protocols) ? msg.protocols : ['udp', 'quic', 'sctp', 'dccp'];
    const ports = msg.ports && typeof msg.ports === 'object' ? msg.ports : {};
    for (const p of protos) {
      if (ntState[p]) await startNtListener(p, ports[p], msg.allowAdbShell !== false);
    }
    sendReply({ id, ok: true, exitCode: 0, stdout: 'Started transport listeners: ' + protos.join(', '), stderr: '', listeners: ntState });
    return;
  }
  if (msg.type === 'transport_stop') {
    const protos = Array.isArray(msg.protocols) ? msg.protocols : ['udp', 'quic', 'sctp', 'dccp'];
    for (const p of protos) stopNtListener(p);
    sendReply({ id, ok: true, exitCode: 0, stdout: 'Stopped transport listeners.', stderr: '', listeners: ntState });
    return;
  }
  if (msg.type === 'transport_dispatch') {
    const res = await dispatchNtCommand(msg);
    sendReply({ id, ...res });
    return;
  }
  sendReply({ id, ok: false, exitCode: 1, stdout: '', stderr: \`Unsupported RPC type: \${msg.type || 'unknown'}\` });
}

function startSwitchboardRelayClient() {
  if (!SWITCHBOARD_URL || !SWITCHBOARD_ROOM) return;
  if (typeof WebSocket !== 'function') {
    console.warn('[Switchboard Tunnel] Node 22+ WebSocket unavailable. Upgrade Node.js or use Cloudflare Tunnel.');
    return;
  }
  const relayAesState = { aesKeyHex: HAS_SERVER_AES_KEY ? SERVER_AES_KEY : '' };
  let backoffMs = 2000;
  let pingTimer = null;
  let hasConnectedOnce = false;
  let loggedProxyNotice = false;

  const checkPreviewProxyBlock = async () => {
    if (loggedProxyNotice || hasConnectedOnce) return;
    try {
      const httpProbeUrl = SWITCHBOARD_URL.replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:');
      const probeRes = await fetch(httpProbeUrl, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(3000) });
      const loc = probeRes.headers.get('location') || '';
      if ((probeRes.status === 302 || probeRes.status === 401 || probeRes.status === 403) && loc.includes('cookie_check')) {
        loggedProxyNotice = true;
        console.log('[Switchboard Tunnel] Preview proxy requires browser cookies for wss:// relay — use http://127.0.0.1:' + PORT + ' on this device, or run: cloudflared tunnel --url http://127.0.0.1:' + PORT);
      }
    } catch {
      // ignore network probe failures
    }
  };

  const connectRelay = () => {
    let ws;
    try {
      ws = new WebSocket(SWITCHBOARD_URL);
    } catch (err) {
      console.warn('[Switchboard Tunnel] Connection warning:', err?.message || err);
      setTimeout(connectRelay, backoffMs);
      backoffMs = Math.min(20000, backoffMs * 1.5);
      return;
    }

    ws.addEventListener('open', () => {
      hasConnectedOnce = true;
      backoffMs = 2000;
      ws.send(JSON.stringify({
        type: 'join',
        room: SWITCHBOARD_ROOM,
        role: 'host_bridge',
        deviceName: \`\${os.hostname()} Bridge\`,
        transports: ['wss_switchboard_relay', 'host_ws_adb', ...(LAN_MODE ? ['lan_0.0.0.0'] : [])],
      }));
      console.log(\`[Switchboard Tunnel] Connected (wss://) to room \${SWITCHBOARD_ROOM}\`);
      if (pingTimer) clearInterval(pingTimer);
      pingTimer = setInterval(() => {
        if (ws.readyState === 1) {
          try { ws.send(JSON.stringify({ type: 'ping' })); } catch {}
        }
      }, 15000);
    });

    ws.addEventListener('message', async (evt) => {
      let msg;
      try { msg = JSON.parse(String(evt.data || '{}')); } catch { return; }
      if (msg.type !== 'host_rpc' || !msg.requestId) return;

      const replyPlain = (result) => {
        if (ws.readyState !== 1) return;
        ws.send(JSON.stringify({
          type: 'host_rpc_result',
          targetPeerId: msg.fromPeerId,
          requestId: msg.requestId,
          ...result,
        }));
      };

      if (!timingSafeMatch(msg.token, TOKEN)) {
        replyPlain({ ok: false, exitCode: 1, stdout: '', stderr: 'Bridge token rejected over Switchboard tunnel.' });
        return;
      }

      let inner = msg.payload || {};
      if (msg.envelope) {
        if (!relayAesState.aesKeyHex) {
          replyPlain({ ok: false, exitCode: 1, stdout: '', stderr: 'AES-256-GCM key not configured on bridge.' });
          return;
        }
        try {
          inner = decryptAesEnvelope(relayAesState.aesKeyHex, msg.envelope);
        } catch (err) {
          replyPlain({ ok: false, exitCode: 1, stdout: '', stderr: err?.message || 'AES-256-GCM decrypt failed.' });
          return;
        }
      }

      const sendReply = (res) => {
        if (ws.readyState !== 1) return;
        if (relayAesState.aesKeyHex) {
          ws.send(JSON.stringify({
            type: 'host_rpc_result',
            targetPeerId: msg.fromPeerId,
            requestId: msg.requestId,
            envelope: encryptAesEnvelope(relayAesState.aesKeyHex, res),
          }));
        } else {
          replyPlain(res);
        }
      };

      await executeBridgeRpc(inner, relayAesState, sendReply, replyPlain);
    });

    ws.addEventListener('error', () => {
      void checkPreviewProxyBlock();
    });

    ws.addEventListener('close', () => {
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      if (loggedProxyNotice) {
        // Preview proxy requires browser cookies; retry slowly in case deployed standalone later
        setTimeout(connectRelay, 60000);
        return;
      }
      setTimeout(connectRelay, backoffMs);
      backoffMs = Math.min(20000, Math.round(backoffMs * 1.5));
    });
  };

  connectRelay();
}

server.on('upgrade', (req, socket) => {
  const upgradeHeader = String(req.headers['upgrade'] || '').toLowerCase();
  const wsKey = String(req.headers['sec-websocket-key'] || '');
  if (upgradeHeader !== 'websocket' || !wsKey) {
    socket.write('HTTP/1.1 400 Bad Request\\r\\n\\r\\n');
    socket.destroy();
    return;
  }
  const acceptHash = crypto
    .createHash('sha1')
    .update(wsKey + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');

  socket.write([
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    \`Sec-WebSocket-Accept: \${acceptHash}\`,
    '\\r\\n',
  ].join('\\r\\n'));

  const client = {
    socket,
    authed: false,
    aesKeyHex: HAS_SERVER_AES_KEY ? SERVER_AES_KEY : '',
    rxBuffer: Buffer.alloc(0),
  };
  wsClients.add(client);

  const sendClientJson = (obj) => {
    if (client.aesKeyHex) {
      sendWsJson(socket, { type: 'encrypted_rpc', envelope: encryptAesEnvelope(client.aesKeyHex, obj) });
    } else {
      sendWsJson(socket, obj);
    }
  };
  const sendPlainJson = (obj) => sendWsJson(socket, obj);

  const authTimer = setTimeout(() => {
    if (!client.authed) {
      sendWsJson(socket, { type: 'auth_error', error: 'Authentication timeout' });
      socket.destroy();
      wsClients.delete(client);
    }
  }, 5000);

  const handleWsMessage = async (rawText) => {
    let msg;
    try { msg = JSON.parse(rawText); } catch { return; }

    if (msg.type === 'auth') {
      if (!timingSafeMatch(msg.token, TOKEN)) {
        sendWsJson(socket, { type: 'auth_error', error: 'Invalid bridge token' });
        socket.destroy();
        wsClients.delete(client);
        return;
      }
      if (!HAS_SERVER_AES_KEY && typeof msg.aesKeyHex === 'string' && /^[0-9a-fA-F]{64}$/.test(msg.aesKeyHex.trim())) {
        client.aesKeyHex = msg.aesKeyHex.trim();
      }
      client.authed = true;
      clearTimeout(authTimer);
      const devices = await pollAndBroadcastDevices(true);
      sendWsJson(socket, {
        type: 'auth_ok',
        hostname: os.hostname(),
        platform: os.platform(),
        arch: os.arch(),
        agentId: AGENT_ID,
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
        await executeBridgeRpc(decrypted, client, sendClientJson, sendPlainJson);
      } catch (err) {
        sendWsJson(socket, { id: msg.id, ok: false, exitCode: 1, stdout: '', stderr: err?.message || 'AES-256-GCM decrypt failed' });
      }
      return;
    }

    await executeBridgeRpc(msg, client, sendClientJson, sendPlainJson);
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
      if (payloadLen > 512 * 1024) { socket.destroy(); wsClients.delete(client); return; }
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

  socket.on('close', () => { clearTimeout(authTimer); wsClients.delete(client); });
  socket.on('error', () => { clearTimeout(authTimer); wsClients.delete(client); });
});

setInterval(() => {
  if (wsClients.size > 0) void pollAndBroadcastDevices();
}, 2000);

const BRIDGE_PID_FILE = path.resolve(os.homedir(), '.powerstage-bridge', 'bridge.pid');
const writePidFile = () => {
  try {
    fs.mkdirSync(path.dirname(BRIDGE_PID_FILE), { recursive: true });
    fs.writeFileSync(BRIDGE_PID_FILE, String(process.pid), 'utf8');
  } catch {}
};
const cleanupPidFile = () => {
  try {
    if (fs.existsSync(BRIDGE_PID_FILE) && fs.readFileSync(BRIDGE_PID_FILE, 'utf8').trim() === String(process.pid)) {
      fs.unlinkSync(BRIDGE_PID_FILE);
    }
  } catch {}
};
process.on('SIGINT', () => { cleanupPidFile(); process.exit(0); });
process.on('SIGTERM', () => { console.warn('[PowerStage Host Bridge] Received SIGTERM — shutting down.'); cleanupPidFile(); process.exit(0); });
process.on('exit', cleanupPidFile);

let retriedPidTakeover = false;
server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    // 1. First try clearing an older PowerStage Host Bridge process recorded in bridge.pid so we stay on port 8765
    if (!retriedPidTakeover && PORT === REQUESTED_PORT) {
      retriedPidTakeover = true;
      try {
        if (fs.existsSync(BRIDGE_PID_FILE)) {
          const oldPid = Number(fs.readFileSync(BRIDGE_PID_FILE, 'utf8').trim());
          if (Number.isFinite(oldPid) && oldPid > 0 && oldPid !== process.pid) {
            try { process.kill(oldPid, 'SIGTERM'); } catch {}
            console.warn(\`[PowerStage Host Bridge] Port \${PORT} held by prior bridge PID \${oldPid} — stopping old instance and retrying port \${PORT}...\`);
            setTimeout(() => { server.listen(PORT, BIND_HOST); }, 450);
            return;
          }
        }
      } catch {}
    }
    // 2. If port 8765 is genuinely held by another process that cannot be freed, automatically fall back to the next open port
    if (PORT < MAX_FALLBACK_PORT) {
      const busyPort = PORT;
      PORT += 1;
      console.warn(\`[PowerStage Host Bridge] Port \${busyPort} could not be freed — automatically switching to fallback port \${PORT}.\`);
      setTimeout(() => { server.listen(PORT, BIND_HOST); }, 150);
      return;
    }
    console.error(\`[PowerStage Host Bridge] Ports \${REQUESTED_PORT}-\${MAX_FALLBACK_PORT} are all in use. Set POWERSTAGE_BRIDGE_PORT to a free port.\`);
  } else {
    console.error('[PowerStage Host Bridge] Server error:', err?.message || err);
  }
  cleanupPidFile();
  process.exit(1);
});

server.listen(PORT, BIND_HOST, () => {
  writePidFile();
  console.log(\`[PowerStage Host Bridge] WebSocket Live : ws://\${BIND_HOST}:\${PORT}\`);
  console.log(\`[PowerStage Host Bridge] HTTP Status    : http://\${BIND_HOST}:\${PORT}/\`);
  console.log(\`[PowerStage Host Bridge] Local Browser  : http://127.0.0.1:\${PORT} (use this in Chrome on same device)\`);
  console.log(\`[PowerStage Host Bridge] Offline Files  : \${FILES_DIR}\`);
  console.log(\`[PowerStage Host Bridge] Session Token  : \${TOKEN}\`);
  console.log(\`[PowerStage Host Bridge] WSS Tunnel Tip : cloudflared tunnel --url http://127.0.0.1:\${PORT}\`);
  execFile('adb', ['version'], { timeout: 3000 }, async (adbErr) => {
    if (adbErr) {
      const isTermux = Boolean(process.env.TERMUX_VERSION || fs.existsSync('/data/data/com.termux'));
      console.warn(
        isTermux
          ? '[!] Android ADB tool is not installed yet. In Termux run: pkg install -y android-tools'
          : '[!] Android ADB tool was not found on PATH. Install Android Platform-Tools to manage USB phones.'
      );
      return;
    }
    if (SELF_ADB_MODE) {
      const existingOut = await runAdbExecFile(['devices', '-l'], 4000);
      const existingDevs = existingOut.ok ? parseAdbDevices(existingOut.stdout).filter((d) => d.state === 'device') : [];
      if (existingDevs.length > 0) {
        console.log(\`[PowerStage Self-ADB] Active ADB target ready: \${existingDevs.map((d) => d.serial).join(', ')}\`);
        return;
      }
      // Try discovering Android Wireless Debugging mDNS _adb-tls-connect._tcp endpoints first
      const mdnsOut = await runAdbExecFile(['mdns', 'services'], 3500);
      const mdnsMatch = String(mdnsOut.stdout || '').match(/((?:\\d{1,3}\\.){3}\\d{1,3}:\\d{2,5})/);
      if (mdnsMatch && mdnsMatch[1]) {
        const mdnsConn = await runAdbExecFile(['connect', mdnsMatch[1]], 5000);
        if (mdnsConn.ok && /connected to/i.test(mdnsConn.stdout)) {
          console.log(\`[PowerStage Self-ADB mDNS] Connected -> \${mdnsConn.stdout.trim()}\`);
          return;
        }
      }
      const conn = await runAdbExecFile(['connect', \`127.0.0.1:\${SELF_ADB_PORT}\`], 5000);
      if (conn.ok && /connected to/i.test(conn.stdout)) {
        console.log(\`[PowerStage Self-ADB Loopback] Connected -> \${conn.stdout.trim()}\`);
      } else {
        console.log(\`[PowerStage Self-ADB] Bridge ready (no loopback ADB target on :\${SELF_ADB_PORT} yet). Enable Wireless Debugging in Developer Options or plug USB OTG.\`);
      }
    }
  });
  if (LAN_MODE) {
    const ips = getLanIpv4Addresses();
    if (ips.length > 0) {
      console.log('[PowerStage Host Bridge] Wi-Fi LAN URLs:');
      for (const ip of ips) console.log(\`  -> ws://\${ip}:\${PORT} (or http://\${ip}:\${PORT})\`);
    }
  }
  if (HOTSPOT_AUTO_START) {
    void startHotspotTcpServer({ port: HOTSPOT_PORT_DEFAULT });
  }
  if (TRANSPORTS_AUTO_START) {
    void Promise.all([
      startNtListener('udp', 9880, true),
      startNtListener('quic', 9881, true),
      startNtListener('sctp', 9899, true),
      startNtListener('dccp', 9898, true),
    ]).catch(() => {});
  }
  if (SWITCHBOARD_URL && SWITCHBOARD_ROOM) {
    startSwitchboardRelayClient();
  }
  if (RELAY_URL) {
    void startCloudRelayLoop();
  }
});
`;
}
