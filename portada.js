// Portada: pestañas de instalación, botón principal según el navegador, códigos QR para abrir la guía
// en el móvil desde el ordenador y el botón de favoritos (marcador) para el ordenador.
(() => {
  // Enlaces de las tiendas: se rellenan cuando cada una publica la extensión. Edge instala desde la de Chrome.
  const TIENDAS = {
    chrome: 'https://chromewebstore.google.com/detail/squadmeet-ometv-with-frie/hnmjiheaaadglbiocheafgeiecooibji',
    edge: '',
    firefox: '',
  };

  const ingles = document.documentElement.lang === 'en';
  const T = ingles
    ? { anadir: (n) => `Add to ${n}, it’s free`, movil: 'Set it up on your phone' }
    : { anadir: (n) => `Añadir a ${n}, es gratis`, movil: 'Prepararlo en el móvil' };
  const NOMBRES = { chrome: 'Chrome', edge: 'Edge', firefox: 'Firefox' };

  const ua = navigator.userAgent;
  const navegador = /Edg\//.test(ua) ? 'edge' : /Firefox\//.test(ua) ? 'firefox' : /Chrome\//.test(ua) ? 'chrome' : 'otro';
  // Safari y Firefox en el ordenador (sin su tienda) van a la sección de instalar, donde está el favorito.
  const suTienda = TIENDAS[navegador] || (navegador === 'edge' ? TIENDAS.chrome : '');
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(ua);
  const movil = ios || android || (navigator.maxTouchPoints > 0 && Math.min(screen.width, screen.height) < 700);

  // Tiendas: botones para las que ya tienen la extensión, el de tu navegador primero. (El de Chrome ya va en
  // la página, por si no carga este script.)
  const disponibles = Object.keys(TIENDAS).filter((t) => TIENDAS[t]).sort((a, b) => (b === navegador) - (a === navegador));
  if (disponibles.length > 1) {
    const caja = document.getElementById('tiendas');
    caja.textContent = '';
    disponibles.forEach((t, i) => {
      const a = document.createElement('a');
      a.className = `boton ${i ? '' : 'primario'}`;
      a.href = TIENDAS[t];
      a.rel = 'noopener';
      a.textContent = T.anadir(NOMBRES[t]);
      caja.appendChild(a);
    });
  }
  if (TIENDAS.firefox) {
    document.getElementById('android-firefox').hidden = false;
    document.getElementById('firefox-android').href = TIENDAS.firefox;
  }

  // Botones principales: en el móvil llevan a su pestaña; en el ordenador, a la tienda si ya está.
  for (const cta of document.querySelectorAll('[data-cta]')) {
    if (movil) {
      if (!cta.closest('.cabecera')) cta.textContent = T.movil;
    } else if (suTienda) {
      cta.href = suTienda;
      cta.rel = 'noopener';
      if (!cta.closest('.cabecera')) cta.textContent = T.anadir(NOMBRES[navegador]);
    }
  }

  // En el ordenador, el QR para abrir la guía del móvil.
  if (!movil) for (const qr of document.querySelectorAll('[data-solo-pc]')) qr.hidden = false;

  // Pestañas (con flechas del teclado, como manda el patrón de ARIA).
  const pestanas = [...document.querySelectorAll('[role="tab"]')];
  function elegir(boton, foco) {
    for (const p of pestanas) {
      const activa = p === boton;
      p.setAttribute('aria-selected', String(activa));
      p.tabIndex = activa ? 0 : -1;
      document.getElementById(p.getAttribute('aria-controls')).hidden = !activa;
    }
    if (foco) boton.focus();
  }
  for (const p of pestanas) {
    p.addEventListener('click', () => elegir(p));
    p.addEventListener('keydown', (e) => {
      const i = pestanas.indexOf(p);
      if (e.key === 'ArrowRight') elegir(pestanas[(i + 1) % pestanas.length], true);
      else if (e.key === 'ArrowLeft') elegir(pestanas[(i + pestanas.length - 1) % pestanas.length], true);
    });
  }
  if (movil) elegir(document.getElementById(ios ? 't-iphone' : 't-android'));

  // Desde «Ya eres Pro» se llega a la versión con Pro abierta (en el móvil el favorito ya trae Pro).
  const verPro = () => {
    const d = document.getElementById(ingles ? 'install-pro' : 'instalar-pro');
    if (location.hash !== `#${d.id}`) return;
    if (!movil) { elegir(document.getElementById('t-pc')); d.open = true; }
    (movil ? d.closest('section') : d).scrollIntoView();
  };
  window.addEventListener('hashchange', verPro);
  verPro();

  // Favorito (marcador) para el ordenador: carga squad.js en la página en la que estés.
  const script = new URL('/squad.js', location.href).href;
  const marcador = `javascript:(function(){if(window.__squadmeet){window.__squadmeet.mostrar();return}var s=document.createElement('script');s.src='${script}?v='+Date.now();document.documentElement.appendChild(s)})();`;
  const enlacePc = document.getElementById('marcador-pc');
  enlacePc.href = marcador;
  enlacePc.addEventListener('click', (e) => e.preventDefault());

  // Precio de Navidad: tacha los días que ya han pasado (hora de España) y, al acabar el 31, quita la oferta.
  const navidad = document.querySelectorAll('[data-navidad]');
  if (navidad.length) {
    const acaba = (dia) => Date.parse(`2026-12-${dia}T23:59:59+01:00`);
    for (const li of document.querySelectorAll('[data-dia]')) li.classList.toggle('pasado', Date.now() > acaba(li.dataset.dia));
    if (Date.now() > acaba(31)) {
      navidad.forEach((e) => e.remove());
      document.querySelectorAll('.con-luces').forEach((e) => e.classList.remove('con-luces'));
    }
  }
})();
