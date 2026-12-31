import React, { useState } from 'react';
import { Check, Copy, Download, ScanSearch, X } from 'lucide-react';
import type { AnalyzedImageJson } from '../types';
import { formatBytes } from '../utils/format';

interface AnalyzedResultModalProps {
  result: AnalyzedImageJson;
  onClose: () => void;
}

export function AnalyzedResultModal({ result, onClose }: AnalyzedResultModalProps) {
  const [copiedJson, setCopiedJson] = useState(false);

  function handleDownloadJson() {
    const jsonText = JSON.stringify(result, null, 2);
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = result.filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(objectUrl);
  }

  async function handleCopyJson() {
    try {
      await navigator.clipboard.writeText(JSON.stringify(result, null, 2));
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="analyzed-modal-title"
      onClick={onClose}
    >
      <div
        className="bg-white border border-slate-200 rounded-xl max-w-xl w-full overflow-hidden shadow-xl flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 min-w-0">
            <ScanSearch className="w-4 h-4 text-slate-700 shrink-0" aria-hidden="true" />
            <h3
              id="analyzed-modal-title"
              className="text-sm font-semibold text-slate-900 truncate"
            >
              {result.recognition.title || 'სურათის ამოცნობა'}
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

        <div className="overflow-y-auto">
          <div className="checkerboard-surface p-6 flex items-center justify-center border-b border-slate-200">
            <img
              src={result.dataUri}
              alt={result.recognition.title || result.filename}
              className="max-w-full max-h-[260px] w-auto h-auto rounded shadow-sm"
            />
          </div>

          <div className="p-5 space-y-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <span className="font-medium text-slate-700">
                  {result.recognition.category || 'სურათი'}
                </span>
                <span className="font-mono tabular-nums">
                  {result.width}×{result.height} px · {formatBytes(result.byteLength)}
                </span>
              </div>
              <p className="text-sm text-slate-700 leading-relaxed">
                {result.recognition.description}
              </p>
              {result.recognition.tags.length > 0 && (
                <p className="text-xs text-slate-500 pt-1">
                  თეგები: <span className="text-slate-700">{result.recognition.tags.join(', ')}</span>
                </p>
              )}
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600 space-y-1">
              <div className="font-mono text-slate-800 truncate">{result.filename}</div>
              <div>
                ფონი და ცარიელი სივრცე მოშორებულია. JSON შეიცავს აღწერას და სრულ ბინარულ კოდს (0/1, Hex, Byte Array, Base64, Data URI) — არქივში არ ინახება.
              </div>
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={() => void handleCopyJson()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 whitespace-nowrap shrink-0"
          >
            {copiedJson ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                <span>JSON დაკოპირდა</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                <span>JSON კოპირება</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleDownloadJson}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>JSON გადმოწერა</span>
          </button>
        </div>
      </div>
    </div>
  );
}
