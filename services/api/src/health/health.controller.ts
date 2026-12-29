import { Controller, Get, ServiceUnavailableException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";

@Controller("health")
export class HealthController {
  constructor(private readonly db: PrismaService) {}

  /** For the uptime monitor: fails when the database is unreachable. */
  @Get()
  async check() {
    try {
      await this.db.$queryRaw`SELECT 1`;
    } catch {
      throw new ServiceUnavailableException("The database is not reachable");
    }
    return { ok: true, service: "evgo-api" };
  }
}
