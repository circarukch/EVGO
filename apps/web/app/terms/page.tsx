import { company } from "../../lib/site";
import { Contact, Legal } from "../legal";

export const metadata = { title: "Terms of use | EVGO" };
export const dynamic = "force-dynamic";

export default function Terms() {
  return (
    <Legal title="Terms of use" updated="29 December 2026">
      <p>These terms apply when you use the EVGO app, website and charging stations run by {company.name}.</p>

      <h2>Your account</h2>
      <p>You need an Indian mobile number and must be 18 or older. Keep your login code to yourself. EVGO never asks for it by phone.</p>

      <h2>Charging and paying</h2>
      <ul>
        <li>The price per kWh is shown before you start and includes GST.</li>
        <li>You choose an amount, and your bank holds it when you approve in your UPI app. It is not taken yet.</li>
        <li>When charging stops you pay for the energy the charger measured. The rest of the held amount is released to your bank.</li>
        <li>Charging stops by itself when its cost reaches the amount you chose.</li>
        <li>If the charger loses its connection for a long time, we close the session and bill only the last reading we received.</li>
      </ul>
      <p>
        See also <a href="/refunds">refunds and cancellations</a>.
      </p>

      <h2>Using a charger safely</h2>
      <ul>
        <li>Use a cable and plug that fit your vehicle, and follow the instructions on the charger.</li>
        <li>Do not use a charger that looks damaged. Tell us instead.</li>
        <li>Move your vehicle when charging is done, so others can charge.</li>
      </ul>

      <h2>Asking for a charger quote</h2>
      <p>
        Prices for chargers in the app are a guide. Sending a request is free and does not commit you. A sale happens only through a written quotation and
        invoice that both sides agree to.
      </p>

      <h2>Availability</h2>
      <p>
        We work to keep chargers running, but a charger can be busy, offline or out of service, and your vehicle decides how fast it charges. Nothing here
        limits rights you have under consumer law.
      </p>

      <h2>Law and disputes</h2>
      <p>Indian law applies. Courts in Vijayawada, Andhra Pradesh have jurisdiction, without limiting where consumer law lets you complain.</p>

      <h2>Contact</h2>
      <Contact />
      <p>
        {company.name}, {company.address}
      </p>
    </Legal>
  );
}
