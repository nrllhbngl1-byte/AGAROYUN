# Agar.io Online Multiplayer

Gerçek zamanlı (`Socket.io` + `Node.js` + `Express`) çok oyunculu tarayıcı oyunu.

## Kurulum ve Çalıştırma

1. Proje klasöründe terminali açın ve bağımlılıkları yükleyin:
   ```bash
   npm install
   ```
2. Sunucuyu başlatın:
   ```bash
   npm start
   ```
3. Tarayıcıdan `http://localhost:3000` adresine girin.

## Arkadaşlarla Online Oynama

- **Aynı Wi-Fi / Yerel Ağda:** Bilgisayarınızın yerel IP adresini (`ipconfig` / `ifconfig`) paylaşın; arkadaşlarınız `http://192.168.X.X:3000` adresinden bağlanabilir.
- **İnternet Üzerinden (Ücretsiz):**
  - **Render.com:** Projeyi GitHub'a yükleyip Render üzerinde *Web Service* (`Build: npm install`, `Start: npm start`) olarak yayınlayarak herkese açık kalıcı bir bağlantı alabilirsiniz.
  - **Cloudflare Tunnel (Hızlı Test):** Bilgisayarınızda sunucu çalışırken `cloudflared tunnel --url http://localhost:3000` komutuyla anında paylaşılabilir HTTPS bağlantısı oluşturabilirsiniz.
