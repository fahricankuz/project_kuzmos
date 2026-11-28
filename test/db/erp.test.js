/**
 * ERP veri katmanı (0009_erp.sql): defter, sipariş föyü, vitrin.
 *
 * Gerçek Postgres'te 'authenticated' rolüyle çalışır. Sınanan sınırlar:
 *   · personel ve mağaza müdürü finans defterini (banka, maliyet) okuyamaz
 *   · bir işletme diğerinin defterini, siparişini, vitrinini göremez/yazamaz
 *   · aynı anda iki kayıt birbirinin üstüne yazamaz (sürüm kontrolü)
 *   · süresi dolan abonelik salt okunur olur
 */
const { veritabaniKur, hataBekle } = require('./harness');

jest.setTimeout(60000);

let db, A, B;
const defter = (n) => JSON.stringify({ books: { company: 'X', n }, stock: { items: [] } });

beforeAll(async () => {
  db = await veritabaniKur();
});
afterAll(async () => {
  if (db) await db.kapat();
});
beforeEach(async () => {
  await db.sifirla();
  A = await db.kiraciKur({ onEk: 'a', ad: 'A Optik' });
  B = await db.kiraciKur({ onEk: 'b', ad: 'B Optik', subeKod: 'BOP' });
});

describe('defter', () => {
  test('yönetici ilk defteri kaydeder, açılışta geri alır', async () => {
    await db.oturumAc(A.uid.yonetici);
    const ilk = await db.tek('select erp_baslat() as b');
    expect(ilk.b.defter).toBeNull();
    expect(ilk.b.profil.rol).toBe('yonetici');
    expect(ilk.b.isletme.ad).toBe('A Optik');
    const s = await db.tek('select erp_defter_kaydet($1::jsonb, 0) as s', [defter(1)]);
    expect(Number(s.s)).toBe(1);
    const b = await db.tek('select erp_baslat() as b');
    expect(b.b.defter.veri.books.n).toBe(1);
    expect(Number(b.b.defter.surum)).toBe(1);
  });

  test('finans rolü defteri okur ve yazar', async () => {
    await db.oturumAc(A.uid.finans);
    await db.calistir('select erp_defter_kaydet($1::jsonb, 0)', [defter(1)]);
    const r = await db.sor('select surum from erp_defter');
    expect(r).toHaveLength(1);
  });

  test.each(['personel', 'magaza_muduru'])('%s defteri göremez ve yazamaz', async (rol) => {
    await db.oturumAc(A.uid.yonetici);
    await db.calistir('select erp_defter_kaydet($1::jsonb, 0)', [defter(1)]);
    await db.oturumAc(A.uid[rol]);
    expect(await db.sor('select * from erp_defter')).toHaveLength(0);
    expect(await db.sor('select * from erp_defter_gecmis')).toHaveLength(0);
    const b = await db.tek('select erp_baslat() as b');
    expect(b.b.defter).toBeNull();
    expect(await hataBekle(() => db.calistir('select erp_defter_kaydet($1::jsonb, 1)', [defter(2)]))).toMatch(/yetkiniz yok/);
    expect(await hataBekle(() => db.calistir('select erp_vitrin_kaydet($1::jsonb)', ['{"x":1}']))).toMatch(/yetkiniz yok/);
  });

  test('tabloya doğrudan yazılamaz (yalnızca fonksiyonla)', async () => {
    await db.oturumAc(A.uid.yonetici);
    expect(await hataBekle(() => db.calistir(`insert into erp_defter (isletme_id, veri) values ($1, '{}')`, [A.isletme]))).toMatch(/permission denied/);
    expect(await hataBekle(() => db.calistir(`insert into erp_siparisler (isletme_id, id, kayit) values ($1, 'x', '{}')`, [A.isletme]))).toMatch(/permission denied/);
  });

  test('eski sürümle kayıt reddedilir (iki oturum çakışması)', async () => {
    await db.oturumAc(A.uid.yonetici);
    await db.calistir('select erp_defter_kaydet($1::jsonb, 0)', [defter(1)]);
    await db.oturumAc(A.uid.finans);
    await db.calistir('select erp_defter_kaydet($1::jsonb, 1)', [defter(2)]);
    await db.oturumAc(A.uid.yonetici);
    expect(await hataBekle(() => db.calistir('select erp_defter_kaydet($1::jsonb, 1)', [defter(3)]))).toMatch(/SURUM_CAKISMASI/);
    expect(await hataBekle(() => db.calistir('select erp_defter_kaydet($1::jsonb, 0)', [defter(3)]))).toMatch(/SURUM_CAKISMASI/);
    const r = await db.tek('select veri, surum from erp_defter');
    expect(r.veri.books.n).toBe(2);
  });

  test('geçersiz defter reddedilir', async () => {
    await db.oturumAc(A.uid.yonetici);
    expect(await hataBekle(() => db.calistir(`select erp_defter_kaydet('{"x":1}'::jsonb, 0)`))).toMatch(/Geçersiz/);
    expect(await hataBekle(() => db.calistir(`select erp_defter_kaydet('[1]'::jsonb, 0)`))).toMatch(/Geçersiz/);
  });

  test('kurtarma kopyası alınır', async () => {
    await db.oturumAc(A.uid.yonetici);
    await db.calistir('select erp_defter_kaydet($1::jsonb, 0)', [defter(1)]);
    await db.calistir('select erp_defter_kaydet($1::jsonb, 1)', [defter(2)]);
    const g = await db.sor('select surum from erp_defter_gecmis');
    expect(g).toHaveLength(1); // 10 dakikada en çok bir kopya
  });
});

