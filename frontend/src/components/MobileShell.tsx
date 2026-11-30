import { useEffect, useRef, useState } from 'react';
import {
  Download,
  Eye,
  Flame,
  Globe,
  ImagePlus,
  LogOut,
  Moon,
  MoreHorizontal,
  Plus,
  QrCode,
  RefreshCw,
  Sun,
  User,
  Wallet,
  X,
} from 'lucide-react';
import { usePwaInstall } from '../hooks/usePwaInstall';
import type { ThemeMode } from '../hooks/useTheme';
import type { QuotesBatchResponse } from '../types/fund';

export type MobileTab = 'holdings' | 'watchlist' | 'brief' | 'market';

interface MobileTopBarProps {
  activeTab: MobileTab;
  userDisplayName: string;
  meta: Omit<QuotesBatchResponse, 'quotes'> | null;
  loading: boolean;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onOpenSearch: () => void;
  onOpenScreenshotImport: () => void;
  onOpenSync: () => void;
  onRefresh: () => void;
  onLogout: () => void;
}

const TAB_TITLE: Record<MobileTab, string> = {
  holdings: '持仓',
  watchlist: '自选',
  brief: '今日复盘',
  market: '全球行情',
};

export function MobileTopBar({
  activeTab,
  userDisplayName,
  meta,
  loading,
  theme,
  onToggleTheme,
  onOpenSearch,
  onOpenScreenshotImport,
  onOpenSync,
  onRefresh,
  onLogout,
}: MobileTopBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [installGuideOpen, setInstallGuideOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const { isStandalone, isIos, triggerInstall } = usePwaInstall();

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [menuOpen]);

  useEffect(() => {
    if (!installGuideOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setInstallGuideOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [installGuideOpen]);

  const handleInstallClick = async () => {
    setMenuOpen(false);
    const outcome = await triggerInstall();
    if (outcome === 'guide') {
      setInstallGuideOpen(true);
    }
  };

  const isTrading = meta?.market_status === 'trading';
  const isSettlement = meta?.market_status === 'after_hours_settlement';
  const confirmedCount = meta?.confirmed_count ?? 0;
  const totalCount = meta?.total_count ?? 0;

  return (
    <div className="mb-3 flex items-center justify-between gap-2 md:hidden">
      {/* 左侧大标题 + 极轻状态点 */}
      <div className="flex min-w-0 items-baseline gap-2">
        <h1 className="text-[22px] font-bold tracking-tight text-slate-50">
          {TAB_TITLE[activeTab]}
        </h1>
        <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              isTrading
                ? 'bg-red-400 animate-pulse-soft'
                : isSettlement
                  ? 'bg-sky-400 animate-pulse-soft'
                  : 'bg-slate-500'
            }`}
          />
          <span>{meta?.market_label ?? '连接中'}</span>
          {totalCount > 0 ? (
            <span
              className={`font-mono-num ${
                confirmedCount > 0 ? 'text-sky-400' : 'text-slate-500'
              }`}
            >
              · 实际 {confirmedCount}/{totalCount}
            </span>
          ) : null}
        </span>
      </div>

      {/* 右侧极简「刷新」与「···」更多菜单（添加基金收纳至菜单首项） */}
      <div className="relative flex shrink-0 items-center gap-1.5" ref={menuRef}>
        <button
          type="button"
          disabled={loading}
          onClick={onRefresh}
          aria-label="立即刷新行情"
          className="mobile-surface flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border text-slate-200 transition-colors active:scale-95 disabled:opacity-60"
        >
          <RefreshCw
            className={`h-4 w-4 ${loading ? 'animate-spin text-sky-400' : ''}`}
            aria-hidden="true"
          />
        </button>

        <button
          type="button"
          onClick={() => setMenuOpen((prev) => !prev)}
          aria-label="更多功能菜单"
          aria-expanded={menuOpen}
          className={`mobile-surface flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border text-slate-200 transition-colors active:scale-95 ${
            menuOpen ? 'text-sky-400' : ''
          }`}
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </button>

        {/* 轻盈右上角弹出菜单：收纳添加基金 / 截图导入 / 备份 / 主题切换 / 退出账号 */}
        {menuOpen ? (
          <div className="mobile-surface absolute right-0 top-10 z-50 w-48 overflow-hidden rounded-2xl border py-1.5 shadow-xl">
            <div className="flex items-center gap-2 border-b border-slate-800/70 px-3.5 py-2 text-[11px] text-slate-400">
              <User className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
              <span className="truncate font-medium text-slate-200">{userDisplayName}</span>
            </div>

            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onOpenSearch();
              }}
              className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800/60"
            >
              <Plus className="h-4 w-4 text-sky-400" aria-hidden="true" />
              搜索添加基金
            </button>

            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onOpenScreenshotImport();
              }}
              className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800/60"
            >
              <ImagePlus className="h-4 w-4 text-indigo-300" aria-hidden="true" />
              AI 截图导入持仓
            </button>

            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onOpenSync();
              }}
              className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800/60"
            >
              <QrCode className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              导出/恢复备份
            </button>

            {!isStandalone ? (
              <button
                type="button"
                onClick={() => void handleInstallClick()}
                className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-sky-300 transition-colors hover:bg-slate-800/60"
              >
                <Download className="h-4 w-4 text-sky-400" aria-hidden="true" />
                安装到手机桌面
              </button>
            ) : null}

            <div className="my-1 border-t border-slate-800/70" />

            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                window.location.reload();
              }}
              className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800/60"
            >
              <RefreshCw className="h-4 w-4 text-sky-400" aria-hidden="true" />
              重载界面（获取更新）
            </button>

            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onToggleTheme();
              }}
              className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800/60"
            >
              {theme === 'dark' ? (
                <>
                  <Sun className="h-4 w-4 text-amber-300" aria-hidden="true" />
                  切换浅色模式
                </>
              ) : (
                <>
                  <Moon className="h-4 w-4 text-slate-500" aria-hidden="true" />
                  切换暗黑模式
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onLogout();
              }}
              className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-red-400 transition-colors hover:bg-red-500/10"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              退出登录
            </button>
          </div>
        ) : null}
      </div>

      {/* 不支持一键拉起安装提示时的极简手动引导浮层（iOS Safari / 部分国产浏览器） */}
      {installGuideOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/75 p-4 backdrop-blur-sm sm:items-center"
          onClick={() => setInstallGuideOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="安装 FundPulse 到手机桌面"
            onClick={(e) => e.stopPropagation()}
            className="mobile-surface w-full max-w-sm rounded-2xl border border-slate-800 bg-[#0E1223] p-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <img
                  src="/icons/icon-192.png"
                  alt="FundPulse 图标"
                  className="h-10 w-10 rounded-xl"
                />
                <div>
                  <h3 className="text-sm font-semibold text-slate-50">添加到手机桌面</h3>
                  <p className="text-[11px] text-slate-400">全屏无地址栏，随时一键打开</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInstallGuideOpen(false)}
                aria-label="关闭引导"
                className="cursor-pointer rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <ol className="mt-4 space-y-2.5 text-xs leading-relaxed text-slate-300">
              {isIos ? (
                <>
                  <li>
                    1. 请确认当前使用的是苹果自带 <strong className="text-slate-100">Safari 浏览器</strong>
                    ；
                  </li>
                  <li>
                    2. 点击底部工具栏中间的 <strong className="text-sky-400">「分享」</strong> 按钮；
                  </li>
                  <li>
                    3. 向下滑动并点击 <strong className="text-sky-400">「添加到主屏幕」</strong> 即可。
                  </li>
                </>
              ) : (
                <>
                  <li>
                    1. 点击浏览器右上角或底部的 <strong className="text-sky-400">「菜单（⋮ / ≡）」</strong>；
                  </li>
                  <li>
                    2. 选择 <strong className="text-sky-400">「安装应用」</strong> 或{' '}
                    <strong className="text-sky-400">「添加到主屏幕 / 桌面」</strong>；
                  </li>
                  <li>3. 建议使用 Chrome 或 Edge 浏览器，可获得最佳全屏应用体验。</li>
                </>
              )}
            </ol>

            <button
              type="button"
              onClick={() => setInstallGuideOpen(false)}
              className="mt-4 w-full cursor-pointer rounded-xl bg-sky-500 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400"
            >
              知道了
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

interface MobileBottomTabBarProps {
  activeTab: MobileTab;
  holdingCount: number;
  watchingCount: number;
  onChangeTab: (tab: MobileTab) => void;
}

export function MobileBottomTabBar({
  activeTab,
  holdingCount,
  watchingCount,
  onChangeTab,
}: MobileBottomTabBarProps) {
  const tabs: Array<{
    id: MobileTab;
    label: string;
    badge?: number;
    icon: React.ReactNode;
  }> = [
    {
      id: 'holdings',
      label: '持仓',
      badge: holdingCount > 0 ? holdingCount : undefined,
      icon: <Wallet className="h-5 w-5" aria-hidden="true" />,
    },
    {
      id: 'watchlist',
      label: '自选',
      badge: watchingCount > 0 ? watchingCount : undefined,
      icon: <Eye className="h-5 w-5" aria-hidden="true" />,
    },
    {
      id: 'brief',
      label: '今日复盘',
      icon: <Flame className="h-5 w-5" aria-hidden="true" />,
    },
    {
      id: 'market',
      label: '行情',
      icon: <Globe className="h-5 w-5" aria-hidden="true" />,
    },
  ];

  return (
    <nav
      aria-label="底部主导航"
      className="mobile-tabbar pb-safe fixed inset-x-0 bottom-0 z-40 border-t backdrop-blur-xl md:hidden"
    >
      <div className="mx-auto grid max-w-lg grid-cols-4">
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChangeTab(tab.id)}
              aria-current={active ? 'page' : undefined}
              className={`flex cursor-pointer flex-col items-center justify-center gap-0.5 py-2 text-[10px] font-medium transition-colors ${
                active
                  ? tab.id === 'brief'
                    ? 'text-[#EF4444]'
                    : 'text-sky-400'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <div className="relative">
                {tab.icon}
                {tab.badge !== undefined ? (
                  <span className="absolute -right-3 -top-1 rounded-full bg-slate-800 px-1 font-mono-num text-[9px] text-slate-300">
                    {tab.badge}
                  </span>
                ) : null}
              </div>
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
