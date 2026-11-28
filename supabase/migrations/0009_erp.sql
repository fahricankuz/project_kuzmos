-- ══════════════════════════════════════════════════════════════════════
-- 0009 · Kuzmos ERP veri katmanı
--
-- Uygulama artık tek ürün: finans (çift taraflı defter), stok, satış föyü,
-- kartla tahsilat, kasa ve SGK Medula ekranları. Hesaplamayı tarayıcıdaki
-- test edilmiş finans motoru (web/finance/engine.mjs) yapar; sonuç
-- işletme başına tek bir "çalışma defteri" olarak burada saklanır.
--
-- Erişim (RLS + RPC):
--   erp_defter       finans ve yönetici okur/yazar. Personel ve mağaza
--                    müdürü defteri (banka, maliyet, kâr) HİÇ almaz.
--   erp_siparisler   işletmenin tüm aktif kullanıcıları (föy).
--   erp_vitrin       tüm aktif kullanıcılar: satılabilir stok, satış
--                    personeli listesi, mağaza bilgisi. Maliyet içermez.
-- Yazma yalnızca aşağıdaki fonksiyonlarla yapılır; tablolarda istemciye
-- açık INSERT/UPDATE/DELETE politikası yoktur. Süresi dolan abonelik
-- (yazma_izni) yazmayı kapatır, okumayı kapatmaz.
-- ══════════════════════════════════════════════════════════════════════

create table erp_defter (
  isletme_id  uuid primary key references isletmeler on delete cascade,
  veri        jsonb not null,
  surum       bigint not null default 1,
  guncelleyen uuid references auth.users on delete set null,
  guncelleme  timestamptz not null default now(),
  constraint erp_defter_nesne check (jsonb_typeof(veri) = 'object')
);

/* Kurtarma için defter kopyaları: en çok 10 dakikada bir, işletme başına son 60. */
create table erp_defter_gecmis (
  id          bigserial primary key,
  isletme_id  uuid not null references isletmeler on delete cascade,
  surum       bigint not null,
  veri        jsonb not null,
  kaydeden    uuid references auth.users on delete set null,
  zaman       timestamptz not null default now()
);
create index erp_defter_gecmis_idx on erp_defter_gecmis (isletme_id, zaman desc);

create table erp_siparisler (
  isletme_id   uuid not null references isletmeler on delete cascade,
  id           text not null,
  kayit        jsonb not null,
  /* Finansa işlenecek özet (satırlar, ödemeler, teslim). Föy üretir,
     finans rolündeki oturum deftere işler ve durumu günceller. */
  finans       jsonb,
  finans_durum text not null default 'yok',
  finans_mesaj text not null default '',
  kaydeden     uuid references auth.users on delete set null,
  olusturma    timestamptz not null default now(),
  guncelleme   timestamptz not null default now(),
  primary key (isletme_id, id),
  constraint erp_siparisler_id check (length(id) between 1 and 80),
  constraint erp_siparisler_kayit check (jsonb_typeof(kayit) = 'object'),
  constraint erp_siparisler_durum check (finans_durum in ('yok', 'bekliyor', 'islendi', 'hata'))
);
create index erp_siparisler_bekleyen_idx on erp_siparisler (isletme_id) where finans_durum = 'bekliyor';

create table erp_vitrin (
  isletme_id  uuid primary key references isletmeler on delete cascade,
  veri        jsonb not null default '{}'::jsonb,
  guncelleme  timestamptz not null default now(),
  constraint erp_vitrin_nesne check (jsonb_typeof(veri) = 'object')
);

alter table erp_defter enable row level security;
alter table erp_defter_gecmis enable row level security;
alter table erp_siparisler enable row level security;
alter table erp_vitrin enable row level security;

create policy erp_defter_oku on erp_defter for select to authenticated
  using (isletme_id = aktif_isletme() and finans_mi());
create policy erp_defter_gecmis_oku on erp_defter_gecmis for select to authenticated
  using (isletme_id = aktif_isletme() and yonetici_mi());
create policy erp_siparisler_oku on erp_siparisler for select to authenticated
  using (isletme_id = aktif_isletme());
create policy erp_vitrin_oku on erp_vitrin for select to authenticated
  using (isletme_id = aktif_isletme());

revoke all on erp_defter, erp_defter_gecmis, erp_siparisler, erp_vitrin from anon;
revoke insert, update, delete on erp_defter, erp_defter_gecmis, erp_siparisler, erp_vitrin from authenticated;
grant select on erp_defter, erp_defter_gecmis, erp_siparisler, erp_vitrin to authenticated;

-- ── Ortak kontrol ─────────────────────────────────────────────────────

