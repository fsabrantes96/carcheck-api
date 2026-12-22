import { Module } from '@nestjs/common';
import { PHOTOS_CONFIG } from '../config/photos-config.js';
import type { PhotosConfig } from '../config/photos-config.js';
import { DiskFileStorage } from './disk-file-storage.js';
import { FILE_STORAGE } from './file-storage.js';
import type { FileStorage } from './file-storage.js';

@Module({
  providers: [
    {
      provide: FILE_STORAGE,
      inject: [PHOTOS_CONFIG],
      useFactory: (config: PhotosConfig): FileStorage =>
        new DiskFileStorage(config.dir),
    },
  ],
  exports: [FILE_STORAGE],
})
export class StorageModule {}
