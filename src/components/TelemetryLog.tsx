import React, { useState } from 'react';
import { TelemetryEvent } from '../types';
import { Terminal, Trash2, Copy, Check, Activity } from 'lucide-react';

interface TelemetryLogProps {
  events: TelemetryEvent[];
  onClear: () => void;
  onOpenConnectionHistory?: () => void;
}

export const TelemetryLog: React.FC<TelemetryLogProps> = ({ events = [], onClear, onOpenConnectionHistory }) => {
  const [filter, setFilter] = useState<'all' | 'action' | 'info'>('all');
  const [copied, setCopied] = useState<boolean>(false);

  const filteredEvents = events.filter(e => {
    if (filter === 'all') return true;
    if (filter === 'action') return e.level === 'action' || e.level === 'success';
    return e.level === filter;
  });

  const handleCopyLogs = () => {
    const text = events
      .map(e => `[${e.timestamp}] [${e.source}] [${e.level.toUpperCase()}] ${e.message}${e.command ? ` | CMD: ${e.command}` : ''}`)
      .join('\n');
    navigator.clipboard?.writeText?.(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="rounded-2xl bg-white border border-slate-200 p-4 flex flex-col h-full shadow-sm">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
        <div className="flex items-center gap-2">
          <Terminal className="w-4 h-4 text-slate-600" />
          <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wider">
            Boot &amp; Staging Telemetry ({filteredEvents.length})
          </h3>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (onOpenConnectionHistory) {
                onOpenConnectionHistory();
              } else if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('powerstage:open-connection-history'));
              }
            }}
            className="px-2 py-1 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
            title="Inspect persistent USB & Host Bridge Connection History & Errors"
          >
            <Activity className="w-3 h-3" />
            <span>Conn History</span>
          </button>
          {/* Segmented Filter */}
          <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg border border-slate-200 text-[11px]">
            <button
              onClick={() => setFilter('all')}
              className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                filter === 'all' ? 'bg-white text-slate-900 font-semibold shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All
            </button>
            <button
              onClick={() => setFilter('action')}
              className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                filter === 'action' ? 'bg-white text-blue-600 font-semibold shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Staging Actions
            </button>
          </div>

          <button
            onClick={handleCopyLogs}
            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors cursor-pointer"
            title="Copy Logs"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-blue-600" /> : <Copy className="w-3.5 h-3.5" />}
          </button>

          <button
            onClick={onClear}
            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors cursor-pointer"
            title="Clear Logs"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Log List */}
      <div className="mt-3 flex-1 overflow-y-auto font-mono text-[11px] space-y-1.5 pr-1 max-h-[360px]">
        {filteredEvents.length === 0 ? (
          <div className="p-6 text-center text-slate-500 italic">
            No telemetry recorded yet. Connect a device to log hardware boot &amp; staging events.
          </div>
        ) : (
          filteredEvents.map((ev) => (
            <div
              key={ev.id}
              className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 hover:border-slate-300 transition-colors flex flex-col gap-1"
            >
              <div className="flex items-center justify-between text-[10px] text-slate-500">
                <div className="flex items-center gap-1.5">
                  <span className="text-slate-600 tabular-nums">{ev.timestamp}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-slate-700">{ev.source}</span>
                </div>
                <span className="tabular-nums text-slate-500">+{ev.elapsedMs}ms</span>
              </div>

              <div className="flex items-start gap-2">
                <span
                  className={`mt-1 w-1.5 h-1.5 rounded-full shrink-0 ${
                    ev.level === 'action' || ev.level === 'success'
                      ? 'bg-blue-600'
                      : ev.level === 'warn'
                      ? 'bg-slate-600'
                      : 'bg-slate-400'
                  }`}
                />
                <span className="text-slate-800 leading-snug flex-1">{ev.message}</span>
              </div>

              {ev.command && (
                <div className="mt-1 p-1.5 rounded-lg bg-white border border-slate-200 text-[10px] text-blue-700 font-mono break-all select-all">
                  $ {ev.command}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
};
