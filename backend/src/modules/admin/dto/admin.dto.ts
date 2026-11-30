import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { NoHtmlTags } from '../../../common/validators/no-html.validator.js';
import { IsSafeUrl } from '../../../common/validators/safe-url.validator.js';

export class ToggleModeDto {
  @IsString()
  @IsIn(['PAKISTAN_ONLY', 'INTERNATIONAL'])
  mode!: 'PAKISTAN_ONLY' | 'INTERNATIONAL';
}

export class ToggleBooleanDto {
  @IsBoolean()
  enabled!: boolean;
}

export class UpdateCountryStatusDto {
  @IsString()
  @IsIn(['DRAFT', 'CONFIGURED', 'PENDING_REVIEW', 'APPROVED', 'ACTIVE', 'SUSPENDED', 'DISABLED'])
  status!: string;
}

export class AdminActionDto {
  @IsString()
  @IsIn(['APPROVE', 'REJECT'])
  action!: 'APPROVE' | 'REJECT';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  @NoHtmlTags()
  rejectionReason?: string;
}

export class AdminUserActionDto {
  @IsString()
  @IsIn(['APPROVE', 'REJECT'])
  action!: 'APPROVE' | 'REJECT';
}

export class ToggleModuleDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  @NoHtmlTags()
  moduleKey!: string;

  @IsBoolean()
  enabled!: boolean;
}

export class ToggleListingStatusDto {
  @IsString()
  @IsIn([
    'DRAFT',
    'PENDING_PAYMENT',
    'PENDING_APPROVAL',
    'LIVE',
    'REJECTED',
    'SUSPENDED',
    'ARCHIVED',
  ])
  status!: string;
}

export class CreateAgentDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  @NoHtmlTags()
  name!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  phone!: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsArray()
  @IsString({ each: true })
  permissions!: string[];

  @IsOptional()
  @IsString()
  @MaxLength(200)
  @NoHtmlTags()
  department?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  @NoHtmlTags()
  employeeId?: string;
}

export class UpdateAgentPermissionsDto {
  @IsArray()
  @IsString({ each: true })
  permissions!: string[];
}

export class SetAgentStatusDto {
  @IsBoolean()
  isActive!: boolean;
}

export class ResetAgentPasswordDto {
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  tempKey?: string;
}

export class AdjustListerQuotaDto {
  @IsInt()
  @Min(0)
  quota!: number;
}

export class SaveSubscriptionPlanDto {
  @IsOptional()
  @IsString()
  id?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @NoHtmlTags()
  name!: string;

  @IsNumber()
  @Min(0)
  price!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  maxListings?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsString()
  @IsIn(['LISTER', 'DRIVER'])
  targetType?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  cycleDays?: number;
}

export class SaveLegalContentDto {
  @IsString()
  @IsIn(['TERMS', 'PRIVACY'])
  type!: 'TERMS' | 'PRIVACY';

  @IsString()
  @IsNotEmpty()
  @MaxLength(20000)
  content!: string;
}

export class SavePromotionalPopupDto {
  @IsBoolean()
  enabled!: boolean;

  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  @NoHtmlTags()
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @NoHtmlTags()
  badge?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  @NoHtmlTags()
  message!: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  @NoHtmlTags()
  linkText?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  @IsSafeUrl({ allowDataImage: false })
  linkUrl?: string;
}
