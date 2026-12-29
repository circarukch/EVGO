import { INestApplication } from "@nestjs/common";
import request from "supertest";
import { Msg91SmsSender, NoSmsSender, SMS_SENDER, SmsSender } from "../src/auth/sms";
import { ChargingService } from "../src/charging/charging.service";
import { CHARGER_CONTROL, SimulatedChargerControl } from "../src/charging/charger-control";
import { PaymentRecoveryService } from "../src/charging/payment-recovery.service";
import { config } from "../src/config";
import { PAYMENT_GATEWAY } from "../src/payments/gateway";
import { MockPaymentGateway } from "../src/payments/mock.gateway";
import { createApp, db, login, newPhone, topUp } from "./helpers";

const ADMIN = { "x-admin-key": config.adminApiKey };
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);

describe("First launch", () => {
  let app: INestApplication;
  let sim: SimulatedChargerControl;
  let gateway: MockPaymentGateway;
  let recovery: PaymentRecoveryService;
  const saved = { ...config, features: { ...config.features } };
  beforeAll(async () => {
    app = await createApp();
    sim = app.get(CHARGER_CONTROL);
    gateway = app.get(PAYMENT_GATEWAY);
    recovery = app.get(PaymentRecoveryService);
  });
  afterEach(() => {
    Object.assign(config, saved, { features: { ...saved.features } });
    jest.restoreAllMocks();
  });
  afterAll(() => app.close());
  const http = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const hold = async (token: string, cp = "VJW-BNZ-01", plug = 1) =>
    (await request(http()).post("/v1/charging/upi-blocks").set(as(token)).send({ chargePointId: cp, connectorId: plug, amountPaise: 50_000 }).expect(201)).body.id as string;
  const approve = (token: string, id: string) => request(http()).post(`/v1/charging/upi-blocks/${id}/mock-approve`).set(as(token)).expect(201);
  const start = async (token: string, id: string) =>
    (await request(http()).post(`/v1/charging/upi-blocks/${id}/start`).set(as(token)).expect(201)).body.session.id as string;
  const blockRow = (id: string) => db(app).paymentBlock.findUniqueOrThrow({ where: { id } });

  describe("login codes", () => {
    it("limits codes per sender across different numbers", async () => {
      config.otpMaxPerSenderHour = (await db(app).otpChallenge.count()) + 1;
      await request(http()).post("/v1/auth/otp/request").send({ phone: newPhone() }).expect(200);
      await request(http()).post("/v1/auth/otp/request").send({ phone: newPhone() }).expect(429);
    });

    it("stops at the daily ceiling", async () => {
      config.otpMaxPerDay = 0;
      await request(http()).post("/v1/auth/otp/request").send({ phone: newPhone() }).expect(429);
    });

    it("refuses a login when no SMS can be sent, except for the store review number", async () => {
      const sender = app.get<SmsSender>(SMS_SENDER);
      Object.defineProperty(sender, "ready", { value: false, configurable: true });
      const send = jest.spyOn(sender, "sendLoginCode").mockImplementation(() => new NoSmsSender().sendLoginCode());
      const res = await request(http()).post("/v1/auth/otp/request").send({ phone: newPhone() }).expect(503);
      expect(res.body.message).toBe("Login by SMS is not switched on yet");
      const phone = newPhone();
      config.reviewLogin = { phone: `+91${phone}`, code: "424242" };
      await request(http()).post("/v1/auth/otp/request").send({ phone }).expect(200);
      expect(send).not.toHaveBeenCalled();
      await request(http()).post("/v1/auth/otp/verify").send({ phone, code: "424242" }).expect(200);
      Object.defineProperty(sender, "ready", { value: true, configurable: true });
    });

    it("sends MSG91 only the code, and treats an error answer with status 200 as a failure", async () => {
      const calls: { url: string; init: RequestInit }[] = [];
      let answer: object = { type: "success", message: "id" };
      const fetchFn = (async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return new Response(JSON.stringify(answer), { status: 200 });
      }) as unknown as typeof fetch;
      const sms = new Msg91SmsSender({ authKey: "k", templateId: "t", codeVariable: "OTP" }, fetchFn);
      await sms.sendLoginCode("+919876543210", "012345");
      expect(JSON.parse(String(calls[0].init.body))).toEqual({ template_id: "t", short_url: "0", recipients: [{ mobiles: "919876543210", OTP: "012345" }] });
      answer = { type: "error", message: "Invalid authkey" };
      await expect(sms.sendLoginCode("+919876543210", "012345")).rejects.toThrow("could not send");
    });

    it("allows only five guesses even when they arrive together", async () => {
      const phone = newPhone();
      const { devCode } = (await request(http()).post("/v1/auth/otp/request").send({ phone }).expect(200)).body;
      const wrong = devCode === "000000" ? "000001" : "000000";
      const res = await Promise.all(Array.from({ length: 10 }, () => request(http()).post("/v1/auth/otp/verify").send({ phone, code: wrong })));
      expect(res.filter((r) => r.body.message === "Wrong code")).toHaveLength(5);
      await request(http()).post("/v1/auth/otp/verify").send({ phone, code: devCode }).expect(401);
    });
  });

  describe("with bus and wallet switched off", () => {
    beforeEach(() => {
      config.features.bus = false;
      config.features.wallet = false;
    });

    it("tells the app what to show", async () => {
      const res = await request(http()).get("/v1/app-config").expect(200);
      expect(res.body.features).toEqual({ bus: false, wallet: false });
      expect(res.body.map.tileUrl).toContain("{z}");
    });

    it("refuses bus and wallet payments, and still charges by UPI", async () => {
      const token = await login(app);
      await request(http()).post("/v1/wallet/topups").set(as(token)).send({ amountPaise: 50_000 }).expect(404);
      await request(http()).post("/v1/charging/sessions").set(as(token)).send({ chargePointId: "VJW-BNZ-01", connectorId: 1 }).expect(404);
      await request(http()).post("/v1/bookings").set(as(token)).send({}).expect(404);
      expect((await request(http()).get("/v1/trips?from=Guntur&to=Hyderabad").expect(200)).body).toEqual([]);
      const id = await hold(token);
      await approve(token, id);
      const s = await start(token, id);
      await request(http()).post(`/v1/charging/sessions/${s}/stop`).set(as(token)).expect(201);
    });
  });

  describe("payments left half done", () => {
    it("collects a payment whose first try failed, once", async () => {
      const token = await login(app);
      const id = await hold(token);
      await approve(token, id);
      const s = await start(token, id);
      sim.advance(5 * 60_000);
      gateway.failNextCapture = true;
      const stopped = (await request(http()).post(`/v1/charging/sessions/${s}/stop`).set(as(token)).expect(201)).body;
      expect(stopped.payment.status).toBe("CAPTURE_FAILED");

      const listed = (await request(http()).get("/v1/admin/payments/problems").set(ADMIN).expect(200)).body.charging.find((b: { id: string }) => b.id === id);
      expect(listed).toMatchObject({ owedPaise: stopped.costPaise, chargePointId: "VJW-BNZ-01" });

      await request(http()).post("/v1/admin/payments/retry").set(ADMIN).expect(200);
      await recovery.sweep();
      const after = (await request(http()).get(`/v1/charging/sessions/${s}`).set(as(token)).expect(200)).body;
      expect(after.payment).toMatchObject({ status: "CAPTURED", capturedPaise: stopped.costPaise, releasedPaise: 50_000 - stopped.costPaise });
      expect(await db(app).payment.findFirst({ where: { orderId: stopped.orderId } })).toMatchObject({ status: "SUCCEEDED" });
      expect(await db(app).ledgerEntry.count({ where: { memo: `Charging session ${s}` } })).toBe(1);
    });

    it("notices when the bank had already paid but the answer was lost", async () => {
      const token = await login(app);
      const id = await hold(token);
      await approve(token, id);
      const s = await start(token, id);
      sim.advance(5 * 60_000);
      const real = gateway.capture.bind(gateway);
      const spy = jest.spyOn(gateway, "capture").mockImplementation(async (ref, amount) => {
        await real(ref, amount);
        throw new Error("timed out");
      });
      await request(http()).post(`/v1/charging/sessions/${s}/stop`).set(as(token)).expect(201);
      await recovery.sweep();
      expect(spy).toHaveBeenCalledTimes(1);
      expect((await blockRow(id)).status).toBe("CAPTURED");
    });

    it("gives up once the hold has lapsed, and shows it in the console", async () => {
      const token = await login(app);
      const id = await hold(token);
      await approve(token, id);
      const s = await start(token, id);
      sim.advance(5 * 60_000);
      gateway.failNextCapture = true;
      await request(http()).post(`/v1/charging/sessions/${s}/stop`).set(as(token)).expect(201);
      await db(app).paymentBlock.update({ where: { id }, data: { expiresAt: ago(1) } });
      const res = await request(http()).post("/v1/admin/payments/retry").set(ADMIN).expect(200);
      expect(res.body.charging.find((b: { id: string }) => b.id === id).status).toBe("UNCOLLECTED");
    });

    it("releases a hold the customer approved and then walked away from, even after cancelling", async () => {
      const token = await login(app);
      const left = await hold(token);
      await approve(token, left);
      const cancelled = await hold(token);
      await request(http()).delete(`/v1/charging/upi-blocks/${cancelled}`).set(as(token)).expect(200);
      expect((await blockRow(cancelled)).status).toBe("EXPIRED");
      gateway.approve((await blockRow(cancelled)).gatewayRef!); // approved in the UPI app a moment too late
      await recovery.sweep();
      expect((await blockRow(left)).status).toBe("AUTHORIZED"); // still time to start
      await db(app).paymentBlock.updateMany({ where: { id: { in: [left, cancelled] } }, data: { approveBy: ago(2) } });
      await recovery.sweep();
      for (const id of [left, cancelled]) {
        expect((await blockRow(id)).status).toBe("RELEASED");
        expect(await gateway.blockStatus((await blockRow(id)).gatewayRef!)).toBe("RELEASED");
      }
    });

    it("bills a session that was stopped just before the server went down, once", async () => {
      const token = await login(app);
      const id = await hold(token);
      await approve(token, id);
      const s = await start(token, id);
      sim.advance(5 * 60_000);
      await db(app).chargingSession.update({ where: { id: s }, data: { status: "STOPPED", stoppedAt: ago(5) } });
      await recovery.sweep();
      await recovery.sweep();
      const row = await db(app).chargingSession.findUniqueOrThrow({ where: { id: s } });
      expect(row.costPaise).toBeGreaterThan(0);
      expect(await blockRow(id)).toMatchObject({ status: "CAPTURED", capturedPaise: row.costPaise });
    });

    it("closes a session on a silent charger so the customer can charge elsewhere", async () => {
      const token = await login(app);
      const id = await hold(token);
      await approve(token, id);
      const s = await start(token, id);
      sim.advance(5 * 60_000);
      const svc = app.get(ChargingService);
      config.chargerControl = "gateway";
      await db(app).chargingSession.update({ where: { id: s }, data: { startedAt: ago(90) } });
      await db(app).charger.update({ where: { chargePointId: "VJW-BNZ-01" }, data: { lastSeenAt: ago(30) } });
      await recovery.sweep();
      expect((await db(app).chargingSession.findUniqueOrThrow({ where: { id: s } })).status).toBe("ACTIVE"); // not silent long enough
      await db(app).charger.update({ where: { chargePointId: "VJW-BNZ-01" }, data: { lastSeenAt: ago(61) } });
      await recovery.sweep();
      const row = await db(app).chargingSession.findUniqueOrThrow({ where: { id: s } });
      expect(row).toMatchObject({ status: "STOPPED", stopReason: "ChargerOffline" });
      expect((await blockRow(id)).capturedPaise).toBe(row.costPaise);
      expect((await request(http()).get("/v1/charging/sessions/active").set(as(token)).expect(200)).body.session).toBeNull();

      // The charger comes back and the car is still charging: it is told to stop.
      const stop = jest.spyOn(sim, "stop");
      await svc.stopAtLimit(row.chargerId, row.ocppTransactionId);
      expect(stop).toHaveBeenCalledWith("VJW-BNZ-01", row.ocppTransactionId);
    });
  });

  it("takes a quote request from a number that itself starts with 91", async () => {
    const token = await login(app);
    for (const phone of ["9123456780", "+91 91234 56780", "919123456780"]) {
      const res = await request(http()).post("/v1/shop/leads").set(as(token)).send({ name: "Ravi", phone, city: "Guntur", siteType: "Home" }).expect(201);
      expect(res.body.phone).toBe("9123456780");
    }
  });

  describe("deleting an account", () => {
    it("wipes the customer, ends every login, and lets the number start again", async () => {
      const phone = newPhone();
      const token = await login(app, phone);
      const { id: userId } = (await request(http()).get("/v1/me").set(as(token)).expect(200)).body;
      const lead = await request(http()).post("/v1/shop/leads").set(as(token)).send({ name: "Asha", phone, city: "Guntur", siteType: "Home", notes: "Gate 2" }).expect(201);
      const id = await hold(token);
      await approve(token, id);
      const s = await start(token, id);
      expect((await request(http()).delete("/v1/me").set(as(token)).expect(409)).body.message).toMatch(/Stop charging/);
      sim.advance(5 * 60_000);
      await request(http()).post(`/v1/charging/sessions/${s}/stop`).set(as(token)).expect(201);

      await request(http()).delete("/v1/me").set(as(token)).expect(200);
      await request(http()).get("/v1/me").set(as(token)).expect(401);
      expect(await db(app).user.findUniqueOrThrow({ where: { id: userId } })).toMatchObject({ phone: `deleted:${userId}`, name: null });
      expect(await db(app).chargerLead.findUniqueOrThrow({ where: { id: lead.body.id } })).toMatchObject({ phone: "", userId: null, notes: null });
      expect((await db(app).chargingSession.findUniqueOrThrow({ where: { id: s } })).costPaise).toBeGreaterThan(0); // the bill stays

      const again = await login(app, phone);
      expect((await request(http()).get("/v1/charging/sessions").set(as(again)).expect(200)).body.sessions).toEqual([]);
    });

    it("waits while the wallet still has money", async () => {
      const token = await login(app);
      await topUp(app, token, 50_000);
      expect((await request(http()).delete("/v1/me").set(as(token)).expect(409)).body.message).toMatch(/wallet/);
    });
  });
});
