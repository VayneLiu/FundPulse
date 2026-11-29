import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ImagePlus,
  KeyRound,
  Loader2,
  Lock,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import type {
  ImportConfigResponse,
  ImportedFundPreview,
  ScreenshotImportResponse,
  WatchlistItem,
} from '../types/fund';
import { formatMoney, formatNav } from '../utils/calc';
import { authFetch } from '../utils/apiClient';
import {
  STORAGE_KEYS,
  safeGetStorage,
  safeRemoveStorage,
  safeSetStorage,
} from '../utils/storage';

interface ScreenshotImportModalProps {
  open: boolean;
  onClose: () => void;
  onImport: (incoming: WatchlistItem[], mode: 'merge' | 'replace' | 'replace_holdings') => void;
}

interface EditableRow extends ImportedFundPreview {
  id: string;
  selected: boolean;
  codeInput: string;
  sharesInput: string;
  costInput: string;
}

interface PreviewFile {
  id: string;
  file: File;
  url: string;
}

export function ScreenshotImportModal({
  open,
  onClose,
  onImport,
}: ScreenshotImportModalProps) {
  const [config, setConfig] = useState<ImportConfigResponse | null>(null);
  const [configLoading, setConfigLoading] = useState(false);

  const [files, setFiles] = useState<PreviewFile[]>([]);
  const [passcode, setPasscode] = useState(
    () => safeGetStorage(STORAGE_KEYS.IMPORT_PASSCODE) ?? '',
  );
  const [passcodeUnlocked, setPasscodeUnlocked] = useState(false);
  const [verifyingPasscode, setVerifyingPasscode] = useState(false);

  const [userApiKey, setUserApiKey] = useState(
    () => safeGetStorage(STORAGE_KEYS.USER_GEMINI_KEY) ?? '',
  );
  const [useCustomKey, setUseCustomKey] = useState(false);

  const [recognizing, setRecognizing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultMeta, setResultMeta] = useState<Omit<ScreenshotImportResponse, 'items'> | null>(null);
  const [rows, setRows] = useState<EditableRow[]>([]);
  const [preserveWatching, setPreserveWatching] = useState(true);
  const [isDragging, setIsDragging] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // 打开弹窗时拉取后端配置，并自动校验已缓存的口令（若有）
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setConfigLoading(true);
    setError(null);

    authFetch('/api/funds/import-config', {}, { triggerLogoutOn401: false })
      .then((r) => (r.ok ? r.json() : null))
      .then(async (data: ImportConfigResponse | null) => {
        if (cancelled || !data) return;
        setConfig(data);
        if (!data.server_key_configured) {
          setUseCustomKey(true);
          setPasscodeUnlocked(true);
          return;
        }
        setUseCustomKey(false);
        if (!data.passcode_required) {
          setPasscodeUnlocked(true);
          return;
        }
        // 服务端开启了口令门禁：若本地有缓存口令则静默校验一次，否则保持锁定状态
        const saved = safeGetStorage(STORAGE_KEYS.IMPORT_PASSCODE)?.trim() ?? '';
        if (!saved) {
          setPasscodeUnlocked(false);
          return;
        }
        try {
          const check = await fetch('/api/funds/verify-import-passcode', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ passcode: saved }),
          });
          if (!cancelled) {
            if (check.ok) {
              setPasscode(saved);
              setPasscodeUnlocked(true);
            } else {
              safeRemoveStorage(STORAGE_KEYS.IMPORT_PASSCODE);
              setPasscode('');
              setPasscodeUnlocked(false);
            }
          }
        } catch {
          if (!cancelled) setPasscodeUnlocked(false);
        }
      })
      .finally(() => {
        if (!cancelled) setConfigLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open]);

  const clearFiles = useCallback(() => {
    setFiles((prev) => {
      prev.forEach((pf) => URL.revokeObjectURL(pf.url));
      return [];
    });
  }, []);

  useEffect(() => {
    if (!open) {
      clearFiles();
      setRows([]);
      setResultMeta(null);
      setError(null);
      setRecognizing(false);
    }
  }, [open, clearFiles]);

  const needsPasscodeGate = Boolean(
    config?.server_key_configured &&
      config.passcode_required &&
      !useCustomKey &&
      !passcodeUnlocked,
  );

  const appendFiles = useCallback(
    (incomingList: FileList | File[]) => {
      const maxFiles = config?.max_files ?? 5;
      const valid = Array.from(incomingList).filter((f) => f.type.startsWith('image/'));
      if (valid.length === 0) return;
      setError(null);
      setFiles((prev) => {
        const remain = Math.max(0, maxFiles - prev.length);
        const toAdd = valid.slice(0, remain).map((file, idx) => ({
          id: `${Date.now()}-${idx}-${file.name}`,
          file,
          url: URL.createObjectURL(file),
        }));
        return [...prev, ...toAdd];
      });
    },
    [config?.max_files],
  );

  // 已解锁且在上传页时支持 Cmd+V / Ctrl+V 直接粘贴截图
  useEffect(() => {
    if (!open) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const handlePaste = (e: ClipboardEvent) => {
      if (needsPasscodeGate || rows.length > 0) return;
      const pastedFiles: File[] = [];
      for (const item of Array.from(e.clipboardData?.items ?? [])) {
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) pastedFiles.push(f);
        }
      }
      if (pastedFiles.length > 0) {
        e.preventDefault();
        appendFiles(pastedFiles);
      }
    };
    window.addEventListener('keydown', handleEsc);
    window.addEventListener('paste', handlePaste);
    return () => {
      window.removeEventListener('keydown', handleEsc);
      window.removeEventListener('paste', handlePaste);
    };
  }, [open, needsPasscodeGate, rows.length, appendFiles, onClose]);

  const handleUnlockPasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = passcode.trim();
    if (!trimmed) {
      setError('请输入解锁密码');
      return;
    }
    setVerifyingPasscode(true);
    setError(null);
    try {
      const resp = await fetch('/api/funds/verify-import-passcode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: trimmed }),
      });
      if (!resp.ok) {
        const errBody = (await resp.json().catch(() => null)) as { detail?: string } | null;
        throw new Error(errBody?.detail || '密码不正确，请重新输入');
      }
      safeSetStorage(STORAGE_KEYS.IMPORT_PASSCODE, trimmed);
      setPasscodeUnlocked(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : '密码校验失败');
    } finally {
      setVerifyingPasscode(false);
    }
  };

  const handleRelock = () => {
    safeRemoveStorage(STORAGE_KEYS.IMPORT_PASSCODE);
    setPasscode('');
    setPasscodeUnlocked(false);
    clearFiles();
    setRows([]);
    setResultMeta(null);
    setError(null);
  };

  const removeFile = (id: string) => {
    setFiles((prev) => {
      const target = prev.find((x) => x.id === id);
      if (target) URL.revokeObjectURL(target.url);
      return prev.filter((x) => x.id !== id);
    });
  };

  const handleAnalyze = async () => {
    if (files.length === 0) {
      setError('请先上传或粘贴至少 1 张基金持仓截图');
      return;
    }

    if (useCustomKey && userApiKey.trim()) {
      safeSetStorage(STORAGE_KEYS.USER_GEMINI_KEY, userApiKey.trim());
    }

    setRecognizing(true);
    setError(null);

    try {
      const formData = new FormData();
      for (const pf of files) {
        formData.append('files', pf.file);
      }
      if (!useCustomKey && passcode.trim()) {
        formData.append('passcode', passcode.trim());
      }

      const headers: Record<string, string> = {};
      if (useCustomKey && userApiKey.trim()) {
        headers['X-Gemini-Api-Key'] = userApiKey.trim();
      }

      const resp = await authFetch(
        '/api/funds/import-screenshot',
        {
          method: 'POST',
          headers,
          body: formData,
        },
        { triggerLogoutOn401: false },
      );

      if (!resp.ok) {
        const errBody = (await resp.json().catch(() => null)) as { detail?: string } | null;
        if (resp.status === 401 && !useCustomKey && config?.passcode_required) {
          setPasscodeUnlocked(false);
          safeRemoveStorage(STORAGE_KEYS.IMPORT_PASSCODE);
        }
        throw new Error(errBody?.detail || `识别请求失败 (${resp.status})`);
      }

      const data = (await resp.json()) as ScreenshotImportResponse;
      if (data.items.length === 0) {
        throw new Error('未在截图中识别到有效的基金持仓条目，请确保截图清晰完整');
      }

      setResultMeta({
        extracted_total_amount: data.extracted_total_amount,
        extracted_total_profit: data.extracted_total_profit,
        computed_total_amount: data.computed_total_amount,
        matched_count: data.matched_count,
        total_count: data.total_count,
      });

      setRows(
        data.items.map((item, idx) => ({
          ...item,
          id: `${idx}-${item.raw_name}`,
          selected: Boolean(item.matched_code),
          codeInput: item.matched_code ?? '',
          sharesInput: item.shares > 0 ? String(item.shares) : '',
          costInput: item.cost_price !== null ? String(item.cost_price) : '',
        })),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '识别失败，请稍后重试');
    } finally {
      setRecognizing(false);
    }
  };

  const handleCandidateChange = (rowId: string, newCode: string) => {
    setRows((prev) =>
      prev.map((row) => {
        if (row.id !== rowId) return row;
        const cand = row.candidates.find((c) => c.code === newCode);
        const nextNav = cand?.nav ?? row.nav;
        let nextShares = row.sharesInput;
        let nextCost = row.costInput;
        if (cand?.nav && cand.nav > 0 && row.holding_amount && row.holding_amount > 0) {
          const calcShares = Number((row.holding_amount / cand.nav).toFixed(2));
          nextShares = String(calcShares);
          if (row.holding_profit !== null && calcShares > 0) {
            const totalCost = row.holding_amount - row.holding_profit;
            if (totalCost > 0) {
              nextCost = (totalCost / calcShares).toFixed(4);
            }
          }
        }
        return {
          ...row,
          codeInput: newCode,
          matched_code: newCode,
          matched_name: cand?.name ?? row.matched_name,
          nav: nextNav,
          nav_date: cand?.nav_date ?? row.nav_date,
          sharesInput: nextShares,
          costInput: nextCost,
          selected: /^\d{6}$/.test(newCode),
        };
      }),
    );
  };

  const selectedValidRows = useMemo(
    () => rows.filter((r) => r.selected && /^\d{6}$/.test(r.codeInput.trim())),
    [rows],
  );

  const selectedTotalValue = useMemo(() => {
    let sum = 0;
    for (const r of selectedValidRows) {
      const sh = Number(r.sharesInput) || 0;
      if (sh > 0 && r.nav) sum += sh * r.nav;
    }
    return sum;
  }, [selectedValidRows]);

  const handleConfirmImport = (mode: 'merge' | 'replace') => {
    const now = Date.now();
    const seen = new Set<string>();
    const incoming: WatchlistItem[] = [];

    selectedValidRows.forEach((row, idx) => {
      const code = row.codeInput.trim();
      if (seen.has(code)) return;
      seen.add(code);

      const shares = Math.max(0, Number(row.sharesInput) || 0);
      const parsedCost = Number(row.costInput);
      const costPrice =
        row.costInput.trim() !== '' && Number.isFinite(parsedCost) && parsedCost > 0
          ? Number(parsedCost.toFixed(4))
          : null;

      incoming.push({
        code,
        nameHint: row.matched_name ?? row.raw_name,
        shares: Number(shares.toFixed(2)),
        costPrice,
        pinned: false,
        addedAt: now + idx,
      });
    });

    if (incoming.length === 0) {
      setError('请至少勾选 1 只含有效 6 位代码的基金');
      return;
    }

    onImport(incoming, mode === 'replace' && preserveWatching ? 'replace_holdings' : mode);
    onClose();
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 px-4 py-6 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="AI 截图识别导入持仓"
        className={`flex max-h-[90vh] w-full flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-[#0E1223] shadow-2xl ${
          needsPasscodeGate ? 'max-w-md' : 'max-w-4xl'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* 头部 */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-sky-400/30 bg-sky-500/15 text-sky-400">
              {needsPasscodeGate ? (
                <Lock className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Sparkles className="h-4 w-4" aria-hidden="true" />
              )}
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                {needsPasscodeGate ? '输入密码解锁截图识别' : 'AI 截图识别持仓'}
              </h2>
              <p className="text-xs text-slate-400">
                {needsPasscodeGate
                  ? '该功能已启用防刷保护，验证通过后即可上传持仓截图'
                  : '支持支付宝、天天基金、理财通长截图，自动匹配 6 位代码并折算份额与成本价'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭截图导入弹窗"
            className="cursor-pointer rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* 主体内容区 */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {configLoading ? (
            <div className="flex items-center justify-center py-12 text-sm text-slate-400">
              <Loader2 className="mr-2 h-4 w-4 animate-spin text-sky-400" />
              正在检查服务配置…
            </div>
          ) : needsPasscodeGate ? (
            /* 密码门禁解锁界面 */
            <form onSubmit={handleUnlockPasscode} className="space-y-4">
              <div>
                <label
                  htmlFor="unlock-passcode"
                  className="block text-xs font-medium text-slate-300"
                >
                  访问密码
                </label>
                <input
                  id="unlock-passcode"
                  type="password"
                  autoFocus
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="请输入你设置的截图识别密码"
                  className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3.5 py-2.5 text-sm text-slate-100 focus:border-sky-400 focus:outline-none"
                />
                <p className="mt-1.5 text-xs text-slate-500">
                  验证通过后将记住在当前浏览器，无需每次重复输入
                </p>
              </div>

              {error ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              ) : null}

              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setUseCustomKey(true);
                    setError(null);
                  }}
                  className="cursor-pointer text-xs text-slate-400 hover:text-sky-300"
                >
                  改用我自己的 Gemini Key
                </button>
                <button
                  type="submit"
                  disabled={verifyingPasscode}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-60"
                >
                  {verifyingPasscode ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Unlock className="h-3.5 w-3.5" />
                  )}
                  验证并解锁
                </button>
              </div>
            </form>
          ) : rows.length === 0 ? (
            <>
              {/* 上传 / 拖拽 / 粘贴区 */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  appendFiles(e.dataTransfer.files);
                }}
                onClick={() => fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors ${
                  isDragging
                    ? 'border-sky-400 bg-sky-500/10'
                    : 'border-slate-700 bg-slate-950/50 hover:border-slate-500 hover:bg-slate-900/50'
                }`}
              >
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-800/90 text-sky-400">
                  <Upload className="h-6 w-6" aria-hidden="true" />
                </div>
                <p className="mt-3 text-sm font-medium text-slate-200">
                  点击选择、拖拽持仓截图，或直接按{' '}
                  <kbd className="rounded bg-slate-800 px-1.5 py-0.5 font-mono-num text-xs">
                    Cmd+V
                  </kbd>{' '}
                  粘贴
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  支持 PNG / JPG / WebP，单次最多 {config?.max_files ?? 5} 张（建议露出基金末尾 A/C 类别）
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  onChange={(e) => {
                    if (e.target.files) appendFiles(e.target.files);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
              </div>

              {/* 已选缩略图预览 */}
              {files.length > 0 ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {files.map((pf) => (
                    <div
                      key={pf.id}
                      className="group relative overflow-hidden rounded-xl border border-slate-700/80 bg-slate-950"
                    >
                      <img
                        src={pf.url}
                        alt={pf.file.name}
                        className="h-28 w-full object-cover object-top opacity-90"
                      />
                      <button
                        type="button"
                        onClick={() => removeFile(pf.id)}
                        aria-label={`移除 ${pf.file.name}`}
                        className="absolute right-1.5 top-1.5 cursor-pointer rounded-md bg-slate-950/85 p-1 text-slate-300 hover:bg-red-500/80 hover:text-white"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <div className="truncate bg-slate-900/90 px-2 py-1 text-[11px] text-slate-400">
                        {pf.file.name}
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}

              {/* 状态 / 个人 Key 区 */}
              <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 font-medium text-slate-300">
                    {config?.server_key_configured && !useCustomKey ? (
                      <>
                        <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                        <span>
                          已解锁服务端内置识别（{config.model}）
                        </span>
                      </>
                    ) : (
                      <>
                        <KeyRound className="h-4 w-4 text-sky-400" aria-hidden="true" />
                        <span>使用个人 Gemini API Key（仅存本地浏览器）</span>
                      </>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    {config?.server_key_configured && config.passcode_required && !useCustomKey ? (
                      <button
                        type="button"
                        onClick={handleRelock}
                        className="cursor-pointer text-slate-400 hover:text-amber-300"
                      >
                        重新锁定
                      </button>
                    ) : null}
                    {config?.server_key_configured ? (
                      <button
                        type="button"
                        onClick={() => setUseCustomKey((v) => !v)}
                        className="cursor-pointer text-sky-400 hover:text-sky-300"
                      >
                        {useCustomKey ? '切回密码解锁模式' : '改用个人 Key'}
                      </button>
                    ) : null}
                  </div>
                </div>

                {useCustomKey ? (
                  <div>
                    <label htmlFor="user-gemini-key" className="block text-xs text-slate-400">
                      Gemini API Key（不会保存到服务器）
                    </label>
                    <input
                      id="user-gemini-key"
                      type="password"
                      value={userApiKey}
                      onChange={(e) => setUserApiKey(e.target.value)}
                      placeholder="AIzaSy..."
                      className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 font-mono-num text-sm text-slate-100 focus:border-sky-400 focus:outline-none"
                    />
                  </div>
                ) : null}
              </div>
            </>
          ) : (
            /* 识别结果核对表 */
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center gap-4 text-slate-300">
                  <span>
                    已勾选{' '}
                    <strong className="font-mono-num text-sky-300">
                      {selectedValidRows.length} / {rows.length}
                    </strong>{' '}
                    只基金
                  </span>
                  <span>
                    折算总市值：
                    <strong className="font-mono-num text-slate-100">
                      {formatMoney(selectedTotalValue)}
                    </strong>
                  </span>
                  {resultMeta?.extracted_total_amount ? (
                    <span className="text-slate-400">
                      截图顶部总额：
                      <span className="font-mono-num text-slate-300">
                        {formatMoney(resultMeta.extracted_total_amount)}
                      </span>
                    </span>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setRows([]);
                    setResultMeta(null);
                    setError(null);
                  }}
                  className="cursor-pointer text-xs text-sky-400 hover:text-sky-300"
                >
                  重新上传截图
                </button>
              </div>

              <div className="overflow-x-auto rounded-xl border border-slate-800">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 bg-slate-900/80 text-slate-400">
                      <th className="py-2.5 pl-3 pr-2 w-8">选</th>
                      <th className="px-2 py-2.5">识别基金 / 代码匹配</th>
                      <th className="px-2 py-2.5 text-right">参考净值</th>
                      <th className="px-2 py-2.5 text-right">持有份额（可改）</th>
                      <th className="py-2.5 pl-2 pr-3 text-right">成本单价（可改）</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {rows.map((row) => (
                      <tr key={row.id} className="hover:bg-slate-800/35">
                        <td className="py-2.5 pl-3 pr-2">
                          <input
                            type="checkbox"
                            checked={row.selected}
                            onChange={(e) =>
                              setRows((prev) =>
                                prev.map((r) =>
                                  r.id === row.id ? { ...r, selected: e.target.checked } : r,
                                ),
                              )
                            }
                            className="h-4 w-4 cursor-pointer accent-sky-400"
                          />
                        </td>
                        <td className="px-2 py-2.5">
                          <div className="font-medium text-slate-100">{row.raw_name}</div>
                          <div className="mt-1 flex flex-wrap items-center gap-2">
                            {row.candidates.length > 0 ? (
                              <select
                                value={row.codeInput}
                                onChange={(e) => handleCandidateChange(row.id, e.target.value)}
                                className="max-w-[260px] rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono-num text-[11px] text-sky-300 focus:border-sky-400 focus:outline-none"
                              >
                                {!row.candidates.some((c) => c.code === row.codeInput) ? (
                                  <option value="">-- 请手动选择或输入 --</option>
                                ) : null}
                                {row.candidates.map((cand) => (
                                  <option key={cand.code} value={cand.code}>
                                    {cand.code} · {cand.name}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type="text"
                                maxLength={6}
                                value={row.codeInput}
                                onChange={(e) =>
                                  setRows((prev) =>
                                    prev.map((r) =>
                                      r.id === row.id
                                        ? {
                                            ...r,
                                            codeInput: e.target.value,
                                            selected: /^\d{6}$/.test(e.target.value),
                                          }
                                        : r,
                                    ),
                                  )
                                }
                                placeholder="手动输6位代码"
                                className="w-28 rounded border border-amber-500/50 bg-slate-950 px-2 py-1 font-mono-num text-[11px] text-amber-200 focus:outline-none"
                              />
                            )}
                            {row.match_status === 'ambiguous' ? (
                              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                                请核对 A/C 类
                              </span>
                            ) : row.match_status === 'unmatched' ? (
                              <span className="rounded bg-red-500/15 px-1.5 py-0.5 text-[10px] text-red-300">
                                未匹配
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono-num text-slate-300">
                          <div>{formatNav(row.nav)}</div>
                          <div className="text-[10px] text-slate-500">{row.nav_date ?? '--'}</div>
                        </td>
                        <td className="px-2 py-2.5 text-right">
                          <input
                            type="number"
                            step="0.01"
                            value={row.sharesInput}
                            onChange={(e) =>
                              setRows((prev) =>
                                prev.map((r) =>
                                  r.id === row.id ? { ...r, sharesInput: e.target.value } : r,
                                ),
                              )
                            }
                            className="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-right font-mono-num text-slate-100 focus:border-sky-400 focus:outline-none"
                          />
                        </td>
                        <td className="py-2.5 pl-2 pr-3 text-right">
                          <input
                            type="number"
                            step="0.0001"
                            value={row.costInput}
                            onChange={(e) =>
                              setRows((prev) =>
                                prev.map((r) =>
                                  r.id === row.id ? { ...r, costInput: e.target.value } : r,
                                ),
                              )
                            }
                            placeholder="选填"
                            className="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-right font-mono-num text-slate-100 focus:border-sky-400 focus:outline-none"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {!needsPasscodeGate && error ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          ) : null}
        </div>

        {/* 底部操作栏（未解锁密码时不显示识别按钮） */}
        {!needsPasscodeGate && !configLoading ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 px-5 py-3.5">
            {rows.length > 0 ? (
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={preserveWatching}
                  onChange={(e) => setPreserveWatching(e.target.checked)}
                  className="h-3.5 w-3.5 cursor-pointer accent-sky-400"
                />
                覆盖持仓时保留未持有的「自选关注」基金
              </label>
            ) : (
              <span className="text-xs text-slate-500">截图仅用于即时识别，不会被服务器保存</span>
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="cursor-pointer rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
              >
                取消
              </button>
              {rows.length === 0 ? (
                <button
                  type="button"
                  disabled={recognizing || files.length === 0}
                  onClick={handleAnalyze}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {recognizing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      正在 AI 识别与匹配净值…
                    </>
                  ) : (
                    <>
                      <ImagePlus className="h-3.5 w-3.5" />
                      开始识别持仓
                    </>
                  )}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={selectedValidRows.length === 0}
                    onClick={() => handleConfirmImport('merge')}
                    className="cursor-pointer rounded-lg border border-sky-500/50 bg-sky-500/15 px-3.5 py-2 text-xs font-medium text-sky-300 hover:bg-sky-500/25 disabled:opacity-40"
                  >
                    合并导入 ({selectedValidRows.length})
                  </button>
                  <button
                    type="button"
                    disabled={selectedValidRows.length === 0}
                    onClick={() => handleConfirmImport('replace')}
                    className="cursor-pointer rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-40"
                  >
                    完全覆盖导入 ({selectedValidRows.length})
                  </button>
                </>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
