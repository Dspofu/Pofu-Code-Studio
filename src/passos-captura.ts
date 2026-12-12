// Os `steps` do capture_page: o agente joga/usa a página ao longo do tempo (segura tecla, clica,
// espera) e recebe vários quadros. Com um print só, um jogo de corrida com o carro voltando à
// largada a cada quadro passou por "verificado" — o defeito só existe entre um quadro e outro.
// Puro: valida e converte; quem executa é o main.

export type Passo = {
  click?: string | [number, number];
  keys?: string[];
  hold_ms: number;
  type?: string;
  wait_ms: number;
  eval?: string;
  frames: number;
  label?: string;
};

export const PASSOS_MAX = 30;
export const QUADROS_MAX = 8;
export const SEGURAR_MAX_MS = 15000;
export const PASSOS_TOTAL_MS = 60000;

const NOMES: Record<string, string> = {
  arrowup: 'Up', up: 'Up', arrowdown: 'Down', down: 'Down', arrowleft: 'Left', left: 'Left',
  arrowright: 'Right', right: 'Right', ' ': 'Space', space: 'Space', spacebar: 'Space',
  enter: 'Enter', return: 'Enter', escape: 'Escape', esc: 'Escape', tab: 'Tab',
  backspace: 'Backspace', delete: 'Delete', shift: 'Shift', shiftleft: 'Shift', shiftright: 'Shift',
  control: 'Control', ctrl: 'Control', controlleft: 'Control', controlright: 'Control',
  alt: 'Alt', altleft: 'Alt', altright: 'Alt', home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown'
};

// Nome de tecla do DOM (`key` ou `code`) → keyCode do sendInputEvent do Electron. Letra vai em
// minúscula: maiúscula chegaria à página como "W", e o jogo que testa `e.key === 'w'` não anda.
export function teclaElectron(nome: string): string | null {
  const t = String(nome ?? '');
  if (t === ' ') return 'Space';
  const k = t.trim();
  if (!k) return null;
  const n = NOMES[k.toLowerCase()];
  if (n) return n;
  const code = k.match(/^(?:Key([A-Z])|Digit(\d))$/);
  if (code) return (code[1] || code[2]).toLowerCase();
  if (/^F([1-9]|1[0-2])$/i.test(k)) return k.toUpperCase();
  if (k.length === 1) return k.toLowerCase();
  return null;
}

const ms = (v: unknown, teto: number) => Math.max(0, Math.min(teto, Math.round(Number(v) || 0)));

// Aceita `key` ou `keys` (combinação segurada junto) e `shot: true` como 1 quadro. O que não
// faz sentido vira erro com o índice — rodar meio roteiro e calar o resto mediria outra coisa.
export function normalizaPassos(entrada: unknown): { passos: Passo[]; erro?: string } {
  if (entrada == null) return { passos: [] };
  if (!Array.isArray(entrada)) return { passos: [], erro: 'steps must be an array of step objects.' };
  if (entrada.length > PASSOS_MAX) return { passos: [], erro: `steps has ${entrada.length} items; the limit is ${PASSOS_MAX}.` };
  const passos: Passo[] = [];
  for (const [i, bruto] of entrada.entries()) {
    const p = (bruto && typeof bruto === 'object' ? bruto : {}) as any;
    const passo: Passo = { hold_ms: ms(p.hold_ms, SEGURAR_MAX_MS), wait_ms: ms(p.wait_ms, SEGURAR_MAX_MS), frames: 0 };
    const lista = Array.isArray(p.keys) ? p.keys : p.key != null ? [p.key] : [];
    if (lista.length) {
      const teclas = lista.map(teclaElectron);
      const ruim = lista.find((_, j) => !teclas[j]);
      if (ruim !== undefined) return { passos: [], erro: `steps[${i}]: unknown key "${ruim}". Use DOM key names such as "ArrowUp", "w", " " (space), "Enter", "Shift".` };
      passo.keys = teclas;
    }
    const coordenadas = typeof p.click === 'string' && p.click.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (coordenadas) passo.click = [Number(coordenadas[1]), Number(coordenadas[2])];
    else if (typeof p.click === 'string' && p.click.trim()) passo.click = p.click.trim();
    else if (Array.isArray(p.click) && p.click.length === 2 && p.click.every(n => Number.isFinite(Number(n)))) passo.click = [Number(p.click[0]), Number(p.click[1])];
    if (typeof p.type === 'string' && p.type) passo.type = p.type.slice(0, 500);
    if (typeof p.eval === 'string' && p.eval.trim()) passo.eval = p.eval;
    passo.frames = Math.max(0, Math.min(QUADROS_MAX, Math.round(Number(p.frames) || 0))) || (p.shot ? 1 : 0);
    if (typeof p.label === 'string' && p.label.trim()) passo.label = p.label.trim().slice(0, 80);
    if (!passo.keys && !passo.click && !passo.type && !passo.eval && !passo.frames && !passo.wait_ms && !passo.hold_ms) {
      return { passos: [], erro: `steps[${i}] does nothing: give it click, key/keys (+ hold_ms), type, wait_ms, eval or shot.` };
    }
    passos.push(passo);
  }
  return { passos };
}

// Quando, dentro da duração do passo, sai cada um dos `frames` quadros: espalhados, e o último
// no fim — é o estado depois do passo que o agente quer comparar com o anterior.
export function instantesDosQuadros(duracaoMs: number, quadros: number): number[] {
  if (quadros <= 0) return [];
  return Array.from({ length: quadros }, (_, i) => Math.round(duracaoMs * (i + 1) / quadros));
}

export function descrevePasso(p: Passo): string {
  const partes: string[] = [];
  if (p.click) partes.push(`click ${Array.isArray(p.click) ? p.click.join(',') : p.click}`);
  if (p.keys) partes.push(`${p.hold_ms ? 'hold' : 'press'} ${p.keys.join('+')}${p.hold_ms ? ` ${p.hold_ms} ms` : ''}`);
  else if (p.hold_ms) partes.push(`wait ${p.hold_ms} ms`);
  if (p.type) partes.push(`type "${p.type.slice(0, 30)}"`);
  if (p.wait_ms) partes.push(`wait ${p.wait_ms} ms`);
  if (p.eval) partes.push('eval');
  return (p.label ? p.label + ': ' : '') + (partes.join(', ') || 'shot');
}
