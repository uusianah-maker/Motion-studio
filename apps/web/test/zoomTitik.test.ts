import { describe, expect, it } from 'vitest';
import { BATAS_ATAS_CAPTION, katakanTitik, persenTitik, titikBawaan, titikDariKlik, titikDiAreaCaption } from '../src/zoomTitik';

describe('titik zoom di Inspector', () => {
  it('persen: dibulatkan, dijepit 0–100, cadangan bila kosong', () => {
    expect(persenTitik(0.424, 0.42)).toBe(42);
    expect(persenTitik(1.3, 0.5)).toBe(100);
    expect(persenTitik(-0.2, 0.5)).toBe(0);
    expect(persenTitik(undefined, 0.42)).toBe(42);
    expect(persenTitik(Number.NaN, 0.5)).toBe(50);
  });
  it('klik di kotak → titik 0..1 (dua desimal), tepi dijepit', () => {
    expect(titikDariKlik(27, 24, 54, 96)).toEqual({ x: 0.5, y: 0.25 });
    expect(titikDariKlik(-5, 200, 54, 96)).toEqual({ x: 0, y: 1 });
    expect(titikDariKlik(10, 10, 0, 0)).toEqual({ x: 0.5, y: 0.5 });
  });
  it('titik bawaan = tengah kiri-kanan dan y bawaan', () => {
    expect(titikBawaan(0.5, 0.42, 0.42)).toBe(true);
    expect(titikBawaan(0.5, 0.5, 0.42)).toBe(false);
    expect(titikBawaan(0.6, 0.42, 0.42)).toBe(false);
  });
  it('penjelasan bahasa sehari-hari', () => {
    expect(katakanTitik(0.5, 0.5)).toBe('tepat di tengah');
    expect(katakanTitik(0.5, 0.42)).toBe('agak atas, tengah');
    expect(katakanTitik(0.2, 0.9)).toBe('bawah, kiri');
    expect(katakanTitik(0.65, 0.2)).toBe('atas, agak kanan');
  });
  it('peringatan area tulisan bawah: di atas 0,63 saja', () => {
    expect(BATAS_ATAS_CAPTION).toBe(0.63);
    expect(titikDiAreaCaption(0.63)).toBe(false);
    expect(titikDiAreaCaption(0.7)).toBe(true);
    expect(titikDiAreaCaption(0.42)).toBe(false);
  });
});
