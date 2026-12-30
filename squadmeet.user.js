// ==UserScript==
// @name         SquadMeet
// @version      1.7.0.11
// @description  Ome.tv con hasta 3 amigos a la vez · Ome.tv with up to 3 friends at once
// @namespace    https://squadmeet.app/
// @homepageURL  https://squadmeet.app/
// @icon         https://squadmeet.app/icono.png
// @match        https://ome.tv/*
// @match        https://*.ome.tv/*
// @run-at       document-start
// @inject-into  page
// @grant        none
// @noframes
// @updateURL    https://squadmeet.app/squadmeet.user.js
// @downloadURL  https://squadmeet.app/squadmeet.user.js
// ==/UserScript==

/* SquadMeet 1.7.0 · https://squadmeet.app/ */
(function () {
'use strict';
// SquadMeet — señalización compartida por el anfitrión (squad.js) y los invitados (unirse/).
// Nuestro servidor (senal/worker.js) solo hace de cartero: reenvía OFFER/ANSWER/CANDIDATE entre ids
// dentro de la sala del grupo, que se llama como el id del anfitrión. Habla el protocolo de PeerJS y
// nuestros datos viajan en `metadata`. El vídeo y el audio nunca pasan por él: van directos entre
// navegadores.
//
// De reserva está el servidor público de PeerJS. En España, durante los partidos de LaLiga, algunas
// operadoras bloquean IPs de Cloudflare, que es donde está el nuestro; el de PeerJS va por otras. El
// anfitrión está siempre en los dos; cada amigo usa el primero que le responde y, si allí no encuentra
// al anfitrión, prueba el otro. El anfitrión contesta por el mismo por el que le llegó cada amigo.

const SQUAD_ICE = [{"urls":["stun:stun.l.google.com:19302","stun:stun1.l.google.com:19302"]}];

const SquadSenal = (() => {
  const PRINCIPAL = 'wss://senal.squadmeet.app/sala/';
  const RESERVA = 'wss://0.peerjs.com:443/peerjs?key=peerjs&version=1.5.5';
  const SERVIDORES = [
    (sala, id, token) => `${PRINCIPAL}${encodeURIComponent(sala)}?id=${encodeURIComponent(id)}&token=${token}`,
    (sala, id, token) => `${RESERVA}&id=${encodeURIComponent(id)}&token=${token}`,
  ];
  const LATIDO_MS = 5000;

  function aleatorio(n) {
    const letras = 'abcdefghijkmnpqrstuvwxyz23456789';
    let s = '';
    for (const b of crypto.getRandomValues(new Uint8Array(n))) s += letras[b % letras.length];
    return s;
  }

  // Conexión con un servidor. Si se corta, vuelve a entrar con el mismo id y token.
  // alEstado recibe 'conectando' | 'abierto' | 'id-ocupado' | 'error'.
  class Buzon {
    constructor({ url, sala, id, token, alMensaje, alEstado }) {
      this.url = url;
      this.sala = sala;
      this.id = id;
      this.token = token;
      this.alMensaje = alMensaje;
      this.alEstado = alEstado || (() => {});
      this.cola = [];
      this.intentos = 0;
      this.cerrado = false;
      this.conectar();
    }

    conectar() {
      if (this.cerrado) return;
      this.alEstado('conectando');
      let ws;
      try { ws = new WebSocket(this.url(this.sala, this.id, this.token)); } catch { return; }
      this.ws = ws;
      ws.onmessage = (e) => {
        let m;
        try { m = JSON.parse(e.data); } catch { return; }
        if (m.type === 'OPEN') {
          this.intentos = 0;
          this.abierto = true;
          this.alEstado('abierto');
          for (const texto of this.cola.splice(0)) ws.send(texto);
        } else if (m.type === 'ID-TAKEN') {
          this.idOcupado = true;
          this.alEstado('id-ocupado');
        } else if (m.type === 'ERROR') {
          this.alEstado('error', m.payload && m.payload.msg);
        } else if (m.type !== 'HEARTBEAT') {
          this.alMensaje(m);
        }
      };
      ws.onclose = () => {
        this.abierto = false;
        clearInterval(this.latido);
        if (this.cerrado || this.idOcupado) return;
        this.alEstado('conectando');
        const espera = Math.min(10000, 1000 * 2 ** this.intentos++);
        this.reintento = setTimeout(() => this.conectar(), espera);
      };
      this.latido = setInterval(() => {
        if (ws.readyState === 1) ws.send('{"type":"HEARTBEAT"}');
      }, LATIDO_MS);
    }

    enviar(type, dst, payload) {
      const texto = JSON.stringify({ type, dst, payload });
      if (this.abierto && this.ws.readyState === 1) this.ws.send(texto);
      else this.cola.push(texto);
    }

    cerrar() {
      this.cerrado = true;
      clearTimeout(this.reintento);
      clearInterval(this.latido);
      if (this.ws) this.ws.close();
    }
  }

  // Un buzón por servidor. Los mensajes que llegan traen `via` (por qué servidor), para contestar por
  // el mismo. alEstado resume los dos: 'abierto' si hay alguno abierto.
  class Cartero {
    constructor({ sala, id, token, alMensaje, alEstado }) {
      this.alEstado = alEstado || (() => {});
      this.estados = SERVIDORES.map(() => 'conectando');
      this.resumen = '';
      this.esperando = [];
      this.buzones = SERVIDORES.map((url, via) => new Buzon({
        url, sala, id, token,
        alMensaje: (m) => { m.via = via; alMensaje(m); },
        alEstado: (estado, extra) => this.cambio(via, estado, extra),
      }));
    }

    cambio(via, estado, extra) {
      this.estados[via] = estado;
      // Que el id esté ocupado solo importa en el nuestro (otra pestaña con el mismo grupo).
      const resumen = this.estados.includes('abierto') ? 'abierto' : this.estados[0] === 'id-ocupado' ? 'id-ocupado' : 'conectando';
      if (resumen === 'abierto') for (const r of this.esperando.splice(0)) r(true);
      if (resumen !== this.resumen || estado === 'error') {
        this.resumen = resumen;
        this.alEstado(estado === 'error' ? 'error' : resumen, extra);
      }
    }

    // El servidor por el que empezar: el primero abierto que no esté en `evitar`.
    preferido(evitar = new Set()) {
      const abierto = this.estados.findIndex((e, i) => e === 'abierto' && !evitar.has(i));
      if (abierto >= 0) return abierto;
      const otro = this.estados.findIndex((e, i) => !evitar.has(i));
      return otro >= 0 ? otro : 0;
    }

    // Espera a que haya algún servidor abierto (como mucho `ms`).
    listo(ms) {
      if (this.estados.includes('abierto')) return Promise.resolve(true);
      return new Promise((r) => { this.esperando.push(r); setTimeout(() => r(false), ms); });
    }

    enviar(type, dst, payload, via = this.preferido()) {
      this.buzones[via].enviar(type, dst, payload);
      return via;
    }

    cerrar() {
      for (const b of this.buzones) b.cerrar();
    }
  }

  // STUN más las credenciales TURN que reparte /turn (una función de Cloudflare). Si no responde (o
  // está bloqueada), se queda en STUN, que basta para casi todas las conexiones.
  const TURN = 'https://squadmeet-73y6k.pages.dev/turn';
  let iceGuardado = null;
  async function servidoresIce() {
    if (iceGuardado && Date.now() - iceGuardado.hora < 3600e3) return iceGuardado.lista;
    let lista = SQUAD_ICE;
    try {
      const r = await fetch(TURN, { signal: AbortSignal.timeout(5000), cache: 'no-store' });
      const { iceServers } = await r.json();
      if (r.ok && Array.isArray(iceServers) && iceServers.length) lista = [...SQUAD_ICE, ...iceServers];
    } catch {}
    iceGuardado = { lista, hora: Date.now() };
    return lista;
  }
  const hayTurn = (lista) => lista.some((s) => [].concat(s.urls).some((u) => /^turns?:/.test(u)));

  // Una RTCPeerConnection con los candidatos ICE "goteados" por el cartero. Guarda los que
  // llegan antes que la descripción remota.
  class Enlace {
    constructor(PC, enviarCandidato, ice = SQUAD_ICE) {
      this.pc = new PC({ iceServers: ice });
      this.pendientes = [];
      this.pc.onicecandidate = (e) => {
        if (!e.candidate || !e.candidate.candidate) return;
        const { candidate, sdpMid, sdpMLineIndex, usernameFragment } = e.candidate;
        const c = { candidate, sdpMid, sdpMLineIndex };
        if (usernameFragment) c.usernameFragment = usernameFragment;
        enviarCandidato(c);
      };
    }

    async ponerRemota(desc) {
      await this.pc.setRemoteDescription(desc);
      for (const c of this.pendientes.splice(0)) await this.pc.addIceCandidate(c).catch(() => {});
    }

    async candidato(c) {
      if (this.pc.remoteDescription) await this.pc.addIceCandidate(c).catch(() => {});
      else this.pendientes.push(c);
    }

    cerrar() {
      try { this.pc.close(); } catch {}
    }
  }

  // Cuerpos de mensaje con la forma que acepta el servidor.
  const paquete = {
    sdp: (desc, cid, metadata) => ({ sdp: { type: desc.type, sdp: desc.sdp }, type: 'media', connectionId: cid, metadata }),
    candidato: (c, cid) => ({ candidate: c, type: 'media', connectionId: cid }),
  };

  // degradacion: 'maintain-resolution' para que, si falta red o CPU, bajen los fps y no la nitidez.
  // Si el navegador no la admite, se aplica el resto igualmente.
  // reduccion: cuánto encoge el navegador la imagen antes de codificarla (1 = tal cual).
  async function limitarVideo(sender, kbps, fps, degradacion, reduccion) {
    const aplicar = async (conDegradacion, conReduccion) => {
      const p = sender.getParameters();
      if (!p.encodings || !p.encodings.length) p.encodings = [{}];
      p.encodings[0].maxBitrate = kbps * 1000;
      if (fps) p.encodings[0].maxFramerate = fps;
      if (conReduccion) p.encodings[0].scaleResolutionDownBy = reduccion;
      if (conDegradacion) p.degradationPreference = degradacion;
      await sender.setParameters(p);
    };
    try { await aplicar(!!degradacion, !!reduccion); } catch {
      try { await aplicar(false, !!reduccion); } catch {
        try { await aplicar(false, false); } catch {}
      }
    }
  }

  return { Cartero, Enlace, paquete, aleatorio, limitarVideo, servidoresIce, hayTurn };
})();

// SquadMeet — núcleo del anfitrión. Corre dentro de ome.tv: la extensión lo inyecta al empezar a
// cargar la página y el marcador del móvil lo añade cuando ya está cargada.
//
// ome.tv pide la cámara con getUserMedia y la envía con RTCPeerConnection. Mientras no hay grupo le
// damos la cámara real sin tocarla. Al crear un grupo cambiamos esas pistas por las de un lienzo que
// junta tu cámara con la de hasta 3 amigos, y por un audio que mezcla vuestros micrófonos. A cada
// amigo le mandamos otro lienzo con el desconocido y el grupo, y un audio con todos menos él.

if (window.__squadmeet) window.__squadmeet.mostrar();
else iniciarSquad();

function iniciarSquad() {
  // La web va fijada al construir: la de producción, o la del servidor de pruebas.
  const SITIO = 'https://squadmeet.app/';
  // En la extensión hay un puente (puente.js) que comparte este navegador con squadmeet.app: lo que se
  // pague en la web vale aquí sin hacer nada. En el favorito y el userscript no lo hay.
  const EN_EXTENSION = '__EXTENSION__' === 'si';
  const VERSION = '1.7.0';
  const MAX_GRATIS = 3, MAX_PRO = 5;  // amigos por grupo: gratis y con Pro
  const API = 'https://senal.squadmeet.app/api/';
  // «Continuar con Google» (solo con la extensión: el inicio de sesión acaba en squadmeet.app y el puente
  // lo trae aquí). Sale si al construir hay Google configurado.
  const GOOGLE = '' === 'si';
  const FPS = 24;
  const FPS_VISOR = 24;
  const KBPS_VISOR = 2500;
  const CLAVE_GRUPO = 'squadmeet:grupo';
  const CLAVE_POS = 'squadmeet:pos';
  const CLAVE_ESPEJO = 'squadmeet:espejo';
  const COLORES = ['#ffd43b', '#ff6b57', '#5b8cff', '#2fd38a', '#c9b6ff', '#ff9ec7'];
  const VIDEO_DEF = { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24, max: 30 } };
  const AUDIO_DEF = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

  // El panel sale en el idioma del navegador. Lo que ve cada amigo en su lienzo (los nombres, «Esperando
  // a que conectéis…») va en el idioma del suyo, que nos dice al entrar.
  const TEXTOS = {
    es: {
      esperando: 'Cuando tu amigo pulse Iniciar, aquí saldrá la otra persona',
      buscando: 'Buscando a alguien…',
      anfitrion: 'Anfitrión',
      amigo: (i) => `Amigo ${i}`,
      tuAmigo: 'Tu amigo',
      yaHablabas: 'Ya estabas hablando con alguien: pulsa «Siguiente» en Ome.tv para que el próximo os vea a todos.',
      sinPermiso: 'Ome.tv no tiene permiso para usar la cámara y el micrófono. Actívalo en los ajustes de esta web en el navegador y vuelve a pulsar el botón.',
      sinCamara: 'No se ha podido abrir la cámara. Ciérrala en otras apps y vuelve a probar.',
      falloConTurn: (n) => `${n} no ha podido conectar. Que cierre la página y vuelva a abrir el enlace.`,
      falloSinTurn: (n) => `${n} no ha podido conectar: vuestras redes no dejan la conexión directa (pasa mucho con datos móviles). Que pruebe con wifi.`,
      seUne: (n) => `${n} se ha unido`,
      sacado: (n) => `Has sacado a ${n}`,
      sale: (n) => `${n} ha salido`,
      abrir: 'Abrir SquadMeet',
      presentacion: (n) => `Sal en Ome.tv con hasta ${n} amigos a la vez. Ellos solo tienen que abrir un enlace.`,
      escritorio: 'En el móvil, Ome.tv solo deja chatear en la versión de ordenador. Actívala y vuelve a pulsar SquadMeet:',
      escritorioSafari: 'iPhone: toca aA (o ⋯) → «Solicitar sitio web de escritorio», el botón (no los ajustes). Se abrirá ome.tv.',
      escritorioChrome: 'Android: menú ⋮ → «Ver como ordenador».',
      recordarEscritorio: 'Para que Safari recuerde la versión de ordenador: aA (o ⋯) → «Ajustes del sitio web» → «Solicitar sitio web de escritorio».',
      loginSafari: 'Inicia sesión con Facebook: con Google, en Safari, se queda cargando. ¿Sin Facebook? En Ajustes → Apps → Safari, desactiva «Evitar seguimiento entre sitios» y «Bloquear ventanas emergentes» y recarga.',
      favoritoListo: '✓ El favorito funciona.',
      favoritoSiguiente: 'Ahora entra en ome.tv en versión de ordenador y púlsalo allí.',
      abrirOme: 'Abrir ome.tv',
      preparando: 'Preparando la cámara…',
      reanudar: 'Reanudar el grupo',
      crearNuevo: 'Crear uno nuevo',
      crear: 'Crear grupo',
      tu: 'Tú',
      silenciado: 'Silenciado',
      enGrupo: 'En el grupo',
      camaraApagada: 'Cámara apagada',
      reconectando: 'Reconectando…',
      entrando: 'Entrando…',
      confirmarSacar: (n) => `Confirmar: sacar a ${n}`,
      sacar: 'Sacar',
      sacarA: (n) => `Sacar a ${n} del grupo`,
      sacarTitulo: 'Sacar del grupo',
      silenciar: 'Silenciar',
      quitarSilencio: 'Quitar silencio',
      silenciarA: (n) => `Silenciar a ${n}`,
      quitarSilencioA: (n) => `Quitar silencio a ${n}`,
      huecos: (n) => (n === 1 ? 'Queda 1 hueco libre' : `Quedan ${n} huecos libres`),
      hueco: 'Hueco libre',
      enlace: 'Enlace para tus amigos',
      conectando: 'Conectando…',
      enlaceGrupo: 'Enlace del grupo',
      copiarEnlace: 'Copiar enlace',
      copiar: 'Copiar',
      compartirEnlace: 'Compartir enlace',
      compartir: 'Compartir',
      volumen: 'Volumen de tus amigos',
      seguro: '¿Seguro? Pulsa otra vez',
      terminar: 'Terminar grupo',
      minimizar: 'Minimizar',
      invertir: 'Invertir tu imagen',
      auriculares: 'Usad auriculares para que no haya eco.',
      empezarMovil: 'Ya podéis empezar: minimiza este panel (–) y pulsa Iniciar en Ome.tv.',
      empezarPc: 'Ya podéis empezar: pulsa Iniciar en Ome.tv. Usad auriculares para que no haya eco.',
      cuandoMovil: 'Cuando entren, minimiza este panel (–) y pulsa Iniciar en Ome.tv.',
      cuandoPc: 'Cuando entren, pulsa Iniciar en Ome.tv y el desconocido os verá a todos.',
      invitacionTitulo: 'Únete a mi grupo',
      invitacionTexto: 'Sal conmigo en Ome.tv:',
      ruta: 'unirse', precios: '#precios',
      hazPro: 'Hazte Pro',
      tiempoHoy: 'Tiempo gratis de hoy',
      ganar30: '+30 min: invita por WhatsApp', gana30: '+30 min gratis si invitas a alguien:',
      invitarPor: (red) => `Invitar por ${red}`, copiarMensaje: 'Copiar el mensaje', otraApp: 'Invitar con otra app',
      mensajeCopiado: 'Mensaje copiado. Pégalo donde quieras.', pegaInstagram: 'Mensaje copiado. Pégalo en un chat de Instagram.', pegaMessenger: 'Mensaje copiado. Pégalo en un chat de Messenger.', copiar1: 'Copiar', otra1: 'Otra app',
      mensajeInvitar: 'Prueba SquadMeet: sales en Ome.tv con tus amigos, todos en la misma imagen.',
      ultimoMinuto: 'Queda 1 minuto gratis hoy.',
      clip: 'Grabar un clip de 30 s', clipParar: 'Parar', clipGraba: (n) => `${n} está grabando un clip`, clipGuardado: 'Clip guardado', clipMal: 'No se ha podido grabar el clip.',
      clipEnviando: 'Enviando los clips a tus amigos. No cierres esta página todavía.',
      clipsHoy: 'Vuestros clips de hoy', clipNum: (n) => `Clip ${n}`, clipVer: 'Ver el clip', clipGuardar: 'Guardar', clipBorrar: 'Borrar el clip', cerrar1: 'Cerrar',
      clipNota: 'Guárdalos antes de cerrar esta página. Si los publicas, pide permiso al desconocido y a tus amigos.',
      clipSales: 'Si abres TikTok ahora, tu cámara se para. El clip te espera aquí al terminar.', clipArrastra: 'Vídeo descargado. Arrástralo a la página de TikTok que se ha abierto.',
      escritorioTitulo: 'Que Ome.tv se abra siempre así', hecho1: 'Ya lo he hecho',
      acabaConversacion: 'Se acabó el tiempo gratis de hoy. Terminad esta conversación: al pasar al siguiente, el grupo se pausa.',
      agotadoTitulo: 'Se ha acabado tu tiempo gratis de hoy',
      agotadoTexto: 'Mañana tienes otros 45 minutos. Para seguir ahora, hazte Pro:',
      agotadoTextoPausa: 'Tu grupo está en pausa. Invita a alguien, gana 30 minutos y sigue con los mismos amigos, o hazte Pro. Mañana tienes otros 45 minutos.',
      agotadoTextoExtra: 'Mañana tienes otros 45 minutos. Para seguir ahora, invita a alguien y gana 30 más, o hazte Pro:',
      ofertaLema: 'Precio de Navidad', ofertaSube: 'El 1 de enero sube a 5,99 €', ofertaComprar: 'Comprar por 4,99 €', ofertaMes: '2,49 € al mes', ofertaUnidades: [['día', 'días'], ['hora', 'horas'], ['min', 'min']],
      proSiempre: '4,99 €', proSiempreSub: 'para siempre', proMensual: '2,49 €', proMensualSub: 'al mes',
      ventajasPro: ['Sin límite de tiempo', 'Hasta 5 amigos en el grupo', 'HD para tus amigos', 'Chat del grupo y votos'],
      cancelar: 'Cancelar',
      correoEtiqueta: 'Tu correo (será tu cuenta: úsalo también al pagar)', correoPlaceholder: 'tucorreo@ejemplo.com',
      pagarasCon: (c) => `Pagarás con tu cuenta, <b>${c}</b>.`, entraParaComprar: 'Elige un plan: primero entrarás en tu cuenta (sin contraseñas) y Pro irá con ella.',
      esperandoTitulo: 'Completa el pago en Whop',
      esperandoTexto: (c) => `Termina el pago en la ventana de Whop. En cuanto acabe, Pro se activa solo aquí, en tu cuenta <b>${c}</b>. No cierres ome.tv.`,
      reabrirPago: 'Abrir el pago otra vez',
      otroCorreo: 'Cambiar de correo', yaPro: '¡Ya eres Pro!',
      bienvenidaTexto: 'Pro activado en tu cuenta. Ya tienes:', empezar: 'Empezar',
      bienvenidaNota: (c) => `Tu cuenta es ${c}. En otro navegador o en el móvil, pulsa «Entrar» y escribe este correo.`,
      entrar: 'Entrar', yaTienesCuenta: '¿Ya tienes cuenta? Entrar', entrarTitulo: 'Entra en tu cuenta',
      entrarTexto: 'Sin contraseñas: te mandamos un código de 6 cifras. Si tu cuenta tiene Pro, se activa aquí.',
      google: 'Continuar con Google', oCorreo: 'o con tu correo', mandarCodigo: 'Enviarme un código', mandando: 'Enviando…',
      codigoTitulo: 'Mira tu correo', codigoTexto: (c) => `Escribe el código de 6 cifras que te hemos mandado a <b>${c}</b>.`,
      codigoNota: '¿No llega? Mira en spam.', reenviar: 'Mandarlo otra vez', entrarBoton: 'Entrar', comprobandoCodigo: 'Comprobando…',
      hasEntrado: 'Has entrado en tu cuenta', miCuenta: 'Mi cuenta', salir: 'Salir', cuentaRuta: 'cuenta/',
      proActivo: (p, fin, renueva) => (p !== 'mensual' ? 'Pro para siempre' : `${renueva ? 'Pro mensual · próximo cobro el' : 'Pro hasta el'} ${new Date(fin).toLocaleDateString('es-ES', { day: 'numeric', month: 'long' })}${renueva ? '' : ' (no se renueva)'}`),
      gestionar: 'Gestionar o cancelar', volverSuscribir: 'Volver a suscribirme', mensualNota: 'Se renueva cada mes. Cancelas cuando quieras.',
      errores: {
        correo: 'Escribe bien tu correo.',
        'sin-correo': 'Ahora no podemos mandar correos. Prueba en un rato.', envio: 'No hemos podido mandar el correo. Prueba en un rato.',
        codigo: 'Ese código no es. Revísalo en el correo.', caducado: 'Ese código ya no vale. Pide otro.', usada: 'Esa clave ya está en otra cuenta. Escríbenos si es tuya.',
        despacio: 'Demasiados intentos. Espera un poco.',
        cuenta: 'Entra primero en tu cuenta.', pago: 'No hemos podido abrir el pago. Prueba en un rato.', pronto: 'El pago estará disponible en unas horas. Vuelve a probar más tarde.',
        red: 'No hay conexión con SquadMeet. Prueba en un rato.',
      },
      chat: 'Chat del grupo', escribir: 'Escribe al grupo…', enviar: 'Enviar', chatVacio: 'Solo lo veis vosotros.',
      votos: (n, total) => `${n} de ${total} quieren pasar al siguiente`, sinVotos: 'Nadie ha pedido pasar al siguiente',
    },
    en: {
      esperando: 'When your friend presses Start, the other person will show up here',
      buscando: 'Looking for someone…',
      anfitrion: 'Host',
      amigo: (i) => `Friend ${i}`,
      tuAmigo: 'Your friend',
      yaHablabas: 'You were already talking to someone: press “Next” on Ome.tv so the next person sees all of you.',
      sinPermiso: "Ome.tv isn't allowed to use your camera and microphone. Allow it in your browser's settings for this site and press the button again.",
      sinCamara: "Couldn't open the camera. Close it in other apps and try again.",
      falloConTurn: (n) => `${n} couldn't connect. Ask them to close the page and open the link again.`,
      falloSinTurn: (n) => `${n} couldn't connect: your networks block direct connections (common on mobile data). Ask them to try Wi-Fi.`,
      seUne: (n) => `${n} joined`,
      sacado: (n) => `You removed ${n}`,
      sale: (n) => `${n} left`,
      abrir: 'Open SquadMeet',
      presentacion: (n) => `Go on Ome.tv with up to ${n} friends at once. They just open a link.`,
      escritorio: 'On phones, Ome.tv only lets you chat on the desktop site. Turn it on and press SquadMeet again:',
      escritorioSafari: 'iPhone: tap aA (or ⋯) → “Request Desktop Website”, the button (not the settings). ome.tv will open.',
      escritorioChrome: 'Android: ⋮ menu → “Desktop site”.',
      recordarEscritorio: 'To make Safari remember the desktop site: aA (or ⋯) → “Website Settings” → “Request Desktop Website”.',
      loginSafari: 'Sign in with Facebook: with Google, Safari gets stuck loading. No Facebook? In Settings → Apps → Safari, turn off “Prevent Cross-Site Tracking” and “Block Pop-ups”, then reload.',
      favoritoListo: '✓ The bookmark works.',
      favoritoSiguiente: 'Now open ome.tv as the desktop site and tap it there.',
      abrirOme: 'Open ome.tv',
      preparando: 'Getting the camera ready…',
      reanudar: 'Resume the group',
      crearNuevo: 'Create a new one',
      crear: 'Create group',
      tu: 'You',
      silenciado: 'Muted',
      enGrupo: 'In the group',
      camaraApagada: 'Camera off',
      reconectando: 'Reconnecting…',
      entrando: 'Joining…',
      confirmarSacar: (n) => `Confirm: remove ${n}`,
      sacar: 'Remove',
      sacarA: (n) => `Remove ${n} from the group`,
      sacarTitulo: 'Remove from the group',
      silenciar: 'Mute',
      quitarSilencio: 'Unmute',
      silenciarA: (n) => `Mute ${n}`,
      quitarSilencioA: (n) => `Unmute ${n}`,
      huecos: (n) => (n === 1 ? '1 spot left' : `${n} spots left`),
      hueco: 'Free spot',
      enlace: 'Link for your friends',
      conectando: 'Connecting…',
      enlaceGrupo: 'Group link',
      copiarEnlace: 'Copy link',
      copiar: 'Copy',
      compartirEnlace: 'Share link',
      compartir: 'Share',
      volumen: "Friends' volume",
      seguro: 'Sure? Press again',
      terminar: 'End group',
      minimizar: 'Minimize',
      invertir: 'Mirror your image',
      auriculares: 'Use headphones to avoid echo.',
      empezarMovil: "You're ready: minimize this panel (–) and press Start on Ome.tv.",
      empezarPc: "You're ready: press Start on Ome.tv. Use headphones to avoid echo.",
      cuandoMovil: 'Once they join, minimize this panel (–) and press Start on Ome.tv.',
      cuandoPc: 'Once they join, press Start on Ome.tv and the stranger will see all of you.',
      invitacionTitulo: 'Join my group',
      invitacionTexto: 'Join me on Ome.tv:',
      ruta: 'join', precios: 'en/#pricing',
      hazPro: 'Go Pro',
      tiempoHoy: 'Free time today',
      ganar30: '+30 min: invite on WhatsApp', gana30: '+30 free min if you invite someone:',
      invitarPor: (red) => `Invite on ${red}`, copiarMensaje: 'Copy the message', otraApp: 'Invite with another app',
      mensajeCopiado: 'Message copied. Paste it anywhere.', pegaInstagram: 'Message copied. Paste it in an Instagram chat.', pegaMessenger: 'Message copied. Paste it in a Messenger chat.', copiar1: 'Copy', otra1: 'Other app',
      mensajeInvitar: 'Try SquadMeet: go on Ome.tv with your friends, all in the same picture.',
      ultimoMinuto: '1 free minute left today.',
      clip: 'Record a 30 s clip', clipParar: 'Stop', clipGraba: (n) => `${n} is recording a clip`, clipGuardado: 'Clip saved', clipMal: 'The clip couldn’t be recorded.',
      clipEnviando: 'Sending the clips to your friends. Don’t close this page yet.',
      clipsHoy: 'Your clips today', clipNum: (n) => `Clip ${n}`, clipVer: 'Watch the clip', clipGuardar: 'Save', clipBorrar: 'Delete the clip', cerrar1: 'Close',
      clipNota: 'Save them before you close this page. If you post them, ask the stranger and your friends first.',
      clipSales: 'If you open TikTok now, your camera stops. The clip will be here when you finish.', clipArrastra: 'Video downloaded. Drag it onto the TikTok page that just opened.',
      escritorioTitulo: 'Make Ome.tv always open like this', hecho1: 'I’ve done it',
      acabaConversacion: 'Your free time for today is up. Finish this conversation: when you skip to the next one, the group pauses.',
      agotadoTitulo: 'Your free time for today is up',
      agotadoTexto: 'Tomorrow you get another 45 minutes. To keep going now, go Pro:',
      agotadoTextoPausa: 'Your group is paused. Invite someone, get 30 minutes and carry on with the same friends, or go Pro. Tomorrow you get another 45 minutes.',
      agotadoTextoExtra: 'Tomorrow you get another 45 minutes. To keep going now, invite someone and get 30 more, or go Pro:',
      ofertaLema: 'Christmas price', ofertaSube: 'Goes up to €5.99 on January 1', ofertaComprar: 'Buy for €4.99', ofertaMes: '€2.49 a month', ofertaUnidades: [['day', 'days'], ['hour', 'hours'], ['min', 'min']],
      proSiempre: '€4.99', proSiempreSub: 'forever', proMensual: '€2.49', proMensualSub: 'a month',
      ventajasPro: ['No time limit', 'Up to 5 friends in the group', 'HD for your friends', 'Group chat and voting'],
      cancelar: 'Cancel',
      correoEtiqueta: 'Your email (it becomes your account: pay with it too)', correoPlaceholder: 'you@example.com',
      pagarasCon: (c) => `You’ll pay with your account, <b>${c}</b>.`, entraParaComprar: 'Pick a plan: you’ll sign in to your account first (no passwords) and Pro goes with it.',
      esperandoTitulo: 'Finish paying on Whop',
      esperandoTexto: (c) => `Finish the payment in the Whop window. As soon as it’s done, Pro turns on here by itself, in your account <b>${c}</b>. Don’t close ome.tv.`,
      reabrirPago: 'Open the payment again',
      otroCorreo: 'Use another email', yaPro: 'You’re Pro now!',
      bienvenidaTexto: 'Pro is on in your account. You now have:', empezar: 'Let’s go',
      bienvenidaNota: (c) => `Your account is ${c}. On another browser or your phone, tap “Sign in” and type this email.`,
      entrar: 'Sign in', yaTienesCuenta: 'Have an account? Sign in', entrarTitulo: 'Sign in to your account',
      entrarTexto: 'No passwords: we email you a 6-digit code. If your account has Pro, it turns on here.',
      google: 'Continue with Google', oCorreo: 'or with your email', mandarCodigo: 'Email me a code', mandando: 'Sending…',
      codigoTitulo: 'Check your email', codigoTexto: (c) => `Type the 6-digit code we sent to <b>${c}</b>.`,
      codigoNota: 'Not there? Check spam.', reenviar: 'Send it again', entrarBoton: 'Sign in', comprobandoCodigo: 'Checking…',
      hasEntrado: 'You’re signed in', miCuenta: 'My account', salir: 'Sign out', cuentaRuta: 'en/account/',
      proActivo: (p, fin, renueva) => (p !== 'mensual' ? 'Pro forever' : `${renueva ? 'Pro monthly · next charge on' : 'Pro until'} ${new Date(fin).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}${renueva ? '' : ' (doesn’t renew)'}`),
      gestionar: 'Manage or cancel', volverSuscribir: 'Subscribe again', mensualNota: 'Renews every month. Cancel whenever you like.',
      errores: {
        correo: 'Check your email address.',
        'sin-correo': 'We can’t send emails right now. Try again in a while.', envio: 'We couldn’t send the email. Try again in a while.',
        codigo: 'That code isn’t right. Check the email.', caducado: 'That code no longer works. Ask for another one.', usada: 'That key is already on another account. Write to us if it’s yours.',
        despacio: 'Too many tries. Wait a moment.',
        cuenta: 'Sign in to your account first.', pago: 'We couldn’t open the payment. Try again in a while.', pronto: 'Payments will be available in a few hours. Please try again later.',
        red: 'Can’t reach SquadMeet. Try again in a while.',
      },
      chat: 'Group chat', escribir: 'Write to the group…', enviar: 'Send', chatVacio: 'Only you can see it.',
      votos: (n, total) => `${n} of ${total} want to skip to the next one`, sinVotos: 'No one has asked to skip yet',
    },
  };
  const textosDe = (idioma) => TEXTOS[/^es\b/i.test(idioma || '') ? 'es' : 'en'];
  const t = textosDe(navigator.language);

  const md = navigator.mediaDevices;
  if (!md || !md.getUserMedia || !window.RTCPeerConnection) return;
  const gumNativo = md.getUserMedia.bind(md);
  const PCNativo = window.RTCPeerConnection;
  const tardio = document.readyState !== 'loading';

  const real = { video: null, audio: null };   // tu cámara y tu micro de verdad
  const streamsSitio = new Set();              // MediaStreams que tiene ome.tv
  const pcsSitio = new Set();                  // conexiones de ome.tv (la del desconocido)
  const propias = new WeakSet();               // nuestras conexiones con los amigos
  const nuestras = new WeakSet();              // pistas que no son de ome.tv: lienzos, mezclas, amigos
  const capturadas = new WeakSet();            // pistas que han salido de getUserMedia
  const clonesSitio = new Set();               // copias de nuestras pistas entregadas a ome.tv
  const invitados = new Map();                 // id del amigo → invitado
  let grupo = null;
  let salida = null;
  let mezcla = null;
  let reloj = null;
  let desconocido = { video: null, audio: null, clave: '' };
  let vistoDesconocido = false;                // si en este grupo ya habéis hablado con alguien
  let fundido = { hay: false, desde: 0 };      // cuándo ha aparecido o se ha ido el desconocido
  let espejoYo = false;                        // tu imagen invertida para los demás
  let ligero = false;                          // anfitrión en el móvil: ver «Modo móvil» más abajo
  try { espejoYo = localStorage.getItem(CLAVE_ESPEJO) === '1'; } catch {}
  let preparando = false;
  let error = '';
  let aviso = '';

  // ── Ganchos en las APIs que usa ome.tv ────────────────────────────────────────────────────────

  md.getUserMedia = function getUserMedia(c) { return pedirMedios(c); };

  function registrarPC(pc) {
    if (!propias.has(pc)) pcsSitio.add(pc);
  }
  class PCSitio extends PCNativo {
    constructor(...a) { super(...a); registrarPC(this); }
  }
  window.RTCPeerConnection = PCSitio;
  if ('webkitRTCPeerConnection' in window) window.webkitRTCPeerConnection = PCSitio;
  // Si llegamos tarde (marcador), ome.tv ya puede tener una conexión abierta: la reconocemos en
  // cuanto llama a cualquiera de estos métodos.
  for (const m of ['getStats', 'getSenders', 'getReceivers', 'getTransceivers', 'addIceCandidate', 'setLocalDescription', 'setRemoteDescription', 'addTrack']) {
    const original = PCNativo.prototype[m];
    if (typeof original !== 'function') continue;
    PCNativo.prototype[m] = function (...a) { registrarPC(this); return original.apply(this, a); };
  }
  class PCPropia extends PCNativo {
    constructor(c) { super(c); propias.add(this); }
  }

  async function pedirMedios(c) {
    const quiere = { video: !!(c && c.video), audio: !!(c && c.audio) };
    if (!grupo || (!quiere.video && !quiere.audio)) {
      const s = await gumNativo(c);
      adoptar(s);
      return s;
    }
    await asegurarReal(c);
    const s = new MediaStream();
    if (quiere.video) s.addTrack(clonar(salida.video));
    if (quiere.audio) s.addTrack(clonar(mezcla.pistaSitio));
    streamsSitio.add(s);
    return s;
  }

  function adoptar(s) {
    streamsSitio.add(s);
    for (const t of s.getTracks()) {
      if (nuestras.has(t)) continue;
      capturadas.add(t);
      real[t.kind] = t;
    }
  }

  // Llegamos tarde y ome.tv ya tiene la cámara: la buscamos en su vista previa. Primero por groupId
  // (solo lo tienen las pistas locales); si el navegador no lo da, el vídeo silenciado.
  function adoptarExistente() {
    const candidatos = [...document.querySelectorAll('video')].filter((v) => {
      const s = v.srcObject;
      return s instanceof MediaStream && !deposito.contains(v) && s.getVideoTracks().some((t) => vivo(t) && !nuestras.has(t));
    });
    const elegido = candidatos.find((v) => v.srcObject.getVideoTracks().some(esLocal))
      || (candidatos.filter((v) => v.muted).length === 1 ? candidatos.find((v) => v.muted) : null);
    if (elegido) adoptar(elegido.srcObject);
  }

  // Deja en `real` una cámara y un micro vivos que cumplan lo que pide `c` (o los valores por defecto).
  async function asegurarReal(c) {
    const pedir = {};
    for (const tipo of ['video', 'audio']) {
      const r = c ? c[tipo] : true;
      if (!r) continue;
      if (vivo(real[tipo]) && mismoDispositivo(r, real[tipo])) continue;
      pedir[tipo] = r === true ? (tipo === 'video' ? VIDEO_DEF : AUDIO_DEF) : r;
    }
    if (!pedir.video && !pedir.audio) return;
    const s = await gumNativo(pedir);
    const viejas = [];
    for (const t of s.getTracks()) {
      capturadas.add(t);
      if (real[t.kind] && real[t.kind] !== t) viejas.push(real[t.kind]);
      real[t.kind] = t;
    }
    if (salida) ponerFuente(salida.videoYo, real.video);
    if (mezcla) mezcla.fuente('yo', real.audio);
    // Con grupo, ome.tv solo tiene copias del lienzo: las pistas viejas ya no las usa nadie.
    if (grupo) for (const t of viejas) if (!sitioUsa(t)) t.stop();
  }

  function mismoDispositivo(r, pista) {
    if (!r || r === true) return true;
    const ajustes = pista.getSettings();
    const valor = (x) => (x && typeof x === 'object' ? x.exact || x.ideal : x);
    const id = valor(r.deviceId);
    if (id && typeof id === 'string' && id !== ajustes.deviceId) return false;
    const cara = valor(r.facingMode);
    if (cara && typeof cara === 'string' && ajustes.facingMode && cara !== ajustes.facingMode) return false;
    return true;
  }

  const vivo = (t) => !!t && t.readyState === 'live';
  // Ojo: Chrome también da deviceId a las pistas remotas; groupId solo lo tienen las locales.
  const esLocal = (t) => {
    if (capturadas.has(t)) return true;
    const a = t.getSettings ? t.getSettings() : null;
    return !!(a && a.groupId);
  };
  const sitioUsa = (t) => [...streamsSitio].some((s) => s.getTracks().includes(t));
  function clonar(t) {
    const c = t.clone();
    nuestras.add(c);
    clonesSitio.add(c);
    return c;
  }

  // Cambia lo que envía ome.tv: el grupo (true) o tu cámara tal cual (false). Devuelve cuántas
  // pistas en vuelo se han podido cambiar.
  function convertirSitio(aGrupo) {
    const cambios = new Map();
    const reemplazo = (t) => {
      if (cambios.has(t)) return cambios.get(t);
      let nueva = null;
      if (aGrupo) nueva = clonar(t.kind === 'video' ? salida.video : mezcla.pistaSitio);
      else if (vivo(real[t.kind])) nueva = real[t.kind];
      cambios.set(t, nueva);
      return nueva;
    };
    const hayQueCambiar = (t) => (aGrupo ? !nuestras.has(t) && (t === real[t.kind] || esLocal(t)) : clonesSitio.has(t));
    for (const s of streamsSitio) {
      const pistas = s.getTracks();
      if (!pistas.some(vivo)) { streamsSitio.delete(s); continue; }
      for (const t of pistas) {
        if (!hayQueCambiar(t)) continue;
        const nueva = reemplazo(t);
        s.removeTrack(t);
        if (nueva) s.addTrack(nueva);
      }
    }
    let enVuelo = 0;
    for (const pc of [...pcsSitio]) {
      if (cerrada(pc)) { pcsSitio.delete(pc); continue; }
      for (const sender of pc.getSenders()) {
        if (!sender.track || !hayQueCambiar(sender.track)) continue;
        sender.replaceTrack(reemplazo(sender.track)).catch(() => {});
        enVuelo++;
      }
    }
    // Los <video> de ome.tv que enseñan esos streams se refrescan para coger las pistas nuevas.
    for (const v of document.querySelectorAll('video')) {
      const s = v.srcObject;
      if (!(s instanceof MediaStream) || deposito.contains(v) || !streamsSitio.has(s)) continue;
      v.srcObject = null;
      v.srcObject = s;
      v.play().catch(() => {});
    }
    if (!aGrupo) {
      for (const c of clonesSitio) c.stop();
      clonesSitio.clear();
    }
    return enVuelo;
  }

  const cerrada = (pc) => pc.signalingState === 'closed' || pc.connectionState === 'closed';

  // ── El desconocido ────────────────────────────────────────────────────────────────────────────

  // Lo que dice ome.tv de su hueco del desconocido: 'buscando' (entre una persona y la siguiente),
  // 'parado' (antes de pulsar Iniciar o tras Parar) o '' (hablando, o una web que no lo dice).
  function estadoOme() {
    const remoto = document.getElementById('remote-video');
    const clases = remoto && remoto.parentElement ? String(remoto.parentElement.className) : '';
    // Si a la vez dice que hay conexión o vídeo, manda eso: más vale enseñar al desconocido de más.
    if (/--(connected|can-play)\b/.test(clases)) return '';
    if (/--searching\b/.test(clases)) return 'buscando';
    if (/--stopped\b/.test(clases)) return 'parado';
    return '';
  }

  // El desconocido solo puede venir de una conexión de ome.tv. Ome.tv enseña tu imagen en más
  // <video> (la foto de sus avisos, por ejemplo), y si tomáramos uno de esos por el desconocido,
  // mientras busca a otra persona tus amigos se verían a sí mismos en su hueco.
  function buscarDesconocido() {
    if (estadoOme()) return [];
    for (const pc of [...pcsSitio].reverse()) {
      if (cerrada(pc)) { pcsSitio.delete(pc); continue; }
      const conectada = pc.connectionState === 'connected' || ['connected', 'completed'].includes(pc.iceConnectionState);
      if (!conectada) continue;
      const pistas = pc.getReceivers().map((r) => r.track).filter(vivo);
      // Una pista de vídeo silenciada no recibe imagen: el desconocido se ha ido y ome.tv aún no ha
      // colgado. Mejor el cargador que su último fotograma congelado.
      if (pistas.some((t) => t.kind === 'video' && !t.muted)) return pistas;
    }
    // Plan B, solo mientras no conocemos ninguna conexión (el favorito llega con la llamada en marcha):
    // el <video> donde ome.tv pone al desconocido.
    if (pcsSitio.size) return [];
    const remoto = document.getElementById('remote-video');
    const candidatos = remoto ? [remoto] : [...document.querySelectorAll('video')].filter((v) => !v.muted);
    for (const v of candidatos) {
      const s = v.srcObject;
      if (!(s instanceof MediaStream) || deposito.contains(v) || streamsSitio.has(s)) continue;
      const pistas = s.getTracks().filter((t) => vivo(t) && !nuestras.has(t) && !esLocal(t) && t !== real[t.kind]);
      if (pistas.some((t) => t.kind === 'video' && !t.muted)) return pistas;
    }
    return [];
  }

  function vigilarDesconocido() {
    const pistas = buscarDesconocido();
    const video = pistas.find((t) => t.kind === 'video') || null;
    const audio = pistas.find((t) => t.kind === 'audio') || null;
    const clave = (video ? video.id : '') + '|' + (audio ? audio.id : '');
    if (clave === desconocido.clave) return;
    const habia = !!desconocido.video;
    desconocido = { video, audio, clave };
    if (video) vistoDesconocido = true;
    ponerFuente(medios.desconocido, video);
    // Chrome no deja oír una pista remota en WebAudio si no está también en un elemento de audio.
    medios.desconocidoAudio.srcObject = audio ? new MediaStream([audio]) : null;
    if (audio) medios.desconocidoAudio.play().catch(() => {});
    if (mezcla) mezcla.fuente('desconocido', audio);
    if (habia && video) aviso = '';
    // En el móvil el panel tapa los botones de ome.tv: al empezar a hablar con alguien se recoge.
    if (video && !habia && esMovil()) plegado = true;
    for (const inv of invitados.values()) enviarA(inv, { tipo: 'desconocido', presente: !!video });
    if (votos.size) { votos.clear(); avisarVotos(); }
    // Sin tiempo gratis se deja acabar la conversación; al irse ese desconocido, el grupo se pausa.
    if (cortarAlSiguiente && habia) return pausarPorTiempo();
    pintarPanel();
  }

  // ── Elementos ocultos para dibujar y oír ──────────────────────────────────────────────────────

  const deposito = document.createElement('div');
  deposito.setAttribute('aria-hidden', 'true');
  deposito.style.cssText = 'position:fixed;left:0;bottom:0;width:2px;height:2px;overflow:hidden;opacity:0.01;pointer-events:none;z-index:-1;';

  function elemento(tipo, mudo = true) {
    const el = document.createElement(tipo);
    el.muted = mudo;
    el.autoplay = true;
    el.playsInline = true;
    el.setAttribute('playsinline', '');
    el.style.cssText = 'width:2px;height:2px;';
    deposito.appendChild(el);
    return el;
  }
  const medios = { desconocido: elemento('video'), desconocidoAudio: elemento('audio') };

  function ponerFuente(el, pista) {
    const actual = el.srcObject && el.srcObject.getTracks()[0];
    if (actual === pista || (!actual && !pista)) return;
    el.srcObject = pista ? new MediaStream([pista]) : null;
    if (pista) el.play().catch(() => {});
  }

  // ── Lienzos: lo que ve el desconocido y lo que ven tus amigos ─────────────────────────────────

  // En el móvil, 960 como mucho: menos que dibujar y que codificar, y Ome.tv apenas lo nota.
  function medidas(w, h) {
    const k = Math.min(1, (ligero ? 960 : 1280) / Math.max(w, h));
    return [Math.round((w * k) / 2) * 2, Math.round((h * k) / 2) * 2];
  }

  function crearSalida() {
    const lienzo = document.createElement('canvas');
    const a = real.video ? real.video.getSettings() : {};
    [lienzo.width, lienzo.height] = medidas(a.width || 1280, a.height || 720);
    deposito.appendChild(lienzo);
    const g = lienzo.getContext('2d', { alpha: false });
    suavizar(g);
    g.fillStyle = '#000';
    g.fillRect(0, 0, lienzo.width, lienzo.height);
    const video = lienzo.captureStream(fpsTecho()).getVideoTracks()[0];
    nuestras.add(video);
    // orden: quién va en cada celda (null = el anfitrión), para poner los nombres a los amigos.
    salida = { lienzo, g, video, videoYo: elemento('video'), orden: [null] };
    ponerFuente(salida.videoYo, real.video);
  }

  // Celdas para 1-4 personas. Tú siempre vas primero.
  function distribuir(n, W, H) {
    const w2 = Math.round(W / 2), h2 = Math.round(H / 2);
    if (n <= 1) return [[0, 0, W, H]];
    // Con Pro, hasta 6: 3 + 2 (o 3 + 3) en apaisado y 2 + 2 + 1 (o 2 + 2 + 2) en vertical.
    if (n >= 5) {
      const filas = W >= H ? [3, n - 3] : [2, 2, n - 4];
      const celdas = [];
      filas.forEach((cuantas, f) => {
        const y0 = Math.round((f * H) / filas.length), y1 = Math.round(((f + 1) * H) / filas.length);
        for (let c = 0; c < cuantas; c++) {
          const x0 = Math.round((c * W) / cuantas), x1 = Math.round(((c + 1) * W) / cuantas);
          celdas.push([x0, y0, x1 - x0, y1 - y0]);
        }
      });
      return celdas;
    }
    if (W >= H) {
      if (n === 2) return [[0, 0, w2, H], [w2, 0, W - w2, H]];
      // Tres: dos arriba y una más ancha abajo, en el centro. Ninguna celda es estrecha y alta, que recortaba
      // tanto la cámara que parecía estirada.
      if (n === 3) {
        const h1 = Math.round(H * 0.46), b = Math.round(W * 0.35) * 2;
        return [[0, 0, w2, h1], [w2, 0, W - w2, h1], [Math.round((W - b) / 2), h1, b, H - h1]];
      }
    } else {
      if (n === 2) return [[0, 0, W, h2], [0, h2, W, H - h2]];
      if (n === 3) return [[0, 0, W, h2], [0, h2, w2, H - h2], [w2, h2, W - w2, H - h2]];
    }
    return [[0, 0, w2, h2], [w2, 0, W - w2, h2], [0, h2, w2, H - h2], [w2, h2, W - w2, H - h2]];
  }

  // Rellena la celda recortando lo que sobra. De lado se recorta por igual; de alto, el encuadre se
  // centra donde suele estar la cara (hacia el 40 % de la altura) y no en el medio: así un móvil en
  // vertical metido en una celda ancha no sale con la cabeza cortada.
  const ALTURA_CARA = 0.4;
  // Con `espejo`, la persona sale invertida de izquierda a derecha (como en un espejo).
  function cubrir(g, v, x, y, w, h, espejo) {
    const vw = v.videoWidth, vh = v.videoHeight;
    if (!vw || !vh || v.readyState < 2) return false;
    const k = Math.max(w / vw, h / vh);
    const sw = w / k, sh = h / k;
    const sy = Math.min(vh - sh, Math.max(0, vh * ALTURA_CARA - sh / 2));
    if (espejo) {
      g.save();
      g.translate(x + w, y);
      g.scale(-1, 1);
      g.drawImage(v, (vw - sw) / 2, sy, sw, sh, 0, 0, w, h);
      g.restore();
    } else {
      g.drawImage(v, (vw - sw) / 2, sy, sw, sh, x, y, w, h);
    }
    return true;
  }

  // Silueta para quien tiene la cámara apagada o aún no manda imagen.
  function silueta(g, x, y, w, h) {
    g.fillStyle = '#15151b';
    g.fillRect(x, y, w, h);
    const r = Math.min(w, h) * 0.13, cx = x + w / 2, cy = y + h / 2 - r * 0.5;
    g.fillStyle = '#2b2b35';
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.ellipse(cx, cy + r * 2.3, r * 1.75, r * 1.15, 0, Math.PI, 0);
    g.fill();
  }

  // Quién sale en la imagen: tú y los amigos con la cámara encendida. Quien la apaga deja su sitio a los demás (se
  // le sigue oyendo) y vuelve al encenderla. Si no queda nadie, tu silueta.
  function carasVisibles() {
    const caras = [{ v: salida.videoYo, apagada: !vivo(real.video) || !real.video.enabled, espejo: espejoYo, quien: null }];
    for (const inv of invitados.values()) {
      if (inv.video && inv.estado !== 'conectando') caras.push({ v: inv.video, apagada: !inv.camara, espejo: inv.espejo, quien: inv });
    }
    const vistas = caras.filter((c) => !c.apagada);
    return vistas.length ? vistas : caras.slice(0, 1);
  }
  function pintarCaras(g, caras, x0, y0, W, H) {
    const celdas = distribuir(caras.length, W, H);
    const borde = caras.length > 1 ? 1 : 0;
    g.fillStyle = '#000';
    g.fillRect(x0, y0, W, H);
    caras.forEach((c, i) => {
      const [x, y, w, h] = celdas[i];
      const dentro = [x0 + x + borde, y0 + y + borde, w - 2 * borde, h - 2 * borde];
      if (c.apagada || !cubrir(g, c.v, ...dentro, c.espejo)) silueta(g, ...dentro);
    });
  }

  function pintarSalida() {
    const { lienzo, g, videoYo } = salida;
    // El lienzo sigue a tu cámara: si giras el móvil o cambia su resolución, cambia con ella.
    const vw = videoYo.videoWidth, vh = videoYo.videoHeight;
    if (vw && vh) {
      const [mw, mh] = medidas(vw, vh);
      if (mw !== lienzo.width || mh !== lienzo.height) {
        lienzo.width = mw;
        lienzo.height = mh;
        suavizar(g);
      }
    }
    const W = lienzo.width, H = lienzo.height;
    const caras = carasVisibles();
    salida.orden = caras.map((c) => c.quien);
    pintarCaras(g, caras, 0, 0, W, H);
  }

  // Lo que ven los amigos: el desconocido en grande y, al lado, el grupo tal cual lo ve el desconocido.
  // Es la misma pantalla para todos, así que se dibuja una sola vez por fotograma y se manda a cada uno
  // (una por forma, apaisada o vertical, y por idioma). Antes cada amigo tenía la suya y el móvil del
  // anfitrión no daba abasto. Si a uno no le llega, el navegador la encoge solo para él (regulador).
  const visores = new Map();
  function visorPara(inv) {
    const clave = `${inv.orient}|${inv.t.ruta}|${inv.calma ? 1 : 0}`;
    let visor = visores.get(clave);
    if (!visor) {
      const lienzo = document.createElement('canvas');
      deposito.appendChild(lienzo);
      visor = { clave, lienzo, g: lienzo.getContext('2d', { alpha: false }), orient: inv.orient, t: inv.t, calma: inv.calma, amigos: new Set() };
      pintarVisor(visor, performance.now());
      // Sin contentHint «detail»: Chrome lo trata como compartir pantalla y descarta fotogramas.
      visor.pista = visor.lienzo.captureStream(fpsTecho()).getVideoTracks()[0];
      nuestras.add(visor.pista);
      visores.set(clave, visor);
    }
    visor.amigos.add(inv);
    inv.visor = visor;
    return visor.pista;
  }
  function soltarVisor(inv) {
    const visor = inv.visor;
    inv.visor = null;
    if (!visor || (visor.amigos.delete(inv), visor.amigos.size)) return;
    visores.delete(visor.clave);
    visor.pista.stop();
    visor.lienzo.remove();
  }
  // Al girar el móvil, el amigo pasa a la pantalla de la otra forma (la conexión no cambia).
  function cambiarVisor(inv) {
    soltarVisor(inv);
    const pista = visorPara(inv);
    const sender = inv.enlace.pc.getSenders().find((s) => s.track && s.track.kind === 'video');
    if (sender) sender.replaceTrack(pista).catch(() => {});
  }

  // Al cambiar el tamaño de un lienzo se pierde el ajuste de suavizado.
  function suavizar(g) {
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
  }

  // El desconocido se lleva dos tercios de la pantalla (a la izquierda, o arriba en vertical) y el
  // grupo, el resto. Los huecos son fijos para que la pantalla no salte cada vez que cambia de
  // persona. El grupo es el mismo lienzo que recibe el desconocido, así que lo que ves es exactamente
  // cómo os ve; cada uno lleva su nombre.
  const PARTE_DESCONOCIDO = { h: 0.66, v: 0.66 };
  function pintarVisor(visor, ahora) {
    const { lienzo, g } = visor;
    const k = ESCALAS[techo()];
    const largo = Math.round((1280 * k) / 2) * 2, corto = Math.round((720 * k) / 2) * 2;
    const [W, H] = visor.orient === 'v' ? [corto, largo] : [largo, corto];
    if (lienzo.width !== W || lienzo.height !== H) {
      lienzo.width = W;
      lienzo.height = H;
      suavizar(g);
    }
    const m = Math.round(Math.min(W, H) * 0.012);
    let zd, zg;
    if (visor.orient === 'h') {
      const a = Math.round(W * PARTE_DESCONOCIDO.h);
      zd = [0, 0, a, H];
      zg = [a + m, 0, W - a - m, H];
    } else {
      const a = Math.round(H * PARTE_DESCONOCIDO.v);
      zd = [0, 0, W, a];
      zg = [0, a + m, W, H - a - m];
    }
    g.fillStyle = '#000';
    g.fillRect(0, 0, W, H);
    pintarDesconocido(g, visor, zd, ahora);
    // El grupo entero dentro de su hueco, centrado.
    const L = salida.lienzo;
    const e = Math.min(zg[2] / L.width, zg[3] / L.height);
    const w = Math.round(L.width * e), h = Math.round(L.height * e);
    const x = zg[0] + Math.round((zg[2] - w) / 2), y = zg[1] + Math.round((zg[3] - h) / 2);
    g.drawImage(L, x, y, w, h);
    const celdas = distribuir(salida.orden.length, L.width, L.height);
    salida.orden.forEach((quien, i) => {
      const [cx, cy, cw, ch] = celdas[i];
      etiqueta(g, quien ? nombreDe(quien, visor.t) : visor.t.anfitrion, x + cx * e, y + cy * e, cw * e, ch * e);
    });
  }

  // Como contener, pero acercando hasta un 40 % para llenar más su hueco: recorta un poco por los lados
  // (o por arriba y abajo, centrado en la cara) en vez de dejar bandas negras grandes.
  function encuadrar(g, v, x, y, w, h) {
    const vw = v.videoWidth, vh = v.videoHeight;
    if (!vw || !vh) return;
    const k = Math.min(Math.max(w / vw, h / vh), Math.min(w / vw, h / vh) * 1.4);
    const dw = Math.min(w, vw * k), dh = Math.min(h, vh * k);
    const sw = dw / k, sh = dh / k;
    const sy = Math.min(vh - sh, Math.max(0, vh * ALTURA_CARA - sh / 2));
    g.drawImage(v, (vw - sw) / 2, sy, sw, sh, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  }

  // El hueco del desconocido. Al aparecer, su vídeo entra fundiéndose sobre el cargador; al irse, el
  // cargador entra desde negro. 220 ms con salida rápida: se nota el cambio sin hacer esperar.
  const salir = (x) => 1 - (1 - x) ** 3;
  function pintarDesconocido(g, inv, [x, y, w, h], ahora) {
    const p = salir(Math.min(1, (ahora - fundido.desde) / 220));
    if (!fundido.hay || p < 1) pintarEspera(g, inv, x, y, w, h, ahora, fundido.hay ? 1 : p);
    if (fundido.hay) {
      const v = medios.desconocido;
      g.globalAlpha = p;
      encuadrar(g, v, x, y, w, h);
      g.globalAlpha = 1;
    }
  }

  // Mientras ome.tv busca a la siguiente persona, el cargador de ome.tv: doce puntos en círculo que se
  // van apagando tras uno brillante. Gira a una vuelta por segundo (doce pasos, cada uno dos
  // fotogramas exactos a 24 fps, sin tirones). Si el amigo tiene pedido «menos movimiento», los puntos
  // no giran: solo laten. Antes de pulsar Iniciar no hay nada que esperar, así que solo un aviso quieto.
  function pintarEspera(g, inv, x, y, w, h, ahora, alfa) {
    g.save();
    g.globalAlpha = alfa;
    const cx = x + w / 2, cy = y + h / 2;
    const fondo = g.createRadialGradient(cx, cy, 0, cx, cy, Math.max(w, h) * 0.7);
    fondo.addColorStop(0, '#1a1a23');
    fondo.addColorStop(1, '#0c0c11');
    g.fillStyle = fondo;
    g.fillRect(x, y, w, h);
    const lado = Math.min(w, h);
    const letra = Math.round(Math.max(12, lado * 0.042));
    g.font = `600 ${letra}px system-ui, -apple-system, Segoe UI, Roboto, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const estado = estadoOme();
    if (estado === 'buscando' || (vistoDesconocido && estado !== 'parado')) {
      const r = lado * 0.075, punto = Math.max(2, r * 0.17), cyc = cy - lado * 0.06;
      const paso = Math.floor(ahora / (1000 / 12)) % 12;
      g.fillStyle = '#fff';
      for (let i = 0; i < 12; i++) {
        const edad = (paso - i + 12) % 12;
        const brillo = inv.calma ? 0.35 + 0.25 * Math.sin(ahora / 700) : 1 - (edad / 12) * 0.85;
        g.globalAlpha = alfa * brillo;
        const a = (i / 12) * Math.PI * 2 - Math.PI / 2;
        g.beginPath();
        g.arc(cx + Math.cos(a) * r, cyc + Math.sin(a) * r, punto, 0, Math.PI * 2);
        g.fill();
      }
      g.globalAlpha = alfa;
      g.fillStyle = '#a3a3b1';
      g.fillText(inv.t.buscando, cx, cyc + r + letra * 1.6, w * 0.9);
    } else {
      g.fillStyle = '#8d8d9a';
      g.fillText(inv.t.esperando, cx, cy, w * 0.9);
    }
    g.restore();
  }

  // Nombre en una pastilla abajo a la izquierda (solo en lo que ven los amigos, no el desconocido).
  const pastillas = new Map();
  function etiqueta(g, texto, x, y, w, h) {
    const t = Math.max(14, Math.round(Math.min(w, h) * 0.085));
    const alto = Math.round(t * 1.7), margen = Math.round(t * 0.45);
    const tope = Math.round(w - 2 * margen);
    // La pastilla no cambia de un fotograma a otro: se dibuja una vez y después se copia.
    const clave = `${t}|${tope}|${texto}`;
    let p = pastillas.get(clave);
    if (!p) {
      const letra = `600 ${t}px system-ui, -apple-system, Segoe UI, Roboto, sans-serif`;
      const c = document.createElement('canvas');
      const cg = c.getContext('2d');
      cg.font = letra;
      c.width = Math.max(1, Math.ceil(Math.min(tope, cg.measureText(texto).width + t)));
      c.height = alto;
      cg.font = letra; // al cambiar el tamaño se pierde
      cg.textAlign = 'left';
      cg.textBaseline = 'middle';
      cg.fillStyle = 'rgba(0, 0, 0, 0.55)';
      cg.beginPath();
      if (cg.roundRect) cg.roundRect(0, 0, c.width, alto, alto / 2);
      else cg.rect(0, 0, c.width, alto);
      cg.fill();
      cg.fillStyle = '#fff';
      cg.fillText(texto, t / 2, alto / 2, Math.max(1, c.width - t));
      if (pastillas.size > 60) pastillas.clear();
      pastillas.set(clave, c);
      p = c;
    }
    g.drawImage(p, Math.round(x + margen), Math.round(y + h - alto - margen));
  }

  let msDibujo = 0;
  // Cada tic lleva la hora a la que el Worker lo emitió. Si algo bloquea la página 200 ms, llegan de golpe
  // cuatro o cinco: los que se emitieron antes de empezar el último dibujo son de esa ráfaga y se
  // descartan (dibujarlos todos alarga el atasco). El resto se dibuja, aunque el dibujo anterior tardara
  // más que el periodo: así un dibujo lento no recorta los fps a la mitad. Además se mide el retraso con
  // el que llega cada tic: es lo que se nota como «pillado», venga el bloqueo de donde venga.
  const tics = { recibidos: 0, dibujados: 0, saltados: 0, inicio: 0, lagSuma: 0, lagN: 0 };
  function alTic(e) {
    tics.recibidos++;
    const ahora = Date.now();
    const emitido = e && typeof e.data === 'number' ? e.data : 0;
    if (emitido && emitido < tics.inicio) { tics.saltados++; return; }
    if (emitido) { tics.lagSuma += Math.max(0, ahora - emitido); tics.lagN++; }
    tics.inicio = ahora;
    tics.dibujados++;
    pintar();
  }
  function pintar() {
    if (!salida) return;
    const t0 = performance.now();
    const v = medios.desconocido;
    const hay = !!desconocido.video && v.videoWidth > 0 && v.readyState >= 2;
    if (hay !== fundido.hay) fundido = { hay, desde: t0 };
    pintarSalida();
    for (const visor of visores.values()) pintarVisor(visor, t0);
    const t1 = performance.now();
    if (clip) turnoClip(t0, t1 - t0);
    msDibujo = msDibujo * 0.9 + (t1 - t0) * 0.1;
  }

  // Un Worker marca el ritmo: los temporizadores de la página se frenan si la pestaña queda detrás.
  function crearReloj(fps, alTic) {
    try {
      const codigo = 'let t;onmessage=(e)=>{clearInterval(t);if(e.data>0)t=setInterval(()=>postMessage(Date.now()),e.data)}';
      const url = URL.createObjectURL(new Blob([codigo], { type: 'text/javascript' }));
      const w = new Worker(url);
      URL.revokeObjectURL(url);
      w.onmessage = alTic;
      w.postMessage(1000 / fps);
      return { parar: () => w.terminate(), ritmo: (f) => w.postMessage(1000 / f) };
    } catch {
      // Sin Worker, el retraso de cada tic es lo que se ha pasado de la hora a la que tocaba.
      let cada = 1000 / fps;
      let toca = Date.now() + cada;
      const marca = () => {
        const ahora = Date.now();
        alTic({ data: Math.min(toca, ahora) });
        toca = ahora + cada;
      };
      let t = setInterval(marca, cada);
      return {
        parar: () => clearInterval(t),
        ritmo: (f) => { clearInterval(t); cada = 1000 / f; toca = Date.now() + cada; t = setInterval(marca, cada); },
      };
    }
  }

  // ── Mezcla de audio ───────────────────────────────────────────────────────────────────────────
  // Fuentes: 'yo', 'desconocido' y 'inv:<id>'. Destinos: 'sitio' (lo que oye el desconocido: tú y
  // tus amigos) y 'inv:<id>' (lo que oye cada amigo: todos menos él).

  function crearMezcla() {
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    const fuentes = new Map();
    const destinos = new Map();
    const sitio = ac.createMediaStreamDestination();
    destinos.set('sitio', sitio);

    function conectar() {
      for (const f of fuentes.values()) f.ganancia.disconnect();
      for (const [nf, f] of fuentes) {
        for (const [nd, d] of destinos) {
          if (nd === 'sitio' ? nf !== 'desconocido' : nf !== nd) f.ganancia.connect(d);
        }
      }
    }

    const m = {
      ac,
      pistaSitio: sitio.stream.getAudioTracks()[0],
      fuente(nombre, pista) {
        const vieja = fuentes.get(nombre);
        if (vieja && vieja.pista === pista) return;
        if (vieja) { vieja.nodo.disconnect(); vieja.ganancia.disconnect(); fuentes.delete(nombre); }
        if (vivo(pista)) {
          const nodo = ac.createMediaStreamSource(new MediaStream([pista]));
          const ganancia = ac.createGain();
          ganancia.gain.value = vieja ? vieja.ganancia.gain.value : 1;
          nodo.connect(ganancia);
          fuentes.set(nombre, { nodo, ganancia, pista });
        }
        conectar();
      },
      destino(nombre) {
        if (!destinos.has(nombre)) {
          destinos.set(nombre, ac.createMediaStreamDestination());
          conectar();
        }
        const pista = destinos.get(nombre).stream.getAudioTracks()[0];
        nuestras.add(pista);
        return pista;
      },
      quitarDestino(nombre) {
        const d = destinos.get(nombre);
        if (!d) return;
        destinos.delete(nombre);
        d.stream.getTracks().forEach((t) => t.stop());
        conectar();
      },
      volumen(nombre, v) {
        const f = fuentes.get(nombre);
        if (f) f.ganancia.gain.value = v;
      },
      cerrar() { ac.close().catch(() => {}); },
    };
    nuestras.add(m.pistaSitio);
    return m;
  }

  // Safari y Chrome pueden suspender el audio (en el iPhone, al ir a otra app): cualquier toque lo
  // reanuda, y también se intenta al volver a la página, para que el desconocido no deje de oíros.
  const reanudarAudio = () => { if (mezcla && mezcla.ac.state !== 'running') mezcla.ac.resume().catch(() => {}); };
  for (const ev of ['pointerdown', 'keydown', 'touchend']) window.addEventListener(ev, reanudarAudio, true);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reanudarAudio(); });

  // En el iPhone el volumen de un <audio> no se puede cambiar (siempre está al máximo): ahí el control
  // de volumen no haría nada, así que no se enseña.
  const volumenFunciona = (() => { try { const a = document.createElement('audio'); a.volume = 0.5; return a.volume === 0.5; } catch { return false; } })();

  // ── Clips ─────────────────────────────────────────────────────────────────────────────────────
  // Hasta 30 segundos en vertical: el desconocido arriba, el grupo abajo y, sobre la línea que los separa, una
  // pegatina con squadmeet.app (el centro es lo que TikTok deja libre de botones y texto). Lo empieza o lo para cualquiera del grupo, y a todos les sale quién está grabando. Se graba en
  // este navegador (no se sube a ningún sitio) y pasa a cada amigo por la conexión del grupo. Mientras se habla solo
  // queda una miniatura; los clips esperan al terminar el grupo, con «Guardar» y «TikTok».
  // Ome.tv no recibe nada de esto: ni la pegatina ni los botones van en la imagen que ve el desconocido.
  const CLIP_SEGUNDOS = 30;
  let clip = null, clips = [], clipAbierto = null, clipAviso = '', cerrandoClip = null;
  // En el móvil no se ofrece (Manuel, 29/12): ya junta todas las cámaras. Los amigos tampoco ven el botón si el anfitrión está en el móvil.
  const tipoClip = () => (typeof MediaRecorder === 'undefined' || esMovil() ? '' : ['video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm'].find((x) => MediaRecorder.isTypeSupported(x)) || '');
  // ¿Comprime el vídeo la gráfica? Si le toca al procesador, el clip va más pequeño: a 720×1280 acumulaba retraso (13 s de
  // más al cerrarlo) y se lo quitaba a la llamada. Se pregunta al entrar el primer amigo; mientras no se sepa, pequeño.
  let graficaClip = null;
  function mirarGrafica() {
    if (graficaClip !== null) return;
    graficaClip = false;
    try { VideoEncoder.isConfigSupported({ codec: 'avc1.42E01F', width: 720, height: 1280, bitrate: 2500000, framerate: 24, hardwareAcceleration: 'prefer-hardware' }).then((r) => { graficaClip = !!r.supported; }, () => {}); } catch {}
  }
  const enElGrupo = () => [...invitados.values()].filter((i) => i.estado === 'conectado');
  const quedaClip = () => Math.max(0, Math.ceil(CLIP_SEGUNDOS - (Date.now() - clip.desde) / 1000));
  function avisarClip(que, mas) {
    for (const inv of invitados.values()) if (inv.clips) enviarA(inv, { tipo: 'clip', que, ...(mas ? mas(inv) : {}) });
  }
  // La llamada manda: lo que cuesta el clip no cuenta para bajarle la calidad y, si entre los dos no caben en el tiempo de
  // un fotograma, el que se salta uno de cada dos es el clip. Grabar gasta casi un núcleo entero: con 4 o menos, siempre a la mitad.
  const pocosNucleos = (navigator.hardwareConcurrency || 8) <= 4;
  let clipAMedias = pocosNucleos;
  // Lo que se envía a los amigos, cada 1,5 s. Si grabando baja un 7 % o más dos veces seguidas respecto a lo normal, el clip pasa a la
  // mitad de fotogramas, y así se queda para los siguientes. Adivinarlo por el tipo de ordenador no bastaba: depende de lo que tenga abierto.
  let envioNormal = 0, envioBajo = 0, vigia = null, clipFin = 0;
  function vigilarEnvio() {
    if (vigia) return;
    vigia = setInterval(async () => {
      if (!grupo) { clearInterval(vigia); vigia = null; envioNormal = envioBajo = 0; return; }
      const este = clip, fps = [];
      await Promise.all(enElGrupo().map(async (inv) => {
        const sender = inv.enlace.pc.getSenders().find((s) => s.track && s.track.kind === 'video');
        if (!sender) return;
        let hay = null;
        try { (await sender.getStats()).forEach((s) => { if (s.type === 'outbound-rtp') hay = s.framesSent; }); } catch {}
        const antes = inv.envio, t = performance.now();
        inv.envio = typeof hay === 'number' ? { hay, t } : null;
        if (antes && inv.envio && hay >= antes.hay) fps.push((hay - antes.hay) * 1000 / (t - antes.t));
      }));
      if (!fps.length || este !== clip) return;
      const media = fps.reduce((a, b) => a + b, 0) / fps.length;
      if (!clip) {
        // Lo que se envía justo al acabar un clip todavía no es lo normal.
        if (!cerrandoClip && Date.now() - clipFin > 4000) envioNormal = envioNormal ? envioNormal * 0.7 + media * 0.3 : media;
      } else if (!clipAMedias && envioNormal && Date.now() - clip.desde > 1500) {
        envioBajo = media < envioNormal * 0.93 ? envioBajo + 1 : 0;
        if (envioBajo >= 2) clipAMedias = true;
      }
    }, 1500);
  }
  function turnoClip(ahora, llamada) {
    const cabe = !clipAMedias && llamada + (clip.coste || 0) < (1000 / fpsTecho()) * 0.6;
    if (!cabe && !clip.saltado) { clip.saltado = true; return; }
    clip.saltado = false;
    const t0 = performance.now();
    pintarClip(ahora);
    clip.coste = (clip.coste || 0) * 0.8 + (performance.now() - t0) * 0.2;
  }
  function pintarClip(ahora) {
    const { lienzo, g } = clip, W = lienzo.width, H = lienzo.height;
    const medio = Math.round(H / 2), v = medios.desconocido;
    if (!fundido.hay || !cubrir(g, v, 0, 0, W, medio)) pintarEspera(g, { t, calma: true }, 0, 0, W, medio, ahora, 1);
    // El grupo se copia de la imagen que ya está hecha para el desconocido, persona a persona: volver a dibujar las
    // cámaras costaba tanto que la llamada perdía fotogramas al grabar.
    const L = salida.lienzo, n = salida.orden.length, de = distribuir(n, L.width, L.height), a = distribuir(n, W, H - medio);
    g.fillStyle = '#000';
    g.fillRect(0, medio, W, H - medio);
    a.forEach(([x, y, w, h], i) => {
      const [sx, sy, sw, sh] = de[i], k = Math.max(w / sw, h / sh), cw = w / k, ch = h / k;
      g.drawImage(L, sx + (sw - cw) / 2, sy + Math.min(sh - ch, Math.max(0, sh * ALTURA_CARA - ch / 2)), cw, ch, x, medio + y, w, h);
    });
    clip.pegatina = clip.pegatina || pegatina(H);
    g.drawImage(clip.pegatina, Math.round((W - clip.pegatina.width) / 2), medio - Math.round(clip.pegatina.height / 2));
  }
  // La marca se dibuja una vez y luego solo se copia: el texto es lo más caro de pintar.
  function pegatina(H) {
    const c = document.createElement('canvas'), alto = Math.round(H * 0.07), borde = Math.round(H * 0.005), sombra = borde;
    const fuente = `800 ${Math.round(alto * 0.41)}px system-ui, -apple-system, Segoe UI, Roboto, sans-serif`, lado = Math.round(alto * 0.6);
    let g = c.getContext('2d');
    g.font = fuente;
    const ancho = Math.round(alto * 0.26 + lado + alto * 0.18 + g.measureText('squadmeet.app').width + alto * 0.42);
    c.width = ancho + sombra;
    c.height = alto + sombra;
    g = c.getContext('2d');
    const caja = (x, y, w, h, r, color) => {
      g.fillStyle = color;
      g.beginPath();
      if (g.roundRect) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h);
      g.fill();
    };
    caja(sombra, sombra, ancho, alto, alto / 2, '#141210');
    caja(0, 0, ancho, alto, alto / 2, '#141210');
    caja(borde, borde, ancho - 2 * borde, alto - 2 * borde, alto / 2 - borde, '#fff6e5');
    const x = Math.round(alto * 0.26), y = Math.round((alto - lado) / 2), p = lado / 32;
    caja(x, y, lado, lado, 9 * p, '#141210');
    ['#ffd43b', '#ff6b57', '#5b8cff', '#2fd38a'].forEach((color, i) => caja(x + (i % 2 ? 17 : 6.5) * p, y + (i > 1 ? 17 : 6.5) * p, 8.5 * p, 8.5 * p, 2.4 * p, color));
    g.font = fuente;
    g.textBaseline = 'middle';
    g.fillStyle = '#141210';
    g.fillText('squadmeet.app', x + lado + Math.round(alto * 0.18), alto / 2 + 1);
    return c;
  }
  // inv: el amigo que lo ha pedido (null si has sido tú).
  function empezarClip(inv) {
    const mime = tipoClip();
    if (clip || !grupo || !salida || !mezcla || !mime || !enElGrupo().length) return;
    const lienzo = document.createElement('canvas');
    // Con el ordenador justo, más pequeño: codificarlo cuesta la mitad y sigue igual de fluido.
    const pequeno = esMovil() || nivelCarga > 1 || !graficaClip;
    [lienzo.width, lienzo.height] = pequeno ? [540, 960] : [720, 1280];
    deposito.appendChild(lienzo);
    const este = { id: Date.now().toString(36), inv, lienzo, g: lienzo.getContext('2d', { alpha: false }), desde: Date.now(), trozos: [] };
    clip = este;
    try {
      pintarClip(performance.now());
      const video = lienzo.captureStream().getVideoTracks()[0], audio = mezcla.destino('clip');
      nuestras.add(video);
      este.grabador = new MediaRecorder(new MediaStream([video, audio]), { mimeType: mime, videoBitsPerSecond: pequeno ? 1500000 : 2500000, audioBitsPerSecond: 96000 });
      este.grabador.ondataavailable = (e) => { if (e.data && e.data.size) este.trozos.push(e.data); };
      este.grabador.onerror = () => pararClip();
      este.grabador.onstop = () => {
        video.stop();
        lienzo.remove();
        if (mezcla) mezcla.quitarDestino('clip');
        const tipo = mime.split(';')[0], blob = new Blob(este.trozos, { type: tipo });
        if (blob.size > 20000) {
          const c = { id: este.id, mini: este.mini, seg: este.seg, blob, archivo: new File([blob], `squadmeet-${este.id}.${tipo === 'video/mp4' ? 'mp4' : 'webm'}`, { type: tipo }) };
          clips.push(c);
          medir('clip');
          // Tope de memoria: se va antes uno ya guardado que uno sin guardar.
          if (clips.length > (esMovil() ? 6 : 12)) clips.splice(Math.max(0, clips.findIndex((x) => x.guardado || x.borrado)), 1);
          for (const a of este.para) {
            a.cola.push(c);
            enviarA(a, { tipo: 'clip', que: 'listo', id: c.id, mini: c.mini, seg: c.seg });
          }
          anunciar(t.clipGuardado);
        } else {
          for (const a of este.para) enviarA(a, { tipo: 'clip', que: 'mal' });
          anunciar(t.clipMal);
        }
        cerrandoClip = null;
        repartirClips();
      };
      este.grabador.start();
    } catch {
      clip = null;
      lienzo.remove();
      mezcla.quitarDestino('clip');
      avisarClip('mal');
      anunciar(t.clipMal);
      return;
    }
    este.reloj = setInterval(() => {
      if (Date.now() - este.desde >= CLIP_SEGUNDOS * 1000) return pararClip();
      if (!este.mini && Date.now() - este.desde > 3000) este.mini = miniatura(este.lienzo);
      for (const el of raiz ? raiz.querySelectorAll('.clip-seg') : []) el.textContent = quedaClip();
    }, 250);
    avisarClip('grabando', (a) => ({ de: inv === a ? null : inv ? nombreDe(inv, a.t) : a.t.anfitrion, seg: CLIP_SEGUNDOS }));
    if (inv) anunciar(t.clipGraba(nombreDe(inv)));
    pintarPanel();
  }
  function miniatura(lienzo) {
    const c = document.createElement('canvas');
    c.width = 108;
    c.height = 192;
    c.getContext('2d').drawImage(lienzo, 0, 0, 108, 192);
    return c.toDataURL('image/jpeg', 0.6);
  }
  function pararClip() {
    if (!clip) return;
    const este = cerrandoClip = clip;
    clip = null;
    clipFin = Date.now();
    envioBajo = 0;
    este.mini = este.mini || miniatura(este.lienzo);
    este.seg = Math.max(1, Math.min(CLIP_SEGUNDOS, Math.round((Date.now() - este.desde) / 1000)));
    este.para = [...invitados.values()].filter((a) => a.clips);
    clearInterval(este.reloj);
    try { este.grabador.stop(); } catch {}
    avisarClip('fin');
    pintarPanel();
  }
  const seComparte = (archivo) => { try { return esMovil() && !!navigator.canShare && navigator.canShare({ files: [archivo] }); } catch { return false; } };
  const compartirClip = (c) => navigator.share({ files: [c.archivo] }).then(() => { c.guardado = true; }, () => {});
  function bajarClip(c) {
    const url = URL.createObjectURL(c.archivo), a = document.createElement('a');
    a.href = url;
    a.download = c.archivo.name;
    a.click();
    c.guardado = true;
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  // En iPhone, el vídeo solo llega a Fotos desde el menú de compartir («Guardar vídeo»).
  function guardarClip(c) {
    if (seComparte(c.archivo) && /Apple/.test(navigator.vendor)) compartirClip(c); else bajarClip(c);
  }
  // En el móvil, el menú de compartir con el vídeo puesto. En el PC, TikTok no deja mandárselo desde otra web: se
  // descarga y se abre su página de subida.
  function subirClip(c) {
    if (seComparte(c.archivo)) return compartirClip(c);
    bajarClip(c);
    window.open('https://www.tiktok.com/tiktokstudio/upload', '_blank', 'noopener');
    clipAviso = t.clipArrastra;
    pintarPanel();
  }
  // Lo que manda la página del amigo. Las antiguas no dicen «puedo» y no se enteran de nada.
  function clipDeInvitado(inv, m) {
    const que = m.que;
    if (que === 'puedo') {
      if (inv.clips || !tipoClip()) return;
      inv.canalClip = inv.enlace.pc.createDataChannel('clip', { negotiated: true, id: 1 });
      inv.canalClip.binaryType = 'arraybuffer';
      inv.clips = true;
      mirarGrafica();
      vigilarEnvio();
      // Si se cortó a mitad de un vídeo, al volver dice cuáles le faltan.
      inv.cola = clips.filter((c) => Array.isArray(m.faltan) && m.faltan.includes(c.id));
      inv.canalClip.onopen = repartirClips;
      repartirClips();
      enviarA(inv, { tipo: 'clip', que: 'puedes' });
      if (clip) enviarA(inv, { tipo: 'clip', que: 'grabando', de: clip.inv ? nombreDe(clip.inv, inv.t) : inv.t.anfitrion, seg: quedaClip() });
    } else if (que === 'grabar') empezarClip(inv);
    else if (que === 'parar') pararClip();
  }
  // Durante la llamada solo va la miniatura. Los vídeos salen al irse cada amigo o al terminar el grupo: por la conexión de
  // la llamada, aun a 20 KB/s, al amigo se le quedaba el vídeo a 1 fotograma por segundo (medido el 28/12 con un solo PC).
  // El ritmo va por el reloj, no por las vueltas: con la pestaña detrás, el navegador frena los temporizadores.
  let repartiendo = false;
  const despidiendo = new Set();
  async function repartirClips() {
    if (repartiendo) return;
    repartiendo = true;
    try {
      for (;;) {
        const inv = [...despidiendo].find((i) => i.cola && i.cola.length && i.canalClip.readyState === 'open');
        if (!inv) break;
        await mandarClip(inv, inv.cola[0]).catch(() => {});
        inv.cola.shift();
      }
    } finally { repartiendo = false; }
  }
  async function mandarClip(inv, c) {
    const canal = inv.canalClip, pc = inv.enlace.pc, datos = await c.blob.arrayBuffer();
    // Por el mismo canal que el vídeo, que va en orden: por el de control adelantaba al final del clip anterior y lo cortaba.
    canal.send(JSON.stringify({ id: c.id, bytes: datos.byteLength, mime: c.blob.type }));
    let i = 0, antes = performance.now(), ultimo = antes;
    while (i < datos.byteLength && canal.readyState === 'open' && pc.connectionState !== 'failed') {
      const ahora = performance.now(), ritmo = grupo ? 250 : 2000; // si los demás siguen en la llamada, sin quitarles la conexión
      if (ahora - ultimo > 60000) break; // no traga: esa conexión está muerta (con 15 s, un ordenador ahogado se quedaba sin su clip)
      let cupo = Math.min(ritmo * 1100, (ahora - antes) * ritmo);
      if (cupo >= 16384) {
        antes = ahora;
        while (cupo > 0 && i < datos.byteLength && canal.bufferedAmount < (grupo ? 65536 : 1000000)) {
          const trozo = datos.slice(i, i + 16384);
          canal.send(trozo);
          i += trozo.byteLength;
          cupo -= trozo.byteLength;
          ultimo = ahora;
        }
      }
      await new Promise((r) => setTimeout(r, 40));
    }
  }
  // Al irse un amigo o terminar el grupo con algún vídeo a medias, la conexión aguanta (sin cámara ni voz) hasta que le
  // llega. La cierra su página al tenerlos todos; aquí, como mucho a los 3 minutos.
  const faltaClip = (inv) => !!inv.clips && (inv.cola.length > 0 || !!(cerrandoClip && cerrandoClip.para.includes(inv)) || inv.canalClip.bufferedAmount > 0);
  function despedirClip(inv) {
    despidiendo.add(inv);
    repartirClips();
    const desde = Date.now(), reloj = setInterval(() => {
      if (inv.control.readyState === 'open' && Date.now() - desde < 180000) return;
      clearInterval(reloj);
      despidiendo.delete(inv);
      inv.cola = [];
      inv.enlace.cerrar();
      pintarPanel();
    }, 500);
  }
  const PUNTO = '<i class="punto" aria-hidden="true"></i>';
  function botonClip() {
    if (!tipoClip() || !enElGrupo().length) return '';
    return clip
      ? `<button class="boton secundario clip grabando" data-accion="clip">${PUNTO}${t.clipParar} · <span class="clip-seg">${quedaClip()}</span></button>`
      : `<button class="boton secundario clip" data-accion="clip">${PUNTO}${t.clip}</button>`;
  }
  // Con el panel recogido, el botón redondo junto a la pastilla (es cuando se está hablando con alguien) y, si hay
  // clips, la miniatura del último, como en la cámara del móvil.
  // El anillo se llena en los 30 segundos (163 es lo que mide su vuelta).
  const vueltaClip = () => (163 * (1 - Math.min(1, (Date.now() - clip.desde) / (CLIP_SEGUNDOS * 1000)))).toFixed(1);
  const anilloClip = () => `<svg viewBox="0 0 60 60" aria-hidden="true"><circle class="aro" cx="30" cy="30" r="26"/>${clip ? `<circle class="lleno" cx="30" cy="30" r="26" style="stroke-dashoffset:${vueltaClip()}"/><rect x="21" y="21" width="18" height="18" rx="4"/>` : '<circle class="rojo" cx="30" cy="30" r="18"/>'}</svg>`;
  const fotoClip = (c, dentro = '') => `<button class="foto-clip" data-accion="clip-ver" data-id="${c.id}" style="background-image:url(${c.mini})" aria-label="${t.clipVer}" title="${t.clipVer}">${dentro}</button>`;
  // La X borra el clip aquí; no se saca de `clips` porque a los amigos aún hay que mandárselo.
  const misClips = () => clips.filter((c) => !c.borrado);
  function clipRecogido() {
    const boton = !grupo || !tipoClip() || !enElGrupo().length ? '' : `<button class="clip-mini ${clip ? 'grabando' : ''}" data-accion="clip" aria-label="${clip ? t.clipParar : t.clip}" title="${clip ? t.clipParar : t.clip}">${anilloClip()}</button>`;
    const mios = misClips();
    return (mios.length ? fotoClip(mios.at(-1), `<b>${mios.length}</b>`) : '') + boton;
  }
  const botonesClip = (c) => `<div class="clip-botones"><button data-accion="clip-guardar" data-id="${c.id}">${t.clipGuardar}</button><button class="tiktok" data-accion="clip-tiktok" data-id="${c.id}">TikTok</button></div>`;
  const nombreClip = (c) => `${t.clipNum(clips.indexOf(c) + 1)} · ${mmss(c.seg)}`;
  const notaClip = () => `<p class="nota">${clipAviso || (!grupo && despidiendo.size ? t.clipEnviando : grupo && esMovil() ? t.clipSales : t.clipNota)}</p>`;
  function listaClips() {
    const mios = misClips();
    if (clipAbierto) return '';
    if (!mios.length) return clips.length && !grupo && despidiendo.size ? `<div class="clips">${notaClip()}</div>` : '';
    return `<div class="clips"><b>${t.clipsHoy}</b><ul>${mios.reverse().map((c) => `<li>${fotoClip(c)}<div><span>${nombreClip(c)}</span>${botonesClip(c)}</div></li>`).join('')}</ul>${notaClip()}</div>`;
  }
  function hojaClip() {
    const c = clips.find((x) => x.id === clipAbierto);
    if (!c) return '';
    return `<div class="clips"><div class="fila"><b>${nombreClip(c)}</b><button class="icono-btn" data-accion="clip-cerrar" aria-label="${grupo ? t.clipBorrar : t.cerrar1}" title="${grupo ? t.clipBorrar : t.cerrar1}">${ICONOS.cerrar}</button></div><div class="clip-video"></div>${botonesClip(c)}${notaClip()}</div>`;
  }
  // El vídeo es siempre el mismo elemento: al repintar el panel sigue por donde iba.
  let videoClip = null;
  function ponerVideoClip() {
    const sitio = raiz.querySelector('.clip-video'), c = clips.find((x) => x.id === clipAbierto);
    if (videoClip && (!sitio || videoClip.clip !== c)) {
      videoClip.pause();
      URL.revokeObjectURL(videoClip.src);
      videoClip.remove();
      videoClip = null;
    }
    if (!sitio || !c || (videoClip && videoClip.parentNode === sitio)) return;
    const seguir = !videoClip || !videoClip.parado;
    if (!videoClip) {
      videoClip = document.createElement('video');
      Object.assign(videoClip, { clip: c, src: URL.createObjectURL(c.blob), muted: true, loop: true, playsInline: true, controls: true });
      const v = videoClip;
      v.onplay = () => { v.parado = false; };
      v.onpause = () => { if (v.isConnected) v.parado = true; };
    }
    sitio.appendChild(videoClip);
    if (seguir) videoClip.play().catch(() => {});
  }

  // ── El grupo ──────────────────────────────────────────────────────────────────────────────────

  function leerGuardado() {
    try { return JSON.parse(sessionStorage.getItem(CLAVE_GRUPO)); } catch { return null; }
  }
  function guardar(g) {
    try { sessionStorage.setItem(CLAVE_GRUPO, JSON.stringify(g ? { id: g.id, token: g.token } : null)); } catch {}
  }

  async function crearGrupo(reanudar) {
    if (grupo || preparando) return;
    preparando = true;
    error = '';
    // El audio hay que crearlo dentro del toque; en iPhone no arranca después de un await.
    mezcla = crearMezcla();
    mezcla.ac.resume().catch(() => {});
    buscarCodecHardware();
    pintarPanel();
    try {
      if (!vivo(real.video)) adoptarExistente();
      await asegurarReal(null);
      ligero = esMovil();
      reiniciarCarga();
      await subirResolucion();
      vistoDesconocido = false;
      crearSalida();
      mezcla.fuente('yo', real.audio);
      reloj = crearReloj(fpsGrupo(), alTic);
      const guardado = reanudar ? leerGuardado() : null;
      grupo = {
        id: guardado ? guardado.id : 'sqm' + SquadSenal.aleatorio(10),
        token: guardado ? guardado.token : SquadSenal.aleatorio(16),
        estado: 'conectando',
        intentosId: 0,
      };
      guardar(grupo);
      grupo.ice = SQUAD_ICE;
      actualizarIce(grupo);
      const enVuelo = convertirSitio(true);
      vigilarDesconocido();
      if (desconocido.video && !enVuelo) aviso = t.yaHablabas;
      abrirCartero();
    } catch (e) {
      error = e && e.name === 'NotAllowedError' ? t.sinPermiso : t.sinCamara;
      deshacerSalida();
      grupo = null;
    } finally {
      preparando = false;
      pintarPanel();
    }
  }

  // Ome.tv puede haber pedido la cámara a poca resolución. Para el grupo la queremos en HD: tu celda
  // es la más grande cuando estáis dos o tres.
  async function subirResolucion() {
    const v = real.video;
    if (!vivo(v) || !v.applyConstraints) return;
    const a = v.getSettings();
    const lado = ligero ? 960 : 1280;
    const mayor = Math.max(a.width || 0, a.height || 0);
    // En el móvil una cámara de más de 1100 px se reduce a 960×540: las celdas son de 480 px como mucho,
    // y reducir 1280 o 1920 px a tan poco cuesta más y sale con peor aliasing.
    if (ligero && mayor > 1100) {
      try { await v.applyConstraints({ width: { ideal: lado }, height: { ideal: 540 }, frameRate: { ideal: fpsTecho(), max: 30 } }); } catch {}
      return;
    }
    if (mayor >= lado) return;
    try { await v.applyConstraints({ width: { ideal: lado }, height: { ideal: ligero ? 540 : 720 }, frameRate: { ideal: fpsTecho(), max: 30 } }); } catch {}
  }

  // Si el navegador corta tu cámara o tu micro (en el iPhone, al salir a otra app), se vuelven a pedir
  // al volver: si no, el grupo seguiría con tu silueta o sin tu voz. Como mucho una vez cada 5 s, por
  // si el permiso está denegado.
  let ultimaRecuperacion = 0;
  function recuperarReal() {
    if (!grupo || preparando || document.visibilityState !== 'visible' || Date.now() - ultimaRecuperacion < 5000) return;
    const pedir = {};
    for (const tipo of ['video', 'audio']) if (real[tipo] && !vivo(real[tipo])) pedir[tipo] = true;
    if (!pedir.video && !pedir.audio) return;
    ultimaRecuperacion = Date.now();
    // En el móvil, la cámara recuperada vuelve a pedirse al límite de 960×540.
    asegurarReal(pedir).then(() => (ligero && pedir.video ? subirResolucion() : null)).catch(() => {});
  }
  document.addEventListener('visibilitychange', recuperarReal);

  function deshacerSalida() {
    if (reloj) reloj.parar();
    reloj = null;
    if (salida) {
      salida.video.stop();
      salida.lienzo.remove();
      salida.videoYo.remove();
    }
    salida = null;
    if (mezcla) mezcla.cerrar();
    mezcla = null;
  }

  // motivo: 'cerrado' (lo has terminado tú) o 'agotado' (se acabó el tiempo gratis); se lo cuenta a los amigos.
  // Por tiempo, el grupo queda en pausa: se conserva su enlace para seguir con él al ganar más tiempo.
  function terminarGrupo(motivo = 'cerrado') {
    if (!grupo) return;
    pararClip();
    for (const inv of [...invitados.values()]) quitarInvitado(inv, motivo);
    votos.clear();
    if (grupo.cartero) grupo.cartero.cerrar();
    convertirSitio(false);
    deshacerSalida();
    grupo = null;
    aviso = '';
    if (motivo === 'agotado') pausado = { desde: Date.now(), extra: plan.extra };
    else { pausado = null; guardar(null); }
    // Si ome.tv no estaba usando la cámara (el grupo se creó antes de pulsar Iniciar), la apagamos.
    for (const tipo of ['video', 'audio']) {
      if (real[tipo] && !sitioUsa(real[tipo])) { real[tipo].stop(); real[tipo] = null; }
    }
    pintarPanel();
  }

  function abrirCartero() {
    const g = grupo;
    g.cartero = new SquadSenal.Cartero({
      sala: g.id,
      id: g.id,
      token: g.token,
      alMensaje: mensajeServidor,
      alEstado: (estado) => {
        if (grupo !== g) return;
        g.estado = estado;
        // El id lo tiene otra pestaña o el servidor aún no ha soltado el de antes: esperamos un poco
        // y, si sigue ocupado, estrenamos otro enlace.
        if (estado === 'id-ocupado') {
          g.cartero.cerrar();
          if (++g.intentosId > 3) {
            g.id = 'sqm' + SquadSenal.aleatorio(10);
            g.token = SquadSenal.aleatorio(16);
            g.intentosId = 0;
            guardar(g);
          }
          setTimeout(() => { if (grupo === g) abrirCartero(); }, 3000);
        }
        pintarPanel();
      },
    });
  }

  // Las credenciales TURN se piden antes de que llegue nadie: cuando llega una oferta hay que crear
  // la conexión al momento o se pierden los primeros candidatos.
  async function actualizarIce(g) {
    const lista = await SquadSenal.servidoresIce();
    if (grupo === g) g.ice = lista;
  }

  function avisarFallo(inv) {
    const nombre = inv.nombre || t.tuAmigo;
    const texto = SquadSenal.hayTurn(grupo ? grupo.ice : []) ? t.falloConTurn(nombre) : t.falloSinTurn(nombre);
    aviso = texto;
    setTimeout(() => { if (aviso === texto) { aviso = ''; pintarPanel(); } }, 30000);
  }

  function mensajeServidor(m) {
    const p = m.payload || {};
    if (m.type === 'OFFER') recibirOferta(m.src, p, m.via);
    else if (m.type === 'CANDIDATE') {
      const inv = invitados.get(m.src);
      if (inv && inv.cid === p.connectionId && p.candidate) inv.enlace.candidato(p.candidate);
    }
  }

  const limpiarNombre = (n) => (typeof n === 'string' ? n.replace(/\s+/g, ' ').trim().slice(0, 20) : '');

  // via: por qué servidor ha llegado (el nuestro o el de reserva); se le contesta siempre por ahí.
  async function recibirOferta(src, p, via) {
    const meta = p.metadata || {};
    if (!grupo || meta.app !== 'squadmeet' || !p.sdp || !p.connectionId) return;
    const previo = invitados.get(src);
    if (previo) {
      // Si vuelve a llamar sin haber llegado a conectar, el intento anterior ha fallado.
      if (previo.estado === 'conectando') avisarFallo(previo);
      quitarInvitado(previo, null);
    }
    if (invitados.size >= maxInvitados() || sinTiempo()) {
      grupo.cartero.enviar('ANSWER', src, SquadSenal.paquete.sdp({ type: 'answer', sdp: p.sdp.sdp }, p.connectionId, sinTiempo() ? { rechazo: 'agotado', pausa: !plan.extra } : { rechazo: 'lleno' }), via);
      return;
    }
    const inv = {
      id: src,
      cid: p.connectionId,
      via,
      nombre: limpiarNombre(meta.nombre),
      orient: meta.orientacion === 'h' ? 'h' : 'v',
      t: textosDe(meta.idioma),
      espejo: !!meta.espejo,
      calma: !!meta.calma,
      regulador: { escala: INICIO, bien: 0, mal: 0, necesarias: 5, cambio: 0, subio: false },
      camara: true,
      silenciado: false,
      estado: 'conectando',
      video: null,
      audio: null,
    };
    inv.enlace = new SquadSenal.Enlace(PCPropia, (c) => {
      if (grupo) grupo.cartero.enviar('CANDIDATE', src, SquadSenal.paquete.candidato(c, inv.cid), inv.via);
    }, grupo.ice);
    actualizarIce(grupo);
    const pc = inv.enlace.pc;
    inv.control = pc.createDataChannel('control', { negotiated: true, id: 0 });
    inv.control.onmessage = (e) => mensajeInvitado(inv, e.data);
    inv.control.onopen = () => {
      enviarA(inv, { tipo: 'desconocido', presente: !!desconocido.video });
      enviarA(inv, { tipo: 'plan', pro: plan.pro });
      avisarCalidad();
    };
    inv.control.onclose = () => quitarInvitado(inv, null);
    const envio = new MediaStream([visorPara(inv), mezcla.destino('inv:' + src)]);
    for (const t of envio.getTracks()) pc.addTrack(t, envio);
    pc.ontrack = (e) => recibirPista(inv, e.track);
    pc.onconnectionstatechange = () => estadoInvitado(inv);
    inv.plazo = setTimeout(() => {
      if (inv.estado !== 'conectando') return;
      avisarFallo(inv);
      quitarInvitado(inv, null);
    }, 20000);
    invitados.set(src, inv);
    pintarPanel();
    try {
      await inv.enlace.ponerRemota(p.sdp);
      preferirCodec(pc);
      await pc.setLocalDescription(await pc.createAnswer());
      grupo.cartero.enviar('ANSWER', src, SquadSenal.paquete.sdp(pc.localDescription, inv.cid, { ok: 1, ligero: ligero ? 1 : 0 }), inv.via);
    } catch {
      quitarInvitado(inv, null);
    }
  }

  // Codificar tres vídeos a la vez por software (VP8) se come la CPU y la calidad se hunde. Si el
  // dispositivo codifica algún códec por hardware (H.264 en iPhone/Mac, a menudo VP9 o H.264 en PC),
  // lo ponemos primero: en la respuesta manda nuestro orden.
  let codecHardware = null;
  async function buscarCodecHardware() {
    if (/Apple/.test(navigator.vendor || '')) return (codecHardware = 'video/h264');
    if (!navigator.mediaCapabilities || !navigator.mediaCapabilities.encodingInfo) return;
    for (const tipo of ['video/H264', 'video/VP9']) {
      try {
        const i = await navigator.mediaCapabilities.encodingInfo({ type: 'webrtc', video: { contentType: tipo, width: 1280, height: 720, bitrate: KBPS_VISOR * 1000, framerate: FPS_VISOR } });
        if (i.supported && i.powerEfficient) return (codecHardware = tipo.toLowerCase());
      } catch {}
    }
  }

  function preferirCodec(pc) {
    if (!codecHardware || !window.RTCRtpReceiver || !RTCRtpReceiver.getCapabilities) return;
    const codecs = (RTCRtpReceiver.getCapabilities('video') || {}).codecs || [];
    const primero = codecs.filter((c) => c.mimeType.toLowerCase() === codecHardware);
    if (!primero.length) return;
    const orden = [...primero, ...codecs.filter((c) => c.mimeType.toLowerCase() !== codecHardware)];
    for (const t of pc.getTransceivers()) {
      if (t.receiver.track && t.receiver.track.kind === 'video' && t.setCodecPreferences) {
        try { t.setCodecPreferences(orden); } catch {}
      }
    }
  }

  // Regulador: cada 2 s mira a cuántos fps le sale el vídeo a cada amigo. Si va sobrado 10 s sube un
  // escalón, y si dos veces seguidas no llega (o el procesador no da abasto), baja uno. Todos empiezan
  // en 960×540: en el ordenador se puede subir a 1280×720 y, si no da abasto, bajar a 640×360. Al
  // navegador se le pide que mantenga los fps y baje antes la nitidez: un vídeo a saltos es lo que se
  // nota como lag. Solo en el escalón más bajo puede ceder también fps; si no, un ordenador justo de
  // potencia se satura codificando y se le traba hasta Ome.tv al anfitrión.
  //
  // Modo móvil: con el anfitrión en el móvil todo cuesta más. La subida (datos móviles o el wifi del
  // móvil) no aguanta tres vídeos de 2,5 Mbps, y la CPU y la batería tampoco. A cada amigo se le envía
  // entre 960×540 y 640×360, a 20 fps y la mitad de bitrate, y se les pide que manden su cámara más
  // ligera (el móvil tiene que descodificar tres a la vez).
  const ESCALAS = [1, 0.75, 0.5];
  const INICIO = 1;
  // 1280×720 para tus amigos (HD) es de Pro, y solo en el ordenador.
  const techo = () => (ligero || !plan.pro ? 1 : 0);
  const suelo = () => 2;
  // Con el anfitrión en el móvil, el dibujo se adapta a lo que da el teléfono: si dibujar un fotograma
  // se come más de un tercio del hilo principal (o los tics llegan tarde), baja a 15, 12 o 10 fps antes
  // de que se quede pillado; cuando va sobrado de verdad, sube. Es lo único que no se puede saber de
  // antemano: un móvil de gama alta aguanta 20 fps y uno justo, no.
  const FPS_LIGERO = [20, 15, 12, 10];
  // Qué parte del periodo puede ir en dibujar antes de bajar al nivel siguiente. De 20 a 15 fps vale el
  // 40 % (con la CPU frenada 6×, dibujar es ~0,5 del periodo y bajar a 15 fps reduce el retraso de los
  // tics de 18 a 4 ms; a 4×, ~0,3, y 20 fps se sostienen sin tirones); de ahí para abajo cada escalón
  // gana poco y cuesta 3-5 fps, así que solo se baja con una sobrecarga clara.
  const BAJAR_CON = [0.4, 0.5, 0.6, 1];
  const SUBIR_CON = 0.9; // sube si arriba seguiría un 10 % por debajo del punto en el que volvería a bajar
  let nivelCarga = 0;
  const fpsGrupo = () => (ligero ? FPS_LIGERO[nivelCarga] : FPS);
  const fpsTecho = () => (ligero ? FPS_LIGERO[0] : FPS);
  const kbpsVisor = (escala) => (ligero ? [0, 1100, 700] : [KBPS_VISOR, 1600, 800])[escala];
  const degradacion = (escala) => (escala === suelo() ? 'balanced' : 'maintain-framerate');
  const limitarVisor = (sender, escala) => SquadSenal.limitarVideo(sender, kbpsVisor(escala), ligero ? fpsTecho() : FPS_VISOR, degradacion(escala), ESCALAS[techo()] / ESCALAS[escala]);
  async function regular() {
    for (const inv of invitados.values()) {
      if (inv.estado !== 'conectado' || !inv.visor || Date.now() - inv.conectadoEn < 10000) continue;
      const sender = inv.enlace.pc.getSenders().find((s) => s.track && s.track.kind === 'video');
      if (!sender) continue;
      // Safari no siempre da framesPerSecond ni qualityLimitationReason: los fps se sacan de los
      // fotogramas enviados y, sin motivo de límite, se da por libre.
      let envio = null;
      (await sender.getStats()).forEach((s) => { if (s.type === 'outbound-rtp') envio = s; });
      if (!envio) continue;
      const r = inv.regulador;
      const ahora = Date.now();
      let fps = envio.framesPerSecond;
      if (typeof fps !== 'number') {
        const enviados = envio.framesSent || envio.framesEncoded || 0;
        fps = r.enviados != null ? ((enviados - r.enviados) * 1000) / Math.max(1, ahora - r.medido) : null;
        r.enviados = enviados;
        r.medido = ahora;
        if (fps === null) continue;
      }
      const limite = envio.qualityLimitationReason || 'none';
      const antes = r.escala;
      if (fps < (ligero ? fpsGrupo() * 0.6 : 14) || limite === 'cpu') {
        r.bien = 0;
        if (++r.mal >= 2 && ahora - r.cambio > 4000 && r.escala < suelo()) {
          // Si acabamos de subir y no ha aguantado, la próxima subida espera el doble.
          if (r.subio && ahora - r.cambio < 12000) r.necesarias = Math.min(30, r.necesarias * 2);
          r.escala++;
          r.subio = false;
        }
      } else {
        r.mal = 0;
        if (fps >= (ligero ? fpsGrupo() * 0.9 : 20) && limite === 'none') {
          if (++r.bien >= r.necesarias && r.escala > techo()) {
            r.escala--;
            r.subio = true;
          }
        } else {
          r.bien = 0;
        }
      }
      if (r.escala !== antes) {
        r.cambio = ahora;
        r.bien = r.mal = 0;
        limitarVisor(sender, r.escala);
      }
    }
  }
  setInterval(() => { if (grupo) regular().catch(() => {}); }, 2000);

  // Regulador de carga (solo móvil): cada segundo mira cuánto del periodo se va en dibujar y con cuánto
  // retraso llegan los tics. Dos segundos seguidos apurado (ver BAJAR_CON): baja un nivel. Sube un nivel tras 8 segundos
  // sobrado de verdad a los fps de arriba, y si lo que subió no aguanta, la próxima subida espera el doble.
  const carga = { mal: 0, bien: 0, necesarias: 8, cambio: 0, relajada: 0, gracia: 0, subio: false, lagMs: 0 };
  // Durante unos segundos tras crear el grupo, conectar a un amigo o cambiar de nivel, el retraso de los
  // tics no cuenta: arrancan codificadores y descodificadores y es un pico, no carga sostenida. Con el
  // desconocido no: se salta cada pocos segundos y la gracia sería permanente; su coste se ve en msDibujo.
  function darGracia(ms) { carga.gracia = Math.max(carga.gracia, Date.now() + ms); }
  function reiniciarCarga() {
    nivelCarga = 0;
    msDibujo = 0;
    tics.lagSuma = tics.lagN = 0;
    Object.assign(carga, { mal: 0, bien: 0, necesarias: 8, cambio: 0, relajada: 0, gracia: 0, subio: false, lagMs: 0 });
    darGracia(3000);
  }
  function vigilarCarga() {
    if (!ligero || !grupo || !reloj) return;
    // Con la pestaña en segundo plano (el anfitrión salió a otra app) el parón no es carga.
    if (document.visibilityState !== 'visible') { tics.lagSuma = tics.lagN = 0; carga.mal = carga.bien = 0; return; }
    const ahora = Date.now();
    // Sin ningún tic en el último segundo, la página estuvo bloqueada entero. Los 3 primeros segundos
    // tras crear el grupo o cambiar de nivel el retraso no cuenta: es el arranque (el reloj, la
    // conexión del primer amigo) y no la carga sostenida.
    const enGracia = ahora < carga.gracia;
    const lagBruto = tics.lagN ? tics.lagSuma / tics.lagN : 1000;
    const lag = enGracia ? 0 : lagBruto;
    tics.lagSuma = tics.lagN = 0;
    carga.lagMs = lagBruto;
    // Si lleva un minuto sin cambiar de nivel, la espera para volver a subir se relaja a la mitad.
    if (ahora - Math.max(carga.cambio, carga.relajada) > 60000 && carga.necesarias > 8) {
      carga.necesarias = Math.max(8, carga.necesarias / 2);
      carga.relajada = ahora;
    }
    const periodo = 1000 / fpsGrupo();
    const apurado = msDibujo > periodo * BAJAR_CON[nivelCarga] || lag > periodo * 0.6;
    const cambiar = (n) => {
      nivelCarga = n;
      reloj.ritmo(fpsGrupo());
      carga.cambio = ahora;
      carga.mal = carga.bien = 0;
      darGracia(3000);
    };
    if (apurado) {
      carga.bien = 0;
      if (++carga.mal >= 2 && nivelCarga < FPS_LIGERO.length - 1) {
        if (carga.subio && ahora - carga.cambio < 30000) carga.necesarias = Math.min(64, carga.necesarias * 2);
        carga.subio = false;
        cambiar(nivelCarga + 1);
      }
    } else {
      carga.mal = 0;
      const arriba = FPS_LIGERO[nivelCarga - 1];
      if (nivelCarga > 0 && msDibujo < (1000 / arriba) * BAJAR_CON[nivelCarga - 1] * SUBIR_CON && lag < (1000 / arriba) * 0.2) {
        if (++carga.bien >= carga.necesarias) { carga.subio = true; cambiar(nivelCarga - 1); }
      } else {
        carga.bien = 0;
      }
    }
  }
  setInterval(vigilarCarga, 1000);

  function recibirPista(inv, pista) {
    nuestras.add(pista);
    if (pista.kind === 'video') {
      inv.video = inv.video || elemento('video');
      ponerFuente(inv.video, pista);
    } else {
      // Lo oyes por un <audio> normal para que el navegador cancele el eco de tus altavoces.
      inv.audio = inv.audio || elemento('audio', false);
      inv.audio.srcObject = new MediaStream([pista]);
      inv.audio.volume = volumenAmigos;
      inv.audio.muted = inv.silenciado;
      inv.audio.play().catch(() => {});
      mezcla.fuente('inv:' + inv.id, pista);
      mezcla.volumen('inv:' + inv.id, inv.silenciado ? 0 : 1);
    }
    pintarPanel();
  }

  function estadoInvitado(inv) {
    const estado = inv.enlace.pc.connectionState;
    if (estado === 'connected') {
      if (inv.estado === 'conectando') {
        inv.conectadoEn = Date.now();
        anunciar(t.seUne(nombreDe(inv)));
      }
      inv.estado = 'conectado';
      darGracia(4000);
      clearTimeout(inv.corte);
      const sender = inv.enlace.pc.getSenders().find((s) => s.track && s.track.kind === 'video');
      if (sender) limitarVisor(sender, inv.regulador.escala);
    } else if (estado === 'disconnected') {
      inv.estado = 'reconectando';
      clearTimeout(inv.corte);
      inv.corte = setTimeout(() => quitarInvitado(inv, null), 10000);
    } else if (estado === 'failed' || estado === 'closed') {
      if (estado === 'failed' && inv.estado === 'conectando') avisarFallo(inv);
      quitarInvitado(inv, null);
      return;
    }
    pintarPanel();
  }

  // Lo que manda la cámara de cada amigo. Con el anfitrión en el móvil, ligera (tiene que descodificar a
  // todos). En el ordenador, con un solo amigo su celda es la mitad de la imagen y va en HD; con dos o
  // tres, su celda es un cuarto y con 960×540 basta: menos que descodificar y menos subida para él.
  function avisarCalidad() {
    const nivel = ligero ? 'ligera' : invitados.size >= 2 ? 'media' : 'alta';
    for (const inv of invitados.values()) {
      if (inv.calidad === nivel || !inv.control || inv.control.readyState !== 'open') continue;
      inv.calidad = nivel;
      enviarA(inv, { tipo: 'calidad', nivel });
    }
  }

  function enviarA(inv, msg) {
    try { if (inv.control && inv.control.readyState === 'open') inv.control.send(JSON.stringify(msg)); } catch {}
  }

  function mensajeInvitado(inv, datos) {
    let m;
    try { m = JSON.parse(datos); } catch { return; }
    if (m.tipo === 'chat' && typeof m.texto === 'string') return recibirChat(inv, m.texto);
    if (m.tipo === 'voto') return votar(inv, !!m.si);
    if (m.tipo === 'clip') return clipDeInvitado(inv, m);
    if (m.tipo === 'camara') inv.camara = !!m.activa;
    else if (m.tipo === 'adios') quitarInvitado(inv, null);
    else if (m.tipo === 'espejo') inv.espejo = !!m.activo;
    else if (m.tipo === 'orientacion' && (m.valor === 'v' || m.valor === 'h') && m.valor !== inv.orient) {
      inv.orient = m.valor;
      cambiarVisor(inv);
    }
    pintarPanel();
  }

  // motivo: 'expulsado' | 'cerrado' se le cuenta al amigo; null si se ha ido él.
  function quitarInvitado(inv, motivo) {
    if (invitados.get(inv.id) !== inv) return;
    const nombre = nombreDe(inv), estaba = inv.estado !== 'conectando';
    invitados.delete(inv.id);
    votos.delete(inv.id);
    if (estaba && motivo !== 'cerrado' && motivo !== 'agotado') anunciar(motivo === 'expulsado' ? t.sacado(nombre) : t.sale(nombre));
    // pausa: aún puede ganar los 30 minutos de hoy, así que el amigo espera en vez de irse.
    const sigue = motivo !== 'expulsado' && faltaClip(inv);
    if (motivo) enviarA(inv, motivo === 'agotado' ? { tipo: motivo, pausa: !plan.extra } : { tipo: motivo });
    clearTimeout(inv.corte);
    clearTimeout(inv.plazo);
    inv.control.onclose = null;
    if (sigue) despedirClip(inv); else setTimeout(() => inv.enlace.cerrar(), motivo ? 400 : 0);
    if (inv.video) inv.video.remove();
    if (inv.audio) { inv.audio.srcObject = null; inv.audio.remove(); }
    soltarVisor(inv);
    avisarCalidad();
    if (grupo) avisarVotos();
    if (mezcla) {
      mezcla.fuente('inv:' + inv.id, null);
      mezcla.quitarDestino('inv:' + inv.id);
    }
    pintarPanel();
  }

  let volumenAmigos = 1;
  function cambiarVolumen(v) {
    volumenAmigos = v;
    for (const inv of invitados.values()) if (inv.audio) inv.audio.volume = v;
  }

  function silenciar(inv) {
    inv.silenciado = !inv.silenciado;
    if (inv.audio) inv.audio.muted = inv.silenciado;
    if (mezcla) mezcla.volumen('inv:' + inv.id, inv.silenciado ? 0 : 1);
    pintarPanel();
  }

  setInterval(() => { if (grupo) { vigilarDesconocido(); recuperarReal(); if (document.visibilityState === 'visible') reanudarAudio(); } }, 700);

  // ── Gratis y Pro ───────────────────────────────────────────────────────
  // Cada día hay 45 minutos gratis con amigos conectados, y 30 más al invitar a alguien (por la red que sea). Los cuenta nuestro
  // servidor (senal/api.js) con un identificador al azar de este navegador; si no se le puede llamar (algunas
  // operadoras bloquean Cloudflare durante el fútbol), se sigue contando aquí. Con Pro no hay límite.
  // La cuenta es el correo (sin contraseñas): se entra con un código que llega por correo (o con Google).
  const CLAVE_DISPOSITIVO = 'squadmeet:dispositivo', CLAVE_USO = 'squadmeet:uso', CLAVE_CORREO = 'squadmeet:correo';
  const GRATIS = 45 * 60, EXTRA = 30 * 60;
  // El día cambia a medianoche, hora de España, igual que en el servidor.
  const DIA = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' });
  const hoy = () => DIA.format(new Date());
  let plan = { pendientes: [], pro: false, plan: null, hasta: 0, fin: 0, renueva: true, gestion: '', cuenta: false, dia: hoy(), restantes: GRATIS, limite: GRATIS, extra: false, cada: 120, error: '' };
  try {
    const g = JSON.parse(localStorage.getItem(CLAVE_USO));
    if (g) {
      plan.pro = !!g.pro;
      plan.plan = g.plan || null;
      plan.hasta = g.hasta || 0;
      plan.fin = g.fin || 0;
      plan.renueva = g.renueva !== false;
      plan.gestion = typeof g.gestion === 'string' ? g.gestion : '';
      plan.cuenta = !!g.cuenta;
      if (g.dia === hoy()) Object.assign(plan, { restantes: g.restantes, limite: g.limite, extra: !!g.extra });
    }
  } catch {}
  let gasto = 0;                // segundos contados aquí que el servidor aún no sabe
  let contando = false, ultimoLatido = 0, latiendo = false, avisadoMinuto = false;
  let agotado = false, cortarAlSiguiente = false, muroPorTiempo = false;
  let pausado = null;           // el grupo que se paró al acabarse el tiempo: { desde, extra (ya gastados los 30) }
  const ESPERA_PAUSA = 15 * 60 * 1000;
  // '' normal, 'muro' (hazte Pro, o sin tiempo), 'esperando' (pagando), 'entrar' (correo), 'codigo' (el del
  // correo) o 'bienvenida' (recién hecho Pro)
  let vista = '';
  let correoPedido = '', pedidoEn = 0;  // a qué correo se mandó el código para entrar, y cuándo
  let planPendiente = '';             // el plan que se iba a comprar cuando se pidió entrar
  let planComprado = '';              // el plan cuyo pago de Whop se está esperando
  let mensajeClave = '', comprobando = false;
  let esperandoDesde = 0;       // cuándo se abrió el pago de Whop
  const ESPERA = 30 * 60 * 1000;
  const chat = [];              // últimos mensajes del chat del grupo (Pro)
  const votos = new Set();      // amigos que quieren pasar al siguiente (Pro)
  const maxInvitados = () => (plan.pro ? MAX_PRO : MAX_GRATIS);
  const restantes = () => (plan.pro ? Infinity : Math.max(0, plan.restantes - gasto));
  const sinTiempo = () => !plan.pro && restantes() <= 0;
  const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

  function dispositivo() {
    let d = '';
    try { d = localStorage.getItem(CLAVE_DISPOSITIVO) || ''; } catch {}
    if (!/^[a-z0-9]{16,40}$/.test(d)) {
      d = SquadSenal.aleatorio(24);
      try { localStorage.setItem(CLAVE_DISPOSITIVO, d); } catch {}
    }
    return d;
  }
  const correoGuardado = () => { try { return localStorage.getItem(CLAVE_CORREO) || ''; } catch { return ''; } };
  function guardarPlan() {
    try { localStorage.setItem(CLAVE_USO, JSON.stringify({ pro: plan.pro, plan: plan.plan, hasta: plan.hasta, fin: plan.fin, renueva: plan.renueva, gestion: plan.gestion, cuenta: plan.cuenta, dia: plan.dia, restantes: plan.restantes - gasto, limite: plan.limite, extra: plan.extra })); } catch {}
  }

  // El puente contesta con el dispositivo y el correo del almacén de la extensión (y vuelve a avisar si
  // cambian desde otra pestaña, p. ej. al pagar en la web). Sin extensión, no se espera nada.
  let puenteListo = Promise.resolve();
  if (EN_EXTENSION) {
    let avisar;
    puenteListo = new Promise((res) => { avisar = res; setTimeout(res, 1500); });
    window.addEventListener('message', (e) => {
      if (e.source !== window || !e.data || e.data.tipo !== 'squadmeet:puente') return;
      try {
        if (/^[a-z0-9]{16,40}$/.test(e.data.dispositivo || '')) localStorage.setItem(CLAVE_DISPOSITIVO, e.data.dispositivo);
        if (e.data.correo) localStorage.setItem(CLAVE_CORREO, e.data.correo);
        else localStorage.removeItem(CLAVE_CORREO);
      } catch {}
      avisar();
      if (e.data.motivo === 'cambio') cargarPlan();
    });
    window.postMessage({ tipo: 'squadmeet:puente?' }, location.origin);
  }
  // El correo de la cuenta: aquí y, con la extensión, también en squadmeet.app ('' es haber salido).
  function guardarCorreo(correo) {
    try { if (correo) localStorage.setItem(CLAVE_CORREO, correo); else localStorage.removeItem(CLAVE_CORREO); } catch {}
    if (EN_EXTENSION) window.postMessage({ tipo: 'squadmeet:correo', correo }, location.origin);
  }
  const idioma = /^es\b/i.test(navigator.language || '') ? 'es' : 'en';
  async function llamarApi(ruta, extra = {}) {
    await puenteListo;
    const cuerpo = { dispositivo: dispositivo(), correo: correoGuardado(), ...extra };
    if (!cuerpo.correo) delete cuerpo.correo;
    // text/plain para que el navegador no tenga que preguntar antes (CORS sin petición previa).
    const r = await fetch(API + ruta, { method: 'POST', body: JSON.stringify(cuerpo), credentials: 'omit', headers: { 'content-type': 'text/plain' } });
    const d = await r.json().catch(() => ({}));
    if (typeof d.pro !== 'boolean' || typeof d.restantes !== 'number') throw new Error(d.error || 'red');
    return d;
  }
  // enviados: los segundos de este latido, que el servidor ya ha sumado.
  function aplicar(d, enviados = 0) {
    const eraPro = plan.pro;
    gasto = Math.max(0, gasto - enviados);
    Object.assign(plan, { pendientes: Array.isArray(d.pendientes) ? d.pendientes : [], pro: !!d.pro, plan: d.plan || null, hasta: d.hasta || 0, fin: d.fin || 0, renueva: d.renueva !== false, gestion: typeof d.gestion === 'string' ? d.gestion : '', cuenta: !!d.cuenta, dia: d.dia || hoy(), restantes: d.restantes, limite: d.limite, extra: !!d.extra, cada: d.cada || 120, error: d.error || '' });
    if (restantes() > 60) {
      if (aviso && (aviso === t.ultimoMinuto || aviso === t.acabaConversacion)) aviso = '';
      avisadoMinuto = false;
    }
    if (!sinTiempo()) {
      agotado = cortarAlSiguiente = false;
      // Solo se quita el muro que salió por el tiempo: el de «Hazte Pro» se queda mientras se compra.
      if (muroPorTiempo && vista === 'muro') vista = '';
      muroPorTiempo = false;
    }
    guardarPlan();
    // Pro y sin el pago de ese plan por llegar: quien ya era Pro (y compra otro plan, o se vuelve a suscribir)
    // no pasa a «¡Ya eres Pro!» hasta que el servidor da por hecho el pago nuevo.
    const sigueEsperando = plan.pendientes.some((x) => x === planComprado || x === 'todos');
    if (plan.pro && !sigueEsperando && vista === 'esperando') { vista = 'bienvenida'; anunciar(t.yaPro); }
    // Ha entrado en la cuenta (con el código, o en squadmeet.app con la extensión).
    if (plan.cuenta && (vista === 'entrar' || vista === 'codigo')) { vista = plan.pro && plan.plan === 'siempre' ? 'bienvenida' : planPendiente ? 'muro' : plan.pro ? 'bienvenida' : ''; anunciar(plan.pro ? t.yaPro : t.hasEntrado); }
    if (eraPro !== plan.pro) cambioDePlan();
    seguirTrasPausa();
  }
  // Al ganar los 30 minutos (o hacerse Pro) sigue el grupo que estaba en pausa, con el mismo enlace: los amigos
  // que esperan vuelven solos. Con esta pestaña a la vista (WhatsApp la tapa y en el iPhone la cámara no se
  // abriría) y pronto; pasado un rato no se enciende nada solo y queda el botón «Reanudar el grupo».
  function seguirTrasPausa() {
    if (!pausado || grupo || preparando || document.visibilityState !== 'visible') return;
    if (sinTiempo() || !(plan.pro || (plan.extra && !pausado.extra))) return;
    const reciente = Date.now() - pausado.desde < ESPERA_PAUSA;
    pausado = null;
    if (reciente && leerGuardado()) crearGrupo(true);
  }
  document.addEventListener('visibilitychange', seguirTrasPausa);
  async function cargarPlan() {
    await puenteListo;
    try {
      aplicar(await llamarApi('estado'));
    } catch {}
    pintarPanel();
  }
  async function latido() {
    if (latiendo) return;
    latiendo = true;
    ultimoLatido = Date.now();
    const enviados = gasto;
    try { aplicar(await llamarApi('latido', { segundos: Math.round(enviados) }), enviados); } catch { guardarPlan(); }
    latiendo = false;
  }

  // Cada segundo: se cuenta solo con algún amigo conectado. Al quedar un minuto se avisa a todos, y al
  // llegar a cero se deja acabar la conversación con el desconocido de ahora.
  let ultimoTic = Date.now();
  setInterval(() => {
    const ahora = Date.now(), dt = Math.min(5, (ahora - ultimoTic) / 1000);
    ultimoTic = ahora;
    if (plan.dia !== hoy()) {
      Object.assign(plan, { dia: hoy(), restantes: GRATIS, limite: GRATIS, extra: false });
      gasto = 0;
      agotado = cortarAlSiguiente = false;
      if (muroPorTiempo && vista === 'muro') vista = '';
      muroPorTiempo = false;
      cargarPlan();
    }
    const conectados = [...invitados.values()].filter((i) => i.estado === 'conectado').length;
    const debe = !!grupo && !plan.pro && conectados > 0;
    if (debe) gasto += dt;
    if (debe !== contando) {
      contando = debe;
      if (debe) ultimoLatido = ahora;
      else if (gasto > 0) latido();
    }
    if (contando && ahora - ultimoLatido >= plan.cada * 1000) latido();
    if (grupo && !plan.pro) {
      const quedan = restantes();
      if (contando && quedan > 0 && quedan <= 60 && !avisadoMinuto) {
        avisadoMinuto = true;
        aviso = t.ultimoMinuto;
        for (const inv of invitados.values()) enviarA(inv, { tipo: 'aviso', que: 'minuto' });
        pintarPanel();
      }
      if (quedan <= 0 && !agotado) {
        agotado = true;
        latido();
        if (desconocido.video) {
          cortarAlSiguiente = true;
          aviso = t.acabaConversacion;
          pintarPanel();
        } else pausarPorTiempo();
      }
    }
    actualizarReloj();
  }, 1000);

  function pausarPorTiempo() {
    cortarAlSiguiente = false;
    if (grupo) terminarGrupo('agotado');
    // Si estaba pagando o entrando en su cuenta, se le deja acabar.
    if (!['esperando', 'entrar', 'codigo'].includes(vista)) { vista = 'muro'; muroPorTiempo = true; }
    plegado = false;
    pintarPanel();
  }

  // Con Pro o sin él cambian el máximo de amigos, el HD y el chat: se les avisa y se ajusta el envío.
  function cambioDePlan() {
    for (const inv of invitados.values()) {
      enviarA(inv, { tipo: 'plan', pro: plan.pro });
      inv.regulador.escala = Math.max(inv.regulador.escala, techo());
      const sender = inv.enlace.pc.getSenders().find((x) => x.track && x.track.kind === 'video');
      if (sender && inv.estado === 'conectado') limitarVisor(sender, inv.regulador.escala);
    }
    pintarPanel();
  }

  // El reloj se actualiza sin repintar el panel (que quitaría el foco a lo que estés escribiendo).
  function actualizarReloj() {
    if (!raiz) return;
    const caja = raiz.querySelector('.tiempo');
    if (caja) {
      const quedan = restantes();
      caja.querySelector('.reloj').textContent = mmss(quedan);
      caja.querySelector('.barra i').style.width = `${Math.min(100, (quedan / plan.limite) * 100)}%`;
      caja.classList.toggle('poco', quedan <= 60);
    }
    const pastilla = raiz.querySelector('.pastilla span');
    if (pastilla && contando && !anuncio) pastilla.textContent = mmss(restantes());
  }

  // Invitar por una red da los 30 minutos (una vez al día). Instagram no deja llevar un mensaje escrito: se copia
  // y se abre su bandeja, tras un momento para que se lea el aviso. En el móvil, «otra app» abre el menú del sistema.
  let avisoInvitar = '';
  function avisarInvitar(texto) {
    avisoInvitar = texto;
    if (vozAlta) vozAlta.textContent = texto;
    pintarPanel();
    setTimeout(() => { if (avisoInvitar === texto) { avisoInvitar = ''; pintarPanel(); } }, 20000);
  }
  async function copiarTexto(texto) {
    try { await navigator.clipboard.writeText(texto); return true; } catch {}
    const campo = document.createElement('textarea');
    campo.value = texto;
    campo.style.cssText = 'position:fixed;opacity:0';
    document.body.append(campo);
    campo.select();
    let hecho = false;
    try { hecho = document.execCommand('copy'); } catch {}
    campo.remove();
    return hecho;
  }
  async function invitar(red) {
    const url = 'https://squadmeet.app', texto = `${t.mensajeInvitar} ${url}`, e = encodeURIComponent;
    const abrir = (donde) => window.open(donde, '_blank', 'noopener');
    if (red === 'mas') {
      try { await navigator.share({ text: t.mensajeInvitar, url }); } catch { return; }
    } else if (red === 'instagram' || red === 'messenger' || red === 'copiar') {
      if (!(await copiarTexto(texto))) return;
      avisarInvitar(red === 'copiar' ? t.mensajeCopiado : red === 'messenger' ? t.pegaMessenger : t.pegaInstagram);
      if (red === 'instagram') {
        await new Promise((r) => setTimeout(r, 900));
        abrir('https://www.instagram.com/direct/inbox/');
      }
      if (red === 'messenger') {
        // En el móvil, la app con el enlace puesto; en el PC, los mensajes de Facebook (messenger.com cerró en 2026).
        await new Promise((r) => setTimeout(r, 900));
        abrir(esMovil() ? `fb-messenger://share/?link=${e(url)}` : 'https://www.facebook.com/messages/');
      }
    } else {
      abrir({
        whatsapp: `https://wa.me/?text=${e(texto)}`,
        snapchat: `https://www.snapchat.com/share?link=${e(url)}`,
        telegram: `https://t.me/share/url?url=${e(url)}&text=${e(t.mensajeInvitar)}`,
        x: `https://x.com/intent/post?text=${e(texto)}`,
      }[red]);
    }
    if (plan.pro || plan.extra) return;
    try { aplicar(await llamarApi('compartir')); } catch {
      if (!plan.extra) {
        Object.assign(plan, { extra: true, restantes: plan.restantes + EXTRA, limite: plan.limite + EXTRA });
        guardarPlan();
        aplicar({ ...plan });
      }
    }
    if (vista === 'muro' && !sinTiempo()) vista = '';
    pintarPanel();
  }

  // Comprar: hay que estar en la cuenta (si no, primero «Entrar»). Se abre ya una ventana (dentro del clic, o el
  // navegador la bloquearía) y, cuando nuestro servidor crea el pago en Whop (con esta cuenta pegada), se
  // lleva allí. Whop avisa del pago al servidor y este panel, que lo pregunta cada 5 s, pasa a Pro.
  let urlPago = '';
  async function pagar(cual) {
    if (!plan.cuenta || !correoGuardado()) { planPendiente = cual; vista = 'entrar'; mensajeClave = ''; pintarPanel(); const c = raiz.querySelector('[data-conservar="correo"]'); if (c) c.focus(); return; }
    planPendiente = '';
    planComprado = cual;
    const ventana = window.open('', '_blank');
    if (ventana) ventana.opener = null;
    mensajeClave = '';
    vista = 'esperando';
    esperandoDesde = Date.now();
    urlPago = '';
    pintarPanel();
    try {
      const d = await llamarApi('comprar', { plan: cual, idioma });
      if (!d.url) throw new Error('pago');
      urlPago = d.url;
      if (ventana) ventana.location.href = d.url; else window.open(d.url, '_blank');
      pintarPanel();
    } catch (e) {
      if (ventana) ventana.close();
      vista = 'muro';
      mensajeClave = t.errores[e.message] || t.errores.pago;
      pintarPanel();
    }
  }
  // «Entrar»: se manda un código al correo; al escribirlo, este navegador entra en la cuenta (y es Pro si
  // la cuenta lo es). Con la extensión, el botón del correo o Google en squadmeet.app también valen.
  async function pedirCodigo() {
    const correo = ((raiz.querySelector('[data-conservar="correo"]') || {}).value || correoPedido || correoGuardado()).trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(correo)) { mensajeClave = t.errores.correo; pintarPanel(); return; }
    comprobando = true;
    mensajeClave = '';
    pintarPanel();
    try {
      await llamarApi('acceder', { correo, idioma });
      correoPedido = correo;
      pedidoEn = Date.now();
      vista = 'codigo';
      setTimeout(pintarPanel, 30500);
    } catch (e) {
      // Ya se mandó uno hace nada: vale ese.
      if (e.message === 'despacio' && correo === correoPedido) vista = 'codigo';
      else mensajeClave = t.errores[e.message] || t.errores.red;
    }
    comprobando = false;
    pintarPanel();
    const c = raiz.querySelector('[data-conservar="codigo"]');
    if (c) c.focus();
  }
  async function verificarCodigo(valor) {
    const codigo = String(valor || '').replace(/\D/g, '');
    if (codigo.length !== 6) { mensajeClave = t.errores.codigo; pintarPanel(); return; }
    if (comprobando) return;
    comprobando = true;
    mensajeClave = '';
    pintarPanel();
    try {
      const d = await llamarApi('verificar', { correo: correoPedido, codigo });
      guardarCorreo(correoPedido);
      aplicar(d);
    } catch (e) {
      mensajeClave = t.errores[e.message] || t.errores.red;
      const c = raiz.querySelector('[data-conservar="codigo"]');
      if (c) c.value = '';
    }
    comprobando = false;
    pintarPanel();
  }
  setInterval(() => {
    if (vista !== 'esperando') return;
    if (Date.now() - esperandoDesde > ESPERA) { vista = 'muro'; pintarPanel(); return; }
    cargarPlan();
  }, 5000);
  // Salir de la cuenta en este navegador.
  async function salirDeCuenta() {
    try { await llamarApi('salir'); } catch {}
    guardarCorreo('');
    Object.assign(plan, { pro: false, plan: null, cuenta: false });
    guardarPlan();
    cambioDePlan();
    cargarPlan();
  }

  // Chat del grupo (Pro): pasa por el anfitrión, que lo reparte. Como mucho 5 mensajes cada 5 s por amigo.
  const ritmoChat = new Map();
  function recibirChat(inv, texto) {
    if (!plan.pro) return;
    const limpio = texto.replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!limpio) return;
    const ahora = Date.now();
    const recientes = (ritmoChat.get(inv.id) || []).filter((x) => ahora - x < 5000);
    if (recientes.length >= 5) return;
    recientes.push(ahora);
    ritmoChat.set(inv.id, recientes);
    difundirChat(inv, limpio);
    if (plegado) anunciar(`${nombreDe(inv)}: ${limpio}`);
  }
  // quien: el amigo que escribe, o null si eres tú.
  function difundirChat(quien, texto) {
    chat.push({ quien, nombre: quien ? nombreDe(quien) : t.tu, texto });
    if (chat.length > 30) chat.shift();
    for (const inv of invitados.values()) {
      enviarA(inv, { tipo: 'chat', de: inv === quien ? null : quien ? nombreDe(quien, inv.t) : inv.t.anfitrion, texto });
    }
    pintarPanel();
  }
  function votar(inv, si) {
    if (!plan.pro) return;
    if (si) votos.add(inv.id);
    else votos.delete(inv.id);
    if (si) avisoVotos();
    avisarVotos();
  }
  // Con el panel recogido los votos no se veían: la pastilla los enseña unos segundos cada vez que alguien lo pide.
  let votosVistos = null;
  const conectadosAhora = () => [...invitados.values()].filter((i) => i.estado === 'conectado').length;
  function avisoVotos() {
    clearTimeout(votosVistos);
    votosVistos = setTimeout(() => { votosVistos = null; pintarPanel(); }, 5000);
    if (plegado && vozAlta) vozAlta.textContent = t.votos(votos.size, conectadosAhora());
  }
  function avisarVotos() {
    const total = [...invitados.values()].filter((i) => i.estado === 'conectado').length;
    for (const inv of invitados.values()) enviarA(inv, { tipo: 'votos', n: votos.size, total, mio: votos.has(inv.id) });
    pintarPanel();
  }

  // ── Panel ─────────────────────────────────────────────────────────────────────────────────────

  const ICONOS = {
    google: '<svg viewBox="0 0 48 48" aria-hidden="true" class="color"><path fill="#ffc107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#ff3d00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4caf50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976d2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>',
    marca: '<svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="9" fill="#141210"/><rect x="6.5" y="6.5" width="8.5" height="8.5" rx="2.4" fill="#ffd43b"/><rect x="17" y="6.5" width="8.5" height="8.5" rx="2.4" fill="#ff6b57"/><rect x="6.5" y="17" width="8.5" height="8.5" rx="2.4" fill="#5b8cff"/><rect x="17" y="17" width="8.5" height="8.5" rx="2.4" fill="#2fd38a"/></svg>',
    instagram: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4.8"/><circle cx="12" cy="12" r="3.6"/><path d="M16.5 7.5h.01"/></svg>',
    snapchat: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.4c-2.9 0-4.6 2-4.6 4.8v2.3l-1.9.5c.2 1 1 1.5 1.7 1.8-.6 1.7-1.9 2.9-3.7 3.5.4 1 1.5 1.2 2.7 1.3.2.9.5 1.2 1.3 1.1 1.2-.2 1.9-.1 2.7.6.6.5 1.1.7 1.8.7s1.2-.2 1.8-.7c.8-.7 1.5-.8 2.7-.6.8.1 1.1-.2 1.3-1.1 1.2-.1 2.3-.3 2.7-1.3-1.8-.6-3.1-1.8-3.7-3.5.7-.3 1.5-.8 1.7-1.8l-1.9-.5V8.2c0-2.8-1.7-4.8-4.6-4.8z"/></svg>',
    messenger: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4c-4.7 0-8.3 3.3-8.3 7.700 0 2.400 1 4.400 2.800 5.800V20.500l2.600-1.400c.9.200 1.900.4 2.900.4 4.7 0 8.3-3.400 8.3-7.800S16.700 4 12 4z"/><path d="m7.800 13.500 3-3.200 2.500 2 2.900-2.300"/></svg>',
    x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 4.5h4l11 15h-4zM19 4.5l-5.8 6.3M10.8 13.2 5 19.5"/></svg>',
    whatsapp: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 19.5 5.6 16A8 8 0 1 1 8.4 18.6z"/><path d="M9.2 9.3c.3 2.4 2.6 4.8 5.3 5.3l1-1.3-1.8-1-.9.7c-.9-.4-1.8-1.3-2.2-2.2l.7-.9-1-1.8z"/></svg>',
    enviar: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4 3.5 11l6.5 2.5L12.5 20z"/><path d="m10 13.5 4-4"/></svg>',
    menos: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12" /></svg>',
    copiar: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V6.5A2.5 2.5 0 0 1 7.5 4H15"/></svg>',
    compartir: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4m0 0L8 8m4-4 4 4"/><path d="M6 12v6.5A1.5 1.5 0 0 0 7.5 20h9a1.5 1.5 0 0 0 1.5-1.5V12"/></svg>',
    hecho: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
    mic: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>',
    micNo: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 10V6a3 3 0 0 0-5.7-1.3M9 9v2a3 3 0 0 0 4.6 2.5M5.5 11a6.5 6.5 0 0 0 10.4 5.2M18.5 11a6.4 6.4 0 0 1-.6 2.7M12 17.5V21M4 4l16 16"/></svg>',
    cerrar: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg>',
    siguiente: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 6.500v11l8-5.500zM13 6.500v11l8-5.500z"/></svg>',
    espejo: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v2.5M12 9v2.5M12 15v2.5M12 21v-.5"/><path d="M9 7.5 3.5 17H9zM15 7.5l5.5 9.5H15z"/></svg>',
    volumen: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10v4h3.5L12 18V6L7.5 10H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>',
  };

  const CSS = `:host { all: initial; }
* { box-sizing: border-box; }
.raiz {
  --papel: #fff6e5; --blanco: #ffffff; --tinta: #141210; --tinta-2: #3b3833; --tinta-3: #6b665e;
  --amarillo: #ffd43b; --coral: #ff6b57; --azul: #5b8cff; --verde: #2fd38a;
  position: fixed; top: 16px; right: auto; z-index: 2147483000;
  font: 14px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  color: var(--tinta); -webkit-font-smoothing: antialiased; text-align: left;
}
.raiz.movil {
  left: 0; right: 0; top: auto; bottom: calc(12px * var(--k, 1));
  display: flex; justify-content: center; pointer-events: none;
}
/* La pastilla y la tarjeta llevan zoom: sus propias medidas ya salen multiplicadas por --k. */
.raiz.movil .pastilla { position: fixed; top: 12px; right: 12px; }
/* Mientras Ome.tv pide iniciar sesión, sus botones están abajo: el panel sube para no taparlos. */
.raiz.movil.arriba { top: calc(12px * var(--k, 1)); bottom: auto; }
.tarjeta, .pastilla, .clip-mini, .recogido .foto-clip { zoom: var(--k, 1); pointer-events: auto; }
.tarjeta {
  width: 312px; max-height: calc(100vh / var(--k, 1) - 32px); overflow: auto;
  background: var(--papel); border: 3px solid var(--tinta); border-radius: 16px;
  box-shadow: 5px 5px 0 var(--tinta);
}
.cabeza {
  display: flex; align-items: center; gap: 10px; padding: 10px 8px 10px 12px; border-bottom: 3px solid var(--tinta);
  cursor: grab; user-select: none; -webkit-user-select: none; touch-action: none; background: var(--blanco);
}
.raiz.movil .cabeza { cursor: default; }
.marca svg, .pastilla svg { width: 26px; height: 26px; display: block; }
.titulo { flex: 1; font-weight: 900; font-size: 16px; letter-spacing: -.02em; }
.contador, .insignia {
  font-size: 12px; font-weight: 800; padding: 2px 8px; border-radius: 8px; border: 2px solid var(--tinta);
  font-variant-numeric: tabular-nums; background: var(--amarillo);
}
.insignia { background: var(--verde); letter-spacing: .04em; }
.cuerpo { padding: 14px; display: flex; flex-direction: column; gap: 12px; }
.texto { margin: 0; color: var(--tinta-2); font-size: 14px; }
.nota { margin: -2px 0 0; color: var(--tinta-3); font-size: 12.5px; }
.error, .aviso, .exito { margin: 0; font-size: 13px; font-weight: 600; border-radius: 10px; padding: 9px 11px; border: 2px solid var(--tinta); }
.error { background: var(--coral); }
.aviso { background: var(--amarillo); }
.exito { background: var(--verde); }

button { font: inherit; color: inherit; -webkit-tap-highlight-color: transparent; }
a.boton { text-decoration: none; color: var(--tinta); }
.boton {
  appearance: none; border: 3px solid var(--tinta); border-radius: 11px; padding: 0 14px; height: 44px;
  font-weight: 800; font-size: 14.5px; cursor: pointer; background: var(--blanco); color: var(--tinta);
  display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  box-shadow: 3px 3px 0 var(--tinta); transition: transform .12s, box-shadow .12s;
}
.boton:hover:not(:disabled) { transform: translate(-1px, -1px); box-shadow: 4px 4px 0 var(--tinta); }
.boton:active:not(:disabled) { transform: translate(3px, 3px); box-shadow: 0 0 0 var(--tinta); }
.boton:disabled { opacity: .6; cursor: progress; }
.primario { background: var(--amarillo); }
.oscuro { background: var(--tinta); color: var(--papel); box-shadow: 3px 3px 0 var(--coral); }
a.boton.oscuro { color: var(--papel); }
.whatsapp { background: var(--verde); }
.secundario { background: var(--blanco); }
.peligro { background: var(--blanco); box-shadow: none; border-width: 2px; height: 40px; }
.peligro:hover:not(:disabled) { background: var(--coral); box-shadow: none; transform: none; }
.enlace-texto { height: 30px; margin-top: -4px; background: none; border: 0; box-shadow: none; text-decoration: underline; text-underline-offset: 3px; font-weight: 700; font-size: 13px; }
.enlace-texto:hover:not(:disabled) { transform: none; box-shadow: none; }
.cuadrado { width: 44px; height: 44px; padding: 0; flex: none; }
.boton svg, .icono-btn svg {
  width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 2.2;
  stroke-linecap: round; stroke-linejoin: round;
}
.icono-btn {
  appearance: none; border: 2px solid transparent; background: transparent; cursor: pointer;
  width: 34px; height: 34px; border-radius: 9px; flex: none;
  display: grid; place-items: center; color: var(--tinta);
}
.icono-btn:hover { border-color: var(--tinta); background: var(--papel); }
.icono-btn.activo { background: var(--coral); border-color: var(--tinta); }

.bloque { display: flex; flex-direction: column; gap: 7px; }
.etiqueta {
  display: flex; align-items: center; gap: 8px;
  font-size: 11.5px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: var(--tinta-3);
}
.conectando { text-transform: none; letter-spacing: 0; font-weight: 700; color: var(--tinta); }
.conectando::before {
  content: ""; display: inline-block; width: 7px; height: 7px; margin-right: 6px; border-radius: 50%;
  background: var(--coral); vertical-align: 0; animation: latido 1.2s ease-in-out infinite;
}
.fila-enlace, .fila-clave, .fila-chat { display: flex; gap: 6px; }
.campo {
  flex: 1; min-width: 0; height: 44px; padding: 0 10px; border-radius: 10px;
  background: var(--blanco); border: 2px solid var(--tinta); color: var(--tinta);
  font: 12.5px/1 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; outline: none;
}
.campo.texto-libre { font: 14px/1 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
.campo:focus { box-shadow: 2px 2px 0 var(--azul); }

.personas { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.persona {
  display: flex; align-items: center; gap: 10px; min-height: 46px; padding: 6px 6px 6px 8px;
  border-radius: 11px; background: var(--blanco); border: 2px solid var(--tinta);
}
.persona.libre { background: transparent; border: 2px dashed var(--tinta-3); color: var(--tinta-3); }
.avatar {
  width: 30px; height: 30px; border-radius: 8px; flex: none; border: 2px solid var(--tinta);
  display: grid; place-items: center; color: var(--tinta); font-weight: 900; font-size: 12px;
}
.avatar.vacio { background: transparent; border-style: dashed; border-color: var(--tinta-3); }
.nombre { flex: 1; min-width: 0; display: flex; flex-direction: column; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-weight: 700; }
.persona > .estado, .nombre .estado { font-size: 12px; font-weight: 500; color: var(--tinta-3); }
.persona > .estado { margin-right: 8px; }
.estado.pendiente { color: var(--tinta); font-weight: 700; }

.volumen { display: flex; align-items: center; gap: 10px; }
.volumen svg { width: 18px; height: 18px; flex: none; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.vol { flex: 1; accent-color: var(--tinta); }

/* Tiempo gratis */
.tiempo { display: flex; flex-direction: column; gap: 7px; padding: 10px 11px; border: 2px solid var(--tinta); border-radius: 11px; background: var(--blanco); }
.tiempo .fila { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-weight: 800; font-size: 13.5px; }
.tiempo .reloj { font-variant-numeric: tabular-nums; font-size: 15px; }
.tiempo .barra { height: 10px; border: 2px solid var(--tinta); border-radius: 99px; overflow: hidden; background: var(--papel); }
.tiempo .barra i { display: block; height: 100%; background: var(--verde); border-right: 2px solid var(--tinta); }
.tiempo.poco .barra i { background: var(--coral); }
.tiempo .gana { font-weight: 700; font-size: 12.5px; }
.redes { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
.redes.de3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.red { appearance: none; height: 48px; padding: 0; font-family: inherit; font-weight: 700; font-size: 10.5px; line-height: 1; align-content: center; gap: 4px; border: 2px solid var(--tinta); border-radius: 10px; background: var(--blanco); color: var(--tinta); display: grid; place-items: center; cursor: pointer; }
.red.whatsapp { background: var(--verde); }
.red:hover { background: var(--amarillo); }
.red svg { width: 19px; height: 19px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.tiempo .mas, .pase .mas { appearance: none; color: inherit; font-family: inherit; border: 0; background: none; padding: 0; text-align: left; cursor: pointer; font-weight: 700; font-size: 12.5px; text-decoration: underline; text-underline-offset: 3px; }

/* Se acabó el tiempo / Pro */
.muro { display: flex; flex-direction: column; gap: 10px; }
.muro h2 { margin: 0; font-size: 19px; line-height: 1.15; font-weight: 900; letter-spacing: -.02em; }
.planes-mini { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.planes-mini:has(> :only-child) { grid-template-columns: 1fr; }
.muro label.nota { margin-bottom: -4px; font-weight: 700; }
.cargando { width: 26px; height: 26px; border-radius: 50%; border: 3px solid currentColor; border-right-color: transparent; animation: girar .9s linear infinite; align-self: center; opacity: .7; }
@keyframes girar { to { transform: rotate(1turn); } }
.tiempo .mas.suave { font-weight: 600; color: var(--tinta-3); }
.pase { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.pase .nota { margin: 0; }
.pase.acaba { background: var(--amarillo); border: 2px solid var(--tinta); border-radius: 10px; padding: 6px 8px; }
.bienvenida { align-items: center; text-align: center; }
.bienvenida .ventajas { align-self: stretch; text-align: left; }
.sello { width: 64px; height: 64px; border-radius: 50%; background: var(--verde); border: 3px solid var(--tinta); box-shadow: 4px 4px 0 var(--tinta);
  display: grid; place-items: center; animation: sello .55s cubic-bezier(.34, 1.56, .64, 1) both; }
.sello svg { width: 34px; height: 34px; fill: none; stroke: var(--tinta); stroke-width: 3.2; stroke-linecap: round; stroke-linejoin: round;
  stroke-dasharray: 24; stroke-dashoffset: 24; animation: trazo .35s .3s ease-out forwards; }
.bienvenida h2, .bienvenida .texto, .bienvenida li, .bienvenida .boton, .bienvenida .nota { animation: subir .4s ease-out both; }
.bienvenida h2 { animation-delay: .15s; } .bienvenida .texto { animation-delay: .22s; }
.bienvenida li:nth-child(1) { animation-delay: .3s; } .bienvenida li:nth-child(2) { animation-delay: .36s; }
.bienvenida li:nth-child(3) { animation-delay: .42s; } .bienvenida li:nth-child(4) { animation-delay: .48s; }
.bienvenida .boton { animation-delay: .56s; } .bienvenida .nota { animation-delay: .62s; }
@keyframes sello { from { transform: scale(.3) rotate(-12deg); opacity: 0; } }
@keyframes trazo { to { stroke-dashoffset: 0; } }
@keyframes subir { from { opacity: 0; transform: translateY(6px); } }
@media (prefers-reduced-motion: reduce) { .cargando { animation-duration: 3s; } }
.plan-mini { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px; height: auto; padding: 8px 6px; text-align: center; line-height: 1.15; }
.plan-mini b { font-size: 17px; font-weight: 900; }
.plan-mini small { font-size: 11.5px; font-weight: 700; }
.oferta { position: relative; margin-top: 13px; padding: 30px 12px 12px; display: flex; flex-direction: column; gap: 9px; background: var(--amarillo); border: 3px solid var(--tinta); border-radius: 13px; }
.oferta .luces { position: absolute; left: 0; top: -1px; width: 100%; height: auto; pointer-events: none; }
.oferta .lema { position: absolute; top: -15px; left: 50%; transform: translateX(-50%) rotate(-2deg); white-space: nowrap; background: var(--verde); border: 2px solid var(--tinta); border-radius: 7px; padding: 2px 9px; font-size: 13px; font-weight: 900; }
.oferta .precio { margin: 0; display: flex; align-items: baseline; gap: 7px; font-weight: 700; font-size: 14px; }
.oferta .precio b { font-size: 42px; color: #dc0d2b; line-height: 1; font-weight: 900; letter-spacing: -.03em; }
.oferta .sube { margin: 0 -12px; padding: 6px 12px; background: var(--verde); border-block: 2px solid var(--tinta); font-size: 13.5px; font-weight: 800; }
.oferta .boton.oscuro { background: #dc0d2b; color: #fff; box-shadow: 3px 3px 0 var(--tinta); }
.oferta .cuenta { margin: 0; display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
.oferta .cuenta span { display: grid; justify-items: center; background: var(--tinta); color: var(--papel); border-radius: 8px; padding: 6px 2px 5px; font-size: 12px; font-weight: 700; line-height: 1.2; }
.oferta .cuenta b { font-size: 20px; line-height: 1.1; font-weight: 900; color: var(--amarillo); font-variant-numeric: tabular-nums; }
.ventajas { margin: 0; padding: 0; list-style: none; display: grid; gap: 4px; font-size: 13px; color: var(--tinta-2); }
.ventajas li::before { content: "✓ "; font-weight: 900; color: var(--tinta); }

/* Chat del grupo (Pro) */
.chat { display: flex; flex-direction: column; gap: 6px; }
.mensajes { list-style: none; margin: 0; padding: 8px; display: flex; flex-direction: column; gap: 5px; max-height: 128px; overflow: auto; border: 2px solid var(--tinta); border-radius: 10px; background: var(--blanco); font-size: 13px; }
.mensajes:empty::before { content: attr(data-vacio); color: var(--tinta-3); }
.mensajes b { font-weight: 800; }
.votos { margin: 0; font-size: 13px; font-weight: 700; padding: 7px 10px; border-radius: 10px; border: 2px solid var(--tinta); background: var(--blanco); }
.votos.hay { background: var(--amarillo); }

.pastilla {
  appearance: none; border: 3px solid var(--tinta); cursor: pointer;
  display: inline-flex; align-items: center; gap: 8px; height: 44px; padding: 0 14px 0 7px;
  border-radius: 99px; background: var(--papel); color: var(--tinta); font-weight: 800;
  box-shadow: 3px 3px 0 var(--tinta); font-variant-numeric: tabular-nums; touch-action: none;
}
.boton.peligro.confirmar { background: var(--coral); }
.boton-sacar {
  appearance: none; border: 2px solid var(--tinta); cursor: pointer; flex: none; height: 34px; padding: 0 12px;
  border-radius: 9px; background: var(--coral); color: var(--tinta); font-weight: 800; font-size: 13px;
}
.pastilla.con-anuncio { background: var(--amarillo); }
.pastilla .pide { display: flex; align-items: center; gap: 5px; font-style: normal; font-variant-numeric: tabular-nums; }
.pastilla .pide svg { width: 19px; height: 19px; fill: currentColor; stroke: none; }
.pastilla.con-anuncio span { animation: entrar .25s ease-out; }
.punto { width: 12px; height: 12px; border-radius: 50%; background: #e5342a; border: 2px solid var(--tinta); flex: none; }
.boton.clip.grabando { background: var(--coral); }
.boton.clip.grabando .punto { background: #fff; }
.clip-seg { font-variant-numeric: tabular-nums; min-width: 1.3em; }
.recogido { display: flex; align-items: flex-start; gap: 8px; width: max-content; }
.clip-mini { appearance: none; border: 0; cursor: pointer; flex: none; width: 46px; height: 46px; padding: 2px; border-radius: 50%; background: var(--tinta); }
.clip-mini svg { width: 100%; height: 100%; display: block; }
.clip-mini circle { fill: none; stroke-width: 5; }
.clip-mini .aro { stroke: #fff; }
.clip-mini.grabando .aro { stroke: rgba(255, 255, 255, .28); }
.clip-mini .rojo, .clip-mini rect { fill: #ff3b30; }
.clip-mini .lleno { stroke: #ff3b30; stroke-linecap: round; stroke-dasharray: 163; transform: rotate(-90deg); transform-origin: 30px 30px; }
.foto-clip { appearance: none; position: relative; cursor: pointer; flex: none; padding: 0; width: 44px; height: 60px; border: 3px solid var(--tinta); border-radius: 10px; background: var(--tinta) center / cover; }
.foto-clip b { position: absolute; right: -9px; top: -9px; min-width: 21px; height: 21px; padding: 0 4px; border: 2px solid var(--tinta); border-radius: 99px; background: var(--amarillo); color: var(--tinta); font: 800 12px/17px system-ui, sans-serif; text-align: center; }
.raiz.movil .clip-mini { position: fixed; top: 66px; right: 12px; }
.raiz.movil .recogido .foto-clip { position: fixed; top: 122px; right: 13px; }
.clips { display: flex; flex-direction: column; gap: 8px; padding: 10px 11px; border: 2px solid var(--tinta); border-radius: 11px; background: var(--blanco); }
.clips .fila { display: flex; align-items: center; justify-content: space-between; margin: -4px -6px -4px 0; }
.clips ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; max-height: 214px; overflow: auto; }
.clips li { display: flex; gap: 10px; align-items: center; }
.clips li > div { flex: 1; min-width: 0; }
.clips li span { font-size: 13px; font-weight: 700; font-variant-numeric: tabular-nums; }
.clip-botones { display: flex; gap: 6px; margin-top: 4px; }
.clip-botones button { appearance: none; flex: 1; min-height: 36px; border: 2px solid var(--tinta); border-radius: 9px; background: var(--blanco); color: var(--tinta); font: inherit; font-weight: 800; font-size: 13px; cursor: pointer; }
.clip-botones .tiktok { background: var(--amarillo); }
.clip-video video { display: block; width: 100%; height: 250px; border-radius: 9px; background: #000; }
.clips .nota { margin: 0; color: var(--tinta-2); }
.consejo .mas { appearance: none; border: 0; background: none; padding: 4px 0; text-align: left; font: inherit; font-weight: 700; font-size: 13px; color: inherit; cursor: pointer; text-decoration: underline; text-underline-offset: 3px; }
.consejo { display: flex; flex-direction: column; gap: 3px; }
button:focus-visible, .campo:focus-visible, .vol:focus-visible, a:focus-visible { outline: 3px solid var(--azul); outline-offset: 2px; }
.solo-lector { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
@keyframes entrar { from { opacity: 0; transform: translateY(3px); } }
@keyframes latido { 50% { opacity: .35; } }
@media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
.icono-btn[data-accion="espejo"][aria-pressed="true"] { background: var(--amarillo); border-color: var(--tinta); }

/* Cuenta: entrar con un código, Google y la línea «correo · Mi cuenta · Salir» */
.boton.google svg.color { width: 18px; height: 18px; stroke: none; }
.boton.google { gap: 8px; }
.nota.separador { text-align: center; margin: -2px 0; }
.campo-codigo { font: 800 22px/1 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; letter-spacing: .3em; text-align: center; }
.linea-cuenta { display: flex; align-items: center; flex-wrap: wrap; gap: 0 5px; margin-top: 2px; }
.linea-cuenta .correo { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; color: var(--tinta-2); }
.linea-cuenta .enlace-texto { height: auto; margin: 0; padding: 0; font-size: 12.5px; color: inherit; cursor: pointer; }
`;

  let anfitrion, raiz, vozAlta, plegado = false, copiado = false;
  let confirmar = null;                 // 'terminar' o 'echar<id>' esperando el segundo toque
  let anuncio = '';                     // «Ana se ha unido», unos segundos en la pastilla
  let tocandoVolumen = false, repintar = false;

  function montarPanel() {
    if (anfitrion) return;
    anfitrion = document.createElement('squadmeet-panel');
    const sombra = anfitrion.attachShadow({ mode: 'open' });
    sombra.innerHTML = `<style>${CSS}</style><div class="raiz" part="raiz"></div><div class="solo-lector" role="status" aria-live="polite"></div>`;
    raiz = sombra.querySelector('.raiz');
    vozAlta = sombra.querySelector('.solo-lector');
    sombra.appendChild(deposito);
    document.documentElement.appendChild(anfitrion);
    raiz.addEventListener('click', alPulsar);
    raiz.addEventListener('submit', (e) => {
      e.preventDefault();
      const campo = e.target.querySelector('[data-conservar="chat"]');
      if (!campo || !plan.pro || !grupo) return;
      const texto = campo.value.replace(/\s+/g, ' ').trim().slice(0, 200);
      campo.value = '';
      if (texto) difundirChat(null, texto);
    });
    // Lo que escribes en el panel no le llega a ome.tv (sus atajos de teclado saltarían al siguiente).
    for (const tipo of ['keydown', 'keyup', 'keypress']) raiz.addEventListener(tipo, (e) => { if (e.target.matches('input')) e.stopPropagation(); });
    // Intro en el correo, el código o la clave hace lo mismo que su botón.
    raiz.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || !e.target.matches('[data-conservar]')) return;
      const campo = e.target.dataset.conservar;
      if (campo === 'correo' && vista === 'entrar') pedirCodigo();
      else if (campo === 'codigo') verificarCodigo(e.target.value);
    });
    raiz.addEventListener('input', (e) => {
      if (e.target.matches('.vol')) cambiarVolumen(Number(e.target.value));
      if (e.target.matches('[data-conservar="codigo"]') && e.target.value.replace(/\D/g, '').length === 6) verificarCodigo(e.target.value);
    });
    raiz.addEventListener('pointerdown', (e) => {
      if (e.target.matches('.vol')) tocandoVolumen = true;
      empezarArrastre(e);
    });
    // Mientras mueves el volumen no se repinta el panel (se soltaría el control); se hace al soltar.
    const soltarVolumen = () => {
      if (!tocandoVolumen) return;
      tocandoVolumen = false;
      if (repintar) { repintar = false; pintarPanel(); }
    };
    window.addEventListener('pointerup', soltarVolumen, true);
    window.addEventListener('pointercancel', soltarVolumen, true);
    window.addEventListener('resize', colocar);
    pintarPanel();
    if (!location.href.startsWith(SITIO)) cargarPlan();
  }

  // Un iPhone en versión de ordenador se hace pasar por un Mac, pero con pantalla táctil. Si ha llegado
  // con el botón directo, Safari lo olvida al cerrar la pestaña: las tres primeras veces se le recuerda
  // cómo guardarlo (desde ome.tv, nunca desde m.ome.tv, que provoca un bucle entre las dos).
  const iphoneEnEscritorio = () => /(^|\.)ome\.tv$/.test(location.hostname) && navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 0 && Math.min(screen.width, screen.height) <= 600;
  let consejoContado = false;
  function consejoEscritorio() {
    if (!iphoneEnEscritorio()) return false;
    let veces = 0;
    try { veces = Number(localStorage.getItem('squadmeet:consejo-escritorio')) || 0; } catch {}
    if (veces >= 6) return false;
    if (!consejoContado) {
      consejoContado = true;
      try { localStorage.setItem('squadmeet:consejo-escritorio', String(veces + 1)); } catch {}
    }
    return true;
  }

  // Ome.tv pide iniciar sesión (su ventana de Facebook/Google/VK está a la vista). En Safari su inicio
  // de sesión con Google suele quedarse colgado: abre otra pestaña y guarda la sesión en otro dominio
  // (api.ometv.chat), y Safari bloquea por defecto ventanas emergentes y cookies entre sitios.
  const ventanaSesion = () => {
    const v = document.querySelector('.login-popup');
    return !!v && v.getBoundingClientRect().width > 0;
  };
  const pideSesionEnIphone = () => iphoneEnEscritorio() && ventanaSesion();
  // La ventana de inicio de sesión de Ome.tv aparece y desaparece sola. En el móvil sus botones quedan
  // abajo, justo donde va el panel: mientras está a la vista, el panel sube arriba para no taparlos.
  let pedíaSesion = false;
  setInterval(() => {
    if (grupo || !esMovil()) return;
    const ahora = ventanaSesion();
    if (ahora !== pedíaSesion) { pedíaSesion = ahora; pintarPanel(); }
  }, 1000);

  // ── Cuántos baneos hay en Ome.tv ──────────────────────────────────────────────────────────────
  // Para saber si salir en grupo aumenta los baneos: totales por día, sin identificador ni datos de nadie
  // (medir() en senal/api.js), una vez por navegador, día y cosa. Un baneo solo cuenta si en esta misma página
  // ya se había hablado con alguien: si el aviso ya estaba al entrar, es de otro día.
  const CLAVE_MEDIDO = 'squadmeet:medido';
  let hablado = 0, habladoEnGrupo = 0, baneoVisto = false;
  function medir(que) {
    let m = {};
    try { m = JSON.parse(localStorage.getItem(CLAVE_MEDIDO)) || {}; } catch {}
    if (m.dia !== hoy()) m = { dia: hoy(), que: [] };
    if (m.que.includes(que)) return;
    m.que.push(que);
    // Sin almacén no se podría evitar contar dos veces: entonces no se cuenta.
    try { localStorage.setItem(CLAVE_MEDIDO, JSON.stringify(m)); } catch { return; }
    fetch(API + 'medir', { method: 'POST', body: JSON.stringify({ que }), credentials: 'omit', keepalive: true, headers: { 'content-type': 'text/plain' } }).catch(() => {});
  }
  setInterval(() => {
    const ahora = Date.now();
    const amigos = [...invitados.values()].filter((i) => i.estado === 'conectado');
    if (buscarDesconocido().length) {
      hablado = ahora;
      if (amigos.length) habladoEnGrupo = ahora;
      medir(amigos.length ? 'grupo' : 'solo');
    }
    const v = document.querySelector('.ban-popup');
    const baneo = !!v && v.getBoundingClientRect().width > 0;
    if (baneo && !baneoVisto && hablado) {
      // En grupo: con amigos en la última conversación (o hasta 2 minutos antes).
      const enGrupo = habladoEnGrupo && hablado - habladoEnGrupo < 120000;
      medir(enGrupo ? 'baneo-grupo' : 'baneo-solo');
      if (enGrupo && amigos.some((i) => ahora - i.conectadoEn < 120000)) medir('baneo-amigo');
    }
    baneoVisto = baneo;
  }, 2000);

  const nombreDe = (inv, textos = t) => inv.nombre || textos.amigo([...invitados.values()].indexOf(inv) + 1);

  function anunciar(texto) {
    anuncio = texto;
    if (vozAlta) vozAlta.textContent = texto;
    pintarPanel();
    setTimeout(() => { if (anuncio === texto) { anuncio = ''; pintarPanel(); } }, 3500);
  }

  // «Terminar grupo» y «Sacar» piden un segundo toque: uno sin querer no echa a nadie.
  function pedirConfirmacion(clave) {
    confirmar = clave;
    pintarPanel();
    setTimeout(() => { if (confirmar === clave) { confirmar = null; pintarPanel(); } }, 3500);
  }

  // En el móvil, ome.tv solo funciona en «versión de ordenador»: la página se pinta a ~980 px y se
  // encoge para caber. Agrandamos el panel en la misma proporción para que se lea a tamaño normal.
  function escala() {
    if (!navigator.maxTouchPoints) return 1;
    const anchoFisico = screen.width < screen.height === innerWidth < innerHeight ? screen.width : screen.height;
    return Math.min(3, Math.max(1, innerWidth / anchoFisico));
  }
  const esMovil = () => navigator.maxTouchPoints > 0 && Math.min(screen.width, screen.height) < 700;

  function colocar() {
    if (!raiz) return;
    const k = escala();
    raiz.style.setProperty('--k', k);
    raiz.classList.toggle('movil', esMovil());
    raiz.classList.toggle('arriba', esMovil() && !grupo && ventanaSesion());
    const tarjeta = raiz.querySelector('.tarjeta');
    if (tarjeta) tarjeta.style.width = esMovil() ? Math.min(360, (innerWidth - 24 * k) / k) + 'px' : '';
    if (esMovil()) {
      raiz.style.left = raiz.style.top = '';
      return;
    }
    let pos = null;
    try { pos = JSON.parse(localStorage.getItem(CLAVE_POS)); } catch {}
    const caja = raiz.getBoundingClientRect();
    const x = pos ? pos.x : innerWidth - caja.width - 16;
    const y = pos ? pos.y : 16;
    raiz.style.left = Math.max(8, Math.min(innerWidth - caja.width - 8, x)) + 'px';
    raiz.style.top = Math.max(8, Math.min(innerHeight - 48, y)) + 'px';
  }

  function empezarArrastre(e) {
    if (esMovil() || !e.target.closest('.cabeza, .pastilla') || e.target.closest('button:not(.pastilla)')) return;
    const caja = raiz.getBoundingClientRect();
    const dx = e.clientX - caja.left, dy = e.clientY - caja.top;
    let movido = false;
    const mover = (ev) => {
      if (!movido && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return;
      movido = true;
      raiz.style.left = Math.max(8, Math.min(innerWidth - caja.width - 8, ev.clientX - dx)) + 'px';
      raiz.style.top = Math.max(8, Math.min(innerHeight - 48, ev.clientY - dy)) + 'px';
    };
    const soltar = () => {
      removeEventListener('pointermove', mover);
      removeEventListener('pointerup', soltar);
      if (!movido) return;
      if (e.target.closest('.pastilla')) raiz.dataset.arrastrado = '1';
      try { localStorage.setItem(CLAVE_POS, JSON.stringify({ x: parseFloat(raiz.style.left), y: parseFloat(raiz.style.top) })); } catch {}
    };
    addEventListener('pointermove', mover);
    addEventListener('pointerup', soltar);
  }

  // /unirse/ y /join/ son la misma página; cambia el idioma de la vista previa del enlace.
  const enlaceGrupo = () => `${SITIO}${t.ruta}/#${grupo.id}`;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let ultimoHtml = '', ultimoRecogido = '';
  function pintarPanel() {
    if (!raiz) return;
    if (tocandoVolumen) { repintar = true; return; }
    const conectados = [...invitados.values()].filter((i) => i.estado === 'conectado').length;
    const n = grupo ? 1 + conectados : 0;
    if (plegado) {
      ultimoHtml = '';
      const recogido = `<div class="recogido"><button class="pastilla ${anuncio || (votosVistos && votos.size) ? 'con-anuncio' : ''}" data-accion="desplegar" aria-label="${t.abrir}">${ICONOS.marca}<span>${votosVistos && votos.size ? `<i class="pide">${ICONOS.siguiente}${votos.size}/${conectadosAhora()}</i>` : anuncio ? esc(anuncio) : contando ? mmss(restantes()) : grupo ? `${n}/${1 + maxInvitados()}` : 'Squad'}</span></button>${clipRecogido()}</div>`;
      // Si solo han cambiado el reloj o el anillo (que van por su cuenta), no se toca: cambiar el botón justo al pulsarlo pierde el toque.
      const igual = recogido.replace(/\d+:\d\d</, '<').replace(/dashoffset:[\d.]+/, '');
      if (igual !== ultimoRecogido || !raiz.querySelector('.recogido')) { ultimoRecogido = igual; raiz.innerHTML = recogido; }
      ponerVideoClip();
      colocar();
      return;
    }
    let cuerpo;
    if (!grupo && location.href.startsWith(SITIO)) {
      // El favorito pulsado en nuestra propia web (la guía lo pide como prueba): está bien hecho.
      cuerpo = `
        <p class="texto"><strong>${t.favoritoListo}</strong> ${t.favoritoSiguiente}</p>
        <a class="boton primario" href="https://ome.tv/">${t.abrirOme}</a>`;
    } else if (!grupo && location.hostname === 'm.ome.tv') {
      // La versión para móvil de ome.tv no tiene chat (solo manda a su app): sin la de ordenador no
      // hay nada que hacer, así que se explica cómo activarla.
      cuerpo = `
        <p class="texto">${t.escritorio}</p>
        <p class="nota">${t.escritorioSafari}<br>${t.escritorioChrome}</p>`;
    } else if (vista === 'esperando') {
      cuerpo = vistaEsperando();
    } else if (vista === 'entrar') {
      cuerpo = vistaEntrar();
    } else if (vista === 'codigo') {
      cuerpo = vistaCodigo();
    } else if (vista === 'bienvenida') {
      cuerpo = vistaBienvenida();
    } else if (vista === 'muro' || (!grupo && sinTiempo())) {
      cuerpo = vistaMuro();
    } else if (!grupo) {
      const guardado = leerGuardado();
      cuerpo = `
        <p class="texto">${t.presentacion(maxInvitados())}</p>
        ${pideSesionEnIphone() ? `<p class="aviso">${t.loginSafari}</p>` : consejoEscritorio() ? `<div class="aviso consejo"><b>${t.escritorioTitulo}</b><span>${t.recordarEscritorio}</span><button class="mas" data-accion="consejo-hecho">${t.hecho1}</button></div>` : ''}
        ${error ? `<p class="error">${esc(error)}</p>` : ''}
        ${guardado
          ? `<button class="boton primario" data-accion="reanudar" ${preparando ? 'disabled' : ''}>${preparando ? t.preparando : t.reanudar}</button>
             <button class="boton enlace-texto" data-accion="crear" ${preparando ? 'disabled' : ''}>${t.crearNuevo}</button>`
          : `<button class="boton primario" data-accion="crear" ${preparando ? 'disabled' : ''}>${preparando ? t.preparando : t.crear}</button>`}
        ${bloquePlan()}`;
    } else {
      const filas = [`<li class="persona"><span class="avatar" style="background:${COLORES[0]}">${t.tu}</span><span class="nombre">${t.tu}<small class="estado">${t.anfitrion}</small></span><button class="icono-btn" data-accion="espejo" aria-pressed="${espejoYo}" aria-label="${t.invertir}" title="${t.invertir}">${ICONOS.espejo}</button></li>`];
      let hueco = 1;
      for (const inv of invitados.values()) {
        const nombre = nombreDe(inv);
        const estado = inv.estado === 'conectado' ? (inv.silenciado ? t.silenciado : inv.camara ? t.enGrupo : t.camaraApagada) : inv.estado === 'reconectando' ? t.reconectando : t.entrando;
        const sacar = confirmar === 'echar' + inv.id
          ? `<button class="boton-sacar" data-accion="echar" data-id="${esc(inv.id)}" aria-label="${esc(t.confirmarSacar(nombre))}">${t.sacar}</button>`
          : `<button class="icono-btn" data-accion="echar" data-id="${esc(inv.id)}" aria-label="${esc(t.sacarA(nombre))}" title="${t.sacarTitulo}">${ICONOS.cerrar}</button>`;
        filas.push(`<li class="persona">
          <span class="avatar" style="background:${COLORES[hueco]}">${esc(nombre[0].toUpperCase())}</span>
          <span class="nombre">${esc(nombre)}<small class="estado ${inv.estado === 'conectado' ? '' : 'pendiente'}">${estado}</small></span>
          <button class="icono-btn ${inv.silenciado ? 'activo' : ''}" data-accion="silenciar" data-id="${esc(inv.id)}" aria-pressed="${inv.silenciado}" aria-label="${esc(inv.silenciado ? t.quitarSilencioA(nombre) : t.silenciarA(nombre))}" title="${inv.silenciado ? t.quitarSilencio : t.silenciar}">${inv.silenciado ? ICONOS.micNo : ICONOS.mic}</button>
          ${sacar}
        </li>`);
        hueco++;
      }
      const libres = maxInvitados() - hueco + 1;
      // En el móvil cada línea cuenta: los huecos libres van juntos.
      if (libres && esMovil()) filas.push(`<li class="persona libre"><span class="avatar vacio"></span><span class="nombre">${t.huecos(libres)}</span></li>`);
      else for (; hueco <= maxInvitados(); hueco++) filas.push(`<li class="persona libre"><span class="avatar vacio"></span><span class="nombre">${t.hueco}</span></li>`);
      const compartir = navigator.share && esMovil();
      cuerpo = `
        <div class="bloque">
          <div class="etiqueta">${t.enlace}${grupo.estado === 'abierto' ? '' : `<span class="conectando">${t.conectando}</span>`}</div>
          <div class="fila-enlace">
            <input class="campo" readonly value="${esc(enlaceGrupo())}" aria-label="${t.enlaceGrupo}">
            <button class="boton secundario cuadrado" data-accion="copiar" aria-label="${t.copiarEnlace}" title="${t.copiar}">${copiado ? ICONOS.hecho : ICONOS.copiar}</button>
            ${compartir ? `<button class="boton secundario cuadrado" data-accion="compartir" aria-label="${t.compartirEnlace}" title="${t.compartir}">${ICONOS.compartir}</button>` : ''}
          </div>
        </div>
        <div class="bloque">
          <div class="etiqueta">${t.enGrupo}</div>
          <ul class="personas">${filas.join('')}</ul>
        </div>
        ${botonClip()}
        ${listaClips()}
        ${plan.pro ? bloqueChat(conectados) : bloqueTiempo()}
        ${invitados.size && volumenFunciona ? `<label class="volumen">${ICONOS.volumen}<input class="vol" type="range" min="0" max="1" step="0.05" value="${volumenAmigos}" aria-label="${esc(t.volumen)}"></label>` : ''}
        ${aviso ? `<p class="aviso">${esc(aviso)}</p>` : ''}
        <p class="nota">${notaGrupo(conectados)}</p>
        <button class="boton peligro ${confirmar === 'terminar' ? 'confirmar' : ''}" data-accion="terminar">${confirmar === 'terminar' ? t.seguro : t.terminar}</button>`;
    }
    cuerpo = hojaClip() + (grupo ? '' : listaClips()) + cuerpo;
    if (avisoInvitar) cuerpo = `<p class="exito">${esc(avisoInvitar)}</p>${cuerpo}`;
    const html = `
      <section class="tarjeta" aria-label="SquadMeet">
        <header class="cabeza">
          <span class="marca">${ICONOS.marca}</span>
          <span class="titulo">SquadMeet</span>
          ${plan.pro ? '<span class="insignia">PRO</span>' : ''}
          ${grupo ? `<span class="contador">${n}/${1 + maxInvitados()}</span>` : ''}
          <button class="icono-btn" data-accion="plegar" aria-label="${t.minimizar}" title="${t.minimizar}">${ICONOS.menos}</button>
        </header>
        <div class="cuerpo">${cuerpo}</div>
      </section>`;
    // Si no ha cambiado nada, no se toca (así no se reinician las animaciones ni se pierde el foco).
    if (html === ultimoHtml && raiz.firstElementChild) { colocar(); return; }
    ultimoHtml = html;
    // Lo que estuvieras escribiendo (la clave, el chat) sigue ahí después de repintar.
    const sombra = raiz.getRootNode();
    const escrito = {};
    let foco = null;
    for (const el of raiz.querySelectorAll('[data-conservar]')) {
      escrito[el.dataset.conservar] = el.value;
      if (sombra.activeElement === el) foco = { clave: el.dataset.conservar, desde: el.selectionStart, hasta: el.selectionEnd };
    }
    raiz.innerHTML = html;
    for (const el of raiz.querySelectorAll('[data-conservar]')) if (escrito[el.dataset.conservar]) el.value = escrito[el.dataset.conservar];
    if (foco) {
      const el = raiz.querySelector(`[data-conservar="${foco.clave}"]`);
      if (el) { el.focus(); try { el.setSelectionRange(foco.desde, foco.hasta); } catch {} }
    }
    const lista = raiz.querySelector('.mensajes');
    if (lista) lista.scrollTop = lista.scrollHeight;
    ponerVideoClip();
    colocar();
  }

  // Las redes para invitar: la última es copiar el mensaje o, en el móvil, el menú de compartir del sistema.
  function filaRedes(conWhatsapp) {
    const redes = [['whatsapp', 'WhatsApp'], ['instagram', 'Instagram'], ['snapchat', 'Snapchat'], ['messenger', 'Messenger'], ['telegram', 'Telegram'], ['x', 'X']].slice(conWhatsapp ? 0 : 1);
    const boton = (red, nombre, icono, corto) => `<button class="red ${red}" data-accion="invitar" data-red="${red}" aria-label="${esc(nombre)}" title="${esc(nombre)}">${icono}<span>${esc(corto)}</span></button>`;
    return `<div class="redes ${conWhatsapp ? '' : 'de3'}">${redes.map(([red, nombre]) => boton(red, t.invitarPor(nombre), red === 'telegram' ? ICONOS.enviar : ICONOS[red], nombre)).join('')}${
      navigator.share && esMovil() ? boton('mas', t.otraApp, ICONOS.compartir, t.otra1) : boton('copiar', t.copiarMensaje, ICONOS.copiar, t.copiar1)}</div>`;
  }
  // Tiempo gratis de hoy (con un grupo abierto, o antes de crearlo).
  function bloqueTiempo() {
    if (plan.pro) return '';
    const quedan = restantes();
    return `<div class="tiempo ${quedan <= 60 ? 'poco' : ''}">
      <div class="fila"><span>${t.tiempoHoy}</span><span class="reloj">${mmss(quedan)}</span></div>
      <span class="barra"><i style="width:${Math.min(100, (quedan / plan.limite) * 100)}%"></i></span>
      ${plan.extra ? '' : `<span class="gana">${t.gana30}</span>${filaRedes(true)}`}
      <button class="mas" data-accion="muro">${t.hazPro}</button>
      ${plan.cuenta ? '' : `<button class="mas suave" data-accion="entrar">${t.entrar}</button>`}
    </div>`;
  }
  // Con quién has entrado: el correo, «Mi cuenta» (en squadmeet.app) y «Salir».
  function lineaCuenta() {
    if (!plan.cuenta || !correoGuardado()) return '';
    return `<p class="nota linea-cuenta"><span class="correo">${esc(correoGuardado())}</span> · <a class="enlace-texto" href="${esc(SITIO + t.cuentaRuta)}" target="_blank" rel="noopener">${t.miCuenta}</a> · <button class="boton enlace-texto" data-accion="salir">${t.salir}</button></p>`;
  }
  function bloquePlan() {
    if (!plan.pro) return bloqueTiempo() + lineaCuenta();
    if (plan.plan === 'mensual') {
      return `<div class="pase ${plan.renueva ? '' : 'acaba'}">
        <p class="nota">${plan.renueva ? t.proActivo('mensual', plan.fin || plan.hasta, true) : `<b>${t.proActivo('mensual', plan.fin || plan.hasta, false)}</b>`}</p>
        ${plan.gestion ? `<a class="mas" href="${esc(plan.gestion)}" target="_blank" rel="noopener">${t.gestionar}</a>` : ''}
        ${plan.renueva ? '' : `<button class="mas" data-accion="muro">${t.volverSuscribir}</button>`}
      </div>${lineaCuenta()}`;
    }
    return `<p class="nota">${t.proActivo('siempre')}</p>${lineaCuenta()}`;
  }
  // Precio de Navidad: mientras dure, el muro (también al acabarse el tiempo gratis) enseña la oferta con su cuenta
  // atrás. Al acabar el 31 (hora de España) vuelve solo a los precios de siempre: antes hay que subir el de Whop.
  const OFERTA_FIN = Date.parse('2026-12-31T23:59:59+01:00');
  const minutosOferta = () => Math.floor((OFERTA_FIN - Date.now()) / 60000);
  let ofertaPintada = -1;
  function vistaOferta() {
    const m = ofertaPintada = minutosOferta();
    const v = [Math.floor(m / 1440), Math.floor(m / 60) % 24, m % 60];
    return `<div class="oferta">
        <svg class="luces" viewBox="0 0 360 36" aria-hidden="true"><path d="M0 4q20 10 40 7t40 0 40 0 40 0 40 0 40 0 40 0 40 0 40-7" fill="none" stroke="#141210" stroke-width="3"/><path d="M20 9v5" stroke="#141210" stroke-width="3"/><ellipse cx="20" cy="22" rx="6.5" ry="8" fill="#ff6b57" stroke="#141210" stroke-width="3"/><path d="M60 14v5" stroke="#141210" stroke-width="3"/><ellipse cx="60" cy="26" rx="6.5" ry="8" fill="#2fd38a" stroke="#141210" stroke-width="3"/><path d="M100 9v5" stroke="#141210" stroke-width="3"/><ellipse cx="100" cy="22" rx="6.5" ry="8" fill="#5b8cff" stroke="#141210" stroke-width="3"/><path d="M140 14v5" stroke="#141210" stroke-width="3"/><ellipse cx="140" cy="26" rx="6.5" ry="8" fill="#ffffff" stroke="#141210" stroke-width="3"/><path d="M180 9v5" stroke="#141210" stroke-width="3"/><ellipse cx="180" cy="22" rx="6.5" ry="8" fill="#ff6b57" stroke="#141210" stroke-width="3"/><path d="M220 14v5" stroke="#141210" stroke-width="3"/><ellipse cx="220" cy="26" rx="6.5" ry="8" fill="#2fd38a" stroke="#141210" stroke-width="3"/><path d="M260 9v5" stroke="#141210" stroke-width="3"/><ellipse cx="260" cy="22" rx="6.5" ry="8" fill="#5b8cff" stroke="#141210" stroke-width="3"/><path d="M300 14v5" stroke="#141210" stroke-width="3"/><ellipse cx="300" cy="26" rx="6.5" ry="8" fill="#ffffff" stroke="#141210" stroke-width="3"/><path d="M340 9v5" stroke="#141210" stroke-width="3"/><ellipse cx="340" cy="22" rx="6.5" ry="8" fill="#ff6b57" stroke="#141210" stroke-width="3"/></svg><span class="lema">${t.ofertaLema}</span>
        <p class="precio"><b>${t.proSiempre}</b> ${t.proSiempreSub}</p>
        <p class="sube">${t.ofertaSube}</p>
        <p class="cuenta" role="timer">${v.map((n, i) => `<span><b>${n}</b>${t.ofertaUnidades[i][n === 1 ? 0 : 1]}</span>`).join('')}</p>
        <button class="boton oscuro" data-accion="pagar" data-plan="siempre">${t.ofertaComprar}</button>
      </div>
      <button class="boton secundario" data-accion="pagar" data-plan="mensual">${t.ofertaMes}</button>`;
  }
  setInterval(() => { if (raiz && raiz.querySelector('.oferta') && minutosOferta() !== ofertaPintada) pintarPanel(); }, 5000);
  function vistaMuro() {
    // Pagar en Whop (con la cuenta; si no hay, primero se entra) y Pro se activa solo.
    const planes = [
      `<button class="boton oscuro plan-mini" data-accion="pagar" data-plan="siempre"><b>${t.proSiempre}</b><small>${t.proSiempreSub}</small></button>`,
      `<button class="boton primario plan-mini" data-accion="pagar" data-plan="mensual"><b>${t.proMensual}</b><small>${t.proMensualSub}</small></button>`,
    ].join('');
    const campoCorreo = `<p class="nota">${plan.cuenta && correoGuardado() ? t.pagarasCon(esc(correoGuardado())) : t.entraParaComprar}</p>${mensajeClave ? `<p class="error">${esc(mensajeClave)}</p>` : ''}`;
    const agotadoHoy = sinTiempo(), oferta = minutosOferta() >= 0;
    const invitar = plan.extra || plan.pro ? '' : `<button class="boton whatsapp" data-accion="invitar" data-red="whatsapp">${ICONOS.whatsapp}${t.ganar30}</button>${filaRedes(false)}`;
    const ventajas = `<ul class="ventajas">${t.ventajasPro.map((v) => `<li>${v}</li>`).join('')}</ul>`;
    return `<div class="muro">
      ${agotadoHoy ? `<h2>${t.agotadoTitulo}</h2><p class="texto">${plan.extra ? t.agotadoTexto : !grupo && leerGuardado() ? t.agotadoTextoPausa : t.agotadoTextoExtra}</p>` : `<h2>${t.hazPro}</h2>`}
      ${oferta ? '' : invitar + ventajas}
      ${campoCorreo}
      ${oferta ? vistaOferta() : `<div class="planes-mini">${planes}</div>`}
      <p class="nota">${t.mensualNota}</p>
      ${oferta ? ventajas + invitar : ''}
      ${plan.cuenta ? '' : `<button class="boton enlace-texto" data-accion="entrar">${t.yaTienesCuenta}</button>`}
      ${agotadoHoy && !grupo ? '' : `<button class="boton enlace-texto" data-accion="cancelar">${t.cancelar}</button>`}
    </div>`;
  }
  function vistaBienvenida() {
    return `<div class="muro bienvenida">
      <span class="sello" aria-hidden="true">${ICONOS.hecho}</span>
      <h2>${t.yaPro}</h2>
      <p class="texto">${t.bienvenidaTexto}</p>
      <ul class="ventajas">${t.ventajasPro.map((v) => `<li>${v}</li>`).join('')}</ul>
      <button class="boton primario" data-accion="cancelar">${t.empezar}</button>
      ${plan.cuenta && correoGuardado() ? `<p class="nota">${t.bienvenidaNota(esc(correoGuardado()))}</p>` : ''}
    </div>`;
  }
  function vistaEntrar() {
    return `<div class="muro">
      <h2>${t.entrarTitulo}</h2>
      <p class="texto">${t.entrarTexto}</p>
      ${EN_EXTENSION && GOOGLE ? `<a class="boton secundario google" href="${esc(API)}google?l=${idioma}" target="_blank" rel="noopener">${ICONOS.google}${t.google}</a><p class="nota separador">${t.oCorreo}</p>` : ''}
      <div class="fila-clave"><input class="campo" data-conservar="correo" type="email" inputmode="email" value="${esc(correoPedido || correoGuardado())}" placeholder="${esc(t.correoPlaceholder)}" aria-label="${esc(t.correoPlaceholder)}" autocomplete="email" spellcheck="false" enterkeyhint="send"></div>
      ${mensajeClave ? `<p class="error">${esc(mensajeClave)}</p>` : ''}
      <button class="boton primario" data-accion="pedir-codigo" ${comprobando ? 'disabled' : ''}>${comprobando ? t.mandando : t.mandarCodigo}</button>
      <button class="boton enlace-texto" data-accion="cancelar">${t.cancelar}</button>
    </div>`;
  }
  function vistaCodigo() {
    const puedeReenviar = Date.now() - pedidoEn > 30000;
    return `<div class="muro">
      <h2>${t.codigoTitulo}</h2>
      <p class="texto">${t.codigoTexto(esc(correoPedido))}</p>
      <div class="fila-clave"><input class="campo campo-codigo" data-conservar="codigo" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="000000" aria-label="${esc(t.codigoTitulo)}" spellcheck="false" enterkeyhint="go"></div>
      ${mensajeClave ? `<p class="error">${esc(mensajeClave)}</p>` : ''}
      <button class="boton primario" data-accion="verificar" ${comprobando ? 'disabled' : ''}>${comprobando ? t.comprobandoCodigo : t.entrarBoton}</button>
      <p class="nota">${t.codigoNota}</p>
      ${puedeReenviar ? `<button class="boton secundario" data-accion="pedir-codigo" ${comprobando ? 'disabled' : ''}>${t.reenviar}</button>` : ''}
      <button class="boton enlace-texto" data-accion="entrar">${t.otroCorreo}</button>
    </div>`;
  }
  function vistaEsperando() {
    return `<div class="muro">
      <h2>${t.esperandoTitulo}</h2>
      <p class="texto">${t.esperandoTexto(esc(correoGuardado()))}</p>
      <span class="cargando" aria-hidden="true"></span>
      ${urlPago ? `<button class="boton secundario" data-accion="reabrir-pago">${t.reabrirPago}</button>` : ''}
      <button class="boton enlace-texto" data-accion="muro">${t.cancelar}</button>
    </div>`;
  }
  function bloqueChat(conectados) {
    return `<div class="bloque chat">
      <div class="etiqueta">${t.chat}</div>
      <ul class="mensajes" data-vacio="${esc(t.chatVacio)}">${chat.map((m) => `<li><b>${esc(m.nombre)}:</b> ${esc(m.texto)}</li>`).join('')}</ul>
      <form class="fila-chat"><input class="campo texto-libre" data-conservar="chat" maxlength="200" placeholder="${esc(t.escribir)}" aria-label="${esc(t.escribir)}" enterkeyhint="send" autocomplete="off"><button class="boton secundario cuadrado" type="submit" aria-label="${esc(t.enviar)}" title="${esc(t.enviar)}">${ICONOS.enviar}</button></form>
      <p class="votos ${votos.size ? 'hay' : ''}">${votos.size ? t.votos(votos.size, conectados) : t.sinVotos}</p>
    </div>`;
  }

  // Lo que toca hacer ahora, según cómo va el grupo.
  function notaGrupo(conectados) {
    if (desconocido.video) return t.auriculares;
    if (conectados) return esMovil() ? t.empezarMovil : t.empezarPc;
    return esMovil() ? t.cuandoMovil : t.cuandoPc;
  }

  async function alPulsar(e) {
    const b = e.target.closest('[data-accion]');
    if (!b) return;
    const accion = b.dataset.accion;
    const inv = b.dataset.id ? invitados.get(b.dataset.id) : null;
    if (accion === 'terminar' || accion === 'echar') {
      const clave = accion === 'echar' ? 'echar' + b.dataset.id : 'terminar';
      if (confirmar !== clave) return pedirConfirmacion(clave);
      confirmar = null;
    }
    if ((accion === 'crear' || accion === 'reanudar') && sinTiempo()) { vista = 'muro'; muroPorTiempo = true; pintarPanel(); return; }
    if (accion === 'crear') crearGrupo(false);
    else if (accion === 'reanudar') crearGrupo(true);
    else if (accion === 'invitar') invitar(b.dataset.red);
    else if (accion === 'muro') { vista = 'muro'; mensajeClave = ''; pintarPanel(); }
    else if (accion === 'entrar') { vista = 'entrar'; planPendiente = ''; mensajeClave = ''; pintarPanel(); const c = raiz.querySelector('[data-conservar="correo"]'); if (c) c.focus(); }
    else if (accion === 'pedir-codigo') pedirCodigo();
    else if (accion === 'verificar') verificarCodigo((raiz.querySelector('[data-conservar="codigo"]') || {}).value || '');
    else if (accion === 'pagar') pagar(b.dataset.plan === 'mensual' ? 'mensual' : 'siempre');
    else if (accion === 'reabrir-pago') { if (urlPago) window.open(urlPago, '_blank'); }
    else if (accion === 'cancelar') { vista = ''; planPendiente = ''; pintarPanel(); }
    else if (accion === 'salir') salirDeCuenta();
    else if (accion === 'terminar') terminarGrupo();
    else if (accion === 'plegar') { plegado = true; clipAbierto = null; pintarPanel(); }
    else if (accion === 'clip') { if (clip) pararClip(); else empezarClip(null); }
    else if (accion === 'clip-ver') { plegado = false; clipAviso = ''; clipAbierto = b.dataset.id; pintarPanel(); }
    else if (accion === 'clip-guardar' || accion === 'clip-tiktok') {
      const c = clips.find((x) => x.id === b.dataset.id);
      if (c) { medir(accion); (accion === 'clip-guardar' ? guardarClip : subirClip)(c); }
    } else if (accion === 'clip-cerrar') {
      // Con el grupo terminado, la X solo vuelve a la lista: allí están los clips para guardarlos.
      const c = clips.find((x) => x.id === clipAbierto);
      if (grupo && c) c.borrado = true;
      clipAbierto = null; clipAviso = ''; pintarPanel(); }
    else if (accion === 'consejo-hecho') { try { localStorage.setItem('squadmeet:consejo-escritorio', '9'); } catch {} pintarPanel(); }
    else if (accion === 'espejo') {
      espejoYo = !espejoYo;
      try { localStorage.setItem(CLAVE_ESPEJO, espejoYo ? '1' : '0'); } catch {}
      pintarPanel();
    }
    else if (accion === 'desplegar') {
      if (raiz.dataset.arrastrado) { delete raiz.dataset.arrastrado; return; }
      plegado = false;
      pintarPanel();
    } else if (accion === 'silenciar' && inv) silenciar(inv);
    else if (accion === 'echar' && inv) quitarInvitado(inv, 'expulsado');
    else if (accion === 'copiar') {
      const texto = enlaceGrupo();
      try { await navigator.clipboard.writeText(texto); } catch {
        const campo = raiz.querySelector('.campo');
        campo.select();
        document.execCommand('copy');
      }
      copiado = true;
      pintarPanel();
      setTimeout(() => { copiado = false; pintarPanel(); }, 1600);
    } else if (accion === 'compartir') {
      navigator.share({ title: t.invitacionTitulo, text: t.invitacionTexto, url: enlaceGrupo() }).catch(() => {});
    }
  }

  window.__squadmeet = {
    version: VERSION,
    mostrar() { plegado = false; montarPanel(); pintarPanel(); },
    // Por cada amigo: lo que se le envía y lo que llega de él (vídeo). Para medir y depurar.
    estadisticas: async () => Promise.all([...invitados.values()].map(async (i) => {
      const r = { nombre: i.nombre, t: Date.now(), bytesEnviados: 0, bytesRecibidos: 0 };
      const sender = i.enlace.pc.getSenders().find((x) => x.track && x.track.kind === 'video');
      const cod = sender && sender.getParameters().encodings;
      if (cod && cod[0] && cod[0].maxBitrate) r.tope = Math.round(cod[0].maxBitrate / 1000);
      const stats = await i.enlace.pc.getStats();
      let par = null;
      stats.forEach((s) => {
        if (s.type === 'outbound-rtp' && s.kind === 'video') Object.assign(r, { bytesEnviados: s.bytesSent, ancho: s.frameWidth, alto: s.frameHeight, fps: s.framesPerSecond, limite: s.qualityLimitationReason });
        if (s.type === 'inbound-rtp' && s.kind === 'video') Object.assign(r, { bytesRecibidos: s.bytesReceived, anchoRecibido: s.frameWidth, altoRecibido: s.frameHeight });
        if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded') par = s;
      });
      // Por dónde va: directo entre los dos o por el servidor de retransmisión (más retardo).
      if (par) {
        const local = stats.get(par.localCandidateId);
        r.ruta = local && local.candidateType === 'relay' ? 'retransmitida' : 'directa';
        if (par.currentRoundTripTime) r.ms = Math.round(par.currentRoundTripTime * 1000);
      }
      return r;
    })),
    // Para depurar en un dispositivo real desde la consola: __squadmeet.diagnostico()
    diagnostico: () => ({
      msDibujo: +msDibujo.toFixed(1),
      ticks: { recibidos: tics.recibidos, dibujados: tics.dibujados, saltados: tics.saltados, fps: fpsGrupo(), nivel: nivelCarga, lagMs: Math.round(carga.lagMs), gracia: Date.now() < carga.gracia, espera: carga.necesarias },
      codecHardware,
      ligero,
      salida: salida ? [salida.lienzo.width, salida.lienzo.height] : null,
      ome: estadoOme(),
      desconocido: fundido.hay,
      espejo: espejoYo,
      amigos: [...invitados.values()].map((i) => ({ nombre: i.nombre, estado: i.estado, via: i.via, orient: i.orient, espejo: !!i.espejo, escala: ESCALAS[i.regulador.escala] / ESCALAS[techo()] })),
      pantallas: visores.size,
      clip: { aMedias: clipAMedias, normal: Math.round(envioNormal * 10) / 10 },
      plan: { pro: plan.pro, plan: plan.plan, cuenta: plan.cuenta, restantes: Math.round(restantes()), extra: plan.extra, contando, agotado },
    }),
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', montarPanel, { once: true });
  else montarPanel();
  if (tardio) adoptarExistente();
}

})();
