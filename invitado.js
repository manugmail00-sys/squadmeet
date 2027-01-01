// Página de los amigos (/unirse/ y /join/): entrar con nombre, conectar con el anfitrión y la llamada.
// Va aparte del HTML para que la política de seguridad no tenga que permitir scripts en línea.
const $ = (id) => document.getElementById(id);
// Totales anónimos (medir en senal/api.js): una vez por navegador y día; «invitado», una sola vez.
function medir(que, siempre) {
  try {
    const clave = 'squadmeet:medido:' + que, dia = siempre ? '1' : new Date().toDateString();
    if (localStorage.getItem(clave) === dia) return;
    localStorage.setItem(clave, dia);
  } catch { return; }
  const api = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? 'http://127.0.0.1:8787/api/' : 'https://senal.squadmeet.app/api/';
  fetch(api + 'medir', { method: 'POST', body: JSON.stringify({ que }), credentials: 'omit', keepalive: true, headers: { 'content-type': 'text/plain' } }).catch(() => {});
}

// La página sale en el idioma del navegador de cada amigo, y se lo decimos al anfitrión para que
// los nombres y avisos de su lienzo también vayan en ese idioma.
const IDIOMA = (/^(es|fr|pt|ro)\b/i.exec(navigator.language || '') || ['en'])[0].toLowerCase();
const T = {
  es: {
    titulo: 'Te han invitado a un grupo',
    entradilla: 'Vas a salir en Ome.tv con tu amigo. Tu cámara aparecerá junto a la suya y veréis juntos a la otra persona.',
    tuNombre: 'Tu nombre', opcional: '(opcional)', comoTeVera: 'Así te verá tu amigo',
    unirme: 'Unirme', abriendo: 'Abriendo la cámara…',
    notaInicio: 'Usa auriculares para que no haya eco. No hace falta instalar nada.',
    conectandoAmigo: 'Conectando con tu amigo…', conectando: 'Conectando…',
    activarSonido: 'Toca para activar el sonido',
    controles: 'Controles', microfono: 'Micrófono', camara: 'Cámara', girar: 'Cambiar de cámara', salir: 'Salir', invertir: 'Invertir imagen',
    silenciarMic: 'Silenciar micrófono', activarMic: 'Activar micrófono',
    apagarCam: 'Apagar cámara', encenderCam: 'Encender cámara', salirGrupo: 'Salir del grupo',
    volver: 'Volver a entrar',
    enlaceMal: 'Este enlace no funciona', enlaceMalTexto: 'Pide a tu amigo que te lo vuelva a enviar.',
    sinPermiso: 'Necesitas dar permiso a la cámara y al micrófono. Revísalo en los ajustes del navegador y vuelve a probar.',
    sinCamara: 'No se ha podido abrir la cámara. Ciérrala en otras apps y vuelve a probar.',
    cortado: 'Se ha cortado la conexión. Reconectando…',
    sacado: 'Te han sacado del grupo',
    cerrado: 'El grupo se ha cerrado',
    desconectado: 'Tu amigo se ha desconectado. Esperando a que vuelva…',
    reintentando: 'No se ha podido conectar. Volviendo a probar…',
    sigueConTurn: 'No conseguimos conectar con tu amigo. Seguimos intentándolo…',
    sigueSinTurn: 'Tu red no deja conectar con tu amigo. Si estás con datos móviles, prueba con wifi. Seguimos intentándolo…',
    noAbierto: 'Tu amigo todavía no tiene el grupo abierto. Esperando…',
    lleno: 'El grupo está lleno', llenoTexto: 'Ya no cabe nadie más en el grupo. Si alguien sale, vuelve a entrar.',
    agotado: 'Se ha acabado el tiempo gratis de tu amigo',
    pausa: 'A tu amigo se le ha acabado el tiempo gratis. Espera aquí: si gana 30 minutos más o se hace Pro, vuelves al grupo automáticamente.', pausaPro: 'A tu amigo se le ha acabado el tiempo gratis de hoy. Espera aquí: si se hace Pro, vuelves al grupo automáticamente.', pausaLarga: 'Si consigue más tiempo, este mismo enlace vuelve a funcionar. También puedes crear tú el grupo.',
    ultimoMinuto: 'A tu amigo le queda 1 minuto gratis hoy.',
    sinImagen: 'Con la cámara apagada no sales en la imagen. Se te sigue oyendo.',
    clip: 'Grabar un clip de 30 s', clipParar: 'Parar el clip', clipGraba: (n) => (n ? `${n} está grabando un clip` : 'Grabando un clip'),
    clipGuardado: 'Clip guardado', clipMal: 'No se ha podido grabar el clip.', clipsHoy: 'Vuestros clips de hoy', clipNum: (n) => `Clip ${n}`, clipVer: 'Ver el clip', clipGuardar: 'Guardar', clipBorrar: 'Borrar el clip',
    clipNota: 'Guárdalos antes de cerrar esta página. Si los publicas, pide permiso al desconocido y a tus amigos.', clipNoLlego: 'El vídeo no ha llegado.',
    clipLuego: 'El vídeo te llega al terminar la llamada, para que no vaya a tirones.',
    clipSales: 'Si abres TikTok ahora, tu cámara se para. El clip te espera aquí al terminar.', clipArrastra: 'Vídeo descargado. Arrástralo a la página de TikTok que se ha abierto.',
    chat: 'Chat del grupo', escribir: 'Escribe al grupo…', enviar: 'Enviar', cerrar: 'Cerrar', tu: 'Tú', votar: 'Pedir siguiente',
    sinGiro: 'No se ha podido cambiar de cámara.',
    fuera: 'Has salido del grupo', finVuelve: '¿Vuelves a entrar?', finVuelveTexto: 'El enlace funciona mientras tu amigo tenga el grupo abierto.',
    finCreas: 'Creas el grupo', finAmigo: 'Amigo', finTu: 'Tú',
    finCrea: (n) => (n ? `${n}, crea tu grupo` : 'Crea tu grupo'), finCreaTexto: 'Te faltan 3 amigos. Invítalos con un enlace: 45 minutos gratis al día.',
    finSigue: '¿Seguís? Crea tu grupo', finSigueTexto: 'Tú también tienes 45 minutos gratis al día. Manda tu enlace y seguís.',
    finBoton: 'Crear mi grupo', finNota: 'Gratis, con la extensión de Chrome Web Store.',
    finPC: 'Enviarme el enlace al ordenador', finPCNota: 'La extensión se instala en el ordenador. Abre allí el enlace y crea tu grupo.', finPCMensaje: 'Para crear mi grupo de Ome.tv con SquadMeet, desde el ordenador:', finMovil: 'Usarlo en este móvil', esperaCrea: 'Crea tu propio grupo',
    finPedir: 'Pedir otro enlace a mi amigo', finPedirMensaje: '¿Abres otro grupo en SquadMeet? Pásame el enlace.',
  },
  en: {
    titulo: "You've been invited to a group",
    entradilla: "You're going on Ome.tv with your friend. Your camera will show up next to theirs and you'll see the other person together.",
    tuNombre: 'Your name', opcional: '(optional)', comoTeVera: 'How your friend will see you',
    unirme: 'Join', abriendo: 'Opening the camera…',
    notaInicio: 'Use headphones to avoid echo. Nothing to install.',
    conectandoAmigo: 'Connecting to your friend…', conectando: 'Connecting…',
    activarSonido: 'Tap to turn on the sound',
    controles: 'Controls', microfono: 'Microphone', camara: 'Camera', girar: 'Switch camera', salir: 'Leave', invertir: 'Mirror image',
    silenciarMic: 'Mute microphone', activarMic: 'Unmute microphone',
    apagarCam: 'Turn camera off', encenderCam: 'Turn camera on', salirGrupo: 'Leave the group',
    volver: 'Join again',
    enlaceMal: "This link doesn't work", enlaceMalTexto: 'Ask your friend to send it again.',
    sinPermiso: 'You need to allow the camera and microphone. Check your browser settings and try again.',
    sinCamara: "Couldn't open the camera. Close it in other apps and try again.",
    cortado: 'The connection dropped. Reconnecting…',
    sacado: 'You were removed from the group',
    cerrado: 'The group has ended',
    desconectado: 'Your friend disconnected. Waiting for them to come back…',
    reintentando: "Couldn't connect. Trying again…",
    sigueConTurn: "We can't reach your friend yet. Still trying…",
    sigueSinTurn: "Your network won't let you connect to your friend. If you're on mobile data, try Wi-Fi. Still trying…",
    noAbierto: "Your friend hasn't opened the group yet. Waiting…",
    lleno: 'The group is full', llenoTexto: 'There’s no room for anyone else in the group. If someone leaves, try again.',
    agotado: 'Your friend’s free time is up',
    pausa: 'Your friend’s free time is up. Stay here: if they get 30 more minutes or go Pro, you’ll be back in the group automatically.', pausaPro: 'Your friend’s free time for today is up. Stay here: if they go Pro, you’ll be back in the group automatically.', pausaLarga: 'If they get more time, this same link will work again. You can also create the group yourself.',
    ultimoMinuto: 'Your friend has 1 free minute left today.',
    sinImagen: 'With your camera off you’re not in the picture. They can still hear you.',
    clip: 'Record a 30 s clip', clipParar: 'Stop the clip', clipGraba: (n) => (n ? `${n} is recording a clip` : 'Recording a clip'),
    clipGuardado: 'Clip saved', clipMal: 'The clip couldn’t be recorded.', clipsHoy: 'Your clips today', clipNum: (n) => `Clip ${n}`, clipVer: 'Watch the clip', clipGuardar: 'Save', clipBorrar: 'Delete the clip',
    clipNota: 'Save them before you close this page. If you post them, ask the stranger and your friends first.', clipNoLlego: 'The video didn’t arrive.',
    clipLuego: 'You get the video when the call ends, so the call stays smooth.',
    clipSales: 'If you open TikTok now, your camera stops. The clip will be here when you finish.', clipArrastra: 'Video downloaded. Drag it onto the TikTok page that just opened.',
    chat: 'Group chat', escribir: 'Write to the group…', enviar: 'Send', cerrar: 'Close', tu: 'You', votar: 'Ask to skip',
    sinGiro: "Couldn't switch camera.",
    fuera: 'You left the group', finVuelve: 'Want to go back in?', finVuelveTexto: 'The link works for as long as your friend keeps the group open.',
    finCreas: 'You host', finAmigo: 'Friend', finTu: 'You',
    finCrea: (n) => (n ? `${n}, start your own group` : 'Start your own group'), finCreaTexto: '3 spots to fill. Invite friends with a link: 45 free minutes a day.',
    finSigue: 'Keep going? Start your group', finSigueTexto: 'You get 45 free minutes a day too. Send your link and carry on.',
    finBoton: 'Start my group', finNota: 'Free, with the extension from the Chrome Web Store.',
    finPC: 'Send the link to my computer', finPCNota: 'The extension installs on a computer. Open the link there and start your group.', finPCMensaje: 'To start my Ome.tv group with SquadMeet, from the computer:', finMovil: 'Use it on this phone', esperaCrea: 'Start your own group',
    finPedir: 'Ask my friend for a new link', finPedirMensaje: 'Can you open another SquadMeet group? Send me the link.',
  },
  fr: {
    titulo: 'On t’invite dans un groupe',
    entradilla: 'Tu vas aller sur Ome.tv avec ton ami. Ta caméra apparaîtra à côté de la sienne et vous verrez l’autre personne ensemble.',
    tuNombre: 'Ton prénom', opcional: '(facultatif)', comoTeVera: 'Ce que verra ton ami',
    unirme: 'Rejoindre', abriendo: 'Ouverture de la caméra…',
    notaInicio: 'Mets des écouteurs pour éviter l’écho. Rien à installer.',
    conectandoAmigo: 'Connexion à ton ami…', conectando: 'Connexion…',
    activarSonido: 'Touche pour activer le son',
    controles: 'Commandes', microfono: 'Micro', camara: 'Caméra', girar: 'Changer de caméra', salir: 'Quitter', invertir: 'Inverser l’image',
    silenciarMic: 'Couper le micro', activarMic: 'Activer le micro',
    apagarCam: 'Couper la caméra', encenderCam: 'Activer la caméra', salirGrupo: 'Quitter le groupe',
    volver: 'Revenir dans le groupe',
    enlaceMal: 'Ce lien ne marche pas', enlaceMalTexto: 'Demande à ton ami de te le renvoyer.',
    sinPermiso: 'Tu dois autoriser la caméra et le micro. Vérifie les réglages du navigateur et réessaie.',
    sinCamara: 'Impossible d’ouvrir la caméra. Ferme-la dans les autres applis et réessaie.',
    cortado: 'La connexion a été coupée. Reconnexion…',
    sacado: 'On t’a retiré du groupe',
    cerrado: 'Le groupe est terminé',
    desconectado: 'Ton ami s’est déconnecté. On attend son retour…',
    reintentando: 'Connexion impossible. Nouvel essai…',
    sigueConTurn: 'On n’arrive pas à joindre ton ami. On continue d’essayer…',
    sigueSinTurn: 'Ton réseau ne permet pas de joindre ton ami. En données mobiles, essaie le Wi-Fi. On continue d’essayer…',
    noAbierto: 'Ton ami n’a pas encore ouvert le groupe. On attend…',
    lleno: 'Le groupe est complet', llenoTexto: 'Il n’y a plus de place. Si quelqu’un part, reviens.',
    agotado: 'Le temps gratuit de ton ami est écoulé',
    pausa: 'Le temps gratuit de ton ami est écoulé. Reste ici : s’il gagne 30 minutes ou passe à Pro, tu reviens dans le groupe automatiquement.', pausaPro: 'Le temps gratuit de ton ami est écoulé pour aujourd’hui. Reste ici : s’il passe à Pro, tu reviens dans le groupe automatiquement.', pausaLarga: 'S’il obtient plus de temps, ce même lien remarchera. Tu peux aussi créer le groupe toi-même.',
    ultimoMinuto: 'Il reste 1 minute gratuite à ton ami aujourd’hui.',
    sinImagen: 'Caméra coupée, tu n’es plus dans l’image. On t’entend toujours.',
    clip: 'Enregistrer un clip de 30 s', clipParar: 'Arrêter le clip', clipGraba: (n) => (n ? `${n} enregistre un clip` : 'Enregistrement d’un clip'),
    clipGuardado: 'Clip enregistré', clipMal: 'Le clip n’a pas pu être enregistré.', clipsHoy: 'Vos clips du jour', clipNum: (n) => `Clip ${n}`, clipVer: 'Voir le clip', clipGuardar: 'Enregistrer', clipBorrar: 'Supprimer le clip',
    clipNota: 'Enregistre-les avant de fermer cette page. Si tu les publies, demande d’abord à l’inconnu et à tes amis.', clipNoLlego: 'La vidéo n’est pas arrivée.',
    clipLuego: 'La vidéo t’arrive à la fin de l’appel, pour qu’il reste fluide.',
    clipSales: 'Si tu ouvres TikTok maintenant, ta caméra s’arrête. Le clip t’attendra ici à la fin.', clipArrastra: 'Vidéo téléchargée. Fais-la glisser sur la page TikTok qui vient de s’ouvrir.',
    chat: 'Chat du groupe', escribir: 'Écris au groupe…', enviar: 'Envoyer', cerrar: 'Fermer', tu: 'Toi', votar: 'Demander le suivant',
    sinGiro: 'Impossible de changer de caméra.',
    fuera: 'Tu as quitté le groupe', finVuelve: 'Tu reviens ?', finVuelveTexto: 'Le lien marche tant que ton ami garde le groupe ouvert.',
    finCreas: 'Tu crées le groupe', finAmigo: 'Ami', finTu: 'Toi',
    finCrea: (n) => (n ? `${n}, crée ton groupe` : 'Crée ton groupe'), finCreaTexto: 'Il te manque 3 amis. Invite-les avec un lien : 45 minutes gratuites par jour.',
    finSigue: 'On continue ? Crée ton groupe', finSigueTexto: 'Toi aussi, tu as 45 minutes gratuites par jour. Envoie ton lien et continuez.',
    finBoton: 'Créer mon groupe', finNota: 'Gratuit, avec l’extension du Chrome Web Store.',
    finPC: 'M’envoyer le lien sur l’ordinateur', finPCNota: 'L’extension s’installe sur ordinateur. Ouvre le lien là-bas et crée ton groupe.', finPCMensaje: 'Pour créer mon groupe Ome.tv avec SquadMeet, depuis l’ordinateur :', finMovil: 'L’utiliser sur ce téléphone', esperaCrea: 'Crée ton propre groupe',
    finPedir: 'Demander un nouveau lien à mon ami', finPedirMensaje: 'Tu ouvres un autre groupe sur SquadMeet ? Envoie-moi le lien.',
  },
  pt: {
    titulo: 'Convidaram-te para um grupo',
    entradilla: 'Vais entrar no Ome.tv com o teu amigo. A tua câmara aparece ao lado da dele e veem os dois a outra pessoa.',
    tuNombre: 'O teu nome', opcional: '(opcional)', comoTeVera: 'Como o teu amigo te vai ver',
    unirme: 'Entrar', abriendo: 'A abrir a câmara…',
    notaInicio: 'Usa auscultadores para não haver eco. Não é preciso instalar nada.',
    conectandoAmigo: 'A ligar ao teu amigo…', conectando: 'A ligar…',
    activarSonido: 'Toca para ativar o som',
    controles: 'Controlos', microfono: 'Microfone', camara: 'Câmara', girar: 'Mudar de câmara', salir: 'Sair', invertir: 'Inverter a imagem',
    silenciarMic: 'Desligar o microfone', activarMic: 'Ligar o microfone',
    apagarCam: 'Desligar a câmara', encenderCam: 'Ligar a câmara', salirGrupo: 'Sair do grupo',
    volver: 'Voltar a entrar',
    enlaceMal: 'Este link não funciona', enlaceMalTexto: 'Pede ao teu amigo que to envie outra vez.',
    sinPermiso: 'Tens de permitir a câmara e o microfone. Vê as definições do navegador e tenta de novo.',
    sinCamara: 'Não foi possível abrir a câmara. Fecha-a nas outras apps e tenta de novo.',
    cortado: 'A ligação caiu. A ligar de novo…',
    sacado: 'Retiraram-te do grupo',
    cerrado: 'O grupo terminou',
    desconectado: 'O teu amigo desligou-se. À espera que volte…',
    reintentando: 'Não foi possível ligar. A tentar de novo…',
    sigueConTurn: 'Não conseguimos ligar ao teu amigo. Continuamos a tentar…',
    sigueSinTurn: 'A tua rede não deixa ligar ao teu amigo. Se estás com dados móveis, tenta com Wi-Fi. Continuamos a tentar…',
    noAbierto: 'O teu amigo ainda não abriu o grupo. À espera…',
    lleno: 'O grupo está cheio', llenoTexto: 'Já não cabe mais ninguém no grupo. Se alguém sair, volta a entrar.',
    agotado: 'O tempo grátis do teu amigo acabou',
    pausa: 'O tempo grátis do teu amigo acabou. Espera aqui: se ele ganhar mais 30 minutos ou aderir ao Pro, voltas ao grupo automaticamente.', pausaPro: 'O tempo grátis do teu amigo acabou por hoje. Espera aqui: se ele aderir ao Pro, voltas ao grupo automaticamente.', pausaLarga: 'Se ele conseguir mais tempo, este mesmo link volta a funcionar. Também podes criar tu o grupo.',
    ultimoMinuto: 'O teu amigo tem 1 minuto grátis hoje.',
    sinImagen: 'Com a câmara desligada não apareces na imagem. Continuam a ouvir-te.',
    clip: 'Gravar um clip de 30 s', clipParar: 'Parar o clip', clipGraba: (n) => (n ? `${n} está a gravar um clip` : 'A gravar um clip'),
    clipGuardado: 'Clip guardado', clipMal: 'Não foi possível gravar o clip.', clipsHoy: 'Os vossos clips de hoje', clipNum: (n) => `Clip ${n}`, clipVer: 'Ver o clip', clipGuardar: 'Guardar', clipBorrar: 'Apagar o clip',
    clipNota: 'Guarda-os antes de fechares esta página. Se os publicares, pede autorização ao desconhecido e aos teus amigos.', clipNoLlego: 'O vídeo não chegou.',
    clipLuego: 'O vídeo chega no fim da chamada, para ela não ficar aos soluços.',
    clipSales: 'Se abrires o TikTok agora, a tua câmara para. O clip espera por ti aqui no fim.', clipArrastra: 'Vídeo transferido. Arrasta-o para a página do TikTok que se abriu.',
    chat: 'Chat do grupo', escribir: 'Escreve ao grupo…', enviar: 'Enviar', cerrar: 'Fechar', tu: 'Tu', votar: 'Pedir o seguinte',
    sinGiro: 'Não foi possível mudar de câmara.',
    fuera: 'Saíste do grupo', finVuelve: 'Voltas a entrar?', finVuelveTexto: 'O link funciona enquanto o teu amigo tiver o grupo aberto.',
    finCreas: 'Tu crias o grupo', finAmigo: 'Amigo', finTu: 'Tu',
    finCrea: (n) => (n ? `${n}, cria o teu grupo` : 'Cria o teu grupo'), finCreaTexto: 'Faltam-te 3 amigos. Convida-os com um link: 45 minutos grátis por dia.',
    finSigue: 'Continuam? Cria o teu grupo', finSigueTexto: 'Tu também tens 45 minutos grátis por dia. Envia o teu link e continuem.',
    finBoton: 'Criar o meu grupo', finNota: 'Grátis, com a extensão da Chrome Web Store.',
    finPC: 'Enviar-me o link para o computador', finPCNota: 'A extensão instala-se no computador. Abre lá o link e cria o teu grupo.', finPCMensaje: 'Para criar o meu grupo no Ome.tv com o SquadMeet, no computador:', finMovil: 'Usar neste telemóvel', esperaCrea: 'Cria o teu próprio grupo',
    finPedir: 'Pedir outro link ao meu amigo', finPedirMensaje: 'Abres outro grupo no SquadMeet? Manda-me o link.',
  },
  ro: {
    titulo: 'Ai fost invitat într-un grup',
    entradilla: 'Intri pe Ome.tv cu prietenul tău. Camera ta apare lângă a lui și vedeți împreună cealaltă persoană.',
    tuNombre: 'Numele tău', opcional: '(opțional)', comoTeVera: 'Așa te va vedea prietenul tău',
    unirme: 'Intră', abriendo: 'Se deschide camera…',
    notaInicio: 'Folosește căști ca să nu se audă ecou. Nu trebuie să instalezi nimic.',
    conectandoAmigo: 'Ne conectăm la prietenul tău…', conectando: 'Se conectează…',
    activarSonido: 'Atinge ca să pornești sunetul',
    controles: 'Comenzi', microfono: 'Microfon', camara: 'Cameră', girar: 'Schimbă camera', salir: 'Ieși', invertir: 'Inversează imaginea',
    silenciarMic: 'Oprește microfonul', activarMic: 'Pornește microfonul',
    apagarCam: 'Oprește camera', encenderCam: 'Pornește camera', salirGrupo: 'Ieși din grup',
    volver: 'Intră din nou',
    enlaceMal: 'Linkul nu funcționează', enlaceMalTexto: 'Cere-i prietenului tău să ți-l trimită din nou.',
    sinPermiso: 'Trebuie să permiți accesul la cameră și la microfon. Verifică setările browserului și încearcă din nou.',
    sinCamara: 'Camera nu a putut fi deschisă. Închide-o în celelalte aplicații și încearcă din nou.',
    cortado: 'Conexiunea s-a întrerupt. Se reconectează…',
    sacado: 'Ai fost scos din grup',
    cerrado: 'Grupul s-a închis',
    desconectado: 'Prietenul tău s-a deconectat. Așteptăm să revină…',
    reintentando: 'Conectarea nu a reușit. Încercăm din nou…',
    sigueConTurn: 'Nu reușim să ne conectăm la prietenul tău. Încercăm în continuare…',
    sigueSinTurn: 'Rețeaua ta nu permite conectarea la prietenul tău. Dacă ești pe date mobile, încearcă pe Wi-Fi. Încercăm în continuare…',
    noAbierto: 'Prietenul tău nu a deschis încă grupul. Așteptăm…',
    lleno: 'Grupul este plin', llenoTexto: 'Nu mai este loc în grup. Dacă iese cineva, intră din nou.',
    agotado: 'Timpul gratuit al prietenului tău s-a terminat',
    pausa: 'Timpul gratuit al prietenului tău s-a terminat. Așteaptă aici: dacă primește încă 30 de minute sau trece la Pro, revii automat în grup.', pausaPro: 'Timpul gratuit de azi al prietenului tău s-a terminat. Așteaptă aici: dacă trece la Pro, revii automat în grup.', pausaLarga: 'Dacă primește mai mult timp, același link funcționează din nou. Poți crea și tu grupul.',
    ultimoMinuto: 'Prietenul tău mai are 1 minut gratuit azi.',
    sinImagen: 'Cu camera oprită nu apari în imagine. Ceilalți te aud în continuare.',
    clip: 'Înregistrează un clip de 30 s', clipParar: 'Oprește clipul', clipGraba: (n) => (n ? `${n} înregistrează un clip` : 'Se înregistrează un clip'),
    clipGuardado: 'Clip salvat', clipMal: 'Clipul nu a putut fi înregistrat.', clipsHoy: 'Clipurile voastre de azi', clipNum: (n) => `Clip ${n}`, clipVer: 'Vezi clipul', clipGuardar: 'Salvează', clipBorrar: 'Șterge clipul',
    clipNota: 'Salvează-le înainte să închizi pagina. Dacă le publici, cere acordul necunoscutului și al prietenilor tăi.', clipNoLlego: 'Videoclipul nu a ajuns.',
    clipLuego: 'Primești videoclipul la finalul apelului, ca apelul să rămână fluid.',
    clipSales: 'Dacă deschizi TikTok acum, camera ta se oprește. Clipul te așteaptă aici la final.', clipArrastra: 'Video descărcat. Trage-l pe pagina TikTok care s-a deschis.',
    chat: 'Chatul grupului', escribir: 'Scrie grupului…', enviar: 'Trimite', cerrar: 'Închide', tu: 'Tu', votar: 'Cere următorul',
    sinGiro: 'Camera nu a putut fi schimbată.',
    fuera: 'Ai ieșit din grup', finVuelve: 'Intri din nou?', finVuelveTexto: 'Linkul funcționează cât timp prietenul tău ține grupul deschis.',
    finCreas: 'Tu creezi grupul', finAmigo: 'Prieten', finTu: 'Tu',
    finCrea: (n) => (n ? `${n}, creează grupul tău` : 'Creează grupul tău'), finCreaTexto: 'Mai ai 3 locuri libere. Invită prieteni cu un link: 45 de minute gratuite pe zi.',
    finSigue: 'Continuați? Creează grupul tău', finSigueTexto: 'Și tu ai 45 de minute gratuite pe zi. Trimite linkul tău și continuați.',
    finBoton: 'Creează grupul meu', finNota: 'Gratuit, cu extensia din Chrome Web Store.',
    finPC: 'Trimite-mi linkul pe computer', finPCNota: 'Extensia se instalează pe computer. Deschide linkul acolo și creează grupul tău.', finPCMensaje: 'Ca să creez grupul meu pe Ome.tv cu SquadMeet, de pe computer:', finMovil: 'Folosește pe acest telefon', esperaCrea: 'Creează propriul tău grup',
    finPedir: 'Cere-i prietenului un link nou', finPedirMensaje: 'Deschizi alt grup pe SquadMeet? Trimite-mi linkul.',
  },
}[IDIOMA];
document.documentElement.lang = IDIOMA;
for (const el of document.querySelectorAll('[data-t]')) el.textContent = T[el.dataset.t];
for (const el of document.querySelectorAll('[data-t-placeholder]')) el.placeholder = T[el.dataset.tPlaceholder];
for (const el of document.querySelectorAll('[data-t-aria]')) el.setAttribute('aria-label', T[el.dataset.tAria]);
for (const el of document.querySelectorAll('[data-t-title]')) el.title = T[el.dataset.tTitle];
const { Cartero, Enlace, paquete, aleatorio, limitarVideo, servidoresIce, hayTurn } = SquadSenal;
const SITIO = new URL('../', location.href);
const anfitrion = decodeURIComponent(location.hash.slice(1)).trim();
const AUDIO = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
// La calidad de tu cámara la decide el anfitrión. «alta»: sois dos y tu celda es la mitad de la imagen;
// a 640×480 se vería borrosa. «media»: sois tres o cuatro y tu celda es un cuarto. «ligera»: el
// anfitrión está en el móvil y tiene que descodificar a todos.
const CALIDADES = {
  alta: { ancho: 1280, alto: 720, fps: 24, kbps: 1200 },
  media: { ancho: 960, alto: 540, fps: 24, kbps: 900 },
  ligera: { ancho: 640, alto: 480, fps: 20, kbps: 500 },
};
let calidad = 'alta';
const video = (cara) => {
  const c = CALIDADES[calidad];
  return { facingMode: cara, width: { ideal: c.ancho }, height: { ideal: c.alto }, frameRate: { ideal: c.fps, max: 30 } };
};
// Aquí no se fuerzan los fps: el anfitrión dibuja a todos en el grupo y, si cada cámara mantiene
// sus fps a toda costa, le llegan más fotogramas de los que puede pintar y se le traba la página.
function limitarCamara(pc) {
  const sender = pc && pc.getSenders().find((s) => s.track && s.track.kind === 'video');
  const c = CALIDADES[calidad];
  if (sender) limitarVideo(sender, c.kbps, c.fps, 'balanced');
}
function cambiarCalidad(nivel) {
  if (!CALIDADES[nivel] || nivel === calidad) return;
  calidad = nivel;
  const pista = local && local.getVideoTracks()[0];
  if (pista) pista.applyConstraints(video(cara)).catch(() => {});
  if (intento && intento.conectado) limitarCamara(intento.pc);
}

