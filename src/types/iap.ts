export type IapPlanTier = 'pay_per_device' | 'multi_pack' | 'enterprise_fleet' | 'unlimited';

export interface IapPlan {
  id: string;
  tier: IapPlanTier;
  name: string;
  tagline: string;
  price: string;
  pricePerPhone: string;
  period: string; // e.g., '1 Phone Pass' or 'Credit Pack'
  deviceCredits: number | 'unlimited';
  badge?: string;
  popular?: boolean;
  features: string[];
  limits: {
    dailyStagings: number | 'unlimited';
    speedTier: 'standard' | 'instant';
    customRules: boolean;
    zeroTouchExport: boolean;
    daemonService: boolean;
  };
}

export type IapPaymentMethod = 'card' | 'google_pay' | 'apple_pay' | 'stripe';

export interface IapTransactionReceipt {
  orderId: string;
  purchaseToken: string;
  tier: IapPlanTier;
  planName: string;
  price: string;
  creditsGranted: number | 'unlimited';
  purchaseDate: string;
  paymentMethod: IapPaymentMethod;
  isSandbox: boolean;
  cardBrand?: string;
  cardLast4?: string;
  receiptUrl?: string;
}

export interface IapUserState {
  currentTier: IapPlanTier;
  activePlanId: string;
  availablePhoneCredits: number;
  totalPhonesProvisioned: number;
  isUnlimited: boolean;
  receipt?: IapTransactionReceipt;
  autoShowOnStartup: boolean;
  hasSeenStartupOffer: boolean;
  purchaseHistory: IapTransactionReceipt[];
  isVipTrial?: boolean;
  vipTrialTargetName?: string;
  vipTrialKeyRedeemed?: string;
  vipTrialInitialCredits?: number;
  vipTrialExpired?: boolean;
  signedLicenseClaims?: {
    org: string;
    jti: string;
    issuerKid: string;
    trustedSource: string;
    verifiedAt: string;
    exp?: string;
    benchId?: string;
  };
}
