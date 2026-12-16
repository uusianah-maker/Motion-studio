"""Angka, "Rp", "%", ukuran, dan singkatan -> kata bahasa Indonesia sebelum dibacakan (§36).
Temuan audit suara 17 Des: Chatterbox salah membaca "99rb", "Rp 150.000", "50%"; ukuran "S, M, L, XL" salah diucapkan.

Hanya mengubah yang DIUCAPKAN. Pemanggil (tts.susun_ucapan) tetap menyimpan tulisan asli untuk subtitle: `ucap(tok, i)`
memberi (jumlah token yang dipakai, ucapan) atau None bila token itu tidak perlu diubah. Tanpa dependensi.
"""

from __future__ import annotations

import re

SATUAN = ["nol", "satu", "dua", "tiga", "empat", "lima", "enam", "tujuh", "delapan", "sembilan"]
SKALA = [(10 ** 12, "triliun"), (10 ** 9, "miliar"), (10 ** 6, "juta"), (1000, "ribu")]
AKHIRAN = {"rb": "ribu", "ribu": "ribu", "rbu": "ribu", "k": "ribu", "jt": "juta", "juta": "juta", "miliar": "miliar", "milyar": "miliar"}
UNIT = {"kg": "kilo", "gr": "gram", "gram": "gram", "g": "gram", "cm": "senti", "mm": "mili", "ml": "mili", "km": "kilometer",
        "pcs": "pis", "pc": "pis", "dtk": "detik", "mnt": "menit", "x": "kali"}
UKURAN = {"XXS": "dobel eks es", "XS": "eks es", "S": "es", "M": "em", "L": "el", "XL": "eks el", "XXL": "dobel eks el",
          "XXXL": "tripel eks el", "XXXXL": "empat eks el"}
SINGKATAN = {"dll": "dan lain lain", "dsb": "dan sebagainya", "dst": "dan seterusnya", "yg": "yang", "dgn": "dengan",
             "utk": "untuk", "tsb": "tersebut", "sblm": "sebelum", "tdk": "tidak", "bpk": "bapak", "tgl": "tanggal"}
# satuan yang ditulis terpisah dari angkanya ("120 cm"); hanya dibaca bila token sebelumnya angka
UNIT_PISAH = {k: UNIT[k] for k in ("cm", "mm", "ml", "km", "kg", "gr", "gram", "pcs", "pc", "dtk", "mnt", "x")}
UNIT_PISAH.update({k: AKHIRAN[k] for k in ("rb", "rbu", "jt")})
BULAN = ["januari", "februari", "maret", "april", "mei", "juni", "juli", "agustus", "september", "oktober", "november", "desember"]
_ANGKA = r"\d+(?:[.,]\d+)*"


def bilang(n: int) -> str:
    """Bilangan bulat >= 0 -> kata (150000 -> "seratus lima puluh ribu")."""
    if n < 10:
        return SATUAN[n]
    if n < 20:
        return "sepuluh" if n == 10 else "sebelas" if n == 11 else f"{SATUAN[n - 10]} belas"
    if n < 100:
        return f"{SATUAN[n // 10]} puluh" + (f" {SATUAN[n % 10]}" if n % 10 else "")
    if n < 1000:
        depan = "seratus" if n < 200 else f"{SATUAN[n // 100]} ratus"
        return depan + (f" {bilang(n % 100)}" if n % 100 else "")
    for besar, nama in SKALA:
        if n >= besar:
            q, r = divmod(n, besar)
            depan = "seribu" if besar == 1000 and q == 1 else f"{bilang(q)} {nama}"
            return depan + (f" {bilang(r)}" if r else "")
    return ""  # tidak tercapai


def per_digit(s: str) -> str:
    return " ".join(SATUAN[int(c)] for c in s if c in "0123456789")


def angka(s: str) -> str:
    """Teks angka gaya Indonesia: "150.000" ribuan, "1,5" koma, "0812..." dibaca per angka."""
    if re.fullmatch(r"\d{1,3}(\.\d{3})+(,\d+)?", s):
        utuh, _, des = s.partition(",")
        utuh = utuh.replace(".", "")
        ribuan = True
    elif re.fullmatch(r"\d{1,3}(,\d{3}){2,}", s):
        utuh, des, ribuan = s.replace(",", ""), "", True
    else:
        if len(re.findall(r"[.,]", s)) > 1:
            return " titik ".join(angka(x) for x in re.split(r"[.,]", s) if x)  # "1.2.3"
        utuh, _, des = s.replace(".", ",").partition(",")
        ribuan = False
    if (len(utuh) > 1 and utuh[0] == "0") or len(utuh) > 15 or (len(utuh) >= 10 and not ribuan):
        kata = per_digit(utuh)  # nomor telepon, kode
    else:
        kata = bilang(int(utuh))
    if des:
        kata += " koma " + (per_digit(des) if des[0] == "0" or len(des) > 2 else bilang(int(des)))
    return kata


