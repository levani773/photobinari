import React, { useEffect, useState } from 'react';
import { Binary, Check, Copy, Download, FileJson, Loader2, X } from 'lucide-react';
import type { BinaryInspectorData, SavedImageRecord } from '../types';
import { formatBytes } from '../utils/format';

type BinaryFormatTab = 'bits' | 'rawText' | 'hex' | 'base64' | 'dataUri' | 'bytes';

interface BinaryInspectorModalProps {
  item: SavedImageRecord;
  onClose: () => void;
}

const TABS: Array<{ id: BinaryFormatTab; label: string }> = [
  { id: 'bits', label: 'ბინარული (0/1)' },
  { id: 'rawText', label: 'Raw ტექსტი (ANSI)' },
  { id: 'hex', label: 'Hex (16-ობითი)' },
  { id: 'base64', label: 'Base64' },
  { id: 'dataUri', label: 'Data URI' },
  { id: 'bytes', label: 'Byte Array' },
];

export function BinaryInspectorModal({ item, onClose }: BinaryInspectorModalProps) {
  const [activeTab, setActiveTab] = useState<BinaryFormatTab>('bits');
  const [data, setData] = useState<BinaryInspectorData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(null);

    fetch(`/api/images/${encodeURIComponent(item.id)}/binary`)
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) {
          throw new Error(json.error || 'ბინარული კოდის მიღება ვერ მოხერხდა');
        }
        if (!cancelled) {
          setData(json as BinaryInspectorData);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'შეცდომა ჩატვირთვისას');
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [item.id]);

  function getActiveContent(): string {
    if (!data) return '';
    switch (activeTab) {
      case 'bits':
        return data.binaryBits;
      case 'rawText':
        return data.rawText;
      case 'hex':
        return data.hex;
      case 'base64':
        return data.base64;
      case 'dataUri':
        return data.dataUri;
      case 'bytes':
        return data.byteArray;
    }
  }

  async function handleCopy() {
    const text = getActiveContent();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  }


  const content = getActiveContent();

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="binary-modal-title"
      onClick={onClose}
    >
      <div
        className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full overflow-hidden shadow-xl flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <Binary className="w-4 h-4 text-slate-700 shrink-0" aria-hidden="true" />
            <h3
              id="binary-modal-title"
              className="text-sm font-semibold font-mono text-slate-900 truncate"
            >
              {item.filename}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="დახურვა"
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="px-5 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg" role="tablist">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() => {
                  setActiveTab(tab.id);
                  setCopied(false);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === tab.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="text-xs text-slate-500 font-mono tabular-nums">
            {data ? `${data.byteLength.toLocaleString()} bytes · ${formatBytes(data.byteLength)}` : ''}
          </div>
        </div>

        <div className="p-5 flex-1 overflow-hidden flex flex-col gap-3">
          {isLoading ? (
            <div className="h-64 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              <span>ბინარული მონაცემები იტვირთება...</span>
            </div>
          ) : error ? (
            <div className="p-4 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
              {error}
            </div>
          ) : (
            <>
              {activeTab === 'bits' && data?.bitsTruncated && (
                <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  ნაჩვენებია პირველი 32 KB-ის ბინარული ბიტები. სრული ბინარული კოდისთვის ჩამოტვირთეთ <strong>JSON (.json)</strong> ან <strong>RAW (.bin)</strong> ფაილი.
                </div>
              )}
              <textarea
                readOnly
                value={content}
                aria-label="სურათის ბინარული კოდი"
                onClick={(e) => e.currentTarget.select()}
                className="w-full h-72 p-3.5 text-xs leading-relaxed font-mono bg-slate-950 text-slate-100 rounded-lg border border-slate-800 focus:outline-none resize-none"
              />
            </>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50">
          <div className="text-xs text-slate-500 font-mono truncate">
            API: /api/images/{item.id}/binary
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <a
              href={`/api/images/${encodeURIComponent(item.id)}/export-json`}
              download={item.filename.replace(/\.webp$/i, '.json')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              <FileJson className="w-3.5 h-3.5" aria-hidden="true" />
              <span>JSON (.json)</span>
            </a>

            <a
              href={`/api/images/${encodeURIComponent(item.id)}/raw`}
              download={`${item.filename}.bin`}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>RAW (.bin)</span>
            </a>

            <button
              type="button"
              disabled={!content}
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                  <span>დაკოპირდა</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>კოდის კოპირება</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
