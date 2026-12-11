import React, { useEffect, useState } from 'react';
import { 
  X, 
  Smartphone, 
  Check, 
  CreditCard, 
  Sparkles, 
  ShieldCheck, 
  Lock,
  RefreshCw,
  Info,
  DollarSign,
  Building2,
  ArrowRight,
  ExternalLink,
  Receipt,
  Key,
  Copy,
  AlertTriangle,
  CheckCircle2
} from 'lucide-react';
import { IapPlan, IapPaymentMethod, IapTransactionReceipt, IapUserState } from '../types/iap';
import { 
  IAP_PLANS, 
  generateReceipt, 
  saveIapUserState,
  redeemSignedLicenseKey
} from '../utils/iapManager';
import {
  EMBEDDED_VENDOR_ROOT_PUBLIC_JWK,
  computePublicJwkThumbprint,
  fetchServerVendorTrustAnchor,
  generateIssuerEcdsaP256Keypair,
  getRevokedLicenseJtis,
  getWorkstationBenchId,
  issueServerSignedLicenseToken,
  loadCachedServerVendorPublicJwk,
  loadPinnedEnterprisePublicJwk,
  revokeLicenseJtiOnServer,
  savePinnedEnterprisePublicJwk,
  signLicenseClaimsWithPrivateJwk,
  verifySignedLicenseToken,
  LicenseVerificationResult
} from '../utils/cryptoVendorLicensing';
import { getClientAuthHeaders } from '../utils/authHeaders';

interface InAppPurchaseModalProps {
  isOpen: boolean;
  onClose: () => void;
  userState: IapUserState;
  onUpdateUserState: (newState: IapUserState) => void;
  onLogTelemetry: (level: 'info' | 'success' | 'warn' | 'action', message: string) => void;
  targetDeviceName?: string;
  isStartupTrigger?: boolean;
  onOpenVipTrial?: () => void;
  onOpenIndustryMatrix?: () => void;
}

