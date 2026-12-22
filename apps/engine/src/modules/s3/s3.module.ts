import { Global, Module } from "@nestjs/common";
import { S3Service } from "./services/s3.service.ts";

@Global()
@Module({
  providers: [S3Service, { provide: "S3Service", useExisting: S3Service }],
  exports: [S3Service, "S3Service"],
})
export class S3Module {}
