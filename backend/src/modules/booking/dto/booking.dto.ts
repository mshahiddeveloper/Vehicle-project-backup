import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { NoHtmlTags } from '../../../common/validators/no-html.validator.js';
import { IsSafeUrl } from '../../../common/validators/safe-url.validator.js';

export class CreateLeadDto {
  @IsString()
  @IsNotEmpty()
  listingId!: string;

  @IsOptional()
  @IsIn(['PHONE', 'WHATSAPP', 'INQUIRY_FORM'])
  contactType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  customerPhone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  @NoHtmlTags()
  message?: string;
}

export class CreateBookingDto {
  @IsString()
  @IsNotEmpty()
  listingId!: string;

  @IsString()
  @IsNotEmpty()
  startDate!: string;

  @IsString()
  @IsNotEmpty()
  endDate!: string;

  @IsOptional()
  @IsBoolean()
  isGuest?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  @NoHtmlTags()
  customerName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  customerPhone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  customerCnic?: string;

  @IsOptional()
  @IsIn(['CAR_RENTAL', 'PICK_AND_DROP', 'CITY_TO_CITY', 'GOODS_TRANSPORT'])
  serviceCategory?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  bookingRef?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @NoHtmlTags()
  pickupCity?: string;

  @IsOptional()
  @IsString()
  @MaxLength(250)
  @NoHtmlTags()
  pickupAddress?: string;

  @IsOptional()
  @IsBoolean()
  withDriver?: boolean;

  @IsOptional()
  @IsString()
  driverId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  seatsBooked?: number;

  @IsOptional()
  @IsBoolean()
  includeHelpers?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  customerLicenceNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  customerLicenceExpiry?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  customerLicenceCategory?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  @IsSafeUrl()
  drivingLicenceUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  @IsSafeUrl()
  cnicUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  @NoHtmlTags()
  specialRequests?: string;
}

export class AssociateGuestBookingsDto {
  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string;
}

export class UpdateBookingStatusDto {
  @IsString()
  @IsIn([
    'REQUESTED',
    'ACCEPTED',
    'CONFIRMED',
    'IN_PROGRESS',
    'COMPLETED',
    'CANCELLED',
    'DISPUTED',
  ])
  status!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  @NoHtmlTags()
  notes?: string;
}
