import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { InspectorAvailabilityService } from './inspector-availability.service.js';
import { InspectorsController } from './inspectors.controller.js';
import { InspectorsService } from './inspectors.service.js';

@Module({
  imports: [AuthModule],
  controllers: [InspectorsController],
  providers: [InspectorsService, InspectorAvailabilityService],
})
export class InspectorsModule {}
