import { Global, Module } from '@nestjs/common';
import { EnvService } from '../config/env';
import { PSP } from './psp.port';
import { SandboxPsp } from './sandbox.psp';

/**
 * Seleciona o adapter pelo PSP_PROVIDER. Para produção, implemente PspPort para o parceiro contratado
 * (ex.: um adapter por provedor) e registre aqui. Enquanto não houver adapter real, a API NÃO sobe em produção.
 */
@Global()
@Module({
  providers: [
    SandboxPsp,
    {
      provide: PSP,
      inject: [EnvService, SandboxPsp],
      useFactory: (envService: EnvService, sandbox: SandboxPsp) => {
        switch (envService.env.pspProvider) {
          case 'sandbox':
            return sandbox;
          default:
            throw new Error(
              `PSP_PROVIDER="${envService.env.pspProvider}" não tem adapter implementado. ` +
                `Implemente PspPort para o parceiro e registre em psp.module.ts (veja docs/PRODUCAO.md).`,
            );
        }
      },
    },
  ],
  exports: [PSP],
})
export class PspModule {}
