/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { getFirestore, doc, getDocFromServer } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { recordConnectionEvent } from '../utils/connectionHistory';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

export const SCOPES = [
  'https://www.googleapis.com/auth/androidworkzerotouchemm',
] as const;

export const SDK_GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/androidworkzerotouchemm',
  'https://www.googleapis.com/auth/androidmanagement',
  'https://www.googleapis.com/auth/cloud-platform',
  'https://www.googleapis.com/auth/devstorage.read_write',
  'https://www.googleapis.com/auth/cloudkms',
  'https://www.googleapis.com/auth/logging.admin',
] as const;

// CRITICAL: Pass firestoreDatabaseId for named Enterprise Firestore database
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });
for (const scope of SCOPES) {
  googleAuthProvider.addScope(scope);
}

export const googleZteAuthProvider = new GoogleAuthProvider();
googleZteAuthProvider.setCustomParameters({ prompt: 'consent select_account' });
for (const scope of SCOPES) {
  googleZteAuthProvider.addScope(scope);
}

export const googleSdkAuthProvider = new GoogleAuthProvider();
googleSdkAuthProvider.setCustomParameters({ prompt: 'consent select_account' });
for (const scope of SDK_GOOGLE_SCOPES) {
  googleSdkAuthProvider.addScope(scope);
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const errInfo: FirestoreErrorInfo = {
    error: rawMessage,
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  recordConnectionEvent({
    plane: 'firebase',
    action: `Firestore ${operationType.toUpperCase()}`,
    outcome: 'error',
    target: path || 'firestore',
    errorName: error instanceof Error ? error.name : 'FirestoreError',
    message: rawMessage,
  });
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      recordConnectionEvent({
        plane: 'firebase',
        action: 'Firestore Startup Check',
        outcome: 'error',
        target: firebaseConfig.projectId,
        errorName: 'FirestoreOffline',
        message: 'Firestore client is offline. Verify Firebase config & network connectivity.',
      });
    }
  }
}

if (typeof window !== 'undefined') {
  void testFirestoreConnection();
}
