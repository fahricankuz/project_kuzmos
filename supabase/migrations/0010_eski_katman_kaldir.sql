-- ══════════════════════════════════════════════════════════════════════
-- 0010 · Eski Kasa/Sipariş katmanının kaldırılması
--
-- Ürün artık yalnızca ERP'dir (0009_erp.sql). Apps Script'ten taşınan
-- eski kasa/sipariş tabloları, görünümleri ve fonksiyonları kullanılmıyor;
-- ikinci bir defter gibi durup karışıklık yaratmasın diye kaldırılır.
--
-- Kalanlar: işletme ve abonelik (isletmeler, planlar, abonelik_hareketleri),
-- kullanıcılar ve roller (profiller, magazalar), platform yöneticileri,
-- işlem günlüğü (log), logo kovası ve ERP tabloları.
--
-- Uygulandığında canlı müşteri yoktu; eski tablolarda yalnızca kurucunun
-- "Deneme Optik" denemesine ait tek bir test masrafı vardı. İşletme, kullanıcı
-- ve profil tabloları korunur. Eski kod git geçmişindedir.
-- ══════════════════════════════════════════════════════════════════════

drop trigger if exists isletmeler_oran_varsayilan on isletmeler;

drop view if exists v_siparisler, v_gunluk_tahsilat, v_personel_tahsilat, v_magaza_masraflari cascade;

drop table if exists
  odemeler, siparis_urunleri, siparis_sayaclari, siparisler, musteriler,
  hareketler, hedefler, cari_plan, banka_dogrulama, tekrarlayan,
  personel, urun_kategorileri, markalar, hesaplar, kasa_kategorileri,
  kk_komisyonlari, ayarlar
  cascade;

drop function if exists
  ayar_guncelle(text, text), ayar_metin(uuid, text, text), ayar_oku(text, text), ayar_paketi(),
  ayar_sayi(uuid, text, numeric), banka_kaydet(date, jsonb), cari_kaydet(text, text, numeric, text),
  cop_temizle(), hareket_json(uuid), hareket_kaydet(jsonb), hareket_sil(uuid), hareketler_listesi(),
  hedef_kaydet(text, numeric, text), hesap_sagla(uuid, text, hesap_tipi), isletme_damgala(),
  isletme_varsayilanlari(uuid), isletme_varsayilanlari_oranlar(),
  kasa_kategori_sagla(uuid, text, text, hareket_yonu, kategori_bolumu), kasa_ozeti(text, text, uuid),
  kk_komisyon_kaydet(jsonb), komisyon_orani(uuid, text, text), liste_ayristir(text), log_yaz(),
  logo_kaydet(text), magaza_masraf_ekle(text, numeric, date, text, text, text), magaza_masraf_sil(uuid, text),
  marka_ekle(text, text), marka_sagla(text, text), marka_sil(text, text), musteri_guncelle(jsonb, text),
  musteri_upsert(jsonb), odeme_hareketi_yaz(), oran_ayristir(text), oran_varsayilanlari(uuid),
  personel_kaydet(jsonb), personel_sagla(text, uuid), prim_orani(uuid, text), siparis_durum_degisti(),
  siparis_durum_guncelle(uuid, text, text), siparis_geri_al(uuid, text), siparis_hazirla(), siparis_json(uuid),
  siparis_kalici_sil(uuid), siparis_kaydet(jsonb, text), siparis_kdv(uuid), siparis_no_uret(uuid, date),
  siparis_odeme_ekle(uuid, jsonb, text), siparis_sil(uuid, text), siparis_silindi_yayilsin(),
  siparis_tahsilat(uuid), siparis_yenile(uuid), siparis_yenile_trg(), telefon_sadelestir(text), tum_veri(),
  tekrar_kaydet(jsonb), urun_kategorileri_kaydet(jsonb)
  cascade;

drop type if exists siparis_durumu, odeme_yontemi, odeme_tipi, hareket_yonu, hareket_kaynagi, kategori_bolumu, hesap_tipi cascade;

