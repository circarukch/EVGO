import { CanActivate, createParamDecorator, ExecutionContext, Injectable, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { PrismaService } from "../prisma/prisma.service";

export interface AuthUser {
  id: string;
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly db: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const [scheme, token] = String(req.headers.authorization ?? "").split(" ");
    if (scheme !== "Bearer" || !token) throw new UnauthorizedException("Log in first");
    let userId: string;
    try {
      const payload = await this.jwt.verifyAsync<{ sub: string; typ?: string }>(token);
      // Console (operator) tokens are not customer logins.
      if (payload.typ) throw new Error("not a customer token");
      userId = payload.sub;
    } catch {
      throw new UnauthorizedException("Session expired. Log in again");
    }
    // Outside the try: a database failure must not look like a logout.
    const user = await this.db.user.findUnique({ where: { id: userId }, select: { deletedAt: true } });
    if (!user || user.deletedAt) throw new UnauthorizedException("Session expired. Log in again");
    req.user = { id: userId } satisfies AuthUser;
    return true;
  }
}

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest().user;
});
