export type ResizeMode = 'width' | 'cover' | 'inside';

export interface SavedImageRecord {
  id: string;
  filename: string;
  sourceUrl: string;
  mode: ResizeMode;
  targetSize?: number;
  quality: number;
  backgroundRemoved?: boolean;
  originalWidth: number;
  originalHeight: number;
  originalFormat: string;
  originalBytes: number;
  width: number;
  height: number;
  webpBytes: number;
  savingsPercent: number;
  urlPath: string;
  previewDataUri?: string;
  createdAt: string;
}

export interface StorageStats {
  totalFiles: number;
  totalOriginalBytes: number;
  totalWebpBytes: number;
  totalSavedBytes: number;
}

export interface BatchResultItem {
  url: string;
  ok: boolean;
  item?: SavedImageRecord;
  error?: string;
}

export interface BinaryInspectorData {
  id: string;
  filename: string;
  byteLength: number;
  mimeType: string;
  base64: string;
  dataUri: string;
  hex: string;
  binaryBits: string;
  rawText: string;
  byteArray: string;
  bitsTruncated: boolean;
}

export type OutputFormat = 'webp' | 'jpeg' | 'png' | 'avif';

export interface ApiKeyRecord {
  id: string;
  name: string;
  allowedOrigin?: string;
  prefix: string;
  createdAt: string;
  lastUsedAt?: string;
  usageCount: number;
}

export interface CreatedApiKeyResponse {
  key: string;
  record: ApiKeyRecord;
}

export interface ApiKeyListResponse {
  keys: ApiKeyRecord[];
  hasEnvKey: boolean;
}

export interface ImageRecognition {
  title: string;
  category: string;
  description: string;
  tags: string[];
}

export interface AnalyzedImageJson {
  filename: string;
  sourceUrl: string;
  width: number;
  height: number;
  byteLength: number;
  mimeType: string;
  backgroundRemoved: boolean;
  trimmed: boolean;
  recognition: ImageRecognition;
  binaryBits: string;
  hex: string;
  byteArray: number[];
  base64: string;
  dataUri: string;
  createdAt: string;
}
