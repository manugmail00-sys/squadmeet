// El panel privado de SquadMeet (squadmeet.app/panel/). Pide los totales al servidor con la sesión de «Mi cuenta»; el
// servidor solo se los da al dueño (ruta «panel» en senal/api.js). En este archivo no hay ningún dato.
(() => {
  const caja = document.getElementById('panel');
  if (!caja || window.top !== window.self) return;
  let datos = null, dias = 30, cargando = false, fallo = '';
  try { dias = [7, 30, 90].includes(+localStorage.getItem('squadmeet:panel')) ? +localStorage.getItem('squadmeet:panel') : 30; } catch {}

  // ── Utilidades ──
  // Todo entra como texto (nunca HTML): h('p', { class: 'x' }, 'hola', otro).
  const h = (tipo, atributos = {}, ...hijos) => {
    const svg = ['svg', 'path', 'line', 'rect', 'circle', 'text', 'g'].includes(tipo);
    const e = svg ? document.createElementNS('http://www.w3.org/2000/svg', tipo) : document.createElement(tipo);
    for (const [k, v] of Object.entries(atributos)) { if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v); }
    e.append(...hijos.flat().filter((x) => x != null && x !== false && x !== ''));
    return e;
  };
  const num = (x) => x.toLocaleString('es-ES', { maximumFractionDigits: 0, useGrouping: 'always' });
  const dec = (x, n = 1) => x.toLocaleString('es-ES', { minimumFractionDigits: n, maximumFractionDigits: n, useGrouping: 'always' });
  const pct = (a, b) => (b ? dec(100 * a / b) + ' %' : '–');
  const dinero = (x) => x.toLocaleString('es-ES', { style: 'currency', currency: (datos.ventas.moneda || 'eur').toUpperCase(), useGrouping: 'always' });
  const corto = (d) => `${+d.slice(8)}/${+d.slice(5, 7)}`;
  const diaMenos = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') - n * 86400000).toISOString().slice(0, 10);
  const lista = (n, desde = 0) => Array.from({ length: n }, (_, i) => diaMenos(datos.hoy, desde + n - 1 - i));
  const M = (d, k) => (datos.medidas[d] && datos.medidas[d][k]) || 0;
  const V = (d, k) => (datos.ventas.dias[d] && datos.ventas.dias[d][k]) || 0;
  const suma = (ds, f) => ds.reduce((s, d) => s + f(d), 0);
  // Desde cuándo hay datos de algo: los días anteriores no son ceros, es que no se medía.
  const desde = (...ks) => Object.keys(datos.medidas).sort().find((d) => ks.some((k) => datos.medidas[d][k]));
  // Solo se compara con el periodo anterior si entonces ya se medía entero.
  const medido = (k, antes) => (desde(k) || '9') <= antes[0];
  const nota = (...ks) => { const d = desde(...ks); return d && d > lista(dias)[0] ? ` Se mide desde el ${corto(d)}.` : ''; };

  // ── Piezas ──
  const tabla = (cabeza, filas, nombre) => h('div', { class: 'tabla-desliza', tabindex: 0, role: 'region', 'aria-label': nombre }, h('table', {}, h('thead', {}, h('tr', {}, cabeza.map((c) => h('th', { scope: 'col' }, c)))),
    h('tbody', {}, filas.map((f) => h('tr', {}, f.map((x, i) => (i ? h('td', {}, String(x)) : h('th', { scope: 'row' }, String(x)))))))));
  const desplegable = (titulo, ...x) => h('details', {}, h('summary', {}, titulo), ...x);
  const seccion = (id, titulo, texto, ...x) => h('section', { class: 'bloque', id, 'aria-labelledby': 't-' + id }, h('h2', { id: 't-' + id }, titulo), texto && h('p', { class: 'sub' }, texto), ...x);
  const cuadro = (titulo, sub, ...x) => h('div', { class: 'cuadro' }, h('h3', {}, titulo), sub && h('p', { class: 'sub' }, sub), ...x);
  // «mejor»: 1 si subir es bueno, -1 si es malo, 0 si no se juzga.
  const cifra = (nombre, valor, ahora, antes, mejor = 1, sub = '') => {
    const c = antes > 0 ? Math.round(100 * (ahora - antes) / antes) : null;
    return h('div', { class: 'cifra' }, h('span', { class: 'nombre' }, nombre), h('strong', {}, valor),
      c !== null && h('span', { class: 'cambio ' + (c * mejor > 0 ? 'bien' : c * mejor < 0 ? 'mal' : '') }, `${c > 0 ? '▲ ' : c < 0 ? '▼ ' : ''}${Math.abs(c)} %`, h('span', { class: 'frente' }, ` frente a los ${dias} días de antes`)),
      sub && h('span', { class: 'frente' }, sub));
  };
  const leyenda = (series) => h('p', { class: 'leyenda' }, series.map((s) => h('span', {}, h('i', { class: s.color }), s.nombre)));

  // Columnas (una serie) o líneas (dos o más), con la lectura al pasar por encima, con el dedo o con las flechas.
  const redondo = (x) => { const p = 10 ** Math.floor(Math.log10(x || 1)); return [1, 2, 2.5, 5, 10].map((m) => m * p).find((n) => n >= x); };
  function grafico(ds, series, formato = num, nombre = '') {
    const W = 640, H = 210, izq = 46, der = 12, arr = 12, aba = 26, ancho = W - izq - der, alto = H - arr - aba;
    const max = redondo(Math.max(1, ...series.flatMap((s) => ds.map(s.f)).filter((x) => x != null)));
    const x = (i) => izq + ancho * (i + 0.5) / ds.length, y = (v) => arr + alto * (1 - v / max);
    const pasos = Number.isInteger(max / 4) ? 4 : 2, eje = (v) => (v >= 10000 ? dec(v / 1000, v % 1000 ? 1 : 0) + ' mil' : v.toLocaleString('es-ES', { maximumFractionDigits: 1, useGrouping: 'always' }));
    const svg = h('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': nombre, tabindex: 0 });
    for (let i = 0; i <= pasos; i++) { const v = max * i / pasos; svg.append(h('line', { class: 'reja', x1: izq, x2: W - der, y1: y(v), y2: y(v) }), h('text', { x: izq - 8, y: y(v) + 4, 'text-anchor': 'end' }, eje(v))); }
    const cada = Math.ceil(ds.length / 7);
    ds.forEach((d, i) => { if ((ds.length - 1 - i) % cada === 0) svg.append(h('text', { x: x(i), y: H - 7, 'text-anchor': 'middle' }, corto(d))); });
    const marca = h('line', { class: 'cruz', y1: arr, y2: arr + alto, visibility: 'hidden' });
    svg.append(marca);
    const barras = [];
    if (series.length === 1) {
      const a = Math.min(24, Math.max(2, ancho / ds.length - 2));
      ds.forEach((d, i) => { const v = series[0].f(d), t = v ? y(v) : 0, r = Math.min(4, a / 2, v ? arr + alto - t : 0); const b = v ? h('path', { class: 'relleno ' + series[0].color, d: `M${x(i) - a / 2} ${arr + alto}V${t + r}q0 ${-r} ${r} ${-r}h${a - 2 * r}q${r} 0 ${r} ${r}V${arr + alto}z` }) : null; barras.push(b); if (b) svg.append(b); });
    } else {
      for (const s of series) {
        let tramo = '', sigue = false;
        ds.forEach((d, i) => { const v = s.f(d); if (v == null) { sigue = false; return; } tramo += `${sigue ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`; sigue = true; });
        svg.append(h('path', { class: 'linea ' + s.color, d: tramo || 'M0 0' }));
        const u = ds.reduce((m, d, i) => (s.f(d) != null ? i : m), -1);
        if (u >= 0) svg.append(h('circle', { class: 'relleno punto ' + s.color, cx: x(u), cy: y(s.f(ds[u])), r: 4.5 }));
      }
    }
    const globo = h('div', { class: 'globo', hidden: true }), marco = h('div', { class: 'grafico' }, svg, globo);
    let en = -1;
    const mirar = (i) => {
      barras.forEach((b, j) => b && b.classList.toggle('mirada', i >= 0 && j === i));
      en = i; globo.hidden = i < 0; marca.setAttribute('visibility', i < 0 || series.length === 1 ? 'hidden' : 'visible');
      if (i < 0) return;
      marca.setAttribute('x1', x(i)); marca.setAttribute('x2', x(i));
      globo.replaceChildren(h('span', { class: 'frente' }, corto(ds[i])), ...series.map((s) => h('span', {}, h('i', { class: 'raya ' + s.color }), h('b', {}, s.f(ds[i]) == null ? 'sin datos' : formato(s.f(ds[i]))), ' ' + s.nombre)));
      const p = x(i) / W; globo.style.left = p * 100 + '%'; globo.style.transform = `translateX(${p > 0.45 ? 'calc(-100% - 10px)' : '10px'})`;
    };
    svg.addEventListener('pointermove', (e) => { const r = svg.getBoundingClientRect(); mirar(Math.max(0, Math.min(ds.length - 1, Math.floor(((e.clientX - r.left) / r.width * W - izq) / ancho * ds.length)))); });
    svg.addEventListener('pointerleave', () => mirar(-1)); svg.addEventListener('blur', () => mirar(-1)); svg.addEventListener('focus', () => mirar(ds.length - 1));
    svg.addEventListener('keydown', (e) => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); mirar(Math.max(0, Math.min(ds.length - 1, en + d))); } });
    return h('div', {}, series.length > 1 && leyenda(series), marco, desplegable('Ver por días', tabla(['Día', ...series.map((s) => s.nombre)], [...ds].reverse().map((d) => [corto(d), ...series.map((s) => (s.f(d) == null ? '–' : formato(s.f(d))))]), nombre)));
  }
  // Barras horizontales con su valor al final: [nombre, valor, texto del valor, aclaración].
  const barras = (filas, color = 'c1', tope = 0) => { const max = Math.max(1e-9, tope, ...filas.map((f) => f[1])); return h('ul', { class: 'barras' }, filas.map(([n, v, t, sub]) => h('li', {}, h('span', { class: 'nombre' }, n, sub && h('small', {}, sub)), h('span', { class: 'carril' }, v > 0 && h('i', { class: color, style: `width:${Math.max(1, 72 * v / max)}%` }), h('b', {}, t))))); };
  const vacio = (t) => h('p', { class: 'vacio' }, t);

  // ── Secciones ──
  function ventas(ds, antes) {
    const v = datos.ventas, t = (k) => suma(ds, (d) => V(d, k)), vendia = (Object.keys(v.dias).sort()[0] || '9') <= antes[0], n = (l) => suma(l, (d) => V(d, 'siempre') + V(d, 'mensual') + V(d, 'renovacion'));
    const aviso = (que, donde = ['web', 'panel']) => donde.reduce((s, x) => s + suma(ds, (d) => M(d, `oferta-${que}:${x}`)), 0);
    if (!v.ahora) return seccion('ventas', 'Ventas', '', vacio('Whop no ha contestado. Prueba en un rato.'));
    return seccion('ventas', 'Ventas', `Leídas de Whop${v.t ? ' a las ' + new Date(v.t).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }) : ''}.${v.fallo ? ' Ahora no contesta: son las últimas que se leyeron.' : ''}${v.completa === false ? ' Hay más de 1.500 pagos: faltan los más antiguos.' : ''}`,
      h('div', { class: 'cifras' },
        cifra('Ventas', num(n(ds)), n(ds), vendia ? n(antes) : 0),
        cifra('Cobrado', dinero(t('bruto')), t('bruto'), vendia ? suma(antes, (d) => V(d, 'bruto')) : 0, 1, t('devuelto') ? `${dinero(t('devuelto'))} devueltos` : ''),
        v.sinComision && cifra('Te queda', dinero(t('neto')), t('neto'), vendia ? suma(antes, (d) => V(d, 'neto')) : 0, 1, 'sin la comisión de Whop ni lo devuelto'),
        cifra('Pro mensual ahora', num(v.ahora.mensuales), 0, 0, 0, v.ahora.cancelan ? `${num(v.ahora.cancelan)} no renuevan` : ''),
        cifra('Pro para siempre', num(v.ahora.siempre), 0, 0, 0, 'desde el principio'),
        aviso('sale') > 0 && cifra('Ven el aviso de la oferta', num(aviso('sale')), 0, 0, 0, `${num(aviso('va'))} pulsan comprar (web ${num(aviso('va', ['web']))} de ${num(aviso('sale', ['web']))}, panel ${num(aviso('va', ['panel']))} de ${num(aviso('sale', ['panel']))})`)),
      h('div', { class: 'rejilla' },
        cuadro('Cobrado por día', '', grafico(ds, [{ nombre: 'cobrado', color: 'c1', f: (d) => V(d, 'bruto') }], dinero, 'Cobrado por día')),
        cuadro('Qué compran', '', barras([['Para siempre', t('siempre'), num(t('siempre'))], ['Mensual, nuevos', t('mensual'), num(t('mensual'))], ['Mensual, renovaciones', t('renovacion'), num(t('renovacion'))], ['Devueltas', t('devueltos'), num(t('devueltos'))]])),
        cuadro('Del pago a la compra', 'Cuentas que abren el pago y cuentas que pagan.' + nota('pago-abierto'), barras([['Abren el pago', suma(ds, (d) => M(d, 'pago-abierto')), num(suma(ds, (d) => M(d, 'pago-abierto')))], ['Pagan', suma(ds, (d) => M(d, 'pago-hecho')), num(suma(ds, (d) => M(d, 'pago-hecho')))]]), suma(ds, (d) => M(d, 'pago-abierto')) > 0 && h('p', { class: 'lectura' }, `Paga el ${pct(suma(ds, (d) => M(d, 'pago-hecho')), suma(ds, (d) => M(d, 'pago-abierto')))} de quien lo abre.`))));
  }
  const POCOS = 10;   // con menos baneos que esto, un porcentaje puede ser casualidad: se dice
  function baneos(ds, antes) {
    const t = (k, l = ds) => (l === antes && !medido(k, antes) ? 0 : suma(l, (d) => M(d, k))), cien = (k, kv = k) => (t('v:' + kv) ? 100 * t('b:' + k) / t('v:' + kv) : 0);
    const hay = t('v:g') + t('v:s') > 0;
    const tasa = (n, sufijo) => [n, cien(sufijo), t('v:' + sufijo) ? dec(cien(sufijo), 2) : '–', `${num(t('b:' + sufijo))} baneos en ${num(t('v:' + sufijo))} personas${t('b:' + sufijo) < POCOS ? ' · pocos datos' : ''}`];
    const gente = (M1) => ['1 a 5', '6 a 20', '21 a 50', '51 a 100', 'Más de 100'].map((n, i) => tasa(n, `${M1}:t${i}`));
    const topeGente = Math.max(...[...gente('g'), ...gente('s')].map((f) => f[1]));
    const hora = (m) => (t('vs:' + m) ? dec(t('b:' + m) / (t('vs:' + m) / 3600), 2) : '–');
    const porUso = (g) => (d) => (M(d, g) ? 100 * M(d, 'baneo-' + g) / M(d, g) : null);
    const causas = (m) => { const c = ['chat', 'camara', 'nose'].map((x) => t(`b:${m}:${x}`)), s = c[0] + c[1] + c[2]; return [['Por un mensaje del chat', c[0], pct(c[0], s), `${num(c[0])} baneos`], ['Por la imagen', c[1], pct(c[1], s), `${num(c[1])} baneos`], ['El aviso no lo dice', c[2], pct(c[2], s), `${num(c[2])} baneos`]]; };
    return seccion('baneos', 'Baneos en Ome.tv', 'Un uso es un navegador que ha hablado con alguien ese día.',
      h('div', { class: 'cifras' },
        cifra('Baneos en grupo', num(t('baneo-grupo')), t('baneo-grupo'), t('baneo-grupo', antes), -1, `${pct(t('baneo-grupo'), t('grupo'))} de ${num(t('grupo'))} usos`),
        cifra('Baneos sin amigos', num(t('baneo-solo')), t('baneo-solo'), t('baneo-solo', antes), -1, `${pct(t('baneo-solo'), t('solo'))} de ${num(t('solo'))} usos`),
        cifra('Al entrar un amigo', num(t('baneo-amigo')), 0, 0, -1, 'en los 2 minutos siguientes'),
        cifra('Ya estaban baneados', num(t('ya-baneado')), 0, 0, 0, 'al abrir Ome.tv, desde la 1.7.6')),
      h('div', { class: 'rejilla' },
        cuadro('Usos que acaban en baneo', 'De cada 100 usos de ese día.', grafico(ds, [{ nombre: 'en grupo', color: 'c1', f: porUso('grupo') }, { nombre: 'sin amigos', color: 'c2', f: porUso('solo') }], (x) => dec(x) + ' %', 'Porcentaje de usos que acaban en baneo, por día')),
        cuadro('De qué dependen', 'Baneos por cada 100 personas vistas.' + (hay ? nota('v:g', 'v:s') : ''), hay ? h('div', {},
          barras([tasa('En grupo', 'g'), tasa('Sin amigos', 's')]),
          h('p', { class: 'lectura' }, t('b:g') < POCOS || t('b:s') < POCOS ? `Aún hay pocos baneos para comparar: hacen falta unos ${POCOS} de cada tipo.` : cien('g') > cien('s') * 1.3 ? `Con la misma gente vista, en grupo banean ${dec(cien('g') / (cien('s') || 1))} veces más: no es solo por ver a más gente.` : 'Con la misma gente vista, en grupo no banean más: influye cuánta gente se ve.'),
          tabla(['', 'En grupo', 'Sin amigos'], [['Baneos por hora hablando', hora('g'), hora('s')], ['Lo que dura una charla', ...['g', 's'].map((m) => (t('v:' + m) ? num(t('vs:' + m) / t('v:' + m)) + ' s' : '–'))], ['Charlas de menos de 10 s', ...['g', 's'].map((m) => pct(t('vc:' + m), t('v:' + m)))]], 'Ritmo de las charlas')) : vacio('Empieza con la versión 1.7.6. En una semana habrá una primera respuesta.')),
        hay && cuadro('Qué dice el aviso, en grupo', 'Ome.tv enseña el mensaje o la imagen por la que te banean.', barras(causas('g'))),
        hay && cuadro('Qué dice el aviso, sin amigos', '', barras(causas('s'), 'c2')),
        hay && cuadro('Según cuánta gente iba ese día, en grupo', 'Baneos por cada 100 personas vistas.', barras(gente('g'), 'c1', topeGente)),
        hay && cuadro('Según cuánta gente iba ese día, sin amigos', 'Baneos por cada 100 personas vistas.', barras(gente('s'), 'c2', topeGente)),
        hay && cuadro('Según cuántos sois', 'Baneos por cada 100 personas vistas.', barras([2, 3, 4, 5, 6].filter((n) => t('v:g:n' + n)).map((n) => tasa(n === 6 ? '6 o más' : `${n} personas`, 'g:n' + n)))),
        hay && cuadro('Según el aparato, en grupo', 'Baneos por cada 100 personas vistas.', barras([tasa('Ordenador', 'g:pc'), tasa('Móvil', 'g:movil')]))));
  }
  function uso(ds, antes) {
    const t = (k, l = ds) => (l === antes && !medido(k, antes) ? 0 : suma(l, (d) => M(d, k))), media = (k, l) => t(k, l) / (l.filter((d) => d >= (desde(k) || '9')).length || 1);
    const ver = Object.entries(ds.reduce((s, d) => { for (const [k, n] of Object.entries(datos.medidas[d] || {})) if (k.startsWith('ver:')) s[k.slice(4)] = (s[k.slice(4)] || 0) + n; return s; }, {})).sort((a, b) => b[1] - a[1]).slice(0, 7);
    return seccion('uso', 'Uso', 'Anfitriones: quien tiene SquadMeet en su navegador. Cada navegador cuenta una vez al día.',
      h('div', { class: 'cifras' },
        cifra('Usos en grupo', num(t('grupo')), t('grupo'), t('grupo', antes), 1, `${dec(media('grupo', ds))} al día`),
        cifra('Usos sin amigos', num(t('solo')), t('solo'), t('solo', antes), 0),
        cifra('Gastan todo el tiempo gratis', pct(t('limite'), t('gratis')), 0, 0, 0, `${num(t('limite'))} de ${num(t('gratis'))} anfitriones gratis`),
        cifra('Ganan los 30 minutos', num(t('extra')), t('extra'), t('extra', antes), 1, `${num(t('limite-extra'))} también los gastan`),
        cifra('Clientes Pro al día', desde('pro-activo') ? dec(t('pro-activo') / ds.filter((d) => d >= desde('pro-activo')).length) : '–', 0, 0, 0, 'abren Ome.tv')),
      h('div', { class: 'rejilla' },
        cuadro('Usos por día', nota('grupo', 'solo').trim(), grafico(ds, [{ nombre: 'en grupo', color: 'c1', f: (d) => (d >= (desde('grupo') || '9') ? M(d, 'grupo') : null) }, { nombre: 'sin amigos', color: 'c2', f: (d) => (d >= (desde('solo') || '9') ? M(d, 'solo') : null) }], num, 'Usos por día')),
        cuadro('Versiones', 'Anfitriones gratis con amigos.' + nota(...Object.keys(Object.assign({}, ...Object.values(datos.medidas))).filter((k) => k.startsWith('ver:'))), ver.length ? barras(ver.map(([v, n]) => [v === 'antes' ? '1.7.4 o anterior' : v, n, num(n)])) : vacio('Aún no hay datos.')),
        cuadro('Ordenador o móvil', 'Anfitriones gratis con amigos, desde la 1.7.5.', t('disp:pc') + t('disp:movil') ? barras([['Ordenador', t('disp:pc'), num(t('disp:pc'))], ['Móvil', t('disp:movil'), num(t('disp:movil'))]]) : vacio('Aún no hay datos.'))));
  }
  function clips(ds, antes) {
    const t = (k, l = ds) => (l === antes && !medido(k, antes) ? 0 : suma(l, (d) => M(d, k)));
    return seccion('clips', 'Clips y amigos', '',
      h('div', { class: 'cifras' },
        cifra('Navegadores que graban', num(t('clip')), t('clip'), t('clip', antes), 1, 'uno al día; hasta el 1/1 incluye a quien recibía el clip'),
        cifra('Clips grabados', num(t('clip-graba')), t('clip-graba'), t('clip-graba', antes), 1, 'todos, desde la 1.7.6'),
        cifra('Invitados', num(t('invitado')), t('invitado'), t('invitado', antes), 1, `${pct(t('invitado-instala'), t('invitado'))} va a instalarlo`),
        cifra('Reseñas', num(t('valorar-va')), 0, 0, 1, `van a escribirla, de ${num(t('valorar-sale'))} que ven el aviso`)),
      h('div', { class: 'rejilla' },
        cuadro('Navegadores que graban por día', nota('clip').trim(), grafico(ds, [{ nombre: 'graban', color: 'c1', f: (d) => M(d, 'clip') }], num, 'Navegadores que graban clips por día')),
        cuadro('Invitados por día', nota('invitado').trim(), grafico(ds, [{ nombre: 'invitados', color: 'c1', f: (d) => M(d, 'invitado') }], num, 'Invitados por día')),
        cuadro('Qué hacen con el clip', 'Navegadores, una vez al día.', barras([['Lo graban', t('clip'), num(t('clip'))], ['Lo reciben', t('clip-amigo'), num(t('clip-amigo'))], ['Lo guardan', t('clip-guardar'), num(t('clip-guardar'))], ['Lo llevan a TikTok', t('clip-tiktok'), num(t('clip-tiktok'))]])),
        cuadro('De invitado a usuario', '', barras([['Invitados', t('invitado'), num(t('invitado'))], ['Van a instalarlo', t('invitado-instala'), num(t('invitado-instala'))], ['Se mandan el enlace al ordenador', t('invitado-envia'), num(t('invitado-envia'))]])),
        ...[['ionut', 'Ionut V']].map(([c, n]) => cuadro(`Enlace de ${n}`, `squadmeet.app/${c}, una vez por navegador.`, t('creador:' + c) ? barras([['Entran', t('creador:' + c), num(t('creador:' + c))], ['Van a instalarlo', t('creador-instala:' + c), num(t('creador-instala:' + c)), pct(t('creador-instala:' + c), t('creador:' + c))]]) : vacio('Aún no ha entrado nadie.')))));
  }
  function tienda(ds) {
    const fotos = Object.keys(datos.tienda).sort(), u = datos.tienda[fotos.at(-1)], c = datos.consola;
    return seccion('tienda', 'Tienda de Chrome', 'Google redondea los usuarios que enseña en público. La ficha se guarda una vez al día.',
      u && h('div', { class: 'cifras' }, cifra('Usuarios', num(u.usuarios), 0, 0, 1, 'según la ficha pública'), cifra('Nota', dec(u.nota), 0, 0, 1, `${num(u.resenas)} ${u.resenas === 1 ? 'reseña' : 'reseñas'}`), cifra('Versión publicada', u.version || '–', 0, 0)),
      h('div', { class: 'rejilla' },
        fotos.length > 1 && cuadro('Usuarios por día', '', grafico(ds, [{ nombre: 'usuarios', color: 'c1', f: (d) => (datos.tienda[d] ? datos.tienda[d].usuarios : 0) }], num, 'Usuarios de la extensión por día')),
        cuadro(`Consola, ${c.dias} días hasta el ${corto(c.hasta)}`, 'No se actualiza solo: Google no deja leerlo desde fuera.', tabla(['', ''], [['Visitas a la ficha', num(c.vistas)], ['Instalaciones', `${num(c.descargas)}`], ['Desinstalaciones', num(c.desinstalaciones)]], 'Consola de la tienda')),
        cuadro('De dónde son', `Instalaciones, hasta el ${corto(c.hasta)}.`, barras(c.paises.map(([p, n]) => [p, n, n + ' %'])))));
  }
  const ENLACES = [['Whop', 'https://whop.com/dashboard/'], ['Consola de la tienda', 'https://chrome.google.com/webstore/devconsole'], ['Google Analytics', 'https://analytics.google.com/'], ['Parada de emergencia', '/cuenta/']];

  function pintar() {
    if (!datos) {
      caja.replaceChildren(h('section', { class: 'bloque' }, h('p', {}, fallo === 'cuenta' ? 'Este panel es privado. Entra con la cuenta del dueño.' : 'No se ha podido cargar. Comprueba la conexión.'),
        fallo === 'cuenta' ? h('a', { class: 'boton primario', href: '/cuenta/' }, 'Entrar') : h('button', { class: 'boton primario', type: 'button', onclick: cargar }, 'Reintentar')));
      return;
    }
    const ds = lista(dias), antes = lista(dias, dias), abiertas = [...caja.querySelectorAll('details')].map((d) => d.open);
    caja.replaceChildren(...[
      h('div', { class: 'mandos' }, h('div', { class: 'periodo', role: 'group', 'aria-label': 'Periodo' }, [7, 30, 90].map((n) => h('button', { type: 'button', 'aria-pressed': String(n === dias), onclick: () => { dias = n; try { localStorage.setItem('squadmeet:panel', n); } catch {} pintar(); caja.querySelector('[aria-pressed="true"]').focus(); } }, `${n} días`))),
        h('button', { class: 'actualizar', type: 'button', disabled: cargando, onclick: cargar }, cargando ? 'Actualizando…' : 'Actualizar'),
        h('nav', { class: 'saltos', 'aria-label': 'Secciones' }, [['ventas', 'Ventas'], ['baneos', 'Baneos'], ['uso', 'Uso'], ['clips', 'Clips'], ['tienda', 'Tienda']].map(([id, t]) => h('a', { href: '#' + id }, t)))),
      fallo && h('p', { class: 'aviso', role: 'alert' }, 'No se ha podido actualizar. Estos datos son de antes.'),
      datos.control && datos.control.parada && h('p', { class: 'aviso' }, 'SquadMeet está parado. ', h('a', { href: '/cuenta/' }, 'Ver la parada')),
      h('p', { class: 'sub' }, `Del ${corto(ds[0])} al ${corto(ds.at(-1))}. Hoy va a medias.`),
      ...[['Ventas', ventas], ['Baneos', baneos], ['Uso', uso], ['Clips', clips], ['Tienda', tienda]].map(([n, f]) => { try { return f(ds, antes); } catch { return h('section', { class: 'bloque' }, h('h2', {}, n), vacio('Esta parte no se ha podido pintar. Recarga la página en unos minutos.')); } }),
      h('nav', { class: 'bloque enlaces', 'aria-label': 'Otros sitios' }, h('p', { class: 'sub' }, 'Las visitas a la web están en Google Analytics.'), ENLACES.map(([t, u]) => h('a', { href: u, ...(u[0] === '/' ? {} : { target: '_blank', rel: 'noopener' }) }, t)))].filter(Boolean));
    caja.querySelectorAll('details').forEach((d, i) => { if (abiertas[i]) d.open = true; });
  }
  async function cargar() {
    if (cargando) return;
    let dispositivo = '', correo = '';
    try { dispositivo = localStorage.getItem('squadmeet:dispositivo') || ''; correo = localStorage.getItem('squadmeet:correo') || ''; } catch {}
    if (!dispositivo || !correo) { fallo = 'cuenta'; datos = null; pintar(); return; }
    cargando = true; if (datos) pintar();
    try {
      const r = await window.squadmeetPuertas.pedir('panel', { method: 'POST', body: JSON.stringify({ dispositivo, correo }), credentials: 'omit' }), d = await r.json();
      if (r.ok) { datos = d; fallo = ''; } else { fallo = d.error === 'cuenta' ? 'cuenta' : 'red'; if (fallo === 'cuenta') datos = null; }
    } catch { fallo = 'red'; }
    cargando = false; pintar();
  }
  cargar();
})();
