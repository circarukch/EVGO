import { company } from "../../lib/site";
import { Contact } from "../legal";

export const metadata = { title: "Help and contact | EVGO" };
export const dynamic = "force-dynamic";

export default function Support() {
  return (
    <main className="legal">
      <h1>Help and contact</h1>
      <Contact />
      <p>
        {company.name}, {company.address}
      </p>
      <h2>The charger does not start</h2>
      <p>
        Check that the plug is pushed fully into your vehicle, then try again. If it still does not start you pay nothing, and any held money is released.
      </p>
      <h2>Money is still held after charging</h2>
      <p>We release what you did not use as soon as charging stops. Your bank can take longer to show it. Contact us with your receipt number if it stays.</p>
      <h2>The camera does not read the QR code</h2>
      <p>Type the code printed under it. It looks like GNT-HUB-01-1.</p>
      <h2>I want to delete my account</h2>
      <p>
        See <a href="/delete-account">how to delete your account</a>.
      </p>
    </main>
  );
}
