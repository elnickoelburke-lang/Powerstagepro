/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

const ZTE_API_BASE = 'https://androiddeviceprovisioning.googleapis.com/v1';

export interface ZeroTouchCompany {
  name: string; // e.g. "customers/123456"
  companyId?: string;
  companyName?: string;
  ownerEmails?: string[];
  adminEmails?: string[];
  termsStatus?: string;
}

export interface ZeroTouchConfiguration {
  name: string; // e.g. "customers/123456/configurations/789"
  configurationId?: string;
  configurationName?: string;
  dpcResourcePath?: string;
  companyName?: string;
  contactEmail?: string;
  contactPhone?: string;
  customMessage?: string;
  dpcExtras?: string;
  isDefault?: boolean;
}

export interface ZeroTouchDeviceIdentifier {
  imei?: string;
  imei2?: string;
  meid?: string;
  serialNumber?: string;
  manufacturer?: string;
  model?: string;
  deviceType?: string;
  chromeOsAttestedDeviceId?: string;
}

export interface ZeroTouchDevice {
  name: string; // e.g. "customers/123456/devices/112233"
  deviceId?: string;
  configuration?: string;
  deviceIdentifier?: ZeroTouchDeviceIdentifier;
  deviceMetadata?: {
    entries?: Record<string, string>;
  };
  claims?: Array<{
    ownerCompanyId?: string;
    resellerId?: string;
    sectionType?: string;
    vacationModeExpireTime?: string;
    vacationModeStartTime?: string;
  }>;
}

export class ZeroTouchApiError extends Error {
  public readonly status: number;
  public readonly apiStatus?: string;

  constructor(message: string, status: number, apiStatus?: string) {
    super(message);
    this.name = 'ZeroTouchApiError';
    this.status = status;
    this.apiStatus = apiStatus;
  }
}

export interface ParsedGoogleApiError {
  status?: number;
  title: string;
  summary: string;
  activationUrl?: string;
  projectId?: string;
  isApiDisabled: boolean;
  steps: string[];
  rawMessage: string;
}

