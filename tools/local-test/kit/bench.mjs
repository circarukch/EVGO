// Runs everything needed to test a charger on the local network: database, API, OCPP gateway, console, the
// customer app, and a page that shows what to type into the charger and what the charger is saying.
// Uses test payments only: no real money moves.
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, chmodSync, createReadStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import { dirname, extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import EmbeddedPostgres from "embedded-postgres";
import QRCode from "qrcode";
import { VirtualCharger } from "./gateway/dist/virtual-charger.js";

const root = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const selfTest = process.argv.includes("--self-test");
const CP = "EVGO-AC22-01";
const PORT = { app: 3000, api: 3001, console: 3002, bench: 4000, ocpp: 9000, db: 55432 };
const LOCAL = "127.0.0.1";

mkdirSync(join(root, "data"), { recursive: true });
mkdirSync(join(root, "logs"), { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const serverLog = join(root, "logs", `server-${stamp}.log`);
const ocppLog = join(root, "logs", `ocpp-${stamp}.log`);
const say = (line) => console.log(line);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Settings kept between runs (made here, never shipped) ----------

const settingsFile = join(root, "data", "settings.json");
const settings = existsSync(settingsFile) ? JSON.parse(readFileSync(settingsFile, "utf8")) : {};
const save = () => writeFileSync(settingsFile, JSON.stringify(settings, null, 2), { mode: 0o600 });
for (const k of ["dbPassword", "jwtSecret", "adminKey", "gatewayKey"]) settings[k] ??= randomBytes(24).toString("hex");
save();

/** This computer's addresses on the local network, the likeliest first. */
function lanAddresses() {
  const virtual = /vethernet|virtual|vmware|vbox|docker|wsl|br-|veth|utun|tailscale|zerotier|bluetooth|loopback/i;
  const found = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family !== "IPv4" || a.internal || a.address.startsWith("169.254.")) continue;
      found.push({ name, address: a.address, rank: virtual.test(name) ? 2 : /^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./.test(a.address) ? 0 : 1 });
    }
  }
  return found.sort((a, b) => a.rank - b.rank);
}

// ---------- Processes ----------

const children = [];
let stopping = false;
const frames = []; // latest OCPP messages, for the page
let frameNo = 0;

function run(name, args, env, onLine) {
  const p = spawn(process.execPath, ["--require", join(root, "exit-with-parent.cjs"), ...args], { cwd: join(root, name), env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe", "ipc"], windowsHide: true });
  children.push(p);
  for (const s of [p.stdout, p.stderr]) {
    let rest = "";
    s.setEncoding("utf8");
    s.on("data", (d) => {
      const lines = (rest + d).split(/\r?\n/);
      rest = lines.pop();
      for (const l of lines) if (!onLine?.(l)) appendFileSync(serverLog, `[${name}] ${l}\n`);
    });
  }
  p.on("exit", (code) => {
    if (stopping) return;
    say(`\nThe ${name} stopped unexpectedly (code ${code}). Details: ${serverLog}`);
    void shutdown(1);
  });
}

async function waitFor(what, url, ms = 90_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if ((await fetch(url)).status < 500) return;
    } catch {
      /* not up yet */
    }
    await sleep(300);
  }
  throw new Error(`The ${what} did not start. Details: ${serverLog}`);
}

const isFree = (port) =>
  new Promise((resolve) => {
    const s = net.createServer();
    s.once("error", () => resolve(false));
    s.listen(port, () => s.close(() => resolve(true)));
  });
async function assertFree(port, what) {
  // A run that was just closed can take a moment to let go.
  for (let i = 0; i < 20; i++) {
    if (await isFree(port)) return;
    await sleep(500);
  }
  throw new Error(`Port ${port} (${what}) is in use. Is EVGO local test already running in another window? Close it, or restart the computer.`);
}

async function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  practice?.close();
  for (const p of children) p.kill();
  await stopDatabase();
  process.removeAllListeners("exit"); // embedded-postgres prints a warning on exit; the database is already stopped
  process.exit(code);
}
for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.removeAllListeners(s); // embedded-postgres would stop the database before the server
  process.on(s, () => void shutdown(0));
}

