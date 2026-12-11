import React, { useState } from 'react';
import {
  Zap,
  Clock,
  Smartphone,
  Check,
  X,
  Sliders,
} from 'lucide-react';
import { WizardExitTriggerConfig, WizardExitTriggerType } from '../types';
import {
  COMMON_TRIGGER_APPS,
  COMMON_INTERVAL_PRESETS,
  formatIntervalLabel,
} from '../utils/triggerPreferences';

interface ExitTriggerSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentConfig: WizardExitTriggerConfig;
  onSaveConfig: (newConfig: WizardExitTriggerConfig) => void;
}

export const ExitTriggerSettingsModal: React.FC<ExitTriggerSettingsModalProps> = ({
  isOpen,
  onClose,
  currentConfig,
  onSaveConfig,
}) => {
  const [selectedType, setSelectedType] = useState<WizardExitTriggerType>(currentConfig.type);
  const [intervalSeconds, setIntervalSeconds] = useState<number>(currentConfig.intervalSeconds || 300);
  const [customMinutesInput, setCustomMinutesInput] = useState<string>(
    String(Math.round((currentConfig.intervalSeconds || 300) / 60))
  );
  const [triggerAppPackage, setTriggerAppPackage] = useState<string>(
    currentConfig.triggerAppPackage || 'com.android.chrome'
  );
  const [triggerAppName, setTriggerAppName] = useState<string>(
    currentConfig.triggerAppName || 'Google Chrome'
  );
  const [autoHomeOnExit, setAutoHomeOnExit] = useState<boolean>(currentConfig.autoHomeOnExit !== false);

  if (!isOpen) return null;

  const handleSave = () => {
    let finalSeconds = intervalSeconds;
    if (selectedType === 'time_interval') {
      const parsedMins = parseFloat(customMinutesInput);
      if (!isNaN(parsedMins) && parsedMins > 0) {
        finalSeconds = Math.round(parsedMins * 60);
      }
    }

    const newConfig: WizardExitTriggerConfig = {
      type: selectedType,
      intervalSeconds: finalSeconds,
      triggerAppPackage: triggerAppPackage.trim() || 'com.android.chrome',
      triggerAppName: triggerAppName.trim() || 'Custom App',
      autoHomeOnExit,
      notifyOnExit: true,
    };

    onSaveConfig(newConfig);
    onClose();
  };

  const handleSelectPresetApp = (app: { name: string; package: string }) => {
    setTriggerAppPackage(app.package);
    setTriggerAppName(app.name);
  };

  const handleSelectIntervalPreset = (seconds: number) => {
    setIntervalSeconds(seconds);
    setCustomMinutesInput(String(seconds / 60));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-2xl bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col text-slate-900">
        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
              <Sliders className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                Setup Wizard Exit Triggers
                <span className="px-2 py-0.5 text-[10px] font-mono bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
                  Stored Preference
                </span>
              </h3>
              <p className="text-xs text-slate-500">
                Choose when and how Android setup wizards are dismissed on live devices
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200/70 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Content */}
        <div className="p-6 overflow-y-auto space-y-5 text-sm text-slate-700 bg-white">
          <div className="space-y-3">
            <label className="text-xs font-semibold text-slate-700 uppercase tracking-wider block">
              Select Trigger Condition
            </label>

            <div className="grid grid-cols-1 gap-3">
              {/* Option A */}
              <div
                onClick={() => setSelectedType('startup_immediate')}
                className={`p-4 rounded-xl border transition-all cursor-pointer ${
                  selectedType === 'startup_immediate'
                    ? 'bg-emerald-50 border-emerald-500 ring-1 ring-emerald-500/30 shadow-xs'
                    : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className={`p-2 rounded-lg shrink-0 ${
                      selectedType === 'startup_immediate' ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'
                    }`}>
                      <Zap className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-900 text-sm">
                          a) Exit Immediately on Phone Startup
                        </span>
                        <span className="px-1.5 py-0.5 text-[10px] font-mono bg-emerald-100 text-emerald-800 rounded border border-emerald-200">
                          0 ms (Instant)
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                        The moment <code className="text-emerald-700 bg-white px-1 rounded font-mono text-[11px]">sys.boot_completed=1</code> is detected, the setup wizard is disabled and the phone proceeds to the Home Screen.
                      </p>
                    </div>
                  </div>
                  <input
                    type="radio"
                    name="exit_trigger"
                    checked={selectedType === 'startup_immediate'}
                    onChange={() => setSelectedType('startup_immediate')}
                    className="mt-1 text-emerald-600 focus:ring-0 cursor-pointer"
                  />
                </div>
              </div>

              {/* Option B */}
              <div
                onClick={() => setSelectedType('time_interval')}
                className={`p-4 rounded-xl border transition-all cursor-pointer ${
                  selectedType === 'time_interval'
                    ? 'bg-cyan-50 border-cyan-500 ring-1 ring-cyan-500/30 shadow-xs'
                    : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className={`p-2 rounded-lg shrink-0 ${
                      selectedType === 'time_interval' ? 'bg-cyan-100 text-cyan-700' : 'bg-slate-200 text-slate-600'
                    }`}>
                      <Clock className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-900 text-sm">
                          b) Exit After a Specific Time Interval
                        </span>
                        <span className="px-1.5 py-0.5 text-[10px] font-mono bg-cyan-100 text-cyan-800 rounded border border-cyan-200">
                          {formatIntervalLabel(intervalSeconds)}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                        Phone remains in setup wizard until the specified countdown elapses after startup, then dismisses the wizard.
                      </p>
                    </div>
                  </div>
                  <input
                    type="radio"
                    name="exit_trigger"
                    checked={selectedType === 'time_interval'}
                    onChange={() => setSelectedType('time_interval')}
                    className="mt-1 text-cyan-600 focus:ring-0 cursor-pointer"
                  />
                </div>

                {selectedType === 'time_interval' && (
                  <div className="mt-4 pt-3 border-t border-slate-200 space-y-3" onClick={(e) => e.stopPropagation()}>
                    <span className="text-[11px] font-semibold text-slate-700 block">
                      Choose Interval Preset:
                    </span>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {COMMON_INTERVAL_PRESETS.map((p) => (
                        <button
                          key={p.seconds}
                          type="button"
                          onClick={() => handleSelectIntervalPreset(p.seconds)}
                          className={`p-2 rounded-lg text-left border transition-all cursor-pointer ${
                            intervalSeconds === p.seconds
                              ? 'bg-white border-cyan-500 text-cyan-900 shadow-xs'
                              : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <div className="text-xs font-bold">{p.label}</div>
                          <div className="text-[10px] text-slate-500 truncate">{p.description}</div>
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-3 pt-1">
                      <span className="text-xs text-slate-600">Or custom duration (minutes):</span>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min="0.5"
                          max="120"
                          step="0.5"
                          value={customMinutesInput}
                          onChange={(e) => {
                            setCustomMinutesInput(e.target.value);
                            const val = parseFloat(e.target.value);
                            if (!isNaN(val) && val > 0) {
                              setIntervalSeconds(Math.round(val * 60));
                            }
                          }}
                          className="w-20 bg-white border border-slate-300 rounded-lg px-2.5 py-1 text-xs text-slate-900 text-center font-mono focus:outline-none focus:ring-1 focus:ring-cyan-500"
                        />
                        <span className="text-xs text-slate-500">mins ({intervalSeconds} seconds)</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Option C */}
              <div
                onClick={() => setSelectedType('app_launch')}
                className={`p-4 rounded-xl border transition-all cursor-pointer ${
                  selectedType === 'app_launch'
                    ? 'bg-purple-50 border-purple-500 ring-1 ring-purple-500/30 shadow-xs'
                    : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className={`p-2 rounded-lg shrink-0 ${
                      selectedType === 'app_launch' ? 'bg-purple-100 text-purple-700' : 'bg-slate-200 text-slate-600'
                    }`}>
                      <Smartphone className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-900 text-sm">
                          c) Exit When a Specific App is Launched
                        </span>
                        <span className="px-1.5 py-0.5 text-[10px] font-mono bg-purple-100 text-purple-800 rounded border border-purple-200">
                          {triggerAppName}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                        Device remains in setup until the designated app is launched, then clears the setup wizard and marks provisioning complete.
                      </p>
                    </div>
                  </div>
                  <input
                    type="radio"
                    name="exit_trigger"
                    checked={selectedType === 'app_launch'}
                    onChange={() => setSelectedType('app_launch')}
                    className="mt-1 text-purple-600 focus:ring-0 cursor-pointer"
                  />
                </div>

                {selectedType === 'app_launch' && (
                  <div className="mt-4 pt-3 border-t border-slate-200 space-y-3" onClick={(e) => e.stopPropagation()}>
                    <span className="text-[11px] font-semibold text-slate-700 block">
                      Choose Target Trigger App Preset:
                    </span>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {COMMON_TRIGGER_APPS.map((app) => (
                        <button
                          key={app.package}
                          type="button"
                          onClick={() => handleSelectPresetApp(app)}
                          className={`p-2 rounded-lg text-left border transition-all cursor-pointer ${
                            triggerAppPackage === app.package
                              ? 'bg-white border-purple-500 text-purple-900 shadow-xs'
                              : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <div className="text-xs font-bold truncate">{app.name}</div>
                          <div className="text-[10px] text-slate-500 font-mono truncate">{app.package}</div>
                        </button>
                      ))}
                    </div>

                    <div className="space-y-1.5 pt-1">
                      <label className="text-xs text-slate-600 block">
                        Or specify custom Android package name:
                      </label>
                      <input
                        type="text"
                        value={triggerAppPackage}
                        onChange={(e) => {
                          setTriggerAppPackage(e.target.value);
                          setTriggerAppName('Custom App');
                        }}
                        placeholder="e.g. com.mycompany.app"
                        className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-xs text-slate-900 font-mono focus:outline-none focus:ring-1 focus:ring-purple-500"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-slate-700">
                Immediately trigger Home Screen intent (<code className="text-emerald-700 bg-white px-1 rounded font-mono text-[10px]">android.intent.category.HOME</code>) when trigger fires
              </span>
              <input
                type="checkbox"
                checked={autoHomeOnExit}
                onChange={(e) => setAutoHomeOnExit(e.target.checked)}
                className="rounded bg-white border-slate-300 text-emerald-600 w-4 h-4 cursor-pointer"
              />
            </label>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-slate-200 bg-slate-50">
          <div className="text-xs text-slate-500">
            Preferences automatically persist across sessions
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-700 hover:text-slate-900 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <Check className="w-4 h-4" />
              <span>Save Trigger Preferences</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
