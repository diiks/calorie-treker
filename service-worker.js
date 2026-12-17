
'use strict';

const CACHE_NAME = 'calorie-tracker-v1';

const APP_FILES = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

/* Установка и сохранение файлов приложения */
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_FILES))
      .then(() => self.skipWaiting())
  );
});

/* Удаление старого кэша при обновлении */
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(key => key.startsWith('calorie-tracker-') &&
                         key !== CACHE_NAME)
          .map(key => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

/* Загрузка файлов */
self.addEventListener('fetch', event => {
  const request = event.request;

  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Не перехватываем запросы к другим сайтам
  if (url.origin !== self.location.origin) return;

  // Для HTML сначала проверяем сеть, чтобы получать обновления
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then(response => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then(cache =>
              cache.put('./index.html', copy)
            );
          }
          return response;
        })
        .catch(() =>
          caches.match('./index.html').then(response =>
            response || caches.match('./')
          )
        )
    );
    return;
  }

  // Для остальных файлов используем кэш с обновлением из сети
  event.respondWith(
    caches.match(request).then(cached => {
      const networkRequest = fetch(request)
        .then(response => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then(cache =>
              cache.put(request, copy)
            );
          }
          return response;
        });

      return cached || networkRequest;
    })
  );
});
