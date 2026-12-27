import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { AdminInspectorsController } from './admin-inspectors.controller.js';
import { AdminInspectorsService } from './admin-inspectors.service.js';

@Module({
  imports: [AuthModule],
  controllers: [AdminInspectorsController],
  providers: [AdminInspectorsService],
})
export class AdminModule {}
