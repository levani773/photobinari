import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { Request, Response } from 'express';
import sharp from 'sharp';
import { GoogleGenAI } from '@google/genai';

type ResizeMode = 'width' | 'cover' | 'inside';

interface SavedImageRecord {
  id: string;
  filename: string;
  sourceUrl: string;
  mode: ResizeMode;
  targetSize: number;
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

interface ImageRecognition {
  title: string;
  category: string;
  description: string;
  tags: string[];
}

type OutputFormat = 'webp' | 'jpeg' | 'png' | 'avif';

interface StoredApiKey {
  id: string;
  name: string;
  allowedOrigin?: string;
  prefix: string;
  keyHash: string;
  createdAt: string;
  lastUsedAt?: string;
  usageCount: number;
}

interface PublicApiKey {
  id: string;
  name: string;
  allowedOrigin?: string;
  prefix: string;
  createdAt: string;
  lastUsedAt?: string;
  usageCount: number;
}

const PORT = Number(process.env.PORT) || 3000;
const IS_SERVERLESS =
  process.env.NETLIFY === 'true' || Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME);
const STORAGE_ROOT = process.env.STORAGE_ROOT
  ? path.resolve(process.env.STORAGE_ROOT)
  : IS_SERVERLESS
    ? path.join(os.tmpdir(), 'webp-converter-storage')
    : path.resolve(process.cwd(), 'storage');
const WEBP_DIR = path.join(STORAGE_ROOT, 'webp');
const INDEX_FILE = path.join(STORAGE_ROOT, 'index.json');
const API_KEYS_FILE = path.join(STORAGE_ROOT, 'api-keys.json');
const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024; // 20 MB
const API_KEY_PREFIX = 'webp_sk_';
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 120;

let indexWriteChain: Promise<void> = Promise.resolve();
let apiKeysWriteChain: Promise<void> = Promise.resolve();
const apiRateLimits = new Map<string, { count: number; resetAt: number }>();
let geminiClientInstance: GoogleGenAI | null = null;
let geminiClientKey = '';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim() || '';
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY არ არის მითითებული. შეამოწმეთ Settings > Secrets პანელი.'
    );
  }
  if (!geminiClientInstance || geminiClientKey !== apiKey) {
    geminiClientKey = apiKey;
    geminiClientInstance = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return geminiClientInstance;
}

function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
}

function safeCompareHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function resolveSafeWebpPath(filename: string): string | null {
  const base = path.basename(filename);
  if (!/^[a-zA-Z0-9_-]+\.webp$/.test(base)) return null;
  const resolved = path.resolve(WEBP_DIR, base);
  if (!resolved.startsWith(WEBP_DIR + path.sep)) return null;
  return resolved;
}

async function ensureStorageReady(): Promise<void> {
  await fs.mkdir(WEBP_DIR, { recursive: true });
  try {
    await fs.access(INDEX_FILE);
  } catch {
    await fs.writeFile(INDEX_FILE, '[]', 'utf-8');
  }
  try {
    await fs.access(API_KEYS_FILE);
  } catch {
    await fs.writeFile(API_KEYS_FILE, '[]', 'utf-8');
  }
}

async function readApiKeys(): Promise<StoredApiKey[]> {
  await ensureStorageReady();
  try {
    const raw = await fs.readFile(API_KEYS_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (k): k is StoredApiKey =>
        Boolean(k) &&
        typeof k.id === 'string' &&
        typeof k.name === 'string' &&
        typeof k.prefix === 'string' &&
        typeof k.keyHash === 'string' &&
        /^[0-9a-f]{64}$/i.test(k.keyHash)
    );
  } catch {
    return [];
  }
}

function enqueueApiKeysUpdate(
  updater: (items: StoredApiKey[]) => StoredApiKey[]
): Promise<StoredApiKey[]> {
  const nextPromise = apiKeysWriteChain.then(async () => {
    const current = await readApiKeys();
    const updated = updater(current);
    await fs.writeFile(API_KEYS_FILE, JSON.stringify(updated, null, 2), 'utf-8');
    return updated;
  });
  apiKeysWriteChain = nextPromise.then(
    () => undefined,
    () => undefined
  );
  return nextPromise;
}

function normalizeAllowedOrigin(raw: unknown): { origin: string; hostname: string } | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('მიუთითეთ სწორი საიტის მისამართი (მაგ. https://example.ge)');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('საიტის მისამართი უნდა იწყებოდეს https:// ან http://-ით');
  }
  if (!parsed.hostname || (!parsed.hostname.includes('.') && parsed.hostname !== 'localhost')) {
    throw new Error('მიუთითეთ სრული დომენი (მაგ. https://example.ge)');
  }

  return { origin: parsed.origin, hostname: parsed.hostname };
}

function getRequestHostOrigin(req: Request): string {
  const proto = String(req.header('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.header('x-forwarded-host') || req.header('host') || '').split(',')[0].trim();
  if (!host) return '';
  return `${proto}://${host}`;
}

function toPublicApiKey(k: StoredApiKey): PublicApiKey {
  return {
    id: k.id,
    name: k.name,
    allowedOrigin: k.allowedOrigin,
    prefix: k.prefix,
    createdAt: k.createdAt,
    lastUsedAt: k.lastUsedAt,
    usageCount: k.usageCount || 0,
  };
}

function extractApiKeyFromRequest(req: Request): string {
  const headerKey = req.header('x-api-key');
  if (typeof headerKey === 'string' && headerKey.trim()) {
    return headerKey.trim();
  }
  const authHeader = req.header('authorization');
  if (typeof authHeader === 'string') {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match && match[1].trim()) {
      return match[1].trim();
    }
  }
  return '';
}

function checkRateLimit(bucketId: string): boolean {
  const now = Date.now();
  const entry = apiRateLimits.get(bucketId);
  if (!entry || now >= entry.resetAt) {
    apiRateLimits.set(bucketId, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return true;
  }
  if (entry.count >= RATE_LIMIT_MAX_REQUESTS) {
    return false;
  }
  entry.count += 1;
  return true;
}

function normalizeOutputFormat(raw: unknown): OutputFormat {
  const val = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (val === 'jpg' || val === 'jpeg') return 'jpeg';
  if (val === 'png') return 'png';
  if (val === 'avif') return 'avif';
  return 'webp';
}

function getFormatMeta(format: OutputFormat): { mimeType: string; ext: string } {
  switch (format) {
    case 'jpeg':
      return { mimeType: 'image/jpeg', ext: 'jpg' };
    case 'png':
      return { mimeType: 'image/png', ext: 'png' };
    case 'avif':
      return { mimeType: 'image/avif', ext: 'avif' };
    default:
      return { mimeType: 'image/webp', ext: 'webp' };
  }
}

function parseBoolParam(raw: unknown, defaultValue = false): boolean {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'string') {
    const v = raw.trim().toLowerCase();
    if (v === 'true' || v === '1' || v === 'yes') return true;
    if (v === 'false' || v === '0' || v === 'no') return false;
  }
  return defaultValue;
}

function normalizeApiDimension(raw: unknown, fallback?: number): number | undefined {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(2000, Math.max(16, Math.round(num)));
}

async function readIndex(): Promise<SavedImageRecord[]> {
  await ensureStorageReady();
  try {
    const raw = await fs.readFile(INDEX_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Filter out any entries whose file no longer exists on disk
    const existing: SavedImageRecord[] = [];
    for (const item of parsed) {
      if (item && typeof item.filename === 'string' && /^[a-zA-Z0-9_-]+\.webp$/.test(item.filename)) {
        const filePath = path.join(WEBP_DIR, item.filename);
        if (fsSync.existsSync(filePath)) {
          existing.push(item as SavedImageRecord);
        }
      }
    }
    return existing;
  } catch {
    return [];
  }
}

function enqueueIndexUpdate(updater: (items: SavedImageRecord[]) => SavedImageRecord[]): Promise<SavedImageRecord[]> {
  const nextPromise = indexWriteChain.then(async () => {
    const current = await readIndex();
    const updated = updater(current);
    await fs.writeFile(INDEX_FILE, JSON.stringify(updated, null, 2), 'utf-8');
    return updated;
  });
  indexWriteChain = nextPromise.then(
    () => undefined,
    () => undefined
  );
  return nextPromise;
}

function isPrivateIp(ip: string): boolean {
  const cleanIp = ip.toLowerCase();
  if (net.isIPv4(cleanIp)) {
    const parts = cleanIp.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(cleanIp)) {
    if (cleanIp === '::' || cleanIp === '::1') return true;
    if (cleanIp.startsWith('fc') || cleanIp.startsWith('fd')) return true;
    if (cleanIp.startsWith('fe80:')) return true;
    if (cleanIp.startsWith('::ffff:')) {
      return isPrivateIp(cleanIp.slice(7));
    }
    return false;
  }
  return true;
}

async function assertSafeExternalUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('მიუთითეთ სწორი URL მისამართი (მაგ. https://example.com/photo.jpg)');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('მხარდაჭერილია მხოლოდ http:// ან https:// ბმულები');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('ლოკალური მისამართების გამოყენება დაუშვებელია');
  }

  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname)) {
      throw new Error('შიდა ქსელის IP მისამართები დაბლოკილია');
    }
    return parsed;
  }

  try {
    const addresses = await dns.lookup(hostname, { all: true });
    if (addresses.length === 0) {
      throw new Error('დომენის მისამართი ვერ მოიძებნა');
    }
    for (const addr of addresses) {
      if (isPrivateIp(addr.address)) {
        throw new Error('დომენი მიუთითებს დაცულ შიდა ქსელზე');
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('დომენი')) {
      throw err;
    }
    throw new Error('ბმულის დომენთან დაკავშირება ვერ მოხერხდა');
  }

  return parsed;
}

