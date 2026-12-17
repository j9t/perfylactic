export type Severity = 'error' | 'warning' | 'notice';

export type Encoding = 'gzip' | 'br' | 'zstd';

export type Kind = 'html' | 'css' | 'js' | 'json' | 'svg' | 'xml' | 'text' | 'font' | 'image' | 'media' | 'other';

export type CompressedSizes = Partial<Record<Encoding, number>>;

export interface ResourceBytes {
  transfer?: number;
  decoded?: number;
  text?: number;
  minified?: number;
  compressed?: {
    original: CompressedSizes;
    minified?: CompressedSizes;
  };
  minifyError?: string;
  best?: number;
  potential?: number;
}

export interface Referrer {
  url: string;
  via: string;
}

export interface Resource {
  url: string;
  urlFinal?: string;
  kind: Kind;
  format?: string;
  mimeType?: string;
  status?: number;
  httpVersion?: string;
  encoding?: string | null;
  headers?: Record<string, string | string[] | undefined>;
  duration?: number;
  firstParty: boolean;
  referrers: Referrer[];
  redirects?: { url: string; status: number }[];
  module?: true;
  inline?: true;
  label?: string;
  bytes?: ResourceBytes;
  error?: string;
  /** The resource kept for the same URL after redirects, which carries the figures; only `requests` reports on this one */
  sameAs?: string;
}

export interface SkippedResource {
  url: string;
  reason: string;
  firstParty: boolean;
  referrers: Referrer[];
  alternative?: true;
}

export interface Finding {
  check: string;
  severity: Severity;
  url: string;
  label?: string;
  firstParty: boolean;
  message: string;
  savings?: number;
  details?: Record<string, unknown>;
}

export interface Tally {
  resources: number;
  transfer: number;
  decoded: number;
  potential: number;
}

export interface Summary extends Tally {
  failed: number;
  skipped: number;
  firstParty: Tally;
  thirdParty: Tally;
  conditional: Tally;
  kinds: Partial<Record<Kind, Tally>>;
  findings: Record<Severity, number>;
}

export interface Viewport {
  width: number;
  height: number;
  deviceScaleFactor: number;
}

export interface Report {
  url: string;
  urlFinal: string;
  date: string;
  duration: number;
  tool: { name: string; version: string };
  referenceEncoding: Encoding;
  mode: 'static' | 'browser';
  viewport?: Viewport;
  thresholds: Thresholds;
  summary: Summary;
  findings: Finding[];
  resources: Resource[];
  skipped: SkippedResource[];
  checkErrors?: { check: string; url?: string; message: string }[];
}

export interface FetchResult {
  url: string;
  urlFinal: string;
  status?: number;
  httpVersion?: string;
  headers?: Record<string, string | string[] | undefined>;
  encoding?: string | null;
  redirects: { url: string; status: number }[];
  wire?: Uint8Array;
  body?: Uint8Array;
  duration?: number;
  error?: string;
}

export interface Thresholds {
  minSavings: number;
  minSavingsRatio: number;
  compressMinSize: number;
  versionedMaxAge: number;
  modernImageMinSize: number;
}

export interface CheckContext {
  page: Resource;
  urlPage: string;
  resources: Resource[];
  options: ResolvedOptions;
  thresholds: Thresholds;
  referenceEncoding: Encoding;
  body(resource: Resource): Uint8Array | undefined;
  text(resource: Resource): string | undefined;
  fetch(url: string, options?: { hint?: Kind }): Promise<FetchResult>;
  isSignificant(savings: number, whole: number): boolean;
}

export interface CheckFinding {
  severity?: Severity;
  message: string;
  savings?: number;
  details?: Record<string, unknown>;
  /** The resource the finding is about, for page checks */
  resource?: Resource;
  /** A URL the finding is about when there’s no resource, like an origin */
  url?: string;
  firstParty?: boolean;
}

type CheckResult = CheckFinding | CheckFinding[] | undefined | void;

export interface Check {
  id: string;
  description?: string;
  resource?(resource: Resource, context: CheckContext): CheckResult | Promise<CheckResult>;
  page?(context: CheckContext): CheckResult | Promise<CheckResult>;
}

export type Minifier = (text: string, context: { module?: boolean; url?: string }) => string | Promise<string>;

export interface Options {
  checks?: Check[];
  only?: string[];
  skip?: string[];
  thirdParty?: boolean;
  firstPartyHosts?: string[];
  headers?: Record<string, string>;
  userAgent?: string;
  timeout?: number;
  concurrency?: number;
  maxResources?: number;
  maxBytes?: number;
  referenceEncoding?: Encoding;
  minifiers?: Partial<Record<'html' | 'html-fragment' | 'css' | 'css-declarations' | 'js' | 'json' | 'svg', Minifier>>;
  thresholds?: Partial<Thresholds>;
  browser?: boolean;
  viewport?: Viewport;
}

export interface ResolvedOptions extends Required<Omit<Options, 'thresholds'>> {
  thresholds: Thresholds;
}

export declare const SEVERITIES: Severity[];

export declare const DEFAULT_OPTIONS: Required<Options>;

export declare const DEFAULT_THRESHOLDS: Thresholds;

export declare const builtInChecks: Check[];

export declare function analyze(url: string, options?: Options): Promise<Report>;