'use strict';

const { LoungeClient } = require('./lounge-client');

const USAGE = `Uso:
  node cli.js pair <codigo-de-12-caracteres>   Pareo inicial (TV: Configuracion > Vincular con codigo de TV)
  node cli.js play
  node cli.js pause
  node cli.js next
  node cli.js previous
`;

async function main() {
  const [action, arg] = process.argv.slice(2);
  const client = new LoungeClient();

  if (action === 'pair') {
    if (!arg) {
      console.error('Falta el codigo de pareo.\n');
      console.error(USAGE);
      process.exit(1);
    }
    const screen = await client.pair(arg);
    console.log(`Pareado con: ${screen.name || '(sin nombre)'} (screenId=${screen.screenId})`);
    return;
  }

  if (!client.isPaired()) {
    console.error('No hay credenciales guardadas. Ejecuta primero: node cli.js pair <codigo>\n');
    console.error(USAGE);
    process.exit(1);
  }

  const commands = { play: 'play', pause: 'pause', next: 'next', previous: 'previous' };
  if (!commands[action]) {
    console.error(USAGE);
    process.exit(1);
  }

  await client.ensureConnected();
  await client[action]();
  console.log(`Comando "${action}" enviado.`);
}

main().catch((err) => {
  console.error('Error:', err.message);
  process.exit(1);
});
