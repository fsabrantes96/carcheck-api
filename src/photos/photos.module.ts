import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { ListingPhotosController } from './listing-photos.controller.js';
import { ListingPhotosService } from './listing-photos.service.js';
import { PhotoProcessor } from './photo-processor.js';
import { PhotosController } from './photos.controller.js';

@Module({
  imports: [AuthModule, StorageModule],
  controllers: [ListingPhotosController, PhotosController],
  providers: [ListingPhotosService, PhotoProcessor],
})
export class PhotosModule {}