describe('işletme izolasyonu', () => {
  test('başka işletmenin defteri, siparişi ve vitrini görünmez', async () => {
    await db.oturumAc(A.uid.yonetici);
    await db.calistir('select erp_defter_kaydet($1::jsonb, 0)', [defter(1)]);
    await db.calistir(`select erp_vitrin_kaydet('{"stok":[1]}'::jsonb)`);
    await db.calistir(`select erp_siparis_kaydet('s1', '{"id":"s1","adSoyad":"A Müşterisi"}'::jsonb, '{"id":"s1"}'::jsonb)`);
    await db.oturumAc(B.uid.yonetici);
    expect(await db.sor('select * from erp_defter')).toHaveLength(0);
    expect(await db.sor('select * from erp_siparisler')).toHaveLength(0);
    expect(await db.sor('select * from erp_vitrin')).toHaveLength(0);
    const b = await db.tek('select erp_baslat() as b');
    expect(b.b.defter).toBeNull();
    expect(b.b.vitrin).toEqual({});
    expect((await db.tek('select erp_siparisler() as s')).s).toEqual([]);
    expect((await db.tek('select erp_bekleyen_siparisler() as s')).s).toEqual([]);
  });

  test('aynı sipariş kimliği iki işletmede ayrı kayıttır; başkasınınki silinemez', async () => {
    await db.oturumAc(A.uid.personel);
    await db.calistir(`select erp_siparis_kaydet('s1', '{"id":"s1","v":"A"}'::jsonb)`);
    await db.oturumAc(B.uid.personel);
    await db.calistir(`select erp_siparis_kaydet('s1', '{"id":"s1","v":"B"}'::jsonb)`);
    expect((await db.tek('select erp_siparis_sil($1) as s', ['s1'])).s).toBe(true);
    await db.oturumAc(A.uid.personel);
    const s = (await db.tek('select erp_siparisler() as s')).s;
    expect(s).toEqual([{ id: 's1', v: 'A' }]);
  });

  test('başka işletmenin siparişi finans olarak işaretlenemez', async () => {
    await db.oturumAc(A.uid.personel);
    await db.calistir(`select erp_siparis_kaydet('s1', '{"id":"s1"}'::jsonb, '{"id":"s1"}'::jsonb)`);
    await db.oturumAc(A.uid.finans);
    const bekleyen = (await db.tek('select erp_bekleyen_siparisler() as s')).s;
    await db.oturumAc(B.uid.finans);
    const r = await db.tek('select erp_siparis_finans_isaretle($1, $2, $3, $4) as r', ['s1', 'islendi', '', bekleyen[0].guncelleme]);
    expect(r.r).toBe(false);
  });
});