export function parseGoogleCloudApiError(
  rawMessage: string,
  status?: number,
  userEmail?: string | null
): ParsedGoogleApiError {
  const cleanMsg = String(rawMessage || '').trim();
  const urlMatch = cleanMsg.match(
    /https:\/\/console\.(?:developers|cloud)\.google\.com\/[^\s"'<>)]+/i
  );
  const activationUrl = urlMatch ? urlMatch[0].replace(/[.,;]+$/, '') : undefined;

  const projectMatch =
    activationUrl?.match(/[?&]project=([^&\s]+)/i) ||
    cleanMsg.match(/project\s+([a-z0-9-]{4,64})/i);
  const projectId = projectMatch?.[1];

  const isApiDisabled =
    /has not been used in project|is disabled|SERVICE_DISABLED|accessNotConfigured/i.test(
      cleanMsg
    );

  const actor = userEmail?.trim() || 'your signed-in Google account';

  if (status === 401) {
    return {
      status,
      title: 'Google OAuth Session Expired (HTTP 401)',
      summary:
        'Your Google OAuth session token expired or was revoked. Re-authorize with Google below to continue.',
      isApiDisabled: false,
      steps: ['Click "Sign in with Google" to issue a fresh OAuth access token.'],
      rawMessage: cleanMsg,
    };
  }

  if (isApiDisabled || (status === 403 && activationUrl)) {
    return {
      status: status ?? 403,
      title: 'Android Device Provisioning API Disabled (HTTP 403)',
      summary: `Google Cloud project ${
        projectId || 'for this OAuth client'
      } has not enabled the Android Device Provisioning Partner API yet.`,
      activationUrl,
      projectId,
      isApiDisabled: true,
      steps: [
        'Open Google Cloud Console below and click Enable on Android Device Provisioning Partner API.',
        'Wait 2–3 minutes for Google Cloud propagation, then tap Refresh API.',
        `Ensure ${actor} holds an Owner or Admin role in partner.android.com/zerotouch.`,
      ],
      rawMessage: cleanMsg,
    };
  }

  if (status === 403) {
    return {
      status: 403,
      title: 'Zero-Touch Permission Denied (HTTP 403)',
      summary:
        cleanMsg ||
        'Google Zero-Touch API rejected the request for this account.',
      isApiDisabled: false,
      projectId,
      steps: [
        `Verify ${actor} is an Owner or Admin in the Google Zero-Touch Customer Portal.`,
        'For Reseller Partner endpoints, verify your account is registered under the target Partner ID.',
      ],
      rawMessage: cleanMsg,
    };
  }

  return {
    status,
    title: `Zero-Touch API Error${status ? ` (HTTP ${status})` : ''}`,
    summary: cleanMsg || 'Unexpected Zero-Touch API request error.',
    activationUrl,
    projectId,
    isApiDisabled: false,
    steps: [],
    rawMessage: cleanMsg,
  };
}

async function zteFetch<T>(
  path: string,
  accessToken: string,
  init: RequestInit = {}
): Promise<T> {
  const res = await fetch(`${ZTE_API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });

  const text = await res.text();
  let json: any = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = {};
  }

  if (!res.ok) {
    const apiErr = json?.error;
    const msg =
      apiErr?.message ||
      `Google Zero-Touch API request failed with HTTP ${res.status}.`;
    throw new ZeroTouchApiError(msg, res.status, apiErr?.status);
  }

  return json as T;
}

export async function listZeroTouchCustomers(
  accessToken: string
): Promise<ZeroTouchCompany[]> {
  const data = await zteFetch<{ customers?: ZeroTouchCompany[] }>(
    '/customers?pageSize=50',
    accessToken
  );
  return Array.isArray(data.customers) ? data.customers : [];
}

export async function listZeroTouchConfigurations(
  accessToken: string,
  customerParent: string
): Promise<ZeroTouchConfiguration[]> {
  const data = await zteFetch<{ configurations?: ZeroTouchConfiguration[] }>(
    `/${customerParent}/configurations`,
    accessToken
  );
  return Array.isArray(data.configurations) ? data.configurations : [];
}

export async function createZeroTouchConfiguration(
  accessToken: string,
  customerParent: string,
  configuration: {
    configurationName: string;
    dpcResourcePath: string;
    companyName: string;
    contactEmail: string;
    contactPhone: string;
    customMessage?: string;
    dpcExtras?: string;
    isDefault?: boolean;
  }
): Promise<ZeroTouchConfiguration> {
  return zteFetch<ZeroTouchConfiguration>(
    `/${customerParent}/configurations`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify(configuration),
    }
  );
}

export async function listZeroTouchDevices(
  accessToken: string,
  customerParent: string,
  pageToken?: string
): Promise<{ devices: ZeroTouchDevice[]; nextPageToken?: string }> {
  const qs = new URLSearchParams({ pageSize: '50' });
  if (pageToken) qs.set('pageToken', pageToken);
  const data = await zteFetch<{
    devices?: ZeroTouchDevice[];
    nextPageToken?: string;
  }>(`/${customerParent}/devices?${qs.toString()}`, accessToken);
  return {
    devices: Array.isArray(data.devices) ? data.devices : [],
    nextPageToken: data.nextPageToken,
  };
}

export async function applyZeroTouchConfiguration(
  accessToken: string,
  customerParent: string,
  deviceReference: { deviceId?: string; deviceIdentifier?: ZeroTouchDeviceIdentifier },
  configurationName: string
): Promise<void> {
  await zteFetch<Record<string, never>>(
    `/${customerParent}/devices:applyConfiguration`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        device: deviceReference,
        configuration: configurationName,
      }),
    }
  );
}

export async function removeZeroTouchConfiguration(
  accessToken: string,
  customerParent: string,
  deviceReference: { deviceId?: string; deviceIdentifier?: ZeroTouchDeviceIdentifier }
): Promise<void> {
  await zteFetch<Record<string, never>>(
    `/${customerParent}/devices:removeConfiguration`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        device: deviceReference,
      }),
    }
  );
}

export async function unclaimZeroTouchDevice(
  accessToken: string,
  customerParent: string,
  deviceReference: { deviceId?: string; deviceIdentifier?: ZeroTouchDeviceIdentifier }
): Promise<void> {
  await zteFetch<Record<string, never>>(
    `/${customerParent}/devices:unclaim`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        device: deviceReference,
      }),
    }
  );
}
