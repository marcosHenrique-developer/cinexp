import { Module } from '@nestjs/common';
import { RecommendationsModule } from '../recommendations/recommendations.module';
import { SeriesController } from './series.controller';
import { SeriesService } from './series.service';

@Module({
  imports: [RecommendationsModule],
  controllers: [SeriesController],
  providers: [SeriesService],
})
export class SeriesModule {}
