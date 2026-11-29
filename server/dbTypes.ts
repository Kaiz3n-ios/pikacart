import type { AdminOverviewData, AuthUser } from '../src/types.ts';

export interface PikaCartDb {
  healthCheck: () => Promise<boolean>;
  close: () => Promise<void> | void;
  getSetting: (key: string) => Promise<string | null>;
  setSetting: (key: string, value: string) => Promise<void>;
  setSettingIfMissing: (key: string, value: string) => Promise<boolean>;
  createUser: (user: {
    id: string;
    email: string;
    name: string;
    passwordHash: string;
    role?: 'customer' | 'admin';
  }) => Promise<AuthUser>;
  findUserByEmail: (
    email: string
  ) => Promise<(AuthUser & { passwordHash: string }) | null>;
  findUserById: (id: string) => Promise<AuthUser | null>;
  saveUserPlan: (plan: {
    id: string;
    userId: string;
    name: string;
    configJson: string;
    mealsJson: string;
    savingsSummary: string;
    cartJson: string;
    manualQtyIdsJson: string;
  }) => Promise<boolean>;
  listUserPlans: (userId: string) => Promise<
    Array<{
      id: string;
      name: string;
      savedAt: string;
      configJson: string;
      mealsJson: string;
      savingsSummary: string;
      cartJson: string;
      manualQtyIdsJson: string;
    }>
  >;
  deleteUserPlan: (userId: string, planId: string) => Promise<boolean>;
  getUserPantry: (userId: string) => Promise<number[]>;
  setUserPantry: (userId: string, catalogIds: number[]) => Promise<void>;
  recordAnalyticsEvent: (event: {
    id: string;
    eventType: string;
    sessionId?: string;
    userId?: string;
    payloadJson?: string;
  }) => Promise<void>;
  recordReferralClick: (click: {
    id: string;
    referralCode: string;
    basketTotalKes: number;
    itemsCount: number;
    deliveryZone: string;
  }) => Promise<void>;
  confirmReferralOrder: (
    referralCode: string,
    orderId: string,
    orderTotalKes: number,
    commissionRate?: number
  ) => Promise<boolean>;
  upsertCatalogOverride: (override: {
    catalogId: number;
    livePrice: number;
    inStock: boolean;
    syncedAt: string;
  }) => Promise<void>;
  getCatalogOverrides: () => Promise<
    Map<number, { livePrice: number; inStock: boolean; syncedAt: string }>
  >;
  getAdminOverview: (totalCatalogCount: number) => Promise<AdminOverviewData>;
}
