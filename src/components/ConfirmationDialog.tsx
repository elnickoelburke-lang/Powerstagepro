import React, { useEffect } from 'react';
import { ConfirmationDialogState, WizardExitTriggerConfig } from '../types';
import { formatIntervalLabel } from '../utils/triggerPreferences';
import {
  Smartphone,
  Check,
  X,
  ShieldAlert,
  Zap,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Wrench,
} from 'lucide-react';

interface ConfirmationDialogProps {
  dialogState: ConfirmationDialogState;
  onConfirm: () => void;
  onReject: () => void;
  onOpenDiagnostics?: () => void;
  triggerConfig?: WizardExitTriggerConfig;
  phoneCredits?: number;
  isUnlimitedCredits?: boolean;
  onOpenIap?: () => void;
}

export const ConfirmationDialog: React.FC<ConfirmationDialogProps> = ({
  dialogState,
  onConfirm,
  onReject,
  onOpenDiagnostics,
  triggerConfig,
  phoneCredits = 0,
  isUnlimitedCredits = false,
  onOpenIap,
}) => {
  const compatReport = dialogState.compatibilityReport;
  const isBlocked = compatReport ? !compatReport.canProceed : false;

  useEffect(() => {
    if (!dialogState.isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'y' || e.key === 'Y' || e.key === 'Enter') {
        e.preventDefault();
        onConfirm();
      } else if (e.key === 'n' || e.key === 'N' || e.key === 'Escape') {
        e.preventDefault();
        onReject();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [dialogState.isOpen, onConfirm, onReject, isBlocked]);

  if (!dialogState.isOpen) return null;

  const { deviceName, bootTimestamp, source, oemProfile } = dialogState;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm"
    >
      <div className="relative w-full max-w-lg bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden transition-all text-slate-900">
        {/* Top Accent Bar */}
        <div className={`h-1.5 w-full ${
          isBlocked
            ? 'bg-gradient-to-r from-rose-600 via-rose-500 to-amber-500'
            : 'bg-gradient-to-r from-blue-600 via-cyan-500 to-emerald-500'
        }`} />

        <div className="p-6">
          {/* Header Zone */}
          <div className="flex items-start gap-4">
            <div className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border ${
              isBlocked
                ? 'bg-rose-50 border-rose-200 text-rose-600'
                : 'bg-blue-50 border-blue-200 text-blue-600'
            }`}>
              <Smartphone className="w-6 h-6" />
            </div>

            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 text-xs text-slate-500 mb-1">
                <span>Phone Boot Detected</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{bootTimestamp}</span>
                <span aria-hidden="true">·</span>
                <span className="capitalize">{source.replace('_', ' ')}</span>
              </div>

              <h2
                id="dialog-title"
                className="text-lg font-semibold text-slate-900 tracking-tight"
              >
                Exit Setup Wizard?
              </h2>
            </div>
          </div>

          {/* Central Question Prompt */}
          <div className="mt-4 p-4 rounded-xl bg-slate-50 border border-slate-200">
            <p className="text-sm font-medium text-slate-900">
              The phone <span className="text-blue-700 font-semibold">{deviceName}</span> was detected with setup wizard active.
            </p>
            <p className="mt-1 text-sm text-slate-600">
              Do you wish to exit the setup wizard immediately and proceed directly to the home screen?
            </p>

            <div className="mt-3 pt-3 border-t border-slate-200 flex flex-col gap-1.5 text-xs text-slate-600">
              <div className="flex items-center justify-between">
                <span>Active Package</span>
                <code className="text-slate-900 font-mono">{oemProfile.setupPackage}</code>
              </div>
              <div className="flex items-center justify-between">
                <span>OEM Profile</span>
                <span className="text-slate-900 font-medium">{oemProfile.name}</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Trigger Signal</span>
                <span className="text-emerald-700 font-mono">sys.boot_completed = 1</span>
              </div>
              {triggerConfig && (
                <div className="flex items-center justify-between pt-1 border-t border-slate-200">
                  <span>Trigger Mode</span>
                  <span className={`font-mono font-medium ${
                    triggerConfig.type === 'startup_immediate' ? 'text-emerald-700' : triggerConfig.type === 'time_interval' ? 'text-cyan-700' : 'text-purple-700'
                  }`}>
                    {triggerConfig.type === 'startup_immediate' && 'Immediate on Startup (0s)'}
                    {triggerConfig.type === 'time_interval' && `Delayed (${formatIntervalLabel(triggerConfig.intervalSeconds)})`}
                    {triggerConfig.type === 'app_launch' && `On Launch: ${triggerConfig.triggerAppName || triggerConfig.triggerAppPackage}`}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* PRE-FLIGHT COMPATIBILITY VERIFICATION CARD */}
          {compatReport && (
            <div className={`mt-4 p-3.5 rounded-xl border ${
              isBlocked
                ? 'bg-rose-50 border-rose-200 text-rose-900'
                : compatReport.overallStatus === 'warning'
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-emerald-50 border-emerald-200 text-emerald-900'
            }`}>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  {isBlocked ? (
                    <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  ) : compatReport.overallStatus === 'warning' ? (
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  )}
                  <span className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                    {isBlocked ? 'Compatibility Verification: Failed' : 'Compatibility Verification: Passed'}
                  </span>
                </div>

                {onOpenDiagnostics && (
                  <button
                    type="button"
                    onClick={onOpenDiagnostics}
                    className="text-[11px] text-blue-700 hover:text-blue-800 flex items-center gap-1 font-mono cursor-pointer"
                  >
                    <span>Diagnostics</span>
                    <Wrench className="w-3 h-3" />
                  </button>
                )}
              </div>

              {isBlocked ? (
                <div className="mt-2 text-xs space-y-1.5">
                  <p className="text-rose-800 font-medium">
                    Device fails minimum OS version or hardware requirements. Setup wizard exit is blocked to prevent kernel panic or system lockup.
                  </p>
                  <div className="bg-white rounded-lg p-2.5 border border-rose-200 font-mono text-[11px] text-rose-700 space-y-1">
                    {compatReport.failureReasons.map((reason, i) => (
                      <div key={i} className="flex items-start gap-1.5">
                        <span className="text-rose-600 font-bold shrink-0">✕</span>
                        <span>{reason}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[10px] font-mono">
                  <div className="bg-white p-1.5 rounded border border-slate-200">
                    <span className="text-slate-500 block">OS Ver</span>
                    <span className="text-emerald-700 font-semibold truncate block">
                      {compatReport.checks.find((c) => c.id === 'os_version')?.measured.split(' ')[1] || 'OK'}
                    </span>
                  </div>
                  <div className="bg-white p-1.5 rounded border border-slate-200">
                    <span className="text-slate-500 block">RAM</span>
                    <span className="text-emerald-700 font-semibold truncate block">
                      {compatReport.checks.find((c) => c.id === 'ram')?.measured.split('(')[1]?.replace(')', '') || 'OK'}
                    </span>
                  </div>
                  <div className="bg-white p-1.5 rounded border border-slate-200">
                    <span className="text-slate-500 block">Disk Free</span>
                    <span className="text-emerald-700 font-semibold truncate block">
                      {compatReport.checks.find((c) => c.id === 'storage')?.measured.split(' ')[0] || 'OK'} GB
                    </span>
                  </div>
                  <div className="bg-white p-1.5 rounded border border-slate-200">
                    <span className="text-slate-500 block">Power</span>
                    <span className="text-emerald-700 font-semibold truncate block">
                      {compatReport.checks.find((c) => c.id === 'battery')?.measured.split(' ')[0] || 'OK'}
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}

          {!isBlocked && (
            <div className="mt-4 grid grid-cols-2 gap-3 text-xs text-slate-600">
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                <span className="font-medium text-slate-900 flex items-center gap-1.5 mb-1">
                  <Zap className="w-3.5 h-3.5 text-emerald-600" />
                  Select Yes
                </span>
                <span>Disables setup wizard, marks device provisioned, and unlocks launcher immediately.</span>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                <span className="font-medium text-slate-900 flex items-center gap-1.5 mb-1">
                  <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
                  Select No
                </span>
                <span>Leaves setup wizard untouched to manually complete Wi-Fi and account steps.</span>
              </div>
            </div>
          )}

          {/* Action Buttons */}
          <div className="mt-6 flex flex-col sm:flex-row items-center justify-between gap-3 pt-4 border-t border-slate-200">
            {onOpenDiagnostics && isBlocked ? (
              <button
                type="button"
                onClick={onOpenDiagnostics}
                className="w-full sm:w-auto px-3.5 py-2 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Wrench className="w-3.5 h-3.5 text-blue-600" />
                <span>Fix Specs / Switch Preset</span>
              </button>
            ) : onOpenIap ? (
              <button
                type="button"
                onClick={onOpenIap}
                className="w-full sm:w-auto px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 flex items-center justify-center gap-2 cursor-pointer transition-colors"
                title="Manage Enterprise Staging License"
              >
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                <span>
                  {isUnlimitedCredits
                    ? 'Enterprise Lab License Active'
                    : phoneCredits > 0
                    ? `${phoneCredits} Certified Pass${phoneCredits === 1 ? '' : 'es'} Active`
                    : 'Staging Pass Required ($29)'}
                </span>
              </button>
            ) : <div />}

            <div className="w-full sm:w-auto flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onReject}
                className="flex-1 sm:flex-none px-4 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <X className="w-4 h-4 text-slate-500" />
                <span>No, Keep Setup</span>
                <kbd className="hidden sm:inline-block ml-1 px-1.5 py-0.5 text-[10px] font-mono text-slate-500 bg-slate-100 border border-slate-200 rounded">
                  N
                </kbd>
              </button>

              <button
                type="button"
                onClick={onConfirm}
                className={`flex-1 sm:flex-none px-5 py-2 text-sm font-semibold rounded-lg shadow-xs transition-all flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer ${
                  isBlocked
                    ? 'bg-amber-600 hover:bg-amber-700 text-white'
                    : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                }`}
              >
                {isBlocked ? (
                  <>
                    <AlertTriangle className="w-4 h-4" />
                    <span>Exit Wizard (Override Warning)</span>
                  </>
                ) : (
                  <>
                    <Check className="w-4 h-4" />
                    <span>Yes, Exit Setup Wizard</span>
                    <kbd className="hidden sm:inline-block ml-1 px-1.5 py-0.5 text-[10px] font-mono text-emerald-950 bg-emerald-200 rounded">
                      Y
                    </kbd>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
