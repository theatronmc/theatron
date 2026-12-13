import { ValidationPipe } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";
import type { NestExpressApplication } from "@nestjs/platform-express";
import helmet from "helmet";
import compression from "compression";
import cookieParser from "cookie-parser";
import cors from "cors";
import { TheatronIoAdapter } from "./shared/theatron-io.adapter.ts";

/**
 * The request-pipeline hardening, in one place so `main.ts` and the E2E suite apply
 * EXACTLY the same thing.
 *
 * This split is not cosmetic. A test harness that builds its own app with a hand-rolled
 * `ValidationPipe` tests a pipeline that does not exist in production: `forbidNonWhitelisted`
 * off means unknown body fields sail through in the suite and 400 in production, and no
 * `cookie-parser` means every cookie-authenticated route is unreachable from a test. What
 * stays in `main.ts` is only what a test must NOT have — Swagger, /metrics (whose missing
 * credentials call `process.exit` in production) and `listen()`.
 */
export function configureApp(
  app: NestExpressApplication,
  config: ConfigService,
  options: { isProd: boolean },
): void {
  // Import manifests carry up to 512 content-addressed source paths and 32 Item
  // candidates. Keep one explicit finite ceiling in production and E2E instead of
  // Express's implicit 100 KiB default, which rejects a valid maximum manifest.
  app.useBodyParser("json", { limit: "2mb" });
  app.useBodyParser("urlencoded", { limit: "2mb", extended: true });
  app.use(
    helmet({
      contentSecurityPolicy: options.isProd
        ? {
            useDefaults: true,
            directives: {
              // 'unsafe-inline' on script/style + data: images keep Swagger UI
              // working when /docs is enabled in production.
              "script-src": ["'self'", "'unsafe-inline'"],
              "style-src": ["'self'", "'unsafe-inline'"],
              "img-src": ["'self'", "data:"],
              "object-src": ["'none'"],
              "base-uri": ["'self'"],
              "frame-ancestors": ["'none'"],
            },
          }
        : false,
      crossOriginEmbedderPolicy: false,
    }),
  );
  app.use(compression());
  app.set("trust proxy", 1);

  // Authenticated CORS: strict allowlist from config.yml (cors.allowedHosts), creds on.
  const allowedHosts = config.get<string[]>("cors.allowedHosts") ?? [];
  app.use(cors({ origin: allowedHosts, credentials: true }));
  app.use(cookieParser());

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  // MUST be before `app.init()`, which is where Nest builds the io server — both callers
  // of `configureApp` satisfy that. Without it socket.io reaps `GATEWAY_MODULE`'s
  // WebSocket upgrades one second after they connect; the class doc has the measurement.
  app.useWebSocketAdapter(new TheatronIoAdapter(app));
}