async function generateSampleImageBuffer(): Promise<Buffer> {
  const svg = `
    <svg width="1200" height="800" viewBox="0 0 1200 800" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#0F172A"/>
          <stop offset="55%" stop-color="#1D4ED8"/>
          <stop offset="100%" stop-color="#38BDF8"/>
        </linearGradient>
        <linearGradient id="sun" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#FDE68A"/>
          <stop offset="100%" stop-color="#F59E0B"/>
        </linearGradient>
      </defs>
      <rect width="1200" height="800" fill="url(#sky)"/>
      <circle cx="880" cy="230" r="110" fill="url(#sun)" opacity="0.95"/>
      <path d="M0 560 L260 360 L510 520 L770 310 L1030 490 L1200 410 L1200 800 L0 800 Z" fill="#1E293B" opacity="0.85"/>
      <path d="M0 640 L340 460 L650 610 L920 440 L1200 580 L1200 800 L0 800 Z" fill="#0F172A"/>
      <rect x="72" y="72" width="320" height="64" rx="12" fill="#FFFFFF" fill-opacity="0.14"/>
      <text x="100" y="114" fill="#FFFFFF" font-family="sans-serif" font-size="26" font-weight="700">1200 × 800 SAMPLE</text>
    </svg>
  `;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

function sanitizePrefixFromUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl, 'http://localhost');
    const base = path.basename(parsed.pathname, path.extname(parsed.pathname));
    const cleaned = base.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
    return cleaned || 'image';
  } catch {
    return 'image';
  }
}

function sanitizePrefixFromName(rawName: string | undefined, fallback = 'json_image'): string {
  if (!rawName || typeof rawName !== 'string') return fallback;
  const base = path.basename(rawName.trim(), path.extname(rawName.trim()));
  const cleaned = base
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 24);
  return cleaned || fallback;
}

