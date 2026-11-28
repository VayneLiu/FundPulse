import {
  compressToEncodedURIComponent,
  decompressFromEncodedURIComponent,
} from 'lz-string';
import type { WatchlistItem } from '../types/fund';

interface CompactItem {
  c: string; // code
  s: number; // shares
  p?: number; // costPrice
  t?: 1; // pinned
  n?: string; // nameHint
}

interface ExportEnvelope {
  version: 1;
  exportedAt: string;
  items: WatchlistItem[];
}

const CODE_REGEX = /^\d{6}$/;

/**
 * 编码自选与持仓为紧凑 URL Hash 同步串（数据仅存本地与链接，不经云端）
 */
export function encodeWatchlistToHash(items: WatchlistItem[]): string {
  const compact: CompactItem[] = items.map((it) => {
    const obj: CompactItem = {
      c: it.code,
      s: Number(it.shares.toFixed(2)),
    };
    if (it.costPrice !== null && it.costPrice > 0) {
      obj.p = Number(it.costPrice.toFixed(4));
    }
    if (it.pinned) {
      obj.t = 1;
    }
    if (it.nameHint) {
      obj.n = it.nameHint.slice(0, 24);
    }
    return obj;
  });
  const encoded = compressToEncodedURIComponent(JSON.stringify({ v: 1, d: compact }));
  return `#sync=${encoded}`;
}

export function decodeWatchlistFromHash(hash: string): WatchlistItem[] | null {
  const prefix = '#sync=';
  if (!hash.startsWith(prefix)) return null;
  const raw = hash.slice(prefix.length).trim();
  if (!raw) return null;

  try {
    const jsonText = decompressFromEncodedURIComponent(raw);
    if (!jsonText) return null;
    const parsed = JSON.parse(jsonText) as { v?: number; d?: unknown };
    if (parsed.v !== 1 || !Array.isArray(parsed.d)) return null;

    const now = Date.now();
    const valid: WatchlistItem[] = [];
    const seen = new Set<string>();

    for (const row of parsed.d as CompactItem[]) {
      if (!row || typeof row.c !== 'string' || !CODE_REGEX.test(row.c)) continue;
      if (seen.has(row.c)) continue;
      seen.add(row.c);

      const shares = typeof row.s === 'number' && Number.isFinite(row.s) && row.s >= 0 ? row.s : 0;
      const costPrice =
        typeof row.p === 'number' && Number.isFinite(row.p) && row.p > 0 ? row.p : null;

      valid.push({
        code: row.c,
        nameHint: typeof row.n === 'string' ? row.n : undefined,
        shares,
        costPrice,
        pinned: row.t === 1,
        addedAt: now,
      });
    }

    return valid.length > 0 ? valid : null;
  } catch {
    return null;
  }
}

export function serializeWatchlistJson(items: WatchlistItem[]): string {
  const envelope: ExportEnvelope = {
    version: 1,
    exportedAt: new Date().toISOString(),
    items,
  };
  return JSON.stringify(envelope, null, 2);
}

export function parseWatchlistJson(rawText: string): WatchlistItem[] {
  const parsed = JSON.parse(rawText) as unknown;
  const sourceList = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as ExportEnvelope).items)
      ? (parsed as ExportEnvelope).items
      : null;

  if (!sourceList) {
    throw new Error('JSON 格式无效，未找到基金列表');
  }

  const now = Date.now();
  const seen = new Set<string>();
  const normalized: WatchlistItem[] = [];

  for (const entry of sourceList) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Partial<WatchlistItem>;
    const code = typeof item.code === 'string' ? item.code.trim() : '';
    if (!CODE_REGEX.test(code) || seen.has(code)) continue;
    seen.add(code);

    const shares =
      typeof item.shares === 'number' && Number.isFinite(item.shares) && item.shares >= 0
        ? Number(item.shares.toFixed(2))
        : 0;
    const costPrice =
      typeof item.costPrice === 'number' && Number.isFinite(item.costPrice) && item.costPrice > 0
        ? Number(item.costPrice.toFixed(4))
        : null;

    normalized.push({
      code,
      nameHint: typeof item.nameHint === 'string' ? item.nameHint : undefined,
      shares,
      costPrice,
      pinned: Boolean(item.pinned),
      addedAt: typeof item.addedAt === 'number' ? item.addedAt : now,
    });
  }

  if (normalized.length === 0) {
    throw new Error('未在导入内容中发现有效的 6 位基金代码');
  }
  return normalized;
}
