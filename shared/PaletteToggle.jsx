import { useEffect, useState } from 'react';
import { FIXED_PALETTE, getPalette, setPalette, subscribePalette } from './theme.js';

/** Selector de paleta de marca: Rojo / Azul. No se muestra en las builds con paleta fija (OMNIGUARD_PALETTE). */
export default function PaletteToggle({ className = '' }) {
  const [palette, setP] = useState(getPalette);
  useEffect(() => subscribePalette(setP), []);
  if (FIXED_PALETTE) return null;
  const blue = palette === 'blue';
  const title = `Paleta de marca: ${blue ? 'Azul (negro y azul)' : 'Rojo (actual)'}. Clic para cambiar a ${blue ? 'Rojo (actual)' : 'Azul (negro y azul)'}`;
  return (
    <button
      type="button"
      className={`btn flat palette-toggle ${className}`.trim()}
      aria-label={title}
      title={title}
      onClick={() => setPalette(blue ? 'red' : 'blue')}
    >
      <span className={`pal-dot ${blue ? 'blue' : 'red'}`} aria-hidden="true" />
      <span>{blue ? 'Azul' : 'Rojo'}</span>
    </button>
  );
}
