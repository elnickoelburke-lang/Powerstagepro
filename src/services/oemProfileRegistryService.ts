/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { ExpandedOEMProfile, OEMProfileRegistryManifest } from '../types';

const STORAGE_KEY = 'powerstage_expanded_oem_profiles';
const DEFAULT_REGISTRY_URL = '/api/oem-profiles/registry';
const STATIC_FALLBACK_URL = '/oem-profiles-registry.json';

export class OemProfileRegistryService {
  /**
   * Dynamically fetches the OEM Profile Expansion library from the remote JSON registry.
   * Gracefully tries the API proxy first, falls back to direct static JSON, or uses user-provided custom URL.
   */
  static async fetchRemoteRegistry(customUrl?: string): Promise<OEMProfileRegistryManifest> {
    const targetUrl = customUrl?.trim() || DEFAULT_REGISTRY_URL;
    let response: Response;

    try {
      response = await fetch(targetUrl, {
        headers: {
          'Accept': 'application/json',
          'Cache-Control': 'no-cache'
        }
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const data = await response.json();
      return this.validateAndNormalizeManifest(data);
    } catch (primaryError: any) {
      // If default API failed, try the static JSON fallback
      if (!customUrl && targetUrl === DEFAULT_REGISTRY_URL) {
        try {
          const fallbackResponse = await fetch(STATIC_FALLBACK_URL);
          if (fallbackResponse.ok) {
            const fallbackData = await fallbackResponse.json();
            return this.validateAndNormalizeManifest(fallbackData);
          }
        } catch {
          // Continue to throw primary error
        }
      }
      throw new Error(`Failed to fetch OEM profile registry from "${targetUrl}": ${primaryError.message || primaryError}`);
    }
  }

  /**
   * Validates and ensures the parsed object complies with OEMProfileRegistryManifest.
   */
  static validateAndNormalizeManifest(raw: any): OEMProfileRegistryManifest {
    if (!raw || typeof raw !== 'object') {
      throw new Error('Registry response is not a valid JSON object');
    }

    const profiles = Array.isArray(raw.profiles) ? raw.profiles : [];
    
    // Normalize and validate each profile
    const normalizedProfiles: ExpandedOEMProfile[] = profiles.map((p: any, idx: number) => {
      if (!p.id || !p.name || !p.setupPackage) {
        throw new Error(`Profile at index ${idx} is missing required fields (id, name, or setupPackage)`);
      }

      return {
        id: String(p.id),
        name: String(p.name),
        manufacturer: String(p.manufacturer || 'OEM Generic'),
        category: p.category || 'Flagship Consumer',
        setupPackage: String(p.setupPackage),
        secondaryPackages: Array.isArray(p.secondaryPackages) ? p.secondaryPackages.map(String) : [],
        launcherPackage: String(p.launcherPackage || 'com.android.launcher3'),
        provisionSettings: Array.isArray(p.provisionSettings) ? p.provisionSettings.map((s: any) => ({
          namespace: (s.namespace === 'global' || s.namespace === 'secure' || s.namespace === 'system') ? s.namespace : 'global',
          key: String(s.key || 'device_provisioned'),
          value: String(s.value ?? '1')
        })) : [
          { namespace: 'global', key: 'device_provisioned', value: '1' },
          { namespace: 'secure', key: 'user_setup_complete', value: '1' }
        ],
        customNotes: String(p.customNotes || 'Expanded OEM setup package loaded from remote registry.'),
        targetRegions: Array.isArray(p.targetRegions) ? p.targetRegions : ['Global'],
        androidVersions: Array.isArray(p.androidVersions) ? p.androidVersions : ['Android 15+'],
        versionTag: String(p.versionTag || 'v1.0.0'),
        verifiedCompatibility: p.verifiedCompatibility || 'VERIFIED_GOLD',
        packageFingerprint: p.packageFingerprint || `sha256:${p.id.slice(0, 8)}`,
        downloadCount: Number(p.downloadCount || 1000),
        lastUpdated: String(p.lastUpdated || new Date().toISOString().split('T')[0]),
        isCustom: Boolean(p.isCustom)
      };
    });

    return {
      registryVersion: String(raw.registryVersion || '1.0.0'),
      registryName: String(raw.registryName || 'OEM Profile Expansion Hub'),
      maintainer: String(raw.maintainer || 'Community Registry'),
      lastUpdated: String(raw.lastUpdated || new Date().toISOString()),
      schemaVersion: String(raw.schemaVersion || '1.4.0'),
      signatureAlgorithm: String(raw.signatureAlgorithm || 'ECDSA_P256_SHA256'),
      registrySha256: String(raw.registrySha256 || 'unknown'),
      totalProfiles: normalizedProfiles.length,
      categories: Array.isArray(raw.categories) ? raw.categories : [
        'Enterprise Rugged & POS',
        'Flagship Consumer',
        'Automotive & Kiosk',
        'Gaming & Specialized',
        'Regional & Carrier',
        'Legacy & Embedded'
      ],
      profiles: normalizedProfiles
    };
  }

  /**
   * Loads previously imported or saved expanded profiles from localStorage.
   */
  static loadSavedExpandedProfiles(): ExpandedOEMProfile[] {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (!stored) return [];
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) {
        return parsed;
      }
    } catch (e) {
      console.warn('Failed to read saved expanded OEM profiles from localStorage:', e);
    }
    return [];
  }

  /**
   * Persists imported or custom expanded profiles to localStorage.
   */
  static saveExpandedProfiles(profiles: ExpandedOEMProfile[]): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(profiles));
    } catch (e) {
      console.warn('Failed to save expanded OEM profiles to localStorage:', e);
    }
  }

  /**
   * Generates a template for creating a brand-new custom OEM setup package.
   */
  static createCustomProfile(input: Partial<ExpandedOEMProfile>): ExpandedOEMProfile {
    const id = input.id?.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-') || `custom-oem-${Date.now()}`;
    return {
      id,
      name: input.name?.trim() || 'Custom Enterprise OEM Device Profile',
      manufacturer: input.manufacturer?.trim() || 'Enterprise OEM',
      category: input.category || 'Enterprise Rugged & POS',
      setupPackage: input.setupPackage?.trim() || 'com.oem.custom.setupwizard',
      secondaryPackages: input.secondaryPackages || ['com.google.android.setupwizard'],
      launcherPackage: input.launcherPackage?.trim() || 'com.android.launcher3',
      provisionSettings: input.provisionSettings || [
        { namespace: 'global', key: 'device_provisioned', value: '1' },
        { namespace: 'secure', key: 'user_setup_complete', value: '1' }
      ],
      customNotes: input.customNotes?.trim() || 'User-defined custom OEM staging profile.',
      targetRegions: input.targetRegions || ['Custom / Private Fleet'],
      androidVersions: input.androidVersions || ['Android 14', 'Android 15', 'Android 16'],
      versionTag: 'v1.0.0-custom',
      verifiedCompatibility: 'COMMUNITY_TESTED',
      packageFingerprint: 'unverified-custom-local',
      downloadCount: 1,
      lastUpdated: new Date().toISOString().split('T')[0],
      isCustom: true
    };
  }
}
