export type BulkDeviceStatus = 
  | 'empty'
  | 'connected'
  | 'booting'
  | 'wizard_detected'
  | 'provisioning'
  | 'unlocked'
  | 'error'
  | 'rebooting';

export interface BulkDeviceSlot {
  portNumber: number; // e.g. 1 to 24
  id: string;
  serialNumber: string;
  imei?: string;
  modelName: string;
  manufacturer: string;
  oemProfileId: string;
  setupPackage: string;
  osVersion: string;
  apiLevel: number;
  batteryLevel: number; // 0-100%
  vbusVoltage: number; // e.g. 5.1V
  vbusAmperage: number; // e.g. 1.4A
  status: BulkDeviceStatus;
  progressPercent: number; // 0-100
  currentStepMessage: string;
  latencyMs?: number;
  provisionedAt?: string;
  isPhysicalHardware?: boolean;
  selectedForBatch: boolean;
  errorMessage?: string;
}

export type BulkHubCapacity = 4 | 8 | 16 | 24;
export type BulkExecutionMode = 'parallel' | 'staggered';

export interface BulkBatchSummary {
  batchId: string;
  timestamp: string;
  totalDevices: number;
  succeeded: number;
  failed: number;
  averageLatencyMs: number;
  totalTimeSavedMinutes: number;
}
