// Uygulamanın gerçek DOM'da (jsdom) açılıp her ekranın hata vermeden çizildiğini sınar:
// örnek işletme, sıfırdan açılan yeni işletme (bulut) ve satış personeli (defter yok).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildFragment } from '../app/build.mjs';
import { adaptForm } from '../app/form-adapter.mjs';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom');
const FRAGMENT = buildFragment();

function open(boot) {
  const errors = [];
  const dom = new JSDOM('<!doctype html><html><body>' + FRAGMENT + '</body></html>', {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(w) {
      w.addEventListener('error', (e) => errors.push(e.error || e.message));
      w.structuredClone = structuredClone;
      Object.assign(w, { TextDecoder, TextEncoder, DecompressionStream, CompressionStream, Blob, Response });
      w.URL.createObjectURL = () => 'blob:x';
      w.confirm = () => true;
      w.HTMLElement.prototype.scrollIntoView = () => {};
    },
  });
  const w = dom.window;
  const app = w.KuzmosApp(boot);
  const root = w.document.getElementById('kuzmos-app');
  const click = (sel) => {
    const el = root.querySelector(sel);
    if (!el) return false;
    el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    return true;
  };
  /** Ekranda görünen içerik (kod hariç): üst bar, sekmeler, ana alan. */
  const visible = () => ['.top', '#kz-tabs', '#kz-main'].map((q) => root.querySelector(q)?.innerHTML || '').join('\n');
  return { w, app, root, click, errors, visible, shown: [] };
}
/** Görünen tüm panel ve finans menüsü düğmelerine sırayla basar. */
function walk(ctx) {
  const { root, click, errors } = ctx;
  const snap = () => ctx.shown.push(ctx.visible());
  const panels = [...root.querySelectorAll('#kz-tabs [data-act="panel"]')].map((b) => b.dataset.v);
  assert.ok(panels.length > 0, 'panel yok');
  const seen = [];
  for (const p of panels) {
    assert.ok(click('#kz-tabs [data-act="panel"][data-v="' + p + '"]'));
    seen.push(p);
    snap();
    if (p === 'finance') {
      for (const v of [...root.querySelectorAll('[data-act="fin"]')].map((b) => b.dataset.v)) {
        click('[data-act="fin"][data-v="' + v + '"]');
        seen.push('finance/' + v);
        snap();
        assert.ok(root.querySelector('#kz-main').innerHTML.length > 100, 'boş ekran: ' + v);
      }
    }
    if (p === 'staff') {
      for (const v of [...root.querySelectorAll('[data-act="staff-view"]')].map((b) => b.dataset.v)) {
        click('[data-act="staff-view"][data-v="' + v + '"]');
        seen.push('staff/' + v);
        snap();
      }
    }
  }
  assert.deepEqual(errors, [], 'ekran hatası');
  return seen;
}

test('örnek işletme: tüm ekranlar açılır', () => {
  const ctx = open({ mode: 'demo' });
  const seen = walk(ctx);
  assert.ok(seen.includes('finance/overview'));
  assert.match(ctx.root.querySelector('#kz-company').textContent, /Damla Kuz Optik/);
  assert.ok(ctx.root.querySelector('#kz-role'), 'örnekte rol seçici var');
});

test('yeni işletme (bulut, yönetici): boş defterle tüm ekranlar açılır, örnek veri yok', () => {
  let changes = 0;
  const ctx = open({ mode: 'cloud', role: 'admin', today: '2026-11-29', company: 'Işık Optik', tenantId: 't1', userName: 'Ayşe Işık', branchLabel: 'Işık Optik', state: {}, vitrin: {}, onChange: () => changes++ });
  walk(ctx);
  const st = ctx.app.state();
  assert.equal(st.books.company, 'Işık Optik');
  assert.equal(st.books.today, '2026-11-29');
  assert.equal(st.books.orders.length, 0);
  assert.equal(st.stock.items.length, 0);
  assert.deepEqual([...st.books.accounts.map((a) => a.id)], ['cash-store']);
  assert.ok(changes > 0, 'değişiklik bildirimi gelmedi');
  const html = ctx.shown.join('\n');
  for (const w of ['Damla', 'Atrium', 'Garanti', 'Sema', 'Fahri']) assert.ok(!html.includes(w), w + ' görünmemeli');
  assert.equal(ctx.root.querySelector('#kz-role'), null, 'bulutta rol seçici yok');
  assert.equal(ctx.root.querySelector('#kz-reset'), null);
  // Durum JSON'a dönüşür ve geri yüklenir
  const again = open({ mode: 'cloud', role: 'admin', today: '2026-11-30', company: 'Işık Optik', state: JSON.parse(JSON.stringify(st)), vitrin: {} });
  assert.equal(again.app.state().books.today, '2026-11-30');
  assert.deepEqual(again.errors, []);
});

