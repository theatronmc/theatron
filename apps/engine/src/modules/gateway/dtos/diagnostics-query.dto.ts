import {
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  Validate,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  DIAGNOSTICS_CURSOR_MAX_LENGTH,
  DIAGNOSTICS_PATH_MAX_LENGTH,
  isDiagnosticsPath,
} from "engine/modules/gateway/services/server-diagnostics.service.ts";

@ValidatorConstraint({ name: "diagnosticsPath" })
class DiagnosticsPathConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return typeof value === "string" && isDiagnosticsPath(value);
  }

  defaultMessage(): string {
    return "path must be relative to the server root, without '..' segments, backslashes or control characters";
  }
}

export class DiagnosticsLogQueryDto {
  @ApiProperty({ format: "uuid", description: "Client-generated id; repeat it to poll the same read." })
  @IsUUID()
  requestId!: string;
}

export class DiagnosticsFilesQueryDto {
  @ApiProperty({ format: "uuid", description: "Client-generated id; repeat it to poll the same read." })
  @IsUUID()
  requestId!: string;

  @ApiPropertyOptional({ description: "Folder relative to the server root; empty or absent is the root." })
  @IsOptional()
  @IsString()
  @MaxLength(DIAGNOSTICS_PATH_MAX_LENGTH)
  @Validate(DiagnosticsPathConstraint)
  path?: string;

  @ApiPropertyOptional({ description: "Opaque cursor from a previous page's nextCursor." })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(DIAGNOSTICS_CURSOR_MAX_LENGTH)
  cursor?: string;
}