const OCPP_LINE = /^(\S+) (\S+) (charger → server|server → charger) (.*)$/;
function onGatewayLine(line) {
  const m = OCPP_LINE.exec(line);
  if (!m) return false;
  appendFileSync(ocppLog, `${line}\n`);
  frames.push({ n: ++frameNo, at: m[1], cp: m[2], from: m[3].startsWith("charger") ? "charger" : "server", raw: m[4] });
  if (frames.length > 300) frames.shift();
  return true;
}

// ---------- Database ----------

const dbDir = join(root, "data", "db");
/** Postgres started through its own control program, which also works from a Windows administrator account. */
async function pgCtl(...args) {
  const { pg_ctl: ctl } = await import(`@embedded-postgres/${{ win32: "windows" }[process.platform] ?? process.platform}-${process.arch}`);
  const exe = process.platform === "win32" && !ctl.endsWith(".exe") ? `${ctl}.exe` : ctl;
  if (process.platform !== "win32") chmodSync(exe, 0o755);
  // No pipes: the database keeps running after this returns and would hold them open.
  execFileSync(exe, [...args, "-D", dbDir, "-w", "-t", "60"], { stdio: "ignore", windowsHide: true });
}
async function stopDatabase() {
  if (!existsSync(join(dbDir, "postmaster.pid"))) return;
  await pgCtl("stop", "-m", "fast").catch(() => undefined);
}
async function startDatabase() {
  const log = (m) => appendFileSync(serverLog, `[db] ${m}\n`);
  const pg = new EmbeddedPostgres({
    databaseDir: dbDir,
    user: "evgo",
    password: settings.dbPassword,
    port: PORT.db,
    // Without these, Windows picks an encoding that cannot store the rupee sign.
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    onLog: log,
    onError: log,
  });
  if (!settings.dbInitialised) {
    rmSync(dbDir, { recursive: true, force: true }); // half-made by an interrupted first start
    await pg.initialise();
    appendFileSync(join(dbDir, "postgresql.conf"), `\nport = ${PORT.db}\nlisten_addresses = '${LOCAL}'\nunix_socket_directories = ''\n`);
    settings.dbInitialised = true;
    save();
  }
  await pgCtl("start", "-l", join(root, "logs", "database.log")).catch(() => {
    throw new Error(`The database did not start. Details: ${join(root, "logs", "database.log")}`);
  });
  if (settings.dbCreated) return;
  const client = pg.getPgClient("postgres", LOCAL);
  await client.connect();
  await client.query("CREATE DATABASE evgo");
  await client.end();
  settings.dbCreated = true;
  save();
}

// ---------- API calls ----------

async function api(path, { method = "GET", body, headers = {} } = {}) {
  const res = await fetch(`http://${LOCAL}:${PORT.api}/v1${path}`, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.message ?? `HTTP ${res.status}`);
  return json;
}
const admin = (path, o = {}) => api(path, { ...o, headers: { "x-admin-key": settings.adminKey } });

/** A command straight to the charger, for settings the console has no button for. */
async function command(action, payload) {
  const res = await fetch(`http://${LOCAL}:${PORT.ocpp}/commands`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-gateway-key": settings.gatewayKey },
    body: JSON.stringify({ chargePointId: CP, action, payload }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.message ?? `HTTP ${res.status}`);
  return json;
}

const RECOMMENDED = [
  ["MeterValueSampleInterval", "30"],
  ["MeterValuesSampledData", "Energy.Active.Import.Register,Power.Active.Import"],
  ["StopTransactionOnEVSideDisconnect", "true"],
  ["ConnectionTimeOut", "45"],
  ["LocalAuthorizeOffline", "false"],
  ["AllowOfflineTxForUnknownId", "false"],
];

/** First run: one station with one 22 kW AC charger, and an admin for the console. No sample chargers. */
async function firstRun(databaseUrl) {
  if (settings.siteId) return;
  const { PrismaClient } = require("@prisma/client");
  const { hashPassword, randomPassword } = require("./api/dist/common/password.js");
  const db = new PrismaClient({ datasourceUrl: databaseUrl });
  try {
    const org = { id: "org-evgo", name: "EVGO", kinds: ["PLATFORM", "CPO", "BUS_OPERATOR"] };
    await db.organisation.upsert({ where: { id: org.id }, create: org, update: {} });
    settings.consoleEmail = "admin@evgo.local";
    settings.consolePassword = randomPassword(12);
    const login = { passwordHash: hashPassword(settings.consolePassword), mustChangePassword: false };
    await db.operatorUser.upsert({
      where: { email: settings.consoleEmail },
      create: { email: settings.consoleEmail, name: "Test Admin", role: "admin", orgId: org.id, ...login },
      update: login,
    });
  } finally {
    await db.$disconnect();
  }
  const existing = (await admin("/admin/stations")).find((s) => s.chargers.some((c) => c.chargePointId === CP));
  if (existing) {
    // An earlier first run was interrupted: keep the station, make a password we know.
    settings.chargerPassword = (await admin(`/admin/chargers/${CP}/password`, { method: "POST" })).password;
    settings.siteId = existing.id;
  } else {
    const site = await admin("/admin/stations", { method: "POST", body: { name: "EVGO test bay", city: "Guntur", lat: 16.3067, lng: 80.4365, orgId: "org-evgo" } });
    const added = await admin(`/admin/stations/${site.id}/chargers`, {
      method: "POST",
      body: { chargePointId: CP, connectors: [{ type: "TYPE2", powerKw: 22, pricePerKwhInr: 18, segments: ["4W"] }] },
    });
    settings.chargerPassword = added.connection.password;
    settings.siteId = site.id;
  }
  save();
}

// ---------- The customer app, for phones on the same Wi-Fi ----------

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".wasm": "application/wasm", ".png": "image/png", ".svg": "image/svg+xml", ".otf": "font/otf", ".ttf": "font/ttf", ".css": "text/css" };

