export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB`;
}

export function formatDateTime(isoString: string): string {
  try {
    const date = new Date(isoString);
    return new Intl.DateTimeFormat('ka-GE', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return isoString;
  }
}

export function getModeLabel(mode: 'width' | 'cover' | 'inside', size = 200): string {
  switch (mode) {
    case 'cover':
      return `კვადრატი ${size}×${size}`;
    case 'inside':
      return `მაქს. მხარე ${size}px`;
    default:
      return `სიგანე ${size}px`;
  }
}
