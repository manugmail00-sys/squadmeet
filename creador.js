// El enlace de cada creador (squadmeet.app/ionut/): suma uno al total del día, sin identificador, y pasa a la web en su
// idioma. El nombre se guarda solo en esta pestaña, para que web.js sepa si luego va a instalarlo.
(() => {
  const { creador, destino } = document.documentElement.dataset;
  const api = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? 'http://127.0.0.1:8787/api/' : 'https://senal.squadmeet.app/api/';
  let contar = true;
  try {
    const clave = 'squadmeet:medido:creador:' + creador;
    contar = !localStorage.getItem(clave);
    localStorage.setItem(clave, '1');
    sessionStorage.setItem('squadmeet:creador', creador);
  } catch {}
  if (contar) fetch(api + 'medir', { method: 'POST', body: JSON.stringify({ que: 'creador:' + creador }), credentials: 'omit', keepalive: true, headers: { 'content-type': 'text/plain' } }).catch(() => {});
  location.replace(destino);
})();
