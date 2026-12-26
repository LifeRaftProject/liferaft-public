'use strict';
/* Starts the installer and opens its page. Nothing is looked for or written before the person asks. */
const fs = require('node:fs'), path = require('node:path'), { execFile } = require('node:child_process');
const { open, HOME } = require('./lib/tools'), firmware = require('./lib/firmware'), { mini } = require('./lib/mini'), { pi } = require('./lib/pi'), { memory } = require('./lib/memory'), { server } = require('./server');
const inside = path.join(__dirname, 'firmware'), packaged = fs.existsSync(path.join(inside, 'manifest.json'));
const tools = open({ packaged: packaged ? path.join(__dirname, 'usb-tools') : null });
let pack = null, packError = null;
try {
  const remote=process.env.LR_DEPLOYMENT_FIRMWARE;
  pack = firmware.load(remote || (packaged ? inside : firmware.latestDir(path.join(HOME, 'installer'))));
  if(remote){if(pack.channel!=='release')throw Error('A remote deployment requires approved release firmware.');const board=process.env.LR_DEPLOYMENT_BOARD;if(board&&board!=='auto'){pack.boards=pack.boards.filter(b=>b.id===board);if(!pack.boards.length)throw Error('The selected deployment board is unavailable.');}}
} catch (e) { pack = null; packError = { title: e.message, help: e.help || '' }; }
const backups = path.join(process.env.LOCALAPPDATA, 'LifeRaft', 'PrivateBackups');
const incoming = path.join(process.env.LOCALAPPDATA, 'LifeRaft', 'Installer');
const app = server({ pi: pi({ backups, incoming }), memory: memory({ incoming }), tools, pack, packError, mini: mini({ tools, pack: pack || { boards: [], version: null }, backups }) });
app.listen(0, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${app.address().port}/#${app.key}`;
  console.log('\n  Life Raft Installer ' + fs.readFileSync(path.join(__dirname, 'VERSION'), 'utf8').trim() + '\n\n  The installer is open in your browser.\n  Keep this window open while you use it. Close it when you are done.\n');
  if (!process.env.LR_NO_BROWSER) execFile('explorer.exe', [url], () => {});
  console.log('  If no page appeared, open this address in your browser:\n  ' + url + '\n');
});
process.on('SIGINT', () => { if (app.busy()) console.log('  The installer is still working on your device. Wait until the page says that it is done.'); else process.exit(0); });
