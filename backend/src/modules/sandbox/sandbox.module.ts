import { Module } from '@nestjs/common';
import { PixModule } from '../pix/pix.module';
import { SandboxController } from './sandbox.controller';

@Module({ imports: [PixModule], controllers: [SandboxController] })
export class SandboxModule {}
