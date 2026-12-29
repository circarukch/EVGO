import { Contact, Legal } from "../legal";

export const metadata = { title: "Refunds and cancellations | EVGO" };
export const dynamic = "force-dynamic";

export default function Refunds() {
  return (
    <Legal title="Refunds and cancellations" updated="29 December 2026">
      <h2>Before charging starts</h2>
      <p>You can cancel at any time before charging starts. If your bank already held money, we release all of it.</p>
      <h2>If the charger does not start</h2>
      <p>You pay nothing. We release the held amount straight away. Your bank decides how soon you see it in your account.</p>
      <h2>After charging</h2>
      <p>You pay only for the energy the charger measured, and the rest of the held amount is released. You can stop at any time in the app.</p>
      <h2>If a bill looks wrong</h2>
      <p>Contact us with the receipt number from the app. If you paid too much, we return the difference to the account you paid from.</p>
      <h2>Charger purchases</h2>
      <p>The app takes no payment for chargers. Cancellation and warranty terms are in the quotation and invoice you agree to.</p>
      <h2>Contact</h2>
      <Contact />
    </Legal>
  );
}
