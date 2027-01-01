// Portada: pestañas de instalación, botón principal según el navegador, códigos QR para abrir la guía
// en el móvil desde el ordenador y el botón de favoritos (marcador) para el ordenador.
(() => {
  // Enlaces de las tiendas: se rellenan cuando cada una publica la extensión. Edge instala desde la de Chrome.
  const TIENDAS = {
    chrome: 'https://chromewebstore.google.com/detail/squadmeet-ometv-with-frie/hnmjiheaaadglbiocheafgeiecooibji',
    edge: '',
    firefox: '',
  };

  // Los textos de cada idioma vienen en la página (scripts/web.mjs).
  const T = JSON.parse(document.getElementById('contenido').dataset.textos);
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
      a.textContent = T.anadir.replace('{n}', NOMBRES[t]);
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
      if (!cta.closest('.cabecera')) cta.textContent = T.anadir.replace('{n}', NOMBRES[navegador]);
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

  // Enlaces antiguos a la versión con Pro (ahora es la misma de la tienda): a la sección de instalar.
  const verPro = () => { if (/^#(instalar|install)-pro$/.test(location.hash)) document.querySelector('#instalar, #install').scrollIntoView(); };
  window.addEventListener('hashchange', verPro);
  verPro();

  // Favorito (marcador) para el ordenador: carga squad.js en la página en la que estés.
  const script = new URL('/squad.js', location.href).href;
  const marcador = `javascript:(function(){if(window.__squadmeet){window.__squadmeet.mostrar();return}var s=document.createElement('script');s.src='${script}?v='+Date.now();document.documentElement.appendChild(s)})();`;
  const enlacePc = document.getElementById('marcador-pc');
  enlacePc.href = marcador;
  enlacePc.addEventListener('click', (e) => e.preventDefault());

  // Vídeo de la portada: YouTube solo se carga al pulsarlo. Sin JavaScript, el enlace abre YouTube. Lo que arranca así no
  // suma visitas en YouTube (lo dice su ayuda): cuántos lo ven se mide aquí, solo si aceptan las cookies.
  for (const a of document.querySelectorAll('[data-video]')) {
    a.addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      const v = document.createElement('iframe');
      v.src = `https://www.youtube-nocookie.com/embed/${a.dataset.video}?autoplay=1&rel=0&playsinline=1&enablejsapi=1`;
      v.title = a.dataset.titulo;
      v.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
      v.allowFullscreen = true;
      v.referrerPolicy = 'strict-origin-when-cross-origin';
      // El vídeo ya lleva subtítulos: se apagan los automáticos de YouTube, que salen encima.
      const YT = 'https://www.youtube-nocookie.com', decir = (o) => v.contentWindow.postMessage(JSON.stringify(o), YT);
      window.addEventListener('message', (m) => {
        if (m.origin !== YT || m.source !== v.contentWindow) return;
        let d; try { d = JSON.parse(m.data); } catch { return; }
        if (d.event === 'onReady' || d.info?.playerState === 1) decir({ event: 'command', func: 'unloadModule', args: ['captions'] });
      });
      v.onload = () => decir({ event: 'listening', id: 1, channel: 'widget' });
      a.replaceWith(v);
      v.focus();
      if (window.gtag) window.gtag('event', 'ver_video');
    });
  }

  // Precio de Navidad: cuenta atrás hasta el 31 a las 23:59:59 (hora de España); al acabar, quita la oferta.
  const relojes = [...document.querySelectorAll('.navi-reloj')];
  if (relojes.length) {
    const FIN = Date.parse('2026-12-31T23:59:59+01:00');
    const U = T.unidades;
    const queda = document.querySelector('.navi-barra .queda');
    let cada;
    const pintar = () => {
      const min = Math.floor((FIN - Date.now()) / 60000);
      if (min < 0) {
        clearInterval(cada);
        document.querySelectorAll('[data-navidad]').forEach((e) => e.remove());
        document.querySelectorAll('.con-luces').forEach((e) => e.classList.remove('con-luces'));
        return;
      }
      const v = [Math.floor(min / 1440), Math.floor(min / 60) % 24, min % 60];
      for (const r of relojes) [...r.children].forEach((c, i) => { c.firstElementChild.textContent = v[i]; c.lastElementChild.textContent = U[i][v[i] === 1 ? 0 : 1]; });
      for (const r of relojes) r.hidden = false;
      queda.textContent = T.acaba;
      v.forEach((n, i) => { const b = document.createElement('b'); b.textContent = n; queda.append(b, ` ${i ? ['', 'h', 'min'][i] : U[0][n === 1 ? 0 : 1]} `); });
    };
    cada = setInterval(pintar, 5000);
    pintar();
  }

  // Última hora de la oferta (los cinco idiomas): barra fija con el reloj y luces que se apagan (ultima-hora.js). Solo se
  // descarga entonces; si la página ya estaba abierta, al llegar la hora.
  const FIN_OFERTA = Date.parse('2026-12-31T23:59:59+01:00'), falta = FIN_OFERTA - Date.now();
  if (falta > 0 && falta < 864e5) {
    setTimeout(() => {
      const s = document.createElement('script');
      s.src = '/ultima-hora.js?v=7486695d65';
      s.dataset.fin = FIN_OFERTA;
      if (falta > 3600e3) s.dataset.vivo = '1';
      document.body.append(s);
    }, Math.max(0, falta - 3600e3));
  }
})();
