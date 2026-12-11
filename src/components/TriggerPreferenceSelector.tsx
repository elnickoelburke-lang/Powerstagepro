import React from 'react';
import { Zap, Clock, Smartphone, SlidersHorizontal, ChevronRight } from 'lucide-react';
import { WizardExitTriggerConfig } from '../types';
import { formatIntervalLabel } from '../utils/triggerPreferences';

interface TriggerPreferenceSelectorProps {
  config: WizardExitTriggerConfig;
  onOpenModal?: () => void;
  className?: string;
  variant?: 'compact' | 'card' | 'badge';
}

export const TriggerPreferenceSelector: React.FC<TriggerPreferenceSelectorProps> = ({
  config,
  onOpenModal,
  className = '',
  variant = 'compact',
}) => {
  if (variant === 'badge') {
    return (
      <button
        onClick={onOpenModal}
        disabled={!onOpenModal}
        className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono rounded-lg border transition-all ${
          onOpenModal ? 'cursor-pointer' : 'cursor-default'
        } ${
          config.type === 'startup_immediate'
            ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
            : config.type === 'time_interval'
            ? 'bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-100'
            : 'bg-purple-50 border-purple-200 text-purple-700 hover:bg-purple-100'
        } ${className}`}
        title="Configure custom setup wizard exit trigger (Immediate, Interval, or App Launch)"
      >
        {config.type === 'startup_immediate' && <Zap className="w-3.5 h-3.5 text-emerald-600" />}
        {config.type === 'time_interval' && <Clock className="w-3.5 h-3.5 text-blue-600" />}
        {config.type === 'app_launch' && <Smartphone className="w-3.5 h-3.5 text-purple-600" />}
        <span className="font-semibold">
          {config.type === 'startup_immediate' && 'Trigger: Immediate'}
          {config.type === 'time_interval' && `Trigger: ${formatIntervalLabel(config.intervalSeconds)}`}
          {config.type === 'app_launch' && `Trigger: ${config.triggerAppName || 'App'}`}
        </span>
        {onOpenModal && <SlidersHorizontal className="w-3 h-3 text-slate-500 ml-0.5" />}
      </button>
    );
  }

  if (variant === 'card') {
    return (
      <div className={`p-4 rounded-xl bg-white border border-slate-200 shadow-xs ${className}`}>
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className={`p-2 rounded-lg ${
              config.type === 'startup_immediate'
                ? 'bg-emerald-50 text-emerald-600 border border-emerald-200'
                : config.type === 'time_interval'
                ? 'bg-blue-50 text-blue-600 border border-blue-200'
                : 'bg-purple-50 text-purple-600 border border-purple-200'
            }`}>
              {config.type === 'startup_immediate' && <Zap className="w-5 h-5" />}
              {config.type === 'time_interval' && <Clock className="w-5 h-5" />}
              {config.type === 'app_launch' && <Smartphone className="w-5 h-5" />}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Wizard Exit Trigger
                </span>
                <span className={`px-1.5 py-0.2 text-[10px] font-mono rounded border ${
                  config.type === 'startup_immediate'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : config.type === 'time_interval'
                    ? 'bg-blue-50 text-blue-700 border-blue-200'
                    : 'bg-purple-50 text-purple-700 border-purple-200'
                }`}>
                  {config.type === 'startup_immediate' && 'Immediate'}
                  {config.type === 'time_interval' && formatIntervalLabel(config.intervalSeconds)}
                  {config.type === 'app_launch' && config.triggerAppName}
                </span>
              </div>
              <p className="text-xs text-slate-600 mt-0.5">
                {config.type === 'startup_immediate' && 'Fires the moment phone startup completes (sys.boot_completed=1).'}
                {config.type === 'time_interval' && `Fires after ${formatIntervalLabel(config.intervalSeconds)} delay from startup.`}
                {config.type === 'app_launch' && `Fires when ${config.triggerAppName || 'app'} (${config.triggerAppPackage}) is launched.`}
              </p>
            </div>
          </div>

          {onOpenModal && (
            <button
              onClick={onOpenModal}
              className="px-3 py-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-blue-600" />
              <span>Change Trigger</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  // Default compact
  return (
    <button
      onClick={onOpenModal}
      className={`flex items-center gap-2 px-3 py-1.5 text-xs rounded-lg border transition-all cursor-pointer ${
        config.type === 'startup_immediate'
          ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
          : config.type === 'time_interval'
          ? 'bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-100'
          : 'bg-purple-50 border-purple-200 text-purple-700 hover:bg-purple-100'
      } ${className}`}
    >
      <div className="flex items-center gap-1.5">
        {config.type === 'startup_immediate' && <Zap className="w-3.5 h-3.5 text-emerald-600" />}
        {config.type === 'time_interval' && <Clock className="w-3.5 h-3.5 text-blue-600" />}
        {config.type === 'app_launch' && <Smartphone className="w-3.5 h-3.5 text-purple-600" />}
        <span className="font-medium text-slate-600">Trigger:</span>
        <span className="font-bold">
          {config.type === 'startup_immediate' && 'Immediate on Startup'}
          {config.type === 'time_interval' && `${formatIntervalLabel(config.intervalSeconds)} Delay`}
          {config.type === 'app_launch' && `On ${config.triggerAppName || 'App'} Launch`}
        </span>
      </div>
      <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
    </button>
  );
};
