/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  Cpu,
  X,
  Zap,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Activity,
  Layers,
  Sliders,
  SlidersHorizontal,
  Flame,
  Radio,
  Play,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  Info,
  Download,
  Copy,
  Check,
  Award,
  Lock,
  Unlock,
  Cable,
  Hash,
  ExternalLink,
  ChevronRight,
  FileCode,
  Sparkles
} from 'lucide-react';
import { OEMProfile } from '../types';
import {
  formatHardwarePolicyError,
  requestUsbDeviceSafe,
} from '../utils/hardwarePolicyGuard';

interface HardwareBootRomLabModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProfile?: OEMProfile;
  isDark?: boolean;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
  onOpenDriverFix?: () => void;
}

export const HardwareBootRomLabModal: React.FC<HardwareBootRomLabModalProps> = ({
  isOpen,
  onClose,
  selectedProfile,
  onLogTelemetry,
  onOpenDriverFix
}) => {
  void selectedProfile;
  const [activeTab, setActiveTab] = useState<'architecture' | 'software_stack' | 'fault_injection' | 'due_diligence'>('architecture');

  // Software Stack Tab States
  const [selectedExploit, setSelectedExploit] = useState<'checkm8' | 'a12_dma' | 'kamakiri_brom' | 'exynos_usb'>('checkm8');
  const [usbHardwareError, setUsbHardwareError] = useState<string | null>(null);

  // Fault Injection Timing Reference States
  const [glitchTriggerSource, setGlitchTriggerSource] = useState<'vbus_edge' | 'usb_sof' | 'uart_sync'>('usb_sof');
  const [glitchDelayNs, setGlitchDelayNs] = useState<number>(12480);
  const [glitchWidthNs, setGlitchWidthNs] = useState<number>(42);
  const [nominalVoltage] = useState<number>(1.10);
  const [glitchVoltage, setGlitchVoltage] = useState<number>(0.44);
  const [glitchHardwareError, setGlitchHardwareError] = useState<string | null>(null);

  // Canvas ref for Glitch Waveform Oscilloscope
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Render Oscilloscope Waveform
  useEffect(() => {
    if (activeTab !== 'fault_injection') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;

    // Background
    ctx.fillStyle = '#09090b';
    ctx.fillRect(0, 0, width, height);

    // Grid
    ctx.strokeStyle = '#27272a';
    ctx.lineWidth = 1;
    for (let x = 0; x < width; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 0; y < height; y += 30) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    // Baseline definitions
    const clkY = 45;
    const vccNominalY = 110;
    const vccGlitchY = vccNominalY + (nominalVoltage - glitchVoltage) * 55;
    const pulseStartX = 240;
    const pulseWidthPx = Math.max(12, (glitchWidthNs / 100) * 80);

    // 1. Clock Waveform (100 MHz clock)
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    let clkHigh = true;
    for (let x = 20; x < width - 20; x += 15) {
      const y = clkHigh ? clkY - 15 : clkY + 15;
      if (x === 20) ctx.moveTo(x, y);
      else {
        ctx.lineTo(x, clkHigh ? clkY + 15 : clkY - 15);
        ctx.lineTo(x, y);
      }
      clkHigh = !clkHigh;
    }
    ctx.stroke();

    // 2. Trigger Marker
    ctx.strokeStyle = '#a855f7';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(140, 10);
    ctx.lineTo(140, height - 10);
    ctx.stroke();
    ctx.setLineDash([]);

    // 3. VCC Core Voltage Rail (with glitch crowbar dip)
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(20, vccNominalY);
    ctx.lineTo(pulseStartX, vccNominalY);
    // Sharp crowbar fall
    ctx.lineTo(pulseStartX + 4, vccGlitchY);
    // Low voltage dwell
    ctx.lineTo(pulseStartX + pulseWidthPx, vccGlitchY);
    // RC recovery curve back to nominal
    ctx.bezierCurveTo(
      pulseStartX + pulseWidthPx + 15,
      vccGlitchY,
      pulseStartX + pulseWidthPx + 30,
      vccNominalY,
      pulseStartX + pulseWidthPx + 60,
      vccNominalY
    );
    ctx.lineTo(width - 20, vccNominalY);
    ctx.stroke();

    // Labels
    ctx.font = '10px monospace';
    ctx.fillStyle = '#38bdf8';
    ctx.fillText('CH1: SoC Core Clock (100 MHz)', 25, 20);

    ctx.fillStyle = '#a855f7';
    ctx.fillText(`Trigger: ${glitchTriggerSource.toUpperCase()}`, 145, 25);

    ctx.fillStyle = '#ef4444';
    ctx.fillText(`CH2: VCC_CORE (${nominalVoltage.toFixed(2)}V nominal -> ${glitchVoltage.toFixed(2)}V sag)`, 25, 90);

    ctx.fillStyle = '#10b981';
    ctx.fillText(`Glitch Window (dt=${glitchDelayNs}ns, w=${glitchWidthNs}ns)`, pulseStartX - 10, vccGlitchY + 25);

    // Arrow to instruction skip
    ctx.fillStyle = '#f59e0b';
    ctx.fillText('Target: CMP R0, #0 ; B.NE fail -> Corrupted to NOP (0xBF00)', pulseStartX - 20, height - 15);

  }, [activeTab, glitchTriggerSource, glitchDelayNs, glitchWidthNs, nominalVoltage, glitchVoltage]);

  if (!isOpen) return null;

  const handleRequestDfuDevice = async () => {
    setUsbHardwareError(null);
    const usb = (navigator as any).usb;
    if (!usb) {
      const msg = 'WebUSB is unavailable in this browser. Open in Chromium/Edge over HTTPS/localhost.';
      setUsbHardwareError(msg);
      onLogTelemetry?.('warn', msg);
      return;
    }
    try {
      const dev = await requestUsbDeviceSafe(usb, {
        filters: [
          { vendorId: 0x05ac, productId: 0x1227 }, // Apple DFU
          { vendorId: 0x0e8d, productId: 0x0003 }, // MediaTek BROM
          { vendorId: 0x04e8, productId: 0x1234 }, // Samsung Exynos USB Boot
        ],
      });
      setUsbHardwareError(
        `Detected ${dev.productName || 'BootROM USB Device'} (VID 0x${dev.vendorId.toString(16)} PID 0x${dev.productId.toString(16)}). Cycle-accurate checkm8 EP0 abort & timing-critical heap sprays cannot be driven through Chromium WebUSB async transfer promises and require native libusb / ipwndfu on the host.`
      );
      onLogTelemetry?.('info', `BootROM device paired (${dev.productName || 'USB BootROM'}); requires native host libusb for DFU abort timing.`);
    } catch (err: any) {
      const msg = formatHardwarePolicyError(err, 'WebUSB');
      setUsbHardwareError(msg);
      onLogTelemetry?.('warn', msg);
    }
  };

  const handleCheckGlitcherHardware = () => {
    const msg = `Hardware Required: Nanosecond VCC_CORE crowbar glitching (${glitchDelayNs}ns delay, ${glitchWidthNs}ns width, ${glitchVoltage.toFixed(2)}V drop) requires an external FPGA / RP2040 MOSFET glitcher (e.g., ChipWhisperer or PicoGlitcher) connected to soldered motherboard V_CORE & trigger testpoints.`;
    setGlitchHardwareError(msg);
    onLogTelemetry?.('warn', msg);
  };

  const checkm8TechnicalBreakdown = `
/* =========================================================================
 * ARCHITECTURAL VULNERABILITY: checkm8 (Apple A5-A11 SecureROM)
 * Root Cause: USB DFU Setup Handling Heap Use-After-Free
 * =========================================================================
 * 
 * In Apple SecureROM (A5 through A11 Bionic), USB control transfers on EP0
 * are handled by a finite-state machine in usb_core_handle_setup().
 *
 * When an incomplete control request with wLength > 0 is received, SecureROM
 * allocates an input buffer on the heap. If the host terminates the transfer
 * prematurely by sending a USB RESET before sending the DATA phase, SecureROM
 * frees the buffer pointer in the abort handler, but fails to clear the active
 * transaction descriptor pointer in usb_core.
 *
 * Subsequent USB transfers reuse the freed memory area (Use-After-Free).
 * By grooming the heap with controlled USB descriptors, the examiner overwrites
 * the function pointer table (vtable) and redirects execution to an arbitrary
 * payload located in SRAM at 0x18000000.
 *
 * IMMUTABILITY REALITY:
 * SecureROM is physically etched into silicon during photolithography masks.
 * It has NO writable flash memory and NO execution update vectors.
 * Apple could not patch checkm8 on iPhone 4S through iPhone X via iOS updates;
 * the vulnerability was only fixed in newly manufactured A12 Bionic silicon.
 */
  `.trim();

  const mtkGlitchTechnicalBreakdown = `
/* =========================================================================
 * FAULT INJECTION MECHANICS: MediaTek BROM VCC Core Voltage Glitching
 * Researched by NCC Group & Security Labs on MT67xx / MT68xx SoCs
 * =========================================================================
 *
 * MEDIA-TEK BOOT SEQUENCE:
 * 1. Power-on -> PMIC powers up VCORE at 1.10V
 * 2. BootROM initializes internal SRAM and USB OTG controller
 * 3. BootROM reads OEM Public Key hash from OTP eFuses
 * 4. BootROM downloads Preloader image from eMMC / UFS or USB
 * 5. BootROM computes SHA-256 of Preloader and verifies RSA/ECDSA signature
 * 
 * THE VULNERABLE INSTRUCTION WINDOW (ARM Thumb2 / AArch64):
 *      BL    crypto_verify_signature    ; Returns R0 = 0 (Success) or 1 (Fail)
 *      CMP   R0, #0                     ; Compares result with 0
 *      B.NE  secure_boot_panic          ; IF NOT EQUAL -> LOCK BOOTLOADER
 *
 * FAULT INJECTION ATTACK VECTOR:
 * An external crowbar circuit (N-channel MOSFET triggered by RP2040 / FPGA)
 * pulls VCC_CORE from 1.10V down to 0.44V for exactly 42 nanoseconds at the
 * precise moment the CPU decodes the 'B.NE' instruction.
 *
 * Due to the propagation delay spike under starved voltage, the branch opcode
 * is sampled by the instruction decoder as all-zeros or corrupted bit pattern,
 * executing as a NOP (No Operation).
 *
 * RESULT:
 * The CPU falls through into the payload execution block, treating an unsigned
 * custom Download Agent (DA) as authenticated and granting unrestricted BROM access.
 */
  `.trim();

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="w-full max-w-6xl rounded-3xl border border-slate-200 bg-white text-slate-900 shadow-2xl overflow-hidden flex flex-col my-auto transition-all">
        {/* Header Bar */}
        <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-gradient-to-tr from-cyan-600 via-indigo-600 to-purple-600 text-white shadow-md shadow-cyan-600/20">
              <Cpu className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-extrabold text-base tracking-tight text-slate-900">Silicon BootROM &amp; Fault Injection Lab</h3>
                <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-cyan-50 text-cyan-700 border border-cyan-200">
                  Hardware Level 0 Root of Trust
                </span>
                <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-purple-50 text-purple-700 border border-purple-200">
                  M&amp;A Technical Due Diligence
                </span>
              </div>
              <p className="text-xs text-slate-600">
                Analysis of immutable Mask ROM vulnerabilities, USB/DFU stack memory flaws (checkm8, A12 DMA, MTK kamakiri) vs. Hardware VCC Crowbar Voltage Glitching.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="p-2 rounded-xl transition cursor-pointer hover:bg-slate-200 text-slate-500 hover:text-slate-900"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="px-6 border-b border-slate-200 bg-slate-50 flex items-center gap-2 text-xs font-semibold overflow-x-auto">
          {[
            { id: 'architecture', label: '1. Mask ROM & Silicon Boot Chain', icon: Layers },
            { id: 'software_stack', label: '2. Software USB/DFU Stack Exploits', icon: Terminal },
            { id: 'fault_injection', label: '3. Hardware Fault Injection & Voltage Glitching', icon: Zap },
            { id: 'due_diligence', label: '4. M&A Due Diligence & Reality Brief', icon: Award }
          ].map(tab => {
            const Icon = tab.icon;
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as any)}
                className={`py-3 px-3.5 border-b-2 flex items-center gap-2 whitespace-nowrap cursor-pointer transition ${
                  isSelected
                    ? 'border-cyan-600 text-cyan-700 font-bold'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Main Content Body */}
        <div className="p-6 max-h-[75vh] overflow-y-auto space-y-6 bg-white">

          {/* TAB 1: SILICON ARCHITECTURE & MASK ROM ROOTS OF TRUST */}
          {activeTab === 'architecture' && (
            <div className="space-y-6">
              {/* Top Banner */}
              <div className="p-5 rounded-2xl bg-gradient-to-r from-cyan-50 via-white to-indigo-50 border border-cyan-200 space-y-2">
                <div className="flex items-center gap-2 text-cyan-700 font-bold text-sm">
                  <Cpu className="w-4 h-4" />
                  <span>The Immutable Silicon Mask ROM: Why Software Updates Cannot Patch It</span>
                </div>
                <p className="text-xs text-slate-700 leading-relaxed">
                  A hardware boot ROM exploit is a vulnerability in code permanently burned into the System-on-Chip (SoC) mask ROM during semiconductor fabrication. Because this code runs first at power-on to initialize minimal clocks, internal SRAM, and verify cryptographic signatures of subsequent stages, a flaw here shatters the chain of trust before the OS kernel ever loads.
                </p>
              </div>

              {/* Silicon Boot Chain Ladder Diagram */}
              <div className="space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                  Modern Hardware Boot Chain &amp; Trust Boundaries
                </h4>

                <div className="grid grid-cols-1 md:grid-cols-5 gap-3 text-xs font-mono">
                  {/* Step 1: Boot ROM */}
                  <div className="p-3.5 rounded-2xl bg-cyan-50 border border-cyan-200 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-cyan-700">STAGE 0 (PBL)</span>
                      <Lock className="w-3.5 h-3.5 text-cyan-600" />
                    </div>
                    <div className="font-bold text-slate-900 text-xs">Mask ROM (BROM)</div>
                    <p className="text-[11px] text-slate-600">
                      Permanently etched in silicon. Executes at 0x00000000. Reads OTP eFuse OEM hash.
                    </p>
                    <span className="inline-block px-1.5 py-0.5 rounded text-[9px] bg-cyan-100 text-cyan-800 border border-cyan-200">
                      IMMUTABLE SILICON
                    </span>
                  </div>

                  {/* Step 2: SBL / Preloader */}
                  <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-slate-600">STAGE 1 (SBL)</span>
                      <ShieldCheck className="w-3.5 h-3.5 text-slate-500" />
                    </div>
                    <div className="font-bold text-slate-900 text-xs">Preloader / iBoot</div>
                    <p className="text-[11px] text-slate-600">
                      Initializes DDR LPDDR5 RAM timings and loads Secure World TEE monitor.
                    </p>
                    <span className="inline-block px-1.5 py-0.5 rounded text-[9px] bg-slate-200 text-slate-700">
                      FLASH STORED (SIG VERIFIED)
                    </span>
                  </div>

                  {/* Step 3: ARM TrustZone / TEE */}
                  <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-slate-600">EL3 MONITOR</span>
                      <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
                    </div>
                    <div className="font-bold text-slate-900 text-xs">TrustZone / ATF</div>
                    <p className="text-[11px] text-slate-600">
                      Secure World runtime. Manages hardware Keystore, RPMB, and biometric keys.
                    </p>
                    <span className="inline-block px-1.5 py-0.5 rounded text-[9px] bg-slate-200 text-slate-700">
                      SECURE HARDWARE ENCLAVE
                    </span>
                  </div>

                  {/* Step 4: Bootloader (ABOOT / U-Boot) */}
                  <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-slate-600">STAGE 2 (BL33)</span>
                      <FileCode className="w-3.5 h-3.5 text-slate-500" />
                    </div>
                    <div className="font-bold text-slate-900 text-xs">Fastboot / LK</div>
                    <p className="text-[11px] text-slate-600">
                      Normal world bootloader. Unpacks kernel, device tree (DTB), and ramdisk.
                    </p>
                    <span className="inline-block px-1.5 py-0.5 rounded text-[9px] bg-slate-200 text-slate-700">
                      USER ACCESSIBLE FASTBOOT
                    </span>
                  </div>

                  {/* Step 5: Android / iOS OS */}
                  <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-emerald-700">STAGE 3 (OS)</span>
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    </div>
                    <div className="font-bold text-slate-900 text-xs">Linux / XNU Kernel</div>
                    <p className="text-[11px] text-slate-600">
                      Mounts encrypted userdata with File-Based Encryption (FBE / APFS).
                    </p>
                    <span className="inline-block px-1.5 py-0.5 rounded text-[9px] bg-emerald-100 text-emerald-800">
                      FULL RUNTIME SYSTEM
                    </span>
                  </div>
                </div>
              </div>

              {/* Explanatory Cards: Silicon Mask ROM vs Flash */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="flex items-center gap-2 text-cyan-700 font-bold">
                    <Lock className="w-4 h-4 text-cyan-600" />
                    <span>Why Mask ROM is Physically Immutable</span>
                  </div>
                  <p className="text-slate-600 leading-relaxed">
                    Mask ROM consists of transistor gates formed directly in the silicon die during the final metalization layer of chip production. Unlike Flash or EEPROM, it lacks floating-gate transistors that hold electrical charges. There are physically no electrical erase or write paths to modify the instruction bytes.
                  </p>
                  <div className="p-2.5 rounded-xl bg-white border border-slate-200 font-mono text-[11px] text-slate-700">
                    <strong>Consequence:</strong> When a flaw like <code>checkm8</code> is discovered in Apple&apos;s SecureROM or <code>kamakiri</code> in MediaTek&apos;s BROM, Apple and MediaTek cannot deploy an OTA software patch. The flaw remains live in every manufactured device forever.
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="flex items-center gap-2 text-purple-700 font-bold">
                    <ShieldAlert className="w-4 h-4 text-purple-600" />
                    <span>The Two Exploit Categories</span>
                  </div>
                  <div className="space-y-2 text-slate-600">
                    <div className="flex items-start gap-2">
                      <span className="w-5 h-5 rounded-md bg-purple-100 text-purple-700 flex items-center justify-center shrink-0 font-mono font-bold text-[10px]">1</span>
                      <div>
                        <strong className="text-slate-900">Software Protocol Flaws (USB/DFU Stack):</strong>
                        <p className="text-[11px] mt-0.5">Software logic bugs in external communication drivers (e.g. heap buffer overflows, use-after-free, or unvalidated DMA ring descriptors in USB endpoints).</p>
                      </div>
                    </div>
                    <div className="flex items-start gap-2">
                      <span className="w-5 h-5 rounded-md bg-amber-100 text-amber-800 flex items-center justify-center shrink-0 font-mono font-bold text-[10px]">2</span>
                      <div>
                        <strong className="text-slate-900">Physical Fault Injection (Voltage/Clock Glitching):</strong>
                        <p className="text-[11px] mt-0.5">Physically perturbing the silicon environment (dropping VCC Core or glitching the crystal oscillator clock) at the precise nanosecond a signature check executes to skip security checks.</p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: SOFTWARE USB / DFU PROTOCOL STACK EXPLOITS */}
          {activeTab === 'software_stack' && (
            <div className="space-y-6">
              {/* Exploit Selector */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                {[
                  {
                    id: 'checkm8',
                    name: 'Apple checkm8 (A5-A11)',
                    type: 'USB DFU Heap Use-After-Free',
                    soc: 'Apple A5 to A11 Bionic'
                  },
                  {
                    id: 'a12_dma',
                    name: 'Apple A12/A13 DMA Pointer',
                    type: 'USB Controller Ring Overflow',
                    soc: 'Apple A12 / A13 Bionic'
                  },
                  {
                    id: 'kamakiri_brom',
                    name: 'MediaTek kamakiri / amonet',
                    type: 'USB Descriptor Stack Buffer Overflow',
                    soc: 'Helio P35, G80, Dimensity 700'
                  },
                  {
                    id: 'exynos_usb',
                    name: 'Samsung Exynos BROM Downloader',
                    type: 'USB Control Endpoint Length Truncation',
                    soc: 'Exynos 7870, 8895, 9810'
                  }
                ].map(item => {
                  const isSelected = selectedExploit === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => {
                        setSelectedExploit(item.id as any);
                        setUsbHardwareError(null);
                      }}
                      className={`p-3.5 rounded-2xl border text-left transition cursor-pointer flex flex-col justify-between ${
                        isSelected
                          ? 'bg-purple-50 border-purple-500 text-slate-900 ring-1 ring-purple-500/40'
                          : 'bg-slate-50 border-slate-200 text-slate-600 hover:border-slate-300'
                      }`}
                    >
                      <div>
                        <div className="font-bold text-xs text-slate-900">{item.name}</div>
                        <div className="text-[10px] text-purple-700 font-mono mt-0.5">{item.type}</div>
                      </div>
                      <div className="text-[10px] text-slate-500 font-mono mt-2">{item.soc}</div>
                    </button>
                  );
                })}
              </div>

              {/* Exploit Deep Dive Details */}
              <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h4 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                      <Terminal className="w-4 h-4 text-purple-600" />
                      <span>
                        {selectedExploit === 'checkm8' && 'Apple checkm8: USB DFU Heap Use-After-Free Architecture'}
                        {selectedExploit === 'a12_dma' && 'Apple A12/A13: USB Controller DMA Ring Architecture'}
                        {selectedExploit === 'kamakiri_brom' && 'MediaTek kamakiri / amonet: BROM USB Descriptor Stack Mechanics'}
                        {selectedExploit === 'exynos_usb' && 'Samsung Exynos BROM USB EP0 Length Truncation'}
                      </span>
                    </h4>
                    <span className="text-[11px] text-slate-600">
                      Technical architecture reference for silicon BootROM memory corruption vulnerabilities.
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={handleRequestDfuDevice}
                      className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-sm transition"
                    >
                      <Cable className="w-3.5 h-3.5" />
                      <span>Probe Physical DFU / BROM USB</span>
                    </button>
                  </div>
                </div>

                {usbHardwareError && (
                  <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-amber-800 text-xs flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>{usbHardwareError}</span>
                  </div>
                )}

                {/* Technical Code Walkthrough */}
                <div className="p-4 rounded-xl bg-white border border-slate-200 font-mono text-xs text-slate-800 max-h-72 overflow-y-auto leading-relaxed">
                  <pre>{selectedExploit === 'checkm8' ? checkm8TechnicalBreakdown : mtkGlitchTechnicalBreakdown}</pre>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: HARDWARE FAULT INJECTION & VOLTAGE GLITCHING */}
          {activeTab === 'fault_injection' && (
            <div className="space-y-6">
              {/* Top Banner */}
              <div className="p-5 rounded-2xl bg-gradient-to-r from-rose-50 via-white to-amber-50 border border-rose-200 space-y-2">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2 text-rose-700 font-bold text-sm">
                    <Flame className="w-4 h-4" />
                    <span>Physical Fault Injection &amp; Voltage Glitching (VCC Crowbar / ChipWhisperer)</span>
                  </div>
                  <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-rose-100 text-rose-700 border border-rose-200">
                    SLA/DAA Auth for Patched BootROMs
                  </span>
                </div>
                <p className="text-xs text-slate-700 leading-relaxed">
                  When a chip has no software USB stack vulnerabilities, the physical environment of the silicon can be manipulated. By pulsing a low-impedance MOSFET to pull the core power rail (VCC_CORE) from 1.10V down to 0.44V for 42 nanoseconds at the exact instruction clock cycle where signature verification is compared, the CPU logic misreads the instruction opcode, flipping a conditional branch (<code>B.NE</code>) into a <code>NOP</code>.
                </p>
              </div>

              {/* Parameter Reference Diagram */}
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="flex items-center justify-between text-xs font-mono">
                  <span className="text-slate-800 font-bold flex items-center gap-1.5">
                    <Activity className="w-4 h-4 text-cyan-600" />
                    Timing Parameter Diagram: Crowbar Voltage Sag vs Clock Cycle (Reference Plot)
                  </span>
                  <span className="text-slate-500">Scale: 50ns/div · 500mV/div</span>
                </div>

                <div className="rounded-xl overflow-hidden border border-slate-200">
                  <canvas ref={canvasRef} width={800} height={200} className="w-full h-48 block bg-zinc-950" />
                </div>
              </div>

              {/* Parameter Calibration Controls */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3 font-mono">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-200">
                    <span className="font-bold text-slate-900">Timing &amp; Trigger Calculator</span>
                    <Sliders className="w-4 h-4 text-amber-600" />
                  </div>

                  <div className="space-y-1">
                    <label className="text-slate-600 text-[11px]">Hardware Trigger Source:</label>
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { id: 'usb_sof', label: 'USB SOF Pulse' },
                        { id: 'vbus_edge', label: 'VBUS Power Edge' },
                        { id: 'uart_sync', label: 'UART TX Sync' }
                      ].map(src => (
                        <button
                          key={src.id}
                          onClick={() => setGlitchTriggerSource(src.id as any)}
                          className={`py-1.5 px-2 rounded-xl text-center cursor-pointer transition text-[10px] font-bold border ${
                            glitchTriggerSource === src.id
                              ? 'bg-amber-600 text-white border-amber-600'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          {src.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-600">Trigger Offset Delay (Δt):</span>
                      <span className="text-amber-700 font-bold">{glitchDelayNs} ns</span>
                    </div>
                    <input
                      type="range"
                      min={10000}
                      max={15000}
                      step={10}
                      value={glitchDelayNs}
                      onChange={e => setGlitchDelayNs(parseInt(e.target.value))}
                      className="w-full accent-amber-600 cursor-pointer"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-600">Glitch Pulse Width (w):</span>
                      <span className="text-rose-700 font-bold">{glitchWidthNs} ns</span>
                    </div>
                    <input
                      type="range"
                      min={10}
                      max={100}
                      step={1}
                      value={glitchWidthNs}
                      onChange={e => setGlitchWidthNs(parseInt(e.target.value))}
                      className="w-full accent-rose-600 cursor-pointer"
                    />
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3 font-mono">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-200">
                    <span className="font-bold text-slate-900">External FPGA / RP2040 Crowbar Interface</span>
                    <Zap className="w-4 h-4 text-rose-600" />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-600">Glitch Target Voltage (V_drop):</span>
                      <span className="text-cyan-700 font-bold">{glitchVoltage.toFixed(2)} V</span>
                    </div>
                    <input
                      type="range"
                      min={0.20}
                      max={0.90}
                      step={0.02}
                      value={glitchVoltage}
                      onChange={e => setGlitchVoltage(parseFloat(e.target.value))}
                      className="w-full accent-cyan-600 cursor-pointer"
                    />
                  </div>

                  <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-2">
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        onClick={handleCheckGlitcherHardware}
                        className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-red-600 via-rose-600 to-amber-600 hover:from-red-500 hover:to-amber-500 text-white font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition"
                      >
                        <Zap className="w-3.5 h-3.5 fill-current" />
                        <span>Check Physical Glitcher Requirement</span>
                      </button>

                      <button
                        onClick={() => {
                          setGlitchDelayNs(12480);
                          setGlitchWidthNs(42);
                          setGlitchVoltage(0.44);
                        }}
                        className="px-3 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 font-bold text-xs cursor-pointer"
                      >
                        Reset Ref
                      </button>
                    </div>
                  </div>

                  {glitchHardwareError && (
                    <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-amber-800 text-[11px] leading-relaxed">
                      {glitchHardwareError}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: M&A DUE DILIGENCE & AUDIT BRIEF */}
          {activeTab === 'due_diligence' && (
            <div className="space-y-6">
              {/* Executive Summary */}
              <div className="p-5 rounded-2xl bg-gradient-to-r from-purple-50 via-white to-indigo-50 border border-purple-200 space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2 text-purple-700 font-bold text-sm">
                    <Award className="w-5 h-5" />
                    <span>Technical Due Diligence Brief: Honest Capabilities Matrix</span>
                  </div>
                  <span className="px-3 py-1 rounded-full text-xs font-mono font-bold bg-purple-100 text-purple-700 border border-purple-200">
                    Prepared for Cellebrite / Magnet / FutureDial Auditors
                  </span>
                </div>
                <p className="text-xs text-slate-700 leading-relaxed">
                  As requested by Founder Nicholas Burke, we provide 100% transparent, technically unflinching clarity to acquiring engineers. We clearly distinguish between what runs directly in-browser over WebUSB, what relies on hardware testpoints or external glitchers, and what modern silicon security prevents.
                </p>
              </div>

              {/* The Honest Matrix Table */}
              <div className="rounded-2xl border border-slate-200 overflow-hidden text-xs bg-white">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-mono text-[11px]">
                      <th className="p-3">Feature Domain</th>
                      <th className="p-3">What Our App Does In-Browser</th>
                      <th className="p-3">Physical Requirement / Limitation</th>
                      <th className="p-3">Auditor Verdict</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 font-mono text-[11px]">
                    {/* Row 1 */}
                    <tr className="hover:bg-slate-50">
                      <td className="p-3 font-bold text-slate-900">MediaTek BROM (Kamakiri)</td>
                      <td className="p-3 text-cyan-700">
                        Speaks bare-metal BROM sync (<code>0xA0 0x0A 0x50 0x05</code>), reads HW code, disables watchdog timer, uploads custom DA over WebUSB bulk endpoints.
                      </td>
                      <td className="p-3 text-slate-600">
                        On modern Helio/Dimensity chips with patched SLA/DAA, phone must be forced into BROM via hardware testpoint (shorting DAT0/CLK to GND) or voltage glitching.
                      </td>
                      <td className="p-3 text-emerald-700 font-bold">100% Legitimate</td>
                    </tr>

                    {/* Row 2 */}
                    <tr className="hover:bg-slate-50">
                      <td className="p-3 font-bold text-slate-900">Qualcomm EDL 9008</td>
                      <td className="p-3 text-cyan-700">
                        Parses Sahara Hello packets, sends Hello Resp, streams Firehose XML frames to read/write partitions over WebUSB bulk endpoints.
                      </td>
                      <td className="p-3 text-slate-600">
                        Qualcomm chips require an OEM-signed programmer ELF (<code>prog_firehose.elf</code>) matching the chip&apos;s OEM eFuse root hash. Unsigned loaders are rejected by Secure Boot.
                      </td>
                      <td className="p-3 text-emerald-700 font-bold">100% Legitimate</td>
                    </tr>

                    {/* Row 3 */}
                    <tr className="hover:bg-slate-50">
                      <td className="p-3 font-bold text-slate-900">Samsung Odin (LOKE)</td>
                      <td className="p-3 text-cyan-700">
                        Exchanges Odin handshake (`ODIN`/`LOKE`), downloads and parses binary PIT partition tables, streams tar.md5 blocks over bulk endpoints.
                      </td>
                      <td className="p-3 text-slate-600">
                        Samsung KNOX bootloader checks signatures on kernel/recovery. Custom ROMs trip KNOX bit (0x1) permanently.
                      </td>
                      <td className="p-3 text-emerald-700 font-bold">100% Legitimate</td>
                    </tr>

                    {/* Row 4 */}
                    <tr className="hover:bg-slate-50">
                      <td className="p-3 font-bold text-slate-900">Apple iOS usbmuxd</td>
                      <td className="p-3 text-cyan-700">
                        Native WebUSB client for Apple VID 0x05AC (Protocol 0x02). Speaks 16-byte headers and XML Plists directly to Lockdown daemon.
                      </td>
                      <td className="p-3 text-slate-600">
                        Requires user to enter device passcode and tap &quot;Trust This Computer&quot; to establish pairing keys unless broken-glass mouse digitizer or checkm8 is used.
                      </td>
                      <td className="p-3 text-emerald-700 font-bold">100% Legitimate</td>
                    </tr>

                    {/* Row 5 */}
                    <tr className="hover:bg-slate-50">
                      <td className="p-3 font-bold text-slate-900">Modern Locked Userdata (FBE)</td>
                      <td className="p-3 text-cyan-700">
                        Extracts bitstream partitions without modifying storage (read-only write-blocked acquisition).
                      </td>
                      <td className="p-3 text-amber-700">
                        Modern File-Based Encryption (FBE) stores keys in the secure enclave (TrustZone / Titan M / Secure Enclave). Without user passcode or an unpatched bootrom exploit, encrypted blocks remain ciphertext.
                      </td>
                      <td className="p-3 text-cyan-700 font-bold">Cryptographically Sound</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Founder Signature Box */}
              <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-4">
                <div className="space-y-1 text-center sm:text-left">
                  <span className="text-xs font-bold text-slate-900 block">PowerStage Pro™ Technical Integrity Seal</span>
                  <span className="text-[11px] text-slate-600">
                    Engineered to withstand rigorous third-party source code audits, patent evaluations, and M&amp;A scrutiny.
                  </span>
                </div>

                <div className="p-3 rounded-xl bg-white border border-slate-200 font-mono text-[11px] text-right shrink-0">
                  <span className="text-slate-500 block">Founder &amp; Chief Architect:</span>
                  <span className="text-purple-700 font-bold block">Nicholas Burke</span>
                  <span className="text-[10px] text-slate-500">elnickoelburke@gmail.com</span>
                </div>
              </div>
            </div>
          )}

        </div>

        {/* Footer Bar */}
        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 text-slate-600 flex items-center justify-between gap-4 text-xs">
          <div className="flex items-center gap-2 font-mono text-[11px]">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span>Silicon Exploit Laboratory Active</span>
          </div>

          <div className="flex items-center gap-3">
            {onOpenDriverFix && (
              <button
                onClick={onOpenDriverFix}
                className="px-3.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 font-bold transition cursor-pointer flex items-center gap-1.5"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>USB Driver Recovery</span>
              </button>
            )}
            <button
              onClick={onClose}
              className="px-4 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 font-semibold transition cursor-pointer"
            >
              Close Lab
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
