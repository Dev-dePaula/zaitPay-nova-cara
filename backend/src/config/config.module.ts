import { Global, Module } from '@nestjs/common';
import { EnvService } from './env';
import { PrismaService } from './prisma.service';

@Global()
@Module({
  providers: [EnvService, PrismaService],
  exports: [EnvService, PrismaService],
})
export class ConfigModule {}