let local = null, cartero = null, intento = null, reintento = null, terminado = false, fallos = 0;
const sinAnfitrion = new Set();   // servidores en los que el anfitrión no está (contestaron EXPIRE)
let cara = 'user', micActivo = true, camActiva = true, bloqueoPantalla = null, espejo = false;
try { espejo = localStorage.getItem('squadmeet:espejo') === '1'; } catch {}
const calma = matchMedia('(prefers-reduced-motion: reduce)').matches;

// Invertir la imagen (izquierda ↔ derecha) cambia cómo te ven todos, y la miniatura lo enseña igual.
function pintarEspejo() {
  $('yo').classList.toggle('espejo', espejo);
  $('b-espejo').classList.toggle('activo', espejo);
  $('b-espejo').setAttribute('aria-pressed', String(espejo));
}
pintarEspejo();

function mostrar(id) {
  for (const s of document.querySelectorAll('.pantalla')) s.hidden = s.id !== id;
}
// Con el grupo en pausa (a tu amigo se le acabó el tiempo y puede ganar 30 minutos) se le sigue llamando hasta
// esta hora, y mientras solo se dice eso.
let pausaHasta = 0, textoPausa = '';
function estado(texto) {
  if (texto && pausaHasta) texto = textoPausa;
  $('estado').hidden = !texto;
  if (texto) $('estado-texto').textContent = texto;
  // Mientras se espera a que el anfitrión abra o vuelva, una línea para crear el propio. Durante la conversación, nada.
  if ($('espera')) $('espera').hidden = !texto || ![T.noAbierto, T.desconectado, T.pausa, T.pausaPro].includes(texto);
}
// Qué se ofrece según cómo acaba. Si el grupo sigue abierto, volver a entrar es lo primero; si ya no existe, su
// enlace no vale: que cree el suyo o pida otro. «abajo» es el enlace pequeño del final.
function fin(caso) {
  terminado = true;
  clearTimeout(reintento);
  cerrarIntento();
  if (cartero) cartero.cerrar();
  if (local) local.getTracks().forEach((t) => t.stop());
  const nombre = $('nombre').value.replace(/\s+/g, ' ').trim().slice(0, 20), corto = nombre.length <= 12 ? nombre : '';
  const [estado, titulo, texto, abajo] = {
    enlaceMal: ['', T.enlaceMal, T.enlaceMalTexto, ''],
    fuera: [T.fuera, T.finVuelve, T.finVuelveTexto, 'volver'],
    lleno: ['', T.lleno, T.llenoTexto, 'volver'],
    sacado: [T.sacado, T.finCrea(corto), T.finCreaTexto, 'volver'],
    cerrado: [T.cerrado, T.finCrea(corto), T.finCreaTexto, 'pedir'],
    agotado: [T.agotado, T.finSigue, T.finSigueTexto, 'pedir'],
    pausa: [T.agotado, T.finSigue, T.pausaLarga, 'volver'],
  }[caso];
  const vuelve = caso === 'fuera' || caso === 'lleno', crea = !vuelve && caso !== 'enlaceMal';
  $('fin').classList.toggle('vuelve', vuelve);
  $('fin-estado').textContent = estado;
  $('fin-estado').hidden = !estado;
  $('fin-titulo').textContent = titulo;
  $('fin-texto').textContent = texto;
  $('fin-nombre').textContent = nombre || T.finTu;
  // Con clips, el dibujo sobra: empujaba el botón fuera de la pantalla del móvil.
  $('fin-grupo').hidden = !crea || clips.length > 0;
  $('fin-enlace').hidden = !crea && !vuelve;
  $('fin-enlace').className = crea ? 'boton primario' : 'boton';
  if ($('fin-nota')) $('fin-nota').hidden = $('fin-enlace').hidden || !(enMovil || conTienda);
  if ($('fin-movil')) $('fin-movil').hidden = $('fin-enlace').hidden || !enMovil;
  $('reintentar').hidden = abajo !== 'volver';
  $('reintentar').className = vuelve ? 'boton primario' : 'fin-volver';
  $('fin-pedir').hidden = abajo !== 'pedir';
  mostrar('fin');
}
const orientacion = () => (innerWidth > innerHeight ? 'h' : 'v');
const enviar = (msg) => { try { if (intento && intento.control.readyState === 'open') intento.control.send(JSON.stringify(msg)); } catch {} };

