import type { ReactNode } from "react";
import { company } from "../lib/site";
import "./globals.css";

export const metadata = {
  title: "EVGO: EV charging, paid by UPI",
  description: "Find an EVGO charger, scan, and pay by UPI only for the energy you use.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header>
          <div className="bar">
            <a href="/">
              <img src="/evgo-logo.png" alt="EVGO" width={126} height={36} />
            </a>
            <span>EV charging and chargers</span>
          </div>
        </header>
        {children}
        <footer>
          <nav>
            <a href="/support">Help and contact</a>
            <a href="/privacy">Privacy</a>
            <a href="/terms">Terms</a>
            <a href="/refunds">Refunds</a>
            <a href="/delete-account">Delete account</a>
          </nav>
          <p>
            © {company.name}, {company.address}
          </p>
        </footer>
      </body>
    </html>
  );
}