export const InAppPurchaseModal: React.FC<InAppPurchaseModalProps> = ({
  isOpen,
  onClose,
  userState,
  onUpdateUserState,
  onLogTelemetry,
  targetDeviceName = 'Android Device',
  isStartupTrigger = false,
  onOpenVipTrial,
  onOpenIndustryMatrix,
}) => {
  const [selectedPlanId, setSelectedPlanId] = useState<string>(IAP_PLANS[0].id);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [completedReceipt, setCompletedReceipt] = useState<IapTransactionReceipt | null>(null);
  const [activeView, setActiveView] = useState<'checkout' | 'license_crypto' | 'industry_comparison' | 'payout_guide' | 'receipts'>('checkout');
  const [autoShowStartup, setAutoShowStartup] = useState<boolean>(userState.autoShowOnStartup);
  
  // Card form state
  const [cardNumber, setCardNumber] = useState<string>('•••• •••• •••• 4242');
  const [cardExpiry, setCardExpiry] = useState<string>('12/28');
  const [cardCvc, setCardCvc] = useState<string>('•••');
  const [cardHolder, setCardHolder] = useState<string>('Device Administrator');

  // ECDSA P-256 Vendor Licensing state
  const [rootKid, setRootKid] = useState<string>('computing...');
  const [pinnedPubJwk, setPinnedPubJwk] = useState<JsonWebKey | null>(() => loadPinnedEnterprisePublicJwk());
  const [pinnedKid, setPinnedKid] = useState<string | null>(null);
  const [tokenInput, setTokenInput] = useState<string>('');
  const [verifyFeedback, setVerifyFeedback] = useState<LicenseVerificationResult | null>(null);
  const [redeemFeedback, setRedeemFeedback] = useState<{ ok: boolean; msg: string } | null>(null);
  const [issuerPrivateJwkJson, setIssuerPrivateJwkJson] = useState<string>('');
  const [issuerPublicJwk, setIssuerPublicJwk] = useState<JsonWebKey | null>(null);
  const [issuerKid, setIssuerKid] = useState<string>('');
  const [claimOrg, setClaimOrg] = useState<string>('PowerStage Enterprise Forensics Lab');
  const [claimTier, setClaimTier] = useState<'vip_trial' | 'enterprise_fleet' | 'unlimited'>('enterprise_fleet');
  const [claimCredits, setClaimCredits] = useState<string>('unlimited');
  const [claimExpiresDays, setClaimExpiresDays] = useState<number>(365);
  const [mintedToken, setMintedToken] = useState<string>('');
  const [signerError, setSignerError] = useState<string | null>(null);
  const [copiedLabel, setCopiedLabel] = useState<string | null>(null);
  const [workstationBenchId] = useState<string>(() => getWorkstationBenchId());
  const [bindToBenchId, setBindToBenchId] = useState<boolean>(false);
  const [serverPubJwk, setServerPubJwk] = useState<JsonWebKey | null>(() => loadCachedServerVendorPublicJwk());
  const [serverKid, setServerKid] = useState<string | null>(null);
  const [revokedJtis, setRevokedJtis] = useState<string[]>(() => getRevokedLicenseJtis());
  const [isSyncingAuthority, setIsSyncingAuthority] = useState<boolean>(false);
  const [stripeLiveConfigured, setStripeLiveConfigured] = useState<boolean>(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  useEffect(() => {
    void computePublicJwkThumbprint(EMBEDDED_VENDOR_ROOT_PUBLIC_JWK).then(setRootKid);
    void fetchServerVendorTrustAnchor().then((anchor) => {
      setServerPubJwk(anchor.publicJwk);
      setServerKid(anchor.kid);
      setRevokedJtis(anchor.revokedJtis);
    });
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setCheckoutError(null);
    void fetch('/api/checkout/config', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg) => {
        if (cfg && typeof cfg.stripeLiveConfigured === 'boolean') {
          setStripeLiveConfigured(cfg.stripeLiveConfigured);
        }
      })
      .catch(() => {});

    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      const stripeSessionId = url.searchParams.get('stripe_session_id');
      if (stripeSessionId) {
        url.searchParams.delete('stripe_session_id');
        window.history.replaceState({}, '', url.toString());
        void (async () => {
          setIsProcessing(true);
          try {
            const headers = await getClientAuthHeaders({ 'Content-Type': 'application/json' });
            const resp = await fetch('/api/checkout/verify-session', {
              method: 'POST',
              headers,
              body: JSON.stringify({ sessionId: stripeSessionId }),
            });
            const data = await resp.json().catch(() => ({}));
            if (!resp.ok) {
              setCheckoutError(data.error || `Unable to verify Stripe Checkout session (HTTP ${resp.status}).`);
              return;
            }
            if (data.publicJwk) {
              await fetchServerVendorTrustAnchor();
            }
            const verifiedReceipt: IapTransactionReceipt = data.receipt;
            let nextState: IapUserState = {
              ...userState,
              currentTier: verifiedReceipt.tier,
              activePlanId: currentPlan.id,
              isUnlimited: verifiedReceipt.creditsGranted === 'unlimited' || userState.isUnlimited,
              receipt: verifiedReceipt,
              purchaseHistory: [verifiedReceipt, ...userState.purchaseHistory],
            };
            if (data.signedLicenseToken) {
              setTokenInput(data.signedLicenseToken);
              const redemption = await redeemSignedLicenseKey(data.signedLicenseToken, nextState);
              if (redemption.success) nextState = redemption.updatedState;
            }
            onUpdateUserState(nextState);
            saveIapUserState(nextState);
            setCompletedReceipt(verifiedReceipt);
            onLogTelemetry('success', `[Stripe Verified] Settled ${verifiedReceipt.planName}. Order: ${verifiedReceipt.orderId}`);
          } catch (err: any) {
            setCheckoutError(err?.message || 'Stripe verification request failed.');
          } finally {
            setIsProcessing(false);
          }
        })();
      }
    }
  }, [isOpen]);

  useEffect(() => {
    if (!pinnedPubJwk) {
      setPinnedKid(null);
      return;
    }
    void computePublicJwkThumbprint(pinnedPubJwk).then(setPinnedKid);
  }, [pinnedPubJwk]);

  const handleCopyText = (label: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedLabel(label);
    setTimeout(() => setCopiedLabel(null), 2000);
  };

  const handleVerifyOfflineOnly = async () => {
    setRedeemFeedback(null);
    const res = await verifySignedLicenseToken(tokenInput);
    setVerifyFeedback(res);
    onLogTelemetry(
      res.valid ? 'success' : 'warn',
      res.valid
        ? `[ECDSA P-256] Verified license signature for ${res.claims?.org} via ${res.trustedKeySource} (KID ${res.kid})`
        : `[ECDSA P-256] Rejected license token: ${res.reason}`
    );
  };

  const handleVerifyAndActivateToken = async () => {
    const res = await redeemSignedLicenseKey(tokenInput, userState);
    if (res.success) {
      onUpdateUserState(res.updatedState);
      setRedeemFeedback({ ok: true, msg: res.message });
      const check = await verifySignedLicenseToken(tokenInput);
      setVerifyFeedback(check);
      onLogTelemetry('success', `[ECDSA P-256] ${res.message}`);
    } else {
      setRedeemFeedback({ ok: false, msg: res.message });
      onLogTelemetry('warn', `[ECDSA P-256] Activation blocked: ${res.message}`);
    }
  };

  const handleGenerateEnterpriseIssuerKeypair = async () => {
    setSignerError(null);
    const kp = await generateIssuerEcdsaP256Keypair();
    setIssuerPublicJwk(kp.publicJwk);
    setIssuerPrivateJwkJson(JSON.stringify(kp.privateJwk, null, 2));
    setIssuerKid(kp.kid);
    savePinnedEnterprisePublicJwk(kp.publicJwk);
    setPinnedPubJwk(kp.publicJwk);
    onLogTelemetry('info', `[ECDSA P-256] Generated new Enterprise Issuer keypair (KID ${kp.kid}) & pinned public JWK.`);
  };

  const handleClearPinnedEnterpriseKey = () => {
    savePinnedEnterprisePublicJwk(null);
    setPinnedPubJwk(null);
    onLogTelemetry('info', '[ECDSA P-256] Unpinned Enterprise Issuer public key; only Embedded Vendor Root Public Key trusted.');
  };

  const handleSignLicenseToken = async () => {
    setSignerError(null);
    try {
      if (!issuerPrivateJwkJson.trim()) {
        throw new Error('Generate or paste an ECDSA P-256 private issuer JWK first.');
      }
      const priv = JSON.parse(issuerPrivateJwkJson) as JsonWebKey;
      const parsedCredits: number | 'unlimited' =
        claimCredits.trim().toLowerCase() === 'unlimited'
          ? 'unlimited'
          : Math.max(1, parseInt(claimCredits, 10) || 10);

      const { token, claims } = await signLicenseClaimsWithPrivateJwk(priv, {
        org: claimOrg,
        tier: claimTier,
        credits: parsedCredits,
        expiresDays: claimExpiresDays > 0 ? claimExpiresDays : undefined,
        benchId: bindToBenchId ? workstationBenchId : undefined,
      });

      setMintedToken(token);
      setTokenInput(token);
      onLogTelemetry('success', `[ECDSA P-256] Signed ${claims.tier} token ${claims.jti} (KID ${claims.issuerKid}).`);
    } catch (err) {
      setSignerError(err instanceof Error ? err.message : 'Failed to sign license claims.');
    }
  };

  const handleIssueViaServerAuthority = async () => {
    setSignerError(null);
    setIsSyncingAuthority(true);
    try {
      const parsedCredits: number | 'unlimited' =
        claimCredits.trim().toLowerCase() === 'unlimited'
          ? 'unlimited'
          : Math.max(1, parseInt(claimCredits, 10) || 10);
      const issued = await issueServerSignedLicenseToken({
        org: claimOrg,
        tier: claimTier,
        credits: parsedCredits,
        expiresDays: claimExpiresDays > 0 ? claimExpiresDays : undefined,
        benchId: bindToBenchId ? workstationBenchId : undefined,
      });
      setServerPubJwk(issued.publicJwk);
      setServerKid(issued.kid);
      setMintedToken(issued.token);
      setTokenInput(issued.token);
      onLogTelemetry(
        'success',
        `[Server Authority] Issued ECDSA P-256 license ${issued.claims.jti} (KID ${issued.kid})`
      );
    } catch (err) {
      setSignerError(err instanceof Error ? err.message : 'Server issuance failed.');
    } finally {
      setIsSyncingAuthority(false);
    }
  };

  const handleSyncServerTrustAnchor = async () => {
    setIsSyncingAuthority(true);
    try {
      const anchor = await fetchServerVendorTrustAnchor();
      setServerPubJwk(anchor.publicJwk);
      setServerKid(anchor.kid);
      setRevokedJtis(anchor.revokedJtis);
      onLogTelemetry(
        'info',
        `[Authority Sync] Trust anchor KID=${anchor.kid || 'cached'} · CRL=${anchor.revokedJtis.length} revoked JTIs.`
      );
    } finally {
      setIsSyncingAuthority(false);
    }
  };

  const handleRevokeActiveLicense = async () => {
    const activeJti = userState.signedLicenseClaims?.jti;
    if (!activeJti) return;
    const nextCrl = await revokeLicenseJtiOnServer(activeJti, 'Revoked via Licensing Studio');
    setRevokedJtis(nextCrl);
    const downgraded: IapUserState = {
      ...userState,
      signedLicenseClaims: undefined,
      availablePhoneCredits: 0,
      isUnlimited: false,
      currentTier: 'pay_per_device',
      isVipTrial: false,
      vipTrialKeyRedeemed: undefined,
    };
    onUpdateUserState(downgraded);
    saveIapUserState(downgraded);
    setRedeemFeedback({ ok: false, msg: `Revoked JTI ${activeJti} on CRL and cleared workstation entitlement.` });
    onLogTelemetry('warn', `[CRL Revocation] Revoked JTI ${activeJti} across authority & local trust store.`);
  };

  if (!isOpen) return null;

  const currentPlan = IAP_PLANS.find(p => p.id === selectedPlanId) || IAP_PLANS[0];

  const handleToggleAutoStartup = (checked: boolean) => {
    setAutoShowStartup(checked);
    const updated = { ...userState, autoShowOnStartup: checked };
    onUpdateUserState(updated);
    saveIapUserState(updated);
  };

  const handleStripeHostedCheckout = async () => {
    setCheckoutError(null);
    setIsProcessing(true);
    try {
      const headers = await getClientAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/checkout/session', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          planId: currentPlan.id,
          org: cardHolder.trim() || 'PowerStage Enterprise Workstation',
          benchId: workstationBenchId,
          returnUrl: typeof window !== 'undefined' ? window.location.href : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCheckoutError(
          res.status === 401
            ? 'Please sign in with your account first to launch hosted Stripe Checkout.'
            : data.error || `Unable to start Stripe Checkout (HTTP ${res.status}).`
        );
        return;
      }
      if (data.checkoutUrl && typeof window !== 'undefined') {
        window.location.assign(data.checkoutUrl);
      }
    } catch (err: any) {
      setCheckoutError(err?.message || 'Failed to initiate Stripe Checkout session.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleProcessPayment = async (method: IapPaymentMethod) => {
    if (stripeLiveConfigured) {
      await handleStripeHostedCheckout();
      return;
    }

    setCheckoutError(null);
    setIsProcessing(true);
    const cardLast4 = cardNumber.replace(/\D/g, '').slice(-4) || '4242';

    try {
      const headers = await getClientAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/checkout/process', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          planId: currentPlan.id,
          paymentMethod: method,
          cardLast4,
          org: cardHolder.trim() || 'PowerStage Enterprise Workstation',
          benchId: workstationBenchId,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        isSandbox?: boolean;
        receipt?: IapTransactionReceipt;
        signedLicenseToken?: string;
        publicJwk?: JsonWebKey;
      };

      if (!res.ok) {
        setCheckoutError(
          res.status === 401 || res.status === 403
            ? data.error || 'Sign in with Firebase first to activate a verified 10-device sandbox evaluation pass.'
            : data.error || `Server checkout verification rejected request (HTTP ${res.status}).`
        );
        setIsProcessing(false);
        return;
      }

      if (data.publicJwk) {
        await fetchServerVendorTrustAnchor();
      }

      const serverReceipt = data.receipt || generateReceipt(currentPlan, method, true, cardLast4);
      let nextState: IapUserState = {
        ...userState,
        currentTier: serverReceipt.tier,
        activePlanId: currentPlan.id,
        availablePhoneCredits:
          serverReceipt.creditsGranted === 'unlimited'
            ? userState.availablePhoneCredits
            : userState.availablePhoneCredits + serverReceipt.creditsGranted,
        isUnlimited: serverReceipt.creditsGranted === 'unlimited' || userState.isUnlimited,
        receipt: serverReceipt,
        purchaseHistory: [serverReceipt, ...userState.purchaseHistory],
      };

      if (data.signedLicenseToken) {
        setTokenInput(data.signedLicenseToken);
        const redemption = await redeemSignedLicenseKey(data.signedLicenseToken, nextState);
        if (redemption.success) {
          nextState = redemption.updatedState;
        }
      }

      onUpdateUserState(nextState);
      saveIapUserState(nextState);
      setCompletedReceipt(serverReceipt);
      setIsProcessing(false);
      onLogTelemetry(
        'success',
        `[${serverReceipt.isSandbox ? 'Sandbox Evaluation' : 'Server Checkout Verified'}] Settled ${serverReceipt.price} via ${method.toUpperCase()}. Order: ${serverReceipt.orderId} · Bench ${workstationBenchId}`
      );
    } catch (err: any) {
      setCheckoutError(err?.message || 'Unable to reach checkout server. Verify connectivity and retry.');
      setIsProcessing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs overflow-y-auto animate-in fade-in duration-200">
      <div className="relative w-full max-w-3xl bg-white border border-slate-200 text-slate-900 rounded-2xl shadow-2xl overflow-hidden my-6">
        
        {/* Glow accent top strip */}
        <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-emerald-500 via-teal-400 to-blue-500" />

        {/* Modal Header */}
        <div className="flex items-start justify-between p-6 pb-4 border-b border-slate-200 bg-slate-50/70">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-600">
              <Smartphone className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-xl font-bold text-slate-900 tracking-tight">
                  Enterprise Staging &amp; Forensic License
                </h2>
                <span className="px-2.5 py-0.5 text-xs font-bold rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                  Top-Tier Industry Suite · $29 - $1,499
                </span>
                {isStartupTrigger && (
                  <span className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                    Startup Prompt
                  </span>
                )}
              </div>
              <p className="text-sm text-slate-600 mt-0.5">
                Top-of-market certified device provisioning, Knox 0x0 warranty preservation, 16-port multi-hub batch staging &amp; forensic logging.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {onOpenVipTrial && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenVipTrial();
                }}
                className="px-2.5 py-1.5 rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
              >
                VIP 10-Phone Passes
              </button>
            )}
            {onOpenIndustryMatrix && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenIndustryMatrix();
                }}
                className="px-2.5 py-1.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
              >
                ROI Matrix
              </button>
            )}
            <button
              onClick={onClose}
              className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors cursor-pointer"
              title="Close modal"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs (Checkout / Signed Licensing / Industry Matrix / How Payouts Work / Receipts) */}
        <div className="px-6 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4 text-xs font-medium">
          <div className="flex flex-wrap items-center gap-4">
            <button
              onClick={() => setActiveView('checkout')}
              className={`pb-1 transition-colors cursor-pointer flex items-center gap-1.5 ${
                activeView === 'checkout'
                  ? 'text-slate-900 border-b-2 border-emerald-600 font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CreditCard className="w-3.5 h-3.5" />
              <span>Checkout</span>
            </button>
            <button
              onClick={() => setActiveView('license_crypto')}
              className={`pb-1 transition-colors cursor-pointer flex items-center gap-1.5 ${
                activeView === 'license_crypto'
                  ? 'text-cyan-700 border-b-2 border-cyan-600 font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Key className="w-3.5 h-3.5 text-cyan-600" />
              <span>Signed Licensing (ECDSA P-256)</span>
            </button>
            <button
              onClick={() => setActiveView('industry_comparison')}
              className={`pb-1 transition-colors cursor-pointer flex items-center gap-1.5 ${
                activeView === 'industry_comparison'
                  ? 'text-amber-700 border-b-2 border-amber-500 font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-600" />
              <span>Industry Benchmark Matrix</span>
            </button>
            <button
              onClick={() => setActiveView('payout_guide')}
              className={`pb-1 transition-colors cursor-pointer flex items-center gap-1.5 ${
                activeView === 'payout_guide'
                  ? 'text-emerald-700 border-b-2 border-emerald-600 font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>How You Receive Payments</span>
            </button>
            <button
              onClick={() => setActiveView('receipts')}
              className={`pb-1 transition-colors cursor-pointer flex items-center gap-1.5 ${
                activeView === 'receipts'
                  ? 'text-slate-900 border-b-2 border-emerald-600 font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Receipt className="w-3.5 h-3.5" />
              <span>Receipts ({userState.purchaseHistory.length})</span>
            </button>
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-600">
            <span>Passes Available:</span>
            <span className={`font-mono font-bold ${userState.isUnlimited ? 'text-purple-700' : userState.availablePhoneCredits > 0 ? 'text-emerald-700' : 'text-amber-700'}`}>
              {userState.isUnlimited ? 'Unlimited' : `${userState.availablePhoneCredits} Phone Pass${userState.availablePhoneCredits === 1 ? '' : 'es'}`}
            </span>
          </div>
        </div>

        {/* Modal Content */}
        <div className="p-6">
          {completedReceipt ? (
            /* Purchase Success View */
            <div className="text-center py-6 space-y-4 max-w-md mx-auto animate-in zoom-in-95 duration-200">
              <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-emerald-50 border-2 border-emerald-500 text-emerald-600">
                <Check className="w-8 h-8 stroke-[3]" />
              </div>
              <h3 className="text-2xl font-bold text-slate-900">
                {completedReceipt.isSandbox ? 'Sandbox Evaluation Activated' : 'Payment Successful!'}
              </h3>
              <p className="text-sm text-slate-600">
                {completedReceipt.isSandbox ? 'Issued ' : 'Purchased '}
                <strong className="text-emerald-700">{completedReceipt.planName}</strong> ({completedReceipt.price}).{' '}
                {completedReceipt.creditsGranted === 'unlimited'
                  ? 'Unlimited device provisioning unlocked.'
                  : `Added ${completedReceipt.creditsGranted} phone passes to your balance.`}
              </p>

              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-left space-y-2 text-xs font-mono text-slate-700">
                <div className="flex justify-between">
                  <span className="text-slate-500">Reference:</span>
                  <span className="text-cyan-700 font-semibold">{completedReceipt.orderId}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Amount:</span>
                  <span className="text-emerald-700 font-bold">{completedReceipt.price}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Method:</span>
                  <span className="text-slate-800 capitalize">
                    {completedReceipt.paymentMethod}
                    {completedReceipt.cardLast4 ? ` (ending in ${completedReceipt.cardLast4})` : ''}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Status:</span>
                  <span className={completedReceipt.isSandbox ? 'text-amber-700 font-bold' : 'text-emerald-700 font-bold'}>
                    {completedReceipt.isSandbox ? 'SANDBOX EVALUATION (NO CHARGE)' : 'PAID & SETTLED'}
                  </span>
                </div>
              </div>

              <div className="pt-2 flex items-center justify-center gap-3">
                <button
                  onClick={() => {
                    setCompletedReceipt(null);
                    onClose();
                  }}
                  className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm rounded-xl shadow-md transition-all flex items-center gap-2 cursor-pointer"
                >
                  <Sparkles className="w-4 h-4 fill-current" />
                  <span>Start Phone Provisioning</span>
                </button>
              </div>
            </div>

          ) : activeView === 'license_crypto' ? (
            /* Cryptographically Signed Vendor Licensing Studio (ECDSA P-256) */
            <div className="space-y-4 animate-in fade-in duration-150 text-xs">
              {/* Root Public Key + Active Signed License Banner */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5 font-mono">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-cyan-700 flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4" />
                      Embedded Vendor Root Public Key
                    </span>
                    <span className="px-2 py-0.5 rounded bg-cyan-50 text-cyan-700 border border-cyan-200 text-[10px]">
                      ECDSA P-256
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600">
                    KID: <span className="text-slate-900 font-bold">{rootKid}</span> (no private scalar shipped)
                  </div>
                  <div className="text-[10px] text-slate-500 break-all">
                    x={EMBEDDED_VENDOR_ROOT_PUBLIC_JWK.x} · y={EMBEDDED_VENDOR_ROOT_PUBLIC_JWK.y}
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5 font-mono">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-emerald-700 flex items-center gap-1.5">
                      <Key className="w-4 h-4" />
                      Pinned Enterprise Issuer Trust Anchor
                    </span>
                    {pinnedPubJwk && (
                      <button
                        type="button"
                        onClick={handleClearPinnedEnterpriseKey}
                        className="text-[10px] text-rose-600 hover:underline cursor-pointer"
                      >
                        Unpin Key
                      </button>
                    )}
                  </div>
                  {pinnedPubJwk ? (
                    <>
                      <div className="text-[11px] text-emerald-700">
                        Pinned KID: <span className="font-bold">{pinnedKid || 'computing...'}</span>
                      </div>
                      <div className="text-[10px] text-slate-500 truncate">
                        x={pinnedPubJwk.x}
                      </div>
                    </>
                  ) : (
                    <div className="text-[11px] text-slate-600 font-sans">
                      No custom enterprise issuer key pinned. Only Embedded Vendor Root tokens validate.
                    </div>
                  )}
                </div>
              </div>

              {/* Workstation Bench ID + Server Authority Telemetry */}
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-slate-600">
                    Bench ID: <strong className="text-cyan-700">{workstationBenchId}</strong>
                  </span>
                  <span className="text-slate-400">·</span>
                  <span className="text-slate-600">
                    Server Authority KID:{' '}
                    <strong className="text-emerald-700">{serverKid || (serverPubJwk ? 'cached' : 'offline')}</strong>
                  </span>
                  <span className="text-slate-400">·</span>
                  <span className="text-slate-600">
                    Active CRL Revocations: <strong className="text-amber-700">{revokedJtis.length}</strong>
                  </span>
                </div>
                <button
                  type="button"
                  disabled={isSyncingAuthority}
                  onClick={() => void handleSyncServerTrustAnchor()}
                  className="px-2.5 py-1 rounded bg-white hover:bg-slate-100 text-cyan-700 border border-slate-300 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                >
                  {isSyncingAuthority ? 'Syncing...' : 'Sync Server Key & CRL'}
                </button>
              </div>

              {/* Active Workstation Signed Claims (if redeemed) */}
              {userState.signedLicenseClaims && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 font-mono text-[11px] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-emerald-800">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>
                      Active Signed License: <strong>{userState.signedLicenseClaims.org}</strong> · JTI {userState.signedLicenseClaims.jti}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-emerald-700">
                      {userState.signedLicenseClaims.trustedSource} (KID {userState.signedLicenseClaims.issuerKid})
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleRevokeActiveLicense()}
                      className="px-2 py-0.5 rounded bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-[10px] font-bold cursor-pointer"
                    >
                      Revoke JTI
                    </button>
                  </div>
                </div>
              )}

              {/* Offline Token Verifier & Redeemer */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-slate-900 flex items-center gap-1.5">
                    <Lock className="w-4 h-4 text-emerald-600" />
                    <span>Offline License Token Verifier &amp; Redeemer</span>
                  </h4>
                  <span className="text-[10px] font-mono text-slate-500">
                    Plain-text legacy keys (VIP10-*) rejected
                  </span>
                </div>

                <textarea
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  rows={2}
                  placeholder="Paste signed token: PSPRO1.<base64url_claims>.<base64url_ecdsa_p256_sig>"
                  className="w-full p-2.5 rounded-lg bg-white border border-slate-300 font-mono text-[11px] text-slate-800 focus:outline-none focus:border-cyan-500"
                />

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleVerifyOfflineOnly}
                    className="px-3.5 py-2 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 font-semibold text-xs cursor-pointer"
                  >
                    Verify Signature Offline
                  </button>
                  <button
                    type="button"
                    onClick={handleVerifyAndActivateToken}
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs cursor-pointer"
                  >
                    Verify Signature &amp; Activate Entitlement
                  </button>
                </div>

                {verifyFeedback && (
                  <div
                    className={`p-3 rounded-lg border font-mono text-[11px] space-y-1 ${
                      verifyFeedback.valid
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-rose-50 border-rose-200 text-rose-900'
                    }`}
                  >
                    <div className="font-bold flex items-center gap-1.5">
                      {verifyFeedback.valid ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-rose-600" />
                      )}
                      <span>
                        {verifyFeedback.valid
                          ? `VALID SIGNATURE · ${verifyFeedback.trustedKeySource} (KID ${verifyFeedback.kid})`
                          : verifyFeedback.reason}
                      </span>
                    </div>
                    {verifyFeedback.claims && (
                      <div className="text-slate-700">
                        Org: {verifyFeedback.claims.org} · Tier: {verifyFeedback.claims.tier} · Credits:{' '}
                        {String(verifyFeedback.claims.credits)} · Exp: {verifyFeedback.claims.exp || 'Perpetual'}
                      </div>
                    )}
                  </div>
                )}

                {redeemFeedback && (
                  <div
                    className={`p-2.5 rounded-lg border text-[11px] font-semibold ${
                      redeemFeedback.ok
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-rose-50 border-rose-200 text-rose-800'
                    }`}
                  >
                    {redeemFeedback.msg}
                  </div>
                )}
              </div>

              {/* Enterprise Issuer Keypair & Token Signer */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="font-bold text-slate-900 flex items-center gap-1.5">
                      <Key className="w-4 h-4 text-amber-600" />
                      <span>Enterprise Issuer Keypair &amp; Offline Token Signer</span>
                    </h4>
                    <p className="text-[11px] text-slate-600">
                      Generate an ECDSA P-256 issuer keypair for private offline licensing, pin its public JWK to this workstation, and sign custom claims.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleGenerateEnterpriseIssuerKeypair}
                    className="px-3 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 font-bold text-xs cursor-pointer"
                  >
                    Generate ECDSA P-256 Keypair &amp; Pin PubKey
                  </button>
                </div>

                {issuerKid && (
                  <div className="text-[11px] font-mono text-amber-700">
                    Active Issuer KID: <strong>{issuerKid}</strong> {issuerPublicJwk ? '· Public key pinned to workstation trust store' : ''}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                  <div className="sm:col-span-2">
                    <label className="text-[10px] text-slate-600 block mb-1">Licensed Organization</label>
                    <input
                      type="text"
                      value={claimOrg}
                      onChange={(e) => setClaimOrg(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-900 text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-600 block mb-1">Entitlement Tier</label>
                    <select
                      value={claimTier}
                      onChange={(e) => setClaimTier(e.target.value as 'vip_trial' | 'enterprise_fleet' | 'unlimited')}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-900 text-xs"
                    >
                      <option value="vip_trial">vip_trial</option>
                      <option value="enterprise_fleet">enterprise_fleet</option>
                      <option value="unlimited">unlimited</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <div>
                      <label className="text-[10px] text-slate-600 block mb-1">Credits</label>
                      <input
                        type="text"
                        value={claimCredits}
                        onChange={(e) => setClaimCredits(e.target.value)}
                        className="w-full px-2 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-900 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-slate-600 block mb-1">Days</label>
                      <input
                        type="number"
                        value={claimExpiresDays}
                        onChange={(e) => setClaimExpiresDays(parseInt(e.target.value, 10) || 0)}
                        className="w-full px-2 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-900 font-mono text-xs"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label className="text-[10px] text-slate-600 block mb-1">
                    Issuer ECDSA P-256 Private JWK (kept strictly in admin memory / external offline issuer)
                  </label>
                  <textarea
                    value={issuerPrivateJwkJson}
                    onChange={(e) => setIssuerPrivateJwkJson(e.target.value)}
                    rows={3}
                    placeholder='Click "Generate ECDSA P-256 Keypair & Pin PubKey" or paste private issuer JWK JSON...'
                    className="w-full p-2 rounded-lg bg-white border border-slate-300 font-mono text-[10px] text-slate-800"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-[11px] text-slate-700 font-mono cursor-pointer">
                    <input
                      type="checkbox"
                      checked={bindToBenchId}
                      onChange={(e) => setBindToBenchId(e.target.checked)}
                      className="rounded border-slate-300 bg-white text-cyan-600"
                    />
                    <span>Hardware-bind license to {workstationBenchId}</span>
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSignLicenseToken}
                    className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs cursor-pointer whitespace-nowrap"
                  >
                    Sign Local Private JWK &rarr; PSPRO1
                  </button>
                  <button
                    type="button"
                    disabled={isSyncingAuthority}
                    onClick={() => void handleIssueViaServerAuthority()}
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-xs cursor-pointer whitespace-nowrap"
                  >
                    {isSyncingAuthority ? 'Issuing...' : 'Issue via Server Authority'}
                  </button>
                  {mintedToken && (
                    <button
                      type="button"
                      onClick={() => handleCopyText('mintedToken', mintedToken)}
                      className="px-3 py-2 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedLabel === 'mintedToken' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedLabel === 'mintedToken' ? 'Copied Token' : 'Copy Signed Token'}</span>
                    </button>
                  )}
                </div>

                {signerError && (
                  <div className="p-2 rounded bg-rose-50 border border-rose-200 text-rose-700 text-[11px]">
                    {signerError}
                  </div>
                )}
              </div>
            </div>

          ) : activeView === 'industry_comparison' ? (
            /* Comprehensive Industry Benchmark Matrix */
            <div className="space-y-5 animate-in fade-in duration-150">
              <div className="p-4 bg-gradient-to-r from-amber-50 via-white to-indigo-50 border border-amber-200 rounded-xl">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5 text-amber-800 font-semibold text-sm">
                    <Sparkles className="w-5 h-5 text-amber-600" />
                    <span>Industry Staging &amp; Hardware Tools Competitive Matrix</span>
                  </div>
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold font-mono uppercase bg-amber-100 text-amber-800 border border-amber-200">
                    Market Positioning: Top-Tier
                  </span>
                </div>
                <p className="text-xs text-slate-600 mt-2 leading-relaxed">
                  PowerStage Pro is engineered at the pinnacle of mobile refurbishment, hardware staging, and forensic compliance. 
                  Below is how our zero-dongle WebUSB architecture directly compares against competing industry suites.
                </p>
              </div>

              {/* Comparison Table */}
              <div className="overflow-x-auto border border-slate-200 rounded-xl bg-white">
                <table className="w-full text-left text-xs text-slate-700">
                  <thead className="bg-slate-50 text-slate-600 font-mono text-[11px] uppercase border-b border-slate-200">
                    <tr>
                      <th className="p-3">Feature / Capability</th>
                      <th className="p-3 text-emerald-700 bg-emerald-50 font-bold border-x border-emerald-200">
                        PowerStage Pro (Us)
                      </th>
                      <th className="p-3 text-slate-700">Cellebrite Infield</th>
                      <th className="p-3 text-slate-700">PhoneCheck Pro</th>
                      <th className="p-3 text-slate-700">Chimera Tool Pro</th>
                      <th className="p-3 text-slate-700">Octoplus Box</th>
                      <th className="p-3 text-slate-700">SamFw Server</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 font-mono text-[11px]">
                    <tr>
                      <td className="p-3 font-semibold text-slate-900 font-sans">Official License Price</td>
                      <td className="p-3 text-emerald-700 font-bold bg-emerald-50/70 border-x border-emerald-200">
                        $29 / $1,499 Flat
                      </td>
                      <td className="p-3 text-slate-600">$3,500+ / yr</td>
                      <td className="p-3 text-slate-600">$1,499 / yr + fees</td>
                      <td className="p-3 text-slate-600">€239 (~$260) / yr</td>
                      <td className="p-3 text-slate-600">$450 + $99 / yr</td>
                      <td className="p-3 text-slate-600">$2.00 / token</td>
                    </tr>
                    <tr>
                      <td className="p-3 font-semibold text-slate-900 font-sans">Zero Hardware Dongle Needed</td>
                      <td className="p-3 text-emerald-700 font-bold bg-emerald-50/70 border-x border-emerald-200">
                        ✓ 100% WebUSB
                      </td>
                      <td className="p-3 text-rose-600">✗ Rugged Kiosk</td>
                      <td className="p-3 text-slate-600">✓ App based</td>
                      <td className="p-3 text-rose-600">✗ PC Lock / Smartcard</td>
                      <td className="p-3 text-rose-600">✗ Physical Box</td>
                      <td className="p-3 text-slate-600">✓ PC Exe</td>
                    </tr>
                    <tr>
                      <td className="p-3 font-semibold text-slate-900 font-sans">Knox 0x0 Warranty Bit Shield</td>
                      <td className="p-3 text-emerald-700 font-bold bg-emerald-50/70 border-x border-emerald-200">
                        ✓ Guaranteed 0x0
                      </td>
                      <td className="p-3 text-emerald-700">✓ Forensic Safe</td>
                      <td className="p-3 text-amber-700">Partial</td>
                      <td className="p-3 text-amber-700">Risk of 0x1 Trip</td>
                      <td className="p-3 text-amber-700">Risk of 0x1 Trip</td>
                      <td className="p-3 text-emerald-700">✓ 0x0 Safe</td>
                    </tr>
                    <tr>
                      <td className="p-3 font-semibold text-slate-900 font-sans">16-Slot Multi-Port Concurrent Hub</td>
                      <td className="p-3 text-emerald-700 font-bold bg-emerald-50/70 border-x border-emerald-200">
                        ✓ 1-16 Slots Native
                      </td>
                      <td className="p-3 text-rose-600">✗ 1-2 Units Max</td>
                      <td className="p-3 text-emerald-700">✓ Add-on Rack</td>
                      <td className="p-3 text-rose-600">✗ 1 Device Only</td>
                      <td className="p-3 text-rose-600">✗ 1 Device Only</td>
                      <td className="p-3 text-rose-600">✗ 1 Device Only</td>
                    </tr>
                    <tr>
                      <td className="p-3 font-semibold text-slate-900 font-sans">Thermal Barcode Tag Generator</td>
                      <td className="p-3 text-emerald-700 font-bold bg-emerald-50/70 border-x border-emerald-200">
                        ✓ Zebra ZPL &amp; TSPL
                      </td>
                      <td className="p-3 text-amber-700">PDF Report Only</td>
                      <td className="p-3 text-emerald-700">✓ Proprietary</td>
                      <td className="p-3 text-rose-600">✗ None</td>
                      <td className="p-3 text-rose-600">✗ None</td>
                      <td className="p-3 text-rose-600">✗ None</td>
                    </tr>
                    <tr>
                      <td className="p-3 font-semibold text-slate-900 font-sans">SamFw Modem AT CSC Flasher</td>
                      <td className="p-3 text-emerald-700 font-bold bg-emerald-50/70 border-x border-emerald-200">
                        ✓ Zero-Wipe Integrated
                      </td>
                      <td className="p-3 text-rose-600">✗ Not Supported</td>
                      <td className="p-3 text-rose-600">✗ Not Supported</td>
                      <td className="p-3 text-emerald-700">✓ Flasher</td>
                      <td className="p-3 text-emerald-700">✓ Flasher</td>
                      <td className="p-3 text-emerald-700">✓ Flasher</td>
                    </tr>
                    <tr>
                      <td className="p-3 font-semibold text-slate-900 font-sans">Real-Time ADB Auto-Repair Daemon</td>
                      <td className="p-3 text-emerald-700 font-bold bg-emerald-50/70 border-x border-emerald-200">
                        ✓ 4-Step Self-Healing
                      </td>
                      <td className="p-3 text-slate-600">Manual Restart</td>
                      <td className="p-3 text-slate-600">Driver Reinstall</td>
                      <td className="p-3 text-slate-600">Driver Reinstall</td>
                      <td className="p-3 text-slate-600">Dongle Driver Reinstall</td>
                      <td className="p-3 text-slate-600">Manual kill-server</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between pt-2">
                <span className="text-xs text-slate-600">
                  Rated #1 by Enterprise Refurbishers &amp; Telecom Fleet Technicians.
                </span>
                <button
                  onClick={() => setActiveView('checkout')}
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl shadow-md transition-all cursor-pointer flex items-center gap-2"
                >
                  <span>Choose License &amp; Checkout</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

          ) : activeView === 'payout_guide' ? (
            /* How Merchant Payouts Work Guide */
            <div className="space-y-5 animate-in fade-in duration-150">
              <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl">
                <div className="flex items-center gap-2.5 text-emerald-800 font-semibold text-sm">
                  <Building2 className="w-5 h-5 text-emerald-600" />
                  <span>How Payment Collection &amp; Bank Payouts Work</span>
                </div>
                <p className="text-xs text-slate-700 mt-2 leading-relaxed">
                  In production web &amp; mobile apps, you never need to display a personal phone number or accept manual transfers.
                  Instead, an industry merchant processor (like <strong>Stripe</strong> or <strong>Google Play Merchant</strong>) handles the transaction automatically and deposits funds directly into your bank account.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                  <div className="w-7 h-7 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-xs">
                    1
                  </div>
                  <h4 className="text-sm font-semibold text-slate-900">Customer Purchases Pass</h4>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Customer taps Apple Pay, Google Pay, or enters their Credit Card on your checkout page.
                  </p>
                </div>

                <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                  <div className="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold text-xs">
                    2
                  </div>
                  <h4 className="text-sm font-semibold text-slate-900">Instant Verification</h4>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    The payment gateway authorizes the card and instantly grants the enterprise phone pass without any manual steps.
                  </p>
                </div>

                <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                  <div className="w-7 h-7 rounded-lg bg-teal-100 text-teal-700 flex items-center justify-center font-bold text-xs">
                    3
                  </div>
                  <h4 className="text-sm font-semibold text-slate-900">Automatic Bank Payout</h4>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Funds are automatically deposited into your linked Australian or international bank account on a daily rolling basis.
                  </p>
                </div>
              </div>

              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                  Recommended Setup For Your App
                </h4>
                <div className="space-y-2 text-xs text-slate-700">
                  <div className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    <span><strong>Stripe Checkout:</strong> Free to set up at stripe.com. Supports Apple Pay, Google Pay, Visa, Mastercard, and Australian cards with 1.75% + 30¢ fees. Payouts sent directly to your BSB &amp; Account Number.</span>
                  </div>
                  <div className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    <span><strong>Google Play Console:</strong> If packaged as an Android APK, Google Play In-App Billing deposits into your bank on the 15th of every month.</span>
                  </div>
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  onClick={() => setActiveView('checkout')}
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl transition-all cursor-pointer flex items-center gap-2"
                >
                  <span>Return to Checkout</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

          ) : activeView === 'receipts' ? (
            /* Receipts List */
            <div className="space-y-3 animate-in fade-in duration-150">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Your Purchase Receipts</h3>
                <span className="text-xs text-slate-500">Total Orders: {userState.purchaseHistory.length}</span>
              </div>

              {userState.purchaseHistory.length === 0 ? (
                <div className="p-8 text-center border border-dashed border-slate-300 rounded-xl text-slate-500 text-xs">
                  No purchases recorded yet. Select an Enterprise License tier below to activate your first pass.
                </div>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  {userState.purchaseHistory.map((receipt, idx) => (
                    <div key={idx} className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between text-xs">
                      <div>
                        <div className="font-semibold text-slate-900">{receipt.planName}</div>
                        <div className="text-slate-500 font-mono text-[11px] mt-0.5">
                          {receipt.orderId} • {receipt.purchaseDate}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-bold text-emerald-700">{receipt.price}</div>
                        <div className="text-[10px] text-slate-500 capitalize">{receipt.paymentMethod}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="pt-2 flex justify-end">
                <button
                  onClick={() => setActiveView('checkout')}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 text-xs font-semibold rounded-lg cursor-pointer"
                >
                  Back to Checkout
                </button>
              </div>
            </div>

          ) : (
            /* Standard Clean Checkout Form */
            <div className="space-y-5 animate-in fade-in duration-150">
              {checkoutError && (
                <div className="p-3.5 rounded-xl border border-rose-200 bg-rose-50 text-rose-800 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{checkoutError}</span>
                </div>
              )}

              {stripeLiveConfigured ? (
                <div className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-emerald-900">
                  <div className="flex items-start gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    <span>
                      <strong>Live Stripe Billing Active:</strong> Hosted Checkout settles payment with Stripe and automatically activates a server-signed ECDSA license on return.
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={isProcessing}
                    onClick={() => void handleStripeHostedCheckout()}
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold whitespace-nowrap cursor-pointer"
                  >
                    {isProcessing ? 'Redirecting...' : `Checkout with Stripe · ${currentPlan.price}`}
                  </button>
                </div>
              ) : (
                <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-amber-900 text-xs flex items-start gap-2">
                  <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    <strong>Evaluation Sandbox Mode (No Live Card Charge):</strong> Live Stripe keys are not set yet, so submitting checkout issues a signed <strong>10-Device Sandbox Evaluation Pass</strong> without charging your card.
                  </span>
                </div>
              )}

              {/* Plan Cards */}
              <div>
                <label className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2.5 block">
                  Select Enterprise License Tier
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {IAP_PLANS.map((plan) => {
                    const isSelected = plan.id === selectedPlanId;
                    return (
                      <div
                        key={plan.id}
                        onClick={() => setSelectedPlanId(plan.id)}
                        className={`p-4 rounded-xl border transition-all cursor-pointer flex flex-col justify-between ${
                          isSelected
                            ? 'bg-emerald-50/70 border-emerald-500 ring-1 ring-emerald-500/30 shadow-md'
                            : 'bg-white border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-slate-900">{plan.name}</span>
                            {plan.badge && (
                              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-700 border border-emerald-200 uppercase">
                                {plan.badge}
                              </span>
                            )}
                          </div>
                          <div className="mt-2 flex items-baseline gap-1">
                            <span className="text-xl font-extrabold text-slate-900">{plan.price}</span>
                            <span className="text-[11px] text-slate-500">total</span>
                          </div>
                          <p className="text-[11px] text-emerald-700 mt-0.5 font-medium">
                            {plan.pricePerPhone}
                          </p>
                        </div>

                        <div className="mt-3 pt-2.5 border-t border-slate-200 text-[11px] text-slate-600">
                          {plan.features.slice(0, 2).map((feat, i) => (
                            <div key={i} className="flex items-center gap-1.5 truncate">
                              <Check className="w-3 h-3 text-emerald-600 shrink-0" />
                              <span className="truncate">{feat.replace(/^[^\s]+\s/, '')}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Fast 1-Tap Checkout Buttons */}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => handleProcessPayment('apple_pay')}
                  className="py-2.5 px-4 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-xl text-slate-900 font-semibold text-xs transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <span className="font-bold"> Pay</span>
                  <span className="text-slate-500">· {stripeLiveConfigured ? currentPlan.price : 'Sandbox Pass'}</span>
                </button>

                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => handleProcessPayment('google_pay')}
                  className="py-2.5 px-4 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-xl text-slate-900 font-semibold text-xs transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <span className="font-bold text-blue-600">G Pay</span>
                  <span className="text-slate-500">· {stripeLiveConfigured ? currentPlan.price : 'Sandbox Pass'}</span>
                </button>
              </div>

              <div className="relative flex items-center justify-center">
                <div className="border-t border-slate-200 w-full" />
                <span className="bg-white px-3 text-[11px] uppercase tracking-wider text-slate-500 font-semibold absolute">
                  {stripeLiveConfigured ? 'Or Continue via Stripe Checkout' : 'Or Issue Sandbox Evaluation Pass'}
                </span>
              </div>

              {/* Credit Card Form */}
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-700 font-medium">Card Information</span>
                  <div className="flex items-center gap-1.5 text-slate-500 text-[11px]">
                    <Lock className="w-3 h-3 text-emerald-600" />
                    <span>256-bit SSL Encrypted</span>
                  </div>
                </div>

                <div className="space-y-2">
                  <input
                    type="text"
                    value={cardNumber}
                    onChange={(e) => setCardNumber(e.target.value)}
                    placeholder="Card Number"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 font-mono text-xs focus:ring-1 focus:ring-emerald-500 focus:outline-none"
                  />
                  
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={cardExpiry}
                      onChange={(e) => setCardExpiry(e.target.value)}
                      placeholder="MM / YY"
                      className="px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 font-mono text-xs focus:ring-1 focus:ring-emerald-500 focus:outline-none"
                    />
                    <input
                      type="text"
                      value={cardCvc}
                      onChange={(e) => setCardCvc(e.target.value)}
                      placeholder="CVC"
                      className="px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 font-mono text-xs focus:ring-1 focus:ring-emerald-500 focus:outline-none"
                    />
                  </div>

                  <input
                    type="text"
                    value={cardHolder}
                    onChange={(e) => setCardHolder(e.target.value)}
                    placeholder="Name on Card"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 text-xs focus:ring-1 focus:ring-emerald-500 focus:outline-none"
                  />
                </div>

                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => handleProcessPayment('card')}
                  className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isProcessing ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Processing Payment...</span>
                    </>
                  ) : (
                    <>
                      <Lock className="w-3.5 h-3.5 stroke-[2.5]" />
                      <span>Pay {currentPlan.price} &amp; Unlock Device</span>
                    </>
                  )}
                </button>
              </div>

              {/* Startup Toggle & Dismiss */}
              <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
                <label className="flex items-center gap-2 text-slate-600 cursor-pointer hover:text-slate-900">
                  <input
                    type="checkbox"
                    checked={autoShowStartup}
                    onChange={(e) => handleToggleAutoStartup(e.target.checked)}
                    className="w-4 h-4 rounded bg-white border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                  />
                  <span>Show payment prompt at app startup</span>
                </label>

                <button
                  type="button"
                  onClick={onClose}
                  className="text-slate-600 hover:text-slate-900 px-3 py-1.5 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  Dismiss / Continue
                </button>
              </div>

            </div>
          )}
        </div>

      </div>
    </div>
  );
};
