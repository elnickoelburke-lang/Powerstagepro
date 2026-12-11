import React, { useState } from 'react';
import {
  X,
  ChevronRight,
  ChevronLeft,
  Sparkles,
  Smartphone,
  QrCode,
  Sliders,
  Usb,
  ShieldCheck,
  Zap,
  Clock,
  BookOpen,
  ArrowRight,
  HardDrive
} from 'lucide-react';
import { TabKey } from './TopNav';

interface TutorialModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigateTab: (tab: TabKey) => void;
}

interface TutorialStep {
  id: number;
  title: string;
  subtitle: string;
  tag: string;
  icon: React.ReactNode;
  content: React.ReactNode;
  tabKey?: TabKey;
  actionLabel?: string;
}

export const TutorialModal: React.FC<TutorialModalProps> = ({
  isOpen,
  onClose,
  onNavigateTab,
}) => {
  const [currentStep, setCurrentStep] = useState<number>(0);

  if (!isOpen) return null;

  const steps: TutorialStep[] = [
    {
      id: 1,
      title: 'Welcome to PowerStage Pro (No Jargon)',
      subtitle: 'Skip annoying phone setup screens, manage admin/USB access, and test phones in one spot',
      tag: 'Start Here',
      icon: <Sparkles className="w-6 h-6 text-blue-600" />,
      content: (
        <div className="space-y-4 text-xs text-slate-600 leading-relaxed">
          <p>
            Freshly reset phones force you through endless Wi-Fi, privacy, and &ldquo;Sign in&rdquo; screens before you can actually use them. PowerStage Pro skips all of that cleanly over USB, Wi-Fi, or QR codes — no sketchy apps or guesswork.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="flex items-center gap-2 text-emerald-700 font-semibold mb-1">
                <ShieldCheck className="w-4 h-4" />
                <span>What &ldquo;Unify &amp; Execute&rdquo; Does</span>
              </div>
              <p className="text-slate-600">
                Think of the green <strong>Unify</strong> button as autopilot: it checks your cables, checks Windows permissions, flips ADB on, elevates access, and exits the setup screen in one go.
              </p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="flex items-center gap-2 text-blue-700 font-semibold mb-1">
                <Zap className="w-4 h-4" />
                <span>3 Ways Everything Is Organized</span>
              </div>
              <p className="text-slate-600">
                <strong>Direct</strong> = 1-click instant actions. <strong>Overlays</strong> = quick pop-up mini-tools. <strong>Workbenches</strong> = full-screen dashboards for big jobs.
              </p>
            </div>
          </div>
        </div>
      ),
      tabKey: 'master-menu',
      actionLabel: 'Back to Central UI'
    },
    {
      id: 2,
      title: 'Step 1 & 2: Plug In & Pick Your Phone',
      subtitle: 'How to hook up a physical phone without fighting USB errors',
      tag: 'Connect',
      icon: <Smartphone className="w-6 h-6 text-blue-600" />,
      content: (
        <div className="space-y-4 text-xs text-slate-600 leading-relaxed">
          <p>
            Start at the top of the Central UI. If you have a USB cable and Chrome/Edge, you&apos;re 90% there. If Windows or an iframe blocks USB, click <strong>Host Bridge (8765)</strong> or run the <strong>WinUSB Fix</strong> button.
          </p>
          <div className="space-y-2.5">
            <div className="flex items-start gap-2.5 p-2.5 rounded-lg bg-slate-50 border border-slate-200">
              <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-[11px] shrink-0 mt-0.5">1</span>
              <div>
                <strong className="text-slate-900 block">Plug in via USB-C (or pick Wi-Fi):</strong>
                <span>Hit <strong>Connect</strong> on WebUSB ADB, then tap <strong>Allow USB Debugging</strong> when it pops up on the phone screen.</span>
              </div>
            </div>
            <div className="flex items-start gap-2.5 p-2.5 rounded-lg bg-slate-50 border border-slate-200">
              <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-[11px] shrink-0 mt-0.5">2</span>
              <div>
                <strong className="text-slate-900 block">Pick your phone brand in Step 2:</strong>
                <span>Tap Samsung, Pixel, Xiaomi, Motorola, or iPhone (or hit <strong>Auto-Detect USB OS</strong>) so PowerStage aims at the right setup screen.</span>
              </div>
            </div>
            <div className="flex items-start gap-2.5 p-2.5 rounded-lg bg-slate-50 border border-slate-200">
              <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold text-[11px] shrink-0 mt-0.5">3</span>
              <div>
                <strong className="text-slate-900 block">Press &ldquo;Instant OOBE Setup Exit&rdquo; or &ldquo;Stage Device&rdquo;:</strong>
                <span>It marks setup complete and takes the phone straight to its home launcher.</span>
              </div>
            </div>
          </div>
        </div>
      ),
      tabKey: 'staging',
      actionLabel: 'Open Staging Hub'
    },
    {
      id: 3,
      title: 'Zero-Touch 6-Tap QR (No Cable Needed!)',
      subtitle: 'Set up a freshly wiped phone just by tapping the screen 6 times',
      tag: 'No-Cable QR',
      icon: <QrCode className="w-6 h-6 text-emerald-600" />,
      content: (
        <div className="space-y-4 text-xs text-slate-600 leading-relaxed">
          <p>
            No USB cable handy or USB Debugging is turned off? Android has a secret built-in QR scanner hiding right on the first Welcome screen.
          </p>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
            <h4 className="font-semibold text-slate-900 flex items-center gap-1.5 text-xs">
              <QrCode className="w-4 h-4 text-emerald-600" />
              <span>How to do the 6-Tap Trick:</span>
            </h4>
            <ol className="list-decimal list-inside space-y-1.5 text-slate-600 text-[11px]">
              <li>Turn on a freshly reset phone until you see the big <strong>Welcome / Start</strong> screen.</li>
              <li>Tap rapidly <strong>6 times</strong> anywhere on the empty white/dark space (not on the Start button).</li>
              <li>The camera pops open automatically saying <em>&ldquo;Scan QR code to set up device&rdquo;</em>.</li>
              <li>Point it at the QR code generated inside PowerStage&apos;s MDM / Zero-Touch tool to connect Wi-Fi and enroll automatically.</li>
            </ol>
          </div>
          <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>Uses official built-in Android provisioning — super reliable for company or kiosk fleets.</span>
          </div>
        </div>
      ),
      tabKey: 'mdm',
      actionLabel: 'Open 6-Tap QR Hub'
    },
    {
      id: 4,
      title: 'Timing Rules: When Setup Skips',
      subtitle: 'Decide if setup skips right away, after a timer, or when an app opens',
      tag: 'Auto-Skip',
      icon: <Sliders className="w-6 h-6 text-amber-600" />,
      content: (
        <div className="space-y-4 text-xs text-slate-600 leading-relaxed">
          <p>
            You control when PowerStage dismisses the Welcome wizard — useful whether you want instant skip or want Wi-Fi to finish syncing first:
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="flex items-center gap-1.5 text-emerald-700 font-semibold mb-1">
                <Zap className="w-3.5 h-3.5" />
                <span>Right Away</span>
              </div>
              <p className="text-[11px] text-slate-600">
                Kills the setup screen the exact millisecond the phone finishes booting (<code className="text-blue-700 font-mono">boot_completed</code>).
              </p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="flex items-center gap-1.5 text-blue-700 font-semibold mb-1">
                <Clock className="w-3.5 h-3.5" />
                <span>Timer Delay</span>
              </div>
              <p className="text-[11px] text-slate-600">
                Waits 30s, 2m, or 5m after boot so apps or carrier settings finish loading first.
              </p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="flex items-center gap-1.5 text-indigo-700 font-semibold mb-1">
                <Smartphone className="w-3.5 h-3.5" />
                <span>On App Open</span>
              </div>
              <p className="text-[11px] text-slate-600">
                Waits until a specific target app launches before wrapping up setup.
              </p>
            </div>
          </div>
        </div>
      ),
      tabKey: 'setup-settings',
      actionLabel: 'Open Timing Settings'
    },
    {
      id: 5,
      title: 'Stuck? Use Foreman, Copilots & Scripts',
      subtitle: 'Quick safety nets when USB drops, Windows UAC pops up, or you want offline automation',
      tag: 'Pro Tips',
      icon: <Usb className="w-6 h-6 text-indigo-600" />,
      content: (
        <div className="space-y-4 text-xs text-slate-600 leading-relaxed">
          <p>
            If something glitches or you want to automate an entire bench without touching your mouse:
          </p>
          <div className="space-y-2.5">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-start gap-3">
              <Usb className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
              <div>
                <strong className="text-slate-900 block">USB Not Showing Up?</strong>
                <span className="text-slate-600">Click <strong>WinUSB Driver Fix</strong> or <strong>ADB Conflicts</strong> in Step 1 to kick out hogging apps, or hit <strong>Windows UAC Elevation</strong> if your PC needs Admin rights.</span>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-start gap-3">
              <HardDrive className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
              <div>
                <strong className="text-slate-900 block">Run Scripts Without the Browser:</strong>
                <span className="text-slate-600">Open <strong>Standalone Daemons &amp; Scripts</strong> to grab copy-paste Bash, Python, or Android boot-watcher files for any phone.</span>
              </div>
            </div>
          </div>
        </div>
      ),
      tabKey: 'unified-adb',
      actionLabel: 'Open ADB & Shell Hub'
    }
  ];

  const activeStep = steps[currentStep];
  const progressPercent = Math.round(((currentStep + 1) / steps.length) * 100);

  const handleNext = () => {
    if (currentStep < steps.length - 1) {
      setCurrentStep(prev => prev + 1);
    } else {
      onClose();
    }
  };

  const handlePrev = () => {
    if (currentStep > 0) {
      setCurrentStep(prev => prev - 1);
    }
  };

  const handleActionClick = () => {
    if (activeStep.tabKey) {
      onNavigateTab(activeStep.tabKey);
    }
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
      <div
        className="w-full max-w-2xl bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden flex flex-col text-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-full bg-slate-100 h-1.5 overflow-hidden">
          <div
            className="h-full bg-blue-600 transition-all duration-300"
            style={{ width: `${progressPercent}%` }}
          />
        </div>

        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-blue-50 border border-blue-200 text-blue-600">
              <BookOpen className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-slate-900">60-Second How-To Walkthrough</h2>
                <span className="text-[11px] font-mono text-slate-500">
                  · Step {currentStep + 1} of {steps.length}
                </span>
              </div>
              <p className="text-[11px] text-slate-500">Plain-English guide to plugging in, completing setup &amp; fixing USB blocks</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200/70 transition-colors cursor-pointer"
            title="Close Tutorial"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          <div className="flex items-start gap-4">
            <div className="p-3 rounded-2xl bg-slate-100 border border-slate-200 shrink-0">
              {activeStep.icon}
            </div>
            <div>
              <span className="text-[10px] uppercase font-mono font-bold tracking-wider text-blue-600">
                {activeStep.tag}
              </span>
              <h3 className="text-lg font-bold text-slate-900 tracking-tight mt-0.5">
                {activeStep.title}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {activeStep.subtitle}
              </p>
            </div>
          </div>

          <div className="pt-2">
            {activeStep.content}
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-6 py-4 border-t border-slate-200 bg-slate-50">
          <div className="flex items-center gap-2">
            {steps.map((s, idx) => (
              <button
                key={s.id}
                onClick={() => setCurrentStep(idx)}
                className={`transition-all duration-200 cursor-pointer rounded-full ${
                  idx === currentStep
                    ? 'w-6 h-2 bg-blue-600'
                    : idx < currentStep
                    ? 'w-2 h-2 bg-emerald-500'
                    : 'w-2 h-2 bg-slate-300 hover:bg-slate-400'
                }`}
                title={`Go to Step ${s.id}: ${s.title}`}
              />
            ))}
            <span className="text-[11px] font-mono text-slate-500 ml-2 tabular-nums">
              {progressPercent}%
            </span>
          </div>

          <div className="flex items-center gap-2 self-end sm:self-auto">
            {currentStep > 0 && (
              <button
                onClick={handlePrev}
                className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-lg text-xs font-medium transition-colors flex items-center gap-1 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
            )}

            {activeStep.actionLabel && (
              <button
                onClick={handleActionClick}
                className="px-3.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <span>{activeStep.actionLabel}</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            )}

            <button
              onClick={handleNext}
              className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold transition-colors flex items-center gap-1 cursor-pointer shadow-xs"
            >
              <span>{currentStep === steps.length - 1 ? 'Finish Tutorial' : 'Next Step'}</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
