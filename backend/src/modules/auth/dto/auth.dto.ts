import { Type } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { NoHtmlTags } from '../../../common/validators/no-html.validator.js';

export const ALLOWED_REGISTER_ROLES = [
  'CUSTOMER',
  'INDIVIDUAL_LISTER',
  'BUSINESS_LISTER',
  'DRIVER',
] as const;

export class RegisterProfileDataDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  @NoHtmlTags()
  firstName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @NoHtmlTags()
  lastName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  @NoHtmlTags()
  displayName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  @NoHtmlTags()
  businessName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  @NoHtmlTags()
  taxNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  @NoHtmlTags()
  licenceNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @NoHtmlTags()
  city?: string;

  @IsOptional()
  @IsIn(['PICK_AND_DROP', 'COMMERCIAL_CARGO', 'CITY_TO_CITY'])
  providerSubtype?: string;
}

export class RegisterDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  phone!: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  phoneCountryCode?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsString()
  @IsNotEmpty()
  @MinLength(8)
  @MaxLength(128)
  password!: string;

  @IsString()
  @IsIn(ALLOWED_REGISTER_ROLES, {
    message: `userType must be one of: ${ALLOWED_REGISTER_ROLES.join(', ')}`,
  })
  userType!: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  countryCode?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => RegisterProfileDataDto)
  profileData?: RegisterProfileDataDto;
}

export class LoginDto {
  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  password!: string;
}
