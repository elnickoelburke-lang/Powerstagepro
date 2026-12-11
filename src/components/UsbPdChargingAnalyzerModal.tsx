/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  Zap,
  BatteryCharging,
  Activity,
  AlertTriangle,
  RefreshCw,
  X,
  Thermometer,
  Cable,
  ShieldCheck,
  TrendingUp
} from 'lucide-react';
import { OEMProfile } from '../types';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';

interface UsbPdChargingAnalyzerModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProfile: OEMProfile;
  isDark?: boolean;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

interface PowerTelemetryState {
  voltageMv: number;
  currentMa: number;
  powerWatts: number;
  tempCelsius: number;
  protocol: string;
  ccPinStatus: string;
  moistureStatus: string;
  chargingStatus: string;
  batteryLevel: number | null;
}

const UNPROBED_POWER_STATE: PowerTelemetryState = {
  voltageMv: 0,
  currentMa: 0,
  powerWatts: 0,
  tempCelsius: 0,
  protocol: 'Unprobed (connect USB device)',
  ccPinStatus: 'Unprobed',
  moistureStatus: 'Unprobed',
  chargingStatus: 'Unprobed',
  batteryLevel: null,
};

export const UsbPdChargingAnalyzerModal: React.FC<UsbPdChargingAnalyzerModalProps> = ({
  isOpen,
  onClose,
  selectedProfile,
  onLogTelemetry
}) => {
  const [isAuditing, setIsAuditing] = useState<boolean>(false);
  const [hasProbed, setHasProbed] = useState<boolean>(false);
  const [hardwareError, setHardwareError] = useState<string | null>(null);
  const [rawSysfsOutput, setRawSysfsOutput] = useState<string>('');
  const [telemetry, setTelemetry] = useState<PowerTelemetryState>(UNPROBED_POWER_STATE);
  const [wattageHistory, setWattageHistory] = useState<number[]>([]);

  if (!isOpen) return null;

  const handleSampleLivePowerSysfs = async () => {
    setIsAuditing(true);
    setHardwareError(null);
    const cmd =
      'dumpsys battery && echo "---SYSFS---" && head -n 1 /sys/class/power_supply/usb/voltage_now /sys/class/power_supply/usb/current_now /sys/class/power_supply/usb/usb_type /sys/class/power_supply/usb/typec_cc_orientation /sys/class/power_supply/battery/voltage_now /sys/class/power_supply/battery/current_now /sys/class/power_supply/battery/temp 2>/dev/null';

    onLogTelemetry?.('action', `Querying live power_supply sysfs & dumpsys battery on ${selectedProfile.name}`, cmd);

    try {
      const res = await executeLiveAdbShell(cmd);
      if (!res.ok) {
        setHardwareError(res.error || 'No Android device connected via WebUSB ADB or Host Companion Bridge.');
        onLogTelemetry?.('warn', `USB-PD sysfs query blocked: ${res.error}`);
        return;
      }

      const out = res.stdout;
      setRawSysfsOutput(out);

      // Parse dumpsys battery values
      const levelMatch = out.match(/^\s*level:\s*(\d+)/m);
      const voltMatch = out.match(/^\s*voltage:\s*(\d+)/m);
      const tempMatch = out.match(/^\s*temperature:\s*(-?\d+)/m);
      const statusMatch = out.match(/^\s*status:\s*(\d+)/m);
      const maxVoltMatch = out.match(/Max charging voltage:\s*(\d+)/i);
      const maxCurrMatch = out.match(/Max charging current:\s*(\d+)/i);

      // Parse sysfs microvolts / microamps if readable
      const usbVoltSection = out.match(/\/sys\/class\/power_supply\/usb\/voltage_now[\r\n]+(-?\d+)/);
      const usbCurrSection = out.match(/\/sys\/class\/power_supply\/usb\/current_now[\r\n]+(-?\d+)/);
      const usbTypeSection = out.match(/\/sys\/class\/power_supply\/usb\/usb_type[\r\n]+([^\r\n]+)/);
      const ccSection = out.match(/\/sys\/class\/power_supply\/usb\/typec_cc_orientation[\r\n]+([^\r\n]+)/);

      const voltageMv = usbVoltSection
        ? Math.round(Number(usbVoltSection[1]) / 1000)
        : voltMatch
        ? Number(voltMatch[1])
        : maxVoltMatch
        ? Math.round(Number(maxVoltMatch[1]) / 1000)
        : 0;

      const currentMa = usbCurrSection
        ? Math.abs(Math.round(Number(usbCurrSection[1]) / 1000))
        : maxCurrMatch
        ? Math.abs(Math.round(Number(maxCurrMatch[1]) / 1000))
        : 0;

      const powerWatts = Number(((voltageMv * currentMa) / 1_000_000).toFixed(2));
      const tempCelsius = tempMatch ? Number((Number(tempMatch[1]) / 10).toFixed(1)) : 0;

      const statusCode = statusMatch ? statusMatch[1] : '';
      const statusLabel =
        statusCode === '2'
          ? 'Charging'
          : statusCode === '3'
          ? 'Discharging'
          : statusCode === '5'
          ? 'Full'
          : 'Unknown';

      const acPowered = /AC powered:\s*true/i.test(out);
      const usbPowered = /USB powered:\s*true/i.test(out);
      const protocol = usbTypeSection
        ? usbTypeSection[1].trim()
        : acPowered
        ? 'AC / Fast Charger (dumpsys)'
        : usbPowered
        ? 'USB Bus Power (dumpsys)'
        : 'Not Charging';

      setTelemetry({
        voltageMv,
        currentMa,
        powerWatts,
        tempCelsius,
        protocol,
        ccPinStatus: ccSection ? `CC Orientation: ${ccSection[1].trim()}` : 'Requires kernel sysfs read',
        moistureStatus: tempCelsius > 45 ? 'ELEVATED TEMP' : 'NOMINAL',
        chargingStatus: `${statusLabel}${levelMatch ? ` (${levelMatch[1]}%)` : ''}`,
        batteryLevel: levelMatch ? Number(levelMatch[1]) : null,
      });

      setWattageHistory(prev => [...prev.slice(-9), powerWatts]);
      setHasProbed(true);
      onLogTelemetry?.('success', `Live power telemetry (${res.transport}): ${voltageMv}mV / ${currentMa}mA (${powerWatts}W)`);
    } catch (err: any) {
      setHardwareError(err?.message || 'Failed to read Linux power_supply sysfs.');
    } finally {
      setIsAuditing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs overflow-y-auto animate-in fade-in duration-200">
      <div className="relative w-full max-w-4xl max-h-[92vh] flex flex-col rounded-3xl border border-slate-200 bg-white text-slate-900 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="p-6 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center">
              <BatteryCharging className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase font-mono bg-amber-50 text-amber-700 border border-amber-200">
                  Hardware Sysfs Readout
                </span>
                <span className="text-xs text-slate-500 font-mono">dumpsys battery &amp; /sys/class/power_supply</span>
              </div>
              <h2 className="text-xl font-bold tracking-tight text-slate-900 mt-0.5">
                USB-PD Charging &amp; Power Supply Analyzer
              </h2>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-6 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-600 font-mono">
              Reads real voltage, current, temperature, and USB Type-C orientation directly from connected Android hardware.
            </div>
            <button
              type="button"
              onClick={handleSampleLivePowerSysfs}
              disabled={isAuditing}
              className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isAuditing ? 'animate-spin' : ''}`} />
              <span>{isAuditing ? 'Querying sysfs...' : hasProbed ? 'Sample Live Hardware Again' : 'Read Live Power Sysfs'}</span>
            </button>
          </div>

          {hardwareError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-mono flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{hardwareError}</span>
            </div>
          )}

          {/* Live Metrics Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5 text-xs">
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1">
              <div className="text-slate-500 font-mono text-[11px] flex items-center justify-between">
                <span>Measured Power</span>
                <Zap className="w-3.5 h-3.5 text-amber-600" />
              </div>
              <div className="text-2xl font-black font-mono text-amber-600">
                {hasProbed ? telemetry.powerWatts : '--'} <span className="text-sm font-normal text-slate-500">W</span>
              </div>
              <div className="text-[10px] text-slate-500">{telemetry.chargingStatus}</div>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1">
              <div className="text-slate-500 font-mono text-[11px] flex items-center justify-between">
                <span>Voltage</span>
                <Activity className="w-3.5 h-3.5 text-cyan-600" />
              </div>
              <div className="text-2xl font-black font-mono text-cyan-700">
                {hasProbed ? (telemetry.voltageMv / 1000).toFixed(2) : '--'} <span className="text-sm font-normal text-slate-500">V</span>
              </div>
              <div className="text-[10px] text-slate-500">{hasProbed ? `${telemetry.voltageMv} mV` : 'Unprobed'}</div>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1">
              <div className="text-slate-500 font-mono text-[11px] flex items-center justify-between">
                <span>Current</span>
                <TrendingUp className="w-3.5 h-3.5 text-emerald-600" />
              </div>
              <div className="text-2xl font-black font-mono text-emerald-700">
                {hasProbed ? (telemetry.currentMa / 1000).toFixed(2) : '--'} <span className="text-sm font-normal text-slate-500">A</span>
              </div>
              <div className="text-[10px] text-slate-500">{hasProbed ? `${telemetry.currentMa} mA` : 'Unprobed'}</div>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1">
              <div className="text-slate-500 font-mono text-[11px] flex items-center justify-between">
                <span>Battery Temp</span>
                <Thermometer className="w-3.5 h-3.5 text-rose-600" />
              </div>
              <div className="text-2xl font-black font-mono text-rose-600">
                {hasProbed ? telemetry.tempCelsius : '--'} <span className="text-sm font-normal text-slate-500">°C</span>
              </div>
              <div className="text-[10px] text-slate-500">{telemetry.moistureStatus}</div>
            </div>
          </div>

          {/* Sampled Wattage Curve */}
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-slate-700 font-bold uppercase flex items-center gap-2">
                <Activity className="w-4 h-4 text-amber-600" />
                <span>Measured Wattage Samples ({wattageHistory.length})</span>
              </span>
              <span className="text-amber-700 font-bold">{telemetry.protocol}</span>
            </div>

            {wattageHistory.length === 0 ? (
              <div className="h-20 flex items-center justify-center text-xs font-mono text-slate-500">
                No hardware power samples recorded yet. Click &quot;Read Live Power Sysfs&quot; with a connected handset.
              </div>
            ) : (
              <div className="h-28 w-full flex items-end gap-2 pt-4 px-2">
                {wattageHistory.map((w, idx) => {
                  const heightPercent = Math.min(100, Math.max(8, (w / 45) * 100));
                  return (
                    <div key={idx} className="flex-1 flex flex-col items-center gap-1 group">
                      <span className="text-[9px] font-mono text-slate-600">{w}W</span>
                      <div
                        className="w-full bg-gradient-to-t from-amber-600 to-amber-400 rounded-t-md transition-all duration-300"
                        style={{ height: `${heightPercent}%` }}
                      />
                      <span className="text-[8px] font-mono text-slate-500">t{idx}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Sysfs Details */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="flex items-center gap-2 font-bold text-slate-900">
                <Cable className="w-4 h-4 text-cyan-600" />
                <span>USB-C Protocol &amp; CC Readout</span>
              </div>
              <div className="space-y-1.5 font-mono text-[11px]">
                <div className="flex justify-between p-2 rounded-xl bg-white border border-slate-200">
                  <span className="text-slate-600">USB Supply Type</span>
                  <span className="text-emerald-700 font-bold">{telemetry.protocol}</span>
                </div>
                <div className="flex justify-between p-2 rounded-xl bg-white border border-slate-200">
                  <span className="text-slate-600">CC Line Orientation</span>
                  <span className="text-cyan-700 font-bold">{telemetry.ccPinStatus}</span>
                </div>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="flex items-center gap-2 font-bold text-slate-900">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <span>Raw Hardware Output</span>
              </div>
              <pre className="p-2 rounded-xl bg-white border border-slate-200 font-mono text-[10px] text-slate-700 max-h-28 overflow-y-auto whitespace-pre-wrap">
                {rawSysfsOutput || 'Awaiting live sysfs probe output...'}
              </pre>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="text-[11px] text-slate-500 font-mono">
            Direct USB-PD query via live ADB /sys/class/power_supply
          </div>
          <button
            onClick={onClose}
            className="px-5 py-2 rounded-xl text-xs font-semibold bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
