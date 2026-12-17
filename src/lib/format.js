// Figures in messages and reports, pinned to one locale so numbers read the
// same everywhere

export function plural(count, singular, pluralForm = `${singular}s`) {
  return `${count.toLocaleString('en-US')} ${count === 1 ? singular : pluralForm}`;
}

// Decimal units, as browser dev tools use them
export function formatBytes(bytes) {
  const abs = Math.abs(bytes);
  if (abs < 1000) return `${bytes} B`;
  if (abs < 1000 ** 2) return `${(bytes / 1000).toFixed(1)} kB`;
  if (abs < 1000 ** 3) return `${(bytes / 1000 ** 2).toFixed(2)} MB`;
  return `${(bytes / 1000 ** 3).toFixed(2)} GB`;
}

export function formatPercent(part, whole) {
  if (!whole) return '0%';
  const value = (part / whole) * 100;
  return `${value > 0 && value < 0.1 ? '<0.1' : value.toFixed(1)}%`;
}

// “1.9 kB (12.0%)”
export function formatSaving(bytes, whole) {
  return `${formatBytes(bytes)} (${formatPercent(bytes, whole)})`;
}

export function formatDuration(seconds) {
  if (seconds < 60) return plural(seconds, 'second');
  if (seconds < 3600) return plural(Math.round(seconds / 60), 'minute');
  if (seconds < 86400) return plural(Math.round(seconds / 3600), 'hour');
  if (seconds < 86400 * 365) return plural(Math.round(seconds / 86400), 'day');
  return plural(Math.round(seconds / (86400 * 365)), 'year');
}