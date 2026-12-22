import { Type } from "class-transformer";
import { IsInt, IsNumber, IsUUID, Max, Min } from "class-validator";

export class MapViewportQueryDto {
  @IsUUID()
  clientId!: string;

  @IsUUID()
  requestId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(2_147_483_647)
  generation!: number;

  @Type(() => Number)
  @IsNumber({ allowInfinity: false, allowNaN: false })
  @Min(-30_000_000)
  @Max(30_000_000)
  minX!: number;

  @Type(() => Number)
  @IsNumber({ allowInfinity: false, allowNaN: false })
  @Min(-30_000_000)
  @Max(30_000_000)
  minZ!: number;

  @Type(() => Number)
  @IsNumber({ allowInfinity: false, allowNaN: false })
  @Min(-30_000_000)
  @Max(30_000_000)
  maxX!: number;

  @Type(() => Number)
  @IsNumber({ allowInfinity: false, allowNaN: false })
  @Min(-30_000_000)
  @Max(30_000_000)
  maxZ!: number;

  @Type(() => Number)
  @IsInt()
  @Min(64)
  @Max(4096)
  viewportWidthPx!: number;

  @Type(() => Number)
  @IsInt()
  @Min(64)
  @Max(4096)
  viewportHeightPx!: number;
}
