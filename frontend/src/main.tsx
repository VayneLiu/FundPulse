import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import { isNativeApp, registerNativeBackHandler } from './utils/nativeBridge';

registerNativeBackHandler();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// 仅在浏览器生产构建中注册 PWA Service Worker（原生 App 壳内无需重复注册）
if (import.meta.env.PROD && !isNativeApp() && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // 静默忽略不支持 Service Worker 的受限浏览器环境
    });
  });
}
