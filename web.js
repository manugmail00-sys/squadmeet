// Común a todas las páginas de la web: que no se pueda meter dentro de otra página (la política de
// seguridad va en una <meta> y ahí no se puede prohibir) y el aviso de cookies de Google Analytics.
(() => {
  if (window.top !== window.self) {
    document.documentElement.style.display = 'none';
    try { window.top.location.replace(window.location.href); } catch {}
    return;
  }

  // Cuentas y Pro en la web. La cuenta es el correo, sin contraseñas: se entra con el código que llega
  // por correo, con el botón de ese correo, con Google, o pagando aquí su primera compra con ese correo. Lo que «entra» es
  // este navegador (un identificador al azar). Con la extensión, su puente (puente.js) comparte ese
  // identificador y el correo con el panel de ome.tv: entrar, salir o pagar aquí vale allí al momento.
  // <puertas> copia de src/puertas.js: la pone scripts/construir.mjs, no se toca aquí
  // Las dos puertas de nuestro servidor. En España, durante el fútbol, las operadoras cortan las direcciones que Cloudflare da allí a
  // senal.squadmeet.app; senal2.squadmeet.app es el mismo servidor por otras que no cortan (senal/wrangler.jsonc). Se usa la primera y, si
  // no abre, la segunda, que se recuerda una hora. Sin corte no cambia nada ni hay peticiones de más.
  // La usan el panel y la página del amigo (dentro de senal.js) y la web: scripts/construir.mjs la copia en sitio/web.js.
  function crearPuertas(bases) {
    const CLAVE = 'squadmeet:puerta', RECUERDO = 3600e3, PACIENCIA = 1500;
    let desde = 0; // cuándo se pasó a la segunda
    try { desde = Number(localStorage.getItem(CLAVE)) || 0; } catch {}
    const actual = () => (bases[1] && desde && Math.abs(Date.now() - desde) < RECUERDO ? 1 : 0);
    function usar(i) {
      if (i === actual()) return;
      desde = i ? Date.now() : 0;
      try { if (i) localStorage.setItem(CLAVE, String(desde)); else localStorage.removeItem(CLAVE); } catch {}
    }
    // Una petición mínima, para saber si por ahí se llega.
    async function abre(i) {
      const c = new AbortController(), t = setTimeout(() => c.abort(), PACIENCIA);
      try { return (await fetch(bases[i] + 'hola', { cache: 'no-store', credentials: 'omit', signal: c.signal })).ok; } catch { return false; } finally { clearTimeout(t); }
    }
    // Cortada: la de ahora no abre y la otra sí. Si no abre ninguna es que no hay internet, y no se cambia.
    const cortada = () => Promise.all([abre(actual()), abre(1 - actual())]).then(([esta, otra]) => !esta && otra);
    // Como fetch, por la puerta que abra. Cuando una petición falla o tarda se miran las dos, y solo se repite por la otra si esa está
    // cortada: así, porque el servidor vaya lento, nunca sale dos veces un código ni un pago.
    async function pedir(ruta, opciones = {}) {
      const i = actual(), corte = new AbortController();
      let r = null, fallo = null;
      const intento = fetch(bases[i] + ruta, { ...opciones, signal: corte.signal }).then((x) => { r = x; }, (e) => { fallo = e; });
      if (bases[1]) {
        await Promise.race([intento, new Promise((f) => setTimeout(f, PACIENCIA))]);
        if (!r) {
          const mirar = cortada();
          if (await Promise.race([mirar, intento.then(() => !r && mirar)]) && !r) {
            corte.abort();
            usar(1 - i);
            return fetch(bases[1 - i] + ruta, opciones);
          }
        }
      }
      await intento;
      if (!r) throw fallo;
      return r;
    }
    // Mira la de ahora sin esperar a necesitarla. Devuelve si ha habido que cambiar.
    async function comprobar() {
      const i = actual();
      if (!bases[1] || await abre(i) || !await abre(1 - i)) return false;
      usar(1 - i);
      return true;
    }
    return { actual, usar, pedir, comprobar, base: () => bases[actual()] };
  }
  // </puertas>
  const puertas = crearPuertas(/^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? ['http://127.0.0.1:8787/api/'] : ['https://senal.squadmeet.app/api/', 'https://senal2.squadmeet.app/api/']);
  window.squadmeetPuertas = puertas;
  const CLAVE_D = 'squadmeet:dispositivo', CLAVE_C = 'squadmeet:correo', CLAVE_E = 'squadmeet:cuenta';
  const es = (document.documentElement.lang || 'es') === 'es';
  const PAGINA_CUENTA = es ? '/cuenta/' : '/en/account/';
  const fechaLarga = (t) => new Date(t).toLocaleDateString(es ? 'es-ES' : 'en-GB', { day: 'numeric', month: 'long' });
  const T = es ? {
    entrar: 'Entrar', miCuenta: 'Mi cuenta',
    avisos: 'Avisos', avisame: 'Avísame si SquadMeet deja de funcionar', avisameTxt: 'Guardaremos tu correo solo para esto: decirte que se ha parado y que ha vuelto. Nada de publicidad. Desmárcalo y lo borramos.',
    ponTuCorreo: 'Hazte Pro', ponTuCorreoTxt: (p) => `${p}. Escribe tu correo y paga: Pro se activa solo.`, codigoParaComprar: (c) => `<strong>${c}</strong> ya tiene cuenta. Te hemos mandado un código de 6 cifras: escríbelo y sigues con el pago.`,
    siempre: 'Pro para siempre · 5,99\u00a0€', mensual: 'Pro mensual · 2,49\u00a0€/mes',
    correo: 'Tu correo', ayudaCorreo: 'Será tu cuenta, sin contraseña. Revísalo: con él entrarás desde otros navegadores. No hay clave.', pagar: 'Continuar al pago', mal: 'Escribe bien tu correo.',
    seguro: 'Pago seguro en Whop, con tarjeta u otros métodos. Pro se activa solo en cuanto termines.',
    sinExt: 'Aún no tienes la extensión en este navegador: no pasa nada, al terminar la instalas y ya serás Pro.',
    esperando: 'Completa el pago en Whop', esperandoTxt: (c) => `Termina el pago en la ventana de Whop (cuenta <strong>${c}</strong>). Esto se actualiza solo.`,
    reabrir: 'Abrir el pago', lento: () => 'Si ya has pagado y esto no cambia, espera un momento o escríbenos a contacto@squadmeet.app.',
    listo: '¡Ya eres Pro!', mensualTxt: (f, renueva) => (renueva ? `Pro mensual: próximo cobro el ${f}. Cancelas cuando quieras desde Mi cuenta.` : `Tienes Pro hasta el ${f}.`), siempreTxt: 'Para siempre, sin más pagos.',
    tuCuenta: (c) => `Tu cuenta es <strong>${c}</strong>: entra con ella en cualquier navegador y tendrás Pro.`,
    conExt: 'Ya está activo en tu extensión SquadMeet: abre ome.tv y crea tu grupo, sin límite.',
    instala: 'Instala SquadMeet en este navegador y Pro estará ahí al momento. Si ya lo tenías, reinicia el navegador para que se actualice. ¿En otro ordenador o en el móvil? En el panel de SquadMeet pulsa «Entrar» y escribe tu correo.',
    abrir: 'Abrir ome.tv', instalar: 'Instalar SquadMeet', cerrar: 'Cerrar', irCuenta: 'Ver mi cuenta',
    instalada: '¡SquadMeet instalado!', instaladaTxt: 'Abre ome.tv: el panel de SquadMeet sale arriba a la derecha. Crea un grupo y manda el enlace a tus amigos.', yaPro: 'Y ya eres Pro:',
    // Mi cuenta
    entraTitulo: 'Entra en SquadMeet', entraTexto: 'Sin contraseñas: te mandamos un código a tu correo. Con tu cuenta, tu Pro te sigue a cualquier navegador.',
    google: 'Continuar con Google', oCorreo: 'o con tu correo', mandarCodigo: 'Enviarme un código', enviando: 'Enviando…',
    sinCuenta: '¿No tienes cuenta? Se crea sola la primera vez que entras.',
    miraCorreo: 'Mira tu correo', codigoEnviado: (c) => `Te hemos mandado un código de 6 cifras a <strong>${c}</strong>. Escríbelo aquí o pulsa «Entrar aquí» en el correo.`,
    codigo: 'Código', entrarBoton: 'Entrar', comprobando: 'Comprobando…',
    noLlega: '¿No llega? Mira en spam o', reenviar: 'mándalo otra vez', reenviarEn: (s) => `mándalo otra vez (en ${s} s)`, otroCorreo: 'Usar otro correo',
    entrarComo: 'Entrar en tu cuenta', entrarAquiTexto: 'Pulsa el botón para entrar en este navegador.', entrarAqui: 'Entrar aquí',
    gratis: 'Gratis', gratisTxt: '45 minutos al día con hasta 3 amigos, y 30 más si invitas a alguien. Con Pro, sin límite de tiempo, más amigos, HD y chat.',
    proSiempreTxt: 'Pro para siempre', proMensualTxt: (f, renueva) => (renueva ? `Pro mensual · próximo cobro el ${f}` : `Pro hasta el ${f} (no se renueva)`),
    ventajas: ['Hasta 5 amigos', 'HD para tus amigos', 'Chat del grupo y votos'],
    comprarSiempre: '<b>5,99 €</b> para siempre', comprarMensual: '<b>2,49 €</b> al mes', volverSuscribir: '<b>Volver a suscribirme</b> · 2,49 €/mes', pasarSiempre: '<b>Para siempre</b> · 5,99 €', gestionar: 'Recibos y tarjeta en Whop', cancelarSus: 'Cancelar la suscripción', cancelarSeguro: '¿Cancelar la mensual?', cancelarTxt: (f) => `No se te volverá a cobrar.${f ? ` Sigues con Pro hasta el <strong>${f}</strong>, que ya está pagado.` : ''}`, cancelarSiempre: 'No se te volverá a cobrar. Tu Pro para siempre sigue igual.', cancelarSi: 'Sí, cancelar', cancelarNo: 'Seguir suscrito', cancelando: 'Cancelando…', cancelada: 'Suscripción cancelada', canceladaTxt: (f) => `No se te volverá a cobrar.${f ? ` Tienes Pro hasta el ${f}.` : ''}`, cancelarFallo: 'No hemos podido confirmar la cancelación. Cancélala en Whop o escríbenos a contacto@squadmeet.app.', cancelarWhop: 'Cancelar en Whop', sinSuscripcion: 'La mensual se renueva cada mes; cancelas cuando quieras. Para siempre es un solo pago.',
    extension: 'Extensión', extSi: 'Instalada en este navegador: tu cuenta ya vale en el panel de ome.tv.', extNo: 'No está en este navegador. Instálala y tu cuenta pasará sola al panel de ome.tv. ¿En el móvil? En el panel pulsa «Entrar».',
    navegadores: 'Navegadores con tu cuenta', este: 'Este navegador', navegador: 'Navegador', visto: (r) => `Usado ${r}`, cerrarSesion: 'Cerrar sesión',
    maxNav: 'Tu cuenta vale en hasta 3 navegadores a la vez. Si entras en otro, se cierra la sesión del que lleve más tiempo sin usarse.',
    salir: 'Cerrar sesión en este navegador',
    pagadoTitulo: '¡Pago completado!', pagadoPro: 'Ya eres Pro. Si estabas en ome.tv, vuelve a esa pestaña: el panel ya es Pro.', pagadoConfirmando: 'Estamos confirmando el pago con Whop…',
    pagadoFuera: 'Si pagaste desde el panel de ome.tv, vuelve a esa pestaña: ya es Pro. Para usarlo también aquí, entra con el correo con el que has pagado.', bienvenida: (c) => `Has entrado como ${c}.`,
    pagadoNoLlega: 'Aún no nos ha llegado el pago a esta cuenta', pagadoNoLlegaTxt: (c) => `Lo esperamos para <strong>${c}</strong>. Suele tardar unos segundos. Si ya has pagado, pulsa «Comprobar otra vez»; si sigue igual, escríbenos a contacto@squadmeet.app y lo arreglamos.`,
    comprobarOtraVez: 'Comprobar otra vez',
    errores: { pausa: 'SquadMeet está en pausa por un problema con Ome.tv. Mientras lo arreglamos no vendemos Pro.', cuenta: 'Entra primero en tu cuenta.', pago: 'No hemos podido abrir el pago. Prueba en un rato.', pronto: 'El pago estará disponible en unas horas. Vuelve a probar más tarde.', correo: 'Escribe bien tu correo.', codigo: 'Ese código no es. Revísalo en el correo.', caducado: 'Ese código ya no vale. Pide otro.', despacio: 'Espera un poco antes de pedir otro código.', envio: 'No hemos podido mandar el correo. Prueba en un rato.', 'sin-correo': 'Ahora no podemos mandar correos. Prueba en un rato.', red: 'No hay conexión con SquadMeet. Prueba en un rato.', google: 'No se ha podido entrar con Google. Prueba con tu correo.', interno: 'Algo ha fallado. Prueba otra vez.' },
  } : {
    entrar: 'Sign in', miCuenta: 'My account',
    avisos: 'Notices', avisame: 'Email me if SquadMeet stops working', avisameTxt: 'We’ll keep your email just for this: to tell you it has stopped and when it’s back. No advertising. Untick it and we delete it.',
    ponTuCorreo: 'Go Pro', ponTuCorreoTxt: (p) => `${p}. Type your email and pay: Pro turns on by itself.`, codigoParaComprar: (c) => `<strong>${c}</strong> already has an account. We sent you a 6-digit code: type it and carry on to payment.`,
    siempre: 'Pro forever · €5.99', mensual: 'Pro monthly · €2.49/mo',
    correo: 'Your email', ayudaCorreo: 'It becomes your account, no password. Double-check it: you’ll use it to sign in on other browsers. There’s no key.', pagar: 'Continue to payment', mal: 'Check your email address.',
    seguro: 'Secure payment on Whop, by card or other methods. Pro turns on by itself as soon as you’re done.',
    sinExt: 'You don’t have the extension in this browser yet: no problem, install it when you’re done and you’ll be Pro.',
    esperando: 'Finish paying on Whop', esperandoTxt: (c) => `Finish the payment in the Whop window (account <strong>${c}</strong>). This updates by itself.`,
    reabrir: 'Open the payment', lento: () => 'If you’ve already paid and this doesn’t change, wait a moment or write to contacto@squadmeet.app.',
    listo: 'You’re Pro!', mensualTxt: (f, renueva) => (renueva ? `Pro monthly: next charge on ${f}. Cancel whenever you like from My account.` : `You have Pro until ${f}.`), siempreTxt: 'Forever, no more payments.',
    tuCuenta: (c) => `Your account is <strong>${c}</strong>: sign in with it in any browser and you’ll have Pro.`,
    conExt: 'It’s already on in your SquadMeet extension: open ome.tv and create your group, no limits.',
    instala: 'Install SquadMeet in this browser and Pro will be there right away. Already had it? Restart the browser so it updates. On another computer or your phone? In the SquadMeet panel tap “Sign in” and type your email.',
    abrir: 'Open ome.tv', instalar: 'Install SquadMeet', cerrar: 'Close', irCuenta: 'Go to my account',
    instalada: 'SquadMeet is installed!', instaladaTxt: 'Open ome.tv: the SquadMeet panel shows up at the top right. Create a group and send the link to your friends.', yaPro: 'And you’re Pro:',
    entraTitulo: 'Sign in to SquadMeet', entraTexto: 'No passwords: we email you a code. With an account, your Pro follows you to any browser.',
    google: 'Continue with Google', oCorreo: 'or with your email', mandarCodigo: 'Email me a code', enviando: 'Sending…',
    sinCuenta: 'No account yet? It’s created the first time you sign in.',
    miraCorreo: 'Check your email', codigoEnviado: (c) => `We sent a 6-digit code to <strong>${c}</strong>. Type it here or tap “Sign in here” in the email.`,
    codigo: 'Code', entrarBoton: 'Sign in', comprobando: 'Checking…',
    noLlega: 'Not there? Check spam or', reenviar: 'send it again', reenviarEn: (s) => `send it again (in ${s}s)`, otroCorreo: 'Use another email',
    entrarComo: 'Sign in to your account', entrarAquiTexto: 'Tap the button to sign in on this browser.', entrarAqui: 'Sign in here',
    gratis: 'Free', gratisTxt: '45 minutes a day with up to 3 friends, and 30 more if you invite someone. With Pro, no time limit, more friends, HD and chat.',
    proSiempreTxt: 'Pro forever', proMensualTxt: (f, renueva) => (renueva ? `Pro monthly · next charge on ${f}` : `Pro until ${f} (doesn’t renew)`),
    ventajas: ['Up to 5 friends', 'HD for your friends', 'Group chat and voting'],
    comprarSiempre: '<b>€5.99</b> forever', comprarMensual: '<b>€2.49</b> a month', volverSuscribir: '<b>Subscribe again</b> · €2.49/mo', pasarSiempre: '<b>Forever</b> · €5.99', gestionar: 'Receipts and card on Whop', cancelarSus: 'Cancel the subscription', cancelarSeguro: 'Cancel the monthly plan?', cancelarTxt: (f) => `You won’t be charged again.${f ? ` You keep Pro until <strong>${f}</strong>, which is already paid for.` : ''}`, cancelarSiempre: 'You won’t be charged again. Your Pro forever stays the same.', cancelarSi: 'Yes, cancel', cancelarNo: 'Stay subscribed', cancelando: 'Cancelling…', cancelada: 'Subscription cancelled', canceladaTxt: (f) => `You won’t be charged again.${f ? ` You have Pro until ${f}.` : ''}`, cancelarFallo: 'We couldn’t confirm the cancellation. Cancel it on Whop or email us at contacto@squadmeet.app.', cancelarWhop: 'Cancel on Whop', sinSuscripcion: 'Monthly renews every month; cancel whenever you like. Forever is a single payment.',
    extension: 'Extension', extSi: 'Installed in this browser: your account already works in the ome.tv panel.', extNo: 'It’s not in this browser. Install it and your account moves to the ome.tv panel by itself. On your phone? In the panel tap “Sign in”.',
    navegadores: 'Browsers signed in', este: 'This browser', navegador: 'Browser', visto: (r) => `Used ${r}`, cerrarSesion: 'Sign out',
    maxNav: 'Your account works in up to 3 browsers at a time. If you sign in on another, the one unused for longest is signed out.',
    salir: 'Sign out of this browser',
    pagadoTitulo: 'Payment complete!', pagadoPro: 'You’re Pro. If you were on ome.tv, go back to that tab: the panel is Pro already.', pagadoConfirmando: 'We’re confirming the payment with Whop…',
    pagadoFuera: 'If you paid from the ome.tv panel, go back to that tab: it’s Pro already. To use it here too, sign in with the email you paid with.', bienvenida: (c) => `You’re signed in as ${c}.`,
    pagadoNoLlega: 'We haven’t received the payment for this account yet', pagadoNoLlegaTxt: (c) => `We’re waiting for it for <strong>${c}</strong>. It usually takes a few seconds. If you’ve already paid, tap “Check again”; if nothing changes, write to contacto@squadmeet.app and we’ll sort it out.`,
    comprobarOtraVez: 'Check again',
    errores: { pausa: 'SquadMeet is paused because of a problem with Ome.tv. We’re not selling Pro while we fix it.', cuenta: 'Sign in to your account first.', pago: 'We couldn’t open the payment. Try again in a while.', pronto: 'Payments will be available in a few hours. Please try again later.', correo: 'Check your email address.', codigo: 'That code isn’t right. Check the email.', caducado: 'That code no longer works. Ask for another one.', despacio: 'Wait a moment before asking for another code.', envio: 'We couldn’t send the email. Try again in a while.', 'sin-correo': 'We can’t send emails right now. Try again in a while.', red: 'Can’t reach SquadMeet. Try again in a while.', google: 'Signing in with Google didn’t work. Try with your email.', interno: 'Something went wrong. Try again.' },
  };
  const VALIDO = /^[a-z0-9]{16,40}$/, ES_CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const leerL = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
  const ponerL = (k, v) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch {} };
  const escH = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const CHECK = '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
  // La extensión de la tienda no tiene su puente aquí dentro: se habla con ella por un puerto y se pasa a los
  // mismos avisos. (chrome.runtime solo existe en la página si hay una extensión que admite squadmeet.app.)
  // Cada tienda le da su identificador; en Edge también se puede instalar la de Chrome. Si una no contesta, se
  // prueba la otra, y se sigue con la que haya contestado.
  const EXTENSIONES = ['hnmjiheaaadglbiocheafgeiecooibji', 'lionfmfegkobgjkekglmlmgakjpkpehd'];
  if (/\bEdg\//.test(navigator.userAgent)) EXTENSIONES.reverse();
  let puerto = null, turno = 0, fallos = 0;
  const abrirPuerto = () => {
    if (puerto || !(window.chrome && chrome.runtime && chrome.runtime.connect)) return puerto;
    try {
      puerto = chrome.runtime.connect(EXTENSIONES[turno], { name: 'squadmeet' });
      let contesta = false;
      puerto.onMessage.addListener((m) => {
        contesta = true; fallos = 0;
        if (VALIDO.test(m.dispositivo || '')) ponerL(CLAVE_D, m.dispositivo);
        ponerL(CLAVE_C, m.correo || '');
        window.postMessage({ tipo: 'squadmeet:puente', motivo: m.motivo, dispositivo: m.dispositivo, correo: m.correo }, location.origin);
      });
      puerto.onDisconnect.addListener(() => {
        void chrome.runtime.lastError; puerto = null;
        if (contesta) return;
        turno = (turno + 1) % EXTENSIONES.length;
        if (++fallos < EXTENSIONES.length) preguntar(); else fallos = 0;
      });
    } catch { puerto = null; }
    return puerto;
  };
  const preguntar = () => { const p = abrirPuerto(); if (p) p.postMessage({ tipo: 'squadmeet:puente?', dispositivo: dispositivo(), correo: leerL(CLAVE_C) }); };
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || !/^squadmeet:(puente\?|correo|pro)$/.test(e.data.tipo)) return;
    if (e.data.tipo === 'squadmeet:puente?') preguntar();
    else { const p = abrirPuerto(); if (p) p.postMessage(e.data); }
  });
  // El navegador duerme la extensión al rato: al volver a la pestaña se pregunta otra vez.
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !puerto) preguntar(); });
  let conExtension = false;
  const puente = new Promise((res) => {
    window.addEventListener('message', (e) => {
      if (e.source === window && e.data && e.data.tipo === 'squadmeet:puente') { conExtension = true; res(); }
    });
    window.postMessage({ tipo: 'squadmeet:puente?' }, location.origin);
    setTimeout(res, 800);
  });
  function dispositivo() {
    let d = leerL(CLAVE_D);
    if (!VALIDO.test(d)) {
      d = 'web' + [...crypto.getRandomValues(new Uint8Array(20))].map((b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
      ponerL(CLAVE_D, d);
    }
    return d;
  }
  const correoActual = () => leerL(CLAVE_C);
  // El correo de la cuenta (o con el que se va a pagar). Con la extensión, también para el panel de ome.tv.
  function ponerCorreo(c) {
    ponerL(CLAVE_C, c);
    if (conExtension) window.postMessage({ tipo: 'squadmeet:correo', correo: c }, location.origin);
  }
  // Lo último que se supo de la cuenta, para pintar la cabecera sin esperar al servidor.
  const estadoGuardado = () => { try { return JSON.parse(leerL(CLAVE_E)) || {}; } catch { return {}; } };
  const dentro = () => !!(estadoGuardado().cuenta && correoActual());
  function guardarEstado(d) {
    if (typeof d.cuenta !== 'boolean') return;
    ponerL(CLAVE_E, JSON.stringify({ cuenta: d.cuenta, pro: !!d.pro, plan: d.plan || null, hasta: d.hasta || 0 }));
    pintarNav();
  }
  // Un hecho suelto en Google Analytics. Sin permiso no existe gtag y no se manda nada.
  function medir(que, datos = {}) { if (window.gtag) window.gtag('event', que, datos); }
  window.squadmeetMedir = medir;
  // La compra se ve en la pestaña del pago y en la que lo abrió: se cuenta una sola vez.
  function compraHecha(plan) {
    let t = 0;
    try { t = +localStorage.getItem('squadmeet:compra') || 0; localStorage.setItem('squadmeet:compra', String(Date.now())); } catch {}
    if (Date.now() - t > 3600000) medir('compra_hecha', { plan: plan || '' });
  }
  function pintarNav() {
    const e = estadoGuardado(), si = dentro();
    for (const a of document.querySelectorAll('[data-cuenta-nav]')) {
      a.classList.toggle('dentro', si);
      a.classList.toggle('pro', si && !!e.pro);
      a.querySelector('span').textContent = si ? a.dataset.dentro || T.miCuenta : a.dataset.fuera || T.entrar;
    }
  }
  pintarNav();
  async function api(ruta, extra = {}) {
    await puente;
    const cuerpo = { dispositivo: dispositivo(), correo: correoActual(), ...extra };
    if (!cuerpo.correo) delete cuerpo.correo;
    let d;
    try {
      const r = await puertas.pedir(ruta, { method: 'POST', credentials: 'omit', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(cuerpo) });
      d = await r.json();
    } catch { d = { error: 'red' }; }
    if (ruta !== 'acceder' && ruta !== 'salir' && (!extra.correo || extra.correo === correoActual())) guardarEstado(d);
    return d;
  }
  // Para el aviso de la oferta (pop-oferta.js). «conocido»: hay cuenta o extensión, y entonces el servidor sabe si ya ha salido.
  window.squadmeetCuenta = { api, conocido: async () => { await puente; return conExtension || !!correoActual(); } };
  // ── Comprar Pro: con cuenta, directo al pago de Whop; sin ella, el correo y al pago (al pagar se entra solo).
  // Si ese correo ya tiene cuenta, antes hay que entrar en ella con el código ──────
  // Mientras dura una oferta (oferta.js, en la portada y en «Mi cuenta»), su precio y hasta cuándo.
  const OFERTA = window.squadmeetOferta, conOferta = (s) => (OFERTA ? OFERTA.texto(s) : s);
  const notaOferta = () => (OFERTA && OFERTA.activa() && /^(es|en)/.test(document.documentElement.lang) ? `<p class="nota-oferta"><b>${OFERTA.nombre}.</b> ${OFERTA.hasta}</p>` : '');
  let dialogo = null, sondeo = 0, desde = 0, urlPago = '', cual = 'siempre', alComprar = null;
  function pintar(fase, datos = {}) {
    if (!dialogo) {
      dialogo = document.createElement('dialog');
      dialogo.className = 'dialogo-pro';
      dialogo.setAttribute('aria-labelledby', 'dialogo-pro-t');
      dialogo.addEventListener('close', () => { clearInterval(sondeo); sondeo = 0; dialogo.remove(); dialogo = null; });
      dialogo.addEventListener('click', (e) => { if (e.target === dialogo) dialogo.close(); });
      document.body.appendChild(dialogo);
      dialogo.showModal();
    }
    const correo = correoActual();
    const fecha = datos.fin || datos.hasta ? fechaLarga(datos.fin || datos.hasta) : '';
    // Sin cuenta: el correo y al pago; el código de 6 cifras solo si ese correo ya tiene cuenta.
    if (fase === 'correo' || fase === 'codigo') {
      const codigo = fase === 'codigo';
      dialogo.innerHTML = `<h2 id="dialogo-pro-t">${codigo ? T.miraCorreo : T.ponTuCorreo}</h2>
        <p>${codigo ? T.codigoParaComprar(escH(datos.correo)) : T.ponTuCorreoTxt(cual === 'mensual' ? T.mensual : conOferta(T.siempre))}</p>${codigo || cual === 'mensual' ? '' : notaOferta()}
        <form class="formulario-pro" novalidate>
          ${codigo ? `<label for="pro-codigo">${T.codigo}</label>
          <input id="pro-codigo" class="campo-codigo" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="000000" spellcheck="false">`
          : `<label for="pro-correo">${T.correo}</label>
          <input id="pro-correo" type="email" inputmode="email" autocomplete="email" required value="${escH(datos.correo || correo)}" placeholder="tucorreo@ejemplo.com">`}
          ${datos.error ? `<p class="error" role="alert">${escH(datos.error)}</p>` : ''}
          <button class="boton primario ancho-total" type="submit">${codigo ? T.entrarBoton : T.pagar}</button>
        </form>
        ${codigo ? `<p class="consejo">${T.noLlega} <button class="boton-enlace" type="button" data-otro>${T.otroCorreo}</button></p>` : `<p class="consejo">${T.ayudaCorreo}</p><p class="consejo">${T.seguro}</p>${conExtension ? '' : `<p class="consejo">${T.sinExt}</p>`}`}
        <button class="cerrar-dialogo" type="button" aria-label="${T.cerrar}" data-cerrar>×</button>`;
      const f = dialogo.querySelector('form'), campo = f.querySelector('input');
      const enviar = async () => {
        const boton = f.querySelector('button');
        if (boton.disabled) return;
        if (!codigo) {
          const c = campo.value.trim();
          if (!ES_CORREO.test(c)) { pintar('correo', { correo: c, error: T.mal }); return; }
          pagar(c);
        } else {
          const n = campo.value.replace(/\D/g, '');
          if (n.length !== 6) { pintar('codigo', { ...datos, error: T.errores.codigo }); return; }
          boton.disabled = true; boton.textContent = T.comprobando;
          const d = await api('verificar', { correo: datos.correo, codigo: n });
          if (!d.cuenta) { pintar('codigo', { ...datos, error: T.errores[d.error] || T.errores.codigo }); return; }
          ponerCorreo(datos.correo);
          guardarEstado(d);
          if (alComprar) alComprar();
          pintar('dentro', d);
        }
      };
      f.addEventListener('submit', (e) => { e.preventDefault(); enviar(); });
      if (codigo) campo.addEventListener('input', () => { if (campo.value.replace(/\D/g, '').length === 6) enviar(); });
      const otro = dialogo.querySelector('[data-otro]');
      if (otro) otro.addEventListener('click', () => pintar('correo', { correo: datos.correo }));
      campo.focus();
    } else if (fase === 'dentro') {
      // Ya ha entrado: el pago se abre con un clic suyo (si no, el navegador bloquearía la ventana).
      if (datos.pro && datos.plan === 'siempre') { pintar('listo', datos); return; }
      dialogo.innerHTML = `<h2 id="dialogo-pro-t">${cual === 'mensual' ? T.mensual : conOferta(T.siempre)}</h2>${cual === 'mensual' ? '' : notaOferta()}
        <p>${T.bienvenida(escH(correo))}</p>
        ${datos.error ? `<p class="error" role="alert">${escH(datos.error)}</p>` : ''}
        <button class="boton primario ancho-total" type="button" data-pagar>${T.pagar}</button>
        <p class="consejo">${T.seguro}</p>
        ${conExtension ? '' : `<p class="consejo">${T.sinExt}</p>`}
        <button class="cerrar-dialogo" type="button" aria-label="${T.cerrar}" data-cerrar>×</button>`;
      dialogo.querySelector('[data-pagar]').addEventListener('click', () => pagar());
    } else if (fase === 'esperando') {
      dialogo.innerHTML = `<h2 id="dialogo-pro-t">${T.esperando}</h2>
        <p>${T.esperandoTxt(escH(datos.correo || correo))}</p>
        <span class="girando" aria-hidden="true"></span>
        ${Date.now() - desde > 120000 ? `<p class="consejo">${T.lento(PAGINA_CUENTA)}</p>` : ''}
        ${urlPago ? `<div class="acciones"><a class="boton primario" href="${escH(urlPago)}" target="_blank" rel="noopener">${T.reabrir}</a></div>` : ''}
        <button class="cerrar-dialogo" type="button" aria-label="${T.cerrar}" data-cerrar>×</button>`;
    } else if (fase === 'instalada') {
      dialogo.innerHTML = `<div class="listo-pro" data-instalada><span class="sello-pro" aria-hidden="true">${CHECK}</span>
        <h2 id="dialogo-pro-t">${T.instalada}</h2>
        <p>${T.instaladaTxt}</p>
        ${datos.pro ? `<p><strong>${T.yaPro} ${datos.plan === 'mensual' ? T.mensualTxt(fecha, datos.renueva !== false) : T.siempreTxt}</strong></p>` : ''}
        <div class="acciones"><a class="boton primario" href="https://ome.tv/" target="_blank" rel="noopener">${T.abrir}</a><button class="boton" type="button" data-cerrar>${T.cerrar}</button></div></div>`;
    } else {
      dialogo.innerHTML = `<div class="listo-pro"><span class="sello-pro" aria-hidden="true">${CHECK}</span>
        <h2 id="dialogo-pro-t">${T.listo}</h2>
        <p><strong>${datos.plan === 'mensual' ? T.mensualTxt(fecha, datos.renueva !== false) : T.siempreTxt}</strong></p>
        <p>${T.tuCuenta(escH(correo))}</p>
        <p>${conExtension ? T.conExt : T.instala}</p>
        <div class="acciones">${conExtension ? `<a class="boton primario" href="https://ome.tv/" target="_blank" rel="noopener">${T.abrir}</a>` : `<a class="boton primario" href="/${es ? '#instalar' : 'en/#install'}" data-cerrar>${T.instalar}</a>`}${location.pathname === PAGINA_CUENTA ? `<button class="boton" type="button" data-cerrar>${T.cerrar}</button>` : `<a class="boton" href="${PAGINA_CUENTA}">${T.irCuenta}</a>`}</div></div>`;
    }
    for (const b of dialogo.querySelectorAll('[data-cerrar]')) b.addEventListener('click', () => dialogo && dialogo.close());
  }
  // Pagar: el servidor crea el pago en Whop con esta cuenta pegada y devuelve su dirección. Se abre ya una
  // ventana (dentro del clic, o el navegador la bloquearía) y luego se lleva allí; en el móvil, en la misma
  // pestaña (Whop vuelve a «Mi cuenta» al terminar).
  // nuevo: el correo de quien compra sin cuenta. El servidor lo deja pagar si ese correo aún no tiene; si la
  // tiene, se le manda el código y paga después de entrar.
  async function pagar(nuevo = '') {
    const movil = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);
    const ventana = movil ? null : window.open('', '_blank');
    if (ventana) ventana.opener = null;
    desde = Date.now();
    urlPago = '';
    pintar('esperando', { correo: nuevo });
    const idioma = es ? 'es' : 'en';
    const d = await api('comprar', { plan: cual, idioma, ...(nuevo ? { correo: nuevo } : {}) });
    if (!d.url) {
      if (ventana) ventana.close();
      clearInterval(sondeo);
      sondeo = 0;
      if (nuevo && d.error === 'cuenta') {
        const a = await api('acceder', { correo: nuevo, idioma });
        if (a.enviado || a.espera) pintar('codigo', { correo: nuevo });
        else pintar('correo', { correo: nuevo, error: T.errores[a.error] || T.errores.interno });
        return;
      }
      if (nuevo) { pintar('correo', { correo: nuevo, error: T.errores[d.error] || T.errores.pago }); return; }
      pintar('dentro', { ...estadoGuardado(), error: T.errores[d.error] || T.errores.pago });
      return;
    }
    urlPago = d.url;
    medir('compra_inicio', { plan: cual });
    if (nuevo) ponerCorreo(nuevo);
    clearInterval(sondeo);
    sondeo = setInterval(comprobar, 4000);
    if (movil) { location.href = d.url; return; }
    if (ventana) ventana.location.href = d.url;
    pintar('esperando');
  }
  async function comprobar() {
    if (!dialogo || !sondeo) return;
    if (Date.now() - desde > 30 * 60000) { clearInterval(sondeo); return; }
    const d = await api('estado');
    // Pro y sin el pago de este plan por llegar: quien ya era Pro y compra otro plan (o se vuelve a suscribir)
    // no ve «¡Ya eres Pro!» hasta que el servidor da por hecho el pago nuevo.
    const sigue = (d.pendientes || []).some((x) => x === cual || x === 'todos');
    if (d.pro && d.cuenta && !sigue) {
      clearInterval(sondeo);
      sondeo = 0;
      if (conExtension) window.postMessage({ tipo: 'squadmeet:pro' }, location.origin);
      compraHecha(d.plan);
      pintar('listo', d);
      if (alComprar) alComprar();
    } else if (Date.now() - desde > 120000 && !dialogo.querySelector('.consejo')) pintar('esperando');
  }
  window.addEventListener('focus', () => { if (dialogo && sondeo) comprobar(); });
  // Los botones de comprar (en los precios y en «Mi cuenta»). Con cuenta se abre el pago ya, en el mismo clic.
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[data-plan]');
    if (!a) return;
    e.preventDefault();
    cual = a.dataset.plan === 'mensual' ? 'mensual' : 'siempre';
    if (dentro()) pagar();
    else puente.then(() => pintar('correo'));
  });
  // Recién instalada la extensión (fondo.js abre la web con ?instalada=1): bienvenida y, si ya pagó, su Pro.
  if (/[?&]instalada=1/.test(location.search)) {
    history.replaceState(null, '', location.pathname + location.hash);
    puente.then(async () => {
      const antes = await api('estado');
      pintar('instalada', antes);
      // Si el puente de la extensión trae el correo de la cuenta un instante después, se pone al día el «y ya eres Pro».
      if (!antes.pro) setTimeout(async () => {
        const ahora = await api('estado');
        if (ahora.pro && dialogo && dialogo.open && dialogo.querySelector('[data-instalada]')) pintar('instalada', ahora);
      }, 1500);
    });
  }

  // ── «Mi cuenta» (/cuenta/ y /en/account/) ──────────────────────────────────────────────────────
  const app = document.getElementById('cuenta-app');
  if (app) iniciarCuenta(app);
  function iniciarCuenta(app) {
    const conGoogle = app.dataset.google === 'si';
    // Los enlaces de Whop de cada plan (sin cuenta pegada): solo si no funciona el JavaScript.
    const enlaces = { siempre: app.dataset.siempre, mensual: app.dataset.mensual };
    let fase = 'cargando', datos = {}, pedido = '', error = '', ocupado = false, enviadoEn = 0, pagado = false, recibido = '', ticket = '';
    // Tras volver de Whop: hasta cuándo se espera el aviso del pago antes de explicar qué puede pasar.
    let esperaPago = 0, sondeoPago = 0;
    // Cancelar la mensual: '' | 'pregunta' | 'enviando' | 'hecha' | 'fallo'.
    let cancelacion = '';
    // La parada de emergencia (solo el dueño): la orden que espera un «sí», si se está mandando y lo que ha fallado.
    let orden = null, mandando = false, falloOrden = '', versionParada = '';
    const conError = (codigo) => T.errores[codigo] || T.errores.interno;
    // Vuelta de Whop (?pagado=1) y enlaces del correo (#entrar=…) o de Google (#google=…, #error=google).
    if (/[?&]pagado=1/.test(location.search)) {
      pagado = true;
    }
    const h = /^#(entrar|google)=([\w-]+)\.([0-9a-f]{64})$/.exec(location.hash);
    if (h) {
      try { recibido = new TextDecoder().decode(Uint8Array.from(atob(h[2].replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))); } catch {}
      ticket = h[3];
    }
    if (location.hash === '#error=google') error = conError('google');
    if (location.search || location.hash) history.replaceState(null, '', location.pathname);

    const relativo = (t) => {
      const s = Math.round((t - Date.now()) / 1000), rtf = new Intl.RelativeTimeFormat(es ? 'es' : 'en', { numeric: 'auto' });
      if (s > -3600) return rtf.format(Math.min(-1, Math.round(s / 60)), 'minute');
      if (s > -86400) return rtf.format(Math.round(s / 3600), 'hour');
      return rtf.format(Math.round(s / 86400), 'day');
    };
    const boton = (plan, texto, clase) => (enlaces[plan] ? `<a class="boton ${clase} plan-cuenta" href="${escH(enlaces[plan])}" data-plan="${plan}">${texto}</a>` : '');
    const ventajas = `<ul class="ventajas-cuenta">${T.ventajas.map((v) => `<li>${CHECK}${v}</li>`).join('')}</ul>`;
    function aviso() {
      if (!pagado) return '';
      if (fase === 'dentro' && datos.pro) return `<div class="aviso-cuenta listo"><span class="sello-pro" aria-hidden="true">${CHECK}</span><div><h2>${T.pagadoTitulo}</h2><p>${T.pagadoPro}</p></div></div>`;
      if ((fase === 'dentro' || fase === 'pagando') && Date.now() < esperaPago) return `<div class="aviso-cuenta"><span class="girando" aria-hidden="true"></span><p>${T.pagadoConfirmando}</p></div>`;
      if (fase === 'dentro' || fase === 'pagando') {
        return `<div class="aviso-cuenta duda"><div><h2>${T.pagadoNoLlega}</h2><p>${T.pagadoNoLlegaTxt(escH(correoActual()))}</p>
          <div class="acciones"><button class="boton pequeno" type="button" data-comprobar>${T.comprobarOtraVez}</button></div></div></div>`;
      }
      return `<div class="aviso-cuenta listo"><span class="sello-pro" aria-hidden="true">${CHECK}</span><div><h2>${T.pagadoTitulo}</h2><p>${T.pagadoFuera}</p></div></div>`;
    }
    // Solo el dueño: parar SquadMeet a distancia, avisar por correo y regalar los días (senal/guardia.js y EMERGENCIA.md).
    const QUE = { todo: 'todo', pc: 'el ordenador', movil: 'el móvil' };
    const n = (x, uno, varios) => `${x} ${x === 1 ? uno : varios}`;
    function vistaControl(c) {
      const p = c.parada, u = c.ultima, e = c.correos.envio;
      const cuando = (t) => new Date(t).toLocaleString('es-ES', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
      const b = (accion, texto, pregunta, clase = '', tipo = '') => `<button class="boton pequeno ${clase}" type="button" data-orden="${accion}" data-tipo="${tipo}" data-pregunta="${escH(pregunta)}">${texto}</button>`;
      const quien = c.correos.total ? `a ${n(c.correos.total, 'persona', 'personas')}` : '';
      const envio = e ? `<p class="consejo">${e.fin ? 'Último aviso' : 'Mandando el aviso'} (${e.tipo === 'parada' ? 'está parado' : 'ha vuelto'}): ${n(e.enviados, 'enviado', 'enviados')}${e.fallos ? `, ${n(e.fallos, 'fallo', 'fallos')}` : ''}.${e.fin ? '' : ' Sigue solo aunque cierres esta página.'}</p>` : '';
      const regalo = u && !p ? `<h3>Días gratis</h3>
          <p>La última parada fue del ${cuando(u.desde)} al ${cuando(u.hasta)}. ${u.hechos ? `Ya tienen sus días: ${u.hechos}.` : ''}${u.fallos ? ` Whop ha dicho que no a ${u.fallos}: la clave necesita el permiso «member:manage».` : ''}${u.dudas ? ` No se sabe si llegaron a ${u.dudas}: míralo en Whop, aquí no se repite.` : ''}</p>
          <div class="acciones">${b('regalar', `Regalar ${n(u.dias, 'día', 'días')} a los de pago mensual`, `¿Regalar ${n(u.dias, 'día', 'días')} en Whop a quien paga cada mes? No se puede deshacer. A nadie se le regala dos veces.`)}</div>` : '';
      return `<section class="caja-cuenta control" data-control>
          <h2>Parada de emergencia</h2>
          <p>${p ? `<strong>Parado: ${QUE[p.tipo]}${p.version ? `, hasta la versión ${escH(p.version)}` : ''}</strong>, desde el ${cuando(p.desde)}.` : '<strong>SquadMeet funciona.</strong>'} Al parar, los grupos se cortan en unos 5 minutos y nadie puede crear otro. Vale desde la versión 1.7.5.</p>
          <label class="consejo" for="version-parada">Solo hasta la versión (vacío: todas)</label>
          <input id="version-parada" inputmode="decimal" placeholder="1.7.5" maxlength="19" value="${escH(versionParada)}">
          <div class="acciones">${p ? b('reanudar', 'Reanudar', '¿Reanudar SquadMeet para todos?', 'primario') : ''}${b('parar', 'Parar todo', '¿Parar SquadMeet entero? Tampoco se venderá Pro.', p ? '' : 'oscuro', 'todo')}${b('parar', 'Solo ordenador', '¿Parar SquadMeet en el ordenador?', '', 'pc')}${b('parar', 'Solo móvil', '¿Parar SquadMeet en el móvil?', '', 'movil')}</div>
          <h3>Correos</h3>
          <p>${c.correos.total ? `${n(c.correos.total, 'persona ha', 'personas han')} pedido que les avisemos.` : 'Nadie ha pedido aún que le avisemos.'} Salen como mucho 60 al día.</p>${envio}
          ${c.correos.total ? `<div class="acciones">${p ? b('avisar', 'Avisar de la parada', `¿Mandar «SquadMeet está en pausa» ${quien}?`) : b('avisar', 'Avisar de que ha vuelto', `¿Mandar «SquadMeet ya funciona» ${quien}?`)}</div>` : ''}
          ${regalo}
          ${orden ? `<div class="aviso-cuenta duda" data-confirmar-orden tabindex="-1"><div><p>${escH(orden.pregunta)}</p><div class="acciones"><button class="boton pequeno oscuro" type="button" data-orden-si ${mandando ? 'disabled' : ''}>${mandando ? 'Un momento…' : 'Sí'}</button><button class="boton pequeno" type="button" data-orden-no ${mandando ? 'disabled' : ''}>No</button></div></div></div>` : ''}
          ${falloOrden ? `<p class="error" role="alert">${escH(falloOrden)}</p>` : ''}
        </section>`;
    }
    const FALLO_ORDEN = { whop: 'Whop no ha contestado bien. Prueba en un rato.', 'envio-en-curso': 'Ese aviso ya se está mandando.', peticion: 'Revisa la versión: tiene que ser como 1.7.5.' };
    async function mandarOrden() {
      mandando = true; falloOrden = ''; render();
      let d;
      // Los días van de 10 en 10.
      for (let i = 0; i < 100; i++) {
        d = await api('control', { accion: orden.accion, ...(orden.tipo ? { tipo: orden.tipo, version: versionParada } : {}) });
        if (d.error || !d.quedan) break;
      }
      if (d.control) datos.control = d.control;
      falloOrden = d.error ? FALLO_ORDEN[d.error] || T.errores[d.error] || T.errores.interno : '';
      orden = null; mandando = false; render();
    }
    function vistaDentro() {
      const correo = correoActual(), pro = !!datos.pro;
      const enWhop = (texto, clase) => (datos.gestion ? `<a class="${clase}" href="${escH(datos.gestion)}" target="_blank" rel="noopener">${texto}</a>` : '');
      const finPagado = datos.plan === 'mensual' && datos.fin > Date.now() ? fechaLarga(datos.fin) : '';
      const cancelar = cancelacion === 'hecha' ? `<div class="aviso-cuenta listo" role="status" data-cancelacion tabindex="-1"><div><h2>${T.cancelada}</h2><p>${T.canceladaTxt(finPagado)}</p></div></div>`
        : cancelacion === 'fallo' ? `<div class="aviso-cuenta duda" role="alert" data-cancelacion tabindex="-1"><div><p>${T.cancelarFallo}</p><div class="acciones">${enWhop(T.cancelarWhop, 'boton pequeno')}</div></div></div>`
          : cancelacion && datos.cancelable ? `<div class="aviso-cuenta duda" data-cancelacion tabindex="-1"><div><h2>${T.cancelarSeguro}</h2><p>${datos.plan === 'siempre' ? T.cancelarSiempre : T.cancelarTxt(finPagado)}</p>
            <div class="acciones"><button class="boton pequeno oscuro" type="button" data-cancelar-si ${cancelacion === 'enviando' ? 'disabled' : ''}>${cancelacion === 'enviando' ? T.cancelando : T.cancelarSi}</button><button class="boton pequeno" type="button" data-cancelar-no ${cancelacion === 'enviando' ? 'disabled' : ''}>${T.cancelarNo}</button></div></div></div>` : '';
      const enlacesPlan = [datos.cancelable && !cancelacion ? `<button class="boton-enlace" type="button" data-cancelar>${T.cancelarSus}</button>` : '', enWhop(T.gestionar, 'enlace-whop')].filter(Boolean).join(' · ');
      const gestion = `${cancelar}${enlacesPlan ? `<p class="consejo">${enlacesPlan}</p>` : ''}`;
      const plan = !pro ? `<p>${T.gratisTxt}</p>${ventajas}${notaOferta()}<div class="planes-cuenta">${boton('siempre', conOferta(T.comprarSiempre), 'oscuro')}${boton('mensual', T.comprarMensual, 'primario')}</div><p class="consejo">${T.sinSuscripcion}</p>`
        : datos.plan === 'mensual' ? `${ventajas}${notaOferta()}<div class="planes-cuenta">${datos.renueva === false ? boton('mensual', T.volverSuscribir, 'primario') : ''}${boton('siempre', conOferta(T.pasarSiempre), 'oscuro')}</div><p class="consejo">${T.sinSuscripcion}</p>${gestion}`
          : `${ventajas}${gestion}`;
      const lista = (datos.dispositivos || []).map((n) => `<li><span class="nav-icono" aria-hidden="true">${/iPhone|Android|iPad/.test(n.nombre) ? '<svg viewBox="0 0 24 24"><rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M10.5 18.5h3"/></svg>' : '<svg viewBox="0 0 24 24"><rect x="3" y="4.5" width="18" height="12.5" rx="2"/><path d="M8.5 20.5h7M12 17v3.5"/></svg>'}</span>
        <span class="nav-texto"><b>${escH(n.nombre || T.navegador)}</b><small>${n.este ? T.este : T.visto(relativo(n.visto))}</small></span>
        ${n.este ? '' : `<button class="boton pequeno" type="button" data-cerrar-otro="${escH(n.id)}">${T.cerrarSesion}</button>`}</li>`).join('');
      return `${aviso()}
        <section class="caja-cuenta">
          <div class="quien"><span class="avatar-cuenta" aria-hidden="true">${escH((correo[0] || '?').toUpperCase())}</span>
            <div><p class="correo-cuenta">${escH(correo)}</p>
            <p class="plan-cuenta-linea"><span class="insignia-plan${pro ? ' pro' : ''}">${pro ? 'PRO' : T.gratis}</span>${pro ? (datos.plan === 'mensual' ? T.proMensualTxt(fechaLarga(datos.fin || datos.hasta), datos.renueva !== false) : T.proSiempreTxt) : ''}</p></div></div>
          ${plan}
        </section>
        ${datos.dueno ? '<section class="caja-cuenta" data-a-panel><h2>Tu panel</h2><p>Ventas, baneos, uso, clips y tienda. Solo lo ves tú.</p><a class="boton primario" href="/panel/">Abrir el panel</a></section>' : ''}
        ${datos.control ? vistaControl(datos.control) : ''}
        <section class="caja-cuenta">
          <h2>${T.extension}</h2>
          <p>${conExtension ? T.extSi : T.extNo}</p>
          ${conExtension ? `<a class="boton primario" href="https://ome.tv/" target="_blank" rel="noopener">${T.abrir}</a>` : `<a class="boton primario" href="/${es ? '#instalar' : 'en/#install'}">${T.instalar}</a>`}
        </section>
        <section class="caja-cuenta">
          <h2>${T.navegadores}</h2>
          <ul class="navegadores">${lista}</ul>
          <p class="consejo">${T.maxNav}</p>
        </section>
        <section class="caja-cuenta">
          <h2>${T.avisos}</h2>
          <label class="casilla"><input type="checkbox" data-avisame ${datos.avisame ? 'checked' : ''}><span>${T.avisame}</span></label>
          <p class="consejo">${T.avisameTxt}</p>
        </section>
        <button class="boton ancho-total salir-cuenta" type="button" data-salir>${T.salir}</button>`;
    }
    window.addEventListener('squadmeet:oferta', () => { if (fase === 'dentro') render(); });   // se ha acabado la oferta
    function render() {
      const err = error ? `<p class="error" role="alert">${escH(error)}</p>` : '';
      let html;
      if (fase === 'cargando') html = '<p class="cargando-cuenta"><span class="girando" aria-hidden="true"></span></p>';
      else if (fase === 'dentro') html = vistaDentro();
      else if (fase === 'pagando') html = aviso();
      else if (fase === 'boton') {
        html = `<section class="caja-cuenta estrecha">
          <h2>${T.entrarComo}</h2>
          <p class="correo-grande">${escH(recibido)}</p>
          <p>${T.entrarAquiTexto}</p>${err}
          <button class="boton primario ancho-total" type="button" data-confirmar ${ocupado ? 'disabled' : ''}>${ocupado ? T.comprobando : T.entrarAqui}</button>
        </section>`;
      } else if (fase === 'codigo') {
        const espera = Math.max(0, 30 - Math.floor((Date.now() - enviadoEn) / 1000));
        html = `<section class="caja-cuenta estrecha">
          <h2>${T.miraCorreo}</h2>
          <p>${T.codigoEnviado(escH(pedido))}</p>
          <form class="formulario-pro" data-form="codigo" novalidate>
            <label for="cuenta-codigo">${T.codigo}</label>
            <input id="cuenta-codigo" class="campo-codigo" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="000000" spellcheck="false">
            ${err}
            <button class="boton primario ancho-total" type="submit" ${ocupado ? 'disabled' : ''}>${ocupado ? T.comprobando : T.entrarBoton}</button>
          </form>
          <p class="consejo">${T.noLlega} <button class="boton-enlace" type="button" data-reenviar ${espera ? 'disabled' : ''}>${espera ? T.reenviarEn(espera) : T.reenviar}</button>.</p>
          <p class="consejo"><button class="boton-enlace" type="button" data-otro-correo>${T.otroCorreo}</button></p>
        </section>`;
      } else {
        html = `${aviso()}<section class="caja-cuenta estrecha">
          <h2>${T.entraTitulo}</h2>
          <p>${T.entraTexto}</p>
          ${conGoogle && !puertas.actual() ? `<a class="boton google ancho-total" href="${puertas.base()}google?l=${es ? 'es' : 'en'}"><svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#ffc107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#ff3d00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4caf50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976d2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>${T.google}</a>
            <p class="separador"><span>${T.oCorreo}</span></p>` : ''}
          <form class="formulario-pro" data-form="correo" novalidate>
            <label for="cuenta-correo">${T.correo}</label>
            <input id="cuenta-correo" type="email" inputmode="email" autocomplete="email" required value="${escH(pedido || correoActual())}" placeholder="tucorreo@ejemplo.com">
            ${err}
            <button class="boton primario ancho-total" type="submit" ${ocupado ? 'disabled' : ''}>${ocupado ? T.enviando : T.mandarCodigo}</button>
          </form>
          <p class="consejo">${T.sinCuenta}</p>
        </section>`;
      }
      // Lo escrito en el código no se pierde al repintar.
      const escrito = (app.querySelector('#cuenta-codigo') || {}).value || '';
      const teniaFoco = document.activeElement && document.activeElement.id;
      app.innerHTML = html;
      const campo = app.querySelector('#cuenta-codigo');
      if (campo) { campo.value = escrito; if (!escrito || teniaFoco === 'cuenta-codigo') campo.focus(); }
    }
    async function cargar() {
      if (!correoActual()) {
        fase = 'fuera';
        render();
        // La vuelta de Google solo está dada de alta en la primera puerta: si está cortada, se entra con el código.
        if (conGoogle && await puertas.comprobar() && fase === 'fuera') render();
        return;
      }
      const d = await api('cuenta');
      if (d.cuenta) { datos = d; fase = 'dentro'; }
      // Vuelve de pagar su primera compra y el aviso de Whop aún no ha llegado: entrará solo al llegar.
      else if (pagado && (d.error === 'red' || (d.pendientes || []).length)) fase = 'pagando';
      else if (fase !== 'codigo') fase = 'fuera';
      if (pagado && (fase === 'dentro' || fase === 'pagando') && !d.pro) esperarPago();
      if (pagado && fase === 'dentro' && d.pro) compraHecha(d.plan);
      render();
    }
    // Whop avisa del pago en unos segundos: se pregunta cada 3 s durante 2 minutos (una sola vez a la vez).
    function esperarPago() {
      if (sondeoPago) return;
      if (!esperaPago || Date.now() > esperaPago) esperaPago = Date.now() + 2 * 60000;
      sondeoPago = setInterval(async () => {
        const e = await api('cuenta');
        const sigue = fase === 'pagando' && (e.error || (e.pendientes || []).length);
        if (e.cuenta) { datos = e; fase = 'dentro'; }
        if (e.pro || (!e.cuenta && !sigue) || Date.now() > esperaPago) { clearInterval(sondeoPago); sondeoPago = 0; if (!e.cuenta && !sigue) fase = 'fuera'; }
        render();
      }, 3000);
    }
    async function pedirCodigo(correo) {
      if (!ES_CORREO.test(correo)) { error = T.errores.correo; render(); return; }
      ocupado = true; error = ''; render();
      const d = await api('acceder', { correo, idioma: es ? 'es' : 'en' });
      ocupado = false;
      if (d.enviado) { pedido = correo; enviadoEn = Date.now(); fase = 'codigo'; error = ''; }
      else if (d.error === 'despacio' && d.espera && fase !== 'codigo') { pedido = correo; enviadoEn = Date.now() - (30 - Math.min(30, d.espera)) * 1000; fase = 'codigo'; }
      else error = conError(d.error);
      render();
    }
    async function entrarCon(correo, extra) {
      ocupado = true; error = ''; render();
      const d = await api('verificar', { correo, ...extra });
      ocupado = false;
      if (d.cuenta) {
        ponerCorreo(correo);
        guardarEstado(d);
        if (d.pro && conExtension) window.postMessage({ tipo: 'squadmeet:pro' }, location.origin);
        fase = 'cargando';
        await cargar();
      } else { error = conError(d.error); render(); }
    }
    app.addEventListener('submit', (e) => {
      e.preventDefault();
      const f = e.target.dataset.form, campo = e.target.querySelector('input');
      if (f === 'correo') pedirCodigo(campo.value.trim());
      else if (f === 'codigo') {
        const c = campo.value.replace(/\D/g, '');
        if (c.length !== 6) { error = conError('codigo'); render(); return; }
        entrarCon(pedido, { codigo: c });
      }
    });
    app.addEventListener('change', async (e) => {
      if (!e.target.hasAttribute('data-avisame')) return;
      const si = e.target.checked;
      e.target.disabled = true;
      const d = await api('avisame', { si, idioma: es ? 'es' : 'en' });
      // Si no se ha podido guardar, la casilla vuelve a como estaba.
      if (typeof d.avisame === 'boolean') datos.avisame = d.avisame;
      if (datos.control) { const c = await api('cuenta'); if (c.control) datos.control = c.control; }
      render();
      const c = app.querySelector('[data-avisame]');
      if (c) c.focus();
    });
    app.addEventListener('input', (e) => {
      if (e.target.id === 'version-parada') versionParada = e.target.value.trim();
      if (e.target.id !== 'cuenta-codigo') return;
      const c = e.target.value.replace(/\D/g, '');
      if (c.length === 6 && !ocupado) entrarCon(pedido, { codigo: c });
    });
    app.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.orden) {
        orden = { accion: b.dataset.orden, tipo: b.dataset.tipo, pregunta: b.dataset.pregunta }; falloOrden = '';
        render();
        app.querySelector('[data-confirmar-orden]').focus();
      } else if (b.hasAttribute('data-orden-no')) { orden = null; render(); }
      else if (b.hasAttribute('data-orden-si')) mandarOrden();
      else if (b.hasAttribute('data-reenviar')) pedirCodigo(pedido);
      else if (b.hasAttribute('data-otro-correo')) { fase = 'fuera'; error = ''; render(); const c = app.querySelector('#cuenta-correo'); if (c) { c.select(); c.focus(); } }
      else if (b.hasAttribute('data-confirmar')) entrarCon(recibido, { enlace: ticket });
      else if (b.hasAttribute('data-comprobar')) { esperaPago = Date.now() + 30000; esperarPago(); render(); }
      else if (b.dataset.cerrarOtro) { b.disabled = true; await api('cerrar', { otro: b.dataset.cerrarOtro }); await cargar(); }
      else if (b.hasAttribute('data-cancelar') || b.hasAttribute('data-cancelar-no')) {
        cancelacion = b.hasAttribute('data-cancelar') ? 'pregunta' : '';
        render();
        const c = app.querySelector(cancelacion ? '[data-cancelacion]' : '[data-cancelar]');
        if (c) c.focus();
      } else if (b.hasAttribute('data-cancelar-si')) {
        cancelacion = 'enviando';
        render();
        const d = await api('cancelar');
        cancelacion = d.cuenta && !d.cancelable ? 'hecha' : 'fallo';
        await cargar();
        const c = app.querySelector('[data-cancelacion]');
        if (c) c.focus();
      } else if (b.hasAttribute('data-salir')) {
        cancelacion = '';
        b.disabled = true;
        await api('salir');
        ponerCorreo('');
        ponerL(CLAVE_E, '');
        pintarNav();
        datos = {}; pedido = ''; fase = 'fuera'; pagado = false;
        render();
      }
    });
    // Mientras se espera el código: la cuenta del reloj para reenviar.
    setInterval(() => { if (fase === 'codigo' && Date.now() - enviadoEn < 32000) { const b = app.querySelector('[data-reenviar]'); if (b) { const s = Math.max(0, 30 - Math.floor((Date.now() - enviadoEn) / 1000)); b.disabled = s > 0; b.textContent = s ? T.reenviarEn(s) : T.reenviar; } } }, 1000);
    // Si se entra o se sale en otra pestaña (o en ome.tv, con la extensión), esta se pone al día.
    window.addEventListener('storage', (e) => { if (e.key === CLAVE_C || e.key === CLAVE_E) cargar(); });
    alComprar = () => cargar();
    render();
    puente.then(() => {
      if (ticket && recibido) {
        if (h[1] === 'google') entrarCon(recibido, { enlace: ticket });
        else if (recibido === correoActual() && dentro()) cargar();
        else { fase = 'boton'; render(); }
      } else cargar();
    });
  }

  // El enlace de idioma de la cabecera ofrece el del navegador, si la página está en él (sin llevarte solo).
  const enlaceIdioma = document.querySelector('.cabecera .idioma');
  if (enlaceIdioma) {
    for (const l of (navigator.languages || [navigator.language || '']).map((x) => x.slice(0, 2).toLowerCase())) {
      if (l === document.documentElement.lang) break;
      const alt = document.querySelector(`link[rel="alternate"][hreflang="${l}"]`), nombre = document.querySelector(`.lenguas [hreflang="${l}"]`);
      if (!alt || !nombre) continue;
      enlaceIdioma.href = new URL(alt.href).pathname;
      enlaceIdioma.lang = enlaceIdioma.hreflang = l;
      enlaceIdioma.textContent = nombre.textContent;
      break;
    }
  }

  const aviso = document.getElementById('aviso-cookies');
  if (!aviso) return;
  const ID = aviso.dataset.ga;
  const CLAVE = 'squadmeet:cookies';
  const VIGENCIA = 365 * 24 * 3600 * 1000;   // se vuelve a preguntar al cabo de un año

  const leer = () => {
    try {
      const e = JSON.parse(localStorage.getItem(CLAVE));
      return e && Date.now() - e.t < VIGENCIA ? e.v : null;
    } catch { return null; }
  };
  const guardar = (v) => { try { localStorage.setItem(CLAVE, JSON.stringify({ v, t: Date.now() })); } catch {} };

  let cargado = false;
  function cargarAnalitica() {
    if (cargado || !ID) return;
    cargado = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function gtag() { window.dataLayer.push(arguments); };
    window.gtag('js', new Date());
    window.gtag('config', ID);
    const s = document.createElement('script');
    s.async = true;
    s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(ID)}`;
    document.head.appendChild(s);
  }
  // Al retirar el permiso se borran las cookies que haya dejado Google Analytics.
  function borrarCookies() {
    const dominios = [location.hostname, '.' + location.hostname.replace(/^www\./, '')];
    for (const c of document.cookie.split(';')) {
      const nombre = c.split('=')[0].trim();
      if (!/^_ga/.test(nombre)) continue;
      for (const d of dominios) document.cookie = `${nombre}=; Max-Age=0; path=/; domain=${d}`;
      document.cookie = `${nombre}=; Max-Age=0; path=/`;
    }
  }

  const esTienda = (a) => /^(chromewebstore\.google|microsoftedge\.microsoft)\.com$/.test(a.hostname);
  // Invitados que luego van a por SquadMeet (tienda, guía del móvil, favorito o descarga): una vez por navegador.
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || !(esTienda(a) || a.matches('[data-guia]') || /\.zip$|\/(favorito|bookmark|favori|marcaj)\//.test(a.pathname))) return;
    try {
      if (!localStorage.getItem('squadmeet:medido:invitado') || localStorage.getItem('squadmeet:medido:invitado-instala')) return;
      localStorage.setItem('squadmeet:medido:invitado-instala', '1');
    } catch { return; }
    puertas.pedir('medir', { method: 'POST', body: JSON.stringify({ que: 'invitado-instala' }), credentials: 'omit', keepalive: true, headers: { 'content-type': 'text/plain' } }).catch(() => {});
  }, true);

  // Lo mismo con quien llega por el enlace de un creador (creador.js lo deja apuntado en esta pestaña).
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || !(esTienda(a) || a.matches('[data-guia]') || /\.zip$|\/(favorito|bookmark|favori|marcaj)\//.test(a.pathname))) return;
    let creador = '';
    try {
      creador = sessionStorage.getItem('squadmeet:creador');
      if (!creador || localStorage.getItem('squadmeet:medido:creador-instala:' + creador)) return;
      localStorage.setItem('squadmeet:medido:creador-instala:' + creador, '1');
    } catch { return; }
    puertas.pedir('medir', { method: 'POST', body: JSON.stringify({ que: 'creador-instala:' + creador }), credentials: 'omit', keepalive: true, headers: { 'content-type': 'text/plain' } }).catch(() => {});
  }, true);

  // Lo que se hace en la web (Google Analytics, y solo si se ha aceptado): ir a la tienda, empezar la guía y comprar.
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    if (esTienda(a)) medir('clic_tienda');
    else if (a.matches('[data-guia]')) medir('clic_guia_movil');
  }, true);

  function mostrar() {
    aviso.hidden = false;
    aviso.querySelector('[data-cookies="si"]').focus({ preventScroll: true });
  }
  aviso.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cookies]');
    if (!b) return;
    const antes = leer();
    guardar(b.dataset.cookies);
    aviso.hidden = true;
    if (b.dataset.cookies === 'si') cargarAnalitica();
    else if (antes === 'si') { borrarCookies(); location.reload(); }
  });
  for (const b of document.querySelectorAll('[data-cookies="abrir"]')) b.addEventListener('click', mostrar);

  const eleccion = leer();
  if (eleccion === 'si') cargarAnalitica();
  else if (eleccion === null) aviso.hidden = false;
})();
