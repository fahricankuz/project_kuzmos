// Kuzmos paketleyici: test edilen modülleri tek HTML sayfalarına gömer.
//   web/index.html        — ürün (giriş, işletme verisi Supabase'de)
//   web/ornek/index.html  — örnek işletme (kayıt gerektirmez, hiçbir şey kaydedilmez)
// Kullanım: node web/app/build.mjs          → dosyaları yazar
//           node web/app/build.mjs --check  → dosyalar güncel değilse hata verir (CI)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const at = (p) => new URL('../' + p, import.meta.url);
const read = (p) => readFileSync(at(p), 'utf8');

/** ES modülünü global ad alanına çevirir: `export function x` → `const NS = (() => {...; return {x}})()`. */
export function toNamespace(name, src, deps = {}) {
  const exported = [];
  let out = src.replace(/^import\s*\{([^}]+)\}\s*from\s*'\.\/([\w-]+)\.mjs';?[ \t]*$/gm, (_, names, mod) => {
    if (!deps[mod]) throw Error(name + ': bilinmeyen bağımlılık ' + mod);
    return 'const {' + names + '} = ' + deps[mod] + ';';
  });
  out = out.replace(/^export\s+(async\s+function|function|const|let)\s+([A-Za-z_$][\w$]*)/gm, (_, kw, id) => {
    exported.push(id);
    return kw + ' ' + id;
  });
  if (/^\s*(export|import)\s/m.test(out)) throw Error(name + ': desteklenmeyen import/export biçimi');
  return 'const ' + name + ' = (() => {\n' + out + '\nreturn Object.freeze({ ' + exported.join(', ') + ' });\n})();';
}

export function buildFragment() {
  const modules = [
    toNamespace('F', read('finance/engine.mjs')),
    toNamespace('V', read('inventory/variants.mjs')),
    toNamespace('I', read('inventory/import.mjs'), { variants: 'V' }),
    toNamespace('X', read('inventory/xlsx.mjs'), { import: 'I' }),
    toNamespace('H', read('app/helpers.mjs')),
    toNamespace('N', read('notify/notify.mjs')),
    toNamespace('P', read('payments/terminal.mjs')),
    toNamespace('M', read('medula/medula.mjs')),
    toNamespace('FA', read('app/form-adapter.mjs')),
  ];
  const form = JSON.stringify(read('reference/sales/Index.html')).replace(/</g, '\\u003c');
  const template = readFileSync(at('templates/Kuzmos_Stok_Aktarim_Sablonu.xlsx')).toString('base64');
  const bundle = ['"use strict";', ...modules, 'const ORIGINAL_FORM = ' + form + ';', 'const TEMPLATE_B64 = "' + template + '";', read('app/app.js')].join('\n');
  if (/<\/script/i.test(bundle.replace(/<\\\/script>/g, ''))) throw Error('Paket içinde kapanmamış </script> var.');
  const shell = read('app/shell.html');
  if (!shell.includes('/*__BUNDLE__*/')) throw Error('shell.html içinde /*__BUNDLE__*/ yok.');
  return shell.replace('/*__BUNDLE__*/', () => bundle);
}

const SUPABASE_JS = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js';
const BASE_CSS = 'html,body{margin:0;background:#f5f5f7}[hidden]{display:none!important}';

function page({ title, description, head = '', body }) {
  return '<!doctype html>\n<html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="description" content="' + description + '"><meta name="theme-color" content="#1d1d1f"><meta name="color-scheme" content="light"><title>' + title + '</title><style>' + BASE_CSS + '</style>' + head + '</head><body>\n' + body + '\n</body></html>\n';
}

/** Ürün sayfası: giriş ekranı + uygulama kabuğu (gizli) + bulut katmanı. */
export function buildProduct(fragment) {
  const appHidden = fragment.replace('<div id="kuzmos-app">', '<div id="kuzmos-app" hidden>');
  if (appHidden === fragment) throw Error('Kabukta #kuzmos-app bulunamadı.');
  return page({
    title: 'Kuzmos',
    description: 'Optik işletmeleri için satış föyü, stok ve finans yönetimi.',
    head: '<style>' + read('app/cloud.css') + '</style><script src="' + SUPABASE_JS + '"></script><script src="js/config.js"></script>',
    body: '<div id="kz-auth" hidden></div>\n' + appHidden + '\n<script>\n' + read('app/cloud.js') + '\n</script>',
  });
}

/** Örnek işletme: aynı uygulama, örnek verilerle; hiçbir şey kaydedilmez. */
export function buildDemo(fragment) {
  return page({
    title: 'Kuzmos · Örnek işletme',
    description: 'Kuzmos örnek işletme: satış föyü, stok ve finans ekranlarını kayıt olmadan inceleyin.',
    head: '<meta name="robots" content="noindex">',
    body: fragment + '\n<script>KuzmosApp({ mode: "demo" });</script>',
  });
}

const isMain = process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href;
if (isMain) {
  const fragment = buildFragment();
  const outputs = [
    [at('index.html'), buildProduct(fragment)],
    [at('ornek/index.html'), buildDemo(fragment)],
  ];
  if (process.argv.includes('--check')) {
    const stale = outputs.filter(([u, c]) => { try { return readFileSync(u, 'utf8') !== c; } catch { return true; } });
    if (stale.length) {
      console.error('Güncel değil: ' + stale.map(([u]) => u.pathname).join(', ') + '\nÇalıştırın: node web/app/build.mjs');
      process.exit(1);
    }
    console.log('Sayfalar güncel.');
  } else {
    mkdirSync(at('ornek/'), { recursive: true });
    for (const [u, c] of outputs) writeFileSync(u, c);
    console.log('Yazıldı: web/index.html, web/ornek/index.html (' + Math.round(fragment.length / 1024) + ' KB)');
  }
}
