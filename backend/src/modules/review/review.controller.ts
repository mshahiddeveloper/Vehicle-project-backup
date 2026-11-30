import { Controller, Get, Post, Body, Param, UseGuards } from '@nestjs/common';
import { ReviewService } from './review.service.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { CreateReviewDto, RespondReviewDto } from './dto/review.dto.js';

@Controller('reviews')
export class ReviewController {
  constructor(private readonly reviewService: ReviewService) {}

  @Get('listing/:listingId')
  async getListingReviews(@Param('listingId') listingId: string) {
    return this.reviewService.getListingReviews(listingId);
  }

  @UseGuards(JwtAuthGuard)
  @Post()
  async createReview(
    @CurrentUser('sub') reviewerId: string,
    @Body() body: CreateReviewDto,
  ) {
    return this.reviewService.createReview(Object.assign({}, body, { reviewerId }));
  }

  @UseGuards(JwtAuthGuard)
  @Post(':id/response')
  async respondToReview(
    @Param('id') id: string,
    @CurrentUser('sub') responderId: string,
    @Body() body: RespondReviewDto,
  ) {
    return this.reviewService.respondToReview(id, responderId, body.response);
  }
}