test('muhasebe rolü yalnızca finansı görür', () => {
  const ctx = open({ mode: 'cloud', role: 'accountant', today: '2026-11-29', company: 'Işık Optik', state: {}, vitrin: {} });
  const panels = [...ctx.root.querySelectorAll('#kz-tabs [data-act="panel"]')].map((b) => b.dataset.v);
  assert.deepEqual(panels, ['finance']);
  walk(ctx);
});

test('satış personeli (defter yok): föy ve vitrindeki stok, finans yok', () => {
  const vitrin = { branches: [{ id: 'main', label: 'Işık Optik', kind: 'store', sellers: ['Mehmet'] }], stock: [{ kind: 'eyewear', brand: 'Ray-Ban', model: 'RX1', sku: 'GOZ-1', barcode: '1', branch: 'Işık Optik', qty: 3, reserved: 0, price: 100000 }], formCfg: { primMuaf: [] } };
  const ctx = open({ mode: 'cloud', role: 'staff', today: '2026-11-29', company: 'Işık Optik', state: null, vitrin, userName: 'Mehmet' });
  const panels = [...ctx.root.querySelectorAll('#kz-tabs [data-act="panel"]')].map((b) => b.dataset.v);
  assert.deepEqual(panels, ['staff', 'inventory']);
  const seen = walk(ctx);
  assert.deepEqual(seen.filter((x) => x.startsWith('staff/')), ['staff/form']);
  ctx.click('#kz-tabs [data-act="panel"][data-v="inventory"]');
  assert.match(ctx.visible(), /RX1/);
  assert.doesNotMatch(ctx.visible(), /Ort\. maliyet/);
});

test('başka cihazdan gelen sipariş deftere işlenir (iki kez gelse de bir kez)', () => {
  const ctx = open({ mode: 'cloud', role: 'admin', today: '2026-11-29', company: 'Işık Optik', state: {}, vitrin: {} });
  const order = { id: 'r1', no: 'ISI-11-26-0001', date: '2026-11-29', customer: 'Ali Veli', email: '', status: 'Satış Yapıldı', seller: '', total: 120000, lines: [{ label: 'Çerçeve', qty: 1, unitPrice: 120000, vatRate: 10, category: 'Optik Çerçeve', sku: '' }], payments: [{ amount: 50000, date: '2026-11-29', method: 'cash', detail: '' }], delivered: false, deliveredOn: '' };
  ctx.app.applyRemoteOrder({ order, mails: {} });
  ctx.app.applyRemoteOrder({ order, mails: {} });
  const b = ctx.app.state().books;
  assert.equal(b.orders.length, 1);
  assert.equal(b.collections.length, 1);
  assert.throws(() => ctx.app.applyRemoteOrder({ order: { ...order, id: 'r2', lines: [{ ...order.lines[0], vatRate: -1 }] } }), /kategori/);
});

test('föy uyarlaması: işletmeye özel bilgi kalmaz, köprü föyden önce yüklenir', () => {
  const src = readFileSync(new URL('../reference/sales/Index.html', import.meta.url), 'utf8');
  const out = adaptForm(src, { ad: 'Işık <Optik>', tel: '0212 111 22 33', adres: 'Kadıköy', web: 'isikoptik.com', sellers: ['Ayşe', 'Mehmet'], primMuaf: ['Ayşe'], prefix: 'isi', notifyStart: '2026-11-29', nonce: 'n1' });
  for (const w of ['Damla', 'Atrium', 'Yenikapı', 'damlakuzoptik', 'Erdoğan', "px='DK-'", 'HAKKIMIZDA']) assert.ok(!out.includes(w), w);
  assert.ok(out.includes('<option>Ayşe</option><option>Mehmet</option></select>'));
  assert.ok(out.includes('Işık &lt;Optik&gt;'));
  assert.ok(out.includes('PRIM_MUAF.indexOf(rep)>=0'));
  assert.ok(out.indexOf('kuzmos-rpc') < out.indexOf('function saveRecordToServer'));
  assert.ok(out.includes('"telHref":"tel:+902121112233"'));
  const demo = adaptForm(src, { ad: 'Damla Kuz Optik', story: true, sellers: ['Sema'], prefix: 'DK' });
  assert.ok(demo.includes('HAKKIMIZDA'));
  assert.throws(() => adaptForm('<html><head></head><body></body></html>', {}), /bulunamadı/);
});