if (!/^sqm[a-z0-9]{6,}$/.test(anfitrion)) {
  fin('enlaceMal');
}
try { $('nombre').value = localStorage.getItem('squadmeet:nombre') || ''; } catch {}
$('nombre').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !$('unirme').disabled) $('unirme').click(); });

$('unirme').onclick = async () => {
  $('unirme').disabled = true;
  $('unirme').textContent = T.abriendo;
  $('error-inicio').hidden = true;
  try {
    local = await navigator.mediaDevices.getUserMedia({ video: video(cara), audio: AUDIO });
  } catch (e) {
    $('error-inicio').textContent = e && e.name === 'NotAllowedError' ? T.sinPermiso : T.sinCamara;
    $('error-inicio').hidden = false;
    $('unirme').disabled = false;
    $('unirme').textContent = T.unirme;
    return;
  }
  try { localStorage.setItem('squadmeet:nombre', $('nombre').value.trim()); } catch {}
  for (const t of local.getTracks()) t.addEventListener('ended', recuperar);
  $('yo').srcObject = local;
  mostrar('llamada');
  mantenerPantalla();
  navigator.mediaDevices.enumerateDevices().then((d) => {
    $('b-girar').hidden = d.filter((x) => x.kind === 'videoinput').length < 2;
  }).catch(() => {});
  cartero = new Cartero({
    sala: anfitrion,
    id: 'sqg' + aleatorio(12),
    token: aleatorio(16),
    alMensaje: mensajeServidor,
    alEstado: (e) => { if (e === 'conectando' && !(intento && intento.conectado)) estado(T.conectando); },
  });
  conectar();
};

