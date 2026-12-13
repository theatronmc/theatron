import { Global, Module } from "@nestjs/common";
import { S3Service } from "./services/s3.service.ts";

/**
 * Cross-cutting infrastructure, so @Global: any feature module can inject S3Service
 * without importing S3Module (same shape as EmailModule).
 *
 * Both the class and the string token are EXPORTED. @Global only publishes *exported*
 * providers, so an alias that is provided but not exported is unreachable — injecting
 * it aborted the app at boot with "Nest can't resolve dependencies", which is exactly
 * the consumer the alias exists for.
 */
@Global()
@Module({
  providers: [
    S3Service,
    // String-token alias for consumers that inject by token.
    { provide: "S3Service", useExisting: S3Service },
  ],
  exports: [S3Service, "S3Service"],
})
export class S3Module {}
