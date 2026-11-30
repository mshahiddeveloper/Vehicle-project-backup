import { IsInt, IsNotEmpty, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { NoHtmlTags } from '../../../common/validators/no-html.validator.js';
import { IsSafeUrl } from '../../../common/validators/safe-url.validator.js';

export class CreateCategoryDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  @NoHtmlTags()
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @NoHtmlTags()
  slug?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  @NoHtmlTags()
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  icon?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  @IsSafeUrl()
  iconUrl?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  displayOrder?: number;
}

export class CreateManufacturerDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  @NoHtmlTags()
  name!: string;

  @IsString()
  @IsNotEmpty()
  categoryId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @NoHtmlTags()
  slug?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  @IsSafeUrl()
  logoUrl?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  displayOrder?: number;
}

export class CreateModelDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  @NoHtmlTags()
  name!: string;

  @IsString()
  @IsNotEmpty()
  manufacturerId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @NoHtmlTags()
  slug?: string;
}
