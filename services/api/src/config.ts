const env = process.env.NODE_ENV ?? "development";

function jwtSecret(): string {
  const s = process.env.JWT_SECRET;
  if (s) return s;
  if (env === "production") throw new Error("JWT_SECRET must be set in production");
  return "dev-only-insecure-secret";
}

function adminApiKey(): string {
  const k = process.env.ADMIN_API_KEY;
  if (k) return k;
  if (env === "production") throw new Error("ADMIN_API_KEY must be set in production");
  return "dev-admin-key";
}

/** "gateway": real chargers over OCPP. "simulated" (default in dev, tests and the demo): no charger needed; never in production. */
function chargerControl(): "simulated" | "gateway" {
  const v = process.env.CHARGER_CONTROL ?? (env === "production" ? "gateway" : "simulated");
  if (v === "simulated" && env === "production") throw new Error("Simulated chargers cannot run in production");
  return v === "simulated" ? "simulated" : "gateway";
}

type SmsConfig =
  | { kind: "console" }
  | { kind: "none" }
  | { kind: "msg91"; authKey: string; templateId: string; codeVariable: string };

/** Login codes: printed in the log in development, sent by MSG91 once its keys are set, otherwise refused. */
function sms(): SmsConfig {
  const v = process.env.SMS_PROVIDER ?? (env === "production" ? "msg91" : "console");
  if (v === "console") {
    if (env === "production") throw new Error("Login codes cannot go to the log in production");
    return { kind: "console" };
  }
  const authKey = process.env.MSG91_AUTH_KEY;
  const templateId = process.env.MSG91_TEMPLATE_ID;
  if (v !== "msg91" || !authKey || !templateId) return { kind: "none" };
  return { kind: "msg91", authKey, templateId, codeVariable: process.env.MSG91_CODE_VARIABLE ?? "OTP" };
}

/** One number that logs in with a fixed code and gets no SMS, so Apple and Google can review the app. */
function reviewLogin(): { phone: string; code: string } | null {
  const phone = process.env.REVIEW_LOGIN_PHONE;
  const code = process.env.REVIEW_LOGIN_CODE;
  if (!phone && !code) return null;
  if (!/^[6-9]\d{9}$/.test(phone ?? "") || !/^\d{6}$/.test(code ?? "")) throw new Error("REVIEW_LOGIN_PHONE needs 10 digits and REVIEW_LOGIN_CODE 6 digits");
  return { phone: `+91${phone}`, code: code! };
}

/** On in development; in production each part of the app is off until it is switched on. */
const feature = (name: string) => (process.env[name] ?? (env === "production" ? "false" : "true")) === "true";

type PaymentGatewayConfig =
  | { kind: "mock" }
  | { kind: "none" }
  | { kind: "cashfree"; appId: string; secretKey: string; baseUrl: string; apiVersion: string; notifyUrl?: string };

/** "mock" outside production; Cashfree once its keys are set; otherwise online payments are off. */
function paymentGateway(): PaymentGatewayConfig {
  const v = process.env.PAYMENT_GATEWAY ?? (env === "production" ? "cashfree" : "mock");
  if (v === "mock") {
    if (env === "production") throw new Error("The mock payment gateway cannot run in production");
    return { kind: "mock" };
  }
  if (v === "cashfree") {
    const appId = process.env.CASHFREE_APP_ID;
    const secretKey = process.env.CASHFREE_SECRET_KEY;
    if (!appId || !secretKey) return { kind: "none" };
    return {
      kind: "cashfree",
      appId,
      secretKey,
      baseUrl: process.env.CASHFREE_BASE_URL ?? (env === "production" ? "https://api.cashfree.com" : "https://sandbox.cashfree.com"),
      apiVersion: process.env.CASHFREE_API_VERSION ?? "2025-01-01",
      // Where Cashfree sends payment and refund webhooks, e.g. https://api.evgo.earth/v1/payments/cashfree/webhook
      notifyUrl: process.env.CASHFREE_NOTIFY_URL,
    };
  }
  return { kind: "none" };
}

function gatewayApiKey(): string {
  const k = process.env.GATEWAY_API_KEY;
  if (k) return k;
  if (env === "production") throw new Error("GATEWAY_API_KEY must be set in production");
  return "dev-gateway-key";
}

