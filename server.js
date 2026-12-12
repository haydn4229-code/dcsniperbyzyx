// Zyx Gen backend. Run: npm install && npm start  ->  http://localhost:3000
const http = require('http'), fs = require('fs'), path = require('path');
const { fetch, ProxyAgent } = require('undici');

const DATA = path.join(__dirname, 'data');
fs.mkdirSync(DATA, { recursive: true });
const F = { settings: path.join(DATA, 'settings.json'), custom: path.join(DATA, 'custom-proxies.txt'), builtin: path.join(DATA, 'builtin-proxies.txt') };
const readTxt = f => { try { return fs.readFileSync(f, 'utf8').split(/\r?\n/).map(s => s.trim()).filter(Boolean); } catch { return []; } };
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- settings ----------
let settings = { webhook: '', concurrency: 10, timeout: 8000, directDelay: 1500 };
try { settings = { ...settings, ...JSON.parse(fs.readFileSync(F.settings, 'utf8')) }; } catch {}
const saveSettings = () => fs.writeFileSync(F.settings, JSON.stringify(settings, null, 2));

// ---------- wordlists ----------
const W = s => s.split(/\s+/).filter(Boolean);
const LISTS = {
  brands: W(`nike adidas puma reebok gucci prada chanel dior fendi versace rolex omega cartier tiffany apple google amazon netflix spotify tesla samsung sony nintendo xbox playstation steam twitch discord reddit twitter tiktok snapchat instagram youtube paypal stripe shopify uber lyft airbnb tinder bumble nvidia intel amd asus razer corsair logitech lego mattel hasbro disney pixar marvel pepsi coke fanta sprite redbull monster starbucks dunkin subway wendys mcdonalds popeyes chipotle oreo doritos pringles skittles haribo nutella toyota honda nissan mazda subaru lexus bmw audi porsche ferrari lamborghini bugatti maserati bentley ikea zara uniqlo supreme stussy carhartt vans converse fila asics yeezy jordan oakley ray-ban casio seiko garmin fitbit gopro canon nikon fujifilm kodak`),
  companies: W(`acme globex initech hooli umbrella cyberdyne tyrell weyland soylent vandelay stark wayne oscorp aperture blackmesa cerberus helix nexus vertex quantum zenith apex orbit vortex pinnacle summit horizon catalyst momentum fusion nova stellar lunar solar cosmic atlas titan phoenix griffin falcon raven condor osprey vector matrix cipher kernel syntax binary proxy sentinel bastion citadel fortress aegis argon cobalt radium xenon krypton neon helium boron lithium carbon obsidian onyx cobaltix silverline goldleaf ironclad steelworks redwood blueprint greenfield whitebox blackbird nightfall daybreak sunrise moonrise stormfront clearwater deepwave`),
  words: W(`ephemeral quixotic sonder petrichor limerence ineffable serendipity solitude halcyon sempiternal ethereal lucid mellifluous nefarious pernicious obfuscate liminal umbra penumbra eclipse zenith nadir aether abyss oblivion requiem cadence cascade tundra monsoon mirage aurora nebula quasar pulsar cosmos paradox enigma anomaly cipher cryptic arcane occult eldritch spectral phantom wraith specter revenant shroud veil gossamer luminous tenebrous nocturne crimson vermilion cerulean indigo viridian ochre sienna umber cobalt ivory ebony onyx jade amber topaz garnet opal beryl zircon jasper agate quartz basalt granite obsidian magma ember cinder ash soot flux vortex tempest zephyr gale squall typhoon maelstrom torrent deluge glacier fjord archipelago atoll lagoon reef dune mesa canyon ravine gorge summit pinnacle citadel bastion rampart sentinel vanguard harbinger herald oracle prophet sage mystic shaman warden reaver marauder drifter nomad wanderer exile outlaw rogue vagabond sovereign regent monarch tyrant`)
};
const clean = a => [...new Set(a.map(s => s.toLowerCase().replace(/\s+/g, '')))];
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0;[a[i], a[j]] = [a[j], a[i]]; } return a; };
const valid = { vanity: s => /^[a-z0-9-]{2,32}$/.test(s), username: s => /^[a-z0-9_.]{2,32}$/.test(s) && !s.includes('..') };

function makeSource(list, custom, mode) {
  const lc = /^lc([345])$/.exec(list);
  if (lc) { // every possible a-z combination, sequential
    const n = +lc[1], total = 26 ** n; let i = 0;
    return { total, next() { if (i >= total) return null; let x = i++, s = ''; for (let k = 0; k < n; k++) { s = String.fromCharCode(97 + x % 26) + s; x = (x / 26) | 0; } return s; } };
  }
  const src = list === 'custom' ? clean(custom.split(/[\s,]+/)) : clean(LISTS[list] || []);
  const arr = shuffle(src.filter(valid[mode])); let i = 0;
  return { total: arr.length, next: () => (i < arr.length ? arr[i++] : null) };
}

