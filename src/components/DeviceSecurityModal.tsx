import React, { useState } from 'react';
import { 
  DeviceSecurityState, 
  LockscreenType, 
  BiometricFingerprint, 
  PasskeyCredential 
} from '../types/security';
import { 
  ShieldCheck, 
  Lock, 
  Unlock, 
  Fingerprint, 
  KeyRound, 
  Key, 
  Trash2, 
  Plus, 
  Check, 
  AlertCircle, 
  Terminal, 
  Copy, 
  Smartphone,
  Eye,
  EyeOff,
  Sparkles,
  Zap,
  X
} from 'lucide-react';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';

interface DeviceSecurityModalProps {
  isOpen: boolean;
  onClose: () => void;
  isDark?: boolean;
  securityState: DeviceSecurityState;
  onUpdateSecurityState: (newState: DeviceSecurityState) => void;
  onDispatchAdbCommand?: (command: string) => void;
  onLockNow?: () => void;
}

export const DeviceSecurityModal: React.FC<DeviceSecurityModalProps> = ({
  isOpen,
  onClose,
  securityState,
  onUpdateSecurityState,
  onDispatchAdbCommand,
  onLockNow
}) => {
  const [activeTab, setActiveTab] = useState<'lockscreen' | 'biometrics' | 'passkeys' | 'adb'>('lockscreen');
  
  // Local edit state for Lockscreen
  const [selectedType, setSelectedType] = useState<LockscreenType>(securityState.lockscreenType);
  const [pinInput, setPinInput] = useState(securityState.pinCode || '');
  const [passwordInput, setPasswordInput] = useState(securityState.password || '');
  const [showPassword, setShowPassword] = useState(false);
  const [notificationMsg, setNotificationMsg] = useState<string | null>(null);

  // New Fingerprint name
  const [fingerprintName, setFingerprintName] = useState('');
  // New Passkey username
  const [passkeyUsername, setPasskeyUsername] = useState('technician@staging.enterprise');

  if (!isOpen) return null;

  const showToast = (msg: string) => {
    setNotificationMsg(msg);
    setTimeout(() => setNotificationMsg(null), 3500);
  };

  const dispatchShellOrReport = async (adbCommand: string, successMessage: string) => {
    onDispatchAdbCommand?.(adbCommand);
    const res = await executeLiveAdbShell(adbCommand);
    if (res.ok) {
      showToast(`${successMessage} [${res.transport}]`);
    } else {
      showToast(`Hardware required: ${res.error || 'Connect ADB device'}`);
    }
  };

  const handleApplyLockscreen = async () => {
    let adbCommand = '';
    const updated: DeviceSecurityState = {
      ...securityState,
      lockscreenType: selectedType,
      pinCode: selectedType === 'pin' ? pinInput : undefined,
      password: selectedType === 'password' ? passwordInput : undefined,
    };

    if (selectedType === 'pin') {
      if (pinInput.length < 4) {
        showToast('PIN must be at least 4 digits');
        return;
      }
      adbCommand = `locksettings set-pin ${pinInput}`;
      onUpdateSecurityState(updated);
      await dispatchShellOrReport(adbCommand, 'Lockscreen PIN configured on attached device');
    } else if (selectedType === 'password') {
      if (passwordInput.length < 4) {
        showToast('Password must be at least 4 characters');
        return;
      }
      adbCommand = `locksettings set-password ${passwordInput}`;
      onUpdateSecurityState(updated);
      await dispatchShellOrReport(adbCommand, 'Lockscreen password configured on attached device');
    } else if (selectedType === 'none' || selectedType === 'swipe') {
      adbCommand = `locksettings clear`;
      onUpdateSecurityState(updated);
      await dispatchShellOrReport(adbCommand, 'Lockscreen cleared on attached device');
    }
  };

  const handleAddFingerprint = async () => {
    const nextIndex = securityState.fingerprints.length + 1;
    const name = fingerprintName.trim() || `Fingerprint ${nextIndex} (Technician)`;
    const cmd = `cmd biometric enroll --user 0 --modality FINGERPRINT --id ${nextIndex}`;
    const res = await executeLiveAdbShell(cmd);
    onDispatchAdbCommand?.(cmd);

    if (!res.ok) {
      showToast(`Hardware required: ${res.error || 'Connect ADB device to enroll biometrics'}`);
      return;
    }

    const newFingerprint: BiometricFingerprint = {
      id: `fp_${Date.now()}`,
      name,
      enrolledAt: new Date().toLocaleTimeString(),
      fingerIndex: nextIndex
    };

    const updated: DeviceSecurityState = {
      ...securityState,
      biometricEnrolled: true,
      isBiometricsEnabled: true,
      fingerprints: [...securityState.fingerprints, newFingerprint]
    };

    onUpdateSecurityState(updated);
    setFingerprintName('');
    showToast(`Biometric fingerprint command dispatched: ${name}`);
  };

  const handleRemoveFingerprint = (id: string) => {
    const remaining = securityState.fingerprints.filter(f => f.id !== id);
    const updated: DeviceSecurityState = {
      ...securityState,
      fingerprints: remaining,
      biometricEnrolled: remaining.length > 0
    };
    onUpdateSecurityState(updated);
    showToast('Fingerprint entry cleared from local policy list');
  };

  const handleAddPasskey = async () => {
    const user = passkeyUsername.trim() || 'technician@enterprise';
    const cmd = `cmd credential_manager register-passkey --rp powerstage.internal --user ${user}`;
    const res = await executeLiveAdbShell(cmd);
    onDispatchAdbCommand?.(cmd);

    if (!res.ok) {
      showToast(`Hardware required: ${res.error || 'Connect ADB device to register passkey'}`);
      return;
    }

    const newPasskey: PasskeyCredential = {
      id: `cred_${Date.now().toString(36)}`,
      rpId: 'powerstage.internal',
      userName: user,
      userDisplayName: 'Enterprise Staging Tech',
      createdAt: new Date().toLocaleDateString(),
      transports: ['internal', 'usb']
    };

    onUpdateSecurityState({
      ...securityState,
      passkeys: [...securityState.passkeys, newPasskey]
    });
    showToast(`FIDO2 Passkey dispatched for ${newPasskey.userName}`);
  };

  const handleRemovePasskey = (id: string) => {
    const remaining = securityState.passkeys.filter(p => p.id !== id);
    onUpdateSecurityState({
      ...securityState,
      passkeys: remaining
    });
    showToast('Passkey entry cleared from local policy list');
  };

  const handleClearAllSecurity = async () => {
    const resetState: DeviceSecurityState = {
      lockscreenType: 'none',
      pinCode: undefined,
      password: undefined,
      isBiometricsEnabled: false,
      biometricEnrolled: false,
      fingerprints: [],
      passkeys: [],
      requireAuthOnBoot: false,
      autoLockTimeoutSeconds: 30
    };
    onUpdateSecurityState(resetState);
    setSelectedType('none');
    setPinInput('');
    setPasswordInput('');
    await dispatchShellOrReport('locksettings clear', 'Security credentials cleared via ADB');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="w-full max-w-2xl rounded-3xl border shadow-2xl overflow-hidden flex flex-col max-h-[90vh] transition-all bg-white border-slate-200 text-slate-900">
        {/* Header */}
        <div className="p-6 border-b flex items-center justify-between border-slate-200 bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-purple-50 border border-purple-200 flex items-center justify-center text-purple-600">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-base tracking-tight text-slate-900">Security &amp; Lockscreen Manager</h3>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-purple-50 text-purple-700 border border-purple-200">
                  ANDROID 14/15
                </span>
              </div>
              <p className="text-xs text-slate-600">
                Configure lockscreens, biometrics, PINs, passwords, and FIDO2 passkeys
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {onLockNow && (
              <button
                onClick={async () => {
                  onLockNow();
                  await dispatchShellOrReport('input keyevent 26', 'Power lock keyevent dispatched');
                }}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 flex items-center gap-1.5 cursor-pointer"
                title="Lock connected device screen"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Lock Now</span>
              </button>
            )}
            <button
              onClick={onClose}
              className="p-2 rounded-xl transition-colors cursor-pointer hover:bg-slate-200/70 text-slate-500 hover:text-slate-900"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Toast Notification */}
        {notificationMsg && (
          <div className="bg-purple-600 text-white text-xs font-medium px-4 py-2 flex items-center justify-between animate-in slide-in-from-top-2">
            <span className="flex items-center gap-2">
              <Sparkles className="w-3.5 h-3.5" />
              {notificationMsg}
            </span>
            <button onClick={() => setNotificationMsg(null)} className="text-white/80 hover:text-white">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Tab Navigation */}
        <div className="px-6 pt-3 border-b flex gap-2 border-slate-200 bg-slate-50/70">
          {[
            { id: 'lockscreen', label: '🔒 Lockscreen (PIN/Password)', icon: Lock },
            { id: 'biometrics', label: '👆 Biometrics (Fingerprint)', icon: Fingerprint },
            { id: 'passkeys', label: '🔑 FIDO2 Passkeys', icon: Key },
            { id: 'adb', label: '⚡ ADB Shell Commands', icon: Terminal }
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`pb-3 px-3 text-xs font-semibold border-b-2 flex items-center gap-2 transition-all cursor-pointer ${
                activeTab === tab.id
                  ? 'border-purple-600 text-purple-700'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              <tab.icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          ))}
        </div>

        {/* Body Content */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1 bg-white">
          {/* TAB 1: LOCKSCREEN SETTINGS */}
          {activeTab === 'lockscreen' && (
            <div className="space-y-5">
              <div>
                <label className="text-xs font-bold block mb-2 text-slate-800">Select Lockscreen Type</label>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
                  {[
                    { id: 'none', label: 'None (Unsecured)', desc: 'Direct unlock' },
                    { id: 'swipe', label: 'Swipe', desc: 'No credential' },
                    { id: 'pin', label: 'PIN Code', desc: '4-8 numeric digits' },
                    { id: 'password', label: 'Password', desc: 'Alphanumeric phrase' }
                  ].map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedType(item.id as LockscreenType)}
                      className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
                        selectedType === item.id
                          ? 'border-purple-500 bg-purple-50 ring-1 ring-purple-300'
                          : 'border-slate-200 bg-slate-50 hover:bg-slate-100'
                      }`}
                    >
                      <div className="font-bold text-xs flex items-center justify-between text-slate-900">
                        <span>{item.label}</span>
                        {selectedType === item.id && <Check className="w-3.5 h-3.5 text-purple-600" />}
                      </div>
                      <p className="text-[11px] mt-1 text-slate-600">
                        {item.desc}
                      </p>
                    </button>
                  ))}
                </div>
              </div>

              {/* Input for PIN */}
              {selectedType === 'pin' && (
                <div className="p-4 rounded-2xl border space-y-3 bg-purple-50/50 border-purple-200">
                  <label className="text-xs font-bold block text-slate-800">Configure PIN Code (4–8 digits)</label>
                  <div className="flex items-center gap-3">
                    <input
                      type="password"
                      value={pinInput}
                      onChange={(e) => setPinInput(e.target.value)}
                      placeholder="e.g. 1234"
                      className="px-4 py-2.5 rounded-xl font-mono text-sm tracking-widest border w-48 text-center focus:outline-none focus:ring-2 focus:ring-purple-500 bg-white border-slate-300 text-slate-900"
                    />
                    <div className="flex gap-1.5">
                      {['1234', '0000', '2580', '8888'].map(preset => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setPinInput(preset)}
                          className="px-2.5 py-1 text-xs font-mono rounded-lg border border-purple-300 text-purple-700 bg-white hover:bg-purple-50 cursor-pointer"
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-600">
                    Will be written to Android Keyguard via <code>locksettings set-pin</code>.
                  </p>
                </div>
              )}

              {/* Input for Password */}
              {selectedType === 'password' && (
                <div className="p-4 rounded-2xl border space-y-3 bg-purple-50/50 border-purple-200">
                  <label className="text-xs font-bold block text-slate-800">Configure Alphanumeric Password</label>
                  <div className="relative max-w-sm">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={passwordInput}
                      onChange={(e) => setPasswordInput(e.target.value)}
                      placeholder="Enter device password..."
                      className="px-4 py-2.5 pr-10 rounded-xl font-mono text-xs border w-full focus:outline-none focus:ring-2 focus:ring-purple-500 bg-white border-slate-300 text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-800 cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-600">
                    Will be dispatched via <code>locksettings set-password</code>.
                  </p>
                </div>
              )}

              {/* Action Buttons */}
              <div className="flex items-center justify-between pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={handleClearAllSecurity}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear All Security Credentials</span>
                </button>

                <button
                  type="button"
                  onClick={handleApplyLockscreen}
                  className="px-6 py-2.5 rounded-xl font-bold text-xs bg-purple-600 hover:bg-purple-500 text-white shadow-lg shadow-purple-600/20 flex items-center gap-2 cursor-pointer active:scale-95 transition-all"
                >
                  <Check className="w-4 h-4" />
                  <span>Apply Lockscreen Policy</span>
                </button>
              </div>
            </div>
          )}

          {/* TAB 2: BIOMETRICS (FINGERPRINT) */}
          {activeTab === 'biometrics' && (
            <div className="space-y-5">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold text-slate-900">Biometric Fingerprint Hardware</h4>
                  <p className="text-[11px] text-slate-600">
                    Optical Under-Display Sensor (Class 3 Strong Biometrics)
                  </p>
                </div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={securityState.isBiometricsEnabled}
                    onChange={(e) => onUpdateSecurityState({
                      ...securityState,
                      isBiometricsEnabled: e.target.checked
                    })}
                    className="w-4 h-4 rounded text-purple-600 focus:ring-purple-500"
                  />
                  <span className="text-xs font-semibold text-slate-800">Enable Sensor</span>
                </label>
              </div>

              {/* Enroll Form */}
              <div className="p-4 rounded-2xl border space-y-3 bg-slate-50 border-slate-200">
                <label className="text-xs font-bold block text-slate-800">Enroll New Fingerprint Template</label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={fingerprintName}
                    onChange={(e) => setFingerprintName(e.target.value)}
                    placeholder="e.g. Right Thumb (Technician Master)"
                    className="px-3 py-2 rounded-xl text-xs border flex-1 focus:outline-none focus:ring-1 focus:ring-purple-500 bg-white border-slate-300 text-slate-900"
                  />
                  <button
                    type="button"
                    onClick={handleAddFingerprint}
                    className="px-4 py-2 rounded-xl text-xs font-bold bg-purple-600 hover:bg-purple-500 text-white flex items-center gap-1.5 cursor-pointer shadow-md"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Enroll Finger</span>
                  </button>
                </div>
              </div>

              {/* Enrolled Templates List */}
              <div className="space-y-2">
                <span className="text-xs font-bold text-slate-600">
                  Enrolled Templates ({securityState.fingerprints.length})
                </span>
                {securityState.fingerprints.length === 0 ? (
                  <div className="p-6 text-center border rounded-2xl border-dashed border-slate-300 text-slate-500 text-xs">
                    No fingerprints currently enrolled. Enroll a finger template above to enable one-touch biometric unlocking.
                  </div>
                ) : (
                  securityState.fingerprints.map((fp) => (
                    <div 
                      key={fp.id}
                      className="p-3.5 rounded-xl border flex items-center justify-between bg-white border-slate-200"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center">
                          <Fingerprint className="w-4 h-4" />
                        </div>
                        <div>
                          <div className="text-xs font-bold text-slate-900">{fp.name}</div>
                          <div className="text-[10px] text-slate-500 font-mono">Enrolled at {fp.enrolledAt}</div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveFingerprint(fp.id)}
                        className="p-1.5 text-slate-400 hover:text-rose-600 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* TAB 3: PASSKEYS (FIDO2) */}
          {activeTab === 'passkeys' && (
            <div className="space-y-5">
              <div>
                <h4 className="text-xs font-bold text-slate-900">Android Credential Manager &amp; FIDO2 Passkeys</h4>
                <p className="text-[11px] text-slate-600">
                  Cryptographic public-key passkeys for staging portals and enterprise identity
                </p>
              </div>

              {/* Register Passkey Form */}
              <div className="p-4 rounded-2xl border space-y-3 bg-slate-50 border-slate-200">
                <label className="text-xs font-bold block text-slate-800">Register Staging Passkey</label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={passkeyUsername}
                    onChange={(e) => setPasskeyUsername(e.target.value)}
                    placeholder="user@enterprise.org"
                    className="px-3 py-2 rounded-xl text-xs border flex-1 font-mono focus:outline-none focus:ring-1 focus:ring-purple-500 bg-white border-slate-300 text-slate-900"
                  />
                  <button
                    type="button"
                    onClick={handleAddPasskey}
                    className="px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white flex items-center gap-1.5 cursor-pointer shadow-md"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Create Passkey</span>
                  </button>
                </div>
              </div>

              {/* Registered Passkeys */}
              <div className="space-y-2">
                <span className="text-xs font-bold text-slate-600">
                  Registered Passkeys ({securityState.passkeys.length})
                </span>
                {securityState.passkeys.length === 0 ? (
                  <div className="p-6 text-center border rounded-2xl border-dashed border-slate-300 text-slate-500 text-xs">
                    No passkeys provisioned. Passkeys allow passwordless authentication into company staging and MDM consoles.
                  </div>
                ) : (
                  securityState.passkeys.map((pk) => (
                    <div 
                      key={pk.id}
                      className="p-3.5 rounded-xl border flex items-center justify-between bg-white border-slate-200"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200 flex items-center justify-center">
                          <Key className="w-4 h-4" />
                        </div>
                        <div>
                          <div className="text-xs font-bold font-mono text-slate-900">{pk.userName}</div>
                          <div className="text-[10px] text-slate-500 font-mono">
                            RP: {pk.rpId} · Transports: internal, usb
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemovePasskey(pk.id)}
                        className="p-1.5 text-slate-400 hover:text-rose-600 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* TAB 4: ADB SHELL COMMANDS REFERENCE */}
          {activeTab === 'adb' && (
            <div className="space-y-4">
              <p className="text-xs text-slate-600">
                Technicians can copy or run these standard Android shell commands directly in the built-in ADB Terminal to manipulate lockscreen settings and biometrics:
              </p>

              <div className="space-y-2.5 font-mono text-xs">
                {[
                  {
                    title: 'Set Lockscreen PIN (1234)',
                    cmd: 'locksettings set-pin 1234',
                    desc: 'Sets numeric PIN password on Android Keyguard'
                  },
                  {
                    title: 'Set Lockscreen Password',
                    cmd: 'locksettings set-password Staging2026!',
                    desc: 'Configures alphanumeric device lock password'
                  },
                  {
                    title: 'Clear Lockscreen Credentials (Insecure / Swipe)',
                    cmd: 'locksettings clear --old 1234',
                    desc: 'Removes PIN/password so device boots directly to launcher'
                  },
                  {
                    title: 'Verify Lockscreen Credential',
                    cmd: 'locksettings verify --old 1234',
                    desc: 'Checks if provided PIN/password matches hardware keystore'
                  },
                  {
                    title: 'Dismiss Keyguard (Unlock Screen)',
                    cmd: 'wm dismiss-keyguard',
                    desc: 'Wakes screen and unlocks keyguard programmatically'
                  },
                  {
                    title: 'Inspect Biometric Hardware & Templates',
                    cmd: 'dumpsys fingerprint',
                    desc: 'Dumps active biometric sensors, HAL status, and template enrollments'
                  }
                ].map((item, idx) => (
                  <div 
                    key={idx}
                    className="p-3 rounded-xl border flex items-center justify-between bg-slate-50 border-slate-200"
                  >
                    <div className="space-y-1">
                      <div className="text-[11px] font-sans font-bold text-slate-800">{item.title}</div>
                      <code className="text-purple-700 font-bold block">{item.cmd}</code>
                      <div className="text-[10px] font-sans text-slate-500">{item.desc}</div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 ml-3">
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(item.cmd);
                          showToast(`Copied: ${item.cmd}`);
                        }}
                        className="p-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-600 hover:text-slate-900 cursor-pointer"
                        title="Copy command"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      {onDispatchAdbCommand && (
                        <button
                          type="button"
                          onClick={() => {
                            onDispatchAdbCommand(item.cmd);
                            showToast(`Dispatched to Terminal: ${item.cmd}`);
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <Zap className="w-3 h-3" />
                          <span>Run</span>
                        </button>
                      )}
                    </div>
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
