import { company } from "../../lib/site";
import { Contact, Legal } from "../legal";

export const metadata = { title: "Privacy policy | EVGO" };
export const dynamic = "force-dynamic";

export default function Privacy() {
  return (
    <Legal title="Privacy policy" updated="29 December 2026">
      <p>
        This page explains what {company.name} (“EVGO”, “we”) collects when you use the EVGO app and website, why, and what you can do about it.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li>
          <b>Your mobile number</b>, to log you in with a code and to recognise your account.
        </li>
        <li>
          <b>Your charging history</b>: charger, times, energy and cost, to bill you and show you your receipts.
        </li>
        <li>
          <b>Payment records</b>: amounts held, taken and released, and the reference from the payment company. We never see your UPI PIN or your bank
          password.
        </li>
        <li>
          <b>Quote requests</b>: the name, phone number, city, type of site and notes you send when you ask about buying a charger.
        </li>
        <li>
          <b>Technical records</b>: your network address, in a scrambled form when you ask for a login code, to stop misuse.
        </li>
      </ul>
      <p>
        The app uses the camera only to read the QR code on a charger. The picture stays on your phone. We do not collect your location, we do not track you
        across other apps, and we show no advertising.
      </p>

      <h2>Who else handles it</h2>
      <ul>
        <li>Cashfree Payments, to hold, take and return money through UPI.</li>
        <li>MSG91, to send login codes by SMS.</li>
        <li>Our hosting company, which stores the data for us.</li>
        <li>The map company named on the map, which receives your network address when the app loads map pictures.</li>
        <li>The owner of the charging station, who sees sessions at their chargers.</li>
        <li>Authorities, when the law requires it.</li>
      </ul>
      <p>We do not sell your data.</p>

      <h2>How long we keep it</h2>
      <p>
        We keep your account until you delete it. Bills and payment records stay after that, without your name or number, for as long as tax law requires.
      </p>

      <h2>Your choices</h2>
      <ul>
        <li>See your charging history and receipts in the app under Account, Recent activity.</li>
        <li>
          Delete your account in the app, or see <a href="/delete-account">how to delete it</a>.
        </li>
        <li>Ask us for a copy of your data, to correct it, or to stop using it. You can also name someone to act for you if you die or cannot act yourself.</li>
        <li>Complain to us first. If we do not settle it, you can complain to the Data Protection Board of India.</li>
      </ul>

      <h2>Children</h2>
      <p>The app is for people aged 18 and over.</p>

      <h2>Contact for privacy questions and complaints</h2>
      <Contact />
      <p>
        {company.name}, {company.address}
      </p>
    </Legal>
  );
}
