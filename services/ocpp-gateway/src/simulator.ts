// OCPP 1.6J charge point simulator for local development. Stays connected like a real charger and obeys
// commands from the console and the app. Defaults to a 22 kW AC charger with one plug.
//
// Usage:
//   pnpm simulate ws://localhost:9000/ocpp/GNT-HUB-03 --password <from the console> --connectors 2 --kw 60 --model DC-60
//   pnpm simulate ws://localhost:9000/ocpp/SIM-001            (gateway without logins)
//
// While it runs, type:  plug 1 | unplug 1 | fault 1 | clear 1 | offline | online
import { createInterface } from "node:readline";
import { VirtualCharger } from "./virtual-charger.js";

const args = process.argv.slice(2);
const flag = (name: string, fallback?: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const powerKw = Number(flag("kw", "22"));
const log = (line: string) => console.log(new Date().toISOString().slice(11, 19), line);

const charger = new VirtualCharger({
  url: args.find((a) => /^wss?:\/\//.test(a)) ?? "ws://localhost:9000/ocpp/SIM-001",
  password: flag("password", process.env.CHARGER_PASSWORD),
  connectors: Number(flag("connectors", "1")),
  powerKw,
  vendor: flag("vendor", "EVGO-Sim"),
  model: flag("model", "AC-22"),
  heartbeatSec: flag("heartbeat") ? Number(flag("heartbeat")) : undefined,
  log,
});

if (!(await charger.connect()) && charger.refusedWith) process.exit(1);
// Cables start plugged in, so a start from the app or console charges straight away.
for (const p of charger.plugs) charger.plugIn(p.id);
// Every 10 s, add what the charger delivers in a minute (a sped-up session, easier to watch).
setInterval(() => {
  for (const p of charger.plugs) charger.deliver(Math.round((powerKw * 1000) / 60), p.id);
}, 10_000);

createInterface({ input: process.stdin }).on("line", (line) => {
  const [cmd, n = "1"] = line.trim().split(/\s+/);
  const plug = Number(n);
  const run: Record<string, () => unknown> = {
    plug: () => charger.plugIn(plug),
    unplug: () => charger.unplug(plug),
    fault: () => charger.emergencyStop(plug),
    clear: () => charger.clearFault(plug),
    offline: () => charger.cutNetwork(),
    online: () => charger.restoreNetwork(),
  };
  if (run[cmd] && charger.plugs[plug - 1]) run[cmd]();
  else if (cmd) log("commands: plug N, unplug N, fault N, clear N, offline, online");
});

process.on("SIGINT", () => {
  charger.close();
  setTimeout(() => process.exit(0), 200);
});
