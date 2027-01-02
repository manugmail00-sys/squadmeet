/* SquadMeet 1.7.7 */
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
