'use strict';

const fs = require('fs');
const path = require('path');

const BASE_URL = 'https://www.youtube.com/api/lounge';
const PAIR_URL = `${BASE_URL}/pairing/get_screen`;
const TOKEN_URL = `${BASE_URL}/pairing/get_lounge_token_batch`;
const BIND_URL = `${BASE_URL}/bc/bind`;

const TOKENS_FILE = path.join(__dirname, 'tokens.json');

// Tras este tiempo desde el ultimo bind, se vuelve a abrir sesion antes de
// enviar un comando (bug de desincronizacion documentado en casttube).
const BIND_MAX_AGE_MS = 25_000;

const FORM_HEADERS = { 'Content-Type': 'application/x-www-form-urlencoded' };

function loadTokens() {
  try {
    return JSON.parse(fs.readFileSync(TOKENS_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function saveTokens(tokens) {
  fs.writeFileSync(TOKENS_FILE, JSON.stringify(tokens, null, 2));
}

class LoungeClient {
  constructor({ deviceName = 'GTR 3 Pro Remote (POC)' } = {}) {
    this.deviceName = deviceName;
    const saved = loadTokens();
    this.screenId = saved.screenId || null;
    this.loungeToken = saved.loungeToken || null;
    this.sid = null;
    this.gsessionid = null;
    this.aid = 0;
    this.rid = 1;
    this.ofs = 0;
    this.lastBindTime = 0;
  }

  save() {
    saveTokens({ screenId: this.screenId, loungeToken: this.loungeToken });
  }

  isPaired() {
    return Boolean(this.screenId && this.loungeToken);
  }

  // Paso 1: parea con el codigo de 12 caracteres mostrado en la TV
  // (Configuracion > Vincular con codigo de TV).
  async pair(pairingCode) {
    const res = await fetch(PAIR_URL, {
      method: 'POST',
      headers: FORM_HEADERS,
      body: new URLSearchParams({ pairing_code: pairingCode }),
    });
    const json = await res.json();
    if (!res.ok || !json.screen) {
      throw new Error(`Pairing fallo: ${res.status} ${JSON.stringify(json)}`);
    }
    this.screenId = json.screen.screenId;
    this.loungeToken = json.screen.loungeToken;
    this.save();
    return json.screen;
  }

  // Paso 2: renueva el loungeIdToken de larga duracion a partir del screenId.
  async refreshAuth() {
    if (!this.screenId) throw new Error('No hay screenId guardado; ejecuta pair primero.');
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: FORM_HEADERS,
      body: new URLSearchParams({ screen_ids: this.screenId }),
    });
    const json = await res.json();
    const screen = json.screens && json.screens[0];
    if (!res.ok || !screen || screen.loungeToken === undefined) {
      throw new Error(`Refresh de token fallo: ${res.status} ${JSON.stringify(json)}`);
    }
    this.screenId = screen.screenId;
    this.loungeToken = screen.loungeToken;
    this.save();
  }

  // Paso 3: abre el canal (bind) y extrae SID/gsessionid de la respuesta.
  async connect() {
    if (!this.isPaired()) throw new Error('No hay credenciales; ejecuta pair primero.');

    const query = new URLSearchParams({
      RID: String(this.rid++),
      VER: '8',
      CVER: '1',
      auth_failure_option: 'send_error',
    });

    const body = new URLSearchParams({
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
      loungeIdToken: this.loungeToken,
    });

    const res = await fetch(`${BIND_URL}?${query}`, {
      method: 'POST',
      headers: FORM_HEADERS,
      body,
    });
    const text = await res.text();

    if (!res.ok) {
      throw new Error(`Bind fallo: ${res.status} ${text}`);
    }

    // La respuesta es un stream con prefijos de longitud por chunk; en vez
    // de parsear el framing exacto, se extraen los campos "c" (SID) y "S"
    // (gsessionid) directamente del texto (mismo enfoque que casttube).
    const sidMatch = text.match(/"c","([^"]+)"/);
    const gsessionMatch = text.match(/"S","([^"]+)"/);
    if (!sidMatch) {
      throw new Error(`No se pudo extraer el SID de la respuesta de bind: ${text}`);
    }

    // El AID (ultimo indice de evento recibido) se usa para "reconocer" la
    // sesion en los siguientes comandos; se toma el mayor indice visto.
    const eventIds = [...text.matchAll(/\[(\d+),\[/g)].map((m) => Number(m[1]));
    this.aid = eventIds.length ? Math.max(...eventIds) : 0;

    this.sid = sidMatch[1];
    this.gsessionid = gsessionMatch ? gsessionMatch[1] : null;
    this.ofs = 0;
    this.lastBindTime = Date.now();
  }

  // Asegura que haya una sesion vigente antes de operar (uso al iniciar).
  async ensureConnected() {
    if (!this.isPaired()) throw new Error('No hay credenciales; ejecuta pair primero.');
    await this.refreshAuth();
    await this.connect();
  }

  // Paso 4: envia un comando (play/pause/next/previous/...) sobre el canal.
  async command(name, params = {}, _retried = false) {
    if (!this.sid || Date.now() - this.lastBindTime > BIND_MAX_AGE_MS) {
      await this.connect();
    }

    this.ofs += 1;
    const query = new URLSearchParams({
      name: this.deviceName,
      loungeIdToken: this.loungeToken,
      SID: this.sid,
      AID: String(this.aid),
      gsessionid: this.gsessionid || '',
      device: 'REMOTE_CONTROL',
      app: 'youtube-desktop',
      VER: '8',
      v: '2',
      RID: String(this.rid++),
    });

    const bodyFields = { count: '1', ofs: String(this.ofs), req0__sc: name };
    for (const [key, value] of Object.entries(params)) {
      bodyFields[`req0_${key}`] = String(value);
    }

    const res = await fetch(`${BIND_URL}?${query}`, {
      method: 'POST',
      headers: FORM_HEADERS,
      body: new URLSearchParams(bodyFields),
    });

    if ((res.status === 400 || res.status === 401 || res.status === 410) && !_retried) {
      // Sesion caducada o desincronizada: renovar y reabrir una vez, y reintentar.
      if (res.status === 401) await this.refreshAuth();
      await this.connect();
      return this.command(name, params, true);
    }

    if (!res.ok) {
      throw new Error(`Comando "${name}" fallo: ${res.status} ${await res.text()}`);
    }
    return true;
  }

  play() {
    return this.command('play');
  }

  pause() {
    return this.command('pause');
  }

  next() {
    return this.command('next');
  }

  previous() {
    return this.command('previous');
  }

  // Reservado para la fase de barra de progreso (no usado en v1).
  seekTo(seconds) {
    return this.command('seekTo', { newTime: seconds });
  }
}

module.exports = { LoungeClient };
