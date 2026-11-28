// Personel sipariş föyünü (web/reference/sales/Index.html) işletmeye uyarlar.
//
// Föy, ilk müşteri Damla Kuz Optik için yazılmıştır: mağaza adı, adresi,
// satış temsilcileri, prim muafiyeti ve marka hikâyesi koda gömülüdür.
// Föyün kendisi değiştirilmez; bu modül her açılışta metin üzerinde dar ve
// doğrulanmış değişiklikler yapar. Bir kalıp bulunamazsa sessizce geçmek
// yerine hata verir; böylece föy güncellenince uyarlama bozulursa test
// kırılır.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** JS tek tırnaklı dize içine güvenle konacak metin. */
const jsStr = (s) => JSON.stringify(String(s ?? '')).replace(/</g, '\\u003c');

function replaceOnce(src, find, repl, label) {
  const i = src.indexOf(find);
  if (i < 0) throw Error('Föy uyarlaması: "' + label + '" bulunamadı.');
  return src.slice(0, i) + repl + src.slice(i + find.length);
}
function replaceAll(src, find, repl, label, { min = 1 } = {}) {
  const n = src.split(find).length - 1;
  if (n < min) throw Error('Föy uyarlaması: "' + label + '" bulunamadı.');
  return src.split(find).join(repl);
}
function cutBlock(src, start, end, label) {
  const i = src.indexOf(start);
  if (i < 0) throw Error('Föy uyarlaması: "' + label + '" bulunamadı.');
  const j = src.indexOf(end, i);
  if (j < 0) throw Error('Föy uyarlaması: "' + label + '" sonu bulunamadı.');
  return src.slice(0, i) + src.slice(j + end.length);
}

/** Föyün Apps Script çağrılarını (google.script.run) üst pencereye yönlendiren küçük köprü. */
export function rpcShim(nonce) {
  return '<script>(function(){var T=' + jsStr(nonce) + ',n=0,w={};' +
    'window.addEventListener("message",function(e){var d=e.data;if(e.source!==parent||!d||d.type!=="kuzmos-rpc-result"||d.nonce!==T)return;var c=w[d.id];if(!c)return;delete w[d.id];' +
    'if(d.ok){if(c.s)c.s(d.result)}else{var er=new Error(d.error||"Sunucu hatası");if(c.f)c.f(er);else console.error(er)}});' +
    'function R(s,f){var r={withSuccessHandler:function(h){return R(h,f)},withFailureHandler:function(h){return R(s,h)}};' +
    '["getOrdersData","saveOrderData","deleteOrderData","musteriyeMailGonder"].forEach(function(m){r[m]=function(){var id=++n;w[id]={s:s,f:f};' +
    'parent.postMessage({type:"kuzmos-rpc",nonce:T,id:id,method:m,args:JSON.parse(JSON.stringify(Array.prototype.slice.call(arguments)))},"*")}});return r}' +
    'window.google={script:{}};Object.defineProperty(window.google.script,"run",{get:function(){return R(null,null)}});})();<\/script>';
}

/**
 * cfg: {
 *   ad, alt, adres, adresKisa, tel, web          — mağaza bilgisi (boş olabilir)
 *   sellers: ['Ayşe', ...]                        — satış temsilcileri
 *   primMuaf: ['Ad']                              — primden muaf kişiler
 *   prefix: 'KUZ'                                 — sipariş no ön eki
 *   notifyStart: 'YYYY-MM-DD'                     — otomatik mail başlangıcı
 *   story: false                                  — Damla Kuz marka hikâyesi maillerde kalsın mı
 *   nonce                                         — köprü anahtarı
 * }
 */