def _inti(tok: str) -> tuple[str, str, str]:
    """(tanda baca depan, inti, tanda baca ekor). "%", "+" dan "&" bagian dari inti."""
    m = re.match(r"^([^\w%+&]*)(.*?)([^\w%+&]*)$", tok, re.S)
    return m.group(1), m.group(2), m.group(3)


def _ukuran(inti: str) -> str | None:
    if inti in UKURAN:
        return UKURAN[inti]
    m = re.fullmatch(r"([2-9])[Xx][Ll]", inti)
    if m:
        return f"{SATUAN[int(m.group(1))]} eks el"
    bagian = re.split(r"([-/])", inti)  # "S-XL", "S/M/L": semua bagiannya ukuran huruf besar
    if len(bagian) >= 3 and all(b in UKURAN or re.fullmatch(r"[2-9]XL", b) for b in bagian[::2]):
        sambung = " sampai " if bagian[1] == "-" else ", "
        return sambung.join(_ukuran(b) or b for b in bagian[::2])
    return None


def _ekor(e: str | None) -> str:
    if not e:
        return ""
    if e == "%":
        return " persen"
    if e == "+":
        return " plus"
    return " " + AKHIRAN.get(e, UNIT.get(e, UKURAN.get(e.upper(), e)))


def _garis_miring(inti: str, sebelum: str) -> str | None:
    """"17/12/2026" tanggal, "1/2" pecahan, "17/12" tanggal, "28/30" dua angka."""
    m = re.fullmatch(r"(\d{1,2})/(\d{1,2})(?:/(\d{2}|\d{4}))?", inti)
    if not m:
        return None
    a, b, tahun = int(m.group(1)), int(m.group(2)), m.group(3)
    tanggal = 1 <= a <= 31 and 1 <= b <= 12
    if tanggal and (tahun or a > 12 or sebelum in ("tanggal", "tgl")):
        return f"{bilang(a)} {BULAN[b - 1]}" + (f" {bilang(int(tahun) + (2000 if len(tahun) == 2 else 0))}" if tahun else "")
    if tahun:
        return None
    if 0 < a < b <= 10:
        return "setengah" if (a, b) == (1, 2) else f"{bilang(a)} per {bilang(b)}"
    return f"{bilang(a)}, {bilang(b)}"


