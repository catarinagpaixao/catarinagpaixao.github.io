/* =========================================================
   Catarina Paixão — portfolio (versão painel)
   Projetos em rotação no índice, painéis que abrem,
   FAQ, formulário. As demos continuam em demos.js.
   ========================================================= */
(function () {
  'use strict';

  const root = document.documentElement;
  const body = document.body;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- Projetos ---------- */
  // tap: posição do toque (em % da captura) para abrir e para fechar o menu
  const projects = [
    { id: 'terracota', name: 'Terracota House', url: 'https://terracotahouse.pt/', theme: '#2A130E',
      line: 'Alojamento local no Algarve. Reservas diretas, pagamentos e tarefas da equipa.',
      tapOpen: ['89.7%', '96.2%'], tapClose: ['90.3%', '17.4%'] },
    { id: 'vicentina', name: 'Vicentina Tours', url: 'https://vicentinaquadtours.pt/', theme: '#1F1810',
      line: 'Passeios de moto 4 na Costa Vicentina. Reservas online, horários e lugares.',
      tapOpen: ['89.7%', '96.2%'], tapClose: ['89.7%', '96.2%'] },
    { id: 'drogaria', name: 'Drogaria Paixão', url: 'https://drogariapaixao.pt/', theme: '#14212B',
      line: 'Comércio local. Catálogo, promoções e horário, geridos pela loja.',
      tapOpen: ['89.7%', '96.2%'], tapClose: ['89.7%', '96.2%'] }
  ];
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  let current = 0;
  let autoOn = !reduceMotion;
  let timer = null;

  // Pré-carrega as imagens para a troca ser imediata
  projects.forEach((p) => ['-site.jpg', '-app.jpg', '-app-menu.jpg'].forEach((suf) => { const i = new Image(); i.src = 'assets/projetos/' + p.id + suf; }));

  function swapImg(img, src, alt) {
    if (img.getAttribute('src') === src) return;
    if (reduceMotion) { img.src = src; if (alt !== undefined) img.alt = alt; return; }
    img.classList.add('is-swapping');
    setTimeout(() => {
      img.src = src;
      if (alt !== undefined) img.alt = alt;
      const done = () => img.classList.remove('is-swapping');
      if (img.complete) done(); else img.addEventListener('load', done, { once: true });
    }, 300);
  }

  function setProject(i) {
    current = (i + projects.length) % projects.length;
    const p = projects[current];
    root.dataset.brand = p.id;
    if (themeMeta) themeMeta.setAttribute('content', p.theme);
    const site = 'assets/projetos/' + p.id + '-site.jpg';

    document.querySelectorAll('.js-site').forEach((img) => swapImg(img, site, 'Website da ' + p.name));
    document.querySelectorAll('.js-app').forEach((img) => swapImg(img, 'assets/projetos/' + p.id + '-app.jpg', 'Plataforma de gestão da ' + p.name + ' no telemóvel'));
    document.querySelectorAll('.js-app-menu').forEach((img) => { img.src = 'assets/projetos/' + p.id + '-app-menu.jpg'; });
    playMenu(p);
    document.querySelectorAll('.js-name').forEach((el) => { el.textContent = p.name; });
    document.querySelectorAll('.js-line').forEach((el) => { el.textContent = p.line; });
    document.querySelectorAll('.js-num').forEach((el) => { el.textContent = String(current + 1).padStart(2, '0'); });
    document.querySelectorAll('.js-site-link').forEach((a) => { a.href = p.url; });
    document.querySelectorAll('.js-demo').forEach((a) => { a.dataset.demo = p.id; a.href = '#demo-' + p.id; });
    document.querySelectorAll('[data-project]').forEach((b) => {
      b.setAttribute('aria-pressed', Number(b.dataset.project) === current ? 'true' : 'false');
    });
  }

  /* "Vídeo" no telemóvel: toca no menu, abre, espera, fecha */
  let menuTimers = [];
  function playMenu(p) {
    menuTimers.forEach(clearTimeout); menuTimers = [];
    const screens = document.querySelectorAll('.pscr');
    screens.forEach((sc) => sc.classList.remove('is-menu'));
    if (reduceMotion) return;
    const tapAt = (pos) => screens.forEach((sc) => {
      const dot = sc.querySelector('.tap');
      dot.style.setProperty('--tx', pos[0]); dot.style.setProperty('--ty', pos[1]);
      dot.classList.remove('is-on'); void dot.offsetWidth; dot.classList.add('is-on');
    });
    const at = (ms, fn) => menuTimers.push(setTimeout(fn, ms));
    at(1100, () => tapAt(p.tapOpen));
    at(1350, () => screens.forEach((sc) => sc.classList.add('is-menu')));
    at(5200, () => tapAt(p.tapClose));
    at(5450, () => screens.forEach((sc) => sc.classList.remove('is-menu')));
  }

  function startAuto() {
    stopAuto();
    if (!autoOn) return;
    timer = setInterval(() => {
      if (!body.classList.contains('is-open') && !document.hidden) setProject(current + 1);
    }, 10000);
  }
  function stopAuto() { if (timer) clearInterval(timer); timer = null; }

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-project]');
    if (!b) return;
    autoOn = false; // a escolha da pessoa pára a rotação
    stopAuto();
    setProject(Number(b.dataset.project));
  });

  /* ---------- Painel que abre ---------- */
  const sheet = document.querySelector('.sheet');
  const panels = Array.from(document.querySelectorAll('.panel'));
  const links = Array.from(document.querySelectorAll('[data-open]'));
  const closeBtn = document.querySelector('.sheet__close');
  const alias = { servicos: 'oferta', processo: 'oferta' };
  const tones = { contacto: 'dark', sobre: 'soft' };
  let openId = null;
  let lastFocus = null;

  function setInert(el, on) { if ('inert' in el) el.inert = on; else el.setAttribute('aria-hidden', on ? 'true' : 'false'); }
  setInert(sheet, true);

  function openPanel(id) {
    id = alias[id] || id;
    const panel = panels.find((p) => p.dataset.panel === id);
    if (!panel) return;
    if (!openId) lastFocus = document.activeElement;
    openId = id;
    panels.forEach((p) => p.classList.toggle('is-active', p === panel));
    sheet.dataset.tone = tones[id] || 'light';
    sheet.setAttribute('aria-label', panel.querySelector('h2') ? panel.querySelector('h2').textContent : id);
    links.forEach((a) => a.setAttribute('aria-current', a.dataset.open === id ? 'true' : 'false'));
    body.classList.add('is-open');
    setInert(sheet, false);
    sheet.scrollTop = 0;
    if (id === 'oferta' || id === 'sobre') restartAnimations(panel); // o Gantt cresce sempre que se abre
    if (id === 'projetos') playMenu(projects[current]); // o "vídeo" do menu volta a passar
    setTimeout(() => closeBtn.focus({ preventScroll: true }), 350);
  }

  function closePanel(push) {
    if (!openId) return;
    openId = null;
    body.classList.remove('is-open');
    links.forEach((a) => a.setAttribute('aria-current', 'false'));
    setInert(sheet, true);
    if (push !== false && history.pushState) history.pushState(null, '', location.pathname + location.search);
    if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
  }

  function restartAnimations(panel) {
    panel.querySelectorAll('.gantt__bar, .po__stats li, .po__checks li, .po__for li, .ps__lines path').forEach((el) => {
      el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
    });
  }

  // Botões da Oferta: guardam o plano escolhido no formulário (campo escondido)
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-tipo]');
    if (!t) return;
    const plano = document.querySelector('input[name="plano"]');
    if (plano) plano.value = t.dataset.tipo;
  });

  function fromHash() {
    const id = decodeURIComponent(location.hash.slice(1));
    if (!id || id === 'inicio' || id === 'painel') { closePanel(false); return; }
    if (id.startsWith('demo-')) return; // tratado por demos.js
    openPanel(id);
  }
  window.addEventListener('hashchange', fromHash);
  fromHash();

  closeBtn.addEventListener('click', () => closePanel());
  document.querySelector('.logo').addEventListener('click', (e) => { if (openId) { e.preventDefault(); closePanel(); } });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && openId && !document.querySelector('dialog[open]')) closePanel();
  });
  // Clicar outra vez no mesmo link do índice volta a abrir o painel (o hash não muda)
  links.forEach((a) => a.addEventListener('click', () => { if (location.hash === '#' + a.dataset.open) openPanel(a.dataset.open); }));

  /* ---------- FAQ ---------- */
  const tabs = Array.from(document.querySelectorAll('.pf__qs [role="tab"]'));
  const answer = document.getElementById('faq-answer');
  function selectTab(tab, focus) {
    tabs.forEach((t) => { const on = t === tab; t.setAttribute('aria-selected', on ? 'true' : 'false'); t.tabIndex = on ? 0 : -1; });
    answer.textContent = tab.dataset.a;
    answer.setAttribute('aria-labelledby', tab.id);
    answer.classList.remove('is-in'); void answer.offsetWidth; answer.classList.add('is-in');
    if (focus) tab.focus();
  }
  tabs.forEach((t, k) => {
    t.addEventListener('click', () => selectTab(t));
    t.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); selectTab(tabs[(k + 1) % tabs.length], true); }
      if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); selectTab(tabs[(k - 1 + tabs.length) % tabs.length], true); }
    });
  });

  /* ---------- Formulário (Formspree) ---------- */
  const form = document.querySelector('.form');
  if (form) {
    const status = form.querySelector('.form__status');
    const label = form.querySelector('.btn__label');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      status.className = 'form__status';
      label.textContent = 'A enviar…';
      try {
        const res = await fetch(form.action, { method: 'POST', body: new FormData(form), headers: { Accept: 'application/json' } });
        if (!res.ok) throw new Error('Erro no envio');
        form.reset();
        status.textContent = 'Obrigada! Recebi a tua mensagem e respondo em breve.';
        status.classList.add('is-ok');
      } catch (err) {
        status.textContent = 'Não foi possível enviar. Tenta de novo ou escreve-me por email.';
        status.classList.add('is-err');
      } finally {
        label.textContent = 'Enviar mensagem';
      }
    });
  }

  /* ---------- Arranque ---------- */
  setProject(0);
  startAuto();
  const year = document.getElementById('year');
  if (year) year.textContent = new Date().getFullYear();
})();
