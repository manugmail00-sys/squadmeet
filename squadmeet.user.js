// ==UserScript==
// @name         SquadMeet
// @version      1.7.7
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

/* SquadMeet 1.7.7 · https://squadmeet.app/ */
(function () {
'use strict';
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

// SquadMeet — señalización compartida por el anfitrión (squad.js) y los invitados (unirse/).
// Nuestro servidor (senal/worker.js) solo hace de cartero: reenvía OFFER/ANSWER/CANDIDATE entre ids
// dentro de la sala del grupo, que se llama como el id del anfitrión. Habla el protocolo de PeerJS y
// nuestros datos viajan en `metadata`. El vídeo y el audio nunca pasan por él: van directos entre
// navegadores.
//
// Se llega a él por dos puertas (src/puertas.js, que va pegado delante de este archivo): en España, durante
// el fútbol, las operadoras cortan la primera. Las dos llevan a la misma sala, así que da igual por cuál
// entre cada uno.

const SQUAD_ICE = [{"urls":["stun:stun.l.google.com:19302","stun:stun1.l.google.com:19302"]}];

const SquadSenal = (() => {
  const NUESTRO = ['wss://senal.squadmeet.app/sala/', 'wss://senal2.squadmeet.app/sala/'].filter(Boolean);
  // Cada servidor, con sus puertas. Solo queda el nuestro: el público de PeerJS, que era la reserva, abre la
  // conexión y la corta al primer mensaje (visto el 31/12/2026), y el amigo perdía ahí medio minuto.
  const SERVIDORES = [NUESTRO.map((u) => (sala, id, token) => `${u}${encodeURIComponent(sala)}?id=${encodeURIComponent(id)}&token=${token}`)];
  const puertas = crearPuertas(NUESTRO.map((u) => u.replace(/^ws/, 'http').replace(/\/sala\/$/, '/api/')));
  const LATIDO_MS = 5000;
  const RELEVO_MS = 2500; // lo que se espera a una puerta antes de llamar también a la otra

  function aleatorio(n) {
    const letras = 'abcdefghijkmnpqrstuvwxyz23456789';
    let s = '';
    for (const b of crypto.getRandomValues(new Uint8Array(n))) s += letras[b % letras.length];
    return s;
  }

  // Conexión con un servidor. Si se corta, vuelve a entrar con el mismo id y token. Si tiene dos puertas y la
  // primera no contesta en 2,5 s, o falla antes, se llama también a la otra y se queda la que conteste: nunca
  // las dos, porque el servidor cierra la conexión vieja del mismo id.
  // alEstado recibe 'conectando' | 'abierto' | 'id-ocupado' | 'error'.
  class Buzon {
    constructor({ urls, sala, id, token, alMensaje, alEstado }) {
      this.urls = urls;
      this.sala = sala;
      this.id = id;
      this.token = token;
      this.alMensaje = alMensaje;
      this.alEstado = alEstado || (() => {});
      this.cola = [];
      this.intentos = 0;
      this.cerrado = false;
      this.ws = null;             // la que ha contestado
      this.llamando = new Set();  // las que aún no
      this.conectar();
    }

    conectar() {
      if (this.cerrado) return;
      this.alEstado('conectando');
      this.porLlamar = this.urls.map((_, i) => i);
      if (this.urls[1] && puertas.actual()) this.porLlamar.reverse();
      this.llamar();
    }

    llamar() {
      clearTimeout(this.relevo);
      const i = this.porLlamar.shift();
      if (i === undefined) return;
      if (this.porLlamar.length) this.relevo = setTimeout(() => this.llamar(), RELEVO_MS);
      let ws;
      try { ws = new WebSocket(this.urls[i](this.sala, this.id, this.token)); } catch { this.llamar(); return; }
      this.llamando.add(ws);
      ws.onmessage = (e) => {
        if (this.ws !== ws) this.quedarse(ws, i);
        this.mudo = 0;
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
      ws.onclose = () => this.caida(ws);
    }

    quedarse(ws, i) {
      clearTimeout(this.relevo);
      this.porLlamar = [];
      this.llamando.delete(ws);
      for (const otra of this.llamando) this.colgar(otra);
      this.llamando.clear();
      this.ws = ws;
      if (this.urls[1]) puertas.usar(i);
      clearInterval(this.latido);
      this.latido = setInterval(() => {
        // El servidor contesta a cada latido. Si faltan dos respuestas, la conexión está muerta aunque el navegador
        // aún no lo sepa: es lo que pasa cuando el corte empieza con el grupo ya abierto.
        if (this.mudo >= 2) {
          this.colgar(ws);
          this.caida(ws);
        } else if (ws.readyState === 1) {
          ws.send('{"type":"HEARTBEAT"}');
          this.mudo++;
        }
      }, LATIDO_MS);
    }

    colgar(ws) {
      ws.onmessage = ws.onclose = null;
      ws.close();
    }

    caida(ws) {
      if (this.cerrado) return;
      if (this.ws !== ws) {
        this.llamando.delete(ws);
        if (this.porLlamar.length) { this.llamar(); return; }
        if (this.ws || this.llamando.size) return;
      }
      this.ws = null;
      this.abierto = false;
      clearInterval(this.latido);
      if (this.idOcupado) return;
      this.alEstado('conectando');
      const espera = Math.min(10000, 1000 * 2 ** this.intentos++);
      this.reintento = setTimeout(() => this.conectar(), espera);
    }

    enviar(type, dst, payload) {
      const texto = JSON.stringify({ type, dst, payload });
      if (this.abierto && this.ws.readyState === 1) this.ws.send(texto);
      else this.cola.push(texto);
    }

    cerrar() {
      this.cerrado = true;
      this.abierto = false;
      clearTimeout(this.reintento);
      clearTimeout(this.relevo);
      clearInterval(this.latido);
      for (const ws of [...this.llamando, this.ws]) if (ws) ws.close();
    }
  }

  // Un buzón por servidor (hoy, uno). Los mensajes que llegan traen `via` (por qué servidor), para contestar
  // por el mismo. alEstado los resume: 'abierto' si hay alguno abierto.
  class Cartero {
    constructor({ sala, id, token, alMensaje, alEstado }) {
      this.alEstado = alEstado || (() => {});
      this.estados = SERVIDORES.map(() => 'conectando');
      this.resumen = '';
      this.esperando = [];
      this.buzones = SERVIDORES.map((urls, via) => new Buzon({
        urls, sala, id, token,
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

  // STUN más las credenciales TURN que reparte /turn (una función de Cloudflare Pages). En España también se
  // corta: si falla o tarda 1,5 s, se le piden además a nuestro servidor por la segunda puerta. Si no llegan, se
  // queda en STUN, que basta para casi todas las conexiones, y se vuelven a pedir al minuto.
  const TURN = ['https://squadmeet-73y6k.pages.dev/turn', ...NUESTRO.slice(1).map((u) => u.replace(/^ws/, 'http').replace(/\/sala\/$/, '/api/turn'))];
  let iceGuardado = null;
  async function pedirTurn(url, limite) {
    const r = await fetch(url, { signal: AbortSignal.timeout(limite), cache: 'no-store' });
    const { iceServers } = await r.json();
    if (!r.ok || !Array.isArray(iceServers) || !iceServers.length) throw new Error('sin TURN');
    return iceServers;
  }
  async function servidoresIce() {
    if (iceGuardado && Date.now() < iceGuardado.hasta) return iceGuardado.lista;
    const [una, otra] = puertas.actual() ? [...TURN].reverse() : TURN;
    const primera = pedirTurn(una, 5000), turnos = [primera];
    if (otra) {
      turnos.push(new Promise((bien, mal) => {
        let segunda = null;
        const pedir = () => { segunda = segunda || pedirTurn(otra, 3500).then(bien, mal); };
        const t = setTimeout(pedir, 1500);
        primera.then(() => clearTimeout(t), pedir);
      }));
    }
    const turn = await Promise.any(turnos).catch(() => null);
    iceGuardado = { lista: turn ? [...SQUAD_ICE, ...turn] : SQUAD_ICE, hasta: Date.now() + (turn ? 3600e3 : 60e3) };
    return iceGuardado.lista;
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

  return { Cartero, Enlace, paquete, aleatorio, limitarVideo, servidoresIce, hayTurn, puertas };
})();

// SquadMeet — la oferta de Pro para siempre con fecha de fin: qué fiesta toca y cómo se dibuja. Es la misma pieza en la web
// (sitio/oferta.js, con src/oferta-web.js) y en el panel (squad.js); la mete en los dos sitios scripts/construir.mjs.
//   · El precio y la fecha van en config.json («oferta») y en senal/wrangler.jsonc (OFERTA), que es quien cobra.
//   · El nombre sale del idioma y de la zona horaria, porque Reyes no es fiesta en todas partes: en EE. UU. o el Reino Unido no se
//     celebra (allí es de Año Nuevo) y en Rumanía lo que hay el 6 de enero es Bobotează. Prueba: test/oferta.mjs.
const SquadOferta = (() => {
  // Con los nombres viejos de zona incluidos: Chrome sigue diciendo America/Buenos_Aires.
  const LATINOS = 'America/(Argentina/.+|Buenos_Aires|Catamarca|Cordoba|Jujuy|Mendoza|Rosario|Mexico_City|Cancun|Merida|Monterrey|Matamoros|Mazatlan|Chihuahua|Ojinaga|Ciudad_Juarez|Hermosillo|Tijuana|Ensenada|Santa_Isabel|Bahia_Banderas|Guatemala|El_Salvador|Tegucigalpa|Managua|Costa_Rica|Panama|Bogota|Lima|Caracas|Guayaquil|La_Paz|Asuncion|Montevideo|Santiago|Punta_Arenas|Coyhaique|Havana|Santo_Domingo|Puerto_Rico|Sao_Paulo|Bahia|Fortaleza|Recife|Belem|Manaus|Cuiaba|Campo_Grande|Porto_Velho|Boa_Vista|Rio_Branco|Porto_Acre|Araguaina|Maceio|Santarem|Eirunepe|Noronha)|Pacific/(Easter|Galapagos)';
  const FRANCESES = 'Europe/(Paris|Monaco|Brussels|Luxembourg|Zurich)|America/(Martinique|Guadeloupe|Cayenne|St_Barthelemy|Marigot|Miquelon|Toronto|Montreal)|Indian/Reunion|Pacific/(Tahiti|Marquesas|Gambier|Noumea)';
  const ZONAS = Object.entries({
    yennayer: 'Africa/(Algiers|Casablanca|El_Aaiun)',
    bobo: 'Europe/(Bucharest|Chisinau|Tiraspol)',
    befana: 'Europe/(Rome|Vatican|San_Marino)',
    epifania: 'Europe/(Stockholm|Helsinki|Mariehamn|Athens|Nicosia|Budapest|Sofia)|Asia/(Nicosia|Famagusta)',
    // Navidad ortodoxa (o armenia), el 6 o el 7 de enero. Ucrania la pasó al 25 de diciembre.
    navidad: 'Europe/(Belgrade|Podgorica|Skopje|Minsk|Moscow|Kaliningrad|Samara|Volgograd|Astrakhan|Saratov|Ulyanovsk|Kirov)|Asia/(Tbilisi|Yerevan|Yekaterinburg|Omsk|Novosibirsk|Barnaul|Tomsk|Novokuznetsk|Krasnoyarsk|Irkutsk|Chita|Yakutsk|Khandyga|Vladivostok|Ust-Nera|Magadan|Sakhalin|Srednekolymsk|Kamchatka|Anadyr)|Africa/(Addis_Ababa|Asmara|Asmera)',
    reyes: `Europe/(Madrid|Andorra|Lisbon|Paris|Monaco|Brussels|Amsterdam|Luxembourg|Zurich|Busingen|Vaduz|Berlin|Vienna|Warsaw|Zagreb|Prague|Bratislava|Ljubljana)|Atlantic/(Canary|Madeira|Azores)|Africa/Ceuta|${LATINOS}`,
  }).map(([fiesta, zonas]) => [fiesta, new RegExp(`^(${zonas})$`)]);
  const NOMBRES = {
    es: { reyes: 'Oferta de Reyes' },
    pt: { reyes: 'Oferta de Reis' },
    ro: { bobo: 'Ofertă de Bobotează' },
    fr: { galette: 'Offre Galette des rois', yennayer: 'Offre Yennayer', nuevo: 'Offre du Nouvel An' },
    en: { nuevo: 'New Year offer', reyes: 'Three Kings offer', befana: 'Befana offer', bobo: 'Bobotează offer', epifania: 'Epiphany offer', navidad: 'Christmas offer', yennayer: 'Yennayer offer' },
  };
  const DIBUJO = { reyes: ['coronas', 'morado'], galette: ['galette', 'morado'], nuevo: ['fiesta', 'rojo'], yennayer: ['fiesta', 'rojo'] };
  const zonaDeAqui = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } };
  function fiesta(lang, zona = zonaDeAqui()) {
    const suyas = NOMBRES[lang] || NOMBRES.en, unica = Object.keys(suyas);
    let cual = unica.length === 1 ? unica[0] : (ZONAS.find(([, r]) => r.test(zona)) || ['nuevo'])[0];
    if (lang === 'fr' && cual !== 'yennayer') cual = new RegExp(`^(${FRANCESES})$`).test(zona) ? 'galette' : 'nuevo';
    const [dibujo, tono] = DIBUJO[cual] || ['gorros', 'azul'];
    return { cual, nombre: suyas[cual], dibujo, tono };
  }

  // ── El dibujo: tres amigos de la escena de la portada (Ana, Leo y Sara), vestidos para la fiesta, que se asoman a la tarjeta.
  const N = '#141210', TRAZO = `stroke="${N}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"`;
  const AMIGOS = {
    ana: { x: 42, piel: '#8d5a3b', pelo: `<path d="M-22 2c-2-16 8-26 22-26s24 10 22 26c-4-10-12-14-22-14s-18 4-22 14z" fill="${N}"/>` },
    leo: { x: 120, piel: '#e8b48a', pelo: `<path d="M-22-2c0-16 10-24 22-24s22 8 22 24c-5-7-9-9-14-10-9 4-22 4-30 10z" fill="#7a4a24" ${TRAZO}/>` },
    sara: { x: 198, piel: '#c68b59', pelo: `<path d="M-25 14c-5-26 7-40 25-40s30 14 25 40l-7-20c-7 4-29 4-36 0z" fill="#c0392b" ${TRAZO}/>` },
  };
  const bolas = (sitios, color) => sitios.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3.6" fill="${color}" stroke="${N}" stroke-width="2.4"/>`).join('');
  const CORONAS = [
    ['M-19-13l-4-21 12 8L0-43l11 17 12-8-4 21q-19 6-38 0z', [[-23, -35], [0, -45], [23, -35]]],
    ['M-19-13l-3-19q11 7 12-1 5-8 10-9 5 1 10 9 1 8 12 1l-3 19q-19 6-38 0z', [[-22, -33], [0, -44], [22, -33]]],
    ['M-19-13l-5-17 11 5-1-14 14 9 14-9-1 14 11-5-5 17q-19 6-38 0z', [[-24, -31], [-14, -40], [14, -40], [24, -31]]],
  ];
  const corona = (i, color, joya) => `<path d="${CORONAS[i][0]}" fill="${color}" ${TRAZO}/><path d="M-19-18q19 6 38 0" fill="none" stroke="${N}" stroke-width="2.4"/>${bolas(CORONAS[i][1], joya)}<path d="M0-30l4 5-4 5-4-5z" fill="${joya}" stroke="${N}" stroke-width="2"/>`;
  const cucurucho = (color, raya) => `<path d="M-15-15L0-50l15 35q-15 6-30 0z" fill="${color}"/><path d="M-9-27q9 5 18 0M-5-39q5 3 10 0" fill="none" stroke="${raya}" stroke-width="4"/><path d="M-15-15L0-50l15 35q-15 6-30 0z" fill="none" ${TRAZO}/><circle cy="-51" r="5.5" fill="${raya}" stroke="${N}" stroke-width="2.6"/>`;
  const gorro = (color) => `<path d="M-21-10c-3-34 45-34 42 0z" fill="${color}" ${TRAZO}/><rect x="-24" y="-16" width="48" height="11" rx="5.5" fill="#fff" ${TRAZO}/><circle cy="-38" r="6.5" fill="#fff" stroke="${N}" stroke-width="2.8"/>`;
  const estrella = (x, y, r) => `<path d="M${[...Array(10)].map((_, i) => { const a = (i / 5 - 0.5) * Math.PI, q = i % 2 ? r * 0.46 : r; return `${(x + q * Math.cos(a)).toFixed(1)} ${(y + q * Math.sin(a)).toFixed(1)}`; }).join('L')}z" fill="#ffd43b" ${TRAZO}/>`;
  const PUESTO = {
    coronas: { ana: corona(0, '#2fd38a', '#fff'), leo: corona(1, '#ffd43b', '#ff6b57'), sara: corona(2, '#5b8cff', '#ffd43b') },
    galette: { leo: corona(0, '#ffd43b', '#ff6b57') },   // en Francia, la corona es de quien encuentra el haba en el roscón: una
    gorros: { ana: gorro('#5b8cff'), leo: gorro('#dc0d2b'), sara: gorro('#2fd38a') },
    fiesta: { ana: cucurucho('#5b8cff', '#ffd43b'), leo: cucurucho('#ffd43b', '#dc0d2b'), sara: cucurucho('#2fd38a', '#fff') },
  };
  // Miran abajo, al precio; los dos sin corona de la galette miran al que la tiene.
  function cabeza(quien, dibujo) {
    const { x, piel, pelo } = AMIGOS[quien], puesto = PUESTO[dibujo][quien], [dx, dy] = puesto ? [0, 2.2] : [quien === 'ana' ? 2.4 : -2.4, -1.6];
    const ojos = [-8, 8].map((o) => `<circle cx="${o}" cy="2" r="5.6" fill="#fff" stroke="${N}" stroke-width="2.4"/><circle cx="${o + dx}" cy="${2 + dy}" r="2.7" fill="${N}"/>`).join('');
    return `<g transform="translate(${x} 64)"><g class="of-cabeza of-${quien}">${quien === 'ana' && !puesto ? `<circle cy="-24" r="12" fill="${N}"/>` : ''}<circle r="22" cy="4" fill="${piel}" stroke="${N}" stroke-width="3"/>${pelo}<g class="of-ojos">${ojos}</g>${quien === 'leo' ? `<path d="M-2.4 1h4.8" stroke="${N}" stroke-width="2.4"/>` : ''}${puesto || ''}</g></g>`;
  }
  const CONFETI = [[12, 24, '#ffd43b', 20], [78, 14, '#fff', -25], [84, 46, '#2fd38a', 40], [160, 18, '#5b8cff', 15], [156, 48, '#ffd43b', -30], [230, 28, '#fff', 35]];
  function amigos(dibujo) {
    const detras = dibujo === 'gorros' ? `<g class="of-cabeza of-vara"><path d="M81 80V30" stroke="${N}" stroke-width="7"/><path d="M81 80V30" stroke="#e0a458" stroke-width="2.6"/>${estrella(81, 22, 17)}</g>`
      : dibujo === 'fiesta' ? CONFETI.map(([x, y, c, g]) => `<rect x="${x - 4}" y="${y - 3}" width="8" height="6" rx="1.5" transform="rotate(${g} ${x} ${y})" fill="${c}" stroke="${N}" stroke-width="2"/>`).join('') : '';
    const manos = Object.values(AMIGOS).map(({ x, piel }) => [x - 29, x + 29].map((m) => `<g transform="translate(${m} 7)"><rect x="-8" y="-5" width="16" height="13" rx="6" fill="${piel}" stroke="${N}" stroke-width="2.6"/><path d="M-2.7 1.5v5M2.7 1.5v5" stroke="${N}" stroke-width="2"/></g>`).join('')).join('');
    return `<svg class="of-asomados" viewBox="0 0 240 76" aria-hidden="true">${detras}${Object.keys(AMIGOS).map((q) => cabeza(q, dibujo)).join('')}</svg><svg class="of-manos" viewBox="0 0 240 16" aria-hidden="true">${manos}</svg>`;
  }
  // El de la barra: una corona, la estrella de quien va cantando por las casas o un cucurucho.
  const icono = (dibujo) => (dibujo === 'gorros' ? `<svg class="of-icono" viewBox="0 0 40 40" aria-hidden="true">${estrella(20, 21, 17)}</svg>`
    : `<svg class="of-icono" viewBox="${dibujo === 'fiesta' ? '-22 -58 44 48' : '-28 -50 56 41'}" aria-hidden="true">${dibujo === 'fiesta' ? cucurucho('#5b8cff', '#ffd43b') : corona(0, '#ffd43b', '#ff6b57')}</svg>`);
  return { fiesta, amigos, icono };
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
  // La de Chrome Web Store: solo ahí se puede escribir una reseña.
  const DE_TIENDA = '__TIENDA__' === 'si';
  const VERSION = '1.7.7';
  const MAX_GRATIS = 3, MAX_PRO = 5;  // amigos por grupo: gratis y con Pro
  // «Continuar con Google» (solo con la extensión: el inicio de sesión acaba en squadmeet.app y el puente
  // lo trae aquí). Sale si al construir hay Google configurado.
  const GOOGLE = 'si' === 'si';
  const FPS = 24;
  const FPS_VISOR = 24;
  // El ritmo lo marca solo nuestro reloj. Si la captura del lienzo (o el tope del envío) va a los mismos
  // fps que el dibujo, son dos relojes parecidos que chocan: el fotograma que llega un poco antes de
  // tiempo se tira. Medido: de 24 dibujados salían 20, y a destiempo. Por eso van con margen.
  const FPS_CAPTURA = 60;
  const MARGEN_FPS = 1.5;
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
      pausaTitulo: 'SquadMeet está en pausa', pausaTexto: 'Hay un problema con Ome.tv y lo estamos arreglando. Ahora no se pueden crear grupos. Puedes seguir en Ome.tv con tu cámara, como siempre.', pausaMes: 'Tu mensualidad no pierde nada: te regalaremos los días de pausa.', pausaSiempre: 'Tu Pro para siempre sigue siendo tuyo.', pausaNota: '¿Te hemos avisado de que ya funciona? Reinicia el navegador para tener la última versión.', avisameVuelta: 'Avísame cuando vuelva', avisameHecho: (c) => `Te escribiremos a <b>${c}</b> cuando vuelva.`, avisame: 'Avísame si SquadMeet deja de funcionar', sinClave: 'No hay clave: entrarás en SquadMeet con el correo que uses aquí.', sinClaveCon: (c) => `No hay clave: entra en SquadMeet con <b>${c}</b> donde quieras usarlo.`,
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
      empezarMovil: 'Ya podéis empezar: minimiza este panel (–) y pulsa Iniciar en Ome.tv.',
      empezarPc: 'Ya podéis empezar: pulsa Iniciar en Ome.tv.',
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
      ofertaHasta: (d) => `Hasta el ${d}`, ofertaLuego: (p) => `Luego, ${p}`, ofertaComprar: (p) => `Comprar por ${p}`, ofertaMini: (p) => `Pro por ${p}`, ofertaMes: '2,49 € al mes', ofertaUnidades: [['día', 'días'], ['hora', 'horas'], ['min', 'min']],
      proSiempre: '5,99 €', proSiempreSub: 'para siempre', proMensual: '2,49 €', proMensualSub: 'al mes',
      ventajasPro: ['Sin límite de tiempo', 'Hasta 5 amigos en el grupo', 'HD para tus amigos', 'Chat del grupo y votos'],
      cancelar: 'Cancelar',
      correoEtiqueta: 'Tu correo (será tu cuenta: úsalo también al pagar)', correoPlaceholder: 'tucorreo@ejemplo.com',
      pagarasCon: (c) => `Pagarás con tu cuenta, <b>${c}</b>.`, entraParaComprar: 'Escribe tu correo y elige un plan. Será tu cuenta, sin contraseña: con él entrarás desde otros navegadores.',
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
      valoraTexto: '¿Qué te parece SquadMeet? Tu opinión ayuda a otros a decidirse.', valoraSi: 'Escribir una reseña', valoraNo: 'Ahora no',
    },
    en: {
      pausaTitulo: 'SquadMeet is paused', pausaTexto: 'There’s a problem with Ome.tv and we’re fixing it. You can’t create groups right now. You can keep using Ome.tv with your own camera, as usual.', pausaMes: 'You won’t lose any of your month: we’ll give you the paused days for free.', pausaSiempre: 'Your Pro forever stays yours.', pausaNota: 'Did we tell you it’s working again? Restart your browser to get the latest version.', avisameVuelta: 'Tell me when it’s back', avisameHecho: (c) => `We’ll email <b>${c}</b> when it’s back.`, avisame: 'Email me if SquadMeet stops working', sinClave: 'There’s no key: you’ll sign in to SquadMeet with the email you use here.', sinClaveCon: (c) => `There’s no key: sign in to SquadMeet with <b>${c}</b> wherever you want to use it.`,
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
      empezarMovil: "You're ready: minimize this panel (–) and press Start on Ome.tv.",
      empezarPc: "You're ready: press Start on Ome.tv.",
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
      ofertaHasta: (d) => `Until ${d}`, ofertaLuego: (p) => `Then ${p}`, ofertaComprar: (p) => `Buy for ${p}`, ofertaMini: (p) => `Pro for ${p}`, ofertaMes: '€2.49 a month', ofertaUnidades: [['day', 'days'], ['hour', 'hours'], ['min', 'min']],
      proSiempre: '€5.99', proSiempreSub: 'forever', proMensual: '€2.49', proMensualSub: 'a month',
      ventajasPro: ['No time limit', 'Up to 5 friends in the group', 'HD for your friends', 'Group chat and voting'],
      cancelar: 'Cancel',
      correoEtiqueta: 'Your email (it becomes your account: pay with it too)', correoPlaceholder: 'you@example.com',
      pagarasCon: (c) => `You’ll pay with your account, <b>${c}</b>.`, entraParaComprar: 'Type your email and pick a plan. It becomes your account, no password: you’ll use it to sign in on other browsers.',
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
      valoraTexto: 'What do you think of SquadMeet? Your review helps others decide.', valoraSi: 'Write a review', valoraNo: 'Not now',
    },
    fr: {
      pausaTitulo: 'SquadMeet est en pause', pausaTexto: 'Il y a un problème avec Ome.tv et nous le corrigeons. Impossible de créer un groupe pour l’instant. Tu peux continuer sur Ome.tv avec ta caméra, comme d’habitude.', pausaMes: 'Tu ne perds rien de ton mois : nous t’offrirons les jours de pause.', pausaSiempre: 'Ton Pro à vie reste à toi.', pausaNota: 'On t’a prévenu que ça remarche ? Redémarre ton navigateur pour avoir la dernière version.', avisameVuelta: 'Préviens-moi au retour', avisameHecho: (c) => `Nous écrirons à <b>${c}</b> dès son retour.`, avisame: 'Préviens-moi si SquadMeet ne marche plus', sinClave: 'Il n’y a pas de clé : tu te connecteras à SquadMeet avec l’e-mail utilisé ici.', sinClaveCon: (c) => `Il n’y a pas de clé : connecte-toi à SquadMeet avec <b>${c}</b> là où tu veux l’utiliser.`,
      esperando: 'Quand ton ami appuiera sur Démarrer, l’autre personne apparaîtra ici',
      buscando: 'Recherche de quelqu’un…',
      anfitrion: 'Hôte',
      amigo: (i) => `Ami ${i}`,
      tuAmigo: 'Ton ami',
      yaHablabas: 'Tu parlais déjà avec quelqu’un : appuie sur « Suivant » dans Ome.tv pour que la prochaine personne vous voie tous.',
      sinPermiso: 'Ome.tv n’a pas accès à la caméra et au micro. Autorise-les pour ce site dans les réglages du navigateur, puis appuie de nouveau sur le bouton.',
      sinCamara: 'Impossible d’ouvrir la caméra. Ferme-la dans les autres applis et réessaie.',
      falloConTurn: (n) => `${n} n’a pas pu se connecter. Dis-lui de fermer la page et de rouvrir le lien.`,
      falloSinTurn: (n) => `${n} n’a pas pu se connecter : vos réseaux bloquent la connexion directe (fréquent en données mobiles). Dis-lui d’essayer en Wi-Fi.`,
      seUne: (n) => `${n} a rejoint le groupe`,
      sacado: (n) => `Tu as retiré ${n}`,
      sale: (n) => `${n} est parti`,
      abrir: 'Ouvrir SquadMeet',
      presentacion: (n) => `Va sur Ome.tv avec jusqu’à ${n} amis à la fois. Ils n’ont qu’un lien à ouvrir.`,
      escritorio: 'Sur téléphone, Ome.tv ne permet de discuter que dans la version ordinateur. Active-la et appuie de nouveau sur SquadMeet :',
      escritorioSafari: 'iPhone : touche aA (ou ⋯) → « Version pour ordinateur », le bouton (pas les réglages). ome.tv s’ouvrira.',
      escritorioChrome: 'Android : menu ⋮ → « Version pour ordinateur ».',
      recordarEscritorio: 'Pour que Safari garde la version ordinateur : aA (ou ⋯) → « Réglages du site web » → « Version pour ordinateur ».',
      loginSafari: 'Connecte-toi avec Facebook : avec Google, Safari reste bloqué au chargement. Pas de Facebook ? Dans Réglages → Apps → Safari, désactive « Empêcher le suivi sur plusieurs domaines » et « Bloquer les pop-up », puis recharge la page.',
      favoritoListo: '✓ Le favori fonctionne.',
      favoritoSiguiente: 'Ouvre maintenant ome.tv en version ordinateur et touche-le là-bas.',
      abrirOme: 'Ouvrir ome.tv',
      preparando: 'Préparation de la caméra…',
      reanudar: 'Reprendre le groupe',
      crearNuevo: 'En créer un nouveau',
      crear: 'Créer un groupe',
      tu: 'Toi',
      silenciado: 'Micro coupé',
      enGrupo: 'Dans le groupe',
      camaraApagada: 'Caméra coupée',
      reconectando: 'Reconnexion…',
      entrando: 'Connexion…',
      confirmarSacar: (n) => `Confirmer : retirer ${n}`,
      sacar: 'Retirer',
      sacarA: (n) => `Retirer ${n} du groupe`,
      sacarTitulo: 'Retirer du groupe',
      silenciar: 'Couper le micro',
      quitarSilencio: 'Rétablir le micro',
      silenciarA: (n) => `Couper le micro de ${n}`,
      quitarSilencioA: (n) => `Rétablir le micro de ${n}`,
      huecos: (n) => (n === 1 ? '1 place libre' : `${n} places libres`),
      hueco: 'Place libre',
      enlace: 'Lien pour tes amis',
      conectando: 'Connexion…',
      enlaceGrupo: 'Lien du groupe',
      copiarEnlace: 'Copier le lien',
      copiar: 'Copier',
      compartirEnlace: 'Partager le lien',
      compartir: 'Partager',
      volumen: 'Volume de tes amis',
      seguro: 'Sûr ? Appuie encore',
      terminar: 'Terminer le groupe',
      minimizar: 'Réduire',
      invertir: 'Inverser ton image',
      empezarMovil: 'C’est prêt : réduis ce panneau (–) et appuie sur Démarrer dans Ome.tv.',
      empezarPc: 'C’est prêt : appuie sur Démarrer dans Ome.tv.',
      cuandoMovil: 'Quand ils seront là, réduis ce panneau (–) et appuie sur Démarrer dans Ome.tv.',
      cuandoPc: 'Quand ils seront là, appuie sur Démarrer dans Ome.tv : l’inconnu vous verra tous.',
      invitacionTitulo: 'Rejoins mon groupe',
      invitacionTexto: 'Viens avec moi sur Ome.tv :',
      ruta: 'join', precios: 'fr/#pricing',
      hazPro: 'Passer à Pro',
      tiempoHoy: 'Temps gratuit aujourd’hui',
      ganar30: '+30 min : invite sur WhatsApp', gana30: '+30 min gratuites si tu invites quelqu’un :',
      invitarPor: (red) => `Inviter sur ${red}`, copiarMensaje: 'Copier le message', otraApp: 'Inviter avec une autre appli',
      mensajeCopiado: 'Message copié. Colle-le où tu veux.', pegaInstagram: 'Message copié. Colle-le dans une discussion Instagram.', pegaMessenger: 'Message copié. Colle-le dans une discussion Messenger.', copiar1: 'Copier', otra1: 'Autre',
      mensajeInvitar: 'Essaie SquadMeet : tu vas sur Ome.tv avec tes amis, tous dans la même image.',
      ultimoMinuto: 'Il reste 1 minute gratuite aujourd’hui.',
      clip: 'Enregistrer un clip de 30 s', clipParar: 'Arrêter', clipGraba: (n) => `${n} enregistre un clip`, clipGuardado: 'Clip enregistré', clipMal: 'Le clip n’a pas pu être enregistré.',
      clipEnviando: 'Envoi des clips à tes amis. Ne ferme pas encore cette page.',
      clipsHoy: 'Vos clips du jour', clipNum: (n) => `Clip ${n}`, clipVer: 'Voir le clip', clipGuardar: 'Enregistrer', clipBorrar: 'Supprimer le clip', cerrar1: 'Fermer',
      clipNota: 'Enregistre-les avant de fermer cette page. Si tu les publies, demande d’abord à l’inconnu et à tes amis.',
      clipSales: 'Si tu ouvres TikTok maintenant, ta caméra s’arrête. Le clip t’attendra ici à la fin.', clipArrastra: 'Vidéo téléchargée. Fais-la glisser sur la page TikTok qui vient de s’ouvrir.',
      escritorioTitulo: 'Pour qu’Ome.tv s’ouvre toujours ainsi', hecho1: 'C’est fait',
      acabaConversacion: 'Ton temps gratuit du jour est écoulé. Terminez cette conversation : au passage à la suivante, le groupe se met en pause.',
      agotadoTitulo: 'Ton temps gratuit du jour est écoulé',
      agotadoTexto: 'Demain, tu auras 45 minutes de plus. Pour continuer maintenant, passe à Pro :',
      agotadoTextoPausa: 'Ton groupe est en pause. Invite quelqu’un, gagne 30 minutes et continue avec les mêmes amis, ou passe à Pro. Demain, tu auras 45 minutes de plus.',
      agotadoTextoExtra: 'Demain, tu auras 45 minutes de plus. Pour continuer maintenant, invite quelqu’un et gagne 30 minutes, ou passe à Pro :',
      ofertaHasta: (d) => `Jusqu’au ${d}`, ofertaLuego: (p) => `Ensuite, ${p}`, ofertaComprar: (p) => `Acheter pour ${p}`, ofertaMini: (p) => `Pro pour ${p}`, ofertaMes: '2,49 € par mois', ofertaUnidades: [['jour', 'jours'], ['heure', 'heures'], ['min', 'min']],
      proSiempre: '5,99 €', proSiempreSub: 'pour toujours', proMensual: '2,49 €', proMensualSub: 'par mois',
      ventajasPro: ['Sans limite de temps', 'Jusqu’à 5 amis dans le groupe', 'HD pour tes amis', 'Chat du groupe et votes'],
      cancelar: 'Annuler',
      correoEtiqueta: 'Ton e-mail (ce sera ton compte : utilise-le aussi pour payer)', correoPlaceholder: 'toi@exemple.com',
      pagarasCon: (c) => `Tu paieras avec ton compte, <b>${c}</b>.`, entraParaComprar: 'Écris ton e-mail et choisis une formule. Ce sera ton compte, sans mot de passe : il te servira à te connecter sur d’autres navigateurs.',
      esperandoTitulo: 'Termine le paiement sur Whop',
      esperandoTexto: (c) => `Termine le paiement dans la fenêtre Whop. Dès que c’est fait, Pro s’active ici tout seul, sur ton compte <b>${c}</b>. Ne ferme pas ome.tv.`,
      reabrirPago: 'Rouvrir le paiement',
      otroCorreo: 'Changer d’e-mail', yaPro: 'Tu es Pro !',
      bienvenidaTexto: 'Pro est activé sur ton compte. Tu as maintenant :', empezar: 'C’est parti',
      bienvenidaNota: (c) => `Ton compte est ${c}. Sur un autre navigateur ou sur ton téléphone, appuie sur « Se connecter » et écris cet e-mail.`,
      entrar: 'Se connecter', yaTienesCuenta: 'Déjà un compte ? Se connecter', entrarTitulo: 'Connecte-toi à ton compte',
      entrarTexto: 'Sans mot de passe : on t’envoie un code à 6 chiffres. Si ton compte a Pro, il s’active ici.',
      google: 'Continuer avec Google', oCorreo: 'ou avec ton e-mail', mandarCodigo: 'M’envoyer un code', mandando: 'Envoi…',
      codigoTitulo: 'Regarde tes e-mails', codigoTexto: (c) => `Écris le code à 6 chiffres envoyé à <b>${c}</b>.`,
      codigoNota: 'Rien reçu ? Regarde dans les spams.', reenviar: 'Renvoyer le code', entrarBoton: 'Se connecter', comprobandoCodigo: 'Vérification…',
      hasEntrado: 'Tu es connecté', miCuenta: 'Mon compte', salir: 'Se déconnecter', cuentaRuta: 'en/account/',
      proActivo: (p, fin, renueva) => (p !== 'mensual' ? 'Pro pour toujours' : `${renueva ? 'Pro mensuel · prochain paiement le' : 'Pro jusqu’au'} ${new Date(fin).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}${renueva ? '' : ' (sans renouvellement)'}`),
      gestionar: 'Gérer ou résilier', volverSuscribir: 'Me réabonner', mensualNota: 'Se renouvelle chaque mois. Tu résilies quand tu veux.',
      errores: {
        correo: 'Vérifie ton adresse e-mail.',
        'sin-correo': 'On ne peut pas envoyer d’e-mails pour le moment. Réessaie un peu plus tard.', envio: 'L’e-mail n’a pas pu être envoyé. Réessaie un peu plus tard.',
        codigo: 'Ce code n’est pas bon. Vérifie-le dans l’e-mail.', caducado: 'Ce code n’est plus valable. Demandes-en un autre.', usada: 'Cette clé est déjà sur un autre compte. Écris-nous si c’est la tienne.',
        despacio: 'Trop d’essais. Attends un peu.',
        cuenta: 'Connecte-toi d’abord à ton compte.', pago: 'Le paiement n’a pas pu s’ouvrir. Réessaie un peu plus tard.', pronto: 'Le paiement sera disponible dans quelques heures. Réessaie plus tard.',
        red: 'Pas de connexion avec SquadMeet. Réessaie un peu plus tard.',
      },
      chat: 'Chat du groupe', escribir: 'Écris au groupe…', enviar: 'Envoyer', chatVacio: 'Vous seuls le voyez.',
      votos: (n, total) => `${n} sur ${total} ${n === 1 ? 'veut' : 'veulent'} passer au suivant`, sinVotos: 'Personne n’a demandé à passer au suivant',
      valoraTexto: 'Que penses-tu de SquadMeet ? Ton avis aide les autres à se décider.', valoraSi: 'Écrire un avis', valoraNo: 'Pas maintenant',
    },
    pt: {
      pausaTitulo: 'O SquadMeet está em pausa', pausaTexto: 'Há um problema com o Ome.tv e estamos a resolvê-lo. Agora não se podem criar grupos. Podes continuar no Ome.tv com a tua câmara, como sempre.', pausaMes: 'Não perdes nada do teu mês: oferecemos-te os dias de pausa.', pausaSiempre: 'O teu Pro para sempre continua a ser teu.', pausaNota: 'Avisámos-te de que já funciona? Reinicia o navegador para teres a última versão.', avisameVuelta: 'Avisa-me quando voltar', avisameHecho: (c) => `Escrevemos para <b>${c}</b> quando voltar.`, avisame: 'Avisa-me se o SquadMeet deixar de funcionar', sinClave: 'Não há chave: entras no SquadMeet com o e-mail que usares aqui.', sinClaveCon: (c) => `Não há chave: entra no SquadMeet com <b>${c}</b> onde o quiseres usar.`,
      esperando: 'Quando o teu amigo carregar em Iniciar, a outra pessoa aparece aqui',
      buscando: 'À procura de alguém…',
      anfitrion: 'Anfitrião',
      amigo: (i) => `Amigo ${i}`,
      tuAmigo: 'O teu amigo',
      yaHablabas: 'Já estavas a falar com alguém: carrega em «Seguinte» no Ome.tv para a próxima pessoa vos ver a todos.',
      sinPermiso: 'O Ome.tv não tem autorização para usar a câmara e o microfone. Ativa-a nas definições deste site no navegador e carrega outra vez no botão.',
      sinCamara: 'Não foi possível abrir a câmara. Fecha-a nas outras apps e tenta de novo.',
      falloConTurn: (n) => `${n} não conseguiu ligar-se. Pede que feche a página e volte a abrir o link.`,
      falloSinTurn: (n) => `${n} não conseguiu ligar-se: as vossas redes bloqueiam a ligação direta (acontece muito com dados móveis). Pede que tente com Wi-Fi.`,
      seUne: (n) => `${n} entrou no grupo`,
      sacado: (n) => `Retiraste ${n}`,
      sale: (n) => `${n} saiu`,
      abrir: 'Abrir o SquadMeet',
      presentacion: (n) => `Entra no Ome.tv com até ${n} amigos ao mesmo tempo. Eles só têm de abrir um link.`,
      escritorio: 'No telemóvel, o Ome.tv só deixa conversar na versão para computador. Ativa-a e carrega outra vez no SquadMeet:',
      escritorioSafari: 'iPhone: toca em aA (ou ⋯) → «Pedir site para computador», o botão (não as definições). O ome.tv abre-se.',
      escritorioChrome: 'Android: menu ⋮ → «Site para computador».',
      recordarEscritorio: 'Para o Safari se lembrar da versão para computador: aA (ou ⋯) → «Definições do site» → «Pedir site para computador».',
      loginSafari: 'Inicia sessão com o Facebook: com o Google, o Safari fica a carregar. Sem Facebook? Em Definições → Apps → Safari, desativa «Impedir seguimento entre sites» e «Bloquear pop-ups» e recarrega a página.',
      favoritoListo: '✓ O favorito funciona.',
      favoritoSiguiente: 'Agora abre o ome.tv na versão para computador e toca nele lá.',
      abrirOme: 'Abrir o ome.tv',
      preparando: 'A preparar a câmara…',
      reanudar: 'Retomar o grupo',
      crearNuevo: 'Criar um novo',
      crear: 'Criar grupo',
      tu: 'Tu',
      silenciado: 'Sem som',
      enGrupo: 'No grupo',
      camaraApagada: 'Câmara desligada',
      reconectando: 'A ligar de novo…',
      entrando: 'A entrar…',
      confirmarSacar: (n) => `Confirmar: retirar ${n}`,
      sacar: 'Retirar',
      sacarA: (n) => `Retirar ${n} do grupo`,
      sacarTitulo: 'Retirar do grupo',
      silenciar: 'Silenciar',
      quitarSilencio: 'Repor o som',
      silenciarA: (n) => `Silenciar ${n}`,
      quitarSilencioA: (n) => `Repor o som de ${n}`,
      huecos: (n) => (n === 1 ? '1 lugar livre' : `${n} lugares livres`),
      hueco: 'Lugar livre',
      enlace: 'Link para os teus amigos',
      conectando: 'A ligar…',
      enlaceGrupo: 'Link do grupo',
      copiarEnlace: 'Copiar o link',
      copiar: 'Copiar',
      compartirEnlace: 'Partilhar o link',
      compartir: 'Partilhar',
      volumen: 'Volume dos teus amigos',
      seguro: 'De certeza? Carrega outra vez',
      terminar: 'Terminar o grupo',
      minimizar: 'Minimizar',
      invertir: 'Inverter a tua imagem',
      empezarMovil: 'Já podem começar: minimiza este painel (–) e carrega em Iniciar no Ome.tv.',
      empezarPc: 'Já podem começar: carrega em Iniciar no Ome.tv.',
      cuandoMovil: 'Quando entrarem, minimiza este painel (–) e carrega em Iniciar no Ome.tv.',
      cuandoPc: 'Quando entrarem, carrega em Iniciar no Ome.tv e o desconhecido vê-vos a todos.',
      invitacionTitulo: 'Entra no meu grupo',
      invitacionTexto: 'Vem comigo para o Ome.tv:',
      ruta: 'join', precios: 'pt/#pricing',
      hazPro: 'Aderir ao Pro',
      tiempoHoy: 'Tempo grátis de hoje',
      ganar30: '+30 min: convida no WhatsApp', gana30: '+30 min grátis se convidares alguém:',
      invitarPor: (red) => `Convidar pelo ${red}`, copiarMensaje: 'Copiar a mensagem', otraApp: 'Convidar com outra app',
      mensajeCopiado: 'Mensagem copiada. Cola-a onde quiseres.', pegaInstagram: 'Mensagem copiada. Cola-a numa conversa do Instagram.', pegaMessenger: 'Mensagem copiada. Cola-a numa conversa do Messenger.', copiar1: 'Copiar', otra1: 'Outra app',
      mensajeInvitar: 'Experimenta o SquadMeet: entras no Ome.tv com os teus amigos, todos na mesma imagem.',
      ultimoMinuto: 'Resta 1 minuto grátis hoje.',
      clip: 'Gravar um clip de 30 s', clipParar: 'Parar', clipGraba: (n) => `${n} está a gravar um clip`, clipGuardado: 'Clip guardado', clipMal: 'Não foi possível gravar o clip.',
      clipEnviando: 'A enviar os clips aos teus amigos. Não feches já esta página.',
      clipsHoy: 'Os vossos clips de hoje', clipNum: (n) => `Clip ${n}`, clipVer: 'Ver o clip', clipGuardar: 'Guardar', clipBorrar: 'Apagar o clip', cerrar1: 'Fechar',
      clipNota: 'Guarda-os antes de fechares esta página. Se os publicares, pede autorização ao desconhecido e aos teus amigos.',
      clipSales: 'Se abrires o TikTok agora, a tua câmara para. O clip espera por ti aqui no fim.', clipArrastra: 'Vídeo transferido. Arrasta-o para a página do TikTok que se abriu.',
      escritorioTitulo: 'Para o Ome.tv abrir sempre assim', hecho1: 'Já está',
      acabaConversacion: 'O teu tempo grátis de hoje acabou. Terminem esta conversa: ao passar à seguinte, o grupo fica em pausa.',
      agotadoTitulo: 'O teu tempo grátis de hoje acabou',
      agotadoTexto: 'Amanhã tens outros 45 minutos. Para continuar agora, adere ao Pro:',
      agotadoTextoPausa: 'O teu grupo está em pausa. Convida alguém, ganha 30 minutos e continua com os mesmos amigos, ou adere ao Pro. Amanhã tens outros 45 minutos.',
      agotadoTextoExtra: 'Amanhã tens outros 45 minutos. Para continuar agora, convida alguém e ganha mais 30, ou adere ao Pro:',
      ofertaHasta: (d) => `Até ${d}`, ofertaLuego: (p) => `Depois, ${p}`, ofertaComprar: (p) => `Comprar por ${p}`, ofertaMini: (p) => `Pro por ${p}`, ofertaMes: '2,49 € por mês', ofertaUnidades: [['dia', 'dias'], ['hora', 'horas'], ['min', 'min']],
      proSiempre: '5,99 €', proSiempreSub: 'para sempre', proMensual: '2,49 €', proMensualSub: 'por mês',
      ventajasPro: ['Sem limite de tempo', 'Até 5 amigos no grupo', 'HD para os teus amigos', 'Chat do grupo e votos'],
      cancelar: 'Cancelar',
      correoEtiqueta: 'O teu e-mail (será a tua conta: usa-o também para pagar)', correoPlaceholder: 'tu@exemplo.com',
      pagarasCon: (c) => `Vais pagar com a tua conta, <b>${c}</b>.`, entraParaComprar: 'Escreve o teu e-mail e escolhe um plano. Será a tua conta, sem palavra-passe: é com ele que entras noutros navegadores.',
      esperandoTitulo: 'Conclui o pagamento na Whop',
      esperandoTexto: (c) => `Conclui o pagamento na janela da Whop. Assim que acabar, o Pro ativa-se aqui sozinho, na tua conta <b>${c}</b>. Não feches o ome.tv.`,
      reabrirPago: 'Abrir o pagamento outra vez',
      otroCorreo: 'Mudar de e-mail', yaPro: 'Já és Pro!',
      bienvenidaTexto: 'O Pro está ativo na tua conta. Já tens:', empezar: 'Começar',
      bienvenidaNota: (c) => `A tua conta é ${c}. Noutro navegador ou no telemóvel, carrega em «Entrar» e escreve este e-mail.`,
      entrar: 'Entrar', yaTienesCuenta: 'Já tens conta? Entrar', entrarTitulo: 'Entra na tua conta',
      entrarTexto: 'Sem palavras-passe: enviamos-te um código de 6 algarismos. Se a tua conta tiver Pro, ativa-se aqui.',
      google: 'Continuar com o Google', oCorreo: 'ou com o teu e-mail', mandarCodigo: 'Enviar-me um código', mandando: 'A enviar…',
      codigoTitulo: 'Vê o teu e-mail', codigoTexto: (c) => `Escreve o código de 6 algarismos que enviámos para <b>${c}</b>.`,
      codigoNota: 'Não chegou? Vê no spam.', reenviar: 'Enviar outra vez', entrarBoton: 'Entrar', comprobandoCodigo: 'A verificar…',
      hasEntrado: 'Entraste na tua conta', miCuenta: 'A minha conta', salir: 'Sair', cuentaRuta: 'en/account/',
      proActivo: (p, fin, renueva) => (p !== 'mensual' ? 'Pro para sempre' : `${renueva ? 'Pro mensal · próximo pagamento a' : 'Pro até'} ${new Date(fin).toLocaleDateString('pt-PT', { day: 'numeric', month: 'long' })}${renueva ? '' : ' (não se renova)'}`),
      gestionar: 'Gerir ou cancelar', volverSuscribir: 'Voltar a subscrever', mensualNota: 'Renova-se todos os meses. Cancelas quando quiseres.',
      errores: {
        correo: 'Verifica o teu e-mail.',
        'sin-correo': 'Neste momento não conseguimos enviar e-mails. Tenta daqui a pouco.', envio: 'Não conseguimos enviar o e-mail. Tenta daqui a pouco.',
        codigo: 'Esse código não está certo. Confirma-o no e-mail.', caducado: 'Esse código já não é válido. Pede outro.', usada: 'Essa chave já está noutra conta. Escreve-nos se for tua.',
        despacio: 'Demasiadas tentativas. Espera um pouco.',
        cuenta: 'Entra primeiro na tua conta.', pago: 'Não conseguimos abrir o pagamento. Tenta daqui a pouco.', pronto: 'O pagamento estará disponível dentro de algumas horas. Tenta mais tarde.',
        red: 'Sem ligação ao SquadMeet. Tenta daqui a pouco.',
      },
      chat: 'Chat do grupo', escribir: 'Escreve ao grupo…', enviar: 'Enviar', chatVacio: 'Só vocês o veem.',
      votos: (n, total) => `${n} de ${total} ${n === 1 ? 'quer' : 'querem'} passar ao seguinte`, sinVotos: 'Ninguém pediu para passar ao seguinte',
      valoraTexto: 'O que achas do SquadMeet? A tua opinião ajuda outros a decidir.', valoraSi: 'Escrever uma avaliação', valoraNo: 'Agora não',
    },
    ro: {
      pausaTitulo: 'SquadMeet este în pauză', pausaTexto: 'Există o problemă cu Ome.tv și o rezolvăm. Acum nu se pot crea grupuri. Poți continua pe Ome.tv cu camera ta, ca de obicei.', pausaMes: 'Nu pierzi nimic din lună: îți oferim gratuit zilele de pauză.', pausaSiempre: 'Pro pentru totdeauna rămâne al tău.', pausaNota: 'Te-am anunțat că funcționează din nou? Repornește browserul ca să ai ultima versiune.', avisameVuelta: 'Anunță-mă când revine', avisameHecho: (c) => `Îți scriem la <b>${c}</b> când revine.`, avisame: 'Anunță-mă dacă SquadMeet nu mai funcționează', sinClave: 'Nu există cheie: intri în SquadMeet cu e-mailul folosit aici.', sinClaveCon: (c) => `Nu există cheie: intră în SquadMeet cu <b>${c}</b> oriunde vrei să-l folosești.`,
      esperando: 'Când prietenul tău apasă Start, cealaltă persoană apare aici',
      buscando: 'Căutăm pe cineva…',
      anfitrion: 'Gazdă',
      amigo: (i) => `Prieten ${i}`,
      tuAmigo: 'Prietenul tău',
      yaHablabas: 'Vorbeai deja cu cineva: apasă „Următorul” pe Ome.tv ca persoana următoare să vă vadă pe toți.',
      sinPermiso: 'Ome.tv nu are acces la cameră și la microfon. Permite accesul din setările browserului pentru acest site și apasă din nou butonul.',
      sinCamara: 'Camera nu a putut fi deschisă. Închide-o în celelalte aplicații și încearcă din nou.',
      falloConTurn: (n) => `${n} nu s-a putut conecta. Spune-i să închidă pagina și să deschidă din nou linkul.`,
      falloSinTurn: (n) => `${n} nu s-a putut conecta: rețelele voastre blochează conexiunea directă (se întâmplă des pe date mobile). Spune-i să încerce pe Wi-Fi.`,
      seUne: (n) => `${n} a intrat în grup`,
      sacado: (n) => `Ai scos pe ${n} din grup`,
      sale: (n) => `${n} a ieșit`,
      abrir: 'Deschide SquadMeet',
      presentacion: (n) => `Intră pe Ome.tv cu până la ${n} prieteni deodată. Ei doar deschid un link.`,
      escritorio: 'Pe telefon, Ome.tv te lasă să vorbești doar în versiunea pentru computer. Activeaz-o și apasă din nou SquadMeet:',
      escritorioSafari: 'iPhone: atinge aA (sau ⋯) → „Solicitați site desktop”, butonul (nu setările). Se deschide ome.tv.',
      escritorioChrome: 'Android: meniul ⋮ → „Site pentru computer”.',
      recordarEscritorio: 'Ca Safari să țină minte versiunea pentru computer: aA (sau ⋯) → „Configurări site web” → „Solicitați site desktop”.',
      loginSafari: 'Conectează-te cu Facebook: cu Google, Safari rămâne blocat la încărcare. Nu ai Facebook? În Configurări → Aplicații → Safari, dezactivează „Preveniți urmărirea cross-site” și „Blocați pop-up-urile”, apoi reîncarcă pagina.',
      favoritoListo: '✓ Marcajul funcționează.',
      favoritoSiguiente: 'Acum deschide ome.tv în versiunea pentru computer și atinge-l acolo.',
      abrirOme: 'Deschide ome.tv',
      preparando: 'Pregătim camera…',
      reanudar: 'Reia grupul',
      crearNuevo: 'Creează unul nou',
      crear: 'Creează un grup',
      tu: 'Tu',
      silenciado: 'Fără sunet',
      enGrupo: 'În grup',
      camaraApagada: 'Camera oprită',
      reconectando: 'Se reconectează…',
      entrando: 'Intră…',
      confirmarSacar: (n) => `Confirmă: scoate pe ${n}`,
      sacar: 'Scoate',
      sacarA: (n) => `Scoate pe ${n} din grup`,
      sacarTitulo: 'Scoate din grup',
      silenciar: 'Oprește sunetul',
      quitarSilencio: 'Pornește sunetul',
      silenciarA: (n) => `Oprește sunetul pentru ${n}`,
      quitarSilencioA: (n) => `Pornește sunetul pentru ${n}`,
      huecos: (n) => (n === 1 ? '1 loc liber' : `${n} locuri libere`),
      hueco: 'Loc liber',
      enlace: 'Link pentru prietenii tăi',
      conectando: 'Se conectează…',
      enlaceGrupo: 'Linkul grupului',
      copiarEnlace: 'Copiază linkul',
      copiar: 'Copiază',
      compartirEnlace: 'Trimite linkul',
      compartir: 'Trimite',
      volumen: 'Volumul prietenilor tăi',
      seguro: 'Sigur? Apasă din nou',
      terminar: 'Închide grupul',
      minimizar: 'Minimizează',
      invertir: 'Inversează imaginea ta',
      empezarMovil: 'Puteți începe: minimizează acest panou (–) și apasă Start pe Ome.tv.',
      empezarPc: 'Puteți începe: apasă Start pe Ome.tv.',
      cuandoMovil: 'După ce intră, minimizează acest panou (–) și apasă Start pe Ome.tv.',
      cuandoPc: 'După ce intră, apasă Start pe Ome.tv și necunoscutul vă vede pe toți.',
      invitacionTitulo: 'Intră în grupul meu',
      invitacionTexto: 'Hai cu mine pe Ome.tv:',
      ruta: 'join', precios: 'ro/#pricing',
      hazPro: 'Treci la Pro',
      tiempoHoy: 'Timp gratuit azi',
      ganar30: '+30 min: invită pe WhatsApp', gana30: '+30 min gratuite dacă inviți pe cineva:',
      invitarPor: (red) => `Invită pe ${red}`, copiarMensaje: 'Copiază mesajul', otraApp: 'Invită din altă aplicație',
      mensajeCopiado: 'Mesaj copiat. Lipește-l unde vrei.', pegaInstagram: 'Mesaj copiat. Lipește-l într-o conversație pe Instagram.', pegaMessenger: 'Mesaj copiat. Lipește-l într-o conversație pe Messenger.', copiar1: 'Copiază', otra1: 'Altă app',
      mensajeInvitar: 'Încearcă SquadMeet: intri pe Ome.tv cu prietenii, toți în aceeași imagine.',
      ultimoMinuto: 'Mai ai 1 minut gratuit azi.',
      clip: 'Înregistrează un clip de 30 s', clipParar: 'Oprește', clipGraba: (n) => `${n} înregistrează un clip`, clipGuardado: 'Clip salvat', clipMal: 'Clipul nu a putut fi înregistrat.',
      clipEnviando: 'Trimitem clipurile prietenilor tăi. Nu închide încă această pagină.',
      clipsHoy: 'Clipurile voastre de azi', clipNum: (n) => `Clip ${n}`, clipVer: 'Vezi clipul', clipGuardar: 'Salvează', clipBorrar: 'Șterge clipul', cerrar1: 'Închide',
      clipNota: 'Salvează-le înainte să închizi pagina. Dacă le publici, cere acordul necunoscutului și al prietenilor tăi.',
      clipSales: 'Dacă deschizi TikTok acum, camera ta se oprește. Clipul te așteaptă aici la final.', clipArrastra: 'Video descărcat. Trage-l pe pagina TikTok care s-a deschis.',
      escritorioTitulo: 'Ca Ome.tv să se deschidă mereu așa', hecho1: 'Am făcut asta',
      acabaConversacion: 'Timpul tău gratuit de azi s-a terminat. Încheiați conversația: când treceți la următoarea, grupul intră în pauză.',
      agotadoTitulo: 'Timpul tău gratuit de azi s-a terminat',
      agotadoTexto: 'Mâine ai alte 45 de minute. Ca să continui acum, treci la Pro:',
      agotadoTextoPausa: 'Grupul tău este în pauză. Invită pe cineva, primești 30 de minute și continui cu aceiași prieteni, sau treci la Pro. Mâine ai alte 45 de minute.',
      agotadoTextoExtra: 'Mâine ai alte 45 de minute. Ca să continui acum, invită pe cineva și primești încă 30, sau treci la Pro:',
      ofertaHasta: (d) => `Până pe ${d}`, ofertaLuego: (p) => `Apoi, ${p}`, ofertaComprar: (p) => `Cumpără cu ${p}`, ofertaMini: (p) => `Pro la ${p}`, ofertaMes: '2,49 € pe lună', ofertaUnidades: [['zi', 'zile'], ['oră', 'ore'], ['min', 'min']],
      proSiempre: '5,99 €', proSiempreSub: 'pentru totdeauna', proMensual: '2,49 €', proMensualSub: 'pe lună',
      ventajasPro: ['Fără limită de timp', 'Până la 5 prieteni în grup', 'HD pentru prietenii tăi', 'Chatul grupului și voturi'],
      cancelar: 'Anulează',
      correoEtiqueta: 'E-mailul tău (va fi contul tău: folosește-l și la plată)', correoPlaceholder: 'tu@exemplu.com',
      pagarasCon: (c) => `Plătești cu contul tău, <b>${c}</b>.`, entraParaComprar: 'Scrie e-mailul tău și alege un plan. Va fi contul tău, fără parolă: cu el intri din alte browsere.',
      esperandoTitulo: 'Finalizează plata pe Whop',
      esperandoTexto: (c) => `Finalizează plata în fereastra Whop. Imediat ce e gata, Pro se activează singur aici, în contul tău <b>${c}</b>. Nu închide ome.tv.`,
      reabrirPago: 'Deschide din nou plata',
      otroCorreo: 'Schimbă e-mailul', yaPro: 'Acum ai Pro!',
      bienvenidaTexto: 'Pro este activ în contul tău. Acum ai:', empezar: 'Începe',
      bienvenidaNota: (c) => `Contul tău este ${c}. În alt browser sau pe telefon, apasă „Conectează-te” și scrie acest e-mail.`,
      entrar: 'Conectează-te', yaTienesCuenta: 'Ai deja cont? Conectează-te', entrarTitulo: 'Intră în contul tău',
      entrarTexto: 'Fără parole: îți trimitem un cod de 6 cifre. Dacă ai Pro în cont, se activează aici.',
      google: 'Continuă cu Google', oCorreo: 'sau cu e-mailul tău', mandarCodigo: 'Trimite-mi un cod', mandando: 'Se trimite…',
      codigoTitulo: 'Verifică e-mailul', codigoTexto: (c) => `Scrie codul de 6 cifre trimis la <b>${c}</b>.`,
      codigoNota: 'Nu a ajuns? Caută în spam.', reenviar: 'Trimite din nou', entrarBoton: 'Conectează-te', comprobandoCodigo: 'Se verifică…',
      hasEntrado: 'Ai intrat în cont', miCuenta: 'Contul meu', salir: 'Ieși din cont', cuentaRuta: 'en/account/',
      proActivo: (p, fin, renueva) => (p !== 'mensual' ? 'Pro pentru totdeauna' : `${renueva ? 'Pro lunar · următoarea plată pe' : 'Pro până pe'} ${new Date(fin).toLocaleDateString('ro-RO', { day: 'numeric', month: 'long' })}${renueva ? '' : ' (nu se reînnoiește)'}`),
      gestionar: 'Gestionează sau anulează', volverSuscribir: 'Abonează-te din nou', mensualNota: 'Se reînnoiește lunar. Anulezi când vrei.',
      errores: {
        correo: 'Verifică adresa de e-mail.',
        'sin-correo': 'Momentan nu putem trimite e-mailuri. Încearcă puțin mai târziu.', envio: 'Nu am putut trimite e-mailul. Încearcă puțin mai târziu.',
        codigo: 'Codul nu este corect. Verifică-l în e-mail.', caducado: 'Codul nu mai este valabil. Cere altul.', usada: 'Cheia este deja în alt cont. Scrie-ne dacă este a ta.',
        despacio: 'Prea multe încercări. Așteaptă puțin.',
        cuenta: 'Intră mai întâi în contul tău.', pago: 'Nu am putut deschide plata. Încearcă puțin mai târziu.', pronto: 'Plata va fi disponibilă în câteva ore. Încearcă mai târziu.',
        red: 'Nu există conexiune cu SquadMeet. Încearcă puțin mai târziu.',
      },
      chat: 'Chatul grupului', escribir: 'Scrie grupului…', enviar: 'Trimite', chatVacio: 'Îl vedeți doar voi.',
      votos: (n, total) => `${n} din ${total} ${n === 1 ? 'vrea' : 'vor'} să treacă la următorul`, sinVotos: 'Nimeni nu a cerut să treceți la următorul',
      valoraTexto: 'Ce părere ai despre SquadMeet? Recenzia ta îi ajută pe alții să se decidă.', valoraSi: 'Scrie o recenzie', valoraNo: 'Nu acum',
    },
  };
  const textosDe = (idioma) => TEXTOS[(/^(es|fr|pt|ro)\b/i.exec(idioma || '') || ['en'])[0].toLowerCase()];
  const t = textosDe(navigator.language);
  const lengua = Object.keys(TEXTOS).find((l) => TEXTOS[l] === t);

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

  // Parada a distancia (senal/guardia.js): si el servidor dice que esta versión está en pausa, se acaba el grupo, ome.tv
  // vuelve a tener tu cámara tal cual y no se toca nada suyo. Se recuerda para que al recargar ni se pongan los ganchos.
  // Si el servidor no contesta no se para nada, y lo recordado caduca en un día.
  const CLAVE_PARADA = 'squadmeet:parada';
  let parado = false;
  try { const x = JSON.parse(localStorage.getItem(CLAVE_PARADA)); parado = !!x && x.v === VERSION && Date.now() - x.t < 86400000; } catch {}

  function registrarPC(pc) {
    if (!propias.has(pc)) pcsSitio.add(pc);
  }
  class PCSitio extends PCNativo {
    constructor(...a) { super(...a); registrarPC(this); }
  }
  let quitar = null;   // con los ganchos puestos, lo que los quita
  function ponerGanchos() {
    if (quitar) return;
    const deshacer = [];
    // Al quitarlo, solo si sigue siendo el nuestro (otra extensión puede haber puesto el suyo encima).
    const poner = (donde, clave, valor) => {
      const antes = Object.getOwnPropertyDescriptor(donde, clave);
      donde[clave] = valor;
      deshacer.push(() => { if (donde[clave] !== valor) return; if (antes) Object.defineProperty(donde, clave, antes); else delete donde[clave]; });
    };
    poner(md, 'getUserMedia', function getUserMedia(c) { return pedirMedios(c); });
    poner(window, 'RTCPeerConnection', PCSitio);
    if ('webkitRTCPeerConnection' in window) poner(window, 'webkitRTCPeerConnection', PCSitio);
    // Si llegamos tarde (marcador), ome.tv ya puede tener una conexión abierta: la reconocemos en
    // cuanto llama a cualquiera de estos métodos.
    for (const m of ['getStats', 'getSenders', 'getReceivers', 'getTransceivers', 'addIceCandidate', 'setLocalDescription', 'setRemoteDescription', 'addTrack']) {
      const original = PCNativo.prototype[m];
      if (typeof original !== 'function') continue;
      poner(PCNativo.prototype, m, function (...a) { registrarPC(this); return original.apply(this, a); });
    }
    quitar = () => { for (const f of deshacer) f(); quitar = null; };
  }
  if (!parado) ponerGanchos();
  function ponerParada(si) {
    try { if (si) localStorage.setItem(CLAVE_PARADA, JSON.stringify({ v: VERSION, t: Date.now() })); else localStorage.removeItem(CLAVE_PARADA); } catch {}
    if (si === parado) return;
    parado = si;
    if (si) {
      if (grupo) { plegado = false; terminarGrupo(); }
      pausado = null;
      if (quitar) quitar();
    } else {
      avisadoVuelta = false;
      ponerGanchos();
      adoptarExistente();
    }
    pintarPanel();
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
    ponerTapas();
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

  // El tope lo pone el regulador de carga (ver NIVELES): menos que dibujar y que codificar, y Ome.tv
  // apenas lo nota. En el móvil, 960 como mucho.
  // La forma es siempre la misma, casi cuadrada: Ome.tv mete cada cámara en una caja de entre 0,98 y 1,2 de ancho por alto
  // (medido el 30/12 en móvil y PC) y recorta lo que sobra. Con la forma de tu cámara (alta en el móvil) solo se veía el
  // 48 % del centro: con dos, uno sin frente y el otro sin barbilla.
  const FORMA = 1.1;
  function medidas(w, h) {
    const alto = Math.min(720, (nivel().lado * 2) / 3, Math.max(w, h) * 0.75);
    return [Math.round((alto * FORMA) / 2) * 2, Math.round(alto / 2) * 2];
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
    const video = lienzo.captureStream(FPS_CAPTURA).getVideoTracks()[0];
    nuestras.add(video);
    // orden: quién va en cada celda (null = el anfitrión), para poner los nombres a los amigos.
    salida = { lienzo, g, video, videoYo: elemento('video'), orden: [null] };
    ponerFuente(salida.videoYo, real.video);
  }

  // Tu recuadro de Ome.tv. Con dos <video> a la vista a ritmos distintos (tu grupo a 24 fps y el desconocido a 30), Chrome
  // repinta toda la página a la mitad y el desconocido se ve a tirones (medido el 29/12: de 56 a 28 por segundo). Así que el
  // vídeo de Ome.tv se queda transparente y encima va un lienzo con la misma imagen, que Chrome no cuenta como vídeo.
  // Lo que se envía no cambia. En el móvil y en otros navegadores no hace falta.
  const tapas = new Map(); // <video> de ome.tv → { lienzo, g, opacidad }
  const conTapas = /Google/.test(navigator.vendor || '');
  // La web puede clonar a su vez la pista que le damos (la miniatura de Ome.tv): se reconoce porque sale de un lienzo.
  const esDelGrupo = (x) => clonesSitio.has(x) || (typeof CanvasCaptureMediaStreamTrack !== 'undefined' && x instanceof CanvasCaptureMediaStreamTrack);
  function quitarTapa(v) {
    const { lienzo, opacidad } = tapas.get(v);
    tapas.delete(v);
    lienzo.remove();
    v.style.removeProperty('opacity');
    if (opacidad) v.style.opacity = opacidad;
  }
  function ponerTapas() {
    const quedan = new Set();
    if (conTapas && salida && !esMovil() && nivelCarga < 3) { // ahogado del todo, repintar menos sale más barato
      for (const v of document.querySelectorAll('video')) {
        const s = v.srcObject;
        if (!(s instanceof MediaStream) || !s.getVideoTracks().some((x) => vivo(x) && esDelGrupo(x))) continue;
        const w = v.offsetWidth, h = v.offsetHeight, padre = v.offsetParent;
        const css = getComputedStyle(v);
        if (!w || !h || !padre || css.visibility === 'hidden') continue;
        quedan.add(v);
        let tapa = tapas.get(v);
        if (!tapa) {
          const lienzo = document.createElement('canvas');
          lienzo.setAttribute('aria-hidden', 'true');
          tapa = { lienzo, g: lienzo.getContext('2d', { alpha: false }), opacidad: v.style.opacity, sitio: '' };
          tapas.set(v, tapa);
          v.style.setProperty('opacity', '0', 'important');
        }
        if (tapa.lienzo.previousElementSibling !== v) v.after(tapa.lienzo);
        const sitio = `position:absolute;margin:0;padding:0;border:0;max-width:none;max-height:none;pointer-events:none;left:${v.offsetLeft}px;top:${v.offsetTop}px;width:${w}px;height:${h}px;`
          + `transform:${css.transform};transform-origin:${css.transformOrigin};object-fit:${css.objectFit};object-position:${css.objectPosition};border-radius:${css.borderRadius};z-index:${css.zIndex};`;
        if (sitio !== tapa.sitio) tapa.lienzo.style.cssText = tapa.sitio = sitio;
        const L = salida.lienzo, k = Math.min(1, (Math.max(w, h) * Math.min(2, devicePixelRatio || 1)) / Math.max(L.width, L.height));
        const lw = Math.max(2, Math.round(L.width * k)), lh = Math.max(2, Math.round(L.height * k));
        if (tapa.lienzo.width !== lw || tapa.lienzo.height !== lh) { tapa.lienzo.width = lw; tapa.lienzo.height = lh; }
      }
    }
    for (const v of [...tapas.keys()]) if (!quedan.has(v)) quitarTapa(v);
  }
  // Con amigos en la imagen, tu recuadro de Ome.tv enseña lo mismo que ven ellos y el desconocido: entera (Ome.tv la
  // recorta para llenar la caja) y sin el efecto espejo, que te ponía a ti a la izquierda y a los demás te enseñaba a la derecha.
  const recuadros = new Map(); // <video> de ome.tv → lo que tenía puesto en su style
  const AJUSTE = { 'object-fit': 'contain', transform: 'none' };
  function ajustarRecuadros() {
    const quedan = new Set();
    if (salida && salida.orden.length > 1) {
      for (const v of document.querySelectorAll('video')) {
        const s = v.srcObject;
        if (!(s instanceof MediaStream) || !s.getVideoTracks().some((x) => vivo(x) && esDelGrupo(x))) continue;
        quedan.add(v);
        if (!recuadros.has(v)) recuadros.set(v, Object.keys(AJUSTE).map((k) => [k, v.style.getPropertyValue(k), v.style.getPropertyPriority(k)]));
        for (const k in AJUSTE) if (v.style.getPropertyValue(k) !== AJUSTE[k]) v.style.setProperty(k, AJUSTE[k], 'important');
      }
    }
    for (const [v, antes] of [...recuadros]) {
      if (quedan.has(v)) continue;
      recuadros.delete(v);
      for (const [k, valor, prioridad] of antes) { v.style.removeProperty(k); if (valor) v.style.setProperty(k, valor, prioridad); }
    }
  }
  setInterval(() => {
    if (salida || recuadros.size) ajustarRecuadros();
    if (salida || tapas.size) ponerTapas();
  }, 500);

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
    // El tamaño del lienzo sigue a la resolución de tu cámara y al regulador; la forma no cambia.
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
      visor.pista = visor.lienzo.captureStream(FPS_CAPTURA).getVideoTracks()[0];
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

  // Como la pantalla del anfitrión en Ome.tv: dos cajas iguales, el desconocido a la izquierda (o arriba en vertical) y el
  // grupo en la otra. Los huecos son fijos para que la pantalla no salte cada vez que cambia de persona. El grupo es el
  // mismo lienzo que recibe el desconocido, así que lo que ves es exactamente cómo os ve; cada uno lleva su nombre.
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
      const a = Math.round((W - m) / 2), alto = Math.min(H, Math.round(a / FORMA)), y = Math.round((H - alto) / 2);
      zd = [0, y, a, alto];
      zg = [a + m, y, W - a - m, alto];
    } else {
      const a = Math.round((H - m) / 2);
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

  // El desconocido llena su caja recortado por el centro, igual que lo ve el anfitrión en Ome.tv.
  function encuadrar(g, v, x, y, w, h) {
    const vw = v.videoWidth, vh = v.videoHeight;
    if (!vw || !vh) return;
    const k = Math.max(w / vw, h / vh), sw = w / k, sh = h / k;
    g.drawImage(v, (vw - sw) / 2, (vh - sh) / 2, sw, sh, x, y, w, h);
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
    for (const { lienzo, g } of tapas.values()) g.drawImage(salida.lienzo, 0, 0, lienzo.width, lienzo.height);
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
          medir('clip-graba', true);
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
    if (grupo || preparando || parado) return;
    if (Date.now() - planLeido > 60000) cargarPlan();   // por si se ha parado con la página ya abierta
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
      if (parado) throw new Error('parado');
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
      error = parado ? '' : e && e.name === 'NotAllowedError' ? t.sinPermiso : t.sinCamara;
      deshacerSalida();
      grupo = null;
      if (parado) soltarReal();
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
    juntosGrupo = 0;
    aviso = '';
    if (motivo === 'agotado') pausado = { desde: Date.now(), extra: plan.extra };
    else { pausado = null; guardar(null); }
    soltarReal();
    pintarPanel();
  }
  // Si ome.tv no estaba usando la cámara (el grupo se creó antes de pulsar Iniciar), la apagamos.
  function soltarReal() {
    for (const tipo of ['video', 'audio']) {
      if (real[tipo] && !sitioUsa(real[tipo])) { real[tipo].stop(); real[tipo] = null; }
    }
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

  // via: por qué servidor ha llegado (hoy solo hay uno); se le contesta siempre por ahí.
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
      regulador: { escala: Math.max(INICIO, techo()), bien: 0, mal: 0, necesarias: 5, cambio: 0, subio: false },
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
  // en 640×360 y suben a 960×540 (y a 1280×720 con Pro) de uno en uno y solo si al ordenador le sobra: si se
  // les deja 960×540 de entrada, el navegador salta a ese tamaño con todos a la vez a los 15 segundos y un
  // ordenador justo se queda congelado medio minuto. Al
  // navegador se le pide que mantenga los fps y baje antes la nitidez: un vídeo a saltos es lo que se
  // nota como lag. Solo en el escalón más bajo y con el equipo ya apurado (nivel de carga 2 o más) puede ceder
  // también fps (de entrada no: el navegador arrancaba a 10 fps); si no, un ordenador justo de potencia se satura codificando y se le traba hasta Ome.tv al anfitrión.
  //
  // Modo móvil: con el anfitrión en el móvil todo cuesta más. La subida (datos móviles o el wifi del
  // móvil) no aguanta tres vídeos de 2,5 Mbps, y la CPU y la batería tampoco. A cada amigo se le envía
  // entre 960×540 y 640×360, a 20 fps y la mitad de bitrate, y se les pide que manden su cámara más
  // ligera (el móvil tiene que descodificar tres a la vez).
  const ESCALAS = [1, 0.75, 0.5];
  const INICIO = 2;
  // Subir a un amigo a 960×540 multiplica por más de dos lo que cuesta codificarle: solo si cada fotograma de
  // ahora sale en menos de MS_PARA_SUBIR, no se pierde ninguno y no se ha subido a otro hace nada.
  const MS_PARA_SUBIR = 6;
  let ultimaSubida = 0;
  const sobraParaSubir = (r) => Date.now() - ultimaSubida > 8000 && carga.mal === 0 && carga.logrado >= 0.95 && r.msCodificar != null && r.msCodificar <= MS_PARA_SUBIR;
  // 1280×720 para tus amigos (HD) es de Pro, y solo en el ordenador.
  const techo = () => (nivel().reducido ? 2 : ligero || !plan.pro ? 1 : 0);
  const suelo = () => 2;
  // Lo que se dibuja se adapta a lo que da el dispositivo del anfitrión, sea un móvil o un ordenador justo.
  // Primero se bajan píxeles (la imagen del grupo, la pantalla de los amigos a 640×360 y sus cámaras a
  // 640×480: en celdas de un cuarto apenas se nota) y solo después fotogramas, que es lo que se nota como
  // lag. Cuando va sobrado de verdad, vuelve a subir. `lado`: el lado largo de lo que recibe Ome.tv.
  const NIVELES = {
    movil: [{ fps: 20, lado: 960 }, { fps: 20, lado: 800, reducido: true }, { fps: 15, lado: 800, reducido: true }, { fps: 12, lado: 640, reducido: true }],
    pc: [{ fps: FPS, lado: 1280 }, { fps: FPS, lado: 960, reducido: true }, { fps: 20, lado: 800, reducido: true }, { fps: 15, lado: 640, reducido: true }],
  };
  // Qué parte del periodo puede ir en dibujar antes de bajar al nivel siguiente. Cuanto más abajo, menos se
  // gana al bajar, así que solo se baja con una sobrecarga clara.
  // En el ordenador se aguanta más: si aun así dibuja todos los fotogramas, no hay por qué quitarle ninguno
  // (que no llega a tiempo se ve en los que se pierden, no en lo que tarda).
  const BAJAR_CON = { movil: [0.4, 0.45, 0.6, 1], pc: [0.6, 0.75, 0.85, 1] };
  const bajarCon = (n) => BAJAR_CON[ligero ? 'movil' : 'pc'][n];
  const SUBIR_CON = 0.9; // sube si arriba seguiría un 10 % por debajo del punto en el que volvería a bajar
  let nivelCarga = 0;
  const niveles = () => (ligero ? NIVELES.movil : NIVELES.pc);
  const nivel = () => niveles()[nivelCarga];
  const fpsGrupo = () => nivel().fps;
  const fpsTecho = () => niveles()[0].fps;
  // Un ordenador con cuatro procesadores o menos empieza en el nivel 1: el arranque es lo que más cuesta y
  // es donde se congelaba.
  const equipoJusto = () => !ligero && ((navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4);
  // Y del nivel 1 no pasa: arriba, Ome.tv acaba enviando 1280×720 a los 20 segundos y un ordenador así se hunde (de 17 a 9
  // fotogramas por segundo con un solo amigo, medido el 29/12). De 960 a 1280 apenas se nota; los tirones, sí.
  const nivelMejor = () => (equipoJusto() ? 1 : 0);
  const kbpsVisor = (escala) => (ligero ? [0, 1100, 700] : [KBPS_VISOR, 1600, 800])[escala];
  const degradacion = (escala) => (escala === suelo() && nivelCarga >= 2 ? 'balanced' : 'maintain-framerate');
  const limitarVisor = (sender, escala) => SquadSenal.limitarVideo(sender, kbpsVisor(escala), Math.round((ligero ? fpsTecho() : FPS_VISOR) * MARGEN_FPS), degradacion(escala), ESCALAS[techo()] / ESCALAS[escala]);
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
      // Lo que tarda de media en codificar un fotograma desde la última vez. Safari no lo da: se queda en 0 y no frena.
      const cod = { n: envio.framesEncoded || 0, s: envio.totalEncodeTime || 0 };
      if (r.codificado && cod.n > r.codificado.n) r.msCodificar = ((cod.s - r.codificado.s) * 1000) / (cod.n - r.codificado.n);
      r.codificado = cod;
      const antes = r.escala;
      if (fps < fpsGrupo() * 0.6 || limite === 'cpu') {
        r.bien = 0;
        // Ya va a lo mínimo y el procesador sigue sin llegar: que lo note el regulador de carga.
        if (r.escala >= suelo() && limite !== 'bandwidth') carga.codificaMal = ahora;
        if (++r.mal >= 2 && ahora - r.cambio > 4000 && r.escala < suelo()) {
          // Si acabamos de subir y no ha aguantado, la próxima subida espera el doble.
          if (r.subio && ahora - r.cambio < 12000) r.necesarias = Math.min(30, r.necesarias * 2);
          r.escala++;
          r.subio = false;
        }
      } else {
        r.mal = 0;
        if (fps >= fpsGrupo() * 0.85 && limite === 'none') {
          if (++r.bien >= r.necesarias && r.escala > techo() && sobraParaSubir(r)) {
            r.escala--;
            ultimaSubida = ahora;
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

  // Regulador de carga: cada segundo mira cuánto del periodo se va en dibujar, con cuánto retraso llegan
  // los tics y cuántos fotogramas de los que tocaban se han dibujado de verdad (en un ordenador justo los
  // codificadores se comen el procesador: dibujar es rápido, pero la página no llega a tiempo). Dos segundos seguidos
  // apurado (ver BAJAR_CON): baja un nivel. Sube un nivel tras 8 segundos
  // sobrado de verdad a los fps de arriba, y si lo que subió no aguanta, la próxima subida espera el doble; si
  // falla dos veces, no se vuelve a intentar en 5 minutos: cada intento es un tirón para todos.
  const carga = { mal: 0, bien: 0, necesarias: 8, cambio: 0, relajada: 0, gracia: 0, subio: false, lagMs: 0, medido: 0, dibujados: 0, logrado: 1, codificaMal: 0, fallos: 0 };
  // Durante unos segundos tras crear el grupo, conectar a un amigo o cambiar de nivel, el retraso de los
  // tics no cuenta: arrancan codificadores y descodificadores y es un pico, no carga sostenida. Con el
  // desconocido no: se salta cada pocos segundos y la gracia sería permanente; su coste se ve en msDibujo.
  function darGracia(ms) { carga.gracia = Math.max(carga.gracia, Date.now() + ms); }
  function reiniciarCarga() {
    nivelCarga = nivelMejor();
    msDibujo = 0;
    tics.lagSuma = tics.lagN = 0;
    Object.assign(carga, { mal: 0, bien: 0, necesarias: 8, cambio: 0, relajada: 0, gracia: 0, subio: false, lagMs: 0, medido: 0, dibujados: tics.dibujados, logrado: 1, codificaMal: 0, fallos: 0 });
    darGracia(3000);
  }
  // Al cambiar de nivel cambia el tamaño de la pantalla de los amigos y lo que se les pide a sus cámaras.
  function ajustarAmigos() {
    for (const inv of invitados.values()) {
      const r = inv.regulador;
      r.escala = Math.max(r.escala, techo());
      r.cambio = Date.now();
      r.bien = r.mal = 0;
      const sender = inv.enlace.pc.getSenders().find((s) => s.track && s.track.kind === 'video');
      if (sender && inv.estado === 'conectado') limitarVisor(sender, r.escala);
    }
    avisarCalidad();
  }
  // Cuántos de los fotogramas del desconocido que llegan se te enseñan de verdad. Es lo que notas tú: en un ordenador justo
  // se dibuja y se envía todo a tiempo y, aun así, el desconocido va a tirones porque al navegador no le da para enseñarlo.
  const visto = { parte: null, mal: 0, desde: 0, video: null, llegan: 0, vistos: 0, t: 0, contando: false };
  function contarVistos() {
    const v = medios.desconocido;
    if (visto.contando || !v.requestVideoFrameCallback) return;
    visto.contando = true;
    const uno = () => { visto.vistos++; if (salida) v.requestVideoFrameCallback(uno); else visto.contando = false; };
    v.requestVideoFrameCallback(uno);
  }
  async function mirarDesconocido() {
    const pista = desconocido.video;
    if (!salida || !pista || document.visibilityState !== 'visible') { visto.video = null; visto.parte = null; visto.mal = 0; return; }
    contarVistos();
    const receptor = [...pcsSitio].filter((pc) => !cerrada(pc)).flatMap((pc) => pc.getReceivers()).find((r) => r.track === pista);
    if (!receptor) return;
    let llegan = null;
    (await receptor.getStats()).forEach((s) => { if (s.type === 'inbound-rtp') llegan = s.framesReceived; });
    if (typeof llegan !== 'number') return;
    const ahora = Date.now(), nuevos = llegan - visto.llegan;
    if (visto.video === pista && ahora - visto.t < 4000 && nuevos >= 20) {
      visto.parte = (visto.vistos - visto.vistosAntes) / nuevos;
      visto.mal = visto.parte < 0.6 ? visto.mal + 1 : 0;
      if (visto.mal >= 2) visto.desde = ahora;
    } else if (visto.video !== pista) { visto.parte = null; visto.mal = 0; }
    Object.assign(visto, { video: pista, llegan, vistosAntes: visto.vistos, t: ahora });
  }
  setInterval(() => { mirarDesconocido().catch(() => {}); }, 2000);

  function vigilarCarga() {
    if (!grupo || !reloj) return;
    // Con la pestaña en segundo plano (el anfitrión salió a otra app) el parón no es carga.
    if (document.visibilityState !== 'visible') { tics.lagSuma = tics.lagN = 0; carga.medido = 0; carga.mal = carga.bien = 0; return; }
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
    if (ahora - Math.max(carga.cambio, carga.relajada) > 60000 && carga.subio) carga.fallos = 0; // la subida ha aguantado
    if (ahora - Math.max(carga.cambio, carga.relajada) > 60000 && carga.necesarias > 8 && carga.fallos < 2) {
      carga.necesarias = Math.max(8, carga.necesarias / 2);
      carga.relajada = ahora;
    }
    const periodo = 1000 / fpsGrupo();
    // Fotogramas dibujados frente a los que tocaban desde la última vez.
    const tocaban = carga.medido ? (ahora - carga.medido) / periodo : 0;
    carga.logrado = tocaban ? Math.min(1, (tics.dibujados - carga.dibujados) / tocaban) : 1;
    carga.medido = ahora;
    carga.dibujados = tics.dibujados;
    const seCome = !enGracia && (carga.logrado < 0.75 || ahora - carga.codificaMal < 3000);
    // Por el desconocido solo se baja hasta el nivel 2: más abajo pierden fluidez los amigos y él apenas gana.
    const seTraba = !enGracia && nivelCarga < 2 && ahora - visto.desde < 2500;
    const apurado = msDibujo > periodo * bajarCon(nivelCarga) || lag > periodo * 0.6 || seCome || seTraba;
    const cambiar = (n) => {
      nivelCarga = n;
      reloj.ritmo(fpsGrupo());
      ajustarAmigos();
      carga.medido = 0;
      carga.codificaMal = 0;
      carga.cambio = ahora;
      carga.mal = carga.bien = 0;
      darGracia(3000);
    };
    if (apurado) {
      carga.bien = 0;
      if (++carga.mal >= 2 && nivelCarga < niveles().length - 1) {
        if (carga.subio && ahora - carga.cambio < 30000) carga.necesarias = ++carga.fallos >= 2 ? 300 : Math.min(64, carga.necesarias * 2);
        // Si lo que falta es procesador, arriba volvería a congelarse: que no se pruebe tan pronto.
        else if (seCome || seTraba) carga.necesarias = Math.max(carga.necesarias, 30);
        carga.subio = false;
        cambiar(nivelCarga + 1);
      }
    } else {
      carga.mal = 0;
      const arriba = nivelCarga > nivelMejor() ? niveles()[nivelCarga - 1].fps : 0;
      if (arriba && msDibujo < (1000 / arriba) * bajarCon(nivelCarga - 1) * SUBIR_CON && lag < (1000 / arriba) * 0.2 && carga.logrado > 0.9 && (visto.parte === null || visto.parte >= 0.7)) {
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
    const pedida = ligero || nivel().reducido ? 'ligera' : invitados.size >= 2 ? 'media' : 'alta';
    for (const inv of invitados.values()) {
      if (inv.calidad === pedida || !inv.control || inv.control.readyState !== 'open') continue;
      inv.calidad = pedida;
      enviarA(inv, { tipo: 'calidad', nivel: pedida });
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
  // Una oferta de Pro para siempre, si la hay: la dice el servidor (OFERTA en senal/wrangler.jsonc), con sus precios y su fecha de fin.
  const ofertaValida = (o) => (o && o.hasta > Date.now() && /^\d+\.\d\d$/.test(o.precio) && /^\d+\.\d\d$/.test(o.luego) ? { hasta: o.hasta, precio: o.precio, luego: o.luego, vista: o.vista } : null);
  let plan = { pendientes: [], pro: false, plan: null, hasta: 0, fin: 0, renueva: true, gestion: '', cuenta: false, dia: hoy(), restantes: GRATIS, limite: GRATIS, extra: false, cada: 120, error: '', oferta: null };
  let estrenado = false;        // ya ha usado SquadMeet: otro día, o algún minuto hoy
  try {
    const g = JSON.parse(localStorage.getItem(CLAVE_USO));
    if (g) {
      estrenado = g.dia !== hoy() || g.restantes < g.limite;
      plan.oferta = ofertaValida(g.oferta);
      if (plan.oferta) plan.oferta.vista = undefined;   // si su aviso ha salido ya, se le pregunta siempre al servidor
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
  // '' normal, 'oferta' (su aviso, una sola vez), 'muro' (hazte Pro, o sin tiempo), 'esperando' (pagando), 'entrar' (correo),
  // 'codigo' (el del correo) o 'bienvenida' (recién hecho Pro)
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
    try { localStorage.setItem(CLAVE_USO, JSON.stringify({ pro: plan.pro, plan: plan.plan, hasta: plan.hasta, fin: plan.fin, renueva: plan.renueva, gestion: plan.gestion, cuenta: plan.cuenta, dia: plan.dia, restantes: plan.restantes - gasto, limite: plan.limite, extra: plan.extra, oferta: plan.oferta })); } catch {}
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
    const cuerpo = { dispositivo: dispositivo(), correo: correoGuardado(), version: VERSION, movil: esMovil(), ...extra };
    if (!cuerpo.correo) delete cuerpo.correo;
    // text/plain para que el navegador no tenga que preguntar antes (CORS sin petición previa).
    const r = await SquadSenal.puertas.pedir(ruta, { method: 'POST', body: JSON.stringify(cuerpo), credentials: 'omit', headers: { 'content-type': 'text/plain' } });
    const d = await r.json().catch(() => ({}));
    if (typeof d.pro !== 'boolean' || typeof d.restantes !== 'number') throw new Error(d.error || 'red');
    return d;
  }
  // enviados: los segundos de este latido, que el servidor ya ha sumado.
  function aplicar(d, enviados = 0) {
    const eraPro = plan.pro;
    planLeido = Date.now();
    ponerParada(d.pausa === true);
    gasto = Math.max(0, gasto - enviados);
    Object.assign(plan, { pendientes: Array.isArray(d.pendientes) ? d.pendientes : [], pro: !!d.pro, plan: d.plan || null, hasta: d.hasta || 0, fin: d.fin || 0, renueva: d.renueva !== false, gestion: typeof d.gestion === 'string' ? d.gestion : '', cuenta: !!d.cuenta, dia: d.dia || hoy(), restantes: d.restantes, limite: d.limite, extra: !!d.extra, cada: d.cada || 120, error: d.error || '', oferta: ofertaValida(d.oferta) });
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
  // Cada 5 minutos, con grupo o en pausa: Pro no manda latidos, y así también se entera de una parada (o de que ha acabado).
  let planLeido = 0, avisadoVuelta = false, quiereAviso = false;
  setInterval(() => { if ((grupo || (parado && !document.hidden)) && Date.now() - planLeido > 290000) cargarPlan(); }, 30000);
  // El correo de la cuenta, para avisar si SquadMeet se para o cuando vuelve. Solo si lo pide.
  async function avisame(si) {
    quiereAviso = si;
    try { aplicar(await llamarApi('avisame', { si, idioma: lengua })); if (parado && si) avisadoVuelta = true; } catch { quiereAviso = !si; }
    pintarPanel();
  }
  async function cargarPlan() {
    await puenteListo;
    try {
      aplicar(await llamarApi('estado'));
    } catch {}
    pintarPanel();
  }
  // El aviso de la oferta sale una sola vez por cuenta: el servidor apunta que ya ha salido, en este navegador y en la cuenta, y vale
  // también para la web (pop-oferta.js). Solo al abrir ome.tv, sin grupo y sin nada a medias. A quien acaba de instalarlo, otro día:
  // primero, que lo pruebe.
  const CLAVE_AVISO = 'squadmeet:pop-oferta';
  function avisarOferta() {
    const o = plan.oferta;
    if (!o || o.vista !== false || plan.pro || !estrenado || parado || vista || grupo || preparando || plegado || sinTiempo() || leerGuardado() || document.hidden) return;
    if (location.hostname === 'm.ome.tv' || location.href.startsWith(SITIO)) return;   // ahí no se puede usar
    try {
      if (localStorage.getItem(CLAVE_AVISO) === String(o.hasta)) return;
      localStorage.setItem(CLAVE_AVISO, String(o.hasta));
    } catch { return; }
    vista = 'oferta';
    medir('oferta-sale:panel');
    llamarApi('estado', { vista: true }).catch(() => {});
    pintarPanel();
    anunciar(`${FIESTA.nombre}. ${t.hazPro}: ${euros(o.precio)} ${t.proSiempreSub}`);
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
    if (grupo && conectados) juntosParaValorar(dt);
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

  // ── Reseña en la tienda ───────────────────────────────────────────────────────
  // Tras el primer grupo de 10 minutos, a todos por igual (Google no permite premiar ni elegir). Sale en el inicio del
  // panel, sin grupo: al terminarlo o, si se cerró la pestaña, la próxima vez. Quien la cierra la ve una vez más, a los 14 días;
  // quien no la toca en 3 días distintos cuenta como que la ha cerrado.
  const CLAVE_VALORAR = 'squadmeet:valorar', SEG_VALORAR = 600, OTRA_VEZ = 14 * 86400000;
  const URL_VALORAR = 'https://chromewebstore.google.com/detail/hnmjiheaaadglbiocheafgeiecooibji/reviews';
  const leerValorar = () => { try { return JSON.parse(localStorage.getItem(CLAVE_VALORAR)) || {}; } catch { return {}; } };
  const guardarValorar = (v) => { try { localStorage.setItem(CLAVE_VALORAR, JSON.stringify(v)); } catch {} };
  let juntosGrupo = 0;
  function juntosParaValorar(dt) {
    if (!DE_TIENDA || juntosGrupo >= SEG_VALORAR) return;
    juntosGrupo += dt;
    if (juntosGrupo >= SEG_VALORAR) { const v = leerValorar(); if (!v.toca) guardarValorar({ ...v, toca: Date.now() }); }
  }
  function cerrarValorar(hecho) {
    const v = leerValorar(), veces = (v.veces || 0) + 1;
    guardarValorar(hecho || veces > 1 ? { toca: 1, fin: true } : { toca: Date.now() + OTRA_VEZ, veces });
  }
  function bloqueValorar() {
    if (!DE_TIENDA || grupo || esMovil()) return '';
    let v = leerValorar();
    if (!v.toca || v.fin || Date.now() < v.toca) return '';
    if (v.dia !== hoy()) {
      if ((v.dias || 0) >= 3) { cerrarValorar(false); return ''; }
      guardarValorar(v = { ...v, dia: hoy(), dias: (v.dias || 0) + 1 });
      medir('valorar-sale');
    }
    return `<div class="valorar"><p>${t.valoraTexto}</p><button class="boton secundario" data-accion="valorar">${t.valoraSi}</button><button class="boton enlace-texto" data-accion="valorar-no">${t.valoraNo}</button></div>`;
  }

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

  // Comprar: con la cuenta o, la primera vez, con solo el correo (al pagar, este navegador entra en ella). Si ese
  // correo ya tiene cuenta, antes se entra con el código. Se abre ya una ventana (dentro del clic, o el
  // navegador la bloquearía) y, cuando nuestro servidor crea el pago en Whop (con esta cuenta pegada), se
  // lleva allí. Whop avisa del pago al servidor y este panel, que lo pregunta cada 5 s, pasa a Pro.
  let urlPago = '';
  async function pagar(cual) {
    let nuevo = '';
    if (!plan.cuenta || !correoGuardado()) {
      const campo = raiz.querySelector('[data-conservar="correo"]');
      nuevo = ((campo || {}).value || '').trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(nuevo)) {
        mensajeClave = t.errores.correo;
        pintarPanel();
        const c = raiz.querySelector('[data-conservar="correo"]');
        if (c) c.focus();
        return;
      }
      correoPedido = nuevo;
    }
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
      const d = await llamarApi('comprar', { plan: cual, idioma, ...(nuevo ? { correo: nuevo } : {}) });
      if (!d.url) throw new Error('pago');
      if (nuevo) guardarCorreo(nuevo);
      urlPago = d.url;
      if (ventana) ventana.location.href = d.url; else window.open(d.url, '_blank');
      pintarPanel();
    } catch (e) {
      if (ventana) ventana.close();
      // Ese correo ya tiene cuenta: se le manda el código y, al entrar, vuelve a los planes.
      if (nuevo && e.message === 'cuenta') { planPendiente = cual; vista = 'entrar'; pedirCodigo(); return; }
      vista = 'muro';
      if (e.message === 'pausa') { vista = ''; cargarPlan(); return; }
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
.boton.whatsapp { padding-inline: 8px; }   /* en portugués, el texto no cabía en una línea */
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
.casilla { display: flex; align-items: center; gap: 10px; min-height: 44px; font-size: 14px; font-weight: 700; cursor: pointer; }
.casilla input { width: 20px; height: 20px; flex: none; margin: 0; accent-color: var(--tinta); cursor: pointer; }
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
.oferta { position: relative; margin-top: 62px; padding: 20px 12px 12px; display: flex; flex-direction: column; gap: 9px; background: var(--amarillo); border: 3px solid var(--tinta); border-radius: 13px; }
[data-tono="morado"] { --fuerte: #5b21b6; --suave: #c9b6ff; } [data-tono="azul"] { --fuerte: #1d3fae; --suave: #b5e0ff; } [data-tono="rojo"] { --fuerte: #c8102e; --suave: var(--verde); }
.of-asomados, .of-manos { position: absolute; left: 50%; width: 186px; height: auto; margin-left: -93px; pointer-events: none; }
.of-asomados { bottom: calc(100% + 3px); overflow: hidden; } .of-manos { top: -8px; }
.oferta .lema { align-self: flex-start; background: var(--suave); border: 2px solid var(--tinta); border-radius: 7px; padding: 2px 9px; font-size: 14px; font-weight: 900; transform: rotate(-1.5deg); }
.oferta .precio { margin: 0; display: flex; align-items: baseline; gap: 7px; font-weight: 700; font-size: 14px; }
.oferta .precio b { font-size: 42px; color: var(--fuerte); line-height: 1; font-weight: 900; letter-spacing: -.03em; }
.oferta .sube { margin: 0 -12px; padding: 6px 12px; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0 10px; background: var(--suave); border-block: 2px solid var(--tinta); font-size: 13.5px; font-weight: 600; }
.oferta .sube b { font-weight: 800; }
.oferta .boton.oscuro { background: var(--fuerte); color: #fff; box-shadow: 3px 3px 0 var(--tinta); }
.oferta .cuenta { margin: 0; display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
.oferta .cuenta span { display: grid; justify-items: center; background: var(--tinta); color: var(--papel); border-radius: 8px; padding: 6px 2px 5px; font-size: 12px; font-weight: 700; line-height: 1.2; }
.oferta .cuenta b { font-size: 20px; line-height: 1.1; font-weight: 900; color: var(--amarillo); font-variant-numeric: tabular-nums; }
.mas.de-oferta { display: flex; align-items: center; justify-content: center; gap: 7px; min-height: 40px; padding: 5px 10px; background: var(--suave); color: var(--tinta); border: 2px solid var(--tinta); border-radius: 10px; font-size: 13.5px; line-height: 1.2; text-align: left; text-decoration: none; }
.mas.de-oferta:hover span { text-decoration: underline; text-underline-offset: 3px; }
.mas.de-oferta b { display: block; font-weight: 900; }
.of-icono { width: 24px; height: 22px; flex: none; }
.aviso-oferta .oferta { margin-top: 54px; }
.aviso-oferta .oferta h2 { font-size: 21px; }
.aviso-oferta .oferta .precio { margin-top: -4px; }
.aviso-oferta .oferta .ventajas { font-size: 13.5px; font-weight: 600; color: var(--tinta); }
@media (prefers-reduced-motion: no-preference) {
  .aviso-oferta { animation: aviso-entra .32s cubic-bezier(.34, 1.4, .64, 1); }
  .aviso-oferta .of-cabeza { animation: aviso-asoma .46s .2s cubic-bezier(.34, 1.4, .64, 1) backwards; }
  .aviso-oferta .of-leo { animation-delay: .29s; } .aviso-oferta .of-sara { animation-delay: .38s; } .aviso-oferta .of-vara { animation-delay: .5s; }
}
@keyframes aviso-entra { from { opacity: 0; transform: translateY(8px) scale(.97); } }
@keyframes aviso-asoma { from { transform: translateY(80px); } }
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
.valorar { display: grid; gap: 8px; padding: 11px 12px; border: 2.5px solid var(--tinta); border-radius: 13px; background: #fff; }
.valorar p { margin: 0; font-size: 13.5px; }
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
      if (e.target.matches('[data-avisame]')) avisame(e.target.checked);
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
    if (!location.href.startsWith(SITIO)) cargarPlan().then(avisarOferta);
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
  const leerMedido = () => { let m = {}; try { m = JSON.parse(localStorage.getItem(CLAVE_MEDIDO)) || {}; } catch {} return m.dia === hoy() && Array.isArray(m.que) ? m : { dia: hoy(), que: [] }; };
  const ponerMedido = (m) => { try { localStorage.setItem(CLAVE_MEDIDO, JSON.stringify(m)); return true; } catch { return false; } };
  // «siempre»: cuenta cada vez (cuántos clips se graban), no una por navegador y día. Devuelve si ha contado.
  function medir(que, siempre) {
    if (!siempre) {
      const m = leerMedido();
      if (m.que.includes(que)) return false;
      m.que.push(que);
      // Sin almacén no se podría evitar contar dos veces: entonces no se cuenta.
      if (!ponerMedido(m)) return false;
    }
    mandarMedida({ que });
    return true;
  }
  function mandarMedida(cuerpo) {
    SquadSenal.puertas.pedir('medir', { method: 'POST', body: JSON.stringify(cuerpo), credentials: 'omit', keepalive: true, headers: { 'content-type': 'text/plain' } }).catch(() => {});
  }
  // De qué dependen los baneos: cuántas personas se ven y cuánto duran las charlas, en grupo y sin amigos, para comparar los
  // baneos con la misma cantidad de gente. Son sumas (las claves, en senal/api.js) que salen cada 5 minutos, con un baneo y al
  // irse. En el navegador solo queda cuántas personas van hoy. De la conversación no se mira ni se manda nada.
  let charla = null, cuentas = {}, mandadas = Date.now(), genteUltimo = 0;
  const apuntar = (k, n = 1) => { cuentas[k] = (cuentas[k] || 0) + n; };
  const apuntarCon = (que, gente, van) => {
    const k = `${que}:${gente ? 'g' : 's'}`;
    for (const x of ['', `:t${[5, 20, 50, 100].filter((n) => van > n).length}`, esMovil() ? ':movil' : ':pc', ...(gente ? [`:n${Math.min(6, gente + 1)}`] : [])]) apuntar(k + x);
  };
  function cerrarCharla() {
    if (!charla) return;
    const { desde, ultimo, gente } = charla, seg = Math.max(1, Math.min(3600, Math.round((ultimo - desde) / 1000))), m = leerMedido();
    charla = null;
    if (gente) genteUltimo = gente;
    m.vistos = (m.vistos || 0) + 1;
    if (!ponerMedido(m)) return;
    apuntarCon('v', gente, m.vistos);
    apuntar(gente ? 'vs:g' : 'vs:s', seg);
    if (seg < 10) apuntar(gente ? 'vc:g' : 'vc:s');
  }
  function mandarCuentas() {
    mandadas = Date.now();
    if (!Object.keys(cuentas).length) return;
    mandarMedida({ cuentas });
    cuentas = {};
  }
  window.addEventListener('pagehide', () => { cerrarCharla(); mandarCuentas(); });
  setInterval(() => {
    const ahora = Date.now();
    const amigos = [...invitados.values()].filter((i) => i.estado === 'conectado');
    const video = buscarDesconocido().find((x) => x.kind === 'video');
    if (video) {
      hablado = ahora;
      if (amigos.length) habladoEnGrupo = ahora;
      medir(amigos.length ? 'grupo' : 'solo');
      if (!charla || charla.id !== video.id) { cerrarCharla(); charla = { id: video.id, desde: ahora, gente: 0 }; }
      charla.ultimo = ahora;
      charla.gente = Math.max(charla.gente, amigos.length);
    } else if (charla && ahora - charla.ultimo > 3000) cerrarCharla();
    const v = document.querySelector('.ban-popup');
    const baneo = !!v && v.getBoundingClientRect().width > 0;
    if (baneo && !baneoVisto && hablado) {
      // En grupo: con amigos en la última conversación (o hasta 2 minutos antes).
      const enGrupo = !!habladoEnGrupo && hablado - habladoEnGrupo < 120000;
      cerrarCharla();
      if (medir(enGrupo ? 'baneo-grupo' : 'baneo-solo')) {
        apuntarCon('b', enGrupo ? Math.max(1, genteUltimo) : 0, leerMedido().vistos || 1);
        // El aviso tarda un momento en rellenarse. Solo se mira si cita un mensaje o no: nunca se manda lo que pone.
        setTimeout(() => {
          const cita = v.querySelector('.ban-quote, .with-quote .quote');
          apuntar(`b:${enGrupo ? 'g' : 's'}:${cita && cita.textContent.trim() ? 'chat' : v.querySelector('img') ? 'camara' : 'nose'}`);
          mandarCuentas();
        }, 1500);
      }
      if (enGrupo && amigos.some((i) => ahora - i.conectadoEn < 120000)) medir('baneo-amigo');
    } else if (baneo && !hablado) medir('ya-baneado');
    baneoVisto = baneo;
    if (ahora - mandadas > 300000) mandarCuentas();
  }, 1000);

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
    } else if (parado) {
      cuerpo = vistaParada();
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
    } else if (vista === 'oferta' && !grupo && !plan.pro && minutosOferta() >= 0) {
      cuerpo = vistaAviso();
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
        ${bloqueValorar()}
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
        ${desconocido.video ? '' : `<p class="nota">${notaGrupo(conectados)}</p>`}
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
      ${minutosOferta() < 0 ? `<button class="mas" data-accion="muro">${t.hazPro}</button>` : `<button class="mas de-oferta" data-accion="muro" data-tono="${FIESTA.tono}">${SquadOferta.icono(FIESTA.dibujo)}<span><b>${FIESTA.nombre}</b> ${t.ofertaMini(euros(plan.oferta.precio))}</span></button>`}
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
        ${plan.gestion ? `<a class="mas" href="${esc(SITIO + t.cuentaRuta)}" target="_blank" rel="noopener">${t.gestionar}</a>` : ''}
        ${plan.renueva ? '' : `<button class="mas" data-accion="muro">${t.volverSuscribir}</button>`}
      </div>${lineaCuenta()}`;
    }
    return `<p class="nota">${t.proActivo('siempre')}</p>${lineaCuenta()}`;
  }
  // La oferta de Pro para siempre, mientras dure: el muro (también al acabarse el tiempo gratis) la enseña con su cuenta atrás y vuelve
  // solo al precio normal. El nombre, los colores y los amigos que se asoman van con la fiesta de cada país (src/oferta.js).
  const minutosOferta = () => (plan.oferta ? Math.floor((plan.oferta.hasta - Date.now()) / 60000) : -1);
  const euros = (n) => (lengua === 'en' ? `€${n}` : `${n.replace('.', ',')}\u00a0€`);
  const FIESTA = SquadOferta.fiesta(lengua);
  let ofertaPintada = -1;
  const ofertaSube = (o) => `<p class="sube"><b>${t.ofertaHasta(new Date(o.hasta).toLocaleDateString(lengua === 'en' ? 'en-US' : lengua, { day: 'numeric', month: 'long', timeZone: 'Europe/Madrid' }))}</b><span>${t.ofertaLuego(euros(o.luego))}</span></p>`;
  function vistaAviso() {
    const o = plan.oferta;
    ofertaPintada = minutosOferta();
    return `<div class="muro aviso-oferta" role="dialog" aria-label="${FIESTA.nombre}">
      <div class="oferta" data-tono="${FIESTA.tono}">
        ${SquadOferta.amigos(FIESTA.dibujo)}
        <span class="lema">${FIESTA.nombre}</span>
        <h2>${t.hazPro}</h2>
        <p class="precio"><b>${euros(o.precio)}</b> ${t.proSiempreSub}</p>
        ${ofertaSube(o)}
        <ul class="ventajas">${t.ventajasPro.map((v) => `<li>${v}</li>`).join('')}</ul>
        <button class="boton oscuro" data-accion="oferta-va">${t.ofertaComprar(euros(o.precio))}</button>
      </div>
      <button class="boton secundario" data-accion="cancelar">${t.valoraNo}</button>
    </div>`;
  }
  function vistaOferta() {
    const m = ofertaPintada = minutosOferta(), o = plan.oferta;
    const v = [Math.floor(m / 1440), Math.floor(m / 60) % 24, m % 60];
    return `<div class="oferta" data-tono="${FIESTA.tono}">
        ${SquadOferta.amigos(FIESTA.dibujo)}
        <span class="lema">${FIESTA.nombre}</span>
        <p class="precio"><b>${euros(o.precio)}</b> ${t.proSiempreSub}</p>
        ${ofertaSube(o)}
        <p class="cuenta" role="timer">${v.map((n, i) => `<span><b>${n}</b>${t.ofertaUnidades[i][n === 1 ? 0 : 1]}</span>`).join('')}</p>
        <button class="boton oscuro" data-accion="pagar" data-plan="siempre">${t.ofertaComprar(euros(o.precio))}</button>
      </div>
      <button class="boton secundario" data-accion="pagar" data-plan="mensual">${t.ofertaMes}</button>`;
  }
  setInterval(() => { if (raiz && (raiz.querySelector('.oferta') ? minutosOferta() !== ofertaPintada : minutosOferta() < 0 && raiz.querySelector('.de-oferta'))) pintarPanel(); }, 5000);
  function vistaParada() {
    const correo = plan.cuenta && correoGuardado();
    return `<div class="muro">
      <h2>${t.pausaTitulo}</h2>
      <p class="texto">${t.pausaTexto}</p>
      ${plan.pro ? `<p class="texto">${plan.plan === 'mensual' ? t.pausaMes : t.pausaSiempre}</p>` : ''}
      ${!correo ? '' : avisadoVuelta ? `<p class="exito">${t.avisameHecho(esc(correo))}</p>` : `<button class="boton primario" data-accion="avisame">${t.avisameVuelta}</button>`}
      ${EN_EXTENSION ? `<p class="nota">${t.pausaNota}</p>` : ''}
    </div>`;
  }
  function vistaMuro() {
    // Pagar en Whop (con la cuenta; si no hay, primero se entra) y Pro se activa solo.
    const planes = [
      `<button class="boton oscuro plan-mini" data-accion="pagar" data-plan="siempre"><b>${t.proSiempre}</b><small>${t.proSiempreSub}</small></button>`,
      `<button class="boton primario plan-mini" data-accion="pagar" data-plan="mensual"><b>${t.proMensual}</b><small>${t.proMensualSub}</small></button>`,
    ].join('');
    const campo = `<div class="fila-clave"><input class="campo" data-conservar="correo" type="email" inputmode="email" value="${esc(correoPedido || correoGuardado())}" placeholder="${esc(t.correoPlaceholder)}" aria-label="${esc(t.correoPlaceholder)}" autocomplete="email" spellcheck="false"></div>`;
    const campoCorreo = `<p class="nota">${plan.cuenta && correoGuardado() ? t.pagarasCon(esc(correoGuardado())) : t.entraParaComprar}</p>${plan.cuenta && correoGuardado() ? '' : campo}${mensajeClave ? `<p class="error">${esc(mensajeClave)}</p>` : ''}`;
    const agotadoHoy = sinTiempo(), oferta = minutosOferta() >= 0;
    const invitar = plan.extra || plan.pro ? '' : `<button class="boton whatsapp" data-accion="invitar" data-red="whatsapp">${ICONOS.whatsapp}${t.ganar30}</button>${filaRedes(false)}`;
    const ventajas = `<ul class="ventajas">${t.ventajasPro.map((v) => `<li>${v}</li>`).join('')}</ul>`;
    return `<div class="muro">
      ${agotadoHoy ? `<h2>${t.agotadoTitulo}</h2><p class="texto">${plan.extra ? t.agotadoTexto : !grupo && leerGuardado() ? t.agotadoTextoPausa : t.agotadoTextoExtra}</p>` : `<h2>${t.hazPro}</h2>`}
      ${oferta ? '' : invitar + ventajas}
      ${campoCorreo}
      ${oferta ? vistaOferta() : `<div class="planes-mini">${planes}</div>`}
      <p class="nota">${t.mensualNota}${plan.cuenta && correoGuardado() ? '' : ` ${t.sinClave}`}</p>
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
      ${plan.cuenta && correoGuardado() ? `<p class="nota">${t.bienvenidaNota(esc(correoGuardado()))}</p><label class="casilla"><input type="checkbox" data-avisame ${quiereAviso ? 'checked' : ''}>${t.avisame}</label>` : ''}
    </div>`;
  }
  function vistaEntrar() {
    return `<div class="muro">
      <h2>${t.entrarTitulo}</h2>
      <p class="texto">${t.entrarTexto}</p>
      ${EN_EXTENSION && GOOGLE && !SquadSenal.puertas.actual() ? `<a class="boton secundario google" href="${esc(SquadSenal.puertas.base())}google?l=${idioma}" target="_blank" rel="noopener">${ICONOS.google}${t.google}</a><p class="nota separador">${t.oCorreo}</p>` : ''}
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
      <p class="texto">${t.esperandoTexto(esc(plan.cuenta ? correoGuardado() : correoPedido || correoGuardado()))}</p>
      <p class="nota">${t.sinClaveCon(esc(plan.cuenta ? correoGuardado() : correoPedido || correoGuardado()))}</p>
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
    else if (accion === 'oferta-va') {   // con cuenta, directo al pago; sin ella, al muro, que pide el correo
      medir('oferta-va:panel');
      if (plan.cuenta && correoGuardado()) return pagar('siempre');
      vista = 'muro'; mensajeClave = ''; pintarPanel();
      const c = raiz.querySelector('[data-conservar="correo"]');
      if (c) c.focus();
    }
    else if (accion === 'reabrir-pago') { if (urlPago) window.open(urlPago, '_blank'); }
    else if (accion === 'cancelar') { vista = ''; planPendiente = ''; pintarPanel(); }
    else if (accion === 'avisame') avisame(true);
    else if (accion === 'valorar') { medir('valorar-va'); cerrarValorar(true); window.open(URL_VALORAR, '_blank', 'noopener'); pintarPanel(); }
    else if (accion === 'valorar-no') { cerrarValorar(false); pintarPanel(); }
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
      ticks: { recibidos: tics.recibidos, dibujados: tics.dibujados, saltados: tics.saltados, fps: fpsGrupo(), nivel: nivelCarga, lagMs: Math.round(carga.lagMs), gracia: Date.now() < carga.gracia, espera: carga.necesarias, logrado: +carga.logrado.toFixed(2) },
      codecHardware,
      parado, ganchos: !!quitar,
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
