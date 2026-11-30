import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { NoHtmlTags } from '../../../common/validators/no-html.validator.js';
import { IsSafeUrl } from '../../../common/validators/safe-url.validator.js';

export class SearchListingsQueryDto {
  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @IsString()
  manufacturer?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @NoHtmlTags()
  city?: string;

  @IsOptional()
  @IsString()
  fuelType?: string;

  @IsOptional()
  @IsString()
  transmission?: string;

  @IsOptional()
  @IsString()
  driverAvailable?: string;

  @IsOptional()
  @IsString()
  minPrice?: string;

  @IsOptional()
  @IsString()
  maxPrice?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  @NoHtmlTags()
  search?: string;

  @IsOptional()
  @IsString()
  page?: string;

  @IsOptional()
  @IsString()
  limit?: string;

  @IsOptional()
  @IsString()
  serviceType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @NoHtmlTags()
  originCity?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @NoHtmlTags()
  destinationCity?: string;
}

export class CreateDraftListingDto {
  @IsString()
  @IsNotEmpty()
  categoryId!: string;

  @IsString()
  @IsNotEmpty()
  manufacturerId!: string;

  @IsString()
  @IsNotEmpty()
  modelId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1950)
  @Max(2035)
  productionYear!: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  @NoHtmlTags()
  colour!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  @NoHtmlTags()
  registrationNumber!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  dailyRate!: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  weeklyRate?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  monthlyRate?: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  @NoHtmlTags()
  city!: string;

  @IsOptional()
  @IsString()
  transmission?: string;

  @IsOptional()
  @IsString()
  fuelType?: string;

  @IsOptional()
  @IsBoolean()
  driverAvailable?: boolean;

  @IsOptional()
  @IsBoolean()
  driverMandatory?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @NoHtmlTags()
  description?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @IsSafeUrl({ each: true })
  imageUrls?: string[];

  @IsOptional()
  @IsIn(['CAR_RENTAL', 'PICK_AND_DROP', 'CITY_TO_CITY', 'GOODS_TRANSPORT'])
  serviceType?: string;

  @IsOptional()
  @IsString()
  @NoHtmlTags()
  originCity?: string;

  @IsOptional()
  @IsString()
  @NoHtmlTags()
  destinationCity?: string;

  @IsOptional()
  @IsString()
  @NoHtmlTags()
  routeDetails?: string;

  @IsOptional()
  @IsString()
  morningPickupTime?: string;

  @IsOptional()
  @IsString()
  eveningDropTime?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  pricePerSeat?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  availableSeats?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  monthlyRatePerSeat?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  movingCapacityTons?: number;

  @IsOptional()
  @IsBoolean()
  helpersAvailable?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  helperRate?: number;

  @IsOptional()
  @IsString()
  serviceConfig?: string;
}

export class CreatePublicListingDto {
  @IsOptional()
  @IsString()
  categoryId?: string;

  @IsOptional()
  @IsString()
  manufacturerId?: string;

  @IsOptional()
  @IsString()
  modelId?: string;

  @IsOptional()
  @IsString()
  @NoHtmlTags()
  category?: string;

  @IsOptional()
  @IsString()
  @NoHtmlTags()
  manufacturer?: string;

  @IsOptional()
  @IsString()
  @NoHtmlTags()
  model?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1950)
  @Max(2035)
  productionYear?: number;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  @NoHtmlTags()
  colour?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  @NoHtmlTags()
  registrationNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  engineNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  chassisNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @NoHtmlTags()
  city?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  @NoHtmlTags()
  area?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  latitude?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  longitude?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  dailyRate?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  dailyRateWithDriver?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  weeklyRate?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  monthlyRate?: number;

  @IsOptional()
  @IsBoolean()
  driverMandatory?: boolean;

  @IsOptional()
  @IsBoolean()
  driverAvailable?: boolean;

  @IsOptional()
  @IsString()
  driverOption?: string;

  @IsOptional()
  @IsString()
  transmission?: string;

  @IsOptional()
  @IsString()
  fuelType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @NoHtmlTags()
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @NoHtmlTags()
  aboutBusiness?: string;

  @IsOptional()
  @IsIn(['CAR_RENTAL', 'PICK_AND_DROP', 'CITY_TO_CITY', 'GOODS_TRANSPORT'])
  serviceType?: string;

  @IsOptional()
  @IsString()
  @NoHtmlTags()
  originCity?: string;

  @IsOptional()
  @IsString()
  @NoHtmlTags()
  destinationCity?: string;

  @IsOptional()
  @IsString()
  @NoHtmlTags()
  routeDetails?: string;

  @IsOptional()
  @IsString()
  morningPickupTime?: string;

  @IsOptional()
  @IsString()
  eveningDropTime?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  pricePerSeat?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  availableSeats?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  seats?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  monthlyRatePerSeat?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  movingCapacityTons?: number;

  @IsOptional()
  @IsBoolean()
  helpersAvailable?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  helperRate?: number;

  @IsOptional()
  @IsBoolean()
  isDraft?: boolean;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsArray()
  @IsSafeUrl({ each: true, allowImageObject: true })
  images?: any[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @IsSafeUrl({ each: true })
  imageUrls?: string[];

  @IsOptional()
  @IsString()
  @IsSafeUrl()
  imageUrl?: string;

  @IsOptional()
  @IsBoolean()
  hasAc?: boolean;

  @IsOptional()
  @IsIn(['INDIVIDUAL', 'BUSINESS'])
  listerProfileType?: string;

  @IsOptional()
  @IsString()
  @NoHtmlTags()
  listerName?: string;

  @IsOptional()
  @IsString()
  listerPhone?: string;

  @IsOptional()
  @IsString()
  @NoHtmlTags()
  businessName?: string;

  @IsOptional()
  @IsString()
  @IsSafeUrl({ allowDataImage: false })
  googleMapsUrl?: string;

  @IsOptional()
  @IsString()
  @IsSafeUrl({ allowDataImage: false })
  websiteUrl?: string;

  @IsOptional()
  @IsArray()
  serviceTags?: string[];

  @IsOptional()
  @IsString()
  fleetSize?: string;

  @IsOptional()
  @IsString()
  ownerCnic?: string;

  @IsOptional()
  @IsString()
  cnicNumber?: string;

  @IsOptional()
  @IsString()
  @NoHtmlTags()
  ownerNameOnCard?: string;

  @IsOptional()
  @IsString()
  authorityType?: string;

  @IsOptional()
  @IsString()
  @IsSafeUrl()
  authorityDocumentUrl?: string;

  @IsOptional()
  @IsString()
  @IsSafeUrl()
  smartCardUrl?: string;

  @IsOptional()
  @IsString()
  @IsSafeUrl()
  cnicFrontUrl?: string;

  @IsOptional()
  @IsString()
  @IsSafeUrl()
  cnicBackUrl?: string;

  @IsOptional()
  @IsString()
  secondaryPhone?: string;
}
