import { ValidationPipe } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";
import type { NestExpressApplication } from "@nestjs/platform-express";
import helmet from "helmet";
import compression from "compression";
import cookieParser from "cookie-parser";
import cors from "cors";
import { TheatronIoAdapter } from "./shared/theatron-io.adapter.ts";

export function configureApp(app: NestExpressApplication, config: ConfigService, options: { isProd: boolean }): void {
  // Express's implicit 100 KiB body limit rejects a valid maximum import manifest.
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

  // Must run before `app.init()`, where Nest builds the io server, or socket.io reaps WebSocket
  // upgrades one second after they connect.
  app.useWebSocketAdapter(new TheatronIoAdapter(app));
}
