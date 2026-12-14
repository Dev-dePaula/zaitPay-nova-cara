import { Injectable } from '@nestjs/common';
import { Env, loadEnv } from './env.core';

export { Env, loadEnv };

@Injectable()
export class EnvService {
  readonly env: Env = loadEnv();
}
