// Exercita o app real com preload, IPC e renderer; perfil e arquivos são isolados.
const { app, BrowserWindow, Notification, nativeImage } = require('electron');
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, utimesSync, unlinkSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { createServer } = require('node:http');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const profile = mkdtempSync(join(tmpdir(), 'pofu-studio-test-'));
const workspace = join(profile, 'fixture');
mkdirSync(workspace);
writeFileSync(join(workspace, 'arquivo com espaços.md'), 'Conteúdo da menção de teste.');
app.setPath('userData', profile);
Notification.prototype.show = () => {};
const originalFetch = global.fetch;
global.fetch = (url, ...args) => String(url).startsWith('https://api.github.com/repos/')
  ? Promise.resolve(new Response('{}', { status: 404 })) : originalFetch(url, ...args);
app.on('browser-window-created', (_, win) => { if (win.webContents.getLastWebPreferences().preload) win.hide(); });
const captures = process.env.POFU_QA_OUTPUT;
const bigBody = 'a'.repeat(500000) + 'POFU_HTTP_MIDDLE' + 'z'.repeat(230000);
let posts = 0, completions = 0;
const providerRequests = [];
let validateThinking = false;
const thinkingBodies = [];
// Agente roteirizado: cada requisição de chat consome o próximo passo (chamada de
// ferramenta ou texto final), com usage e timings no último chunk, como o llama.cpp manda.
let agenteRoteiro = null;
const agenteCorpos = [];
const pendurados = []; // respostas que o servidor nunca termina (/pendurada)
let corCss = '#f00';
const pagina = (res, corpo) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end('<!doctype html><html><body>' + corpo + '</body></html>'); };
const server = createServer((req, res) => {
  providerRequests.push({ url: req.url, authorization: req.headers.authorization });
  if (req.url === '/v1/chat/completions') completions++;
  res.setHeader('Content-Type', 'application/json');
  if (req.url === '/v1/chat/completions' && agenteRoteiro) {
    let raw = ''; req.on('data', chunk => raw += chunk); req.on('end', () => {
      agenteCorpos.push(JSON.parse(raw));
      const passo = agenteRoteiro.shift() || { content: 'FIM_ROTEIRO' };
      const delta = passo.tool
        ? { tool_calls: [{ index: 0, id: passo.id, type: 'function', function: { name: passo.tool, arguments: JSON.stringify(passo.args) } }] }
        : { content: passo.content };
      const fim = { choices: [{ delta: {}, finish_reason: passo.tool ? 'tool_calls' : 'stop' }],
        usage: { prompt_tokens: Math.round(raw.length / 4), completion_tokens: 5, total_tokens: Math.round(raw.length / 4) + 5 },
        timings: { cache_n: 900, prompt_n: 100, prompt_per_second: 512.4 } };
      res.setHeader('Content-Type', 'text/event-stream');
      const resto = 'data: ' + JSON.stringify({ choices: [{ delta, finish_reason: null }] }) + '\n\ndata: ' + JSON.stringify(fim) + '\n\ndata: [DONE]\n\n';
      // silencioMs imita o servidor que só entrega a chamada pronta: raciocínio, silêncio e
      // os argumentos inteiros num chunk só (medido no ai.pofuserver.com).
      if (!passo.silencioMs) { res.end(resto); return; }
      res.write('data: ' + JSON.stringify({ choices: [{ delta: { reasoning_content: 'pensando na chamada' }, finish_reason: null }] }) + '\n\n');
      setTimeout(() => res.end(resto), passo.silencioMs);
    }); return;
  }
  if (req.url === '/v1/chat/completions' && validateThinking) {
    let raw = ''; req.on('data', chunk=>raw+=chunk); req.on('end', ()=>{
      const body = JSON.parse(raw); thinkingBodies.push(body);
      if (body.reasoning_effort === 'xhigh') { res.statusCode=400; res.end(JSON.stringify({error:{message:'Unsupported reasoning_effort xhigh. Supported values: high, medium, low.'}})); return; }
      res.setHeader('Content-Type','text/event-stream');
      res.end('data: ' + JSON.stringify({choices:[{delta:{content:'THINKING_OK'},finish_reason:'stop'}]}) + '\n\ndata: [DONE]\n\n');
    }); return;
  }
  if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'pofu-local-test', meta: { n_ctx: 131072 }, architecture: { input_modalities: ['text'] } }] }));
  if (req.url === '/second/v1/models') return res.end(JSON.stringify({ data: [{ id: 'pofu-second-test', meta: { n_ctx: 131072 }, architecture: { input_modalities: ['text'] } }] }));
  if (req.url === '/large') { if (req.method === 'POST') posts++; return res.end(JSON.stringify({ body: bigBody })); }
  if (req.url === '/page') { res.setHeader('Content-Type', 'text/html'); return res.end('<html><title>Pofu fixture</title><body style="background:#172011;color:white"><main><h1>Pofu funcionando</h1><p>' + 'Texto de teste. '.repeat(2000) + '</p></main></body></html>'); }
  // Páginas que travavam o capture_page: diálogo que ninguém vê, laço infinito e servidor mudo.
  if (req.url === '/trava-alert') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); return res.end('<html><title>Alerta</title><body><h1>Página com alerta</h1><script>alert("ALERTA_FIXTURE")</script></body></html>'); }
  if (req.url === '/trava-laco') { res.setHeader('Content-Type', 'text/html'); return res.end('<html><title>Laço</title><body><h1>Página que trava</h1><script>setTimeout(() => { for (;;) {} }, 30)</script></body></html>'); }
  if (req.url === '/pendurada') { pendurados.push(res); return; }
  // Prints que saíam errados: dado que chega depois do load, hero de 100vh na página inteira,
  // painel que rola por dentro, "Loading..." que nunca sai e CSS que o cache reaproveitava.
  if (req.url === '/assenta') return pagina(res, '<div id="app">Loading...</div><script>fetch("/assenta-dados").then(r => r.text()).then(t => document.getElementById("app").textContent = t)</script>');
  if (req.url === '/assenta-dados') return setTimeout(() => res.end('DADOS_CHEGARAM'), 900);
  if (req.url === '/hero') return pagina(res, '<style>body{margin:0}</style><header style="height:100vh;background:#036">HERO</header><section style="height:600px;background:#c00">SECAO</section>');
  if (req.url === '/painel') return pagina(res, '<style>html,body{height:100%;margin:0;overflow:hidden}</style><main style="height:100%;overflow:auto"><div style="height:2000px">PAINEL</div></main>');
  if (req.url === '/sem-fim') return pagina(res, '<p>Loading...</p>');
  if (req.url === '/jogo') return pagina(res, '<style>body{margin:0;background:#111;color:#fff}</style><div id="hud">0 km/h</div><canvas id="c" width="400" height="200"></canvas><script>let teclas={};window.x=20;addEventListener("keydown",e=>teclas[e.key]=true);addEventListener("keyup",e=>teclas[e.key]=false);const g=c.getContext("2d");(function f(){if(teclas.ArrowRight)x+=3;g.fillStyle="#222";g.fillRect(0,0,400,200);g.fillStyle="#e33";g.fillRect(x,90,20,20);hud.textContent=Math.round(performance.now())+" ms";requestAnimationFrame(f)})();</script>');
  // Recortes que saíam errados: elemento mais alto que o log com rolagem própria (o cabeçalho
  // vinha por cima), barra fixa sobre elemento maior que a janela e lateral fixa na página inteira.
  if (req.url === '/chat') return pagina(res, '<style>html,body{height:100%;margin:0}body{display:flex;flex-direction:column}header{height:58px;background:#036;flex:none}#log{flex:1;overflow:auto;min-height:0}footer{height:90px;background:#060;flex:none}</style><header></header><div id="log"><p style="height:240px;margin:0"></p><div id="msg" style="background:#f0f;width:500px;height:1500px;margin-left:60px"></div><p style="height:240px;margin:0"></p></div><footer></footer>');
  if (req.url === '/barra') return pagina(res, '<style>body{margin:0}header{position:fixed;top:0;left:0;right:0;height:70px;background:#036}</style><header></header><p style="height:400px;margin:0"></p><div id="alto" style="background:#f0f;width:300px;height:1800px"></div><p style="height:400px;margin:0"></p>');
  if (req.url === '/lateral') return pagina(res, '<style>body{margin:0}aside{position:fixed;left:0;top:0;bottom:0;width:200px;background:#f0f}main{margin-left:200px;height:3000px}</style><aside></aside><main></main>');
  if (req.url === '/cartoes') return pagina(res, '<style>body{margin:0}.card{background:#f0f;width:200px;height:100px;margin:20px}</style><div class="card"></div><div class="card"></div><div class="card"></div>');
  if (req.url === '/cache') return pagina(res, '<link rel="stylesheet" href="/cache.css"><div class="c" style="width:200px;height:200px"></div>');
  if (req.url === '/cache.css') { res.setHeader('Content-Type', 'text/css'); res.setHeader('Cache-Control', 'max-age=3600'); return res.end('.c{background:' + corCss + '}'); }
  res.statusCode = 404; res.end('{}');
});
let passed = 0;
const largeReads = [];
async function check(name, fn) { await fn(); passed++; console.log(`PASS ${name}`); }
async function main() {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  writeFileSync(join(profile, 'app-store.json'), JSON.stringify({ settings: { apiUrl: url + '/v1', model: 'pofu-local-test' }, chats: {
    qa: { id: 'qa', name: 'Meu projeto', path: workspace, messages: [] }
  }, activeChatId: 'qa' }));
  await import(pathToFileURL(resolve('out/main.js')));
  await app.whenReady();
  const win = BrowserWindow.getAllWindows()[0];
  win.webContents.setBackgroundThrottling(false);
  if (win.webContents.isLoading()) await new Promise(r => win.webContents.once('did-finish-load', r));
  const js = code => win.webContents.executeJavaScript(code);
  const capture = async name => {
    // Uma superfície visível evita capturas vazias em desktops Windows ociosos.
    win.showInactive();
    await win.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))');
    await new Promise(r => setTimeout(r, 300));
    writeFileSync(join(captures, name), (await win.webContents.capturePage()).toPNG());
    win.hide();
  };
  const tool = (name, args, id = '') => js(`import('./out/renderer.js').then(m => m.runTool(${JSON.stringify(name)}, ${JSON.stringify(args)}, ${JSON.stringify(workspace)}, ${JSON.stringify(id)}))`);
  const data = raw => JSON.parse(typeof raw === 'string' ? raw : raw.text);
  await js(`new Promise((resolve,reject) => { let n=0; const poll=()=> { if(document.getElementById('studio-welcome') && document.getElementById('studio-model').textContent.includes('pofu-local')) resolve(true); else if(++n>100) reject(new Error('App did not initialize')); else setTimeout(poll,50); }; poll(); })`);
  await check('brilho do thinking e movimento reduzido', async () => {
    await js(`document.getElementById('think-menu').hidden=false`);
    win.showInactive();
    win.webContents.debugger.attach('1.3');
    await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{name: 'prefers-reduced-motion', value: 'no-preference'}] });
    await new Promise(r => setTimeout(r, 700));
    const shimmer = () => js(`getComputedStyle(document.getElementById('think-slider')).getPropertyValue('--thinking-shimmer')`);
    await js("document.getElementById('think-menu').hidden=false" );
    await new Promise(r => setTimeout(r, 550));
    const first = await shimmer();
    await new Promise(r => setTimeout(r, 160));
    assert.notEqual(await shimmer(), first, await js(`JSON.stringify({disabled:document.getElementById('think-slider').disabled,animation:getComputedStyle(document.getElementById('think-slider')).animation,hidden:document.getElementById('think-menu').hidden})`));

    await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{name: 'prefers-reduced-motion', value: 'reduce'}] });
    assert.equal(await js(`getComputedStyle(document.getElementById('think-slider')).animationName`), 'none');
    await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] });
    win.webContents.debugger.detach();
    win.hide();
    await js(`document.getElementById('think-menu').hidden=true`);
  });
  await check('layout inicial e atalhos', async () => {
    assert.equal(await js(`document.querySelectorAll('.welcome-action').length`), 3);
    await js(`document.querySelector('.welcome-action').click()`);
    assert.match(await js(`document.getElementById('user-input').value`), /Explore este projeto/);
    await js(`document.getElementById('user-input').value=''; document.getElementById('user-input').dispatchEvent(new Event('input'))`);
    assert.equal(await js(`document.documentElement.scrollWidth <= innerWidth`), true);
  });
  if (captures) {
    mkdirSync(captures, { recursive: true });
    await capture('studio-desktop.png');
  }
  await check('layout em janela compacta', async () => {
    win.setContentSize(820, 680);
    await new Promise(r => setTimeout(r, 150));
    if (captures) await capture('studio-compact.png');
    const bounds = await js(`({width:innerWidth,scroll:document.documentElement.scrollWidth,send:document.getElementById('btn-send').getBoundingClientRect().right})`);
    assert.ok(bounds.scroll <= bounds.width && bounds.send <= bounds.width, JSON.stringify(bounds));
    win.setContentSize(1380, 820);
  });
  await check('configurações abrem pelo atalho', async () => {
    await js(`document.getElementById('welcome-settings').click()`);
    assert.equal(await js(`document.getElementById('api-url').getBoundingClientRect().width > 0 || document.getElementById('info-model-name').getBoundingClientRect().width > 0`), true);
    if (captures) await capture('studio-settings.png');
    await js(`document.getElementById('btn-close-modal').click()`);
  });
  const typeSlash = text => js(`(() => { const input=document.getElementById('user-input'); input.focus(); input.value=${JSON.stringify(text)}; input.setSelectionRange(input.value.length,input.value.length); input.dispatchEvent(new Event('input',{bubbles:true})); })()`);
  const pressSlash = key => js(`document.getElementById('user-input').dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(key)},bubbles:true,cancelable:true})); new Promise(r=>setTimeout(r,30))`);
  await check('comandos /: menu, filtro, setas, Tab e Escape', async () => {
    await typeSlash('/');
    assert.equal(await js(`document.querySelectorAll('.slash-option').length`), 13);
    if (captures) await capture('studio-slash.png');
    await typeSlash('/pro');
    await pressSlash('ArrowDown'); await pressSlash('Tab');
    assert.equal(await js(`document.getElementById('user-input').value`), '/processos ');
    await typeSlash('/'); await pressSlash('Escape');
    assert.equal(await js(`document.getElementById('slash-menu').hidden`), true);
  });
  await check('comandos /: aliases abrem configurações e seletor de modelos', async () => {
    await typeSlash('/settings'); await pressSlash('Enter');
    assert.equal(await js(`document.getElementById('settings-modal').classList.contains('active')`), true);
    await js(`document.getElementById('btn-close-modal').click()`);
    await typeSlash('/modelo'); await pressSlash('Enter');
    assert.equal(await js(`document.getElementById('tab-personalizacao').classList.contains('active')`), true);
    await js(`document.getElementById('btn-close-modal').click()`);
  });
  await check('comandos /: pedido com argumentos fica para revisão antes do envio', async () => {
    await typeSlash('/revisar src/main.ts'); await pressSlash('Enter');
    assert.match(await js(`document.getElementById('user-input').value`), /Revise o código.*src\/main.ts/);
    assert.equal(completions, 0);
    await typeSlash('/testar');
    await js(`document.querySelector('.slash-option').click(); new Promise(r=>setTimeout(r,30))`);
    assert.match(await js(`document.getElementById('user-input').value`), /Identifique e execute os testes/);
  });
  await check('comandos /: desconhecidos e argumentos inválidos não são enviados à IA', async () => {
    await typeSlash('/naoexiste'); await pressSlash('Enter');
    assert.equal(await js(`document.getElementById('user-input').value`), '/naoexiste');
    await typeSlash('/novo texto importante'); await pressSlash('Enter');
    assert.equal(await js(`document.getElementById('user-input').value`), '/novo texto importante');
    assert.equal(completions, 0);
  });
  await check('Novo chat não cria conversa vazia em série', async () => {
    const total = () => js(`document.querySelectorAll('.chat-item').length`);
    await typeSlash(''); // rascunho no campo conta como conversa em uso
    const antes = await total(), ativo = await js(`import('./out/renderer.js').then(m => m.activeChat().id)`);
    await js(`(() => { const b = document.querySelector('.btn-new-chat'); for (let i = 0; i < 5; i++) b.click(); })()`);
    assert.equal(await total(), antes, 'conversa vazia já é um chat novo');
    assert.equal(await js(`import('./out/renderer.js').then(m => m.activeChat().id)`), ativo);
    await js(`import('./out/renderer.js').then(m => { window.__chatUsado = m.activeChat(); m.activeChat().messages = [{ role: 'user', content: 'pedido' }]; })`);
    await js(`(() => { const b = document.querySelector('.btn-new-chat'); for (let i = 0; i < 5; i++) b.click(); })()`);
    assert.equal(await total(), antes + 1, 'só uma conversa nova, por mais cliques que haja');
    await js(`(() => { window.__chatUsado.messages = []; document.querySelector('[data-chat-id="${ativo}"]').click(); })()`);
  });
  await check('comandos /: acesso sem projeto e nova conversa preservando a pasta', async () => {
    await js(`document.querySelector('.btn-new-chat').click()`);
    assert.equal(await js(`document.getElementById('user-input').disabled`), false);
    await typeSlash('/config'); await pressSlash('Enter');
    assert.equal(await js(`document.getElementById('settings-modal').classList.contains('active')`), true);
    await js(`document.getElementById('btn-close-modal').click(); document.querySelector('.chat-item').click()`);
    await typeSlash('/novo'); await pressSlash('Enter');
    assert.equal(await js(`document.getElementById('selected-path').textContent`), 'fixture');
    await js(`document.querySelector('.chat-item').click()`);
    await typeSlash('');
  });
  await check('apagar chat pede confirmação no popup; Cancelar, Esc e clique fora mantêm a conversa', async () => {
    const total = () => js(`document.querySelectorAll('.chat-item').length`);
    const aberto = () => js(`document.getElementById('delete-chat-modal').classList.contains('active')`);
    const antes = await total(), id = await js(`document.querySelector('.chat-item:last-child').dataset.chatId`);
    const pede = () => js(`document.querySelector('[data-chat-id="${id}"] .chat-delete').click()`);
    assert.equal(await js(`!!document.querySelector('[data-chat-id="${id}"] .chat-delete svg')`), true, 'botão é a lixeira');
    await pede();
    assert.equal(await aberto(), true);
    assert.match(await js(`document.getElementById('delete-chat-sub').textContent`), /será apagado\. Não dá para desfazer\.$/);
    assert.equal(await js(`document.activeElement.id`), 'delete-chat-cancel');
    await js(`document.getElementById('delete-chat-cancel').click()`);
    assert.equal(await aberto(), false); assert.equal(await total(), antes);
    await pede(); await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
    assert.equal(await aberto(), false); assert.equal(await total(), antes);
    await pede(); await js(`document.getElementById('delete-chat-modal').click()`);
    assert.equal(await aberto(), false); assert.equal(await total(), antes);
    await pede(); await js(`document.getElementById('delete-chat-confirm').click()`);
    assert.equal(await aberto(), false); assert.equal(await total(), antes - 1);
    assert.equal(await js(`!!document.querySelector('[data-chat-id="${id}"]')`), false);
  });
  await check('pedido do usuário fica no topo ao rolar a resposta e o clique leva até ele', async () => {
    const espera = ms => js(`new Promise(r => setTimeout(r, ${ms}))`);
    const barra = () => js(`(() => { const b = document.getElementById('pedido-topo-btn'); return b.hidden ? null : document.getElementById('pedido-topo-texto').textContent; })()`);
    const ids = await js(`[...document.querySelectorAll('.chat-item')].map(i => i.dataset.chatId)`);
    const resposta = 'Parágrafo da resposta longa.\\n\\n'.repeat(120);
    if (ids.length < 2) { // "Novo chat" numa conversa vazia não cria outra: usa a atual antes
      await js(`import('./out/renderer.js').then(m => { window.__chatUsado = m.activeChat(); m.activeChat().messages = [{ role: 'user', content: 'pedido' }]; document.querySelector('.btn-new-chat').click(); window.__chatUsado.messages = []; })`);
      ids.push(await js(`import('./out/renderer.js').then(m => m.activeChat().id)`));
    }
    await js(`document.querySelector('[data-chat-id="${ids.at(-1)}"]').click()`);
    await js(`import('./out/renderer.js').then(m => { m.activeChat().messages = [
      { role: 'user', content: 'PEDIDO_UM explique o projeto' }, { role: 'assistant', content: '${resposta}' },
      { role: 'user', content: 'PEDIDO_DOIS agora   corrija o bug' }, { role: 'assistant', content: '${resposta}' }]; })`);
    await js(`document.querySelector('[data-chat-id="${ids[0]}"]').click()`);
    await js(`document.querySelector('[data-chat-id="${ids.at(-1)}"]').click()`);
    await espera(300);
    assert.equal(await barra(), 'PEDIDO_DOIS agora corrija o bug');
    await js(`(() => { const b = document.getElementById('chat-box'), um = document.querySelectorAll('.message.user')[0]; b.scrollTop = um.offsetTop + 600; })()`);
    for (let i = 0; i < 30 && await barra() !== 'PEDIDO_UM explique o projeto'; i++) await espera(100);
    assert.equal(await barra(), 'PEDIDO_UM explique o projeto');
    win.showInactive(); // a rolagem suave só anima com a janela visível
    await js(`document.getElementById('pedido-topo-btn').click()`);
    await espera(900);
    win.hide();
    assert.equal(await barra(), null, 'com o pedido à vista a barra some');
    assert.equal(await js(`(() => { const b = document.getElementById('chat-box').getBoundingClientRect(), u = document.querySelectorAll('.message.user')[0].getBoundingClientRect(); return u.top >= b.top - 1 && u.top < b.top + 60; })()`), true);
    await js(`document.querySelector('[data-chat-id="${ids[0]}"]').click()`);
    assert.equal(await barra(), null, 'trocar de chat esconde a barra');
  });
  await check('comandos /: menções e botão de comandos preservam o rascunho', async () => {
    await typeSlash('@');
    await js(`new Promise(r=>setTimeout(r,80))`);
    assert.equal(await js(`document.getElementById('slash-menu').hidden`), true);
    assert.equal(await js(`document.getElementById('mention-menu').hidden`), false);
    await typeSlash('Meu rascunho');
    await js(`document.getElementById('btn-slash').click()`);
    assert.equal(await js(`document.getElementById('user-input').value`), 'Meu rascunho');
    await typeSlash('');
    await js(`document.getElementById('btn-slash').click()`);
    assert.equal(await js(`document.getElementById('slash-menu').hidden`), false);
    await typeSlash('');
    assert.equal(completions, 0);
  });
  await check('provedores: adicionar, salvar, alternar e preservar chave/modelo/thinking', async () => {
    const initial = await js(`document.getElementById('active-provider').value`);
    await typeSlash('/modelo'); await pressSlash('Enter');
    await js(`document.getElementById('btn-add-provider').click(); document.getElementById('provider-name').value='Segundo provedor'; document.getElementById('api-url').value=${JSON.stringify(url + '/second/v1')}; document.getElementById('api-key').value='fixture-two'; document.getElementById('btn-refresh-models').click()`);
    await js(`new Promise((resolve,reject)=>{let n=0; const poll=()=>document.getElementById('model-name').value==='pofu-second-test'?resolve(true):++n>100?reject(new Error('Discovery failed')):setTimeout(poll,20);poll();})`);
    if (captures) await capture('studio-providers.png');
    await js(`document.getElementById('btn-save-settings').click(); new Promise(r=>setTimeout(r,120))`);
    const second = await js(`document.getElementById('active-provider').value`);
    assert.notEqual(initial, second);
    await js(`document.getElementById('btn-think').click(); const slider=document.getElementById('think-slider');slider.value='5';slider.dispatchEvent(new Event('input'));slider.dispatchEvent(new Event('change'));new Promise(r=>setTimeout(r,100))`);
    assert.equal(await js(`document.getElementById('think-current').textContent`), 'Muito alto');
    if (captures) await capture('studio-thinking.png');
    const change = id => js(`document.getElementById('active-provider').value=${JSON.stringify(id)};document.getElementById('active-provider').dispatchEvent(new Event('change'));new Promise(r=>setTimeout(r,150))`);
    await change(initial); assert.equal(await js(`document.getElementById('think-label').textContent`), 'Padrão do modelo');
    await change(second); assert.equal(await js(`document.getElementById('think-label').textContent`), 'Muito alto');
    const saved = await js(`window.electronAPI.loadStore().then(s=>s.settings)`);
    assert.equal(saved.providers.length, 2); assert.equal(saved.apiKey, 'fixture-two');
    assert.equal(saved.providers.find(p=>p.id===initial).apiKey, '');
    assert.ok(providerRequests.filter(r=>r.url==='/second/v1/models').every(r=>r.authorization==='Bearer fixture-two'));
    assert.ok(providerRequests.filter(r=>r.url==='/v1/models').every(r=>!r.authorization));
    await change(initial); await js(`document.getElementById('think-menu').hidden=true`);
  });
  if (process.env.POFU_QA_ONLY === '1') { console.log('RESULT visual and command checks passed'); return; }
  await check('thinking: xhigh chega ao servidor e recusa adapta realmente o payload', async () => {
    validateThinking = true;
    await js(`(() => { const slider=document.getElementById('think-slider');slider.value='5';slider.dispatchEvent(new Event('input'));slider.dispatchEvent(new Event('change')); })()`);
    await typeSlash('Teste sintético de thinking: responda apenas OK.'); await pressSlash('Enter');
    await js(`new Promise((resolve,reject)=>{let n=0;const poll=()=>document.getElementById('chat-box').textContent.includes('THINKING_OK')?resolve(true):++n>250?reject(new Error('Thinking request did not finish')):setTimeout(poll,40);poll();})`);
    assert.equal(thinkingBodies[0].reasoning_effort, 'xhigh');
    assert.equal(thinkingBodies[1].reasoning_effort, 'high');
    validateThinking = false;
    await js(`(() => { const slider=document.getElementById('think-slider');slider.value='0';slider.dispatchEvent(new Event('input'));slider.dispatchEvent(new Event('change')); })();new Promise(r=>setTimeout(r,80))`);
  });
  await check('trava de loop bloqueia a 3ª chamada com o mesmo resultado; métricas do cache aparecem', async () => {
    const busca = { tool: 'search_files', args: { query: 'TERMO_QUE_NAO_EXISTE_POFU' } };
    agenteRoteiro = [{ ...busca, id: 'loop-1' }, { ...busca, id: 'loop-2' }, { ...busca, id: 'loop-3' }, { content: 'FIM_ROTEIRO' }];
    await typeSlash('Teste sintético de loop.'); await pressSlash('Enter');
    await js(`new Promise((resolve,reject)=>{let n=0;const poll=()=>document.getElementById('chat-box').textContent.includes('FIM_ROTEIRO')?resolve(true):++n>250?reject(new Error('Loop script did not finish')):setTimeout(poll,40);poll();})`);
    const resultados = agenteCorpos[3].messages.filter(m => m.role === 'tool').slice(-3).map(m => m.content);
    assert.match(resultados[0], /No matches/); assert.equal(resultados[1], resultados[0]);
    assert.match(resultados[2], /^\{"error":"Loop detected/);
    const texto = await js(`document.getElementById('chat-box').textContent`);
    assert.match(texto, /cache 90%/); assert.match(texto, /leitura 512 tok\/s/);
    agenteRoteiro = null;
  });
  await check('três bloqueios seguidos da trava de loop param a execução', async () => {
    const busca = { tool: 'search_files', args: { query: 'TERMO_ATRATOR_POFU' } };
    agenteRoteiro = Array.from({ length: 8 }, (_, i) => ({ ...busca, id: 'atrator-' + i })).concat([{ content: 'NAO_DEVIA_CHEGAR' }]);
    const antes = agenteCorpos.length;
    await typeSlash('Teste sintético de atrator.'); await pressSlash('Enter');
    await js(`new Promise((resolve,reject)=>{let n=0;const poll=()=>!document.body.classList.contains('agent-running')&&document.getElementById('chat-box').textContent.includes('execução foi parada')?resolve(true):++n>300?reject(new Error('run did not stop')):setTimeout(poll,40);poll();})`);
    // 2 execuções de verdade + 3 bloqueios = 5 requisições; nenhuma depois disso.
    assert.equal(agenteCorpos.length - antes, 5);
    assert.doesNotMatch(await js(`document.getElementById('chat-box').textContent`), /NAO_DEVIA_CHEGAR/);
    agenteRoteiro = null;
  });
  await check('pasta livre: o agente escreve fora do projeto só nela, e o prompt a anuncia', async () => {
    const livre = await js(`window.electronAPI.freeDir('')`);
    assert.equal(livre.success, true);
    const alvo = join(livre.path, 'teste-livre.txt');
    const bruto = await tool('write_file', { filename: alvo, content: 'rascunho' }); const ok = JSON.parse(typeof bruto === 'string' ? bruto : bruto.text);
    assert.equal(ok.success, true, JSON.stringify(ok));
    assert.equal(readFileSync(alvo, 'utf8'), 'rascunho');
    unlinkSync(alvo);
    const fora = await tool('write_file', { filename: join(profile, 'fora.txt'), content: 'x' }).catch(e => String(e));
    assert.match(typeof fora === 'string' ? fora : JSON.stringify(fora), /outside the current workspace/);
    const prompt = await js(`Promise.all([import('./out/constants.js')]).then(([c]) => c.system_prompt('/p', false, false, false, ${JSON.stringify(livre.path)}))`);
    assert.match(prompt, /scratch folder/);
  });
  await check('vaivém de edição: a 4ª aplicação da mesma edição é recusada e três recusas param', async () => {
    writeFileSync(join(workspace, 'vaivem.js'), 'const pos = 1;\n');
    const A = { tool: 'edit_file', args: { filename: 'vaivem.js', old_text: 'const pos = 1;', new_text: 'const pos = 2;' } };
    const B = { tool: 'edit_file', args: { filename: 'vaivem.js', old_text: 'const pos = 2;', new_text: 'const pos = 1;' } };
    const ler = { tool: 'search_files', args: { query: 'VAIVEM_' } };
    agenteRoteiro = [];
    for (let i = 0; i < 8; i++) agenteRoteiro.push({ ...A, id: 'va-' + i }, { ...B, id: 'vb-' + i }, { ...ler, args: { query: 'VAIVEM_' + i }, id: 'vl-' + i });
    agenteRoteiro.push({ content: 'NAO_DEVIA_CHEGAR' });
    const antes = agenteCorpos.length;
    await typeSlash('Teste sintético de vaivém.'); await pressSlash('Enter');
    await js(`new Promise((resolve,reject)=>{let n=0;const poll=()=>!document.body.classList.contains('agent-running')&&document.getElementById('chat-box').textContent.includes('execução foi parada')?resolve(true):++n>400?reject(new Error('run did not stop')):setTimeout(poll,40);poll();})`);
    // 3 voltas aplicadas (9 chamadas); na 4ª, A e B recusadas, a busca roda, e a 5ª A é a 3ª recusa.
    assert.equal(agenteCorpos.length - antes, 13);
    assert.equal(readFileSync(join(workspace, 'vaivem.js'), 'utf8'), 'const pos = 1;\n');
    const texto = await js(`document.getElementById('chat-box').textContent`);
    assert.match(texto, /reaplicar uma edição/); assert.doesNotMatch(texto, /NAO_DEVIA_CHEGAR/); unlinkSync(join(workspace, 'vaivem.js'));
    agenteRoteiro = null;
  });
  await check('lotes de edição em texto JSON no mesmo arquivo não são vaivém, e o andamento resume a execução', async () => {
    writeFileSync(join(workspace, 'lotes.py'), Array.from({ length: 6 }, (_, i) => `linha${i} = ${i}`).join('\n') + '\n');
    agenteRoteiro = [{ tool: 'read_file', id: 'lt-r1', args: { filename: 'lotes.py' } }, { tool: 'search_files', id: 'lt-r2', args: { query: 'linha3' } }];
    for (let i = 0; i < 6; i++) agenteRoteiro.push({ tool: 'edit_file', id: 'lt-' + i, args: { filename: 'lotes.py', edits: `[{"new_text": "linha${i} = ${i}0",old_text":"linha${i} = ${i}"}]` } });
    agenteRoteiro.push({ tool: 'execute_command', id: 'lt-cmd', args: { command: 'node', args: ['-e', 'console.log("passo um");console.error("Error: motivo final");process.exit(3)'] } });
    agenteRoteiro.push({ tool: 'read_file', id: 'lt-r3', args: { filename: 'nao-existe.py' }, silencioMs: 2600 }, { content: 'FIM_LOTES' });
    const modo = await js(`import('./out/renderer.js').then(m => { const s = document.querySelector('.exec-opt[data-mode="auto"]'); s.click(); return true; })`); assert.equal(modo, true);
    await typeSlash('Teste sintético de lotes.'); await pressSlash('Enter');
    await js(`new Promise((resolve,reject)=>{let n=0;const poll=()=>/Escrevendo a chamada/.test(document.querySelector('.atividade-texto').textContent)&&/tokens/.test(document.querySelector('.atividade-meta').textContent)&&!document.getElementById('atividade').hidden?resolve(true):++n>400?reject(new Error('activity line did not show the step')):setTimeout(poll,20);poll();})`);
    assert.match(await js(`document.querySelector('.atividade-meta').textContent`), /^\d+:\d\d · ↓ \d+ tokens$/);
    if (captures) { win.setContentSize(1280, 860); win.showInactive(); await js(`document.getElementById('toast-area').replaceChildren()`); await new Promise(r => setTimeout(r, 400)); writeFileSync(join(captures, 'andamento-vivo.png'), (await win.webContents.capturePage()).toPNG()); }
    await js(`new Promise((resolve,reject)=>{let n=0;const poll=()=>!document.body.classList.contains('agent-running')&&document.getElementById('chat-box').textContent.includes('FIM_LOTES')?resolve(true):++n>400?reject(new Error('run did not finish')):setTimeout(poll,40);poll();})`);
    assert.equal(readFileSync(join(workspace, 'lotes.py'), 'utf8'), Array.from({ length: 6 }, (_, i) => `linha${i} = ${i}0`).join('\n') + '\n');
    assert.equal(await js(`document.getElementById('atividade').hidden`), true);
    assert.match(await js(`[...document.querySelectorAll('.fim-execucao')].at(-1).textContent`), /^Trabalhou por \d+:\d\d · 10 ações · 1 arquivo alterado \(\+6 −6\)$/);
    assert.equal(await js(`[...document.querySelectorAll('.tool-grupo > .tool-head .tool-title')].at(-1).textContent`), 'Leu 1 arquivo, fez 1 busca');
    const cartao = id => `document.querySelector('.tool-card[data-tool-call-id="${id}"]')`;
    assert.equal(await js(`${cartao('lt-cmd')}.dataset.estado + '|' + ${cartao('lt-cmd')}.querySelector('.tool-resumo').textContent`), 'erro|código 3 · Error: motivo final');
    assert.equal(await js(`getComputedStyle(${cartao('lt-cmd')}.querySelector('.tool-result')).display`), 'none');
    await js(`${cartao('lt-cmd')}.querySelector('.tool-head').click(); ${cartao('lt-5')}.querySelector('.tool-head').click(); new Promise(r => setTimeout(r, 200))`);
    assert.equal(await js(`getComputedStyle(${cartao('lt-cmd')}.querySelector('.tool-result')).display`), 'block');
    assert.equal(await js(`${cartao('lt-5')}.querySelector('.diff-body').hidden`), false, 'abrir a edição já mostra o diff');
    assert.match(await js(`import('./out/renderer.js').then(m => m.studioRemoteSnapshot().messages.filter(x => x.role === 'tool').map(x => x.text).join('\\n'))`), /Ler arquivo\nlotes\.py/);
    if (captures) { for (const tema of ['dark', 'light']) { await js(`document.documentElement.dataset.theme='${tema}';document.getElementById('chat-box').scrollTop=1e9`); await new Promise(r => setTimeout(r, 300)); writeFileSync(join(captures, 'andamento-' + tema + '.png'), (await win.webContents.capturePage()).toPNG()); } await js(`document.documentElement.dataset.theme='dark'`); win.hide(); }
    unlinkSync(join(workspace, 'lotes.py'));
    agenteRoteiro = null;
  });
  await check('silêncio antes da chamada mostra card de espera, que vira o card da ferramenta', async () => {
    agenteRoteiro = [{ tool: 'search_files', id: 'silencio-1', args: { query: 'TERMO_SILENCIO_POFU' }, silencioMs: 3500 }, { content: 'FIM_SILENCIO' }];
    await typeSlash('Teste do silêncio antes da chamada.'); await pressSlash('Enter');
    const espera = await js(`new Promise((resolve,reject)=>{let n=0;const poll=()=>{const c=[...document.querySelectorAll('.tool-card.viva')].at(-1);c&&/o modelo está escrevendo · 0:0[1-3]/.test(c.textContent)?resolve(c.textContent):++n>150?reject(new Error('waiting card did not appear')):setTimeout(poll,40)};poll();})`);
    assert.match(espera, /Preparando chamada/);
    await js(`new Promise((resolve,reject)=>{let n=0;const poll=()=>document.getElementById('chat-box').textContent.includes('FIM_SILENCIO')&&!document.body.classList.contains('agent-running')?resolve(true):++n>250?reject(new Error('silence script did not finish')):setTimeout(poll,40);poll();})`);
    assert.equal(await js(`document.querySelectorAll('.tool-card.viva').length`), 0);
    assert.equal(await js(`[...document.querySelectorAll('.tool-card')].filter(c=>/TERMO_SILENCIO_POFU/.test(c.textContent)).length`), 1);
    agenteRoteiro = null;
  });
  await check('Parar solta o turno mesmo com uma ferramenta pendurada', async () => {
    const corpos = agenteCorpos.length;
    agenteRoteiro = [{ tool: 'capture_page', id: 'pendurada-1', args: { url: url + '/pendurada' } }, { content: 'NAO_DEVE_CHEGAR' }];
    await typeSlash('Capture a página que nunca responde.'); await pressSlash('Enter');
    await js(`new Promise((resolve,reject)=>{let n=0;const poll=()=>[...document.querySelectorAll('.tool-card .tool-title')].at(-1)?.textContent==='Print da página'&&document.body.classList.contains('agent-running')?resolve(true):++n>250?reject(new Error('capture did not start')):setTimeout(poll,40);poll();})`);
    while (!pendurados.length) await new Promise(r => setTimeout(r, 30));
    const inicio = Date.now();
    await js(`document.getElementById('btn-send').click()`);
    await js(`new Promise((resolve,reject)=>{let n=0;const poll=()=>!document.body.classList.contains('agent-running')?resolve(true):++n>150?reject(new Error('Stop did not release the turn')):setTimeout(poll,20);poll();})`);
    assert.ok(Date.now() - inicio < 3000, 'demorou ' + (Date.now() - inicio) + 'ms');
    assert.equal(agenteCorpos.length, corpos + 1, 'depois do Parar não pode haver outra requisição ao modelo');
    const texto = await js(`document.getElementById('chat-box').textContent`);
    assert.match(texto, /Interrompida pelo Parar antes de terminar/);
    assert.equal(await js(`!!document.getElementById('continuar-barra')`), true);
    for (const res of pendurados.splice(0)) res.destroy();
    // Depois do Parar, o Continuar segue de onde parou: a última mensagem é o resultado da
    // ferramenta, então vai direto ao modelo, sem pedido novo.
    agenteRoteiro = [{ content: 'SEGUIU_DEPOIS_DO_PARAR' }];
    await js(`document.querySelector('#continuar-barra .continuar-btn').click()`);
    await js(`new Promise((resolve,reject)=>{let n=0;const poll=()=>document.getElementById('chat-box').textContent.includes('SEGUIU_DEPOIS_DO_PARAR')&&!document.body.classList.contains('agent-running')?resolve(true):++n>250?reject(new Error('continue did not run')):setTimeout(poll,40);poll();})`);
    assert.equal(agenteCorpos.at(-1).messages.at(-1).role, 'tool');
    assert.equal(await js(`document.getElementById('continuar-barra')===null`), true);
    agenteRoteiro = null;
  });
  await check('menções azuis preservam texto, espaços e e-mails', async () => {
    const draft = 'Revise @src/main.ts e @"docs/meu arquivo.md"\nContato: dev@pofu.test';
    await typeSlash(draft);
    const marks = await js(`Array.from(document.querySelectorAll('#mention-highlight .file-mention'), m=>({text:m.textContent,color:getComputedStyle(m).color}))`);
    assert.deepEqual(marks.map(m=>m.text), ['@src/main.ts', '@"docs/meu arquivo.md"']);
    assert.ok(marks.every(m=>m.color === 'rgb(114, 188, 255)'));
    assert.equal(await js(`document.getElementById('user-input').value`), draft);
    assert.equal(await js(`document.getElementById('mention-highlight').clientWidth === document.getElementById('user-input').clientWidth`), true);
    if (captures) await capture('studio-mentions.png');
    await typeSlash('');
  });
  await check('menção por autocomplete adiciona aspas e anexo azul', async () => {
    await typeSlash('@arquivo');
    await js(`new Promise(resolve => { const poll=()=>document.querySelector('.mention-item') ? resolve(true) : setTimeout(poll,20); poll(); })`);
    await pressSlash('Enter');
    await js(`new Promise(resolve => { const poll=()=>document.querySelector('.mention-chip') ? resolve(true) : setTimeout(poll,20); poll(); })`);
    assert.equal(await js(`document.getElementById('user-input').value`), '@"arquivo com espaços.md" ');
    assert.equal(await js(`getComputedStyle(document.querySelector('.mention-chip .attach-name')).color`), 'rgb(139, 204, 255)');
    await js(`document.querySelector('.mention-chip button').click()`);
    await typeSlash('');
  });
  const manyLines = 'valor\n'.repeat(12000);
  writeFileSync(join(workspace, 'many.txt'), manyLines);
  await check('read_file entrega 12000 linhas em uma chamada', async () => assert.equal(await tool('read_file', { filename: 'many.txt' }), manyLines));
  await check('read_file continua dentro de uma linha sem perda', async () => {
    const text = 'x'.repeat(310000) + 'FIM_PO FU🦆';
    writeFileSync(join(workspace, 'minified.txt'), text);
    let cursor = 0, restored = '';
    while (cursor !== null) {
      const page = await js(`window.electronAPI.readFile(${JSON.stringify(join(workspace,'minified.txt'))},{char_offset:${cursor},maxChars:31001})`);
      restored += page.content; cursor = page.nextCharOffset;
    }
    assert.equal(restored, text);
    assert.match(await tool('read_file', { filename: 'minified.txt' }), /char_offset/);
  });
  await check('read_file encontra trecho distante diretamente e aceita caminho absoluto', async () => {
    const found = await tool('read_file', { filename: join(workspace, 'minified.txt'), query: 'FIM_PO FU' });
    assert.match(found, /FIM_PO FU🦆/); assert.match(found, /matchOffset=310000/);
    assert.ok(found.length < 1500);
    assert.match(data(await tool('read_file', { filename: '../outside.txt' })).error, /outside/i);
  });
  mkdirSync(join(workspace, 'large'));
  const hash = text => createHash('sha256').update(text).digest('hex');
  await check('arquivo de 5 MiB: read_file recompõe todas as páginas com Unicode e CRLF', async () => {
    const line = 'const value = "ação 🦆";\r\n';
    const text = line.repeat(Math.ceil(5 * 1024 * 1024 / Buffer.byteLength(line))) + 'FINAL_MULTILINE_POFU';
    writeFileSync(join(workspace, 'large', 'source.txt'), text);
    let cursor = 0, restored = '', calls = 0;
    const started = Date.now();
    while (cursor < text.length) {
      const raw = await tool('read_file', { filename: 'large/source.txt', char_offset: cursor });
      const range = raw.match(/^\[File .*characters (\d+)–(\d+) of (\d+)/);
      assert.ok(range, 'Janela precisa informar intervalo e continuação');
      assert.equal(Number(range[1]), cursor);
      const end = Number(range[2]);
      assert.ok(end > cursor); assert.ok(++calls < 100);
      restored += raw.slice(raw.indexOf('\n') + 1, raw.indexOf('\n') + 1 + end - cursor);
      cursor = end;
    }
    assert.equal(restored, text); assert.equal(hash(restored), hash(text));
    largeReads.push({ test: '5 MiB, read_file real', bytes: Buffer.byteLength(text), lines: text.split('\n').length, calls, sha256: hash(restored), elapsedMs: Date.now() - started });
  });
  await check('arquivo de 20 MiB em uma linha: IPC recompõe tudo e query alcança o final', async () => {
    const text = 'x'.repeat(20 * 1024 * 1024) + 'FINAL_GIGANTE_POFU🦆';
    const filename = join(workspace, 'large', 'single.txt');
    writeFileSync(filename, text);
    let cursor = 0, restored = '', calls = 0;
    const started = Date.now();
    while (cursor !== null) {
      const page = await js(`window.electronAPI.readFile(${JSON.stringify(filename)},{char_offset:${cursor},maxChars:2097153})`);
      assert.equal(page.success, true); assert.equal(page.charOffset, cursor);
      assert.ok(page.content.length > 0); assert.ok(++calls < 20);
      restored += page.content; cursor = page.nextCharOffset;
    }
    assert.equal(hash(restored), hash(text)); assert.equal(restored, text);
    const found = await tool('read_file', { filename, query: 'FINAL_GIGANTE_POFU' });
    assert.match(found, /FINAL_GIGANTE_POFU🦆/); assert.ok(found.length < 1500);
    const search = await tool('search_files', { query: 'FINAL_GIGANTE_POFU', file_pattern: 'large/single.txt' });
    assert.match(search, new RegExp(`^1:\\[col ${20 * 1024 * 1024 + 1}\\] …x+FINAL_GIGANTE_POFU`, 'm'));
    const broad = await tool('search_files', { query: '^x+', regex: true, file_pattern: 'large/single.txt' });
    assert.match(broad, /^1:\[col 1\] x+…$/m);
    assert.ok(broad.length < 1500); assert.match(broad, /read_file with query/);
    largeReads.push({ test: '20 MiB, linha única via IPC', bytes: Buffer.byteLength(text), calls, queryCalls: 1, sha256: hash(restored), elapsedMs: Date.now() - started });
  });
  await check('arquivo acima de 25 MiB: proteção explícita sem conteúdo parcialmente perdido', async () => {
    writeFileSync(join(workspace, 'large', 'oversize.txt'), Buffer.alloc(25 * 1024 * 1024 + 1, 120));
    assert.match(data(await tool('read_file', { filename: 'large/oversize.txt' })).error, /File too large/);
  });
  await check('erros de leitura e binários', async () => {
    assert.ok(data(await tool('read_file', { filename: 'missing.txt' })).error);
    writeFileSync(join(workspace, 'binary.bin'), Buffer.from([0, 1, 2]));
    assert.match(data(await tool('read_file', { filename: 'binary.bin' })).error, /Binary/);
  });
  await check('list_files e create_directory', async () => {
    assert.equal(data(await tool('create_directory', { dirname: 'src/nested' })).success, true);
    const entries = await tool('list_files', {});
    assert.match(entries, /^many\.txt  \d+(\.\d)? KB$/m); assert.match(entries, /^src\/$/m);
    const tree = await tool('list_files', { recursive: true });
    assert.match(tree, /^\.\/\n(  .+\n)*  many\.txt$/m);
    const md = await tool('list_files', { recursive: true, pattern: '*.md' });
    assert.match(md, /arquivo com espaços\.md/); assert.doesNotMatch(md, /many\.txt/);
  });
  await check('write_file bloqueia arquivo não lido e permite arquivo novo', async () => {
    writeFileSync(join(workspace, 'protected.txt'), 'preservar');
    assert.equal(data(await tool('write_file', { filename: 'protected.txt', content: 'perdido' })).success, false);
    assert.equal(readFileSync(join(workspace, 'protected.txt'), 'utf8'), 'preservar');
    assert.equal(data(await tool('write_file', { filename: 'new.txt', content: 'const value = 1;\r\n' })).success, true);
  });
  await check('edit_file diagnostica texto antigo e permite corrigir sem terminal', async () => {
    const current = '    let ny = p.y + this.vel.y * dt;\n    this.onGround = false;\n    if (!this.collides(p.x, ny, p.z)) {\n      p.y = ny;\n    }';
    writeFileSync(join(workspace, 'stale-edit.js'), current);
    const old = current.replace('p.x, ny, p.z', 'p.x, p.y, nz');
    const failed = data(await tool('edit_file', {filename: 'stale-edit.js', old_text: old, new_text: current}));
    assert.equal(failed.success, false);
    assert.equal(failed.operation_status, 'failed');
    assert.equal(failed.replacement_present, true);
    assert.match(failed.difference.actual, /p.x, ny, p.z/);
    assert.equal(readFileSync(join(workspace, 'stale-edit.js'), 'utf8'), current);
    const changed = data(await tool('edit_file', {filename: 'stale-edit.js', old_text: failed.current_excerpt, new_text: current.replace('p.y = ny;', 'p.y = Math.max(ny, 0);')}));
    assert.equal(changed.success, true);
    assert.match(readFileSync(join(workspace, 'stale-edit.js'), 'utf8'), /Math.max/);
  });
  await check('edit_file preserva CRLF e substituições literais com cifrão', async () => {
    assert.equal(data(await tool('edit_file', { filename: 'new.txt', old_text: 'value = 1', new_text: 'value = "$&"' })).success, true);
    assert.equal(readFileSync(join(workspace, 'new.txt'), 'utf8'), 'const value = "$&";\r\n');
    assert.equal(data(await tool('edit_file', { filename: 'new.txt', old_text: 'nao existe', new_text: 'x' })).success, false);
  });
  await check('edit_file tolera indentação e aplica lote atômico', async () => {
    const py = join(workspace, 'src', 'lote.py');
    writeFileSync(py, 'def f():\n    if x:\n        return 1\n    return 2\n');
    const tolerante = data(await tool('edit_file', { filename: 'src/lote.py', old_text: 'if x:\n    return 1', new_text: 'if x:\n    log()\n    return 1' }));
    assert.equal(tolerante.success, true); assert.equal(tolerante.matched_ignoring_whitespace, true);
    assert.equal(readFileSync(py, 'utf8'), 'def f():\n    if x:\n        log()\n        return 1\n    return 2\n');
    const antes = readFileSync(py, 'utf8');
    const falhou = data(await tool('edit_file', { filename: 'src/lote.py', edits: [{ old_text: 'return 2', new_text: 'return 3' }, { old_text: 'nao existe', new_text: 'x' }] }));
    assert.equal(falhou.success, false); assert.match(falhou.error, /^edits\[1\]: Snippet not found/);
    assert.equal(readFileSync(py, 'utf8'), antes);
    const lote = data(await tool('edit_file', { filename: 'src/lote.py', edits: [{ old_text: 'return 2', new_text: 'return 3' }, { old_text: 'log()', new_text: 'trace()' }] }));
    assert.equal(lote.success, true); assert.equal(lote.edits_applied, 2); assert.deepEqual(lote.lines_edited, [5, 3]);
    assert.match(readFileSync(py, 'utf8'), /trace\(\)[\s\S]*return 3/);
  });
  await check('write_file recusa arquivo alterado em disco desde a leitura', async () => {
    const f = join(workspace, 'src', 'stale.txt');
    writeFileSync(f, 'v1');
    await tool('read_file', { filename: 'src/stale.txt' });
    writeFileSync(f, 'v2 do usuário');
    utimesSync(f, new Date(), new Date(Date.now() + 5000));
    const stale = data(await tool('write_file', { filename: 'src/stale.txt', content: 'v3' }));
    assert.equal(stale.success, false); assert.equal(stale.stale, true);
    assert.equal(readFileSync(f, 'utf8'), 'v2 do usuário');
    await tool('read_file', { filename: 'src/stale.txt' });
    assert.equal(data(await tool('write_file', { filename: 'src/stale.txt', content: 'v3' })).success, true);
    // A edição do próprio agente atualiza o mtime conhecido: a escrita seguinte não é barrada.
    assert.equal(data(await tool('edit_file', { filename: 'src/stale.txt', old_text: 'v3', new_text: 'v4' })).success, true);
    assert.equal(data(await tool('write_file', { filename: 'src/stale.txt', content: 'v5' })).success, true);
    if (process.platform === 'win32')
      assert.equal(data(await tool('write_file', { filename: 'SRC/STALE.TXT', content: 'v6' })).success, true);
  });
  await check('read_file sugere o caminho certo e não reenvia leitura sem mudança', async () => {
    const miss = data(await tool('read_file', { filename: 'lotte.py' }));
    assert.match(miss.error, /File not found/); assert.deepEqual(miss.did_you_mean, ['src/lote.py']);
    writeFileSync(join(workspace, 'src', 'dedup.txt'), 'conteúdo original\n');
    const r = await js(`import('./out/renderer.js').then(async m => {
      const chat = m.activeChat();
      const ws = ${JSON.stringify(workspace)};
      const call = id => ({ role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name: 'read_file', arguments: '{}' } }] });
      chat.messages.push(call('dedup-1'));
      const first = await m.runTool('read_file', { filename: 'src/dedup.txt' }, ws, 'dedup-1');
      chat.messages.push({ role: 'tool', tool_call_id: 'dedup-1', name: 'read_file', content: first });
      const second = await m.runTool('read_file', { filename: 'src/dedup.txt' }, ws, 'dedup-2');
      const other = await m.runTool('read_file', { filename: 'src/dedup.txt', query: 'original' }, ws, 'dedup-3');
      chat.messages.splice(-2);
      return { first, second, other };
    })`);
    assert.equal(r.first, 'conteúdo original\n');
    assert.equal(JSON.parse(r.second).unchanged, true); assert.match(JSON.parse(r.second).note, /history:dedup-1/);
    assert.match(r.other, /original/);
  });
  await check('list_definitions mostra a estrutura sem os corpos', async () => {
    writeFileSync(join(workspace, 'src', 'modulo.ts'), 'export class Carrinho {\n  total(): number {\n    return 1;\n  }\n}\nexport function soma(a: number, b: number) {\n  return a + b;\n}\n');
    assert.equal(await tool('list_definitions', { path: 'src/modulo.ts' }),
      'src/modulo.ts (9 lines)\n  1: export class Carrinho\n    2: total(): number\n  6: export function soma(a: number, b: number)');
    const pasta = await tool('list_definitions', { path: 'src' });
    assert.match(pasta, /^src\/lote\.py \(\d+ lines\)$/m); assert.match(pasta, /^src\/modulo\.ts \(9 lines\)$/m);
    const falta = data(await tool('list_definitions', { path: 'src/modulx.ts' }));
    assert.match(falta.error, /Path not found/); assert.deepEqual(falta.did_you_mean, ['src/modulo.ts']);
    assert.match(data(await tool('list_definitions', { path: 'many.txt' })).error, /does not support/);
  });
  await check('read_file de código grande devolve a estrutura; full: true devolve tudo', async () => {
    const fontes = Array.from({ length: 1500 }, (_, i) => `export function f${i}(x: number) {\n  return x * ${i} + 1; // comentário comentário\n}`).join('\n');
    writeFileSync(join(workspace, 'src', 'enorme.ts'), fontes);
    const est = await tool('read_file', { filename: 'src/enorme.ts' });
    assert.match(est, /^\[File "src\/enorme\.ts" is large: [\d,]+ characters \(~[\d,]+ tokens\), 4500 lines\./);
    assert.match(est, /^  31: export function f10\(x: number\)$/m);
    // Teto de 400 definições por arquivo: o resto é indicado, não despejado.
    assert.match(est, /more definitions omitted; read_file with query/);
    // A estrutura não conta como ter lido o arquivo: reescrever continua bloqueado.
    assert.equal(data(await tool('write_file', { filename: 'src/enorme.ts', content: 'x' })).success, false);
    assert.match(await tool('read_file', { filename: 'src/enorme.ts', query: 'function f999(' }), /return x \* 999 \+ 1/);
    const tudo = await tool('read_file', { filename: 'src/enorme.ts', full: true });
    assert.ok(tudo.startsWith('export function f0(') && tudo.includes('function f1499('));
  });
  await check('MCP: servidor do formulário vira ferramenta do agente e sai ao ser removido', async () => {
    const mcpNomes = () => js(`import('./out/renderer.js').then(m => m.activeTools().map(t => t.function.name).filter(n => n.startsWith('mcp__')))`);
    const salvaMcp = (texto) => js(`(() => { document.getElementById('btn-open-settings').click(); const t = document.getElementById('input-mcp'); t.value = ${JSON.stringify(texto)}; t.dispatchEvent(new Event('input', { bubbles: true })); document.getElementById('btn-save-settings').click(); })()`);
    const esperaMcp = (condicao, erro) => js(`new Promise((resolve, reject) => { let n = 0; const poll = () => import('./out/renderer.js').then(m => { const nomes = m.activeTools().map(t => t.function.name); (${condicao}) ? resolve(true) : ++n > 300 ? reject(new Error(${JSON.stringify(erro)} + ': ' + document.getElementById('mcp-status').innerText)) : setTimeout(poll, 50); }); poll(); })`);
    await salvaMcp(JSON.stringify({ mcpServers: { fake: { command: 'node', args: [resolve('scripts/fixtures/mcp-fake.mjs')] } } }, null, 2));
    await esperaMcp(`nomes.includes('mcp__fake__somar')`, 'MCP did not connect');
    assert.deepEqual(await mcpNomes(), ['mcp__fake__somar', 'mcp__fake__anotar', 'mcp__fake__falhar', 'mcp__fake__print']);
    assert.equal(await tool('mcp__fake__somar', { a: 2, b: 3 }), '5');
    assert.deepEqual(data(await tool('somar', { a: 2, b: 3 })).did_you_mean, ['mcp__fake__somar']);
    assert.match(data(await tool('mcp__fake__falhar', {})).error, /falha proposital/);
    const print = await tool('mcp__fake__print', {});
    assert.equal(typeof print, 'object', 'imagem do MCP volta como print, não só texto');
    assert.match(print.text, /^tela\n\[image/);
    assert.equal(dirname(print.image.path), join(profile, 'screenshots'));
    assert.equal(readFileSync(print.image.path).subarray(1, 4).toString('ascii'), 'PNG');
    assert.match(print.image.dataUrl, /^data:image\/png;base64,/);
    assert.deepEqual([print.image.width, print.image.height], [1, 1]);
    const quebrada = await tool('mcp__fake__print', { quebrada: true });
    assert.equal(typeof quebrada, 'string', 'imagem que não decodifica fica só descrita');
    assert.match(quebrada, /^tela\n\[image: image\/png, 0 KB — not shown as text\]$/);
    const schema = await js(`import('./out/renderer.js').then(m => m.activeTools().find(t => t.function.name === 'mcp__fake__somar').function.parameters)`);
    assert.equal(schema.$schema, undefined); assert.deepEqual(schema.required, ['a', 'b']);
    assert.match(await js(`document.querySelector('#mcp-status [data-server="fake"]').innerText`), /● 4 ferramenta\(s\), ~\d+ tokens por mensagem/);
    if (captures) { await js(`document.getElementById('btn-open-settings').click(); document.querySelector('[data-tab="tab-mcp"]').click(); document.getElementById('mcp-status').scrollIntoView()`); await capture('studio-mcp.png'); await js(`document.getElementById('btn-save-settings').click()`); }
    await salvaMcp('{ quebrado');
    assert.match(await js(`document.getElementById('settings-dirty').innerText`), /MCP: o JSON não é válido/);
    await js(`(() => { const t = document.getElementById('input-mcp'); t.value = ''; t.dispatchEvent(new Event('input', { bubbles: true })); document.getElementById('btn-save-settings').click(); })()`);
    await esperaMcp(`!nomes.some(n => n.startsWith('mcp__'))`, 'MCP tools were not removed');
  });
  await check('MCP: servidor que não responde não segura as ferramentas dos outros', async () => {
    const fake = resolve('scripts/fixtures/mcp-fake.mjs');
    const salva = texto => js(`(() => { document.getElementById('btn-open-settings').click(); const t = document.getElementById('input-mcp'); t.value = ${JSON.stringify(texto)}; t.dispatchEvent(new Event('input', { bubbles: true })); document.getElementById('btn-save-settings').click(); })()`);
    const espera = async (condicao, erro) => { for (let i = 0; i < 300; i++) { if (await js(`import('./out/renderer.js').then(m => { const nomes = m.activeTools().map(t => t.function.name); return ${condicao}; })`)) return; await new Promise(r => setTimeout(r, 50)); } throw new Error(erro); };
    await salva(JSON.stringify({ mcpServers: { mudo: { command: 'node', args: [fake, '--mudo'] }, bom: { command: 'node', args: [fake] } } }));
    await espera(`nomes.includes('mcp__bom__somar')`, 'o servidor bom ficou preso ao mudo');
    const linha = nome => js(`document.querySelector('#mcp-status [data-server="${nome}"]').innerText`);
    assert.match(await linha('mudo'), /conectando/);
    assert.match(await linha('bom'), /● 4 ferramenta/);
    assert.equal(await tool('mcp__bom__somar', { a: 2, b: 3 }), '5');
    await salva('');
    await espera(`!nomes.some(n => n.startsWith('mcp__'))`, 'MCP tools were not removed');
  });
  await check('delete_file mantém a proteção de leitura', async () => {
    assert.equal(data(await tool('delete_file', { filename: 'protected.txt' })).success, false);
    await tool('read_file', { filename: 'protected.txt' });
    assert.equal(data(await tool('delete_file', { filename: 'protected.txt' })).success, true);
  });
  await check('delete_file trata ausência e falha sem exceção IPC ou exclusão indevida', async () => {
    const absent = await tool('delete_file', {filename: 'already-missing.txt'});
    assert.equal(data(absent).success, true);
    assert.equal(data(absent).already_absent, true);
    assert.equal(data(absent).deleted, false);
    assert.equal(absent.alteracao, undefined);
    const again = data(await tool('delete_file', {filename: 'protected.txt'}));
    assert.equal(again.already_absent, true);
    const directory = await js(`window.electronAPI.deleteFile(${JSON.stringify(join(workspace, 'src'))})`);
    assert.equal(directory.success, false);
    assert.equal(directory.deleted, false);
    assert.ok(directory.code);
    assert.ok(readdirSync(workspace).includes('src'));
  });
  await check('search_files localiza termo no meio de linha minificada', async () => {
    const line = 'a'.repeat(10000) + 'ALVO_POFU' + 'z'.repeat(10000);
    writeFileSync(join(workspace, 'search.txt'), line);
    const result = await tool('search_files', { query: 'ALVO_POFU', file_pattern: '*.txt' });
    assert.match(result, /^search\.txt\n1:\[col 10001\] …a+ALVO_POFUz+…$/m);
    // O oversize.txt (>25 MiB) de um teste anterior é pulado e o resultado diz isso.
    assert.match(await tool('search_files', { query: 'ALVO_POFU', output_mode: 'files' }), /^1 file with 1 matching line:\nsearch\.txt: 1\n1 file\(s\) over 25 MiB were not scanned\.$/);
    // many.txt tem 12000 linhas com "valor": a contagem para no teto e diz isso.
    assert.equal(await tool('search_files', { query: 'valor', file_pattern: 'many.txt', output_mode: 'count' }),
      '10000 matching lines in 1 file (scanned 1).\nCount capped at 10000 matching lines; narrow the query or file_pattern.');
  });
  await check('search_files pagina e valida regex', async () => {
    const first = await tool('search_files', { query: 'valor', file_pattern: 'many.txt', max_results: 2 });
    assert.match(first, /continue with offset=2:/);
    const next = await tool('search_files', { query: 'valor', file_pattern: 'many.txt', max_results: 2, offset: 2 });
    assert.match(next, /^many\.txt\n1-valor\n2-valor\n3:valor\n4:valor\n5-valor\n6-valor$/m);
    assert.ok(data(await tool('search_files', { query: '[', regex: true })).error);
  });
  await check('execute_command preserva argumentos literais sem shell nem temporários', async () => {
    const literal = 'aspas " e \' & | > < %PATH% $HOME ; acentuação';
    const result = data(await tool('execute_command', { command: 'node', args: ['-e', 'console.log(process.argv[1])', literal] }));
    assert.equal(result.exitCode, 0);
    assert.equal(result.stdout.trim(), literal);
    const colorido = data(await tool('execute_command', { command: 'node', args: ['-e', "const e=String.fromCharCode(27);process.stdout.write(e+'[31mRED'+e+'[0m'+String.fromCharCode(13,10))"] }));
    assert.equal(colorido.stdout, 'RED\n'); assert.equal(colorido.command, undefined);
    assert.equal(colorido.stderr, undefined); assert.equal(colorido.stdoutDropped, undefined);
    const failed = data(await tool('execute_command', {command:'node', args:['-e','process.exit(7)']}));
    assert.equal(failed.exitCode, 7); assert.equal(failed.failure_kind, 'command_exit');
    assert.equal(failed.success, false); assert.equal(failed.operation_status, 'failed');
    assert.equal(result.success, true); assert.equal(result.operation_status, 'completed');
    const invalid = data(await tool('execute_command', {command:'node', args:'not-an-array'}));
    assert.equal(invalid.success, false);
    const unknown = data(await tool('stop_process', {pid: -12345}));
    assert.equal(unknown.success, false); assert.ok(Array.isArray(unknown.managed_pids));
    assert.match(unknown.hint, /list_processes/);
  });
  await check('execute_command preserva stdout acima do antigo teto', async () => {
    const result = data(await tool('execute_command', { command: `node -e "process.stdout.write('x'.repeat(22000)+'FIM')"` }));
    assert.equal(result.exitCode, 0); assert.equal(result.stdout.length, 22003);
    const logs = data(await tool('read_process_output', { pid: result.pid }));
    assert.equal(logs.stdout, result.stdout);
  });
  await check('processos: aguardar, listar e rejeitar PID desconhecido', async () => {
    const started = data(await tool('execute_command', { command: `node -e "console.log('Listening on test');setTimeout(()=>console.log('FINAL_OK'),1000)"` }));
    assert.equal(started.backgrounded, true);
    const result = data(await tool('wait_for_process', { pid: started.pid, timeout_ms: 5000 }));
    assert.equal(result.exitCode, 0); assert.match(result.stdout, /FINAL_OK/);
    const listed = data(await tool('list_processes', {}));
    assert.ok(listed.finished.some(p => p.pid === started.pid));
    assert.equal(listed.running_count, listed.running.length);
    assert.ok(listed.finished.every(p => p.status !== 'running'));
    assert.equal(data(await tool('stop_process', { pid: 2147483647 })).success, false);
  });
  await check('stop_process encerra somente um processo gerenciado vivo', async () => {
    const started = data(await tool('execute_command', { command: `node -e "console.log('Listening on fixture');setInterval(()=>{},1000)"` }));
    const active = data(await tool('list_processes', {}));
    assert.ok(active.running.some(p => p.pid === started.pid));
    assert.equal(started.operation_status, 'running');
    assert.equal(data(await tool('stop_process', { pid: started.pid })).success, true);
    let status;
    for (let i = 0; i < 30; i++) {
      status = data(await tool('read_process_output', { pid: started.pid })).status;
      if (status === 'exited') break;
      await new Promise(r => setTimeout(r, 200));
    }
    assert.equal(status, 'exited');
  });
  let savedHttp;
  await check('HTTP grande é recuperável sem repetir POST', async () => {
    const raw = await tool('http_request', { url: url + '/large', method: 'POST', body: '{}' });
    const result = data(raw);
    assert.equal(result.status, 200); assert.ok(result.result_id);
    const found = data(await tool('read_tool_result', { result_id: result.result_id, query: 'POFU_HTTP_MIDDLE' }));
    assert.match(found.content, /POFU_HTTP_MIDDLE/); assert.equal(posts, 1);
    savedHttp = await js(`import('./out/renderer.js').then(m => {
      const message={role:'tool',name:'http_request',tool_call_id:'saved-http',content:${JSON.stringify(raw)}};
      m.retainToolOutput(message); return message;
    })`);
    assert.match(savedHttp.retainedResult.text, /POFU_HTTP_MIDDLE/);
    assert.equal(savedHttp.content.includes('POFU_HTTP_MIDDLE'), false);
    const payload = await js(`import('./out/renderer.js').then(m => m.toApiMessages([${JSON.stringify(savedHttp)}]))`);
    assert.equal(JSON.stringify(payload).includes('retainedResult'), false);
    assert.equal(JSON.stringify(payload).includes('POFU_HTTP_MIDDLE'), false);
  });
  await check('fetch_url preserva texto além dos antigos 6000 caracteres', async () => {
    const result = data(await tool('fetch_url', { url: url + '/page' }));
    assert.ok(result.content.length > 20000); assert.equal(result.truncated, undefined);
  });
  await check('capture_page devolve imagem e texto de página real', async () => {
    const result = await tool('capture_page', { url: url + '/page', width: 800, height: 600, crop_selector: 'h1', wait_ms: 50 });
    assert.ok(result.image?.path, typeof result === 'string' ? result : JSON.stringify(result)); assert.match(data(result).visible_text, /Pofu funcionando/);
  });
  await check('capture_page preserva booleanos e separa falha de script', async () => {
    const good = data(await tool('capture_page', {url: url + '/page', wait_ms: 0, script: 'return {colChao:true, colAr:false};'}));
    assert.deepEqual(good.script_result, {colChao:true, colAr:false});
    assert.equal(good.script_status, 'completed');
    const bad = data(await tool('capture_page', {url: url + '/page', wait_ms: 0, script: 'throw new Error("SCRIPT_FAILED_FIXTURE");'}));
    assert.equal(bad.ok, true);
    assert.equal(bad.script_status, 'failed');
    assert.match(bad.script_error, /SCRIPT_FAILED_FIXTURE/);
  });
  await check('capture_page com alert() não abre diálogo nem trava', async () => {
    const inicio = Date.now();
    const result = data(await tool('capture_page', { url: url + '/trava-alert', wait_ms: 0 }));
    assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
    assert.match(result.visible_text, /Página com alerta/);
    assert.ok(Date.now() - inicio < 5000, 'demorou ' + (Date.now() - inicio) + 'ms');
  });
  await check('capture_page com script que nunca termina devolve dentro do prazo', async () => {
    process.env.POFU_CAPTURE_SCRIPT_MS = '1500';
    try {
      const inicio = Date.now();
      const result = data(await tool('capture_page', { url: url + '/page', wait_ms: 0, script: 'await new Promise(() => {});' }));
      assert.equal(result.ok, true); assert.equal(result.script_status, 'failed');
      assert.match(result.script_error, /did not finish within 1\.5 s/);
      assert.ok(Date.now() - inicio < 10000, 'demorou ' + (Date.now() - inicio) + 'ms');
    } finally { delete process.env.POFU_CAPTURE_SCRIPT_MS; }
  });
  await check('capture_page de página presa num laço infinito devolve em vez de pendurar', async () => {
    Object.assign(process.env, { POFU_CAPTURE_STEP_MS: '1000', POFU_CAPTURE_FRAME_MS: '2000' });
    try {
      const inicio = Date.now();
      const result = data(await tool('capture_page', { url: url + '/trava-laco', wait_ms: 300 }));
      assert.ok(Date.now() - inicio < 15000, 'demorou ' + (Date.now() - inicio) + 'ms');
      assert.ok(result.ok || /did not produce a frame/.test(result.error), JSON.stringify(result).slice(0, 300));
    } finally { delete process.env.POFU_CAPTURE_STEP_MS; delete process.env.POFU_CAPTURE_FRAME_MS; }
  });
  const pixel = (arquivo, x, y) => {
    const img = nativeImage.createFromPath(arquivo), b = img.toBitmap(), i = (y * img.getSize().width + x) * 4;
    return [b[i + 2], b[i + 1], b[i]];
  };
  await check('capture_page espera a página assentar em vez de fotografar "Loading..."', async () => {
    const result = data(await tool('capture_page', { url: url + '/assenta' }));
    assert.match(result.visible_text, /DADOS_CHEGARAM/); assert.equal(result.not_settled, undefined);
  });
  await check('capture_page: jogo em laço sai sem esperar os 8 s, e steps jogam com teclado de verdade', async () => {
    let inicio = Date.now();
    const parado = data(await tool('capture_page', { url: url + '/jogo' }));
    assert.equal(parado.not_settled, undefined); assert.match(parado.animation_loop, /game or animation loop/);
    assert.ok(Date.now() - inicio < 5000, 'demorou ' + (Date.now() - inicio) + 'ms');
    const jogado = data(await tool('capture_page', { url: url + '/jogo', script: 'x', steps: [
      { key: 'ArrowRight', hold_ms: 800, frames: 2, eval: 'x' }, { wait_ms: 300, eval: 'x', shot: true }, { click: '#nao-existe' }, { eval: 'x' }
    ] }));
    assert.equal(jogado.script_result, '20', 'script sem return devolve a última expressão');
    assert.deepEqual(jogado.steps.map(p => p.frames), [[1, 2], [3], undefined]);
    assert.ok(Number(jogado.steps[0].value) > 60, 'segurar → por 800 ms andou ' + jogado.steps[0].value);
    assert.equal(jogado.steps[1].value, jogado.steps[0].value, 'soltou a tecla: parou');
    assert.match(jogado.steps[2].error, /not found/); assert.equal(jogado.steps.length, 3);
    const [largura] = jogado.size.split('x').map(Number);
    assert.ok(largura > 1000, 'grade de 2 colunas: ' + jogado.size);
    assert.match(String(data(await tool('capture_page', { url: url + '/jogo', steps: [{ key: 'Banana' }] })).error), /unknown key/);
  });
  await check('capture_page diz o que ainda carregava quando a página não assenta', async () => {
    process.env.POFU_CAPTURE_SETTLE_MS = '1200';
    try {
      const inicio = Date.now();
      const result = data(await tool('capture_page', { url: url + '/sem-fim' }));
      assert.match(result.not_settled, /loading indicator is still on screen \("Loading\.\.\."\)/);
      assert.ok(Date.now() - inicio < 6000, 'demorou ' + (Date.now() - inicio) + 'ms');
    } finally { delete process.env.POFU_CAPTURE_SETTLE_MS; }
  });
  await check('capture_page de página inteira não estica o hero de 100vh', async () => {
    const result = await tool('capture_page', { url: url + '/hero', full_page: true });
    assert.deepEqual([result.image.width, result.image.height], [1280, 1400]);
    assert.deepEqual(pixel(result.image.path, 50, 1000), [204, 0, 0]);
  });
  await check('capture_page de página inteira desenrola o painel que rola por dentro', async () => {
    const result = await tool('capture_page', { url: url + '/painel', full_page: true });
    assert.equal(result.image.height, 2000); assert.match(data(result).full_page_note, /scrolls inside main/);
  });
  await check('capture_page recorta inteiro o elemento maior que a área de rolagem em que está', async () => {
    const result = await tool('capture_page', { url: url + '/chat', crop_selector: '#msg' });
    // 16 px de folga em volta: o elemento ocupa o recorte todo, sem o cabeçalho por cima.
    assert.deepEqual([result.image.width, result.image.height], [532, 1532]);
    for (const [x, y] of [[20, 20], [510, 20], [20, 1510], [510, 1510], [266, 766]]) assert.deepEqual(pixel(result.image.path, x, y), [255, 0, 255], `${x},${y}`);
    assert.match(data(result).crop_note, /larger than its scroll area \(div#log\)/);
  });
  await check('capture_page tira do recorte a barra fixa que ficaria sobre um elemento maior que a janela', async () => {
    const result = await tool('capture_page', { url: url + '/barra', crop_selector: '#alto' });
    assert.equal(result.image.height, 1832);
    for (const y of [20, 400, 916, 1400, 1810]) assert.deepEqual(pixel(result.image.path, 150, y), [255, 0, 255], `y=${y}`);
    assert.match(data(result).crop_note, /pinned over the element: header/);
  });
  await check('capture_page de página inteira leva a lateral fixa até o fim', async () => {
    const result = await tool('capture_page', { url: url + '/lateral', full_page: true });
    assert.equal(result.image.height, 3000);
    assert.deepEqual(pixel(result.image.path, 100, 2900), [255, 0, 255]);
  });
  await check('capture_page avisa o que ficou abaixo da dobra e quantos elementos o seletor casou', async () => {
    assert.match(data(await tool('capture_page', { url: url + '/lateral' })).below_the_fold, /first 800 px of 3000 px of the page.*full_page: true/);
    assert.match(data(await tool('capture_page', { url: url + '/chat' })).below_the_fold, /inside div#log/);
    assert.equal(data(await tool('capture_page', { url: url + '/cache' })).below_the_fold, undefined);
    assert.match(data(await tool('capture_page', { url: url + '/cartoes', crop_selector: '.card' })).crop_note, /matches 3 elements/);
  });
  await check('booleano e número enviados como texto pelo modelo são convertidos pelo schema', async () => {
    const primeira = await tool('capture_page', { url: url + '/lateral', full_page: 'False', width: '800' });
    assert.deepEqual([primeira.image.width, primeira.image.height], [800, 800]);
    assert.equal((await tool('capture_page', { url: url + '/lateral', full_page: 'True' })).image.height, 3000);
    const lista = data(await tool('execute_command', { command: 'node', args: '["-e", "console.log(6 * 7)"]' }));
    assert.match(String(lista.stdout), /42/, JSON.stringify(lista));
    writeFileSync(join(workspace, 'lote-texto.js'), 'const a = 1;\nconst b = 2;\n');
    const semAspa = '[{"new_text": "const a = 10;",old_text":"const a = 1;"},{"new_text": "const b = 20;",old_text":"const b = 2;"}]';
    const lote = data(await tool('edit_file', { filename: 'lote-texto.js', edits: semAspa }));
    assert.equal(lote.success, true, JSON.stringify(lote));
    assert.equal(readFileSync(join(workspace, 'lote-texto.js'), 'utf8'), 'const a = 10;\nconst b = 20;\n');
    const quebrado = data(await tool('edit_file', { filename: 'lote-texto.js', edits: '[{"old_text": "const a' }));
    assert.match(quebrado.error, /edits arrived as a string that is not valid JSON/);
    unlinkSync(join(workspace, 'lote-texto.js'));
  });
  await check('list_files de pasta que não existe devolve erro legível', async () => {
    const result = data(await tool('list_files', { subpath: 'pasta-que-nao-existe' }));
    assert.match(result.error, /ENOENT|no such file/i); assert.doesNotMatch(result.error, /is not a function/);
  });
  await check('execute_command com a linha inteira em command ignora args em vez de dar ENOENT', async () => {
    for (const args of [[], ['-e', 'console.log(40+2)']]) {
      const result = data(await tool('execute_command', { command: 'node -e "console.log(40+2)"', args }));
      assert.match(JSON.stringify(result), /42/); assert.doesNotMatch(JSON.stringify(result), /ENOENT/);
    }
    assert.match(JSON.stringify(data(await tool('execute_command', { command: 'node', args: ['-e', 'console.log("a b".length)'] }))), /3/);
  });
  await check('capture_page não reaproveita CSS antigo do cache', async () => {
    corCss = '#f00'; const antes = await tool('capture_page', { url: url + '/cache' });
    corCss = '#00f'; const depois = await tool('capture_page', { url: url + '/cache' });
    assert.deepEqual([pixel(antes.image.path, 50, 50), pixel(depois.image.path, 50, 50)], [[255, 0, 0], [0, 0, 255]]);
  });
  await check('capture_page abre HTML do projeto pelo caminho e recorta canvas desenhado uma vez', async () => {
    const arquivo = join(workspace, 'grafico.html');
    writeFileSync(arquivo, '<canvas width="300" height="150"></canvas><script>const x = document.querySelector("canvas").getContext("2d"); x.fillStyle = "#f00"; x.fillRect(0, 0, 300, 150)</script>');
    try {
      const result = await tool('capture_page', { url: 'grafico.html', crop_selector: 'canvas' });
      assert.match(data(result).url, /^file:.*grafico\.html$/);
      assert.deepEqual(pixel(result.image.path, 100, 60), [255, 0, 0]); // em branco antes do fundo
    } finally { unlinkSync(arquivo); }
  });
  await check('ask_user aguarda seleção e devolve a escolha', async () => {
    const pending = tool('ask_user', { question: 'Escolha uma opção de teste', options: ['Primeira', 'Segunda'] });
    await js(`new Promise(resolve => { const poll = () => document.querySelector('#question-options button') ? resolve(true) : setTimeout(poll, 20); poll(); })`);
    await js(`document.querySelector('#question-options button').click(); document.getElementById('question-send').click()`);
    assert.deepEqual(data(await pending).selected, ['Primeira']);
  });
  await check('web_search rejeita consulta vazia antes de acessar provedores', async () => {
    assert.match(data(await tool('web_search', { query: ' ' })).error, /must not be empty/);
  });
  await check('histórico truncado não deixa marca de poda compactando o resultado novo', async () => {
    const r = await js(`import('./out/renderer.js').then(m => {
      const chat = m.activeChat();
      const salvo = { msgs: chat.messages, manual: chat.podaManualAte, auto: chat.podaAutoAte };
      const tool = i => ({ role: 'tool', tool_call_id: 'p' + i, name: 'read_file', content: 'resultado ' + i });
      // Estado real visto num chat salvo: marcas de um histórico de 1794 mensagens, chat com 4.
      chat.podaManualAte = 1794; chat.podaAutoAte = 1781;
      chat.messages = [0, 1, 2, 3].map(tool);
      const cortes = m.compactToolResults(chat.messages).size;
      const curado = [chat.podaManualAte, chat.podaAutoAte];
      // E o truncamento de agora em diante já leva as marcas junto.
      chat.messages = Array.from({ length: 30 }, (_, i) => tool(i));
      chat.podaManualAte = 25; chat.podaAutoAte = 20;
      m.truncaHistorico(chat, 10);
      const truncado = [chat.messages.length, chat.podaManualAte, chat.podaAutoAte];
      chat.messages = salvo.msgs; chat.podaManualAte = salvo.manual; chat.podaAutoAte = salvo.auto;
      return { cortes, curado, truncado };
    })`);
    assert.equal(r.cortes, 0); assert.deepEqual(r.curado, [0, 0]); assert.deepEqual(r.truncado, [10, 10, 10]);
  });
  if (process.platform === 'win32') await check('atalho do Windows com ícone apontando para .exe que sumiu é reparado', async () => {
    const { shell } = require('electron');
    const { reparaIconeDoAtalho } = await import(pathToFileURL(resolve('out/atalho-windows.js')).href);
    const lnk = join(profile, 'Pofu teste.lnk'), outro = join(profile, 'Outro app.lnk');
    // Como fica depois de mover a pasta: alvo corrigido pelo Windows, ícone na pasta antiga.
    assert.ok(shell.writeShortcutLink(lnk, 'create', { target: process.execPath, icon: join(profile, 'pasta-antiga', 'app.exe'), iconIndex: 0, appUserModelId: 'com.pofu.teste.aumid' }));
    assert.equal(reparaIconeDoAtalho(shell, lnk, process.execPath), 'reparado');
    const depois = shell.readShortcutLink(lnk);
    assert.equal(depois.icon.toLowerCase(), process.execPath.toLowerCase());
    assert.equal(depois.appUserModelId, 'com.pofu.teste.aumid');
    assert.equal(reparaIconeDoAtalho(shell, lnk, process.execPath), 'ok');
    assert.ok(shell.writeShortcutLink(outro, 'create', { target: 'C:\\Windows\\notepad.exe', icon: join(profile, 'sumiu.exe'), iconIndex: 0 }));
    assert.equal(reparaIconeDoAtalho(shell, outro, process.execPath), 'alheio');
    assert.equal(reparaIconeDoAtalho(shell, join(profile, 'nao-existe.lnk'), process.execPath), 'ausente');
  });
  await check('mensagem enviada durante a execução vai ao modelo com a nota de responder primeiro', async () => {
    const r = await js(`import('./out/renderer.js').then(m => {
      const api = m.toApiMessages([{ role: 'user', content: 'faz o jogo' }, { role: 'user', content: 'oq vc ta fazendo?', duranteExecucao: true }]);
      return api.map(x => x.content);
    })`);
    assert.equal(r[0], 'faz o jogo');
    assert.match(r[1], /^oq vc ta fazendo\?\n\n\[System: The user sent this message while you were working/);
  });
  await check('compactação preserva resultado recente e o histórico original', async () => {
    const result = await js(`import('./out/renderer.js').then(m => {
      const messages = Array.from({length: 6}, (_, i) => ({role:'tool', tool_call_id:'t'+i, content:'a'.repeat(i===5?70000:90000)}));
      const sizes = messages.map(m=>m.content.length);
      const cuts = m.compactToolResults(messages);
      return { newestCut:cuts.has(5), count:cuts.size, unchanged:messages.every((m,i)=>m.content.length===sizes[i]), notices:[...cuts.values()] };
    })`);
    assert.equal(result.newestCut, false); assert.equal(result.unchanged, true);
    assert.ok(result.count > 0); assert.match(result.notices[0], /read_tool_result/);
  });
  await check('nenhum arquivo temporário criado pelas ferramentas de leitura', async () => {
    assert.deepEqual(readdirSync(workspace).sort(), ['arquivo com espaços.md','binary.bin','large','many.txt','minified.txt','new.txt','search.txt','src','stale-edit.js']);
    assert.deepEqual(readdirSync(join(workspace, 'large')).sort(), ['oversize.txt','single.txt','source.txt']);
  });
  await check('resultado compactado é recuperável depois de recarregar o app', async () => {
    await js(`window.electronAPI.loadStore().then(store => {
      store.chats.qa.messages = [
        { role:'user',content:'Revise @"arquivo com espaços.md"\\nPreserve as linhas.',attachments:[{name:'arquivo com espaços.md',mention:true,content:'Conteúdo de teste.'}] },
        { role:'assistant', content:null, tool_calls:[{id:'saved-command',type:'function',function:{name:'execute_command',arguments:'{}'}}] },
        { role:'tool',tool_call_id:'saved-command',name:'execute_command',content:JSON.stringify({stdout:'a'.repeat(40000)+'POFU_PERSISTIDO',exitCode:0}) },
        { role:'assistant',content:null,tool_calls:[{id:'saved-http',type:'function',function:{name:'http_request',arguments:'{}'}}] },
        ${JSON.stringify(savedHttp)}
      ];
      return window.electronAPI.saveStore(store);
    })`);
    win.reload();
    await new Promise(r => win.webContents.once('did-finish-load', r));
    await js(`new Promise(resolve => { const poll = () => document.querySelector('.tool-card') ? resolve(true) : setTimeout(poll,20); poll(); })`);
    assert.equal(await js(`document.querySelector('.message.user .file-mention').textContent`), '@"arquivo com espaços.md"');
    assert.equal(await js(`getComputedStyle(document.querySelector('.user-message-text')).whiteSpace`), 'pre-wrap');
    assert.match(await js(`document.querySelector('.user-message-text').innerText`), /\nPreserve as linhas\./);
    assert.equal(await js(`getComputedStyle(document.querySelector('.msg-attach-chip.mention-chip')).color`), 'rgb(139, 204, 255)');
    const recovered = data(await tool('read_tool_result', { result_id: 'history:saved-command', query: 'POFU_PERSISTIDO' }));
    assert.match(recovered.content, /POFU_PERSISTIDO/);
    const full = data(await tool('read_tool_result', { result_id: savedHttp.retainedResult.id, query: 'POFU_HTTP_MIDDLE' }));
    assert.match(full.content, /POFU_HTTP_MIDDLE/);
    const history = data(await tool('read_tool_result', { result_id: 'history:saved-http', query: 'POFU_HTTP_MIDDLE' }));
    assert.match(history.content, /POFU_HTTP_MIDDLE/);
    assert.equal(posts, 1);
  });
  await check('chats mudam de posição pelo menu ⋯ e por Alt+seta, e a ordem é salva', async () => {
    const ordem = () => js(`[...document.querySelectorAll('#chat-list-container .chat-item')].map(i => i.dataset.chatId)`);
    for (let i = 0; i < 2; i++) await js(`import('./out/renderer.js').then(m => { const s = m.activeChat(); s.messages.push({ role: 'user', content: 'x' }); }); document.querySelector('.btn-new-chat').click(); new Promise(r => setTimeout(r, 80))`);
    const antes = await ordem();
    assert.ok(antes.length >= 3);
    const ultimo = antes.at(-1);
    await js(`document.querySelector('.chat-item[data-chat-id="${ultimo}"] .chat-more').click(); document.querySelector('#ctx-menu .chat-move[title^="Mover para cima"]').click(); new Promise(r => setTimeout(r, 80))`);
    let depois = await ordem();
    assert.equal(depois.at(-2), ultimo);
    await js(`document.querySelector('.chat-item[data-chat-id="${ultimo}"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true })); new Promise(r => setTimeout(r, 80))`);
    depois = await ordem();
    assert.equal(depois.at(-3), ultimo);
    assert.equal(await js(`document.querySelector('#chat-list-container .chat-item .chat-more').click(); const sobe = document.querySelector('#ctx-menu .chat-move').disabled; document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); sobe`), true, 'o primeiro não sobe');
    assert.equal(await js(`!!document.getElementById('ctx-menu')`), false, 'Esc fecha o menu');
    const salvo = await js(`window.electronAPI.loadStore().then(s => Object.keys(s.chats))`);
    assert.deepEqual(salvo, depois);
  });
  console.log(`RESULT ${passed} integration checks passed`);
  console.log(JSON.stringify({ largeReads }));
  if (captures) writeFileSync(join(captures, 'integration-report.json'), JSON.stringify({ passed, failed: 0, tools: 18, profile: 'isolated', api: 'local synthetic fixtures', largeReads }, null, 2));
}
main().then(() => { server.close(); app.exit(0); }).catch(err => { console.error(err); server.close(); app.exit(1); });