async function fetchExternalImageBuffer(parsedUrl: URL): Promise<Buffer> {
  const response = await fetch(parsedUrl.toString(), {
    headers: {
      'User-Agent': 'WebP-250-Converter/1.0 (+https://webp.local)',
      Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    throw new Error(`სურათის ჩამოტვირთვა ვერ მოხერხდა (HTTP ${response.status})`);
  }

  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const declaredSize = Number(contentLengthHeader);
    if (Number.isFinite(declaredSize) && declaredSize > MAX_DOWNLOAD_BYTES) {
      throw new Error('სურათის ზომა აღემატება დაშვებულ 20 MB ლიმიტს');
    }
  }

  const arrayBuffer = await response.arrayBuffer();
  if (arrayBuffer.byteLength === 0) {
    throw new Error('მითითებული ბმულიდან ცარიელი პასუხი დაბრუნდა');
  }
  if (arrayBuffer.byteLength > MAX_DOWNLOAD_BYTES) {
    throw new Error('სურათის ზომა აღემატება დაშვებულ 20 MB ლიმიტს');
  }

  return Buffer.from(arrayBuffer);
}

async function removeBackgroundBuffer(
  inputBuffer: Buffer,
  tolerance = 32,
  trimEmpty = true
): Promise<Buffer> {
  // Normalize orientation and cap working size at 1200px for fast, accurate mask generation
  const { data, info } = await sharp(inputBuffer)
    .rotate()
    .resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const width = info.width;
  const height = info.height;
  const total = width * height;
  if (total === 0) return inputBuffer;

  // Sample border pixels to find dominant background color (median RGB)
  const borderR: number[] = [];
  const borderG: number[] = [];
  const borderB: number[] = [];

  for (let x = 0; x < width; x++) {
    const topIdx = x * 4;
    const botIdx = ((height - 1) * width + x) * 4;
    borderR.push(data[topIdx], data[botIdx]);
    borderG.push(data[topIdx + 1], data[botIdx + 1]);
    borderB.push(data[topIdx + 2], data[botIdx + 2]);
  }
  for (let y = 1; y < height - 1; y++) {
    const leftIdx = (y * width) * 4;
    const rightIdx = (y * width + (width - 1)) * 4;
    borderR.push(data[leftIdx], data[rightIdx]);
    borderG.push(data[leftIdx + 1], data[rightIdx + 1]);
    borderB.push(data[leftIdx + 2], data[rightIdx + 2]);
  }

  borderR.sort((a, b) => a - b);
  borderG.sort((a, b) => a - b);
  borderB.sort((a, b) => a - b);
  const mid = Math.floor(borderR.length / 2);
  const bgR = borderR[mid];
  const bgG = borderG[mid];
  const bgB = borderB[mid];

  const tol = Math.min(95, Math.max(8, tolerance));
  const maxBgDistSq = (tol * 1.45) * (tol * 1.45) * 3;
  const seedDistSq = (tol * 1.15) * (tol * 1.15) * 3;
  const stepMax = Math.max(18, tol * 0.75);
  const stepDistSq = stepMax * stepMax * 3;

  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const trySeed = (idx: number) => {
    if (visited[idx]) return;
    const p = idx * 4;
    if (data[p + 3] < 20) {
      visited[idx] = 1;
      queue[tail++] = idx;
      return;
    }
    const dr = data[p] - bgR;
    const dg = data[p + 1] - bgG;
    const db = data[p + 2] - bgB;
    if (dr * dr + dg * dg + db * db <= seedDistSq) {
      visited[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < width; x++) {
    trySeed(x);
    trySeed((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y++) {
    trySeed(y * width);
    trySeed(y * width + (width - 1));
  }

  while (head < tail) {
    const curr = queue[head++];
    const cx = curr % width;
    const cy = (curr - cx) / width;
    const cp = curr * 4;
    const cr = data[cp];
    const cg = data[cp + 1];
    const cb = data[cp + 2];

    const checkNeighbor = (nIdx: number) => {
      if (visited[nIdx]) return;
      const np = nIdx * 4;
      if (data[np + 3] < 20) {
        visited[nIdx] = 1;
        queue[tail++] = nIdx;
        return;
      }
      const nr = data[np];
      const ng = data[np + 1];
      const nb = data[np + 2];

      const bdr = nr - bgR;
      const bdg = ng - bgG;
      const bdb = nb - bgB;
      if (bdr * bdr + bdg * bdg + bdb * bdb > maxBgDistSq) return;

      const sdr = nr - cr;
      const sdg = ng - cg;
      const sdb = nb - cb;
      if (sdr * sdr + sdg * sdg + sdb * sdb > stepDistSq) return;

      visited[nIdx] = 1;
      queue[tail++] = nIdx;
    };

    if (cx > 0) checkNeighbor(curr - 1);
    if (cx < width - 1) checkNeighbor(curr + 1);
    if (cy > 0) checkNeighbor(curr - width);
    if (cy < height - 1) checkNeighbor(curr + width);
  }

  // Zero out RGB and alpha on flooded background pixels so WebP compresses empty regions maximally
  for (let i = 0; i < total; i++) {
    if (visited[i]) {
      const p = i * 4;
      data[p] = 0;
      data[p + 1] = 0;
      data[p + 2] = 0;
      data[p + 3] = 0;
    }
  }

  // Soft anti-aliased edge feathering on 1px boundary around removed background
  const featherRange = tol + 28;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = y * width + x;
      if (visited[idx]) continue;

      const hasTransparentNeighbor =
        visited[idx - 1] ||
        visited[idx + 1] ||
        visited[idx - width] ||
        visited[idx + width];

      if (!hasTransparentNeighbor) continue;

      const p = idx * 4;
      const dr = data[p] - bgR;
      const dg = data[p + 1] - bgG;
      const db = data[p + 2] - bgB;
      const dist = Math.sqrt((dr * dr + dg * dg + db * db) / 3);

      if (dist < featherRange) {
        const factor = Math.min(1, Math.max(0.18, (dist - tol * 0.5) / (featherRange - tol * 0.5)));
        data[p + 3] = Math.round(data[p + 3] * factor);
      }
    }
  }

  let pipeline = sharp(data, {
    raw: {
      width,
      height,
      channels: 4,
    },
  });

  if (trimEmpty) {
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;

    for (let y = 0; y < height; y++) {
      const rowOffset = y * width;
      for (let x = 0; x < width; x++) {
        const alpha = data[(rowOffset + x) * 4 + 3];
        if (alpha > 8) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (minX <= maxX && minY <= maxY) {
      const cropW = maxX - minX + 1;
      const cropH = maxY - minY + 1;
      if (minX > 0 || minY > 0 || cropW < width || cropH < height) {
        pipeline = pipeline.extract({
          left: minX,
          top: minY,
          width: cropW,
          height: cropH,
        });
      }
    }
  }

  return pipeline.png().toBuffer();
}

async function processAndSaveImage(params: {
  sourceUrl: string;
  inputBuffer: Buffer;
  mode: ResizeMode;
  targetSize: number;
  quality: number;
  skipResize?: boolean;
  removeBg?: boolean;
  bgTolerance?: number;
  trimEmpty?: boolean;
}): Promise<SavedImageRecord> {
  await ensureStorageReady();

  const {
    sourceUrl,
    inputBuffer,
    mode,
    targetSize,
    quality,
    skipResize = false,
    removeBg = false,
    bgTolerance = 32,
    trimEmpty = false,
  } = params;
  const originalBytes = inputBuffer.byteLength;

  const metadata = await sharp(inputBuffer).metadata().catch(() => {
    throw new Error('მონაცემები არ შეიცავს ვალიდურ სურათს ან ფორმატი მხარდაჭერილი არ არის');
  });

  if (!metadata.width || !metadata.height) {
    throw new Error('სურათის ზომების წაკითხვა ვერ მოხერხდა');
  }

  const workingBuffer = removeBg
    ? await removeBackgroundBuffer(inputBuffer, bgTolerance, trimEmpty)
    : inputBuffer;

  let webpBuffer: Buffer;
  let finalWidth = metadata.width;
  let finalHeight = metadata.height;

  const alphaQuality = Math.min(85, quality);

  if (skipResize && !removeBg) {
    if (metadata.format === 'webp') {
      webpBuffer = workingBuffer;
    } else {
      const converted = await sharp(workingBuffer)
        .rotate()
        .webp({ quality, alphaQuality, effort: 6 })
        .toBuffer({ resolveWithObject: true });
      webpBuffer = converted.data;
      finalWidth = converted.info.width;
      finalHeight = converted.info.height;
    }
  } else {
    let pipeline = removeBg ? sharp(workingBuffer) : sharp(workingBuffer).rotate();

    if (!skipResize) {
      if (mode === 'cover') {
        pipeline = pipeline.resize({
          width: targetSize,
          height: targetSize,
          fit: 'cover',
          position: 'centre',
        });
      } else if (mode === 'inside') {
        pipeline = pipeline.resize({
          width: targetSize,
          height: targetSize,
          fit: 'inside',
        });
      } else {
        pipeline = pipeline.resize({
          width: targetSize,
        });
      }
    }

    const converted = await pipeline
      .webp({ quality, alphaQuality, effort: 6 })
      .toBuffer({ resolveWithObject: true });
    webpBuffer = converted.data;
    finalWidth = converted.info.width;
    finalHeight = converted.info.height;
  }

  const id = crypto.randomUUID().slice(0, 8);
  const prefix = sanitizePrefixFromUrl(sourceUrl);
  const timestamp = Date.now();
  const bgSuffix = removeBg ? '_nobg' : '';
  const filename = `${prefix}_${finalWidth}px${bgSuffix}_${timestamp}_${id}.webp`;
  const outputPath = path.join(WEBP_DIR, filename);

  await fs.writeFile(outputPath, webpBuffer);

  const webpBytes = webpBuffer.byteLength;
  const savingsPercent =
    originalBytes > 0
      ? Number((((originalBytes - webpBytes) / originalBytes) * 100).toFixed(1))
      : 0;

  const record: SavedImageRecord = {
    id,
    filename,
    sourceUrl,
    mode,
    targetSize,
    quality,
    backgroundRemoved: removeBg,
    originalWidth: metadata.width,
    originalHeight: metadata.height,
    originalFormat: (metadata.format || 'unknown').toUpperCase(),
    originalBytes,
    width: finalWidth,
    height: finalHeight,
    webpBytes,
    savingsPercent,
    urlPath: `/saved-webp/${filename}`,
    createdAt: new Date().toISOString(),
  };

  await enqueueIndexUpdate((items) => [record, ...items]);
  if (webpBytes <= 512 * 1024) {
    return {
      ...record,
      previewDataUri: `data:image/webp;base64,${webpBuffer.toString('base64')}`,
    };
  }
  return record;
}

function formatGeminiApiError(err: unknown): string {
  const rawMessage = err instanceof Error ? err.message : String(err || 'უცნობი შეცდომა');
  const status =
    err && typeof err === 'object' && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : undefined;

  if (
    status === 403 ||
    status === 400 ||
    /PERMISSION_DENIED|API_KEY_INVALID|invalid api key/i.test(rawMessage)
  ) {
    return 'Gemini API გასაღები არასწორია ან არ არის დაშვებული. შეამოწმეთ Settings > Secrets პანელი.';
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(rawMessage)) {
    return 'Gemini API-ს ლიმიტი ამოიწურა (429). სცადეთ მოგვიანებით ან შეამოწმეთ გეგმა Settings > Secrets პანელში.';
  }
  return `სურათის ამოცნობა ვერ მოხერხდა: ${rawMessage.slice(0, 220)}`;
}

async function recognizeImageWithGemini(inputBuffer: Buffer): Promise<ImageRecognition> {
  const ai = getGeminiClient();

  // Compact JPEG copy for fast, reliable multimodal analysis
  const preparedBuffer = await sharp(inputBuffer)
    .rotate()
    .resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 82 })
    .toBuffer();

  const base64Image = preparedBuffer.toString('base64');

  const requestPayload = {
    model: 'gemini-helium',
    store: false,
    system_instruction:
      'შენ ხარ სურათების ზუსტი ამომცნობი. უპასუხე მხოლოდ ქართულ ენაზე მოთხოვნილი JSON ფორმატით. მოკლედ და ზუსტად დაასახელე რა არის გამოსახული სურათზე (title — 1–4 სიტყვა), კატეგორია (category — მაგ. ხილი, ტექნიკა, ცხოველი, ტანსაცმელი, პეიზაჟი, საკვები და სხვ.), დეტალური მაგრამ ლაკონური აღწერა (description — 1–3 წინადადება) და 3–6 თეგი (tags).',
    input: [
      {
        type: 'image' as const,
        mime_type: 'image/jpeg',
        data: base64Image,
      },
      {
        type: 'text' as const,
        text: 'ამოიცანი რა არის გამოსახული ამ სურათზე და შეადგინე მისი ზუსტი აღწერა ქართულად.',
      },
    ],
    response_format: {
      type: 'text' as const,
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'მოკლე სახელწოდება რა არის სურათზე.' },
          category: { type: 'string', description: 'სურათის კატეგორია.' },
          description: { type: 'string', description: 'აღწერა ქართულად.' },
          tags: {
            type: 'array',
            items: { type: 'string' },
            description: 'საკვანძო სიტყვები ქართულად.',
          },
        },
        required: ['title', 'category', 'description', 'tags'],
      },
    },
  };

  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const interaction = await ai.interactions.create(requestPayload);
      const outputText = interaction.output_text?.trim();
      if (!outputText) {
        throw new Error('მოდელმა ცარიელი პასუხი დააბრუნა');
      }

      const parsed = JSON.parse(outputText) as Partial<ImageRecognition>;
      const title = typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : '';
      const category =
        typeof parsed.category === 'string' && parsed.category.trim() ? parsed.category.trim() : '';
      const description =
        typeof parsed.description === 'string' && parsed.description.trim()
          ? parsed.description.trim()
          : '';
      const tags = Array.isArray(parsed.tags)
        ? parsed.tags
            .filter((t): t is string => typeof t === 'string' && Boolean(t.trim()))
            .map((t) => t.trim())
            .slice(0, 8)
        : [];

      if (!title || !description) {
        throw new Error('ამოცნობის JSON პასუხი არასრულია');
      }

      return {
        title,
        category: category || 'ზოგადი',
        description,
        tags,
      };
    } catch (err) {
      lastErr = err;
      const status =
        err && typeof err === 'object' && 'status' in err
          ? Number((err as { status?: unknown }).status)
          : undefined;
      const retryable = status === undefined || status >= 500 || status === 503;
      if (attempt === 0 && retryable && !/GEMINI_API_KEY/.test(String(err))) {
        await new Promise((r) => setTimeout(r, 700));
        continue;
      }
      break;
    }
  }

  throw new Error(formatGeminiApiError(lastErr));
}

