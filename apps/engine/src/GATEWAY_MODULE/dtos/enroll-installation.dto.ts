import { ApiProperty } from "@nestjs/swagger";
import { IsNotEmpty, IsString, IsUUID, MaxLength } from "class-validator";

export class EnrollInstallationDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  enrollmentRequestId: string;

  @ApiProperty({ maxLength: 128 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  enrollmentToken: string;

  @ApiProperty({ description: "Ed25519 public key in PEM/SPKI format." })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  proofPublicKeyPem: string;

  @ApiProperty({ description: "RSA-3072 public key in PEM/SPKI format." })
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  wrappingPublicKeyPem: string;
}
