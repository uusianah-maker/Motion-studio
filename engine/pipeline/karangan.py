"""Buang karangan Whisper (halusinasi) dari transkrip per kata. Dipakai transcribe.py; keluhan owner 27 Nov."""


# Kalimat karangan Whisper yang sering muncul di bagian tanpa ucapan (dari data latih subtitle YouTube).
# Hanya dibuang kalau frasanya utuh (dibandingkan tanpa huruf besar & tanda baca).
KARANGAN = [
    "terima kasih telah menonton", "terima kasih sudah menonton", "terima kasih telah menyaksikan",
    "terima kasih sudah menyaksikan", "selamat menonton", "selamat menikmati",
    "sampai jumpa di video selanjutnya", "sampai jumpa di video berikutnya", "jangan lupa like dan subscribe",
    "jangan lupa subscribe", "subtitle oleh", "diterjemahkan oleh", "thanks for watching", "thank you for watching",
]


def _n(t: str) -> str:
    return "".join(c for c in t.lower() if c.isalnum())


def _deret_angka(run: list[dict]) -> list[bool]:
    """Untuk deret angka/titik > 3 kata: tandai mana yang karangan. Audit suara 17 Des: daftar ukuran
    ("28, 30, 32, 34, 36") adalah ucapan asli; yang karangan = angkanya (hampir) sama semua atau Whisper ragu."""
    nilai = []  # [angka, [indeks kata]] ; "89" ".000" = satu angka
    for i, w in enumerate(run):
        t = _n(w["text"])
        if nilai and w["text"].startswith(".") and len(t) == 3:
            nilai[-1][0] += t
            nilai[-1][1].append(i)
        elif t:
            nilai.append([t, [i]])
    if not nilai:
        return [True] * len(run)  # titik-titik saja
    angka = [v for v, _ in nilai]
    terbanyak = max(angka.count(v) for v in set(angka))
    yakin = sorted(w.get("prob", 1) for w in run)[len(run) // 2]
    if yakin < 0.5 or (terbanyak >= 4 and terbanyak >= 0.75 * len(angka)):
        return [True] * len(run)
    buang = [False] * len(run)
    a = 0
    while a < len(angka):  # di dalam deret wajar, >= 4 angka kembar beruntun tetap karangan
        b = a
        while b < len(angka) and angka[b] == angka[a]:
            b += 1
        if b - a >= 4:
            for _, idx in nilai[a:b]:
                for i in idx:
                    buang[i] = True
        a = b
    return buang


def bersihkan(words: list[dict], maks_ulang: int) -> dict:
    """Buang karangan Whisper dari daftar kata (di tempat). Kembalikan ringkasan yang dibuang.

    - frasa KARANGAN utuh;
    - pengulangan beruntun frasa yang sama (1-6 kata) lebih dari `maks_ulang` kali: sisanya dibuang
      ("aku baru aja, aku baru aja, ..." x10 -> maks_ulang kali). Ulang ucap asli jarang > 2-3 kali;
    - "kata" yang hanya angka/titik berderet ("5. 5. 5. 4") lebih dari 3 berturut-turut, kalau angkanya
      (hampir) sama semua atau keyakinannya rendah (lihat _deret_angka)."""
    dibuang = {"karangan": 0, "ulang": 0, "angka": 0}
    # 1. frasa karangan
    for fr in KARANGAN:
        target = fr.split()
        k = len(target)
        i = 0
        while i + k <= len(words):
            if [_n(w["text"]) for w in words[i:i + k]] == [_n(x) for x in target]:
                del words[i:i + k]
                dibuang["karangan"] += k
            else:
                i += 1
    # 2. deretan angka/titik tanpa huruf
    i = 0
    while i < len(words):
        j = i
        while j < len(words) and _n(words[j]["text"]).isdigit() or (j < len(words) and _n(words[j]["text"]) == ""):
            j += 1
        buang = _deret_angka(words[i:j]) if j - i > 3 else []
        if any(buang):
            sisa = [w for w, b in zip(words[i:j], buang) if not b]
            dibuang["angka"] += j - i - len(sisa)
            words[i:j] = sisa
            i += max(len(sisa), 1)
        else:
            i = max(j, i + 1)
    # 3. pengulangan beruntun
    for n in range(6, 0, -1):
        i = 0
        while i + n <= len(words):
            blok = [_n(w["text"]) for w in words[i:i + n]]
            ulang, j = 1, i + n
            while j + n <= len(words) and [_n(w["text"]) for w in words[j:j + n]] == blok:
                ulang, j = ulang + 1, j + n
            if ulang > maks_ulang and any(blok):
                hapus_dari = i + n * maks_ulang
                dibuang["ulang"] += j - hapus_dari
                del words[hapus_dari:j]
            i += 1
    return {k: v for k, v in dibuang.items() if v}
