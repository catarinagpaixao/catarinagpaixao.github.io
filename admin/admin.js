/* Admin - projetos, tempo e base de orçamentos.
   Os dados ficam só no localStorage deste browser. Nada é guardado no repositório. */
(() => {
  'use strict';

  const KEY = 'cp-admin-v1';
  // repositório privado onde ficam os dados (só acessível com um token da conta)
  const REPO = 'catarinagpaixao/catarina-admin-dados', FICHEIRO = 'dados.json';
  // fases do processo, por ordem (a chave 'ganho' corresponde a "Aceite")
  const ESTADOS = [
    ['potencial', '0. Potencial'],
    ['contactado', '1. Contactado'],
    ['briefing', '2. Briefing'],
    ['proposta', '3. Proposta'],
    ['ganho', '4. Aceite'],
    ['curso', '5. Em curso'],
    ['revisao', '6. Revisão'],
    ['entregue', '7. Entregue'],
    ['concluido', '8. Concluído'],
    ['perdido', 'Perdido'],
  ];
  const OPORTUNIDADES = ['potencial', 'contactado', 'briefing', 'proposta'];
  const ATIVOS = ['ganho', 'curso', 'revisao'];
  const FECHADOS = ['entregue', 'concluido'];
  // tabs da página de projetos: [chave, nome, fases incluídas]
  const FILTROS = [
    ['oportunidades', 'Oportunidades', OPORTUNIDADES],
    ['curso', 'Em curso', ATIVOS],
    ['receber', 'Por receber', ['entregue']],
    ['concluidos', 'Concluídos', ['concluido']],
    ['perdidos', 'Perdidos', ['perdido']],
    ['todos', 'Todos', null],
  ];

  /* ---------- utilitários ---------- */
  const $ = (s) => document.querySelector(s);
  const uid = () => Math.random().toString(36).slice(2, 10);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
  // 1.040,00 € (o pt-PT não separa os milhares em números de 4 algarismos)
  const eur = (n) => (n ?? 0).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
  const fh = (h) => round(h, 1).toLocaleString('pt-PT') + ' h';
  const H = (ms) => ms / 3600000;
  const fdur = (ms) => { const m = Math.max(0, Math.round(ms / 60000)); return Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0'); };
  const clock = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((x, i) => i ? String(x).padStart(2, '0') : x).join(':'); };
  const parseDur = (s) => {
    s = String(s).trim().replace(',', '.');
    if (!s) return null;
    if (s.includes(':')) { const [a, b] = s.split(':'); return ((+a || 0) * 60 + (+b || 0)) * 60000; }
    const n = parseFloat(s); return isNaN(n) ? null : n * 3600000;
  };
  const rng = (a, b, f) => (Math.abs(a - b) < 1e-9 ? f(a) : `${f(a)} - ${f(b)}`);
  const dLong = (d) => new Date(d).toLocaleDateString('pt-PT', { day: 'numeric', month: 'long', year: 'numeric' });
  const dShort = (d) => new Date(d).toLocaleDateString('pt-PT', { weekday: 'short', day: 'numeric', month: 'short' });
  const iso = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  const hhmm = (d) => { const x = new Date(d); return String(x.getHours()).padStart(2, '0') + ':' + String(x.getMinutes()).padStart(2, '0'); };
  const weekStart = () => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); };
  const monthStart = () => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(1); return d.getTime(); };
  const letra = (i) => String.fromCharCode(65 + i);

  /* ---------- estado ---------- */
  function blank() {
    return {
      version: 1,
      settings: {
        nome: '', nif: '', email: '', telefone: '', site: '',
        valorHora: 0, valorHoraPontual: 0, adjudicacao: 0.3, iva: 0.23, validade: 30,
        proximoNumero: 1, ultimaCopia: null,
      },
      modulos: [], pacotes: [], projetos: [], registos: [], timer: null, timerSel: { projetoId: '', etapa: '' },
      modeloProposta: {
        titulo: 'Proposta',
        secoes: [
          ['Enquadramento', 'texto'], ['Diagnóstico', 'texto'], ['Solução proposta', 'texto'], ['Orçamento', 'orcamento'],
          ['Suporte pós-venda', 'texto'], ['Condições de pagamento', 'texto'], ['Não incluído', 'texto'], ['Próximos passos', 'texto'],
        ].map(([titulo, tipo], i) => ({ id: 's' + i, titulo, tipo, html: '' })),
      },
    };
  }
  function normalize(d) { const b = blank(); return { ...b, ...d, settings: { ...b.settings, ...(d.settings || {}) }, modeloProposta: d.modeloProposta || b.modeloProposta }; }
  let S = blank();
  const save = () => { persistLocal(); schedulePush(); };

  /* ---------- login: palavra-passe que encripta o token e a cópia local ---------- */
  const AUTHKEY = 'cp-admin-auth', SESSKEY = 'cp-admin-sessao';
  const te = new TextEncoder(), td = new TextDecoder();
  const bytesB64 = (buf) => { const u = new Uint8Array(buf); let bin = ''; for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(bin); };
  const b64bytes = (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0));
  let K = null; // chave AES, só em memória (e na sessão deste separador)
  async function deriveKey(pw, salt) {
    const base = await crypto.subtle.importKey('raw', te.encode(pw), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 310000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  }
  async function encrypt(key, str) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    return { iv: bytesB64(iv), ct: bytesB64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, te.encode(str))) };
  }
  const decrypt = async (key, o) => td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64bytes(o.iv) }, key, b64bytes(o.ct)));
  const getAuth = () => { try { return JSON.parse(localStorage.getItem(AUTHKEY)); } catch { return null; } };
  async function guardarAuth(key, salt, repo, path, token) {
    localStorage.setItem(AUTHKEY, JSON.stringify({ repo, path, salt: bytesB64(salt), ...(await encrypt(key, JSON.stringify({ token }))) }));
    sessionStorage.setItem(SESSKEY, bytesB64(await crypto.subtle.exportKey('raw', key)));
  }
  let localQ = Promise.resolve();
  function persistLocal() {
    if (!K) return;
    const snap = JSON.stringify({ data: S, sha: ghSha, pendente: dirty || !!pushT || ghStatus === 'erro' || ghStatus === 'saving' });
    const key = K;
    localQ = localQ.then(async () => localStorage.setItem(KEY, JSON.stringify(await encrypt(key, snap)))).catch(() => {});
  }
  async function lerCache() {
    try { const raw = JSON.parse(localStorage.getItem(KEY)); return raw?.ct ? JSON.parse(await decrypt(K, raw)) : null; } catch { return null; }
  }

  /* ---------- guardar online: ficheiro JSON num repositório privado do GitHub ---------- */
  const GHKEY = 'cp-admin-gh';
  let gh = null; // { repo, path, token } só em memória depois do login
  localStorage.removeItem(GHKEY); // versão antiga guardava o token sem encriptação
  let ghSha = null, ghStatus = 'off', ghErr = '', pushT = null, inFlight = false, dirty = false;
  const ghOn = () => !!(gh && gh.repo && gh.token);
  const b64enc = (str) => { let bin = ''; new TextEncoder().encode(str).forEach((x) => { bin += String.fromCharCode(x); }); return btoa(bin); };
  const b64dec = (b) => new TextDecoder().decode(Uint8Array.from(atob(b.replace(/\s/g, '')), (c) => c.charCodeAt(0)));
  function ghFetch(method, body) {
    const path = (gh.path || 'dados.json').split('/').map(encodeURIComponent).join('/');
    return fetch(`https://api.github.com/repos/${gh.repo}/contents/${path}`, {
      method, cache: 'no-store', keepalive: method === 'PUT',
      headers: { Authorization: `Bearer ${gh.token}`, Accept: 'application/vnd.github+json' },
      body: body ? JSON.stringify(body) : undefined,
    });
  }
  // devolve { sha, data } ou null se o ficheiro ainda não existe
  async function ghGet() {
    const r = await ghFetch('GET');
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(r.status === 401 ? 'Token inválido ou expirado' : `Erro ${r.status} do GitHub`);
    const j = await r.json();
    return { sha: j.sha, data: normalize(JSON.parse(b64dec(j.content))) };
  }
  async function ghPull({ quiet = false } = {}) {
    if (!ghOn()) return;
    if (!quiet) setSync('loading');
    try {
      const res = await ghGet();
      if (!res) { ghSha = null; setSync('ok'); return; }
      if (res.sha !== ghSha) { ghSha = res.sha; S = res.data; render(); }
      setSync('ok'); persistLocal();
    } catch (e) { setSync('erro', e.message); }
  }
  function schedulePush() {
    if (!ghOn() || ghStatus === 'conflito') return;
    dirty = true; setSync('saving');
    clearTimeout(pushT); pushT = setTimeout(ghPush, 2000);
  }
  async function ghPush() {
    pushT = null;
    if (!ghOn() || inFlight) return;
    inFlight = true; dirty = false;
    try {
      const body = { message: 'Atualização da admin', content: b64enc(JSON.stringify(S, null, 2)) };
      if (ghSha) body.sha = ghSha;
      const r = await ghFetch('PUT', body);
      if (r.status === 409 || r.status === 422) { setSync('conflito'); return; }
      if (!r.ok) throw new Error(r.status === 401 ? 'Token inválido ou expirado' : `Erro ${r.status} do GitHub`);
      ghSha = (await r.json()).content.sha;
      setSync(dirty ? 'saving' : 'ok'); persistLocal();
    } catch (e) { setSync('erro', e.message); dirty = true; } finally {
      inFlight = false;
      if (dirty && ghStatus === 'saving') ghPush();
    }
  }
  /* ----- documentos (ex.: orçamento assinado): ficheiros soltos no mesmo repositório privado ----- */
  const MAX_DOC = 20 * 1024 * 1024;
  function ghDoc(method, path, { body, raw } = {}) {
    return fetch(`https://api.github.com/repos/${gh.repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}`, {
      method, cache: 'no-store',
      headers: { Authorization: `Bearer ${gh.token}`, Accept: raw ? 'application/vnd.github.raw' : 'application/vnd.github+json' },
      body: body ? JSON.stringify(body) : undefined,
    });
  }
  const ghErro = (r) => new Error(r.status === 401 ? 'Token inválido ou expirado' : `Erro ${r.status} do GitHub`);
  const fileB64 = (file) => new Promise((ok, ko) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1] || ''); fr.onerror = ko; fr.readAsDataURL(file); });
  async function docEnviar(p, file) {
    const nome = file.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w.-]+/g, '-');
    const path = `documentos/${p.id}/${Date.now()}-${nome}`;
    const r = await ghDoc('PUT', path, { body: { message: `Documento: ${p.nome}`, content: await fileB64(file) } });
    if (!r.ok) throw ghErro(r);
    (p.documentos ||= []).push({ path, nome: file.name, data: Date.now() });
  }
  // a janela abre logo no clique (senão o browser bloqueia-a) e recebe o ficheiro quando chega
  async function docAbrir(doc, w) {
    const r = await ghDoc('GET', doc.path, { raw: true });
    if (!r.ok) throw ghErro(r);
    const ext = doc.nome.split('.').pop().toLowerCase();
    const tipo = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' }[ext] || 'application/octet-stream';
    const url = URL.createObjectURL(new Blob([await r.arrayBuffer()], { type: tipo }));
    if (w && tipo !== 'application/octet-stream') w.location.href = url;
    else { w?.close(); const a = document.createElement('a'); a.href = url; a.download = doc.nome; a.click(); }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  async function docApagar(doc) {
    const m = await ghDoc('GET', doc.path);
    if (m.status === 404) return; // já não existe
    if (!m.ok) throw ghErro(m);
    const r = await ghDoc('DELETE', doc.path, { body: { message: 'Documento apagado', sha: (await m.json()).sha } });
    if (!r.ok && r.status !== 404) throw ghErro(r);
  }

  function setSync(st, err = '') {
    ghStatus = st; ghErr = err;
    const el = document.getElementById('sync'); if (!el) return;
    const txt = { off: '', loading: 'A carregar…', saving: 'A guardar…', ok: 'Guardado online', erro: 'Sem ligação ao GitHub', conflito: 'Alterado noutro computador' }[st];
    el.className = `sync sync--${st}`;
    el.innerHTML = `<i></i>${txt}`;
    el.title = err || '';
    const banner = document.getElementById('sync-banner');
    if (banner) {
      banner.hidden = !(st === 'conflito' || st === 'erro');
      banner.innerHTML = st === 'conflito'
        ? `<span>Os dados online foram alterados noutro computador desde que abriste esta página.</span><button class="btn btn--sm" data-act="gh-usar-online">Usar os dados online</button><button class="btn btn--ghost btn--sm" data-act="gh-manter">Manter os deste computador</button>`
        : `<span>Problema na ligação ao GitHub: ${esc(err)}. As alterações ficam guardadas neste browser (encriptadas) até a ligação voltar.</span><button class="btn btn--sm" data-act="gh-tentar">Tentar outra vez</button>`;
    }
  }
  const hasData = () => S.modulos.length || S.projetos.length || S.registos.length;

  const getAt = (path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), S);
  const setAt = (path, v) => { const ks = path.split('.'); const last = ks.pop(); ks.reduce((o, k) => o[k], S)[last] = v; };

  /* ---------- campos ligados ao estado ---------- */
  const attrs = (path, type) => `data-set="${esc(path)}" data-type="${type}" data-k="${esc(path)}"`;
  function inp(path, type = 'text', extra = '') {
    const v = getAt(path);
    if (type === 'bool') return `<input type="checkbox" ${attrs(path, type)} ${v ? 'checked' : ''} ${extra}>`;
    if (type === 'num' || type === 'numnull') return `<input type="number" step="any" min="0" ${attrs(path, type)} value="${v ?? ''}" ${extra}>`;
    if (type === 'pct' || type === 'pctnull') return `<input type="number" step="any" min="0" ${attrs(path, type)} value="${v == null ? '' : round(v * 100)}" ${extra}>`;
    return `<input type="${type === 'date' ? 'date' : 'text'}" ${attrs(path, 'text')} value="${esc(v)}" ${extra}>`;
  }
  const area = (path, extra = '') => `<textarea ${attrs(path, 'text')} ${extra}>${esc(getAt(path))}</textarea>`;
  const sel = (path, opts, extra = '') => `<select ${attrs(path, 'text')} ${extra}>${opts.map(([v, l]) => `<option value="${esc(v)}" ${getAt(path) === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  const field = (label, html, cls = '') => `<label class="field ${cls}"><span>${label}</span>${html}</label>`;

  /* ---------- cálculos ---------- */
  const opcaoAtiva = (p) => p.opcoes.find((o) => o.id === p.opcaoId) || p.opcoes[0] || null;
  // opção mostrada no detalhe do projeto (pode não ser a adjudicada); só em memória
  const vista = {};
  const opcaoVista = (p) => p.opcoes.find((o) => o.id === vista[p.id]) || opcaoAtiva(p);
  const etapaKey = (e) => e.baseId || e.id;

  function calc(o, v) {
    const r = { tMin: 0, tMax: 0, hMin: 0, hMax: 0, vMin: 0, vMax: 0 };
    if (!o) return r;
    for (const e of o.etapas) {
      r.tMin += +e.min || 0; r.tMax += +e.max || 0;
      if (e.cobrada) {
        const t = e.taxa === 'pontual' ? v.valorHoraPontual : v.valorHora;
        r.hMin += +e.min || 0; r.hMax += +e.max || 0;
        r.vMin += (+e.min || 0) * t; r.vMax += (+e.max || 0) * t;
      }
    }
    // desconto da opção: igual no orçamento e na proposta, e entra em todas as contas
    r.desc = Math.min(Math.max(+o.desconto || 0, 0), 1);
    r.bMin = r.vMin; r.bMax = r.vMax;
    r.vMin *= 1 - r.desc; r.vMax *= 1 - r.desc;
    return r;
  }
  // IVA vazio (NA) ou 0: o preço é final e não se fala em IVA
  const temIva = (v) => !!(v && +v.iva && !v.isento53);
  const taxaIva = (v) => (temIva(v) ? +v.iva : 0);
  const NOTA53 = 'Orçamento isento de IVA ao abrigo do artigo 53.º do Código do IVA.';
  const nota53 = (v) => (v && v.isento53 ? `<p class="doc__nota53">${NOTA53}</p>` : '');
  const caixa53 = (path) => `<label class="field full field--check">${inp(path, 'bool')}<span>Isento de IVA (artigo 53.º), mostra a nota no orçamento e na proposta</span></label>`;
  const sIva = (v, txt = ' (s/ IVA)') => (temIva(v) ? txt : '');
  const preco = (p) => {
    if (p.precoFinal != null && p.precoFinal !== '') return { min: +p.precoFinal, max: +p.precoFinal, mid: +p.precoFinal, fechado: true };
    const c = calc(opcaoAtiva(p), p.valores);
    return { min: c.vMin, max: c.vMax, mid: (c.vMin + c.vMax) / 2, fechado: false };
  };
  const regsDe = (pid) => S.registos.filter((r) => r.projetoId === pid);
  const horasReais = (pid, key) => H(regsDe(pid).filter((r) => key == null || r.etapa === key).reduce((s, r) => s + (r.fim - r.inicio), 0));

  function projEtapas(p) {
    const opts = p.opcaoId ? p.opcoes.filter((o) => o.id === p.opcaoId) : p.opcoes;
    const seen = new Map();
    opts.forEach((o) => o.etapas.forEach((e) => { const k = etapaKey(e); if (!seen.has(k)) seen.set(k, { key: k, nome: e.nome, modulo: e.modulo }); }));
    return [...seen.values()];
  }
  function etapaNome(p, key) {
    if (!p || key === 'outro') return 'Outro';
    for (const o of p.opcoes) for (const e of o.etapas) if (etapaKey(e) === key) return e.nome;
    return 'Outro';
  }
  const projeto = (id) => S.projetos.find((p) => p.id === id);

  function aprendizagem(baseId) {
    const vals = [];
    S.projetos.filter((p) => FECHADOS.includes(p.estado)).forEach((p) => {
      const o = opcaoAtiva(p);
      if (o && o.etapas.some((e) => e.baseId === baseId)) vals.push(horasReais(p.id, baseId));
    });
    return vals.length ? { media: vals.reduce((a, b) => a + b, 0) / vals.length, n: vals.length } : null;
  }

  function bar(real, min, max) {
    const top = Math.max(real, max, 0.01) * 1.08;
    const cls = real <= max + 1e-9 ? '' : real <= max * 1.15 ? 'warn' : 'bad';
    return `<div class="bar" title="${fh(real)} de ${rng(min, max, fh)}">
      <span class="bar__band" style="left:${(min / top) * 100}%;width:${((max - min) / top) * 100}%"></span>
      <span class="bar__fill ${cls}" style="width:${(real / top) * 100}%"></span></div>`;
  }
  function desvio(real, min, max) {
    if (real === 0) return '<span class="tag">Sem registos</span>';
    if (real > max + 1e-9) return `<span class="tag tag--bad">+${fh(real - max)} acima</span>`;
    if (real >= min) return '<span class="tag tag--warn">Dentro, perto do limite</span>';
    return '<span class="tag tag--ok">Dentro do orçamentado</span>';
  }
  // muda a fase e guarda o dia em que mudou
  function setEstado(p, e) {
    if (!e || p.estado === e) return;
    p.estado = e; (p.historico ||= []).push({ estado: e, data: Date.now() });
  }
  const nomeEstado = (e) => (ESTADOS.find((x) => x[0] === e) || [, e])[1];
  const dCurta = (d) => new Date(d).toLocaleDateString('pt-PT', { day: 'numeric', month: 'short' });
  const diaDe = (s) => new Date(s + 'T12:00');
  const diasAte = (d) => { const a = new Date(); a.setHours(12, 0, 0, 0); return Math.round((d - a) / 864e5); };

  // prazo mínimo a partir do texto do prazo (ex.: "4 a 6 semanas", "30 dias úteis", "2 meses")
  function prazoMinimo(txt) {
    const m = String(txt || '').toLowerCase().match(/(\d+)\s*(?:(?:a|-|–|até)\s*\d+\s*)?(dias?\s*úteis|dias?|semanas?|m[eê]s(?:es)?)/);
    if (!m) return null;
    const n = +m[1], u = m[2];
    return { n, unidade: u.startsWith('dia') ? (u.includes('úteis') ? 'uteis' : 'dias') : u.startsWith('semana') ? 'semanas' : 'meses' };
  }
  function somaPrazo(inicio, pz) {
    const d = new Date(inicio);
    if (pz.unidade === 'dias') d.setDate(d.getDate() + pz.n);
    else if (pz.unidade === 'semanas') d.setDate(d.getDate() + pz.n * 7);
    else if (pz.unidade === 'meses') d.setMonth(d.getMonth() + pz.n);
    else { let k = pz.n; while (k > 0) { d.setDate(d.getDate() + 1); if (d.getDay() % 6) k--; } }
    return d;
  }
  // entrega prevista: data de adjudicação + prazo mínimo da opção adjudicada
  function entregaPrevista(p) {
    const o = p.opcaoId && p.opcoes.find((x) => x.id === p.opcaoId);
    if (!o || !p.adjudicadoEm) return null;
    const pz = prazoMinimo(o.prazo);
    return pz ? somaPrazo(diaDe(p.adjudicadoEm), pz) : null;
  }
  function tagPrazo(p) {
    if (!ATIVOS.includes(p.estado)) return '';
    const d = entregaPrevista(p); if (!d) return '';
    const n = diasAte(d);
    const cls = n < 0 ? 'tag--bad' : n <= 7 ? 'tag--warn' : '';
    const txt = n < 0 ? `${-n} dia${n === -1 ? '' : 's'} em atraso` : n === 0 ? 'Entrega hoje' : `Faltam ${n} dia${n === 1 ? '' : 's'}`;
    return `<span class="tag ${cls}" title="Entrega prevista a ${dLong(d)}">${txt}</span>`;
  }
  function tagProximo(p) {
    const x = p.proximo; if (!x || !x.texto) return '';
    const n = x.data ? diasAte(diaDe(x.data)) : null;
    const cls = n == null ? 'muted' : n < 0 ? 'txt-bad' : n <= 0 ? 'txt-warn' : 'muted';
    return `<div class="small ${cls}">→ ${esc(x.texto)}${x.data ? ' · ' + dCurta(diaDe(x.data)) : ''}</div>`;
  }

  // versões da proposta: cópia do que o cliente recebeu em cada envio
  const conteudoProposta = (p) => JSON.parse(JSON.stringify({ nome: p.nome, cliente: p.cliente, proposta: p.proposta || null, opcoes: p.opcoes, precoFinal: p.precoFinal, valores: p.valores }));
  const ultimaVersao = (p) => (p.versoes || [])[(p.versoes || []).length - 1] || null;
  const temAlteracoes = (p) => { const v = ultimaVersao(p); return !!v && JSON.stringify(conteudoProposta(p)) !== JSON.stringify(v.conteudo); };
  // mostra um documento tal como estava numa versão (troca o projeto só durante o render)
  function comVersao(p, v, fn) {
    const i = S.projetos.indexOf(p); const tmp = { ...p, ...JSON.parse(JSON.stringify(v.conteudo)) };
    S.projetos[i] = tmp;
    try { return fn(tmp); } finally { S.projetos[i] = p; }
  }
  function versoesHtml(p) {
    const vs = p.versoes || [];
    const alt = temAlteracoes(p);
    return `${vs.length ? `<table><tbody>${vs.map((v, k) => `<tr>
        <td><strong style="font-weight:500">v${k + 1}</strong></td>
        <td class="small muted"><label class="row" style="gap:6px;flex-wrap:nowrap">Enviada a <input type="date" ${attrs(`projetos.${S.projetos.indexOf(p)}.versoes.${k}.data`, 'dataEnvio')} value="${iso(v.data)}" aria-label="Data de envio da v${k + 1}" style="width:auto"></label></td>
        <td class="right"><a class="btn btn--ghost btn--sm" href="#versao/${p.id}/${k + 1}">Ver</a></td></tr>`).join('')}</tbody></table>` : '<p class="muted">Ainda não marcaste a proposta e o orçamento como enviados.</p>'}
      ${alt ? `<p class="small txt-warn" style="margin-top:10px">Há alterações desde a v${vs.length} que o cliente ainda não recebeu.</p>` : ''}
      <div class="row" style="margin-top:12px">${!vs.length ? `<button class="btn btn--ghost btn--sm" data-act="marcar-enviada" data-p="${p.id}">Marcar como enviados (v1)</button>`
        : alt ? `<button class="btn btn--ghost btn--sm" data-act="marcar-enviada" data-p="${p.id}">Marcar nova versão como enviada (v${vs.length + 1})</button>` : ''}</div>`;
  }

  const tagEstado = (e) => `<span class="tag tag--${e}">${esc(nomeEstado(e))}</span>`;

  /* ---------- render ---------- */
  const view = $('#view');
  let ui = { filtro: 'curso', tempoProj: '', tempoPeriodo: 'semana' };

  function route() {
    const [name, a, b] = (location.hash.slice(1) || 'painel').split('/');
    return { name, a, b };
  }

  function render() {
    if (document.body.classList.contains('locked') || !gh) return;
    const r = route();
    document.querySelectorAll('[data-tab]').forEach((t) => {
      const map = { projeto: 'projetos', orcamento: 'projetos', proposta: 'projetos', versao: 'projetos', modelo: 'base' };
      t.classList.toggle('is-on', t.dataset.tab === (map[r.name] || r.name));
    });
    renderTimer();
    const fn = { painel, projetos, projeto: projetoView, orcamento: orcamentoView, proposta: propostaView, versao: versaoView, modelo: modeloView, tempo, base, definicoes }[r.name] || painel;
    view.innerHTML = fn(r);
  }

  let pending = null;
  function rerender() {
    clearTimeout(pending);
    pending = setTimeout(() => {
      const k = document.activeElement?.dataset?.k;
      render();
      if (k) document.querySelector(`[data-k="${CSS.escape(k)}"]`)?.focus();
    }, 0);
  }

  /* ----- contador ----- */
  function renderTimer() {
    const el = $('#timer');
    const t = S.timer;
    if (t) {
      const p = projeto(t.projetoId);
      el.classList.add('is-running');
      el.innerHTML = `
        <span class="timer__clock" id="clock">${clock(Date.now() - t.inicio)}</span>
        <span class="timer__what grow"><strong>${esc(p?.nome || 'Projeto apagado')}</strong> · ${esc(etapaNome(p, t.etapa))}${t.nota ? ' · ' + esc(t.nota) : ''}<br><span class="small">Desde as ${hhmm(t.inicio)}</span></span>
        <button class="btn btn--danger" data-act="parar">Parar</button>`;
      return;
    }
    el.classList.remove('is-running');
    const lista = S.projetos.filter((p) => p.estado !== 'perdido' && !FECHADOS.includes(p.estado));
    if (!lista.length) {
      el.innerHTML = `<span class="timer__clock">0:00:00</span><span class="timer__what grow">Cria um projeto para começar a contar o tempo.</span>`;
      return;
    }
    const ts = S.timerSel;
    if (!lista.some((p) => p.id === ts.projetoId)) ts.projetoId = lista[0].id;
    const etapas = projEtapas(projeto(ts.projetoId));
    if (ts.etapa !== 'outro' && !etapas.some((e) => e.key === ts.etapa)) ts.etapa = etapas[0]?.key || 'outro';
    el.innerHTML = `
      <span class="timer__clock">0:00:00</span>
      <select data-timer="projetoId" style="max-width:240px" aria-label="Projeto">${lista.map((p) => `<option value="${p.id}" ${p.id === ts.projetoId ? 'selected' : ''}>${esc(p.nome)}</option>`).join('')}</select>
      <select data-timer="etapa" style="max-width:280px" aria-label="Etapa">${etapas.map((e) => `<option value="${esc(e.key)}" ${e.key === ts.etapa ? 'selected' : ''}>${esc(e.modulo ? e.modulo.replace(/ - .*/, '') + ' · ' : '')}${esc(e.nome)}</option>`).join('')}<option value="outro" ${ts.etapa === 'outro' ? 'selected' : ''}>Outro</option></select>
      <input class="grow" id="timer-nota" placeholder="O que vais fazer? (opcional)">
      <button class="btn btn--gold" data-act="comecar">Começar</button>`;
  }

  setInterval(() => {
    if (!S.timer) { document.title = 'Admin - Catarina Paixão'; return; }
    const txt = clock(Date.now() - S.timer.inicio);
    const c = $('#clock'); if (c) c.textContent = txt;
    document.title = `${txt} · Admin`;
  }, 1000);

  /* ----- painel ----- */
  function painel() {
    if (!hasData()) {
      return `<div class="card empty">
        <h2>Ainda não há dados neste browser</h2>
        <p>Importa um ficheiro com a tua base de orçamentos ou começa do zero.</p>
        <div class="row"><button class="btn btn--gold" data-act="importar">Importar ficheiro</button><button class="btn btn--ghost" data-act="zero">Começar do zero</button></div>
      </div>`;
    }
    const ws = weekStart();
    const semana = H(S.registos.filter((r) => r.inicio >= ws).reduce((s, r) => s + r.fim - r.inicio, 0));
    const ativos = S.projetos.filter((p) => ATIVOS.includes(p.estado));
    const oport = S.projetos.filter((p) => OPORTUNIDADES.includes(p.estado));
    let receber = 0, estimado = false;
    S.projetos.filter((p) => [...ATIVOS, ...FECHADOS].includes(p.estado)).forEach((p) => {
      const pr = preco(p); if (!pr.fechado) estimado = true;
      const pct = p.valores.adjudicacao;
      if (!p.pagamentos.adjudicacao) receber += pr.mid * pct;
      if (!p.pagamentos.final) receber += pr.mid * (1 - pct);
    });
    const entregues = S.projetos.filter((p) => FECHADOS.includes(p.estado));
    const hE = entregues.reduce((s, p) => s + horasReais(p.id), 0);
    const vE = entregues.reduce((s, p) => s + preco(p).mid, 0);
    const copia = S.settings.ultimaCopia;
    const lembrete = !ghOn() && (!copia || Date.now() - copia > 14 * 864e5);

    const recentes = [...S.registos].sort((a, b) => b.inicio - a.inicio).slice(0, 6);
    // próximos passos: com data primeiro (por ordem), sem data no fim
    const fimSemana = weekStart() + 7 * 864e5;
    const passos = S.projetos.filter((p) => p.proximo?.texto && !['perdido', 'concluido'].includes(p.estado))
      .sort((a, b) => (a.proximo.data || '9999').localeCompare(b.proximo.data || '9999'));
    const estaSemana = passos.filter((p) => p.proximo.data && diaDe(p.proximo.data).getTime() < fimSemana);
    const resto = passos.length - estaSemana.length;
    return `
      <div class="head"><div><h1>Painel</h1><p>${dLong(Date.now())}</p></div>
        <button class="btn" data-act="novo-projeto">Novo projeto</button></div>
      ${lembrete ? `<div class="card" style="margin-bottom:16px;background:var(--blush)"><div class="row" style="justify-content:space-between"><span>${copia ? 'A última cópia de segurança foi há mais de duas semanas.' : 'Ainda não fizeste nenhuma cópia de segurança dos dados.'}</span><button class="btn btn--sm" data-act="exportar">Exportar agora</button></div></div>` : ''}
      <div class="grid grid--4">
        <div class="card"><div class="kpi__label">Horas esta semana</div><div class="kpi__value">${fh(semana)}</div></div>
        <div class="card"><div class="kpi__label">Projetos ativos</div><div class="kpi__value">${ativos.length}</div><div class="kpi__sub">${oport.length} oportunidade${oport.length === 1 ? '' : 's'} em aberto</div></div>
        <div class="card"><div class="kpi__label">Por receber${S.projetos.some((p) => temIva(p.valores)) ? ' (sem IVA)' : ''}</div><div class="kpi__value">${eur(receber)}</div><div class="kpi__sub">${estimado ? 'Inclui valores estimados' : 'Valores fechados'}</div></div>
        <div class="card"><div class="kpi__label">Valor/hora real</div><div class="kpi__value">${hE ? eur(vE / hE) : '-'}</div><div class="kpi__sub">Projetos entregues</div></div>
      </div>
      <div class="card" style="margin-top:16px"><h2>A fazer esta semana</h2>
        ${estaSemana.length ? `<table><tbody>${estaSemana.map((p) => { const n = diasAte(diaDe(p.proximo.data)); return `<tr data-go="#projeto/${p.id}" style="cursor:pointer">
          <td class="small num ${n < 0 ? 'txt-bad' : n === 0 ? 'txt-warn' : 'muted'}" style="width:120px">${n < 0 ? 'Atrasado · ' : n === 0 ? 'Hoje · ' : ''}${dCurta(diaDe(p.proximo.data))}</td>
          <td>${esc(p.proximo.texto)}<div class="small muted">${esc(p.nome)}</div></td>
          <td class="right">${tagEstado(p.estado)}</td></tr>`; }).join('')}</tbody></table>` : '<p class="muted">Nada marcado para esta semana.</p>'}
        ${resto ? `<p class="small muted" style="margin-top:8px">Mais ${resto} próximo${resto === 1 ? '' : 's'} passo${resto === 1 ? '' : 's'} para depois${passos.some((p) => !p.proximo.data) ? ' ou sem data' : ''}.</p>` : ''}
      </div>
      <div class="grid grid--2" style="margin-top:16px">
        <div class="card"><h2>Projetos ativos</h2>
          ${ativos.length ? `<div class="stack">${ativos.map(cartaoProjeto).join('')}</div><div class="legend" style="margin-top:14px"><span><i style="background:rgba(184,146,74,.35)"></i>Intervalo orçamentado</span><span><i style="background:var(--ok)"></i>Horas reais</span></div>` : '<p class="muted">Sem projetos em curso.</p>'}
        </div>
        <div class="card"><h2>Últimos registos</h2>
          ${recentes.length ? `<table><tbody>${recentes.map((r) => { const p = projeto(r.projetoId); return `<tr><td class="small muted">${dShort(r.inicio)}</td><td>${esc(p?.nome || '-')}<div class="small muted">${esc(etapaNome(p, r.etapa))}</div></td><td class="right num">${fdur(r.fim - r.inicio)}</td></tr>`; }).join('')}</tbody></table>` : '<p class="muted">Ainda não registaste tempo.</p>'}
        </div>
      </div>`;
  }

  function cartaoProjeto(p) {
    const c = calc(opcaoAtiva(p), p.valores);
    const real = horasReais(p.id);
    return `<div data-go="#projeto/${p.id}" class="card--link" style="cursor:pointer">
      <div class="row" style="justify-content:space-between"><strong style="font-weight:500">${esc(p.nome)} ${tagPrazo(p)}</strong><span class="small num">${fh(real)} / ${rng(c.tMin, c.tMax, fh)}</span></div>
      <div style="margin-top:6px">${bar(real, c.tMin, c.tMax)}</div></div>`;
  }

  /* ----- projetos ----- */
  function projetos() {
    const doFiltro = (fases) => S.projetos.filter((p) => !fases || fases.includes(p.estado));
    const atual = FILTROS.find((f) => f[0] === ui.filtro) || FILTROS[1];
    const ordem = (p) => ESTADOS.findIndex((x) => x[0] === p.estado);
    const lista = doFiltro(atual[2]).sort((a, b) => ordem(a) - ordem(b));
    return `
      <div class="head"><div><h1>Projetos</h1></div>
        <button class="btn" data-act="novo-projeto">Novo projeto</button></div>
      <div class="options" style="margin-bottom:16px">${FILTROS.map(([v, l, fases]) => `<button class="opt ${atual[0] === v ? 'is-on' : ''}" data-act="filtro" data-v="${v}">${l} <span class="muted">(${doFiltro(fases).length})</span></button>`).join('')}</div>
      <div class="card table-wrap">
        ${lista.length ? `<table>
          <thead><tr><th>Projeto</th><th>Estado</th><th class="right">orçamentado</th><th class="right">Real</th><th style="width:140px"></th><th class="right">Preço${S.projetos.some((p) => temIva(p.valores)) ? ' (s/ IVA)' : ''}</th><th class="right">€/h real</th><th>Entrega</th></tr></thead>
          <tbody>${lista.map((p) => {
            const c = calc(opcaoAtiva(p), p.valores); const real = horasReais(p.id); const pr = preco(p);
            return `<tr data-go="#projeto/${p.id}" style="cursor:pointer">
              <td><strong style="font-weight:500">${esc(p.nome)}</strong><div class="small muted">${esc(p.cliente.nome)}${opcaoAtiva(p) ? ' · ' + esc(opcaoAtiva(p).nome) : ''}</div>${tagProximo(p)}</td>
              <td>${tagEstado(p.estado)}${temAlteracoes(p) && p.estado === 'proposta' ? '<div class="small txt-warn" style="margin-top:4px">Alterada</div>' : ''}</td>
              <td class="right num">${rng(c.tMin, c.tMax, fh)}</td>
              <td class="right num">${fh(real)}</td>
              <td>${bar(real, c.tMin, c.tMax)}</td>
              <td class="right num">${rng(pr.min, pr.max, eur)}</td>
              <td class="right num">${real ? eur(pr.mid / real) : '-'}</td>
              <td>${tagPrazo(p) || '<span class="muted">-</span>'}</td></tr>`;
          }).join('')}</tbody></table>` : '<p class="muted">Nada para mostrar neste filtro.</p>'}
      </div>`;
  }

  function projetoView({ a }) {
    const i = S.projetos.findIndex((p) => p.id === a);
    if (i < 0) return '<p>Projeto não encontrado. <a href="#projetos">Voltar</a></p>';
    const p = S.projetos[i]; const P = `projetos.${i}`;
    const real = horasReais(p.id);
    const c = calc(opcaoAtiva(p), p.valores); const pr = preco(p);
    const pct = p.valores.adjudicacao;

    const opcoesHtml = `
      <div class="table-wrap"><table>
        <tbody>${p.opcoes.map((x, k) => {
          const cx = calc(x, p.valores);
          return `<tr>
            <td><strong style="font-weight:500">${letra(k)} · ${esc(x.nome)}</strong><div class="small muted">${esc(x.prazo)}</div></td>
            <td class="right num">${rng(cx.vMin, cx.vMax, eur)}</td>
            <td>${p.opcaoId === x.id ? `<span class="tag tag--ganho">Adjudicada</span> <button class="btn btn--ghost btn--sm" data-act="anular-opcao" data-p="${p.id}" title="Desfazer a adjudicação">Anular</button>` : `<button class="btn btn--ghost btn--sm" data-act="escolher-opcao" data-p="${p.id}" data-o="${x.id}">Marcar como adjudicada</button>`}</td>
            <td class="right"><div class="row" style="justify-content:flex-end"><a class="btn btn--sm" href="#orcamento/${p.id}/${x.id}">Orçamento</a><button class="icon-btn" data-act="apagar-opcao" data-p="${p.id}" data-o="${x.id}" title="Apagar opção">✕</button></div></td></tr>`;
        }).join('')}</tbody></table></div>
      <div class="row" style="margin-top:12px">
        <select data-act-change="add-opcao" data-p="${p.id}" style="width:auto"><option value="">+ Adicionar opção</option>${S.pacotes.map((k) => `<option value="${k.id}">${esc(k.nome)}</option>`).join('')}<option value="vazia">Opção vazia</option></select>
      </div>`;

    // tempo real por etapa da opção adjudicada (só leitura; as horas orçadas editam-se no orçamento)
    let opcaoHtml = '';
    const oa = opcaoAtiva(p);
    if (oa) {
      let mod = null;
      opcaoHtml = `
      <div class="card" style="margin-top:16px"><h2>Tempo por etapa${p.opcaoId ? '' : ` <span class="small muted" style="font-weight:400">(${letra(p.opcoes.indexOf(oa))})</span>`}</h2>
        <div class="table-wrap"><table>
          <thead><tr><th>Etapa</th><th class="right">orçamentado</th><th class="right">Real</th><th style="width:30%"></th></tr></thead>
          <tbody>${oa.etapas.map((e) => {
            const rr = horasReais(p.id, etapaKey(e));
            const cab = e.modulo !== mod ? `<tr class="mod-row"><td colspan="4">${esc((mod = e.modulo) || 'Outras etapas')}</td></tr>` : '';
            return cab + `<tr><td>${esc(e.nome)}</td><td class="right num">${rng(+e.min || 0, +e.max || 0, fh)}</td><td class="right num">${fh(rr)}</td><td>${bar(rr, +e.min || 0, +e.max || 0)}</td></tr>`;
          }).join('')}</tbody>
          <tfoot><tr><td>Total</td><td class="right num">${rng(c.tMin, c.tMax, fh)}</td><td class="right num">${fh(real)}</td><td>${bar(real, c.tMin, c.tMax)}</td></tr></tfoot>
        </table></div></div>`;
    }

    const regs = regsDe(p.id).sort((x, y) => y.inicio - x.inicio);
    return `
      <a href="#projetos" class="back">← Projetos</a>
      <div class="head"><div><h1>${esc(p.nome)}</h1><p>${esc(p.cliente.nome)} · criado a ${dLong(p.criado)}</p></div>
        <div class="row">${sel(`${P}.estado`, ESTADOS, 'style="width:auto"')}<a class="btn btn--ghost" href="#proposta/${p.id}">Proposta comercial</a><button class="btn btn--gold" data-act="comecar-aqui" data-p="${p.id}">Começar contador</button><button class="btn btn--danger" data-act="apagar-projeto" data-p="${p.id}">Apagar</button></div></div>

      <div class="grid grid--4" style="margin-bottom:16px">
        <div class="card"><div class="kpi__label">Horas reais</div><div class="kpi__value">${fh(real)}</div><div class="kpi__sub">orçamentado: ${rng(c.tMin, c.tMax, fh)}</div></div>
        <div class="card"><div class="kpi__label">Desvio</div><div class="kpi__value" style="font-size:18px;margin-top:10px">${desvio(real, c.tMin, c.tMax)}</div></div>
        <div class="card"><div class="kpi__label">Preço ${pr.fechado ? 'fechado' : 'orçamentado'}${sIva(p.valores)}</div><div class="kpi__value" style="font-size:${pr.min === pr.max ? 28 : 21}px">${rng(pr.min, pr.max, eur)}</div></div>
        <div class="card"><div class="kpi__label">Valor/hora real</div><div class="kpi__value">${real ? eur(pr.mid / real) : '-'}</div><div class="kpi__sub">orçamentado a ${eur(p.valores.valorHora)}/h</div></div>
      </div>

      <div class="grid grid--2" style="margin-bottom:16px">
        <div class="card"><h2>Próximo passo</h2>
          <div class="form">
            ${field('O que falta fazer', inp(`${P}.proximo.texto`, 'text', 'placeholder="Ex.: ligar a perguntar pela proposta"'), 'full')}
            ${field('Até quando', inp(`${P}.proximo.data`, 'date'))}
          </div>
          ${p.proximo?.texto ? `<div class="row" style="margin-top:12px"><button class="btn btn--ghost btn--sm" data-act="passo-feito" data-p="${p.id}">Feito</button></div>` : ''}
        </div>
        <div class="card"><h2>Fases</h2>
          ${(p.historico || []).length ? `<table><tbody>${p.historico.map((h) => `<tr><td>${tagEstado(h.estado)}</td><td class="right small muted">${dLong(h.data)}</td></tr>`).join('')}</tbody></table>` : `<p class="muted">Ainda sem mudanças de fase registadas.</p>`}
        </div>
      </div>

      <div class="grid grid--2">
        <div class="card"><h2>Cliente e projeto</h2>
          <div class="form">
            ${field('Nome do projeto', inp(`${P}.nome`), 'full')}
            ${field('Cliente', inp(`${P}.cliente.nome`))}
            ${field('NIF', inp(`${P}.cliente.nif`))}
            ${field('Morada', inp(`${P}.cliente.morada`), 'full')}
            ${field('Contacto', inp(`${P}.cliente.contacto`), 'full')}
            ${field('Notas', area(`${P}.notas`), 'full')}
          </div>
        </div>
        <div class="card"><h2>Adjudicação e pagamentos</h2>
          <div class="form">
            ${field(`Preço final fechado${sIva(p.valores)}`, inp(`${P}.precoFinal`, 'numnull', 'placeholder="Por fechar"'))}
            ${field('Valor/hora deste projeto', inp(`${P}.valores.valorHora`, 'num'))}
            ${field('Adjudicação (%)', inp(`${P}.valores.adjudicacao`, 'pct'))}
            ${field('IVA (%)', inp(`${P}.valores.iva`, 'pctnull', 'placeholder="NA"'))}
            ${caixa53(`${P}.valores.isento53`)}
            ${p.opcaoId ? field('Data de adjudicação', inp(`${P}.adjudicadoEm`, 'date')) : ''}
          </div>
          ${p.opcaoId ? (() => {
            const o = p.opcoes.find((x) => x.id === p.opcaoId); const pz = prazoMinimo(o?.prazo); const d = entregaPrevista(p);
            return `<p class="small muted" style="margin-top:10px">${!pz ? `O prazo da opção adjudicada ("${esc(o?.prazo || 'vazio')}") não tem um número de dias, semanas ou meses, por isso não dá para calcular a entrega.`
              : !d ? 'Indica a data de adjudicação para calcular a entrega prevista.'
              : `Entrega prevista a <strong style="font-weight:500">${dLong(d)}</strong> (prazo mínimo de ${pz.n} ${{ dias: 'dias', uteis: 'dias úteis', semanas: 'semanas', meses: 'meses' }[pz.unidade]} a contar da adjudicação). ${tagPrazo(p)}`}</p>`;
          })() : ''}
          <table style="margin-top:16px"><tbody>
            <tr><td class="w-xs">${inp(`${P}.pagamentos.adjudicacao`, 'bool')}</td><td>Adjudicação (${round(pct * 100)}%)</td><td style="width:150px">${p.pagamentos.adjudicacao ? inp(`${P}.pagamentos.adjudicacaoData`, 'date', 'aria-label="Data do pagamento"') : ''}</td><td class="right num">${rng(pr.min * pct, pr.max * pct, eur)}</td></tr>
            <tr><td class="w-xs">${inp(`${P}.pagamentos.final`, 'bool')}</td><td>Entrega final (${round((1 - pct) * 100)}%)</td><td style="width:150px">${p.pagamentos.final ? inp(`${P}.pagamentos.finalData`, 'date', 'aria-label="Data do pagamento"') : ''}</td><td class="right num">${rng(pr.min * (1 - pct), pr.max * (1 - pct), eur)}</td></tr>
          </tbody></table>
        </div>
      </div>

      <div class="card" style="margin-top:16px"><h2>Versões da proposta e do orçamento</h2>${versoesHtml(p)}</div>

      <div class="card" style="margin-top:16px"><h2>Orçamento assinado</h2>
        ${(p.documentos || []).length ? `<table><tbody>${p.documentos.map((doc, k) => `<tr>
          <td><a href="#" data-act="abrir-doc" data-p="${p.id}" data-i="${k}">${esc(doc.nome)}</a></td>
          <td class="small muted">${dLong(doc.data)}</td>
          <td class="w-xs"><button class="icon-btn" data-act="apagar-doc" data-p="${p.id}" data-i="${k}" title="Apagar ficheiro">✕</button></td></tr>`).join('')}</tbody></table>` : '<p class="muted">Ainda não guardaste nenhum ficheiro.</p>'}
        <div class="row" style="margin-top:12px">${ghOn() ? `<button class="btn btn--ghost btn--sm" data-act="carregar-doc" data-p="${p.id}">Carregar ficheiro</button><span class="small muted">PDF ou imagem, até 20 MB. Fica guardado no repositório privado.</span>` : '<span class="small muted">Para guardar ficheiros, liga primeiro os dados ao GitHub.</span>'}</div>
      </div>

      <div class="card" style="margin-top:16px"><h2>Opções</h2>${opcoesHtml}</div>
      ${opcaoHtml}

      <div class="card" style="margin-top:16px"><h2>Registos de tempo</h2>
        ${regs.length ? registosTabela(regs, false) : '<p class="muted">Ainda sem tempo registado neste projeto.</p>'}
        <details class="manual"${regs.length ? '' : ' open'}><summary class="btn btn--ghost btn--sm">+ Adicionar tempo à mão</summary>
          ${formRegisto(p)}
        </details>
      </div>`;
  }

  /* ----- documento de orçamento ----- */
  /* ----- edição dentro dos documentos ----- */
  const PERMITIDAS = { P: 'p', DIV: 'p', UL: 'ul', OL: 'ol', LI: 'li', STRONG: 'strong', B: 'strong', EM: 'em', I: 'em', BR: 'br', H2: 'h3', H3: 'h3', H4: 'h3', TABLE: 'table', THEAD: 'thead', TBODY: 'tbody', TR: 'tr', TH: 'th', TD: 'td' };
  function limpa(html) {
    const t = document.createElement('template'); t.innerHTML = html || '';
    const out = document.createElement('div');
    const walk = (node, dest) => node.childNodes.forEach((n) => {
      if (n.nodeType === 3) { dest.appendChild(document.createTextNode(n.textContent)); return; }
      if (n.nodeType !== 1) return;
      const tag = PERMITIDAS[n.tagName];
      if (!tag) { walk(n, dest); return; }
      // evita parágrafos dentro de parágrafos
      if (tag === 'p' && dest.closest && dest.closest('p,li,h3')) { walk(n, dest); return; }
      // tabelas: só a estrutura (sem tabelas dentro de células)
      if (tag === 'table' && dest.closest && dest.closest('table')) { walk(n, dest); return; }
      const el = document.createElement(tag); dest.appendChild(el); walk(n, el);
    });
    walk(t.content, out);
    return out.innerHTML;
  }
  // texto simples editável (uma linha)
  const ed1 = (on, path, tag = 'span', cls = '', fallback = '') => {
    const v = getAt(path); const txt = v == null || v === '' ? fallback : v;
    return on ? `<${tag} class="ce ${cls}" contenteditable="plaintext-only" spellcheck="true" data-ce="${esc(path)}">${esc(txt)}</${tag}>` : `<${tag} class="${cls}">${esc(txt)}</${tag}>`;
  };
  // texto formatado
  const edR = (on, path) => on ? `<div class="rt ce" contenteditable="true" spellcheck="true" data-rt="${esc(path)}">${limpa(getAt(path))}</div>` : `<div class="rt">${limpa(getAt(path))}</div>`;

  // logótipo Geometria (versão a cores) para o orçamento e a proposta
  const LOGO_DOC = '<svg class="doc__mark" viewBox="-4 -4 168 168" aria-hidden="true"><defs><clipPath id="dl0"><circle cx="36" cy="36" r="36"/></clipPath><clipPath id="dl1"><circle cx="124" cy="36" r="36"/></clipPath><clipPath id="dl2"><circle cx="36" cy="124" r="36"/></clipPath><clipPath id="dl3"><circle cx="124" cy="124" r="36"/></clipPath></defs><g clip-path="url(#dl0)"><rect x="0" y="0" width="36" height="72" fill="#3A2E25"/><rect x="36" y="0" width="36" height="72" fill="#8C6A2F"/></g><g clip-path="url(#dl1)"><rect x="88" y="0" width="36" height="36" fill="#CDB994"/><rect x="88" y="36" width="72" height="36" fill="#CDB994"/></g><g clip-path="url(#dl2)"><rect x="0" y="88" width="72" height="72" fill="#3A2E25"/><path d="M0 160 L72 88 L72 160 Z" fill="#CDB994"/></g><g clip-path="url(#dl3)"><rect x="88" y="88" width="72" height="72" fill="#B8924A"/><circle cx="124" cy="160" r="22.32" fill="#3A2E25"/></g><metadata><c2pa:manifest>AAAWgmp1bWIAAAAeanVtZGMycGEAEQAQgAAAqgA4m3EDYzJwYQAAABZcanVtYgAAAEdqdW1kYzJtYQARABCAAACqADibcQN1cm46YzJwYTo2MDY3YjNlYy04ZDQxLTQ1NDUtYmQ5Ny0xMWQ1ZGMwODczNzQAAAADl2p1bWIAAAApanVtZGMyYXMAEQAQgAAAqgA4m3EDYzJwYS5hc3NlcnRpb25zAAAAALxqdW1iAAAARGp1bWRjYm9yABEAEIAAAKoAOJtxE2MycGEuaW5ncmVkaWVudC52MwAAAAAYYzJzaAT8ZQAswaKjNtsAzrem5F0AAABwY2JvcqNpZGM6Zm9ybWF0bWltYWdlL3N2Zyt4bWxqaW5zdGFuY2VJRHgseG1wOmlpZDoxYTlkNThlMy0yMjczLTRmZjQtYmI0ZS1kMTQwNTQ0MzdhYWVscmVsYXRpb25zaGlwaHBhcmVudE9mAAAB4mp1bWIAAABBanVtZGNib3IAEQAQgAAAqgA4m3ETYzJwYS5hY3Rpb25zLnYyAAAAABhjMnNoygI4KVSqZOaOM1ID6KTB5gAAAZljYm9yomdhY3Rpb25zgqJmYWN0aW9ua2MycGEub3BlbmVkanBhcmFtZXRlcnOha2luZ3JlZGllbnRzgaJjdXJseC1zZWxmI2p1bWJmPWMycGEuYXNzZXJ0aW9ucy9jMnBhLmluZ3JlZGllbnQudjNkaGFzaFggPV4EevAiizYLAN5Tih0+9wShgKLamHE91vr86kiO4s6kZmFjdGlvbngdY29tLmFudGhyb3BpYy5jbGF1ZGUucHJvdmlkZWRqcGFyYW1ldGVyc6F4H2NvbS5hbnRocm9waWMub3JpZ2luLWNvbmZpZGVuY2VndW5rbm93bmtkZXNjcmlwdGlvbnhmQ2xhdWRlIHByb3ZpZGVkIHRoaXMgZmlsZSBhdCB0aGUgcmVxdWVzdCBvZiBhIHVzZXIgYW5kIG1heSBoYXZlIGNyZWF0ZWQgb3IgbW9kaWZpZWQgdGhlIGZpbGUgY29udGVudHMubXNvZnR3YXJlQWdlbnShZG5hbWVmQ2xhdWRlcmFsbEFjdGlvbnNJbmNsdWRlZPUAAADIanVtYgAAAEBqdW1kY2JvcgARABCAAACqADibcRNjMnBhLmhhc2guZGF0YQAAAAAYYzJzaBbf8/SekylWASR4EqWV8jwAAACAY2JvcqVjYWxnZnNoYTI1NmNwYWRMAAAAAAAAAAAAAAAAZGhhc2hYINH3RzM0oGnJa1mBnakxBmmDmNfEP6Uq51qXkGQPlUHQZG5hbWVuanVtYmYgbWFuaWZlc3RqZXhjbHVzaW9uc4GiZXN0YXJ0GQPQZmxlbmd0aBkeBAAAAj5qdW1iAAAAJ2p1bWRjMmNsABEAEIAAAKoAOJtxA2MycGEuY2xhaW0udjIAAAACD2Nib3KlY2FsZ2ZzaGEyNTZpc2lnbmF0dXJleE1zZWxmI2p1bWJmPS9jMnBhL3VybjpjMnBhOjYwNjdiM2VjLThkNDEtNDU0NS1iZDk3LTExZDVkYzA4NzM3NC9jMnBhLnNpZ25hdHVyZWppbnN0YW5jZUlEeCx4bXA6aWlkOjlmOWQwOTFjLTFkYzYtNGM0ZS1iMzM4LWQ1OWU0N2E2NTZjNnJjcmVhdGVkX2Fzc2VydGlvbnODomN1cmx4LXNlbGYjanVtYmY9YzJwYS5hc3NlcnRpb25zL2MycGEuaW5ncmVkaWVudC52M2RoYXNoWCA9XgR68CKLNgsA3lOKHT73BKGAotqYcT3W+vzqSI7izqJjdXJseCpzZWxmI2p1bWJmPWMycGEuYXNzZXJ0aW9ucy9jMnBhLmFjdGlvbnMudjJkaGFzaFggHoCdAkx04Nv13P+zuInJvwRc0cz+8L4pxiqt/iKFpNSiY3VybHgpc2VsZiNqdW1iZj1jMnBhLmFzc2VydGlvbnMvYzJwYS5oYXNoLmRhdGFkaGFzaFggCn3BY5Bm2TWwS6g0TrlLyGpTf9wkO8gDF21clMIRu/N0Y2xhaW1fZ2VuZXJhdG9yX2luZm+jZG5hbWVvQW50aHJvcGljIEZpbGVzZ3ZlcnNpb25lMS4wLjBrc3BlY1ZlcnNpb25lMi40LjAAABA4anVtYgAAAChqdW1kYzJjcwARABCAAACqADibcQNjMnBhLnNpZ25hdHVyZQAAABAIY2JvctKEWQISogEmGCFZAgowggIGMIIBjaADAgECAhRA5aAK7sI50L64g/oGQgU9Z1UTADAKBggqhkjOPQQDAzBJMRcwFQYDVQQKEw5BbnRocm9waWMsIFBCQzEuMCwGA1UEAxMlQW50aHJvcGljIENvbnRlbnQgQ3JlZGVudGlhbHMgUm9vdCBDQTAeFw0yNjA4MDcxODQzNTZaFw0yODA4MDYxOTQzNTZaMEQxFzAVBgNVBAoTDkFudGhyb3BpYywgUEJDMSkwJwYDVQQDEyBBbnRocm9waWMgQ2xhdWRlIENvbnRlbnQgU2lnbmluZzBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABJh6CmvLUBgFFNU0vUKlOVtE6djd17L5SuwX0LemFisBM3dkd/3cyjxFA3Qo5S46fX0/ihY0VZ7mfb9KF703t5OjWDBWMA4GA1UdDwEB/wQEAwIHgDAVBgNVHSUEDjAMBgorBgEEAYPoXgIBMAwGA1UdEwEB/wQCMAAwHwYDVR0jBBgwFoAUzlHiBIFOZFsj+OPEz5o+nMHXXMIwCgYIKoZIzj0EAwMDZwAwZAIwMXMdFJ4BetLLVY7ORuE9noqbbAZOZn/aArXyTwFAZfKrPzxF2vPoJNf1+UCdg1XGAjBwX1zd9WGqYkqmL5SFqw1QySjr1zJfpJM9+1rdDwSPLMOPOjKuiXjoU/pUUeG9RwmhY3BhZFkNngAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPZYQLgidFODWuW8w4T+9+a6W7DV8QbbKXrTiwyGDXwybnr+U3yNHm7YL1gelEUN5SxrDIZDxJSasIkx/naj9iAgKmw=</c2pa:manifest></metadata></svg>';

  function cabecalho(titulo, linhas) {
    const s = S.settings;
    return `<div class="doc__top">
        <div class="doc__brand"><div class="doc__logo">${LOGO_DOC}<strong>${esc(s.nome)}</strong></div>
          <p>${s.nif ? 'NIF ' + esc(s.nif) : ''}</p><p>${[s.email, s.telefone].filter(Boolean).map(esc).join(' · ')}</p><p>${esc(s.site)}</p></div>
        <div class="doc__title"><h1>${titulo}</h1>${linhas.map((l) => `<p>${l}</p>`).join('')}</div>
      </div>`;
  }

  function docHtml(p, o, on = false) {
    const s = S.settings; const c = calc(o, p.valores); const iva = taxaIva(p.valores);
    const P = `projetos.${S.projetos.indexOf(p)}`, O = `${P}.opcoes.${p.opcoes.indexOf(o)}`;
    const fechado = p.precoFinal != null && p.precoFinal !== '' && p.opcaoId === o.id;
    const min = fechado ? +p.precoFinal : c.vMin, max = fechado ? +p.precoFinal : c.vMax;
    const pct = round(p.valores.adjudicacao * 100);
    const condPadrao = `Pagamento: ${pct}% na adjudicação e ${round(100 - pct)}% na entrega.${fechado ? '' : ' Valor final fechado na adjudicação.'}`;
    return `<div class="doc">
      ${cabecalho('ORÇAMENTO', [`N.º ${esc(o.numero || '[por atribuir]')}`, `Data ${o.data ? dLong(o.data) : dLong(Date.now())}`, `Validade ${s.validade} dias`])}
      <div class="doc__meta">
        <div><div class="doc__label">CLIENTE</div><strong class="b">${esc(p.cliente.nome)}</strong><p>${esc(p.cliente.morada)}</p>${p.cliente.nif ? `<p>NIF ${esc(p.cliente.nif)}</p>` : ''}</div>
        <div><div class="doc__label">PROJETO</div>${ed1(on, `${O}.nome`, 'strong', 'b')}<p>Prazo de execução: ${ed1(on, `${O}.prazo`)}</p></div>
      </div>
      <table><thead><tr><th style="width:40px">#</th><th style="width:30%">SERVIÇO</th><th>DESCRIÇÃO</th>${on ? '<th class="no-print" style="width:30px"></th>' : ''}</tr></thead>
        <tbody>${o.linhas.map((l, k) => `<tr><td>${String(k + 1).padStart(2, '0')}</td><td>${ed1(on, `${O}.linhas.${k}.servico`)}</td><td>${ed1(on, `${O}.linhas.${k}.descricao`)}</td>${on ? `<td class="no-print"><button class="icon-btn" data-act="apagar-linha" data-path="${O}.linhas" data-i="${k}" title="Apagar linha">✕</button></td>` : ''}</tr>`).join('')}</tbody></table>
      ${on ? `<button class="btn btn--ghost btn--sm no-print" style="margin-top:8px" data-act="add-linha" data-path="${O}.linhas">+ Linha</button>` : ''}
      <table class="doc__totals"><tbody>
        ${!fechado && c.desc ? `<tr><td>Subtotal</td><td class="right num">${rng(c.bMin, c.bMax, eur)}</td></tr>
        <tr><td>Desconto (${round(c.desc * 100)}%)</td><td class="right num">${rng(c.bMin - c.vMin, c.bMax - c.vMax, eur)}</td></tr>
        ${iva ? `<tr><td>Subtotal com desconto</td><td class="right num">${rng(min, max, eur)}</td></tr>` : ''}` : (iva ? `<tr><td>Subtotal</td><td class="right num">${rng(min, max, eur)}</td></tr>` : '')}
        ${iva ? `<tr><td>IVA (${round(iva * 100)}%)</td><td class="right num">${rng(min * iva, max * iva, eur)}</td></tr>` : ''}
        <tr><td>Total</td><td class="right num">${rng(min * (1 + iva), max * (1 + iva), eur)}</td></tr>
      </tbody></table>
      ${nota53(p.valores)}
      <div class="doc__cond"><div class="doc__label">CONDIÇÕES</div>${ed1(on, `${O}.condicoes`, 'p', '', condPadrao)}</div>
      <div class="doc__sign">
        <div>Aceito o presente orçamento - ${esc(p.cliente.nome)}<br>Data e assinatura</div>
        <div>${esc(s.nome)}<br>Data e assinatura</div>
      </div></div>`;
  }

  // painel lateral: horas e preço de uma opção, editáveis
  function painelHoras(p, o, comSeletor) {
    const P = `projetos.${S.projetos.indexOf(p)}`, O = `${P}.opcoes.${p.opcoes.indexOf(o)}`;
    const c = calc(o, p.valores); const iva = taxaIva(p.valores);
    let mod = null;
    const linhas = o.etapas.map((e, k) => {
      const cab = e.modulo !== mod ? `<tr class="mod-row"><td colspan="4">${esc((mod = e.modulo) || 'Outras etapas')}</td></tr>` : '';
      return cab + `<tr><td>${inp(`${O}.etapas.${k}.nome`)}</td><td class="w-num">${inp(`${O}.etapas.${k}.min`, 'num')}</td><td class="w-num">${inp(`${O}.etapas.${k}.max`, 'num')}</td><td class="w-xs">${inp(`${O}.etapas.${k}.cobrada`, 'bool', 'title="Cobrada"')}</td></tr>`;
    }).join('');
    return `<div class="card side__card"><h3>Horas e preço</h3>
      ${comSeletor ? `<div class="options" style="margin-top:10px">${p.opcoes.map((x, k) => `<button class="opt ${x === o ? 'is-on' : ''}" data-act="ver-opcao" data-p="${p.id}" data-o="${x.id}">${letra(k)}</button>`).join('')}</div>` : ''}
      <table class="compact" style="margin-top:10px"><thead><tr><th>Etapa</th><th class="right">Mín.</th><th class="right">Máx.</th><th></th></tr></thead><tbody>${linhas}</tbody></table>
      <button class="btn btn--ghost btn--sm" style="margin-top:8px" data-act="add-etapa" data-path="${O}.etapas">+ Etapa</button>
      <table class="compact" style="margin-top:12px"><tbody>
        <tr><td>Horas cobradas</td><td class="right num">${rng(c.hMin, c.hMax, fh)}</td></tr>
        <tr><td>Valor/hora</td><td class="right num">${eur(p.valores.valorHora)}</td></tr>
        ${c.desc ? `<tr><td>Subtotal</td><td class="right num">${rng(c.bMin, c.bMax, eur)}</td></tr>` : ''}
        <tr><td>Desconto (%)</td><td class="right num" style="width:80px">${inp(`${O}.desconto`, 'pct')}</td></tr>
        ${iva ? `<tr><td>Sem IVA</td><td class="right num">${rng(c.vMin, c.vMax, eur)}</td></tr>
        <tr><td><strong>Com IVA</strong></td><td class="right num"><strong>${rng(c.vMin * (1 + iva), c.vMax * (1 + iva), eur)}</strong></td></tr>` : `<tr><td><strong>Total</strong></td><td class="right num"><strong>${rng(c.vMin, c.vMax, eur)}</strong></td></tr>`}
      </tbody></table></div>`;
  }

  // datas que aparecem na proposta e nos orçamentos (mudam quando se envia uma versão nova)
  function cardDatas(p) {
    const P = `projetos.${S.projetos.indexOf(p)}`; const hoje = iso(Date.now());
    const numerados = p.opcoes.map((o, k) => [o, k]).filter(([o]) => o.numero);
    const desatual = (p.proposta && p.proposta.data !== hoje) || numerados.some(([o]) => o.data !== hoje);
    return `<div class="card side__card" style="margin-bottom:12px"><h3>Datas</h3>
      <div class="form" style="margin-top:10px">
        ${p.proposta ? field('Proposta', inp(`${P}.proposta.data`, 'date'), 'full') : ''}
        ${numerados.map(([o, k]) => field(`Orçamento ${esc(o.numero)}`, inp(`${P}.opcoes.${k}.data`, 'date'), 'full')).join('')}
      </div>
      ${!p.proposta && !numerados.length ? '<p class="small muted" style="margin-top:8px">O orçamento mostra a data de hoje até lhe atribuíres um número.</p>' : ''}
      ${desatual ? `<button class="btn btn--ghost btn--sm" style="margin-top:10px" data-act="datas-hoje" data-p="${p.id}">Pôr tudo com a data de hoje</button>` : ''}
    </div>`;
  }

  const barraTexto = () => `<div class="card side__card"><h3>Texto</h3>
    <div class="fmt" style="margin-top:10px">
      <button data-cmd="bold" title="Negrito"><strong>B</strong></button>
      <button data-cmd="italic" title="Itálico"><em>I</em></button>
      <button data-cmd="h3" title="Subtítulo">T</button>
      <button data-cmd="p" title="Parágrafo">¶</button>
      <button data-cmd="insertUnorderedList" title="Lista"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4" cy="6" r="1.2" fill="currentColor" stroke="none"/><circle cx="4" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="4" cy="18" r="1.2" fill="currentColor" stroke="none"/></svg></button>
      <button data-cmd="insertOrderedList" title="Lista numerada">1.</button>
      <button data-cmd="tabela" title="Inserir tabela"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M9 4v16M15 4v16"/></svg></button>
    </div>
    <div class="fmt fmt--tab" style="margin-top:8px" hidden>
      <button data-cmd="lin+" title="Acrescentar linha">+ Linha</button>
      <button data-cmd="col+" title="Acrescentar coluna">+ Coluna</button>
      <button data-cmd="lin-" title="Apagar linha">− Linha</button>
      <button data-cmd="col-" title="Apagar coluna">− Coluna</button>
    </div></div>`;

  function orcamentoView({ a, b }) {
    const p = projeto(a); const o = p?.opcoes.find((x) => x.id === b);
    if (!o) return '<p>Orçamento não encontrado. <a href="#projetos">Voltar</a></p>';
    return `
      <a href="#projeto/${p.id}" class="back">← ${esc(p.nome)}</a>
      <div class="head"><div><h1>Orçamento</h1></div>
        <div class="row">${o.numero ? '' : `<button class="btn btn--ghost" data-act="numerar" data-p="${p.id}" data-o="${o.id}">Atribuir n.º ${proxNumero()}</button>`}
        <a class="btn btn--ghost" href="#proposta/${p.id}">Proposta comercial</a>
        <button class="btn" data-act="imprimir" data-p="${p.id}" data-o="${o.id}">Imprimir ou guardar PDF</button></div></div>
      <div class="editor"><div class="paper">${docHtml(p, o, true)}</div><aside class="side">${cardDatas(p)}<div class="card side__card" style="margin-bottom:12px"><h3>Versões</h3><p class="small muted" style="margin-top:4px">Cada versão guarda a proposta e o orçamento juntos.</p>${versoesHtml(p)}</div>${painelHoras(p, o, false)}</aside></div>`;
  }

  /* ----- proposta comercial ----- */
  function novaProposta(p) {
    const m = S.modeloProposta;
    const nome = p.cliente.nome || '';
    p.proposta = {
      titulo: [m.titulo || 'Proposta', p.nome, nome].filter(Boolean).join(' - '),
      data: iso(Date.now()),
      secoes: m.secoes.map((x) => ({ ...x, id: uid(), titulo: x.titulo.replace(/\{cliente\}/g, nome), html: (x.html || '').replace(/\{cliente\}/g, esc(nome)) })),
    };
  }

  function tabelaOpcoes(p, on) {
    const linhas = p
      ? p.opcoes.map((o, k) => {
        const O = `projetos.${S.projetos.indexOf(p)}.opcoes.${k}`; const c = calc(o, p.valores);
        const fechado = p.precoFinal != null && p.precoFinal !== '' && p.opcaoId === o.id;
        return [`${letra(k)} - ${ed1(on, `${O}.nome`)}`, ed1(on, `${O}.resumo`, 'span', '', on ? '' : ''), ed1(on, `${O}.prazo`), fechado ? eur(+p.precoFinal) : c.desc ? `<span class="riscado">${rng(c.bMin, c.bMax, eur)}</span><br>${rng(c.vMin, c.vMax, eur)}<br><span class="small">Desconto de ${round(c.desc * 100)}%</span>` : rng(c.vMin, c.vMax, eur)];
      })
      : S.pacotes.map((k, i) => {
        const fake = { etapas: k.modulos.flatMap((mid) => { const m = S.modulos.find((x) => x.id === mid); return m ? m.etapas.map((e) => ({ ...e, taxa: m.taxa })) : []; }) };
        const c = calc(fake, S.settings);
        return [`${letra(i)} - ${ed1(on, `pacotes.${i}.nome`)}`, ed1(on, `pacotes.${i}.resumo`), ed1(on, `pacotes.${i}.prazo`), rng(c.vMin, c.vMax, eur)];
      });
    return `<table class="prop__tabela"><thead><tr><th style="width:24%">OPÇÃO</th><th>O QUE INCLUI</th><th style="width:15%">PRAZO</th><th class="right" style="width:20%">INVESTIMENTO${(p ? temIva(p.valores) : temIva(S.settings)) ? ' (SEM IVA)' : ''}</th></tr></thead>
      <tbody>${linhas.map((l) => `<tr><td><strong style="font-weight:500">${l[0]}</strong></td><td>${l[1]}</td><td>${l[2]}</td><td class="right num">${l[3]}</td></tr>`).join('')}</tbody></table>
      ${nota53(p ? p.valores : S.settings)}`;
  }

  function propostaDoc(p, on) {
    const base = p ? `projetos.${S.projetos.indexOf(p)}.proposta` : 'modeloProposta';
    const prop = getAt(base);
    const sec = prop.secoes.map((x, i) => `
      <section class="prop__sec">
        ${on ? `<div class="sec__tools no-print">
          <button class="icon-btn" data-act="sec-mover" data-path="${base}.secoes" data-i="${i}" data-d="-1" title="Subir">↑</button>
          <button class="icon-btn" data-act="sec-mover" data-path="${base}.secoes" data-i="${i}" data-d="1" title="Descer">↓</button>
          <button class="icon-btn" data-act="sec-apagar" data-path="${base}.secoes" data-i="${i}" title="Apagar secção">✕</button></div>` : ''}
        ${ed1(on, `${base}.secoes.${i}.titulo`, 'h2')}
        ${x.tipo === 'orcamento' ? tabelaOpcoes(p, on) : ''}
        ${edR(on, `${base}.secoes.${i}.html`)}
      </section>`).join('');
    return `<div class="doc prop">
      ${cabecalho('PROPOSTA', [p ? dLong(prop.data || Date.now()) : '', `Validade ${S.settings.validade} dias`])}
      ${ed1(on, `${base}.titulo`, 'h1', 'prop__titulo')}
      ${p && p.cliente.nome ? `<p class="prop__cliente">${esc(p.cliente.nome)}${p.cliente.morada ? ' · ' + esc(p.cliente.morada) : ''}</p>` : ''}
      ${sec}
      ${on ? `<div class="row no-print" style="margin-top:24px"><button class="btn btn--ghost btn--sm" data-act="sec-add" data-path="${base}.secoes" data-tipo="texto">+ Secção</button>${prop.secoes.some((x) => x.tipo === 'orcamento') ? '' : `<button class="btn btn--ghost btn--sm" data-act="sec-add" data-path="${base}.secoes" data-tipo="orcamento">+ Orçamento</button>`}</div>` : ''}
    </div>`;
  }

  function propostaView({ a }) {
    const p = projeto(a);
    if (!p) return '<p>Projeto não encontrado. <a href="#projetos">Voltar</a></p>';
    if (!p.proposta) { novaProposta(p); save(); }
    const o = opcaoVista(p);
    return `
      <a href="#projeto/${p.id}" class="back">← ${esc(p.nome)}</a>
      <div class="head"><div><h1>Proposta comercial</h1></div>
        <div class="row">${o ? `<a class="btn btn--ghost" href="#orcamento/${p.id}/${o.id}">Orçamento</a>` : ''}
        <button class="btn" data-act="imprimir-proposta" data-p="${p.id}">Imprimir ou guardar PDF</button></div></div>
      <div class="editor"><div class="paper">${propostaDoc(p, true)}</div>
        <aside class="side">${cardDatas(p)}${barraTexto()}<div class="card" style="margin-top:12px"><h3>Versões</h3><p class="small muted" style="margin-top:4px">Cada versão guarda a proposta e o orçamento juntos.</p>${versoesHtml(p)}</div>${o ? painelHoras(p, o, p.opcoes.length > 1) : ''}</aside></div>`;
  }

  function versaoView({ a, b }) {
    const p = projeto(a); const k = +b - 1; const v = p?.versoes?.[k];
    if (!v) return '<p>Versão não encontrada. <a href="#projetos">Voltar</a></p>';
    return comVersao(p, v, (pv) => `
      <a href="#projeto/${p.id}" class="back">← ${esc(p.nome)}</a>
      <div class="head"><div><h1>Proposta e orçamento · v${k + 1}</h1><p>Enviada a ${dLong(v.data)}. Só de leitura.</p></div>
        <div class="row">${k < p.versoes.length - 1 || temAlteracoes(p) ? `<button class="btn btn--ghost" data-act="repor-versao" data-p="${p.id}" data-i="${k}">Repor esta versão</button>` : ''}</div></div>
      ${pv.proposta ? `<div class="paper">${propostaDoc(pv, false)}</div>` : ''}
      ${pv.opcoes.map((o) => `<div class="paper" style="margin-top:24px">${docHtml(pv, o, false)}</div>`).join('')}`);
  }

  function modeloView() {
    return `
      <a href="#base" class="back">← Base de orçamentos</a>
      <div class="head"><div><h1>Modelo de proposta</h1></div></div>
      <div class="editor"><div class="paper">${propostaDoc(null, true)}</div><aside class="side">${barraTexto()}</aside></div>`;
  }

  const proxNumero = () => `${String(S.settings.proximoNumero).padStart(3, '0')}/${new Date().getFullYear()}`;

  /* ----- tempo ----- */
  function registosTabela(regs, comProjeto = true) {
    const dias = new Map();
    regs.forEach((r) => { const k = iso(r.inicio); if (!dias.has(k)) dias.set(k, []); dias.get(k).push(r); });
    return `<div class="table-wrap"><table>
      <thead><tr><th>Início</th>${comProjeto ? '<th>Projeto</th>' : ''}<th>Etapa</th><th>Nota</th><th class="right">Duração</th><th></th></tr></thead>
      <tbody>${[...dias.entries()].map(([d, rs]) => `<tr class="mod-row"><td colspan="${comProjeto ? 4 : 3}">${dShort(d + 'T12:00')}</td><td class="right num">${fdur(rs.reduce((s, r) => s + r.fim - r.inicio, 0))}</td><td></td></tr>` + rs.map((r) => {
        const p = projeto(r.projetoId);
        const et = p ? projEtapas(p) : [];
        return `<tr>
          <td class="num small">${hhmm(r.inicio)}</td>
          ${comProjeto ? `<td>${esc(p?.nome || '-')}</td>` : ''}
          <td><select data-reg="${r.id}" data-field="etapa">${et.map((e) => `<option value="${esc(e.key)}" ${e.key === r.etapa ? 'selected' : ''}>${esc(e.nome)}</option>`).join('')}<option value="outro" ${et.some((e) => e.key === r.etapa) ? '' : 'selected'}>Outro</option></select></td>
          <td><input data-reg="${r.id}" data-field="nota" value="${esc(r.nota)}" placeholder="-"></td>
          <td class="w-num"><input data-reg="${r.id}" data-field="duracao" value="${fdur(r.fim - r.inicio)}" style="text-align:right" title="h:mm"></td>
          <td class="w-xs"><button class="icon-btn" data-act="apagar-registo" data-id="${r.id}" title="Apagar registo">✕</button></td></tr>`;
      }).join('')).join('')}</tbody></table></div>`;
  }

  // formulário de tempo à mão: com lista escolhe-se o projeto, sem lista fica fixo no projeto dado
  function formRegisto(projSel, lista) {
    return `<form class="form" data-form="registo">
      ${lista ? field('Projeto', `<select name="projetoId" data-act-change="manual-proj">${lista.map((p) => `<option value="${p.id}" ${p === projSel ? 'selected' : ''}>${esc(p.nome)}</option>`).join('')}</select>`) : `<input type="hidden" name="projetoId" value="${projSel.id}">`}
      ${field('Etapa', `<select name="etapa">${projEtapas(projSel).map((e) => `<option value="${esc(e.key)}">${esc(e.nome)}</option>`).join('')}<option value="outro">Outro</option></select>`)}
      ${field('Dia', `<input type="date" name="dia" value="${iso(Date.now())}" required>`)}
      ${field('Hora de início', `<input type="time" name="hora" value="09:00" required>`)}
      ${field('Duração (h:mm ou horas)', '<input name="duracao" placeholder="1:30" required>')}
      ${field('Nota', '<input name="nota" placeholder="Opcional">')}
      <div class="full"><button class="btn">Adicionar</button></div>
    </form>`;
  }

  function tempo() {
    const desde = { semana: weekStart(), mes: monthStart(), tudo: 0 }[ui.tempoPeriodo];
    const regs = S.registos.filter((r) => r.inicio >= desde && (!ui.tempoProj || r.projetoId === ui.tempoProj)).sort((a, b) => b.inicio - a.inicio);
    const total = H(regs.reduce((s, r) => s + r.fim - r.inicio, 0));
    const porProj = new Map();
    regs.forEach((r) => porProj.set(r.projetoId, (porProj.get(r.projetoId) || 0) + H(r.fim - r.inicio)));
    const lista = S.projetos.filter((p) => p.estado !== 'perdido');
    const projSel = projeto(ui.tempoManual) || lista[0];
    return `
      <div class="head"><div><h1>Tempo</h1></div></div>
      <div class="grid grid--2">
        <div class="card"><h2>Adicionar tempo à mão</h2>
          ${lista.length ? formRegisto(projSel, lista) : '<p class="muted">Cria primeiro um projeto.</p>'}
        </div>
        <div class="card"><h2>Resumo</h2>
          <div class="kpi__value">${fh(total)}</div>
          <table style="margin-top:12px"><tbody>${[...porProj.entries()].sort((a, b) => b[1] - a[1]).map(([pid, h]) => `<tr><td>${esc(projeto(pid)?.nome || '-')}</td><td class="right num">${fh(h)}</td></tr>`).join('') || '<tr><td class="muted">Sem registos neste período.</td></tr>'}</tbody></table>
        </div>
      </div>
      <div class="card" style="margin-top:16px">
        <div class="row" style="justify-content:space-between;margin-bottom:12px"><h2>Registos</h2>
          <div class="row">
            <select data-ui="tempoProj" style="width:auto"><option value="">Todos os projetos</option>${S.projetos.map((p) => `<option value="${p.id}" ${ui.tempoProj === p.id ? 'selected' : ''}>${esc(p.nome)}</option>`).join('')}</select>
            <select data-ui="tempoPeriodo" style="width:auto">${[['semana', 'Esta semana'], ['mes', 'Este mês'], ['tudo', 'Tudo']].map(([v, l]) => `<option value="${v}" ${ui.tempoPeriodo === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
          </div></div>
        ${regs.length ? registosTabela(regs) : '<p class="muted">Sem registos neste período.</p>'}
      </div>`;
  }

  /* ----- base de orçamentos ----- */
  function base() {
    const s = S.settings;
    return `
      <div class="head"><div><h1>Base de orçamentos</h1></div></div>
      <div class="card"><h2>Valores base</h2>
        <div class="form">
          ${field('Valor/hora do projeto (€)', inp('settings.valorHora', 'num'))}
          ${field('Valor/hora do serviço pontual (€)', inp('settings.valorHoraPontual', 'num'))}
          ${field('Pagamento na adjudicação (%)', inp('settings.adjudicacao', 'pct'))}
          ${field('IVA (%)', inp('settings.iva', 'pctnull', 'placeholder="NA"'))}
          ${caixa53('settings.isento53')}
          ${field('Validade do orçamento (dias)', inp('settings.validade', 'num'))}
        </div>
      </div>

      <div class="head" style="margin:32px 0 16px"><h2>Módulos</h2><button class="btn btn--ghost" data-act="add-modulo">+ Módulo</button></div>
      <div class="stack">${S.modulos.map((m, i) => {
        const M = `modulos.${i}`;
        const tMin = m.etapas.reduce((a, e) => a + (+e.min || 0), 0), tMax = m.etapas.reduce((a, e) => a + (+e.max || 0), 0);
        return `<div class="card">
          <div class="row"><div style="flex:1;min-width:220px">${inp(`${M}.nome`, 'text', 'style="font-weight:500"')}</div>
            ${sel(`${M}.taxa`, [['projeto', 'Valor/hora do projeto'], ['pontual', 'Valor/hora pontual']], 'style="width:auto"')}
            <button class="btn btn--danger btn--sm" data-act="apagar-modulo" data-i="${i}">Apagar</button></div>
          <div class="table-wrap" style="margin-top:12px"><table>
            <thead><tr><th>Etapa</th><th>O que inclui</th><th class="right">Mín. h</th><th class="right">Máx. h</th><th>Cobrada</th><th class="right">Real (média)</th><th></th></tr></thead>
            <tbody>${m.etapas.map((e, k) => { const ap = aprendizagem(e.id); return `<tr>
              <td>${inp(`${M}.etapas.${k}.nome`)}</td><td>${inp(`${M}.etapas.${k}.descricao`)}</td>
              <td class="w-num">${inp(`${M}.etapas.${k}.min`, 'num')}</td><td class="w-num">${inp(`${M}.etapas.${k}.max`, 'num')}</td>
              <td class="w-xs">${inp(`${M}.etapas.${k}.cobrada`, 'bool')}</td>
              <td class="right num">${ap ? `${fh(ap.media)} <span class="small muted">(${ap.n})</span>` : '<span class="muted">-</span>'}</td>
              <td class="w-xs"><button class="icon-btn" data-act="apagar-etapa" data-path="${M}.etapas" data-i="${k}" title="Apagar etapa">✕</button></td></tr>`; }).join('')}</tbody>
            <tfoot><tr><td colspan="2">Total</td><td class="right num">${fh(tMin)}</td><td class="right num">${fh(tMax)}</td><td colspan="3"></td></tr></tfoot>
          </table></div>
          <button class="btn btn--ghost btn--sm" style="margin-top:10px" data-act="add-etapa" data-path="${M}.etapas">+ Etapa</button>
        </div>`;
      }).join('') || '<p class="muted">Sem módulos.</p>'}</div>

      <div class="head" style="margin:32px 0 16px"><h2>Modelo de proposta</h2><a class="btn btn--ghost" href="#modelo">Editar modelo</a></div>
      <div class="head" style="margin:32px 0 16px"><h2>Pacotes</h2><button class="btn btn--ghost" data-act="add-pacote">+ Pacote</button></div>
      <div class="stack">${S.pacotes.map((k, i) => {
        const K = `pacotes.${i}`;
        const fake = { etapas: k.modulos.flatMap((mid) => { const m = S.modulos.find((x) => x.id === mid); return m ? m.etapas.map((e) => ({ ...e, taxa: m.taxa })) : []; }) };
        const c = calc(fake, s);
        return `<div class="card">
          <div class="form">
            ${field('Nome', inp(`${K}.nome`))}
            ${field('Prazo', inp(`${K}.prazo`))}
            <div class="row" style="align-items:flex-end;justify-content:flex-end"><button class="btn btn--danger btn--sm" data-act="apagar-pacote" data-i="${i}">Apagar</button></div>
            ${field('O que inclui (proposta)', area(`${K}.resumo`), 'full')}
          </div>
          <div class="row" style="margin-top:12px">${S.modulos.map((m) => `<label class="opt ${k.modulos.includes(m.id) ? 'is-on' : ''}"><input type="checkbox" data-pacote="${i}" data-mod="${m.id}" ${k.modulos.includes(m.id) ? 'checked' : ''}> ${esc(m.nome)}</label>`).join('')}</div>
          <p style="margin-top:12px"><strong style="font-weight:500">${rng(c.vMin, c.vMax, eur)}</strong> <span class="muted">${temIva(s) ? 'sem IVA · ' : ''}${rng(c.hMin, c.hMax, fh)} cobradas · ${rng(c.tMin, c.tMax, fh)} no total</span></p>
          <h3 style="margin-top:16px">Linhas do documento</h3>
          <table style="margin-top:6px"><tbody>${k.linhas.map((l, j) => `<tr><td style="width:30%">${inp(`${K}.linhas.${j}.servico`)}</td><td>${inp(`${K}.linhas.${j}.descricao`)}</td><td class="w-xs"><button class="icon-btn" data-act="apagar-linha" data-path="${K}.linhas" data-i="${j}" title="Apagar linha">✕</button></td></tr>`).join('')}</tbody></table>
          <button class="btn btn--ghost btn--sm" style="margin-top:10px" data-act="add-linha" data-path="${K}.linhas">+ Linha</button>
        </div>`;
      }).join('') || '<p class="muted">Sem pacotes.</p>'}</div>`;
  }

  /* ----- definições ----- */
  function definicoes() {
    const s = S.settings;
    return `
      <div class="head"><div><h1>Definições</h1></div></div>
      <div class="card"><h2>Os teus dados</h2>
        <div class="form" style="margin-top:12px">
          ${field('Nome', inp('settings.nome'))}
          ${field('NIF', inp('settings.nif'))}
          ${field('Email', inp('settings.email'))}
          ${field('Telefone', inp('settings.telefone'))}
          ${field('Site', inp('settings.site'))}
          ${field('Próximo n.º de orçamento', inp('settings.proximoNumero', 'num'))}
        </div></div>
      <div class="card" style="margin-top:16px"><h2>Acesso e dados online</h2>
        <div class="row" style="margin-top:12px"><button class="btn btn--ghost" data-act="gh-tentar">Sincronizar agora</button><button class="btn btn--ghost" data-act="sair">Sair</button></div>
        <div class="grid grid--2" style="margin-top:20px">
          <form class="form" data-form="mudar-pw" style="grid-template-columns:1fr">
            <h3>Mudar palavra-passe</h3>
            ${field('Nova palavra-passe', '<input name="pw" type="password" minlength="8" required autocomplete="new-password">')}
            ${field('Repete a palavra-passe', '<input name="pw2" type="password" minlength="8" required autocomplete="new-password">')}
            <div><button class="btn btn--sm">Mudar</button></div>
          </form>
          <form class="form" data-form="mudar-token" style="grid-template-columns:1fr">
            <h3>Trocar token do GitHub</h3>
            ${field('Novo token', '<input name="token" type="password" required autocomplete="off" placeholder="github_pat_…">')}
            <div><button class="btn btn--sm">Trocar</button></div>
          </form>
        </div>
      </div>
      <div class="card" style="margin-top:16px"><h2>Cópia em ficheiro</h2>
        <p class="small muted" style="margin-top:6px">Última cópia: ${s.ultimaCopia ? dLong(s.ultimaCopia) : 'nunca'}</p>
        <div class="row" style="margin-top:14px">
          <button class="btn" data-act="exportar">Exportar cópia (.json)</button>
          <button class="btn btn--ghost" data-act="importar">Importar cópia</button>
          <button class="btn btn--danger" data-act="apagar-tudo">Apagar todos os dados</button>
        </div></div>`;
  }

  /* ---------- ações ---------- */
  function novoProjeto() {
    const s = S.settings;
    const p = {
      id: uid(), nome: 'Novo projeto', cliente: { nome: '', morada: '', nif: '', contacto: '' },
      estado: 'potencial', historico: [{ estado: 'potencial', data: Date.now() }], proximo: { texto: '', data: '' }, criado: Date.now(), opcoes: [], opcaoId: null, precoFinal: null,
      pagamentos: { adjudicacao: false, final: false }, notas: '',
      valores: { valorHora: s.valorHora, valorHoraPontual: s.valorHoraPontual, adjudicacao: s.adjudicacao, iva: s.iva, isento53: !!s.isento53 },
    };
    S.projetos.unshift(p); save(); location.hash = `#projeto/${p.id}`;
  }
  function opcaoDePacote(k) {
    const etapas = [];
    k.modulos.forEach((mid) => {
      const m = S.modulos.find((x) => x.id === mid); if (!m) return;
      m.etapas.forEach((e) => etapas.push({ id: uid(), baseId: e.id, modulo: m.nome, taxa: m.taxa, nome: e.nome, descricao: e.descricao, min: e.min, max: e.max, cobrada: e.cobrada }));
    });
    return { id: uid(), nome: k.nome, prazo: k.prazo, resumo: k.resumo || '', numero: '', data: '', etapas, linhas: k.linhas.map((l) => ({ ...l })) };
  }
  function comecar(projetoId, etapa, nota) {
    if (S.timer) pararTimer();
    S.timer = { projetoId, etapa, inicio: Date.now(), nota: nota || '' };
    S.timerSel = { projetoId, etapa };
    const p = projeto(projetoId);
    if (p && p.estado === 'ganho') setEstado(p, 'curso');
    save(); render(); toast('Contador a correr');
  }
  function pararTimer() {
    const t = S.timer; if (!t) return;
    const fim = Date.now();
    if (fim - t.inicio >= 60000) S.registos.push({ id: uid(), projetoId: t.projetoId, etapa: t.etapa, inicio: t.inicio, fim, nota: t.nota });
    S.timer = null; save();
    toast(fim - t.inicio >= 60000 ? `Registado: ${fdur(fim - t.inicio)}` : 'Menos de 1 minuto, não foi registado');
  }
  function exportar() {
    S.settings.ultimaCopia = Date.now(); save();
    const blob = new Blob([JSON.stringify(S, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `cp-admin-${iso(Date.now())}.json`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    render();
  }
  function importar() {
    const f = document.createElement('input'); f.type = 'file'; f.accept = '.json,application/json';
    f.onchange = async () => {
      try {
        const d = JSON.parse(await f.files[0].text());
        if (!d || d.version !== 1 || !Array.isArray(d.projetos)) throw new Error();
        if (hasData() && !confirm('Isto substitui todos os dados atuais por os do ficheiro. Continuar?')) return;
        const b = blank();
        S = { ...b, ...d, settings: { ...b.settings, ...d.settings } }; save(); render(); toast('Dados importados');
      } catch { alert('Este ficheiro não parece ser uma cópia válida.'); }
    };
    f.click();
  }
  let toastT;
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('is-on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('is-on'), 2200); }

  const acts = {
    'novo-projeto': novoProjeto,
    zero: () => { S.modulos.push({ id: uid(), nome: 'Módulo 1', taxa: 'projeto', etapas: [] }); save(); location.hash = '#base'; render(); },
    importar, exportar,
    esqueci: () => {
      if (!confirm('Vais configurar o acesso de novo com o token do GitHub e uma palavra-passe nova. Os dados online ficam intactos; alterações deste computador que ainda não foram enviadas perdem-se. Continuar?')) return;
      localStorage.removeItem(AUTHKEY); localStorage.removeItem(KEY); sessionStorage.removeItem(SESSKEY); gate('setup');
    },
    'apagar-tudo': () => { if (confirm(ghOn() ? 'Apagar todos os dados? Também são apagados online (o histórico do GitHub mantém as versões anteriores).' : 'Apagar todos os dados deste browser? Não dá para desfazer.')) { S = blank(); save(); location.hash = '#painel'; render(); } },
    'gh-usar-online': async () => { ghSha = null; ghStatus = 'loading'; await ghPull(); toast('Dados online carregados'); },
    'gh-manter': async () => {
      try { const res = await ghGet(); ghSha = res ? res.sha : null; ghStatus = 'saving'; await ghPush(); toast('Dados deste computador guardados online'); } catch (e) { setSync('erro', e.message); }
    },
    'gh-tentar': async () => { if (ghStatus === 'erro' && dirty) { setSync('saving'); await ghPush(); } else await ghPull(); },
    sair: async () => {
      if (pushT || dirty) { clearTimeout(pushT); await ghPush(); }
      await localQ;
      sessionStorage.removeItem(SESSKEY); location.reload();
    },
    filtro: (d) => { ui.filtro = d.v; render(); },
    comecar: () => comecar(S.timerSel.projetoId, S.timerSel.etapa, $('#timer-nota')?.value.trim()),
    'comecar-aqui': (d) => { const e = projEtapas(projeto(d.p)); comecar(d.p, S.timerSel.projetoId === d.p ? S.timerSel.etapa : e[0]?.key || 'outro'); },
    parar: () => { pararTimer(); render(); },
    'apagar-projeto': (d) => {
      const n = regsDe(d.p).length;
      if (!confirm(`Apagar este projeto${n ? ` e os ${n} registos de tempo` : ''}?`)) return;
      if (ghOn()) (projeto(d.p).documentos || []).forEach((doc) => docApagar(doc).catch(() => {}));
      S.projetos = S.projetos.filter((p) => p.id !== d.p); S.registos = S.registos.filter((r) => r.projetoId !== d.p);
      if (S.timer?.projetoId === d.p) S.timer = null;
      save(); location.hash = '#projetos';
    },
    'carregar-doc': (d) => {
      const p = projeto(d.p);
      const f = document.createElement('input'); f.type = 'file'; f.accept = '.pdf,image/*';
      f.onchange = async () => {
        const file = f.files[0]; if (!file) return;
        if (file.size > MAX_DOC) { alert('O ficheiro tem mais de 20 MB.'); return; }
        toast('A enviar…');
        try { await docEnviar(p, file); save(); render(); toast('Ficheiro guardado'); } catch (e) { alert(`Não foi possível guardar o ficheiro. ${e.message}`); }
      };
      f.click();
    },
    'abrir-doc': async (d) => { const w = window.open('', '_blank'); try { await docAbrir(projeto(d.p).documentos[+d.i], w); } catch (e) { w?.close(); alert(`Não foi possível abrir o ficheiro. ${e.message}`); } },
    'apagar-doc': async (d) => {
      const p = projeto(d.p), doc = p.documentos[+d.i];
      if (!confirm(`Apagar "${doc.nome}"?`)) return;
      try { await docApagar(doc); p.documentos.splice(+d.i, 1); save(); render(); toast('Ficheiro apagado'); } catch (e) { alert(`Não foi possível apagar o ficheiro. ${e.message}`); }
    },
    'ver-opcao': (d) => { vista[d.p] = d.o; render(); },
    'escolher-opcao': (d) => { const p = projeto(d.p); p.opcaoId = d.o; if (!p.adjudicadoEm) p.adjudicadoEm = iso(Date.now()); if (OPORTUNIDADES.includes(p.estado)) { p.estadoAntes = p.estado; setEstado(p, 'ganho'); } save(); render(); toast('Opção adjudicada'); },
    // desfaz a adjudicação; se o projeto ainda não avançou, volta à fase anterior
    'anular-opcao': (d) => { const p = projeto(d.p); p.opcaoId = null; p.adjudicadoEm = ''; if (p.estado === 'ganho') setEstado(p, p.estadoAntes || 'proposta'); delete p.estadoAntes; save(); render(); toast('Adjudicação anulada'); },
    'passo-feito': (d) => { const p = projeto(d.p); p.proximo = { texto: '', data: '' }; save(); render(); toast('Feito'); },
    'marcar-enviada': (d) => {
      const p = projeto(d.p); if (!p.proposta) novaProposta(p);
      (p.versoes ||= []).push({ data: Date.now(), conteudo: conteudoProposta(p) });
      if (OPORTUNIDADES.includes(p.estado)) setEstado(p, 'proposta');
      save(); render(); toast(`Versão v${p.versoes.length} guardada`);
    },
    'datas-hoje': (d) => {
      const p = projeto(d.p); const hoje = iso(Date.now());
      if (p.proposta) p.proposta.data = hoje;
      p.opcoes.forEach((o) => { if (o.numero) o.data = hoje; });
      save(); render(); toast('Datas atualizadas para hoje');
    },
    'repor-versao': (d) => {
      const p = projeto(d.p); const v = p.versoes[+d.i];
      if (!confirm(`Repor a proposta e os orçamentos como estavam na v${+d.i + 1}? As alterações feitas depois perdem-se (as versões enviadas ficam guardadas).`)) return;
      const { proposta, opcoes, precoFinal, valores } = JSON.parse(JSON.stringify(v.conteudo)); // dados do cliente ficam como estão
      Object.assign(p, { proposta, opcoes, precoFinal, valores });
      if (p.opcaoId && !p.opcoes.some((o) => o.id === p.opcaoId)) p.opcaoId = null;
      save(); location.hash = `#proposta/${p.id}`; toast(`v${+d.i + 1} reposta`);
    },
    'apagar-opcao': (d) => { if (!confirm('Apagar esta opção?')) return; const p = projeto(d.p); p.opcoes = p.opcoes.filter((o) => o.id !== d.o); if (p.opcaoId === d.o) p.opcaoId = null; delete vista[d.p]; save(); render(); },
    'add-etapa': (d) => { const arr = getAt(d.path); const last = arr[arr.length - 1]; arr.push({ id: uid(), baseId: null, modulo: last?.modulo || '', taxa: last?.taxa || 'projeto', nome: 'Nova etapa', descricao: '', min: 0, max: 0, cobrada: true }); save(); render(); },
    'apagar-etapa': (d) => { getAt(d.path).splice(+d.i, 1); save(); render(); },
    'add-linha': (d) => { getAt(d.path).push({ servico: '', descricao: '' }); save(); render(); },
    'apagar-linha': (d) => { getAt(d.path).splice(+d.i, 1); save(); render(); },
    'add-modulo': () => { S.modulos.push({ id: uid(), nome: 'Novo módulo', taxa: 'projeto', etapas: [] }); save(); render(); },
    'apagar-modulo': (d) => { if (!confirm('Apagar este módulo da base? Os projetos já criados não mudam.')) return; const m = S.modulos.splice(+d.i, 1)[0]; S.pacotes.forEach((k) => { k.modulos = k.modulos.filter((x) => x !== m.id); }); save(); render(); },
    'add-pacote': () => { S.pacotes.push({ id: uid(), nome: 'Novo pacote', prazo: '', modulos: [], linhas: [] }); save(); render(); },
    'apagar-pacote': (d) => { if (!confirm('Apagar este pacote?')) return; S.pacotes.splice(+d.i, 1); save(); render(); },
    'apagar-registo': (d) => { if (!confirm('Apagar este registo?')) return; S.registos = S.registos.filter((r) => r.id !== d.id); save(); render(); },
    'sec-mover': (d) => { const arr = getAt(d.path); const i = +d.i, j = i + +d.d; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; save(); render(); },
    'sec-apagar': (d) => { if (!confirm('Apagar esta secção?')) return; getAt(d.path).splice(+d.i, 1); save(); render(); },
    'sec-add': (d) => { getAt(d.path).push({ id: uid(), titulo: d.tipo === 'orcamento' ? 'Orçamento' : 'Nova secção', tipo: d.tipo, html: '' }); save(); render(); },
    'imprimir-proposta': (d) => {
      const p = projeto(d.p);
      imprimir(propostaDoc(p, false), p.proposta.titulo);
    },
    numerar: (d) => { const o = projeto(d.p).opcoes.find((x) => x.id === d.o); o.numero = proxNumero(); o.data = iso(Date.now()); S.settings.proximoNumero += 1; save(); render(); },
    imprimir: (d) => {
      const p = projeto(d.p); const o = p.opcoes.find((x) => x.id === d.o);
      imprimir(docHtml(p, o), `Orçamento ${o.numero || ''} ${p.cliente.nome}`);
    },
  };

  function imprimir(html, titulo) {
    $('#print').innerHTML = html;
    document.body.classList.add('printing');
    const prev = document.title; document.title = titulo.replace(/\//g, '-').replace(/\s+/g, ' ').trim();
    window.print();
    document.title = prev; document.body.classList.remove('printing');
    $('#print').innerHTML = '';
  }

  /* ---------- eventos ---------- */
  // edição direta nos documentos
  let softT;
  const saveSoft = () => { clearTimeout(softT); softT = setTimeout(save, 600); };
  document.addEventListener('input', (e) => {
    const el = e.target.closest && e.target.closest('[data-ce],[data-rt]'); if (!el) return;
    if (el.dataset.ce) setAt(el.dataset.ce, el.innerText.replace(/\s*\n\s*/g, ' ').trim());
    else setAt(el.dataset.rt, el.innerHTML);
    saveSoft();
  });
  document.addEventListener('focusout', (e) => {
    const el = e.target.closest && e.target.closest('[data-rt]'); if (!el) return;
    const c = limpa(el.innerHTML);
    setAt(el.dataset.rt, c);
    if (c !== el.innerHTML) el.innerHTML = c;
    clearTimeout(softT); save();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.dataset && e.target.dataset.ce) { e.preventDefault(); e.target.blur(); }
  });
  document.addEventListener('paste', (e) => {
    const el = e.target.closest && e.target.closest('[contenteditable]'); if (!el) return;
    e.preventDefault();
    document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
  });
  document.addEventListener('mousedown', (e) => {
    const b = e.target.closest('[data-cmd]'); if (!b) return;
    e.preventDefault();
    const ativo = document.activeElement;
    if (!ativo || !ativo.matches('[data-rt]')) return;
    const c = b.dataset.cmd;
    if (c === 'h3' || c === 'p') document.execCommand('formatBlock', false, c);
    else if (c === 'tabela') {
      const cel = (t) => `<${t}><br></${t}>`.repeat(3);
      document.execCommand('insertHTML', false, `<table><thead><tr>${cel('th')}</tr></thead><tbody><tr>${cel('td')}</tr><tr>${cel('td')}</tr></tbody></table><p><br></p>`);
    } else if (/^(lin|col)[+-]$/.test(c)) tabelaOp(ativo, c);
    else document.execCommand(c);
    atualizaBarra();
  });

  // célula onde está o cursor
  const celulaAtual = () => { const n = getSelection().anchorNode; const el = n && (n.nodeType === 1 ? n : n.parentElement); return el && el.closest('td,th'); };
  function tabelaOp(rt, op) {
    const cel = celulaAtual(); if (!cel || !rt.contains(cel)) return;
    const tr = cel.parentElement, table = cel.closest('table');
    const idx = [...tr.children].indexOf(cel);
    const vazia = (tag) => { const x = document.createElement(tag); x.innerHTML = '<br>'; return x; };
    let destino = cel;
    if (op === 'lin+') {
      const novo = document.createElement('tr');
      [...tr.children].forEach(() => novo.appendChild(vazia('td')));
      if (tr.parentElement.tagName === 'THEAD') { let tb = table.tBodies[0]; if (!tb) tb = table.appendChild(document.createElement('tbody')); tb.prepend(novo); } else tr.after(novo);
      destino = novo.children[idx];
    } else if (op === 'lin-') {
      if (tr.parentElement.tagName === 'THEAD') return;
      if (table.tBodies[0].rows.length <= 1) return;
      const vizinha = tr.previousElementSibling || tr.nextElementSibling;
      tr.remove();
      destino = vizinha && vizinha.children[idx];
    } else if (op === 'col+') {
      [...table.rows].forEach((r) => { const ref = r.children[idx]; const x = vazia(r.parentElement.tagName === 'THEAD' ? 'th' : 'td'); ref ? ref.after(x) : r.appendChild(x); });
      destino = tr.children[idx + 1];
    } else if (op === 'col-') {
      if (tr.children.length <= 1) return;
      [...table.rows].forEach((r) => r.children[idx]?.remove());
      destino = tr.children[Math.max(idx - 1, 0)];
    }
    // o cursor fica numa célula que continua a existir
    if (destino) { const r = document.createRange(); r.selectNodeContents(destino); r.collapse(true); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); }
    setAt(rt.dataset.rt, rt.innerHTML); saveSoft();
  }
  // os botões de linhas/colunas só aparecem com o cursor numa tabela
  function atualizaBarra() {
    const cel = celulaAtual();
    const on = !!(cel && cel.closest('[data-rt]'));
    document.querySelectorAll('.fmt--tab').forEach((b) => { b.hidden = !on; });
  }
  document.addEventListener('selectionchange', atualizaBarra);
  try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch { /* sem suporte */ }

  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-act]');
    if (a && a.tagName !== 'SELECT') { e.preventDefault(); acts[a.dataset.act]?.(a.dataset); return; }
    const g = e.target.closest('[data-go]');
    if (g && !e.target.closest('input,select,button,a')) location.hash = g.dataset.go;
  });

  document.addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset.set) {
      const t = el.dataset.type; let v;
      if (t === 'bool') v = el.checked;
      else if (t === 'num') v = parseFloat(el.value) || 0;
      else if (t === 'numnull') v = el.value === '' ? null : parseFloat(el.value) || 0;
      else if (t === 'pct') v = (parseFloat(el.value) || 0) / 100;
      else if (t === 'pctnull') v = el.value === '' ? null : (parseFloat(el.value) || 0) / 100;
      else if (t === 'dataEnvio') { if (!el.value) { rerender(); return; } v = new Date(`${el.value}T12:00`).getTime(); } // guarda como as outras datas de envio
      else v = el.value;
      const m = el.dataset.set.match(/^projetos\.(\d+)\.(estado|pagamentos\.(adjudicacao|final)|proximo\.(texto|data))$/);
      if (m) {
        const p = S.projetos[+m[1]];
        if (m[2] === 'estado') { setEstado(p, v); save(); rerender(); return; }
        if (m[3]) p.pagamentos[`${m[3]}Data`] = v ? iso(Date.now()) : null; // data do pagamento: hoje, editável
        if (m[4]) p.proximo ||= { texto: '', data: '' };
      }
      setAt(el.dataset.set, v); save(); rerender(); return;
    }
    if (el.dataset.timer) { S.timerSel[el.dataset.timer] = el.value; if (el.dataset.timer === 'projetoId') S.timerSel.etapa = ''; save(); renderTimer(); return; }
    if (el.dataset.ui) { ui[el.dataset.ui] = el.value; render(); return; }
    if (el.dataset.pacote) {
      const k = S.pacotes[+el.dataset.pacote];
      k.modulos = el.checked ? S.modulos.map((m) => m.id).filter((id) => id === el.dataset.mod || k.modulos.includes(id)) : k.modulos.filter((x) => x !== el.dataset.mod);
      save(); render(); return;
    }
    if (el.dataset.reg) {
      const r = S.registos.find((x) => x.id === el.dataset.reg); if (!r) return;
      if (el.dataset.field === 'duracao') { const ms = parseDur(el.value); if (ms == null) { el.value = fdur(r.fim - r.inicio); return; } r.fim = r.inicio + ms; }
      else r[el.dataset.field] = el.value;
      save(); rerender(); return;
    }
    if (el.dataset.actChange === 'add-opcao' && el.value) {
      const p = projeto(el.dataset.p);
      const k = S.pacotes.find((x) => x.id === el.value);
      const o = k ? opcaoDePacote(k) : { id: uid(), nome: 'Nova opção', prazo: '', numero: '', data: '', etapas: [], linhas: [] };
      p.opcoes.push(o); vista[p.id] = o.id; save(); location.hash = `#orcamento/${p.id}/${o.id}`; return;
    }
    if (el.dataset.actChange === 'manual-proj') { ui.tempoManual = el.value; render(); }
  });

  document.addEventListener('submit', (e) => {
    const f = e.target.closest('[data-form="registo"]'); if (!f) return;
    e.preventDefault();
    const d = Object.fromEntries(new FormData(f));
    const ms = parseDur(d.duracao);
    if (!ms) { alert('Escreve a duração como 1:30 ou 1,5.'); return; }
    const inicio = new Date(`${d.dia}T${d.hora}`).getTime();
    S.registos.push({ id: uid(), projetoId: d.projetoId, etapa: d.etapa, inicio, fim: inicio + ms, nota: d.nota.trim() });
    ui.tempoManual = d.projetoId;
    save(); render(); toast(`Adicionado: ${fdur(ms)}`);
  });

  /* ---------- ecrãs de entrada ---------- */
  function gate(mode, erro = '') {
    document.body.classList.add('locked');
    const err = erro ? `<p class="gate__err">${esc(erro)}</p>` : '';
    view.innerHTML = mode === 'login' ? `
      <form class="card gate" data-form="login">
        <h1>Entrar</h1>
        ${field('Palavra-passe', '<input name="pw" type="password" required autofocus autocomplete="current-password">')}
        ${err}
        <button class="btn btn--gold">Entrar</button>
        <button type="button" class="link" data-act="esqueci">Esqueci-me da palavra-passe</button>
      </form>` : `
      <form class="card gate" data-form="setup">
        <h1>Configurar o acesso</h1>
        ${field('Token do GitHub', '<input name="token" type="password" required autocomplete="off" placeholder="github_pat_…">')}
        ${field('Palavra-passe (mín. 8 caracteres)', '<input name="pw" type="password" minlength="8" required autocomplete="new-password">')}
        ${field('Repete a palavra-passe', '<input name="pw2" type="password" minlength="8" required autocomplete="new-password">')}
        ${err}
        <button class="btn btn--gold">Entrar</button>
      </form>`;
    view.querySelector('input[autofocus], input')?.focus();
  }

  async function abrir(token) {
    gh = { repo: REPO, path: FICHEIRO, token };
    document.body.classList.remove('locked');
    const c = await lerCache();
    if (c?.data) { S = normalize(c.data); ghSha = c.sha || null; }
    render();
    if (c?.pendente) { setSync('saving'); dirty = true; ghPush(); } else await ghPull();
  }

  const ocupado = (f, on) => { const b = f.querySelector('.btn'); if (b) { b.disabled = on; b.textContent = on ? 'Aguarda…' : 'Entrar'; } };

  document.addEventListener('submit', async (e) => {
    const f = e.target.closest('form[data-form]'); if (!f) return;
    const tipo = f.dataset.form;
    if (!['setup', 'login', 'mudar-pw', 'mudar-token'].includes(tipo)) return;
    e.preventDefault();
    const d = Object.fromEntries(new FormData(f));
    if ((tipo === 'setup' || tipo === 'mudar-pw') && d.pw !== d.pw2) { tipo === 'setup' ? gate('setup', 'As palavras-passe não coincidem.') : alert('As palavras-passe não coincidem.'); return; }

    if (tipo === 'setup') {
      ocupado(f, true);
      const token = d.token.trim();
      gh = { repo: REPO, path: FICHEIRO, token };
      try {
        await ghGet(); // confirma repositório e token (404 = ficheiro ainda não existe, também serve)
        const salt = crypto.getRandomValues(new Uint8Array(16));
        K = await deriveKey(d.pw, salt);
        localStorage.removeItem(KEY);
        await guardarAuth(K, salt, REPO, FICHEIRO, token);
        await abrir(token);
      } catch (err) { gh = null; K = null; gate('setup', `Não foi possível ligar: ${err.message}. Confirma as permissões do token.`); }
      return;
    }
    if (tipo === 'login') {
      ocupado(f, true);
      const a = getAuth();
      try {
        K = await deriveKey(d.pw, b64bytes(a.salt));
        const { token } = JSON.parse(await decrypt(K, a));
        sessionStorage.setItem(SESSKEY, bytesB64(await crypto.subtle.exportKey('raw', K)));
        await abrir(token);
      } catch { K = null; gate('login', 'Palavra-passe errada.'); }
      return;
    }
    if (tipo === 'mudar-pw') {
      const salt = crypto.getRandomValues(new Uint8Array(16));
      K = await deriveKey(d.pw, salt);
      await guardarAuth(K, salt, gh.repo, gh.path, gh.token);
      persistLocal(); f.reset(); toast('Palavra-passe mudada neste computador');
      return;
    }
    if (tipo === 'mudar-token') {
      const antigo = gh.token; gh.token = d.token.trim();
      try {
        await ghGet();
        const a = getAuth();
        await guardarAuth(K, b64bytes(a.salt), gh.repo, gh.path, gh.token);
        f.reset(); toast('Token trocado'); if (ghStatus === 'erro') ghPush();
      } catch (err) { gh.token = antigo; alert(`O novo token não funcionou: ${err.message}`); }
    }
  });

  async function boot() {
    if (!window.crypto?.subtle) { view.innerHTML = '<p class="card">Abre a admin pelo endereço do site (https) para o login funcionar.</p>'; document.body.classList.add('locked'); return; }
    const a = getAuth();
    if (!a) { gate('setup'); return; }
    const sess = sessionStorage.getItem(SESSKEY);
    if (sess) {
      try {
        K = await crypto.subtle.importKey('raw', b64bytes(sess), { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
        const { token } = JSON.parse(await decrypt(K, a));
        await abrir(token); return;
      } catch { K = null; sessionStorage.removeItem(SESSKEY); }
    }
    gate('login');
  }

  // outro separador alterou os dados (ex.: contador)
  window.addEventListener('storage', async (e) => {
    if (e.key !== KEY || !K) return;
    const c = await lerCache(); if (c?.data) { S = normalize(c.data); ghSha = c.sha || ghSha; render(); }
  });
  // ao voltar à página, vai buscar alterações feitas noutro computador
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && ghStatus === 'ok' && !dirty && !inFlight) ghPull({ quiet: true });
    if (document.visibilityState === 'hidden' && pushT) { clearTimeout(pushT); ghPush(); }
  });
  window.addEventListener('beforeunload', (e) => {
    if (pushT) { clearTimeout(pushT); ghPush(); }
    if (ghStatus === 'saving' || ghStatus === 'erro') { e.preventDefault(); e.returnValue = ''; }
  });
  window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });

  boot();
})();
