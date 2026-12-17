// Figures in messages and reports, pinned to one locale so numbers read the
// same everywhere

export function plural(count, singular, pluralForm = `${singular}s`) {
  return `${count.toLocaleString('en-US')} ${count === 1 ? singular : pluralForm}`;
}

// Decimal units, as browser dev tools use them; `trim` drops trailing zeros
// where figures don’t line up in columns
export function formatBytes(bytes, { trim = false } = {}) {
  const abs = Math.abs(bytes);
  const [value, unit, digits] = abs < 1000 ? [bytes, 'B', 0]
    : abs < 1000 ** 2 ? [bytes / 1000, 'kB', 1]
      : abs < 1000 ** 3 ? [bytes / 1000 ** 2, 'MB', 2]
        : [bytes / 1000 ** 3, 'GB', 2];
  const fixed = value.toFixed(digits);
  return `${trim ? Number(fixed) : fixed} ${unit}`;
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