// ---------- proxies ----------
let builtin = [], custom = [], rr = 0;
const state = new Map(); // url -> {fails, until}
const mk = l => l.map(p => (p.includes('://') ? p : 'http://' + p));
const loadProxies = () => { builtin = mk(readTxt(F.builtin)); custom = mk(readTxt(F.custom)); };
const alive = () => [...custom, ...builtin].filter(p => (state.get(p)?.fails || 0) < 3);
const SOURCES = [
  'https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/http.txt',
  'https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/http.txt',
  'https://raw.githubusercontent.com/ShiftyTR/Proxy-List/master/http.txt',
  'https://raw.githubusercontent.com/roosterkid/openproxylist/main/HTTPS_RAW.txt',
  'https://raw.githubusercontent.com/MuRongPIG/Proxy-Master/main/http.txt'
];
async function refreshBuiltin() {
  const found = new Set();
  for (const u of SOURCES) {
    try { const t = await (await fetch(u, { signal: AbortSignal.timeout(15000) })).text(); for (const l of t.split(/\r?\n/)) if (/^\d{1,3}(\.\d{1,3}){3}:\d{2,5}$/.test(l.trim())) found.add(l.trim()); } catch {}
  }
  const list = shuffle([...found]).slice(0, 2500);
  if (list.length) { fs.writeFileSync(F.builtin, list.join('\n')); state.clear(); loadProxies(); }
  return list.length;
}
const agents = new Map();
const agent = p => agents.get(p) || (agents.set(p, new ProxyAgent({ uri: p, connectTimeout: 6000 })), agents.get(p));
function pickProxy() {
  const now = Date.now(), a = alive().filter(p => (state.get(p)?.until || 0) < now);
  return a.length ? a[rr++ % a.length] : null;
}
const cool = (p, ms) => state.set(p, { ...(state.get(p) || {}), until: Date.now() + ms });
const fail = p => { const s = state.get(p) || {}; state.set(p, { ...s, fails: (s.fails || 0) + 1 }); };

// ---------- events ----------
const clients = new Set();
const emit = (type, data) => { const m = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`; for (const c of clients) c.write(m); };
const log = (cls, text) => emit('log', { cls, text });

// ---------- checking ----------
let job = null;
async function request(mode, name, px) {
  const opt = { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(settings.timeout) };
  if (px) opt.dispatcher = agent(px);
  let url;
  if (mode === 'vanity') url = `https://discord.com/api/v10/invites/${name}?with_counts=false`;
  else { url = 'https://discord.com/api/v9/unique-username/username-attempt-unauthed'; opt.method = 'POST'; opt.headers['content-type'] = 'application/json'; opt.body = JSON.stringify({ username: name }); }
  const r = await fetch(url, opt);
  return { status: r.status, text: await r.text(), retry: +r.headers.get('retry-after') || 0 };
}
async function check(mode, name) { // true = available, false = taken, null = unknown
  for (let t = 0; t < 12 && job?.running; t++) {
    const px = pickProxy();
    try {
      const r = await request(mode, name, px);
      if (r.status === 429) {
        job.stats.rl++;
        if (px) cool(px, Math.max(r.retry, 30) * 1000); else await sleep(Math.max(r.retry, 2) * 1000);
        continue;
      }
      let j = null; try { j = JSON.parse(r.text); } catch {}
      if (mode === 'vanity') { if (r.status === 200) return false; if (r.status === 404 && j && j.code === 10006) return true; }
      else if (r.status === 200 && j && typeof j.taken === 'boolean') return !j.taken;
      if (px) fail(px);
    } catch { if (px) fail(px); }
  }
  return null;
}
async function announce(mode, name) {
  const label = mode === 'vanity' ? `discord.gg/${name}` : name;
  job.found.push(label);
  if (settings.webhook) {
    try {
      const r = await fetch(settings.webhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'Zyx Gen', content: `**[AVAILABLE]** \`${label}\``, embeds: [{ title: mode === 'vanity' ? 'Vanity available' : 'Username available', description: `\`${label}\``, color: 0x00ff66, footer: { text: 'Zyx Gen' } }] }) });
      log('dim', `webhook ${r.ok ? 'sent' : 'failed (' + r.status + ')'}: ${label}`);
    } catch (e) { log('err', 'webhook error: ' + e.message); }
  } else emit('avail', { mode, name: label });
}
async function worker(mode) {
  while (job?.running) {
    const name = job.src.next();
    if (name === null) return;
    const res = await check(mode, name);
    job.stats.checked++;
    if (res === true) { job.stats.available++; await announce(mode, name); }
    else if (res === null) job.stats.errors++;
    if (!alive().length) await sleep(settings.directDelay);
  }
}
async function startJob(mode, list, customText) {
  if (job?.running) return 'a job is already running. type: stop';
  if (!['vanity', 'username'].includes(mode)) return 'mode must be vanity or username';
  if (!/^(brands|companies|words|lc3|lc4|lc5|custom)$/.test(list)) return 'unknown list: ' + list;
  const src = makeSource(list, customText || '', mode);
  if (!src.total) return 'list is empty';
  job = { running: true, mode, list, src, stats: { checked: 0, available: 0, rl: 0, errors: 0, total: src.total }, found: [] };
  log('info', `start ${mode} <- ${list} (${src.total.toLocaleString()} candidates, ${settings.concurrency} threads, ${alive().length} proxies)`);
  if (!alive().length) log('warn', 'no proxies loaded: running direct and slow. try: proxies refresh');
  const j = job;
  await Promise.all(Array.from({ length: settings.concurrency }, () => worker(mode)));
  j.running = false;
  log('info', `done. checked ${j.stats.checked}, available ${j.stats.available}`);
  emit('stats', snapshot());
  return null;
}
const snapshot = () => ({ running: !!job?.running, mode: job?.mode, list: job?.list, ...(job?.stats || {}), proxies: alive().length, proxiesTotal: custom.length + builtin.length, webhook: !!settings.webhook });
setInterval(() => emit('stats', snapshot()), 1000);

