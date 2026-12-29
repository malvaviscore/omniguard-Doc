import { useEffect, useState } from 'react';
import { audioState, onAudioState, unlockAudio } from '../alarmSounds.js';

/**
 * Los navegadores bloquean el audio hasta un gesto del usuario. Desbloquea el AudioContext con el primer clic o tecla
 * y, si sigue bloqueado, muestra un aviso en la barra superior. En el escritorio (Electron) suele estar siempre activo.
 */
export default function SoundGate() {
  const [state, setState] = useState(audioState());

  useEffect(() => {
    const off = onAudioState(setState);
    const unlock = () => setState(unlockAudio());
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);
    unlock(); // crea el contexto: si el navegador lo permite ya queda activo
    return () => {
      off();
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
    };
  }, []);

  if (state === 'running' || state === 'unsupported') return null;
  return (
    <button type="button" className="btn flat sound-blocked" onClick={() => setState(unlockAudio())} title="El navegador bloquea el sonido de las alarmas hasta que haga clic en la página">
      Sonido bloqueado: haga clic para activarlo
    </button>
  );
}
