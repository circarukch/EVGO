// Customer website: where to charge, what it costs, and bus departures once buses are switched on.
import { appConfig, get } from "../lib/site";

export const dynamic = "force-dynamic";

type Connector = { id: number; type: string; powerKw: number; status: string };
type Charger = { id: string; connectors: Connector[]; pricePerKwhInr: number | null; place: { id: string; name: string; city: string } };
type Trip = { id: string; operator: string; departs: string; arrives: string; departsAt: string; busType: string; seatsLeft: number; fareInr: number };

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

function stations(chargers: Charger[]) {
  const by = new Map<string, { id: string; name: string; city: string; plugs: Connector[]; from: number | null }>();
  for (const c of chargers) {
    const s = by.get(c.place.id) ?? { ...c.place, plugs: [], from: null };
    s.plugs.push(...c.connectors);
    if (c.pricePerKwhInr != null) s.from = s.from == null ? c.pricePerKwhInr : Math.min(s.from, c.pricePerKwhInr);
    by.set(c.place.id, s);
  }
  return [...by.values()].sort((a, b) => a.city.localeCompare(b.city) || a.name.localeCompare(b.name));
}

export default async function Home() {
  const [{ features }, chargers] = await Promise.all([appConfig(), get<Charger[]>("/chargers")]);
  const trips = features.bus ? await get<Trip[]>("/trips?from=Guntur&to=Hyderabad") : null;
  const list = stations(chargers ?? []);
  return (
    <main>
      <h1>Charge your EV and pay by UPI</h1>
      <p className="lead">Scan the charger in the EVGO app, choose an amount, and pay only for the energy you use.</p>

      <h2>Charging stations</h2>
      {chargers === null ? (
        <p>The station list is unavailable right now.</p>
      ) : list.length === 0 ? (
        <p>Our first stations are opening soon.</p>
      ) : (
        <ul className="list">
          {list.map((s) => (
            <li key={s.id}>
              <div>
                <div className="strong">{s.name}</div>
                <div className="meta">
                  {s.city} · {s.plugs.length} {s.plugs.length === 1 ? "plug" : "plugs"} · up to {Math.max(...s.plugs.map((p) => p.powerKw))} kW ·{" "}
                  <span className="charge">{s.plugs.filter((p) => p.status === "Available").length} free now</span>
                </div>
              </div>
              {s.from != null && <div className="price">from ₹{s.from}/kWh</div>}
            </li>
          ))}
        </ul>
      )}

      <h2>Want your own charger?</h2>
      <p>
        AC and DC chargers for homes, buildings, businesses and fleets, with installation. Ask for a quote in the app, or <a href="/support">contact us</a>.
      </p>

      {trips && trips.length > 0 && (
        <>
          <h2>Guntur to Hyderabad by electric bus</h2>
          <ul className="list">
            {trips.slice(0, 12).map((t) => (
              <li key={t.id}>
                <div>
                  <div className="strong">
                    {day(t.departsAt)}, {t.departs} to {t.arrives}
                  </div>
                  <div className="meta">
                    {t.busType} · {t.operator} · {t.seatsLeft} seats left
                  </div>
                </div>
                <div className="price">₹{t.fareInr}</div>
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}
