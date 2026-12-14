import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { EnvService } from '../../config/env';
import { ApiKeysModule } from '../api-keys/api-keys.module';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';

@Global()
@Module({
  imports: [
    ApiKeysModule,
    JwtModule.registerAsync({
      inject: [EnvService],
      useFactory: (e: EnvService) => ({
        secret: e.env.jwtSecret,
        signOptions: { algorithm: 'HS256', issuer: 'zaitpay' },
        verifyOptions: { algorithms: ['HS256'], issuer: 'zaitpay' },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, { provide: APP_GUARD, useClass: AuthGuard }],
  exports: [AuthService],
})
export class AuthModule {}
