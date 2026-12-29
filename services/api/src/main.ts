import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module";
import { config } from "./config";

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true }); // raw body: payment webhooks are signed over it
  app.setGlobalPrefix("v1");
  app.disable("x-powered-by");
  if (config.trustProxy > 0) app.set("trust proxy", config.trustProxy);
  app.enableCors({ origin: config.corsOrigins });
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 3001);
  // HOST=127.0.0.1 keeps it off the network, for example behind a proxy on the same machine.
  if (process.env.HOST) await app.listen(port, process.env.HOST);
  else await app.listen(port);
  console.log(`EVGO API on http://localhost:${port}/v1`);
}
bootstrap();
