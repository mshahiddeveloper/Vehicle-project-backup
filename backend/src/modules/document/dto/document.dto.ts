import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { NoHtmlTags } from '../../../common/validators/no-html.validator.js';
import { IsSafeUrl } from '../../../common/validators/safe-url.validator.js';

export const ALLOWED_UPLOAD_CATEGORIES = [
  'VEHICLE_IMAGE',
  'IDENTITY',
  'REGISTRATION_BOOK',
  'DRIVING_LICENCE',
  'PAYMENT_PROOF',
] as const;

export class FileUploadPayload {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  @NoHtmlTags()
  filename!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  fileType!: string;

  @IsString()
  @IsNotEmpty()
  base64Data!: string;

  @IsOptional()
  @IsString()
  @IsIn(ALLOWED_UPLOAD_CATEGORIES)
  category?:
    | 'VEHICLE_IMAGE'
    | 'IDENTITY'
    | 'REGISTRATION_BOOK'
    | 'DRIVING_LICENCE'
    | 'PAYMENT_PROOF';
}

export class UploadVehicleImagesDto {
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(8)
  @ValidateNested({ each: true })
  @Type(() => FileUploadPayload)
  images!: FileUploadPayload[];
}

export class PerformOcrDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  @NoHtmlTags()
  documentType!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  @IsSafeUrl()
  fileUrl!: string;
}
