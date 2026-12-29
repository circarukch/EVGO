import { BadRequestException, HttpException, HttpStatus, Inject, Injectable, Logger, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { config } from "../config";
import { PrismaService } from "../prisma/prisma.service";
import { normalizeIndianMobile } from "./phone";
import { SMS_SENDER, SmsSender } from "./sms";

/** One IPv6 customer owns a whole /64, so limits count that, not single addresses. */
const senderNetwork = (ip: string) => (ip.includes(":") && !ip.includes(".") ? ip.split(":").slice(0, 4).join(":") : ip);

@Injectable()
export class OtpService {
  private readonly log = new Logger(OtpService.name);
  constructor(
    private readonly db: PrismaService,
    private readonly jwt: JwtService,
    @Inject(SMS_SENDER) private readonly sms: SmsSender,
  ) {}

  private hash(phone: string, code: string): string {
    return createHmac("sha256", config.jwtSecret).update(`${phone}:${code}`).digest("hex");
  }

  private phoneOrThrow(raw: string): string {
    const phone = normalizeIndianMobile(raw);
    if (!phone) throw new BadRequestException("Enter a valid 10-digit Indian mobile number");
    return phone;
  }

  async request(rawPhone: string, sender?: string) {
    const phone = this.phoneOrThrow(rawPhone);
    const review = config.reviewLogin?.phone === phone ? config.reviewLogin : null;
    if (!review && !this.sms.ready) throw new ServiceUnavailableException("Login by SMS is not switched on yet");
    const now = Date.now();
    const recent = await this.db.otpChallenge.findMany({
      where: { phone, createdAt: { gte: new Date(now - 3_600_000) } },
      orderBy: { createdAt: "desc" },
    });
    if (recent[0] && now - recent[0].createdAt.getTime() < config.otpResendSec * 1000) {
      throw new HttpException(`Wait ${config.otpResendSec} seconds before requesting another code`, HttpStatus.TOO_MANY_REQUESTS);
    }
    if (recent.length >= config.otpMaxPerHour) {
      throw new HttpException("Too many codes requested. Try again in an hour", HttpStatus.TOO_MANY_REQUESTS);
    }
    const senderHash = sender ? createHmac("sha256", config.jwtSecret).update(`sender:${senderNetwork(sender)}`).digest("hex") : null;
    if (senderHash) {
      const bySender = await this.db.otpChallenge.count({ where: { senderHash, createdAt: { gte: new Date(now - 3_600_000) } } });
      if (bySender >= config.otpMaxPerSenderHour) throw new HttpException("Too many codes requested. Try again in an hour", HttpStatus.TOO_MANY_REQUESTS);
    }
    const today = await this.db.otpChallenge.count({ where: { createdAt: { gte: new Date(now - 86_400_000) } } });
    if (today >= config.otpMaxPerDay) {
      this.log.error(`Daily limit of ${config.otpMaxPerDay} login codes reached (OTP_MAX_PER_DAY)`);
      throw new HttpException("Logins are very busy right now. Please try again later", HttpStatus.TOO_MANY_REQUESTS);
    }
    const code = review ? review.code : String(randomInt(0, 1_000_000)).padStart(6, "0");
    await this.db.otpChallenge.create({
      data: { phone, senderHash, codeHash: this.hash(phone, code), expiresAt: new Date(now + config.otpTtlSec * 1000) },
    });
    // If this fails the challenge stays, so a broken SMS service cannot be hammered either.
    if (!review) await this.sms.sendLoginCode(phone, code);
    return { phone, expiresInSec: config.otpTtlSec, ...(config.otpDevEcho ? { devCode: code } : {}) };
  }

  async verify(rawPhone: string, code: string) {
    const phone = this.phoneOrThrow(rawPhone);
    if (!/^\d{6}$/.test(code ?? "")) throw new BadRequestException("Code must be 6 digits");
    const challenge = await this.db.otpChallenge.findFirst({
      where: { phone, consumedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
    });
    if (!challenge) throw new UnauthorizedException("Code expired. Request a new one");
    // Counted in one step, so guesses sent at the same moment cannot slip past the limit.
    const attempt = await this.db.otpChallenge.updateMany({
      where: { id: challenge.id, attempts: { lt: config.otpMaxAttempts } },
      data: { attempts: { increment: 1 } },
    });
    if (attempt.count !== 1) throw new UnauthorizedException("Too many wrong attempts. Request a new code");
    const ok = timingSafeEqual(Buffer.from(challenge.codeHash, "hex"), Buffer.from(this.hash(phone, code), "hex"));
    if (!ok) throw new UnauthorizedException("Wrong code");

    // Consume once: a parallel verify with the same code loses here.
    const consumed = await this.db.otpChallenge.updateMany({
      where: { id: challenge.id, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    if (consumed.count !== 1) throw new UnauthorizedException("Code already used");

    const user = await this.db.user.upsert({ where: { phone }, update: {}, create: { phone } });
    await this.db.walletAccount.upsert({ where: { userId: user.id }, update: {}, create: { userId: user.id } });
    const accessToken = await this.jwt.signAsync({ sub: user.id });
    return { accessToken, user: { id: user.id, phone: user.phone, name: user.name } };
  }
}