// Gastados también los 30 minutos (pausa: false) solo puede seguir con Pro: se espera menos, pero se espera, para que
// quien paga justo entonces siga con su grupo. Los paneles antiguos no mandan «pausa»: allí el enlace deja de valer.
function esperarPausa(pausa) {
  if (pausa === undefined) return fin('agotado');
  if (!pausaHasta) pausaHasta = Date.now() + (pausa ? 10 : 5) * 60000;
  textoPausa = pausa ? T.pausa : T.pausaPro;
  $('remoto').srcObject = null;
  $('yo').hidden = false;
  volverAProbar(4000, textoPausa);
}

async function conectar() {
  if (terminado) return;
  if (pausaHasta && Date.now() > pausaHasta) return fin('pausa');
  cerrarIntento();
  const ice = await servidoresIce();
  // Se empieza por un servidor ya abierto: si el nuestro está bloqueado, el de reserva.
  await cartero.listo(8000);
  if (terminado) return;
  const via = cartero.preferido(sinAnfitrion);
  const cid = 'mc_' + aleatorio(10);
  const enlace = new Enlace(RTCPeerConnection, (c) => cartero.enviar('CANDIDATE', anfitrion, paquete.candidato(c, cid), via), ice);
  const pc = enlace.pc;
  const control = pc.createDataChannel('control', { negotiated: true, id: 0 });
  // Los clips van por su propio canal: así un vídeo de varios MB no retrasa el chat ni los avisos.
  const canalClip = pc.createDataChannel('clip', { negotiated: true, id: 1 });
  canalClip.binaryType = 'arraybuffer';
  canalClip.onmessage = (e) => recibirTrozo(yo, e.data);
  const yo = { cid, via, enlace, pc, control, conectado: false, remoto: new MediaStream(), turn: hayTurn(ice) };
  intento = yo;
  for (const t of local.getTracks()) pc.addTrack(t, local);
  pc.ontrack = (e) => {
    yo.remoto.addTrack(e.track);
    if ($('remoto').srcObject !== yo.remoto) $('remoto').srcObject = yo.remoto;
    $('remoto').play().then(() => { $('sonido').hidden = true; }).catch(() => { $('sonido').hidden = false; });
  };
  pc.onconnectionstatechange = () => {
    if (intento !== yo) return;
    const st = pc.connectionState;
    if (st === 'connected') {
      yo.conectado = true;
      medir('invitado', true);
      pausaHasta = 0;
      fallos = 0;
      sinAnfitrion.clear();
      clearTimeout(yo.plazo);
      clearTimeout(yo.corte);
      estado('');
      // Ya te ves en el grupo tal cual te ve el desconocido: la miniatura sobra.
      $('yo').hidden = true;
      limitarCamara(pc);
    } else if (st === 'disconnected') {
      estado(T.cortado);
      $('yo').hidden = false;
      yo.corte = setTimeout(() => { if (intento === yo) volverAProbar(0); }, 6000);
    } else if (st === 'failed') {
      volverAProbar(1500, sinConexion(yo));
    }
  };
  control.onopen = () => {
    enviar({ tipo: 'camara', activa: camActiva });
    enviar({ tipo: 'orientacion', valor: orientacion() });
    enviar({ tipo: 'espejo', activo: espejo });
    enviar({ tipo: 'clip', que: 'puedo', faltan: resto ? [] : clips.filter((c) => !c.archivo).map((c) => c.id) });
  };
  control.onmessage = (e) => {
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    if (m.tipo === 'clip') return mensajeClip(yo, m);
    if (intento !== yo) return;
    if (m.tipo === 'expulsado') fin('sacado');
    else if (m.tipo === 'cerrado') fin('cerrado');
    else if (m.tipo === 'calidad') cambiarCalidad(m.nivel);
    else if (m.tipo === 'plan') pintarPro(!!m.pro);
    else if (m.tipo === 'chat' && typeof m.texto === 'string') anadirMensaje(typeof m.de === 'string' ? m.de.slice(0, 40) : null, m.texto.slice(0, 200));
    else if (m.tipo === 'votos') pintarVotos(Number(m.n) || 0, Number(m.total) || 0, !!m.mio);
    else if (m.tipo === 'aviso' && m.que === 'minuto') avisar(T.ultimoMinuto);
    else if (m.tipo === 'agotado') esperarPausa(m.pausa);
  };
  control.onclose = () => { if (intento === yo && !terminado) volverAProbar(1500, T.desconectado); };
  estado(T.conectandoAmigo);
  $('yo').hidden = false;
  try {
    await pc.setLocalDescription(await pc.createOffer());
  } catch {
    return volverAProbar(3000);
  }
  const nombre = $('nombre').value.replace(/\s+/g, ' ').trim().slice(0, 20);
  cartero.enviar('OFFER', anfitrion, paquete.sdp(pc.localDescription, cid, { app: 'squadmeet', v: 1, nombre, orientacion: orientacion(), idioma: IDIOMA, espejo, calma }), via);
  // Por la reserva teniendo abierto el nuestro (allí no estaba el anfitrión): si no contesta pronto se vuelve al nuestro, que
  // puede haber abierto entretanto. Antes se quedaba en la reserva y, tras la pausa por tiempo, el amigo no volvía.
  const tanteo = via > 0 && cartero.estados[0] === 'abierto';
  yo.plazo = setTimeout(() => {
    if (intento !== yo || yo.conectado) return;
    sinAnfitrion.clear();
    volverAProbar(0, tanteo ? T.noAbierto : sinConexion(yo));
  }, tanteo ? 6000 : 30000);
}