-- ── Kayıt: işletme + ilk şube + kurucu profil + deneme ────────────────
create or replace function isletme_olustur(
  p_isletme_ad text,
  p_ad_soyad text default '',
  p_telefon text default '',
  p_sube_ad text default '',
  p_sube_kod text default ''
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid     uuid := auth.uid();
  v_eposta  text := coalesce(auth.jwt() ->> 'email', '');
  v_slug    text;
  v_son     integer := 0;
  v_isletme uuid;
  v_gun     integer;
begin
  if v_uid is null then raise exception 'Önce hesap açmanız gerekir.'; end if;
  perform 1 from profiller where id = v_uid and isletme_id is not null;
  if found then raise exception 'Hesabınız zaten bir işletmeye bağlı.'; end if;
  if btrim(coalesce(p_isletme_ad, '')) = '' then raise exception 'İşletme adı gerekli.'; end if;
  if length(btrim(p_isletme_ad)) > 80 then raise exception 'İşletme adı en fazla 80 karakter olabilir.'; end if;

  v_slug := slug_uret(p_isletme_ad);
  while exists (select 1 from isletmeler where slug = v_slug || case when v_son = 0 then '' else '-' || v_son end) loop
    v_son := v_son + 1;
  end loop;
  if v_son > 0 then v_slug := v_slug || '-' || v_son; end if;

  select coalesce((ozellikler->>'deneme_gun')::integer, 14) into v_gun from planlar where kod = 'deneme';

  insert into isletmeler (ad, slug, eposta, telefon, plan_kod, durum, deneme_bitis)
  values (btrim(p_isletme_ad), v_slug, v_eposta, coalesce(btrim(p_telefon), ''),
          'deneme', 'deneme', current_date + coalesce(v_gun, 14))
  returning id into v_isletme;

  insert into magazalar (isletme_id, ad, kod)
  values (v_isletme,
          coalesce(nullif(btrim(p_sube_ad), ''), btrim(p_isletme_ad)),
          upper(coalesce(nullif(regexp_replace(btrim(coalesce(p_sube_kod, '')), '[^A-Za-z0-9]', '', 'g'), ''),
                         sube_kodu_uret(p_isletme_ad))));

  insert into profiller (id, isletme_id, magaza_id, ad, rol, kurucu, eposta)
  values (v_uid, v_isletme, null,
          coalesce(nullif(btrim(p_ad_soyad), ''), split_part(v_eposta, '@', 1)),
          'yonetici', true, lower(v_eposta))
  on conflict (id) do update
    set isletme_id = excluded.isletme_id, ad = excluded.ad, rol = 'yonetici',
        kurucu = true, eposta = excluded.eposta, aktif = true;

  insert into abonelik_hareketleri (isletme_id, tip, plan_kod, donem_bas, donem_bitis, detay)
  values (v_isletme, 'deneme_basladi', 'deneme', current_date, current_date + coalesce(v_gun, 14),
          jsonb_build_object('eposta', v_eposta));

  insert into log (isletme_id, kullanici_id, islem, tablo, kayit_id, detay)
  values (v_isletme, v_uid, 'ISLETME_OLUSTUR', 'isletmeler', v_isletme::text,
          jsonb_build_object('ad', p_isletme_ad, 'slug', v_slug));

  return abonelik_ozeti();
end $$;

-- ── Platform panosu: kullanım sayıları (iş verisi değil) ──────────────
create or replace function platform_ozet()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not platform_mi() then raise exception 'Bu işlem yalnızca platform yöneticisine açıktır.'; end if;
  return jsonb_build_object(
    'toplamIsletme', (select count(*) from isletmeler),
    'durumDagilimi', (select coalesce(jsonb_object_agg(durum, n), '{}'::jsonb)
                        from (select durum, count(*) as n from isletmeler group by durum) x),
    'planDagilimi', (select coalesce(jsonb_object_agg(plan_kod, n), '{}'::jsonb)
                       from (select plan_kod, count(*) as n from isletmeler group by plan_kod) x),
    'denemesiBitenler', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', id, 'ad', ad, 'eposta', eposta, 'telefon', telefon,
        'denemeBitis', to_char(deneme_bitis, 'YYYY-MM-DD'),
        'kalanGun', deneme_bitis - current_date
      ) order by deneme_bitis), '[]'::jsonb)
      from isletmeler
      where durum = 'deneme' and deneme_bitis between current_date - 7 and current_date + 7),
    'isletmeler', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', i.id, 'ad', i.ad, 'slug', i.slug, 'plan', i.plan_kod, 'durum', i.durum,
        'olusturma', to_char(i.olusturma, 'YYYY-MM-DD'),
        'kullanici', (select count(*) from profiller p where p.isletme_id = i.id and p.aktif),
        'magaza', (select count(*) from magazalar m where m.isletme_id = i.id),
        'siparis', (select count(*) from erp_siparisler s where s.isletme_id = i.id),
        'sonIslem', coalesce(to_char(greatest(
            (select max(zaman) from log l where l.isletme_id = i.id),
            (select guncelleme from erp_defter d where d.isletme_id = i.id),
            (select max(guncelleme) from erp_siparisler s where s.isletme_id = i.id)),
          'YYYY-MM-DD HH24:MI'), '')
      ) order by i.olusturma desc), '[]'::jsonb)
      from isletmeler i)
  );
end $$;

-- ── KVKK: işletmenin tüm verisi (yalnızca yönetici) ───────────────────
create or replace function isletme_verisi_aktar()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_isletme uuid := aktif_isletme();
begin
  if not yonetici_mi() then raise exception 'Bu işlem için yetkiniz yok.'; end if;
  return jsonb_build_object(
    'aktarmaZamani', to_char(now(), 'YYYY-MM-DD HH24:MI:SS'),
    'isletme', (select to_jsonb(i) from isletmeler i where i.id = v_isletme),
    'magazalar', (select coalesce(jsonb_agg(to_jsonb(m)), '[]'::jsonb) from magazalar m where m.isletme_id = v_isletme),
    'kullanicilar', (select coalesce(jsonb_agg(jsonb_build_object('eposta', p.eposta, 'ad', p.ad, 'rol', p.rol, 'aktif', p.aktif)), '[]'::jsonb)
                       from profiller p where p.isletme_id = v_isletme),
    'defter', (select veri from erp_defter where isletme_id = v_isletme),
    'siparisler', (select coalesce(jsonb_agg(kayit order by olusturma), '[]'::jsonb) from erp_siparisler where isletme_id = v_isletme)
  );
end $$;

revoke execute on function isletme_olustur(text, text, text, text, text), platform_ozet(), isletme_verisi_aktar()
  from public, anon;
grant execute on function isletme_olustur(text, text, text, text, text), platform_ozet(), isletme_verisi_aktar()
  to authenticated;
