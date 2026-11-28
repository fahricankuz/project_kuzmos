/**
 * Kullanıcı yönetimi ve işletme bilgileri (ERP'nin "Kullanıcılar & işletme" ekranı).
 * Yetki veritabanındadır: yönetici dışındaki roller hesap açamaz/kapatamaz.
 */
const { veritabaniKur, hataBekle } = require('./harness');

jest.setTimeout(45000);

let db, k;

beforeAll(async () => {
  db = await veritabaniKur();
});
afterAll(async () => {
  if (db) await db.kapat();
});
beforeEach(async () => {
  await db.sifirla();
  k = await db.kiraciKur({ onEk: 'a', ad: 'Örnek Optik', subeKod: 'KUZ' });
  /* Deneme planı 3 kullanıcıyla sınırlı; bu testler için Pro'ya geç */
  await db.abonelikAyarla(k.isletme, { plan: 'pro' });
  await db.oturumAc(k.uid.yonetici);
});

test('yönetici kullanıcıları listeler', async () => {
  const l = (await db.tek('select kullanici_listesi() as l')).l;
  expect(l).toHaveLength(4);
  expect(l.map((x) => x.rol).sort()).toEqual(['finans', 'magaza_muduru', 'personel', 'yonetici']);
  expect(l.filter((x) => x.kurucu)).toHaveLength(1);
});

test('şube rolü yalnızca kendi profilini görür', async () => {
  await db.oturumAc(k.uid.personel);
  const l = (await db.tek('select kullanici_listesi() as l')).l;
  expect(l).toHaveLength(1);
  expect(l[0].rol).toBe('personel');
});

test('pasife alınan kullanıcı uygulamayı açamaz; yönetici kendini kapatamaz', async () => {
  expect((await db.tek(`select kullanici_durum_degistir('a-personel@ornek.com', false) as ok`)).ok).toBe(true);
  await db.oturumAc(k.uid.personel);
  expect(await hataBekle(() => db.calistir('select erp_baslat()'))).toMatch(/işletmeye bağlı değil/);
  expect(await hataBekle(() => db.calistir(`select erp_siparis_kaydet('x', '{}'::jsonb)`))).toMatch(/işletmeye bağlı değil/);
  await db.oturumAc(k.uid.yonetici);
  expect(await hataBekle(() => db.calistir(`select kullanici_durum_degistir('a-yonetici@ornek.com', false)`))).toMatch(/Kendi hesabınızı/);
});

test('finans kullanıcı durumu değiştiremez, profil açamaz', async () => {
  await db.kullaniciOlustur('yeni@ornek.com');
  await db.oturumAc(k.uid.finans);
  expect(await hataBekle(() => db.calistir(`select kullanici_durum_degistir('a-personel@ornek.com', false)`))).toMatch(/yetkiniz yok/i);
  expect(await hataBekle(() => db.calistir(`select profil_olustur('yeni@ornek.com', 'Yeni', 'yonetici', null)`))).toMatch(/yetkiniz yok/i);
});

test('profil_olustur auth kaydı olmayan e-postayı reddeder', async () => {
  expect(await hataBekle(() => db.calistir(`select profil_olustur('yok@ornek.com', 'Yok', 'personel', null)`))).toMatch(/hesap bulunamadı/i);
});

test('yönetici yeni personel açar; personel açılışta defteri almaz, föye yazar', async () => {
  const yeni = await db.kullaniciOlustur('yeni@ornek.com');
  await db.oturumAc(k.uid.yonetici);
  expect((await db.tek(`select profil_olustur('yeni@ornek.com', 'Yeni Kişi', 'personel', null) as ok`)).ok).toBe(true);
  await db.oturumAc(yeni);
  const b = (await db.tek('select erp_baslat() as b')).b;
  expect(b.profil).toMatchObject({ ad: 'Yeni Kişi', rol: 'personel' });
  expect(b.defter).toBeNull();
  await db.calistir(`select erp_siparis_kaydet('s1', '{"id":"s1"}'::jsonb)`);
  expect((await db.tek('select erp_siparisler() as s')).s).toHaveLength(1);
});

test('başka işletmenin hesabı devralınamaz', async () => {
  const b = await db.kiraciKur({ onEk: 'b', ad: 'B Optik', subeKod: 'BOP' });
  await db.oturumAc(k.uid.yonetici);
  expect(await hataBekle(() => db.calistir(`select profil_olustur('b-personel@ornek.com', 'X', 'personel', null)`))).toMatch(/başka bir işletmeye/);
  await db.oturumAc(b.uid.personel);
  expect((await db.tek('select erp_baslat() as b')).b.isletme.ad).toBe('B Optik');
});

test('işletme bilgileri güncellenir ve açılışta gelir', async () => {
  await db.calistir(`select isletme_guncelle('{"ad":"Örnek Optik","telefon":"0212 000 00 00","adres":"Kadıköy"}'::jsonb)`);
  const b = (await db.tek('select erp_baslat() as b')).b;
  expect(b.isletme.adres).toBe('Kadıköy');
  expect(b.isletme.telefon).toBe('0212 000 00 00');
  await db.oturumAc(k.uid.finans);
  expect(await hataBekle(() => db.calistir(`select isletme_guncelle('{"ad":"X"}'::jsonb)`))).toMatch(/yetkiniz yok/i);
});

test('KVKK veri aktarımı defteri ve siparişleri içerir, yalnızca yöneticiye açık', async () => {
  await db.calistir(`select erp_defter_kaydet('{"books":{"n":1}}'::jsonb, 0)`);
  await db.calistir(`select erp_siparis_kaydet('s1', '{"id":"s1"}'::jsonb)`);
  const d = (await db.tek('select isletme_verisi_aktar() as d')).d;
  expect(d.defter.books.n).toBe(1);
  expect(d.siparisler).toHaveLength(1);
  expect(d.kullanicilar).toHaveLength(4);
  await db.oturumAc(k.uid.personel);
  expect(await hataBekle(() => db.calistir('select isletme_verisi_aktar()'))).toMatch(/yetkiniz yok/i);
});

test('platform yöneticisi kullanım sayılarını görür, iş verisini görmez', async () => {
  await db.calistir(`select erp_defter_kaydet('{"books":{"gizli":1}}'::jsonb, 0)`);
  await db.calistir(`select erp_siparis_kaydet('s1', '{"id":"s1","adSoyad":"Gizli Müşteri"}'::jsonb)`);
  const p = await db.platformYoneticisiEkle();
  await db.oturumAc(p);
  const o = (await db.tek('select platform_ozet() as o')).o;
  const row = o.isletmeler.find((x) => x.ad === 'Örnek Optik');
  expect(row.siparis).toBe(1);
  expect(JSON.stringify(o)).not.toMatch(/Gizli/);
  expect(await db.sor('select * from erp_defter')).toHaveLength(0);
  expect(await db.sor('select * from erp_siparisler')).toHaveLength(0);
});
