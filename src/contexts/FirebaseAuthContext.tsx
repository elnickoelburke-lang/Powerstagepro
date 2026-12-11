/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import {
  User,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  serverTimestamp,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleAuthProvider,
  googleZteAuthProvider,
  googleSdkAuthProvider,
  SDK_GOOGLE_SCOPES,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  DEFAULT_ORG_GOVERNANCE,
  OrgGovernanceRecord,
  TeamMemberRecord,
  TeamMemberRole,
  subscribeMyTeamMembership,
  subscribeOrgGovernance,
  subscribeTeamMembers,
} from '../services/firestoreSyncService';

interface FirebaseAuthContextValue {
  user: User | null;
  isAuthReady: boolean;
  isSigningIn: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<User | null>;
  signOutUser: () => Promise<void>;
  effectiveRole: TeamMemberRole;
  isBootstrapAdmin: boolean;
  isAdmin: boolean;
  isRevoked: boolean;
  isDomainBlocked: boolean;
  canWriteFleet: boolean;
  canAuthorBlueprints: boolean;
  myMembership: TeamMemberRecord | null;
  orgGovernance: OrgGovernanceRecord;
  teamMembers: TeamMemberRecord[];
  activeTeamEmails: string[];
  zteAccessToken: string | null;
  needsZteAuth: boolean;
  connectGoogleZeroTouch: () => Promise<string | null>;
  clearZteAccessToken: () => void;
  googleSdkAccessToken: string | null;
  googleSdkScopes: readonly string[];
  connectGoogleSdkScopes: () => Promise<string | null>;
  clearGoogleSdkAccessToken: () => void;
}

const FirebaseAuthContext = createContext<FirebaseAuthContextValue>({
  user: null,
  isAuthReady: false,
  isSigningIn: false,
  authError: null,
  signInWithGoogle: async () => null,
  signOutUser: async () => {},
  effectiveRole: 'fleet_engineer',
  isBootstrapAdmin: false,
  isAdmin: false,
  isRevoked: false,
  isDomainBlocked: false,
  canWriteFleet: false,
  canAuthorBlueprints: false,
  myMembership: null,
  orgGovernance: DEFAULT_ORG_GOVERNANCE,
  teamMembers: [],
  activeTeamEmails: [],
  zteAccessToken: null,
  needsZteAuth: true,
  connectGoogleZeroTouch: async () => null,
  clearZteAccessToken: () => {},
  googleSdkAccessToken: null,
  googleSdkScopes: [],
  connectGoogleSdkScopes: async () => null,
  clearGoogleSdkAccessToken: () => {},
});

// Strict in-memory cache for Google OAuth access tokens (never localStorage/sessionStorage)
let cachedZteAccessToken: string | null = null;
let cachedSdkAccessToken: string | null = null;
let cachedSdkScopes: string[] = [];

