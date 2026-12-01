// AUTO-SYNCED FROM shared/yesolve-web-kit/adBypass.d.ts - DO NOT EDIT DIRECTLY.
// Run `node shared/sync-shared.mjs --app NvidiaPatch` (or `node ../shared/sync-shared.mjs --app NvidiaPatch`) to sync.

export interface AdResetConfig {
  token?: string;
}

export interface AdBypassStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface AdBypassStorageOptions {
  bypassKey?: string;
  resetTokenKey?: string;
  storage?: AdBypassStorageLike | null;
}

export interface AdBypassBackdoorOptions extends AdBypassStorageOptions {
  windowMs?: number;
  requiredClicks?: number;
  persistBypass?: boolean;
  now?: () => number;
  onTrigger?: () => void;
}

export interface AdBypassBackdoor {
  recordClick(nowMs?: number): boolean;
  reset(): void;
  getClickCount(nowMs?: number): number;
}

export declare const DEFAULT_AD_BYPASS_KEY: string;
export declare const DEFAULT_AD_BYPASS_RESET_TOKEN_KEY: string;
export declare const DEFAULT_BACKDOOR_WINDOW_MS: number;
export declare const DEFAULT_BACKDOOR_CLICKS: number;

export declare function extractResetToken(tokenOrConfig?: string | AdResetConfig | null): string;
export declare function syncAdBypassResetToken(
  tokenOrConfig?: string | AdResetConfig | null,
  options?: AdBypassStorageOptions,
): boolean;
export declare function isAdBypassed(options?: AdBypassStorageOptions): boolean;
export declare function setAdBypassed(bypassed: boolean, options?: AdBypassStorageOptions): void;
export declare function resolveAdBypass(
  tokenOrConfig?: string | AdResetConfig | null,
  options?: AdBypassStorageOptions,
): boolean;
export declare function createAdBypassBackdoor(options?: AdBypassBackdoorOptions): AdBypassBackdoor;
