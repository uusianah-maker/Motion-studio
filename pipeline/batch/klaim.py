"""Klaim yang bisa DIPERLIHATKAN gambar (Batch Remix): kosakata frasa + tag klaim per shot.

Masalah lama: TOPIK (common.py) dicocokkan per kata, hard-coded untuk celana Aysilla, menggabung klaim berbeda
('adem' di 'bahan'), dan tag shot hanya dari ucapan kreator. Akibatnya VO "anti kusut" jarang dapat shot demo kucek.

Modul ini:
- KLAIM_IDS: daftar id klaim bersama (app punya salinan daftar yang sama). Regex id: ^[a-z_]{1,40}$.
- klaim_dari(teks, kamus): klaim dari teks berdasarkan FRASA yang sudah dinormalisasi ("gak gampang kusut",
  "ga lecek", "stretch", "ga gerah", ...). Frasa terpanjang menang dan memakan katanya, jadi "ramah di kantong"
  (harga) tidak ikut terbaca "kantong" (saku).
- kamus_brand(brand): kosakata bawaan + kunci opsional Brand Kit `klaim: {id: [frasa, ...]}` (divalidasi).
  Daftar frasa brand MENGGANTI frasa bawaan id itu (daftar kosong = klaim itu dimatikan untuk brand ini);
  id baru yang lolos regex boleh ditambah brand.
- terapkan_klaim(lib, job, brand=None): isi s['klaim'] (list) dan s['klaim_sumber'] tiap shot:
    1. job.koreksi_shot[id] (tag owner dari app) MENGGANTI semuanya, termasuk daftar kosong = "bukan demo apa pun";
    2. selain itu tag dari ucapan kreator, hanya untuk framing closeup_produk / full_body (sinyal lemah);
    3. selain itu [] dan sumber None.
  Kosakata yang dipakai disimpan di lib['_klaim_kamus'] supaya matcher memakai kosakata yang sama untuk kalimat VO.
  Matcher hanya memakai jalur klaim bila lib['_klaim_kamus'] ada (tanpa panggilan ini = perilaku lama).

TOPIK lama di common.py tidak diubah (vo.py masih memakainya untuk skor kalimat).
"""

import re

KLAIM_IDS = ["anti_kusut", "adem", "melar", "jatuh_flowy", "tebal_tidak_nerawang", "high_waist", "saku", "warna",
             "ukuran", "styling", "cta", "harga"]
RE_ID = re.compile(r"^[a-z_]{1,40}$")
# Klaim yang bukan demo gambar (tidak memunculkan peringatan "belum punya shot demo").
BUKAN_DEMO = frozenset({"cta", "harga"})
FRAMING_UCAPAN = frozenset({"closeup_produk", "full_body"})
SUMBER_SAH = ("owner", "ai")

MAKS_ID = 50
MAKS_FRASA_PER_ID = 100
MAKS_PANJANG_FRASA = 60
MAKS_KOREKSI = 5000
MAKS_KLAIM_PER_SHOT = 12

# Variasi ejaan negasi dan kata sambung lisan disamakan dulu: "nggak", "ga", "enggak", "tidak", "gk" -> "gak".
_NEGASI = {"ga", "gak", "nggak", "ngga", "nggk", "enggak", "engga", "gk", "tdk", "tidak", "tak", "ndak", "kagak", "g"}
_SINONIM = {"bgt": "banget", "gampang": "mudah", "remas": "remes", "kucel": "lecek", "stretchy": "stretch",
            "strech": "stretch", "jatoh": "jatuh", "tebel": "tebal", "kantung": "kantong"}

