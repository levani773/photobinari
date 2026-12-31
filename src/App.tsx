import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { ConversionWorkbench } from './components/ConversionWorkbench';
import { SavedImagesLibrary } from './components/SavedImagesLibrary';
import { ApiKeyPanel } from './components/ApiKeyPanel';
import type { SavedImageRecord, StorageStats } from './types';

const EMPTY_STATS: StorageStats = {
  totalFiles: 0,
  totalOriginalBytes: 0,
  totalWebpBytes: 0,
  totalSavedBytes: 0,
};

export default function App() {
  const [items, setItems] = useState<SavedImageRecord[]>([]);
  const [stats, setStats] = useState<StorageStats>(EMPTY_STATS);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const previewCacheRef = useRef<Map<string, string>>(new Map());

  const loadImages = useCallback(async (silent = false) => {
    if (!silent) setIsLoading(true);
    else setIsRefreshing(true);

    try {
      const response = await fetch('/api/images');
      if (!response.ok) return;
      const data = await response.json();
      const loadedItems: SavedImageRecord[] = Array.isArray(data.items)
        ? data.items.map((item: SavedImageRecord) => {
            const cachedPreview = previewCacheRef.current.get(item.id);
            return cachedPreview && !item.previewDataUri
              ? { ...item, previewDataUri: cachedPreview }
              : item;
          })
        : [];
      setItems(loadedItems);
      setStats(data.stats || EMPTY_STATS);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadImages(false);
  }, [loadImages]);

  function handleConverted(newRecords: SavedImageRecord[]) {
    if (newRecords.length === 0) return;
    for (const rec of newRecords) {
      if (rec.previewDataUri) {
        previewCacheRef.current.set(rec.id, rec.previewDataUri);
      }
    }
    void loadImages(true);
  }

  async function handleDelete(id: string) {
    const response = await fetch(`/api/images/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (response.ok) {
      await loadImages(true);
    }
  }

  async function handleRemoveBackground(id: string) {
    const response = await fetch(`/api/images/${encodeURIComponent(id)}/remove-bg`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bgTolerance: 32, trimEmpty: true }),
    });
    if (response.ok) {
      await loadImages(true);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Bar Contract: Brand wordmark — Nav links — 1 primary action */}
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#convert"
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            WebP Converter
          </a>

          <nav className="hidden sm:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a
              href="#convert"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              კონვერტაცია
            </a>
            <a
              href="#library"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              შენახული ფაილები
            </a>
            <a
              href="#api"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              API გასაღები
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => void loadImages(true)}
              disabled={isRefreshing}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>სიის განახლება</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8 space-y-8">
        <ConversionWorkbench onConverted={handleConverted} />
        <SavedImagesLibrary
          items={items}
          stats={stats}
          isLoading={isLoading}
          onDelete={handleDelete}
          onRemoveBackground={handleRemoveBackground}
        />
        <ApiKeyPanel />
      </main>
    </div>
  );
}