def _satu(inti: str, sebelum: str, berikut: str = "") -> str | None:
    """Ucapan untuk satu inti token; None = biarkan."""
    if re.fullmatch(rf"{_ANGKA}(?:[-–—]{_ANGKA})?", sebelum):
        if inti == "m":
            return "meter"
        if inti.lower() in UNIT_PISAH:
            return UNIT_PISAH[inti.lower()]
    # "3M" = miliar, "3m" = meter (huruf besar/kecil membedakan)
    m = re.fullmatch(rf"({_ANGKA})([Mm])", inti)
    if m:
        return angka(m.group(1)) + (" miliar" if m.group(2) == "M" else " meter")
    u = _ukuran(inti)
    if u:
        return u
    rendah = inti.lower()
    if rendah in SINGKATAN:
        return SINGKATAN[rendah]
    if inti == "&":
        return "dan"
    if inti == "%":
        return "persen"
    if not re.search(r"\d|%", inti):
        return None
    if rendah == "24/7":
        return "dua puluh empat jam tujuh hari"
    # nomor telepon "0812-3456-7890"
    if re.fullmatch(r"\+?\d{2,5}(-\d{2,5}){1,4}", inti) and (inti[0] in "0+" or len(re.sub(r"\D", "", inti)) >= 10):
        return ", ".join(per_digit(b) for b in inti.lstrip("+").split("-"))
    m = re.fullmatch(r"ke-?(\d+)", rendah)
    if m:
        n = int(m.group(1))
        return "pertama" if n == 1 else "ke" + bilang(n) if n < 10 else f"ke {bilang(n)}"
    jam = re.fullmatch(r"(\d{1,2}):(\d{2})", inti) or (sebelum in ("jam", "pukul") and re.fullmatch(r"(\d{1,2})\.(\d{2})", inti))
    if jam:
        menit = int(jam.group(2))
        return bilang(int(jam.group(1))) + (f" lewat {bilang(menit)}" if menit else "")
    miring = _garis_miring(inti, sebelum)
    if miring:
        return miring
    # "12.12" (promo tanggal kembar) bukan desimal, kecuali diikuti juta/ribu/satuan
    m = re.fullmatch(r"([1-9]|1[0-2])\.\1", inti)
    if m and berikut not in AKHIRAN and berikut not in UNIT:
        return f"{bilang(int(m.group(1)))} {bilang(int(m.group(1)))}"
    m = re.fullmatch(rf"({_ANGKA})[-–—]({_ANGKA})(%|[a-z]+)?", rendah)
    if m:
        return f"{angka(m.group(1))} sampai {angka(m.group(2))}{_ekor(m.group(3))}"
    m = re.fullmatch(rf"({_ANGKA})(%|\+|[a-z]+)?", rendah)
    if m:
        return angka(m.group(1)) + _ekor(m.group(2))
    # campuran lain ("A5", "2in1", "30x40", "50%an"): pisahkan angka dan huruf
    pecah = re.findall(rf"{_ANGKA}|%|\+|[^\W\d_]+", inti)
    out = []
    for i, p in enumerate(pecah):
        if p[0].isdigit():
            out.append(angka(p))
        elif p == "%":
            out.append("persen")
        elif p == "+":
            out.append("plus")
        elif p.lower() == "x" and 0 < i < len(pecah) - 1 and pecah[i + 1][0].isdigit():
            out.append("kali")
        else:
            out.append(UKURAN.get(p, p))
    return " ".join(out)


def ucap(tok: list[str], i: int) -> tuple[int, str] | None:
    """Ucapan untuk token ke-i (dan bila perlu token sesudahnya: "Rp 150.000", "Rp 1,5 juta").
    Tanda baca di depan & ujung tetap ikut supaya intonasi terjaga."""
    depan, inti, ekor = _inti(tok[i])
    rendah = inti.lower()
    sebelum = _inti(tok[i - 1])[1].lower() if i else ""
    berikut = _inti(tok[i + 1]) if i + 1 < len(tok) else ("", "", "")
    # Rp: angkanya boleh menempel ("Rp150rb") atau token berikutnya ("Rp. 99.000", "Rp 1,5 juta")
    m = re.fullmatch(rf"rp\.?({_ANGKA})?([a-z]+)?", rendah)
    if m and (m.group(1) or not m.group(2)):
        nilai, akhiran, n = m.group(1), m.group(2), 1
        if not nilai:
            b = re.fullmatch(rf"({_ANGKA})([a-z]+)?", berikut[1].lower())
            if not b:
                return 1, f"{depan}rupiah{ekor.lstrip('.')}"
            nilai, akhiran, n, ekor = b.group(1), b.group(2), 2, berikut[2]
        skala = AKHIRAN.get(akhiran or "") or ("miliar" if akhiran == "m" else None)
        if not skala and i + n < len(tok) and not re.search(r"[.,!?;:]", ekor):
            _, inti2, ekor2 = _inti(tok[i + n])
            skala = None if inti2.lower() == "k" else AKHIRAN.get(inti2.lower())
            if skala:
                n, ekor = n + 1, ekor2
        sisa = "" if skala or not akhiran else _ekor(akhiran)
        return n, f"{depan}{angka(nilai)}{' ' + skala if skala else ''} rupiah{sisa}{ekor}"
    if rendah == "no" and ekor.startswith(".") and berikut[1][:1].isdigit():
        return 1, f"{depan}nomor"
    hasil = _satu(inti, sebelum, berikut[1].lower())
    if hasil is None:
        return None
    return 1, f"{depan}{hasil}{ekor}"


def bacakan(teks: str) -> str:
    """Seluruh kalimat."""
    tok, out, i = teks.split(), [], 0
    while i < len(tok):
        h = ucap(tok, i)
        n, s = h if h else (1, tok[i])
        out.append(s)
        i += n
    return " ".join(out)
