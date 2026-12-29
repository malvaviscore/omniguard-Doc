// Recursos PNG transparentes para PowerPoint (escudo gigante tenue, circuito de esquina).
import * as B from './brandart.mjs';
import path from 'node:path';
const out = (n) => path.join(B.ASSETS, n);

{ // escudo gigante: contorno rojo al 14 % de opacidad, sobre fondo transparente
  const [cv, ctx] = B.mk(1500, 1700);
  B.shield(ctx, 750, 850, 1500, { color: B.C.red, alpha: 0.14 });
  await B.savePng(cv, out('escudo-gigante.png'));
}
{ // circuito desde la esquina inferior izquierda (se voltea en vertical para quedar abajo)
  const [cv, ctx] = B.mk(1300, 1000);
  B.circuit(ctx, B.CIRCUIT_B, 20, 20, 24, { alpha: 0.5, lw: 1.5 });
  B.circuit(ctx, B.CIRCUIT_A, 20, 280, 22, { alpha: 0.4, lw: 1.5 });
  await B.savePng(cv, out('circuito-esquina.png'));
}
{ // escudo con brillo neón (para separadores y cierre)
  const [cv, ctx] = B.mk(900, 1000);
  B.shield(ctx, 450, 500, 640, { color: B.C.red, glow: 60 });
  await B.savePng(cv, out('escudo-neon.png'));
}
console.log('ok');