const appServer = http.createServer((req, res) => {
  const path = (req.url ?? "/").split("?")[0];
  if (path.startsWith("/v1/")) {
    // Only what the app uses: the operator and charger-server parts stay on this computer.
    if (/^\/v1\/+(admin|internal)(\/|$)/i.test(decodeSafe(path)) || path.includes("%")) return void res.writeHead(404).end();
    const up = http.request({ host: LOCAL, port: PORT.api, path: req.url, method: req.method, headers: { ...req.headers, host: `${LOCAL}:${PORT.api}` } }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on("error", () => res.writeHead(502, { "content-type": "application/json" }).end('{"message":"The server is not running"}'));
    return void req.pipe(up);
  }
  const base = join(root, "app") + sep;
  let file = normalize(join(base, decodeSafe(path)));
  if (!file.startsWith(base) || !extname(file) || !existsSync(file)) file = join(base, "index.html");
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-cache" });
  createReadStream(file).pipe(res);
});
function decodeSafe(p) {
  try {
    return decodeURIComponent(p);
  } catch {
    return "/";
  }
}

// ---------- The test page, on this computer only ----------

let practice; // the virtual charger, for a dry run without hardware

async function status() {
  const addresses = lanAddresses();
  const ip = addresses[0]?.address ?? null;
  const site = await admin(`/admin/stations/${settings.siteId}`).catch(() => null);
  const charger = site?.chargers.find((c) => c.chargePointId === CP) ?? null;
  const appUrl = ip ? `http://${ip}:${PORT.app}` : null;
  return {
    addresses: addresses.map(({ name, address }) => ({ name, address })),
    charger,
    login: ip ? { url: `ws://${ip}:${PORT.ocpp}/ocpp/${CP}`, urlWithoutId: `ws://${ip}:${PORT.ocpp}/ocpp`, id: CP, password: settings.chargerPassword } : null,
    app: appUrl && { url: appUrl, qr: await QRCode.toDataURL(appUrl, { margin: 1, width: 220 }) },
    console: { url: `http://localhost:${PORT.console}/stations/${settings.siteId}`, email: settings.consoleEmail, password: settings.consolePassword },
    practice: practice ? { online: practice.online, plugged: practice.plugs[0].cable, charging: !!practice.plugs[0].session, meterWh: practice.plugs[0].meterWh } : null,
    logFile: ocppLog,
  };
}

async function startPractice() {
  if (practice) return;
  const s = await status();
  if (s.charger?.online) throw new Error("The real charger is connected. Disconnect it before using the practice charger.");
  practice = new VirtualCharger({ url: `ws://${LOCAL}:${PORT.ocpp}/ocpp/${CP}`, password: settings.chargerPassword, powerKw: 22, vendor: "PRACTICE", model: "Virtual AC-22", heartbeatSec: 30 });
  if (!(await practice.connect())) {
    practice = undefined;
    throw new Error("The practice charger was refused");
  }
}

const actions = {
  "practice-on": startPractice,
  "practice-off": async () => {
    practice?.close();
    practice = undefined;
  },
  "practice-plug": async () => practice?.plugIn(),
  "practice-unplug": async () => practice?.unplug(),
  "apply-settings": async () => {
    const results = [];
    for (const [key, value] of RECOMMENDED) {
      let answer;
      try {
        answer = (await command("ChangeConfiguration", { key, value })).status;
      } catch (e) {
        answer = e.message;
      }
      results.push({ key, value, answer });
    }
    return { results };
  },
  "read-settings": async () => command("GetConfiguration", {}),
};

const benchServer = http.createServer(async (req, res) => {
  const json = (code, body) => res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(body));
  // Only pages opened on this computer: a website cannot reach in through the browser.
  if (![`localhost:${PORT.bench}`, `${LOCAL}:${PORT.bench}`].includes(req.headers.host ?? "")) return json(403, {});
  const url = new URL(req.url ?? "/", "http://localhost");
  try {
    if (req.method === "POST" && url.pathname.startsWith("/do/")) {
      const act = actions[url.pathname.slice(4)];
      if (!act || req.headers["x-evgo"] !== "1") return json(404, {});
      return json(200, (await act()) ?? { ok: true });
    }
    if (url.pathname === "/status") return json(200, await status());
    if (url.pathname === "/frames") return json(200, frames.filter((f) => f.n > Number(url.searchParams.get("after") ?? 0)));
    if (url.pathname === "/") return void res.writeHead(200, { "content-type": TYPES[".html"] }).end(readFileSync(join(root, "bench.html")));
    json(404, {});
  } catch (e) {
    json(500, { message: e.message });
  }
});

