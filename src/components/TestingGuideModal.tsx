import React, { useState } from 'react';
import {
  X,
  Usb,
  Terminal,
  CheckCircle2,
  Laptop,
  Smartphone
} from 'lucide-react';

interface TestingGuideModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectAction: (action: 'zerotouch' | 'webusb' | 'scripts') => void;
}

export const TestingGuideModal: React.FC<TestingGuideModalProps> = ({
  isOpen,
  onClose,
  onSelectAction,
}) => {
  const [activeTab, setActiveTab] = useState<'physical' | 'terminal'>('physical');

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
      <div
        className="w-full max-w-3xl bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh] text-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-blue-50 border border-blue-200 text-blue-600">
              <Laptop className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">Hardware Setup &amp; Physical Device Guide</h2>
              <p className="text-xs text-slate-500">Step-by-step instructions for physical phone WebUSB connections and local host terminal scripts</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200/70 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex border-b border-slate-200 bg-white px-6 gap-4 text-xs font-medium">
          <button
            onClick={() => setActiveTab('physical')}
            className={`py-3 flex items-center gap-2 border-b-2 transition-colors cursor-pointer ${
              activeTab === 'physical'
                ? 'border-blue-600 text-blue-600 font-semibold'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <Smartphone className="w-4 h-4" />
            <span>1. Real Physical Phone (WebUSB)</span>
          </button>
          <button
            onClick={() => setActiveTab('terminal')}
            className={`py-3 flex items-center gap-2 border-b-2 transition-colors cursor-pointer ${
              activeTab === 'terminal'
                ? 'border-blue-600 text-blue-600 font-semibold'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <Terminal className="w-4 h-4" />
            <span>2. Local Computer Terminal (Shell Daemon)</span>
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5 text-sm text-slate-700 bg-slate-50/40">
          {activeTab === 'physical' && (
            <div className="space-y-4">
              <div className="p-4 bg-white border border-slate-200 rounded-xl space-y-2.5">
                <h4 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <Usb className="w-4 h-4 text-blue-600" />
                  Requirements for Physical Phone Connection
                </h4>
                <ul className="text-xs text-slate-600 space-y-2 list-disc list-inside">
                  <li>Use a Chromium-based browser (Google Chrome, Microsoft Edge, Brave, or Opera). Firefox and Safari do not support WebUSB.</li>
                  <li>A USB-C or Micro-USB data cable connected directly from your computer to your Android phone.</li>
                  <li>Enable <strong className="text-slate-900">Developer Options</strong>: Settings &gt; About Phone &gt; tap <strong className="text-blue-700">&ldquo;Build Number&rdquo; 7 times</strong>.</li>
                  <li>Enable <strong className="text-slate-900">USB Debugging</strong> under Settings &gt; System &gt; Developer Options.</li>
                </ul>
              </div>

              <div className="p-4 bg-white border border-slate-200 rounded-xl space-y-2.5">
                <h4 className="text-sm font-semibold text-slate-900">How to Connect:</h4>
                <ol className="text-xs text-slate-600 space-y-2 list-decimal list-inside">
                  <li>Plug your phone into your computer via USB.</li>
                  <li>Open the <strong className="text-blue-600">ADB, Shell &amp; Packages</strong> workspace tab.</li>
                  <li>Click <strong className="text-blue-700">&ldquo;Connect Device via WebUSB&rdquo;</strong>.</li>
                  <li>Select your phone in the browser USB device picker and click <strong className="text-slate-900">Connect</strong>.</li>
                  <li>Approve the RSA debugging key prompt on your phone screen.</li>
                </ol>
              </div>

              <button
                onClick={() => {
                  onClose();
                  onSelectAction('webusb');
                }}
                className="w-full py-2.5 px-4 text-xs font-semibold rounded-xl bg-blue-600 hover:bg-blue-700 text-white transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                <Usb className="w-4 h-4" />
                <span>Go to WebUSB Bridge</span>
              </button>
            </div>
          )}

          {activeTab === 'terminal' && (
            <div className="space-y-4">
              <div className="p-4 bg-white border border-slate-200 rounded-xl space-y-3">
                <h4 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <Terminal className="w-4 h-4 text-amber-600" />
                  Running the Automation Daemon Locally
                </h4>
                <p className="text-xs text-slate-600">
                  If you have Android Platform Tools (<code className="text-blue-700 font-mono">adb</code> and <code className="text-blue-700 font-mono">fastboot</code>) installed on your workstation, run the exported bootwatcher daemon directly:
                </p>
                <div className="bg-slate-100 p-3 rounded-lg font-mono text-xs text-emerald-800 border border-slate-200 overflow-x-auto">
                  <p className="text-slate-500"># 1. Download the script from Scripts tab</p>
                  <p>chmod +x bootwatcher.sh</p>
                  <p className="text-slate-500 mt-2"># 2. Run the listener</p>
                  <p>./bootwatcher.sh</p>
                </div>
              </div>

              <div className="p-4 bg-white border border-slate-200 rounded-xl space-y-2">
                <h4 className="text-xs font-semibold text-slate-900">What the local daemon does:</h4>
                <ul className="text-xs text-slate-600 space-y-1.5 list-disc list-inside">
                  <li>Listens for connected USB devices via <code className="text-slate-800 font-mono">adb wait-for-device</code>.</li>
                  <li>Checks for kernel boot completion: <code className="text-slate-800 font-mono">getprop sys.boot_completed</code>.</li>
                  <li>Executes the authorized OOBE provisioning exit sequence over live ADB.</li>
                </ul>
              </div>

              <button
                onClick={() => {
                  onClose();
                  onSelectAction('scripts');
                }}
                className="w-full py-2.5 px-4 text-xs font-semibold rounded-xl bg-amber-600 hover:bg-amber-700 text-white transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                <Terminal className="w-4 h-4" />
                <span>View &amp; Download Shell Scripts</span>
              </button>
            </div>
          )}
        </div>

        <div className="px-6 py-3.5 border-t border-slate-200 bg-white flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <span>Physical USB Hardware &amp; Host Companion Ready</span>
          </div>
          <button
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
          >
            Close Guide
          </button>
        </div>
      </div>
    </div>
  );
};
