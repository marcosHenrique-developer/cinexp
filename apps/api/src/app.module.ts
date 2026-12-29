import { Module } from "@nestjs/common";
import { AuthModule } from "./auth/auth.module";
import { HealthController } from "./health.controller";
import { InfraModule } from "./infra/infra.module";
import { MoviesModule } from "./movies/movies.module";
import { PeopleModule } from "./people/people.module";
import { RecommendationsModule } from "./recommendations/recommendations.module";
import { SeriesModule } from "./series/series.module";
import { SocialModule } from "./social/social.module";
import { SuggestionsModule } from "./suggestions/suggestions.module";
import { UsersModule } from "./users/users.module";

@Module({
  imports: [
    InfraModule,
    AuthModule,
    MoviesModule,
    SeriesModule,
    PeopleModule,
    UsersModule,
    RecommendationsModule,
    SocialModule,
    SuggestionsModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