// Tras dos intentos fallidos, lo más probable es la red (datos móviles sin servidor TURN).
function sinConexion(yo) {
  fallos++;
  if (fallos < 2) return T.reintentando;
  return yo.turn ? T.sigueConTurn : T.sigueSinTurn;
}

function mensajeServidor(m) {
  const p = m.payload || {};
  if (m.type === 'EXPIRE') {
    if (intento && intento.conectado) return;
    // En ese servidor no está el anfitrión: se prueba enseguida en el otro. Si no está en ninguno,
    // aún no ha abierto el grupo (o lo ha cerrado) y se espera un poco.
    sinAnfitrion.add(m.via);
    // Solo se cuenta con el otro si está abierto: con el nuestro bloqueado se quedaba esperándolo sin volver a llamar.
    if (cartero.estados.some((e, i) => e === 'abierto' && !sinAnfitrion.has(i))) return volverAProbar(300);
    sinAnfitrion.clear();
    volverAProbar(4000, T.noAbierto);
    return;
  }
  if (m.src !== anfitrion || !intento || p.connectionId !== intento.cid) return;
  if (m.type === 'ANSWER') {
    if (p.metadata && p.metadata.rechazo === 'lleno') return fin('lleno');
    if (p.metadata && p.metadata.rechazo === 'agotado') return esperarPausa(p.metadata.pausa);
    // Con el anfitrión en el móvil, ligera desde el principio (sin esperar a su aviso).
    if (p.metadata && p.metadata.ligero) cambiarCalidad('ligera');
    intento.enlace.ponerRemota(p.sdp).catch(() => volverAProbar(3000));
  } else if (m.type === 'CANDIDATE' && p.candidate) {
    intento.enlace.candidato(p.candidate);
  }
}

