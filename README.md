# YouTube Remote Control — Amazfit GTR 3 Pro

App de [Zepp OS](https://docs.zepp.com/) para el reloj **Amazfit GTR 3 Pro** que controla remotamente YouTube reproduciéndose en una Smart TV (la app nativa de YouTube del TV, no un Chromecast aparte).

## Funcionalidades

- Reproducir / Pausar (un solo botón circular que alterna entre los dos)
- Siguiente video
- Anterior video
- Título del video actual visible en la pantalla del reloj

## Cómo funciona

El GTR 3 Pro solo tiene Bluetooth, así que el celular (con la app Zepp) actúa de puente:

```
Reloj (BLE) → app Zepp en el celular (side-service) → YouTube Lounge API → Smart TV
```

La "YouTube Lounge API" es el protocolo no oficial pero estable que usa la propia app de YouTube para su función "Vincular con código de TV" / control remoto. No requiere Chromecast: funciona con cualquier TV cuya app de YouTube tenga esa opción de vinculación (Samsung, LG, Android TV, etc.).

## Estructura del repo

- **`poc/`** — script de Node.js usado para validar el protocolo de la Lounge API directamente contra una TV real, antes de escribir el código del reloj. Útil para depurar el protocolo de forma aislada (`node poc/cli.js pair <codigo>`, luego `play`/`pause`/`next`/`previous`).
- **`watch-app/`** — el proyecto de Zepp OS en sí:
  - `page/index.js` — UI del reloj (botones + título del video)
  - `app-side/lounge-client.js` — cliente de la Lounge API que corre en el celular
  - `app-side/index.js` — conecta los mensajes del reloj con el cliente de la Lounge API
  - `setting/index.js` — pantalla de ajustes (en la app Zepp del celular) para ingresar el código de pareo

## Requisitos

- Amazfit GTR 3 Pro
- Smart TV con la app de YouTube (con la opción "Vincular con código de TV" en sus ajustes)
- Celular con la app Zepp, en Modo Desarrollador
- [Zepp OS CLI](https://docs.zepp.com/docs/guides/tools/cli/) (`@zeppos/zeus-cli`) y Zepp OS Simulator instalados

## Uso

1. En la TV: app de YouTube → Configuración → Vincular con código de TV, para obtener el código de 12 caracteres.
2. Cargar la app en el reloj con `zeus preview` (ver `watch-app/`).
3. En la app Zepp del celular, abrir los ajustes de la mini-app y pegar el código de pareo.
4. Abrir la app en el reloj y usar los botones.

## Limitaciones conocidas

- **Sin barra de progreso (seek)**: queda para una fase futura. La Lounge API ya soporta el comando `seekTo`, así que la base está lista.
- **El botón Reproducir/Pausar no refleja el estado real de la TV**: la Lounge API no expone el estado de reproducción sin un canal de eventos en tiempo real (no implementado). El reloj solo recuerda el último comando que él mismo envió.
- **Sin detección de anuncios**: requeriría ese mismo canal de eventos en tiempo real.