export const config = {
  env,
  jwtSecret: jwtSecret(),
  adminApiKey: adminApiKey(),
  /** Return the OTP in the API response so the apps can log in without SMS. Never in production. */
  otpDevEcho: process.env.OTP_DEV_ECHO === "true" && env !== "production",
  /** Allow the mock payment gateway endpoint. Never in production. */
  mockPayments: env !== "production",
  otpTtlSec: 300,
  otpMaxAttempts: 5,
  otpResendSec: 30,
  otpMaxPerHour: 5,
  /** Codes one network address may ask for in an hour. Mobile networks share addresses, so not too low. */
  otpMaxPerSenderHour: Number(process.env.OTP_MAX_PER_SENDER_HOUR ?? 30),
  /** Codes sent to everyone in a day: a ceiling on the SMS bill. */
  otpMaxPerDay: Number(process.env.OTP_MAX_PER_DAY ?? 2000),
  sms: sms(),
  reviewLogin: reviewLogin(),
  /** Parts of the app that can be switched on without a new app version. */
  features: { bus: feature("FEATURE_BUS"), wallet: feature("FEATURE_WALLET") },
  /** Shown in the app. Blank ones are hidden. */
  support: { phone: process.env.SUPPORT_PHONE ?? "", email: process.env.SUPPORT_EMAIL ?? "", hours: process.env.SUPPORT_HOURS ?? "" },
  /** The website holding /privacy, /terms and /delete-account. */
  websiteUrl: (process.env.WEBSITE_URL ?? "").replace(/\/$/, ""),
  map: {
    tileUrl: process.env.MAP_TILE_URL ?? "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution: process.env.MAP_ATTRIBUTION ?? "OpenStreetMap contributors",
  },
  /** Websites allowed to call this API from a browser. The phone apps do not need this. */
  corsOrigins: process.env.CORS_ORIGINS ? process.env.CORS_ORIGINS.split(",").map((o) => o.trim()) : env === "production" ? [] : true,
  /** How many reverse proxies stand in front, so the caller's own address is read correctly. */
  trustProxy: Number(process.env.TRUST_PROXY ?? 0),
  /** How often unfinished payments and sessions are checked. 0 turns it off. */
  sweepEverySec: Number(process.env.SWEEP_EVERY_SEC ?? (env === "test" ? 0 : 60)),
  /** A session whose charger has been silent this long is closed and billed at its last meter reading. */
  offlineCloseMinutes: Number(process.env.OFFLINE_CLOSE_MINUTES ?? 60),
  seatHoldMinutes: 10,
  maxSeatsPerBooking: 6,
  chargerControl: chargerControl(),
  /** How long a start waits for the driver to plug in and the charger to begin. Under the usual 60 s proxy limit. */
  chargerStartWaitMs: Number(process.env.CHARGER_START_WAIT_MS ?? 45_000),
  /** How long a stop waits for the charger's final meter reading. */
  chargerStopWaitMs: Number(process.env.CHARGER_STOP_WAIT_MS ?? 30_000),
  /** Simulated chargers run this many times faster than real time. */
  chargingSimSpeedup: Number(process.env.CHARGING_SIM_SPEEDUP ?? 1),
  /** Wallet balance needed to start a charging session (₹100). */
  chargingMinStartPaise: 10_000,
  /** Shared secret between this API and the OCPP gateway (both directions). */
  gatewayApiKey: gatewayApiKey(),
  /** Where the API sends commands for chargers (the gateway's control port). */
  ocppGatewayUrl: process.env.OCPP_GATEWAY_URL ?? "http://localhost:9000",
  /** The address installers type into the charger; the charge point ID is appended. */
  ocppPublicUrl: process.env.OCPP_PUBLIC_URL ?? (env === "production" ? "wss://ocpp.evgo.earth/ocpp" : "ws://localhost:9000/ocpp"),
  paymentGateway: paymentGateway(),
  /** Largest UPI block for one charging session (₹10,000, the usual UPI block limit). */
  upiBlockMaxPaise: 1_000_000,
  /** Minutes the customer has to approve a block in their UPI app. */
  upiApproveMinutes: 5,
  /** Hours a charging block stays valid if never captured (the bank releases it after). */
  upiBlockValidHours: 24,
  topUpMinPaise: 100, // ₹1
  topUpMaxPaise: 10_000_000, // ₹1,00,000, the usual limit for a full-KYC prepaid wallet
};
