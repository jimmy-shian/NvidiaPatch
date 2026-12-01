// AUTO-SYNCED FROM shared/yesolve-web-kit/studioAnnouncements.d.ts - DO NOT EDIT DIRECTLY.
// Run `node shared/sync-shared.mjs --app NvidiaPatch` (or `node ../shared/sync-shared.mjs --app NvidiaPatch`) to sync.

export interface StudioAnnouncement {
  id: string;
  apps?: string[];
  enabled?: boolean;
  start_at?: string;
  end_at?: string;
  frequency?: 'once' | 'daily' | 'always' | string;
  dismissible?: boolean;
  tag?: string;
  title?: string;
  message?: string;
  cta_text?: string;
  cta_url?: string;
}

export interface AnnouncementsPayload {
  announcements?: StudioAnnouncement[];
}

export interface AnnouncementStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface AnnouncementStorageOptions {
  seenIdsKey?: string;
  dailyLastKey?: string;
  storage?: AnnouncementStorageLike | null;
  now?: Date | number;
}

export interface AnnouncementEligibilityOptions extends AnnouncementStorageOptions {}

export interface FetchAnnouncementsOptions {
  url?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export interface FetchEligibleAnnouncementOptions
  extends FetchAnnouncementsOptions,
    AnnouncementEligibilityOptions {}

export declare const STUDIO_ANNOUNCEMENTS_URL: string;
export declare const DEFAULT_ANNOUNCEMENT_STORAGE_KEYS: Readonly<{
  seenIds: string;
  dailyLast: string;
}>;
export declare const DEFAULT_ANNOUNCEMENT_TIMEOUT_MS: number;

export declare function localDateKey(now?: Date | number): string;
export declare function isEligible(
  appId: string,
  item: StudioAnnouncement | null | undefined,
  options?: AnnouncementEligibilityOptions,
): boolean;
export declare function markDismissed(
  item: StudioAnnouncement | null | undefined,
  options?: AnnouncementStorageOptions,
): void;
export declare function findEligibleAnnouncement(
  appId: string,
  list: readonly StudioAnnouncement[] | null | undefined,
  options?: AnnouncementEligibilityOptions,
): StudioAnnouncement | null;
export declare function fetchStudioAnnouncements(
  options?: FetchAnnouncementsOptions,
): Promise<StudioAnnouncement[]>;
export declare function fetchEligibleAnnouncement(
  appId: string,
  options?: FetchEligibleAnnouncementOptions,
): Promise<StudioAnnouncement | null>;
