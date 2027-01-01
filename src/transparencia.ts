// O servidor de modelo descarta o canal alfa, e o pixel transparente de um PNG costuma ser preto
// por baixo: o pinguim de um recorte chegava como "corpo preto sobre fundo preto", e o agente
// gastou três scripts tentando separar os dois. O cinza médio contrasta com preto e com branco.
export const FUNDO_DA_TRANSPARENCIA = 128;
// Canto arredondado de print também tem alfa; abaixo disto não vale avisar o modelo.
const FRACAO_PARA_AVISAR = 0.01;

/** Compõe sobre o cinza, no próprio buffer. `bgra` é o bitmap do nativeImage: cor já multiplicada pelo alfa. */
export function achataTransparencia(bgra: Uint8Array): { mudou: boolean; avisar: boolean } {
  let mudou = false, vazados = 0;
  for (let i = 0; i < bgra.length; i += 4) {
    const a = bgra[i + 3];
    if (a === 255) continue;
    mudou = true;
    if (a < 128) vazados++;
    const fundo = Math.round(FUNDO_DA_TRANSPARENCIA * (255 - a) / 255);
    for (let c = 0; c < 3; c++) bgra[i + c] = Math.min(255, bgra[i + c] + fundo);
    bgra[i + 3] = 255;
  }
  return { mudou, avisar: vazados / (bgra.length / 4) >= FRACAO_PARA_AVISAR };
}