async function syncUserProfileToFirestore(firebaseUser: User): Promise<void> {
  if (!firebaseUser.emailVerified) return;
  const userPath = `users/${firebaseUser.uid}`;
  const userRef = doc(db, 'users', firebaseUser.uid);

  const safeEmail = (firebaseUser.email || 'operator@powerstage.local').slice(0, 160);
  const safeDisplayName = (
    firebaseUser.displayName ||
    safeEmail.split('@')[0] ||
    'Operator'
  ).slice(0, 100);
  const safePhotoUrl = (firebaseUser.photoURL || '').slice(0, 512);

  let existingSnap;
  try {
    existingSnap = await getDoc(userRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userPath);
  }

  if (!existingSnap.exists()) {
    try {
      await setDoc(userRef, {
        uid: firebaseUser.uid,
        email: safeEmail,
        displayName: safeDisplayName,
        photoURL: safePhotoUrl,
        role: 'engineer',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, userPath);
    }
  } else {
    try {
      await updateDoc(userRef, {
        email: safeEmail,
        displayName: safeDisplayName,
        photoURL: safePhotoUrl,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, userPath);
    }
  }
}

export const FirebaseAuthProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [user, setUser] = useState<User | null>(null);
  const [isAuthReady, setIsAuthReady] = useState<boolean>(false);
  const [isSigningIn, setIsSigningIn] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [myMembership, setMyMembership] = useState<TeamMemberRecord | null>(null);
  const [orgGovernance, setOrgGovernance] = useState<OrgGovernanceRecord>(DEFAULT_ORG_GOVERNANCE);
  const [teamMembers, setTeamMembers] = useState<TeamMemberRecord[]>([]);
  const [zteAccessToken, setZteAccessToken] = useState<string | null>(() => cachedZteAccessToken);
  const [googleSdkAccessToken, setGoogleSdkAccessToken] = useState<string | null>(() => cachedSdkAccessToken);
  const [googleSdkScopes, setGoogleSdkScopes] = useState<string[]>(() => cachedSdkScopes);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setIsAuthReady(true);
      if (nextUser) {
        if (!cachedZteAccessToken) {
          setZteAccessToken(null);
        }
        if (!cachedSdkAccessToken) {
          setGoogleSdkAccessToken(null);
        }
        try {
          await syncUserProfileToFirestore(nextUser);
        } catch (err) {
          console.error('User profile sync error:', err);
        }
      } else {
        cachedZteAccessToken = null;
        cachedSdkAccessToken = null;
        cachedSdkScopes = [];
        setZteAccessToken(null);
        setGoogleSdkAccessToken(null);
        setGoogleSdkScopes([]);
      }
    });
    return () => unsubscribe();
  }, []);

  const userEmailLower = (user?.email || '').trim().toLowerCase();
  const isBootstrapAdmin = Boolean(
    user?.emailVerified && userEmailLower === BOOTSTRAP_ADMIN_EMAIL
  );

  useEffect(() => {
    if (!user?.email || !user.emailVerified) {
      setMyMembership(null);
      setOrgGovernance(DEFAULT_ORG_GOVERNANCE);
      setTeamMembers([]);
      return;
    }

    const unsubMe = subscribeMyTeamMembership(user.email, (member) => {
      setMyMembership(member);
    });
    const unsubGov = subscribeOrgGovernance((cfg) => {
      setOrgGovernance(cfg);
    });

    return () => {
      unsubMe();
      unsubGov();
    };
  }, [user?.email, user?.emailVerified]);

  const isRevoked = Boolean(
    !isBootstrapAdmin && myMembership && myMembership.status === 'revoked'
  );
  const isAdmin = Boolean(
    isBootstrapAdmin ||
      (myMembership && myMembership.status === 'active' && myMembership.role === 'admin')
  );

  useEffect(() => {
    if (!user?.email || !user.emailVerified || !isAdmin) {
      setTeamMembers([]);
      return;
    }
    const unsubRoster = subscribeTeamMembers(user.email, isBootstrapAdmin, (members) => {
      setTeamMembers(members);
    });
    return () => unsubRoster();
  }, [user?.email, user?.emailVerified, isAdmin, isBootstrapAdmin]);

  const isDomainBlocked = useMemo(() => {
    if (!user?.email || !user.emailVerified) return false;
    if (isBootstrapAdmin) return false;
    if (myMembership && myMembership.status === 'active') return false;
    if (!orgGovernance.allowedDomains || orgGovernance.allowedDomains.length === 0) return false;
    const parts = userEmailLower.split('@');
    if (parts.length !== 2) return true;
    return !orgGovernance.allowedDomains.includes(parts[1]);
  }, [user?.email, user?.emailVerified, isBootstrapAdmin, myMembership, orgGovernance.allowedDomains, userEmailLower]);

  const effectiveRole: TeamMemberRole = useMemo(() => {
    if (isBootstrapAdmin) return 'admin';
    if (myMembership && myMembership.status === 'active') return myMembership.role;
    if (isRevoked) return 'auditor';
    return 'fleet_engineer';
  }, [isBootstrapAdmin, myMembership, isRevoked]);

  const canWriteFleet = Boolean(
    user?.emailVerified &&
      !isRevoked &&
      !isDomainBlocked &&
      effectiveRole !== 'auditor'
  );

  const canAuthorBlueprints = Boolean(
    canWriteFleet && effectiveRole !== 'bench_tech'
  );

  const activeTeamEmails = useMemo(() => {
    const emails = new Set<string>();
    emails.add(BOOTSTRAP_ADMIN_EMAIL);
    if (userEmailLower) emails.add(userEmailLower);
    for (const m of teamMembers) {
      if (m.status === 'active' && m.email) {
        emails.add(m.email.toLowerCase());
      }
    }
    return Array.from(emails).slice(0, 25);
  }, [teamMembers, userEmailLower]);

  const signInWithGoogle = async (): Promise<User | null> => {
    setIsSigningIn(true);
    setAuthError(null);
    try {
      const result = await signInWithPopup(auth, googleAuthProvider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (credential?.accessToken) {
        cachedZteAccessToken = credential.accessToken;
        setZteAccessToken(credential.accessToken);
      }
      if (result.user) {
        await syncUserProfileToFirestore(result.user);
      }
      return result.user;
    } catch (err: any) {
      const message =
        err?.code === 'auth/popup-closed-by-user'
          ? 'Sign-in popup dismissed.'
          : err?.message || 'Google Sign-In failed.';
      setAuthError(message);
      return null;
    } finally {
      setIsSigningIn(false);
    }
  };

  const connectGoogleZeroTouch = async (): Promise<string | null> => {
    setIsSigningIn(true);
    setAuthError(null);
    try {
      const result = await signInWithPopup(auth, googleZteAuthProvider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (!credential?.accessToken) {
        throw new Error('Google Sign-In completed without an OAuth access token for Zero-Touch Enrollment.');
      }
      cachedZteAccessToken = credential.accessToken;
      setZteAccessToken(credential.accessToken);
      if (result.user) {
        await syncUserProfileToFirestore(result.user);
      }
      return credential.accessToken;
    } catch (err: any) {
      const message =
        err?.code === 'auth/popup-closed-by-user'
          ? 'Google authorization window was dismissed.'
          : err?.message || 'Google Zero-Touch authorization failed.';
      setAuthError(message);
      return null;
    } finally {
      setIsSigningIn(false);
    }
  };

  const clearZteAccessToken = () => {
    cachedZteAccessToken = null;
    setZteAccessToken(null);
  };

  const connectGoogleSdkScopes = async (): Promise<string | null> => {
    setIsSigningIn(true);
    setAuthError(null);
    try {
      const result = await signInWithPopup(auth, googleSdkAuthProvider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (!credential?.accessToken) {
        throw new Error('Google OAuth completed without returning an SDK access token.');
      }
      cachedZteAccessToken = credential.accessToken;
      cachedSdkAccessToken = credential.accessToken;
      cachedSdkScopes = [...SDK_GOOGLE_SCOPES];
      setZteAccessToken(credential.accessToken);
      setGoogleSdkAccessToken(credential.accessToken);
      setGoogleSdkScopes(cachedSdkScopes);
      if (result.user) {
        await syncUserProfileToFirestore(result.user);
      }
      return credential.accessToken;
    } catch (err: any) {
      const message =
        err?.code === 'auth/popup-closed-by-user'
          ? 'Google SDK authorization window was dismissed.'
          : err?.message || 'Google Cloud & Android SDK authorization failed.';
      setAuthError(message);
      return null;
    } finally {
      setIsSigningIn(false);
    }
  };

  const clearGoogleSdkAccessToken = () => {
    cachedSdkAccessToken = null;
    cachedSdkScopes = [];
    setGoogleSdkAccessToken(null);
    setGoogleSdkScopes([]);
  };

  const signOutUser = async (): Promise<void> => {
    setAuthError(null);
    cachedZteAccessToken = null;
    cachedSdkAccessToken = null;
    cachedSdkScopes = [];
    setZteAccessToken(null);
    setGoogleSdkAccessToken(null);
    setGoogleSdkScopes([]);
    await signOut(auth);
  };

  return (
    <FirebaseAuthContext.Provider
      value={{
        user,
        isAuthReady,
        isSigningIn,
        authError,
        signInWithGoogle,
        signOutUser,
        effectiveRole,
        isBootstrapAdmin,
        isAdmin,
        isRevoked,
        isDomainBlocked,
        canWriteFleet,
        canAuthorBlueprints,
        myMembership,
        orgGovernance,
        teamMembers,
        activeTeamEmails,
        zteAccessToken,
        needsZteAuth: !zteAccessToken,
        connectGoogleZeroTouch,
        clearZteAccessToken,
        googleSdkAccessToken,
        googleSdkScopes,
        connectGoogleSdkScopes,
        clearGoogleSdkAccessToken,
      }}
    >
      {children}
    </FirebaseAuthContext.Provider>
  );
};

export function useFirebaseAuth(): FirebaseAuthContextValue {
  return useContext(FirebaseAuthContext);
}
