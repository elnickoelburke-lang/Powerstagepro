/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  X,
  CheckCircle2,
  AlertTriangle,
  Smartphone,
  Volume2,
  Eye,
  Compass,
  RefreshCw,
} from 'lucide-react';
import { OEMProfile } from '../types';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';

interface HardwareQcTestSuiteModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProfile: OEMProfile;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

export const HardwareQcTestSuiteModal: React.FC<HardwareQcTestSuiteModalProps> = ({
  isOpen,
  onClose,
  selectedProfile,
  onLogTelemetry,
}) => {
  const [activeTab, setActiveTab] = useState<'touch' | 'screen' | 'audio' | 'sensors' | 'report'>('touch');

  // Touch Digitizer Grid: 64 tiles (8x8)
  const [touchedTiles, setTouchedTiles] = useState<{ [key: number]: boolean }>({});
  const totalTiles = 64;
  const touchedCount = Object.keys(touchedTiles).length;

  const handleTileHover = (index: number) => {
    if (!touchedTiles[index]) {
      setTouchedTiles((prev) => ({ ...prev, [index]: true }));
    }
  };

  const handleResetTouch = () => {
    setTouchedTiles({});
  };

  // Screen RGB Test
  const [screenTestColor, setScreenTestColor] = useState<string | null>(null);

  // Audio Test State
  const [audioTesting, setAudioTesting] = useState<'earpiece' | 'speaker' | null>(null);

  const handlePlayAudioTest = (speaker: 'earpiece' | 'speaker') => {
    setAudioTesting(speaker);
    if (onLogTelemetry) onLogTelemetry('action', `Executing stereo speaker diagnostic sweep: ${speaker.toUpperCase()}`);

    try {
      const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = speaker === 'earpiece' ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(speaker === 'earpiece' ? 1000 : 440, audioCtx.currentTime);
      gain.gain.setValueAtTime(0.1, audioCtx.currentTime);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      setTimeout(() => {
        osc.stop();
        setAudioTesting(null);
      }, 800);
    } catch {
      setAudioTesting(null);
    }
  };

  // Live ADB Sensor Dump
  const [sensorRawDump, setSensorRawDump] = useState<string | null>(null);
  const [sensorError, setSensorError] = useState<string | null>(null);
  const [isProbingSensors, setIsProbingSensors] = useState(false);

  const handleProbeSensors = async () => {
    setIsProbingSensors(true);
    setSensorError(null);
    const res = await executeLiveAdbShell('dumpsys sensorservice | head -n 45');
    setIsProbingSensors(false);
    if (!res.ok) {
      setSensorRawDump(null);
      setSensorError(`[${res.transport}] ${res.error || 'Sensor probe requires physical ADB device'}`);
      return;
    }
    setSensorRawDump(res.stdout.trim() || 'Connected, empty sensorservice output.');
    onLogTelemetry?.('success', `Probed hardware SensorService via ${res.transport}`);
  };

  const [qcChecklist, setQcChecklist] = useState<{ [key: string]: 'pass' | 'fail' | 'untested' }>({
    touch_digitizer: 'untested',
    dead_pixels_oled: 'untested',
    backlight_bleed: 'untested',
    front_camera_focus: 'untested',
    rear_main_50mp: 'untested',
    rear_telephoto: 'untested',
    earpiece_speaker: 'untested',
    bottom_loudspeaker: 'untested',
    primary_mic: 'untested',
    noise_canceling_mic: 'untested',
    accelerometer: 'untested',
    gyroscope: 'untested',
    proximity_sensor: 'untested',
    ambient_light_sensor: 'untested',
    barometer_sensor: 'untested',
    vibration_motor: 'untested',
    power_button: 'untested',
    volume_up: 'untested',
    volume_down: 'untested',
    usb_c_otg_data: 'untested',
    wireless_charging_qi: 'untested',
    nfc_antenna: 'untested',
    wifi_6e_7_bands: 'untested',
    bluetooth_5_3_beacon: 'untested',
    gps_glonass_lock: 'untested',
    sim_slot_1_reader: 'untested',
    esim_euicc_chip: 'untested',
    biometric_fingerprint: 'untested',
    face_unlock_depth: 'untested',
    battery_thermal_cut: 'untested',
  });

  const toggleChecklist = (key: string) => {
    setQcChecklist((prev) => ({
      ...prev,
      [key]: prev[key] === 'untested' ? 'pass' : prev[key] === 'pass' ? 'fail' : 'untested',
    }));
  };

  if (!isOpen) return null;

  const totalPassed = Object.values(qcChecklist).filter((v) => v === 'pass').length;
  const totalFailed = Object.values(qcChecklist).filter((v) => v === 'fail').length;
  const overallGrade =
    totalPassed === 0 && totalFailed === 0
      ? 'Pending Inspection'
      : totalFailed === 0 && totalPassed === 30
      ? 'Grade A+ (Verified)'
      : totalFailed <= 2
      ? 'Grade A (In Progress / Minor)'
      : 'Grade B (Defect Flagged)';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm overflow-y-auto animate-in fade-in duration-200">

      {/* Full Screen Color Checker Overlay (pure color test target) */}
      {screenTestColor && (
        <div
          onClick={() => setScreenTestColor(null)}
          className="fixed inset-0 z-60 flex flex-col items-center justify-center p-6 cursor-pointer select-none transition-colors duration-150"
          style={{ backgroundColor: screenTestColor }}
        >
          <div className="px-4 py-2 rounded-xl bg-white/90 text-slate-900 font-mono text-xs shadow-lg border border-slate-300 text-center">
            Inspecting for dead pixels &amp; burn-in ({screenTestColor.toUpperCase()})
            <div className="text-[10px] text-slate-600 mt-0.5">Click anywhere to exit full-screen</div>
          </div>
        </div>
      )}

      <div className="relative w-full max-w-4xl bg-white border border-slate-200 rounded-3xl shadow-2xl overflow-hidden my-6 text-slate-900">

        {/* Top Control Bar */}
        <div className="flex items-center justify-between p-5 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-cyan-50 border border-cyan-200 text-cyan-700">
              <Smartphone className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">
                  30-Point Hardware QC Test Suite
                </h2>
                <span className="px-2.5 py-0.5 text-[10px] font-bold font-mono uppercase rounded-full bg-cyan-50 text-cyan-700 border border-cyan-200">
                  {selectedProfile.name}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Multi-touch grid, RGB OLED burn-in check, stereo audio sweep, and live ADB sensor inspection.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-mono text-slate-700">
              Grade: <strong className="text-emerald-700">{overallGrade}</strong>
            </div>
            <button
              onClick={onClose}
              className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 rounded-lg transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Sub-Tabs */}
        <div className="px-6 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center gap-4 text-xs font-semibold overflow-x-auto scrollbar-none">
          <button
            onClick={() => setActiveTab('touch')}
            className={`pb-1 transition-colors cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'touch' ? 'text-blue-600 border-b-2 border-blue-600 font-bold' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>Multi-Touch Grid ({touchedCount}/{totalTiles})</span>
          </button>
          <button
            onClick={() => setActiveTab('screen')}
            className={`pb-1 transition-colors cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'screen' ? 'text-blue-600 border-b-2 border-blue-600 font-bold' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>RGB Screen &amp; Burn-in</span>
          </button>
          <button
            onClick={() => setActiveTab('audio')}
            className={`pb-1 transition-colors cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'audio' ? 'text-blue-600 border-b-2 border-blue-600 font-bold' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Volume2 className="w-3.5 h-3.5" />
            <span>Stereo Audio Sweep</span>
          </button>
          <button
            onClick={() => setActiveTab('sensors')}
            className={`pb-1 transition-colors cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'sensors' ? 'text-blue-600 border-b-2 border-blue-600 font-bold' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Compass className="w-3.5 h-3.5" />
            <span>Live Sensors</span>
          </button>
          <button
            onClick={() => setActiveTab('report')}
            className={`pb-1 transition-colors cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'report' ? 'text-emerald-700 border-b-2 border-emerald-600 font-bold' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>30-Point QC Audit ({totalPassed}/30)</span>
          </button>
        </div>

        {/* Tab Content */}
        <div className="p-6 bg-white">
          {activeTab === 'touch' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between text-xs font-mono">
                <span className="text-slate-600">
                  Swipe or drag your pointer across all 64 tiles to test digitizer touch sensitivity:
                </span>
                <div className="flex items-center gap-2">
                  <span className="font-bold text-blue-700">{touchedCount} / {totalTiles} Tiles Tested</span>
                  <button
                    onClick={handleResetTouch}
                    className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 hover:bg-slate-200 text-slate-700 text-[10px] cursor-pointer"
                  >
                    Reset Grid
                  </button>
                </div>
              </div>

              <div
                className="grid grid-cols-8 gap-1.5 p-4 rounded-2xl bg-slate-50 border border-slate-200 touch-none select-none"
                style={{ aspectRatio: '16/9' }}
              >
                {Array.from({ length: totalTiles }).map((_, i) => (
                  <div
                    key={i}
                    onMouseEnter={() => handleTileHover(i)}
                    onTouchMove={() => handleTileHover(i)}
                    className={`rounded-lg transition-all duration-150 flex items-center justify-center text-[9px] font-mono font-bold cursor-crosshair ${
                      touchedTiles[i]
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'bg-white border border-slate-200 text-slate-400 hover:bg-slate-100'
                    }`}
                  >
                    {touchedTiles[i] ? '✓' : i + 1}
                  </div>
                ))}
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between text-xs">
                <span className="text-slate-600">Digitizer Health Status:</span>
                <span className={`font-mono font-bold ${touchedCount === totalTiles ? 'text-emerald-700' : 'text-amber-700'}`}>
                  {touchedCount === totalTiles ? '100% COVERAGE · ZERO DEAD ZONES' : 'INCOMPLETE · TEST ALL RECTANGLES'}
                </span>
              </div>
            </div>
          )}

          {activeTab === 'screen' && (
            <div className="space-y-4 text-xs">
              <p className="text-slate-600">
                Click any color below to launch an uncompressed full-screen test. Inspect for dead pixels, sub-pixel degradation, and OLED notification bar burn-in:
              </p>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                {[
                  { name: 'Pure Red (Subpixel R)', color: '#ff0000', label: 'RED' },
                  { name: 'Pure Green (Subpixel G)', color: '#00ff00', label: 'GREEN' },
                  { name: 'Pure Blue (Subpixel B)', color: '#0000ff', label: 'BLUE' },
                  { name: 'Pure White (Bleed Check)', color: '#ffffff', label: 'WHITE' },
                  { name: 'True Black (OLED Off)', color: '#000000', label: 'BLACK' },
                ].map((item) => (
                  <button
                    key={item.color}
                    onClick={() => setScreenTestColor(item.color)}
                    className="p-4 rounded-2xl border border-slate-200 bg-slate-50 hover:border-blue-400 transition-colors cursor-pointer flex flex-col items-center justify-center gap-3 text-center"
                  >
                    <div
                      className="w-10 h-10 rounded-xl border border-slate-300 shadow-xs"
                      style={{ backgroundColor: item.color }}
                    />
                    <div>
                      <div className="font-bold text-slate-900 text-xs">{item.label}</div>
                      <div className="text-[10px] text-slate-500 mt-0.5">{item.name}</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'audio' && (
            <div className="space-y-4 text-xs">
              <p className="text-slate-600">
                Play independent Web Audio test frequencies to verify dual speakers without distortion:
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-900 text-sm">Top Earpiece Speaker</span>
                    <span className="text-[10px] font-mono text-blue-700">1000 Hz Sine Wave</span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Emits high-pitch frequency to inspect top call speaker diaphragm integrity and ear receiver mesh.
                  </p>
                  <button
                    onClick={() => handlePlayAudioTest('earpiece')}
                    disabled={audioTesting !== null}
                    className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <Volume2 className={`w-4 h-4 ${audioTesting === 'earpiece' ? 'animate-bounce' : ''}`} />
                    <span>{audioTesting === 'earpiece' ? 'Playing 1kHz Sine Tone...' : 'Test Top Earpiece Speaker'}</span>
                  </button>
                </div>

                <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-900 text-sm">Bottom Loudspeaker</span>
                    <span className="text-[10px] font-mono text-emerald-700">440 Hz Triangle Wave</span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Emits rich mid-range audio to test bass resonance and bottom port clarity without crackle.
                  </p>
                  <button
                    onClick={() => handlePlayAudioTest('speaker')}
                    disabled={audioTesting !== null}
                    className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <Volume2 className={`w-4 h-4 ${audioTesting === 'speaker' ? 'animate-bounce' : ''}`} />
                    <span>{audioTesting === 'speaker' ? 'Playing 440Hz Audio Sweep...' : 'Test Bottom Loudspeaker'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'sensors' && (
            <div className="space-y-4 text-xs font-mono">
              <div className="flex items-center justify-between">
                <span className="text-slate-600">
                  Live Android SensorService Telemetry (dumpsys sensorservice):
                </span>
                <button
                  onClick={handleProbeSensors}
                  disabled={isProbingSensors}
                  className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isProbingSensors ? 'animate-spin' : ''}`} />
                  <span>{isProbingSensors ? 'Probing ADB...' : 'Probe Connected Phone Sensors'}</span>
                </button>
              </div>

              {sensorError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{sensorError}</span>
                </div>
              )}

              <pre className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-slate-800 text-[11px] max-h-64 overflow-y-auto whitespace-pre-wrap">
                {sensorRawDump || 'No hardware sensor dump captured yet. Connect an ADB phone and click "Probe Connected Phone Sensors".'}
              </pre>
            </div>
          )}

          {activeTab === 'report' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between text-xs font-mono pb-2 border-b border-slate-200">
                <div className="flex items-center gap-3">
                  <span className="text-emerald-700 font-bold">✓ {totalPassed} Passed</span>
                  <span className="text-rose-700 font-bold">✗ {totalFailed} Flagged</span>
                </div>
                <span className="text-slate-500">Click any check to toggle Untested / Pass / Fail</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                {Object.entries(qcChecklist).map(([key, val]) => (
                  <div
                    key={key}
                    onClick={() => toggleChecklist(key)}
                    className={`p-2.5 rounded-xl border flex items-center justify-between cursor-pointer transition-colors ${
                      val === 'pass'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : val === 'fail'
                        ? 'bg-rose-50 border-rose-200 text-rose-900'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    <span className="font-mono text-[11px] truncate">
                      {key.replace(/_/g, ' ').toUpperCase()}
                    </span>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono ${
                      val === 'pass'
                        ? 'bg-emerald-100 text-emerald-800'
                        : val === 'fail'
                        ? 'bg-rose-100 text-rose-800'
                        : 'bg-slate-200 text-slate-600'
                    }`}>
                      {val.toUpperCase()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

        </div>

      </div>
    </div>
  );
};
