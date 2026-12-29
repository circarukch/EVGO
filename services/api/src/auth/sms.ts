import { Injectable, Logger, ServiceUnavailableException } from "@nestjs/common";

export const SMS_SENDER = Symbol("SMS_SENDER");

export interface SmsSender {
  /** False when no SMS can be sent, so a login is refused instead of waiting for a code that never comes. */
  readonly ready: boolean;
  sendLoginCode(phone: string, code: string): Promise<void>;
}

const masked = (phone: string) => `${phone.slice(0, 5)}*****${phone.slice(-2)}`;

/** Development only: the code goes to the server log. */
@Injectable()
export class ConsoleSmsSender implements SmsSender {
  readonly ready = true;
  private readonly log = new Logger("SMS");
  async sendLoginCode(phone: string, code: string) {
    this.log.log(`to ${masked(phone)}: ${code} is your EVGO login code. It expires in 5 minutes. Do not share it.`);
  }
}

/**
 * MSG91 "flow" API. The message text is the DLT-approved template kept at MSG91; only the code is sent,
 * in the template's variable. Not yet run against a real MSG91 account.
 */
export class Msg91SmsSender implements SmsSender {
  readonly ready = true;
  private readonly log = new Logger("SMS");
  constructor(
    private readonly cfg: { authKey: string; templateId: string; codeVariable: string },
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async sendLoginCode(phone: string, code: string) {
    let answer: { type?: string; message?: string } = {};
    try {
      const res = await this.fetchFn("https://control.msg91.com/api/v5/flow", {
        method: "POST",
        headers: { "content-type": "application/json", authkey: this.cfg.authKey },
        body: JSON.stringify({ template_id: this.cfg.templateId, short_url: "0", recipients: [{ mobiles: phone.replace(/^\+/, ""), [this.cfg.codeVariable]: code }] }),
        signal: AbortSignal.timeout(10_000),
      });
      answer = (await res.json().catch(() => ({}))) as typeof answer;
      if (res.ok && answer.type === "success") return;
      this.log.error(`MSG91 refused a login code to ${masked(phone)}: ${res.status} ${answer.message ?? ""}`);
    } catch (e) {
      this.log.error(`MSG91 did not answer for ${masked(phone)}: ${(e as Error).message}`);
    }
    throw new ServiceUnavailableException("We could not send the code. Please try again in a minute");
  }
}

/** Production without SMS keys. */
export class NoSmsSender implements SmsSender {
  readonly ready = false;
  async sendLoginCode() {
    throw new ServiceUnavailableException("Login by SMS is not switched on yet");
  }
}
