import { UIAbility } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import {
  configureDelayProbe,
  configureProfiles,
  configureTrafficLedger,
  configureVpn,
  startSubscriptionRefreshScheduler,
  stopSubscriptionRefreshScheduler,
  trafficService,
} from '@hmclash/feature-clash';
import { probeNodeDelays } from '../native/delay-probe';
import { installGeodata } from '../storage/geodata-install';
import { PreferencesProfileStore } from '../storage/preferences-profile-store';
import { RdbTrafficStore } from '../storage/rdb-traffic-store';

export default class EntryAbility extends UIAbility {
  onWindowStageCreate(windowStage: window.WindowStage): void {
    const geodataMmdbPath = installGeodata(this.context);
    const store = new PreferencesProfileStore(this.context);
    configureProfiles(store, { geodataMmdbPath });
    configureVpn(this.context);
    configureTrafficLedger(new RdbTrafficStore(this.context));
    configureDelayProbe(probeNodeDelays);
    startSubscriptionRefreshScheduler();
    void trafficService()
      .pruneExpired()
      .catch(() => {});
    windowStage.loadContent('pages/Index');
  }

  onDestroy(): void {
    stopSubscriptionRefreshScheduler();
  }
}
