import { adminFetch, orNull } from "../../lib/api";
import { retryPayments } from "./actions";

export const dynamic = "force-dynamic";

type Problems = {
  charging: { id: string; status: "CAPTURE_FAILED" | "UNCOLLECTED"; owedPaise: number; holdEndsAt: string; createdAt: string; chargePointId: string | null; gatewayRef: string | null }[];
  refunds: { id: string; amountPaise: number; method: string; status: string; lastError: string | null; createdAt: string }[];
};

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`;
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<{ retried?: string; failed?: string }> }) {
  const { retried, failed } = await searchParams;
  const res = await adminFetch("/admin/payments/problems").catch(orNull);
  if (!res?.ok) return <p className="error">Could not reach the EVGO API.</p>;
  const { charging, refunds }: Problems = await res.json();
  return (
    <main>
      <h1>Payments to check</h1>
      <p>Payments and refunds that did not finish. The server tries them again every minute; you can also try now.</p>
      {retried && <p className="notice">Tried again. Anything still listed did not go through.</p>}
      {failed && <p className="error">Could not try again. Please check the server.</p>}
      <form action={retryPayments}><button type="submit">Try again now</button></form>

      <h2>Charging payments</h2>
      {charging.length === 0 ? <p className="hint">Nothing to check.</p> : (
        <table className="wide">
          <thead><tr><th align="left">When</th><th align="left">Charger</th><th align="left">Owed</th><th align="left">Status</th><th align="left">Cashfree order</th></tr></thead>
          <tbody>
            {charging.map((c) => (
              <tr key={c.id}>
                <td className="hint">{when(c.createdAt)}</td>
                <td>{c.chargePointId ?? <span className="hint">Never started</span>}</td>
                <td>{c.owedPaise > 0 ? rupees(c.owedPaise) : <span className="hint">Nothing, hold being released</span>}</td>
                <td>{c.status === "UNCOLLECTED" ? "Not collected: the bank's hold has ended" : `Trying again until ${when(c.holdEndsAt)}`}</td>
                <td className="hint">{c.gatewayRef}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h2>Refunds</h2>
      {refunds.length === 0 ? <p className="hint">Nothing to check.</p> : (
        <table className="wide">
          <thead><tr><th align="left">When</th><th align="left">Amount</th><th align="left">To</th><th align="left">Status</th></tr></thead>
          <tbody>
            {refunds.map((r) => (
              <tr key={r.id}>
                <td className="hint">{when(r.createdAt)}</td>
                <td>{rupees(r.amountPaise)}</td>
                <td>{r.method}</td>
                <td>{r.status === "FAILED" ? "Refused by the bank: contact Cashfree" : "On its way"}{r.lastError && <div className="hint">{r.lastError}</div>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}
