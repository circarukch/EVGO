import { Global, Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { config } from "../config";
import { AuthController } from "./auth.controller";
import { AuthGuard } from "./auth.guard";
import { OtpService } from "./otp.service";
import { AccountService } from "./account.service";
import { ConsoleSmsSender, Msg91SmsSender, NoSmsSender, SMS_SENDER } from "./sms";

@Global()
@Module({
  imports: [JwtModule.register({ secret: config.jwtSecret, signOptions: { expiresIn: "30d" } })],
  controllers: [AuthController],
  providers: [
    OtpService,
    AccountService,
    AuthGuard,
    {
      provide: SMS_SENDER,
      useFactory: () => {
        const c = config.sms;
        if (c.kind === "console") return new ConsoleSmsSender();
        return c.kind === "msg91" ? new Msg91SmsSender(c) : new NoSmsSender();
      },
    },
  ],
  exports: [AuthGuard, JwtModule],
})
export class AuthModule {}
