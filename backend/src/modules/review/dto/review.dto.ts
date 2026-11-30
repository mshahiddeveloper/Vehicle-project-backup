import { Type } from 'class-transformer';
import { IsInt, IsNotEmpty, IsString, Max, MaxLength, Min } from 'class-validator';
import { NoHtmlTags } from '../../../common/validators/no-html.validator.js';

export class CreateReviewDto {
  @IsString()
  @IsNotEmpty()
  bookingId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  @NoHtmlTags()
  comment!: string;
}

export class RespondReviewDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  @NoHtmlTags()
  response!: string;
}
