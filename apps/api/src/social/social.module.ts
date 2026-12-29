import { Module } from '@nestjs/common';
import { SuggestionsModule } from '../suggestions/suggestions.module';
import { SocialMeController } from './me.controller';
import { MovieCommentsController } from './movie-comments.controller';
import { SocialService } from './social.service';
import { UsersController } from './users.controller';

@Module({
  imports: [SuggestionsModule],
  controllers: [UsersController, SocialMeController, MovieCommentsController],
  providers: [SocialService],
  exports: [SocialService],
})
export class SocialModule {}