function volverAProbar(ms, texto) {
  if (terminado || reintento) return;
  if (texto) estado(texto);
  cerrarIntento();
  reintento = setTimeout(() => { reintento = null; conectar(); }, ms);
}

function cerrarIntento() {
  if (!intento) return;
  const yo = intento;
  sinClips();
  clearTimeout(intento.plazo);
  clearTimeout(intento.corte);
  intento.control.onclose = null;
  intento = null;
  // Si al terminar queda algún clip por llegar, la conexión aguanta (ya sin cámara ni voz) hasta que llegue.
  if ((terminado || pausaHasta) && !resto && faltanClips() && yo.control.readyState === 'open') {
    resto = yo;
    yo.control.onclose = () => { if (resto === yo) soltarResto(); };
    yo.tope = setTimeout(soltarResto, 180000);
  } else yo.enlace.cerrar();
}

async function mantenerPantalla() {
  try { bloqueoPantalla = await navigator.wakeLock.request('screen'); } catch {}
}

// Cambia una pista de `local` por otra, también en la conexión con el anfitrión si la hay.
async function sustituir(vieja, nueva) {
  nueva.enabled = nueva.kind === 'video' ? camActiva : micActivo;
  nueva.addEventListener('ended', recuperar);
  if (vieja) local.removeTrack(vieja);
  local.addTrack(nueva);
  $('yo').srcObject = null;
  $('yo').srcObject = local;
  const sender = intento && intento.pc.getSenders().find((x) => x.track === vieja || (x.track && x.track.kind === nueva.kind));
  if (sender) await sender.replaceTrack(nueva).catch(() => {});
}

// En el iPhone, ir a otra app puede apagar la cámara o el micro, y en cualquier móvil otra app puede
// quitarte la cámara. Al volver, se piden otra vez; si no, seguirías en el grupo sin imagen o sin voz.
let recuperando = false;
async function recuperar() {
  if (!local || terminado || recuperando || document.visibilityState !== 'visible') return;
  const muertas = local.getTracks().filter((t) => t.readyState === 'ended');
  if (!muertas.length) return;
  recuperando = true;
  try {
    const quiere = (k) => muertas.some((t) => t.kind === k);
    const s = await navigator.mediaDevices.getUserMedia({ video: quiere('video') ? video(cara) : false, audio: quiere('audio') ? AUDIO : false });
    for (const nueva of s.getTracks()) await sustituir(muertas.find((t) => t.kind === nueva.kind), nueva);
  } catch {} finally {
    recuperando = false;
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !local || terminado) return;
  mantenerPantalla();
  recuperar();
});

$('sonido').onclick = () => $('remoto').play().then(() => { $('sonido').hidden = true; }).catch(() => {});

$('b-mic').onclick = () => {
  micActivo = !micActivo;
  local.getAudioTracks().forEach((t) => { t.enabled = micActivo; });
  $('b-mic').classList.toggle('apagado', !micActivo);
  $('b-mic').setAttribute('aria-pressed', String(!micActivo));
  $('b-mic').setAttribute('aria-label', micActivo ? T.silenciarMic : T.activarMic);
};

$('b-cam').onclick = () => {
  camActiva = !camActiva;
  local.getVideoTracks().forEach((t) => { t.enabled = camActiva; });
  $('b-cam').classList.toggle('apagado', !camActiva);
  $('b-cam').setAttribute('aria-pressed', String(!camActiva));
  $('b-cam').setAttribute('aria-label', camActiva ? T.apagarCam : T.encenderCam);
  enviar({ tipo: 'camara', activa: camActiva });
  if (!camActiva) avisar(T.sinImagen);
};

