const { messageBuilder } = getApp()._options.globalData

const SCREEN_CENTER = 240

const CENTER_SIZE = 140
const SIDE_SIZE = 90
const GAP = 20
const BUTTON_CENTER_Y = 300

const TEXT_H = 110
const TEXT_BUTTON_GAP = 10
const TEXT_Y = BUTTON_CENTER_Y - CENTER_SIZE / 2 - TEXT_H - TEXT_BUTTON_GAP

const CENTER_X = SCREEN_CENTER - CENTER_SIZE / 2
const CENTER_Y = BUTTON_CENTER_Y - CENTER_SIZE / 2
const PREV_X = CENTER_X - GAP - SIDE_SIZE
const NEXT_X = CENTER_X + CENTER_SIZE + GAP
const SIDE_Y = BUTTON_CENTER_Y - SIDE_SIZE / 2

const STATUS_Y = BUTTON_CENTER_Y + CENTER_SIZE / 2 + 10

Page({
  state: {
    statusText: null,
    nowPlayingText: null,
    playPauseButton: null,
    isPlaying: false
  },
  build() {
    this.state.nowPlayingText = hmUI.createWidget(hmUI.widget.TEXT, {
      x: 30,
      y: TEXT_Y,
      w: 420,
      h: TEXT_H,
      align_h: hmUI.align.CENTER_H,
      text_style: hmUI.text_style.WRAP,
      text_size: 22,
      color: 0xcccccc,
      text: 'Cargando...'
    })

    this.state.playPauseButton = hmUI.createWidget(hmUI.widget.BUTTON, {
      x: CENTER_X,
      y: CENTER_Y,
      w: CENTER_SIZE,
      h: CENTER_SIZE,
      radius: CENTER_SIZE / 2,
      text: '>',
      text_size: 56,
      color: 0xffffff,
      normal_color: 0x1a1a1a,
      press_color: 0x333333,
      click_func: () => this.togglePlayPause()
    })

    hmUI.createWidget(hmUI.widget.BUTTON, {
      x: PREV_X,
      y: SIDE_Y,
      w: SIDE_SIZE,
      h: SIDE_SIZE,
      radius: SIDE_SIZE / 2,
      text: '<<',
      text_size: 32,
      color: 0xffffff,
      normal_color: 0x1a1a1a,
      press_color: 0x333333,
      click_func: () => this.sendCommand('PREVIOUS', () => this.refreshNowPlayingDelayed())
    })

    hmUI.createWidget(hmUI.widget.BUTTON, {
      x: NEXT_X,
      y: SIDE_Y,
      w: SIDE_SIZE,
      h: SIDE_SIZE,
      radius: SIDE_SIZE / 2,
      text: '>>',
      text_size: 32,
      color: 0xffffff,
      normal_color: 0x1a1a1a,
      press_color: 0x333333,
      click_func: () => this.sendCommand('NEXT', () => this.refreshNowPlayingDelayed())
    })

    this.state.statusText = hmUI.createWidget(hmUI.widget.TEXT, {
      x: 40,
      y: STATUS_Y,
      w: 400,
      h: 30,
      align_h: hmUI.align.CENTER_H,
      text_size: 20,
      color: 0x888888,
      text: ''
    })

    this.checkStatus()
    this.refreshNowPlaying()
  },
  setStatus(text) {
    this.state.statusText && this.state.statusText.setProperty(hmUI.prop.TEXT, text)
  },
  setNowPlaying(text) {
    this.state.nowPlayingText && this.state.nowPlayingText.setProperty(hmUI.prop.TEXT, text)
  },
  checkStatus() {
    messageBuilder
      .request({ method: 'STATUS' })
      .then((res) => {
        if (!res.paired) {
          this.setStatus(res.error ? `Pareo fallo: ${res.error}` : 'Falta parear (ver ajustes)')
        }
        // Recuerda el ultimo comando Reproducir/Pausar enviado desde el
        // reloj, para que el icono no resetee a "Reproducir" al reabrir.
        this.state.isPlaying = Boolean(res.isPlaying)
        this.state.playPauseButton.setProperty(hmUI.prop.TEXT, this.state.isPlaying ? '||' : '>')
      })
      .catch(() => {})
  },
  refreshNowPlaying() {
    messageBuilder
      .request({ method: 'NOW_PLAYING' })
      .then((res) => {
        if (res && res.result === 'ok') {
          this.setNowPlaying(res.title || (res.videoId ? '' : 'Sin video activo'))
        }
      })
      .catch(() => {})
  },
  // Tras Siguiente/Anterior, la TV tarda un poco en registrar el cambio de
  // video; se espera antes de volver a consultar para no leer el estado viejo.
  refreshNowPlayingDelayed() {
    setTimeout(() => this.refreshNowPlaying(), 900)
  },
  // No hay forma de saber el estado real de reproduccion de la TV sin el
  // canal de eventos de la Lounge API (fuera de alcance en v1), asi que el
  // boton alterna de forma local entre Reproducir/Pausar en cada toque.
  togglePlayPause() {
    const nextIsPlaying = !this.state.isPlaying
    this.sendCommand(nextIsPlaying ? 'PLAY' : 'PAUSE', () => {
      this.state.isPlaying = nextIsPlaying
      this.state.playPauseButton.setProperty(hmUI.prop.TEXT, nextIsPlaying ? '||' : '>')
    })
  },
  sendCommand(method, onSuccess) {
    messageBuilder
      .request({ method })
      .then((res) => {
        if (res && res.result === 'error') {
          this.setStatus(res.message)
        } else {
          this.setStatus('')
          onSuccess && onSuccess()
        }
      })
      .catch((err) => {
        this.setStatus(err && err.message ? err.message : 'Error de comunicacion')
      })
  }
})