const listen = (server, port, host) => new Promise((ok, bad) => server.once("error", bad).listen(port, host, ok));

// ---------- Start ----------

async function main() {
  say("\nEVGO local test. Starting, please wait...\n");
  await stopDatabase(); // left over if the window was closed without stopping
  for (const [k, what] of [["app", "app"], ["api", "server"], ["console", "console"], ["bench", "test page"], ["ocpp", "charger connection"], ["db", "database"]]) await assertFree(PORT[k], what);

  await startDatabase();
  say("  Database      ready");

  const databaseUrl = `postgresql://evgo:${settings.dbPassword}@${LOCAL}:${PORT.db}/evgo`;
  const prisma = (...args) => {
    try {
      appendFileSync(serverLog, execFileSync(process.execPath, [require.resolve("prisma/build/index.js"), ...args, "--schema", join(root, "api", "prisma", "schema.prisma")], { cwd: root, env: { ...process.env, DATABASE_URL: databaseUrl }, stdio: ["ignore", "pipe", "pipe"] }));
    } catch (e) {
      appendFileSync(serverLog, `${e.stdout ?? ""}${e.stderr ?? ""}`);
      throw new Error(`Preparing the database failed. Details: ${serverLog}`);
    }
  };
  if (!settings.clientReady || !existsSync(join(root, "node_modules", ".prisma", "client", "schema.prisma"))) {
    prisma("generate");
    settings.clientReady = true;
    save();
  }
  prisma("migrate", "deploy");

  const ip = lanAddresses()[0]?.address;
  const env = {
    NODE_ENV: "development",
    DATABASE_URL: databaseUrl,
    JWT_SECRET: settings.jwtSecret,
    ADMIN_API_KEY: settings.adminKey,
    GATEWAY_API_KEY: settings.gatewayKey,
    OTP_DEV_ECHO: "true",
    PAYMENT_GATEWAY: "mock",
    CHARGER_CONTROL: "gateway",
    OCPP_GATEWAY_URL: `http://${LOCAL}:${PORT.ocpp}`,
    OCPP_PUBLIC_URL: `ws://${ip ?? "localhost"}:${PORT.ocpp}/ocpp`,
  };
  run("api", ["dist/main.js"], { ...env, PORT: String(PORT.api), HOST: LOCAL });
  await waitFor("server", `http://${LOCAL}:${PORT.api}/v1/health`);
  await firstRun(databaseUrl);
  // Nothing is connected yet, whatever the last run ended with.
  await api("/internal/ocpp/events", { method: "POST", headers: { "x-gateway-key": settings.gatewayKey }, body: { type: "charger.disconnected", chargePointId: CP } });
  say("  Server        ready");

  run("gateway", ["dist/index.js"], { ...env, PORT: String(PORT.ocpp), CORE_API_URL: `http://${LOCAL}:${PORT.api}/v1`, HEARTBEAT_INTERVAL_SEC: "60", OCPP_LOG: "1" }, onGatewayLine);
  await waitFor("charger connection", `http://${LOCAL}:${PORT.ocpp}/`);
  say("  OCPP          ready");

  run("console", [require.resolve("next/dist/bin/next"), "start", "-H", LOCAL, "-p", String(PORT.console)], {
    NODE_ENV: "production",
    EVGO_API_URL: `http://${LOCAL}:${PORT.api}/v1`,
    CONSOLE_LOCAL_HTTP: "1",
    NEXT_TELEMETRY_DISABLED: "1",
  });
  await waitFor("console", `http://${LOCAL}:${PORT.console}/login`);
  say("  Console       ready");

  await listen(appServer, PORT.app, "0.0.0.0");
  await listen(benchServer, PORT.bench, LOCAL);
  // The practice charger delivers a minute's energy every 5 seconds.
  setInterval(() => practice?.deliver(367), 5000);

  const page = `http://localhost:${PORT.bench}`;
  say(`  App           ready\n\nOpen this page on this computer:  ${page}\n\nKeep this window open while testing. Press Ctrl+C to stop.\n`);
  if (selfTest) return void (await check(page));
  const opener = { win32: ["cmd", ["/c", "start", "", page]], darwin: ["open", [page]] }[process.platform] ?? ["xdg-open", [page]];
  spawn(opener[0], opener[1], { stdio: "ignore", detached: true, windowsHide: true }).on("error", () => undefined).unref();
}

