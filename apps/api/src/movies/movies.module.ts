import { Module } from '@nestjs/common';
import { RecommendationsModule } from '../recommendations/recommendations.module';
import { MoviesController } from './movies.controller';
import { MoviesService } from './movies.service';

@Module({
  imports: [RecommendationsModule],
  controllers: [MoviesController],
  providers: [MoviesService],
})
export class MoviesModule {}
