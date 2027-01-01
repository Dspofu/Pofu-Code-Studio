// SPDX-License-Identifier: Apache-2.0
// Copyright 2026-present the Pofu Code Studio authors. All rights reserved.
// Licensed under the Apache License, Version 2.0. See /LICENSE and /NOTICE.
// Source: https://github.com/Dspofu/Pofu-Code-Studio

import { app, BrowserWindow, ipcMain, dialog, shell, Menu, clipboard, Notification, nativeImage, nativeTheme, safeStorage, desktopCapturer, screen, globalShortcut, session } from 'electron';
import { dirname, join, relative, resolve, isAbsolute } from 'path';
import { readdirSync, readFileSync, writeFileSync, unlinkSync, existsSync, mkdirSync, statSync, realpathSync, openSync, fstatSync, closeSync, readSync } from 'fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'os';
import { spawn } from 'child_process';
import { fileURLToPath, pathToFileURL } from 'url';
// main.ts e os demais módulos moram no MESMO diretório (src/), então os imports são
// "./x.js" — o rootDir "src" do tsconfig espelha a estrutura em out/.
import { WebSearch } from './websearch.js';
import { WebResearch } from './web-research.js';
import { articleText, researchGate } from './research/researchReader.js';
import { navigable } from './research/webpage.js';
import packageJson from '../package.json' with { type: "json" };
import { McpServidor, textoDoResultado, type McpConfig } from './mcp.js';
import { McpOAuth } from './mcp-oauth.js';
import { reparaIconeDoAtalho } from './atalho-windows.js';
import { achataTransparencia } from './transparencia.js';
import { normalizaPassos, instantesDosQuadros, descrevePasso, PASSOS_TOTAL_MS, type Passo } from './passos-captura.js';
import { ConsumptionStore } from './consumption-store.js';
import { queryConsumption, type ConsumptionConnection, type ConsumptionPeriod } from './consumption.js';
import { protectConsumptionKeys, restoreConsumptionKeys } from './consumption-vault.js';
import { RemoteControl } from './remote-control.js';
import { baixaInstalador, detectaMetodo, escolheAsset, iniciaInstaladorWindows, instalaPacoteLinux, type AssetRelease } from './updater.js';
import { DesktopComputer } from './computer.js';
import { windowsComputer } from './computer-windows.js';
import { IMAGEM_PNG_MAX_BYTES, CAPTURE_LOOP_MS, CAPTURE_FRAME_MS, CAPTURE_MAX_PAGE_HEIGHT, CAPTURE_QUIET_MS, CAPTURE_SCRIPT_MS, CAPTURE_SETTLE_MS, CAPTURE_STEP_MS, CAPTURE_TOTAL_MS, COMPUTER_IMAGE_MAX_SIDE } from './constants.js';
import { fileOps, type FileWorkerPool } from './fileworker.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// No Windows não existe /bin/bash nem grupos de processos no sentido POSIX; várias
// rotinas de terminal precisam de tratamento específico por plataforma.
const isWindows = process.platform === 'win32';

let mainWindow;
const COMPUTER_STOP_SHORTCUT = 'CommandOrControl+Alt+Escape';
// No Windows o Chromium devolve a letra da unidade em maiúscula (file:///F:/…), e o __dirname
// vem com a caixa de quem abriu o app: iniciado de "f:\", a comparação exata recusava o próprio
// index.html e o app abria sem as configurações e os chats salvos. O sistema de arquivos de lá
// não diferencia caixa, então a comparação também não.
function mesmaPagina(a: string, b: string) {
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}
function mainSender(event) {
  return !!mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents
    && event.senderFrame === mainWindow.webContents.mainFrame
    && mesmaPagina(event.senderFrame.url.split('#')[0], pathToFileURL(join(__dirname, '..', 'index.html')).href);
}
function setComputerPermission(enabled: boolean) {
  getDesktopComputer().setEnabled(enabled);
  if (!enabled) { globalShortcut.unregister(COMPUTER_STOP_SHORTCUT); return; }
  if (!globalShortcut.isRegistered(COMPUTER_STOP_SHORTCUT)) globalShortcut.register(COMPUTER_STOP_SHORTCUT, () => {
    getDesktopComputer().cancel();
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('computer-stopped');
  });
}

// As operações de arquivo rodam numa thread separada (ver fileworker.ts): o main só
// despacha e `await`a, então uma leitura pesada não segura o event loop que bombeia a
// janela. `app.getPath('userData')` só existe depois do `whenReady`, por isso a iniciação
// é preguiçosa — a primeira chamada a um handler já vem depois do boot.
let filePool: FileWorkerPool | null = null;
function pool() {
  if (!filePool) filePool = fileOps(app.getPath('userData'));
  return filePool;
}

// Precisa ser idêntico ao "build.appId" do package.json: o instalador NSIS grava esse
// mesmo AUMID no atalho, e o Windows só associa a janela ao atalho (ícone correto na
// barra de tarefas + fixar) quando os dois valores batem.
// Em DESENVOLVIMENTO o AUMID é outro de propósito: o toast do Windows exige um atalho no
// Menu Iniciar carregando o AUMID, e quando não existe nenhum o Electron cria um apontando
// para o electron.exe do node_modules. Com o AUMID de produção, esse atalho de dev passa a
// disputar a resolução com o do instalador — e vence, porque é mais antigo. Aí a barra de
// tarefas e as notificações (que resolvem o ícone via AUMID -> atalho) exibem o ícone do
// Electron, enquanto a janela continua certa (essa lê o ícone embutido no .exe, sem AUMID).
app.setAppUserModelId(app.isPackaged ? "com.dspofu.pofusercoderstudio" : "com.dspofu.pofusercoderstudio.dev")

// __dirname é out/ (ver tsconfig.json) e o assets/ fica na RAIZ do app — sem o "..", o
// caminho não existe e o Electron ignora a opção `icon` em silêncio.
const iconePath = join(__dirname, '..', 'assets', 'icon.png');

// No Windows EMPACOTADO quem manda é o ícone embutido no .exe: o build/icon.ico traz
// 16/24/32/48 desenhados na mão, enquanto esta opção faria o Electron reduzir um PNG de
// 1254px para 16px no título da janela — mais borrado do que o que já vinha. Em dev não
// há .exe próprio (o processo é o electron.exe) e no Linux não existe recurso embutido,
// então nesses dois casos a opção continua sendo a única fonte do ícone.
const iconeDaJanela = (isWindows && app.isPackaged) ? undefined : iconePath;

// O tema mora também num arquivo próprio porque a janela nasce antes de o renderer ler o
// store: sem isto, quem usa o claro via um quadro escuro a cada abertura. Ler o
// app-store.json aqui não serve — com conversas longas ele passa de dezenas de MB.
const temaPath = () => join(app.getPath('userData'), 'tema.txt');
const FUNDO_DO_TEMA = { dark: '#141713', light: '#f3f5f0' };
function aplicaTemaNativo(tema: unknown) {
  nativeTheme.themeSource = tema === 'light' || tema === 'system' ? tema : 'dark';
  return nativeTheme.shouldUseDarkColors ? FUNDO_DO_TEMA.dark : FUNDO_DO_TEMA.light;
}
ipcMain.handle('set-theme', (event, tema) => {
  if (!mainSender(event)) return;
  const fundo = aplicaTemaNativo(tema);
  mainWindow?.setBackgroundColor(fundo);
  try { writeFileSync(temaPath(), nativeTheme.themeSource, 'utf-8'); } catch { /* só custa o quadro escuro na próxima abertura */ }
});

function createWindow() {
  let fundo = FUNDO_DO_TEMA.dark;
  try { fundo = aplicaTemaNativo(readFileSync(temaPath(), 'utf-8').trim()); } catch { /* primeira abertura: escuro */ }
  mainWindow = new BrowserWindow({
    width: 1380,
    minWidth: 760,
    height: 860,
    minHeight: 560,
    backgroundColor: fundo,
    icon: iconeDaJanela,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false
    },
    autoHideMenuBar: true
  });

  // main.js roda de out/ (ver tsconfig.json); o index.html fica na RAIZ do app —
  // sem o join, o loadFile procuraria index.html dentro de out/ e a janela abriria em branco.
  mainWindow.loadFile(join(__dirname, '..', 'index.html'));
  mainWindow.webContents.on('did-start-loading', () => { remoteControl?.stop(); setComputerPermission(false); });
  mainWindow.on('closed', () => setComputerPermission(false));
  // mainWindow.webContents.openDevTools()

  // Links (ex: markdown gerado pela IA, target="_blank" ou window.open) nunca abrem
  // dentro do app — sempre no navegador padrão do sistema.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http:') || url.startsWith('https:')) shell.openExternal(url);
    return { action: 'deny' };
  });

  // Bloqueia qualquer navegação para fora do próprio index.html (cliques em <a> sem
  // target, redirecionamentos etc.) e abre a URL no navegador externo em vez disso.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith('file://') && url.includes('index.html')) return; // navegação interna legítima
    event.preventDefault();
    if (url.startsWith('http:') || url.startsWith('https:')) shell.openExternal(url);
  });

  // Menu de contexto nativo no clique direito (copiar/colar/selecionar), essencial
  // para copiar textos das respostas. Também oferece abrir link no navegador externo.
  mainWindow.webContents.on('context-menu', (event, params) => {
    const items = [];
    const { editFlags, selectionText, isEditable, linkURL } = params;
    if (linkURL) {
      items.push({ label: 'Abrir link no navegador', click: () => shell.openExternal(linkURL) });
      items.push({ label: 'Copiar endereço do link', click: () => clipboard.writeText(linkURL) });
      items.push({ type: 'separator' });
    }
    if (isEditable) {
      items.push({ label: 'Desfazer', role: 'undo', enabled: editFlags.canUndo });
      items.push({ label: 'Refazer', role: 'redo', enabled: editFlags.canRedo });
      items.push({ type: 'separator' });
      items.push({ label: 'Recortar', role: 'cut', enabled: editFlags.canCut });
    }
    items.push({ label: 'Copiar', role: 'copy', enabled: editFlags.canCopy || !!selectionText });
    if (isEditable) items.push({ label: 'Colar', role: 'paste', enabled: editFlags.canPaste });
    items.push({ type: 'separator' });
    items.push({ label: 'Selecionar tudo', role: 'selectAll' });
    Menu.buildFromTemplate(items).popup({ window: mainWindow });
  });
}

app.whenReady().then(() => {
  createWindow();

  // Antes da primeira notificação: ela também puxa o ícone pelo atalho (ver atalho-windows.ts).
  if (isWindows && app.isPackaged) {
    const menus = [app.getPath('appData'), process.env.ProgramData || 'C:\\ProgramData'].map(base => join(base, 'Microsoft', 'Windows', 'Start Menu', 'Programs', `${packageJson.productName}.lnk`));
    if (menus.some(lnk => reparaIconeDoAtalho(shell, lnk, process.execPath) === 'reparado'))
      spawn('ie4uinit.exe', ['-show'], { windowsHide: true }).on('error', () => { /* o ícone novo aparece no próximo login */ });
  }

  void checkForUpdates().then(result => {
    if (!result.success || !result.maior || !Notification.isSupported()) return;
    try {
      const notification = new Notification({
        title: packageJson.productName,
        body: 'Nova atualização disponível: v' + result.remota + '. Clique para atualizar.'
      });
      notification.on('click', () => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show(); mainWindow.focus(); mainWindow.webContents.send('update-open');
      });
      notification.show();
    } catch { /* Sem serviço de notificações: a versão continua disponível nas configurações. */ }
  });

  // macOS: recria a janela ao clicar no dock com todas fechadas.
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Manipuladores IPC para ações do sistema de arquivos e terminal
ipcMain.handle('select-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory']
  });
  return result.filePaths[0];
});

