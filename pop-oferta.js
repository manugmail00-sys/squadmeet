// SquadMeet — el aviso de una oferta, que sale una sola vez por cuenta. Lo carga oferta.js mientras dura, menos en sus últimas
// horas (ahí sale el de ultima-hora.js).
//   · En el ordenador es una ventana en el centro; en el móvil, una tarjeta abajo que deja ver y mover la página.
//   · Sale a los 8 s de mirar la portada, o a los 3 si ya se está bajando. No sale a quien es Pro, viene a los precios o llega a
//     ellos, está comprando, acaba de instalar o de pagar, ni encima de otra ventana.
//   · Una sola vez: se apunta en el navegador y, si hay cuenta o extensión, en el servidor, que es quien lo sabe en los demás
//     navegadores de la cuenta y en el panel de ome.tv. Si no se puede apuntar o el servidor no contesta, no sale.
// El precio y la fecha son los de la oferta (squadmeetOferta). Prueba: test/pop-oferta.mjs.
(async () => {
  const O = window.squadmeetOferta, C = window.squadmeetCuenta, lang = document.documentElement.lang.slice(0, 2);
  const T = {
    es: { que: 'Sin límite de tiempo, hasta 5 amigos, HD y chat.', gratis: 'Probarlo gratis primero', cerrar: 'Cerrar' },
    en: { que: 'No time limit, up to 5 friends, HD and chat.', gratis: 'Try it free first', cerrar: 'Close' },
    fr: { que: 'Sans limite de temps, jusqu’à 5 amis, HD et chat.', gratis: 'Essayer d’abord gratuitement', cerrar: 'Fermer' },
    pt: { que: 'Sem limite de tempo, até 5 amigos, HD e chat.', gratis: 'Experimentar grátis primeiro', cerrar: 'Fechar' },
    ro: { que: 'Fără limită de timp, până la 5 prieteni, HD și chat.', gratis: 'Încearcă mai întâi gratis', cerrar: 'Închide' },
  }[lang];
  const plan = document.querySelector('.plan.en-oferta'), comprar = plan && plan.querySelector('a[data-plan="siempre"]');
  if (!O || !C || !T || !comprar || !window.HTMLDialogElement || window.__popOferta) return;
  window.__popOferta = true;

  const CLAVE = 'squadmeet:pop-oferta', SALIO = String(O.fin), APUNTADO = `${O.fin}:ok`;
  const leer = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
  const yaSalio = () => [SALIO, APUNTADO].includes(leer(CLAVE));   // en esta oferta: la marca de otra anterior no vale
  const poner = (v) => { try { localStorage.setItem(CLAVE, v); } catch {} };
  const esPro = () => { try { return !!JSON.parse(leer('squadmeet:cuenta') || '{}').pro; } catch { return false; } };
  const apuntar = async () => { if ((await C.api('estado', { vista: true })).oferta) poner(APUNTADO); };
  const contar = (que) => window.squadmeetPuertas.pedir('medir', { method: 'POST', body: JSON.stringify({ que }), credentials: 'omit', keepalive: true, headers: { 'content-type': 'text/plain' } }).catch(() => {});

  // Si ya ha visto el precio en la página o va a comprar, en esta visita no hace falta repetírselo.
  let cada = 0, parado = false;
  const parar = () => { parado = true; clearInterval(cada); ojo.disconnect(); document.removeEventListener('click', alComprar); };
  const ojo = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) parar(); });
  const alComprar = (e) => { if (e.target.closest && e.target.closest('a[data-plan]')) parar(); };
  ojo.observe(comprar);
  document.addEventListener('click', alComprar);

  const conocido = await C.conocido();   // con cuenta o con extensión, el servidor sabe si ya ha salido
  // Salió aquí antes de entrar en la cuenta o de instalar la extensión: se le dice al servidor.
  if (leer(CLAVE) === SALIO && conocido) apuntar();
  if (yaSalio() || esPro() || /^#(precios|pricing|prix|precos|preturi)/.test(location.hash)) parar();
  if (parado) return;

  const estilo = document.createElement('style');
  estilo.textContent = `
/* En el ordenador, en el centro; con hueco arriba para los amigos asomados. */
.pop-of { inset: 56px 0 0; max-width: 440px; overflow: visible; background: var(--amarillo); padding: 30px 26px 12px; }
.pop-of::backdrop { background: rgba(20, 18, 16, .6); }
.pop-of .pegatina { position: static; display: table; margin: 0 0 14px -4px; background: var(--suave); color: var(--tinta); transform: rotate(-2deg); }
.pop-of .cerrar-dialogo { top: 12px; right: 10px; width: 44px; height: 44px; }
.pop-of h2 { margin: 0; font-size: 27px; }
.pop-of .pop-que { margin: 7px 0 0; font-size: 17px; line-height: 1.4; text-wrap: balance; }
.pop-of .pop-precio { margin: 16px 0 0; font: 400 74px/1 var(--titulo); letter-spacing: -.045em; color: var(--fuerte); white-space: nowrap; }
.pop-of .of-cinta { margin: 16px -26px 0; padding-inline: 26px; line-height: 1.3; }
.pop-of .boton { margin-top: 18px; min-height: 60px; font-size: 19px; background: var(--fuerte); color: #fff; }
.pop-of .pop-gratis { display: flex; align-items: center; justify-content: center; width: fit-content; min-height: 46px; margin: 8px auto 0; padding: 0 10px; font-weight: 700; font-size: 17px; text-align: center; }
.pop-of .pop-calma { margin: 0 0 6px; font-size: 14.5px; text-align: center; }
.pop-of :is(a, button):focus-visible { outline: 3px solid var(--tinta); outline-offset: 3px; }
@media (max-height: 660px) {   /* portátiles */
  .pop-of { padding-top: 22px; }
  .pop-of .pegatina { margin-bottom: 9px; }
  .pop-of h2 { font-size: 24px; }
  .pop-of .pop-que { margin-top: 3px; font-size: 16px; line-height: 1.35; }
  .pop-of .pop-precio { margin-top: 9px; font-size: 56px; }
  .pop-of .of-cinta { margin-top: 10px; padding-block: 7px; }
  .pop-of .boton { margin-top: 13px; min-height: 52px; }
  .pop-of .pop-gratis { min-height: 44px; margin-top: 4px; }
}
/* En el móvil, abajo. */
.pop-abajo { inset: auto 8px calc(8px + env(safe-area-inset-bottom)); z-index: 41; width: auto; max-width: 460px; margin: 0 auto; padding: 20px 16px 4px; box-shadow: 5px 5px 0 var(--tinta); }
.pop-abajo .pegatina { margin-bottom: 10px; font-size: 15px; }
.pop-abajo .cerrar-dialogo { top: 6px; right: 6px; }
.pop-abajo h2 { grid-column: 1 / -1; font-size: 23px; }
.pop-abajo .pop-que { margin: 0; font-size: 15px; line-height: 1.35; }
.pop-abajo .pop-fila { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 2px 10px; }
.pop-abajo .pop-fila > div { display: contents; }
.pop-abajo .pop-precio { margin: 0; font-size: 42px; }
.pop-abajo .of-cinta { margin: 12px -16px 0; padding: 8px 16px; font-size: 15px; }
.pop-abajo .boton { margin-top: 12px; min-height: 52px; font-size: 18px; }
.pop-abajo .pop-gratis { min-height: 44px; margin-top: 4px; font-size: 16px; }
.pop-abajo .pop-calma { display: none; }
@media (max-width: 350px) { .pop-abajo h2 { font-size: 20px; } .pop-abajo .pop-que { font-size: 14px; } .pop-abajo .pop-precio { font-size: 36px; } .pop-abajo .of-cinta { font-size: 14px; } }
@media (max-height: 700px) {
  .pop-abajo { padding-top: 15px; }
  .pop-abajo .of-asomados { width: 150px; margin-left: -75px; } .pop-abajo .of-manos { width: 150px; margin-left: -75px; top: -7px; }
  .pop-abajo .pegatina { margin-bottom: 7px; font-size: 14px; }
  .pop-abajo .of-cinta { margin-top: 9px; padding-block: 6px; }
  .pop-abajo .boton { min-height: 48px; }
  .pop-abajo .pop-gratis { margin-top: 1px; }
}
@media (max-height: 480px) { .pop-abajo { display: none; } }   /* si se gira el móvil, vuelve al ponerlo derecho */
@media (prefers-reduced-motion: no-preference) {
  .pop-of[open] { animation: entra-dialogo .32s cubic-bezier(.34, 1.4, .64, 1); }
  .pop-of .of-cabeza { animation: pop-asoma .46s .2s cubic-bezier(.34, 1.4, .64, 1) backwards; }
  .pop-of .of-leo { animation-delay: .29s; } .pop-of .of-sara { animation-delay: .38s; } .pop-of .of-vara { animation-delay: .5s; }
}
@keyframes pop-asoma { from { transform: translateY(80px); } }`;

  // ── Cuándo sale ──
  const quieto = matchMedia('(prefers-reduced-motion: reduce)'), estrecha = matchMedia('(max-width: 720px)');
  let mirando = 0;
  // Lo que dice el servidor, justo antes de salir: si no contesta, otro día.
  const falta = async () => {
    if (!conocido) return true;
    const d = await C.api('estado');
    if (!d.oferta || d.pro || typeof d.oferta.vista !== 'boolean') return false;
    if (d.oferta.vista) poner(APUNTADO);
    return !d.oferta.vista;
  };
  cada = setInterval(async () => {
    if (document.visibilityState !== 'visible') return;
    if (!O.activa() || esPro()) { parar(); return; }
    // Al cerrar otra ventana (entrar en la cuenta), se vuelve a contar desde cero.
    if (document.querySelector('dialog[open]')) { mirando = 0; return; }
    mirando += 400;
    if (mirando < 3000 || (mirando < 8000 && scrollY < innerHeight * 0.6)) return;
    if (innerHeight < (estrecha.matches ? 560 : 520)) return;   // no cabe sin taparlo todo (un móvil tumbado): se espera
    parar();
    if (await falta()) abrir();
  }, 400);

  // ── El aviso ──
  function abrir() {
    if (yaSalio() || document.querySelector('dialog[open]')) return;   // ha salido en otra pestaña, o se acaba de abrir otra ventana
    poner(SALIO);
    if (leer(CLAVE) !== SALIO) return;
    if (conocido) apuntar();
    contar('oferta-sale:web');
    const F = SquadOferta.fiesta(lang), gratis = document.querySelector('.plan:not(.destacado) a[href^="#"]');
    const caja = document.createElement('div');
    caja.innerHTML = `<dialog class="dialogo-pro pop-of" data-tono="${F.tono}" aria-labelledby="pop-of-t" tabindex="-1" autofocus>
        ${SquadOferta.amigos(F.dibujo)}
        <span class="pegatina">${O.nombre}</span>
        <div class="pop-fila"><div><h2 id="pop-of-t">${plan.querySelector('h3').textContent}</h2><p class="pop-que">${T.que}</p></div><p class="pop-precio">${O.precio}</p></div>
        <p class="of-cinta"><b>${O.hasta}</b><span>${O.despues}</span></p>
        <a class="boton ancho-total" data-plan="siempre" href="${comprar.href}" target="_blank" rel="noopener">${O.boton}</a>
        ${gratis ? `<a class="pop-gratis" href="${gratis.getAttribute('href')}">${T.gratis}</a>` : ''}
        <p class="pop-calma">${O.calma}</p>
        <button class="cerrar-dialogo" type="button" aria-label="${T.cerrar}">×</button>
      </dialog>`;
    const pop = caja.firstElementChild;
    document.head.append(estilo);
    document.body.append(pop);
    const cookies = document.getElementById('aviso-cookies'), tapadas = !!cookies && !cookies.hidden;
    if (tapadas) cookies.hidden = true;
    // El de Escape solo lo trae la ventana del ordenador.
    const tecla = (e) => { if (e.key === 'Escape') irse(); };
    const irse = () => {
      const a = quieto.matches || !pop.animate ? null : pop.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(10px) scale(.98)' }], { duration: 150, easing: 'ease-in', fill: 'forwards' });
      if (a) a.onfinish = () => pop.close(); else pop.close();
    };
    const alAcabar = () => { if (!O.activa()) pop.close(); };
    pop.addEventListener('click', (e) => {
      const a = e.target.closest('a');
      if (a) { if (a.dataset.plan) contar('oferta-va:web'); pop.close(); } else if (e.target === pop || e.target.closest('.cerrar-dialogo')) irse();
    });
    pop.addEventListener('close', () => {
      document.removeEventListener('keydown', tecla);
      window.removeEventListener('squadmeet:oferta', alAcabar);
      if (tapadas) cookies.hidden = false;
      pop.remove();
      estilo.remove();
    });
    window.addEventListener('squadmeet:oferta', alAcabar);
    if (estrecha.matches) { pop.classList.add('pop-abajo'); pop.show(); document.addEventListener('keydown', tecla); } else pop.showModal();
    pop.focus({ preventScroll: true });
  }
})();
