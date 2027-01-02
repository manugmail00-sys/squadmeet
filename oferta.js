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

// La oferta en la web. Va al principio de la portada (pone la barra antes de que se pinte la cabecera, para que nada salte) y en
// «Mi cuenta». El HTML sigue diciendo el precio de siempre: la oferta la pone esto mientras dura y la quita sola al acabar, así
// que no queda guardada en Google ni hace falta publicar nada ese día. En su última hora carga ultima-hora.js.
(() => {
  const yo = document.currentScript, FIN = Date.parse('2027-01-16T23:59:59+01:00'), DIA = 864e5;
  const lang = document.documentElement.lang.slice(0, 2);
  const PRECIO = '4.99', LUEGO = '5.99', coma = (n) => n.replace('.', ',');
  const euros = (n) => (lang === 'en' ? `€${n}` : `${coma(n)}\u00a0€`), A = euros(PRECIO), B = euros(LUEGO);
  const T = {
    es: { barra: `Pro para siempre por <b>${A}</b>`, hasta: (d) => `Hasta el ${d}`, acaba: 'Acaba en', luego: `Luego, ${B}`, boton: `Comprar por ${A}`, desde: (d) => `${A} (${B} desde el ${d})`, corto: ['d', 'h', 'min'], unidades: [['día', 'días'], ['hora', 'horas'], ['min', 'min']], calma: 'Tienes 14 días para pedir la devolución.' },
    en: { barra: `Pro forever for <b>${A}</b>`, hasta: (d) => `Until ${d}`, acaba: 'Ends in', luego: `Then ${B}`, boton: `Buy for ${A}`, desde: (d) => `${A} (${B} from ${d})`, corto: ['d', 'h', 'min'], unidades: [['day', 'days'], ['hour', 'hours'], ['min', 'min']], calma: 'You have 14 days to ask for a refund.' },
    fr: { barra: `Pro à vie pour <b>${A}</b>`, hasta: (d) => `Jusqu’au ${d}`, acaba: 'Se termine dans', luego: `Ensuite, ${B}`, boton: `Acheter pour ${A}`, desde: (d) => `${A} (${B} à partir du ${d})`, corto: ['j', 'h', 'min'], unidades: [['jour', 'jours'], ['heure', 'heures'], ['min', 'min']], calma: 'Tu as 14 jours pour demander le remboursement.' },
    pt: { barra: `Pro para sempre por <b>${A}</b>`, hasta: (d) => `Até ${d}`, acaba: 'Acaba em', luego: `Depois, ${B}`, boton: `Comprar por ${A}`, desde: (d) => `${A} (${B} a partir de ${d})`, corto: ['d', 'h', 'min'], unidades: [['dia', 'dias'], ['hora', 'horas'], ['min', 'min']], calma: 'Tens 14 dias para pedir o reembolso.' },
    ro: { barra: `Pro pentru totdeauna la <b>${A}</b>`, hasta: (d) => `Până pe ${d}`, acaba: 'Se termină în', luego: `Apoi, ${B}`, boton: `Cumpără cu ${A}`, desde: (d) => `${A} (${B} din ${d})`, corto: ['z', 'h', 'min'], unidades: [['zi', 'zile'], ['oră', 'ore'], ['min', 'min']], calma: 'Ai 14 zile să ceri banii înapoi.' },
  }[lang];
  const activa = () => Date.now() <= FIN;
  // A quien ya tiene Pro para siempre (quizá a 5,99 €) no se le enseña; con la mensual, sí.
  const yaLoTiene = () => { try { const c = JSON.parse(localStorage.getItem('squadmeet:cuenta') || '{}'); return c.pro && c.plan === 'siempre'; } catch { return false; } };
  if (!T || !activa() || yaLoTiene()) return;

  // El día, en hora de España: acaba a medianoche de aquí y en Rumanía ya sería «hasta el 17».
  const fecha = (t) => new Date(t).toLocaleDateString(lang === 'en' ? 'en-US' : lang, { day: 'numeric', month: 'long', timeZone: 'Europe/Madrid' });
  const F = SquadOferta.fiesta(lang), HASTA = T.hasta(fecha(FIN));
  // «5,99 €» o «€5.99»: la ventana de compra va en inglés también en la página francesa, portuguesa y rumana.
  const VIEJO = new RegExp(`${coma(LUEGO)}(\\s)€|€${LUEGO.replace('.', '\\.')}`, 'g');
  const texto = (s) => (activa() ? s.replace(VIEJO, (todo, espacio) => (espacio ? `${coma(PRECIO)}${espacio}€` : `€${PRECIO}`)) : s);

  const recien = /[?&](instalada|pagado)=/.test(location.search);   // se mira ya: web.js lo quita de la dirección
  const ULTIMA = FIN - 36e5, abiertaAntes = Date.now() < ULTIMA;   // ¿ya estaba abierta la página al llegar la última hora?
  let barra = null, plan = null, antes = '', clase = '', ojo = null, cada = 0, cargada = false;
  const cambiadas = [];
  const guardado = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
  const traer = (archivo) => { const s = document.createElement('script'); s.src = archivo; document.body.append(s); return s; };
  // El aviso de la oferta (pop-oferta.js) sale una sola vez por cuenta: se trae si aquí no ha salido, o si salió antes de entrar en la
  // cuenta o de instalar la extensión y falta decírselo al servidor. En las últimas horas no: ya sale el de la última hora.
  const faltaAviso = async () => {
    const m = guardado('squadmeet:pop-oferta');
    return !recien && Date.now() < ULTIMA - 36e5 && m !== `${FIN}:ok` && !!window.squadmeetCuenta && (m !== String(FIN) || squadmeetCuenta.conocido());
  };

  if (yo.dataset.precios) {
    yo.insertAdjacentHTML('afterend', `<a class="of-barra" href="#${yo.dataset.precios}" data-tono="${F.tono}"><b class="of-nombre">${SquadOferta.icono(F.dibujo)}${F.nombre}</b><span class="of-que">${T.barra}</span><span class="of-queda">${HASTA}</span></a>`);
    barra = yo.nextElementSibling;
  }

  function vestir() {
    const tarjeta = document.querySelector('.plan.destacado');
    const boton = tarjeta && tarjeta.querySelector('a[data-plan="siempre"]'), importe = tarjeta && tarjeta.querySelector('.precio'), pegatina = tarjeta && tarjeta.querySelector('.pegatina');
    if (!boton || !importe || !pegatina || importe.textContent.search(VIEJO) < 0) return;
    plan = tarjeta;
    antes = plan.innerHTML;
    clase = plan.className;
    pegatina.outerHTML = `${SquadOferta.amigos(F.dibujo)}<span class="pegatina">${F.nombre}</span>`;
    importe.firstChild.nodeValue = `${A} `;
    importe.insertAdjacentHTML('afterend', `<p class="of-cinta"><b>${HASTA}</b><span>${T.luego}</span></p><p class="of-reloj" role="timer">${'<span><b>0</b><i></i></span>'.repeat(3)}</p>`);
    boton.textContent = T.boton;
    boton.insertAdjacentHTML('afterend', `<p class="letra-pequena">${T.calma}</p>`);
    plan.classList.add('en-oferta');
    plan.dataset.tono = F.tono;
    plan.parentElement.classList.add('con-oferta');
    // Se asoman la primera vez que se ve la tarjeta.
    if (window.IntersectionObserver && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      plan.classList.add('of-escondidos');
      ojo = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { ojo.disconnect(); plan.classList.remove('of-escondidos'); } }, { rootMargin: '0px 0px -12% 0px' });
      ojo.observe(importe);
    }
    // La respuesta de «¿Cuánto cuesta?» dice los dos precios.
    const nodos = document.createTreeWalker(document.querySelector('.preguntas') || document.createElement('p'), NodeFilter.SHOW_TEXT);
    for (let n = nodos.nextNode(); n; n = nodos.nextNode()) {
      if (n.nodeValue.search(VIEJO) < 0) continue;
      cambiadas.push([n, n.nodeValue]);
      n.nodeValue = n.nodeValue.replace(VIEJO, T.desde(fecha(FIN + 1000)));
    }
  }
  function quitar() {
    clearInterval(cada);
    if (ojo) ojo.disconnect();
    if (barra) barra.remove();
    barra = null;
    if (plan) {
      plan.innerHTML = antes;
      plan.className = clase;
      delete plan.dataset.tono;
      plan.parentElement.classList.remove('con-oferta');
      plan = null;
    }
    for (const [n, v] of cambiadas.splice(0)) n.nodeValue = v;
    window.dispatchEvent(new Event('squadmeet:oferta'));   // «Mi cuenta» se repinta con el precio de siempre
  }
  function tic() {
    const falta = FIN - Date.now(), min = Math.floor(falta / 60000);
    if (falta < 0) { quitar(); return; }
    const v = [Math.floor(min / 1440), Math.floor(min / 60) % 24, min % 60];
    const reloj = plan && plan.querySelector('.of-reloj');
    if (reloj) [...reloj.children].forEach((c, i) => { c.firstElementChild.textContent = v[i]; c.lastElementChild.textContent = T.unidades[i][v[i] === 1 ? 0 : 1]; });
    // Los tres últimos días, la barra dice lo que queda en vez de la fecha.
    const queda = barra && falta < 3 * DIA && barra.querySelector('.of-queda'), de = v[0] ? 0 : 1;
    if (queda) queda.innerHTML = `${T.acaba} <b>${v[de]}\u00a0${T.corto[de]} ${v[de + 1]}\u00a0${T.corto[de + 1]}</b>`;
    if (plan && Date.now() >= ULTIMA && !cargada) {
      cargada = true;
      const s = traer('/ultima-hora.js?v=721a64ff45');
      if (abiertaAntes) s.dataset.vivo = '1';
    }
  }
  window.squadmeetOferta = { fin: FIN, precio: A, luego: B, nombre: F.nombre, hasta: HASTA, despues: T.luego, boton: T.boton, calma: T.calma, activa, texto, quitar };
  const empezar = () => {
    vestir();
    tic();
    if (plan) faltaAviso().then((falta) => { if (falta) traer('/pop-oferta.js?v=a1c4b98000'); });
    cada = setInterval(tic, 5000);
    for (const t of [ULTIMA, FIN + 1]) if (t > Date.now() && t - Date.now() < DIA) setTimeout(tic, t - Date.now() + 5);   // en punto
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', empezar); else empezar();
})();