// Pasta onde o agente cria o que é descartável (script de teste, experimento, download) sem
// sujar o projeto. Fica no userData, e não no %TEMP%: a limpeza automática do Windows apagaria
// arquivos no meio de uma tarefa.
ipcMain.handle('free-dir', async (_event, personalizada) => {
  try {
    const pasta = resolve(typeof personalizada === 'string' && personalizada.trim() ? personalizada.trim() : join(app.getPath('userData'), 'area-livre'));
    mkdirSync(pasta, { recursive: true });
    return { success: true, path: pasta };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('open-folder', async (_event, pasta) => {
  if (typeof pasta !== 'string' || !pasta || !existsSync(pasta) || !statSync(pasta).isDirectory()) return { success: false, error: 'A pasta não existe.' };
  const erro = await shell.openPath(pasta);
  return erro ? { success: false, error: erro } : { success: true };
});

ipcMain.handle('list-files', async (event, dirPath) => {
  return pool().run('list-files', { dirPath });
});

// A janela é recortada AQUI, e não no renderer: antes o arquivo inteiro atravessava o
// IPC para mostrar uma fração dele. Roda na thread de arquivo (fileworker.ts): o main só
// despacha e `await`a, então um read_file de 25 MiB não segura a janela.
ipcMain.handle('read-file', async (event, filePath, opts: any = {}) => {
  return pool().run('read-file', { filePath, opts });
});

// ==========================================================================
//  Diff e desfazer
// ==========================================================================
// Toda alteração de arquivo guarda o conteúdo ANTERIOR num instantâneo em disco. Em
// disco, e não em memória, porque o botão "Desfazer" fica no histórico do chat: se o
// app reiniciar, o card continua lá e precisa continuar funcionando.
//
// A implementação (mudouDesde, mtimeDe, pastaInstantaneos, podaInstantaneos,
// salvaInstantaneo e calculaDiff) mora no fileworker.ts: o diff LCS e a poda dos
// instantâneos custam CPU/disco o bastante para, no main, segurarem o event loop.

// Remonta o diff a partir do instantâneo. Ao reabrir um chat antigo o histórico só tem
// o snapshotId — o antes/depois vive no arquivo do instantâneo, não no app-store.json.
ipcMain.handle('get-diff', async (event, snapshotId) => {
  return pool().run('get-diff', { snapshotId });
});

// Restaura o arquivo ao estado guardado no instantâneo.
ipcMain.handle('undo-change', async (event, snapshotId) => {
  return pool().run('undo-change', { snapshotId });
});

ipcMain.handle('write-file', async (event, filePath, content, opts = {}) => {
  return pool().run('write-file', { filePath, content, opts });
});

// Edição cirúrgica: troca um trecho exato em vez de reescrever o arquivo inteiro.
// É a ferramenta de escrita padrão do agente — write_file de um arquivo de 800 linhas
// para mudar 3 delas gasta ~10x mais tokens de saída e é onde a geração costuma ser
// cortada no limite, produzindo arquivos truncados.
ipcMain.handle('edit-file', async (event, filePath, oldText, newText, replaceAll = false, opts: any = {}) => {
  return pool().run('edit-file', { filePath, oldText, newText, replaceAll, opts });
});

ipcMain.handle('create-directory', async (event, dirPath) => {
  return pool().run('create-directory', { dirPath });
});

// Informações do app lidas do package.json (ex: URL do GitHub, versão)
ipcMain.handle('get-app-info', async () => {
  try {
    // package.json fica na RAIZ; com outDir o main.js roda de out/ (ver tsconfig.json).
    const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf-8'));
    return {
      githubUrl: pkg.githubUrl || pkg.homepage || (pkg.repository && (pkg.repository.url || pkg.repository)) || '',
      version: pkg.version || '',
      name: pkg.productName || pkg.name || '',
      author: pkg.author || '',
      license: pkg.license || ''
    };
  } catch (e) {
    return { githubUrl: '', version: '', name: '', author: '', license: '' };
  }
});

// A abertura e o botão manual compartilham a consulta para evitar pedidos duplicados.
let updateRequest: ReturnType<typeof fetchLatestUpdate> | undefined;
let updateCheckedAt = 0;
function checkForUpdates() {
  if (!updateRequest || Date.now() - updateCheckedAt >= 60_000) {
    updateCheckedAt = Date.now();
    updateRequest = fetchLatestUpdate();
  }
  return updateRequest;
}
ipcMain.handle('check-update', () => checkForUpdates());

async function fetchLatestUpdate() {
  try {
    const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf-8'));
    const url = pkg.githubUrl || pkg.homepage || (pkg.repository && (pkg.repository.url || pkg.repository)) || '';
    const m = String(url).match(/github\.com[/:]([\w.-]+)\/([\w.-]+)/i);
    if (!m) return { success: false, error: 'Nenhum repositório GitHub configurado no package.json.' };
    const [ , owner, repo ] = m;
    const resp = await fetch(`https://api.github.com/repos/${owner}/${repo}/releases/latest`, {
      headers: { 'User-Agent': 'Pofu-Code-Studio', Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(12000)
    });
    if (resp.status === 404) return { success: false, error: 'Nenhum release publicado ainda.' };
    if (!resp.ok) return { success: false, error: `GitHub respondeu ${resp.status}.` };
    const rel = await resp.json();
    const remota = String(rel.tag_name || '').replace(/^v/i, '');
    const atual = String(pkg.version || '');
    const stableVersion = /^\d+\.\d+\.\d+$/;
    const maior = !rel.draft && !rel.prerelease && stableVersion.test(remota)
      && stableVersion.test(atual) && compareVersions(atual, remota) < 0;
    return {
      success: true, atual, remota, maior,
      releaseUrl: `https://github.com/${owner}/${repo}/releases/tag/${encodeURIComponent(rel.tag_name)}`,
      nomeRelease: rel.name || rel.tag_name || '',
      notas: String(rel.body || '').slice(0, 20000),
      assets: (Array.isArray(rel.assets) ? rel.assets : []).map(a => ({ name: String(a.name), url: String(a.browser_download_url), size: Number(a.size) || 0, digest: a.digest || undefined })),
      metodo: await metodoAtualizacao()
    };
  } catch (e) {
    return { success: false, error: String(e.message || e) };
  }
}

let metodoCache: Promise<'nsis' | 'deb' | 'rpm' | null> | undefined;
function metodoAtualizacao() {
  return metodoCache ??= detectaMetodo({ isPackaged: app.isPackaged, execPath: process.execPath, productName: packageJson.productName });
}

let atualizacaoEmCurso: AbortController | null = null;
ipcMain.handle('cancel-update', () => { atualizacaoEmCurso?.abort(); return { success: true }; });
ipcMain.handle('install-update', async () => {
  if (atualizacaoEmCurso) return { success: false, error: 'Uma atualização já está em andamento.' };
  const info: any = await checkForUpdates();
  if (!info.success || !info.maior) return { success: false, error: info.error || 'Nenhuma versão nova para instalar.' };
  const metodo = await metodoAtualizacao();
  const asset = metodo && escolheAsset(info.assets as AssetRelease[], metodo);
  if (!metodo || !asset) return { success: false, manual: true, error: 'Este formato de instalação não se atualiza sozinho.' };
  const controle = atualizacaoEmCurso = new AbortController();
  const envia = (p) => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update-progress', p); };
  try {
    const arquivo = await baixaInstalador(asset, join(tmpdir(), 'pofu-code-studio-update'), controle.signal, envia);
    envia({ fase: 'instalando' });
    if (metodo === 'nsis') {
      iniciaInstaladorWindows(arquivo);
      setTimeout(() => app.quit(), 300);
    } else {
      await instalaPacoteLinux(arquivo, metodo);
      setTimeout(() => { app.relaunch(); app.exit(0); }, 300);
    }
    return { success: true, metodo };
  } catch (e) {
    return { success: false, cancelado: controle.signal.aborted, error: controle.signal.aborted ? 'Download cancelado.' : String(e?.message || e) };
  } finally { atualizacaoEmCurso = null; }
});

// Compara versões semânticas ponto a ponto (1.2.0 < 1.10.0 — comparação por texto
// daria o resultado errado). Sem patch, o campo vira 0.
function compareVersions(a, b) {
  const pa = String(a).split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

ipcMain.handle('delete-file', async (event, filePath, opts = {}) => {
  return pool().run('delete-file', { filePath, opts });
});

// A varredura (arvoreDoProjeto) e os limites de busca/estrutura moram no fileworker.ts:
// é o trabalho de disco/CPU que mais segurava o event loop do main.
ipcMain.handle('search-files', async (event, rootPath, opts = {}) => {
  return pool().run('search-files', { rootPath, opts });
});

ipcMain.handle('list-tree', async (event, rootPath) => {
  return pool().run('list-tree', { rootPath });
});

ipcMain.handle('outline', async (event, target, opts: any = {}) => {
  return pool().run('outline', { target, opts });
});

// ==========================================================================
//  Execução de comandos com gerenciamento inteligente de processos
// ==========================================================================
// Registro de processos vivos (servidores, watchers, etc.). Cada entrada mantém
// um buffer rolante de logs para que o agente possa inspecioná-los depois.
const procs = new Map(); // pid -> { command, child, stdout, stderr, startedAt, ready, status }

const LOG_CAP = 2 * 1024 * 1024; // buffer rolante por stream
// Padrões que indicam que um servidor "subiu" (retorno antecipado, sem esperar o timeout)
const READY_PATTERNS = [
  /listening on/i, /now listening/i, /server (is )?(running|started|up|listening)/i,
  /running on/i, /started server/i, /uvicorn running/i, /serving (http|at|on)/i,
  /\blocal:\s*https?:\/\//i, /https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)[:\/]/i,
  /compiled successfully/i, /ready in \d/i, /ready on/i, /accepting connections/i,
  /listening at/i, /development server/i, /app running/i, /nest application successfully started/i
];

function appendCapped(entry, key, chunk) {
  entry[key] += chunk;
  if (entry[key].length > LOG_CAP) {
    entry[key + 'Dropped'] = (entry[key + 'Dropped'] || 0) + entry[key].length - LOG_CAP;
    entry[key] = entry[key].slice(-LOG_CAP);
  }
}

// Shell por plataforma. No Windows usamos o cmd.exe (ComSpec); no restante, /bin/bash.
// Antes isto era fixo em '/bin/bash', o que fazia o spawn falhar no Windows com
// "spawn /bin/bash ENOENT" — o executável simplesmente não existe lá.
const SHELL = isWindows ? (process.env.ComSpec || 'cmd.exe') : '/bin/bash';

// Encerra um processo E TODA a sua árvore de filhos, de forma multiplataforma.
//  - POSIX: mata o grupo de processos inteiro (pid negativo), possível porque o
//    processo foi criado com `detached: true` (vira líder do próprio grupo).
//  - Windows: `process.kill(-pid)` lança erro (não há grupos POSIX); usamos
//    `taskkill /T` que derruba o processo e todos os descendentes.
function killTree(pid, { force = false } = {}) {
  if (!pid) return;
  if (isWindows) {
    const args = ['/pid', String(pid), '/T'];
    if (force) args.push('/F');
    try { spawn('taskkill', args, { windowsHide: true }); } catch (e) { /* ignora */ }
  } else {
    try { process.kill(-pid, force ? 'SIGKILL' : 'SIGTERM'); } catch (e) { /* ignora */ }
  }
}

ipcMain.handle('execute-command', async (event, command, cwd, opts = {}) => {
  // args existe para passar argumento literal sem shell, mas o modelo manda a linha INTEIRA em
  // command e ainda preenche args ([] ou os mesmos pedaços de novo): o spawn procurava um
  // executável chamado "git log --pretty=oneline -20 -- x.rs" e devolvia ENOENT (5 vezes nas
  // conversas reais, e o agente concluía que o git não estava instalado). Linha com espaço que
  // não é um arquivo é linha de shell, e args é ignorado.
  const linhaDeShell = typeof command === 'string' && /\s/.test(command.trim()) && !existsSync(command.trim());
  const direct = opts.args !== undefined && !linhaDeShell;
  if (typeof cwd === 'string' && cwd && !existsSync(cwd)) return { success: false, finished: true, error: `Working directory does not exist: ${cwd}` };
  if (typeof command !== 'string' || !command.trim() || command.includes('\0') ||
      (direct && (!Array.isArray(opts.args) || opts.args.some(arg => typeof arg !== 'string' || arg.includes('\0'))))) {
    if (direct && typeof opts.args === 'string') return { success: false, finished: true, error: 'args arrived as text that is not a valid JSON array, so nothing ran. Send args as an array of strings, or save the script with write_file and run that file.' };
    return { success: false, finished: true, error: 'Invalid command or args. command must be a nonempty string; args must be an array of strings without NUL characters.' };
  }
  const executable = command;
  if (direct) command = [command, ...opts.args.map(arg => JSON.stringify(arg))].join(' ');
  const hardTimeoutMs = opts.timeoutMs || 25000; // teto absoluto para tarefas que terminam
  const idleMs = opts.idleMs || 2500;            // silêncio => provável servidor ocioso esperando conexões
  const graceMs = 600;                           // tempo mínimo antes de considerar "ocioso"

  return new Promise((resolve) => {
    // detached + stdin ignorado => sessão própria, SEM terminal de controle:
    //  - impede que `sudo` sequestre o terminal do usuário (falha com "a terminal is required")
    //  - permite deixar servidores rodando em segundo plano sem travar o app
    //
    // No WINDOWS, porém, `detached` é o que fazia a janela de console piscar a cada
    // comando, apesar do `windowsHide: true` logo abaixo: `detached` vira DETACHED_PROCESS,
    // e a documentação do CreateProcess diz que CREATE_NO_WINDOW (o que o windowsHide liga)
    // é IGNORADO quando vem junto de DETACHED_PROCESS. Sem console herdado e sem o flag de
    // esconder, o cmd.exe aloca um console próprio — visível. Nada disso se perde ao tirar
    // o detached lá: os dois motivos acima são POSIX (sudo e grupo de processos), e quem
    // encerra a árvore no Windows é o `taskkill /T` do killTree, não o grupo de processos.
    const esconderConsole = opts.hideConsole !== false;
    let child;
    try {
      child = spawn(executable, direct ? opts.args : [], {
        cwd, shell: direct ? false : SHELL,
        detached: !isWindows || !esconderConsole,
        windowsHide: esconderConsole,
        stdio: ['ignore', 'pipe', 'pipe'],
        // NO_COLOR é a convenção que a maioria das CLIs respeita; o que ainda vier colorido
        // o renderer limpa (cleanTerminalOutput) antes de mandar ao modelo.
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', FORCE_COLOR: '0', NO_COLOR: '1' }
      });
    } catch (err) {
      return resolve({ success: false, operation_status: 'failed', command, stdout: '', stderr: '', error: err.message, finished: true });
    }

    const entry: ProcEntry = { command, child, stdout: '', stderr: '', startedAt: Date.now(), ready: false, status: 'running' };
    if (child.pid) {
      procs.set(child.pid, entry);
      // Retém no máximo 32 processos encerrados; nunca remove um processo ainda ativo.
      const finished = [...procs].filter(([, p]) => p.status !== 'running');
      for (const [pid] of finished.slice(0, Math.max(0, finished.length - 32))) procs.delete(pid);
    }
    let settled = false;
    let idleTimer = null;

    const backgroundify = (reason) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      clearTimeout(idleTimer);
      entry.ready = true;
      procs.set(child.pid, entry);
      child.unref();
      resolve({
        success: true, operation_status: 'running', command, pid: child.pid, finished: false, backgrounded: true, reason,
        stdout: entry.stdout, stderr: entry.stderr,
        stdoutDropped: entry.stdoutDropped || 0, stderrDropped: entry.stderrDropped || 0,
        note: `Process moved to the background (PID ${child.pid}) — ${reason}. ` +
              `The chat is NOT stuck. Use read_process_output(${child.pid}) to see the logs, ` +
              `list_processes to list them, and stop_process(${child.pid}) to terminate it.`
      });
    };

    // Reinicia o "cronômetro de ocioso" a cada saída: builds barulhentos seguem esperando;
    // servidores que imprimem o banner e ficam quietos são considerados prontos.
    //
    // IMPORTANTE: o timer só backgroundiza se o processo AINDA ESTIVER VIVO. Antes, um
    // comando rápido com pausa (ex.: `git status` num disco de rede, que fica ~7s sem
    // imprimir nada) era "promovido" a servidor ocioso e devolvia um PID em vez do
    // resultado — o agente então precisava de um read_process_output extra só para ler
    // a saída de algo que já tinha terminado.
    const bumpIdle = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        if (entry.status !== 'exited' && Date.now() - entry.startedAt >= graceMs)
          backgroundify('ficou ocioso (provável servidor aguardando conexões)');
      }, idleMs);
    };

    const onData = (key) => (d) => {
      const s = d.toString();
      appendCapped(entry, key, s);
      // Detecção de "pronto" por padrão de log
      if (!settled && READY_PATTERNS.some(re => re.test(s))) {
        backgroundify('detectado como servidor pronto (padrão de log)');
        return;
      }
      bumpIdle();
    };
    // O decoder mantém caracteres UTF-8 que chegam divididos entre dois blocos.
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', onData('stdout'));
    child.stderr.on('data', onData('stderr'));
    // Sem bumpIdle() aqui de propósito: o cronômetro de ocioso só começa a rodar DEPOIS
    // da PRIMEIRA linha de saída. Um comando travado/silencioso (ex.: `git status` num
    // disco de rede, ~7s sem imprimir nada) não tem como ser confundido com "servidor
    // ocioso" — ele simplesmente termina no 'close'. Já um servidor que imprimiu o banner
    // e ficou quieto entra no idle e vira background. Antes havia um bumpIdle() aqui
    // que promovia a qualquer processo que passasse de idleMs sem sair, mesmo mudo.

    const hardTimer = setTimeout(() => backgroundify(`ainda em execução após ${Math.round(hardTimeoutMs / 1000)}s`), hardTimeoutMs);

    child.on('error', (err) => {
      entry.status = 'error';
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer); clearTimeout(idleTimer);
      resolve({ success: false, operation_status: 'failed', command, pid: child.pid, stdout: entry.stdout, stderr: entry.stderr,
        stdoutDropped: entry.stdoutDropped || 0, stderrDropped: entry.stderrDropped || 0, error: err.message, finished: true });
    });

    child.on('close', (code) => {
      entry.status = 'exited';
      entry.exitCode = code; // guardado no registro: wait_for_process precisa dizer se deu certo
      if (settled) return; // já estava em segundo plano — apenas marca como encerrado no registro
      settled = true;
      clearTimeout(hardTimer); clearTimeout(idleTimer);
      resolve({
        command, pid: child.pid, stdout: entry.stdout, stderr: entry.stderr,
        stdoutDropped: entry.stdoutDropped || 0, stderrDropped: entry.stderrDropped || 0,
        success: code === 0, operation_status: code === 0 ? 'completed' : 'failed',
        error: code === 0 ? null : `Process exited with code ${code}`,
        failure_kind: code === 0 ? undefined : 'command_exit',
        hint: code === 0 ? undefined : 'The process ran and returned a nonzero exit code. Inspect stderr/stdout to diagnose the command or code. For quote-heavy commands, pass the executable as command and each argument in args to bypass shell parsing.',
        exitCode: code, finished: true
      });
    });
  });
});