KLAIM_FRASA = {
    "anti_kusut": ["anti kusut", "anti lecek", "gak kusut", "gak mudah kusut", "gak lecek", "gak mudah lecek",
                   "kusut", "lecek", "kucek", "kucek kucek", "dikucek", "remes", "remes remes", "diremes", "banting",
                   "dibanting", "lipatan", "bekas lipatan", "wrinkle", "wrinkle free", "gak perlu disetrika",
                   "gak usah disetrika", "tanpa setrika"],
    "adem": ["adem", "gak gerah", "gak bikin gerah", "gak panas", "sejuk", "dingin", "nyerap keringat",
             "menyerap keringat", "serap keringat", "breathable", "gak pengap"],
    "melar": ["melar", "stretch", "elastis", "lentur", "fleksibel", "bisa ditarik", "ditarik tarik"],
    "jatuh_flowy": ["flowy", "jatuh", "bahannya jatuh", "ringan", "lembut", "melambai"],
    "tebal_tidak_nerawang": ["tebal", "gak nerawang", "gak menerawang", "nerawang", "menerawang",
                             "gak transparan", "gak tembus pandang", "gak tipis"],
    "high_waist": ["high waist", "highwaist", "pinggang", "pinggul", "perut", "nutup perut", "menutup perut",
                   "karet pinggang", "karet"],
    "saku": ["saku", "kantong", "pocket"],
    "warna": ["warna", "espresso", "latte", "ivory", "grey", "abu", "black", "hitam", "netral", "cream", "krem",
              "navy", "coklat", "mocca", "putih"],
    "ukuran": ["size", "ukuran", "cm", "panjang", "bb", "tb", "all size", "allsize", "jumbo", "160", "150", "170"],
    "styling": ["outfit", "mix and match", "mix match", "mix", "match", "look", "looks", "styling", "kerja",
                "kantor", "ngantor", "kuliah", "casual", "formal", "atasan", "hangout", "ngampus", "traveling",
                "dipadu", "dipaduin"],
    "cta": ["keranjang", "keranjang kuning", "checkout", "check out", "cek", "beli", "borong", "order", "klik"],
    "harga": ["harga", "ribu", "murah", "rp", "promo", "diskon", "ramah di kantong", "ramah kantong",
              "gratis ongkir"],
}

# Tag lama shots.json (TOPIK per kata) -> klaim, untuk library lama tanpa teks ucapan. 'bahan' ambigu: tidak dipetakan.
TAG_LAMA = {"anti_kusut": "anti_kusut", "high_waist": "high_waist", "ukuran": "ukuran", "warna": "warna",
            "harga": "harga", "styling": "styling", "cta": "cta"}


def _token(t: str) -> str:
    t = _SINONIM.get(t, t)
    if t in _NEGASI:
        return "gak"
    # Akhiran -nya: "kusutnya", "bahannya", "pinggangnya" -> kata dasar.
    if len(t) > 5 and t.endswith("nya"):
        t = _SINONIM.get(t[:-3], t[:-3])
    return t


def normalisasi(teks: str) -> list[str]:
    """Teks -> token kecil tanpa tanda baca, ejaan lisan disamakan. 'Gak gampang KUSUT-nya!' -> [gak, mudah, kusut]."""
    toks = re.sub(r"[^\w]+", " ", (teks or "").lower()).replace("_", " ").split()
    return [_token(t) for t in toks if t != "nya"]


def _frasa_token(frasa: str) -> tuple[str, ...]:
    return tuple(normalisasi(frasa))


def kamus_brand(brand: dict | None = None) -> tuple[dict, list[str]]:
    """(kamus {id: [tuple token frasa]}, daftar masalah). Brand Kit: kunci `klaim` (atau teks.klaim)."""
    sumber = {k: list(v) for k, v in KLAIM_FRASA.items()}
    salah: list[str] = []
    ext = None
    if isinstance(brand, dict):
        ext = brand.get("klaim")
        if ext is None and isinstance(brand.get("teks"), dict):
            ext = brand["teks"].get("klaim")
    if ext is not None and not isinstance(ext, dict):
        salah.append("Brand Kit klaim harus objek {id: [frasa]}")
        ext = None
    for i, (kid, frasa) in enumerate((ext or {}).items()):
        if i >= MAKS_ID:
            salah.append(f"Brand Kit klaim: lebih dari {MAKS_ID} id, sisanya diabaikan")
            break
        if not isinstance(kid, str) or not RE_ID.match(kid):
            salah.append(f"Brand Kit klaim: id tidak sah {str(kid)[:40]!r}")
            continue
        if not isinstance(frasa, list):
            salah.append(f"Brand Kit klaim.{kid}: harus daftar frasa")
            continue
        bersih = []
        for f in frasa[:MAKS_FRASA_PER_ID]:
            if isinstance(f, str) and 0 < len(f.strip()) <= MAKS_PANJANG_FRASA and normalisasi(f):
                bersih.append(f)
            else:
                salah.append(f"Brand Kit klaim.{kid}: frasa tidak sah {str(f)[:40]!r}")
        if len(frasa) > MAKS_FRASA_PER_ID:
            salah.append(f"Brand Kit klaim.{kid}: lebih dari {MAKS_FRASA_PER_ID} frasa, sisanya diabaikan")
        sumber[kid] = bersih  # mengganti frasa bawaan id ini (daftar kosong = klaim dimatikan)
    kamus = {k: sorted({_frasa_token(f) for f in v if _frasa_token(f)}, key=lambda t: (-len(t), t))
             for k, v in sumber.items()}
    return kamus, salah


