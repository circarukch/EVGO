import { Contact } from "../legal";

export const metadata = { title: "Delete your account | EVGO" };
export const dynamic = "force-dynamic";

export default function DeleteAccount() {
  return (
    <main className="legal">
      <h1>Delete your EVGO account</h1>
      <h2>In the app</h2>
      <ol>
        <li>Open the EVGO app and log in.</li>
        <li>Tap the account button at the top right.</li>
        <li>Tap “Delete my account” and confirm.</li>
      </ol>
      <p>It is deleted at once. If you are charging or a payment is still being settled, the app asks you to finish that first.</p>
      <h2>Without the app</h2>
      <p>Contact us from the mobile number of your account and ask us to delete it.</p>
      <Contact />
      <h2>What is deleted</h2>
      <p>Your mobile number, name, email address, saved vehicles and passengers, and the contact details in your quote requests.</p>
      <h2>What is kept</h2>
      <p>Bills and payment records, without your name or number, for as long as tax law requires.</p>
    </main>
  );
}
