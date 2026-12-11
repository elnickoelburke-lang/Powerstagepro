/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Attaches the active Firebase user's ID token as a Bearer header for
 * protected backend API routes without ever storing credentials in localStorage.
 */

import { auth } from '../lib/firebase';

export async function getClientAuthHeaders(
  extraHeaders: Record<string, string> = {}
): Promise<Record<string, string>> {
  const headers: Record<string, string> = { ...extraHeaders };
  try {
    const user = auth.currentUser;
    if (user) {
      const idToken = await user.getIdToken();
      if (idToken) {
        headers.Authorization = `Bearer ${idToken}`;
      }
    }
  } catch {
    // Gracefully omit Bearer header if Firebase token retrieval fails
  }
  return headers;
}

export function getActiveSignedInEmail(): string | null {
  try {
    return auth.currentUser?.email || null;
  } catch {
    return null;
  }
}
