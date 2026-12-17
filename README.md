# İKİ TAKIM. TEK OYUNCU.

İki kulüpte de forma giymiş ortak futbolcuyu bulmaya dayalı, Türkçe ve mobil uyumlu bir futbol bilgi yarışması. GitHub Pages üzerinde statik olarak çalışır; ücretli sunucu, kullanıcı hesabı veya çevrim içi rakip gerektirmez.

## Oyun

- Her oyunda 10 tur oynanır; her tur için 25 saniye vardır.
- İki takım arasında ortak forma giymiş bir futbolcu bulunur.
- Doğru cevap 10 puan kazandırır. İpucu kullanıldığında 2 puan kesilir ve doğru cevap 8 puan kazandırır.
- Pas geçilebilir; oyun sonunda toplam skor gösterilir.
- Oyuncu araması tam ad, ad veya soyadı üzerinden yapılır. Türkçe karakter ve aksan farklılıkları normalize edilir.
- Aynı veya benzer isimli farklı futbolcuların kulüp geçmişleri tek kayıtta birleştirilmez.

## Oyuncu veritabanı

Ana veri dosyası `players-db.json` dosyasıdır. Son doğrulanan sürümde 27.481 oyuncu ve 796 kulüp bulunuyordu. Veriler, kaydedilmiş üst düzey maç katılımlarına dayanan Transfermarkt veri setinden ve kaynak bağlantıları eklenmiş tarihsel oyuncu takviyelerinden oluşturulur.

- Her oyuncu kaydı bir kulüp geçmişi içerir.
- Tarihsel takviyeler `legacy-player-overrides.json` dosyasında kaynak URL'leriyle tutulur.
- `scripts/validate_player_db.py`, oyuncu/kulüp bütünlüğünü ve oyundaki bütün tanımlı cevapları denetler.
- Veritabanı oluşturma betiği `scripts/build_player_db.py` içindedir. Tam veri setini yeniden indirdiği için otomatik yayın akışında çalıştırılmaz; bilinçli bir veri yenilemesinde elle çalıştırılır.

Kronolojik kariyer modu, aynı normalize edilmiş ada sahip birden fazla futbolcunun geçmişlerini birbirine karıştırmamak için bu kayıtları hariç tutar. Son mevcut kariyer indeksinde 12.812 benzersiz oyuncu bulunur.

## Yerel çalıştırma

Tarayıcı oyuncu veritabanını `fetch()` ile yüklediği için projeyi `file://` üzerinden açmak yerine bir yerel HTTP sunucusu kullan:

```bash
python -m http.server 8000
```

Ardından `http://localhost:8000` adresini aç.

## Yayınlama

1. Değişiklikleri GitHub deposunun `main` dalına gönder.
2. GitHub Pages kaynağının `main` dalı ve kök klasör olarak ayarlı olduğunu doğrula.
3. Yayınlanan ana sayfa `index.html` dosyasıdır.

## Otomatik doğrulama

İsim normalizasyonu doğrulaması, tarayıcıdaki arama mantığıyla aynı ASCII anahtar üretimini kullanır; aksanlı ve özel harfli adlarda kariyer anahtarlarının farklılaşmasını önler.

`.github/workflows/validate-player-db.yml`, oyun arayüzü veya oyuncu verisi değiştiğinde `scripts/validate_player_db.py` testini çalıştırır. Test; oyuncu kimliklerini, kulüp referanslarını, tarihsel takviyeleri, takım eşleştirmelerini ve her turdaki cevap adaylarını kontrol eder.

Veri kaynaklarının kapsamı ve güncelliği kaynak sağlayıcının veri kesim tarihine bağlıdır. Otomatik test, kayıtların kaynak veride bulunduğunu ve uygulama eşleştirmesinin tutarlı olduğunu kontrol eder; her futbolcunun kariyer geçmişinin bağımsız editoryal doğrulamasının yerini tutmaz.

## Online çok oyunculu oyun

Online sekmesi, iki kişinin farklı cihazlardan aynı odaya bağlanıp 10 turluk ortak futbolcu yarışması oynamasını sağlar. Oda kodu, canlı oyuncu listesi, gerçek zamanlı skor, ilk doğru cevabın puanı alması, takım ipucu açma, turu pas geçme ve aynı kodla yeniden bağlanma desteklenir.

### Supabase kurulumu (bir kez yapılır)

1. [Supabase](https://supabase.com/) üzerinde yeni bir proje oluştur.
2. Project Settings → API bölümünden Project URL ve public anon/publishable key değerlerini al.
3. Supabase Dashboard → SQL Editor bölümünde `supabase/schema.sql` dosyasının tamamını çalıştır.
4. Authentication → Sign In / Providers bölümünde **Anonymous Sign-Ins** özelliğini etkinleştir.
5. Realtime için `online_rooms`, `online_room_players` ve `online_room_events` tablolarının `supabase_realtime` publication içinde olduğundan emin ol. SQL dosyası bu tabloları publication'a ekler.
6. Depodaki `supabase-config.js` dosyasında `url` ve `anonKey` alanlarını kendi proje değerlerinle doldur.
7. GitHub Pages yeniden yayınlandıktan sonra sitedeki **ARKADAŞINLA OYNA** sekmesinden oda oluştur.

**Güvenlik:** Yalnızca public anon/publishable key kullan. `service_role` veya secret key'i tarayıcıya ya da GitHub deposuna kesinlikle koyma. Oyun cevap anahtarları istemciden okunamayan `online_room_rounds` tablosunda tutulur; oda işlemleri yetkilendirilmiş SQL RPC fonksiyonlarıyla yapılır.

Online özellikler Supabase proje bilgileri girilene ve SQL şeması çalıştırılana kadar pasif kalır. Tek oyunculu modlar Supabase olmadan da çalışmaya devam eder.
