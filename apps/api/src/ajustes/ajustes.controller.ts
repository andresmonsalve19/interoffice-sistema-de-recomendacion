import { Body, Controller, Delete, Get, Inject, Param, Put } from '@nestjs/common';
import {
  type GrupoAjustes,
  type IdCorreo,
  IDS_CORREOS,
  NOMBRES_GRUPOS,
  problemasCorreo,
  TEXTO_HABEAS_DATA,
  type ValoresAjustes,
  VERSION_HABEAS_DATA,
  CORREOS_EDITABLES,
  GRUPOS_AJUSTES,
} from '@interoffice/shared';
import { type Actor, ActorAdmin, Reautenticacion } from '../auth-admin/guardia.js';
import { ErrorApi } from '../comun/error-api.js';
import { ValidacionZod } from '../comun/validacion.js';
import { esquemaCorreo, esquemaGrupo } from './ajustes.esquemas.js';
import { AjustesService, ErrorFrenado } from './ajustes.service.js';

const noExiste = () => new ErrorApi(404, 'no_encontrado', 'Ese ajuste no existe.');

function grupoDe(valor: string): GrupoAjustes {
  if (!(NOMBRES_GRUPOS as string[]).includes(valor)) throw noExiste();
  return valor as GrupoAjustes;
}

function correoDe(valor: string): IdCorreo {
  if (!(IDS_CORREOS as string[]).includes(valor)) throw noExiste();
  return valor as IdCorreo;
}

/**
 * «Configuración» del panel (etapa 7, ADR-042). Guardar exige reautenticación y queda en la
 * auditoría con el antes y el después.
 */
@Controller('admin-api/configuracion')
export class AjustesController {
  constructor(@Inject(AjustesService) private readonly ajustes: AjustesService) {}

  @Get()
  async ver() {
    return {
      ...(await this.ajustes.todo()),
      // Solo a la vista (decisión del usuario): se cambia en el sistema con su versión.
      autorizacion: { texto: TEXTO_HABEAS_DATA, version: VERSION_HABEAS_DATA },
      // Los topes, los originales y las palabras de cada correo: el panel no depende de
      // @interoffice/shared (su imagen no lo trae) y valida con los mismos que la API.
      definiciones: { grupos: GRUPOS_AJUSTES, correos: CORREOS_EDITABLES },
    };
  }

  @Put('grupos/:grupo')
  @Reautenticacion()
  async guardar(
    @Param('grupo') nombre: string,
    @Body() cuerpo: unknown,
    @ActorAdmin() actor: Actor,
  ) {
    const grupo = grupoDe(nombre);
    const valores = (await new ValidacionZod(esquemaGrupo(grupo)).transform(
      cuerpo,
    )) as ValoresAjustes<typeof grupo>;
    try {
      return await this.ajustes.guardar(grupo, valores, actor);
    } catch (error) {
      if (error instanceof ErrorFrenado) {
        throw new ErrorApi(
          409,
          'frenado_por_el_servidor',
          'El servidor tiene esta función apagada: no se puede encender desde el panel.',
        );
      }
      throw error;
    }
  }

  @Put('correos/:id')
  @Reautenticacion()
  async guardarCorreo(
    @Param('id') nombre: string,
    @Body(new ValidacionZod(esquemaCorreo)) cuerpo: { asuntos: string[]; cuerpo: string },
    @ActorAdmin() actor: Actor,
  ) {
    const id = correoDe(nombre);
    const problemas = problemasCorreo(id, cuerpo);
    if (problemas.length > 0) {
      throw new ErrorApi(400, 'correo_invalido', problemas.join(' '));
    }
    return this.ajustes.guardarCorreo(id, cuerpo, actor);
  }

  @Delete('correos/:id')
  @Reautenticacion()
  restaurarCorreo(@Param('id') nombre: string, @ActorAdmin() actor: Actor) {
    return this.ajustes.restaurarCorreo(correoDe(nombre), actor);
  }
}
