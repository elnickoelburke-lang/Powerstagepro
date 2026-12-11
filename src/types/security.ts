export type LockscreenType = 'none' | 'swipe' | 'pin' | 'password' | 'pattern';

export interface BiometricFingerprint {
  id: string;
  name: string; // e.g. "Finger 1 (Right Index)"
  enrolledAt: string;
  fingerIndex: number;
}

export interface PasskeyCredential {
  id: string;
  rpId: string; // e.g. "powerstage.internal"
  userName: string; // e.g. "technician@staging.enterprise"
  userDisplayName: string;
  createdAt: string;
  transports: ('internal' | 'usb' | 'nfc' | 'ble')[];
}

export interface DeviceSecurityState {
  lockscreenType: LockscreenType;
  pinCode?: string; // 4 to 8 digits
  password?: string; // alphanumeric
  pattern?: number[]; // grid nodes 0..8
  isBiometricsEnabled: boolean;
  biometricEnrolled: boolean;
  fingerprints: BiometricFingerprint[];
  passkeys: PasskeyCredential[];
  requireAuthOnBoot: boolean;
  autoLockTimeoutSeconds: number;
  lastUnlockedAt?: string;
}

export const DEFAULT_SECURITY_STATE: DeviceSecurityState = {
  lockscreenType: 'none',
  isBiometricsEnabled: true,
  biometricEnrolled: false,
  fingerprints: [],
  passkeys: [],
  requireAuthOnBoot: false,
  autoLockTimeoutSeconds: 30
};