async function buildRecognizedBgRemovedJson(params: {
  sourceUrl: string;
  inputBuffer: Buffer;
  targetSize?: number;
  quality?: number;
  bgTolerance?: number;
}) {
  const {
    sourceUrl,
    inputBuffer,
    targetSize = 320,
    quality = 82,
    bgTolerance = 32,
  } = params;

  const cleanQuality = Math.min(95, Math.max(40, Math.round(quality)));
  const alphaQuality = Math.min(85, cleanQuality);
  const maxSide = Math.min(600, Math.max(200, Math.round(targetSize)));

  // Run recognition on original context + generate bg-removed, trimmed WebP concurrently (in-memory only, no disk save)
  const [recognition, strippedBuffer] = await Promise.all([
    recognizeImageWithGemini(inputBuffer),
    removeBackgroundBuffer(inputBuffer, bgTolerance, true),
  ]);

  const converted = await sharp(strippedBuffer)
    .resize({
      width: maxSide,
      height: maxSide,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .webp({ quality: cleanQuality, alphaQuality, effort: 6 })
    .toBuffer({ resolveWithObject: true });

  const webpBuffer = converted.data;
  const base64 = webpBuffer.toString('base64');
  const dataUri = `data:image/webp;base64,${base64}`;
  const hexParts: string[] = new Array(webpBuffer.length);
  const bitParts: string[] = new Array(webpBuffer.length);
  for (let i = 0; i < webpBuffer.length; i++) {
    hexParts[i] = webpBuffer[i].toString(16).padStart(2, '0').toUpperCase();
    bitParts[i] = webpBuffer[i].toString(2).padStart(8, '0');
  }

  const prefix = sanitizePrefixFromUrl(sourceUrl);
  const filename = `${prefix}_analyzed_${Date.now()}.json`;

  return {
    filename,
    sourceUrl,
    width: converted.info.width,
    height: converted.info.height,
    byteLength: webpBuffer.byteLength,
    mimeType: 'image/webp',
    backgroundRemoved: true,
    trimmed: true,
    recognition,
    binaryBits: bitParts.join(' '),
    hex: hexParts.join(' '),
    byteArray: Array.from(webpBuffer),
    base64,
    dataUri,
    createdAt: new Date().toISOString(),
  };
}

type CodeFormat = 'auto' | 'base64' | 'hex' | 'bits' | 'bytes';

function normalizeCodeFormat(raw: unknown): CodeFormat {
  if (raw === 'base64' || raw === 'hex' || raw === 'bits' || raw === 'bytes') {
    return raw;
  }
  return 'auto';
}

function parseCodeToBuffer(rawCode: string, format: CodeFormat): { buffer: Buffer; detected: string } {
  const trimmed = rawCode.trim();
  if (!trimmed) {
    throw new Error('ჩასვით სურათის კოდი (Base64, Data URI, Hex, 0/1 ბინარული ან Byte Array)');
  }

  let effectiveFormat: Exclude<CodeFormat, 'auto'>;

  if (format === 'auto') {
    const compact = trimmed.replace(/\s+/g, '');
    if (/^data:image\/[a-zA-Z0-9+.-]+;base64,/i.test(trimmed)) {
      effectiveFormat = 'base64';
    } else if (/^[01]+$/.test(compact) && compact.length >= 64 && compact.length % 8 === 0) {
      effectiveFormat = 'bits';
    } else if (/^\[?\s*\d{1,3}(\s*,\s*\d{1,3})+\s*\]?$/.test(trimmed)) {
      effectiveFormat = 'bytes';
    } else if (/^(0x)?[0-9a-fA-F]+$/.test(compact.replace(/0x/gi, '')) && compact.replace(/0x/gi, '').length >= 24 && compact.replace(/0x/gi, '').length % 2 === 0 && !trimmed.includes('=') && !trimmed.includes('+') && !trimmed.includes('/')) {
      effectiveFormat = 'hex';
    } else {
      effectiveFormat = 'base64';
    }
  } else {
    effectiveFormat = format;
  }

  if (effectiveFormat === 'bits') {
    const bits = trimmed.replace(/\s+/g, '');
    if (!/^[01]+$/.test(bits) || bits.length < 8 || bits.length % 8 !== 0) {
      throw new Error('არასწორი 0/1 ბინარული კოდი (თითოეული ბაიტი უნდა შედგებოდეს 8 ბიტისგან)');
    }
    const bytes = new Uint8Array(bits.length / 8);
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
    }
    return { buffer: Buffer.from(bytes), detected: '0/1 ბინარული' };
  }

  if (effectiveFormat === 'hex') {
    const cleanHex = trimmed.replace(/0x/gi, '').replace(/[^0-9a-fA-F]/g, '');
    if (cleanHex.length < 16 || cleanHex.length % 2 !== 0) {
      throw new Error('არასწორი Hex (16-ობითი) კოდი');
    }
    return { buffer: Buffer.from(cleanHex, 'hex'), detected: 'Hex' };
  }

  if (effectiveFormat === 'bytes') {
    const clean = trimmed.replace(/^\[|\]$/g, '').trim();
    const parts = clean.split(/[\s,]+/).filter(Boolean);
    if (parts.length < 8) {
      throw new Error('არასწორი Byte Array მონაცემი');
    }
    const arr = new Uint8Array(parts.length);
    for (let i = 0; i < parts.length; i++) {
      const val = Number(parts[i]);
      if (!Number.isInteger(val) || val < 0 || val > 255) {
        throw new Error('Byte Array უნდა შეიცავდეს მხოლოდ 0-დან 255-მდე რიცხვებს');
      }
      arr[i] = val;
    }
    return { buffer: Buffer.from(arr), detected: 'Byte Array' };
  }

  const base64Body = trimmed.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/i, '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=_-]+$/.test(base64Body) || base64Body.length < 16) {
    throw new Error('არასწორი Base64 ან Data URI ფორმატი');
  }
  const normalizedB64 = base64Body.replace(/-/g, '+').replace(/_/g, '/');
  return { buffer: Buffer.from(normalizedB64, 'base64'), detected: 'Base64' };
}

interface ExtractedJsonImage {
  name?: string;
  buffer: Buffer;
  detected: string;
}

function extractSingleFromJsonEntry(entry: unknown, defaultName?: string): ExtractedJsonImage {
  if (typeof entry === 'string') {
    const parsed = parseCodeToBuffer(entry, 'auto');
    return { name: defaultName, buffer: parsed.buffer, detected: parsed.detected };
  }

  if (Array.isArray(entry)) {
    if (entry.length === 0) {
      throw new Error('JSON მასივი ცარიელია');
    }
    if (entry.every((v) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 255)) {
      return {
        name: defaultName,
        buffer: Buffer.from(Uint8Array.from(entry as number[])),
        detected: 'JSON Byte Array',
      };
    }
    if (entry.every((v) => typeof v === 'string')) {
      const joined = (entry as string[]).join(' ');
      const parsed = parseCodeToBuffer(joined, 'auto');
      return { name: defaultName, buffer: parsed.buffer, detected: `JSON ${parsed.detected}` };
    }
    throw new Error('JSON მასივი უნდა შეიცავდეს ბაიტებს (0-255), ბინარულ სტრიქონებს ან სურათის ობიექტებს');
  }

  if (entry && typeof entry === 'object') {
    const obj = entry as Record<string, unknown>;
    const itemName =
      typeof obj.name === 'string' && obj.name.trim()
        ? obj.name.trim()
        : typeof obj.filename === 'string' && obj.filename.trim()
          ? obj.filename.trim()
          : defaultName;

    const bitCandidate = obj.binaryBits ?? obj.bits ?? obj.binary;
    if (typeof bitCandidate === 'string' && bitCandidate.trim()) {
      const parsed = parseCodeToBuffer(bitCandidate, 'bits');
      return { name: itemName, buffer: parsed.buffer, detected: 'JSON 0/1 ბინარული' };
    }
    if (Array.isArray(bitCandidate) && bitCandidate.every((v) => typeof v === 'string')) {
      const parsed = parseCodeToBuffer((bitCandidate as string[]).join(' '), 'bits');
      return { name: itemName, buffer: parsed.buffer, detected: 'JSON 0/1 ბინარული' };
    }

    const bytesCandidate = obj.byteArray ?? obj.bytes;
    if (Array.isArray(bytesCandidate)) {
      return extractSingleFromJsonEntry(bytesCandidate, itemName);
    }
    if (typeof bytesCandidate === 'string' && bytesCandidate.trim()) {
      const parsed = parseCodeToBuffer(bytesCandidate, 'bytes');
      return { name: itemName, buffer: parsed.buffer, detected: 'JSON Byte Array' };
    }

    if (typeof obj.hex === 'string' && obj.hex.trim()) {
      const parsed = parseCodeToBuffer(obj.hex, 'hex');
      return { name: itemName, buffer: parsed.buffer, detected: 'JSON Hex' };
    }

    if (typeof obj.dataUri === 'string' && obj.dataUri.trim()) {
      const parsed = parseCodeToBuffer(obj.dataUri, 'base64');
      return { name: itemName, buffer: parsed.buffer, detected: 'JSON Data URI' };
    }

    if (typeof obj.base64 === 'string' && obj.base64.trim()) {
      const parsed = parseCodeToBuffer(obj.base64, 'base64');
      return { name: itemName, buffer: parsed.buffer, detected: 'JSON Base64' };
    }

    const genericCode = obj.code ?? obj.data ?? obj.content ?? obj.image;
    if (typeof genericCode === 'string' && genericCode.trim()) {
      const parsed = parseCodeToBuffer(genericCode, 'auto');
      return { name: itemName, buffer: parsed.buffer, detected: `JSON ${parsed.detected}` };
    }
    if (Array.isArray(genericCode)) {
      return extractSingleFromJsonEntry(genericCode, itemName);
    }
  }

  throw new Error(
    'JSON ფაილში ვერ მოიძებნა სურათის ბინარული კოდი (მოსალოდნელია ველები: binaryBits, bits, hex, base64, dataUri, byteArray ან რიცხვების/ბიტების მასივი)'
  );
}