// Lê o output acumulado de um processo em segundo plano
function unknownProcess(pid) {
  return { success: false, error: `Unknown managed process: ${pid}`,
    managed_pids: [...procs.keys()].slice(-32),
    hint: 'This PID is not registered in this app session. Use list_processes and the PID returned by execute_command; a child PID from terminal output or an earlier app session may differ. No process was stopped.' };
}

ipcMain.handle('read-process-output', async (event, pid) => {
  const entry = procs.get(pid);
  if (!entry) return unknownProcess(pid);
  return {
    success: true, pid, command: entry.command, status: entry.status,
    uptimeSec: Math.round((Date.now() - entry.startedAt) / 1000),
    stdout: entry.stdout, stderr: entry.stderr,
        stdoutDropped: entry.stdoutDropped || 0, stderrDropped: entry.stderrDropped || 0
  };
});

// ESPERA o processo terminar, em vez de o agente ficar perguntando "já acabou?".
// Sem isto, um `npm install` de 20s vira uma dezena de idas e voltas ao modelo —
// cada uma com o histórico inteiro — só para reler "running". Aqui o turno fica
// parado no main até o processo sair (ou até o prazo), e volta UMA resposta.
ipcMain.handle('wait-for-process', async (event, pid, timeoutMs = 120000) => {
  const entry = procs.get(pid);
  if (!entry) return unknownProcess(pid);

  const limite = clamp(timeoutMs, 1000, 600000);
  const inicio = Date.now();

  if (entry.status === 'running') {
    await new Promise<void>((resolve) => {
      let pronto = false;
      const terminar = () => { if (!pronto) { pronto = true; clearTimeout(prazo); entry.child.removeListener('close', terminar); resolve(); } };
      const prazo = setTimeout(terminar, limite);
      // 'close' já pode ter passado enquanto ninguém ouvia; o once não perde nada
      // porque o status acima é relido a cada chamada.
      entry.child.once('close', terminar);
    });
  }

  const esperou = Math.round((Date.now() - inicio) / 1000);
  const terminou = entry.status !== 'running';
  return {
    success: true, pid, command: entry.command, status: entry.status,
    finished: terminou, exitCode: entry.exitCode,
    waitedSec: esperou,
    stdout: entry.stdout, stderr: entry.stderr,
        stdoutDropped: entry.stdoutDropped || 0, stderrDropped: entry.stderrDropped || 0,
    note: terminou
      ? `The process finished after ~${esperou}s.`
      : `Still running after ${esperou}s (deadline reached). If it is a server, that is expected — carry on and use read_process_output when you need the logs.`
  };
});

// Lista processos em segundo plano conhecidos
ipcMain.handle('list-processes', async () => {
  return Array.from(procs.values()).map(e => ({
    pid: e.child.pid, command: e.command, status: e.status,
    uptimeSec: Math.round((Date.now() - e.startedAt) / 1000)
  }));
});

// Encerra um processo em segundo plano (e todo o seu grupo, por ser detached)
ipcMain.handle('stop-process', async (event, pid) => {
  const entry = procs.get(pid);
  if (!entry) return unknownProcess(pid);
  if (entry.status !== 'running') return { success: true, pid, note: 'Process already finished.' };
  try {
    killTree(pid);                                       // pedido educado (SIGTERM / taskkill sem /F)
    setTimeout(() => { if (entry.status !== 'exited') killTree(pid, { force: true }); }, 3000); // força se ainda estiver vivo
    if (entry) entry.status = 'stopped';
    return { success: true, pid };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// Remove do registro os processos já encerrados (limpa o painel)
ipcMain.handle('clear-finished-processes', async () => {
  for (const [pid, e] of procs) {
    if (e.status !== 'running') procs.delete(pid);
  }
  return { success: true };
});

// Ao fechar o app, encerra tudo que ficou rodando em segundo plano
app.on('before-quit', () => {
  for (const [pid] of procs) killTree(pid, { force: true });
  for (const { srv } of mcp.values()) srv.fechar();
});

// ==========================================================================
//  MCP — servidores configurados pelo usuário (ver src/mcp.ts)
// ==========================================================================
// Por nome, com a config serializada: sincronizar mantém conectado o que não mudou —
// reconectar um servidor via npx custa segundos — e reinicia só o que mudou ou saiu.
const mcp = new Map<string, { cfg: string; srv: McpServidor; url?: string }>();
let mcpOAuth: McpOAuth;
const getMcpOAuth = () => mcpOAuth ||= new McpOAuth(join(app.getPath('userData'), 'mcp-oauth.json'), consumptionCipher, url => shell.openExternal(url));
function estadoMcp() {
  return [...mcp.values()].map(({ srv, url }) => ({ name: srv.nome, status: srv.estado, error: srv.erro || undefined, tools: srv.ferramentas, total: srv.total, missing: srv.ausentes, oauth: !!url && getMcpOAuth().temLogin(url) }));
}
ipcMain.handle('mcp-sync', async (event, servers: Record<string, McpConfig> = {}) => {
  const novos = servers && typeof servers === 'object' ? servers : {};
  for (const [nome, { cfg, srv }] of mcp) {
    if (JSON.stringify(novos[nome] ?? null) !== cfg) { srv.fechar(); mcp.delete(nome); }
  }
  const conexoes = [];
  for (const [nome, cfg] of Object.entries(novos)) {
    if (mcp.has(nome)) continue;
    const url = typeof cfg?.url === 'string' ? cfg.url : undefined;
    const auth = url ? { cabecalho: () => getMcpOAuth().cabecalho(url), renovar: () => getMcpOAuth().renovar(url) } : undefined;
    const srv = new McpServidor(nome, cfg, app.getVersion(), (pid) => killTree(pid, { force: true }), auth);
    mcp.set(nome, { cfg: JSON.stringify(cfg), srv, url });
    // Avisa a cada servidor: esperando todos, um que não responde segurava por 90 s as
    // ferramentas dos que já tinham conectado.
    conexoes.push(srv.conectar().then(() => { if (!event.sender.isDestroyed()) event.sender.send('mcp-changed', estadoMcp()); }));
  }
  await Promise.all(conexoes);
  return estadoMcp();
});
ipcMain.handle('mcp-status', async () => estadoMcp());
// Login e saída do OAuth são sempre pedidos pelo usuário (botão na lista de servidores): a sincronização
// nunca abre o navegador sozinha, nem na partida do app.
ipcMain.handle('mcp-login', async (event, nome: string) => {
  if (!mainSender(event)) return { success: false, error: 'Pedido recusado.', estado: [] };
  const e = mcp.get(String(nome));
  if (!e?.url) return { success: false, error: 'Servidor MCP remoto não encontrado.', estado: estadoMcp() };
  try { await getMcpOAuth().entrar(e.url); } catch (err) { return { success: false, error: String(err && err.message || err), estado: estadoMcp() }; }
  await e.srv.conectar();
  return { success: e.srv.estado === 'ok', error: e.srv.estado === 'ok' ? undefined : e.srv.erro, estado: estadoMcp() };
});
ipcMain.handle('mcp-logout', async (event, nome: string) => {
  if (!mainSender(event)) return { success: false, estado: [] };
  const e = mcp.get(String(nome));
  if (!e?.url) return { success: false, estado: estadoMcp() };
  getMcpOAuth().sair(e.url); await e.srv.conectar();
  return { success: true, estado: estadoMcp() };
});
// A imagem é gravada mesmo sem visão, como o print do capture_page: o usuário a vê no card.
// Só o texto muda com `vision`, para não dizer ao modelo que há pixels que ele não vai receber.
ipcMain.handle('mcp-call', async (event, server, tool, args, opts: { vision?: boolean } = {}) => {
  const e = mcp.get(server);
  if (!e) return { success: false, error: `Unknown MCP server: ${server}` };
  try {
    const r = await e.srv.chamar(tool, args);
    if (r?.isError) return { success: false, isError: true, text: textoDoResultado(r) };
    const anexo = imagemDoResultadoMcp(r);
    return { success: true, isError: false, text: textoDoResultado(r, anexo && opts?.vision ? anexo.indice : -1), ...(anexo ? { image: anexo.image } : {}) };
  } catch (err) {
    return { success: false, error: String(err && err.message || err) };
  }
});

// Persistência local (chats e configurações) no diretório de dados do usuário
const storePath = () => join(app.getPath('userData'), 'app-store.json');
const consumptionCipher = {
  available: () => safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'),
  encrypt: (text: string) => safeStorage.encryptString(text).toString('base64'),
  decrypt: (text: string) => safeStorage.decryptString(Buffer.from(text, 'base64')),
};
let consumptionStore: ConsumptionStore;
const getConsumptionStore = () => consumptionStore ||= new ConsumptionStore(join(app.getPath('userData'), 'consumo.json'));
let remoteControl: RemoteControl;
const getRemoteControl = () => remoteControl ||= new RemoteControl(join(app.getPath('userData'), 'remote-control.json'), consumptionCipher,
  command => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('remote-command', command); },
  status => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('remote-status', status); });
ipcMain.handle('remote-status', () => { const remote = getRemoteControl(); remote.resume(); return remote.status(); });
ipcMain.handle('remote-pair', async (_, server, code, name) => {
  try { return { success: true, status: await getRemoteControl().pair(String(server), String(code).trim(), String(name || 'Meu PC')) }; }
  catch { return { success: false, error: 'Não foi possível parear. Confira o endereço, o código, o plano e o armazenamento seguro do sistema.' }; }
});
ipcMain.handle('remote-enable', (_, enabled, forget = false) => {
  try { return { success: true, status: getRemoteControl().enable(enabled === true, forget === true) }; }
  catch { return { success: false, error: 'Não foi possível salvar a conexão remota.' }; }
});
ipcMain.on('remote-snapshot', (_, snapshot) => { try { getRemoteControl().publish(snapshot); } catch { /* Próxima captura tenta novamente. */ } });
ipcMain.on('remote-result', (_, id, ok) => { if (typeof id === 'string') getRemoteControl().complete(id, ok === true); });
app.on('before-quit', () => { remoteControl?.stop(); setComputerPermission(false); });

function usageConnection(raw: ConsumptionConnection): ConsumptionConnection {
  if (!raw || typeof raw.id !== 'string' || raw.id.length > 200 || typeof raw.apiUrl !== 'string' || raw.apiUrl.length > 2000 || typeof raw.apiKey !== 'string') throw new Error('Configuração de consumo inválida.');
  const url = new URL(raw.apiUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) throw new Error('Endpoint de consumo inválido.');
  return { id: raw.id, apiUrl: raw.apiUrl.replace(/\/+$/, ''), apiKey: raw.apiKey, model: String(raw.model || ''),
    usageAdminKey: String(raw.usageAdminKey || ''), usageUrl: String(raw.usageUrl || '') };
}
ipcMain.handle('provider-consumption', async (_, raw, selected = 'month') => {
  try {
    const connection = usageConnection(raw);
    const period: ConsumptionPeriod = ['month', '7d', '30d'].includes(selected) ? selected : 'month';
    const local = getConsumptionStore().summary(connection, period);
    const remote = await queryConsumption(connection, period);
    return { success: true, local, remote };
  } catch { return { success: false, error: 'Não foi possível consultar o registro de consumo.' }; }
});
ipcMain.handle('record-usage', async (_, raw, usage) => {
  try { getConsumptionStore().record(usageConnection(raw), usage); return { success: true }; }
  catch { return { success: false, error: 'Não foi possível salvar o consumo local.' }; }
});

ipcMain.handle('load-store', async (event) => {
  if (!mainSender(event)) return null;
  try {
    const file = storePath();
    if (!existsSync(file)) { setComputerPermission(false); return null; }
    const data = restoreConsumptionKeys(JSON.parse(readFileSync(file, 'utf-8')), consumptionCipher);
    setComputerPermission(data?.settings?.computerUse === true);
    return data;
  } catch (err) {
    setComputerPermission(false);
    return null;
  }
});

ipcMain.handle('save-store', async (event, data) => {
  if (!mainSender(event)) return { success: false, error: 'Untrusted application window.' };
  if (data?.settings?.computerUse !== true) setComputerPermission(false);
  try {
    writeFileSync(storePath(), JSON.stringify(protectConsumptionKeys(data, consumptionCipher), null, 2), 'utf-8');
    setComputerPermission(data?.settings?.computerUse === true);
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// Atualiza o título da janela (ex.: "Pofu Code Studio — pensando…")
ipcMain.on('set-title', (event, title) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && typeof title === 'string' && title.trim()) win.setTitle(title);
});

// Notificação do sistema para chamar a atenção (ex.: o agente fez uma pergunta e o
// app está em segundo plano). Clique restaura/foca a janela e avisa o renderer.
ipcMain.on('notify', (event, title, body) => {
  if (!mainSender(event) || !Notification.isSupported()) return;
  try {
    const n = new Notification({
      title: typeof title === 'string' && title ? title : packageJson.productName,
      body: typeof body === 'string' ? body : ''
    });
    n.on('click', () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show(); mainWindow.focus();
      mainWindow.webContents.send('notify-click');
    });
    n.show();
  } catch { /* sem serviço de notificações: a pergunta continua visível no app */ }
});

// ==========================================================================
//  Busca na web (DuckDuckGo, sem chave de API) + leitura de páginas
// ==========================================================================
const WEB_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
// Cabeçalhos "de navegador" reduzem os bloqueios anti-bot do DuckDuckGo
const WEB_HEADERS = {
  'User-Agent': WEB_UA,
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
  'Referer': 'https://duckduckgo.com/',
  'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Site': 'same-origin'
};
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// O Electron não cancela executeJavaScript nem capturePage. Numa página com a thread presa
// (laço infinito, script que espera algo que nunca chega) eles
// nunca resolvem, e o tool call do agente ficava pendurado: o Parar não alcança uma chamada
// IPC pendente, e a saída era fechar o app. Estourado o prazo, quem chamou segue em frente e
// o finally de quem abriu a janela a destrói.
// O teste de integração encurta os prazos pelo ambiente: esperar os valores reais em cada
// cenário de página travada tornaria a suíte inviável.
const prazoDe = (nome: string, padrao: number) => Number(process.env[nome]) || padrao;

function comPrazo<T>(promessa: Promise<T>, ms: number, motivo: string): Promise<T> {
  let timer;
  const estouro = new Promise<never>((_, rejeita) => { timer = setTimeout(() => rejeita(new Error(motivo)), ms); });
  return Promise.race([promessa, estouro]).finally(() => clearTimeout(timer));
}

function decodeEntities(s) {
  return String(s)
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#x27;/gi, "'")
    .replace(/&#x2F;/gi, '/').replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
}
function stripTags(s) { return String(s).replace(/<[^>]*>/g, ''); }

// Extrai a URL real do redirecionador do DuckDuckGo (//duckduckgo.com/l/?uddg=...)
function ddgRealUrl(href) {
  const m = href.match(/[?&]uddg=([^&]+)/);
  if (m) { try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; } }
  if (href.startsWith('//')) return 'https:' + href;
  return href;
}

// --------------------------------------------------------------------------
//  Janela oculta reutilizável (busca e leitura de páginas)
// --------------------------------------------------------------------------
// Buscadores devolvem 202/403 para requisição HTTP crua mas respondem normalmente a um
// navegador de verdade — que é o que o Electron já tem. Esta função abre uma janela
// invisível, roda um extrator no DOM e SEMPRE fecha a janela.
async function comJanelaOculta(url, opts, extrator) {
  const timeoutMs = clamp(opts.timeoutMs || 15000, 1000, 60000);
  let win: BrowserWindow = null;
  try {
    win = new BrowserWindow({
      width: opts.width || 1280, height: opts.height || 900, show: false, skipTaskbar: true,
      webPreferences: {
        offscreen: true, nodeIntegration: false, contextIsolation: true, sandbox: true,
        backgroundThrottling: false, partition: opts.partition || 'janela-oculta',
        disableDialogs: true // ver capture-page: alert() abre diálogo nativo e prende a página
      }
    });
    // loadURL só resolve no did-finish-load: numa página que nunca termina de carregar
    // (anúncio pendurado, websocket aberto) ele fica preso PARA SEMPRE e o tool call do
    // agente nunca retorna. O limite de tempo é obrigatório, não um refinamento.
    let expirou = false;
    await Promise.race([
      win.webContents.loadURL(url).catch(e => { if (!/ERR_ABORTED/.test(String(e.message || e))) throw e; }),
      sleep(timeoutMs).then(() => { expirou = true; })
    ]);
    if (expirou && win.webContents.isLoading()) win.webContents.stop(); // usa o que já renderizou
    if (opts.waitMs) await sleep(opts.waitMs);
    return await comPrazo(win.webContents.executeJavaScript(extrator, true), 10000,
      `The page at ${url} did not respond to text extraction within 10 s (its scripts may be stuck).`);
  } finally {
    if (win && !win.isDestroyed()) win.destroy();
  }
}

// Extrai resultados do HTML do DuckDuckGo já renderizado. Tenta primeiro as classes
// oficiais e cai para uma varredura genérica de âncoras — as classes mudam de tempos em
// tempos e uma busca que "para de achar resultado" é pior que uma imprecisa.
const EXTRATOR_DDG = `(() => {
  const limpa = (s) => (s || '').replace(/\\s+/g, ' ').trim();
  const out = [];
  for (const bloco of document.querySelectorAll('.result, .web-result')) {
    const a = bloco.querySelector('a.result__a, h2 a, a[href]');
    if (!a) continue;
    const snip = bloco.querySelector('.result__snippet');
    const titulo = limpa(a.innerText);
    if (!titulo) continue;
    out.push({ title: titulo, url: a.href, snippet: limpa(snip ? snip.innerText : '') });
  }
  if (out.length) return out;

  // Sem as classes conhecidas: qualquer âncora externa com texto vira candidata.
  const vistos = new Set();
  for (const a of document.querySelectorAll('a[href]')) {
    if (!/^https?:/.test(a.href)) continue;
    const titulo = limpa(a.innerText);
    if (titulo.length < 15 || vistos.has(a.href)) continue;
    vistos.add(a.href);
    let bloco = a, desc = '';
    for (let i = 0; i < 4 && bloco; i++) {
      bloco = bloco.parentElement;
      if (!bloco) break;
      const t = limpa((bloco.innerText || '').replace(titulo, ''));
      if (t.length > 60) { desc = t.slice(0, 300); break; }
    }
    out.push({ title: titulo.slice(0, 160), url: a.href, snippet: desc });
  }
  return out;
})()`;

// Caminho principal: DuckDuckGo dentro do navegador oculto.
async function buscaNoNavegador(query, max) {
  try {
    const url = 'https://html.duckduckgo.com/html/?q=' + encodeURIComponent(query) + '&kl=br-pt';
    const brutos = await comJanelaOculta(url, { timeoutMs: 15000, waitMs: 900, partition: 'busca' }, EXTRATOR_DDG);
    if (!Array.isArray(brutos)) return null;
    const results = brutos
      .map(r => ({ title: r.title, url: ddgRealUrl(r.url), snippet: r.snippet }))
      // o próprio DDG aparece entre as âncoras (menu, configurações) e não é resultado
      .filter(r => r.url && !/duckduckgo\.com\/(?!l\/)/.test(r.url))
      .slice(0, max);
    return results.length ? results : null;
  } catch (e) {
    return null;
  }
}

// Fallback com transporte diferente: o Brave responde bem a HTTP com cabeçalho de
// navegador (e falha dentro da janela oculta) — os dois se cobrem justamente por errarem
// de formas diferentes.
async function buscaBrave(query, max) {
  try {
    const resp = await fetch('https://search.brave.com/search?q=' + encodeURIComponent(query),
      { headers: WEB_HEADERS, signal: AbortSignal.timeout(15000) });
    if (!resp.ok) return null;
    const html = await resp.text();
    const results = [];
    const vistos = new Set();
    // Cada resultado é uma âncora para fora do domínio, seguida de um trecho de descrição
    const re = /<a[^>]+href="(https?:\/\/[^"]+)"[^>]*>([\s\S]{0,400}?)<\/a>/g;
    let m;
    while ((m = re.exec(html)) !== null && results.length < max) {
      const url = decodeEntities(m[1]);
      if (/brave\.com|search\.brave|\.css|\.js$|\.svg|\.png/i.test(url)) continue;
      const titulo = decodeEntities(stripTags(m[2])).replace(/\s+/g, ' ').trim();
      if (titulo.length < 15 || vistos.has(url)) continue;
      vistos.add(url);
      results.push({ title: titulo.slice(0, 160), url, snippet: '' });
    }
    return results.length ? results : null;
  } catch (e) {
    return null;
  }
}

