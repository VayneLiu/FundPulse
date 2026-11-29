import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, QrCode, Upload, X } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import type { WatchlistItem } from '../types/fund';
import {
  encodeWatchlistToHash,
  parseWatchlistJson,
  serializeWatchlistJson,
} from '../utils/syncCodec';

interface SyncModalProps {
  open: boolean;
  items: WatchlistItem[];
  onClose: () => void;
  onImport: (incoming: WatchlistItem[], mode: 'merge' | 'replace') => void;
}

export function SyncModal({ open, items, onClose, onImport }: SyncModalProps) {
  const [tab, setTab] = useState<'qr' | 'json'>('qr');
  const [copied, setCopied] = useState(false);
  const [jsonInput, setJsonInput] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, [open, onClose]);

  const syncUrl = useMemo(() => {
    if (!open || items.length === 0) return '';
    const hash = encodeWatchlistToHash(items);
    return `${window.location.origin}${window.location.pathname}${hash}`;
  }, [open, items]);

  if (!open) return null;

  const handleCopy = async () => {
    if (!syncUrl) return;
    try {
      await navigator.clipboard.writeText(syncUrl);
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setImportError('复制失败，请手动选中链接复制');
    }
  };

  const handleExportJson = () => {
    const content = serializeWatchlistJson(items);
    const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const now = new Date();
    const localDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
      now.getDate(),
    ).padStart(2, '0')}`;
    const link = document.createElement('a');
    link.href = url;
    link.download = `fundpulse-backup-${localDate}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setJsonInput(String(reader.result ?? ''));
      setImportError(null);
      setImportSuccess(null);
    };
    reader.readAsText(file);
  };

  const handleApplyJson = (mode: 'merge' | 'replace') => {
    setImportError(null);
    setImportSuccess(null);
    try {
      const parsed = parseWatchlistJson(jsonInput);
      onImport(parsed, mode);
      setImportSuccess(`已成功${mode === 'merge' ? '合并' : '覆盖'}导入 ${parsed.length} 只基金`);
      setJsonInput('');
    } catch (err) {
      setImportError(err instanceof Error ? err.message : '解析 JSON 失败');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 px-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="跨端同步与数据备份"
        className="w-full max-w-lg rounded-2xl border border-slate-700/80 bg-[#0E1223] p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-100">跨端同步与本地备份</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭同步弹窗"
            className="cursor-pointer rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-1.5 rounded-lg border border-slate-800 bg-slate-900/80 p-1">
          <button
            type="button"
            onClick={() => setTab('qr')}
            className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors ${
              tab === 'qr' ? 'bg-sky-500 text-slate-950' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
            手机扫码一键同步
          </button>
          <button
            type="button"
            onClick={() => setTab('json')}
            className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors ${
              tab === 'json' ? 'bg-sky-500 text-slate-950' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            JSON 文件备份/恢复
          </button>
        </div>

        {tab === 'qr' ? (
          <div className="mt-5 flex flex-col items-center text-center">
            {items.length === 0 ? (
              <p className="py-8 text-sm text-slate-400">当前暂无自选基金可同步</p>
            ) : (
              <>
                <div className="rounded-2xl bg-white p-4 shadow-lg">
                  <QRCodeSVG value={syncUrl} size={188} level="M" />
                </div>
                <p className="mt-3 text-xs leading-relaxed text-slate-400">
                  用手机相机或微信扫描上方二维码即可打开同步链接。
                  <br />
                  数据仅压缩编码在网址 Hash 中，<strong className="text-slate-200">不经过任何云端存储</strong>。
                </p>

                <div className="mt-4 flex w-full items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={syncUrl}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950/70 px-3 py-2 font-mono-num text-xs text-slate-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-2 text-xs font-medium text-slate-100 hover:bg-slate-700"
                  >
                    {copied ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        已复制
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        复制链接
                      </>
                    )}
                  </button>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
              <div>
                <div className="text-sm font-medium text-slate-100">导出当前备份</div>
                <div className="text-xs text-slate-400">
                  共 {items.length} 只基金（含份额、成本与置顶）
                </div>
              </div>
              <button
                type="button"
                onClick={handleExportJson}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
              >
                <Download className="h-3.5 w-3.5" />
                导出 JSON
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label htmlFor="json-import-area" className="text-xs font-medium text-slate-300">
                  导入 JSON 备份（上传文件或直接粘贴）
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1 text-xs text-sky-400 hover:text-sky-300">
                  <Upload className="h-3.5 w-3.5" />
                  选择文件
                  <input
                    type="file"
                    accept=".json,application/json"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>
              </div>
              <textarea
                id="json-import-area"
                rows={4}
                value={jsonInput}
                onChange={(e) => setJsonInput(e.target.value)}
                placeholder='{"version": 1, "items": [...]}'
                className="w-full rounded-lg border border-slate-700 bg-slate-950/70 p-2.5 font-mono-num text-xs text-slate-200 placeholder:text-slate-600 focus:border-sky-400 focus:outline-none"
              />
              {importError ? <p className="text-xs text-red-400">{importError}</p> : null}
              {importSuccess ? <p className="text-xs text-emerald-400">{importSuccess}</p> : null}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={!jsonInput.trim()}
                  onClick={() => handleApplyJson('merge')}
                  className="cursor-pointer rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-40"
                >
                  合并导入
                </button>
                <button
                  type="button"
                  disabled={!jsonInput.trim()}
                  onClick={() => handleApplyJson('replace')}
                  className="cursor-pointer rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-40"
                >
                  覆盖导入
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

interface HashImportConfirmModalProps {
  incoming: WatchlistItem[] | null;
  onConfirm: (mode: 'merge' | 'replace') => void;
  onCancel: () => void;
}

export function HashImportConfirmModal({
  incoming,
  onConfirm,
  onCancel,
}: HashImportConfirmModalProps) {
  useEffect(() => {
    if (!incoming) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [incoming, onCancel]);

  if (!incoming) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 px-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="确认导入跨端同步数据"
        className="w-full max-w-md rounded-2xl border border-sky-500/40 bg-[#0E1223] p-5 shadow-2xl"
      >
        <h2 className="text-base font-semibold text-slate-100">检测到跨端同步数据</h2>
        <p className="mt-1.5 text-xs text-slate-400">
          同步链接中包含 <strong className="font-mono-num text-sky-300">{incoming.length}</strong>{' '}
          只基金及对应持仓记录：
        </p>
        <ul className="mt-3 max-h-40 space-y-1.5 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs">
          {incoming.map((item) => (
            <li key={item.code} className="flex items-center justify-between gap-2 text-slate-300">
              <span className="truncate">
                <span className="font-mono-num text-sky-300 mr-2">{item.code}</span>
                {item.nameHint ?? ''}
              </span>
              <span className="font-mono-num shrink-0 text-slate-400">
                {item.shares > 0 ? `${item.shares} 份` : '仅关注'}
              </span>
            </li>
          ))}
        </ul>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="cursor-pointer rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-400 hover:bg-slate-800"
          >
            忽略
          </button>
          <button
            type="button"
            onClick={() => onConfirm('merge')}
            className="cursor-pointer rounded-lg border border-sky-500/50 bg-sky-500/15 px-3.5 py-2 text-xs font-medium text-sky-300 hover:bg-sky-500/25"
          >
            合并到现有列表
          </button>
          <button
            type="button"
            onClick={() => onConfirm('replace')}
            className="cursor-pointer rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
          >
            完全覆盖导入
          </button>
        </div>
      </div>
    </div>
  );
}