function extractBuffersFromJsonPayload(payload: unknown, defaultName?: string): ExtractedJsonImage[] {
  if (Array.isArray(payload)) {
    if (payload.length === 0) {
      throw new Error('JSON მასივი ცარიელია');
    }
    const isPrimitiveArray = payload.every(
      (item) => typeof item === 'number' || typeof item === 'string'
    );
    if (isPrimitiveArray) {
      return [extractSingleFromJsonEntry(payload, defaultName)];
    }
    return payload.slice(0, 10).map((entry, idx) =>
      extractSingleFromJsonEntry(entry, defaultName ? `${defaultName}_${idx + 1}` : undefined)
    );
  }

  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    const listCandidate = obj.images ?? obj.items;
    if (Array.isArray(listCandidate) && listCandidate.length > 0) {
      return listCandidate.slice(0, 10).map((entry, idx) =>
        extractSingleFromJsonEntry(entry, defaultName ? `${defaultName}_${idx + 1}` : undefined)
      );
    }
    return [extractSingleFromJsonEntry(obj, defaultName)];
  }

  throw new Error('არასწორი JSON სტრუქტურა სურათის გენერაციისთვის');
}

function normalizeMode(rawMode: unknown): ResizeMode {
  if (rawMode === 'cover' || rawMode === 'inside' || rawMode === 'width') {
    return rawMode;
  }
  return 'width';
}

function normalizeTargetSize(rawSize: unknown): number {
  const num = Number(rawSize);
  if (!Number.isFinite(num)) return 200;
  return Math.min(1000, Math.max(50, Math.round(num)));
}

function normalizeQuality(rawQuality: unknown): number {
  const num = Number(rawQuality);
  if (!Number.isFinite(num)) return 82;
  return Math.min(100, Math.max(20, Math.round(num)));
}

async function resolveInputBuffer(rawUrl: string): Promise<{ sourceUrl: string; buffer: Buffer }> {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('შეიყვანეთ სურათის URL მისამართი');
  }

  // Handle built-in sample path cleanly without external network or SSRF bypass
  if (trimmed === '/api/sample-image.png' || trimmed.endsWith('/api/sample-image.png')) {
    const buffer = await generateSampleImageBuffer();
    return { sourceUrl: trimmed, buffer };
  }

  const parsedUrl = await assertSafeExternalUrl(trimmed);
  const buffer = await fetchExternalImageBuffer(parsedUrl);
  return { sourceUrl: parsedUrl.toString(), buffer };
}

