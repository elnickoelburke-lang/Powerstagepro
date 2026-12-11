import { BulkDeviceSlot } from '../types/bulk';

export function generateAuditReportCsv(slots: BulkDeviceSlot[]): string {
  const headers = [
    'Port',
    'Serial Number',
    'IMEI',
    'Device Model',
    'Manufacturer',
    'OS Version',
    'API Level',
    'Target Setup Package',
    'Status',
    'Latency (ms)',
    'Provisioned Timestamp',
  ];

  const rows = slots
    .filter(s => s.status !== 'empty')
    .map(s => [
      s.portNumber,
      `"${s.serialNumber}"`,
      `"${s.imei || 'N/A'}"`,
      `"${s.modelName}"`,
      `"${s.manufacturer}"`,
      `"${s.osVersion}"`,
      s.apiLevel,
      `"${s.setupPackage}"`,
      s.status.toUpperCase(),
      s.latencyMs ? s.latencyMs.toFixed(1) : 'N/A',
      `"${s.provisionedAt || 'Pending'}"`,
    ]);

  return [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
}
