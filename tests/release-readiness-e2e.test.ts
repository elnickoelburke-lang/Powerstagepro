/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  isPrivateOrReservedIp,
  signWebhookPayloadHmac,
  validateWebhookTargetUrl,
  verifyWebhookPayloadHmac,
} from '../server/fleetWebhookEngine';
import { attachWsSwitchboard } from '../server/wsSwitchboard';
import {
  buildComplianceEvidencePack,
  renderComplianceEvidenceDossierHtml,
} from '../src/utils/complianceEvidencePack';

function connectRawWs(port: number): Promise<{
  sendJson: (obj: unknown) => void;
  nextMessage: (predicate?: (msg: any) => boolean, timeoutMs?: number) => Promise<any>;
  close: () => void;
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/switchboard`);
    const queue: any[] = [];
    const waiters: Array<{ predicate?: (m: any) => boolean; resolve: (m: any) => void }> = [];

    const flush = (msg: any) => {
      for (let i = 0; i < waiters.length; i++) {
        const w = waiters[i];
        if (!w.predicate || w.predicate(msg)) {
          waiters.splice(i, 1);
          w.resolve(msg);
          return;
        }
      }
      queue.push(msg);
    };

    ws.addEventListener('message', (evt) => {
      try {
        flush(JSON.parse(String(evt.data)));
      } catch {
        // ignore non-JSON
      }
    });

    ws.addEventListener('open', () => {
      resolve({
        sendJson: (obj) => ws.send(JSON.stringify(obj)),
        nextMessage: (predicate, timeoutMs = 3000) =>
          new Promise((resMsg, rejMsg) => {
            const existingIdx = queue.findIndex((m) => !predicate || predicate(m));
            if (existingIdx !== -1) {
              resMsg(queue.splice(existingIdx, 1)[0]);
              return;
            }
            const timer = setTimeout(() => rejMsg(new Error('Timed out waiting for WS message')), timeoutMs);
            waiters.push({
              predicate,
              resolve: (m) => {
                clearTimeout(timer);
                resMsg(m);
              },
            });
          }),
        close: () => {
          try {
            ws.close();
          } catch {
            // ignore
          }
        },
      });
    });

    ws.addEventListener('error', (err) => {
      reject(err);
    });
  });
}

test('Outbound Webhook engine enforces strict HTTPS and blocks private/loopback/metadata SSRF targets', () => {
  const blockedUrls = [
    'http://hooks.slack.com/services/T000/B000/XXX',
    'https://localhost/hook',
    'https://127.0.0.1/hook',
    'https://169.254.169.254/latest/meta-data/',
    'https://10.0.0.5/internal',
    'https://172.16.4.12/internal',
    'https://192.168.1.10/internal',
    'https://[::1]/hook',
    'https://metadata.google.internal/computeMetadata/v1/',
    'https://user:pass@hooks.slack.com/services/test',
    'javascript:alert(1)',
  ];

  for (const url of blockedUrls) {
    const check = validateWebhookTargetUrl(url);
    assert.equal(check.valid, false, `Expected SSRF URL to be blocked: ${url}`);
  }

  assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);

  const allowed = validateWebhookTargetUrl('https://hooks.slack.com/services/T01/B02/SECRET');
  assert.equal(allowed.valid, true);
});

test('Outbound Webhook HMAC-SHA256 signing and timing-safe verification', () => {
  const secret = 'whsec_test_99118822';
  const body = JSON.stringify({ event: 'certificate.signed', certificateId: 'PS-CERT-1' });
  const sig = signWebhookPayloadHmac(secret, body);
  assert.match(sig, /^sha256=[a-f0-9]{64}$/);
  assert.equal(verifyWebhookPayloadHmac(secret, body, sig), true);
  assert.equal(verifyWebhookPayloadHmac(secret, body + ' ', sig), false);
  assert.equal(verifyWebhookPayloadHmac('wrong-secret', body, sig), false);
});

test('Real-time WebSocket Multi-Bench Fleet Hub broadcasts station presence, events, and disconnect cleanup', async () => {
  const server = http.createServer();
  const hub = attachWsSwitchboard(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');

  const clientA = await connectRawWs(addr.port);
  const clientB = await connectRawWs(addr.port);

  try {
    clientA.sendJson({ type: 'fleet:subscribe' });
    const snapA = await clientA.nextMessage((m) => m.type === 'fleet:snapshot');
    assert.equal(snapA.type, 'fleet:snapshot');

    clientB.sendJson({ type: 'fleet:subscribe' });
    await clientB.nextMessage((m) => m.type === 'fleet:snapshot');

    clientA.sendJson({
      type: 'fleet:station_heartbeat',
      stationId: 'bench_alpha_01',
      stationName: 'Depot Bench Alpha',
      technician: 'Alex',
      activeProfile: 'Samsung Galaxy S24',
      usbEndpoints: 4,
      unitsToday: 18,
      status: 'active',
      transports: ['WebUSB'],
    });

    const upsertB = await clientB.nextMessage(
      (m) => m.type === 'fleet:station_upsert' && m.station?.stationId === 'bench_alpha_01'
    );
    assert.equal(upsertB.station.usbEndpoints, 4);
    assert.equal(hub.getFleetSnapshot().stations.length, 1);

    hub.broadcastFleetEvent({
      eventType: 'certificate.signed',
      severity: 'info',
      stationName: 'PowerStage Server',
      summary: 'Signed PS-CERT-TEST-1',
    });
    const evtB = await clientB.nextMessage(
      (m) => m.type === 'fleet:event' && m.event?.eventType === 'certificate.signed'
    );
    assert.match(evtB.event.summary, /PS-CERT-TEST-1/);

    clientA.close();
    const removedB = await clientB.nextMessage((m) => m.type === 'fleet:station_removed');
    assert.equal(removedB.stationId, 'bench_alpha_01');
  } finally {
    clientA.close();
    clientB.close();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Compliance Evidence Pack computes SHA-256 manifest digest and escapes untrusted HTML in printable dossier', async () => {
  const pack = await buildComplianceEvidencePack({
    certificate: {
      certificateId: 'PS-CERT-20261210-AABBCCDD',
      issuedAtIso: '2026-12-10T23:00:00.000Z',
      kid: 'test-kid-01',
      sha256DigestHex: 'a'.repeat(64),
      signatureBase64Url: 'dGVzdC1zaWc',
      payload: {
        certificateId: 'PS-CERT-20261210-AABBCCDD',
        issuedAtIso: '2026-12-10T23:00:00.000Z',
        organization: 'Acme <script>alert(1)</script> Depot',
        technician: 'Jordan',
        deviceOem: 'Google',
        deviceModel: 'Pixel 9 Pro',
        serialOrImei: 'SN-991122',
        platform: 'android',
        wipeStandard: 'NIST SP 800-88 Rev. 1 Clear / Purge',
        wipeResult: 'PASS',
        qcChecksPassed: ['Display', 'Battery'],
        ownerConsentAttested: true,
        complianceScope: 'Authorized fleet staging only.',
      },
    },
    verifyUrl: 'https://example.com/?verify_cert=PS-CERT-20261210-AABBCCDD',
    signingAuthorityPublicKeyJwk: { kty: 'EC', crv: 'P-256' },
    auditEvents: [],
    hardwareQaSignoffs: [],
  });

  assert.match(pack.manifestSha256Hex, /^[a-f0-9]{64}$/);
  const html = await renderComplianceEvidenceDossierHtml(pack);
  assert.ok(html.includes('<svg'), 'Expected embedded QR SVG in printable HTML dossier');
  assert.equal(html.includes('<script>alert(1)</script>'), false, 'Expected HTML escaping of untrusted org name');
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
});