// ---------- http ----------
const body = req => new Promise(r => { let d = ''; req.on('data', c => (d += c)); req.on('end', () => { try { r(JSON.parse(d || '{}')); } catch { r({}); } }); });
const send = (res, o, c = 200) => { res.writeHead(c, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };

http.createServer(async (req, res) => {
  const u = req.url.split('?')[0];
  if (u === '/' ) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(fs.readFileSync(path.join(__dirname, 'index.html'))); }
  if (u === '/api/stream') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    clients.add(res); req.on('close', () => clients.delete(res));
    return res.write(`event: stats\ndata: ${JSON.stringify(snapshot())}\n\n`);
  }
  if (u === '/api/settings' && req.method === 'GET') return send(res, settings);
  if (u === '/api/settings') {
    const b = await body(req);
    if (typeof b.webhook === 'string') settings.webhook = b.webhook.trim();
    if (+b.concurrency) settings.concurrency = Math.min(100, Math.max(1, +b.concurrency));
    if (+b.timeout) settings.timeout = Math.min(30000, Math.max(1000, +b.timeout));
    saveSettings(); return send(res, settings);
  }
  if (u === '/api/start') { const b = await body(req); const err = await Promise.race([startJob(b.mode, b.list, b.custom), sleep(300).then(() => null)]); return send(res, { error: err }); }
  if (u === '/api/stop') { if (job) job.running = false; log('warn', 'stopped'); return send(res, {}); }
  if (u === '/api/proxies/add') {
    const b = await body(req), add = (b.text || '').split(/[\s,]+/).filter(p => /^([a-z]+:\/\/)?([^@\s]+@)?[\w.-]+:\d{2,5}$/i.test(p));
    fs.writeFileSync(F.custom, [...new Set([...readTxt(F.custom), ...add])].join('\n')); loadProxies();
    return send(res, { added: add.length, total: custom.length });
  }
  if (u === '/api/proxies/clear') { fs.writeFileSync(F.custom, ''); loadProxies(); return send(res, {}); }
  if (u === '/api/proxies/refresh') { log('info', 'fetching public proxy lists...'); refreshBuiltin().then(n => log(n ? 'ok' : 'err', n ? `loaded ${n} built-in proxies` : 'could not fetch any proxies (check your connection)')); return send(res, {}); }
  if (u === '/api/webhook/test') {
    if (!settings.webhook) return send(res, { error: 'no webhook set' });
    try { const r = await fetch(settings.webhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: '**[TEST]** Zyx Gen webhook connected' }) }); return send(res, { ok: r.ok, status: r.status }); }
    catch (e) { return send(res, { error: e.message }); }
  }
  res.writeHead(404); res.end();
}).listen(process.env.PORT || 3000, async () => {
  loadProxies();
  console.log(`Zyx Gen running -> http://localhost:${process.env.PORT || 3000}`);
  if (!builtin.length) { console.log('Fetching built-in proxy pool...'); console.log(`Loaded ${await refreshBuiltin()} proxies`); }
});
