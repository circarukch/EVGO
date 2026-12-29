import { applyDecorators, CanActivate, Controller, ExecutionContext, Get, Injectable, NotFoundException, SetMetadata, UseGuards } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { config } from "../config";

export type Feature = keyof typeof config.features;

@Injectable()
class FeatureGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(ctx: ExecutionContext) {
    const f = this.reflector.get<Feature>("feature", ctx.getHandler());
    if (!config.features[f]) throw new NotFoundException("This is not available in the EVGO app yet");
    return true;
  }
}

/** This route only works once the feature is switched on (FEATURE_BUS, FEATURE_WALLET). */
export const NeedsFeature = (f: Feature) => applyDecorators(SetMetadata("feature", f), UseGuards(FeatureGuard));

/** What the apps ask at start: which parts to show, where help is, and which map to draw. */
@Controller("app-config")
export class AppConfigController {
  @Get()
  get() {
    const site = config.websiteUrl;
    return {
      features: config.features,
      support: config.support,
      links: { privacy: site && `${site}/privacy`, terms: site && `${site}/terms` },
      map: config.map,
    };
  }
}
