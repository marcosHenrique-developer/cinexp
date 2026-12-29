import { Module } from '@nestjs/common';
import { SuggestionsModule } from '../suggestions/suggestions.module';
import { MeController } from './me.controller';
import { UsersService } from './users.service';

@Module({
  imports: [SuggestionsModule],
  controllers: [MeController],
  providers: [UsersService],
})
export class UsersModule {}