// Última linha de defesa para pergunta factual: a API da Wikipédia não bloqueia robô.
// Não substitui uma busca web, mas é melhor que devolver "não consegui" ao agente.
async function buscaWikipedia(query, max) {
  for (const lang of ['pt', 'en']) {
    try {
      const url = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=` +
        encodeURIComponent(query) + '&format=json&srlimit=' + max + '&origin=*';
      const resp = await fetch(url, { headers: { 'User-Agent': WEB_UA }, signal: AbortSignal.timeout(12000) });
      if (!resp.ok) continue;
      const j = await resp.json();
      const hits = (j.query && j.query.search) || [];
      if (!hits.length) continue;
      return hits.map(h => ({
        title: h.title,
        url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(h.title.replace(/ /g, '_'))}`,
        snippet: decodeEntities(stripTags(h.snippet || ''))
      }));
    } catch (e) { /* tenta o próximo idioma */ }
  }
  return null;
}


// Renderiza a página com JavaScript executado. É o `renderHtml` que o módulo de busca
// usa quando o fetch traz só a casca de um site que monta o conteúdo no cliente.
async function renderizaHtml(url) {
  try {
    return await comJanelaOculta(url, { timeoutMs: 15000, waitMs: 1200, partition: 'leitura' },
      'document.documentElement.outerHTML');
  } catch (e) {
    return null;
  }
}

// Instância única: ela guarda o cache por consulta e o cooldown por provedor, que só
// servem para alguma coisa se sobreviverem entre as buscas da sessão.
let buscador = null;
function getBuscador() {
  if (buscador) return buscador;
  buscador = new WebSearch({
    language: 'pt-BR',
    resultLimit: 8,
    pagesToFetch: 0,      // A leitura com evidências agora pertence ao WebResearch.
    pageCharLimit: 2500,
    searchTimeoutMs: 8000, // scraper bloqueado deve desistir rápido e ceder a vez ao próximo
    logger: (nivel, msg) => { if (nivel !== 'info') console.log('[busca]', msg); },
    renderHtml: renderizaHtml,
    // Provedores que dependem do Electron entram aqui, no fim da cascata. Medido nesta
    // máquina: por fetch, DuckDuckGo e Startpage devolvem 202 e o Bing cai num muro de
    // consentimento — mas o MESMO DuckDuckGo responde normalmente dentro de um navegador
    // de verdade. Os dois transportes falham por motivos diferentes, então se cobrem.
    extraProviders: [
      { name: 'ddg-navegador', run: async (q) => (await buscaNoNavegador(q, 10)) || [] },
      { name: 'brave-http', run: async (q) => (await buscaBrave(q, 10)) || [] },
      { name: 'wikipedia', run: async (q) => (await buscaWikipedia(q, 5)) || [] }
    ]
  });
  return buscador;
}

const pesquisaWeb = new WebResearch({ fallback: query => getBuscador().search(query), renderHtml: renderizaHtml });