describe('sipariş föyü', () => {
  test('personel sipariş kaydeder; finans bekleyen olarak görür ve işler', async () => {
    await db.oturumAc(A.uid.personel);
    await db.calistir(`select erp_siparis_kaydet('s1', '{"id":"s1","no":"KUZ-1"}'::jsonb, '{"id":"s1","total":1000}'::jsonb)`);
    expect((await db.tek('select erp_siparisler() as s')).s).toHaveLength(1);
    expect(await hataBekle(() => db.calistir('select erp_bekleyen_siparisler()'))).toMatch(/yetkiniz yok/);
    await db.oturumAc(A.uid.finans);
    const b = (await db.tek('select erp_bekleyen_siparisler() as s')).s;
    expect(b).toHaveLength(1);
    expect(b[0].finans.total).toBe(1000);
    expect((await db.tek('select erp_siparis_finans_isaretle($1, $2, $3, $4) as r', ['s1', 'islendi', '', b[0].guncelleme])).r).toBe(true);
    expect((await db.tek('select erp_bekleyen_siparisler() as s')).s).toHaveLength(0);
  });

  test('işlenirken föy yeniden kaydedilirse sipariş beklemede kalır', async () => {
    await db.oturumAc(A.uid.personel);
    await db.calistir(`select erp_siparis_kaydet('s1', '{"id":"s1"}'::jsonb, '{"v":1}'::jsonb)`);
    await db.oturumAc(A.uid.finans);
    const eski = (await db.tek('select erp_bekleyen_siparisler() as s')).s[0];
    await db.oturumAc(A.uid.personel);
    await db.calistir(`select erp_siparis_kaydet('s1', '{"id":"s1"}'::jsonb, '{"v":2}'::jsonb)`);
    await db.oturumAc(A.uid.finans);
    expect((await db.tek('select erp_siparis_finans_isaretle($1, $2, $3, $4) as r', ['s1', 'islendi', '', eski.guncelleme])).r).toBe(false);
    const b = (await db.tek('select erp_bekleyen_siparisler() as s')).s;
    expect(b).toHaveLength(1);
    expect(b[0].finans.v).toBe(2);
  });

  test('finans özeti olmadan kaydedilen değişiklik bekleyen durumu bozmaz', async () => {
    await db.oturumAc(A.uid.personel);
    await db.calistir(`select erp_siparis_kaydet('s1', '{"id":"s1"}'::jsonb, '{"v":1}'::jsonb)`);
    await db.calistir(`select erp_siparis_kaydet('s1', '{"id":"s1","deleted":true}'::jsonb)`);
    await db.oturumAc(A.uid.finans);
    const b = (await db.tek('select erp_bekleyen_siparisler() as s')).s;
    expect(b[0].finans.v).toBe(1);
  });

  test('personel vitrini okur', async () => {
    await db.oturumAc(A.uid.yonetici);
    await db.calistir(`select erp_vitrin_kaydet('{"stok":[{"sku":"GOZ-1"}]}'::jsonb)`);
    await db.oturumAc(A.uid.personel);
    const b = await db.tek('select erp_baslat() as b');
    expect(b.b.vitrin.stok[0].sku).toBe('GOZ-1');
  });

  test('oturumsuz istek hiçbir uca erişemez', async () => {
    await db.anonimOl();
    expect(await hataBekle(() => db.calistir('select erp_baslat()'))).toMatch(/permission denied/);
    expect(await hataBekle(() => db.calistir('select erp_siparisler()'))).toMatch(/permission denied/);
    expect(await hataBekle(() => db.calistir('select * from erp_siparisler'))).toMatch(/permission denied/);
  });
});

describe('abonelik', () => {
  test('süresi dolan işletme okur ama yazamaz', async () => {
    await db.oturumAc(A.uid.yonetici);
    await db.calistir('select erp_defter_kaydet($1::jsonb, 0)', [defter(1)]);
    await db.abonelikAyarla(A.isletme, { durum: 'askida' });
    await db.oturumAc(A.uid.yonetici);
    expect((await db.tek('select erp_baslat() as b')).b.defter.veri.books.n).toBe(1);
    expect(await hataBekle(() => db.calistir('select erp_defter_kaydet($1::jsonb, 1)', [defter(2)]))).toMatch(/salt okunur/);
    await db.oturumAc(A.uid.personel);
    expect(await hataBekle(() => db.calistir(`select erp_siparis_kaydet('s1', '{}'::jsonb)`))).toMatch(/salt okunur/);
  });
});
