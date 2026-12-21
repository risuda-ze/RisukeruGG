/* next-pwa 撤去前の旧 SW を掃除する、自己破棄する空の Service Worker。ブラウザの再取得（遷移時・約24時間ごと）で旧 SW と置き換わる。
   全クライアントの掃除が完了したら、この /sw.js は削除して差し支えない */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // 1. 全キャッシュ削除
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));

      // 2. 自身を登録解除
      await self.registration.unregister();

      // 3. 制御下のウィンドウをリロードしてクリーンな状態に復帰
      const clients = await self.clients.matchAll({ type: 'window' });
      for (const client of clients) {
        if ('navigate' in client) {
          client
            .navigate(client.url)
            .catch((err) => console.warn('[sw] リロードに失敗しました', err));
        }
      }
    })()
  );
});