$('b-girar').onclick = async () => {
  const nueva = cara === 'user' ? 'environment' : 'user';
  const vieja = local.getVideoTracks()[0];
  $('b-girar').disabled = true;
  // En iPhone hay que soltar la cámara antes de abrir la otra.
  if (vieja) { vieja.removeEventListener('ended', recuperar); vieja.stop(); }
  try {
    const s = await navigator.mediaDevices.getUserMedia({ video: video(nueva) });
    cara = nueva;
    await sustituir(vieja, s.getVideoTracks()[0]);
  } catch {
    // Sin la otra cámara, vuelve a la de antes: mejor eso que quedarse sin imagen.
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: video(cara) });
      await sustituir(vieja, s.getVideoTracks()[0]);
    } catch {}
    estado(T.sinGiro);
    setTimeout(() => estado(intento && intento.conectado ? '' : T.conectandoAmigo), 2500);
  } finally {
    $('b-girar').disabled = false;
  }
};

$('b-espejo').onclick = () => {
  espejo = !espejo;
  try { localStorage.setItem('squadmeet:espejo', espejo ? '1' : '0'); } catch {}
  pintarEspejo();
  enviar({ tipo: 'espejo', activo: espejo });
};

$('b-salir').onclick = () => {
  enviar({ tipo: 'adios' });
  setTimeout(() => fin('fuera'), 150);
};

$('reintentar').onclick = () => location.reload();
const enMovil = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const conTienda = !enMovil && /Chrome\//.test(navigator.userAgent);
// En el ordenador, a la tienda (o a cómo instalarla, sin Chrome). En el móvil no se puede instalar: primero, mandarse el
// enlace al ordenador; debajo, la guía del móvil.
const PORTADA = IDIOMA === 'es' ? '/' : `/${IDIOMA}/`, GUIA = { es: '/favorito/', en: '/en/bookmark/', fr: '/fr/favori/', pt: '/pt/favorito/', ro: '/ro/marcaj/' }[IDIOMA];
const TIENDA = 'https://chromewebstore.google.com/detail/squadmeet-ometv-with-frie/hnmjiheaaadglbiocheafgeiecooibji';
$('fin-enlace').textContent = enMovil ? T.finPC : T.finBoton;
if ($('fin-nota')) $('fin-nota').textContent = enMovil ? T.finPCNota : T.finNota; // en la página vieja (caché de 10 min) no están
$('fin-enlace').href = conTienda ? TIENDA : PORTADA + (IDIOMA === 'es' ? '#instalar' : '#install');
if ($('fin-movil')) $('fin-movil').href = GUIA;
if ($('espera')) $('espera').href = conTienda ? TIENDA : enMovil ? GUIA : $('fin-enlace').href;
for (const id of enMovil ? ['fin-movil', 'espera'] : ['fin-enlace', 'espera']) if ($(id)) $(id).addEventListener('click', () => medir('invitado-instala', true));
if (enMovil) $('fin-enlace').onclick = async (e) => {
  e.preventDefault();
  medir('invitado-envia');
  const url = 'https://squadmeet.app' + PORTADA;
  if (navigator.share) { try { await navigator.share({ text: T.finPCMensaje, url }); return; } catch (x) { if (x && x.name === 'AbortError') return; } }
  window.open(`https://wa.me/?text=${encodeURIComponent(`${T.finPCMensaje} ${url}`)}`, '_blank', 'noopener');
};
$('fin-pedir').onclick = async () => {
  if (enMovil && navigator.share) { try { await navigator.share({ text: T.finPedirMensaje }); } catch {} return; }
  window.open(`https://wa.me/?text=${encodeURIComponent(T.finPedirMensaje)}`, '_blank', 'noopener');
};

// Con el anfitrión en Pro: chat del grupo y votar «Siguiente». Todo pasa por el anfitrión, que lo
// reparte; aquí solo se enseña (siempre como texto, nunca como HTML).
let noLeidos = 0, miVoto = false;
function pintarPro(pro) {
  $('b-chat').hidden = $('b-votar').hidden = !pro;
  if (!pro) $('chat').hidden = true;
}
function anadirMensaje(de, texto) {
  const li = document.createElement('li');
  const b = document.createElement('b');
  b.textContent = `${de || T.tu}: `;
  li.append(b, document.createTextNode(texto));
  const lista = $('mensajes');
  lista.appendChild(li);
  while (lista.children.length > 50) lista.firstChild.remove();
  lista.scrollTop = lista.scrollHeight;
  if ($('chat').hidden && de) {
    noLeidos++;
    const g = $('b-chat').querySelector('.globo');
    g.hidden = false;
    g.textContent = noLeidos > 9 ? '9+' : String(noLeidos);
  }
}
function pintarVotos(n, total, mio) {
  miVoto = mio;
  $('b-votar').classList.toggle('activo', mio);
  $('b-votar').setAttribute('aria-pressed', String(mio));
  const g = $('b-votar').querySelector('.globo');
  g.hidden = !n;
  g.textContent = `${n}/${total}`;
}
function avisar(texto, ms = 6000) {
  $('aviso').textContent = texto;
  $('aviso').hidden = false;
  clearTimeout(avisar.t);
  avisar.t = setTimeout(() => { $('aviso').hidden = true; }, ms);
}
$('b-chat').onclick = () => {
  $('chat').hidden = !$('chat').hidden;
  if ($('chat').hidden) return;
  noLeidos = 0;
  $('b-chat').querySelector('.globo').hidden = true;
  $('texto-chat').focus();
};
$('cerrar-chat').onclick = () => { $('chat').hidden = true; };
$('form-chat').onsubmit = (e) => {
  e.preventDefault();
  const texto = $('texto-chat').value.replace(/\s+/g, ' ').trim().slice(0, 200);
  $('texto-chat').value = '';
  if (texto) enviar({ tipo: 'chat', texto });
};
$('b-votar').onclick = () => enviar({ tipo: 'voto', si: !miVoto });