_KAMUS_BAWAAN = None


def _bawaan() -> dict:
    global _KAMUS_BAWAAN
    if _KAMUS_BAWAAN is None:
        _KAMUS_BAWAAN = kamus_brand(None)[0]
    return _KAMUS_BAWAAN


def klaim_dari(teks: str, kamus: dict | None = None) -> list[str]:
    """Klaim yang disebut teks (urut). Frasa terpanjang dicocokkan dulu dan memakan tokennya."""
    toks = normalisasi(teks)
    if not toks:
        return []
    kamus = kamus if kamus is not None else _bawaan()
    semua = sorted(((f, kid) for kid, fs in kamus.items() for f in fs), key=lambda x: (-len(x[0]), x[1], x[0]))
    terpakai = [False] * len(toks)
    hasil = set()
    for f, kid in semua:
        n = len(f)
        for i in range(len(toks) - n + 1):
            if tuple(toks[i:i + n]) == f and not any(terpakai[i:i + n]):
                hasil.add(kid)
                for j in range(i, i + n):
                    terpakai[j] = True
    return sorted(hasil)


def _klaim_bersih(lst) -> list[str]:
    if not isinstance(lst, list):
        return []
    return sorted({x for x in lst if isinstance(x, str) and RE_ID.match(x)})[:MAKS_KLAIM_PER_SHOT]


def koreksi_dari_job(job: dict | None) -> dict:
    """job.koreksi_shot yang lolos validasi: {id shot: {"klaim": [...], "sumber": "owner"|"ai"}}."""
    kor = (job or {}).get("koreksi_shot") or {}
    if not isinstance(kor, dict):
        return {}
    out = {}
    for sid, isi in list(kor.items())[:MAKS_KOREKSI]:
        if not isinstance(sid, str) or not (0 < len(sid) <= 200) or not isinstance(isi, dict):
            continue
        if not isinstance(isi.get("klaim"), list):
            continue
        sumber = isi.get("sumber") if isi.get("sumber") in SUMBER_SAH else "owner"
        out[sid] = {"klaim": _klaim_bersih(isi["klaim"]), "sumber": sumber}
    return out


def klaim_ucapan(s: dict, kamus: dict) -> list[str]:
    """Sinyal lemah dari ucapan kreator di rentang shot: hanya closeup_produk/full_body (kreator demo sambil bicara)."""
    if s.get("framing") not in FRAMING_UCAPAN:
        return []
    if s.get("ucapan"):
        return klaim_dari(s["ucapan"], kamus)
    return sorted({TAG_LAMA[t] for t in s.get("tag", []) or [] if t in TAG_LAMA and TAG_LAMA[t] in kamus})


def terapkan_klaim(lib: dict, job: dict | None, brand: dict | None = None) -> dict:
    """Isi s['klaim'] dan s['klaim_sumber'] tiap shot di lib (owner > ucapan), lalu kembalikan lib."""
    kamus, salah = kamus_brand(brand)
    kor = koreksi_dari_job(job)
    for s in lib.get("shots", []):
        k = kor.get(s.get("id"))
        lama = (s.get("koreksi") or {}) if isinstance(s.get("koreksi"), dict) else {}
        if k is not None:
            s["klaim"], s["klaim_sumber"] = list(k["klaim"]), k["sumber"]
        elif isinstance(lama.get("klaim"), list):  # koreksi tertulis di shots.json (tim, lewat file)
            s["klaim"], s["klaim_sumber"] = _klaim_bersih(lama["klaim"]), "owner"
        else:
            u = klaim_ucapan(s, kamus)
            s["klaim"], s["klaim_sumber"] = u, ("ucapan" if u else None)
    lib["_klaim_kamus"] = kamus
    lib["_klaim_salah"] = salah
    global _KAMUS_TERAKHIR
    _KAMUS_TERAKHIR = kamus
    return lib


_KAMUS_TERAKHIR = None


def kamus_terakhir() -> dict:
    """Kosakata dari panggilan terapkan_klaim terakhir di proses ini (bawaan bila belum pernah dipanggil). Dipakai
    matcher bila lib disusun ulang sesudah terapkan_klaim sehingga kunci _klaim_kamus hilang (jalur vo_batch)."""
    return _KAMUS_TERAKHIR if _KAMUS_TERAKHIR is not None else _bawaan()
