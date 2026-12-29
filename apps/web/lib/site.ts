export const API = process.env.EVGO_API_URL ?? "http://localhost:3001/v1";

/** Registered details of the company behind the app. */
export const company = {
  name: "EVGO Private Limited",
  address: "38-3-11, Indraneela, Punnammathota, MG Road, Vijayawada 520010, Andhra Pradesh",
};

/** The legal pages carry a "draft" note until a lawyer has approved them and LEGAL_REVIEWED=true is set. */
export const legalReviewed = () => process.env.LEGAL_REVIEWED === "true";

export async function get<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${API}${path}`, { cache: "no-store" });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

export type AppConfig = {
  features: { bus: boolean; wallet: boolean };
  support: { phone: string; email: string; hours: string };
};

/** The same settings the app reads, so the website and the app always agree. */
export async function appConfig(): Promise<AppConfig> {
  return (await get<AppConfig>("/app-config")) ?? { features: { bus: false, wallet: false }, support: { phone: "", email: "", hours: "" } };
}
