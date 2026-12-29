import type { ReactNode } from "react";
import { appConfig, legalReviewed } from "../lib/site";

/** A legal page: heading, date, and a draft note until it is approved. */
export function Legal({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  return (
    <main className="legal">
      <h1>{title}</h1>
      {!legalReviewed() && <p className="draft">Draft. A lawyer still has to check this page, so it may change before launch.</p>}
      <p className="meta">Last updated {updated}</p>
      {children}
    </main>
  );
}

/** How to reach EVGO, from the server settings. */
export async function Contact() {
  const { support } = await appConfig();
  if (!support.phone && !support.email) return <p>Contact details are being added.</p>;
  return (
    <ul>
      {support.phone && (
        <li>
          Phone: <a href={`tel:${support.phone.replace(/\s/g, "")}`}>{support.phone}</a>
          {support.hours && `, ${support.hours}`}
        </li>
      )}
      {support.email && (
        <li>
          Email: <a href={`mailto:${support.email}`}>{support.email}</a>
        </li>
      )}
    </ul>
  );
}