// ---------- Self-test: one paid session with the practice charger, through the app's own address ----------

async function check(page) {
  const must = (ok, what) => {
    if (!ok) throw new Error(`Self-test failed: ${what}`);
    say(`  PASS  ${what}`);
  };
  const appBase = `http://localhost:${PORT.app}`;
  const call = async (path, body, token) => {
    const r = await fetch(`${appBase}/v1${path}`, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const press = (name) => fetch(`${page}/do/${name}`, { method: "POST", headers: { "x-evgo": "1" } }).then((r) => r.json());
  must((await (await fetch(appBase)).text()).includes("flutter"), "the app page opens");
  must((await fetch(page)).ok, "the test page opens");
  must((await fetch(`${appBase}/v1/admin/stations`)).status === 404, "operator functions are not reachable from the network");
  must(!!(await status()).login?.password, "charger settings are shown");
  await press("practice-on");
  const plugIs = async (want) => {
    for (let i = 0; i < 100; i++) {
      const { charger } = await status();
      if (charger?.online && charger.connectors[0].status === want) return true;
      await sleep(100);
    }
    return false;
  };
  must(await plugIs("Available"), "the practice charger is online");
  await press("practice-plug");
  must(await plugIs("Preparing"), "the cable shows as plugged in");
  const phone = "98" + String(Date.now()).slice(-8);
  const { devCode } = (await call("/auth/otp/request", { phone })).body;
  const { accessToken: t } = (await call("/auth/otp/verify", { phone, code: devCode })).body;
  const { topUpId } = (await call("/wallet/topups", { amountPaise: 50_000 }, t)).body;
  await call(`/wallet/topups/${topUpId}/mock-confirm`, {}, t);
  const s = await call("/charging/sessions", { chargePointId: CP, connectorId: 1 }, t);
  must(s.status === 201, "charging starts from the app");
  practice.deliver(2000);
  const before = practice.plugs[0].session.meterStart;
  const done = (await call(`/charging/sessions/${s.body.id}/stop`, {}, t)).body;
  const wh = practice.plugs[0].meterWh - before;
  must(done.status === "STOPPED" && done.costPaise === Math.ceil(wh * 1.8), `the bill is right (${wh / 1000} kWh, ₹${done.costPaise / 100})`);
  must((await call(`/chargers/${CP}`)).body.pricePerKwhInr === 18, "the price reads back as ₹18");
  must(frames.some((f) => f.raw.includes("StopTransaction")), "OCPP messages are recorded");
  await press("practice-off");
  say("\nSelf-test passed.");
  await shutdown(0);
}

main().catch((e) => {
  console.error(`\n${e.message}\n`);
  void shutdown(1);
});
