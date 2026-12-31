import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Binary,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eraser,
  FileJson,
  ImageIcon,
  Link2,
  Loader2,
  ScanSearch,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { AnalyzedImageJson, BatchResultItem, ResizeMode, SavedImageRecord } from '../types';
import { formatBytes, getModeLabel } from '../utils/format';
import { BinaryInspectorModal } from './BinaryInspectorModal';
import { AnalyzedResultModal } from './AnalyzedResultModal';

interface ConversionWorkbenchProps {
  onConverted: (records: SavedImageRecord[]) => void;
}

type InputMode = 'single' | 'batch' | 'code' | 'json';
type CodeFormat = 'auto' | 'bits' | 'hex' | 'base64' | 'bytes';

const SIZE_OPTIONS = [150, 200, 250, 350, 500];
const QUALITY_OPTIONS = [75, 82, 90, 95];
const CODE_FORMAT_OPTIONS: Array<{ value: CodeFormat; label: string }> = [
  { value: 'auto', label: 'ავტომატური' },
  { value: 'bits', label: '0/1 ბინარული' },
  { value: 'hex', label: 'Hex' },
  { value: 'base64', label: 'Base64 / Data URI' },
  { value: 'bytes', label: 'Byte Array' },
];

export function ConversionWorkbench({ onConverted }: ConversionWorkbenchProps) {
  const [inputMode, setInputMode] = useState<InputMode>('single');
  const [urlInput, setUrlInput] = useState('');
  const [batchInput, setBatchInput] = useState('');
  const [codeInput, setCodeInput] = useState('');
  const [codeFormat, setCodeFormat] = useState<CodeFormat>('auto');
  const [keepOriginalSize, setKeepOriginalSize] = useState<boolean>(true);
  const [mode, setMode] = useState<ResizeMode>('width');
  const [targetSize, setTargetSize] = useState<number>(200);
  const [sizeText, setSizeText] = useState<string>('200');
  const [quality, setQuality] = useState<number>(82);
  const [removeBg, setRemoveBg] = useState<boolean>(false);
  const [bgTolerance, setBgTolerance] = useState<number>(32);
  const [trimEmpty, setTrimEmpty] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isAnalyzingLatest, setIsAnalyzingLatest] = useState(false);
  const [analyzedResult, setAnalyzedResult] = useState<AnalyzedImageJson | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [latestResult, setLatestResult] = useState<SavedImageRecord | null>(null);
  const [batchResults, setBatchResults] = useState<BatchResultItem[] | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [previewImgError, setPreviewImgError] = useState(false);
  const [showBinaryModal, setShowBinaryModal] = useState(false);
  const [jsonInput, setJsonInput] = useState('');
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const jsonFileInputRef = useRef<HTMLInputElement | null>(null);

  const modeOptions: Array<{ value: ResizeMode; label: string; hint: string }> = [
    {
      value: 'width',
      label: `სიგანე ${targetSize}px`,
      hint: 'სიმაღლე ავტომატურად, პროპორციის დაცვით',
    },
    {
      value: 'cover',
      label: `კვადრატი ${targetSize}×${targetSize}`,
      hint: 'ცენტრირებული კადრირება ზუსტ კვადრატში',
    },
    {
      value: 'inside',
      label: `მაქს. მხარე ${targetSize}px`,
      hint: `ჩასმა ${targetSize}×${targetSize} ჩარჩოში მოჭრის გარეშე`,
    },
  ];

  const selectedModeHint = modeOptions.find((opt) => opt.value === mode)?.hint ?? '';

  async function submitSingleUrl(targetUrl: string) {
    const trimmed = targetUrl.trim();
    if (!trimmed) {
      setErrorMessage('შეიყვანეთ სურათის URL მისამართი');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    setBatchResults(null);
    setPreviewImgError(false);

    try {
      const response = await fetch('/api/images/convert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: trimmed,
          mode,
          size: targetSize,
          quality,
          removeBg,
          bgTolerance,
          trimEmpty,
        }),
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'სურათის დამუშავება ვერ მოხერხდა');
      }

      const savedItem = data.item as SavedImageRecord;
      setLatestResult(savedItem);
      onConverted([savedItem]);
      if (trimmed !== '/api/sample-image.png') {
        setUrlInput('');
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'სერვერთან დაკავშირება ვერ მოხერხდა'
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  async function submitBatchUrls() {
    const urls = batchInput
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    if (urls.length === 0) {
      setErrorMessage('ჩასვით მინიმუმ ერთი სურათის ლინკი (თითო ხაზზე თითო ბმული)');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    setLatestResult(null);

    try {
      const response = await fetch('/api/images/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          urls: urls.slice(0, 10),
          mode,
          size: targetSize,
          quality,
          removeBg,
          bgTolerance,
          trimEmpty,
        }),
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'მასობრივი კონვერტაცია ვერ მოხერხდა');
      }

      const results = (data.results || []) as BatchResultItem[];
      setBatchResults(results);
      const savedItems = results
        .filter((r): r is BatchResultItem & { item: SavedImageRecord } => r.ok && Boolean(r.item))
        .map((r) => r.item);

      if (savedItems.length > 0) {
        setLatestResult(savedItems[0]);
        onConverted(savedItems);
        setBatchInput('');
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'სერვერთან დაკავშირება ვერ მოხერხდა'
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  async function submitJsonContent(rawJsonText: string, fileName?: string) {
    const trimmed = rawJsonText.trim();
    if (!trimmed) {
      setErrorMessage('ატვირთეთ .json ფაილი (მაგ. vashli.json) ან ჩასვით JSON მონაცემები');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    setBatchResults(null);
    setPreviewImgError(false);

    try {
      const response = await fetch('/api/images/from-json', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonContent: trimmed,
          fileName,
          keepOriginalSize,
          mode,
          size: targetSize,
          quality,
          removeBg,
          bgTolerance,
          trimEmpty,
        }),
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'JSON ფაილიდან სურათის გენერაცია ვერ მოხერხდა');
      }

      const createdItems = (Array.isArray(data.items) ? data.items : [data.item]).filter(
        Boolean
      ) as SavedImageRecord[];

      if (createdItems.length > 0) {
        setLatestResult(createdItems[0]);
        onConverted(createdItems);
        if (createdItems.length > 1) {
          setBatchResults(
            createdItems.map((item) => ({
              url: item.filename,
              ok: true,
              item,
            }))
          );
        }
        setJsonInput('');
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'სერვერთან დაკავშირება ვერ მოხერხდა'
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  async function processUploadedJsonFile(file: File) {
    setUploadedFileName(file.name);
    setErrorMessage(null);

    try {
      const text = await file.text();
      const trimmed = text.trim();
      if (!trimmed) {
        setErrorMessage('ატვირთული ფაილი ცარიელია');
        return;
      }
      await submitJsonContent(trimmed, file.name);
    } catch {
      setErrorMessage('ფაილის წაკითხვა ვერ მოხერხდა');
    }
  }

  async function submitCodeToImage() {
    const trimmed = codeInput.trim();
    if (!trimmed) {
      setErrorMessage('ჩასვით სურათის კოდი (Base64, Data URI, Hex, 0/1 ბინარული ან Byte Array)');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    setBatchResults(null);
    setPreviewImgError(false);

    try {
      const response = await fetch('/api/images/from-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: trimmed,
          format: codeFormat,
          keepOriginalSize,
          mode,
          size: targetSize,
          quality,
          removeBg,
          bgTolerance,
          trimEmpty,
        }),
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'კოდიდან სურათის აღდგენა ვერ მოხერხდა');
      }

      const createdItems = (Array.isArray(data.items) ? data.items : [data.item]).filter(
        Boolean
      ) as SavedImageRecord[];

      if (createdItems.length > 0) {
        setLatestResult(createdItems[0]);
        onConverted(createdItems);
        if (createdItems.length > 1) {
          setBatchResults(
            createdItems.map((item) => ({
              url: item.filename,
              ok: true,
              item,
            }))
          );
        }
        setCodeInput('');
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'სერვერთან დაკავშირება ვერ მოხერხდა'
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (inputMode === 'batch') {
      void submitBatchUrls();
    } else if (inputMode === 'code') {
      void submitCodeToImage();
    } else if (inputMode === 'json') {
      void submitJsonContent(jsonInput, uploadedFileName || undefined);
    } else {
      void submitSingleUrl(urlInput);
    }
  }

  function handleTestSample() {
    const sampleUrl = '/api/sample-image.png';
    setInputMode('single');
    setUrlInput(sampleUrl);
    void submitSingleUrl(sampleUrl);
  }

  async function handleRemoveBgFromLatest() {
    if (!latestResult) return;
    setIsSubmitting(true);
    setErrorMessage(null);
    setPreviewImgError(false);

    try {
      const response = await fetch(`/api/images/${encodeURIComponent(latestResult.id)}/remove-bg`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bgTolerance, trimEmpty }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'ფონის მოშორება ვერ მოხერხდა');
      }
      const updated = data.item as SavedImageRecord;
      setLatestResult(updated);
      onConverted([updated]);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'ფონის მოშორებისას მოხდა შეცდომა'
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleAnalyzeLatest() {
    if (!latestResult) return;
    setIsAnalyzingLatest(true);
    setErrorMessage(null);
    try {
      const response = await fetch(`/api/images/${encodeURIComponent(latestResult.id)}/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bgTolerance }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'სურათის ამოცნობა ვერ მოხერხდა');
      }
      setAnalyzedResult(data.result as AnalyzedImageJson);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'სურათის ამოცნობისას მოხდა შეცდომა'
      );
    } finally {
      setIsAnalyzingLatest(false);
    }
  }

  async function handleCopyServerPath(record: SavedImageRecord) {
    const fullUrl = `${window.location.origin}${record.urlPath}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedId(record.id);
      setTimeout(() => setCopiedId((prev) => (prev === record.id ? null : prev)), 2000);
    } catch {
      // Fallback ignored
    }
  }

  return (
    <section
      id="convert"
      className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8"
      aria-labelledby="converter-heading"
    >
      <div className="max-w-3xl">
        <h1
          id="converter-heading"
          className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 [text-wrap:balance]"
        >
          სურათის ავტომატური კონვერტაცია {targetSize}px WebP ფორმატში
        </h1>
        <p className="mt-2.5 text-sm sm:text-base text-slate-600 leading-relaxed">
          შეიყვანეთ სურათის ლინკი — სერვერი ჩამოტვირთავს ფაილს, დააპატარავებს {targetSize}px ზომამდე,
          გადაიყვანს WebP ფორმატში და ავტომატურად შეინახავს დისკზე.
        </p>
      </div>

      <form onSubmit={handleFormSubmit} className="mt-6 space-y-5">
        {/* Input mode tabs: Single URL / Batch URLs / Text -> Photo */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg" role="tablist" aria-label="შეყვანის რეჟიმი">
            <button
              type="button"
              role="tab"
              aria-selected={inputMode === 'single'}
              onClick={() => {
                setInputMode('single');
                setErrorMessage(null);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                inputMode === 'single'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              სურათის ლინკი
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={inputMode === 'batch'}
              onClick={() => {
                setInputMode('batch');
                setErrorMessage(null);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                inputMode === 'batch'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              რამდენიმე ლინკი
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={inputMode === 'code'}
              onClick={() => {
                setInputMode('code');
                setErrorMessage(null);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                inputMode === 'code'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              ბინარული კოდი → ფოტო
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={inputMode === 'json'}
              onClick={() => {
                setInputMode('json');
                setErrorMessage(null);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                inputMode === 'json'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              JSON ფაილი → ფოტო
            </button>
          </div>

          <button
            type="button"
            onClick={handleTestSample}
            disabled={isSubmitting}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            <span>სატესტო სურათით შემოწმება</span>
          </button>
        </div>

        {inputMode === 'single' ? (
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Link2
                className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={urlInput}
                onChange={(e) => {
                  setUrlInput(e.target.value);
                  if (errorMessage) setErrorMessage(null);
                }}
                placeholder="https://example.com/photo.jpg"
                aria-label="სურათის ლინკი"
                disabled={isSubmitting}
                className="w-full pl-10 pr-4 py-3 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors disabled:opacity-60 font-mono"
              />
            </div>
            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>მუშავდება...</span>
                </>
              ) : (
                <>
                  <span>დაპატარავება და შენახვა</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </>
              )}
            </button>
          </div>
        ) : inputMode === 'batch' ? (
          <div className="space-y-3">
            <textarea
              value={batchInput}
              onChange={(e) => {
                setBatchInput(e.target.value);
                if (errorMessage) setErrorMessage(null);
              }}
              rows={4}
              placeholder={'https://example.com/image-1.jpg\nhttps://example.com/image-2.png'}
              aria-label="რამდენიმე სურათის ლინკი"
              disabled={isSubmitting}
              className="w-full p-3.5 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors disabled:opacity-60 font-mono"
            />
            <div className="flex items-center justify-between gap-4">
              <span className="text-xs text-slate-500">
                თითო ხაზზე თითო ბმული (მაქსიმუმ 10 სურათი ერთდროულად)
              </span>
              <button
                type="submit"
                disabled={isSubmitting}
                className="inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>მუშავდება...</span>
                  </>
                ) : (
                  <>
                    <span>ყველას კონვერტაცია და შენახვა</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </>
                )}
              </button>
            </div>
          </div>
        ) : inputMode === 'code' ? (
          <div className="space-y-3">
            <textarea
              value={codeInput}
              onChange={(e) => {
                setCodeInput(e.target.value);
                if (errorMessage) setErrorMessage(null);
              }}
              rows={5}
              placeholder="ჩასვით Base64, Data URI (data:image/webp;base64,...), Hex, 0/1 ბინარული კოდი ან Byte Array..."
              aria-label="სურათის ბინარული ან ტექსტური კოდი"
              disabled={isSubmitting}
              className="w-full p-3.5 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors disabled:opacity-60 font-mono"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg" role="group" aria-label="კოდის ფორმატი">
                  {CODE_FORMAT_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setCodeFormat(opt.value)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        codeFormat === opt.value
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={keepOriginalSize}
                    onChange={(e) => setKeepOriginalSize(e.target.checked)}
                    className="rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                  />
                  <span>ზომის დატოვება როგორც კოდშია</span>
                </label>
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>იქმნება ფოტო...</span>
                  </>
                ) : (
                  <>
                    <span>ტექსტიდან ფოტოს შექმნა</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </>
                )}
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingFile(true);
              }}
              onDragLeave={() => setIsDraggingFile(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingFile(false);
                const droppedFile = e.dataTransfer.files?.[0];
                if (droppedFile) {
                  void processUploadedJsonFile(droppedFile);
                }
              }}
              className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 rounded-lg border border-dashed transition-colors ${
                isDraggingFile
                  ? 'border-blue-500 bg-blue-50/70'
                  : 'border-slate-300 bg-slate-50/80'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <FileJson className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
                <div className="text-xs text-slate-600 min-w-0">
                  <span className="font-medium text-slate-900">
                    ატვირთეთ <code className="font-mono">vashli.json</code> ან სხვა <code className="font-mono">.json</code> ფაილი
                  </span>
                  <span className="text-slate-500 ml-1.5 hidden sm:inline">
                    (ჩააგდეთ აქ ან აირჩიეთ — მთლიანი ფაილიდან ავტომატურად აიწყობა სურათი)
                  </span>
                  {uploadedFileName && (
                    <span className="ml-2 font-mono text-blue-700 font-medium">
                      · {uploadedFileName}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <input
                  ref={jsonFileInputRef}
                  type="file"
                  accept=".json,application/json"
                  onChange={(e) => {
                    const selected = e.target.files?.[0];
                    if (selected) {
                      void processUploadedJsonFile(selected);
                    }
                    e.target.value = '';
                  }}
                  className="hidden"
                  aria-label="JSON ფაილის არჩევა"
                />
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => jsonFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-100 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>JSON ფაილის ატვირთვა</span>
                </button>
              </div>
            </div>

            <textarea
              value={jsonInput}
              onChange={(e) => {
                setJsonInput(e.target.value);
                if (errorMessage) setErrorMessage(null);
              }}
              rows={4}
              placeholder='ან ჩასვით JSON შიგთავსი: {"binaryBits": "01010010 ..."}, {"base64": "..."}, ["01010010", ...] ან [82, 73, ...]'
              aria-label="JSON ფაილის შიგთავსი"
              disabled={isSubmitting}
              className="w-full p-3.5 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors disabled:opacity-60 font-mono"
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={keepOriginalSize}
                  onChange={(e) => setKeepOriginalSize(e.target.checked)}
                  className="rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                />
                <span>ზომის დატოვება როგორც JSON-შია</span>
              </label>

              <button
                type="submit"
                disabled={isSubmitting}
                className="inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>იქმნება ფოტო...</span>
                  </>
                ) : (
                  <>
                    <span>JSON-დან ფოტოს გენერაცია</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* Controls row: Resize mode, WebP quality, Batch toggle, Sample test */}
        <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-slate-500 whitespace-nowrap">
                ზომა:
              </span>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg" role="group" aria-label="სამიზნე ზომა">
                {SIZE_OPTIONS.map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => {
                      setTargetSize(sz);
                      setSizeText(String(sz));
                    }}
                    className={`px-2.5 py-1 text-xs font-mono tabular-nums font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      targetSize === sz
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {sz}px
                  </button>
                ))}
              </div>
              <div className="inline-flex items-center bg-slate-100 rounded-lg px-2 py-1 gap-1">
                <input
                  type="number"
                  min={50}
                  max={500}
                  value={sizeText}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setSizeText(raw);
                    const val = Number(raw);
                    if (Number.isFinite(val) && val >= 50 && val <= 500) {
                      setTargetSize(Math.round(val));
                    }
                  }}
                  onBlur={() => {
                    const val = Number(sizeText);
                    const clamped = Number.isFinite(val)
                      ? Math.min(500, Math.max(50, Math.round(val)))
                      : 200;
                    setTargetSize(clamped);
                    setSizeText(String(clamped));
                  }}
                  aria-label="სასურველი ზომა პიქსელებში (50-დან 500-მდე)"
                  className="w-14 bg-white border border-slate-200 rounded px-1.5 py-0.5 text-xs font-mono tabular-nums text-slate-900 text-right focus:outline-none focus:border-blue-600"
                />
                <span className="text-xs font-mono text-slate-500">px</span>
              </div>
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg" role="group" aria-label="ზომის რეჟიმი">
              {modeOptions.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setMode(option.value)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    mode === option.value
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-slate-500 whitespace-nowrap">
                WebP ხარისხი:
              </span>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg" role="group" aria-label="WebP ხარისხი">
                {QUALITY_OPTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => setQuality(q)}
                    className={`px-2.5 py-1 text-xs font-mono tabular-nums font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      quality === q
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {q}%
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                role="switch"
                aria-checked={removeBg}
                onClick={() => setRemoveBg((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  removeBg
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                <Eraser className="w-3.5 h-3.5" aria-hidden="true" />
                <span>ფონის მოშორება</span>
              </button>

              {removeBg && (
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="inline-flex items-center gap-2 bg-slate-100 rounded-lg px-2.5 py-1">
                    <span className="text-[11px] text-slate-600 whitespace-nowrap">
                      მგრძნობელობა:
                    </span>
                    <input
                      type="range"
                      min={12}
                      max={75}
                      value={bgTolerance}
                      onChange={(e) => setBgTolerance(Number(e.target.value))}
                      aria-label="ფონის მოშორების მგრძნობელობა"
                      className="w-20 accent-slate-900"
                    />
                    <span className="text-[11px] font-mono tabular-nums text-slate-700 w-5 text-right">
                      {bgTolerance}
                    </span>
                  </div>

                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={trimEmpty}
                      onChange={(e) => setTrimEmpty(e.target.checked)}
                      className="rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                    />
                    <span>ცარიელი სივრცის შეკვეცა</span>
                  </label>
                </div>
              )}
            </div>
          </div>

        </div>

        <p className="text-xs text-slate-500">
          არჩეული რეჟიმი: <span className="font-medium text-slate-700">{selectedModeHint}</span>
        </p>
      </form>

      {errorMessage && (
        <div
          role="alert"
          className="mt-5 flex items-start gap-3 p-4 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800"
        >
          <AlertCircle className="w-4 h-4 text-red-600 mt-0.5 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      )}

      {batchResults && batchResults.length > 0 && (
        <div className="mt-6 pt-6 border-t border-slate-200 space-y-2">
          <h2 className="text-sm font-semibold text-slate-900">
            მასობრივი დამუშავების შედეგი ({batchResults.filter((r) => r.ok).length}/{batchResults.length})
          </h2>
          <ul className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
            {batchResults.map((res, idx) => (
              <li key={`${res.url}-${idx}`} className="flex items-center justify-between gap-4 px-4 py-2.5 text-xs bg-white">
                <span className="font-mono text-slate-700 truncate">{res.url}</span>
                {res.ok && res.item ? (
                  <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium whitespace-nowrap shrink-0">
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span className="font-mono tabular-nums">
                      {res.item.width}×{res.item.height} · {formatBytes(res.item.webpBytes)}
                    </span>
                  </span>
                ) : (
                  <span className="text-red-600 font-medium whitespace-nowrap shrink-0">
                    {res.error || 'შეცდომა'}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {latestResult && (
        <div className="mt-6 pt-6 border-t border-slate-200">
          <div className="flex flex-col md:flex-row md:items-center gap-6">
            <div className="checkerboard-surface border border-slate-200 rounded-lg p-3 flex items-center justify-center shrink-0 min-h-[140px] md:max-w-[320px]">
              {!previewImgError ? (
                <img
                  src={latestResult.previewDataUri || latestResult.urlPath}
                  alt={`კონვერტირებული ${latestResult.width}px WebP — ${latestResult.filename}`}
                  referrerPolicy="no-referrer"
                  onError={() => setPreviewImgError(true)}
                  className="max-w-full max-h-[280px] w-auto h-auto rounded shadow-xs block"
                />
              ) : (
                <div className="flex flex-col items-center gap-1.5 text-slate-400 py-6 px-8">
                  <ImageIcon className="w-6 h-6" aria-hidden="true" />
                  <span className="text-xs">პრევიუ მიუწვდომელია</span>
                </div>
              )}
            </div>

            <div className="flex-1 min-w-0 space-y-3">
              <div className="flex items-center gap-2 text-xs font-medium text-emerald-700">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>წარმატებით დაპატარავდა და შეინახა სერვერზე</span>
              </div>

              <div className="text-base font-semibold text-slate-900 font-mono truncate">
                {latestResult.filename}
              </div>

              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600 font-mono tabular-nums">
                <span>
                  {latestResult.originalWidth}×{latestResult.originalHeight} ({latestResult.originalFormat})
                </span>
                <span aria-hidden="true">→</span>
                <span className="font-semibold text-slate-900">
                  {latestResult.width}×{latestResult.height} px (WEBP)
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {formatBytes(latestResult.originalBytes)} → {formatBytes(latestResult.webpBytes)}
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-700 font-semibold">
                  {latestResult.savingsPercent >= 0
                    ? `-${latestResult.savingsPercent}%`
                    : `+${Math.abs(latestResult.savingsPercent)}%`}
                </span>
              </div>

              <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-1">
                <span>რეჟიმი: {getModeLabel(latestResult.mode, latestResult.targetSize ?? 200)}</span>
                <span aria-hidden="true">·</span>
                <span>სერვერის მისამართი:</span>
                <code className="font-mono text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded">
                  {latestResult.urlPath}
                </code>
              </div>

              <div className="pt-1 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleCopyServerPath(latestResult)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                >
                  {copiedId === latestResult.id ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                      <span>ლინკი დაკოპირდა</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>სერვერის ლინკის კოპირება</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => void handleRemoveBgFromLatest()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Eraser className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {latestResult.backgroundRemoved
                      ? 'ცარიელი სივრცის შეკვეცა'
                      : 'ფონის მოშორება და შეკვეცა'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowBinaryModal(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                >
                  <Binary className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>ბინარული კოდი</span>
                </button>

                <button
                  type="button"
                  disabled={isAnalyzingLatest}
                  onClick={() => void handleAnalyzeLatest()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {isAnalyzingLatest ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <ScanSearch className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>ამოცნობა და JSON</span>
                </button>

                <a
                  href={`/api/images/${encodeURIComponent(latestResult.id)}/export-json`}
                  download={latestResult.filename.replace(/\.webp$/i, '.json')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                >
                  <FileJson className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>JSON (.json)</span>
                </a>

                <a
                  href={`/api/images/${encodeURIComponent(latestResult.id)}/download`}
                  download={latestResult.filename}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>ჩამოტვირთვა (.webp)</span>
                </a>
              </div>
            </div>
          </div>
        </div>
      )}

      {showBinaryModal && latestResult && (
        <BinaryInspectorModal
          item={latestResult}
          onClose={() => setShowBinaryModal(false)}
        />
      )}

      {analyzedResult && (
        <AnalyzedResultModal
          result={analyzedResult}
          onClose={() => setAnalyzedResult(null)}
        />
      )}
    </section>
  );
}
