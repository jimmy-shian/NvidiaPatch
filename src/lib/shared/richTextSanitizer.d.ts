// AUTO-SYNCED FROM shared/yesolve-web-kit/richTextSanitizer.d.ts - DO NOT EDIT DIRECTLY.
// Run `node shared/sync-shared.mjs --app NvidiaPatch` (or `node ../shared/sync-shared.mjs --app NvidiaPatch`) to sync.

export interface RichStyleTheme {
  scopeClass?: string;
  h1Color?: string;
  h2Color?: string;
  h3Color?: string;
  strongColor?: string;
  codeColor?: string;
  blockquoteBorder?: string;
  blockquoteBg?: string;
  blockquoteColor?: string;
  linkColor?: string;
}

export declare const ALLOWED_HTML_TAGS: Set<string>;
export declare const ALLOWED_STYLE_PROPS: Set<string>;
export declare const DEFAULT_RICH_STYLE_THEME: Readonly<Required<RichStyleTheme>>;
export declare const RICH_STYLE_CSS: string;

export declare function isAllowedUrl(raw?: string | null): boolean;
export declare function escapeHtmlText(str?: string | null): string;
export declare function sanitizeInlineStyle(rawStyle?: string | null): string;
export declare function sanitizeRichHtml(dirtyHtml?: string | null): string;
export declare function applyInlineMarkdown(text?: string | null): string;
export declare function renderRichTitleHtml(raw?: string | null): string;
export declare function renderRichAnnouncementHtml(raw?: string | null): string;
export declare function buildRichStyleCss(theme?: RichStyleTheme): string;
