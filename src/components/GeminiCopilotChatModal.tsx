/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Bot,
  Send,
  Sparkles,
  X,
  Zap,
  ShieldCheck,
  Check,
  Maximize2,
  Minimize2,
  RefreshCw,
  Sliders,
  AlertTriangle,
  Usb,
  Clock,
  XCircle,
} from 'lucide-react';
import { OEMProfile, DeviceAdminState, DeviceDeveloperState } from '../types';
import { useFirebaseAuth } from '../contexts/FirebaseAuthContext';
import { saveWorkspaceRecord } from '../services/firestoreSyncService';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';
import { sharedWebUsbAdb } from '../utils/webUsbAdbTransport';
import { loadHostBridgeConfig, pingHostBridge } from '../utils/dualPlaneCommandBus';
import { getClientAuthHeaders } from '../utils/authHeaders';

export interface CopilotAction {
  type:
    | 'DISMISS_SETUP_WIZARD'
    | 'EXECUTE_ADB_COMMAND'
    | 'SET_OEM_PROFILE'
    | 'NAVIGATE_TAB'
    | 'TOGGLE_ADB'
    | 'TOGGLE_ROOT'
    | 'GRANT_PERMISSION'
    | 'DISPATCH_WEBHOOK';
  command?: string;
  profileId?: string;
  tab?: string;
  enabled?: boolean;
  permission?: string;
}

export interface ActionExecutionRecord {
  action: CopilotAction;
  status: 'pending' | 'executed' | 'failed' | 'manual';
  detail?: string;
  transport?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: string;
  actionsExecuted?: CopilotAction[];
  actionResults?: ActionExecutionRecord[];
  modelUsed?: string;
  isError?: boolean;
  errorCode?: string;
  retryPrompt?: string;
}

interface GeminiCopilotChatModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProfile: OEMProfile;
  onSelectProfile: (profile: OEMProfile) => void;
  oemProfiles: OEMProfile[];
  isDeviceProvisioned: boolean;
  onExecuteSetupExit: (telemetry?: {
    durationMs?: number;
    stdout?: string;
    transportLabel?: string;
  }) => void;
  adminState: DeviceAdminState;
  developerState: DeviceDeveloperState;
  onToggleAdbDebugging: (enabled?: boolean) => void;
  onToggleOemUnlock: (enabled?: boolean) => void;
  onNavigateTab: (tab: any) => void;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    message: string,
    command?: string
  ) => void;
  onOpenStagingWizard?: (intentId: 'exit_setup' | 'pair_usb') => void;
}

type CopilotModelId =
  | 'gpt-4o'
  | 'gpt-4o-mini'
  | 'gpt-4.1'
  | 'gpt-4.1-mini'
  | 'o3-mini'
  | 'gemini-4-hydrogen'
  | 'gemini-3.1-flash-lite';

const OPENAI_MODEL_IDS: readonly CopilotModelId[] = [
  'gpt-4o',
  'gpt-4o-mini',
  'gpt-4.1',
  'gpt-4.1-mini',
  'o3-mini',
];

function getProviderForModel(model: CopilotModelId): 'openai' | 'gemini' {
  return OPENAI_MODEL_IDS.includes(model) ? 'openai' : 'gemini';
}