create or replace function erp_isletme()
returns uuid language plpgsql stable security definer set search_path = public as $$
declare v uuid := aktif_isletme();
begin
  if auth.uid() is null then raise exception 'Oturum bulunamadı.'; end if;
  if v is null then raise exception 'Hesabınız bir işletmeye bağlı değil.'; end if;
  return v;
end $$;

create or replace function erp_yazma_kontrol()
returns uuid language plpgsql stable security definer set search_path = public as $$
declare v uuid := erp_isletme();
begin
  if not abonelik_yazabilir(v) then
    raise exception 'Aboneliğiniz sona erdi; veriler salt okunur. Yeni kayıt için aboneliği yenileyin.';
  end if;
  return v;
end $$;

-- ── Açılış ────────────────────────────────────────────────────────────

/* Uygulama açılırken tek çağrı: işletme, kullanıcı, (yetkiliyse) defter ve vitrin. */
create or replace function erp_baslat()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_isletme uuid := erp_isletme();
  v_profil  profiller;
  v_defter  jsonb := null;
begin
  select * into v_profil from profiller where id = auth.uid() and aktif;
  if finans_mi() then
    select jsonb_build_object('veri', d.veri, 'surum', d.surum,
                              'guncelleme', d.guncelleme)
      into v_defter from erp_defter d where d.isletme_id = v_isletme;
  end if;
  return jsonb_build_object(
    'isletme', abonelik_ozeti() || (
      select jsonb_build_object('adres', i.adres, 'vergiDairesi', i.vergi_dairesi,
                                'vergiNo', i.vergi_no)
        from isletmeler i where i.id = v_isletme),
    'profil', jsonb_build_object('id', v_profil.id, 'ad', v_profil.ad, 'eposta', v_profil.eposta,
                                 'rol', v_profil.rol, 'kurucu', v_profil.kurucu),
    'defter', v_defter,
    'vitrin', coalesce((select veri from erp_vitrin where isletme_id = v_isletme), '{}'::jsonb),
    'bugun', to_char((now() at time zone 'Europe/Istanbul')::date, 'YYYY-MM-DD')
  );
end $$;

-- ── Defter ────────────────────────────────────────────────────────────

/*
 * İyimser sürüm kontrolüyle defteri kaydeder. p_surum, istemcinin
 * elindeki sürümdür (ilk kayıtta 0). Başka bir oturum arada kaydettiyse
 * 'SURUM_CAKISMASI' hatası döner; istemci güncel defteri yükler.
 */
create or replace function erp_defter_kaydet(p_veri jsonb, p_surum bigint)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  v_isletme uuid := erp_yazma_kontrol();
  v_yeni    bigint;
  v_son     timestamptz;
begin
  if not finans_mi() then raise exception 'Bu işlem için yetkiniz yok.'; end if;
  if p_veri is null or jsonb_typeof(p_veri) <> 'object' or not (p_veri ? 'books') then
    raise exception 'Geçersiz defter verisi.';
  end if;
  if octet_length(p_veri::text) > 15000000 then
    raise exception 'Defter çok büyüdü (15 MB). Destek ile iletişime geçin.';
  end if;

  if coalesce(p_surum, 0) = 0 then
    insert into erp_defter (isletme_id, veri, surum, guncelleyen)
    values (v_isletme, p_veri, 1, auth.uid())
    on conflict (isletme_id) do nothing
    returning surum into v_yeni;
  else
    update erp_defter
       set veri = p_veri, surum = surum + 1, guncelleyen = auth.uid(), guncelleme = now()
     where isletme_id = v_isletme and surum = p_surum
    returning surum into v_yeni;
  end if;
  if v_yeni is null then raise exception 'SURUM_CAKISMASI'; end if;

  select max(zaman) into v_son from erp_defter_gecmis where isletme_id = v_isletme;
  if v_son is null or v_son < now() - interval '10 minutes' then
    insert into erp_defter_gecmis (isletme_id, surum, veri, kaydeden)
    values (v_isletme, v_yeni, p_veri, auth.uid());
    delete from erp_defter_gecmis g
     where g.isletme_id = v_isletme
       and g.id not in (select id from erp_defter_gecmis
                         where isletme_id = v_isletme order by zaman desc limit 60);
  end if;
  return v_yeni;
end $$;

/* Satış ekranının gördüğü özet: satılabilir stok, satış personeli, mağaza. Maliyet yazılmaz. */
create or replace function erp_vitrin_kaydet(p_veri jsonb)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_isletme uuid := erp_yazma_kontrol();
begin
  if not finans_mi() then raise exception 'Bu işlem için yetkiniz yok.'; end if;
  if p_veri is null or jsonb_typeof(p_veri) <> 'object' then raise exception 'Geçersiz veri.'; end if;
  insert into erp_vitrin (isletme_id, veri) values (v_isletme, p_veri)
  on conflict (isletme_id) do update set veri = excluded.veri, guncelleme = now();
  return true;
