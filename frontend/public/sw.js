/**
 * FundPulse 轻量级 PWA Service Worker
 * 策略原则：
 * 1. 所有 /api/* 接口与 SSE 实时流严格透传网络，绝不缓存过时行情或持仓数据；
 * 2. 页面导航请求（HTML）采用网络优先（Network-First），保证每次云端发布后自动加载最新版本；
 * 3. 带内容哈希的静态资源（/assets/*、/icons/*）采用缓存优先并后台清理旧版本缓存。
 */
const CACHE_NAME = 'fundpulse-shell-v1';
const SHELL_URLS = ['/', '/manifest.webmanifest', '/favicon.svg', '/icons/icon-192.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_URLS))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // 实时行情、云端持仓与认证接口严禁拦截缓存
  if (url.pathname.startsWith('/api/')) return;

  // 页面导航采用 Network-First，断网时回退已缓存外壳
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((resp) => {
          if (resp.ok) {
            const copy = resp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/', copy)).catch(() => undefined);
          }
          return resp;
        })
        .catch(() => caches.match('/')),
    );
    return;
  }

  // 带哈希构建产物与图标采用 Cache-First
  if (
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname === '/favicon.svg' ||
    url.pathname === '/manifest.webmanifest'
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((resp) => {
          if (resp.ok) {
            const copy = resp.clone();
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(request, copy))
              .catch(() => undefined);
          }
          return resp;
        });
      }),
    );
  }
});