export function adaptForm(html, cfg = {}) {
  let s = html;
  const ad = String(cfg.ad || 'Optik').trim();
  const tel = String(cfg.tel || '').trim();
  const digits = tel.replace(/\D/g, '');
  const telHref = digits ? 'tel:+' + (digits.startsWith('90') ? digits : '90' + digits.replace(/^0/, '')) : '';
  const web = String(cfg.web || '').trim();
  const webHref = web && !/^https?:\/\//i.test(web) ? 'https://' + web : web;
  const adres = String(cfg.adres || '').trim();
  const store = {
    ad,
    alt: String(cfg.alt || '').trim(),
    adres,
    adresKisa: String(cfg.adresKisa || adres).trim(),
    tel,
    telHref,
    maps: adres ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(ad + ' ' + adres) : '',
    web: webHref,
    webAd: web.replace(/^https?:\/\//i, '').replace(/\/$/, ''),
  };

  // Başlık ve ikonlar (damlakuzoptik.com favicon'u)
  s = s.replace(/<title>[^<]*<\/title>/, '<title>' + esc(ad) + ' · Sipariş</title>');
  s = s.replace(/<link rel="(?:apple-touch-icon|icon)"[^>]*damlakuzoptik[^>]*>\s*/g, '');

  // Ekran başlıkları
  s = replaceAll(s, 'Damla <span>Kuz</span> Optik', esc(ad), 'ekran markası', { min: 5 });
  s = replaceAll(s, 'Fahri Kuz markasıdır<span class="tdot"></span>', cfg.alt ? esc(cfg.alt) + '<span class="tdot"></span>' : '', 'alt başlık', { min: 5 });
  s = replaceOnce(s, '<div class="success-logo">KUZ</div>', '<div class="success-logo">' + esc(String(cfg.prefix || ad.slice(0, 3)).toUpperCase().slice(0, 4)) + '</div>', 'kayıt animasyonu');

  // Mağaza bilgisi (mail ve WhatsApp metinleri bunu kullanır)
  s = s.replace(/var STORE=\{[\s\S]*?\n\};/, () => 'var STORE=' + JSON.stringify(store).replace(/</g, '\\u003c') + ';');
  if (!s.includes('var STORE=' + JSON.stringify(store).replace(/</g, '\\u003c'))) throw Error('Föy uyarlaması: "STORE" bulunamadı.');
  s = replaceAll(s, 'Damla <span style="color:#F5C800">Kuz</span> Optik', "'+esc(STORE.ad)+'", 'mail markası', { min: 2 });
  s = replaceOnce(s, "return 'Yeni gözlüğünüz hayırlı olsun · Damla Kuz Optik';", "return 'Yeni gözlüğünüz hayırlı olsun · '+STORE.ad;", 'teşekkür konusu');
  s = replaceOnce(s, "hazırdır. Damla Kuz Optik güzel görüşler", "hazırdır. '+STORE.ad+' güzel görüşler", 'WhatsApp metni');
  if (cfg.notifyStart) s = replaceOnce(s, "var AUTO_NOTIFY_START='2026-10-31';", 'var AUTO_NOTIFY_START=' + jsStr(cfg.notifyStart) + ';', 'mail başlangıç tarihi');

  // Marka hikâyesi (Fahri Kuz / Yenikapı) yalnızca o işletmeye aittir
  if (!cfg.story) {
    s = cutBlock(s, "  h+='<tr><td style=\"padding:26px 30px 0\">'+mailSectionTitle('HAKKIMIZDA')+", "Hikâyemizin devamı →</a></div></td></tr>';\n", 'hakkımızda bloğu');
    s = cutBlock(s, "  h+='<tr><td style=\"padding:28px 30px 0\">'+\n     '<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"border:1px solid #ead9a6", "'</td></tr></table></td></tr>';\n", 'marka hikâyesi bloğu');
  }

  // Satış temsilcileri ve prim
  const sellers = [...new Set((cfg.sellers || []).map((x) => String(x).trim()).filter(Boolean))];
  s = s.replace(/(<select id="satisTem"><option value="">— Seç —<\/option>)[\s\S]*?(<\/select>)/, (_, a, b) => a + sellers.map((x) => '<option>' + esc(x) + '</option>').join('') + b);
  if (!/<select id="satisTem">/.test(s)) throw Error('Föy uyarlaması: "satış temsilcisi" bulunamadı.');
  s = replaceAll(s, "(rep==='Fahri Can')", '(PRIM_MUAF.indexOf(rep)>=0)', 'prim muafiyeti', { min: 2 });

  // Sipariş numarası ön eki
  const prefix = String(cfg.prefix || 'DK').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'DK';
  s = replaceOnce(s, "px='DK-'+m+'-'+y+'-'", 'px=' + jsStr(prefix + '-') + "+m+'-'+y+'-'", 'sipariş no ön eki');

  // Sunucu köprüsü ve işletme ayarları: föyün kendi betiklerinden ÖNCE yüklenir
  const head = (cfg.nonce ? rpcShim(cfg.nonce) : '') + '<script>var PRIM_MUAF=' + JSON.stringify((cfg.primMuaf || []).map(String)).replace(/</g, '\\u003c') + ';<\/script>';
  s = replaceOnce(s, '<head>', '<head>' + head, 'head');
  return s;
}
