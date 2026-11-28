/**
 * Arayüz renk ve alan sözleşmesi (ürün sayfaları: web/index.html, web/ornek/index.html).
 *
 * Kurallar kaynak dosyada sınanır: jsdom CSS kademesini gerçekçi hesaplamıyor,
 * asıl risk de zaten kuralın hiç yazılmamış olması. Koyu moddaki telefon,
 * color-scheme bildirilmezse form denetimlerinin YAZISINI beyaza çeviriyor;
 * zemini biz verdiğimiz için açık kalıyor ve reçete/tutar alanları yazarken
 * görünmez oluyordu.
 */
const fs = require('fs');
const path = require('path');

const oku = (p) => fs.readFileSync(path.join(__dirname, '..', 'web', p), 'utf8');
const urun = oku('index.html');
const ornek = oku('ornek/index.html');
const kabuk = oku('app/shell.html');
const giris = oku('app/cloud.css');

describe('renk sözleşmesi', () => {
  test.each([
    ['ürün', urun],
    ['örnek', ornek]
  ])('%s sayfası açık tema bildirir', (_, html) => {
    expect(html).toMatch(/<meta name="color-scheme" content="light">/);
  });

  test('uygulama kabuğu açık tema ve form denetimi renklerini tanımlar', () => {
    expect(kabuk).toMatch(/#kuzmos-app\{[^}]*color-scheme:light/);
    expect(kabuk).toMatch(/#kuzmos-app input,#kuzmos-app select,#kuzmos-app textarea\{[^}]*background:var\(--panel\)/);
    expect(kabuk).toMatch(/#kuzmos-app input,#kuzmos-app select,#kuzmos-app textarea\{[^}]*color:inherit/);
  });

  test('giriş ekranı alanlarında yazı ve zemin rengi tanımlı', () => {
    const kural = giris.match(/\.au-f input\{([^}]*)\}/);
    expect(kural).not.toBeNull();
    expect(kural[1]).toMatch(/background:#fff/);
    expect(kural[1]).toMatch(/color:#1d1d1f/);
  });
});

describe('salt okunur alanlar', () => {
  /* Yazı kabul etmeyen bir kutu girilebilir gibi görünmemeli: kullanıcı
     tıklayıp yazmayı deniyor, imleç yanıp sönüyor, hiçbir şey olmuyor. */
  test('salt okunur alanda metin imleci sözü verilmez', () => {
    const kural = kabuk.match(/#kuzmos-app input\[readonly\]\{([^}]*)\}/);
    expect(kural).not.toBeNull();
    expect(kural[1]).toMatch(/caret-color:transparent/);
    expect(kural[1]).toMatch(/cursor:default/);
  });
});
