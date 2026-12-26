// Textos do andamento na tela: o que o agente está fazendo agora e o resumo de uma linha de
// cada chamada. Puro, sem DOM.

const FAZENDO: Record<string, string> = {
  delegate_tasks: 'Subagentes trabalhando',
  list_files: 'Listando',
  read_tool_result: 'Relendo um resultado',
  read_file: 'Lendo',
  write_file: 'Escrevendo',
  edit_file: 'Editando',
  search_files: 'Buscando',
  list_definitions: 'Mapeando',
  create_directory: 'Criando pasta',
  delete_file: 'Apagando',
  http_request: 'Requisitando',
  capture_page: 'Abrindo a página',
  view_image: 'Vendo imagem',
  view_attachment: 'Vendo anexo',
  capture_screen: 'Capturando a tela',
  computer_action: 'Controlando o computador',
  execute_command: 'Rodando',
  read_process_output: 'Lendo a saída',
  wait_for_process: 'Esperando o processo',
  list_processes: 'Consultando processos',
  stop_process: 'Parando o processo',
  ask_user: 'Aguardando sua resposta',
  web_search: 'Pesquisando na web',
  fetch_url: 'Lendo a página',
  load_mcp_tools: 'Carregando ferramentas'
};
export const fazendo = (nome: string, rotulo = nome) => FAZENDO[nome] || `Usando ${rotulo}`;

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

// Consultas em sequência viram um grupo só: não mudam nada, e numa investigação são dezenas.
const CONSULTAS: Record<string, (n: number) => string> = {
  read_file: n => `leu ${plural(n, 'arquivo', 'arquivos')}`,
  search_files: n => `fez ${plural(n, 'busca', 'buscas')}`,
  list_files: n => `listou ${plural(n, 'pasta', 'pastas')}`,
  list_definitions: n => `mapeou ${plural(n, 'arquivo', 'arquivos')}`,
  read_tool_result: n => `releu ${plural(n, 'resultado', 'resultados')}`
};
export const ehConsulta = (nome: string) => Object.hasOwn(CONSULTAS, nome);

export function resumoDoGrupo(chamadas: Array<{ nome: string; alvo: string }>): string {
  const alvos = new Map<string, Set<string>>();
  chamadas.forEach(({ nome, alvo }, i) => {
    if (!alvos.has(nome)) alvos.set(nome, new Set());
    // O mesmo arquivo lido em três pedaços é um arquivo, não três.
    alvos.get(nome).add(alvo || String(i));
  });
  const s = [...alvos].map(([nome, set]) => CONSULTAS[nome]?.(set.size) || '').filter(Boolean).join(', ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export type Tom = 'ok' | 'aviso' | 'erro';

// `texto` é o que o summarizeToolResult devolve: a primeira linha com '⚠' é falha e com '↷' é
// orientação que o agente resolve sozinho. Busca e listagem chegam no formato do modelo, em
// inglês, por isso viram contagem.
export function resumoCurto(nome: string, texto: string): { texto: string; tom: Tom } {
  const linhas = String(texto || '').split('\n').map(l => l.trim()).filter(Boolean);
  const primeira = linhas[0] || '';
  const tom: Tom = primeira.startsWith('⚠') ? 'erro' : primeira.startsWith('↷') ? 'aviso' : 'ok';
  if (tom !== 'ok') return { texto: primeira.slice(1).trim(), tom };

  if (nome === 'execute_command') {
    const fim = linhas.at(-1)?.match(/^\[código de saída: (-?\d+)\]$/);
    // No comando que falhou o motivo costuma estar na última linha (traceback, npm, tsc).
    if (fim) return { texto: [`código ${fim[1]}`, linhas.length > 1 ? linhas.at(-2) : ''].filter(Boolean).join(' · '), tom: 'erro' };
  }
  if (nome === 'search_files') {
    if (/^(No matches|\(nenhuma)/.test(primeira)) return { texto: 'nenhuma ocorrência', tom };
    const arq = primeira.match(/^(\d+) files? with (\d+) matching/);
    if (arq) return { texto: `${plural(+arq[2], 'ocorrência', 'ocorrências')} em ${plural(+arq[1], 'arquivo', 'arquivos')}`, tom };
    const n = primeira.match(/^(\d+) match/);
    if (n) return { texto: plural(+n[1], 'ocorrência', 'ocorrências'), tom };
  }
  if (nome === 'list_files') {
    if (/^(No (entries|files)|\((empty|no files|pasta vazia))/.test(primeira)) return { texto: 'nada encontrado', tom };
    return { texto: plural(linhas.filter(l => !l.startsWith('[')).length, 'item', 'itens'), tom };
  }
  if (nome === 'list_definitions') return { texto: plural(linhas.length, 'linha de estrutura', 'linhas de estrutura'), tom };

  const resto = linhas.length - 1;
  return { texto: primeira.replace(/^✓\s*/, '').slice(0, 300) + (resto > 0 ? `  … +${plural(resto, 'linha', 'linhas')}` : ''), tom };
}

export function fmtTokens(n: number): string {
  if (n < 1000) return String(Math.round(n));
  return (n / 1000).toLocaleString('pt-BR', { maximumFractionDigits: n < 10000 ? 1 : 0 }) + ' mil';
}
