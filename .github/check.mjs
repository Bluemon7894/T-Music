// Can the app still find songs on YouTube and get their audio? Runs an engine set up the way
// remote-config.json says, the way a user's app would: the source (electron/youtube) by default, or a built
// one given as the first argument. The public repository runs a copy of this every hour on the published
// engine (.github/check.mjs there). Writes check-result.json ({ verdict, report }) and the report to the
// workflow summary, and exits 1 only when the verdict is broken, so GitHub emails the owner.
//   ok       found songs, and got whole-song audio for at least one
//   blocked  YouTube asked this machine to prove it isn't a bot: about where it runs, not about the app
//   broken   anything else
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const engine = await import(process.argv[2] ? pathToFileURL(path.resolve(process.argv[2])).href : '../electron/youtube/index.js');
const config = (() => {
  try { return JSON.parse(fs.readFileSync(process.env.REMOTE_CONFIG || new URL('../remote-config.json', import.meta.url), 'utf8')); } catch { return {}; }
})();
const list = (value, fallback) => (Array.isArray(value) && value.length ? value : fallback);
let stats = {};
engine.init({
  streamClients: (fallback) => list(config.streamClients, fallback),
  lastResortClients: (fallback) => list(config.lastResortClients, fallback),
  readStats: () => stats,
  writeStats: (next) => { stats = next; },
});

const BOT = /bot|sign in to confirm|confirm you|LOGIN_REQUIRED|unusual traffic/i;
const QUERIES = ['아이유 밤편지', 'Queen Bohemian Rhapsody'];
const lines = [];
const errors = [];
let songs = [];

for (const query of QUERIES) {
  try {
    const found = (await engine.catalog.search(query)).songs || [];
    lines.push(`- search "${query}": ${found.length} songs`);
    songs.push(...found.slice(0, 1));
  } catch (e) {
    lines.push(`- search "${query}": failed, ${e.message}`);
    errors.push(e.message);
  }
}

let played = 0;
for (const song of songs) {
  try {
    const s = await engine.stream.resolve(song.id);
    played++;
    lines.push(`- audio for "${song.title}" (${song.id}): ok through ${s.method}`);
  } catch (e) {
    lines.push(`- audio for "${song.title}" (${song.id}): failed, ${e.message}`);
    errors.push(e.message);
  }
  for (const r of await engine.stream.diagnose(song.id)) {
    lines.push(`  - ${r.name}: ${r.ok ? `ok in ${r.ms} ms` : `no, ${r.error || 'only the start of the file'}`}`);
    if (!r.ok && r.error) errors.push(r.error);
  }
}

const verdict = songs.length && played ? 'ok' : errors.length && errors.every((e) => BOT.test(e)) ? 'blocked' : 'broken';
const report = [`**${verdict}** (${new Date().toISOString()}, stream clients: ${list(config.streamClients, ['built-in order']).join(', ')})`, '', ...lines].join('\n');
fs.writeFileSync('check-result.json', JSON.stringify({ verdict, report }));
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + '\n');
console.log(report);
if (verdict === 'blocked') console.log('::warning::YouTube asked this machine to prove it is not a bot; nothing is known about the app');
process.exit(verdict === 'broken' ? 1 : 0);
