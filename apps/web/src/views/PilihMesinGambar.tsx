export type PilihMesin = 'otomatis' | 'gpt_image' | 'nano_9router';

/** Owner 28 Des: who makes the AI pictures, chosen by the team. */
export function PilihMesinGambar({ value, onChange, disabled }: { value: PilihMesin; onChange: (m: PilihMesin) => void; disabled?: boolean }) {
  return (
    <label className="row small" style={{ gap: 6 }}>
      AI pembuat gambar
      <select aria-label="AI pembuat gambar" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as PilihMesin)}>
        <option value="otomatis">Otomatis (GPT Image, kalau gagal pindah ke Gemini)</option>
        <option value="gpt_image">GPT Image (Codex)</option>
        <option value="nano_9router">Gemini (Nano Banana 3)</option>
      </select>
    </label>
  );
}
