# Kuzmos · Web uygulaması

Optik işletmeleri için satış föyü, stok ve finans (çift taraflı defter) uygulaması.
Statik dosyalardan oluşur; veri ve yetki Supabase'dedir (`supabase/migrations/0009_erp.sql`).

| Adres | Ne |
|---|---|
| `/` (`index.html`) | Ürün: giriş, kayıt (14 gün deneme), işletmenin kendi verisi |
| `/ornek/` | Örnek işletme: kayıt gerektirmez, hiçbir şey kaydedilmez |
| `/platform/` | Kuzmos ekibi: abonelikler ve kullanım sayıları (iş verisi görünmez) |

## Nasıl çalışır

- **Hesaplama tarayıcıda, saklama sunucuda.** Finans motoru (`finance/engine.mjs`), stok ve
  föy mantığı test edilmiş modüllerdir. İşletmenin defteri tek bir belge olarak
  `erp_defter` tablosunda tutulur; her değişiklik birkaç saniye içinde kaydedilir
  (üst barda "Kaydedildi" göstergesi). Aynı anda iki cihaz kaydederse ikincisi
  reddedilir ve güncel veriyi yüklemesi istenir (veri ezilmez). Son 60 kopya
  kurtarma için `erp_defter_gecmis`'te saklanır.
- **Roller sunucuda uygulanır.**

  | | Satış personeli / mağaza müdürü | Muhasebe | Yönetici |
  |---|---|---|---|
  | Sipariş föyü, satılabilir stok | ✅ | — | ✅ |
  | Finans (defter, banka, maliyet, raporlar) | ❌ hiç indirilmez | ✅ | ✅ |
  | Kullanıcılar, işletme bilgileri | ❌ | ❌ | ✅ |

  Personelin kaydettiği sipariş `erp_siparisler`'e gider; muhasebe/yönetici oturumu
  açıkken (45 sn'de bir) finansa işlenir. Aynı sipariş iki kez gelse de bir kez işlenir.
- **Föy korunur.** `reference/sales/Index.html` değiştirilmez; `app/form-adapter.mjs`
  açılışta işletmenin adını, adresini, satış temsilcilerini, prim muafiyetini ve sipariş
  no ön ekini yerleştirir, Apps Script çağrılarını Supabase'e yönlendirir.
- **Abonelik.** Deneme/abonelik bitince veri salt okunur olur; görüntüleme ve KVKK
  veri aktarımı (`isletme_verisi_aktar`) açık kalır.

## Dosyalar

| Dosya | Ne |
|---|---|
| `app/app.js` | Arayüz (Yönetim, Finans, Satış, Stok ekranları) |
| `app/cloud.js`, `app/cloud.css` | Giriş/kayıt, Supabase yükleme-kaydetme, kullanıcı yönetimi |
| `app/form-adapter.mjs` | Föyü işletmeye uyarlayan, test edilen modül |
| `app/shell.html` | Uygulama kabuğu ve stiller |
| `app/build.mjs` | `index.html` ve `ornek/index.html`'i üretir |
| `finance/`, `inventory/`, `payments/`, `medula/`, `notify/` | İş mantığı modülleri |
| `js/config.js` | Supabase adresi ve yayınlanabilir anahtar (gizli değil; koruma RLS'tedir) |

## Geliştirme

```bash
node web/app/build.mjs           # sayfaları üret (index.html, ornek/index.html elle düzenlenmez)
node --test web/tests/*.test.mjs  # arayüz + motor testleri (jsdom'da tüm ekranlar dolaşılır)
npm run test:db                   # veritabanı testleri (PGlite, gerçek Postgres)
```

## Yayına alma

`web/` klasörünün içeriği (`index.html` en üstte) herhangi bir statik barındırmaya
yüklenir. Hostinger: PHP/HTML sitesi → dosyaları `public_html`'e açın. Supabase'de
**Authentication → URL Configuration → Site URL** yayın adresi olmalıdır.

## Henüz bağlı olmayanlar

- **E-posta gönderimi:** müşteri mailleri gönderim kutusunda bekler (SMTP/Resend bağlanacak).
- **Tablet kartla ödeme (SoftPOS) ve SGK Medula:** deneme modunda çalışır, gerçek bağlantı yok.
- **Satış personeli tabletten kartla tahsilat / kasa masrafı:** şimdilik yönetici veya muhasebe
  hesabıyla yapılır (personel hesabı defteri almadığı için).