end $$;

-- ── Sipariş föyü ──────────────────────────────────────────────────────

create or replace function erp_siparisler()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(s.kayit order by s.olusturma), '[]'::jsonb)
    from erp_siparisler s where s.isletme_id = erp_isletme()
$$;

create or replace function erp_siparis_kaydet(p_id text, p_kayit jsonb, p_finans jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_isletme uuid := erp_yazma_kontrol();
begin
  if btrim(coalesce(p_id, '')) = '' then raise exception 'Sipariş kimliği eksik.'; end if;
  if p_kayit is null or jsonb_typeof(p_kayit) <> 'object' then raise exception 'Geçersiz sipariş.'; end if;
  if octet_length(p_kayit::text) > 2000000 then raise exception 'Sipariş kaydı çok büyük.'; end if;
  insert into erp_siparisler (isletme_id, id, kayit, finans, finans_durum, kaydeden)
  values (v_isletme, p_id, p_kayit, p_finans,
          case when p_finans is null then 'yok' else 'bekliyor' end, auth.uid())
  on conflict (isletme_id, id) do update
    set kayit = excluded.kayit,
        finans = coalesce(excluded.finans, erp_siparisler.finans),
        finans_durum = case when excluded.finans is null then erp_siparisler.finans_durum else 'bekliyor' end,
        finans_mesaj = case when excluded.finans is null then erp_siparisler.finans_mesaj else '' end,
        kaydeden = auth.uid(),
        guncelleme = now();
  return jsonb_build_object('ok', true, 'id', p_id);
end $$;

/* Kalıcı silme. Çöp kutusu föyün kendi işaretiyle (kayıt içinde) tutulur. */
create or replace function erp_siparis_sil(p_id text)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_isletme uuid := erp_yazma_kontrol();
  v_sayi    integer;
begin
  delete from erp_siparisler where isletme_id = v_isletme and id = p_id;
  get diagnostics v_sayi = row_count;
  if v_sayi > 0 then
    insert into log (isletme_id, kullanici_id, islem, tablo, kayit_id, detay)
    values (v_isletme, auth.uid(), 'SIPARIS_KALICI_SIL', 'erp_siparisler', p_id, '{}'::jsonb);
  end if;
  return v_sayi > 0;
end $$;

/* Finansa işlenmeyi bekleyen siparişler (finans rolü). */
create or replace function erp_bekleyen_siparisler()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_isletme uuid := erp_isletme();
begin
  if not finans_mi() then raise exception 'Bu işlem için yetkiniz yok.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', s.id, 'finans', s.finans,
                                        'guncelleme', s.guncelleme) order by s.guncelleme)
      from erp_siparisler s
     where s.isletme_id = v_isletme and s.finans_durum = 'bekliyor'), '[]'::jsonb);
end $$;

/*
 * Bekleyen siparişin finans durumunu işaretler. p_guncelleme, işlenen
 * sürümün zaman damgasıdır: arada föy yeniden kaydedildiyse işaret
 * konmaz, sipariş beklemede kalır ve sonraki turda yeniden işlenir.
 */
create or replace function erp_siparis_finans_isaretle(
  p_id text, p_durum text, p_mesaj text, p_guncelleme timestamptz
) returns boolean language plpgsql security definer set search_path = public as $$
declare v_isletme uuid := erp_yazma_kontrol();
begin
  if not finans_mi() then raise exception 'Bu işlem için yetkiniz yok.'; end if;
  if p_durum not in ('islendi', 'hata') then raise exception 'Geçersiz durum.'; end if;
  update erp_siparisler
     set finans_durum = p_durum, finans_mesaj = left(coalesce(p_mesaj, ''), 500)
   where isletme_id = v_isletme and id = p_id and guncelleme = p_guncelleme;
  return found;
end $$;

-- ── Yetkiler ──────────────────────────────────────────────────────────

revoke execute on function erp_isletme(), erp_yazma_kontrol(), erp_baslat(),
  erp_defter_kaydet(jsonb, bigint), erp_vitrin_kaydet(jsonb), erp_siparisler(),
  erp_siparis_kaydet(text, jsonb, jsonb), erp_siparis_sil(text), erp_bekleyen_siparisler(),
  erp_siparis_finans_isaretle(text, text, text, timestamptz)
  from public, anon;
grant execute on function erp_baslat(), erp_defter_kaydet(jsonb, bigint), erp_vitrin_kaydet(jsonb),
  erp_siparisler(), erp_siparis_kaydet(text, jsonb, jsonb), erp_siparis_sil(text),
  erp_bekleyen_siparisler(), erp_siparis_finans_isaretle(text, text, text, timestamptz)
  to authenticated;
