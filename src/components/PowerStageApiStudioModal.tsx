/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Play,
  Copy,
  Check,
  Download,
  Server,
  Terminal,
  QrCode,
  ShieldCheck,
  Cpu,
  FileCode2,
  RefreshCw,
  Zap,
} from 'lucide-react';
import { OEMProfile } from '../types';
import {
  generateHostBridgeNodeScript,
  loadHostBridgeConfig,
} from '../utils/dualPlaneCommandBus';
import { downloadBlob } from '../utils/stagingRecipeExporter';
import { getClientAuthHeaders } from '../utils/authHeaders';
import { unifiedSystemStream } from '../utils/unifiedSystemStream';

interface PowerStageApiStudioModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProfile: OEMProfile;
}

type HttpMethod = 'GET' | 'POST';
type SnippetLang = 'curl' | 'node_bash' | 'js' | 'python';
type StudioMode = 'api' | 'cli';

interface ApiEndpointPreset {
  id: string;
  group: 'Instant ADB' | 'Provisioning & Recipes' | 'Catalog & Audit';
  method: HttpMethod;
  path: string;
  title: string;
  description: string;
  defaultBody?: Record<string, unknown>;
}

export const PowerStageApiStudioModal: React.FC<PowerStageApiStudioModalProps> = ({
  isOpen,
  onClose,
  selectedProfile,
}) => {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://localhost:3000';

  const endpoints: ApiEndpointPreset[] = useMemo(
    () => [
      {
        id: 'adb_exec',
        group: 'Instant ADB',
        method: 'POST',
        path: '/api/v1/adb/exec',
        title: 'Instant ADB Exec (Cloud → USB)',
        description:
          'Dispatch a preset (flag_setup_complete, launch_deferred_setup, testdpc_do, getprop_summary) or shell command directly to a linked bench phone.',
        defaultBody: {
          preset: 'getprop_summary',
        },
      },
      {
        id: 'adb_agents',
        group: 'Instant ADB',
        method: 'GET',
        path: '/api/v1/adb/agents',
        title: 'List Online ADB Bench Agents',
        description:
          'Returns all linked Linux and Android Termux bench bridges and their attached USB/Wi-Fi ADB devices.',
      },
      {
        id: 'provisioning_qr',
        group: 'Provisioning & Recipes',
        method: 'POST',
        path: '/api/v1/provisioning/qr',
        title: 'Generate 6-Tap QR Provisioning Payload',
        description:
          'Generates official Android Enterprise Device Owner JSON + high-contrast PNG/SVG QR image on demand.',
        defaultBody: {
          preset: 'testdpc',
          flags: {
            leaveAllSystemAppsEnabled: true,
            skipEncryption: true,
            skipUserSetup: true,
          },
          includeQrImage: true,
          imageFormat: 'png',
        },
      },
      {
        id: 'recipes_adb',
        group: 'Provisioning & Recipes',
        method: 'POST',
        path: '/api/v1/recipes/adb',
        title: 'Build Sanitized ADB Staging Recipe',
        description:
          'Generates structured step-by-step and combined ADB commands tailored to any OEM profile and mode.',
        defaultBody: {
          profileId: selectedProfile.id,
          mode: 'flag_setup_complete',
          grantPowerStagePermissions: false,
        },
      },
      {
        id: 'staging_runs_create',
        group: 'Catalog & Audit',
        method: 'POST',
        path: '/api/v1/staging/runs',
        title: 'Record ECDSA-Signed Staging Run',
        description:
          'Logs a completed device staging run and returns a tamper-evident SHA-256 + ECDSA P-256 signed receipt.',
        defaultBody: {
          deviceSerial: 'ZBR-TC56-00192',
          deviceModel: selectedProfile.name,
          profileId: selectedProfile.id,
          method: 'flag_setup_complete',
          transport: 'WEBUSB_ADB',
          status: 'completed',
          durationMs: 420,
          verificationOutput: 'SETUP=1 PROV=1',
          operator: 'bench-01',
        },
      },
      {
        id: 'profiles_list',
        group: 'Catalog & Audit',
        method: 'GET',
        path: '/api/v1/profiles',
        title: 'List OEM Staging Profiles',
        description:
          'Queries all merged core + registry OEM profiles (supports ?manufacturer=, ?category=, ?search=).',
      },
      {
        id: 'usb_vendors',
        group: 'Catalog & Audit',
        method: 'GET',
        path: '/api/v1/usb/vendors',
        title: 'USB Vendor & Protocol Catalog',
        description:
          'Returns supported USB Vendor IDs including Zebra TC56 (0x05e0 / 0x0a5f), Samsung, Google, and Apple.',
      },
      {
        id: 'health',
        group: 'Catalog & Audit',
        method: 'GET',
        path: '/api/v1/health',
        title: 'API Health & Capabilities',
        description: 'Checks uptime, active AI providers, profile counts, and online ADB bench agents.',
      },
      {
        id: 'server_status',
        group: 'Catalog & Audit',
        method: 'GET',
        path: '/api/v1/server/status',
        title: 'Server Runtime & Signing Authority API',
        description: 'Programmatic server runtime metrics (Node, memory, uptime), ECDSA P-256 authority KID, and 428 safety gate status.',
      },
      {
        id: 'programmatic_contract',
        group: 'Catalog & Audit',
        method: 'GET',
        path: '/api/v1/contract',
        title: '3-Layer Programmatic Interface Contract',
        description: 'Self-describing contract covering REST API (/api/v1/*), Browser SDK (window.PowerStageAPI), and Local Hardware Bridge (:8765).',
      },
      {
        id: 'safety_classify',
        group: 'Instant ADB',
        method: 'POST',
        path: '/api/v1/safety/classify',
        title: 'Hardware Safety Risk Classifier',
        description: 'Evaluates any ADB/Fastboot/shell command before execution and returns risk level, preflight checks, and rollback command.',
        defaultBody: {
          command: 'fastboot flash boot boot.img',
          plane: 'fastboot',
        },
      },
      {
        id: 'recovery_diagnose',
        group: 'Instant ADB',
        method: 'POST',
        path: '/api/v1/recovery/diagnose',
        title: 'Hardware Failure Recovery Playbook',
        description: 'Maps raw USB, ADB, Fastboot, Odin, EDL 9008, or iOS Lockdown error output to step-by-step recovery guidance.',
        defaultBody: {
          errorText: "FAILED (remote: 'Flashing is not allowed in Lock State')",
          command: 'fastboot flash boot boot.img',
        },
      },
      {
        id: 'system_truth_audit',
        group: 'Catalog & Audit',
        method: 'GET',
        path: '/api/system/audit',
        title: 'Core 9-System Truth Audit & Release Checks',
        description: 'Live backend audit of all 9 PowerStage Pro subsystems, release checklist gates, and SHA-256 audit chain integrity.',
      },
      {
        id: 'fleet_live_snapshot',
        group: 'Catalog & Audit',
        method: 'GET',
        path: '/api/v1/fleet/live',
        title: 'Live Multi-Bench Fleet Snapshot',
        description: 'Returns server-authoritative WebSocket connected workstation benches and recent real-time fleet events.',
      },
      {
        id: 'webhooks_list',
        group: 'Catalog & Audit',
        method: 'GET',
        path: '/api/v1/webhooks',
        title: 'Outbound HTTPS Fleet Webhooks',
        description: 'Lists configured HMAC-SHA256 signed outbound webhooks for certificates, safety gates, and staging events.',
      },
      {
        id: 'cert_verify',
        group: 'Catalog & Audit',
        method: 'POST',
        path: '/api/certificates/verify',
        title: 'Verify ECDSA Compliance Certificate',
        description: 'Verifies SHA-256 digest and ECDSA P-256 signature of any signed Wipe/QC certificate.',
        defaultBody: {
          certificateId: 'PS-CERT-20261211-EXAMPLE',
        },
      },
      {
        id: 'openapi',
        group: 'Catalog & Audit',
        method: 'GET',
        path: '/api/v1/openapi.json',
        title: 'OpenAPI 3.1 Specification',
        description: 'Machine-readable OpenAPI schema ready to import into Postman, Insomnia, or Swagger.',
      },
    ],
    [selectedProfile.id, selectedProfile.name]
  );

  const [selectedId, setSelectedId] = useState<string>('adb_exec');
  const activeEndpoint = useMemo(
    () => endpoints.find((e) => e.id === selectedId) || endpoints[0],
    [endpoints, selectedId]
  );

  const [requestBodyText, setRequestBodyText] = useState<string>(() =>
    endpoints[0].defaultBody ? JSON.stringify(endpoints[0].defaultBody, null, 2) : ''
  );
  const [isSending, setIsSending] = useState<boolean>(false);
  const [responseState, setResponseState] = useState<{
    status: number;
    latencyMs: number;
    jsonText: string;
    qrDataUrl?: string;
    ok: boolean;
  } | null>(null);
  const [studioMode, setStudioMode] = useState<StudioMode>('api');
  const [snippetLang, setSnippetLang] = useState<SnippetLang>('curl');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [onlineAgentsCount, setOnlineAgentsCount] = useState<number>(0);

  const relayStartCmd = `node powerstage-host-bridge.mjs --relay ${origin}`;
  const cliUnixInstallCmd = `curl -fsSL "${origin}/api/v1/cli/install.sh" | bash`;
  const cliNpmCmd = `npm run cli -- health`;

  const cliCommandGroups = useMemo(
    () => [
      {
        title: 'Instant ADB & Staging Presets',
        items: [
          {
            id: 'cli_devices',
            label: 'List local USB/Wi-Fi ADB devices',
            cmd: 'powerstage devices',
            note: 'Add --remote to inspect linked cloud relay bench agents.',
          },
          {
            id: 'cli_flag_setup',
            label: 'Flag setup complete (2-line ADB)',
            cmd: 'powerstage stage flag-setup-complete',
            note: 'Sets user_setup_complete=1 & device_provisioned=1 and verifies.',
          },
          {
            id: 'cli_deferred',
            label: 'Launch Google Deferred Setup Activity',
            cmd: 'powerstage stage deferred-setup',
            note: 'Starts com.google.android.setupwizard/.deferred.DeferredSetupWizardActivity.',
          },
          {
            id: 'cli_testdpc_do',
            label: 'Set TestDPC as Device Owner (DO)',
            cmd: 'powerstage stage testdpc-do',
            note: 'Also supports testdpc-cope, testdpc-dm-role, props, open-settings.',
          },
          {
            id: 'cli_adb_remote',
            label: 'Run ADB shell over Cloud Relay (no local USB)',
            cmd: 'powerstage adb getprop ro.product.model --remote',
            note: 'Routes securely through /api/v1/adb/exec to any online bench bridge.',
          },
        ],
      },
      {
        title: '6-Tap QR, OEM Profiles & Recipes',
        items: [
          {
            id: 'cli_qr',
            label: 'Generate TestDPC 6-Tap QR PNG image',
            cmd: 'powerstage qr --preset testdpc --ssid StagingWiFi --out testdpc-qr.png',
            note: 'Outputs official Android Enterprise QR payload & saves PNG/SVG/JSON.',
          },
          {
            id: 'cli_recipe',
            label: `Generate ADB staging recipe (${selectedProfile.name})`,
            cmd: `powerstage recipe ${selectedProfile.id} --mode flag_setup_complete`,
            note: 'Fetches profile-tuned commands directly from /api/v1/recipes/adb.',
          },
          {
            id: 'cli_profiles',
            label: 'Search OEM profiles & USB vendors',
            cmd: 'powerstage profiles --search zebra && powerstage vendors --search zebra',
            note: 'Supports --json for CI/CD scripts and bench automation pipelines.',
          },
        ],
      },
      {
        title: 'Cloud Relay Bridge & Signed Audit Receipts',
        items: [
          {
            id: 'cli_bridge',
            label: 'Start local Instant ADB API + Cloud Relay',
            cmd: 'powerstage bridge --relay',
            note: 'Exposes http://127.0.0.1:8765 locally AND links this bench to cloud API.',
          },
          {
            id: 'cli_runlog',
            label: 'Record & verify ECDSA P-256 staging receipt',
            cmd: `powerstage run-log --serial ZBR-TC56-001 --profile ${selectedProfile.id} --verify`,
            note: 'Creates a tamper-evident SHA-256 + ECDSA signed audit entry.',
          },
          {
            id: 'cli_health',
            label: 'Check API health & online agents',
            cmd: 'powerstage health',
            note: 'Verifies server uptime, AI providers, profile counts, and active relays.',
          },
        ],
      },
    ],
    [selectedProfile.id, selectedProfile.name]
  );

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    fetch('/api/v1/adb/agents')
      .then((r) => r.json())
      .then((data) => {
        if (active && typeof data?.onlineCount === 'number') {
          setOnlineAgentsCount(data.onlineCount);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isOpen]);

  const handleSelectEndpoint = (ep: ApiEndpointPreset) => {
    setSelectedId(ep.id);
    setRequestBodyText(ep.defaultBody ? JSON.stringify(ep.defaultBody, null, 2) : '');
    setResponseState(null);
  };

  const handleSendRequest = async () => {
    if (isSending) return;
    setIsSending(true);
    const t0 = performance.now();
    try {
      const headers = await getClientAuthHeaders({
        'Content-Type': 'application/json',
        'X-PowerStage-Client': 'web-ui',
      });
      const init: RequestInit = {
        method: activeEndpoint.method,
        headers,
      };
      if (activeEndpoint.method === 'POST') {
        try {
          JSON.parse(requestBodyText || '{}');
        } catch {
          setResponseState({
            status: 400,
            latencyMs: 0,
            ok: false,
            jsonText: JSON.stringify({ error: 'Request body must be valid JSON.' }, null, 2),
          });
          setIsSending(false);
          return;
        }
        init.body = requestBodyText || '{}';
      }

      const res = await fetch(activeEndpoint.path, init);
      const data = await res.json().catch(() => ({}));
      const latencyMs = Math.round(performance.now() - t0);
      if (activeEndpoint.id === 'adb_agents' && typeof data?.onlineCount === 'number') {
        setOnlineAgentsCount(data.onlineCount);
      }

      const displayObj =
        typeof data?.qrDataUrl === 'string'
          ? { ...data, qrDataUrl: `${data.qrDataUrl.slice(0, 64)}... [rendered below]` }
          : data;

      setResponseState({
        status: res.status,
        latencyMs,
        ok: res.ok,
        jsonText: JSON.stringify(displayObj, null, 2),
        qrDataUrl: typeof data?.qrDataUrl === 'string' ? data.qrDataUrl : undefined,
      });

      unifiedSystemStream.publish({
        sourceTool: 'PowerStageApiStudio',
        plane: 'app',
        osiLayer: 7,
        action: `${activeEndpoint.method} ${activeEndpoint.path}`,
        level: res.ok ? 'success' : 'error',
        ok: res.ok,
        command: `${activeEndpoint.method} ${activeEndpoint.path}`,
        durationMs: latencyMs,
        output: `HTTP ${res.status} · ${activeEndpoint.title} (${latencyMs}ms)`,
      });
    } catch (err: any) {
      setResponseState({
        status: 0,
        latencyMs: Math.round(performance.now() - t0),
        ok: false,
        jsonText: JSON.stringify({ error: err?.message || 'Network request failed' }, null, 2),
      });
    } finally {
      setIsSending(false);
    }
  };

  const curlSnippet = useMemo(() => {
    const fullUrl = `${origin}${activeEndpoint.path}`;
    const trimmedBody = (requestBodyText || '{}').trim();
    if (activeEndpoint.method === 'GET') {
      return `curl -s "${fullUrl}"`;
    }
    return `curl -s -X POST "${fullUrl}" \\\n  -H "Content-Type: application/json" \\\n  -d '${trimmedBody.replace(/'/g, "'\\''")}'`;
  }, [origin, activeEndpoint.method, activeEndpoint.path, requestBodyText]);

  const codeSnippet = useMemo(() => {
    const fullUrl = `${origin}${activeEndpoint.path}`;
    const trimmedBody = (requestBodyText || '{}').trim();
    if (snippetLang === 'curl') {
      return curlSnippet;
    }
    if (snippetLang === 'node_bash') {
      const jsBody =
        activeEndpoint.method === 'GET'
          ? `const r=await fetch("${fullUrl}");console.log(JSON.stringify(await r.json(),null,2));`
          : `const r=await fetch("${fullUrl}",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(${trimmedBody})});console.log(JSON.stringify(await r.json(),null,2));`;
      return `node --input-type=module -e '${jsBody.replace(/'/g, "'\\''")}'`;
    }
    if (snippetLang === 'js') {
      if (activeEndpoint.method === 'GET') {
        return `const res = await fetch("${fullUrl}");\nconst data = await res.json();\nconsole.log(data);`;
      }
      return `const res = await fetch("${fullUrl}", {\n  method: "POST",\n  headers: { "Content-Type": "application/json" },\n  body: JSON.stringify(${trimmedBody}),\n});\nconst data = await res.json();\nconsole.log(data);`;
    }
    if (activeEndpoint.method === 'GET') {
      return `import requests\n\nres = requests.get("${fullUrl}", timeout=20)\nprint(res.json())`;
    }
    return `import requests\n\npayload = ${trimmedBody}\nres = requests.post("${fullUrl}", json=payload, timeout=20)\nprint(res.json())`;
  }, [origin, activeEndpoint.method, activeEndpoint.path, requestBodyText, snippetLang, curlSnippet]);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1800);
    } catch {
      // ignore
    }
  };

  const handleDownloadBridgeScript = () => {
    const cfg = loadHostBridgeConfig();
    const script = generateHostBridgeNodeScript(cfg.token, 8765);
    downloadBlob(script, 'powerstage-host-bridge.mjs', 'text/javascript;charset=utf-8');
  };

  const handleDownloadOpenApi = async () => {
    try {
      const res = await fetch('/api/v1/openapi.json');
      const spec = await res.json();
      downloadBlob(
        JSON.stringify(spec, null, 2),
        'powerstage-pro-openapi-v1.json',
        'application/json;charset=utf-8'
      );
    } catch {
      // ignore
    }
  };

  const handleDownloadCliScript = async () => {
    try {
      const res = await fetch('/api/v1/cli/download');
      const source = await res.text();
      downloadBlob(source, 'powerstage.mjs', 'text/javascript;charset=utf-8');
    } catch {
      // ignore
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-5 bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="w-full max-w-6xl max-h-[94vh] rounded-3xl border border-slate-200 bg-white text-slate-900 shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <Server className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold tracking-tight text-slate-900">
                  PowerStage Pro API &amp; CLI Studio
                </h2>
                <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                  /api/v1/* · CLI v1.0
                </span>
              </div>
              <p className="text-xs text-slate-500 truncate">
                REST API v1, Instant ADB Cloud Relay, 6-Tap QR Automation &amp; Zero-Dependency Node.js CLI
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-slate-300 bg-white p-0.5">
              <button
                type="button"
                onClick={() => setStudioMode('api')}
                className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                  studioMode === 'api'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Server className="w-3.5 h-3.5" />
                <span>REST API v1</span>
              </button>
              <button
                type="button"
                onClick={() => setStudioMode('cli')}
                className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                  studioMode === 'cli'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Terminal className="w-3.5 h-3.5" />
                <span>PowerStage CLI</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => void handleDownloadOpenApi()}
              className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-800 flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-blue-600" />
              <span>OpenAPI JSON</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 hover:text-slate-900 cursor-pointer"
              aria-label="Close API & CLI Studio"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Instant ADB Bench Relay Bar */}
        <div className="px-5 py-2.5 border-b border-slate-200 bg-blue-50/70 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <span
              className={`w-2 h-2 rounded-full ${
                onlineAgentsCount > 0 ? 'bg-blue-600' : 'bg-slate-400'
              }`}
            />
            <span className="font-semibold text-slate-900">
              Instant ADB Relay Agents: {onlineAgentsCount} online
            </span>
            <span className="hidden md:inline text-slate-600">
              · Local API also exposed directly at{' '}
              <code className="font-mono text-[11px]">http://127.0.0.1:8765/api/v1/adb/shell</code>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleDownloadBridgeScript}
              className="px-2.5 py-1 rounded-lg border border-blue-200 bg-white hover:bg-blue-100 text-blue-800 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3 h-3" />
              <span>Download Bridge (.mjs)</span>
            </button>
            <button
              type="button"
              onClick={() => void handleCopy('relay_cmd', relayStartCmd)}
              className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
              title={relayStartCmd}
            >
              {copiedKey === 'relay_cmd' ? (
                <>
                  <Check className="w-3 h-3" />
                  <span>Copied Relay Cmd</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" />
                  <span>Copy --relay Command</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Main Split Workbench */}
        {studioMode === 'cli' ? (
          <div className="flex-1 overflow-y-auto p-5 bg-white">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Left Column: Download & 1-Line Installers */}
              <div className="lg:col-span-5 space-y-4">
                <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                        <Terminal className="w-4 h-4 text-blue-600" />
                        <span>Standalone PowerStage CLI</span>
                      </h3>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Zero-dependency Node.js 18+ script pre-configured for{' '}
                        <code className="font-mono text-[11px] text-slate-800">{origin}</code>. Runs
                        local USB/Wi-Fi ADB directly and connects to all <code className="font-mono text-[11px]">/api/v1/*</code> endpoints.
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleDownloadCliScript()}
                    className="w-full min-h-[42px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>Download powerstage.mjs (Pre-Configured)</span>
                  </button>
                </div>

                {/* Linux / Termux 1-Line Install */}
                <div className="p-4 rounded-2xl border border-slate-200 bg-white space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">
                      Linux / Android Termux (1-Line Install)
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy('cli_unix', cliUnixInstallCmd)}
                      className="px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 flex items-center gap-1 cursor-pointer"
                    >
                      {copiedKey === 'cli_unix' ? (
                        <>
                          <Check className="w-3 h-3 text-blue-600" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-800 overflow-x-auto whitespace-pre-wrap break-all">
                    {cliUnixInstallCmd}
                  </pre>
                  <p className="text-[11px] text-slate-500">
                    Installs executable <code className="font-mono">powerstage</code> into{' '}
                    <code className="font-mono">~/.local/bin/powerstage</code>.
                  </p>
                </div>

                {/* Local Project Script & Env Vars */}
                <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">
                      Run Directly in Repo (npm)
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy('cli_npm', cliNpmCmd)}
                      className="px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-700 flex items-center gap-1 cursor-pointer"
                    >
                      {copiedKey === 'cli_npm' ? (
                        <>
                          <Check className="w-3 h-3 text-blue-600" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="p-2.5 rounded-xl bg-white border border-slate-200 font-mono text-[11px] text-slate-800">
                    {cliNpmCmd}
                  </pre>
                  <p className="text-[11px] text-slate-600">
                    Global flags: <code className="font-mono">--url</code>,{' '}
                    <code className="font-mono">--api-key</code>,{' '}
                    <code className="font-mono">--serial</code>,{' '}
                    <code className="font-mono">--remote</code>,{' '}
                    <code className="font-mono">--json</code>.
                  </p>
                </div>
              </div>

              {/* Right Column: Interactive Command Recipes */}
              <div className="lg:col-span-7 space-y-4">
                {cliCommandGroups.map((group) => (
                  <div
                    key={group.title}
                    className="rounded-2xl border border-slate-200 bg-white overflow-hidden"
                  >
                    <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 text-xs font-bold text-slate-800">
                      {group.title}
                    </div>
                    <div className="divide-y divide-slate-100">
                      {group.items.map((item) => (
                        <div key={item.id} className="p-3.5 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900">
                              {item.label}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleCopy(item.id, item.cmd)}
                              className="px-2 py-0.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 flex items-center gap-1 cursor-pointer shrink-0"
                            >
                              {copiedKey === item.id ? (
                                <>
                                  <Check className="w-3 h-3 text-blue-600" />
                                  <span>Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                          </div>
                          <pre className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-900 overflow-x-auto">
                            {item.cmd}
                          </pre>
                          <p className="text-[11px] text-slate-500">{item.note}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-hidden grid grid-cols-1 lg:grid-cols-12">
            {/* Left Sidebar: Endpoint Catalog */}
            <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-slate-200 bg-slate-50 overflow-y-auto p-3 space-y-4">
            {(['Instant ADB', 'Provisioning & Recipes', 'Catalog & Audit'] as const).map((group) => (
              <div key={group} className="space-y-1.5">
                <div className="px-2 text-[10px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  {group === 'Instant ADB' && <Zap className="w-3 h-3 text-blue-600" />}
                  {group === 'Provisioning & Recipes' && <QrCode className="w-3 h-3 text-blue-600" />}
                  {group === 'Catalog & Audit' && <ShieldCheck className="w-3 h-3 text-blue-600" />}
                  <span>{group}</span>
                </div>
                {endpoints
                  .filter((ep) => ep.group === group)
                  .map((ep) => {
                    const active = ep.id === activeEndpoint.id;
                    return (
                      <button
                        key={ep.id}
                        type="button"
                        onClick={() => handleSelectEndpoint(ep)}
                        className={`w-full p-2.5 rounded-xl border text-left transition cursor-pointer ${
                          active
                            ? 'bg-white border-blue-400 shadow-2xs'
                            : 'bg-white/60 border-slate-200 hover:bg-white'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${
                              ep.method === 'POST'
                                ? 'bg-blue-100 text-blue-800'
                                : 'bg-slate-200 text-slate-800'
                            }`}
                          >
                            {ep.method}
                          </span>
                          <span className="text-xs font-mono font-semibold text-slate-900 truncate">
                            {ep.path}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-600 mt-1 leading-snug">
                          {ep.title}
                        </div>
                      </button>
                    );
                  })}
              </div>
            ))}
          </div>

          {/* Right Pane: Live Tester + Code Snippets */}
          <div className="lg:col-span-8 overflow-y-auto p-5 space-y-4 bg-white">
            {/* Selected Endpoint Header */}
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span
                    className={`px-2 py-0.5 rounded-md text-xs font-mono font-bold ${
                      activeEndpoint.method === 'POST'
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-800 text-white'
                    }`}
                  >
                    {activeEndpoint.method}
                  </span>
                  <code className="text-sm font-mono font-bold text-slate-900">
                    {activeEndpoint.path}
                  </code>
                </div>
                <p className="text-xs text-slate-600">{activeEndpoint.description}</p>
              </div>

              <button
                type="button"
                onClick={() => void handleSendRequest()}
                disabled={isSending}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                {isSending ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Sending...</span>
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5" />
                    <span>Send Live Request</span>
                  </>
                )}
              </button>
            </div>

            {/* Instant ADB Preset Quick Chips when testing /api/v1/adb/exec */}
            {activeEndpoint.id === 'adb_exec' && (
              <div className="p-3 rounded-2xl border border-slate-200 bg-slate-50 space-y-2">
                <div className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                  <Terminal className="w-3.5 h-3.5 text-blue-600" />
                  <span>Quick Instant-ADB Payloads:</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { label: 'Get Device Props', body: { preset: 'getprop_summary' } },
                    { label: 'Flag Setup Complete (2-line)', body: { preset: 'flag_setup_complete' } },
                    { label: 'Launch Deferred Setup', body: { preset: 'launch_deferred_setup' } },
                    { label: 'TestDPC Device Owner', body: { preset: 'testdpc_do' } },
                    { label: 'TestDPC DM Role Holder', body: { preset: 'testdpc_dm_role' } },
                    { label: 'Custom Shell Cmd', body: { command: 'getprop ro.product.model' } },
                  ].map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => setRequestBodyText(JSON.stringify(chip.body, null, 2))}
                      className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-blue-50 hover:border-blue-300 text-[11px] font-semibold text-slate-800 cursor-pointer"
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* JSON Request Body Editor */}
            {activeEndpoint.method === 'POST' && (
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                  <FileCode2 className="w-3.5 h-3.5 text-slate-500" />
                  <span>JSON Request Body</span>
                </label>
                <textarea
                  rows={7}
                  value={requestBodyText}
                  onChange={(e) => setRequestBodyText(e.target.value)}
                  className="w-full p-3 rounded-2xl border border-slate-300 bg-slate-50 font-mono text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                />
              </div>
            )}

            {/* Live Response Viewer */}
            {responseState && (
              <div className="rounded-2xl border border-slate-200 bg-slate-50 overflow-hidden">
                <div className="px-3.5 py-2 border-b border-slate-200 bg-white flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2 font-mono">
                    <span
                      className={`px-2 py-0.5 rounded font-bold text-[11px] ${
                        responseState.ok
                          ? 'bg-blue-50 text-blue-700 border border-blue-200'
                          : 'bg-rose-50 text-rose-700 border border-rose-200'
                      }`}
                    >
                      HTTP {responseState.status || 'ERR'}
                    </span>
                    <span className="text-slate-500 tabular-nums">{responseState.latencyMs}ms</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopy('resp', responseState.jsonText)}
                    className="px-2 py-0.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 flex items-center gap-1 cursor-pointer"
                  >
                    {copiedKey === 'resp' ? (
                      <>
                        <Check className="w-3 h-3 text-blue-600" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy JSON</span>
                      </>
                    )}
                  </button>
                </div>

                {responseState.qrDataUrl && (
                  <div className="p-4 border-b border-slate-200 bg-white flex justify-center">
                    <img
                      src={responseState.qrDataUrl}
                      alt="Generated Provisioning QR Code from /api/v1/provisioning/qr"
                      className="w-44 h-44 object-contain border border-slate-200 rounded-xl p-2"
                    />
                  </div>
                )}

                <pre className="p-3.5 font-mono text-[11px] text-slate-800 overflow-x-auto max-h-64 whitespace-pre-wrap break-words">
                  {responseState.jsonText}
                </pre>
              </div>
            )}

            {/* Auto-Generated Code Snippet */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50 overflow-hidden">
              <div className="px-3.5 py-2 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1 text-xs">
                  <Cpu className="w-3.5 h-3.5 text-slate-500 mr-1" />
                  {(['curl', 'node_bash', 'js', 'python'] as SnippetLang[]).map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => setSnippetLang(lang)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                        snippetLang === lang
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {lang === 'curl'
                        ? 'Termux / cURL'
                        : lang === 'node_bash'
                        ? 'Node (Bash)'
                        : lang === 'js'
                        ? 'JavaScript'
                        : 'Python'}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  {snippetLang === 'js' && (
                    <button
                      type="button"
                      onClick={() => void handleCopy('snippet_curl', curlSnippet)}
                      className="px-2.5 py-1 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-[11px] font-semibold text-blue-800 flex items-center gap-1 cursor-pointer"
                    >
                      {copiedKey === 'snippet_curl' ? (
                        <>
                          <Check className="w-3 h-3 text-blue-600" />
                          <span>Copied cURL</span>
                        </>
                      ) : (
                        <>
                          <Terminal className="w-3 h-3" />
                          <span>Copy for Termux</span>
                        </>
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleCopy('snippet', codeSnippet)}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 flex items-center gap-1 cursor-pointer"
                  >
                    {copiedKey === 'snippet' ? (
                      <>
                        <Check className="w-3 h-3 text-blue-600" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy Snippet</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
              {snippetLang === 'js' && (
                <div className="px-3.5 py-2 border-b border-amber-200 bg-amber-50 text-[11px] text-amber-900">
                  JavaScript ESM syntax runs inside a <code className="font-mono">.mjs</code> file or browser console — do not paste directly at a Termux <code className="font-mono">bash</code> prompt. Use <strong>Termux / cURL</strong> or <strong>Node (Bash)</strong> for terminal shells.
                </div>
              )}
              <pre className="p-3.5 font-mono text-[11px] text-slate-800 overflow-x-auto whitespace-pre-wrap break-all">
                {codeSnippet}
              </pre>
            </div>
          </div>
          </div>
        )}
      </div>
    </div>
  );
};
