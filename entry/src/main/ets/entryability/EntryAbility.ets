import { UIAbility } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import fileIo from '@ohos.file.fs';
import util from '@ohos.util';
import {
  checkSubscriptionRefreshOnResume,
  configureDelayProbe,
  configureLogService,
  configureNetworkSettings,
  configureProfiles,
  configureRefreshScheduleStore,
  configureTrafficLedger,
  configureVpn,
  networkSettingsService,
  startSubscriptionRefreshScheduler,
  stopSubscriptionRefreshScheduler,
  trafficService,
} from '@hmclash/feature-clash';
import { probeNodeDelays } from '../native/delay-probe';
import { installGeodata } from '../storage/geodata-install';
import { PreferencesLogStore } from '../storage/preferences-log-store';
import { PreferencesProfileStore } from '../storage/preferences-profile-store';
import { PreferencesNetworkSettingsStore } from '../storage/preferences-settings-store';
import { PreferencesScheduleStateStore } from '../storage/preferences-schedule-store';
import { registerBackgroundRefreshWork } from '../work/work-registration';
import { RdbTrafficStore } from '../storage/rdb-traffic-store';

export default class EntryAbility extends UIAbility {
  onWindowStageCreate(windowStage: window.WindowStage): void {
    const geodata = installGeodata(this.context);
    const geodataMmdbPath = geodata.mmdbPath;
    configureNetworkSettings(new PreferencesNetworkSettingsStore(this.context));
    const store = new PreferencesProfileStore(this.context);
    configureProfiles(store, {
      geodataMmdbPath,
      geositeAvailable: geodata.geositeAvailable,
      networkSettings: async () => await networkSettingsService().get(),
      readFileText: async (path: string): Promise<string> => {
        const file = fileIo.openSync(path, fileIo.OpenMode.READ_ONLY);
        try {
          const stat = fileIo.statSync(file.fd);
          const buffer = new ArrayBuffer(stat.size);
          fileIo.readSync(file.fd, buffer);
          return util.TextDecoder.create('utf-8').decodeToString(new Uint8Array(buffer));
        } finally {
          fileIo.closeSync(file);
        }
      },
    });
    configureVpn(this.context);
    configureLogService(new PreferencesLogStore(this.context), async (text: string): Promise<string> => {
      const target = `${this.context.filesDir}/hmclash-logs.txt`;
      const file = fileIo.openSync(
        target,
        fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.CREATE | fileIo.OpenMode.TRUNC,
      );
      try {
        fileIo.writeSync(file.fd, text);
      } finally {
        fileIo.closeSync(file);
      }
      return target;
    });
    configureTrafficLedger(new RdbTrafficStore(this.context));
    configureRefreshScheduleStore(new PreferencesScheduleStateStore(this.context));
    configureDelayProbe(probeNodeDelays);
    startSubscriptionRefreshScheduler();
    registerBackgroundRefreshWork(this.context);
    void trafficService()
      .pruneExpired()
      .catch(() => {});
    windowStage.loadContent('pages/Index');
  }

  onForeground(): void {
    void checkSubscriptionRefreshOnResume();
  }

  onDestroy(): void {
    stopSubscriptionRefreshScheduler();
  }
}
