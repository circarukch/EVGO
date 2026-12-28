import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { rawBody: true }); // raw body: payment webhooks are signed over it
  app.setGlobalPrefix("v1");
  app.enableCors();
  const port = Number(process.env.PORT ?? 3001);
  // HOST=127.0.0.1 keeps it off the network, for example behind a proxy on the same machine.
  if (process.env.HOST) await app.listen(port, process.env.HOST);
  else await app.listen(port);
  console.log(`EVGO API on http://localhost:${port}/v1`);
}
bootstrap();
