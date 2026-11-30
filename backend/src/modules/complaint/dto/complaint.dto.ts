import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { NoHtmlTags } from '../../../common/validators/no-html.validator.js';

export class CreateComplaintDto {
  @IsOptional()
  @IsString()
  bookingId?: string;

  @IsOptional()
  @IsString()
  listingId?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  @NoHtmlTags()
  subject!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  @NoHtmlTags()
  description!: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  @NoHtmlTags()
  category?: string;
}

export class AddComplaintMessageDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  @NoHtmlTags()
  message!: string;
}