export async function createApiApp() {
  await ensureStorageReady();
  const app = express();

  app.use(express.json({ limit: '25mb' }));

  // Analyze an existing saved image with Gemini and return bg-removed + trimmed binary JSON directly (no disk saving)
  app.post('/api/images/:id/analyze', async (req: Request, res: Response) => {
    const targetId = String(req.params.id || '');
    const items = await readIndex();
    const found = items.find((item) => item.id === targetId);
    if (!found) {
      res.status(404).json({ error: 'სურათი ვერ მოიძებნა.' });
      return;
    }
    const filePath = resolveSafeWebpPath(found.filename);
    if (!filePath || !fsSync.existsSync(filePath)) {
      res.status(404).json({ error: 'ფაილი დისკზე აღარ არსებობს.' });
      return;
    }

    try {
      const inputBuffer = await fs.readFile(filePath);
      const bgTolerance = Number(req.body?.bgTolerance) || 32;
      const result = await buildRecognizedBgRemovedJson({
        sourceUrl: found.sourceUrl,
        inputBuffer,
        targetSize: Math.max(found.width, found.height, 250),
        quality: found.quality,
        bgTolerance,
      });
      res.json({ result });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'სურათის ამოცნობა და JSON-ის შექმნა ვერ მოხერხდა';
      res.status(502).json({ error: message });
    }
  });

  // Serve generated sample image for effortless testing
  app.get('/api/sample-image.png', async (_req: Request, res: Response) => {
    try {
      const buffer = await generateSampleImageBuffer();
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(buffer);
    } catch {
      res.status(500).json({ error: 'სატესტო სურათის შექმნა ვერ მოხერხდა' });
    }
  });

  // Serve saved WebP files directly from server disk
  app.get('/saved-webp/:filename', async (req: Request, res: Response) => {
    const filename = path.basename(String(req.params.filename || ''));
    if (!/^[a-zA-Z0-9_-]+\.webp$/.test(filename)) {
      res.status(400).json({ error: 'არასწორი ფაილის სახელი' });
      return;
    }

    const filePath = path.join(WEBP_DIR, filename);
    if (!fsSync.existsSync(filePath)) {
      res.status(404).json({ error: 'ფაილი სერვერზე ვერ მოიძებნა' });
      return;
    }

    res.setHeader('Content-Type', 'image/webp');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(filePath);
  });

  // Download saved WebP file as attachment
  app.get('/api/images/:id/download', async (req: Request, res: Response) => {
    const items = await readIndex();
    const found = items.find((item) => item.id === req.params.id);
    if (!found) {
      res.status(404).json({ error: 'ფაილი ვერ მოიძებნა' });
      return;
    }

    const filePath = path.join(WEBP_DIR, path.basename(found.filename));
    if (!fsSync.existsSync(filePath)) {
      res.status(404).json({ error: 'ფაილი დისკზე აღარ არსებობს' });
      return;
    }

    res.download(filePath, found.filename);
  });

  // Get binary representations of saved WebP
  app.get('/api/images/:id/binary', async (req: Request, res: Response) => {
    const items = await readIndex();
    const found = items.find((item) => item.id === req.params.id);
    if (!found) {
      res.status(404).json({ error: 'ფაილი ვერ მოიძებნა' });
      return;
    }

    const filePath = path.join(WEBP_DIR, path.basename(found.filename));
    if (!fsSync.existsSync(filePath)) {
      res.status(404).json({ error: 'ფაილი დისკზე აღარ არსებობს' });
      return;
    }

    try {
      const buffer = await fs.readFile(filePath);
      const base64 = buffer.toString('base64');
      const dataUri = `data:image/webp;base64,${base64}`;

      const hexParts: string[] = [];
      for (let i = 0; i < buffer.length; i++) {
        hexParts.push(buffer[i].toString(16).padStart(2, '0').toUpperCase());
      }

      const maxBitsBytes = 32768;
      const bitsLimit = Math.min(buffer.length, maxBitsBytes);
      const bitParts: string[] = [];
      for (let i = 0; i < bitsLimit; i++) {
        bitParts.push(buffer[i].toString(2).padStart(8, '0'));
      }

      const rawText = new TextDecoder('windows-1252').decode(buffer);

      res.json({
        id: found.id,
        filename: found.filename,
        byteLength: buffer.byteLength,
        mimeType: 'image/webp',
        base64,
        dataUri,
        hex: hexParts.join(' '),
        binaryBits: bitParts.join(' '),
        rawText,
        byteArray: `[${Array.from(buffer).join(', ')}]`,
        bitsTruncated: buffer.length > maxBitsBytes,
      });
    } catch {
      res.status(500).json({ error: 'ბინარული მონაცემების წაკითხვა ვერ მოხერხდა' });
    }
  });

  // Serve raw binary bytes directly
  app.get('/api/images/:id/raw', async (req: Request, res: Response) => {
    const items = await readIndex();
    const found = items.find((item) => item.id === req.params.id);
    if (!found) {
      res.status(404).json({ error: 'ფაილი ვერ მოიძებნა' });
      return;
    }

    const filePath = path.join(WEBP_DIR, path.basename(found.filename));
    if (!fsSync.existsSync(filePath)) {
      res.status(404).json({ error: 'ფაილი დისკზე აღარ არსებობს' });
      return;
    }

    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${found.filename}.bin"`);
    res.sendFile(filePath);
  });

  // Export complete untruncated binary code + metadata as a downloadable .json file
  app.get('/api/images/:id/export-json', async (req: Request, res: Response) => {
    const items = await readIndex();
    const found = items.find((item) => item.id === req.params.id);
    if (!found) {
      res.status(404).json({ error: 'ფაილი ვერ მოიძებნა' });
      return;
    }

    const filePath = path.join(WEBP_DIR, path.basename(found.filename));
    if (!fsSync.existsSync(filePath)) {
      res.status(404).json({ error: 'ფაილი დისკზე აღარ არსებობს' });
      return;
    }

    try {
      const buffer = await fs.readFile(filePath);
      const base64 = buffer.toString('base64');
      const dataUri = `data:image/webp;base64,${base64}`;

      const hexParts: string[] = new Array(buffer.length);
      const bitParts: string[] = new Array(buffer.length);
      for (let i = 0; i < buffer.length; i++) {
        hexParts[i] = buffer[i].toString(16).padStart(2, '0').toUpperCase();
        bitParts[i] = buffer[i].toString(2).padStart(8, '0');
      }

      const jsonName = found.filename.replace(/\.webp$/i, '.json');
      const payload = {
        name: sanitizePrefixFromName(found.filename, 'image'),
        filename: found.filename,
        mimeType: 'image/webp',
        width: found.width,
        height: found.height,
        byteLength: buffer.byteLength,
        binaryBits: bitParts.join(' '),
        hex: hexParts.join(' '),
        base64,
        dataUri,
        exportedAt: new Date().toISOString(),
      };

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${jsonName}"`);
      res.send(JSON.stringify(payload, null, 2));
    } catch {
      res.status(500).json({ error: 'JSON ფაილის ექსპორტი ვერ მოხერხდა' });
    }
  });

  // List all saved WebP images and aggregated stats
  app.get('/api/images', async (_req: Request, res: Response) => {
    try {
      const items = await readIndex();
      const totalOriginalBytes = items.reduce((acc, item) => acc + item.originalBytes, 0);
      const totalWebpBytes = items.reduce((acc, item) => acc + item.webpBytes, 0);
      const totalSavedBytes = Math.max(0, totalOriginalBytes - totalWebpBytes);

      res.json({
        items,
        stats: {
          totalFiles: items.length,
          totalOriginalBytes,
          totalWebpBytes,
          totalSavedBytes,
        },
      });
    } catch {
      res.status(500).json({ error: 'სერვერის ფაილების წაკითხვა ვერ მოხერხდა' });
    }
  });

  // Convert single image URL to WebP using exact user settings
  app.post('/api/images/convert', async (req: Request, res: Response) => {
    try {
      const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
      const mode = normalizeMode(req.body?.mode);
      const targetSize = normalizeTargetSize(req.body?.size);
      const quality = normalizeQuality(req.body?.quality);
      const removeBg = Boolean(req.body?.removeBg);
      const bgTolerance = Number(req.body?.bgTolerance) || 32;
      const trimEmpty = Boolean(req.body?.trimEmpty);

      const { sourceUrl, buffer } = await resolveInputBuffer(rawUrl);
      const record = await processAndSaveImage({
        sourceUrl,
        inputBuffer: buffer,
        mode,
        targetSize,
        quality,
        removeBg,
        bgTolerance,
        trimEmpty,
      });

      res.status(201).json({ item: record });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'სურათის დამუშავებისას მოხდა შეცდომა';
      res.status(400).json({ error: message });
    }
  });

  // Restore / convert image directly from pasted text code (Base64, Data URI, Hex, 0/1 bits, Byte Array, or JSON)
  app.post('/api/images/from-code', async (req: Request, res: Response) => {
    try {
      const rawCode = typeof req.body?.code === 'string' ? req.body.code : '';
      const format = normalizeCodeFormat(req.body?.format);
      const skipResize = req.body?.keepOriginalSize !== false;
      const mode = normalizeMode(req.body?.mode);
      const targetSize = normalizeTargetSize(req.body?.size);
      const quality = normalizeQuality(req.body?.quality);
      const removeBg = Boolean(req.body?.removeBg);
      const bgTolerance = Number(req.body?.bgTolerance) || 32;
      const trimEmpty = Boolean(req.body?.trimEmpty);

      const trimmed = rawCode.trim();
      if (format === 'auto' && (trimmed.startsWith('{') || trimmed.startsWith('['))) {
        let parsedJson: unknown = null;
        try {
          parsedJson = JSON.parse(trimmed);
        } catch {
          parsedJson = null;
        }
        if (parsedJson !== null && !(Array.isArray(parsedJson) && parsedJson.every((v) => typeof v === 'number'))) {
          const extracted = extractBuffersFromJsonPayload(parsedJson);
          const created: SavedImageRecord[] = [];
          for (const entry of extracted) {
            const prefix = sanitizePrefixFromName(entry.name, 'json');
            const item = await processAndSaveImage({
              sourceUrl: `json:${prefix}`,
              inputBuffer: entry.buffer,
              mode,
              targetSize,
              quality,
              skipResize,
              removeBg,
              bgTolerance,
              trimEmpty,
            });
            created.push(item);
          }
          res.status(201).json({
            item: created[0],
            items: created,
            detectedFormat: extracted[0]?.detected || 'JSON',
          });
          return;
        }
      }

      const { buffer, detected } = parseCodeToBuffer(rawCode, format);
      const record = await processAndSaveImage({
        sourceUrl: `code:${detected}`,
        inputBuffer: buffer,
        mode,
        targetSize,
        quality,
        skipResize,
        removeBg,
        bgTolerance,
        trimEmpty,
      });

      res.status(201).json({ item: record, items: [record], detectedFormat: detected });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'კოდიდან სურათის აღდგენა ვერ მოხერხდა';
      res.status(400).json({ error: message });
    }
  });

  // Generate image(s) directly from an uploaded or pasted JSON file (e.g., vashli.json)
  app.post('/api/images/from-json', async (req: Request, res: Response) => {
    try {
      const rawJsonContent = req.body?.jsonContent;
      const rawJsonObj = req.body?.json;
      const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName : undefined;
      const skipResize = req.body?.keepOriginalSize !== false;
      const mode = normalizeMode(req.body?.mode);
      const targetSize = normalizeTargetSize(req.body?.size);
      const quality = normalizeQuality(req.body?.quality);
      const removeBg = Boolean(req.body?.removeBg);
      const bgTolerance = Number(req.body?.bgTolerance) || 32;
      const trimEmpty = Boolean(req.body?.trimEmpty);

      let payload: unknown;
      if (typeof rawJsonContent === 'string') {
        if (!rawJsonContent.trim()) {
          throw new Error('JSON ფაილი ცარიელია');
        }
        try {
          payload = JSON.parse(rawJsonContent);
        } catch {
          throw new Error('ფაილი არ შეიცავს სწორ JSON ფორმატს');
        }
      } else if (rawJsonObj !== undefined) {
        payload = rawJsonObj;
      } else {
        throw new Error('გადმოგზავნეთ JSON ფაილი ან JSON მონაცემები');
      }

      const defaultName = sanitizePrefixFromName(fileName, 'json_image');
      const extracted = extractBuffersFromJsonPayload(payload, defaultName);

      const items: SavedImageRecord[] = [];
      for (const entry of extracted) {
        const namePrefix = sanitizePrefixFromName(entry.name, defaultName);
        const record = await processAndSaveImage({
          sourceUrl: fileName ? `json:${fileName}` : `json:${namePrefix}`,
          inputBuffer: entry.buffer,
          mode,
          targetSize,
          quality,
          skipResize,
          removeBg,
          bgTolerance,
          trimEmpty,
        });
        items.push(record);
      }

      res.status(201).json({
        item: items[0],
        items,
        count: items.length,
        detectedFormat: extracted[0]?.detected || 'JSON',
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'JSON ფაილიდან სურათის გენერაცია ვერ მოხერხდა';
      res.status(400).json({ error: message });
    }
  });

  // Batch convert multiple image URLs (up to 10)
  app.post('/api/images/batch', async (req: Request, res: Response) => {
    const rawUrls: unknown = req.body?.urls;
    if (!Array.isArray(rawUrls) || rawUrls.length === 0) {
      res.status(400).json({ error: 'მიუთითეთ მინიმუმ ერთი სურათის ლინკი' });
      return;
    }

    const mode = normalizeMode(req.body?.mode);
    const targetSize = normalizeTargetSize(req.body?.size);
    const quality = normalizeQuality(req.body?.quality);
    const removeBg = Boolean(req.body?.removeBg);
    const bgTolerance = Number(req.body?.bgTolerance) || 32;
    const trimEmpty = Boolean(req.body?.trimEmpty);
    const urls = rawUrls
      .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
      .slice(0, 10);

    const results: Array<{ url: string; ok: boolean; item?: SavedImageRecord; error?: string }> = [];

    for (const url of urls) {
      try {
        const { sourceUrl, buffer } = await resolveInputBuffer(url);
        const item = await processAndSaveImage({
          sourceUrl,
          inputBuffer: buffer,
          mode,
          targetSize,
          quality,
          removeBg,
          bgTolerance,
          trimEmpty,
        });
        results.push({ url, ok: true, item });
      } catch (err) {
        results.push({
          url,
          ok: false,
          error: err instanceof Error ? err.message : 'დამუშავება ვერ მოხერხდა',
        });
      }
    }

    res.status(201).json({ results });
  });

  // Manage API keys for external pre-upload image resizing (stores only SHA-256 hashes)
  app.get('/api/keys', async (_req: Request, res: Response) => {
    try {
      const keys = await readApiKeys();
      const hasEnvKey = Boolean(process.env.RESIZE_API_KEY && process.env.RESIZE_API_KEY.trim());
      res.json({
        keys: keys.map(toPublicApiKey),
        hasEnvKey,
      });
    } catch {
      res.status(500).json({ error: 'API გასაღებების წაკითხვა ვერ მოხერხდა' });
    }
  });

  app.post('/api/keys', async (req: Request, res: Response) => {
    try {
      const rawSiteUrl = typeof req.body?.siteUrl === 'string' ? req.body.siteUrl.trim() : '';
      const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';

      const parsedSite = rawSiteUrl ? normalizeAllowedOrigin(rawSiteUrl) : null;
      const name =
        rawName.slice(0, 60) ||
        (parsedSite ? parsedSite.hostname.slice(0, 60) : 'გარე საიტის API');

      const existing = await readApiKeys();
      if (existing.length >= 25) {
        res.status(400).json({ error: 'მაქსიმუმ 25 აქტიური API გასაღების შექმნაა დაშვებული' });
        return;
      }

      const secret = crypto.randomBytes(24).toString('base64url');
      const fullKey = `${API_KEY_PREFIX}${secret}`;
      const record: StoredApiKey = {
        id: crypto.randomUUID().slice(0, 8),
        name,
        allowedOrigin: parsedSite?.origin,
        prefix: `${fullKey.slice(0, 14)}…${fullKey.slice(-4)}`,
        keyHash: hashApiKey(fullKey),
        createdAt: new Date().toISOString(),
        usageCount: 0,
      };

      await enqueueApiKeysUpdate((items) => [record, ...items]);
      res.status(201).json({
        key: fullKey,
        record: toPublicApiKey(record),
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'API გასაღების შექმნა ვერ მოხერხდა';
      res.status(400).json({ error: message });
    }
  });

  app.delete('/api/keys/:id', async (req: Request, res: Response) => {
    const targetId = String(req.params.id || '');
    const keys = await readApiKeys();
    const found = keys.find((k) => k.id === targetId);
    if (!found) {
      res.status(404).json({ error: 'API გასაღები ვერ მოიძებნა' });
      return;
    }

    await enqueueApiKeysUpdate((items) => items.filter((k) => k.id !== targetId));
    apiRateLimits.delete(targetId);
    res.json({ deleted: true, id: targetId });
  });

  // Strict CORS preflight: only allow origins explicitly registered to an active API key
  app.options('/api/v1/resize', async (req: Request, res: Response) => {
    const reqOrigin = req.header('origin')?.trim();
    if (!reqOrigin) {
      res.status(204).end();
      return;
    }

    const storedKeys = await readApiKeys();
    const isRegisteredOrigin = storedKeys.some((k) => k.allowedOrigin === reqOrigin);
    if (!isRegisteredOrigin) {
      res.status(403).end();
      return;
    }

    res.setHeader('Access-Control-Allow-Origin', reqOrigin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-API-Key, Authorization');
    res.setHeader('Access-Control-Expose-Headers', 'X-Image-Width, X-Image-Height, X-Image-Bytes, X-Original-Bytes, X-Savings-Percent');
    res.status(204).end();
  });

  // External API-key protected endpoint: resize & convert image BEFORE uploading to another site
  // Supports raw binary body (Content-Type: image/* or application/octet-stream) OR JSON { url | base64 | dataUri }
  app.post(
    '/api/v1/resize',
    express.raw({ type: ['image/*', 'application/octet-stream'], limit: '20mb' }),
    async (req: Request, res: Response) => {
      const reqOrigin = req.header('origin')?.trim() || '';
      const selfOrigin = getRequestHostOrigin(req);

      const providedKey = extractApiKeyFromRequest(req);
      if (!providedKey) {
        res.status(401).json({
          error: 'აკლია API გასაღები. გაგზავნეთ X-API-Key ან Authorization: Bearer <key> ჰედერი.',
        });
        return;
      }

      const providedHash = hashApiKey(providedKey);
      let matchedKeyId: string | null = null;
      let matchedAllowedOrigin: string | undefined;
      let matchedEnvKey = false;

      const envKey = process.env.RESIZE_API_KEY?.trim();
      if (envKey && safeCompareHex(providedHash, hashApiKey(envKey))) {
        matchedEnvKey = true;
        matchedKeyId = 'env';
      } else {
        const storedKeys = await readApiKeys();
        const found = storedKeys.find((k) => safeCompareHex(providedHash, k.keyHash));
        if (found) {
          matchedKeyId = found.id;
          matchedAllowedOrigin = found.allowedOrigin;
        }
      }

      if (!matchedKeyId) {
        res.status(401).json({ error: 'არასწორი ან გაუქმებული API გასაღები' });
        return;
      }

      // Enforce registered site origin when the request comes from a browser Origin
      if (reqOrigin && matchedAllowedOrigin) {
        if (reqOrigin !== matchedAllowedOrigin && reqOrigin !== selfOrigin) {
          res.status(403).json({
            error: `ეს API გასაღები მიბმულია სხვა საიტზე (${matchedAllowedOrigin})`,
          });
          return;
        }
        if (reqOrigin === matchedAllowedOrigin) {
          res.setHeader('Access-Control-Allow-Origin', matchedAllowedOrigin);
          res.setHeader('Vary', 'Origin');
          res.setHeader(
            'Access-Control-Expose-Headers',
            'X-Image-Width, X-Image-Height, X-Image-Bytes, X-Original-Bytes, X-Savings-Percent'
          );
        }
      }

      if (!checkRateLimit(matchedKeyId)) {
        res.status(429).json({ error: 'მოთხოვნების ლიმიტი ამოიწურა (120 მოთხოვნა წუთში)' });
        return;
      }

      try {
        const q = req.query as Record<string, unknown>;
        const isRawBuffer = Buffer.isBuffer(req.body);
        const bodyObj =
          !isRawBuffer && req.body && typeof req.body === 'object'
            ? (req.body as Record<string, unknown>)
            : {};

        let inputBuffer: Buffer;
        let sourceLabel = 'api-upload';

        if (isRawBuffer) {
          if (req.body.byteLength === 0) {
            res.status(400).json({ error: 'ატვირთული ფაილი ცარიელია' });
            return;
          }
          if (req.body.byteLength > MAX_DOWNLOAD_BYTES) {
            res.status(413).json({ error: 'ფაილის ზომა აღემატება 20 MB ლიმიტს' });
            return;
          }
          inputBuffer = req.body;
        } else if (typeof bodyObj.url === 'string' && bodyObj.url.trim()) {
          const resolved = await resolveInputBuffer(bodyObj.url);
          inputBuffer = resolved.buffer;
          sourceLabel = sanitizePrefixFromUrl(resolved.sourceUrl);
        } else if (typeof bodyObj.dataUri === 'string' && bodyObj.dataUri.trim()) {
          inputBuffer = parseCodeToBuffer(bodyObj.dataUri, 'base64').buffer;
          sourceLabel = 'api-datauri';
        } else if (typeof bodyObj.base64 === 'string' && bodyObj.base64.trim()) {
          inputBuffer = parseCodeToBuffer(bodyObj.base64, 'base64').buffer;
          sourceLabel = 'api-base64';
        } else {
          res.status(400).json({
            error:
              'გადმოგზავნეთ სურათი ბინარულად (Content-Type: image/*) ან JSON-ში მიუთითეთ url, base64 ან dataUri.',
          });
          return;
        }

        const mode = normalizeMode(bodyObj.mode ?? q.mode);
        const widthParam = normalizeApiDimension(bodyObj.width ?? q.width);
        const heightParam = normalizeApiDimension(bodyObj.height ?? q.height);
        const sizeParam = normalizeApiDimension(bodyObj.size ?? q.size, 200) ?? 200;
        const targetWidth = widthParam ?? sizeParam;
        const targetHeight = heightParam ?? (mode === 'width' ? undefined : sizeParam);
        const quality = normalizeQuality(bodyObj.quality ?? q.quality);
        const format = normalizeOutputFormat(bodyObj.format ?? q.format);
        const removeBg = parseBoolParam(bodyObj.removeBg ?? q.removeBg, false);
        const bgTolerance = Math.min(
          95,
          Math.max(8, Number(bodyObj.bgTolerance ?? q.bgTolerance) || 32)
        );
        const trimEmpty = parseBoolParam(bodyObj.trimEmpty ?? q.trimEmpty, false);
        const outputMode =
          String(bodyObj.output ?? q.output ?? 'file').toLowerCase() === 'json' ? 'json' : 'file';
        const shouldSave = parseBoolParam(bodyObj.save ?? q.save, false);
        const customName =
          typeof (bodyObj.filename ?? q.filename) === 'string'
            ? String(bodyObj.filename ?? q.filename)
            : sourceLabel;
        const baseName = sanitizePrefixFromName(customName, 'resized');

        const metadata = await sharp(inputBuffer).metadata().catch(() => {
          throw new Error('მონაცემები არ შეიცავს ვალიდურ სურათს ან ფორმატი მხარდაჭერილი არ არის');
        });
        if (!metadata.width || !metadata.height) {
          throw new Error('სურათის ზომების წაკითხვა ვერ მოხერხდა');
        }

        const workingBuffer = removeBg
          ? await removeBackgroundBuffer(inputBuffer, bgTolerance, trimEmpty)
          : inputBuffer;

        let pipeline = removeBg ? sharp(workingBuffer) : sharp(workingBuffer).rotate();

        if (mode === 'cover') {
          pipeline = pipeline.resize({
            width: targetWidth,
            height: targetHeight ?? targetWidth,
            fit: 'cover',
            position: 'centre',
          });
        } else if (mode === 'inside') {
          pipeline = pipeline.resize({
            width: targetWidth,
            height: targetHeight ?? targetWidth,
            fit: 'inside',
          });
        } else {
          pipeline = pipeline.resize({
            width: targetWidth,
            height: heightParam,
          });
        }

        const alphaQuality = Math.min(85, quality);
        if (format === 'jpeg') {
          pipeline = pipeline.flatten({ background: '#ffffff' }).jpeg({ quality, mozjpeg: true });
        } else if (format === 'png') {
          pipeline = pipeline.png({ compressionLevel: 9 });
        } else if (format === 'avif') {
          pipeline = pipeline.avif({ quality });
        } else {
          pipeline = pipeline.webp({ quality, alphaQuality, effort: 6 });
        }

        const converted = await pipeline.toBuffer({ resolveWithObject: true });
        const outBuffer = converted.data;
        const outWidth = converted.info.width;
        const outHeight = converted.info.height;
        const originalBytes = inputBuffer.byteLength;
        const outBytes = outBuffer.byteLength;
        const savingsPercent =
          originalBytes > 0
            ? Number((((originalBytes - outBytes) / originalBytes) * 100).toFixed(1))
            : 0;

        const { mimeType, ext } = getFormatMeta(format);
        const bgSuffix = removeBg ? '_nobg' : '';
        const outFilename = `${baseName}_${outWidth}x${outHeight}${bgSuffix}.${ext}`;

        let savedRecord: SavedImageRecord | undefined;
        if (shouldSave && format === 'webp') {
          const id = crypto.randomUUID().slice(0, 8);
          const storedFilename = `${baseName}_${outWidth}px${bgSuffix}_${Date.now()}_${id}.webp`;
          const safeDest = resolveSafeWebpPath(storedFilename);
          if (safeDest) {
            await fs.writeFile(safeDest, outBuffer);
            savedRecord = {
              id,
              filename: storedFilename,
              sourceUrl: `api:${baseName}`,
              mode,
              targetSize: targetWidth,
              quality,
              backgroundRemoved: removeBg,
              originalWidth: metadata.width,
              originalHeight: metadata.height,
              originalFormat: (metadata.format || 'unknown').toUpperCase(),
              originalBytes,
              width: outWidth,
              height: outHeight,
              webpBytes: outBytes,
              savingsPercent,
              urlPath: `/saved-webp/${storedFilename}`,
              createdAt: new Date().toISOString(),
            };
            await enqueueIndexUpdate((items) => [savedRecord!, ...items]);
          }
        }

        // Update usage metadata asynchronously for non-env keys
        if (!matchedEnvKey && matchedKeyId) {
          const keyIdToUpdate = matchedKeyId;
          const nowIso = new Date().toISOString();
          void enqueueApiKeysUpdate((items) =>
            items.map((k) =>
              k.id === keyIdToUpdate
                ? { ...k, usageCount: (k.usageCount || 0) + 1, lastUsedAt: nowIso }
                : k
            )
          );
        }

        if (outputMode === 'json') {
          const base64 = outBuffer.toString('base64');
          res.json({
            filename: outFilename,
            format,
            mimeType,
            originalWidth: metadata.width,
            originalHeight: metadata.height,
            originalBytes,
            width: outWidth,
            height: outHeight,
            bytes: outBytes,
            savingsPercent,
            base64,
            dataUri: `data:${mimeType};base64,${base64}`,
            savedItem: savedRecord,
          });
          return;
        }

        res.setHeader('Content-Type', mimeType);
        res.setHeader('Content-Disposition', `attachment; filename="${outFilename}"`);
        res.setHeader('X-Image-Width', String(outWidth));
        res.setHeader('X-Image-Height', String(outHeight));
        res.setHeader('X-Image-Bytes', String(outBytes));
        res.setHeader('X-Original-Bytes', String(originalBytes));
        res.setHeader('X-Savings-Percent', String(savingsPercent));
        res.send(outBuffer);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'სურათის დაპატარავება ვერ მოხერხდა';
        res.status(400).json({ error: message });
      }
    }
  );

  // Remove background (and trim empty transparent space) from an already saved image
  app.post('/api/images/:id/remove-bg', async (req: Request, res: Response) => {
    try {
      const targetId = String(req.params.id || '');
      const items = await readIndex();
      const found = items.find((item) => item.id === targetId);
      if (!found) {
        res.status(404).json({ error: 'სურათი ვერ მოიძებნა' });
        return;
      }

      const filePath = resolveSafeWebpPath(found.filename);
      if (!filePath || !fsSync.existsSync(filePath)) {
        res.status(404).json({ error: 'ფაილი დისკზე აღარ არსებობს' });
        return;
      }

      const inputBuffer = await fs.readFile(filePath);
      const bgTolerance = Number(req.body?.bgTolerance) || 32;
      const trimEmpty = req.body?.trimEmpty !== false;

      const record = await processAndSaveImage({
        sourceUrl: found.sourceUrl,
        inputBuffer,
        mode: found.mode,
        targetSize: found.targetSize || found.width,
        quality: found.quality,
        skipResize: true,
        removeBg: true,
        bgTolerance,
        trimEmpty,
      });

      res.status(201).json({ item: record });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'ფონის მოშორება ვერ მოხერხდა';
      res.status(400).json({ error: message });
    }
  });

  // Append / add binary codes directly into a JSON structure for a saved image
  app.post('/api/images/:id/append-binary-json', async (req: Request, res: Response) => {
    const targetId = String(req.params.id || '');
    const items = await readIndex();
    const found = items.find((item) => item.id === targetId);
    if (!found) {
      res.status(404).json({ error: 'სურათი ვერ მოიძებნა' });
      return;
    }

    const filePath = resolveSafeWebpPath(found.filename);
    if (!filePath || !fsSync.existsSync(filePath)) {
      res.status(404).json({ error: 'ფაილი დისკზე აღარ არსებობს' });
      return;
    }

    try {
      const buffer = await fs.readFile(filePath);
      const base64 = buffer.toString('base64');
      const dataUri = `data:image/webp;base64,${base64}`;

      const hexParts: string[] = new Array(buffer.length);
      const bitParts: string[] = new Array(buffer.length);
      for (let i = 0; i < buffer.length; i++) {
        hexParts[i] = buffer[i].toString(16).padStart(2, '0').toUpperCase();
        bitParts[i] = buffer[i].toString(2).padStart(8, '0');
      }

      // Accept optional existing JSON body to merge binary codes into
      let targetJson: Record<string, unknown> = {};
      const rawExisting = req.body?.existingJson;
      if (typeof rawExisting === 'string' && rawExisting.trim()) {
        try {
          const parsed = JSON.parse(rawExisting);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            targetJson = parsed as Record<string, unknown>;
          }
        } catch {
          // ignore invalid json and use fresh
        }
      } else if (rawExisting && typeof rawExisting === 'object' && !Array.isArray(rawExisting)) {
        targetJson = rawExisting as Record<string, unknown>;
      }

      const binaryBits = bitParts.join(' ');
      const hex = hexParts.join(' ');
      const byteArray = Array.from(buffer);

      const enriched = {
        name: sanitizePrefixFromName(found.filename, 'image'),
        filename: found.filename,
        width: found.width,
        height: found.height,
        byteLength: buffer.byteLength,
        ...targetJson,
        binaryBits,
        hex,
        byteArray,
        base64,
        dataUri,
        updatedAt: new Date().toISOString(),
      };

      const jsonName = found.filename.replace(/\.webp$/i, '.json');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${jsonName}"`);
      res.send(JSON.stringify(enriched, null, 2));
    } catch {
      res.status(500).json({ error: 'JSON ფაილში ბინარული კოდების ჩამატება ვერ მოხერხდა' });
    }
  });

  // Delete saved WebP file from server
  app.delete('/api/images/:id', async (req: Request, res: Response) => {
    const targetId = String(req.params.id || '');
    const items = await readIndex();
    const found = items.find((item) => item.id === targetId);
    if (!found) {
      res.status(404).json({ error: 'ჩანაწერი ვერ მოიძებნა' });
      return;
    }

    const filePath = path.join(WEBP_DIR, path.basename(found.filename));
    try {
      await fs.unlink(filePath);
    } catch {
      // File may already be missing; proceed to clean index
    }

    await enqueueIndexUpdate((current) => current.filter((item) => item.id !== targetId));
    res.json({ deleted: true, id: targetId });
  });

  return app;
}

async function startServer() {
  const app = await createApiApp();

  // Vite dev middleware or static production serving
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });

    // HMR is disabled in AI Studio; serve a clean client stub so @vite/client
    // never attempts an unreachable WebSocket connection on port 24678.
    app.get('/@vite/client', (_req: Request, res: Response) => {
      res.setHeader('Content-Type', 'application/javascript');
      res.send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    decline() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) {
  return url;
}
export class ErrorOverlay {}
`);
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

const currentFilePath =
  typeof import.meta?.url === 'string' && import.meta.url.startsWith('file:')
    ? fileURLToPath(import.meta.url)
    : '';
const isDirectRun =
  !IS_SERVERLESS &&
  Boolean(currentFilePath) &&
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(currentFilePath);

if (isDirectRun) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
