import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Globe,
  KeyRound,
  Loader2,
  Play,
  Plus,
  Trash2,
} from 'lucide-react';
import type { ApiKeyListResponse, ApiKeyRecord, CreatedApiKeyResponse, OutputFormat, ResizeMode } from '../types';
import { formatBytes, formatDateTime } from '../utils/format';

type SnippetLang = 'curl' | 'node' | 'php';

const FORMAT_OPTIONS: Array<{ value: OutputFormat; label: string }> = [
  { value: 'webp', label: 'WebP' },
  { value: 'jpeg', label: 'JPEG' },
  { value: 'png', label: 'PNG' },
  { value: 'avif', label: 'AVIF' },
];

export function ApiKeyPanel() {
  const [keys, setKeys] = useState<ApiKeyRecord[]>([]);
  const [hasEnvKey, setHasEnvKey] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [siteUrl, setSiteUrl] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [newlyCreatedKey, setNewlyCreatedKey] = useState<string | null>(null);
  const [newlyCreatedOrigin, setNewlyCreatedOrigin] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Interactive API parameter builder for ready-to-copy snippets
  const [snippetLang, setSnippetLang] = useState<SnippetLang>('curl');
  const [apiWidth, setApiWidth] = useState<number>(200);
  const [apiMode, setApiMode] = useState<ResizeMode>('width');
  const [apiFormat, setApiFormat] = useState<OutputFormat>('webp');
  const [apiQuality, setApiQuality] = useState<number>(82);
  const [apiRemoveBg, setApiRemoveBg] = useState<boolean>(false);
  const [apiOutput, setApiOutput] = useState<'file' | 'json'>('file');

  // In-memory tester (never stored in localStorage)
  const [testKey, setTestKey] = useState('');
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    width: number;
    height: number;
    bytes: number;
    originalBytes: number;
    format: string;
  } | null>(null);

  const loadKeys = useCallback(async () => {
    try {
      const response = await fetch('/api/keys');
      if (!response.ok) return;
      const data = (await response.json()) as ApiKeyListResponse;
      setKeys(Array.isArray(data.keys) ? data.keys : []);
      setHasEnvKey(Boolean(data.hasEnvKey));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadKeys();
  }, [loadKeys]);

  async function handleCreateKey(e: React.FormEvent) {
    e.preventDefault();
    const trimmedUrl = siteUrl.trim();
    if (!trimmedUrl) {
      setErrorMessage('ჩაწერეთ თქვენი საიტის მისამართი (მაგ. https://example.ge)');
      return;
    }

    setIsCreating(true);
    setErrorMessage(null);

    try {
      const response = await fetch('/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ siteUrl: trimmedUrl }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'API გასაღების შექმნა ვერ მოხერხდა');
      }
      const created = data as CreatedApiKeyResponse;
      setNewlyCreatedKey(created.key);
      setNewlyCreatedOrigin(created.record.allowedOrigin || null);
      setTestKey(created.key);
      setSiteUrl('');
      setCopiedKey(false);
      await loadKeys();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'შეცდომა გასაღების შექმნისას');
    } finally {
      setIsCreating(false);
    }
  }

  async function handleRevokeKey(id: string) {
    setDeletingId(id);
    setErrorMessage(null);
    try {
      const response = await fetch(`/api/keys/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || 'გასაღების გაუქმება ვერ მოხერხდა');
      }
      await loadKeys();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'გაუქმება ვერ მოხერხდა');
    } finally {
      setDeletingId(null);
    }
  }

  async function handleTestApiKey() {
    const cleanKey = testKey.trim();
    if (!cleanKey) {
      setErrorMessage('შეიყვანეთ ან შექმენით API გასაღები შესამოწმებლად');
      return;
    }

    setIsTesting(true);
    setErrorMessage(null);
    setTestResult(null);

    try {
      const response = await fetch('/api/v1/resize', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': cleanKey,
        },
        body: JSON.stringify({
          url: '/api/sample-image.png',
          width: apiWidth,
          mode: apiMode,
          format: apiFormat,
          quality: apiQuality,
          removeBg: apiRemoveBg,
          trimEmpty: apiRemoveBg,
          output: 'file',
        }),
      });

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error || `შეცდომა (HTTP ${response.status})`);
      }

      const blob = await response.blob();
      const width = Number(response.headers.get('X-Image-Width')) || 0;
      const height = Number(response.headers.get('X-Image-Height')) || 0;
      const originalBytes = Number(response.headers.get('X-Original-Bytes')) || 0;

      setTestResult({
        width,
        height,
        bytes: blob.size,
        originalBytes,
        format: apiFormat.toUpperCase(),
      });
      await loadKeys();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'API შემოწმება ვერ მოხერხდა');
    } finally {
      setIsTesting(false);
    }
  }

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://your-app-url';

  const queryParams = useMemo(() => {
    const params = new URLSearchParams();
    params.set('width', String(apiWidth));
    params.set('mode', apiMode);
    params.set('format', apiFormat);
    params.set('quality', String(apiQuality));
    if (apiRemoveBg) {
      params.set('removeBg', 'true');
      params.set('trimEmpty', 'true');
    }
    if (apiOutput === 'json') {
      params.set('output', 'json');
    }
    return params.toString();
  }, [apiWidth, apiMode, apiFormat, apiQuality, apiRemoveBg, apiOutput]);

  const endpointWithQuery = `${origin}/api/v1/resize?${queryParams}`;
  const outExt = apiFormat === 'jpeg' ? 'jpg' : apiFormat;
  const displayKeyPlaceholder = newlyCreatedKey || 'YOUR_API_KEY';

  const snippet = useMemo(() => {
    if (snippetLang === 'curl') {
      if (apiOutput === 'json') {
        return `curl -X POST "${endpointWithQuery}" \\
  -H "X-API-Key: ${displayKeyPlaceholder}" \\
  -H "Content-Type: image/jpeg" \\
  --data-binary "@photo.jpg"`;
      }
      return `curl -X POST "${endpointWithQuery}" \\
  -H "X-API-Key: ${displayKeyPlaceholder}" \\
  -H "Content-Type: image/jpeg" \\
  --data-binary "@photo.jpg" \\
  -o "resized_${apiWidth}.${outExt}"`;
    }

    if (snippetLang === 'node') {
      return `import fs from 'node:fs/promises';

const originalFile = await fs.readFile('./photo.jpg');

const res = await fetch('${endpointWithQuery}', {
  method: 'POST',
  headers: {
    'X-API-Key': process.env.RESIZE_API_KEY,
    'Content-Type': 'image/jpeg',
  },
  body: originalFile,
});

if (!res.ok) throw new Error(await res.text());
${
  apiOutput === 'json'
    ? `const data = await res.json();
// data.base64, data.dataUri, data.width, data.height, data.bytes`
    : `const resizedBuffer = Buffer.from(await res.arrayBuffer());
await fs.writeFile('./resized_${apiWidth}.${outExt}', resizedBuffer);`
}`;
    }

    return `<?php
$imageBytes = file_get_contents($_FILES['image']['tmp_name']);

$ch = curl_init('${endpointWithQuery}');
curl_setopt_array($ch, [
  CURLOPT_POST => true,
  CURLOPT_POSTFIELDS => $imageBytes,
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => [
    'X-API-Key: ' . getenv('RESIZE_API_KEY'),
    'Content-Type: ' . $_FILES['image']['type'],
  ],
]);

$response = curl_exec($ch);
$status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);

if ($status === 200) {
${
  apiOutput === 'json'
    ? `  $data = json_decode($response, true);`
    : `  file_put_contents(__DIR__ . '/uploads/resized_${apiWidth}.${outExt}', $response);`
}
}`;
  }, [snippetLang, endpointWithQuery, displayKeyPlaceholder, apiWidth, outExt, apiOutput]);

  async function copyText(text: string, which: 'key' | 'snippet') {
    try {
      await navigator.clipboard.writeText(text);
      if (which === 'key') {
        setCopiedKey(true);
        setTimeout(() => setCopiedKey(false), 2000);
      } else {
        setCopiedSnippet(true);
        setTimeout(() => setCopiedSnippet(false), 2000);
      }
    } catch {
      // Clipboard unavailable
    }
  }

  return (
    <section
      id="api"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      aria-labelledby="api-heading"
    >
      <div className="px-6 py-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center shrink-0 mt-0.5">
            <KeyRound className="w-4 h-4" aria-hidden="true" />
          </div>
          <div>
            <h2 id="api-heading" className="text-base font-semibold text-slate-900">
              API გასაღები — ატვირთვამდე დაპატარავება
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              შექმენით გასაღები და გამოიძახეთ <code className="font-mono text-slate-700">POST /api/v1/resize</code> თქვენი საიტის სერვერიდან — სურათი ატვირთვამდე დაპატარავდება მითითებულ ზომასა და ფორმატში.
            </p>
          </div>
        </div>
      </div>

      <div className="p-6 space-y-6">
        {/* Create key row by site URL */}
        <form onSubmit={handleCreateKey} className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Globe
              className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={siteUrl}
              onChange={(e) => {
                setSiteUrl(e.target.value);
                if (errorMessage) setErrorMessage(null);
              }}
              placeholder="https://tqvenisaiti.ge"
              aria-label="თქვენი საიტის მისამართი"
              maxLength={200}
              className="w-full pl-10 pr-3.5 py-2.5 text-sm font-mono bg-slate-50 border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors"
            />
          </div>
          <button
            type="submit"
            disabled={isCreating}
            className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            {isCreating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>გენერირდება...</span>
              </>
            ) : (
              <>
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>დაკავშირება და გასაღების შექმნა</span>
              </>
            )}
          </button>
        </form>

        {/* One-time reveal banner */}
        {newlyCreatedKey && (
          <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800">
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                API გასაღები შეიქმნა{newlyCreatedOrigin ? ` (${newlyCreatedOrigin})` : ''} — შეინახეთ ახლავე, რადგან სრული სახით მხოლოდ ერთხელ ჩანს
              </span>
            </div>
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
              <code className="flex-1 px-3 py-2 bg-white border border-emerald-200 rounded-md font-mono text-xs text-slate-900 break-all select-all">
                {newlyCreatedKey}
              </code>
              <button
                type="button"
                onClick={() => void copyText(newlyCreatedKey, 'key')}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-emerald-900 bg-white border border-emerald-300 rounded-md hover:bg-emerald-100 whitespace-nowrap shrink-0"
              >
                {copiedKey ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                    <span>დაკოპირდა</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>კოპირება</span>
                  </>
                )}
              </button>
            </div>
            <p className="text-[11px] text-emerald-800/80">
              უსაფრთხოებისთვის შეინახეთ გასაღები თქვენი საიტის სერვერზე (env ცვლადში) და ნუ ჩასვამთ საჯარო HTML/JavaScript კოდში.
            </p>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-3.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800"
          >
            <AlertCircle className="w-4 h-4 text-red-600 mt-0.5 shrink-0" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Active keys list */}
        <div className="border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs font-semibold text-slate-600">
            <span>აქტიური გასაღებები ({keys.length + (hasEnvKey ? 1 : 0)})</span>
            <span className="font-normal text-slate-500">სერვერზე ინახება მხოლოდ SHA-256 ჰეში</span>
          </div>

          {isLoading ? (
            <div className="px-4 py-5 text-xs text-slate-500">იტვირთება...</div>
          ) : keys.length === 0 && !hasEnvKey ? (
            <div className="px-4 py-6 text-xs text-slate-500 text-center">
              API გასაღები ჯერ არ შეგიქმნიათ. დააჭირეთ „API გასაღების შექმნა“ ღილაკს.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {hasEnvKey && (
                <li className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs bg-white">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900">RESIZE_API_KEY (Env / Secrets)</div>
                    <div className="font-mono text-slate-500 mt-0.5">კონფიგურირებულია სერვერის გარემოში</div>
                  </div>
                  <span className="text-[11px] font-medium text-emerald-700">აქტიური</span>
                </li>
              )}
              {keys.map((k) => (
                <li
                  key={k.id}
                  className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs bg-white"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-semibold text-slate-900 flex flex-wrap items-center gap-x-2">
                      <span>{k.name}</span>
                      {k.allowedOrigin && (
                        <span className="font-mono text-[11px] font-normal text-blue-700">
                          {k.allowedOrigin}
                        </span>
                      )}
                    </div>
                    <div className="font-mono tabular-nums text-slate-500 flex flex-wrap items-center gap-x-2">
                      <span>{k.prefix}</span>
                      <span aria-hidden="true">·</span>
                      <span>შექმნილია: {formatDateTime(k.createdAt)}</span>
                      <span aria-hidden="true">·</span>
                      <span>მოთხოვნა: {k.usageCount}</span>
                      {k.lastUsedAt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>ბოლოს: {formatDateTime(k.lastUsedAt)}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={deletingId === k.id}
                    onClick={() => void handleRevokeKey(k.id)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 rounded-md transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>გაუქმება</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Interactive endpoint builder & code snippet */}
        <div className="pt-4 border-t border-slate-100 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
              <Code2 className="w-4 h-4 text-slate-600" aria-hidden="true" />
              <span>ინტეგრაციის მაგალითი</span>
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg" role="tablist" aria-label="კოდის ენა">
              {(
                [
                  { id: 'curl', label: 'cURL' },
                  { id: 'node', label: 'Node.js' },
                  { id: 'php', label: 'PHP' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={snippetLang === tab.id}
                  onClick={() => setSnippetLang(tab.id)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    snippetLang === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="inline-flex items-center gap-1.5 text-slate-600">
              <span>სიგანე:</span>
              <input
                type="number"
                min={16}
                max={2000}
                value={apiWidth}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val)) setApiWidth(Math.min(2000, Math.max(16, Math.round(val))));
                }}
                className="w-16 px-2 py-1 bg-slate-50 border border-slate-300 rounded-md font-mono tabular-nums text-slate-900 text-right focus:outline-none focus:border-blue-600"
              />
              <span className="font-mono text-slate-500">px</span>
            </label>

            <label className="inline-flex items-center gap-1.5 text-slate-600">
              <span>ფორმატი:</span>
              <select
                value={apiFormat}
                onChange={(e) => setApiFormat(e.target.value as OutputFormat)}
                className="px-2 py-1 bg-slate-50 border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-600"
              >
                {FORMAT_OPTIONS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="inline-flex items-center gap-1.5 text-slate-600">
              <span>რეჟიმი:</span>
              <select
                value={apiMode}
                onChange={(e) => setApiMode(e.target.value as ResizeMode)}
                className="px-2 py-1 bg-slate-50 border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-600"
              >
                <option value="width">width (პროპორციით)</option>
                <option value="cover">cover (კვადრატი)</option>
                <option value="inside">inside (ჩასმა)</option>
              </select>
            </label>

            <label className="inline-flex items-center gap-1.5 text-slate-600">
              <span>ხარისხი:</span>
              <input
                type="number"
                min={20}
                max={100}
                value={apiQuality}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val)) setApiQuality(Math.min(100, Math.max(20, Math.round(val))));
                }}
                className="w-14 px-2 py-1 bg-slate-50 border border-slate-300 rounded-md font-mono tabular-nums text-slate-900 text-right focus:outline-none focus:border-blue-600"
              />
              <span className="font-mono text-slate-500">%</span>
            </label>

            <label className="inline-flex items-center gap-1.5 text-slate-600">
              <span>პასუხი:</span>
              <select
                value={apiOutput}
                onChange={(e) => setApiOutput(e.target.value as 'file' | 'json')}
                className="px-2 py-1 bg-slate-50 border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-600"
              >
                <option value="file">პირდაპირ ფაილად</option>
                <option value="json">JSON (Base64)</option>
              </select>
            </label>

            <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={apiRemoveBg}
                onChange={(e) => setApiRemoveBg(e.target.checked)}
                className="rounded border-slate-300 text-slate-900 focus:ring-slate-900"
              />
              <span>ფონის მოშორება</span>
            </label>
          </div>

          <div className="relative">
            <pre className="p-4 pr-24 bg-slate-950 text-slate-100 rounded-lg text-xs leading-relaxed font-mono overflow-x-auto">
              <code>{snippet}</code>
            </pre>
            <button
              type="button"
              onClick={() => void copyText(snippet, 'snippet')}
              className="absolute top-3 right-3 inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-md transition-colors whitespace-nowrap"
            >
              {copiedSnippet ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                  <span>დაკოპირდა</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>კოპირება</span>
                </>
              )}
            </button>
          </div>

          {/* Live tester */}
          <div className="pt-3 flex flex-col sm:flex-row sm:items-center gap-3">
            <input
              type="password"
              value={testKey}
              onChange={(e) => setTestKey(e.target.value)}
              placeholder="ჩასვით API გასაღები სწრაფი შემოწმებისთვის..."
              aria-label="API გასაღები შემოწმებისთვის"
              autoComplete="off"
              className="flex-1 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-blue-600"
            />
            <button
              type="button"
              disabled={isTesting}
              onClick={() => void handleTestApiKey()}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              {isTesting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  <span>მოწმდება...</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>API-ს შემოწმება</span>
                </>
              )}
            </button>
          </div>

          {testResult && (
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-emerald-700 font-mono tabular-nums">
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>API მუშაობს:</span>
              <span className="font-semibold text-slate-900">
                {testResult.width}×{testResult.height} px ({testResult.format})
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {formatBytes(testResult.originalBytes)} → {formatBytes(testResult.bytes)}
              </span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
