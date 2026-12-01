(function () {
  'use strict';

  const root = document.documentElement;
  const body = document.body;
  const sections = Array.from(document.querySelectorAll('.section'));
  const dots = Array.from(document.querySelectorAll('.dots__item'));
  const navLinks = Array.from(document.querySelectorAll('.nav__links a'));
  const counterNum = document.querySelector('.counter__num');
  const progressBar = document.querySelector('.progress__bar');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  root.classList.add('js');

  sections.forEach((section) => {
    section.querySelectorAll('[data-reveal]').forEach((el, i) => {
      el.style.setProperty('--i', i);
    });
  });

  let activeIndex = -1;

  function setActive(index) {
    if (index === activeIndex || index < 0) return;
    const prev = activeIndex;
    activeIndex = index;
    const section = sections[index];
    const id = section.id;

    sections.forEach((s, i) => s.classList.toggle('is-active', i === index));

    dots.forEach((d) => d.classList.toggle('is-active', d.getAttribute('href') === '#' + id));
    navLinks.forEach((a) => a.classList.toggle('is-active', a.getAttribute('href') === '#' + id));

    body.classList.toggle('on-dark', section.dataset.theme === 'dark');
    if (typeof applyBrand === 'function') applyBrand();

    updateCounter(index, prev);

    if (prev !== -1 && history.replaceState) {
      history.replaceState(null, '', id === 'inicio' ? location.pathname : '#' + id);
    }
  }

  function updateCounter(index, prev) {
    if (!counterNum) return;
    const next = String(index + 1).padStart(2, '0');
    if (prev === -1 || reduceMotion) { counterNum.textContent = next; return; }
    counterNum.classList.remove('is-in');
    counterNum.classList.add('is-out');
    setTimeout(() => {
      counterNum.textContent = next;
      counterNum.classList.remove('is-out');
      void counterNum.offsetWidth;
      counterNum.classList.add('is-in');
    }, 300);
  }

  const io = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) setActive(sections.indexOf(entry.target));
    });
  }, { rootMargin: '-50% 0px -50% 0px', threshold: 0 });
  sections.forEach((s) => io.observe(s));

  const revealIO = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.intersectionRatio >= 0.2 || (entry.isIntersecting && entry.intersectionRect.height > window.innerHeight * 0.2)) {
        entry.target.classList.add('is-revealed');
      } else if (!entry.isIntersecting) {
        entry.target.classList.remove('is-revealed');
      }
    });
  }, { threshold: [0, 0.05, 0.2, 0.4] });
  sections.forEach((s) => revealIO.observe(s));

  let ticking = false;

  function clamp(v, min, max) { return Math.min(max, Math.max(min, v)); }

  function onScroll() {
    const vh = window.innerHeight;
    const max = root.scrollHeight - vh;
    const y = window.scrollY;

    if (progressBar) progressBar.style.setProperty('--progress', max > 0 ? (y / max).toFixed(4) : 0);

    if (!reduceMotion) {
      sections.forEach((section, i) => {
        const rect = section.getBoundingClientRect();
        const enter = clamp(1 - rect.top / vh, 0, 1);
        const leave = i === sections.length - 1 ? 0 : clamp((vh - rect.bottom) / vh, 0, 1);
        section.style.setProperty('--enter', enter.toFixed(3));
        section.style.setProperty('--leave', leave.toFixed(3));
      });
    }
    ticking = false;
  }

  window.addEventListener('scroll', () => {
    if (!ticking) { ticking = true; requestAnimationFrame(onScroll); }
  }, { passive: true });
  window.addEventListener('resize', onScroll);
  onScroll();

  const slider = document.querySelector('.slider');
  const track = document.querySelector('.slider__track');
  const slides = Array.from(document.querySelectorAll('.slide'));
  const tabs = Array.from(document.querySelectorAll('.slider__tab'));
  const projectsSection = document.getElementById('projetos');
  let current = 0;

  function applyBrand() {
    const onProjects = projectsSection && projectsSection.classList.contains('is-active');
    if (onProjects && slides[current]) root.dataset.brand = slides[current].dataset.brand;
    else delete root.dataset.brand;
  }

  function goTo(i) {
    if (!slides.length) return;
    current = (i + slides.length) % slides.length;
    track.style.transform = 'translate3d(' + (-current * 100) + '%, 0, 0)';
    slides.forEach((s, n) => {
      const on = n === current;
      s.classList.toggle('is-current', on);
      s.inert = !on;
      s.setAttribute('aria-hidden', on ? 'false' : 'true');
    });
    tabs.forEach((t, n) => {
      const on = n === current;
      t.classList.toggle('is-active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
    });
    applyBrand();
  }

  if (slider) {
    tabs.forEach((t) => t.addEventListener('click', () => goTo(Number(t.dataset.slide))));
    document.querySelectorAll('.slider__arrow').forEach((b) => {
      b.addEventListener('click', () => goTo(current + Number(b.dataset.dir)));
    });

    document.addEventListener('keydown', (e) => {
      if (!projectsSection.classList.contains('is-active')) return;
      if (document.documentElement.classList.contains('demo-open')) return;
      if (e.target.closest && e.target.closest('input, textarea')) return;
      if (e.key === 'ArrowRight') { goTo(current + 1); if (tabs.includes(document.activeElement)) tabs[current].focus(); }
      if (e.key === 'ArrowLeft') { goTo(current - 1); if (tabs.includes(document.activeElement)) tabs[current].focus(); }
    });

    const viewport = slider.querySelector('.slider__viewport');
    let startX = 0, startY = 0, dx = 0, dragging = false, moved = false;
    viewport.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return;
      startX = e.clientX; startY = e.clientY; dx = 0; dragging = true; moved = false;
    });
    viewport.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      dx = e.clientX - startX;
      if (!moved && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(e.clientY - startY)) {
        moved = true; slider.classList.add('is-dragging');
      }
      if (moved) track.style.transform = 'translate3d(calc(' + (-current * 100) + '% + ' + dx + 'px), 0, 0)';
    });
    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      slider.classList.remove('is-dragging');
      if (moved && Math.abs(dx) > 50) goTo(current + (dx < 0 ? 1 : -1));
      else goTo(current);
    };
    viewport.addEventListener('pointerup', endDrag);
    viewport.addEventListener('pointercancel', endDrag);
    viewport.addEventListener('click', (e) => { if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; } }, true);

    goTo(0);

    // Ajusta a largura dos cartões para a secção caber no ecrã sem mudar a proporção das imagens
    const block = projectsSection.querySelector('.block');
    const head = projectsSection.querySelector('.head');
    const mobile = window.matchMedia('(max-width: 760px)');
    const px = (el, prop) => parseFloat(getComputedStyle(el)[prop]) || 0;

    function fitProjects() {
      const avail = projectsSection.clientHeight
        - px(projectsSection, 'paddingTop') - px(projectsSection, 'paddingBottom')
        - px(block, 'paddingTop') - px(block, 'paddingBottom')
        - head.offsetHeight - px(head, 'marginBottom')
        - px(viewport, 'paddingTop') - 4;
      const rows = mobile.matches ? 2 : 1;
      const grid = slides[current].querySelector('.projects');
      const rowGap = px(grid, 'rowGap');
      const colGap = px(grid, 'columnGap');
      slider.style.removeProperty('--projects-w');
      for (let pass = 0; pass < 3; pass++) {
        let extra = 0, padX = 0;
        slides.forEach((s) => s.querySelectorAll('.project').forEach((card) => {
          const img = card.querySelector('.project__img');
          extra = Math.max(extra, card.offsetHeight - img.offsetHeight);
          padX = card.offsetWidth - img.offsetWidth;
        }));
        const perRow = (avail - rowGap * (rows - 1)) / rows;
        const imgW = Math.max(160, (perRow - extra) * 1.6);
        const width = rows === 2 ? imgW + padX : (imgW + padX) * 2 + colGap;
        slider.style.setProperty('--projects-w', Math.floor(width) + 'px');
      }
    }

    let fitTimer;
    const scheduleFit = () => { cancelAnimationFrame(fitTimer); fitTimer = requestAnimationFrame(fitProjects); };
    window.addEventListener('resize', scheduleFit);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(scheduleFit);
    fitProjects();
  }

  const qas = Array.from(document.querySelectorAll('.qa'));
  qas.forEach((qa) => {
    qa.addEventListener('toggle', () => {
      if (qa.open) qas.forEach((o) => { if (o !== qa) o.open = false; });
    });
  });

  const form = document.querySelector('.form');
  if (form) {
    const status = form.querySelector('.form__status');
    const label = form.querySelector('.btn__label');

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      status.className = 'form__status';

      if (form.action.includes('SEU_ID_FORMSPREE')) {
        status.textContent = 'Formulário ainda não configurado — vê o README.md (passo do Formspree).';
        status.classList.add('is-err');
        return;
      }

      label.textContent = 'A enviar…';
      try {
        const res = await fetch(form.action, {
          method: 'POST',
          body: new FormData(form),
          headers: { Accept: 'application/json' }
        });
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

  const year = document.getElementById('year');
  if (year) year.textContent = new Date().getFullYear();
})();
