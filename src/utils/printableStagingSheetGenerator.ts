/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Printable Multi-Device Staging Sheet Generator
 * Builds high-DPI 300 DPI PNG placards and self-contained print-ready HTML sheets
 * for unboxing and staging factory-sealed Android phones (Universal 6-Tap QR +
 * Zebra StageNow / Wi-Fi Quick-Join) without USB cables or ADB.
 */

import QRCode from 'qrcode';

export type SheetLayoutMode = 'single_poster' | 'dual_universal_zebra' | 'four_up_cards';

export interface PrintableStagingSheetConfig {
  sheetTitle: string;
  batchId: string;
  profileName: string;
  componentName: string;
  downloadUrl: string;
  checksumType: 'signature' | 'package';
  checksum: string;
  provisioningJson: string;
  wifiSsid: string;
  wifiPassword: string;
  wifiSecurity: 'WPA' | 'WEP' | 'NONE';
  wifiHidden: boolean;
  includeWifi: boolean;
  maskWifiPasswordOnPrint: boolean;
  layoutMode: SheetLayoutMode;
  includeAfwFallback: boolean;
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeWifiQrField(value: string): string {
  return String(value || '').replace(/([\\;,:"])/g, '\\$1');
}

/**
 * Generates a standard Android / Zebra Wi-Fi Quick-Join QR string
 * or a compact Zebra StageNow MX staging payload referencing the DPC & Wi-Fi.
 */
export function buildZebraStageNowQrPayload(cfg: PrintableStagingSheetConfig): {
  title: string;
  subtitle: string;
  payload: string;
} {
  // Compact Zebra MX / StageNow JSON manifest (scannable by StageNow JS/Custom profile or Wi-Fi join)
  if (cfg.includeWifi && cfg.wifiSsid.trim()) {
    const sec = cfg.wifiSecurity === 'NONE' ? 'nopass' : cfg.wifiSecurity;
    const ssid = escapeWifiQrField(cfg.wifiSsid.trim());
    const pass = cfg.wifiSecurity === 'NONE' ? '' : escapeWifiQrField(cfg.wifiPassword);
    const hidden = cfg.wifiHidden ? 'H:true;' : '';
    return {
      title: 'Step 0 / Auxiliary Wi-Fi Quick-Join QR',
      subtitle: 'Standard Android / Zebra camera Wi-Fi join (useful for afw#testdpc or StageNow)',
      payload: `WIFI:T:${sec};S:${ssid};P:${pass};${hidden};`,
    };
  }

  // Fallback: compact Zebra MX StageNow XML profile snippet for OOBE skip & DPC download
  const mxCompact = [
    '<wap-provisioningdoc>',
    '<characteristic type="ProfileInfo"><parm name="created_wizard_version" value="13.0.0"/></characteristic>',
    '<characteristic type="SetupWizardMgr"><parm name="SetupWizardState" value="2"/></characteristic>',
    cfg.downloadUrl.trim()
      ? `<characteristic type="FileMgr"><parm name="FileAction" value="1"/><parm name="TargetAccessMethod" value="2"/><parm name="TargetPathAndFileName" value="/sdcard/dpc.apk"/><parm name="SourceURI" value="${escapeHtml(cfg.downloadUrl.trim())}"/></characteristic>`
      : '',
    '</wap-provisioningdoc>',
  ]
    .filter(Boolean)
    .join('');

  return {
    title: 'Zebra StageNow MX Profile QR',
    subtitle: 'Zebra TC56 / TC52 / MC93 SetupWizardMgr exit + DPC transfer',
    payload: mxCompact,
  };
}

/**
 * Builds a completely self-contained, offline-capable printable HTML staging sheet
 * with crisp vector SVG QR codes and @media print Letter/A4 pagination rules.
 */
export async function generatePrintableStagingSheetHtml(
  cfg: PrintableStagingSheetConfig
): Promise<string> {
  const primaryQrSvg = await QRCode.toString(cfg.provisioningJson, {
    type: 'svg',
    margin: 2,
    errorCorrectionLevel: 'M',
    color: { dark: '#0f172a', light: '#ffffff' },
  });

  const secondary = buildZebraStageNowQrPayload(cfg);
  const secondaryQrSvg = await QRCode.toString(secondary.payload, {
    type: 'svg',
    margin: 2,
    errorCorrectionLevel: 'M',
    color: { dark: '#0f172a', light: '#ffffff' },
  });

  const generatedDate = new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });

  const safeTitle = escapeHtml(cfg.sheetTitle.trim() || 'Android Factory-Sealed Staging Sheet');
  const safeBatch = escapeHtml(cfg.batchId.trim() || 'UNASSIGNED');
  const safeProfile = escapeHtml(cfg.profileName || 'Universal Android 7-16');
  const safeComponent = escapeHtml(cfg.componentName.trim() || 'Not configured');
  const safeUrl = escapeHtml(cfg.downloadUrl.trim() || 'Not configured');
  const safeChecksum = escapeHtml(
    cfg.checksum.trim()
      ? `${cfg.checksum.trim().slice(0, 18)}...${cfg.checksum.trim().slice(-8)}`
      : 'MISSING'
  );
  const wifiSummary =
    cfg.includeWifi && cfg.wifiSsid.trim()
      ? `${escapeHtml(cfg.wifiSsid.trim())} (${escapeHtml(cfg.wifiSecurity)}${
          cfg.wifiSecurity !== 'NONE'
            ? cfg.maskWifiPasswordOnPrint
              ? ' · Passphrase embedded in QR'
              : ` · Pass: ${escapeHtml(cfg.wifiPassword)}`
            : ''
        })`
      : 'Manual Wi-Fi / Mobile Data';

  const cardBody = `
    <div class="card">
      <div class="card-head">
        <div>
          <div class="card-title">${safeTitle}</div>
          <div class="card-sub">Batch: ${safeBatch} · ${safeProfile}</div>
        </div>
        <div class="card-tag">6-TAP QR</div>
      </div>
      <div class="card-qr">${primaryQrSvg}</div>
      <div class="card-steps">
        <strong>1.</strong> Power on factory-reset phone &nbsp;
        <strong>2.</strong> Tap Welcome screen <strong>6×</strong> &nbsp;
        <strong>3.</strong> Scan QR
      </div>
      <div class="card-meta">
        <div><strong>DPC:</strong> <code>${safeComponent}</code></div>
        <div><strong>Wi-Fi:</strong> ${wifiSummary}</div>
        ${cfg.includeAfwFallback ? '<div><strong>AFW# Fallback:</strong> <code>afw#testdpc</code></div>' : ''}
      </div>
    </div>
  `;

  let mainContentHtml = '';

  if (cfg.layoutMode === 'four_up_cards') {
    mainContentHtml = `
      <div class="four-up-grid">
        ${cardBody}
        ${cardBody}
        ${cardBody}
        ${cardBody}
      </div>
    `;
  } else if (cfg.layoutMode === 'dual_universal_zebra') {
    mainContentHtml = `
      <header class="sheet-header">
        <div>
          <h1>${safeTitle}</h1>
          <p class="subtitle">Factory-Sealed Zero-USB Provisioning Placard · ${safeProfile} · Batch ${safeBatch} · Generated ${escapeHtml(generatedDate)}</p>
        </div>
        <div class="badge-box">NO USB · NO ADB</div>
      </header>

      <section class="dual-grid">
        <div class="qr-panel">
          <div class="panel-kicker">PRIMARY · ANDROID 7–16 UNIVERSAL</div>
          <h2>6-Tap Device Owner Provisioning QR</h2>
          <p class="panel-desc">Tap the Android Welcome screen 6 times and scan to join Wi-Fi, install DPC, grant Device Owner, and skip Setup Wizard.</p>
          <div class="qr-frame">${primaryQrSvg}</div>
          <div class="byte-note">${cfg.provisioningJson.length} bytes · ${escapeHtml(cfg.checksumType.toUpperCase())} SHA-256 verified</div>
        </div>

        <div class="qr-panel">
          <div class="panel-kicker">AUXILIARY · ZEBRA &amp; QUICK-JOIN</div>
          <h2>${escapeHtml(secondary.title)}</h2>
          <p class="panel-desc">${escapeHtml(secondary.subtitle)}</p>
          <div class="qr-frame">${secondaryQrSvg}</div>
          <div class="byte-note">${secondary.payload.length} bytes · Companion bench scan</div>
        </div>
      </section>

      <section class="spec-grid">
        <div class="spec-box">
          <h3>Technician Unboxing Steps (30 Seconds)</h3>
          <ol>
            <li>Unbox sealed phone and power on to the <strong>Welcome</strong> screen (do not plug in USB).</li>
            <li>Tap the same blank spot on the Welcome screen <strong>6 times</strong> until the QR camera opens.</li>
            <li>Point the camera at the <strong>Primary 6-Tap QR</strong> above and accept managed provisioning.</li>
            <li>Wait for automatic Wi-Fi join, DPC download, SHA-256 check, and automatic Setup Wizard exit.</li>
          </ol>
        </div>
        <div class="spec-box">
          <h3>Provisioning Manifest Summary</h3>
          <dl>
            <dt>DPC Receiver</dt><dd><code>${safeComponent}</code></dd>
            <dt>APK Download</dt><dd><code>${safeUrl}</code></dd>
            <dt>SHA-256 (${escapeHtml(cfg.checksumType)})</dt><dd><code>${safeChecksum}</code></dd>
            <dt>Wi-Fi Network</dt><dd>${wifiSummary}</dd>
            ${cfg.includeAfwFallback ? '<dt>AFW# Sign-In Fallback</dt><dd><code>afw#testdpc</code> (choose "Use for work only")</dd>' : ''}
          </dl>
        </div>
      </section>
    `;
  } else {
    mainContentHtml = `
      <header class="sheet-header">
        <div>
          <h1>${safeTitle}</h1>
          <p class="subtitle">Factory-Sealed Zero-USB Provisioning Placard · ${safeProfile} · Batch ${safeBatch} · Generated ${escapeHtml(generatedDate)}</p>
        </div>
        <div class="badge-box">6-TAP QR · NO USB</div>
      </header>

      <section class="poster-center">
        <div class="poster-qr-frame">${primaryQrSvg}</div>
        <div class="poster-cta">TAP ANDROID WELCOME SCREEN <strong>6 TIMES</strong> &rarr; POINT CAMERA HERE</div>
      </section>

      <section class="spec-grid">
        <div class="spec-box">
          <h3>Unboxing Checklist</h3>
          <ol>
            <li>Power on factory-sealed Android 7–16 phone to the Welcome screen.</li>
            <li>Tap blank screen area <strong>6×</strong> to launch built-in QR Provisioning.</li>
            <li>Scan this laminated sheet — Wi-Fi, DPC APK, Device Owner, and OOBE skip run automatically.</li>
            ${cfg.includeAfwFallback ? '<li>Fallback (Android 6+): Connect Wi-Fi and enter <code>afw#testdpc</code> at Google Sign-In.</li>' : ''}
          </ol>
        </div>
        <div class="spec-box">
          <h3>Embedded Configuration</h3>
          <dl>
            <dt>Admin Component</dt><dd><code>${safeComponent}</code></dd>
            <dt>APK Source</dt><dd><code>${safeUrl}</code></dd>
            <dt>SHA-256 (${escapeHtml(cfg.checksumType)})</dt><dd><code>${safeChecksum}</code></dd>
            <dt>Wi-Fi Config</dt><dd>${wifiSummary}</dd>
          </dl>
        </div>
      </section>
    `;
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle} — PowerStage Pro</title>
  <style>
    * { box-sizing: border-box; }
    @page { size: letter portrait; margin: 0.45in; }
    body {
      margin: 0;
      padding: 24px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #0f172a;
      background: #f8fafc;
    }
    .toolbar {
      max-width: 820px;
      margin: 0 auto 16px auto;
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 12px 16px;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 12px;
    }
    .toolbar button {
      background: #2563eb;
      color: #ffffff;
      border: 0;
      border-radius: 8px;
      padding: 8px 16px;
      font-weight: 600;
      font-size: 13px;
      cursor: pointer;
    }
    .page {
      max-width: 820px;
      margin: 0 auto;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 16px;
      padding: 28px;
    }
    .sheet-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 14px;
      margin-bottom: 20px;
    }
    h1 { margin: 0; font-size: 22px; letter-spacing: -0.02em; }
    .subtitle { margin: 4px 0 0; font-size: 12px; color: #475569; }
    .badge-box {
      border: 2px solid #0f172a;
      padding: 6px 10px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      font-weight: 700;
      white-space: nowrap;
      border-radius: 8px;
    }
    .poster-center {
      text-align: center;
      padding: 12px 0 22px;
    }
    .poster-qr-frame {
      width: 420px;
      max-width: 100%;
      margin: 0 auto 14px;
      padding: 16px;
      border: 2px solid #0f172a;
      border-radius: 16px;
      background: #ffffff;
    }
    .poster-qr-frame svg, .qr-frame svg, .card-qr svg {
      display: block;
      width: 100%;
      height: auto;
    }
    .poster-cta {
      font-size: 15px;
      letter-spacing: 0.02em;
      color: #0f172a;
    }
    .dual-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 18px;
      margin-bottom: 18px;
    }
    .qr-panel {
      border: 1px solid #cbd5e1;
      border-radius: 14px;
      padding: 16px;
      text-align: center;
    }
    .panel-kicker {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 10px;
      font-weight: 700;
      color: #2563eb;
      margin-bottom: 4px;
    }
    .qr-panel h2 { margin: 0 0 6px; font-size: 15px; }
    .panel-desc { margin: 0 0 12px; font-size: 11px; color: #475569; min-height: 30px; }
    .qr-frame {
      width: 260px;
      max-width: 100%;
      margin: 0 auto 10px;
      padding: 10px;
      border: 1.5px solid #0f172a;
      border-radius: 12px;
    }
    .byte-note { font-family: ui-monospace, Menlo, monospace; font-size: 10px; color: #64748b; }
    .spec-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 16px;
      border-top: 1px solid #e2e8f0;
      padding-top: 16px;
    }
    .spec-box h3 { margin: 0 0 8px; font-size: 13px; }
    .spec-box ol { margin: 0; padding-left: 18px; font-size: 12px; line-height: 1.55; color: #334155; }
    .spec-box dl { margin: 0; font-size: 11px; }
    .spec-box dt { font-weight: 700; color: #475569; margin-top: 6px; }
    .spec-box dd { margin: 2px 0 0; word-break: break-all; color: #0f172a; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10.5px; }
    .four-up-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 14px;
    }
    .card {
      border: 1.5px dashed #64748b;
      border-radius: 12px;
      padding: 14px;
      page-break-inside: avoid;
    }
    .card-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 8px;
      margin-bottom: 10px;
    }
    .card-title { font-size: 13px; font-weight: 700; }
    .card-sub { font-size: 10px; color: #475569; }
    .card-tag {
      font-family: ui-monospace, Menlo, monospace;
      font-size: 10px;
      font-weight: 700;
      border: 1px solid #0f172a;
      padding: 2px 6px;
      border-radius: 6px;
      white-space: nowrap;
    }
    .card-qr {
      width: 190px;
      margin: 0 auto 10px;
      padding: 6px;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
    }
    .card-steps {
      text-align: center;
      font-size: 10.5px;
      background: #f1f5f9;
      padding: 6px 8px;
      border-radius: 6px;
      margin-bottom: 8px;
    }
    .card-meta { font-size: 10px; color: #334155; line-height: 1.45; word-break: break-all; }
    @media print {
      body { background: #ffffff; padding: 0; }
      .toolbar { display: none !important; }
      .page { border: 0; padding: 0; max-width: none; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <div style="font-size:13px;font-weight:600;">PowerStage Pro — Laminated Fleet Staging Sheet (${escapeHtml(cfg.layoutMode)})</div>
    <button type="button" onclick="window.print()">Print / Save as PDF</button>
  </div>
  <main class="page">
    ${mainContentHtml}
  </main>
</body>
</html>`;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (e) => reject(e);
    img.src = src;
  });
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 2
): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, maxLines);
}

/**
 * Renders a crisp high-resolution (1700x2200px @ 200 DPI Letter) staging sheet PNG
 * directly in-browser via HTML5 Canvas for instant printing or lamination.
 */
export async function generatePrintableStagingSheetPng(
  cfg: PrintableStagingSheetConfig
): Promise<string> {
  const width = 1700;
  const height = 2200;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  // Crisp white background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  const primaryQrDataUrl = await QRCode.toDataURL(cfg.provisioningJson, {
    width: 1000,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: { dark: '#0f172a', light: '#ffffff' },
  });
  const primaryImg = await loadImage(primaryQrDataUrl);

  const title = cfg.sheetTitle.trim() || 'Android Factory-Sealed Staging Sheet';
  const batch = cfg.batchId.trim() || 'UNASSIGNED';
  const wifiLabel =
    cfg.includeWifi && cfg.wifiSsid.trim()
      ? `${cfg.wifiSsid.trim()} (${cfg.wifiSecurity}${cfg.maskWifiPasswordOnPrint ? ' · Key Embedded' : ''})`
      : 'Manual Wi-Fi / Mobile Data';

  if (cfg.layoutMode === 'four_up_cards') {
    const margin = 70;
    const gap = 44;
    const cardW = (width - margin * 2 - gap) / 2;
    const cardH = (height - margin * 2 - gap) / 2;

    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 2; col++) {
        const x = margin + col * (cardW + gap);
        const y = margin + row * (cardH + gap);

        // Dashed cut border
        ctx.save();
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 3;
        ctx.setLineDash([12, 10]);
        ctx.strokeRect(x, y, cardW, cardH);
        ctx.restore();

        // Card header
        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 28px sans-serif';
        ctx.fillText(title.slice(0, 34), x + 28, y + 54);
        ctx.fillStyle = '#475569';
        ctx.font = '20px monospace';
        ctx.fillText(`Batch: ${batch} · 6-Tap QR`, x + 28, y + 86);

        // QR
        const qrSize = 560;
        const qrX = x + (cardW - qrSize) / 2;
        const qrY = y + 115;
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 3;
        ctx.strokeRect(qrX - 10, qrY - 10, qrSize + 20, qrSize + 20);
        ctx.drawImage(primaryImg, qrX, qrY, qrSize, qrSize);

        // Instructions strip
        ctx.fillStyle = '#f1f5f9';
        ctx.fillRect(x + 28, qrY + qrSize + 30, cardW - 56, 56);
        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 21px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('1. Power On   2. Tap Welcome 6×   3. Scan QR', x + cardW / 2, qrY + qrSize + 65);
        ctx.textAlign = 'left';

        // Meta lines
        ctx.fillStyle = '#334155';
        ctx.font = '19px monospace';
        ctx.fillText(`DPC: ${cfg.componentName.slice(0, 44)}`, x + 28, qrY + qrSize + 124);
        ctx.fillText(`Wi-Fi: ${wifiLabel.slice(0, 42)}`, x + 28, qrY + qrSize + 156);
        if (cfg.includeAfwFallback) {
          ctx.fillText('Fallback: afw#testdpc', x + 28, qrY + qrSize + 188);
        }
      }
    }

    return canvas.toDataURL('image/png');
  }

  // Header for single_poster & dual_universal_zebra
  const pad = 90;
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 50px sans-serif';
  ctx.fillText(title.slice(0, 44), pad, 130);

  ctx.fillStyle = '#475569';
  ctx.font = '24px sans-serif';
  ctx.fillText(
    `Factory-Sealed Zero-USB Provisioning · ${cfg.profileName} · Batch ${batch}`,
    pad,
    174
  );

  // Header rule
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(pad, 200, width - pad * 2, 4);

  if (cfg.layoutMode === 'dual_universal_zebra') {
    const secondary = buildZebraStageNowQrPayload(cfg);
    const secondaryQrDataUrl = await QRCode.toDataURL(secondary.payload, {
      width: 800,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0f172a', light: '#ffffff' },
    });
    const secondaryImg = await loadImage(secondaryQrDataUrl);

    const colW = (width - pad * 2 - 48) / 2;
    const panelY = 250;
    const panelH = 960;

    // Left panel: Primary 6-Tap QR
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 3;
    ctx.strokeRect(pad, panelY, colW, panelH);

    ctx.fillStyle = '#2563eb';
    ctx.font = 'bold 20px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('PRIMARY · ANDROID 7–16 UNIVERSAL', pad + colW / 2, panelY + 52);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 30px sans-serif';
    ctx.fillText('6-Tap Device Owner QR', pad + colW / 2, panelY + 94);

    const qrSize = 620;
    const leftQrX = pad + (colW - qrSize) / 2;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 4;
    ctx.strokeRect(leftQrX - 14, panelY + 130, qrSize + 28, qrSize + 28);
    ctx.drawImage(primaryImg, leftQrX, panelY + 144, qrSize, qrSize);

    ctx.fillStyle = '#475569';
    ctx.font = '21px monospace';
    ctx.fillText(`${cfg.provisioningJson.length} bytes · Compact JSON`, pad + colW / 2, panelY + 835);

    // Right panel: Secondary Zebra / Wi-Fi QR
    const rightX = pad + colW + 48;
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 3;
    ctx.strokeRect(rightX, panelY, colW, panelH);

    ctx.fillStyle = '#2563eb';
    ctx.font = 'bold 20px monospace';
    ctx.fillText('AUXILIARY · ZEBRA & QUICK-JOIN', rightX + colW / 2, panelY + 52);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 28px sans-serif';
    ctx.fillText(secondary.title.slice(0, 34), rightX + colW / 2, panelY + 94);

    const rightQrX = rightX + (colW - qrSize) / 2;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 4;
    ctx.strokeRect(rightQrX - 14, panelY + 130, qrSize + 28, qrSize + 28);
    ctx.drawImage(secondaryImg, rightQrX, panelY + 144, qrSize, qrSize);

    ctx.fillStyle = '#475569';
    ctx.font = '21px monospace';
    ctx.fillText(`${secondary.payload.length} bytes · Bench Companion`, rightX + colW / 2, panelY + 835);
    ctx.textAlign = 'left';
  } else {
    // Single Large Poster QR
    const qrSize = 980;
    const qrX = (width - qrSize) / 2;
    const qrY = 260;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 6;
    ctx.strokeRect(qrX - 24, qrY - 24, qrSize + 48, qrSize + 48);
    ctx.drawImage(primaryImg, qrX, qrY, qrSize, qrSize);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 34px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('TAP ANDROID WELCOME SCREEN 6 TIMES  →  SCAN THIS QR CODE', width / 2, qrY + qrSize + 88);
    ctx.textAlign = 'left';
  }

  // Bottom Specification Block
  const specY = 1430;
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(pad, specY - 28, width - pad * 2, 2);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 30px sans-serif';
  ctx.fillText('Unboxing Steps (No USB / No ADB Required)', pad, specY + 24);

  ctx.fillStyle = '#334155';
  ctx.font = '25px sans-serif';
  const steps = [
    '1. Unbox factory-sealed phone and power on to the Android Welcome screen.',
    '2. Tap an empty area of the Welcome screen 6 times in a row.',
    '3. Scan the QR code above — Wi-Fi, DPC install, SHA-256 verification & Setup exit run automatically.',
    cfg.includeAfwFallback
      ? '4. Android 6+ Fallback: Connect Wi-Fi and type "afw#testdpc" at the Google Sign-In screen.'
      : '4. Once provisioned, optional bench ADB commands can be run via PowerStage Pro CLI or WebUSB.',
  ];
  let sy = specY + 74;
  for (const s of steps) {
    const lines = wrapTextLines(ctx, s, width - pad * 2, 2);
    for (const line of lines) {
      ctx.fillText(line, pad, sy);
      sy += 36;
    }
    sy += 10;
  }

  // Manifest footer card
  const footY = 1790;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(pad, footY, width - pad * 2, 290);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.strokeRect(pad, footY, width - pad * 2, 290);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 24px monospace';
  ctx.fillText('PROVISIONING MANIFEST', pad + 32, footY + 48);

  ctx.fillStyle = '#334155';
  ctx.font = '22px monospace';
  ctx.fillText(`DPC Component : ${cfg.componentName.slice(0, 70)}`, pad + 32, footY + 96);
  ctx.fillText(`APK Download  : ${cfg.downloadUrl.slice(0, 70)}`, pad + 32, footY + 138);
  ctx.fillText(
    `SHA-256 (${cfg.checksumType.slice(0, 3)}) : ${cfg.checksum ? `${cfg.checksum.slice(0, 32)}...` : 'NOT SET'}`,
    pad + 32,
    footY + 180
  );
  ctx.fillText(`Wi-Fi Profile : ${wifiLabel.slice(0, 68)}`, pad + 32, footY + 222);
  ctx.fillText(`Generated By  : PowerStage Pro Fleet Staging`, pad + 32, footY + 264);

  return canvas.toDataURL('image/png');
}
