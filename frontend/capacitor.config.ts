import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.fundpulse.app',
  appName: 'FundPulse',
  webDir: 'dist',
  server: {
    // 直连云端同源服务：网页与后端升级后手机 App 自动同步最新版，无需重新安装 APK
    url: 'https://fundpulse-1054431793595.asia-east1.run.app',
    androidScheme: 'https',
    cleartext: false,
  },
  android: {
    backgroundColor: '#F5F6F8',
    allowMixedContent: false,
  },
  plugins: {
    StatusBar: {
      overlaysWebView: false,
      style: 'LIGHT',
      backgroundColor: '#F5F6F8',
    },
  },
};

export default config;
