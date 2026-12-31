import React, { useMemo, useState } from 'react';
import {
  Binary,
  Check,
  Copy,
  Download,
  Eraser,
  ImageIcon,
  LayoutGrid,
  List,
  Loader2,
  ScanSearch,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { AnalyzedImageJson, SavedImageRecord, StorageStats } from '../types';
import { formatBytes, formatDateTime, getModeLabel } from '../utils/format';
import { BinaryInspectorModal } from './BinaryInspectorModal';
import { AnalyzedResultModal } from './AnalyzedResultModal';

interface SavedImagesLibraryProps {
  items: SavedImageRecord[];
  stats: StorageStats;
  isLoading: boolean;
  onDelete: (id: string) => Promise<void>;
  onRemoveBackground: (id: string) => Promise<void>;
}

export function SavedImagesLibrary({
  items,
  stats,
  isLoading,
  onDelete,
  onRemoveBackground,
}: SavedImagesLibraryProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [removingBgId, setRemovingBgId] = useState<string | null>(null);
  const [analyzingId, setAnalyzingId] = useState<string | null>(null);
  const [analyzedResult, setAnalyzedResult] = useState<AnalyzedImageJson | null>(null);
  const [actionNotice, setActionNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [selectedItem, setSelectedItem] = useState<SavedImageRecord | null>(null);
  const [binaryItem, setBinaryItem] = useState<SavedImageRecord | null>(null);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.filename.toLowerCase().includes(q) ||
        item.sourceUrl.toLowerCase().includes(q)
    );
  }, [items, searchQuery]);

  const totalSavingsPercent =
    stats.totalOriginalBytes > 0
      ? Math.max(
          0,
          Math.round((stats.totalSavedBytes / stats.totalOriginalBytes) * 100)
        )
      : 0;

  async function handleCopyUrl(item: SavedImageRecord) {
    const fullUrl = `${window.location.origin}${item.urlPath}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedId(item.id);
      setTimeout(() => setCopiedId((prev) => (prev === item.id ? null : prev)), 2000);
    } catch {
      // Ignore clipboard failures
    }
  }

  async function handleDelete(id: string) {
    setDeletingId(id);
    try {
      await onDelete(id);
      if (selectedItem?.id === id) {
        setSelectedItem(null);
      }
    } finally {
      setDeletingId(null);
    }
  }

  async function handleRemoveBg(id: string) {
    setRemovingBgId(id);
    try {
      await onRemoveBackground(id);
    } finally {
      setRemovingBgId(null);
    }
  }

  async function handleAnalyze(id: string) {
    setAnalyzingId(id);
    setActionNotice(null);
    try {
      const res = await fetch(`/api/images/${encodeURIComponent(id)}/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bgTolerance: 32 }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'სურათის ამოცნობა ვერ მოხერხდა');
      }
      setAnalyzedResult(data.result as AnalyzedImageJson);
    } catch (err) {
      setActionNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'სურათის ამოცნობისას მოხდა შეცდომა',
      });
    } finally {
      setAnalyzingId(null);
    }
  }

  return (
    <section id="library" className="space-y-6" aria-labelledby="library-heading">
      {/* 4-column storage summary strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">შენახული ფაილები</div>
          <div className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {stats.totalFiles}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">ორიგინალი მოცულობა</div>
          <div className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {formatBytes(stats.totalOriginalBytes)}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">WebP მოცულობა</div>
          <div className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {formatBytes(stats.totalWebpBytes)}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">დაზოგილი სივრცე</div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-emerald-700 font-mono tabular-nums">
              {formatBytes(stats.totalSavedBytes)}
            </span>
            {stats.totalOriginalBytes > 0 && (
              <span className="text-xs font-mono tabular-nums text-emerald-700 font-medium">
                -{totalSavingsPercent}%
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Main library container */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 id="library-heading" className="text-base font-semibold text-slate-900">
              სერვერზე შენახული WebP სურათები
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              ყველა დამუშავებული ფაილი ავტომატურად ინახება სერვერის <code className="font-mono">storage/webp</code> საქაღალდეში
            </p>
          </div>

          <div className="flex items-center gap-3">
            <div className="relative flex-1 sm:w-64">
              <Search
                className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ძებნა ფაილით ან ლინკით..."
                aria-label="ძებნა შენახულ სურათებში"
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-blue-600 transition-colors"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0" role="group" aria-label="ჩვენების რეჟიმი">
              <button
                type="button"
                onClick={() => setViewMode('table')}
                aria-label="ცხრილის ხედი"
                className={`p-1.5 rounded-md transition-colors ${
                  viewMode === 'table'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                <List className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                aria-label="ბარათების ხედი"
                className={`p-1.5 rounded-md transition-colors ${
                  viewMode === 'grid'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        {actionNotice && (
          <div
            className={`mx-6 mt-4 px-3.5 py-2.5 rounded-lg border text-xs flex items-center justify-between gap-3 ${
              actionNotice.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            <span>{actionNotice.text}</span>
            <button
              type="button"
              onClick={() => setActionNotice(null)}
              aria-label="შეტყობინების დახურვა"
              className="opacity-70 hover:opacity-100"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {isLoading ? (
          <div className="divide-y divide-slate-100">
            {[0, 1, 2].map((row) => (
              <div key={row} className="px-6 py-4 flex items-center justify-between gap-4 animate-pulse">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-lg bg-slate-200 shrink-0" />
                  <div className="space-y-2">
                    <div className="h-3.5 w-48 bg-slate-200 rounded" />
                    <div className="h-3 w-72 bg-slate-100 rounded" />
                  </div>
                </div>
                <div className="h-3.5 w-24 bg-slate-100 rounded" />
              </div>
            ))}
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <div className="w-11 h-11 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
              <ImageIcon className="w-5 h-5" aria-hidden="true" />
            </div>
            <h3 className="mt-3 text-sm font-semibold text-slate-900">
              {searchQuery ? 'შესაბამისი სურათი ვერ მოიძებნა' : 'სერვერზე სურათები ჯერ არ არის შენახული'}
            </h3>
            <p className="mt-1 text-xs text-slate-500 max-w-md mx-auto">
              {searchQuery
                ? 'სცადეთ სხვა საძიებო სიტყვა ან გაასუფთავეთ ფილტრი.'
                : 'ზემოთ ველში ჩასვით ნებისმიერი სურათის ბმული ან გამოიყენეთ სატესტო სურათი — 200px WebP ფაილი ავტომატურად გამოჩნდება აქ.'}
            </p>
          </div>
        ) : viewMode === 'table' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 pl-6 pr-3">სურათი და ფაილი</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">ორიგინალი → WebP ზომა</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">მოცულობა</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">დამატების დრო</th>
                  <th className="py-2.5 pl-3 pr-6 text-right whitespace-nowrap">მოქმედება</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredItems.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 pl-6 pr-3 max-w-md">
                      <div className="flex items-center gap-3.5">
                        <button
                          type="button"
                          onClick={() => setSelectedItem(item)}
                          className="w-12 h-12 rounded-lg border border-slate-200 checkerboard-surface overflow-hidden flex items-center justify-center shrink-0 hover:border-blue-500 transition-colors"
                          title="სრული პრევიუს ნახვა"
                        >
                          {!brokenImages[item.id] ? (
                            <img
                              src={item.previewDataUri || item.urlPath}
                              alt={item.filename}
                              referrerPolicy="no-referrer"
                              onError={() =>
                                setBrokenImages((prev) => ({ ...prev, [item.id]: true }))
                              }
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <ImageIcon className="w-4 h-4 text-slate-400" aria-hidden="true" />
                          )}
                        </button>
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => setSelectedItem(item)}
                            className="text-xs font-semibold font-mono text-slate-900 hover:text-blue-600 truncate block max-w-[280px] sm:max-w-[360px] text-left"
                          >
                            {item.filename}
                          </button>
                          <div className="mt-0.5 text-xs text-slate-500 truncate max-w-[280px] sm:max-w-[360px] font-mono">
                            {item.sourceUrl}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="py-3 px-3 text-right font-mono tabular-nums text-xs whitespace-nowrap">
                      <span className="text-slate-500">
                        {item.originalWidth}×{item.originalHeight}
                      </span>
                      <span className="mx-1.5 text-slate-400">→</span>
                      <span className="font-semibold text-slate-900">
                        {item.width}×{item.height} px
                      </span>
                    </td>

                    <td className="py-3 px-3 text-right font-mono tabular-nums text-xs whitespace-nowrap">
                      <div className="text-slate-900 font-semibold">
                        {formatBytes(item.webpBytes)}
                      </div>
                      <div className="text-[11px] text-emerald-700">
                        {formatBytes(item.originalBytes)} ·{' '}
                        {item.savingsPercent >= 0
                          ? `-${item.savingsPercent}%`
                          : `+${Math.abs(item.savingsPercent)}%`}
                      </div>
                    </td>

                    <td className="py-3 px-3 text-right font-mono tabular-nums text-xs text-slate-500 whitespace-nowrap">
                      {formatDateTime(item.createdAt)}
                    </td>

                    <td className="py-3 pl-3 pr-6 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => void handleRemoveBg(item.id)}
                          disabled={removingBgId === item.id}
                          title={
                            item.backgroundRemoved
                              ? 'ცარიელი სივრცის შეკვეცა'
                              : 'ფონის მოშორება და ცარიელი სივრცის შეკვეცა'
                          }
                          aria-label={`${item.filename} ფონის მოშორება და შეკვეცა`}
                          className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors disabled:opacity-50"
                        >
                          <Eraser className="w-4 h-4" aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleAnalyze(item.id)}
                          disabled={analyzingId === item.id}
                          title="სურათის ამოცნობა და JSON-ის შექმნა"
                          aria-label={`${item.filename} ამოცნობა და JSON-ის შექმნა`}
                          className="p-2 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors disabled:opacity-50"
                        >
                          {analyzingId === item.id ? (
                            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                          ) : (
                            <ScanSearch className="w-4 h-4" aria-hidden="true" />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => setBinaryItem(item)}
                          title="ბინარული კოდის ნახვა"
                          aria-label={`${item.filename} ბინარული კოდი`}
                          className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
                        >
                          <Binary className="w-4 h-4" aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleCopyUrl(item)}
                          title="სერვერის ლინკის კოპირება"
                          aria-label={`${item.filename} ლინკის კოპირება`}
                          className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
                        >
                          {copiedId === item.id ? (
                            <Check className="w-4 h-4 text-emerald-600" aria-hidden="true" />
                          ) : (
                            <Copy className="w-4 h-4" aria-hidden="true" />
                          )}
                        </button>

                        <a
                          href={`/api/images/${encodeURIComponent(item.id)}/download`}
                          download={item.filename}
                          title="WebP ფაილის ჩამოტვირთვა"
                          aria-label={`${item.filename} ჩამოტვირთვა`}
                          className="p-2 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                        >
                          <Download className="w-4 h-4" aria-hidden="true" />
                        </a>

                        <button
                          type="button"
                          onClick={() => void handleDelete(item.id)}
                          disabled={deletingId === item.id}
                          title="სერვერიდან წაშლა"
                          aria-label={`${item.filename} წაშლა`}
                          className="p-2 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors disabled:opacity-50"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredItems.map((item) => (
              <div
                key={item.id}
                className="border border-slate-200 rounded-xl overflow-hidden flex flex-col bg-white"
              >
                <button
                  type="button"
                  onClick={() => setSelectedItem(item)}
                  className="checkerboard-surface h-48 flex items-center justify-center p-4 border-b border-slate-200 overflow-hidden"
                >
                  {!brokenImages[item.id] ? (
                    <img
                      src={item.previewDataUri || item.urlPath}
                      alt={item.filename}
                      referrerPolicy="no-referrer"
                      onError={() =>
                        setBrokenImages((prev) => ({ ...prev, [item.id]: true }))
                      }
                      className="max-w-[250px] max-h-full w-auto h-auto rounded shadow-xs"
                    />
                  ) : (
                    <ImageIcon className="w-6 h-6 text-slate-400" aria-hidden="true" />
                  )}
                </button>

                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div className="space-y-1">
                    <div className="text-xs font-semibold font-mono text-slate-900 truncate">
                      {item.filename}
                    </div>
                    <div className="text-xs text-slate-500 font-mono tabular-nums flex flex-wrap items-center gap-x-1.5">
                      <span>
                        {item.width}×{item.height} px
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{formatBytes(item.webpBytes)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="text-emerald-700 font-medium">
                        {item.savingsPercent >= 0
                          ? `-${item.savingsPercent}%`
                          : `+${Math.abs(item.savingsPercent)}%`}
                      </span>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-400 font-mono tabular-nums">
                      {formatDateTime(item.createdAt)}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void handleRemoveBg(item.id)}
                        disabled={removingBgId === item.id}
                        className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100 disabled:opacity-50"
                        title={
                          item.backgroundRemoved
                            ? 'ცარიელი სივრცის შეკვეცა'
                            : 'ფონის მოშორება და შეკვეცა'
                        }
                      >
                        <Eraser className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleAnalyze(item.id)}
                        disabled={analyzingId === item.id}
                        className="p-1.5 text-slate-500 hover:text-blue-600 rounded-md hover:bg-blue-50 disabled:opacity-50"
                        title="სურათის ამოცნობა და JSON-ის შექმნა"
                      >
                        {analyzingId === item.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <ScanSearch className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setBinaryItem(item)}
                        className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100"
                        title="ბინარული კოდის ნახვა"
                      >
                        <Binary className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopyUrl(item)}
                        className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100"
                        title="ლინკის კოპირება"
                      >
                        {copiedId === item.id ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                      </button>
                      <a
                        href={`/api/images/${encodeURIComponent(item.id)}/download`}
                        download={item.filename}
                        className="p-1.5 text-slate-500 hover:text-blue-600 rounded-md hover:bg-blue-50"
                        title="ჩამოტვირთვა"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      </a>
                      <button
                        type="button"
                        onClick={() => void handleDelete(item.id)}
                        disabled={deletingId === item.id}
                        className="p-1.5 text-slate-500 hover:text-red-600 rounded-md hover:bg-red-50 disabled:opacity-50"
                        title="წაშლა"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Preview Modal */}
      {selectedItem && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-filename"
          onClick={() => setSelectedItem(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl max-w-lg w-full overflow-hidden shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
              <h3 id="modal-filename" className="text-sm font-semibold font-mono text-slate-900 truncate">
                {selectedItem.filename}
              </h3>
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                aria-label="დახურვა"
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="checkerboard-surface p-8 flex items-center justify-center border-b border-slate-200">
              <img
                src={selectedItem.previewDataUri || selectedItem.urlPath}
                alt={selectedItem.filename}
                referrerPolicy="no-referrer"
                className="max-w-full max-h-[360px] w-auto h-auto rounded shadow-sm"
              />
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="text-slate-500">საბოლოო ზომა</div>
                  <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                    {selectedItem.width} × {selectedItem.height} px (WEBP)
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">რეჟიმი და ხარისხი</div>
                  <div className="font-medium text-slate-900 mt-0.5">
                    {getModeLabel(selectedItem.mode, selectedItem.targetSize ?? 200)} · {selectedItem.quality}%
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">ფაილის მოცულობა</div>
                  <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                    {formatBytes(selectedItem.originalBytes)} → {formatBytes(selectedItem.webpBytes)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">სერვერის გზა</div>
                  <div className="font-mono text-slate-700 truncate mt-0.5">
                    {selectedItem.urlPath}
                  </div>
                </div>
              </div>

              <div className="pt-2 flex flex-wrap items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={removingBgId === selectedItem.id}
                  onClick={() => void handleRemoveBg(selectedItem.id)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Eraser className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {removingBgId === selectedItem.id
                      ? 'მუშავდება...'
                      : selectedItem.backgroundRemoved
                        ? 'ცარიელი სივრცის შეკვეცა'
                        : 'ფონის მოშორება და შეკვეცა'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={analyzingId === selectedItem.id}
                  onClick={() => void handleAnalyze(selectedItem.id)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {analyzingId === selectedItem.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <ScanSearch className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>ამოცნობა → JSON</span>
                </button>
                <button
                  type="button"
                  onClick={() => setBinaryItem(selectedItem)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <Binary className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>ბინარული კოდი</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyUrl(selectedItem)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  {copiedId === selectedItem.id ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                      <span>დაკოპირდა</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>ლინკის კოპირება</span>
                    </>
                  )}
                </button>
                <a
                  href={`/api/images/${encodeURIComponent(selectedItem.id)}/download`}
                  download={selectedItem.filename}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>ჩამოტვირთვა</span>
                </a>
              </div>
            </div>
          </div>
        </div>
      )}

      {binaryItem && (
        <BinaryInspectorModal
          item={binaryItem}
          onClose={() => setBinaryItem(null)}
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
