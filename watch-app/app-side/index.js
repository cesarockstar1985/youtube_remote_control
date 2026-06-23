import { MessageBuilder } from '../shared/message'
import { LoungeClient } from './lounge-client'

const messageBuilder = new MessageBuilder()
const loungeClient = new LoungeClient()

const COMMANDS = {
  PLAY: 'play',
  PAUSE: 'pause',
  NEXT: 'next',
  PREVIOUS: 'previous'
}

// Ultimo resultado del pareo, expuesto al reloj via el comando STATUS, ya que
// el side-service no tiene consola visible para el usuario en produccion.
let lastPairingError = null

function pairWith(pairingCode) {
  lastPairingError = null
  return loungeClient
    .pair(pairingCode)
    .then(() => loungeClient.connect())
    .catch((err) => {
      lastPairingError = err.message
      console.log('pairing fallo', err.message)
    })
}

AppSideService({
  onInit() {
    messageBuilder.listen(() => {})

    // Si el codigo se guardo en los ajustes mientras el side-service no
    // estaba corriendo (p. ej. la app del reloj nunca se abrio), el pareo
    // nunca se intento. Al iniciar, si hay un codigo guardado pero todavia
    // no hay credenciales, se reintenta automaticamente.
    const storedCode = settings.settingsStorage.getItem('pairingCode')
    if (storedCode && !loungeClient.isPaired()) {
      pairWith(storedCode)
    }

    messageBuilder.on('request', async (ctx) => {
      const payload = messageBuilder.buf2Json(ctx.request.payload)

      if (payload.method === 'STATUS') {
        ctx.response({
          data: {
            result: 'ok',
            paired: loungeClient.isPaired(),
            error: lastPairingError,
            isPlaying: settings.settingsStorage.getItem('lastIsPlaying') === '1'
          }
        })
        return
      }

      if (payload.method === 'NOW_PLAYING') {
        try {
          if (!loungeClient.isPaired()) {
            throw new Error('Falta parear la app con la TV (ajustes de la mini-app).')
          }
          await loungeClient.connect()
          const info = await loungeClient.fetchNowPlaying()
          ctx.response({
            data: { result: 'ok', videoId: info && info.videoId, title: info && info.title }
          })
        } catch (err) {
          ctx.response({ data: { result: 'error', message: err.message } })
        }
        return
      }

      const command = COMMANDS[payload.method]
      if (!command) {
        ctx.response({ data: { result: 'error', message: `Comando desconocido: ${payload.method}` } })
        return
      }

      try {
        if (!loungeClient.isPaired()) {
          throw new Error(
            lastPairingError
              ? `Pareo fallo: ${lastPairingError}`
              : 'Falta parear la app con la TV (ajustes de la mini-app).'
          )
        }
        await loungeClient.command(command)
        // No hay canal de eventos para confirmar el estado real de la TV; se
        // recuerda el ultimo comando enviado desde el reloj para que el
        // boton no resetee a "Reproducir" cada vez que se reabre la app.
        if (command === 'play' || command === 'pause') {
          settings.settingsStorage.setItem('lastIsPlaying', command === 'play' ? '1' : '0')
        }
        ctx.response({ data: { result: 'ok' } })
      } catch (err) {
        ctx.response({ data: { result: 'error', message: err.message } })
      }
    })

    settings.settingsStorage.addListener('change', ({ key, newValue }) => {
      if (key === 'pairingCode' && newValue) {
        pairWith(newValue)
      }
    })
  },

  onRun() {},
  onDestroy() {}
})
