// Kuzmos bulut katmanı: giriş/kayıt, işletme verisinin Supabase'den yüklenmesi ve kaydedilmesi.
//
// Yetki tarayıcıda DEĞİL veritabanındadır (supabase/migrations/0009_erp.sql): satış personeli
// finans defterini hiç almaz, bir işletme diğerinin verisine erişemez. Buradaki kontroller yalnızca
// kullanıcıya anlamlı mesaj göstermek içindir.
(function () {
  'use strict';
  const cfg = window.KUZMOS_CONFIG || {};
  const authRoot = document.getElementById('kz-auth');
  const appRoot = document.getElementById('kuzmos-app');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const ROLE = { yonetici: 'admin', finans: 'accountant', magaza_muduru: 'staff', personel: 'staff' };
  const ROLE_TR = { yonetici: 'Yönetici', finans: 'Muhasebe', magaza_muduru: 'Mağaza müdürü', personel: 'Satış personeli' };

  if (!window.supabase || !cfg.SUPABASE_URL) {
    authRoot.innerHTML = '<div class="au-card"><h1>Kuzmos</h1><p class="au-err">Sunucu bağlantısı yapılandırılmamış.</p></div>';
    return;
  }
  const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
  /** Yönetici yeni kullanıcı açarken kendi oturumunu bozmayan ikinci istemci. */
  const sbSide = () => window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });

  function friendly(e) {
    const m = String((e && (e.message || e.msg || e.error_description)) || e || 'Bilinmeyen hata');
    if (/Invalid login credentials/i.test(m)) return 'E-posta veya şifre hatalı.';
    if (/Email not confirmed/i.test(m)) return 'E-posta adresiniz henüz onaylanmamış. Gelen kutunuzu kontrol edin.';
    if (/already registered|already been registered/i.test(m)) return 'Bu e-posta ile bir hesap var. Giriş yapmayı deneyin.';
    if (/Password should be at least/i.test(m)) return 'Şifre en az 8 karakter olmalı.';
    if (/rate limit|too many/i.test(m)) return 'Çok fazla deneme yapıldı. Birkaç dakika sonra tekrar deneyin.';
    if (/row-level security|permission denied/i.test(m)) return 'Bu işlem için yetkiniz yok.';
    if (/JWT|session|Auth session missing/i.test(m)) return 'Oturum süresi doldu, tekrar giriş yapın.';
    if (/Failed to fetch|NetworkError|network|Load failed/i.test(m)) return 'Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.';
    return m;
  }
  async function rpc(name, params) {
    const r = await sb.rpc(name, params || {});
    if (r.error) throw Object.assign(new Error(r.error.message), { raw: r.error });
    return r.data;
  }

  // ───────────────────────── Giriş ekranları ─────────────────────────
  let view = 'login';
  let notice = null;
  const field = (label, name, type = 'text', attrs = '') => '<label class="au-f"><span>' + label + '</span><input name="' + name + '" type="' + type + '" ' + attrs + '></label>';
  function authScreen() {
    appRoot.hidden = true;
    authRoot.hidden = false;
    const msg = notice ? '<p class="' + (notice.kind === 'err' ? 'au-err' : 'au-ok') + '" role="status">' + esc(notice.text) + '</p>' : '';
    const forms = {
      login: '<h2>Giriş yap</h2>' + msg + '<form data-au="login">' + field('E-posta', 'email', 'email', 'required autocomplete="username"') + field('Şifre', 'password', 'password', 'required autocomplete="current-password"') + '<button class="au-primary" type="submit">Giriş yap</button></form>' +
        '<p class="au-links"><a href="#" data-au-go="forgot">Şifremi unuttum</a> · <a href="#" data-au-go="signup">Yeni işletme hesabı aç</a></p>',
      signup: '<h2>İşletmenizi kaydedin</h2><p class="au-sub">14 gün ücretsiz deneme. Kart bilgisi istenmez.</p>' + msg + '<form data-au="signup">' + field('İşletme adı', 'company', 'text', 'required maxlength="80" placeholder="Örn. Işık Optik"') + field('Adınız soyadınız', 'name', 'text', 'required maxlength="80" autocomplete="name"') + field('Telefon', 'phone', 'tel', 'maxlength="20" autocomplete="tel"') + field('E-posta', 'email', 'email', 'required autocomplete="email"') + field('Şifre (en az 8 karakter)', 'password', 'password', 'required minlength="8" autocomplete="new-password"') + '<button class="au-primary" type="submit">Hesabı aç</button></form>' +
        '<p class="au-links"><a href="#" data-au-go="login">Hesabım var, giriş yap</a></p>',
      forgot: '<h2>Şifre sıfırlama</h2><p class="au-sub">E-posta adresinize sıfırlama bağlantısı gönderilir.</p>' + msg + '<form data-au="forgot">' + field('E-posta', 'email', 'email', 'required autocomplete="email"') + '<button class="au-primary" type="submit">Bağlantı gönder</button></form><p class="au-links"><a href="#" data-au-go="login">Girişe dön</a></p>',
      reset: '<h2>Yeni şifre belirleyin</h2>' + msg + '<form data-au="reset">' + field('Yeni şifre (en az 8 karakter)', 'password', 'password', 'required minlength="8" autocomplete="new-password"') + '<button class="au-primary" type="submit">Şifreyi kaydet</button></form>',
      setup: '<h2>İşletmenizi kurun</h2><p class="au-sub">Hesabınız açık ama henüz bir işletmeye bağlı değil. Bir çalışma arkadaşınız sizi ekleyecekse ondan isteyin; kendi işletmenizi kuracaksanız devam edin.</p>' + msg + '<form data-au="setup">' + field('İşletme adı', 'company', 'text', 'required maxlength="80"') + field('Adınız soyadınız', 'name', 'text', 'required maxlength="80"') + '<button class="au-primary" type="submit">İşletmeyi kur</button></form><p class="au-links"><a href="#" data-au-go="logout">Çıkış yap</a></p>',
      loading: '<h2>Yükleniyor…</h2><p class="au-sub">İşletme verileri getiriliyor.</p>',
      error: '<h2>Açılamadı</h2>' + msg + '<p class="au-links"><a href="#" data-au-go="retry">Tekrar dene</a> · <a href="#" data-au-go="logout">Çıkış yap</a></p>',
    };
    authRoot.innerHTML = '<div class="au-wrap"><div class="au-brand">kuzmos<span>●</span></div><p class="au-tag">Optik işletmeleri için satış, stok ve finans</p><div class="au-card">' + forms[view] + '</div>' +
      (['login', 'signup'].includes(view) ? '<p class="au-demo">Önce bakmak mı istersiniz? <a href="./ornek/">Örnek işletmeyi inceleyin →</a></p>' : '') + '</div>';
    authRoot.querySelector('input')?.focus();
  }
  const go = (v, n = null) => { view = v; notice = n; authScreen(); };

  authRoot.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-au-go]');
    if (!a) return;
    e.preventDefault();
    const v = a.dataset.auGo;
    if (v === 'logout') { await sb.auth.signOut(); return go('login'); }
    if (v === 'retry') return start();
    go(v);
  });
  authRoot.addEventListener('submit', async (e) => {
    const f = e.target.closest('form[data-au]');
    if (!f) return;
    e.preventDefault();
    const v = Object.fromEntries(new FormData(f).entries());
    const btn = f.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      if (f.dataset.au === 'login') {
        const r = await sb.auth.signInWithPassword({ email: v.email.trim(), password: v.password });
        if (r.error) throw r.error;
        return start();
      }
      if (f.dataset.au === 'signup') {
        if (String(v.password).length < 8) throw Error('Şifre en az 8 karakter olmalı.');
        const r = await sb.auth.signUp({ email: v.email.trim(), password: v.password, options: { emailRedirectTo: location.origin + location.pathname } });
        if (r.error) throw r.error;
        if (!r.data.session) {
          sessionStorageSet('kz-pending-company', JSON.stringify({ company: v.company, name: v.name, phone: v.phone }));
          return go('login', { kind: 'ok', text: 'Hesabınız açıldı. E-postanıza gelen bağlantıyla adresinizi onaylayıp giriş yapın.' });
        }
        await rpc('isletme_olustur', { p_isletme_ad: v.company.trim(), p_ad_soyad: v.name.trim(), p_telefon: (v.phone || '').trim(), p_sube_ad: '', p_sube_kod: '' });
        return start();
      }
      if (f.dataset.au === 'setup') {
        await rpc('isletme_olustur', { p_isletme_ad: v.company.trim(), p_ad_soyad: v.name.trim(), p_telefon: '', p_sube_ad: '', p_sube_kod: '' });
        return start();
      }
      if (f.dataset.au === 'forgot') {
        const r = await sb.auth.resetPasswordForEmail(v.email.trim(), { redirectTo: location.origin + location.pathname });
        if (r.error) throw r.error;
        return go('login', { kind: 'ok', text: 'Kayıtlı bir hesapsa sıfırlama bağlantısı e-postanıza gönderildi.' });
      }
      if (f.dataset.au === 'reset') {
        const r = await sb.auth.updateUser({ password: v.password });
        if (r.error) throw r.error;
        notice = null;
        return start();
      }
    } catch (err) {
      notice = { kind: 'err', text: friendly(err) };
      authScreen();
    } finally {
      btn.disabled = false;
    }
  });
  function sessionStorageSet(k, v) { try { localStorage.setItem(k, v); } catch { /* tarayıcı izin vermezse sorun değil */ } }
  function sessionStorageTake(k) { try { const v = localStorage.getItem(k); localStorage.removeItem(k); return v; } catch { return null; } }

  sb.auth.onAuthStateChange((event) => {
    if (event === 'PASSWORD_RECOVERY') go('reset');
  });

  // ───────────────────────── Kaydetme ─────────────────────────
  let app = null;
  let boot = null;
  let surum = 0;
  let savedJson = '';
  let vitrinJson = '';
  let saving = null;
  let dirtyTimer = null;
  let blocked = '';
  let status = 'saved';
  const canSaveBooks = () => boot && ['yonetici', 'finans'].includes(boot.profil.rol) && boot.isletme.yazabilir && !blocked;

  function setStatus(s, text) {
    status = s;
    const el = appRoot.querySelector('#kz-save');
    if (!el) return;
    el.className = 'kz-save ' + s;
    el.textContent = text || { saved: 'Kaydedildi', saving: 'Kaydediliyor…', dirty: 'Kaydedilecek', error: 'Kaydedilemedi · tekrar denenecek', blocked: 'Kayıt durduruldu' }[s];
  }
  function scheduleSave() {
    if (!canSaveBooks()) return;
    clearTimeout(dirtyTimer);
    dirtyTimer = setTimeout(save, 900);
  }
  /** Değişen defteri ve satış vitrinini kaydeder. Aynı anda tek kayıt; sırada bekleyen değişiklik bir sonraki turda gider. */
  async function save() {
    if (!app || !canSaveBooks()) return;
    if (saving) { scheduleSave(); return saving; }
    const json = JSON.stringify(app.state());
    const vit = JSON.stringify(app.vitrin());
    if (json === savedJson && vit === vitrinJson) return setStatus('saved');
    saving = (async () => {
      setStatus('saving');
      try {
        if (json !== savedJson) {
          surum = Number(await rpc('erp_defter_kaydet', { p_veri: JSON.parse(json), p_surum: surum }));
          savedJson = json;
        }
        if (vit !== vitrinJson) {
          await rpc('erp_vitrin_kaydet', { p_veri: JSON.parse(vit) });
          vitrinJson = vit;
        }
        setStatus('saved');
      } catch (err) {
        if (/SURUM_CAKISMASI/.test(err.message)) {
          blocked = 'Bu işletmenin verisi başka bir cihazda değiştirildi. Son yaptığınız işlem kaydedilmedi; güncel veriyi yükleyip tekrar yapın.';
          setStatus('blocked');
          showBlock();
        } else if (/salt okunur|abonelik/i.test(err.message)) {
          blocked = friendly(err);
          setStatus('blocked');
          showBlock();
        } else {
          setStatus('error');
          setTimeout(scheduleSave, 8000);
        }
      } finally {
        saving = null;
      }
    })();
    return saving;
  }
  function showBlock() {
    let b = appRoot.querySelector('#kz-block');
    if (!b) {
      b = document.createElement('div');
      b.id = 'kz-block';
      b.className = 'kz-block';
      appRoot.insertBefore(b, appRoot.querySelector('#kz-main'));
    }
    b.innerHTML = '<span>' + esc(blocked) + '</span><button type="button" class="primary" data-kz="reload">Güncel veriyi yükle</button>';
  }
  window.addEventListener('beforeunload', (e) => {
    if (app && canSaveBooks() && (status !== 'saved' || JSON.stringify(app.state()) !== savedJson)) {
      save();
      e.preventDefault();
      e.returnValue = '';
    }
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') save(); });

  // ───────────────────────── Başka cihazdan gelen siparişler ─────────────────────────
  let syncing = false;
  async function processPending() {
    if (!app || !canSaveBooks() || syncing) return;
    syncing = true;
    try {
      const list = await rpc('erp_bekleyen_siparisler');
      if (!list.length) return;
      const results = [];
      for (const it of list) {
        try {
          app.applyRemoteOrder(it.finans);
          results.push([it, 'islendi', '']);
        } catch (err) {
          results.push([it, 'hata', String(err.message || err)]);
        }
      }
      await save();
      if (blocked || JSON.stringify(app.state()) !== savedJson) return; // kaydedilemediyse işaretleme; sonra tekrar denenir
      for (const [it, d, m] of results) await rpc('erp_siparis_finans_isaretle', { p_id: it.id, p_durum: d, p_mesaj: m, p_guncelleme: it.guncelleme });
      const ok = results.filter((r) => r[1] === 'islendi').length;
      const bad = results.filter((r) => r[1] === 'hata');
      if (ok || bad.length) app.flash((ok ? ok + ' sipariş finansa işlendi.' : '') + (bad.length ? ' ' + bad.length + ' sipariş işlenemedi: ' + bad.map((r) => r[2]).join(' · ') : ''), bad.length ? 'err' : 'ok');
    } catch (err) {
      console.warn('Bekleyen siparişler alınamadı:', err);
    } finally {
      syncing = false;
    }
  }

  // ───────────────────────── Kullanıcılar & işletme ─────────────────────────
  let users = [];
  async function loadUsers() {
    try { users = await rpc('kullanici_listesi'); } catch { users = []; }
  }
  const usersApi = {
    screen(h) {
      const admin = boot.profil.rol === 'yonetici';
      const i = boot.isletme;
      const fc = app ? app.formCfg() : {};
      const roleOpts = [['personel', 'Satış personeli (föy ve stok)'], ['finans', 'Muhasebe (finans, defter)'], ['yonetici', 'Yönetici (her şey)']];
      const list = users.length
        ? '<div class="list">' + users.map((u) => '<div><span><b>' + esc(u.ad || u.email) + '</b><small>' + esc(u.email) + ' · ' + esc(ROLE_TR[u.rol] || u.rol) + (u.kurucu ? ' · kurucu' : '') + '</small></span><span class="row">' + h.tag(u.aktif ? 'Aktif' : 'Pasif', u.aktif ? 'ok' : '') + (admin && !u.kurucu && u.email !== boot.profil.eposta ? '<button type="button" class="small" data-kz="user-toggle" data-email="' + esc(u.email) + '" data-on="' + (u.aktif ? '0' : '1') + '">' + (u.aktif ? 'Pasife al' : 'Etkinleştir') + '</button>' : '') + '</span></div>').join('') + '</div>'
        : '<div class="empty">Kullanıcı listesi alınamadı.</div>';
      const plan = '<div class="list"><div><span><b>' + esc(i.planAd || i.plan) + '</b><small>' + (i.durum === 'deneme' ? 'Deneme · ' + i.kalanGun + ' gün kaldı (' + esc(i.denemeBitis) + ')' : 'Durum: ' + esc(i.durum)) + '</small></span>' + h.tag(i.yazabilir ? 'Açık' : 'Salt okunur', i.yazabilir ? 'ok' : 'bad') + '</div><div><span><b>Kullanıcı</b><small>' + i.kullaniciSayisi + ' / ' + i.maxKullanici + '</small></span></div></div>';
      return h.head('Kullanıcılar & işletme', 'Hesaplar ve yetkiler sunucuda uygulanır: satış personeli finans verisini hiç almaz.', '<button type="button" data-act="panel" data-v="manager">← Yönetim</button>') +
        '<div class="grid2"><div>' +
        h.card('Kullanıcılar', list) +
        (admin ? '<form data-kz-form="user-add">' + h.card('Kullanıcı ekle', '<div class="pad form">' + h.field('Ad soyad *', h.input('ad', '', 'required maxlength="80"')) + h.field('E-posta *', h.input('email', '', 'type="email" required maxlength="120"')) + h.field('Rol', h.select('rol', roleOpts, 'personel')) + h.field('Geçici şifre *', h.input('sifre', '', 'required minlength="8" maxlength="72" autocomplete="new-password"'), { hint: 'Kişiye siz iletin; ilk girişten sonra Hesabım’dan değiştirebilir.' }) + '</div><div class="error" id="kz-user-err"></div><div class="savebar"><span>Kullanıcı bu e-posta ve şifreyle hemen giriş yapabilir.</span><button class="primary" type="submit">Ekle</button></div>') + '</form>' : '') +
        '</div><div>' +
        h.card('Abonelik', plan) +
        (admin ? '<form data-kz-form="company">' + h.card('İşletme bilgileri', '<div class="pad form">' + h.field('İşletme adı *', h.input('ad', i.ad, 'required maxlength="80"')) + h.field('Alt başlık', h.input('alt', fc.alt || '', 'maxlength="60" placeholder="Örn. 1975’ten beri"'), { hint: 'Föyde ve müşteri maillerinde adın altında görünür.' }) + h.field('Telefon', h.input('telefon', i.telefon || '', 'maxlength="20"')) + h.field('Adres', h.input('adres', i.adres || '', 'maxlength="200"')) + h.field('Web sitesi', h.input('web', fc.web || '', 'maxlength="100" placeholder="ornekoptik.com"')) + h.field('Primden muaf kişiler', h.input('primMuaf', (fc.primMuaf || []).join(', '), 'maxlength="200" placeholder="Virgülle ayırın"'), { hint: 'Föydeki personel primi hesabına girmez (örn. işletme sahibi).' }) + '</div><div class="error" id="kz-company-err"></div><div class="savebar"><span>Föy ve müşteri mailleri bu bilgileri kullanır.</span><button class="primary" type="submit">Kaydet</button></div>') + '</form>' : '') +
        '<form data-kz-form="password">' + h.card('Hesabım', '<div class="pad form">' + h.field('E-posta', '<input readonly value="' + esc(boot.profil.eposta) + '">') + h.field('Yeni şifre', h.input('sifre', '', 'required minlength="8" autocomplete="new-password"')) + '</div><div class="error" id="kz-pass-err"></div><div class="savebar"><span></span><button type="submit">Şifreyi değiştir</button></div>') + '</form>' +
        '</div></div>';
    },
  };
  appRoot.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-kz]');
    if (!b) return;
    if (b.dataset.kz === 'reload') return location.reload();
    if (b.dataset.kz === 'logout') {
      await save();
      await sb.auth.signOut();
      return location.reload();
    }
    if (b.dataset.kz === 'user-toggle') {
      b.disabled = true;
      try {
        await rpc('kullanici_durum_degistir', { p_eposta: b.dataset.email, p_aktif: b.dataset.on === '1' });
        await loadUsers();
        app.flash('Kullanıcı güncellendi.');
      } catch (err) {
        app.flash(friendly(err), 'err');
      }
    }
  });
  appRoot.addEventListener('submit', async (e) => {
    const f = e.target.closest('form[data-kz-form]');
    if (!f) return;
    e.preventDefault();
    e.stopPropagation();
    const v = Object.fromEntries(new FormData(f).entries());
    const btn = f.querySelector('button[type=submit]');
    const err = (sel, m) => { const el = appRoot.querySelector(sel); if (el) el.textContent = m; };
    btn.disabled = true;
    try {
      if (f.dataset.kzForm === 'user-add') {
        if (String(v.sifre).length < 8) throw Error('Şifre en az 8 karakter olmalı.');
        const side = sbSide();
        const r = await side.auth.signUp({ email: v.email.trim(), password: v.sifre });
        if (r.error && !/already registered|already been registered/i.test(r.error.message)) throw r.error;
        await rpc('profil_olustur', { p_eposta: v.email.trim(), p_ad: v.ad.trim(), p_rol: v.rol, p_magaza_kod: null });
        await loadUsers();
        app.flash(v.ad + ' eklendi. Giriş: ' + v.email.trim());
      }
      if (f.dataset.kzForm === 'company') {
        const renamed = v.ad.trim() !== boot.isletme.ad;
        boot.isletme = { ...boot.isletme, ...(await rpc('isletme_guncelle', { p: { ad: v.ad.trim(), telefon: v.telefon.trim(), adres: v.adres.trim() } })), telefon: v.telefon.trim(), adres: v.adres.trim() };
        app.setFormCfg({ alt: v.alt.trim(), web: v.web.trim(), primMuaf: v.primMuaf.split(',').map((x) => x.trim()).filter(Boolean) });
        await save();
        if (renamed) return location.reload();
        app.flash('İşletme bilgileri kaydedildi.');
      }
      if (f.dataset.kzForm === 'password') {
        const r = await sb.auth.updateUser({ password: v.sifre });
        if (r.error) throw r.error;
        f.reset();
        app.flash('Şifreniz değiştirildi.');
      }
    } catch (x) {
      err({ 'user-add': '#kz-user-err', company: '#kz-company-err', password: '#kz-pass-err' }[f.dataset.kzForm], friendly(x));
    } finally {
      btn.disabled = false;
    }
  }, true);

  // ───────────────────────── Açılış ─────────────────────────
  async function start() {
    const { data } = await sb.auth.getSession();
    if (!data.session) return go(view === 'reset' ? 'reset' : 'login', notice);
    if (view === 'reset') return authScreen();
    go('loading');
    try {
      try {
        boot = await rpc('erp_baslat');
      } catch (err) {
        if (!/işletmeye bağlı değil/.test(err.message)) throw err;
        const pending = sessionStorageTake('kz-pending-company');
        if (pending) {
          const p = JSON.parse(pending);
          await rpc('isletme_olustur', { p_isletme_ad: p.company, p_ad_soyad: p.name || '', p_telefon: p.phone || '', p_sube_ad: '', p_sube_kod: '' });
          boot = await rpc('erp_baslat');
        } else return go('setup');
      }
      const role = ROLE[boot.profil.rol] || 'staff';
      const finance = ['yonetici', 'finans'].includes(boot.profil.rol);
      if (boot.profil.rol === 'yonetici') await loadUsers();
      surum = finance && boot.defter ? Number(boot.defter.surum) : 0;
      app = window.KuzmosApp({
        mode: 'cloud',
        role,
        today: boot.bugun,
        company: boot.isletme.ad,
        tenantId: boot.isletme.id,
        userName: boot.profil.ad,
        userCount: boot.isletme.kullaniciSayisi,
        branchLabel: boot.isletme.ad,
        state: finance ? boot.defter?.veri || {} : null,
        vitrin: boot.vitrin,
        form: { tel: boot.isletme.telefon || '', adres: boot.isletme.adres || '', prefix: (boot.isletme.slug || 'KUZ').replace(/[^a-z0-9]/gi, '').slice(0, 3) },
        users: boot.profil.rol === 'yonetici' ? usersApi : null,
        orders: {
          list: () => rpc('erp_siparisler'),
          save: async (rec, fin) => rpc('erp_siparis_kaydet', { p_id: String(rec.id), p_kayit: rec, p_finans: fin }),
          remove: async (id) => rpc('erp_siparis_sil', { p_id: String(id) }),
        },
        onChange: () => scheduleSave(),
      });
      savedJson = finance && boot.defter ? JSON.stringify(app.state()) : '';
      vitrinJson = finance ? JSON.stringify(boot.vitrin || {}) : '';
      authRoot.hidden = true;
      appRoot.hidden = false;
      const u = appRoot.querySelector('#kz-user');
      if (u) u.innerHTML = '<span id="kz-save" class="kz-save"></span><span class="kz-who">' + esc(boot.profil.ad) + ' · ' + esc(ROLE_TR[boot.profil.rol] || '') + '</span><button type="button" class="small ghost" data-kz="logout">Çıkış</button>';
      if (!boot.isletme.yazabilir) {
        blocked = 'Deneme süreniz / aboneliğiniz sona erdi. Verileriniz görüntülenebilir ama yeni kayıt girilemez.';
        setStatus('blocked', 'Salt okunur');
        showBlock();
      } else if (finance) {
        setStatus(boot.defter ? 'saved' : 'dirty');
        if (!boot.defter) save(); // ilk açılış: boş defteri ve vitrini oluştur
        processPending();
        setInterval(processPending, 45000);
      } else setStatus('saved', 'Föy kayıtları sunucuya gider');
    } catch (err) {
      go('error', { kind: 'err', text: friendly(err) });
    }
  }
  start();
})();