export const GeminiCopilotChatModal: React.FC<GeminiCopilotChatModalProps> = ({
  isOpen,
  onClose,
  selectedProfile,
  onSelectProfile,
  oemProfiles,
  isDeviceProvisioned,
  onExecuteSetupExit,
  adminState,
  developerState,
  onToggleAdbDebugging,
  onToggleOemUnlock,
  onNavigateTab,
  onLogTelemetry,
  onOpenStagingWizard,
}) => {
  void onToggleOemUnlock;

  const [selectedModel, setSelectedModel] = useState<CopilotModelId>(() => {
    try {
      const saved = localStorage.getItem('powerstage_copilot_model_v1') as CopilotModelId | null;
      if (
        saved &&
        [
          'gpt-4o',
          'gpt-4o-mini',
          'gpt-4.1',
          'gpt-4.1-mini',
          'o3-mini',
          'gemini-4-hydrogen',
          'gemini-3.1-flash-lite',
        ].includes(saved)
      ) {
        return saved;
      }
    } catch {}
    return 'gpt-4o';
  });
  const [providerStatus, setProviderStatus] = useState<{
    openaiConfigured: boolean;
    geminiConfigured: boolean;
    loaded: boolean;
  }>({ openaiConfigured: false, geminiConfigured: false, loaded: false });
  const [hasFullControl, setHasFullControl] = useState<boolean>(true);
  const [inputMessage, setInputMessage] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isExpanded, setIsExpanded] = useState<boolean>(false);
  const [hardwareLink, setHardwareLink] = useState<'usb_otg' | 'host_bridge' | 'none'>('none');
  const [hostBridgeLabel, setHostBridgeLabel] = useState<string>('');
  const [webhookUrl, setWebhookUrl] = useState<string>(() => {
    try {
      return localStorage.getItem('powerstage_audit_webhook_url_v1') || '';
    } catch {
      return '';
    }
  });
  const [showWebhookConfig, setShowWebhookConfig] = useState<boolean>(false);
  const { user } = useFirebaseAuth();

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome-1',
      role: 'model',
      text: `Ready for **${selectedProfile.name}** (${selectedProfile.setupPackage}).\n\nSwitch between **OpenAI ChatGPT** (GPT-4o / GPT-4.1 / o3-mini) and **Google Gemini** in the top selector. I execute real hardware commands over **Direct USB-C OTG** or **Local Companion Hub** and report live verification results.`,
      timestamp: 'Ready',
      modelUsed: selectedModel,
    },
  ]);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const refreshHardwareStatus = useCallback(async () => {
    if (sharedWebUsbAdb.isConnected()) {
      setHardwareLink('usb_otg');
      setHostBridgeLabel(sharedWebUsbAdb.getSessionInfo()?.productName || 'USB-C OTG');
      return;
    }
    const status = await pingHostBridge(loadHostBridgeConfig());
    if (status.online) {
      setHardwareLink('host_bridge');
      setHostBridgeLabel(status.hostname || 'Local Hub');
    } else {
      setHardwareLink('none');
      setHostBridgeLabel('');
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    void refreshHardwareStatus();
    let cancelled = false;
    fetch('/api/ai/providers')
      .then((r) => r.json())
      .then((info) => {
        if (cancelled) return;
        const openaiConfigured = Boolean(info?.openaiConfigured);
        const geminiConfigured = Boolean(info?.geminiConfigured);
        setProviderStatus({ openaiConfigured, geminiConfigured, loaded: true });
      })
      .catch(() => {
        if (!cancelled) {
          setProviderStatus((prev) => ({ ...prev, loaded: true }));
        }
      });
    const onUsbChange = () => void refreshHardwareStatus();
    if (typeof navigator !== 'undefined' && 'usb' in navigator && (navigator as any).usb?.addEventListener) {
      (navigator as any).usb.addEventListener('connect', onUsbChange);
      (navigator as any).usb.addEventListener('disconnect', onUsbChange);
    }
    setTimeout(() => {
      inputRef.current?.focus();
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, 100);
    return () => {
      cancelled = true;
      if (typeof navigator !== 'undefined' && 'usb' in navigator && (navigator as any).usb?.removeEventListener) {
        (navigator as any).usb.removeEventListener('connect', onUsbChange);
        (navigator as any).usb.removeEventListener('disconnect', onUsbChange);
      }
    };
  }, [isOpen, refreshHardwareStatus]);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [isOpen, messages]);

  const updateActionRecord = (
    messageId: string,
    index: number,
    patch: Partial<ActionExecutionRecord>
  ) => {
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== messageId || !m.actionResults) return m;
        const nextResults = m.actionResults.map((rec, i) =>
          i === index ? { ...rec, ...patch } : rec
        );
        return { ...m, actionResults: nextResults };
      })
    );
  };

  const runCopilotActionsAsync = async (messageId: string, actions: CopilotAction[]) => {
    for (let idx = 0; idx < actions.length; idx++) {
      const action = actions[idx];
      try {
        switch (action.type) {
          case 'DISMISS_SETUP_WIZARD': {
            const t0 = Date.now();
            if (sharedWebUsbAdb.isConnected()) {
              const allPkgs = Array.from(
                new Set([selectedProfile.setupPackage, ...(selectedProfile.secondaryPackages || [])].filter(Boolean))
              );
              try {
                const seqResult = await sharedWebUsbAdb.runProvisioningCompletionSequence(allPkgs);
                const stdout = seqResult.stdout || '';
                const durationMs = seqResult.durationMs || Date.now() - t0;
                const verified = stdout.includes('PROV=1') || stdout.includes('SETUP=1') || stdout.includes('PROVISION_OK');
                if (!verified && stdout.toLowerCase().includes('securityexception')) {
                  updateActionRecord(messageId, idx, {
                    status: 'failed',
                    transport: 'USB-C OTG',
                    detail: 'Handset rejected provisioning flags (SecurityException). Check OEM USB Debugging (Security settings).',
                  });
                  onLogTelemetry?.('warn', `Copilot DISMISS_SETUP_WIZARD rejected by handset: ${stdout}`);
                  break;
                }
                onExecuteSetupExit({ durationMs, stdout, transportLabel: 'USB-C OTG' });
                onLogTelemetry?.('success', `Copilot [USB-C OTG] dismissed setup wizard in ${durationMs}ms`, allPkgs[0]);
                updateActionRecord(messageId, idx, {
                  status: 'executed',
                  transport: 'USB-C OTG',
                  detail: `Verified in ${durationMs}ms`,
                });
              } catch (usbErr: any) {
                const msg = usbErr?.message || 'USB-C OTG execution failed';
                updateActionRecord(messageId, idx, {
                  status: 'failed',
                  transport: 'USB-C OTG',
                  detail: msg,
                });
                onLogTelemetry?.('warn', `Copilot DISMISS_SETUP_WIZARD failed: ${msg}`);
              }
            } else {
              const pkgs = Array.from(
                new Set([selectedProfile.setupPackage, ...(selectedProfile.secondaryPackages || [])].filter(Boolean))
              );
              const disableBlock = pkgs
                .map((p) => `pm disable-user --user 0 ${p} >/dev/null 2>&1 || true; am force-stop ${p} >/dev/null 2>&1 || true`)
                .join('; ');
              const cmd =
                `settings put global device_provisioned 1 && ` +
                `settings put secure user_setup_complete 1 && ` +
                `settings put secure setup_wizard_has_run 1 && ` +
                `${disableBlock}; ` +
                `am start -W --user 0 -a android.intent.action.MAIN -c android.intent.category.HOME >/dev/null 2>&1 || am start -a android.intent.action.MAIN -c android.intent.category.HOME; ` +
                `wm dismiss-keyguard >/dev/null 2>&1 || true; ` +
                `echo "PROV=$(settings get global device_provisioned) SETUP=$(settings get secure user_setup_complete)"`;
              const res = await executeLiveAdbShell(cmd);
              if (res.ok) {
                onExecuteSetupExit({
                  durationMs: res.latencyMs,
                  stdout: res.stdout,
                  transportLabel: res.transport === 'HOST_BRIDGE_ADB' ? 'Local Hub' : res.transport,
                });
                onLogTelemetry?.('success', `Copilot [${res.transport}] dismissed setup wizard`, selectedProfile.setupPackage);
                updateActionRecord(messageId, idx, {
                  status: 'executed',
                  transport: res.transport === 'HOST_BRIDGE_ADB' ? 'Local Hub' : res.transport,
                  detail: res.stdout.trim() || `Completed in ${res.latencyMs ?? 0}ms`,
                });
              } else {
                onLogTelemetry?.('warn', `Copilot DISMISS_SETUP_WIZARD blocked: ${res.error || 'No hardware connected'}`);
                updateActionRecord(messageId, idx, {
                  status: 'failed',
                  transport: 'No Hardware',
                  detail: res.error || 'Connect phone via USB-C OTG or Local Hub first.',
                });
              }
            }
            break;
          }

          case 'EXECUTE_ADB_COMMAND': {
            if (!action.command) {
              updateActionRecord(messageId, idx, { status: 'failed', detail: 'Empty command' });
              break;
            }
            const shellCmd = action.command.replace(/^adb\s+shell\s+/i, '').trim();
            const res = await executeLiveAdbShell(shellCmd);
            if (res.ok) {
              if (shellCmd.includes('device_provisioned 1')) {
                onExecuteSetupExit({
                  durationMs: res.latencyMs,
                  stdout: res.stdout,
                  transportLabel: res.transport === 'WEBUSB_ADB' ? 'USB-C OTG' : 'Local Hub',
                });
              }
              onLogTelemetry?.('success', `Copilot [${res.transport}] executed: ${shellCmd}`, action.command);
              updateActionRecord(messageId, idx, {
                status: 'executed',
                transport: res.transport === 'WEBUSB_ADB' ? 'USB-C OTG' : 'Local Hub',
                detail: res.stdout.trim().slice(0, 80) || 'OK',
              });
            } else {
              onLogTelemetry?.('warn', `Copilot ADB command failed: ${res.error || 'No hardware connected'}`, action.command);
              updateActionRecord(messageId, idx, {
                status: 'failed',
                transport: 'No Hardware',
                detail: res.error || 'No phone connected',
              });
            }
            break;
          }

          case 'SET_OEM_PROFILE': {
            const targetProf = action.profileId
              ? oemProfiles.find((p) => p.id === action.profileId)
              : undefined;
            if (targetProf) {
              onSelectProfile(targetProf);
              onLogTelemetry?.('info', `Copilot switched profile to ${targetProf.name}`);
              updateActionRecord(messageId, idx, {
                status: 'executed',
                transport: 'Workspace',
                detail: targetProf.name,
              });
            } else {
              updateActionRecord(messageId, idx, {
                status: 'failed',
                detail: `Profile '${action.profileId}' not found`,
              });
            }
            break;
          }

          case 'NAVIGATE_TAB':
            if (action.tab) {
              onNavigateTab(action.tab);
              onLogTelemetry?.('info', `Copilot navigated to ${action.tab}`);
              updateActionRecord(messageId, idx, {
                status: 'executed',
                transport: 'Navigation',
                detail: action.tab,
              });
            } else {
              updateActionRecord(messageId, idx, { status: 'failed', detail: 'Missing tab target' });
            }
            break;

          case 'TOGGLE_ADB': {
            const targetEnabled = action.enabled ?? true;
            const res = await executeLiveAdbShell(`settings put global adb_enabled ${targetEnabled ? '1' : '0'}`);
            if (res.ok) {
              onToggleAdbDebugging(targetEnabled);
              onLogTelemetry?.('success', `Copilot [${res.transport}] ADB set to ${targetEnabled ? '1' : '0'}`);
              updateActionRecord(messageId, idx, {
                status: 'executed',
                transport: res.transport === 'WEBUSB_ADB' ? 'USB-C OTG' : 'Local Hub',
                detail: `adb_enabled=${targetEnabled ? '1' : '0'}`,
              });
            } else {
              onLogTelemetry?.('warn', `Copilot TOGGLE_ADB failed: ${res.error || 'No hardware connected'}`);
              updateActionRecord(messageId, idx, {
                status: 'failed',
                transport: 'No Hardware',
                detail: res.error || 'Connect phone first',
              });
            }
            break;
          }

          case 'TOGGLE_ROOT':
            onLogTelemetry?.('warn', 'Root elevation requires physical su/Magisk confirmation on handset.');
            updateActionRecord(messageId, idx, {
              status: 'failed',
              detail: 'Requires physical su/Magisk authorization on handset',
            });
            break;

          case 'GRANT_PERMISSION': {
            if (!action.permission) {
              updateActionRecord(messageId, idx, { status: 'failed', detail: 'Missing permission' });
              break;
            }
            const res = await executeLiveAdbShell(`pm grant ${selectedProfile.setupPackage} ${action.permission}`);
            if (res.ok) {
              onLogTelemetry?.('success', `Granted ${action.permission}`);
              updateActionRecord(messageId, idx, {
                status: 'executed',
                transport: res.transport === 'WEBUSB_ADB' ? 'USB-C OTG' : 'Local Hub',
                detail: action.permission,
              });
            } else {
              onLogTelemetry?.('warn', `pm grant failed: ${res.error || 'No hardware connected'}`);
              updateActionRecord(messageId, idx, {
                status: 'failed',
                detail: res.error || 'No hardware connected',
              });
            }
            break;
          }

          case 'DISPATCH_WEBHOOK': {
            const targetUrl = webhookUrl.trim();
            const eventPayload = {
              event: 'STAGING_AUDIT_COPILOT',
              deviceModel: selectedProfile.name,
              manufacturer: selectedProfile.manufacturer,
              isDeviceProvisioned,
              adbEnabled: developerState?.isAdbEnabled ?? false,
              adminActive: adminState?.isActive ?? false,
              timestampUtc: new Date().toISOString(),
            };

            if (!targetUrl) {
              setShowWebhookConfig(true);
              onLogTelemetry?.('warn', 'Copilot DISPATCH_WEBHOOK requires an HTTPS webhook URL.');
              updateActionRecord(messageId, idx, {
                status: 'failed',
                detail: 'Configure HTTPS Webhook URL in Copilot settings first',
              });
              break;
            }

            const res = await fetch('/api/webhook/dispatch', {
              method: 'POST',
              headers: await getClientAuthHeaders({ 'Content-Type': 'application/json' }),
              body: JSON.stringify({
                webhookUrl: targetUrl,
                eventType: 'STAGING_AUDIT_COPILOT',
                payload: eventPayload,
              }),
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok && data.ok) {
              onLogTelemetry?.(
                'success',
                `Webhook delivered (${data.status}) in ${data.latencyMs}ms`,
                `POST ${targetUrl}`
              );
              updateActionRecord(messageId, idx, {
                status: 'executed',
                transport: 'Webhook',
                detail: `HTTP ${data.status} (${data.latencyMs}ms)`,
              });
              if (user && user.emailVerified) {
                const digestBuf = await crypto.subtle.digest(
                  'SHA-256',
                  new TextEncoder().encode(JSON.stringify(eventPayload))
                );
                const digestHex = Array.from(new Uint8Array(digestBuf))
                  .map((b) => b.toString(16).padStart(2, '0'))
                  .join('');
                void saveWorkspaceRecord(user.uid, {
                  id: `wrec_${Date.now()}_${digestHex.slice(0, 8)}`,
                  recordType: 'webhook_event',
                  title: `Copilot Audit Webhook (${selectedProfile.name})`,
                  referenceId: `HTTP_${data.status}`,
                  digestSha256: digestHex,
                  summary: `Delivered to ${targetUrl} in ${data.latencyMs}ms`,
                  recordedAtIso: new Date().toISOString(),
                });
              }
            } else {
              const reason = data.error || `HTTP ${res.status}`;
              onLogTelemetry?.('warn', `Webhook delivery failed: ${reason}`);
              updateActionRecord(messageId, idx, { status: 'failed', detail: reason });
            }
            break;
          }
        }
      } catch (err: any) {
        updateActionRecord(messageId, idx, {
          status: 'failed',
          detail: err?.message || 'Action execution error',
        });
      }
    }
    void refreshHardwareStatus();
  };

  const handleSendMessage = async (textToSend?: string) => {
    const prompt = (textToSend ?? inputMessage).trim();
    if (!prompt || isLoading) return;

    const userMsgId = `user-${Date.now()}`;
    const userMessage: ChatMessage = {
      id: userMsgId,
      role: 'user',
      text: prompt,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    const newMessages = [...messages, userMessage];
    setMessages(newMessages);
    if (!textToSend) setInputMessage('');
    setIsLoading(true);

    try {
      const deviceState = {
        model: selectedProfile.name,
        manufacturer: selectedProfile.manufacturer,
        osVersion: 'Android 16/17 (One UI / Stock)',
        isProvisioned: isDeviceProvisioned,
        isAdbEnabled: sharedWebUsbAdb.isConnected() || hardwareLink === 'host_bridge',
        isAdminActive: adminState?.isActive ?? false,
        isRoot: false,
      };

      const apiMessages = newMessages
        .filter((m) => m.id !== 'welcome-1' && !m.isError)
        .map((m) => ({ role: m.role, text: m.text }));

      const activeProvider = getProviderForModel(selectedModel);
      const response = await fetch('/api/copilot/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: apiMessages,
          deviceState,
          requestedModel: selectedModel,
          provider: activeProvider,
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const providerLabel = activeProvider === 'openai' ? 'OpenAI ChatGPT' : 'Gemini AI';
        const cleanMsg =
          typeof data?.error === 'string' && data.error.trim()
            ? data.error.trim()
            : `${providerLabel} API returned HTTP ${response.status}.`;
        const code = typeof data?.code === 'string' ? data.code : `HTTP_${response.status}`;
        onLogTelemetry?.('warn', `Copilot API (${code}): ${cleanMsg}`);
        setMessages((prev) => [
          ...prev,
          {
            id: `bot-error-${Date.now()}`,
            role: 'model',
            text: cleanMsg,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            modelUsed: selectedModel,
            isError: true,
            errorCode: code,
            retryPrompt: prompt,
          },
        ]);
        return;
      }

      const rawReply = data.text || '';
      if (!rawReply) {
        throw new Error('Copilot returned an empty response.');
      }

      const actionRegex = /\[ACTION:\s*(\{.*?\})\s*\]/g;
      const actions: CopilotAction[] = [];
      let match;
      while ((match = actionRegex.exec(rawReply)) !== null) {
        try {
          actions.push(JSON.parse(match[1]) as CopilotAction);
        } catch (err) {
          console.error('Failed to parse action JSON:', match[1], err);
        }
      }
      const cleanText = rawReply.replace(actionRegex, '').trim();

      const botMsgId = `bot-${Date.now()}`;
      const initialRecords: ActionExecutionRecord[] = actions.map((action) => ({
        action,
        status: hasFullControl ? 'pending' : 'manual',
        detail: hasFullControl ? 'Running on attached hardware...' : 'Read-only mode (not executed)',
      }));

      const botMessage: ChatMessage = {
        id: botMsgId,
        role: 'model',
        text: cleanText || 'Executed requested hardware actions:',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        actionsExecuted: actions,
        actionResults: initialRecords,
        modelUsed: data.model || selectedModel,
      };

      setMessages((prev) => [...prev, botMessage]);

      if (hasFullControl && actions.length > 0) {
        void runCopilotActionsAsync(botMsgId, actions);
      }
    } catch (err: any) {
      console.error('Copilot Communication Error:', err);
      const errMsg = err?.message || 'Unable to reach /api/copilot/chat.';
      onLogTelemetry?.('warn', `Copilot API failed: ${errMsg}`);
      setMessages((prev) => [
        ...prev,
        {
          id: `bot-error-${Date.now()}`,
          role: 'model',
          text: errMsg,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          modelUsed: selectedModel,
          isError: true,
          errorCode: 'NETWORK_OR_SERVER_ERROR',
          retryPrompt: prompt,
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/40 backdrop-blur-sm animate-in fade-in duration-200">
      <div
        className={`w-full transition-all duration-300 flex flex-col rounded-t-3xl sm:rounded-3xl border border-slate-200 bg-white text-slate-900 shadow-2xl overflow-hidden ${
          isExpanded ? 'max-w-5xl h-[92vh]' : 'max-w-2xl h-[85vh] sm:h-[680px]'
        }`}
      >
        {/* Header Bar */}
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between select-none">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-2xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <Bot className="w-5 h-5" />
            </div>

            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold tracking-tight text-slate-900">
                  PowerStage Pro AI Copilot
                </h3>
                <span
                  className={`px-2 py-0.5 text-[10px] font-bold rounded-md flex items-center gap-1 border ${
                    hasFullControl
                      ? 'bg-blue-50 text-blue-700 border-blue-200'
                      : 'bg-slate-100 text-slate-600 border-slate-200'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      hasFullControl ? 'bg-blue-600' : 'bg-slate-400'
                    }`}
                  />
                  <span>{hasFullControl ? 'FULL CONTROL' : 'READ ONLY'}</span>
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                Target: <span className="font-semibold text-blue-600">{selectedProfile.name}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <select
              value={selectedModel}
              onChange={(e) => {
                const next = e.target.value as CopilotModelId;
                setSelectedModel(next);
                try {
                  localStorage.setItem('powerstage_copilot_model_v1', next);
                } catch {}
              }}
              className="text-[11px] font-mono px-2.5 py-1 rounded-xl border cursor-pointer bg-white border-slate-300 text-slate-900"
              title="Select OpenAI ChatGPT or Google Gemini Engine"
            >
              <optgroup label="OpenAI ChatGPT">
                <option value="gpt-4o">ChatGPT · gpt-4o</option>
                <option value="gpt-4o-mini">ChatGPT · gpt-4o-mini (Fast)</option>
                <option value="gpt-4.1">ChatGPT · gpt-4.1</option>
                <option value="gpt-4.1-mini">ChatGPT · gpt-4.1-mini</option>
                <option value="o3-mini">ChatGPT · o3-mini (Reasoning)</option>
              </optgroup>
              <optgroup label="Google Gemini">
                <option value="gemini-4-hydrogen">Gemini · gemini-4-hydrogen</option>
                <option value="gemini-3.1-flash-lite">Gemini · gemini-3.1-flash-lite</option>
              </optgroup>
            </select>

            <button
              onClick={() => setHasFullControl(!hasFullControl)}
              className={`p-1.5 rounded-xl border text-xs transition-colors cursor-pointer ${
                hasFullControl
                  ? 'bg-blue-50 text-blue-700 border-blue-200'
                  : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-100'
              }`}
              title={
                hasFullControl
                  ? 'Autonomous actions execute on connected hardware'
                  : 'Read-only mode: hardware actions paused'
              }
            >
              <ShieldCheck className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setShowWebhookConfig((prev) => !prev)}
              className={`p-1.5 rounded-xl border text-xs transition-colors cursor-pointer ${
                showWebhookConfig || webhookUrl
                  ? 'bg-blue-50 text-blue-700 border-blue-200'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
              title="Configure Staging Audit Webhook Endpoint"
            >
              <Sliders className="w-4 h-4" />
            </button>

            <button
              onClick={() => setIsExpanded(!isExpanded)}
              className="hidden sm:flex p-1.5 rounded-xl border bg-white text-slate-600 border-slate-200 hover:bg-slate-100 text-xs transition-colors cursor-pointer"
            >
              {isExpanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>

            <button
              onClick={onClose}
              className="p-1.5 rounded-xl border bg-white text-slate-600 border-slate-200 hover:bg-slate-100 hover:text-slate-900 text-xs transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Live Hardware Link Bar (Works Even Offline / Without AI Credits) */}
        <div className="px-5 py-2 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <span
              className={`w-2 h-2 rounded-full ${
                hardwareLink !== 'none' ? 'bg-blue-600' : 'bg-slate-400'
              }`}
            />
            <span className="font-semibold text-slate-800">
              {hardwareLink === 'usb_otg'
                ? `USB-C OTG Connected (${hostBridgeLabel})`
                : hardwareLink === 'host_bridge'
                ? `Local Hub Connected (${hostBridgeLabel})`
                : 'No Target Phone Connected'}
            </span>
          </div>
          {onOpenStagingWizard && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenStagingWizard('pair_usb');
                }}
                className="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 font-semibold text-[11px] flex items-center gap-1 cursor-pointer"
              >
                <Usb className="w-3 h-3 text-blue-600" />
                <span>{hardwareLink === 'none' ? 'Pair Phone' : 'Check Link'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenStagingWizard('exit_setup');
                }}
                className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold text-[11px] flex items-center gap-1 cursor-pointer"
              >
                <Zap className="w-3 h-3" />
                <span>Skip Setup Wizard</span>
              </button>
            </div>
          )}
        </div>

        {providerStatus.loaded &&
          getProviderForModel(selectedModel) === 'openai' &&
          !providerStatus.openaiConfigured && (
            <div className="px-5 py-2 border-b border-amber-200 bg-amber-50 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-900">
              <span>
                <strong>OpenAI ChatGPT selected:</strong> Add <code className="font-mono font-semibold">OPENAI_API_KEY</code> in <strong>Settings → Secrets</strong> to activate live ChatGPT responses (kept strictly server-side).
              </span>
              {providerStatus.geminiConfigured && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedModel('gemini-4-hydrogen');
                    try {
                      localStorage.setItem('powerstage_copilot_model_v1', 'gemini-4-hydrogen');
                    } catch {}
                  }}
                  className="px-2 py-0.5 rounded-lg border border-amber-300 bg-white hover:bg-amber-100 text-amber-900 font-semibold cursor-pointer whitespace-nowrap"
                >
                  Use Gemini Now
                </button>
              )}
            </div>
          )}

        {showWebhookConfig && (
          <div className="px-5 py-2.5 border-b border-slate-200 bg-slate-50 flex items-center gap-2 text-xs">
            <span className="font-mono text-[11px] text-slate-600 shrink-0">Audit Webhook URL:</span>
            <input
              type="url"
              value={webhookUrl}
              onChange={(e) => {
                const next = e.target.value;
                setWebhookUrl(next);
                try {
                  localStorage.setItem('powerstage_audit_webhook_url_v1', next);
                } catch {}
              }}
              placeholder="https://hooks.example.com/powerstage-audit"
              className="flex-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-slate-900 font-mono text-[11px]"
            />
          </div>
        )}

        {/* Conversation Thread Canvas */}
        <div className="flex-1 p-4 sm:p-6 overflow-y-auto space-y-4 scrollbar-thin bg-slate-50">
          {messages.map((msg) => {
            const isBot = msg.role === 'model';
            return (
              <div
                key={msg.id}
                className={`flex gap-3 max-w-[90%] ${isBot ? 'mr-auto' : 'ml-auto flex-row-reverse'}`}
              >
                {isBot && (
                  <div
                    className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 shadow-xs mt-0.5 ${
                      msg.isError
                        ? 'bg-slate-800'
                        : 'bg-blue-600'
                    }`}
                  >
                    {msg.isError ? (
                      <AlertTriangle className="w-4 h-4 text-white" />
                    ) : (
                      <Sparkles className="w-4 h-4 text-white" />
                    )}
                  </div>
                )}

                <div className="space-y-2 min-w-0">
                  <div
                    className={`p-4 rounded-2xl text-xs sm:text-sm leading-relaxed ${
                      msg.isError
                        ? 'bg-white border border-rose-200 text-slate-900 shadow-xs'
                        : isBot
                        ? 'bg-white border border-slate-200 text-slate-900 shadow-xs'
                        : 'bg-blue-600 text-white shadow-sm'
                    }`}
                  >
                    {msg.isError && (
                      <div className="flex items-center justify-between gap-2 mb-2 pb-2 border-b border-slate-200">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-rose-700 font-mono">
                          {msg.modelUsed && getProviderForModel(msg.modelUsed as CopilotModelId) === 'openai'
                            ? 'OpenAI ChatGPT Request Blocked'
                            : 'Gemini AI Request Blocked'}{' '}
                          ({msg.errorCode || 'ERROR'})
                        </span>
                      </div>
                    )}

                    <div className="whitespace-pre-wrap font-sans break-words">{msg.text}</div>

                    {msg.isError && (
                      <div className="mt-3 pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] text-slate-600">
                          {msg.errorCode === 'OPENAI_KEY_MISSING' || msg.errorCode === 'OPENAI_API_KEY_INVALID'
                            ? 'Set OPENAI_API_KEY in Settings -> Secrets, or switch to another model in the selector above.'
                            : msg.errorCode === 'OPENAI_QUOTA_EXCEEDED'
                            ? 'Check your OpenAI API billing quota or switch models above.'
                            : msg.errorCode === 'CREDITS_DEPLETED'
                            ? 'Add credits in AI Studio or switch to OpenAI ChatGPT above. Direct hardware buttons still work without AI.'
                            : 'Check your connection or retry the request.'}
                        </span>
                        {msg.retryPrompt && (
                          <button
                            type="button"
                            onClick={() => void handleSendMessage(msg.retryPrompt)}
                            disabled={isLoading}
                            className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>Retry</span>
                          </button>
                        )}
                      </div>
                    )}

                    {msg.actionResults && msg.actionResults.length > 0 && (
                      <div className="mt-3 pt-3 border-t border-slate-200 space-y-1.5">
                        <span className="text-[10px] font-bold font-mono tracking-wider uppercase text-slate-600 block">
                          Hardware Action Verification:
                        </span>
                        {msg.actionResults.map((rec, actIdx) => {
                          const act = rec.action;
                          const badgeStyles =
                            rec.status === 'executed'
                              ? 'bg-blue-50 border-blue-200 text-blue-950'
                              : rec.status === 'failed'
                              ? 'bg-rose-50 border-rose-200 text-rose-900'
                              : rec.status === 'pending'
                              ? 'bg-slate-50 border-slate-300 text-slate-900'
                              : 'bg-slate-50 border-slate-200 text-slate-700';

                          return (
                            <div
                              key={actIdx}
                              className={`p-2.5 rounded-xl text-xs font-mono space-y-1 border ${badgeStyles}`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5 truncate">
                                  {rec.status === 'executed' && (
                                    <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                                  )}
                                  {rec.status === 'failed' && (
                                    <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                                  )}
                                  {rec.status === 'pending' && (
                                    <RefreshCw className="w-3.5 h-3.5 text-blue-600 animate-spin shrink-0" />
                                  )}
                                  {rec.status === 'manual' && (
                                    <Clock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                  )}
                                  <span className="font-bold">{act.type}</span>
                                  {act.command && (
                                    <span className="opacity-75 truncate">: {act.command}</span>
                                  )}
                                  {act.profileId && (
                                    <span className="opacity-75 truncate">: {act.profileId}</span>
                                  )}
                                  {act.tab && <span className="opacity-75 truncate">: {act.tab}</span>}
                                </div>
                                <span className="text-[10px] uppercase font-bold shrink-0">
                                  {rec.status === 'executed'
                                    ? `Executed${rec.transport ? ` · ${rec.transport}` : ''}`
                                    : rec.status === 'failed'
                                    ? 'Failed'
                                    : rec.status === 'pending'
                                    ? 'Running'
                                    : 'Read Only'}
                                </span>
                              </div>
                              {rec.detail && (
                                <div className="text-[11px] opacity-85 break-words pl-5">
                                  {rec.detail}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div
                    className={`flex items-center gap-2 text-[10px] px-1 text-slate-500 ${
                      isBot ? '' : 'justify-end'
                    }`}
                  >
                    <span>{msg.timestamp}</span>
                    {msg.modelUsed && <span>· {msg.modelUsed}</span>}
                  </div>
                </div>
              </div>
            );
          })}

          {isLoading && (
            <div className="flex gap-3 mr-auto max-w-[80%]">
              <div className="w-8 h-8 rounded-xl bg-blue-600 flex items-center justify-center shrink-0 shadow-xs">
                <Sparkles className="w-4 h-4 text-white" />
              </div>
              <div className="p-4 rounded-2xl text-xs flex items-center gap-2 border bg-white border-slate-200 text-slate-600">
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-600" />
                <span>Copilot processing request...</span>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Quick Action Suggestion Dock */}
        <div className="px-4 py-2 border-t border-slate-200 bg-white overflow-x-auto flex items-center gap-2 scrollbar-none select-none">
          <span className="text-[10px] font-bold uppercase text-slate-500 shrink-0 font-mono">
            Suggested:
          </span>
          {[
            'Dismiss setup wizard now',
            'Switch to Samsung S25 Ultra (One UI 8.5)',
            'Grant WRITE_SECURE_SETTINGS',
            'Open Local ADB Terminal',
            'Check device provisioning flag',
            'Dispatch staging webhook',
          ].map((promptText, idx) => (
            <button
              key={idx}
              onClick={() => void handleSendMessage(promptText)}
              className="px-3 py-1 rounded-xl text-xs whitespace-nowrap transition-all border cursor-pointer bg-slate-50 text-slate-800 hover:bg-slate-100 border-slate-200"
            >
              {promptText}
            </button>
          ))}
        </div>

        {/* Message Input Form */}
        <div className="p-4 border-t border-slate-200 bg-white">
          <div className="relative flex items-center gap-2">
            <textarea
              ref={inputRef}
              rows={1}
              value={inputMessage}
              onChange={(e) => setInputMessage(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSendMessage();
                }
              }}
              placeholder={`Ask Copilot to stage ${selectedProfile.name} (or use Pair Phone / Skip Setup Wizard above)...`}
              className="w-full px-4 py-3 rounded-2xl text-xs sm:text-sm resize-none border border-slate-300 bg-slate-50 text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
            <button
              onClick={() => void handleSendMessage()}
              disabled={!inputMessage.trim() || isLoading}
              className="px-4 py-3 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white rounded-2xl shadow-xs transition-all flex items-center justify-center cursor-pointer shrink-0"
            >
              <Send className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
