// Cliente de la YouTube Lounge API, adaptado del POC validado en poc/lounge-client.js
// para el sandbox del side-service de Zepp OS:
// - fetch() aqui usa firma de objeto: fetch({ url, method, headers, body }), y la
//   respuesta expone `body` (string), no .text()/.json() como en Node/navegador.
// - No hay URLSearchParams disponible; los bodies/queries se codifican a mano.
// - La persistencia usa settings.settingsStorage en vez de un archivo en disco.

const BASE_URL = 'https://www.youtube.com/api/lounge'
const PAIR_URL = `${BASE_URL}/pairing/get_screen`
const TOKEN_URL = `${BASE_URL}/pairing/get_lounge_token_batch`
const BIND_URL = `${BASE_URL}/bc/bind`
const OEMBED_URL = 'https://www.youtube.com/oembed'

const FORM_HEADERS = { 'Content-Type': 'application/x-www-form-urlencoded' }

// Tras este tiempo desde el ultimo bind, se reabre sesion antes de enviar un
// comando (bug de desincronizacion documentado en casttube).
const BIND_MAX_AGE_MS = 25000

function encodeForm(fields) {
  return Object.keys(fields)
    .filter((key) => fields[key] !== undefined && fields[key] !== null)
    .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(fields[key])}`)
    .join('&')
}

function parseJsonBody(bodyText) {
  try {
    return JSON.parse(bodyText)
  } catch (e) {
    return null
  }
}

// El bind inicial manda eventos con el video actual, pero el nombre del campo
// varia segun el evento: "playlistModified" usa "videoId" (y "firstVideoId",
// que se filtra porque es solo el primero de la cola, no el actual), mientras
// que "nowPlaying"/onStateChange usan "video_id" con guion bajo. Se toma la
// ULTIMA coincidencia del texto (los eventos llegan en orden cronologico, asi
// que el ultimo es el mas reciente).
function extractCurrentVideoId(bodyText) {
  const idRegex = /"(\w*video_?id)":"([^"]+)"/gi
  let lastId = null
  let match
  while ((match = idRegex.exec(bodyText))) {
    const key = match[1].toLowerCase()
    if (key === 'videoid' || key === 'video_id') {
      lastId = match[2]
    }
  }
  return lastId
}

// El fetch de Zepp OS no confirma expuesta una propiedad `status` numerica en
// todos los casos; como red de seguridad, si no esta presente se infiere del
// propio texto de error (las respuestas de error de Google incluyen "Error 401" etc.,
// confirmado empiricamente contra la TV real durante las pruebas del POC).
function inferStatus(res, bodyText) {
  if (typeof res.status === 'number') return res.status
  const match = /Error (\d{3})/.exec(bodyText || '')
  return match ? Number(match[1]) : 200
}

async function httpRequest({ url, method = 'GET', headers, body }) {
  const res = await fetch({ url, method, headers, body })
  const bodyText = typeof res.body === 'string' ? res.body : JSON.stringify(res.body)
  return { status: inferStatus(res, bodyText), bodyText }
}

export class LoungeClient {
  constructor({ deviceName = 'GTR 3 Pro Remote' } = {}) {
    this.deviceName = deviceName
    this.screenId = settings.settingsStorage.getItem('loungeScreenId') || null
    this.loungeToken = settings.settingsStorage.getItem('loungeToken') || null
    this.sid = null
    this.gsessionid = null
    this.aid = 0
    this.rid = 1
    this.ofs = 0
    this.lastBindTime = 0
    this.nowPlayingVideoId = null
  }

  saveTokens() {
    settings.settingsStorage.setItem('loungeScreenId', this.screenId || '')
    settings.settingsStorage.setItem('loungeToken', this.loungeToken || '')
  }

  isPaired() {
    return Boolean(this.screenId && this.loungeToken)
  }

  // Paso 1: parea con el codigo de 12 caracteres mostrado en la TV.
  async pair(pairingCode) {
    const { status, bodyText } = await httpRequest({
      url: PAIR_URL,
      method: 'POST',
      headers: FORM_HEADERS,
      body: encodeForm({ pairing_code: pairingCode })
    })
    const json = parseJsonBody(bodyText)
    if (status !== 200 || !json || !json.screen) {
      throw new Error(`Pairing fallo: ${status} ${bodyText}`)
    }
    this.screenId = json.screen.screenId
    this.loungeToken = json.screen.loungeToken
    this.saveTokens()
    return json.screen
  }

  // Paso 2: renueva el loungeIdToken de larga duracion a partir del screenId.
  async refreshAuth() {
    if (!this.screenId) throw new Error('No hay screenId guardado; pareo requerido.')
    const { status, bodyText } = await httpRequest({
      url: TOKEN_URL,
      method: 'POST',
      headers: FORM_HEADERS,
      body: encodeForm({ screen_ids: this.screenId })
    })
    const json = parseJsonBody(bodyText)
    const screen = json && json.screens && json.screens[0]
    if (status !== 200 || !screen || screen.loungeToken === undefined) {
      throw new Error(`Refresh de token fallo: ${status} ${bodyText}`)
    }
    this.screenId = screen.screenId
    this.loungeToken = screen.loungeToken
    this.saveTokens()
  }

  // Paso 3: abre el canal (bind) y extrae SID/gsessionid de la respuesta.
  async connect() {
    if (!this.isPaired()) throw new Error('No hay credenciales; pareo requerido.')

    const query = encodeForm({ RID: this.rid++, VER: '8', CVER: '1', auth_failure_option: 'send_error' })
    const body = encodeForm({
      app: 'web',
      'mdx-version': '3',
      name: this.deviceName,
      id: this.screenId,
      device: 'REMOTE_CONTROL',
      capabilities: 'que,dsdtr,atp,vsp',
      magnaKey: 'cloudPairedDevice',
      ui: 'false',
      deviceContext: 'user_agent=dunno&window_width_points=&window_height_points=&os_name=android&ms=',
      theme: 'cl',
      loungeIdToken: this.loungeToken
    })

    const { status, bodyText } = await httpRequest({
      url: `${BIND_URL}?${query}`,
      method: 'POST',
      headers: FORM_HEADERS,
      body
    })

    if (status !== 200) {
      throw new Error(`Bind fallo: ${status} ${bodyText}`)
    }

    const sidMatch = /"c","([^"]+)"/.exec(bodyText)
    const gsessionMatch = /"S","([^"]+)"/.exec(bodyText)
    if (!sidMatch) {
      throw new Error(`No se pudo extraer el SID de la respuesta de bind: ${bodyText}`)
    }

    const eventIds = []
    const idRegex = /\[(\d+),\[/g
    let match
    while ((match = idRegex.exec(bodyText))) {
      eventIds.push(Number(match[1]))
    }
    this.aid = eventIds.length ? Math.max.apply(null, eventIds) : 0

    this.sid = sidMatch[1]
    this.gsessionid = gsessionMatch ? gsessionMatch[1] : null
    this.ofs = 0
    this.lastBindTime = Date.now()

    // Se sobreescribe siempre (incluso a null) para no mostrar un titulo
    // viejo como si fuera el actual cuando esta respuesta no trajo el dato.
    this.nowPlayingVideoId = extractCurrentVideoId(bodyText)
  }

  // Resuelve el titulo legible del video actual via el endpoint publico de
  // oEmbed de YouTube (sin autenticacion). Se llama despues de connect().
  async fetchNowPlaying() {
    if (!this.nowPlayingVideoId) return null
    const videoId = this.nowPlayingVideoId
    const watchUrl = encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)
    try {
      const { status, bodyText } = await httpRequest({
        url: `${OEMBED_URL}?url=${watchUrl}&format=json`,
        method: 'GET'
      })
      const json = status === 200 ? parseJsonBody(bodyText) : null
      return { videoId, title: json ? json.title : null }
    } catch (e) {
      return { videoId, title: null }
    }
  }

  // Asegura que haya una sesion vigente antes de operar (uso al iniciar).
  async ensureConnected() {
    if (!this.isPaired()) throw new Error('No hay credenciales; pareo requerido.')
    await this.refreshAuth()
    await this.connect()
  }

  // Paso 4: envia un comando (play/pause/next/previous/...) sobre el canal.
  async command(name, params, _retried) {
    if (!this.sid || Date.now() - this.lastBindTime > BIND_MAX_AGE_MS) {
      await this.connect()
    }

    this.ofs += 1
    const query = encodeForm({
      name: this.deviceName,
      loungeIdToken: this.loungeToken,
      SID: this.sid,
      AID: String(this.aid),
      gsessionid: this.gsessionid || '',
      device: 'REMOTE_CONTROL',
      app: 'youtube-desktop',
      VER: '8',
      v: '2',
      RID: this.rid++
    })

    const bodyFields = { count: '1', ofs: String(this.ofs), req0__sc: name }
    if (params) {
      Object.keys(params).forEach((key) => {
        bodyFields[`req0_${key}`] = String(params[key])
      })
    }

    const { status, bodyText } = await httpRequest({
      url: `${BIND_URL}?${query}`,
      method: 'POST',
      headers: FORM_HEADERS,
      body: encodeForm(bodyFields)
    })

    if ((status === 400 || status === 401 || status === 410) && !_retried) {
      // Sesion caducada o desincronizada: renovar y reabrir una vez, y reintentar.
      if (status === 401) await this.refreshAuth()
      await this.connect()
      return this.command(name, params, true)
    }

    if (status !== 200) {
      throw new Error(`Comando "${name}" fallo: ${status} ${bodyText}`)
    }
    return true
  }

  play() {
    return this.command('play')
  }

  pause() {
    return this.command('pause')
  }

  next() {
    return this.command('next')
  }

  previous() {
    return this.command('previous')
  }

  // Reservado para la fase de barra de progreso (no usado en v1).
  seekTo(seconds) {
    return this.command('seekTo', { newTime: seconds })
  }
}
