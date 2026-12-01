import type { HistoryItem } from '../types/media';

const HISTORY_KEY = 'grabit_download_history_v1';
const THEME_KEY = 'grabit_theme_v1';
const LEGAL_CONSENT_KEY = 'grabit_legal_notice_ack_v1';
const MAX_HISTORY_ITEMS = 40;

export function loadHistory(): HistoryItem[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, MAX_HISTORY_ITEMS);
  } catch {
    return [];
  }
}

export function saveHistory(items: HistoryItem[]): void {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, MAX_HISTORY_ITEMS)));
  } catch {
    // Ignore storage quota errors
  }
}

export function appendHistoryItem(item: HistoryItem): HistoryItem[] {
  const existing = loadHistory();
  const filtered = existing.filter(
    (entry) => !(entry.url === item.url && entry.qualitySummary === item.qualitySummary),
  );
  const next = [item, ...filtered].slice(0, MAX_HISTORY_ITEMS);
  saveHistory(next);
  return next;
}

export function removeHistoryItem(id: string): HistoryItem[] {
  const next = loadHistory().filter((item) => item.id !== id);
  saveHistory(next);
  return next;
}

export function clearHistoryStorage(): void {
  try {
    localStorage.removeItem(HISTORY_KEY);
  } catch {
    // Ignore
  }
}

export type ThemeMode = 'dark' | 'light';

export function loadTheme(): ThemeMode {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    // Ignore
  }
  return 'dark';
}

export function saveTheme(theme: ThemeMode): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Ignore
  }
}

export function hasAcceptedLegalNotice(): boolean {
  try {
    return localStorage.getItem(LEGAL_CONSENT_KEY) === 'true';
  } catch {
    return false;
  }
}

export function markLegalNoticeAccepted(): void {
  try {
    localStorage.setItem(LEGAL_CONSENT_KEY, 'true');
  } catch {
    // Ignore
  }
}
