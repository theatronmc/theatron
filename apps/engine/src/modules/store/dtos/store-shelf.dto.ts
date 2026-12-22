import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from "class-validator";
import {
  MAX_SHELF_PAGE,
  PRICE_CURRENCIES,
  PRODUCT_KINDS,
  SHELF_AVAILABILITIES,
  STORE_SORTS,
  type PriceCurrency,
  type ProductKind,
  type ShelfAvailability,
  type StoreShelfQuery,
  type StoreSort,
} from "@apeyron-engineering/store-contract";

const booleanFlag = ({ value }: { value: unknown }) => {
  if (value === "true") return true;
  return value === "false" ? false : value;
};
const csv = ({ value }: { value: unknown }) => (typeof value === "string" ? value.split(",").filter(Boolean) : value);

const MAX_AMOUNT = 100_000_000;

export class StoreShelfDto implements StoreShelfQuery {
  @IsOptional()
  @Transform(csv)
  @IsArray()
  @ArrayMaxSize(PRODUCT_KINDS.length)
  @IsIn(PRODUCT_KINDS, { each: true })
  kinds?: ProductKind[];

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @Transform(({ value }) => (typeof value === "string" ? value.trim() || undefined : value))
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_AMOUNT)
  minPrice?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_AMOUNT)
  maxPrice?: number;

  @IsOptional()
  @Transform(csv)
  @IsArray()
  @ArrayMaxSize(PRICE_CURRENCIES.length)
  @IsIn(PRICE_CURRENCIES, { each: true })
  currencies?: PriceCurrency[];

  @IsOptional() @IsIn(SHELF_AVAILABILITIES) availability?: ShelfAvailability;

  @IsOptional()
  @Transform(booleanFlag)
  @IsBoolean()
  hideOwned?: boolean;

  @IsOptional()
  @Transform(csv)
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  priceIds?: string[];

  @IsOptional() @IsIn(STORE_SORTS) sort?: StoreSort;

  @IsOptional() @IsIn(PRICE_CURRENCIES) currency?: PriceCurrency;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_SHELF_PAGE)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_AMOUNT)
  offset?: number;
}