// Clips: los graba el navegador del anfitrión y llegan aquí solos, al terminar. Durante la llamada solo se ve una
// miniatura; al terminar el grupo salen todos, con «Guardar» y «TikTok».
let numClip = 0, grabandoClip = null, clipViene = 0, clipAbierto = null, resto = null;
const clips = [];
const faltanClips = () => Date.now() < clipViene || clips.some((c) => !c.archivo && !c.mal);
const tiempoClip = (s) => `0:${String(s).padStart(2, '0')}`;
function pintarGrabando() {
  $('b-clip').classList.toggle('grabando', !!grabandoClip);
  $('b-clip').setAttribute('aria-label', grabandoClip ? T.clipParar : T.clip);
  $('b-clip').title = grabandoClip ? T.clipParar : T.clip;
  $('grabando').hidden = !grabandoClip;
  $('llamada').classList.toggle('con-clip', !!grabandoClip);
  if (!grabandoClip) return;
  const queda = grabandoClip.hasta - Date.now();
  $('b-clip').querySelector('.lleno').style.strokeDashoffset = 163 * Math.min(1, Math.max(0, queda / 30000));
  $('grabando-texto').textContent = `${T.clipGraba(grabandoClip.de)} · ${Math.max(0, Math.ceil(queda / 1000))}`;
}
setInterval(() => { if (grabandoClip) { if (Date.now() > grabandoClip.hasta + 4000) grabandoClip = null; pintarGrabando(); } }, 500);
function sinClips() {
  if (grabandoClip) clipViene = Date.now() + 5000;
  grabandoClip = null;
  pintarGrabando();
  $('b-clip').hidden = true;
  verClip(null);
}
// Los dos botones de cada clip, en su fila del final y en la hoja de la llamada. Hasta que llega el vídeo, cuánto lleva.
function botonesClip(c) {
  const caja = document.createElement('div'), nota = document.createElement('p');
  caja.className = 'clip-botones';
  nota.className = 'clip-dice';
  const [guardar, tiktok] = [[T.clipGuardar, () => { medir('clip-guardar'); guardarClip(c); }], ['TikTok', () => { medir('clip-tiktok'); subirClip(c, nota); }]].map(([texto, alTocar]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = texto;
    b.onclick = alTocar;
    caja.append(b);
    return b;
  });
  tiktok.className = 'tiktok';
  c.alCambiar.push(() => {
    guardar.disabled = tiktok.disabled = !c.archivo;
    guardar.textContent = c.archivo || c.mal ? T.clipGuardar : `${c.lleva} %`;
    nota.textContent = c.mal ? T.clipNoLlego : '';
  });
  return [caja, nota];
}
const avisarCambio = (c) => { for (const f of c.alCambiar) f(); };
function nuevoClip(m) {
  if (typeof m.id !== 'string' || clips.some((c) => c.id === m.id) || !/^data:image\/jpeg;base64,[\w+/=]+$/.test(m.mini || '')) return;
  const c = { id: m.id, mini: m.mini, seg: Math.max(1, Math.min(60, Math.round(Number(m.seg)) || 30)), lleva: 0, archivo: null, alCambiar: [] };
  clips.push(c);
  c.nombre = `${T.clipNum(++numClip)} · ${tiempoClip(c.seg)}`;
  const fila = document.createElement('li'), foto = document.createElement('button'), datos = document.createElement('div'), nombre = document.createElement('span');
  foto.type = 'button';
  foto.className = 'foto-clip';
  foto.style.backgroundImage = `url(${c.mini})`;
  foto.setAttribute('aria-label', T.clipVer);
  foto.onclick = () => verEnFila(c, fila);
  nombre.textContent = c.nombre;
  datos.append(nombre, ...botonesClip(c));
  fila.append(foto, datos);
  c.fila = fila;
  $('fin-lista').prepend(fila);
  $('fin-grupo').hidden = true;
  pintarMini();
  avisarCambio(c);
  avisar(T.clipGuardado, 2500);
}
// La miniatura de la llamada, con el último clip y cuántos hay.
function pintarMini() {
  const ultimo = clips[clips.length - 1];
  $('fin-clips').hidden = $('b-mini').hidden = !ultimo;
  if (!ultimo) return;
  $('b-mini').style.backgroundImage = `url(${ultimo.mini})`;
  $('b-mini-n').textContent = clips.length;
}
// La X borra el clip, solo aquí: a los demás les llega igual.
function borrarClip(c) {
  if (!c) return;
  clips.splice(clips.indexOf(c), 1);
  c.fila.remove();
  if (c.url) URL.revokeObjectURL(c.url);
  verClip(null);
  pintarMini();
}
function videoDe(c) {
  const v = document.createElement('video');
  Object.assign(v, { poster: c.mini, controls: true, muted: true, loop: true, playsInline: true });
  const poner = () => { if (c.archivo && !v.src) { v.src = c.url = c.url || URL.createObjectURL(c.archivo); v.play().catch(() => {}); } };
  c.alCambiar.push(poner);
  poner();
  return v;
}
function verEnFila(c, fila) {
  const ya = fila.querySelector('video');
  if (ya) ya.remove(); else fila.append(videoDe(c));
}
// En la llamada, solo si se toca la miniatura.
function verClip(c) {
  clipAbierto = c;
  $('clip').hidden = !c;
  $('clip-dentro').textContent = '';
  if (!c) return;
  $('clip-nombre').textContent = c.nombre;
  // El vídeo no viaja durante la llamada (la frenaba): hasta el final, la foto.
  $('clip-nota').textContent = !c.archivo ? T.clipLuego : enMovil ? T.clipSales : T.clipNota;
  if (!c.archivo) { const foto = new Image(); foto.src = c.mini; foto.alt = ''; $('clip-dentro').append(foto); return; }
  $('clip-dentro').append(videoDe(c), ...botonesClip(c));
  avisarCambio(c);
}
$('b-clip').onclick = () => enviar({ tipo: 'clip', que: grabandoClip ? 'parar' : 'grabar' });
$('b-mini').onclick = () => verClip(clipAbierto ? null : clips[clips.length - 1]);
$('clip-cerrar').onclick = () => borrarClip(clipAbierto);
// Tocar fuera (o Escape) cierra sin borrar.
addEventListener('click', (e) => { if (clipAbierto && !e.target.closest('#clip, #b-mini')) verClip(null); });
addEventListener('keydown', (e) => { if (e.key === 'Escape' && clipAbierto) verClip(null); });
$('clip-cerrar').title = T.clipBorrar;
$('clip-cerrar').setAttribute('aria-label', T.clipBorrar);
function mensajeClip(yo, m) {
  if (m.que === 'listo') { clipViene = 0; nuevoClip(m); }
  else if (m.que === 'mal') { clipViene = 0; grabandoClip = null; pintarGrabando(); avisar(T.clipMal); revisarResto(); }
  else if (intento !== yo) return;
  else if (m.que === 'puedes') $('b-clip').hidden = false;
  else if (m.que === 'grabando') {
    grabandoClip = { de: typeof m.de === 'string' ? m.de.slice(0, 40) : '', hasta: Date.now() + Math.min(60, Number(m.seg) || 30) * 1000 };
    verClip(null);
    pintarGrabando();
  } else if (m.que === 'fin') { clipViene = Date.now() + 5000; grabandoClip = null; pintarGrabando(); }
}
// Delante de cada vídeo, un texto que dice cuál es y cuánto pesa.
function recibirTrozo(yo, d) {
  if (typeof d === 'string') {
    let m = {};
    try { m = JSON.parse(d) || {}; } catch {}
    const c = clips.find((x) => x.id === m.id), bytes = Number(m.bytes) || 0;
    yo.llega = c && !c.archivo && bytes > 0 && bytes < 60e6 ? { c, bytes, mime: m.mime === 'video/mp4' ? 'video/mp4' : 'video/webm', hay: 0, trozos: [] } : null;
    return;
  }
  const l = yo.llega;
  if (!l || !(d instanceof ArrayBuffer)) return;
  l.trozos.push(d);
  l.hay += d.byteLength;
  const lleva = Math.min(99, Math.floor((l.hay / l.bytes) * 100));
  if (l.hay >= l.bytes) {
    yo.llega = null;
    l.c.archivo = new File(l.trozos, `squadmeet-${l.c.id}.${l.mime === 'video/mp4' ? 'mp4' : 'webm'}`, { type: l.mime });
    medir('clip-amigo');
    l.c.mal = false;
  } else if (lleva === l.c.lleva) return;
  l.c.lleva = lleva;
  avisarCambio(l.c);
  revisarResto();
}
const revisarResto = () => { if (resto && !faltanClips()) soltarResto(); };
function soltarResto() {
  if (!resto) return;
  const yo = resto;
  resto = null;
  clearTimeout(yo.tope);
  yo.enlace.cerrar();
  if (terminado) for (const c of clips) if (!c.archivo) { c.mal = true; avisarCambio(c); }
}
const seComparte = (f) => { try { return enMovil && !!navigator.canShare && navigator.canShare({ files: [f] }); } catch { return false; } };
const compartirClip = (c) => navigator.share({ files: [c.archivo] }).catch(() => {});
function bajarClip(c) {
  const a = document.createElement('a');
  a.href = c.url = c.url || URL.createObjectURL(c.archivo);
  a.download = c.archivo.name;
  a.click();
}
// En iPhone, el vídeo solo llega a Fotos desde el menú de compartir («Guardar vídeo»).
function guardarClip(c) {
  if (seComparte(c.archivo) && /Apple/.test(navigator.vendor)) compartirClip(c); else bajarClip(c);
}
// En el móvil, el menú de compartir con el vídeo puesto. En el PC, TikTok no deja mandárselo desde otra web: se descarga y
// se abre su página de subida.
function subirClip(c, nota) {
  if (seComparte(c.archivo)) return compartirClip(c);
  bajarClip(c);
  window.open('https://www.tiktok.com/tiktokstudio/upload', '_blank', 'noopener');
  nota.textContent = T.clipArrastra;
}

let temporizadorGiro;
addEventListener('resize', () => {
  clearTimeout(temporizadorGiro);
  temporizadorGiro = setTimeout(() => enviar({ tipo: 'orientacion', valor: orientacion() }), 400);
});

addEventListener('pagehide', () => enviar({ tipo: 'adios' }));
