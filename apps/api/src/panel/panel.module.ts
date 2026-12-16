import { Module } from '@nestjs/common';
import { PanelController } from './panel.controller.js';
import { PanelService } from './panel.service.js';

/** Marco del panel (docs/11). Requiere `PRISMA` global y la guardia del admin en la app. */
@Module({
  controllers: [PanelController],
  providers: [PanelService],
})
export class PanelModule {}