ipcMain.handle('web-search', async (event, query, maxResults = 5) => {
  const max = clamp(maxResults || 5, 1, 10);
  if (!String(query || '').trim()) return { success: false, error: 'Search query must not be empty.' };
  try {
    return await pesquisaWeb.search(String(query || ''), max);
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// ==========================================================================
//  Validação de aplicações: requisição HTTP e captura visual de página
// ==========================================================================
const clamp = (v, min, max) => Math.min(Math.max(Number(v) || min, min), max);

// Chamada HTTP estruturada (status, headers e corpo separados). É o que o agente usa
// para validar uma API que ele mesmo subiu: melhor que `curl` no execute_command
// porque não passa pelo modal de confirmação nem depende de curl estar instalado.
ipcMain.handle('http-request', async (event, url, opts = {}) => {
  const started = Date.now();
  try {
    const init: RequestInit = {
      method: (opts.method || 'GET').toUpperCase(),
      headers: opts.headers && typeof opts.headers === 'object' ? { ...opts.headers } : {},
      redirect: 'follow',
      signal: AbortSignal.timeout(clamp(opts.timeoutMs || 15000, 500, 120000))
    };
    if (opts.body != null && init.method !== 'GET' && init.method !== 'HEAD') {
      const corpo = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
      init.body = corpo;
      // Sem content-type explícito o servidor recebe o JSON como texto e devolve 400/415,
      // e o agente perde turnos depurando um erro que é da própria chamada.
      const cabecalhos = init.headers as Record<string, string>;
      const hasCt = Object.keys(cabecalhos).some(h => h.toLowerCase() === 'content-type');
      if (!hasCt && /^\s*[[{]/.test(corpo)) cabecalhos['Content-Type'] = 'application/json';
    }

    const resp = await fetch(url, init);
    const body = await resp.text();
    const headers = {};
    resp.headers.forEach((v, k) => { headers[k] = v; });
    return {
      success: true, url, status: resp.status, statusText: resp.statusText,
      ok: resp.ok, ms: Date.now() - started, headers,
      body,
      bodyBytes: Buffer.byteLength(body, 'utf8')
    };
  } catch (err) {
    const msg = String(err.message || err);
    // O erro de conexão recusada é o caso mais comum (servidor não subiu); dizer isso
    // direto evita que o modelo trate como bug da aplicação e saia editando código.
    const hint = /ECONNREFUSED|fetch failed|refused/i.test(msg)
      ? 'Nothing is listening on that port. Start the server with execute_command (it goes to the background) and check the logs with read_process_output before trying again.'
      : (/timed out|aborted|TimeoutError/i.test(msg) ? 'The request timed out — the server may be hung or slow.' : undefined);
    return { success: false, url, error: msg, hint, ms: Date.now() - started };
  }
});

// Ficam no diretório de dados (e não em /tmp) para sobreviverem à reabertura de um
// chat antigo; a poda evita crescimento sem fim.
// Vale para todos os chats juntos e precisa de folga sobre a janela de visão: imagem apagada do
// disco some do payload ao reabrir a conversa, e do histórico na tela.
const SHOTS_KEEP = 240;
function shotsDir() {
  const dir = join(app.getPath('userData'), 'screenshots');
  mkdirSync(dir, { recursive: true });
  return dir;
}
function pruneShots() {
  try {
    const dir = shotsDir();
    const files = readdirSync(dir).filter(f => f.endsWith('.png'))
      .map(f => ({ f, t: statSync(join(dir, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const { f } of files.slice(SHOTS_KEEP)) { try { unlinkSync(join(dir, f)); } catch (e) { } }
  } catch (e) { /* poda é best-effort */ }
}

// Os bytes que o modelo recebe. Quem grava e quem relê do disco passam por aqui, para a mesma imagem
// sair igual antes e depois de reabrir o chat.
function dataUrlParaModelo(image: Electron.NativeImage, png = image.toPNG()) {
  return png.length <= IMAGEM_PNG_MAX_BYTES ? 'data:image/png;base64,' + png.toString('base64') : 'data:image/jpeg;base64,' + image.toJPEG(90).toString('base64');
}

// Um print de 1920px vira muitos tokens de visão sem informação extra; 1024 mantém
// texto de UI legível.
const SHOT_MODEL_WIDTH = 1024;

let desktopComputer: DesktopComputer;
function getDesktopComputer() {
  return desktopComputer ||= new DesktopComputer({
    platform: process.platform,
    primaryDisplay: () => String(screen.getPrimaryDisplay().id),
    displays: () => screen.getAllDisplays().map(display => ({
      id: String(display.id), label: display.label || `Display ${display.id}`,
      bounds: display.bounds, scaleFactor: display.scaleFactor, rotation: display.rotation,
      physicalBounds: isWindows ? screen.dipToScreenRect(null, display.bounds) : {
        x: display.bounds.x, y: display.bounds.y,
        width: Math.round(display.bounds.width * display.scaleFactor), height: Math.round(display.bounds.height * display.scaleFactor)
      }
    })),
    sources: () => desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: COMPUTER_IMAGE_MAX_SIDE, height: COMPUTER_IMAGE_MAX_SIDE }, fetchWindowIcons: false }),
    windowSources: size => desktopCapturer.getSources({ types: ['window'], thumbnailSize: size, fetchWindowIcons: false }),
    // Inclui os que já saíram: o "start" do cmd.exe termina na hora, e o Windows guarda o PID
    // do pai mesmo depois que ele morre — é por ele que a janela do programa é reconhecida.
    ownPids: () => [...procs.keys()],
    save: (png, id) => { const file = join(shotsDir(), `screen-${id}.png`); writeFileSync(file, png); pruneShots(); return file; },
    input: windowsComputer
  });
}
ipcMain.handle('capture-screen', (event, opts) => mainSender(event)
  ? getDesktopComputer().capture(opts) : { success: false, error: 'Untrusted application window.' });
ipcMain.handle('computer-action', (event, args) => mainSender(event)
  ? getDesktopComputer().action(args) : { success: false, error: 'Untrusted application window.' });
ipcMain.handle('cancel-computer', (event) => {
  if (!mainSender(event)) return { success: false, error: 'Untrusted application window.' };
  getDesktopComputer().cancel();
  return { success: true };
});
ipcMain.handle('view-image', (event, filePath, opts) => {
  if (!mainSender(event)) return { success: false, error: 'Untrusted application window.' };
  let fd: number;
  try {
    if (typeof filePath !== 'string' || !filePath || typeof opts?.workspace !== 'string' || !opts.workspace)
      throw new Error('view_image requires a file path and an active workspace.');
    const root = realpathSync(opts.workspace), target = realpathSync(resolve(root, filePath));
    const rel = relative(root, target);
    if (isAbsolute(rel) || rel === '..' || rel.startsWith('..\\') || rel.startsWith('../')) throw new Error('The image must be inside the active workspace, including its symlink target.');
    fd = openSync(target, 'r');
    const info = fstatSync(fd);
    if (!info.isFile() || info.size < 1 || info.size > 25 * 1024 * 1024) throw new Error('The image must be a non-empty file no larger than 25 MiB.');
    const bytes = Buffer.alloc(info.size);
    let offset = 0;
    while (offset < bytes.length) { const count = readSync(fd, bytes, offset, bytes.length - offset, offset); if (!count) break; offset += count; }
    if (offset !== bytes.length) throw new Error('The image changed while being read. Retry view_image.');
    return { success: true, ...gravaImagemParaModelo(bytes, 'image', referenciaGuardada(opts.referencia)) };
  } catch (error) { return { success: false, error: String(error?.message || error) }; }
  finally { if (fd !== undefined) closeSync(fd); }
});

// Só cópia que o próprio app gravou: o caminho vem do renderer.
function referenciaGuardada(caminho: unknown) {
  if (typeof caminho !== 'string' || dirname(resolve(caminho)) !== resolve(shotsDir()) || !existsSync(caminho)) return null;
  const image = nativeImage.createFromPath(caminho);
  return image.isEmpty() ? null : image;
}

// O modelo comparava o render com uma referência vista 60 mensagens antes e entregou um boneco com os
// olhos atrás do bico como pronto. Na mesma imagem e na mesma altura, a peça errada aparece ao lado da certa.
function ladoALado(esquerda: Electron.NativeImage, direita: Electron.NativeImage) {
  const vao = 12, a = esquerda.getSize(), b = direita.getSize();
  const altura = Math.max(1, Math.round(Math.min(a.height, b.height, (COMPUTER_IMAGE_MAX_SIDE - vao) / (a.width / a.height + b.width / b.height))));
  const [e, d] = [esquerda, direita].map(im => im.resize({ height: altura, width: Math.max(1, Math.round(im.getSize().width * altura / im.getSize().height)) }));
  const we = e.getSize().width, wd = d.getSize().width, W = we + vao + wd, be = e.toBitmap(), bd = d.toBitmap();
  const buf = Buffer.alloc(W * altura * 4, 255);
  for (let y = 0; y < altura; y++) {
    be.copy(buf, y * W * 4, y * we * 4, (y + 1) * we * 4);
    bd.copy(buf, (y * W + we + vao) * 4, y * wd * 4, (y + 1) * wd * 4);
  }
  return nativeImage.createFromBitmap(buf, { width: W, height: altura });
}

function semTransparencia(image: Electron.NativeImage) {
  const pixels = image.toBitmap(), { mudou, avisar } = achataTransparencia(pixels);
  return { image: mudou ? nativeImage.createFromBitmap(pixels, image.getSize()) : image, avisar };
}

// Imagem que chega de fora (arquivo do projeto, resultado de ferramenta MCP) vira o PNG que
// segue como pixels: gravado em screenshots/, de onde o hydrateShots relê ao reabrir o chat.
function gravaImagemParaModelo(bytes: Buffer, prefixo: string, referencia: Electron.NativeImage | null = null) {
  if (!tipoDaImagem(bytes)) throw new Error('Unsupported image format. Use PNG, JPEG, GIF, BMP or WebP.');
  let image = nativeImage.createFromBuffer(bytes);
  if (image.isEmpty()) throw new Error('The file could not be decoded as an image.');
  const size = image.getSize(), scale = Math.min(1, COMPUTER_IMAGE_MAX_SIDE / Math.max(size.width, size.height));
  if (scale < 1) image = image.resize({ width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)) });
  const achatada = semTransparencia(image);
  image = referencia ? ladoALado(referencia, achatada.image) : achatada.image;
  const png = image.toPNG(), path = join(shotsDir(), `${prefixo}-${randomUUID()}.png`);
  writeFileSync(path, png); pruneShots();
  return { path, ladoALado: !!referencia, transparente: achatada.avisar, dataUrl: dataUrlParaModelo(image, png), ...image.getSize(), original_width: size.width, original_height: size.height };
}

// O histórico guarda uma imagem por resultado de ferramenta, então só a primeira que decodifica
// vira print; as outras seguem descritas no texto.
function imagemDoResultadoMcp(r) {
  for (const [indice, c] of (r?.content || []).entries()) {
    if (c?.type !== 'image' || typeof c.data !== 'string') continue;
    try {
      const { path, dataUrl, width, height } = gravaImagemParaModelo(Buffer.from(c.data, 'base64'), 'mcp');
      return { indice, image: { path, dataUrl, width, height } };
    } catch { /* não decodifica: fica só descrita, como antes */ }
  }
  return null;
}

// Rede de cada captura, pelo id do webContents. O webRequest aceita UM ouvinte por evento em
// cada sessão: registrado a cada captura, como era, duas capturas simultâneas (subagentes)
// trocavam o ouvinte uma da outra e a primeira perdia o status e as falhas de rede.
interface RedeDaCaptura {
  pendentes: Map<number, string>;
  ultimaAtividade: number;
  httpStatus: number | null;
  netErrors: { url: string; error: string }[];
}
const redesDeCaptura = new Map<number, RedeDaCaptura>();
let sessaoCaptura: Electron.Session = null;
function sessaoDeCaptura() {
  if (sessaoCaptura) return sessaoCaptura;
  sessaoCaptura = session.fromPartition('capture-session'); // isolada: não mistura cookies/cache com o app
  const wr = sessaoCaptura.webRequest;
  const termina = d => {
    const rede = redesDeCaptura.get(d.webContentsId);
    if (rede) { rede.pendentes.delete(d.id); rede.ultimaAtividade = Date.now(); }
    return rede;
  };
  // O WebSocket do HMR (Vite, webpack) e um stream SSE ficam abertos para sempre: contados
  // como pendentes, nenhuma página de servidor de desenvolvimento assentaria.
  wr.onSendHeaders(d => {
    const rede = redesDeCaptura.get(d.webContentsId);
    if (!rede || d.resourceType === 'webSocket') return;
    rede.pendentes.set(d.id, d.url);
    rede.ultimaAtividade = Date.now();
  });
  wr.onResponseStarted(d => {
    const tipo = Object.entries(d.responseHeaders || {}).find(([nome]) => nome.toLowerCase() === 'content-type')?.[1];
    if (/text\/event-stream/i.test(String(tipo))) termina(d);
  });
  wr.onCompleted(d => {
    const rede = termina(d);
    if (!rede) return;
    if (d.resourceType === 'mainFrame' && rede.httpStatus == null) rede.httpStatus = d.statusCode;
    if (d.statusCode >= 400 && rede.netErrors.length < 30) rede.netErrors.push({ url: String(d.url).slice(0, 200), error: `HTTP ${d.statusCode}` });
  });
  wr.onErrorOccurred(termina);
  return sessaoCaptura;
}

// Sonda de atividade, chamada a cada 100 ms até a página assentar. O estado mora na própria
// página, então uma recarga recomeça a contagem. Canvas não gera mutação de DOM: o gráfico
// (o Chart.js anima por 1 s) é comparado por uma miniatura de 16 px. Animação infinita
// (spinner) fica de fora, senão página com spinner nunca assentaria — mas um "Loading..."
// visível segura a captura, porque era exatamente esse o print errado.
const SONDA_DE_ATIVIDADE = `(() => {
  let s = window.__pofuCaptura;
  if (!s) {
    s = window.__pofuCaptura = { mudou: Date.now(), telas: '', laco: 0, rafs: 0, rafsVistos: 0, mini: document.createElement('canvas') };
    // O laço do jogo pede um quadro novo a cada quadro e chama o rAF pelo nome global toda vez:
    // trocado agora, já conta os próximos pedidos.
    const raf = window.requestAnimationFrame;
    window.requestAnimationFrame = function (cb) { s.rafs++; return raf.call(window, cb); };
    s.mini.width = s.mini.height = 16;
    new MutationObserver(() => { s.mudou = Date.now(); })
      .observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  }
  const visivel = el => el.checkVisibility ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : el.getClientRects().length > 0;
  const ctx = s.mini.getContext('2d', { willReadFrequently: true });
  const telas = [...document.querySelectorAll('canvas')].filter(visivel).slice(0, 6).map(c => {
    try { ctx.clearRect(0, 0, 16, 16); ctx.drawImage(c, 0, 0, 16, 16); return ctx.getImageData(0, 0, 16, 16).data.join(','); } catch { return ''; }
  }).join('|');
  const animacoes = document.getAnimations().filter(a => a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming().endTime)).length;
  // laco: desde quando, em TODA sonda, houve pedido de quadro ou o canvas mudou (jogo,
  // animação contínua). Pixel sozinho não basta: o jogo parado na largada redesenha igual.
  const pediuQuadro = s.rafs !== s.rafsVistos;
  s.rafsVistos = s.rafs;
  if (pediuQuadro || telas !== s.telas) s.laco ||= Date.now(); else s.laco = 0;
  if (telas !== s.telas || animacoes || document.fonts?.status === 'loading') { s.telas = telas; s.mudou = Date.now(); }
  let carregando = [...document.querySelectorAll('[aria-busy="true"]')].some(visivel) ? 'aria-busy' : '';
  if (!carregando && document.body) {
    const textos = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n; !carregando && (n = textos.nextNode());) {
      const t = n.data.trim();
      if (t.length < 20 && /^(loading|carregando|cargando)\\b/i.test(t) && n.parentElement && visivel(n.parentElement)) carregando = t;
    }
  }
  return { paradaHa: Date.now() - s.mudou, animacoes, carregando, laco: s.laco ? Date.now() - s.laco : 0 };
})()`;

// Quadros dos steps numa imagem só, em duas colunas, com o número de cada um no canto: vão ao
// modelo como UM anexo (a janela de visão conta imagens) e ele pode citar "quadro 3".
const DIGITOS = ['111101101101111', '010110010010111', '111001111100111', '111001111001111', '101101111001001',
  '111100111001111', '111100111101111', '111001001001001', '111101111101111', '111101111001111'];
function montaGrade(imagens: Electron.NativeImage[]): Electron.NativeImage {
  const celulas = imagens.map(im => im.getSize().width > 640 ? im.resize({ width: 640 }) : im);
  const w = Math.max(...celulas.map(c => c.getSize().width)), h = Math.max(...celulas.map(c => c.getSize().height));
  const colunas = celulas.length > 1 ? 2 : 1, linhas = Math.ceil(celulas.length / colunas), vao = 6;
  const W = colunas * w + (colunas - 1) * vao, H = linhas * h + (linhas - 1) * vao;
  const buf = Buffer.alloc(W * H * 4, 0x50);
  const pinta = (x: number, y: number, cor: number) => { const o = (y * W + x) * 4; buf[o] = buf[o + 1] = buf[o + 2] = cor; buf[o + 3] = 255; };
  celulas.forEach((c, i) => {
    const { width: cw, height: ch } = c.getSize(), bmp = c.toBitmap();
    const ox = (i % colunas) * (w + vao), oy = Math.floor(i / colunas) * (h + vao);
    for (let y = 0; y < ch; y++) bmp.copy(buf, ((oy + y) * W + ox) * 4, y * cw * 4, (y + 1) * cw * 4);
    const texto = String(i + 1), e = 4;
    for (let y = 0; y < 5 * e + 8; y++) for (let x = 0; x < texto.length * 4 * e + 8; x++) pinta(ox + x, oy + y, 0);
    [...texto].forEach((d, k) => {
      for (let p = 0; p < 15; p++) if (DIGITOS[+d][p] === '1')
        for (let dy = 0; dy < e; dy++) for (let dx = 0; dx < e; dx++) pinta(ox + 4 + k * 4 * e + (p % 3) * e + dx, oy + 4 + Math.floor(p / 3) * e + dy, 255);
    });
  });
  return nativeImage.createFromBitmap(buf, { width: W, height: H });
}

// Prepara o print de página inteira. Painel com rolagem INTERNA (html/body a 100% e um <main>
// com overflow:auto) não tem documento para medir, e o print saía só com a primeira dobra: a
// maior área de rolagem é desenrolada junto com os ancestrais. Depois a página é percorrida
// até o fim, para o IntersectionObserver revelar as seções e as imagens lazy carregarem.
const PREPARA_PAGINA_INTEIRA = `(async (teto) => {
  const espera = ms => new Promise(r => setTimeout(r, ms));
  const raiz = document.scrollingElement || document.documentElement;
  let desenrolada = null;
  if (raiz.scrollHeight <= innerHeight + 2 && document.body) {
    let alvo = null, area = 0;
    for (const el of document.body.querySelectorAll('*')) {
      if (el.scrollHeight <= el.clientHeight + 20 || !/(auto|scroll|overlay)/.test(getComputedStyle(el).overflowY)) continue;
      if (el.clientWidth * el.clientHeight > area) { area = el.clientWidth * el.clientHeight; alvo = el; }
    }
    if (alvo && area >= innerWidth * innerHeight / 4) {
      const classes = typeof alvo.className === 'string' ? alvo.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2) : [];
      desenrolada = alvo.tagName.toLowerCase() + (alvo.id ? '#' + alvo.id : '') + classes.map(c => '.' + c).join('');
      for (let el = alvo; el; el = el.parentElement) {
        const posicao = getComputedStyle(el).position;
        el.style.setProperty('overflow', 'visible', 'important');
        el.style.setProperty('height', 'auto', 'important');
        el.style.setProperty('max-height', 'none', 'important');
        // fixed não entra na altura do documento; absolute entra, e no topo fica no mesmo lugar
        if (posicao === 'fixed') el.style.setProperty('position', 'absolute', 'important');
        if (posicao === 'fixed' || posicao === 'absolute') el.style.setProperty('bottom', 'auto', 'important');
      }
    }
  }
  const passo = Math.max(200, Math.floor(innerHeight * 0.8));
  for (let y = passo; y < Math.min(raiz.scrollHeight, teto); y += passo) {
    scrollTo({ top: y, behavior: 'instant' });
    await espera(60);
  }
  scrollTo({ top: 0, behavior: 'instant' });
  return desenrolada;
})`;

// O print além da janela mantém cada elemento fixed onde ele está na primeira tela: o fundo
// fixo (gradiente no body::before, canvas de partículas) cobria só os primeiros 800 px e o
// resto saía branco, como se o fundo estivesse quebrado. O fundo passa a cobrir a página toda
// e a barra presa embaixo (cookies, navegação) vai para o fim, onde o usuário a veria.
const FIXOS_NA_PAGINA_INTEIRA = `((altura) => {
  const fixa = (s, topo, alto) => {
    s.setProperty('position', 'absolute', 'important');
    s.setProperty('top', topo + 'px', 'important');
    s.setProperty('bottom', 'auto', 'important');
    if (alto) s.setProperty('height', alto + 'px', 'important');
  };
  const regras = [];
  for (const el of [document.documentElement, ...document.querySelectorAll('body, body *')]) {
    const posicao = getComputedStyle(el).position;
    if (posicao === 'fixed') {
      const r = el.getBoundingClientRect();
      // Largura não entra na conta: a barra lateral fixa (dashboard) parava nos primeiros
      // 800 px e o resto da coluna saía vazio, como se o menu tivesse sido cortado (medido).
      if (r.top <= 1 && r.height >= innerHeight - 1) fixa(el.style, 0, altura);
      else if (r.top > innerHeight / 2) fixa(el.style, altura - (innerHeight - r.top));
    } else if (posicao === 'sticky' && el.parentElement) {
      // A lateral sticky de 100vh tem o mesmo defeito, mas está no fluxo: cresce até o fim do pai.
      const r = el.getBoundingClientRect(), fim = el.parentElement.getBoundingClientRect().bottom;
      if (r.height >= innerHeight - 1 && r.width < innerWidth - 1 && fim - r.top > r.height + 1) {
        el.style.setProperty('box-sizing', 'border-box', 'important');
        el.style.setProperty('max-height', 'none', 'important');
        el.style.setProperty('height', (fim - r.top) + 'px', 'important');
      }
    }
    for (const pseudo of ['before', 'after']) {
      const p = getComputedStyle(el, '::' + pseudo);
      if (p.position !== 'fixed' || parseFloat(p.height) < innerHeight - 1 || parseFloat(p.width) < innerWidth - 1) continue;
      el.setAttribute('data-pofu-fundo-' + pseudo, '');
      regras.push('[data-pofu-fundo-' + pseudo + ']::' + pseudo + '{position:absolute!important;top:0!important;bottom:auto!important;height:' + altura + 'px!important}');
    }
  }
  if (regras.length) document.head.appendChild(Object.assign(document.createElement('style'), { textContent: regras.join('') }));
})`;

// Prepara o recorte e devolve o retângulo do elemento em coordenadas do documento. O print além
// da janela desenha o que está NAQUELE ponto do documento, não o elemento: medido em prints
// reais, a mensagem de um chat (dentro de um log com rolagem própria e mais alta que ele) saía
// com o cabeçalho da página por cima e sem o próprio começo. Três casos, na ordem:
// (1) área de rolagem que não mostra o elemento inteiro é desenrolada com os ancestrais;
// (2) o que continua cortado de propósito (overflow hidden: carrossel) reduz o recorte ao
//     visível, com aviso; (3) barra fixa/sticky presa no topo ou embaixo que ficou por cima de um
//     elemento maior que a janela é escondida. Overlay grande (modal, backdrop) fica: ali a
//     sobreposição é o que o usuário vê.
const PREPARA_RECORTE = `((seletor) => {
  const todos = document.querySelectorAll(seletor), el = todos[0];
  if (!el) return null;
  const notas = [];
  const nome = e => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') +
    (typeof e.className === 'string' ? e.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2).map(c => '.' + c).join('') : '');
  const centra = () => el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const caixa = a => { const r = a.getBoundingClientRect(); return { left: r.left + a.clientLeft, top: r.top + a.clientTop, right: r.left + a.clientLeft + a.clientWidth, bottom: r.top + a.clientTop + a.clientHeight }; };
  const fora = (r, c) => r.left < c.left - 1 || r.top < c.top - 1 || r.right > c.right + 1 || r.bottom > c.bottom + 1;
  centra();
  let externo = null;
  for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
    if (a === document.body && document.scrollingElement !== a && getComputedStyle(document.documentElement).overflowY === 'visible') continue;
    const s = getComputedStyle(a);
    const rola = (/(auto|scroll|overlay)/.test(s.overflowY) && a.scrollHeight > a.clientHeight + 1) || (/(auto|scroll|overlay)/.test(s.overflowX) && a.scrollWidth > a.clientWidth + 1);
    if (rola && fora(el.getBoundingClientRect(), caixa(a))) externo = a;
  }
  if (externo) {
    for (let a = externo; a; a = a.parentElement) {
      const posicao = getComputedStyle(a).position;
      a.style.setProperty('overflow', 'visible', 'important');
      a.style.setProperty('height', 'auto', 'important');
      a.style.setProperty('max-height', 'none', 'important');
      if (posicao === 'fixed') a.style.setProperty('position', 'absolute', 'important');
      if (posicao === 'fixed' || posicao === 'absolute') a.style.setProperty('bottom', 'auto', 'important');
    }
    notas.push('The element is larger than its scroll area (' + nome(externo) + '); that area was expanded so the crop shows all of it.');
    centra();
  }
  let r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return null;
  let v = { left: r.left, top: r.top, right: r.right, bottom: r.bottom }, cortador = null;
  for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
    const s = getComputedStyle(a);
    if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
    if (a === document.body && document.scrollingElement !== a && getComputedStyle(document.documentElement).overflowY === 'visible') continue;
    const c = caixa(a);
    if (fora(v, c)) cortador = cortador || a;
    v = { left: Math.max(v.left, c.left), top: Math.max(v.top, c.top), right: Math.min(v.right, c.right), bottom: Math.min(v.bottom, c.bottom) };
  }
  if (cortador && v.right - v.left >= 1 && v.bottom - v.top >= 1) {
    notas.push('Part of the element is hidden by ' + nome(cortador) + ' (overflow); the crop shows only the visible ' + Math.round(v.right - v.left) + 'x' + Math.round(v.bottom - v.top) + ' px of its ' + Math.round(r.width) + 'x' + Math.round(r.height) + ' px.');
  } else v = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  const barras = [];
  for (const b of document.querySelectorAll('body *')) {
    if (b === el || b.contains(el) || el.contains(b)) continue;
    const posicao = getComputedStyle(b).position;
    if (posicao !== 'fixed' && posicao !== 'sticky') continue;
    const q = b.getBoundingClientRect();
    if (q.height < 1 || q.height >= innerHeight / 2 || (q.top > 1 && q.bottom < innerHeight - 1)) continue;
    if (q.left < v.right && q.right > v.left && q.top < v.bottom && q.bottom > v.top) barras.push(b);
  }
  for (const b of barras) b.style.setProperty('visibility', 'hidden', 'important');
  if (barras.length) notas.push('Hidden for this crop because it was pinned over the element: ' + barras.slice(0, 3).map(nome).join(', ') + '.');
  if (todos.length > 1) notas.push('The selector matches ' + todos.length + ' elements; this is the first. Use a more specific selector (or :nth-of-type) for another one.');
  return { x: v.left + scrollX, y: v.top + scrollY, width: v.right - v.left, height: v.bottom - v.top, notas };
})`;

// O print além da janela sai com o canvas 2D EM BRANCO quando ele não está sendo redesenhado:
// medido com um gráfico desenhado uma vez, o recorte mostrava só a borda. A borda e o fundo
// da caixa aparecem, então o desenho vai para o fundo dele. WebGL sai certo e fica como está
// (getContext('2d') devolve null nele); canvas com imagem de outra origem não se lê e também fica.
const CANVAS_NO_FUNDO = `(() => {
  for (const c of document.querySelectorAll('canvas')) {
    if (!c.width || !c.height || !c.getClientRects().length) continue;
    try {
      if (!c.getContext('2d')) continue;
      c.style.setProperty('background-image', 'url(' + c.toDataURL() + ')', 'important');
    } catch { continue; }
    c.style.setProperty('background-size', '100% 100%', 'important');
    c.style.setProperty('background-origin', 'content-box', 'important');
    c.style.setProperty('background-clip', 'content-box', 'important');
    c.style.setProperty('background-repeat', 'no-repeat', 'important');
  }
})()`;

// O agente passa o caminho do HTML que acabou de escrever tanto quanto uma URL, e o loadURL
// recusava o relativo ("index.html") com ERR_INVALID_URL.
function enderecoDaCaptura(alvo: string, workspace?: string) {
  const texto = String(alvo || '').trim();
  if (!texto) throw new Error('capture_page requires a url.');
  if (/^[\w.-]+:\d+(?:[/?#]|$)/.test(texto)) return 'http://' + texto; // "localhost:5173/x"
  if (/^[a-z][a-z\d+.-]+:/i.test(texto)) return texto; // esquema tem 2+ letras: "C:\" é caminho
  const [, arquivo, resto] = texto.match(/^([^?#]*)(.*)$/s);
  const caminho = isAbsolute(arquivo) || !workspace ? arquivo : resolve(workspace, arquivo);
  if (!existsSync(caminho)) throw new Error(`File not found: ${caminho}. capture_page takes a URL (http://localhost:PORT/...) or the path of an HTML file.`);
  return pathToFileURL(caminho).href + resto;
}

// Abre a URL oculta, coleta console e rede, espera a página assentar, roda um script opcional
// e devolve o PNG. É assim que o agente vê o que construiu, em vez de deduzir pelo código.
ipcMain.handle('capture-page', async (event, url, opts = {}) => {
  const width = clamp(opts.width || 1280, 320, 2560);
  const height = clamp(opts.height || 800, 240, 2000);
  const waitMs = clamp(opts.waitMs ?? 0, 0, 20000);
  const prazoScript = prazoDe('POFU_CAPTURE_SCRIPT_MS', CAPTURE_SCRIPT_MS);
  const prazoEtapa = prazoDe('POFU_CAPTURE_STEP_MS', CAPTURE_STEP_MS);
  const prazoQuadro = prazoDe('POFU_CAPTURE_FRAME_MS', CAPTURE_FRAME_MS);
  const prazoTotal = prazoDe('POFU_CAPTURE_TOTAL_MS', CAPTURE_TOTAL_MS);
  const prazoAssentar = prazoDe('POFU_CAPTURE_SETTLE_MS', CAPTURE_SETTLE_MS);
  const semQuadro = `The page did not produce a frame to capture within ${prazoQuadro / 1000} s (a script on it is probably stuck).`;
  const { passos, erro: erroPassos } = normalizaPassos(opts.steps);
  if (erroPassos) return { success: false, url, error: erroPassos };
  const ignorados = passos.length && (opts.fullPage || opts.cropSelector) ? 'full_page and crop_selector are ignored with steps: the frames show the viewport.' : '';
  if (ignorados) opts = { ...opts, fullPage: false, cropSelector: undefined };

  const logs = [];
  const rede: RedeDaCaptura = { pendentes: new Map(), ultimaAtividade: Date.now(), httpStatus: null, netErrors: [] };
  // O que já se leu da página volta mesmo quando o print falha: o texto e o título dizem ao
  // agente onde a página parou.
  const parcial: { title?: string; text?: string } = {};
  let win: BrowserWindow = null, idCaptura: number;
  // Página que estourou um prazo está com a thread presa: as leituras seguintes estourariam
  // também, cinco segundos cada, sem trazer nada — e no fim o processo dela é derrubado,
  // porque um laço infinito segue queimando CPU depois de a janela ser destruída.
  let travada = false;

  // Cada etapa que depende da página tem prazo próprio (ver comPrazo); o teto geral pega o
  // que escapar delas, e o finally lá embaixo destrói a janela nos dois casos.
  const captura = async () => {
    const endereco = enderecoDaCaptura(url, opts.workspace);
    // O cache da sessão de captura sobrevive entre os prints. Medido com um CSS servido com
    // max-age: o agente mudava a cor, capturava de novo e recebia a cor antiga — e concluía
    // que a correção não funcionou. Service worker de PWA faz o mesmo com a página inteira.
    const ses = sessaoDeCaptura();
    await Promise.all([ses.clearCache(), ses.clearStorageData({ storages: ['serviceworkers', 'cachestorage'] })]);
    win = new BrowserWindow({
      width, height, show: false, frame: false, skipTaskbar: true,
      webPreferences: {
        // O modo offscreen renderiza a página sem abrir uma janela visível.
        offscreen: true,
        nodeIntegration: false, contextIsolation: true, sandbox: true,
        backgroundThrottling: false,
        partition: 'capture-session',
        // alert/confirm/prompt da janela invisível viram DIÁLOGOS NATIVOS na tela do usuário,
        // e a página fica parada até alguém clicar (medido: o load de uma página com alert()
        // passou de 6 s esperando). Desligados, alert volta na hora e confirm responde false.
        disableDialogs: true
      }
    });
    const wc = win.webContents;
    idCaptura = wc.id;
    redesDeCaptura.set(idCaptura, rede);

    const lePagina = async (codigo: string, padrao) => {
      if (travada) return padrao;
      try { return await comPrazo(wc.executeJavaScript(codigo), prazoEtapa, 'prazo-da-pagina'); }
      catch (e) { if (String(e?.message) === 'prazo-da-pagina') travada = true; return padrao; }
    };

    // A assinatura de 'console-message' mudou entre versões do Electron (argumentos
    // soltos → objeto de detalhes); aceita as duas para não quebrar ao atualizar.
    wc.on('console-message', (...a) => {
      const d = (a[1] && typeof a[1] === 'object') ? a[1] : { level: a[1], message: a[2], lineNumber: a[3], sourceId: a[4] };
      const lvl = typeof d.level === 'number' ? ['debug', 'info', 'warning', 'error'][d.level] || 'info' : String(d.level || 'info');
      // Aviso do próprio Electron fora do app empacotado: não é da página e entrava em toda captura.
      if (/Electron Security Warning/.test(String(d.message))) return;
      if (logs.length < 100) logs.push({ level: lvl, text: String(d.message || '').slice(0, 500), line: d.lineNumber, source: d.sourceId });
    });
    wc.on('did-fail-load', (e, code, desc, failedUrl, isMainFrame) => {
      if (!isMainFrame && rede.netErrors.length < 30) rede.netErrors.push({ url: failedUrl, error: `${desc} (${code})` });
    });

    // Assentou = nenhuma requisição aberta e a página sem mudar há CAPTURE_QUIET_MS, sem
    // indicador de carregamento na tela. Página que não para estoura o teto uma vez só: as
    // esperas seguintes da mesma captura (depois do script, da rolagem) ficam curtas.
    let limiteAssentar = prazoAssentar, naoAssentou: string, emLaco = false;
    const assenta = async () => {
      const fim = Date.now() + limiteAssentar;
      let pagina = null;
      for (;;) {
        pagina = await lePagina(SONDA_DE_ATIVIDADE, null);
        if (travada) return;
        const redeParada = rede.pendentes.size === 0 && Date.now() - rede.ultimaAtividade >= CAPTURE_QUIET_MS;
        if (pagina && redeParada && pagina.paradaHa >= CAPTURE_QUIET_MS && !pagina.carregando) { naoAssentou = undefined; return; }
        if (pagina && redeParada && !pagina.carregando && !pagina.animacoes && pagina.laco >= CAPTURE_LOOP_MS) { naoAssentou = undefined; emLaco = true; return; }
        if (Date.now() >= fim) break;
        await sleep(100); // sonda que falhou (página navegando) também tenta de novo
      }
      pagina ||= {};
      const motivos = [];
      if (rede.pendentes.size) motivos.push(`${rede.pendentes.size} request(s) still pending: ${[...rede.pendentes.values()].slice(0, 3).map(u => u.slice(0, 120)).join(', ')}`);
      else if (Date.now() - rede.ultimaAtividade < CAPTURE_QUIET_MS) motivos.push('network requests kept starting');
      if (pagina.carregando) motivos.push(`a loading indicator is still on screen ("${pagina.carregando}")`);
      if (pagina.animacoes) motivos.push(`${pagina.animacoes} animation(s) still running`);
      else if (pagina.paradaHa < CAPTURE_QUIET_MS) motivos.push('the DOM or a canvas kept changing');
      naoAssentou = `Captured after waiting ${limiteAssentar / 1000} s, but the page had not settled: ${motivos.join('; ') || 'it kept changing'}. ` +
        'If this is not the final state, look for the cause in console_errors, network_failures or the server log before capturing again.';
      limiteAssentar = Math.min(limiteAssentar, 1500);
    };

    // Com limite de tempo: numa página que nunca termina de carregar (anúncio pendurado,
    // websocket aberto) o loadURL fica preso para sempre e o tool call nunca retorna.
    // Estourando o prazo, captura o que já renderizou em vez de falhar.
    let expirouCarga = false;
    await Promise.race([
      wc.loadURL(endereco).catch(e => { if (!/ERR_ABORTED/.test(String(e.message || e))) throw e; }),
      sleep(clamp(opts.loadTimeoutMs || 20000, 2000, 60000)).then(() => { expirouCarga = true; })
    ]);
    if (expirouCarga && wc.isLoading()) wc.stop();

    // Espera opcional por um seletor (páginas que montam a UI em JS depois do load)
    let selectorFound;
    if (opts.selector) {
      const deadline = Date.now() + clamp(opts.selectorTimeoutMs || 5000, 100, 20000);
      selectorFound = false;
      while (Date.now() < deadline && !travada) {
        selectorFound = await lePagina(`!!document.querySelector(${JSON.stringify(opts.selector)})`, false);
        if (selectorFound) break;
        await sleep(150);
      }
    }
    await assenta();
    if (waitMs) await sleep(waitMs);

    // Script opcional na página: permite interagir (clicar, preencher) antes do print
    let scriptResult, scriptError;
    if (opts.script) {
      try {
        // Sem return nem await, roda como está e volta o valor da última expressão: o modelo
        // escrevia `'s=' + player.s` no fim do script e recebia null. O try mantém let/const
        // locais (senão colidiriam com as globais da página), preserva esse valor e devolve o erro
        // como promessa rejeitada — lançado direto, chegava só "Script failed to execute".
        const cru = !/\b(?:return|await)\b/.test(opts.script);
        const r = await comPrazo(wc.executeJavaScript(cru ? `try {\n${opts.script}\n} catch (e) { Promise.reject(e) }` : `(async () => { ${opts.script} })()`, true), prazoScript, 'prazo-do-script');
        scriptResult = typeof r === 'string' ? r : JSON.stringify(r ?? null);
      } catch (e) {
        const estourou = String(e && e.message) === 'prazo-do-script';
        if (estourou) travada = true;
        scriptError = estourou
          ? `The script did not finish within ${prazoScript / 1000} s: it is waiting for something that never happens, or stuck in a loop. The page was captured as it is.`
          : String(e && e.message || e).slice(0, 500);
      }
      await assenta(); // o clique costuma disparar requisição e animação
    }

    const quadros: Electron.NativeImage[] = [], diario: Record<string, unknown>[] = [];
    let notaPassos = ignorados;
    if (passos.length) {
      const t0 = Date.now();
      const foto = async (legenda: string) => {
        wc.invalidate();
        const im = await comPrazo(wc.capturePage(), prazoQuadro / 3, semQuadro).catch(() => null);
        if (im && !im.isEmpty()) { quadros.push(im); return `${quadros.length}${legenda ? ' ' + legenda : ''}`; }
        return null;
      };
      const tecla = (type: 'keyDown' | 'keyUp', keyCode: string) => wc.sendInputEvent({ type, keyCode });
      for (const [i, p] of passos.entries()) {
        if (travada) { notaPassos = `The page stopped responding at step ${i + 1}; the remaining steps did not run.`; break; }
        if (Date.now() - t0 > PASSOS_TOTAL_MS) { notaPassos = `The steps passed ${PASSOS_TOTAL_MS / 1000} s; steps ${i + 1}+ did not run.`; break; }
        const linha: Record<string, unknown> = { step: i + 1, did: descrevePasso(p) };
        diario.push(linha);
        if (p.click) {
          const ponto = Array.isArray(p.click) ? { x: p.click[0], y: p.click[1] } : await lePagina(`(() => {
            const el = document.querySelector(${JSON.stringify(p.click)});
            if (!el) return null;
            el.scrollIntoView({ block: 'center', inline: 'center' });
            const r = el.getBoundingClientRect();
            return r.width || r.height ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
          })()`, null);
          if (!ponto) { linha.error = `Element "${p.click}" not found or not visible; the remaining steps did not run.`; break; }
          const x = Math.round(ponto.x), y = Math.round(ponto.y);
          wc.sendInputEvent({ type: 'mouseMove', x, y });
          wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
          wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
        }
        if (p.type) for (const ch of p.type) wc.sendInputEvent({ type: 'char', keyCode: ch });
        // Toque sem hold_ms dura 60 ms: o jogo que lê as teclas uma vez por quadro perderia um
        // keydown e keyup no mesmo quadro.
        const segura = p.keys ? Math.max(p.hold_ms, 60) : p.hold_ms;
        const duracao = segura + p.wait_ms, inicio = Date.now();
        for (const k of p.keys || []) tecla('keyDown', k);
        const eventos = [
          ...instantesDosQuadros(duracao, p.frames).map(at => ({ at, quadro: true })),
          ...(p.keys ? [{ at: segura, quadro: false }] : [])
        ].sort((a, b) => a.at - b.at || (a.quadro ? -1 : 1));
        const fotos: string[] = [];
        let soltou = !p.keys;
        for (const ev of eventos) {
          const falta = inicio + ev.at - Date.now();
          if (falta > 0) await sleep(falta);
          if (ev.quadro) { const f = await foto(`t=${((Date.now() - t0) / 1000).toFixed(1)}s`); if (f) fotos.push(f); }
          else { for (const k of [...p.keys].reverse()) tecla('keyUp', k); soltou = true; }
        }
        if (!soltou) for (const k of [...p.keys].reverse()) tecla('keyUp', k);
        const resta = inicio + duracao - Date.now();
        if (resta > 0) await sleep(resta);
        if (p.eval) {
          try {
            const v = await comPrazo(wc.executeJavaScript(p.eval, true), prazoEtapa, 'prazo-da-pagina');
            linha.value = typeof v === 'string' ? v.slice(0, 500) : JSON.stringify(v ?? null)?.slice(0, 500);
          } catch (e) {
            if (String(e?.message) === 'prazo-da-pagina') travada = true;
            linha.value = `Error: ${String(e?.message || e).slice(0, 200)}`;
          }
        }
        if (fotos.length) linha.frames = fotos.map(f => +f.split(' ')[0]);
        linha.t = `${((Date.now() - t0) / 1000).toFixed(1)}s`;
        if (fotos.length < p.frames) linha.frames_missed = p.frames - fotos.length;
      }
    }

    // O print além da janela é feito sem a barra de rolagem, e a página se reorganiza com 15 px
    // a mais: medido com ela, o recorte perdia a borda direita do elemento. Escondida antes de
    // medir, medida e print usam a mesma largura.
    if (opts.fullPage || opts.cropSelector) {
      await lePagina(`document.documentElement.style.setProperty('scrollbar-width', 'none', 'important')`, null);
    }
    let desenrolada = null;
    if (opts.fullPage) {
      desenrolada = await lePagina(`${PREPARA_PAGINA_INTEIRA}(${CAPTURE_MAX_PAGE_HEIGHT})`, null);
      await assenta();
    }

    // O recorte é feito pelo próprio Chromium, em coordenadas do documento: elemento maior que
    // a janela sai inteiro. A página inteira é reduzida para caber no orçamento de visão, e
    // detalhe fino (alinhamento, sobreposição de poucos pixels) some na redução.
    let clip = null, recorteFalhou = null, notaRecorte = '';
    if (opts.cropSelector) {
      const preparo = `${PREPARA_RECORTE}(${JSON.stringify(opts.cropSelector)})`;
      // Duas vezes: desenrolar a área de rolagem dispara imagem lazy e mudança de layout, e a
      // medida que vale é a de depois de a página assentar (a segunda não desenrola de novo).
      let r = await lePagina(preparo, null);
      if (r) { const antes = r.notas; await assenta(); r = await lePagina(preparo, null); if (r) r.notas = [...new Set([...antes, ...r.notas])]; }
      if (!r) {
        recorteFalhou = travada
          ? `The page stopped responding before "${opts.cropSelector}" could be measured — this is the visible area, NOT the crop. Capture again.`
          : `Element "${opts.cropSelector}" not found (or has no size) — captured the ${opts.fullPage ? 'whole page' : 'visible area'} instead.`;
      } else {
        // Folga para julgar o alinhamento com o que está em volta e para a sombra não sair cortada.
        const folga = 16;
        const x = Math.max(0, Math.floor(r.x - folga)), y = Math.max(0, Math.floor(r.y - folga));
        clip = { x, y, width: Math.ceil(r.x + r.width + folga) - x, height: Math.min(CAPTURE_MAX_PAGE_HEIGHT, Math.ceil(r.y + r.height + folga) - y) };
        if (r.notas.length) notaRecorte = r.notas.join(' ');
        if (Math.ceil(r.y + r.height + folga) - y > CAPTURE_MAX_PAGE_HEIGHT) notaRecorte = `${notaRecorte ? notaRecorte + ' ' : ''}The element is ${Math.round(r.height)} px tall; the crop stops at ${CAPTURE_MAX_PAGE_HEIGHT} px.`;
      }
    }

    const title = parcial.title = await lePagina('document.title', '');
    const text = parcial.text = await lePagina(
      '(document.body ? document.body.innerText : "").replace(/\\n{3,}/g, "\\n\\n")', ''
    );
    const medida = await lePagina(`(() => {
      const r = document.scrollingElement || document.documentElement;
      return { largura: r.clientWidth, altura: r.scrollHeight, conteudo: r.scrollWidth };
    })()`, null);
    const notas: Record<string, string> = {};
    if (opts.fullPage && !clip && medida) {
      clip = { x: 0, y: 0, width: medida.largura, height: Math.min(medida.altura, CAPTURE_MAX_PAGE_HEIGHT) };
      await lePagina(`${FIXOS_NA_PAGINA_INTEIRA}(${medida.altura})`, null);
      if (desenrolada) notas.full_page_note = `The page scrolls inside ${desenrolada}; that area was expanded so the screenshot shows all of it.`;
      if (medida.altura > CAPTURE_MAX_PAGE_HEIGHT) notas.full_page_note = `The page is ${medida.altura} px tall; the screenshot stops at ${CAPTURE_MAX_PAGE_HEIGHT} px. Use crop_selector for content further down.`;
    }
    if (notaRecorte) notas.crop_note = notaRecorte;
    // Em 20 capturas reais o modelo não pediu full_page nenhuma vez, com a regra no prompt: o
    // print da primeira dobra parecia a página toda. Dito no resultado, ele vê na hora que há mais.
    if (!clip && medida) {
      const rolagem = await lePagina(`(() => {
        const raiz = document.scrollingElement || document.documentElement;
        if (raiz.scrollHeight > innerHeight + 40) return { altura: raiz.scrollHeight, visivel: innerHeight };
        let alvo = null, area = 0;
        for (const el of document.body ? document.body.querySelectorAll('*') : []) {
          if (el.scrollHeight <= el.clientHeight + 40 || !/(auto|scroll|overlay)/.test(getComputedStyle(el).overflowY)) continue;
          if (el.clientWidth * el.clientHeight > area) { area = el.clientWidth * el.clientHeight; alvo = el; }
        }
        return alvo && area >= innerWidth * innerHeight / 4 ? { altura: alvo.scrollHeight, visivel: alvo.clientHeight, dentro: alvo.tagName.toLowerCase() + (alvo.id ? '#' + alvo.id : '') } : null;
      })()`, null);
      if (rolagem) notas.below_the_fold = `Only the first ${rolagem.visivel} px of ${rolagem.altura} px ${rolagem.dentro ? `inside ${rolagem.dentro} (it scrolls on its own)` : 'of the page'} are in this screenshot. Capture with full_page: true to see the rest.`;
    }
    // Conteúdo além da borda direita não aparece em print nenhum, e é o defeito típico de
    // layout responsivo (largura 390): o agente precisa saber que ele existe.
    if (medida && medida.conteudo > medida.largura + 1) {
      notas.horizontal_overflow = `Content is ${medida.conteudo} px wide in a ${medida.largura} px viewport: the page scrolls sideways and the screenshot shows only the left part.`;
    }
    if (naoAssentou) notas.not_settled = naoAssentou;
    if (emLaco) notas.animation_loop = 'The page redraws every frame (game or animation loop), so the page never stops changing; it was captured without waiting for that. To check behavior over time (movement, controls), use steps with key/hold_ms and frames.';
    if (notaPassos) notas.steps_note = notaPassos;
    if (travada && opts.fullPage && !clip) notas.capture_warning = 'The page stopped responding before it could be measured — this is the first fold, NOT the whole page. Capture again.';

    // O Windows não deixa a janela passar do tamanho da tela: height: 2000 parava em 1392 num
    // monitor de 1440 (medido), calado, e o agente lia o print como se fosse a altura pedida.
    // enableDeviceEmulation derruba o processo numa janela offscreen, então fica o aviso.
    const [larguraReal, alturaReal] = win.getContentSize();
    if (larguraReal < width || alturaReal < height) notas.viewport_note = `The screen limits the hidden browser to ${larguraReal}x${alturaReal}; the requested ${width}x${height} viewport was not applied. Use full_page: true for a taller view.`;
    // O print depende de a GPU entregar um quadro, e com ela ocupada (jogo aberto, modelo local
    // gerando) ele falha à toa: medido a 99% de uso, 9 a 17 de cada 32 prints voltavam
    // "UnknownVizError" ou não respondiam, e o mesmo print passava na tentativa seguinte. São
    // três tentativas dentro do mesmo prazo, cada uma pedindo um quadro novo (sem quadro
    // pintado, o modo offscreen pode esperar para sempre).
    const comQuadro = async <T>(foto: (tentativa: number) => Promise<T>) => {
      for (let tentativa = 1; ; tentativa++) {
        wc.invalidate();
        const pedido = foto(tentativa);
        pedido.catch(() => {}); // o que perdeu o prazo pode falhar depois, sem ninguém esperando
        try { return await comPrazo(pedido, prazoQuadro / 3, semQuadro); }
        catch (e) { if (tentativa === 3 || wc.isDestroyed()) throw e; }
      }
    };
    const fotografa = async () => {
      if (clip) {
        await lePagina(CANVAS_NO_FUNDO, null);
        try {
          // captureBeyondViewport desenha além da janela SEM mudar a viewport, então 100vh
          // continua sendo a altura da janela. Antes a janela era esticada até a altura do
          // documento, e um hero de 100vh esticava junto: o print inteiro era o hero e as seções
          // de baixo nunca apareciam (medido). O debugger só entra depois da navegação e sem
          // Page.enable, que numa janela offscreen nunca responde.
          const r = await comQuadro(tentativa => {
            // O pedido que perdeu o prazo segue na fila do protocolo e mexe na viewport quando
            // roda: soltar o debugger o cancela antes de pedir de novo.
            if (tentativa > 1 && wc.debugger.isAttached()) wc.debugger.detach();
            if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
            return wc.debugger.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { ...clip, scale: 1 } });
          });
          return nativeImage.createFromBuffer(Buffer.from(r.data, 'base64'));
        } catch (e) {
          if (String(e?.message) === semQuadro) throw e;
          notas.capture_warning = `The full-size capture failed (${String(e?.message || e).slice(0, 200)}); this screenshot shows only the visible area.`;
        }
      }
      return comQuadro(() => wc.capturePage());
    };
    const image = quadros.length ? montaGrade(quadros) : await fotografa();
    if (image.isEmpty()) return { success: false, error: 'The capture came out empty (the page never rendered).' };

    const file = join(shotsDir(), `shot-${Date.now()}.png`);
    writeFileSync(file, image.toPNG());
    pruneShots();

    const size = image.getSize();
    // Recorte vai em tamanho cheio: reduzir a imagem é justamente o que apagava o
    // detalhe que o recorte foi pedido para mostrar.
    const recortada = clip && opts.cropSelector && !recorteFalhou && !notas.capture_warning;
    const forModel = (!recortada && size.width > SHOT_MODEL_WIDTH) ? image.resize({ width: SHOT_MODEL_WIDTH }) : image;

    return {
      success: true, url: endereco, path: file, title, httpStatus: rede.httpStatus,
      width: size.width, height: size.height,
      dataUrl: dataUrlParaModelo(forModel),
      console: logs, netErrors: rede.netErrors, text, selectorFound, scriptResult, scriptError, notas,
      passos: diario.length ? diario : undefined, quadros: quadros.length || undefined,
      recorte: recortada ? opts.cropSelector : undefined, recorteFalhou: recorteFalhou || undefined
    };
  };

  try {
    return await comPrazo(captura(), prazoTotal, `capture_page did not finish within ${prazoTotal / 1000} s; the page stopped responding.`);
  } catch (err) {
    const msg = String(err && err.message || err);
    const hint = /ERR_CONNECTION_REFUSED|ERR_FAILED|ERR_EMPTY_RESPONSE/i.test(msg)
      ? 'The page did not respond. Confirm the server is up (list_processes / read_process_output) before capturing.'
      : /did not (finish|produce)|stopped responding/i.test(msg)
        ? 'The page froze (a script stuck in a loop or waiting forever). Check console for errors, and capture without the script or with a simpler one.'
        : undefined;
    if (/did not (finish|produce)|stopped responding/i.test(msg)) travada = true;
    // O console e a rede que já chegaram são a melhor pista de por que a página travou.
    return { success: false, url, error: msg, hint, console: logs, netErrors: rede.netErrors, ...parcial };
  } finally {
    redesDeCaptura.delete(idCaptura);
    if (win && !win.isDestroyed()) {
      if (travada) win.webContents.forcefullyCrashRenderer();
      win.destroy();
    }
  }
});

// Rehidrata um print salvo (histórico recarregado) para reenviá-lo ao modelo
// Imagem que o USUÁRIO anexou. Vai para o mesmo lugar (e a mesma poda) dos prints do
// capture_page porque tem a mesma necessidade: o histórico guarda só o CAMINHO, já que
// base64 no app-store.json infla o arquivo a cada imagem colada, e o chat precisa
// continuar mostrando a imagem depois de reabrir o app.
ipcMain.handle('save-attachment-image', async (event, dataUrl, nome) => {
  try {
    const img = nativeImage.createFromDataURL(String(dataUrl || ''));
    if (img.isEmpty()) return { success: false, error: 'the file did not decode as an image' };
    const size = img.getSize();
    // Mesma redução do print, pelo mesmo motivo: foto de celular tem 4000px de largura e
    // custa milhares de tokens de visão sem mostrar nada a mais do que 1024 já mostra.
    const { image: paraModelo, avisar } = semTransparencia(size.width > SHOT_MODEL_WIDTH ? img.resize({ width: SHOT_MODEL_WIDTH }) : img);
    const limpo = String(nome || 'anexo').replace(/[^\w.-]+/g, '_').slice(-40);
    const file = join(shotsDir(), `anexo-${Date.now()}-${limpo}.png`);
    const png = paraModelo.toPNG();
    writeFileSync(file, png);
    pruneShots();
    return {
      success: true, path: file, width: size.width, height: size.height, transparente: avisar,
      dataUrl: dataUrlParaModelo(paraModelo, png)
    };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// Assinatura dos formatos que o servidor consegue decodificar. A checagem existe porque um
// arquivo que não é imagem, mandado como `image_url`, faz o servidor recusar a REQUISIÇÃO
// INTEIRA com 400 ("Failed to load image or audio file") — e a conversa morre nas três
// tentativas. Aconteceu de verdade: um anexo de menção (@arquivo.md) foi confundido com
// imagem e o markdown saiu rotulado como PNG. Melhor a imagem faltar do que o turno morrer.
function tipoDaImagem(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'image/gif';
  if (buf[0] === 0x42 && buf[1] === 0x4d) return 'image/bmp';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

ipcMain.handle('read-image', async (event, filePath, paraModelo = false) => {
  try {
    const buf = readFileSync(filePath);
    const tipo = tipoDaImagem(buf);
    if (!tipo) return { success: false, error: `"${filePath}" is not a decodable image` };
    if (paraModelo && tipo === 'image/png' && buf.length > IMAGEM_PNG_MAX_BYTES) {
      const image = nativeImage.createFromBuffer(buf);
      if (!image.isEmpty()) return { success: true, dataUrl: dataUrlParaModelo(image, buf) };
    }
    return { success: true, dataUrl: `data:${tipo};base64,` + buf.toString('base64') };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// Converte HTML em texto legível (remove scripts/estilos/tags, normaliza espaços)
function htmlToText(html) {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(br|\/p|\/div|\/li|\/h[1-6])>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  ).replace(/[ \t]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim();
}

// Abaixo disto o resultado é considerado "casca": ou o site monta tudo em JS, ou
// devolveu página de bloqueio. Nos dois casos o navegador oculto resolve.
const FETCH_MIN_TEXTO_UTIL = 400;

ipcMain.handle('fetch-url', async (event, url, maxChars = 2 * 1024 * 1024) => {
  maxChars = clamp(maxChars, 80, 2 * 1024 * 1024);
  if (navigable(String(url))) {
    const page = await pesquisaWeb.read(String(url), '', AbortSignal.timeout(45000), maxChars);
    return page ? { success: true, url: page.url, content: page.text, links: page.links, viaBrowser: page.via === 'browser', totalChars: page.text.length }
      : { success: false, url, error: 'The page returned no readable text (unavailable or access challenge).' };
  }
  let statusHttp = null, viaBrowser = false, texto = '', erroHttp = null;
  try {
    // Sem timeout, um servidor que aceita a conexão e nunca responde deixa o tool call
    // pendurado para sempre e o agente trava esperando.
    const resp = await fetch(url, {
      headers: { 'User-Agent': WEB_UA, 'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8' },
      redirect: 'follow', signal: AbortSignal.timeout(20000)
    });
    statusHttp = resp.status;
    const ct = resp.headers.get('content-type') || '';
    const bruto = await resp.text();
    texto = resp.ok ? ((ct.includes('html') || /^\s*</.test(bruto)) ? articleText(bruto, url, '', maxChars)?.text || '' : bruto) : '';
  } catch (err) {
    texto = '';
    statusHttp = null;
    erroHttp = err.message;
  }

  // Segunda tentativa no navegador: SPA, muro de consentimento ou anti-bot.
  if (texto.trim().length < FETCH_MIN_TEXTO_UTIL) {
    const html = await renderizaHtml(url);
    if (html) {
      const rend = articleText(html, url, '', maxChars)?.text || '';
      if (rend.trim().length > texto.trim().length) { texto = rend; viaBrowser = true; }
    }
  }

  if (!texto.trim() || researchGate(url, '', texto)) {
    return { success: false, url, status: statusHttp, error: erroHttp || 'The page returned no readable text.' };
  }
  return {
    success: true, url, status: statusHttp, viaBrowser,
    content: texto.slice(0, maxChars),
    totalChars: texto.length,
    truncated: texto.length > maxChars || undefined,
    note: texto.length > maxChars ? 'Page exceeds the extraction limit; request a more specific URL.' : undefined
  };
});
