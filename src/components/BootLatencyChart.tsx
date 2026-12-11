import React from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine
} from 'recharts';
import { Zap, Activity, Clock, ShieldCheck, TrendingDown } from 'lucide-react';

export interface BootLatencyRecord {
  sequence: number;
  label: string;
  latencyMs: number;
  profile: string;
  timestamp: string;
  success: boolean;
}

interface BootLatencyChartProps {
  history: BootLatencyRecord[];
  currentLatencyMs: number | null;
}

export const BootLatencyChart: React.FC<BootLatencyChartProps> = ({
  history,
  currentLatencyMs
}) => {
  // Compute performance statistics strictly from measured runs
  const latencies = history.map(h => h.latencyMs);
  const avgLatency = latencies.length > 0
    ? (latencies.reduce((a, b) => a + b, 0) / latencies.length).toFixed(1)
    : '--';
  const minLatency = latencies.length > 0
    ? Math.min(...latencies).toFixed(1)
    : '--';
  const maxLatency = latencies.length > 0
    ? Math.max(...latencies).toFixed(1)
    : '--';

  const underSlaPercent = latencies.length > 0
    ? Math.round((latencies.filter(l => l <= 50).length / latencies.length) * 100)
    : null;

  const latestLatencyDisplay =
    currentLatencyMs !== null
      ? `${currentLatencyMs.toFixed(1)} ms`
      : history.length > 0
      ? `${history[history.length - 1].latencyMs.toFixed(1)} ms`
      : 'Standby';

  return (
    <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-4">
      {/* Header with Title & Stats */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-lg bg-slate-50 border border-slate-200 text-slate-700">
            <Activity className="w-4 h-4" />
          </div>
          <div>
            <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              Boot Latency History
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                Measured Runs ({history.length})
              </span>
            </h4>
            <p className="text-xs text-slate-600">
              Post-boot setup wizard termination latency measured via <code className="text-slate-900 bg-slate-100 px-1 rounded font-mono">sys.boot_completed</code>
            </p>
          </div>
        </div>

        {/* Live metric badge */}
        <div className="flex items-center gap-3">
          <div className="text-right">
            <div className="text-[11px] text-slate-500">Latest Run</div>
            <div className="text-sm font-bold font-mono text-blue-600">
              {latestLatencyDisplay}
            </div>
          </div>
        </div>
      </div>

      {/* KPI Chips */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
          <div className="text-slate-600 flex items-center justify-between">
            <span>Average</span>
            <TrendingDown className="w-3 h-3 text-slate-500" />
          </div>
          <div className="text-base font-bold font-mono text-slate-900 mt-1">
            {avgLatency} {avgLatency !== '--' && <span className="text-xs font-normal text-slate-500">ms</span>}
          </div>
        </div>

        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
          <div className="text-slate-600 flex items-center justify-between">
            <span>Best (Min)</span>
            <Zap className="w-3 h-3 text-blue-600" />
          </div>
          <div className="text-base font-bold font-mono text-blue-600 mt-1">
            {minLatency} {minLatency !== '--' && <span className="text-xs font-normal text-slate-500">ms</span>}
          </div>
        </div>

        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
          <div className="text-slate-600 flex items-center justify-between">
            <span>Peak (Max)</span>
            <Clock className="w-3 h-3 text-slate-500" />
          </div>
          <div className="text-base font-bold font-mono text-slate-900 mt-1">
            {maxLatency} {maxLatency !== '--' && <span className="text-xs font-normal text-slate-500">ms</span>}
          </div>
        </div>

        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
          <div className="text-slate-600 flex items-center justify-between">
            <span>SLA (&lt;50ms)</span>
            <ShieldCheck className="w-3 h-3 text-blue-600" />
          </div>
          <div className="text-base font-bold font-mono text-blue-600 mt-1">
            {underSlaPercent !== null ? (
              <>
                {underSlaPercent}% <span className="text-xs font-normal text-slate-500">passed</span>
              </>
            ) : (
              '--'
            )}
          </div>
        </div>
      </div>

      {/* Chart Canvas */}
      <div className="h-52 w-full pt-2">
        {history.length === 0 ? (
          <div className="h-full rounded-xl border border-dashed border-slate-200 bg-slate-50 flex flex-col items-center justify-center text-center p-4">
            <Activity className="w-6 h-6 text-slate-400 mb-1.5" />
            <div className="text-xs font-semibold text-slate-700">No Live Hardware Latency Recorded Yet</div>
            <div className="text-[11px] text-slate-500 max-w-md mt-0.5">
              Connect an Android handset via WebUSB or Host Companion and run hardware staging to capture real measured execution latency.
            </div>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={history}
              margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
            >
              <defs>
                <linearGradient id="latencyGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#2563eb" stopOpacity={0.22} />
                  <stop offset="95%" stopColor="#2563eb" stopOpacity={0.0} />
                </linearGradient>
              </defs>

              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />

              <XAxis
                dataKey="label"
                stroke="#64748b"
                fontSize={11}
                tickLine={false}
                axisLine={{ stroke: '#cbd5e1' }}
              />

              <YAxis
                stroke="#64748b"
                fontSize={11}
                domain={[0, 60]}
                tickLine={false}
                axisLine={{ stroke: '#cbd5e1' }}
                unit="ms"
              />

              <Tooltip
                content={({ active, payload }) => {
                  if (active && payload && payload.length) {
                    const data = payload[0].payload as BootLatencyRecord;
                    return (
                      <div className="bg-white border border-slate-200 rounded-xl p-3 shadow-lg text-xs space-y-1.5">
                        <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-1">
                          <span className="font-semibold text-slate-900">{data.label}</span>
                          <span className="text-[10px] font-mono text-slate-500">{data.timestamp}</span>
                        </div>
                        <div className="flex items-center justify-between gap-4">
                          <span className="text-slate-600">Provisioning Latency:</span>
                          <span className="font-mono font-bold text-blue-600 text-sm">
                            {data.latencyMs.toFixed(1)} ms
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-4 text-[11px]">
                          <span className="text-slate-600">Profile:</span>
                          <span className="text-slate-900 font-mono">{data.profile}</span>
                        </div>
                        <div className="flex items-center justify-between gap-4 text-[11px]">
                          <span className="text-slate-600">SLA Status:</span>
                          <span className="text-blue-600 font-medium">
                            {data.latencyMs <= 50 ? 'Optimal (<50ms)' : 'Above 50ms target'}
                          </span>
                        </div>
                      </div>
                    );
                  }
                  return null;
                }}
              />

              <ReferenceLine
                y={50}
                stroke="#64748b"
                strokeDasharray="4 4"
                label={{
                  value: '50ms Target SLA',
                  fill: '#475569',
                  fontSize: 10,
                  position: 'insideTopRight'
                }}
              />

              <Area
                type="monotone"
                dataKey="latencyMs"
                stroke="#2563eb"
                strokeWidth={2.5}
                fillOpacity={1}
                fill="url(#latencyGradient)"
                activeDot={{ r: 6, fill: '#2563eb', stroke: '#ffffff', strokeWidth: 2 }}
                dot={{ r: 3.5, fill: '#2563eb', stroke: '#ffffff', strokeWidth: 1.5 }}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>

      <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1">
        <span>Metrics collected strictly from live WebUSB / Host ADB executions</span>
        <span className="font-mono text-slate-700">settings put global device_provisioned 1</span>
      </div>
    </div>
  );
};
