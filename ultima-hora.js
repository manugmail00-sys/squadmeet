// SquadMeet — última hora de una oferta. La carga oferta.js solo cuando queda menos de una hora y se quita sola al acabar.
//   Barra fija con el reloj y el botón de comprar; pop-up (una vez por navegador) y tarjeta con las nueve luces, que se
//   apagan una a una según pasa la hora (cada luz son 6 min 40 s). Al verlas, el reloj baja de 60:00 a lo que queda y las
//   luces gastadas se apagan a la vez. La fecha y los precios (A y B) son los de la oferta (squadmeetOferta). El plazo y el
//   precio que dice son los de verdad. Con «reducir movimiento», todo quieto. No sale a quien es Pro. Prueba: test/ultima-hora.mjs.
(() => {
  const yo = document.currentScript, O = window.squadmeetOferta, VIVO = !!(yo && yo.dataset.vivo);
  if (!O) return;
  const FIN = O.fin, A = O.precio, B = O.luego;
  const HORA = 3600, LUCES = 9, LUZ = HORA / LUCES;
  const lang = document.documentElement.lang.slice(0, 2);
  const T = {
    es: { etiqueta: 'Última hora', ahora: `Pro para siempre por ${A}`, sube: `y sube a ${B}`, dos: `${A}, luego ${B}`, cinta: `A las 00:00 sube a ${B}`, zona: 'hora de España', compra: 'Comprar', boton: `Comprar por ${A}`, que: 'Sin límite de tiempo, hasta 5 amigos, HD y chat.', calma: 'Un solo pago. Si no te convence, te devolvemos el dinero en los 14 días siguientes.', gratis: 'Probarlo gratis primero', cerrar: 'Cerrar', quedan: (m) => `La oferta acaba en ${m} min` },
    en: { etiqueta: 'Last hour', ahora: `Pro forever for ${A}`, sube: `then it’s ${B}`, dos: `${A}, then ${B}`, cinta: `Goes up to ${B} at midnight`, zona: 'Spain time', compra: 'Buy', boton: `Buy for ${A}`, que: 'No time limit, up to 5 friends, HD and chat.', calma: 'One payment. If you’re not happy, we refund you within 14 days.', gratis: 'Try it free first', cerrar: 'Close', quedan: (m) => `The offer ends in ${m} min` },
    fr: { etiqueta: 'Dernière heure', ahora: `Pro à vie pour ${A}`, sube: `puis ${B}`, dos: `${A}, puis ${B}`, cinta: `Passe à ${B} à minuit`, zona: 'heure d’Espagne', compra: 'Acheter', boton: `Acheter pour ${A}`, que: 'Sans limite de temps, jusqu’à 5 amis, HD et chat.', calma: 'Un seul paiement. Si tu n’es pas satisfait, nous te remboursons dans les 14 jours.', gratis: 'Essayer d’abord gratuitement', cerrar: 'Fermer', quedan: (m) => `L’offre se termine dans ${m} min` },
    pt: { etiqueta: 'Última hora', ahora: `Pro para sempre por ${A}`, sube: `e sobe para ${B}`, dos: `${A}, depois ${B}`, cinta: `Sobe para ${B} à meia-noite`, zona: 'hora de Espanha', compra: 'Comprar', boton: `Comprar por ${A}`, que: 'Sem limite de tempo, até 5 amigos, HD e chat.', calma: 'Um só pagamento. Se não gostares, devolvemos-te o dinheiro nos 14 dias seguintes.', gratis: 'Experimentar grátis primeiro', cerrar: 'Fechar', quedan: (m) => `A oferta acaba em ${m} min` },
    ro: { etiqueta: 'Ultima oră', ahora: `Pro pentru totdeauna la ${A}`, sube: `apoi ${B}`, dos: `${A}, apoi ${B}`, cinta: `Crește la ${B} la miezul nopții`, zona: 'ora Spaniei', compra: 'Cumpără', boton: `Cumpără cu ${A}`, que: 'Fără limită de timp, până la 5 prieteni, HD și chat.', calma: 'O singură plată. Dacă nu ești mulțumit, îți dăm banii înapoi în 14 zile.', gratis: 'Încearcă mai întâi gratis', cerrar: 'Închide', quedan: (m) => `Oferta se termină în ${m} min` },
  }[lang];

  const plan = document.querySelector('.plan.destacado'), cabecera = document.querySelector('.cabecera');
  const boton = plan && plan.querySelector('a[data-plan="siempre"]'), precio = plan && plan.querySelector('.precio'), pegatina = plan && plan.querySelector('.pegatina');
  const quedan = () => Math.round((FIN - Date.now()) / 1000);
  const guardado = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
  const esPro = () => { try { return !!JSON.parse(guardado('squadmeet:cuenta') || '{}').pro; } catch { return false; } };
  // Solo si la página sigue enseñando el precio de la oferta: nunca un reloj sobre un precio que ya no es.
  if (!T || !FIN || !boton || !pegatina || !cabecera || !precio.textContent.includes(A) || window.__ultimaHora) return;
  if (quedan() <= 0 || quedan() > HORA || esPro()) return;
  window.__ultimaHora = true;

  const quieto = matchMedia('(prefers-reduced-motion: reduce)');
  const SUAVE = 'cubic-bezier(.2, .8, .2, 1)', REBOTE = 'cubic-bezier(.34, 1.4, .64, 1)';
  const mover = (el, pasos, dura, curva = SUAVE) => (quieto.matches || !el.animate ? null : el.animate(pasos, { duration: dura, easing: curva }));
  const crear = (html) => { const d = document.createElement('div'); d.innerHTML = html; return d.firstElementChild; };
  const antes = plan.innerHTML, clase = plan.className;

  const estilo = document.createElement('style');
  estilo.textContent = `
.uh-barra { position: sticky; top: 0; z-index: 21; display: flex; justify-content: center; align-items: center; gap: 10px 24px; min-height: 58px; padding: 6px 16px; background: var(--tinta); color: var(--papel); font-size: 17px; font-weight: 600; white-space: nowrap; }
.uh-ir { display: flex; align-items: center; gap: 14px; min-height: 44px; color: inherit; text-decoration: none; }
.uh-ir:hover .uh-ahora { text-decoration: underline; text-underline-offset: 4px; }
.uh-etiqueta { font: 400 15px/1 var(--titulo); color: #fff; background: #dc0d2b; padding: 8px 10px 7px; border-radius: 7px; }
.uh-corto, .uh-dos { display: none; }
.uh-cifras { display: inline-flex; align-items: center; padding: 8px 8px 7px; border-radius: 9px; background: #332e28; color: var(--amarillo); font: 400 23px/1 var(--titulo); transition: background .3s, color .3s; }
.uh-cifras i, .uh-reloj i { display: inline-block; width: .74em; height: 1em; overflow: hidden; text-align: center; font-style: normal; }
.uh-cifras b, .uh-reloj b { display: block; font-weight: 400; }
.uh-cifras em { width: .34em; text-align: center; font-style: normal; }
.uh-comprar { display: inline-flex; align-items: center; justify-content: center; gap: .28em; min-height: 44px; padding: 0 18px; border-radius: 11px; background: var(--amarillo); color: var(--tinta); font-weight: 700; text-decoration: none; transition: background var(--rapido), transform var(--rapido); }
.uh-comprar:hover { background: #ffe27a; }
.uh-comprar:active { transform: scale(.97); }
.uh-barra :focus-visible { outline-color: var(--amarillo); }
.uh-final .uh-cifras { background: #dc0d2b; color: #fff; }
.cabecera { top: var(--uh-alto, 0px); }
html { scroll-padding-top: var(--uh-alto, 0px); }
@media (max-width: 900px), (max-height: 560px) { .cabecera { position: static; } }
@media (max-width: 760px) {
  .uh-barra { gap: 10px; padding: 6px 12px; justify-content: space-between; }
  .uh-ir { display: grid; grid-template-columns: auto auto; align-content: center; gap: 1px 10px; line-height: 1.25; }
  .uh-etiqueta, .uh-ahora, .uh-sube { display: none; }
  .uh-corto, .uh-dos { display: block; grid-column: 2; }
  .uh-corto { font-size: 15px; font-weight: 700; }
  .uh-dos { font-size: 13.5px; font-weight: 500; }
  .uh-cifras { grid-column: 1; grid-row: 1 / 3; }
  .uh-comprar { padding: 0 13px; font-size: 15px; }
}
@media (max-width: 389px) { .uh-pro { display: none; } }
@media (max-width: 350px) { .uh-barra { padding: 6px 8px; gap: 7px; } .uh-ir { column-gap: 7px; } .uh-cifras { font-size: 18px; padding: 7px 5px 6px; } .uh-corto { font-size: 14px; } .uh-dos { font-size: 12.5px; } .uh-comprar { padding: 0 10px; font-size: 14px; } }

.uh-tira { position: absolute; left: 0; top: -1px; width: 100%; height: auto; }
.plan.con-luces { --fuerte: #c8102e; --suave: var(--verde); padding-top: 52px; }
.uh-pop { --suave: var(--verde); }
.pegatina.uh-pegatina, .plan.con-luces .pegatina.uh-pegatina { background: #dc0d2b; color: #fff; }
.uh-luces { overflow: visible; }
.uh-luces ellipse { transform-box: fill-box; transform-origin: 50% 0; transition: fill .2s; }
.uh-luces .uh-halo { fill: #fffbe8; opacity: .85; transition: opacity .3s; }
.uh-luces .uh-halo.uh-apagada { opacity: 0; }
.uh-luces ellipse.uh-apagada { fill: #7d7357; }
@media (prefers-reduced-motion: no-preference) { .uh-luces ellipse.uh-gastando { animation: uh-parpadeo 2.6s linear infinite; } }
@keyframes uh-parpadeo { 0%, 82%, 90%, 100% { fill-opacity: 1; } 85%, 95% { fill-opacity: .15; } }
.uh-cinta { display: block; line-height: 1.25; font-weight: 700; }
.uh-cinta small { font-size: 14px; font-weight: 500; white-space: nowrap; }
.uh-reloj { margin: 16px 0 0; display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.uh-reloj > span { display: flex; justify-content: center; align-items: baseline; padding: 13px 4px 11px; border-radius: 10px; background: var(--tinta); color: var(--amarillo); font: 400 40px/1 var(--titulo); transition: background .3s, color .3s; }
.uh-reloj small { margin-left: 6px; color: var(--papel); font: 600 15px/1 var(--texto); }
.uh-final .uh-reloj > span { background: #dc0d2b; color: #fff; }
.uh-boton { position: relative; overflow: hidden; }
.uh-brillo { position: absolute; inset: 0 auto 0 0; width: 45%; background: linear-gradient(100deg, transparent, rgb(255 255 255 / .55), transparent); transform: translateX(-130%); pointer-events: none; }
.uh-lector { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }

.uh-pop { max-width: 430px; overflow: visible; background: var(--amarillo); padding: 56px 24px 14px; }
.uh-pop::backdrop { background: rgba(20, 18, 16, .7); }
.uh-pop .uh-tira { left: 0; top: 0; }
.uh-pop > .pegatina { position: absolute; top: -37px; left: 20px; z-index: 2; font-size: 18px; transform: rotate(-3deg); }
.uh-pop .cerrar-dialogo { top: 32px; width: 44px; height: 44px; }
.uh-pop h2 { font-size: 25px; margin: 0 44px 6px 0; }
.uh-pop .uh-que { margin: 0; font-size: 16px; line-height: 1.35; }
.uh-pop .uh-grande { margin: 12px 0 0; font: 400 78px/1 var(--titulo); letter-spacing: -.045em; color: #dc0d2b; white-space: nowrap; }
.uh-pop .uh-cinta { margin: 14px -24px 0; font-size: 17px; line-height: 1.25; }
.uh-pop .uh-reloj { margin: 14px 0; font-size: inherit; }
.uh-pop .uh-boton { min-height: 60px; font-size: 19px; background: #dc0d2b; color: #fff; }
.uh-pop .uh-gratis { display: flex; align-items: center; justify-content: center; width: fit-content; min-height: 44px; margin: 8px auto 0; padding: 0 10px; font-weight: 700; font-size: 16px; text-align: center; }
.uh-pop .uh-mini { margin: 0; font-size: 14px; line-height: 1.4; text-align: center; }
.uh-pop :is(a, button):focus-visible { outline: 3px solid var(--tinta); outline-offset: 3px; }
@media (max-width: 480px) { .uh-pop { padding: 52px 18px 12px; } .uh-pop h2 { font-size: 23px; } .uh-pop .uh-grande { font-size: clamp(50px, 18vw, 74px); } .uh-pop .uh-cinta { margin-inline: -18px; padding-inline: 18px; } }
@media (max-width: 350px), (max-height: 680px) { .uh-pop { padding-top: 46px; } .uh-pop > .pegatina { top: -30px; font-size: 15px; } .uh-pop .cerrar-dialogo { top: 28px; } .uh-pop h2 { font-size: 20px; } .uh-pop .uh-que { font-size: 15px; } .uh-pop .uh-grande { margin-top: 8px; font-size: 52px; } .uh-pop .uh-cinta { margin-top: 10px; padding-block: 7px; font-size: 16px; } .uh-pop .uh-reloj { margin: 12px 0; } .uh-pop .uh-reloj > span { padding: 9px 4px 7px; font-size: 32px; } .uh-pop .uh-boton { min-height: 54px; } .uh-pop .uh-gratis { margin-top: 4px; padding: 0 4px; font-size: 15px; } .uh-pop .uh-mini { font-size: 13.5px; } }
/* Móvil tumbado: en dos columnas, para que quepa entero. */
@media (max-height: 560px) and (min-width: 560px) {
  .uh-pop[open] { display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: auto auto 1fr auto auto; column-gap: 22px; max-width: 620px; padding: 66px 22px 8px; }
  .uh-pop > .pegatina { top: -26px; } .uh-pop .cerrar-dialogo { top: 58px; right: 8px; }
  .uh-pop h2 { grid-area: 1 / 1; } .uh-pop .uh-que { grid-area: 2 / 1; } .uh-pop .uh-grande { grid-area: 3 / 1; align-self: center; margin-top: 6px; font-size: 56px; }
  .uh-pop .uh-reloj { grid-area: 1 / 2 / 3; margin: 0 40px 10px 0; align-self: start; } .uh-pop .boton { grid-area: 3 / 2; align-self: end; margin: 0; }
  .uh-pop .uh-cinta { grid-area: 4 / 1 / 5 / 3; margin: 14px -22px 0; padding-inline: 22px; } .uh-pop .uh-gratis { grid-area: 5 / 1; margin: 4px 0 0; padding: 0; } .uh-pop .uh-mini { grid-area: 5 / 2; align-self: center; margin-top: 6px; text-align: left; font-size: 13px; }
}
@media (max-height: 350px), (max-height: 560px) and (max-width: 559px) { .uh-pop { overflow-y: auto; padding-top: 16px; } .uh-pop .uh-tira { display: none; } .uh-pop > .pegatina { position: static; display: table; margin-bottom: 10px; } .uh-pop[open] { display: block; } .uh-pop .cerrar-dialogo { top: 8px; } .uh-pop .uh-reloj { margin: 12px 0; } }
@media (min-width: 901px) { .cookies { margin-left: 0; margin-right: auto; } }`;

  const CIFRA = '<i><b>0</b></i>';
  const LUCES_SVG = `<svg class="uh-tira" viewBox="0 0 360 36" aria-hidden="true"><path d="M0 4q20 10 40 7t40 0 40 0 40 0 40 0 40 0 40 0 40 0 40-7" fill="none" stroke="#141210" stroke-width="3"/>${[...Array(LUCES)].map((_, i) => `<path d="M${20 + i * 40} ${i % 2 ? 14 : 9}v5" stroke="#141210" stroke-width="3"/><ellipse cx="${20 + i * 40}" cy="${i % 2 ? 26 : 22}" rx="6.5" ry="8" fill="${['#ff6b57', '#2fd38a', '#5b8cff', '#ffffff'][i % 4]}" stroke="#141210" stroke-width="3"/>`).join('')}</svg>`;
  const CINTA = `<p class="of-cinta uh-cinta">${T.cinta} <small>(${T.zona})</small></p>`;
  const RELOJ = `<p class="uh-reloj" aria-hidden="true"><span>${CIFRA}${CIFRA}<small>min</small></span><span>${CIFRA}${CIFRA}<small>s</small></span></p>`;
  const celdas = (el) => [...el.querySelectorAll('i > b')];
  const a_la_vista = () => document.visibilityState === 'visible';

  const poner = (r, s, animar) => {
    const t = String(Math.floor(s / 60)).padStart(2, '0') + String(s % 60).padStart(2, '0');
    r.b.forEach((c, i) => {
      if (c.textContent === t[i]) return;
      c.textContent = t[i];
      if (animar) mover(c, [{ transform: 'translateY(-60%)', opacity: 0 }, { transform: 'none', opacity: 1 }], 220);
    });
  };
  // De 60:00 a lo que queda, frenando al llegar: se ve la hora que ya se ha ido.
  const bajar = (r, dura, alPaso, alFinal) => {
    if (quieto.matches) { alFinal(); return; }
    r.ocupado = true;
    const t0 = performance.now();
    const paso = (t) => {
      const x = Math.min(1, Math.max(0, (t - t0) / dura)), s = Math.max(0, Math.round(HORA - (HORA - quedan()) * (1 - (1 - x) ** 3)));
      poner(r, s);
      alPaso(s);
      if (x < 1) requestAnimationFrame(paso);
      else { r.ocupado = false; alFinal(); }
    };
    requestAnimationFrame(paso);
  };

  // ── Una escena: nueve luces, un reloj y un botón. Hay dos: la tarjeta de los precios y el pop-up. ──
  const escenas = [];
  const escena = (luces, reloj, elBoton) => {
    const bombillas = [...luces.querySelectorAll('ellipse')], brillo = crear('<span class="uh-brillo" aria-hidden="true"></span>');
    luces.classList.add('uh-luces');
    const halos = bombillas.map((b) => {
      const h = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      for (const [k, v] of [['class', 'uh-halo'], ['cx', b.getAttribute('cx')], ['cy', b.getAttribute('cy')], ['r', '12.5']]) h.setAttribute(k, v);
      luces.prepend(h);
      return h;
    });
    elBoton.classList.add('uh-boton');
    elBoton.append(brillo);
    const e = { b: celdas(reloj), ocupado: false, visto: false, empezada: false, apagadas: -1 };
    e.alumbrar = (s, animar) => {
      const n = Math.min(LUCES, Math.max(0, LUCES - Math.ceil(s / LUZ)));
      if (n === e.apagadas) return false;
      bombillas.forEach((b, i) => {
        const fuera = i < n;
        if (animar && fuera && !b.classList.contains('uh-apagada')) mover(b, [{ transform: 'scale(1)' }, { transform: 'scale(1.5) rotate(-9deg)' }, { transform: 'scale(1)' }], 340, REBOTE);
        b.classList.toggle('uh-apagada', fuera);
        halos[i].classList.toggle('uh-apagada', fuera);
        b.classList.toggle('uh-gastando', i === n);
      });
      e.apagadas = n;
      return true;
    };
    e.llamar = () => {
      mover(brillo, [{ transform: 'translateX(-130%)' }, { transform: 'translateX(330%)' }], 900, 'ease-in-out');
      mover(elBoton, [{ transform: 'none' }, { transform: 'translateY(-3px)' }, { transform: 'none' }], 420, REBOTE);
    };
    e.empezar = () => {   // la primera vez que se ve: se encienden todas y se apagan las gastadas mientras baja el reloj
      if (e.empezada) return;
      e.empezada = true;
      if (quieto.matches) return;
      e.ocupado = true;
      e.alumbrar(HORA);
      poner(e, HORA);
      bombillas.forEach((b, i) => setTimeout(() => mover(b, [{ transform: 'scale(1)' }, { transform: 'scale(1.4)' }, { transform: 'scale(1)' }], 300, REBOTE), i * 55));
      setTimeout(() => bajar(e, 1700, (s) => e.alumbrar(s, true), e.llamar), 520);
    };
    escenas.push(e);
    return e;
  };

  // ── La barra: el texto lleva a la tarjeta; el botón abre la compra (web.js atiende cualquier enlace con data-plan). ──
  document.head.append(estilo);
  const barra = crear(`<div class="uh-barra" role="region" aria-label="${T.etiqueta}">
      <a class="uh-ir" href="#${plan.closest('section').id}"><span class="uh-etiqueta">${T.etiqueta}</span><span class="uh-ahora">${T.ahora}</span><span class="uh-corto">${T.etiqueta}</span><span class="uh-cifras" aria-hidden="true">${CIFRA}${CIFRA}<em>:</em>${CIFRA}${CIFRA}</span><span class="uh-sube">${T.sube}</span><span class="uh-dos">${T.dos}</span><span class="uh-lector" role="timer"></span></a>
      <a class="uh-comprar" data-plan="siempre" target="_blank" rel="noopener"><span>${T.compra}</span><span class="uh-pro">Pro</span></a>
    </div>`);
  const lector = barra.querySelector('.uh-lector'), arriba = { b: celdas(barra), ocupado: false };
  barra.querySelector('.uh-comprar').href = boton.href;
  document.querySelectorAll('.of-barra').forEach((e) => e.remove());
  cabecera.before(barra);
  const medir = () => document.documentElement.style.setProperty('--uh-alto', `${barra.offsetHeight}px`);
  medir();
  window.addEventListener('resize', medir);
  barra.querySelector('.uh-ir').addEventListener('click', (e) => {
    e.preventDefault();
    const ancha = innerWidth > 900, cabe = plan.offsetHeight + 60 < innerHeight - (ancha ? 130 : 60);
    plan.style.scrollMarginTop = ancha ? '120px' : '46px';
    plan.scrollIntoView({ block: cabe ? 'center' : 'start', behavior: quieto.matches ? 'auto' : 'smooth' });
    boton.focus({ preventScroll: true });
  });

  // ── La tarjeta: las luces cuelgan del canto y las sujetan los amigos que se asoman. ──
  const luces = crear(LUCES_SVG);
  plan.prepend(luces);
  plan.classList.add('con-luces');
  plan.classList.remove('of-escondidos');
  plan.querySelectorAll('.of-cinta, .of-reloj, .letra-pequena').forEach((e) => e.remove());
  const reloj = crear(RELOJ);
  precio.after(crear(CINTA), reloj);
  boton.textContent = T.boton;
  const tarjeta = escena(luces, reloj, boton);
  boton.after(crear(`<p class="letra-pequena">${T.calma}</p>`));
  let girada = false;
  const girar = () => {   // la pegatina con el nombre de la oferta se da la vuelta y pone «Última hora»
    if (girada) return;
    girada = true;
    const cambiar = () => { pegatina.textContent = T.etiqueta; pegatina.classList.add('uh-pegatina'); };
    const giro = mover(pegatina, [{ transform: 'rotate(-2deg) rotateX(0)' }, { transform: 'rotate(-2deg) rotateX(90deg)' }], 170, 'ease-in');
    if (!giro) { cambiar(); return; }
    giro.onfinish = () => { cambiar(); mover(pegatina, [{ transform: 'rotate(-2deg) rotateX(-90deg)' }, { transform: 'rotate(-2deg) rotateX(0)' }], 280, REBOTE); };
  };
  const ojo = new IntersectionObserver((es) => { for (const e of es) { tarjeta.visto = e.isIntersecting; if (e.isIntersecting && !(pop && pop.open)) { girar(); tarjeta.empezar(); } } }, { rootMargin: '0px 0px -10% 0px' });

  // ── El pop-up: una vez por navegador, al llegar la hora o a los 4 s de entrar (antes, si ya está bajando). No sale a
  //    quien está mirando la tarjeta, viene a los precios, acaba de instalar o pagar, o tiene otra ventana abierta. ──
  const VISTO = 'squadmeet:navidad', YA = `ultima-hora-${new Date(FIN).toISOString().slice(0, 10)}`;   // una vez por oferta
  const cookies = document.getElementById('aviso-cookies');
  let pop = null, mira = 0, tapadas = false, ventana = null;
  const visto = () => { clearInterval(mira); try { localStorage.setItem(VISTO, YA); } catch {} };
  const alClic = (e) => { if (e.target.closest && e.target.closest('a[data-plan]')) visto(); };
  const abrirPop = () => {
    const gratis = document.querySelector('.plan:not(.destacado) a[href^="#"]');
    pop = crear(`<dialog class="dialogo-pro uh-pop" aria-labelledby="uh-pop-t" tabindex="-1">
        <span class="pegatina uh-pegatina">${T.etiqueta}</span>${LUCES_SVG}
        <h2 id="uh-pop-t">${plan.querySelector('h3').textContent}</h2>
        <p class="uh-que">${T.que}</p>
        <p class="uh-grande">${A}</p>${CINTA}${RELOJ}
        <a class="boton ancho-total" data-plan="siempre" href="${boton.href}" target="_blank" rel="noopener">${T.boton}</a>
        ${gratis ? `<a class="uh-gratis" href="${gratis.getAttribute('href')}">${T.gratis}</a>` : ''}
        <p class="uh-mini">${T.calma}</p>
        <button class="cerrar-dialogo" type="button" aria-label="${T.cerrar}">×</button>
      </dialog>`);
    if (!pop.showModal) { pop = null; return; }
    document.body.append(pop);
    ventana = escena(pop.querySelector('.uh-tira'), pop.querySelector('.uh-reloj'), pop.querySelector('.boton'));
    ventana.visto = true;
    ventana.alumbrar(quedan());
    poner(ventana, quedan());
    tapadas = !!cookies && !cookies.hidden;
    if (tapadas) cookies.hidden = true;
    pop.addEventListener('close', () => {
      if (tapadas) cookies.hidden = false;
      tapadas = false;
      escenas.splice(escenas.indexOf(ventana), 1);
      pop.remove();
      pop = null;
      if (tarjeta.visto) { girar(); tarjeta.empezar(); }
    });
    pop.addEventListener('click', (e) => { if (e.target === pop || e.target.closest('.cerrar-dialogo, a')) pop.close(); });
    pop.showModal();
    pop.focus({ preventScroll: true });
    pop.scrollTop = 0;
    ventana.empezar();
  };
  if (guardado(VISTO) !== YA && !/^#(precios|pricing|prix|precos|preturi)/.test(location.hash) && !/[?&](instalada|pagado)=/.test(location.search)) {
    const llegada = Date.now();
    mira = setInterval(() => {
      const t = Date.now() - llegada;
      if (!a_la_vista() || tarjeta.visto || document.querySelector('dialog[open]')) return;
      if (!VIVO && t < 4000 && !(t > 1500 && scrollY > innerHeight * 0.35)) return;
      visto();
      if (!esPro()) abrirPop();
    }, 400);
    document.addEventListener('click', alClic);
  }
  ojo.observe(reloj);

  // ── Al acabar (o si se hace Pro) se quita todo y la tarjeta queda como estaba, sin la oferta. ──
  let reten = 0, minuto = -1;
  const quitar = (acabada) => {
    clearTimeout(reten);
    clearInterval(mira);
    ojo.disconnect();
    window.removeEventListener('resize', medir);
    document.removeEventListener('visibilitychange', alVolver);
    document.removeEventListener('click', alClic);
    if (pop) pop.close();
    barra.remove();
    estilo.remove();
    document.documentElement.style.removeProperty('--uh-alto');
    document.documentElement.classList.remove('uh-final');
    plan.style.scrollMarginTop = '';
    if (acabada) O.quitar();   // vuelve la tarjeta de siempre
    else { plan.innerHTML = antes; plan.className = clase; }
    window.__ultimaHora = false;
  };
  const tic = () => {
    clearTimeout(reten);
    const s = quedan(), activa = a_la_vista();
    if (s <= 0) { quitar(true); return; }
    if (s % 5 === 0 && esPro()) { quitar(false); return; }
    if (!arriba.ocupado) poner(arriba, s, activa);
    for (const e of escenas) if (!e.ocupado) {
      const viva = activa && e.visto;
      poner(e, s, viva);
      if (e.alumbrar(s, viva) && viva && e.empezada) e.llamar();
    }
    document.documentElement.classList.toggle('uh-final', s <= 60);
    if (s <= 60 && activa && !arriba.ocupado) mover(barra.querySelector('.uh-cifras'), [{ transform: 'scale(1.09)' }, { transform: 'none' }], 320);
    const m = Math.ceil(s / 60);
    if (m !== minuto) { minuto = m; lector.textContent = T.quedan(m); }
    reten = setTimeout(tic, 1005 - (Date.now() % 1000));
  };
  function alVolver() { if (a_la_vista()) tic(); }
  document.addEventListener('visibilitychange', alVolver);

  tic();
  mover(barra, [{ transform: 'translateY(-100%)' }, { transform: 'none' }], 360);
  bajar(arriba, 1500, () => {}, () => mover(barra.querySelector('.uh-comprar'), [{ transform: 'scale(1)' }, { transform: 'scale(1.07)' }, { transform: 'scale(1)' }], 380, REBOTE));
})();
