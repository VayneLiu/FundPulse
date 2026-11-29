import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { StatusBar, Style } from '@capacitor/status-bar';

interface FundPulseNativeBridge {
  setSystemBars: (statusColor: string, navColor: string, isLight: boolean) => void;
}

declare global {
  interface Window {
    FundPulseNative?: FundPulseNativeBridge;
  }
}

export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

/**
 * 同步安卓原生顶部状态栏与底部手势导航栏颜色及图标明暗反色
 */
export function syncNativeSystemBars(theme: 'dark' | 'light'): void {
  if (!Capacitor.isNativePlatform()) return;

  const isLight = theme === 'light';
  const statusColor = isLight ? '#F5F6F8' : '#000000';
  const navColor = isLight ? '#FFFFFF' : '#0C0E14';

  // 优先调用 MainActivity 注入的原生双栏控制器（同时接管状态栏 + 底部手势栏）
  if (window.FundPulseNative?.setSystemBars) {
    try {
      window.FundPulseNative.setSystemBars(statusColor, navColor, isLight);
    } catch {
      // 回退到 Capacitor StatusBar 插件
    }
  }

  void StatusBar.setOverlaysWebView({ overlay: false }).catch(() => undefined);
  void StatusBar.setBackgroundColor({ color: statusColor }).catch(() => undefined);
  // Style.Light 表示浅色背景配黑色图标，Style.Dark 表示深色背景配白色图标
  void StatusBar.setStyle({ style: isLight ? Style.Light : Style.Dark }).catch(() => undefined);
}

/**
 * 接管安卓物理/侧滑返回手势：
 * 1. 若当前有打开的弹窗或详情抽屉，优先派发 Escape 关闭它；
 * 2. 否则将 App 平滑切到后台，不直接销毁进程。
 */
export function registerNativeBackHandler(): void {
  if (!Capacitor.isNativePlatform()) return;

  void CapApp.addListener('backButton', () => {
    const activeDialog = document.querySelector('[role="dialog"]');
    if (activeDialog) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return;
    }
    void CapApp.minimizeApp();
  });
}
